'use strict';
const {randomUUID,randomInt}=require('node:crypto');
const {ParticipantInfo_State}=require('livekit-server-sdk');
const {memberId,roomPublicId}=require('./room-presence');
const feedback='voice-feedback';
const thresholds=[1_000_000,3_000_000,5_000_000];
const capacity=[20,3,0];
const entryNames={spotlight:'Buz Kaplanı',gold:'Kehribar Kobra',aurora:'Gece Akrebi',eclipse:'Köz Muhafızı',management:'Altın Yele'};
const voiceNames={'voice-stardust':'Yıldız Tozu','voice-aurora':'Kuzey Işıkları'};
const paidEntries=Object.keys(entryNames).filter(id=>id!=='management');
const voiceItems=Object.keys(voiceNames);
const isRoom=room=>typeof room==='string' && (room===feedback || (room.startsWith('voice-')&&memberId.test(room.slice(6))));
const validCode=code=>/^S-(?:0|[1-9][0-9]{0,18})$/.test(code) && BigInt(code.slice(2))<=9223372036854775807n;
const iso=date=>new Date(date).toISOString();
const randomItem=items=>items[randomInt(items.length)];
const publicLabel=(value,fallback)=>String(value||fallback).replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,80)||fallback;
function participantId(p,{hidden=false}={}){
  if(typeof p?.identity!=='string'||(p.kind!=null&&p.kind!==0)||
      (p.state!=null&&p.state!==ParticipantInfo_State.ACTIVE))return null;
  if(!hidden&&(p.permission?.hidden||p.identity.startsWith('voice-monitor-')))return null;
  const id=p.identity.replace(/^voice-monitor-/,'');
  return memberId.test(id)?id.toLowerCase():null;
}
function sessionSid(room){
  return typeof room?.sid==='string'&&/^RM_[A-Za-z0-9_-]{1,125}$/.test(room.sid)?room.sid:null;
}
const schema=`
  CREATE TABLE IF NOT EXISTS room_rocket_progress(
    room text NOT NULL, session_sid text NOT NULL,
    points integer NOT NULL CHECK(points BETWEEN 0 AND 5000000),
    PRIMARY KEY(room,session_sid)
  );
  CREATE TABLE IF NOT EXISTS room_rocket_events(
    id uuid PRIMARY KEY, room text NOT NULL, session_sid text NOT NULL, owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
    tier integer NOT NULL CHECK(tier BETWEEN 1 AND 3),
    public_at_launch boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz NOT NULL DEFAULT (statement_timestamp()+INTERVAL '5 minutes'),
    slots integer NOT NULL CHECK(slots BETWEEN 0 AND 20),
    UNIQUE(room,session_sid,tier)
  );
  CREATE INDEX IF NOT EXISTS room_rocket_recent_idx ON room_rocket_events(expires_at DESC) WHERE public_at_launch;
  CREATE TABLE IF NOT EXISTS room_rocket_awards(
    event_id uuid NOT NULL REFERENCES room_rocket_events(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    coins integer NOT NULL CHECK(coins IN (0,500)), category text, item_id text,
    granted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz,
    PRIMARY KEY(event_id,user_id),
    CHECK ((coins=500 AND category IS NULL AND item_id IS NULL AND expires_at IS NULL)
       OR (coins=0 AND category IS NOT NULL AND category IN ('entry','voice')
           AND item_id IS NOT NULL AND expires_at=granted_at+INTERVAL '1 hour'))
  );
  CREATE INDEX IF NOT EXISTS room_rocket_active_awards_idx ON room_rocket_awards(user_id,category,item_id,expires_at DESC) WHERE expires_at IS NOT NULL;
  CREATE TABLE IF NOT EXISTS room_rocket_equipment(
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category text NOT NULL CHECK(category IN ('entry','voice')),
    item_id text,
    PRIMARY KEY(user_id,category)
  );
`;
class RocketError extends Error{
  constructor(status,message){super(message);this.status=status;}
}
function createRoomRocket({db,account,body,service,ensureSettings,initializeWallet,origin}){
  let ready;
  const init=()=>ready ||= db.query(schema).catch(error=>{ready=null;throw error;});
  const pulse=new Map();
  function media(client,room,{fresh=false}={}){
    const existing=pulse.get(room);
    if(!fresh&&existing?.until>Date.now())return existing.request;
    const request=Promise.all([
      client.listRooms([room]).then(rooms=>sessionSid(rooms.find(r=>r.name===room))),
      client.listParticipants(room).catch(error=>{
        if(error.status===404||error.code==='not_found')return [];
        throw error;
      })
    ]).then(([sid,participants])=>({sid,participants}));
    if(!fresh){
      const record={request,until:Date.now()+1200};
      pulse.set(room,record);
      const forget=()=>{if(pulse.get(room)===record)pulse.delete(room)};
      setTimeout(forget,1300).unref();
      request.catch(forget);
    }
    return request;
  }
  async function roomInfo(requested){
    if(requested==='S-0'||requested===feedback)return {room:feedback,code:'S-0',name:'Yönetim Feedback',locked:false,owner:null};
    if(!isRoom(requested)&&!validCode(requested))throw new RocketError(404,'Sesli oda bulunamadı.');
    await ensureSettings();
    const byRoom=isRoom(requested);
    const {rows:[row]}=await db.query(`
      SELECT u.id,u.public_id,u.role,u.username,s.title,s.is_open,s.password_hash IS NOT NULL AS locked
      FROM users u LEFT JOIN voice_room_settings s ON s.owner_id=u.id
      WHERE NOT u.blocked AND ${byRoom?'u.id=$1':'u.public_id=$1::bigint'}
    `,[requested.slice(byRoom?6:2)]);
    if(!row||row.is_open===false)throw new RocketError(404,'Sesli oda şu anda açık değil.');
    return {room:'voice-'+row.id,code:roomPublicId('voice',row.public_id),name:publicLabel(row.title,row.role==='admin'?'ARAS':row.username||'Sesli oda'),locked:row.locked,owner:row.id};
  }
  async function context(client,room,sender){
    // Do not let an unavailable celebration context stop ordinary gifting.
    const info=await roomInfo(room);
    const {sid,participants}=await media(client,room,{fresh:true});
    if(!sid||!participants.some(p=>p.identity===sender.identity&&p.sid===sender.sid&&participantId(p)))return null;
    await init();
    return {...info,sid,occupants:[...new Set(participants.map(p=>participantId(p,{hidden:true})).filter(Boolean))]};
  }
  async function count(tx,snapshot,points){
    if(!snapshot||!Number.isSafeInteger(points)||points<=0)return;
    const {room,sid,owner,locked,occupants}=snapshot;
    const {rows:[p]}=await tx.query(`
      INSERT INTO room_rocket_progress(room,session_sid,points)
      VALUES($1,$2,LEAST(5000000,$3::integer))
      ON CONFLICT(room,session_sid) DO UPDATE SET points=LEAST(5000000,room_rocket_progress.points+$3::integer)
      WHERE room_rocket_progress.points<5000000
      RETURNING points
    `,[room,sid,points]);
    if(!p)return;
    // The progress row serializes competing gifts. Unique session/tier bans duplicate blasts.
    for(let index=0;index<thresholds.length;index++){
      if(p.points<thresholds[index]||p.points-points>=thresholds[index])continue;
      const tier=index+1;
      const {rows:[event]}=await tx.query(`
        INSERT INTO room_rocket_events(id,room,session_sid,owner_id,tier,public_at_launch,slots)
        VALUES($1,$2,$3,$4,$5,NOT $6::boolean AND ($4::uuid IS NULL OR NOT EXISTS(
          SELECT 1 FROM voice_room_settings WHERE owner_id=$4 AND (password_hash IS NOT NULL OR is_open=false))),$7)
        ON CONFLICT(room,session_sid,tier) DO NOTHING RETURNING id
      `,[randomUUID(),room,sid,owner,tier,locked,capacity[index]]);
      if(!event||tier!==3||!occupants.length)continue;
      await tx.query(`
        INSERT INTO room_rocket_awards(event_id,user_id,coins,category,item_id,expires_at)
        SELECT $1,u.id,0,'voice',choice.item,statement_timestamp()+INTERVAL '1 hour'
        FROM unnest($2::uuid[],$3::text[]) AS choice(id,item) JOIN users u ON u.id=choice.id
        WHERE NOT u.blocked AND NOT EXISTS(
          SELECT 1 FROM delegated_account_bans b WHERE b.target_id=u.id AND b.expires_at>statement_timestamp())
        ON CONFLICT DO NOTHING
      `,[event.id,occupants,occupants.map(()=>randomItem(voiceItems))]);
    }
  }
  function eventPayload(row,info){
    return {id:row.id,tier:row.tier,room:info.room,roomCode:info.code,roomName:info.name,
      createdAt:iso(row.created_at),expiresAt:iso(row.expires_at)};
  }
  let recentFeed;
  async function readFeed(){
    await ensureSettings();await init();
    const {rows}=await db.query(`
      SELECT e.*,u.public_id,u.username,u.role,s.title
      FROM room_rocket_events e LEFT JOIN users u ON u.id=e.owner_id
      LEFT JOIN voice_room_settings s ON s.owner_id=u.id
      WHERE e.public_at_launch AND e.expires_at>statement_timestamp()
        AND (e.room='voice-feedback' OR (NOT u.blocked AND s.is_open IS NOT FALSE AND s.password_hash IS NULL))
      ORDER BY e.created_at DESC,e.tier DESC LIMIT 24
    `);
    if(!rows.length)return {events:[]};
    const client=service();
    if(!client)return {events:[]};
    const active=new Map((await client.listRooms([...new Set(rows.map(row=>row.room))]))
      .filter(room=>room.numParticipants==null||room.numParticipants>0)
      .map(room=>[room.name,sessionSid(room)]));
    return {events:rows.filter(row=>active.get(row.room)===row.session_sid)
      .map(row=>eventPayload(row,{room:row.room,code:roomPublicId('voice',row.public_id??0),name:row.room===feedback?'Yönetim Feedback':publicLabel(row.title,row.role==='admin'?'ARAS':row.username||'Sesli oda')}))};
  }
  function feed(){
    if(recentFeed?.until>Date.now())return recentFeed.promise;
    const result={promise:readFeed(),until:Date.now()+1250};
    recentFeed=result;
    result.promise.catch(()=>{if(recentFeed===result)recentFeed=null});
    return result.promise;
  }
  async function state(user,info,context){
    const {sid,participants}=context;
    if(!sid||!participants.some(p=>participantId(p,{hidden:true})===user.id))
      throw new RocketError(403,'Roketi görmek için odaya bağlan.');
    const {rows:[progress]}=await db.query('SELECT points FROM room_rocket_progress WHERE room=$1 AND session_sid=$2',[info.room,sid]);
    const points=progress?.points||0;
    const tier=thresholds.filter(t=>points>=t).length;
    const threshold=thresholds[tier]??thresholds.at(-1);
    const {rows}=await db.query(`
      SELECT e.*,a.user_id IS NOT NULL AS claimed,a.item_id
      FROM room_rocket_events e LEFT JOIN room_rocket_awards a ON a.event_id=e.id AND a.user_id=$3
      WHERE e.room=$1 AND e.session_sid=$2 AND e.expires_at>statement_timestamp()
      ORDER BY e.tier
    `,[info.room,sid,user.id]);
    const visible=participants.some(p=>participantId(p)===user.id);
    return {points,tier,nextTier:tier<3?tier+1:null,threshold,percent:Math.min(100,Math.floor(points/threshold*100)),
      events:rows.map(row=>({...eventPayload(row,info),remaining:row.slots,claimed:row.claimed,
        eligible:row.tier<3&&visible&&!row.claimed&&row.slots>0,earnedEffect:voiceNames[row.item_id]||null}))};
  }
  function awardPayload(tier,row){
    return {tier,coins:row.coins,effectId:row.item_id,effectName:entryNames[row.item_id]||voiceNames[row.item_id]||null,expiresAt:row.expires_at?iso(row.expires_at):null};
  }
  async function claim(user,info,context,id){
    const {sid,participants}=context;
    if(!sid||!participants.some(p=>participantId(p)===user.id))
      throw new RocketError(403,'Ödülü almak için sesli odaya görünür olarak katıl.');
    await initializeWallet();
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      const {rows:[event]}=await c.query(`
        SELECT id,tier,slots,expires_at FROM room_rocket_events
        WHERE id=$1 AND room=$2 AND session_sid=$3 FOR UPDATE
      `,[id,info.room,sid]);
      if(!event||event.tier===3)throw new RocketError(404,'Alınabilir roket ödülü bulunamadı.');
      const {rows:[old]}=await c.query('SELECT coins,item_id,expires_at FROM room_rocket_awards WHERE event_id=$1 AND user_id=$2',[id,user.id]);
      let result=old;
      if(!result){
        if(!event.slots)throw new RocketError(409,'Bu ödülün tüm zarfları alındı.');
        const remaining=await c.query('UPDATE room_rocket_events SET slots=slots-1 WHERE id=$1 AND slots>0 AND expires_at>clock_timestamp()',[id]);
        if(!remaining.rowCount)throw new RocketError(409,'Ödülün süresi doldu.');
        const coins=event.tier===1?500:0;
        const effect=coins?null:randomItem(paidEntries);
        const {rows:[award]}=await c.query(`
          INSERT INTO room_rocket_awards(event_id,user_id,coins,category,item_id,expires_at)
          SELECT $1,u.id,$3::integer,CASE WHEN $4::text IS NULL THEN NULL ELSE 'entry' END,$4,
            CASE WHEN $4 IS NULL THEN NULL ELSE statement_timestamp()+INTERVAL '1 hour' END
          FROM users u WHERE u.id=$2 AND NOT u.blocked AND NOT EXISTS(
            SELECT 1 FROM delegated_account_bans b WHERE b.target_id=u.id AND b.expires_at>statement_timestamp())
          RETURNING coins,item_id,expires_at
        `,[id,user.id,coins,effect]);
        if(!award)throw new RocketError(403,'Bu hesap ödül alamaz.');
        result=award;
        if(coins){
          const wallet=await c.query(`
            INSERT INTO gift_wallets(user_id,balance) VALUES($1,$2)
            ON CONFLICT(user_id) DO UPDATE SET balance=gift_wallets.balance+EXCLUDED.balance
            WHERE gift_wallets.balance<=9007199254740991-EXCLUDED.balance
          `,[user.id,coins]);
          if(!wallet.rowCount)throw new RocketError(409,'Jeton bakiyen güvenli sınırda.');
          await c.query("INSERT INTO gift_ledger(id,user_id,delta,reason,actor_id) VALUES($1,$2,$3,'room_rocket',$2)",[randomUUID(),user.id,coins]);
        }
      }
      await c.query('COMMIT');
      return awardPayload(event.tier,result);
    }catch(error){try{await c.query('ROLLBACK')}catch{}throw error}finally{c.release()}
  }
  async function inventory(userId,sql=db){
    await init();
    const {rows}=await sql.query(`
      SELECT a.category,a.item_id,max(a.expires_at) AS expires_at,(q.item_id IS NOT DISTINCT FROM a.item_id) AS equipped
      FROM room_rocket_awards a LEFT JOIN room_rocket_equipment q ON q.user_id=a.user_id AND q.category=a.category
      WHERE a.user_id=$1 AND a.expires_at>statement_timestamp()
      GROUP BY a.category,a.item_id,q.item_id
    `,[userId]);
    return rows.map(row=>({id:row.item_id,category:row.category,name:entryNames[row.item_id]||voiceNames[row.item_id],
      expiresAt:iso(row.expires_at),equipped:row.equipped,source:'rocket'}));
  }
  async function clearVoice(tx,id){
    await tx.query("DELETE FROM room_rocket_equipment WHERE user_id=$1 AND category='voice'",[id]);
  }
  async function equipment(ids,category,sql=db){
    if(!ids.length)return {};
    await init();
    const {rows}=await sql.query(`
      SELECT q.user_id,q.item_id,max(a.expires_at) AS expires_at
      FROM room_rocket_equipment q LEFT JOIN room_rocket_awards a ON a.user_id=q.user_id
       AND a.category=q.category AND a.item_id=q.item_id AND a.expires_at>statement_timestamp()
      WHERE q.user_id=ANY($1::uuid[]) AND q.category=$2
      GROUP BY q.user_id,q.item_id
    `,[ids,category]);
    return Object.fromEntries(rows.map(row=>[row.user_id,{id:row.item_id,expiresAt:row.expires_at?iso(row.expires_at):null}]));
  }
  async function handle(req,url,reply){
    try{
      const user=await account(req);
      if(!user)throw new RocketError(401,'Giriş gerekli.');
      if(url==='/api/room-rocket/feed'&&req.method==='GET')return reply(200,await feed());
      const match=/^\/api\/room-rocket\/([A-Za-z0-9-]+)(\/claim)?$/.exec(url);
      if(!match)throw new RocketError(404,'Roket işlemi bulunamadı.');
      const taking=Boolean(match[2]);
      if(req.method!==(taking?'POST':'GET'))throw new RocketError(405,'Geçersiz istek.');
      if(taking&&req.headers.origin!==origin)throw new RocketError(403,'Geçersiz kaynak.');
      let input;
      if(taking){
        try{input=await body(req,4096)}catch{throw new RocketError(400,'Geçersiz ödül isteği.')}
        if(typeof input?.eventId!=='string'||!memberId.test(input.eventId))throw new RocketError(400,'Geçersiz ödül.');
      }
      const info=await roomInfo(match[1]);
      const client=service();
      if(!client)throw new RocketError(503,'Oda altyapısı hazır değil.');
      await init();
      const session=await media(client,info.room,{fresh:taking});
      return reply(200,taking?await claim(user,info,session,input.eventId):await state(user,info,session));
    }catch(error){
      if(error instanceof RocketError)return reply(error.status,{error:error.message});
      throw error;
    }
  }
  return {init,handle,context,count,inventory,equipment,clearVoice};
}
module.exports={createRoomRocket,entryNames,voiceNames,thresholds};
