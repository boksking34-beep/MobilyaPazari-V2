const {vipRank,vipThresholds,vipRewards,vipEmojis}=require('./gift-levels');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const origin='https://mobilya-pazari-v2.onrender.com';
const visitorLimits=[0,10,25,40,60,75,100,150,200];
const visitorDays=[0,1,3,7,14,21,30,60,90];

function createMemberSocial({db,account,body,level}) {
  let ready;
  function init() {
    return ready ||= db.query(`
      CREATE TABLE IF NOT EXISTS member_blocks (
        actor uuid REFERENCES users(id) ON DELETE CASCADE,
        target uuid REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY(actor,target), CHECK (actor<>target)
      );
      CREATE TABLE IF NOT EXISTS profile_visits (
        owner uuid REFERENCES users(id) ON DELETE CASCADE,
        visitor uuid REFERENCES users(id) ON DELETE CASCADE,
        last_seen timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(owner,visitor), CHECK (owner<>visitor)
      );
    `).catch(error=>{ready=null;throw error});
  }
  async function blocked(a,b) {
    await init();
    return (await db.query(`SELECT EXISTS(SELECT 1 FROM member_blocks
      WHERE (actor=$1 AND target=$2) OR (actor=$2 AND target=$1)) AS blocked`,[a,b])).rows[0].blocked;
  }
  async function handle(req,url,reply) {
    const user=await account(req);
    if (!user) return reply(401,{error:'Üye girişi gerekli.'});
    await init();
    if (req.method==='GET'&&url==='/member-social/visitors') {
      const progress=await level(user.id,{admin:user.role==='admin'});
      const rank=vipRank(progress.level);
      const filter=`FROM profile_visits v JOIN users u ON u.id=v.visitor
        WHERE v.owner=$1 AND NOT u.blocked AND NOT EXISTS(
          SELECT 1 FROM member_blocks b WHERE (b.actor=v.owner AND b.target=v.visitor)
          OR (b.actor=v.visitor AND b.target=v.owner))`;
      const totals=await db.query('SELECT count(*)::int AS total '+filter,[user.id]);
      const visitors=rank ? (await db.query(`SELECT u.id,
        CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS name, v.last_seen
        ${filter} AND v.last_seen>now()-make_interval(days=>$2::int)
        ORDER BY v.last_seen DESC LIMIT $3`,[user.id,visitorDays[rank],visitorLimits[rank]])).rows : [];
      return reply(200,{rank,total:totals.rows[0].total,visitors,days:visitorDays[rank],
        tiers:vipThresholds.map((level,index)=>({vip:index+1,level,reward:vipRewards[index]+' · Özel oda emojileri '+vipEmojis[index].join(' ')}))});
    }
    if (req.method!=='POST'||req.headers.origin!==origin) return reply(403,{error:'Bu işleme izin verilmiyor.'});
    const {target,active}=await body(req)||{};
    if (!uuid.test(target||'')||target===String(user.id)) return reply(400,{error:'Üye geçersiz.'});
    if (url==='/member-social/visit') {
      if (!await blocked(user.id,target)) await db.query(`INSERT INTO profile_visits(owner,visitor)
        SELECT id,$2 FROM users WHERE id=$1 AND NOT blocked
        ON CONFLICT(owner,visitor) DO UPDATE SET last_seen=now()
        WHERE profile_visits.last_seen<now()-interval '5 minutes'`,[target,user.id]);
      return reply(200,{ok:true});
    }
    if (url==='/member-social/block-status') {
      const result=await db.query('SELECT 1 FROM member_blocks WHERE actor=$1 AND target=$2',[user.id,target]);
      return reply(200,{active:Boolean(result.rowCount)});
    }
    if (url==='/member-social/block'&&typeof active==='boolean') {
      if (active) await db.query(`INSERT INTO member_blocks(actor,target)
        SELECT $1,id FROM users WHERE id=$2 AND NOT blocked ON CONFLICT DO NOTHING`,[user.id,target]);
      else await db.query('DELETE FROM member_blocks WHERE actor=$1 AND target=$2',[user.id,target]);
      return reply(200,{active});
    }
    return reply(404,{error:'İşlem bulunamadı.'});
  }
  return {handle,init,blocked};
}
module.exports={createMemberSocial};
