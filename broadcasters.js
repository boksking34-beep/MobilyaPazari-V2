const {randomUUID}=require('node:crypto');
const emblems=new Set(['🦁','🦅','🐉','⚡','💎','🔥']);
const dailyGoal=500;
const istanbulDay="(now() AT TIME ZONE 'Europe/Istanbul')::date";
const weekStart="date_trunc('week',now() AT TIME ZONE 'Europe/Istanbul')::date";
const origin='https://mobilya-pazari-v2.onrender.com';
const guildId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function createBroadcasters({db,account,body,initialize}) {
  return async function handle(req,reply) {
    const user=await account(req);
    if(!user)return reply(401,{error:'Yayıncı paneli için giriş yap.'});
    await initialize();
    if(req.method==='GET') {
      const [score,membership,invites,ranking]=await Promise.all([
        db.query(`SELECT COALESCE(sum(points) FILTER(WHERE quota_day=${istanbulDay}),0) AS today,
          COALESCE(sum(points),0) AS week FROM broadcaster_quota WHERE recipient=$1 AND quota_day>=${weekStart}`,[user.id]),
        db.query(`SELECT g.* FROM broadcaster_guild_members m JOIN broadcaster_guilds g ON g.id=m.guild_id WHERE m.user_id=$1`,[user.id]),
        db.query(`SELECT g.id,g.name,g.emblem FROM broadcaster_guild_invites i
          JOIN broadcaster_guilds g ON g.id=i.guild_id WHERE i.user_id=$1 ORDER BY g.name LIMIT 50`,[user.id]),
        db.query(`SELECT g.id,g.name,g.emblem,COALESCE(sum(q.points),0) AS points FROM broadcaster_guilds g
          LEFT JOIN broadcaster_quota q ON q.guild_id=g.id AND q.quota_day>=${weekStart}
          GROUP BY g.id ORDER BY points DESC,g.name LIMIT 30`),
      ]);
      const guild=membership.rows[0];
      const members=guild ? (await db.query(`SELECT u.public_id,
        CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS name,
        COALESCE(sum(q.points),0) AS points
        FROM broadcaster_guild_members m JOIN users u ON u.id=m.user_id
        LEFT JOIN broadcaster_quota q ON q.recipient=u.id AND q.guild_id=m.guild_id AND q.quota_day>=${weekStart}
        WHERE m.guild_id=$1 AND NOT u.blocked GROUP BY u.id ORDER BY points DESC,name`,[guild.id])).rows : [];
      return reply(200,{...score.rows[0],goal:dailyGoal,guild:guild?{id:guild.id,name:guild.name,emblem:guild.emblem,owner:guild.owner_id===user.id}:null,
        members,invites:guild?[]:invites.rows,ranking:ranking.rows});
    }
    if(req.method!=='POST'||req.headers.origin!==origin)return reply(403,{error:'İşleme izin verilmiyor.'});
    const b=await body(req)||{};
    if(b.action==='create'){
      const name=typeof b.name==='string'?b.name.trim():'';
      if(name.length<3||name.length>32||!emblems.has(b.emblem))return reply(400,{error:'3–32 karakterli ad ve bir simge seç.'});
      await db.query(`WITH new_guild AS (INSERT INTO broadcaster_guilds(id,owner_id,name,emblem)
        VALUES($1,$2,$3,$4) RETURNING id)
        INSERT INTO broadcaster_guild_members(user_id,guild_id) SELECT $2,id FROM new_guild`,[randomUUID(),user.id,name,b.emblem]);
      return reply(201,{ok:true});
    }
    if(b.action==='invite'){
      const publicId=String(b.publicId||'').trim();
      if(!/^\d{1,10}$/.test(publicId))return reply(400,{error:'Üyenin profilindeki ID’yi gir.'});
      const invited=await db.query(`INSERT INTO broadcaster_guild_invites(guild_id,user_id)
        SELECT g.id,u.id FROM broadcaster_guilds g CROSS JOIN users u
        WHERE g.owner_id=$1 AND u.public_id::text=$2 AND u.id<>$1 AND NOT u.blocked
        AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_members m WHERE m.user_id=u.id)
        ON CONFLICT DO NOTHING RETURNING user_id`,[user.id,publicId]);
      return invited.rowCount?reply(200,{ok:true}):reply(409,{error:'Davet gönderilemedi. Üye zaten davetli veya bir loncada olabilir.'});
    }
    if(!guildId.test(b.guild||''))return reply(400,{error:'Geçersiz lonca.'});
    if(b.action==='accept'){
      const joined=await db.query(`WITH invite AS (DELETE FROM broadcaster_guild_invites WHERE guild_id=$1 AND user_id=$2 RETURNING guild_id)
        INSERT INTO broadcaster_guild_members(user_id,guild_id) SELECT $2,guild_id FROM invite RETURNING user_id`,[b.guild,user.id]);
      return joined.rowCount?reply(200,{ok:true}):reply(404,{error:'Davet bulunamadı.'});
    }
    if(b.action==='decline'){
      await db.query('DELETE FROM broadcaster_guild_invites WHERE guild_id=$1 AND user_id=$2',[b.guild,user.id]);
      return reply(200,{ok:true});
    }
    if(b.action==='leave'){
      const left=await db.query(`DELETE FROM broadcaster_guild_members m USING broadcaster_guilds g
        WHERE m.user_id=$2 AND m.guild_id=$1 AND g.id=m.guild_id AND g.owner_id<>$2 RETURNING m.user_id`,[b.guild,user.id]);
      return left.rowCount?reply(200,{ok:true}):reply(409,{error:'Lonca başkanı bu işlemle ayrılamaz.'});
    }
    return reply(400,{error:'Geçersiz işlem.'});
  };
}
module.exports={createBroadcasters};
