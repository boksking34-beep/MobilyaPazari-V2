'use strict';

const {getMusicRoomNow}=require('./music-room-program');
const {progressFromXp}=require('./gift-levels');
const system={id:'partygo-dj',name:getMusicRoomNow().dj.name,kind:'system',avatar:null};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const roomSocialSchema = `
  CREATE TABLE IF NOT EXISTS music_room_listeners (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    tab_id uuid NOT NULL,
    seen_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS music_room_chat (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 280),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
  );
  CREATE INDEX IF NOT EXISTS music_room_chat_author_time_idx ON music_room_chat(author_id,created_at DESC);
  CREATE INDEX IF NOT EXISTS music_room_chat_time_idx ON music_room_chat(created_at);
`;
const eligible = `NOT u.blocked AND NOT EXISTS (
  SELECT 1 FROM delegated_account_bans b WHERE b.target_id=u.id AND b.expires_at>statement_timestamp()
)`;
const visible = `${eligible} AND NOT EXISTS (
  SELECT 1 FROM member_blocks b WHERE (b.actor=$1 AND b.target=u.id) OR (b.actor=u.id AND b.target=$1)
)`;
const name = `COALESCE(NULLIF(u.username,''),'Üye '||u.public_id::text,'Üye')`;
const avatar = `EXISTS(SELECT 1 FROM member_profiles p WHERE p.user_id=u.id AND p.avatar LIKE 'data:image/%')`;
const person = (row,level) => ({id:row.id,name:row.name,avatar:row.photo?'/profile/avatar?id='+row.id:null,
  level:row.staff?null:level,staff:row.staff||null});
function createMusicRoomSocial({db,account,body,origin,memberSocial,initializeWallet}){
  let ready, nextCleanup=0;
  const levels=new Map();
  const prepare = () => ready ||= Promise.all([db.query(roomSocialSchema),memberSocial.init()])
    .catch(error=>{ready=null;throw error;});

  async function clean(){
    if(Date.now()<nextCleanup)return;
    nextCleanup=Date.now()+300000;
    try {
      await db.query("DELETE FROM music_room_listeners WHERE seen_at < statement_timestamp()-interval '5 minutes'");
      await db.query("DELETE FROM music_room_chat WHERE created_at < statement_timestamp()-interval '24 hours'");
    } catch(error){ nextCleanup=0; throw error; }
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
  async function snapshot(id){
    const [list,feed]=await Promise.all([
      db.query(`SELECT u.id,${name} AS name,${avatar} AS photo,
          CASE WHEN u.role='admin' THEN 'management' WHEN m.user_id IS NOT NULL THEN 'moderator' END AS staff
        FROM music_room_listeners l JOIN users u ON u.id=l.user_id
        LEFT JOIN delegated_room_moderators m ON m.user_id=u.id
        WHERE l.seen_at>statement_timestamp()-interval '50 seconds' AND ${visible}`,[id]),
      db.query(`SELECT u.id,${name} AS name,c.id::text AS message_id,c.message,c.created_at
        FROM music_room_chat c JOIN users u ON u.id=c.author_id
        WHERE c.created_at>statement_timestamp()-interval '24 hours' AND ${visible}
        ORDER BY c.id DESC LIMIT 40`,[id])
    ]);
    return {self:id,listeners:[...(await rank(list.rows)),system],messages:feed.rows.reverse().map(row=>({
      id:row.message_id,authorId:row.id,name:row.name,text:row.message,at:row.created_at
    }))};
  }
  async function handle(req,url,reply){
    if(url==='/api/music-room/listeners'){
      if(req.method!=='GET')return reply(405,{error:'Geçersiz işlem.'});
      const user=await account(req);
      if(!user)return reply(401,{error:'Üyelik oturumun açık değil.'});
      await prepare();
      const {rows}=await db.query(`SELECT count(*)::int AS people
        FROM music_room_listeners l JOIN users u ON u.id=l.user_id
        WHERE l.seen_at>statement_timestamp()-interval '50 seconds' AND ${visible}`,[user.id]);
      return reply(200,{people:rows[0].people,system:1});
    }
    if(!['/api/music-room/social','/api/music-room/chat','/api/music-room/leave'].includes(url))return reply(404,{error:'İşlem bulunamadı.'});
    if(req.method!=='POST')return reply(405,{error:'Geçersiz işlem.'});
    if(req.headers.origin!==origin)return reply(403,{error:'Geçersiz kaynak.'});
    const user=await account(req);
    if(!user)return reply(401,{error:'Üyelik oturumun açık değil.'});
    let input;
    try { input=await body(req,4096); } catch { return reply(400,{error:'Geçersiz istek.'}); }
    if(typeof input?.tab!=='string'||!uuid.test(input.tab))return reply(400,{error:'Geçersiz oda oturumu.'});
    const args=[user.id,input.tab];
    await prepare();
    if(url.endsWith('/leave')){
      await db.query('DELETE FROM music_room_listeners WHERE user_id=$1 AND tab_id=$2',args);
      return reply(200,{ok:true});
    }
    if(url.endsWith('/social')){
      await db.query(`INSERT INTO music_room_listeners(user_id,tab_id,seen_at)
        VALUES ($1,$2,statement_timestamp())
        ON CONFLICT(user_id) DO UPDATE SET tab_id=EXCLUDED.tab_id,seen_at=EXCLUDED.seen_at
        WHERE music_room_listeners.tab_id<>EXCLUDED.tab_id OR music_room_listeners.seen_at<statement_timestamp()-interval '12 seconds'`,args);
      await clean();
      return reply(200,await snapshot(user.id));
    }
    const message=typeof input.text==='string'?input.text.trim():'';
    if(!message||message.length>280||message.includes('\0'))return reply(400,{error:'Mesaj 1–280 karakter olmalı.'});
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      const locked=await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);
      const allowed=locked.rows.length&& (await c.query(`SELECT 1 FROM users u
        JOIN music_room_listeners l ON l.user_id=u.id WHERE u.id=$1 AND ${eligible}
          AND l.seen_at>statement_timestamp()-interval '50 seconds'`,[user.id])).rows.length;
      if(!allowed){await c.query('ROLLBACK');return reply(403,{error:'Sohbete yazmak için odaya yeniden bağlan.'});}
      const limit=(await c.query(`SELECT count(*)::int AS total,
        COALESCE(bool_or(created_at>statement_timestamp()-interval '2 seconds'),false) AS recent
        FROM music_room_chat WHERE author_id=$1 AND created_at>statement_timestamp()-interval '1 minute'`,[user.id])).rows[0];
      if(limit.recent||limit.total>=12){await c.query('ROLLBACK');return reply(429,{error:'Yeni mesaj göndermeden önce biraz bekle.'});}
      await c.query('INSERT INTO music_room_chat(author_id,message) VALUES ($1,$2)',[user.id,message]);
      await c.query('COMMIT');
    }catch(error){try{await c.query('ROLLBACK');}catch{}throw error;}
    finally{c.release();}
    return reply(201,{ok:true});
  }
  return handle;
}

module.exports={createMusicRoomSocial};
