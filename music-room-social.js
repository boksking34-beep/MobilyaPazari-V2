'use strict';

const {getMusicRoomNow}=require('./music-room-program');
const {progressFromXp,voicePerks}=require('./gift-levels');
const videoReactions=require('./voice-reaction-catalog');
const {banMessage}=require('./staff-runtime');
const system={id:'partygo-dj',name:getMusicRoomNow().dj.name,kind:'system',avatar:null};
const chatWindowMs=300000;
const windowStart=now=>Math.floor(now/chatWindowMs)*chatWindowMs;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const roomSocialSchema = `
  CREATE TABLE IF NOT EXISTS music_room_listeners (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    tab_id uuid NOT NULL,
    seen_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS music_room_visits (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tab_id uuid NOT NULL,
    joined_at timestamptz NOT NULL,
    seen_at timestamptz NOT NULL,
    PRIMARY KEY (user_id,tab_id)
  );
  CREATE INDEX IF NOT EXISTS music_room_visits_seen_idx ON music_room_visits(seen_at);
  CREATE TABLE IF NOT EXISTS music_room_hidden (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS music_room_removed (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS music_room_chat (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 280),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
  );
  ALTER TABLE music_room_chat ADD COLUMN IF NOT EXISTS reaction_kind text CHECK (reaction_kind IN ('emoji','video'));
  CREATE INDEX IF NOT EXISTS music_room_chat_author_time_idx ON music_room_chat(author_id,created_at DESC);
  CREATE INDEX IF NOT EXISTS music_room_chat_time_idx ON music_room_chat(created_at);
`;
const eligible = `NOT u.blocked AND NOT EXISTS (
  SELECT 1 FROM delegated_account_bans b WHERE b.target_id=u.id AND b.expires_at>statement_timestamp()
)`;
const visible = `${eligible} AND NOT EXISTS (
  SELECT 1 FROM member_blocks b WHERE (b.actor=$1 AND b.target=u.id) OR (b.actor=u.id AND b.target=$1)
)`;
const roomPresent = `l.seen_at>statement_timestamp()-interval '50 seconds' AND NOT EXISTS (
  SELECT 1 FROM music_room_hidden h WHERE h.user_id=u.id
) AND NOT EXISTS (
  SELECT 1 FROM music_room_removed k WHERE k.user_id=u.id AND k.expires_at>statement_timestamp()
)`;
const staffExpression = `CASE WHEN u.role='admin' THEN 'management' WHEN m.user_id IS NOT NULL THEN 'moderator' END`;
const name = `CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(NULLIF(u.username,''),'Üye '||u.public_id::text,'Üye') END`;
const avatar = `EXISTS(SELECT 1 FROM member_profiles p WHERE p.user_id=u.id AND p.avatar LIKE 'data:image/%')`;
const profileAvatar=row=>row.photo?'/profile/avatar?id='+row.id:null;
const person = (row,level) => ({id:row.id,name:row.name,avatar:profileAvatar(row),
  level:row.staff?null:level,staff:row.staff||null});
function createMusicRoomSocial({db,account,body,origin,memberSocial,initializeWallet,moderation,onAccountBanned}){
  let ready, nextCleanup=0, cleanupTimer;
  const levels=new Map(), vipRanks=new Map();
  async function reactionOptions(user){
    const now=Date.now();
    const isManagement=user.role==='admin';
    const cached=vipRanks.get(user.id);
    let vip=cached?.value||0;
    if(!cached||cached.expires<=now){
      vip=await memberSocial.vipFor(user).catch(()=>0);
      vipRanks.delete(user.id);
      if(vipRanks.size>=500)vipRanks.delete(vipRanks.keys().next().value);
      vipRanks.set(user.id,{value:vip,expires:now+20000});
    }
    return voicePerks(isManagement?180:levels.get(user.id)?.value??1,vip).reactions;
  }
  const prepare = () => ready ||= Promise.all([db.query(roomSocialSchema),memberSocial.init()])
    .catch(error=>{ready=null;throw error;});

  async function clean(){
    const now=Date.now();
    if(now<nextCleanup)return;
    const cutoff=windowStart(now);
    nextCleanup=cutoff+chatWindowMs;
    try{
      await db.query('DELETE FROM music_room_chat WHERE created_at < $1::timestamptz',[new Date(cutoff)]);
      await db.query("DELETE FROM music_room_visits WHERE seen_at < statement_timestamp()-interval '5 minutes'");
      await db.query("DELETE FROM music_room_listeners WHERE seen_at < statement_timestamp()-interval '5 minutes'");
      await db.query("DELETE FROM music_room_removed WHERE expires_at < statement_timestamp()");
    }catch(error){nextCleanup=0;throw error;}
  }
  function scheduleCleanup(){
    if(cleanupTimer)return;
    const now=Date.now();
    cleanupTimer=setTimeout(async()=>{
      cleanupTimer=null;
      try{await clean();}
      catch(error){console.error('Uyku Odası sohbet temizliği:',error.code||error.name);}
      finally{scheduleCleanup();}
    },Math.max(100,windowStart(now)+chatWindowMs-now+30));
    cleanupTimer.unref();
  }
  async function rank(rows){
    const now=Date.now();
    const missing=rows.filter(row=>row.staff!=='management'&&(levels.get(row.id)?.expires||0)<=now).map(row=>row.id);
    const current=new Map();
    if(missing.length){
      await initializeWallet();
      const {rows:xp}=await db.query(`
        WITH gifts AS (
          SELECT user_id,delta,created_at,gift_xp,uses_level_curve,uses_hard_curve
          FROM gift_ledger WHERE reason='gift' AND user_id=ANY($1::uuid[])
        ), old_daily AS (
          SELECT user_id,delta,(created_at AT TIME ZONE 'Europe/Istanbul')::date AS sent_day,count(*) AS qty
          FROM gifts WHERE gift_xp IS NULL GROUP BY 1,2,3
        ), old_totals AS (
          SELECT user_id,sum(CASE WHEN delta=0 THEN least(qty,3) ELSE qty END)*10 AS old_xp
          FROM old_daily GROUP BY user_id
        ), new_totals AS (
          SELECT user_id,
            sum(gift_xp) FILTER (WHERE NOT uses_level_curve) AS previous_xp,
            sum(gift_xp) FILTER (WHERE uses_level_curve AND NOT uses_hard_curve) AS gained_xp,
            sum(gift_xp) FILTER (WHERE uses_hard_curve) AS hard_xp
          FROM gifts GROUP BY user_id
        )
        SELECT keys.id, COALESCE(o.old_xp,0)+COALESCE(n.previous_xp,0) AS previous_xp,
               COALESCE(n.gained_xp,0) AS gained_xp, COALESCE(n.hard_xp,0) AS hard_xp
        FROM unnest($1::uuid[]) AS keys(id)
        LEFT JOIN old_totals o ON o.user_id=keys.id LEFT JOIN new_totals n ON n.user_id=keys.id
      `,[missing]);
      for(const row of xp){
        const value=progressFromXp(Number(row.previous_xp),Number(row.gained_xp),Number(row.hard_xp)).level;
        current.set(row.id,value);
        levels.delete(row.id);
        if(levels.size>=800)levels.delete(levels.keys().next().value);
        levels.set(row.id,{value,expires:now+15000});
      }
    }
    return rows.map(row=>({row,level:row.staff==='management'?180:current.get(row.id)??levels.get(row.id)?.value??1}))
      .sort((a,b)=>b.level-a.level||a.row.name.localeCompare(b.row.name,'tr')||a.row.id.localeCompare(b.row.id))
      .map(({row,level})=>person(row,level));
  }
  async function removed(id){
    await prepare();
    const {rows}=await db.query('SELECT 1 FROM music_room_removed WHERE user_id=$1 AND expires_at>statement_timestamp()',[id]);
    return Boolean(rows.length);
  }
  async function hidden(id){
    return Boolean((await db.query('SELECT 1 FROM music_room_hidden WHERE user_id=$1',[id])).rows.length);
  }
  async function inTransaction(fn){
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      const result=await fn(c);
      await c.query('COMMIT');
      return result;
    }catch(error){try{await c.query('ROLLBACK');}catch{}throw error;}
    finally{c.release();}
  }
  async function snapshot(user,staff,tab){
    const id=user.id, start=windowStart(Date.now());
    const [list,feed,visit]=await Promise.all([
      db.query(`SELECT u.id,${name} AS name,${avatar} AS photo,
          ${staffExpression} AS staff
        FROM music_room_listeners l JOIN users u ON u.id=l.user_id
        LEFT JOIN delegated_room_moderators m ON m.user_id=u.id
        WHERE ${roomPresent} AND ${visible}`,[id]),
      db.query(`SELECT u.id,${name} AS name,${avatar} AS photo,c.id::text AS message_id,c.message,c.created_at,c.reaction_kind,${staffExpression} AS staff
        FROM music_room_chat c JOIN users u ON u.id=c.author_id
        LEFT JOIN delegated_room_moderators m ON m.user_id=u.id
        JOIN music_room_visits v ON v.user_id=$1 AND v.tab_id=$2
          AND v.seen_at>statement_timestamp()-interval '50 seconds'
        WHERE c.created_at>=GREATEST(v.joined_at,$3::timestamptz) AND ${visible}
        ORDER BY c.id DESC LIMIT 40`,[id,tab,new Date(start)]),
      db.query(`SELECT joined_at FROM music_room_visits WHERE user_id=$1 AND tab_id=$2
        AND seen_at>statement_timestamp()-interval '50 seconds'`,[id,tab])
    ]);
    const listeners=[...(await rank(list.rows)),system];
    const isHidden=staff?await hidden(id):false;
    const messages=feed.rows.reverse().map(row=>({
      id:row.message_id,authorId:row.id,name:row.name,avatar:profileAvatar(row),text:row.message,at:row.created_at,
      staff:row.staff||null,kind:row.reaction_kind||null
    }));
    const serverNow=Date.now();
    const reactions=messages.filter(message=>message.kind&&serverNow-Date.parse(message.at)<=4500)
      .map(message=>({id:message.id,userId:message.authorId,kind:message.kind,key:message.text,at:Date.parse(message.at)}));
    const chatWindow=windowStart(serverNow),chatJoinedAt=visit.rows.length?Date.parse(visit.rows[0].joined_at):null;
    const within=m=>chatJoinedAt!==null&&Date.parse(m.at)>=Math.max(chatWindow,chatJoinedAt);
    return {self:id,staff,hidden:isHidden,listeners,chatWindow,chatJoinedAt,serverNow,
      messages:messages.filter(within),
      reactions:reactions.filter(r=>chatJoinedAt!==null&&r.at>=Math.max(chatWindow,chatJoinedAt)),
      reactionOptions:isHidden?[]:await reactionOptions(user)};
  }
  async function handle(req,url,reply){
    if(url==='/api/music-room/listeners'){
      if(req.method!=='GET')return reply(405,{error:'Geçersiz işlem.'});
      const user=await account(req);
      if(!user)return reply(401,{error:'Üyelik oturumun açık değil.'});
      await prepare();
      const {rows}=await db.query(`SELECT count(*)::int AS people
        FROM music_room_listeners l JOIN users u ON u.id=l.user_id
        WHERE ${roomPresent} AND ${visible}`,[user.id]);
      return reply(200,{people:rows[0].people,system:1});
    }
    if(!['/api/music-room/social','/api/music-room/chat','/api/music-room/reaction','/api/music-room/leave','/api/music-room/visibility','/api/music-room/moderate'].includes(url))return reply(404,{error:'İşlem bulunamadı.'});
    if(req.method!=='POST')return reply(405,{error:'Geçersiz işlem.'});
    if(req.headers.origin!==origin)return reply(403,{error:'Geçersiz kaynak.'});
    const user=await account(req);
    if(!user)return req.temporaryBanExpiresAt
      ? reply(403,{code:'ACCOUNT_BANNED',error:banMessage(req.temporaryBanExpiresAt)})
      : reply(401,{error:'Üyelik oturumun açık değil.'});
    let input;
    try { input=await body(req,4096); } catch { return reply(400,{error:'Geçersiz istek.'}); }
    if(typeof input?.tab!=='string'||!uuid.test(input.tab))return reply(400,{error:'Geçersiz oda oturumu.'});
    const args=[user.id,input.tab];
    await prepare();
    if(url.endsWith('/leave')){
      await db.query('DELETE FROM music_room_visits WHERE user_id=$1 AND tab_id=$2',args);
      await db.query(`DELETE FROM music_room_listeners WHERE user_id=$1 AND tab_id=$2
        AND NOT EXISTS(SELECT 1 FROM music_room_visits WHERE user_id=$1 AND seen_at>statement_timestamp()-interval '50 seconds')`,args);
      return reply(200,{ok:true});
    }
    if(await removed(user.id))return reply(403,{code:'ROOM_REMOVED',error:'Uyku Odası’ndan çıkarıldın. 1 dakika sonra yeniden girebilirsin.'});
    if(url.endsWith('/visibility')||url.endsWith('/moderate')){
      try {
        const role=await moderation.getRole(user.id);
        if(!role)return reply(403,{error:'Bu işlem Yönetim ve ADMİN hesaplarına özel.'});
        const joined=await db.query(`SELECT 1 FROM music_room_listeners WHERE user_id=$1
          AND seen_at>statement_timestamp()-interval '50 seconds'`,[user.id]);
        if(!joined.rows.length)return reply(409,{error:'Önce Uyku Odası’na bağlan.'});
        if(url.endsWith('/visibility')){
          if(typeof input.hidden!=='boolean')return reply(400,{error:'Geçersiz görünürlük ayarı.'});
          await inTransaction(async c=>{
            await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);
            const {rows:[actor]}=await c.query(`SELECT ${staffExpression} AS staff
              FROM users u LEFT JOIN delegated_room_moderators m ON m.user_id=u.id
              WHERE u.id=$1 AND ${eligible}`,[user.id]);
            if(!actor?.staff)throw Object.assign(new Error('Yetki yok.'),{status:403});
            if(input.hidden)await c.query('INSERT INTO music_room_hidden(user_id) VALUES($1) ON CONFLICT DO NOTHING',[user.id]);
            else await c.query('DELETE FROM music_room_hidden WHERE user_id=$1',[user.id]);
          });
          return reply(200,{hidden:input.hidden});
        }
        const target=typeof input.target==='string'?input.target.toLowerCase():'';
        if(!uuid.test(target)||target===user.id)return reply(400,{error:'Geçersiz üye.'});
        const action=input.action;
        if(!['kick','temporary-ban','permanent-ban'].includes(action))return reply(400,{error:'Geçersiz moderasyon işlemi.'});
        if(action==='temporary-ban'&&![2,24].includes(input.hours))return reply(400,{error:'Uzaklaştırma 2 saat veya 24 saat olabilir.'});
        if(action==='permanent-ban'&&role!=='management')return reply(403,{error:'Bu işlem yalnızca Yönetim’e açık.'});
        const findTarget=(c)=>c.query(`SELECT u.role,${staffExpression} AS staff FROM music_room_listeners l
          JOIN users u ON u.id=l.user_id LEFT JOIN delegated_room_moderators m ON m.user_id=u.id
          WHERE u.id=$2 AND ${roomPresent} AND ${visible}`,[user.id,target]);
        if(action==='temporary-ban'){
          if(!(await findTarget(db)).rows.length)return reply(404,{error:'Bu üye artık odada değil.'});
          // Shared moderation checks role hierarchy again under the same locks as other rooms.
          const {targetId,...result}=await moderation.banAccountById(user.id,target,input.hours);
          onAccountBanned(targetId);
          return reply(200,result);
        }
        await inTransaction(async c=>{
          await c.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[[user.id,target]]);
          const {rows:[actor]}=await c.query(`SELECT ${staffExpression} AS staff FROM users u
            LEFT JOIN delegated_room_moderators m ON m.user_id=u.id WHERE u.id=$1 AND ${eligible}`,[user.id]);
          if(!actor?.staff||(action==='permanent-ban'&&actor.staff!=='management'))
            throw Object.assign(new Error('Yetki yok.'),{status:403});
          const {rows:[member]}=await findTarget(c);
          if(!member)throw Object.assign(new Error('Bu üye artık odada değil.'),{status:404});
          if(member.staff==='management'||(action==='kick'&&member.staff)||(action==='permanent-ban'&&member.role!=='user'))
            throw Object.assign(new Error('Bu hesaba bu işlemi uygulayamazsın.'),{status:403});
          if(action==='kick'){
            await c.query(`INSERT INTO music_room_removed(user_id,expires_at) VALUES($1,statement_timestamp()+interval '1 minute')
              ON CONFLICT (user_id) DO UPDATE SET expires_at=EXCLUDED.expires_at`,[target]);
            await c.query('DELETE FROM music_room_listeners WHERE user_id=$1',[target]);
            await c.query('DELETE FROM music_room_visits WHERE user_id=$1',[target]);
          }else{
            await c.query("UPDATE users SET blocked=true WHERE id=$1 AND role='user'",[target]);
            await c.query('DELETE FROM sessions WHERE user_id=$1',[target]);
            await c.query('DELETE FROM music_room_listeners WHERE user_id=$1',[target]);
            await c.query('DELETE FROM music_room_visits WHERE user_id=$1',[target]);
          }
        });
        if(action==='permanent-ban')onAccountBanned(target);
        return reply(200,{ok:true});
      }catch(error){
        if([400,403,404,409].includes(error.status))return reply(error.status,{error:error.message});
        throw error;
      }
    }
    if(url.endsWith('/social')){
      await db.query(`INSERT INTO music_room_visits(user_id,tab_id,joined_at,seen_at)
        VALUES($1,$2,statement_timestamp(),statement_timestamp())
        ON CONFLICT(user_id,tab_id) DO UPDATE
          SET joined_at=CASE WHEN music_room_visits.seen_at<=EXCLUDED.seen_at-interval '50 seconds'
                            THEN EXCLUDED.joined_at ELSE music_room_visits.joined_at END,
              seen_at=EXCLUDED.seen_at
        WHERE music_room_visits.seen_at<=EXCLUDED.seen_at-interval '12 seconds'`,args);
      await db.query(`INSERT INTO music_room_listeners(user_id,tab_id,seen_at)
        VALUES ($1,$2,statement_timestamp())
        ON CONFLICT(user_id) DO UPDATE SET tab_id=EXCLUDED.tab_id,seen_at=EXCLUDED.seen_at
        WHERE music_room_listeners.tab_id<>EXCLUDED.tab_id OR music_room_listeners.seen_at<statement_timestamp()-interval '12 seconds'`,args);
      await clean();
      scheduleCleanup();
      const staff=await moderation.getRole(user.id);
      if(!staff)await db.query('DELETE FROM music_room_hidden WHERE user_id=$1',[user.id]);
      return reply(200,await snapshot(user,staff,input.tab));
    }
    const reaction=url.endsWith('/reaction');
    const kind=reaction?input.kind:null;
    const message=reaction?input.key:typeof input.text==='string'?input.text.trim():'';
    if(typeof message!=='string'||!message||message.length>280||message.includes('\0'))return reply(400,{error:'Mesaj 1–280 karakter olmalı.'});
    if(reaction){
      const permitted=kind==='video'?Object.hasOwn(videoReactions,message):kind==='emoji'&&(await reactionOptions(user)).includes(message);
      if(!permitted)return reply(400,{error:'Bu tepki kullanılamıyor.'});
    }
    const c=await db.connect();
    let delivered;
    try{
      await c.query('BEGIN');
      const locked=await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);
      const allowed=locked.rows.length&& (await c.query(`SELECT 1 FROM users u
        JOIN music_room_listeners l ON l.user_id=u.id
        JOIN music_room_visits v ON v.user_id=u.id AND v.tab_id=$2
        WHERE u.id=$1 AND ${eligible} AND v.seen_at>statement_timestamp()-interval '50 seconds'
          AND ${roomPresent}`,args)).rows.length;
      if(!allowed){await c.query('ROLLBACK');return reply(403,{error:'Sohbete yazmak için odaya yeniden bağlan.'});}
      const limit=(await c.query(`SELECT count(*)::int AS total,
        COALESCE(bool_or(created_at>statement_timestamp()-interval '2 seconds' AND (reaction_kind IS NOT NULL)=$2),false) AS recent
        FROM music_room_chat WHERE author_id=$1 AND created_at>statement_timestamp()-interval '1 minute'`,[user.id,reaction])).rows[0];
      if(limit.recent||limit.total>=12){await c.query('ROLLBACK');return reply(429,{error:'Yeni mesaj göndermeden önce biraz bekle.'});}
      const result=await c.query(`INSERT INTO music_room_chat(author_id,message,reaction_kind)
        VALUES ($1,$2,$3) RETURNING id::text,created_at`,[user.id,message,kind]);
      if(reaction)delivered={id:result.rows[0].id,userId:user.id,kind,key:message,at:Date.parse(result.rows[0].created_at)};
      await c.query('COMMIT');
    }catch(error){try{await c.query('ROLLBACK');}catch{}throw error;}
    finally{c.release();}
    return reply(201,delivered?{ok:true,reaction:delivered}:{ok:true});
  }
  return {handle,removed};
}

module.exports={createMusicRoomSocial};
