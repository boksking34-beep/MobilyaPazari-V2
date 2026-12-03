const fs = require('node:fs');
const path = require('node:path');
const { DataPacket_Kind, ParticipantInfo_State } = require('livekit-server-sdk');
const { spend, submit, review, gifts, giftXp, giftCost, packages, packageAmountKurus } = require('./gift-wallet');
const { readLevel, setBadge, rewards, badges, badgeLevels } = require('./gift-levels');
const { readPaidEntryAccess } = require('./room-entry-tier');
const { liveKitRoomService } = require('./live-guests');

const origin = 'https://mobilya-pazari-v2.onrender.com';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const {feedbackRoom} = require('./voice-rooms');
const voiceRoomPattern = /^voice-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const roomPattern = /^seller-[a-zA-Z0-9-]{1,80}$/;
const schema = fs.readFileSync(path.join(__dirname, 'live-gifts.sql'), 'utf8');
const sidPattern=/^PA_[A-Za-z0-9_-]{1,125}$/;
function voiceScoreSession(participant){
  if(typeof participant?.identity!=='string'||!uuid.test(participant.identity)||
    typeof participant.sid!=='string'||!sidPattern.test(participant.sid)||
    participant.permission?.hidden||participant.state===ParticipantInfo_State.DISCONNECTED||
    (participant.kind!=null&&participant.kind!==0 /* LiveKit STANDARD */)) return null;
  return {userId:participant.identity.toLowerCase(),sid:participant.sid};
}


function liveMember(participant) {
  try {
    const id=JSON.parse(participant?.metadata || '{}').member;
    return typeof id==='string'&&uuid.test(id)?id.toLowerCase():null;
  } catch {return null;}
}

const publicParticipant=participant=>!!participant &&
  !participant.permission?.hidden && participant.state!==ParticipantInfo_State.DISCONNECTED &&
  (participant.kind==null || participant.kind===0) && !/^(?:voice-)?monitor-/.test(participant.identity||'');
const ribbonName=(value,fallback)=>typeof value==='string' && value.trim()
  ? value.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,80)||fallback : fallback;

function paymentDetails() {
  const iban = (process.env.GIFT_PAYMENT_IBAN || '').replace(/\s+/g, '').toUpperCase();
  const recipient = (process.env.GIFT_PAYMENT_RECIPIENT || '').trim();
  const bank = (process.env.GIFT_PAYMENT_BANK || '').trim();
  if (!/^TR\d{24}$/.test(iban) || BigInt(iban.slice(4) + '2927' + iban.slice(2, 4)) % 97n !== 1n ||
      !recipient || !bank) return null;
  return { iban, recipient, bank };
}

function createLiveGifts({ db, account, body, service = liveKitRoomService, roomRocket }) {
  let initialized;
  const sending = new Set();
  const cooldowns = new Map();
  const announcements = [];

  function initialize() {
    if (!initialized) initialized = db.query(schema).catch(error => { initialized = null; throw error; });
    return initialized;
  }

  async function level(userId, options) {
    await initialize();
    return readLevel(db,userId,options);
  }

  async function voiceSessionScores(room, participants) {
    if(typeof room!=='string'||(room!==feedbackRoom&&!voiceRoomPattern.test(room))||
      !Array.isArray(participants)||!participants.length) return {};
    const sessions=new Map();
    const ambiguous=new Set();
    for(const participant of participants.slice(0,256)){
      const session=voiceScoreSession(participant);
      if(!session||ambiguous.has(session.userId)) continue;
      if(sessions.has(session.userId)&&sessions.get(session.userId)!==session.sid){
        // A roster with two different SIDs for one identity is not authoritative
        // for that identity until LiveKit returns a single current connection.
        ambiguous.add(session.userId);
        sessions.delete(session.userId);
      }else sessions.set(session.userId,session.sid);
    }
    if(!sessions.size) return {};
    await initialize();
    const {rows}=await db.query(`
      SELECT d.recipient_id,SUM(d.face_value)::text AS points
      FROM unnest($2::uuid[],$3::text[]) AS current_session(user_id,sid)
      JOIN voice_gift_deliveries d
        ON d.recipient_id=current_session.user_id AND d.participant_sid=current_session.sid
      JOIN users u ON u.id=d.recipient_id AND NOT u.blocked
      WHERE d.room=$1 AND d.participant_sid IS NOT NULL AND d.face_value>0
      GROUP BY d.recipient_id
    `,[room,[...sessions.keys()],[...sessions.values()]]);
    return Object.fromEntries(rows.map(row=>[row.recipient_id,row.points]));
  }

  async function liveGifts(req, pathname, reply) {
    if (pathname === '/live-gifts/level' && req.method === 'GET') {
      const id = new URL(req.url, origin).searchParams.get('id');
      if (!uuid.test(id || '')) return reply(400, {error:'Geçersiz profil'});
      const member = (await db.query('SELECT role FROM users WHERE id=$1 AND NOT blocked',[id])).rows[0];
      if (!member) return reply(404, {error:'Üye bulunamadı'});
      return reply(200, {...await level(id,{showcase:true,admin:member.role==='admin'}),rewards,badges,badgeLevels});
    }
    if (pathname === '/live-gifts/announcements') {
      if (req.method !== 'GET') return reply(405, { error: 'Geçersiz işlem' });
      const cutoff = Date.now() - 60_000;
      return reply(200, announcements.filter(item => item.at > cutoff));
    }
    if (req.method !== 'GET' && req.method !== 'POST') return reply(405, { error: 'Geçersiz işlem' });
    if (req.method === 'POST' && req.headers.origin !== origin) return reply(403, { error: 'Geçersiz kaynak' });
    const user = await account(req);
    if (!user) return reply(401, { error: 'Hediye işlemleri için üye girişi gerekli' });
    const admin = user.role === 'admin';
    const payment = paymentDetails();
    const action = pathname.slice('/live-gifts'.length);
    if (action.startsWith('/admin') && !admin) return reply(403, { error: 'Bu işlem yöneticiye özel' });
    await initialize();

    if (req.method === 'GET' && action === '/voice-catalog') {
      const wallet=await db.query('SELECT balance FROM gift_wallets WHERE user_id=$1',[user.id]);
      return reply(200,{gifts,giftXp,balance:wallet.rows[0]?.balance || '0',admin,unlimitedCoins:admin});
    }
    if (req.method === 'GET' && (!action || action === '/topup-options')) {
      const [wallet, orders] = await Promise.all([
        db.query('SELECT balance FROM gift_wallets WHERE user_id=$1', [user.id]),
        db.query('SELECT id,coins,amount_kurus,status,created_at FROM gift_topups WHERE user_id=$1 ORDER BY created_at DESC LIMIT 8', [user.id]),
      ]);
      const options = {
        balance: wallet.rows[0]?.balance || '0', payment, unlimitedCoins:admin,
        packages: [...packages].map(coins => ({ coins, amountKurus: packageAmountKurus(coins) })),
        orders: orders.rows,
      };
      if (action === '/topup-options') return reply(200, options);
      return reply(200, {...options,gifts,giftXp,admin,progress:await level(user.id,{admin})});
    }

    if (req.method === 'GET' && ['/admin','/admin/payments'].includes(action)) {
      const projection = `SELECT t.id,t.user_id,u.public_id,t.coins,t.amount_kurus,t.payment_reference,
        t.receipt IS NOT NULL AS has_receipt,t.created_at,t.status,t.reviewed_at
        FROM gift_topups t JOIN users u ON u.id=t.user_id`;
      const waiting = () => db.query(projection + " WHERE t.status='pending' ORDER BY t.created_at" +
        (action === '/admin' ? ' LIMIT 30' : ''));
      const recent = () => db.query(projection + " WHERE t.status IN ('approved','rejected')" +
        " ORDER BY t.reviewed_at DESC NULLS LAST, t.created_at DESC LIMIT 30");
      if (action === '/admin') return reply(200,(await waiting()).rows);
      const [pending,history] = await Promise.all([waiting(),recent()]);
      return reply(200,{waiting:pending.rows,recent:history.rows});
    }

    if (req.method === 'GET' && action === '/admin/receipt') {
      const id = new URL(req.url, origin).searchParams.get('id');
      if (!uuid.test(id || '')) return reply(400, { error: 'Geçersiz bildirim' });
      const result = await db.query('SELECT receipt FROM gift_topups WHERE id=$1', [id]);
      return reply(200, { receipt: result.rows[0]?.receipt || null });
    }

    if (req.method !== 'POST') return reply(405, { error: 'Geçersiz işlem' });
    const b = (await body(req)) || {};
    if (action === '/level') {
      if (typeof b.badge !== 'string' || !Object.hasOwn(badges,b.badge))
        return reply(400,{error:'Geçersiz rozet'});
      const updated = await setBadge(db,user.id,b.badge,admin);
      return updated ? reply(200,updated) : reply(403,{error:'Bu rozet Lv. '+badgeLevels[b.badge]+' seviyesinde açılır'});
    }
    if (action === '/topup') {
      if (!payment) return reply(503, { error: 'Havale bilgileri henüz tanımlı değil' });
      if (typeof b.reference !== 'string' || !Number.isSafeInteger(b.coins) ||
          !/^[A-Z0-9-]{4,100}$/i.test(b.reference.trim()) ||
          (b.receipt != null && (typeof b.receipt !== 'string' || b.receipt.length > 2_000_000 ||
          !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.receipt))))
        return reply(400, { error: 'Paket, banka işlem numarası veya dekont geçersiz' });
      if (!packages.has(b.coins) || b.amountKurus !== packageAmountKurus(b.coins))
        return reply(409,{error:'Jeton tarifesi güncellendi. Sayfayı yenileyip yeni tutarı kontrol edin.'});
      try {
        return reply(201, await submit(db, user, b.coins, b.reference, b.receipt));
      } catch (error) {
        if (error.code === '23505') return reply(409, { error: 'Bu banka işlem numarası zaten bildirildi' });
        throw error;
      }
    }

    if (action === '/admin/review') {
      if (typeof b.id !== 'string' || !uuid.test(b.id) || typeof b.approve !== 'boolean')
        return reply(400, { error: 'Geçersiz inceleme kararı' });
      try {
        return reply(200, { status: await review(db, user, b.id, b.approve) });
      } catch (error) {
        if (error.message === 'Bekleyen işlem bulunamadı') return reply(409, { error: error.message });
        throw error;
      }
    }

    if (action === '/send') {
      const permanent=b.room===feedbackRoom;
      const voiceRoom = permanent || (typeof b.room === 'string' && voiceRoomPattern.test(b.room));
      if (typeof b.room !== 'string' || (!voiceRoom && !roomPattern.test(b.room)) ||
          typeof b.gift !== 'string' || !Object.hasOwn(gifts, b.gift))
        return reply(400, { error: 'Geçersiz hediye veya yayın' });
      if(!voiceRoom&&(b.recipients!==undefined||(b.recipient!==undefined&&(typeof b.recipient!=='string'||!uuid.test(b.recipient)))))
        return reply(400,{error:'Canlı yayından bir alıcı seç.'});
      const allMics=voiceRoom&&b.recipient==='all-mics';
      const selected=voiceRoom&&!allMics ? (b.recipients ?? [b.recipient]) : [];
      if(voiceRoom&&!allMics&&(!Array.isArray(selected)||selected.length<1||selected.length>20||
        selected.some(id=>typeof id!=='string'||!uuid.test(id))||new Set(selected).size!==selected.length))
        return reply(400,{error:'Odadan 1–20 farklı alıcı seç.'});
      const charge = giftCost(b.gift,admin);
      if ((voiceRoom && b.price!==gifts[b.gift]) || (!voiceRoom && (charge>0||b.price!==undefined) && b.price!==charge)) {
        return reply(409,{error:'Hediye fiyatı değişti. Menüyü yeniden aç.'});
      }
      const timestamp = Date.now();
      if (sending.has(user.id) || (!admin && (cooldowns.get(user.id) || 0) > timestamp))
        return reply(429, { error: 'Yeni bir hediye göndermek için biraz bekleyin' });
      sending.add(user.id);
      try {
        const client = service();
        if (!client) return reply(503, { error: 'Yayın altyapısı hazır değil' });
        const participants = await client.listParticipants(b.room);
        const visibleHostId=permanent?null:b.room.slice(6);
        const host = participants.find(p => p.identity === (voiceRoom ? visibleHostId : 'host-' + b.room.slice(7)));
        const hiddenHost=voiceRoom&&participants.some(p=>p.identity==='voice-monitor-'+visibleHostId);
        const sender = participants.find(p => {
          if (voiceRoom) return p.identity === String(user.id);
          return liveMember(p)===String(user.id);
        });
        if ((!host && !permanent && !hiddenHost) || !sender)
          return reply(409,{error:'Hediye göndermek için aktif odaya veya yayına bağlanın'});
        const liveTarget=!voiceRoom&&(b.recipient===undefined?host:participants.find(p=>liveMember(p)===b.recipient.toLowerCase()));
        const liveRecipientId=!voiceRoom&&(liveTarget===host?host.identity.slice(5):liveMember(liveTarget));
        if(!voiceRoom){
          if(!liveTarget||!uuid.test(liveRecipientId||''))
            return reply(409,{error:'Seçtiğin kişi artık yayında değil. Başka bir alıcı seç.'});
          const active=await db.query('SELECT id FROM users WHERE id=$1 AND NOT blocked',[liveRecipientId]);
          if(!active.rowCount)return reply(409,{error:'Seçtiğin kişi artık erişilebilir değil.'});
        }
        const recipients=allMics ? participants.filter(p=>uuid.test(p.identity)&&(p===host||p.permission?.canPublish)) :
          voiceRoom ? selected.map(id=>participants.find(p=>p.identity===id)).filter(Boolean) : [liveTarget];
        if (voiceRoom) {
          if(!recipients.length||(!allMics&&recipients.length!==selected.length))
            return reply(409,{error:allMics?'Dolu mikrofon koltuğu yok.':'Seçtiğin alıcılardan biri odadan ayrıldı. Alıcıları tekrar seç.'});
          if (allMics && (recipients.length>20 || b.count!==recipients.length))
            return reply(409,{error:'Mikrofon koltukları değişti. Alıcı sayısını kontrol edip tekrar dene.'});
          const ids=[...new Set([...(visibleHostId?[visibleHostId]:[]),...recipients.map(p=>p.identity)])];
          const active=await db.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) AND NOT blocked',[ids]);
          if(active.rowCount!==ids.length)return reply(409,{error:'Oda veya seçtiğin kişiler artık erişilebilir değil.'});
        }

        const senderId=publicParticipant(sender)?String(user.id).toLowerCase():null;
        const ribbonTargets=recipients.map(participant=>{
          const id=voiceRoom?participant.identity:liveRecipientId;
          return publicParticipant(participant)&&uuid.test(id||'')
            ? {id:id.toLowerCase(),name:ribbonName(participant.name,voiceRoom?'Üye':'Yayıncı')}
            : {id:null,name:'Gizli üye'};
        });
        const ribbonVisible=!!senderId&&ribbonTargets.every(target=>target.id);
        const ribbonFields={
          source:voiceRoom?'voice':'live',
          sender:senderId?ribbonName(sender.name,'Üye'):'Gizli üye',
          ...(senderId?{senderId,member:senderId}:{}),
          recipients:ribbonTargets.slice(0,3).filter(target=>target.id),
          recipientCount:ribbonTargets.length
        };
        if(allMics)ribbonFields.recipient='Tüm mikrofonlar ('+recipients.length+' kişi)';
        else if(voiceRoom&&recipients.length>1){
          const names=ribbonTargets.slice(0,2).map(target=>target.name.slice(0,28));
          ribbonFields.recipient=names.join(', ')+(ribbonTargets.length>2?' +'+(ribbonTargets.length-2):'');
        }else{
          ribbonFields.recipient=ribbonTargets[0].name;
          if(ribbonTargets[0].id)ribbonFields.recipientId=ribbonTargets[0].id;
        }
        const rocketContext=voiceRoom&&charge>0&&roomRocket
          ? await roomRocket.context(client,b.room,sender).catch(error=>{
            if(!error.status)console.error('Room rocket context:',error.code||error.name);
            return null;
          }) : null;
        let event;
        const result = await spend(db, user, b.gift, async ({id,xp,cost},transaction,index)=>{
          const recipient=recipients[index];
          const publisherId=voiceRoom ? (recipient===host||recipient.permission?.canPublish ? recipient.identity : null) : (recipient===host?liveRecipientId:null);
          const quota=admin ? gifts[b.gift]/2 : cost;
          if(publisherId&&quota>0){
            await transaction.query(`INSERT INTO broadcaster_quota(gift_id,recipient,points,guild_id)
              VALUES($1,$2,$3,(SELECT guild_id FROM broadcaster_guild_members WHERE user_id=$2))`,[id,publisherId,quota]);
          }
          if(voiceRoom){
            const session=voiceScoreSession(recipient);
            await transaction.query(`
              INSERT INTO voice_gift_deliveries(gift_id,room,recipient_id,participant_sid,face_value)
              VALUES($1,$2,$3,$4,$5)
            `.trim(),[id,b.room,recipient.identity,session?.sid??null,session?gifts[b.gift]:null]);
          }
          else await transaction.query('INSERT INTO live_gift_deliveries(gift_id,room,recipient_id) VALUES($1,$2,$3)',[id,b.room,liveRecipientId]);
          if(index!==recipients.length-1)return;
          if(rocketContext){
            await transaction.query('SAVEPOINT room_rocket_gift');
            try{await roomRocket.count(transaction,rocketContext,charge*recipients.length)}
            catch(error){
              await transaction.query('ROLLBACK TO SAVEPOINT room_rocket_gift');
              console.error('Room rocket gift:',error.code||error.name);
            }
            await transaction.query('RELEASE SAVEPOINT room_rocket_gift');
          }
          const progress=await readLevel(transaction,user.id,{admin});
          event={progress,id,xp:xp*recipients.length,type:'gift',gift:b.gift,...ribbonFields};
        },{quantity:recipients.length});
        event.at=Date.now();
        const announceVoice = voiceRoom && (permanent || await db.query(
          'SELECT password_hash IS NOT NULL AS locked FROM voice_room_settings WHERE owner_id=$1',
          [visibleHostId]
        ).then(result=>result.rows[0]?.locked===false).catch(()=>false));
        if (ribbonVisible && (!voiceRoom || announceVoice)) {
          const {member,...publicFields}=ribbonFields;
          announcements.push({id:event.id,gift:event.gift,at:event.at,...publicFields});
        }
        // Hold neither the transaction nor its success response hostage to the
        // transport. A rolled-back payment must never emit a visible gift.
        try{
          await client.sendData(b.room,Buffer.from(JSON.stringify(event)),DataPacket_Kind.RELIABLE,{topic:'alsat360.gift'});
        }catch(error){
          console.error('Gift room delivery:',error.code || error.message);
        }
        if (announcements.length > 64) announcements.shift();
        if (!admin) {
          const until = Date.now() + (result.cost === 0 ? 10_000 : 1500);
          cooldowns.set(user.id, until);
          setTimeout(() => { if (cooldowns.get(user.id) === until) cooldowns.delete(user.id); }, until - Date.now()).unref();
        }
        return reply(200, { event, cost: result.cost, xp:result.xp });
      } catch (error) {
        if (error.message === 'Yetersiz bakiye') return reply(409, { error: error.message });
        throw error;
      } finally {
        sending.delete(user.id);
      }
    }
    return reply(404, { error: 'Hediye işlemi bulunamadı' });
  }
  liveGifts.paidEntryAccess = async userId => {
    await initialize();
    return readPaidEntryAccess(db,userId);
  };
  liveGifts.level = level;
  liveGifts.voiceSessionScores = voiceSessionScores;
  liveGifts.initialize = initialize;
  return liveGifts;
}
module.exports = { createLiveGifts, paymentDetails };
