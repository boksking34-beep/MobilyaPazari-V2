const {randomUUID}=require('node:crypto');
const emblems=new Set(['🦁','🦅','🐉','⚡','💎','🔥']);
const periodGoal=500;
const today="(now() AT TIME ZONE 'Europe/Istanbul')::date";
function period(day) {
  const month="date_trunc('month',("+day+")::timestamp)::date";
  return {
    start:month+"+CASE WHEN extract(day FROM "+day+")<16 THEN 0 ELSE 15 END",
    end:"CASE WHEN extract(day FROM "+day+")<16 THEN "+month+"+15 ELSE ("+month+"+interval '1 month')::date END",
  };
}
const current=period(today);
const previous=period('('+current.start+')-1');
const inPeriod=(column,dates)=>column+'>=('+dates.start+') AND '+column+'<('+dates.end+')';
const managementName=name=>name.toLocaleLowerCase('tr-TR').replaceAll('ı','i').normalize('NFC')==='izmir';
const publicCode=/^\d{1,12}$/;
const origin='https://mobilya-pazari-v2.onrender.com';
const guildId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function quotaRanking(db, limit=null) {
  return db.query(`SELECT g.id,g.name,g.emblem,g.public_id,g.photo IS NOT NULL AS has_photo,
    COALESCE(sum(q.points),0) AS points FROM broadcaster_guilds g
    LEFT JOIN broadcaster_quota q ON q.guild_id=g.id AND ${inPeriod('q.quota_day',current)}
    GROUP BY g.id ORDER BY points DESC,g.name,g.public_id LIMIT $1`,[limit]);
}

async function quotaMembers(db,id,dates) {
  const result=await db.query(`WITH participants AS (
    SELECT user_id FROM broadcaster_guild_members WHERE guild_id=$1
    UNION SELECT recipient FROM broadcaster_quota WHERE guild_id=$1 AND ${inPeriod('quota_day',dates)}
  )
  SELECT u.public_id,
    CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS name,
    COALESCE(sum(q.points),0) AS points,
    EXISTS(SELECT 1 FROM broadcaster_guild_members WHERE user_id=u.id AND guild_id=$1) AS active,
    u.id=(SELECT owner_id FROM broadcaster_guilds WHERE id=$1) AS owner
  FROM participants p JOIN users u ON u.id=p.user_id
  LEFT JOIN broadcaster_quota q ON q.recipient=u.id AND q.guild_id=$1 AND ${inPeriod('q.quota_day',dates)}
  GROUP BY u.id ORDER BY points DESC,name`,[id]);
  return result.rows;
}

async function broadcasterName(db, id, name) {
  const {rows:[style]}=await db.query(`SELECT s.emoji,s.show_guild,g.emblem
    FROM broadcaster_name_styles s
    LEFT JOIN broadcaster_guild_members m ON m.user_id=s.user_id
    LEFT JOIN broadcaster_guilds g ON g.id=m.guild_id WHERE s.user_id=$1`,[id]);
  return [style?.emoji,style?.show_guild && style.emblem,name].filter(Boolean).join(' ');
}

const roleBadges=new Set(['presenter','agency-owner','chief-assistant']);

async function memberRoleBadges(db,id) {
  const {rows}=await db.query('SELECT badge FROM broadcaster_role_badges WHERE user_id=$1 ORDER BY badge',[id]);
  return rows.map(row=>row.badge);
}

function createBroadcasters({db,account,body,initialize}) {
  return async function handle(req,reply,res) {
    const user=await account(req);
    if(!user)return reply(401,{error:'Yayıncı paneli için giriş yap.'});
    await initialize();
    if(req.method==='GET') {
      const params=new URL(req.url||'/broadcaster',origin).searchParams;
      if (params.get('ranking')==='1') {
        const [ranking,dates]=await Promise.all([
          quotaRanking(db),
          db.query(`SELECT (${current.start})::text AS start,((${current.end})-1)::text AS end`),
        ]);
        return reply(200,{ranking:ranking.rows.map(({name,emblem,public_id,has_photo,points})=>
          ({name,emblem,public_id,has_photo,points})),period:dates.rows[0]});
      }
      const photo=params.get('photo');
      if (photo!==null) {
        if(!publicCode.test(photo))return reply(400,{error:'Geçersiz ajans ID’si.'});
        const {rows:[agency]}=await db.query('SELECT photo FROM broadcaster_guilds WHERE public_id=$1 AND photo IS NOT NULL',[photo]);
        if(!agency)return reply(404,{error:'Ajans resmi bulunamadı.'});
        res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=60'});
        return res.end(agency.photo);
      }
      const code=params.get('guild');
      const admin=user.role==='admin';
      const badgeMember=params.get('badgeMember');
      if(badgeMember!==null){
        if(!admin)return reply(403,{error:'Yönetim yetkisi gerekli.'});
        if(!publicCode.test(badgeMember))return reply(400,{error:'Geçerli bir profil ID’si gir.'});
        const {rows:[member]}=await db.query(`SELECT id,public_id,COALESCE(username,'uye'||public_id::text) AS name
          FROM users WHERE public_id::text=$1 AND NOT blocked`,[badgeMember]);
        if(!member)return reply(404,{error:'Üye bulunamadı.'});
        return reply(200,{name:member.name,publicId:member.public_id,badges:await memberRoleBadges(db,member.id)});
      }
      if(code!==null) {
        if(!admin)return reply(403,{error:'Yalnızca Yönetim tüm ajansları inceleyebilir.'});
        if(!publicCode.test(code))return reply(400,{error:'Geçerli ajans ID’sini gir.'});
        const guild=(await db.query('SELECT id,name,emblem,public_id,management FROM broadcaster_guilds WHERE public_id=$1',[code])).rows[0];
        if(!guild)return reply(404,{error:'Ajans bulunamadı.'});
        const dates=params.get('previous')==='1'?previous:current;
        const members=await quotaMembers(db,guild.id,dates);
        const dateRange=(await db.query(`SELECT (${dates.start})::text AS start,((${dates.end})-1)::text AS end`)).rows[0];
        return reply(200,{guild,members,period:dateRange});
      }
      const [score,membership,invites,ranking]=await Promise.all([
        db.query(`SELECT COALESCE(sum(points),0) AS points,(${current.start})::text AS start,
          ((${current.end})-1)::text AS end FROM broadcaster_quota WHERE recipient=$1 AND ${inPeriod('quota_day',current)}`,[user.id]),
        db.query(`SELECT g.id,g.public_id,g.name,g.emblem,g.owner_id,g.management,g.photo IS NOT NULL AS has_photo FROM broadcaster_guild_members m JOIN broadcaster_guilds g ON g.id=m.guild_id WHERE m.user_id=$1`,[user.id]),
        db.query(`SELECT g.id,g.name,g.emblem,g.public_id FROM broadcaster_guild_invites i
          JOIN broadcaster_guilds g ON g.id=i.guild_id WHERE i.user_id=$1 ORDER BY g.name LIMIT 50`,[user.id]),
        quotaRanking(db,30),
      ]);
      const directory=admin?(await db.query('SELECT public_id,name,management FROM broadcaster_guilds ORDER BY name,public_id')).rows:[];
      const guild=membership.rows[0];
      const ownsGuild=guild?.owner_id===user.id;
      const members=guild ? await quotaMembers(db,guild.id,current) : [];
      const requests=ownsGuild ? (await db.query(`SELECT u.public_id,
        COALESCE(u.username,'uye'||u.public_id::text) AS name
        FROM broadcaster_guild_requests r JOIN users u ON u.id=r.user_id
        WHERE r.guild_id=$1 AND NOT u.blocked AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_members m WHERE m.user_id=u.id)
        ORDER BY r.created_at LIMIT 100`,[guild.id])).rows : [];
      const [application,applications,style,registration]=await Promise.all([
        db.query('SELECT name,status FROM broadcaster_guild_applications WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[user.id]),
        admin ? db.query(`SELECT a.id,a.name,a.emblem,u.public_id,
          COALESCE(u.username,'uye'||u.public_id::text) AS applicant
          FROM broadcaster_guild_applications a JOIN users u ON u.id=a.user_id
          WHERE a.status='pending' ORDER BY a.created_at LIMIT 100`) : {rows:[]},
        db.query('SELECT emoji,show_guild FROM broadcaster_name_styles WHERE user_id=$1',[user.id]),
        db.query(`SELECT g.public_id,g.name FROM broadcaster_guild_registration r
          LEFT JOIN broadcaster_guilds g ON g.id=r.guild_id WHERE r.user_id=$1`,[user.id]),
      ]);
      const [exit,ownerExits,adminExits]=await Promise.all([
        db.query('SELECT status FROM broadcaster_guild_exits WHERE user_id=$1 AND guild_id=$2',[user.id,guild?.id||null]),
        ownsGuild ? db.query(`SELECT u.id,u.public_id,COALESCE(u.username,'uye'||u.public_id::text) AS name,e.guild_id,e.request_id
          FROM broadcaster_guild_exits e JOIN users u ON u.id=e.user_id
          WHERE e.guild_id=$1 AND e.status='owner_pending'
          AND EXISTS(SELECT 1 FROM broadcaster_guild_members m WHERE m.user_id=e.user_id AND m.guild_id=e.guild_id) ORDER BY e.requested_at`,[guild.id]) : {rows:[]},
        admin ? db.query(`SELECT u.id,u.public_id,COALESCE(u.username,'uye'||u.public_id::text) AS name,e.guild_id,e.request_id,g.name AS agency
          FROM broadcaster_guild_exits e JOIN users u ON u.id=e.user_id JOIN broadcaster_guilds g ON g.id=e.guild_id
          WHERE e.status='admin_pending'
          AND EXISTS(SELECT 1 FROM broadcaster_guild_members m WHERE m.user_id=e.user_id AND m.guild_id=e.guild_id)
          ORDER BY e.requested_at`) : {rows:[]},
      ]);
      return reply(200,{...score.rows[0],goal:periodGoal,admin,directory,guild:guild?{id:guild.id,public_id:guild.public_id,name:guild.name,emblem:guild.emblem,owner:ownsGuild,management:guild.management,has_photo:guild.has_photo}:null,
        exit:exit.rows[0],ownerExits:ownerExits.rows,adminExits:adminExits.rows,registration:registration.rows[0],application:application.rows[0],applications:applications.rows,style:style.rows[0],members,requests,invites:guild?[]:invites.rows,ranking:ranking.rows});
    }
    if(req.method!=='POST'||req.headers.origin!==origin)return reply(403,{error:'İşleme izin verilmiyor.'});
    const b=await body(req)||{};
    if(b.action==='agency-photo'){
      const code=String(b.code||'').trim();
      if(!publicCode.test(code))return reply(400,{error:'Geçersiz ajans ID’si.'});
      let photo=null;
      if(b.photo!==null) {
        if(typeof b.photo!=='string'||b.photo.length>120000||!/^data:image\/jpeg;base64,[a-z0-9+/]+={0,2}$/i.test(b.photo))
          return reply(400,{error:'Geçerli bir ajans resmi seç.'});
        photo=Buffer.from(b.photo.slice(23),'base64');
        if(photo.length<4||photo[0]!==255||photo[1]!==216||photo.at(-2)!==255||photo.at(-1)!==217)
          return reply(400,{error:'Geçerli bir ajans resmi seç.'});
      }
      const result=await db.query('UPDATE broadcaster_guilds SET photo=$1 WHERE public_id=$2 AND (owner_id=$3 OR $4)',
        [photo,code,user.id,user.role==='admin']);
      return result.rowCount?reply(200,{ok:true}):reply(403,{error:'Ajans resmini değiştirme yetkin yok.'});
    }
    if(b.action==='role-badge'){
      if(user.role!=='admin')return reply(403,{error:'Rozetleri yalnızca Yönetim verebilir veya geri alabilir.'});
      const publicId=String(b.publicId||'').trim();
      if(!publicCode.test(publicId)||!roleBadges.has(b.badge)||typeof b.enabled!=='boolean')
        return reply(400,{error:'Geçerli bir üye ve rozet seç.'});
      const {rows:[member]}=await db.query('SELECT id FROM users WHERE public_id::text=$1 AND NOT blocked',[publicId]);
      if(!member)return reply(404,{error:'Üye bulunamadı.'});
      if(b.enabled)await db.query(`INSERT INTO broadcaster_role_badges(user_id,badge,granted_by)
        VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[member.id,b.badge,user.id]);
      else await db.query('DELETE FROM broadcaster_role_badges WHERE user_id=$1 AND badge=$2',[member.id,b.badge]);
      return reply(200,{badges:await memberRoleBadges(db,member.id)});
    }
    if(b.action==='request-join'){
      const code=String(b.code||'').trim();
      if(!publicCode.test(code))return reply(400,{error:'Geçerli bir ajans ID’si gir.'});
      const result=await db.query(`INSERT INTO broadcaster_guild_requests(guild_id,user_id)
        SELECT id,$2 FROM broadcaster_guilds WHERE public_id=$1
        AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_members WHERE user_id=$2)
        AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_registration r WHERE r.user_id=$2 AND r.guild_id<>broadcaster_guilds.id)
        ON CONFLICT DO NOTHING RETURNING guild_id`,[code,user.id]);
      return result.rowCount?reply(201,{ok:true}):reply(409,{error:'İstek gönderilemedi. Ajans ID’sini ve mevcut ajans kaydını kontrol et.'});
    }
    if(['approve-request','reject-request','admin-add','admin-rename'].includes(b.action)) {
      const admin=user.role==='admin';
      if(b.action.startsWith('admin-')&&!admin)return reply(403,{error:'Yönetim yetkisi gerekli.'});
      const code=String(b.code||'').trim();
      if(!publicCode.test(code))return reply(400,{error:'Geçersiz ajans ID’si.'});
      const guild=(await db.query('SELECT id,owner_id,management FROM broadcaster_guilds WHERE public_id=$1',[code])).rows[0];
      if(!guild)return reply(404,{error:'Ajans bulunamadı.'});
      if(!admin&&guild.owner_id!==user.id)return reply(403,{error:'Bu işlem ajans başkanına özel.'});
      if(b.action==='admin-rename'){
        if(guild.management)return reply(409,{error:'İZMİR, Yönetim ajansının sabit adıdır.'});
        const name=typeof b.name==='string'?b.name.trim():'';
        if(managementName(name))return reply(409,{error:'İZMİR adı Yönetim ajansına ayrılmıştır.'});
        if(name.length<3||name.length>32)return reply(400,{error:'Ajans adı 3–32 karakter olmalı.'});
        await db.query('UPDATE broadcaster_guilds SET name=$2 WHERE id=$1',[guild.id,name]);
        return reply(200,{ok:true});
      }
      const publicId=String(b.publicId||'').trim();
      if(!publicCode.test(publicId))return reply(400,{error:'Üyenin profil ID’sini gir.'});
      if(b.action==='admin-add'){
        const result=await db.query(`INSERT INTO broadcaster_guild_members(user_id,guild_id)
          SELECT id,$1 FROM users WHERE public_id::text=$2 AND NOT blocked ON CONFLICT DO NOTHING RETURNING user_id`,[guild.id,publicId]);
        return result.rowCount?reply(200,{ok:true}):reply(409,{error:'Üye bulunamadı veya zaten bir ajansda.'});
      }
      if(b.action==='reject-request'){
        await db.query(`DELETE FROM broadcaster_guild_requests r USING users u
          WHERE r.guild_id=$1 AND r.user_id=u.id AND u.public_id::text=$2`,[guild.id,publicId]);
        return reply(200,{ok:true});
      }
      const result=await db.query(`WITH accepted AS (
        DELETE FROM broadcaster_guild_requests r USING users u WHERE r.guild_id=$1
          AND r.user_id=u.id AND u.public_id::text=$2 AND NOT u.blocked RETURNING r.user_id
      ) INSERT INTO broadcaster_guild_members(user_id,guild_id) SELECT user_id,$1 FROM accepted RETURNING user_id`,[guild.id,publicId]);
      return result.rowCount?reply(200,{ok:true}):reply(404,{error:'Kayıt isteği bulunamadı.'});
    }
    if(b.action==='create'){
      const name=typeof b.name==='string'?b.name.trim():'';
      if(managementName(name))return reply(409,{error:'İZMİR adı Yönetim ajansına ayrılmıştır.'});
      if(name.length<3||name.length>32||!emblems.has(b.emblem))return reply(400,{error:'3–32 karakterli ad ve bir simge seç.'});
      const result=await db.query(`INSERT INTO broadcaster_guild_applications(id,user_id,name,emblem)
        SELECT $1,$2,$3,$4 WHERE NOT EXISTS(SELECT 1 FROM broadcaster_guild_members WHERE user_id=$2)
        AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_registration WHERE user_id=$2)
        AND NOT EXISTS(SELECT 1 FROM broadcaster_guilds WHERE owner_id=$2 OR lower(name)=lower($3))
        ON CONFLICT DO NOTHING RETURNING id`,[randomUUID(),user.id,name,b.emblem]);
      return result.rowCount?reply(201,{ok:true}):reply(409,{error:'Bekleyen başvurun, ajans üyeliğin veya aynı adda bir ajans olabilir.'});
    }
    if(['approve-application','reject-application'].includes(b.action)){
      if(user.role!=='admin')return reply(403,{error:'Yönetim yetkisi gerekli.'});
      if(!guildId.test(b.id||''))return reply(400,{error:'Geçersiz başvuru.'});
      if(b.action==='reject-application'){
        const result=await db.query("UPDATE broadcaster_guild_applications SET status='rejected' WHERE id=$1 AND status='pending'",[b.id]);
        return result.rowCount?reply(200,{ok:true}):reply(409,{error:'Başvuru artık beklemede değil.'});
      }
      try{
        const result=await db.query(`WITH accepted AS (
          UPDATE broadcaster_guild_applications a SET status='approved'
          FROM users u WHERE a.id=$1 AND a.status='pending' AND u.id=a.user_id AND NOT u.blocked
          AND lower(translate(a.name,'İIı','iii'))<>'izmir'
          AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_members WHERE user_id=a.user_id)
          AND NOT EXISTS(SELECT 1 FROM broadcaster_guilds WHERE owner_id=a.user_id)
          RETURNING a.id,a.user_id,a.name,a.emblem
        ), new_guild AS (
          INSERT INTO broadcaster_guilds(id,owner_id,name,emblem)
          SELECT id,user_id,name,emblem FROM accepted RETURNING id,owner_id
        )
        INSERT INTO broadcaster_guild_members(user_id,guild_id) SELECT owner_id,id FROM new_guild`,[b.id]);
        return result.rowCount?reply(200,{ok:true}):reply(409,{error:'Başvuru artık onaylanamıyor. Üyelik ve hesap durumunu kontrol et.'});
      }catch(error){
        if(error.code!=='23505'||error.constraint==='broadcaster_guild_registration_pkey')throw error;
        return reply(409,{error:'Ajans adı kullanımda veya başvuran başka bir ajansya katılmış.'});
      }
    }
    if(b.action==='name-style'){
      if((b.emoji!==''&&!emblems.has(b.emoji))||typeof b.showGuild!=='boolean')return reply(400,{error:'Geçerli bir yayıncı simgesi seç.'});
      await db.query(`INSERT INTO broadcaster_name_styles(user_id,emoji,show_guild) VALUES($1,$2,$3)
        ON CONFLICT(user_id) DO UPDATE SET emoji=EXCLUDED.emoji,show_guild=EXCLUDED.show_guild`,[user.id,b.emoji||null,b.showGuild]);
      return reply(200,{ok:true});
    }
    if(b.action==='invite'){
      const publicId=String(b.publicId||'').trim();
      if(!/^\d{1,10}$/.test(publicId))return reply(400,{error:'Üyenin profilindeki ID’yi gir.'});
      const invited=await db.query(`INSERT INTO broadcaster_guild_invites(guild_id,user_id)
        SELECT g.id,u.id FROM broadcaster_guilds g CROSS JOIN users u
        WHERE g.owner_id=$1 AND u.public_id::text=$2 AND u.id<>$1 AND NOT u.blocked
        AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_members m WHERE m.user_id=u.id)
        AND NOT EXISTS(SELECT 1 FROM broadcaster_guild_registration r WHERE r.user_id=u.id AND r.guild_id<>g.id)
        ON CONFLICT DO NOTHING RETURNING user_id`,[user.id,publicId]);
      return invited.rowCount?reply(200,{ok:true}):reply(409,{error:'Davet gönderilemedi. Üye zaten davetli veya bir ajansda olabilir.'});
    }
    if(b.action==='exit-request'){
      if(!guildId.test(b.guild||''))return reply(400,{error:'Geçersiz ajans.'});
      const {rows:[result]}=await db.query('SELECT request_broadcaster_guild_exit($1,$2,$3) AS ok',
        [user.id,b.guild,randomUUID()]);
      return result.ok?reply(201,{ok:true}):reply(409,{error:'Ayrılma isteği gönderilemedi. Bekleyen isteğini ve ajans üyeliğini kontrol et.'});
    }
    if(b.action==='exit-decision'){
      if(!['owner','admin'].includes(b.stage)||typeof b.approve!=='boolean'
        ||!guildId.test(b.request||'')||!guildId.test(b.member||'')||!guildId.test(b.guild||''))return reply(400,{error:'Geçersiz karar.'});
      if(b.stage==='admin'&&user.role!=='admin')return reply(403,{error:'Yönetim yetkisi gerekli.'});
      const {rows:[result]}=await db.query('SELECT decide_broadcaster_guild_exit($1,$2,$3,$4,$5,$6) AS ok',
        [user.id,b.member,b.guild,b.request,b.stage,b.approve]);
      return result.ok?reply(200,{ok:true}):reply(409,{error:'Karar kaydedilemedi. Yetkini ve başvurunun güncel durumunu kontrol et.'});
    }
    if(b.action==='admin-transfer'){
      if(user.role!=='admin')return reply(403,{error:'Yönetim yetkisi gerekli.'});
      const publicId=String(b.publicId||'').trim();
      const sourceCode=String(b.sourceCode||'').trim(),code=String(b.code||'').trim();
      if(![publicId,sourceCode,code].every(value=>publicCode.test(value))||sourceCode===code)
        return reply(400,{error:'Yayıncı ID’sini ve birbirinden farklı iki ajans seç.'});
      const {rows:[result]}=await db.query(`SELECT admin_transfer_broadcaster_guild($1,u.id,source.id,destination.id) AS ok
        FROM users u CROSS JOIN broadcaster_guilds source CROSS JOIN broadcaster_guilds destination
        WHERE u.public_id::text=$2 AND NOT u.blocked AND source.public_id=$3 AND destination.public_id=$4`,
        [user.id,publicId,sourceCode,code]);
      return result?.ok?reply(200,{ok:true}):reply(409,{error:'Transfer yapılamadı. Yayıncının mevcut ajansını ve hesabını kontrol et. Ajans sahipleri bu işlemle aktarılamaz.'});
    }
    if(!guildId.test(b.guild||''))return reply(400,{error:'Geçersiz ajans.'});
    if(b.action==='accept'){
      const joined=await db.query(`WITH invite AS (DELETE FROM broadcaster_guild_invites WHERE guild_id=$1 AND user_id=$2 RETURNING guild_id)
        INSERT INTO broadcaster_guild_members(user_id,guild_id) SELECT $2,guild_id FROM invite RETURNING user_id`,[b.guild,user.id]);
      return joined.rowCount?reply(200,{ok:true}):reply(404,{error:'Davet bulunamadı.'});
    }
    if(b.action==='decline'){
      await db.query('DELETE FROM broadcaster_guild_invites WHERE guild_id=$1 AND user_id=$2',[b.guild,user.id]);
      return reply(200,{ok:true});
    }
    return reply(400,{error:'Geçersiz işlem.'});
  };
}
module.exports={createBroadcasters,broadcasterName,memberRoleBadges};
