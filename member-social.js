const {vipThresholds,vipRewards,vipEmojis}=require('./gift-levels');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const origin='https://mobilya-pazari-v2.onrender.com';
const vipPrices=[100,150,200,300,450,650,900,1250];
const visitorLimits=[0,10,25,40,60,75,100,150,200];
const visitorDays=[0,1,3,7,14,21,30,60,90];

function createMemberSocial({db,account,body,initializeWallet}) {
  let ready;
  let vipReady;
  function init() {
    return ready ||= db.query(`
      CREATE TABLE IF NOT EXISTS member_blocks (
        actor uuid REFERENCES users(id) ON DELETE CASCADE,
        target uuid REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY(actor,target), CHECK (actor<>target)
      );
      CREATE TABLE IF NOT EXISTS member_friendships (
        member_a uuid REFERENCES users(id) ON DELETE CASCADE,
        member_b uuid REFERENCES users(id) ON DELETE CASCADE,
        requested_by uuid NOT NULL,
        accepted boolean NOT NULL DEFAULT false,
        PRIMARY KEY(member_a,member_b),
        CHECK(member_a<member_b AND requested_by IN (member_a,member_b))
      );
      CREATE INDEX IF NOT EXISTS member_friendships_member_b_idx ON member_friendships(member_b);
      CREATE TABLE IF NOT EXISTS profile_visits (
        owner uuid REFERENCES users(id) ON DELETE CASCADE,
        visitor uuid REFERENCES users(id) ON DELETE CASCADE,
        last_seen timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(owner,visitor), CHECK (owner<>visitor)
      );
    `).catch(error=>{ready=null;throw error});
  }
  async function migrateVip() {
    await initializeWallet();
    const connection=await db.connect();
    try {
      await connection.query('BEGIN');
      await connection.query("SELECT pg_advisory_xact_lock(hashtext('alsat360-vip-purchases-v1'))");
      await connection.query(`
        CREATE TABLE IF NOT EXISTS vip_entitlements (
          user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          rank integer NOT NULL CHECK(rank BETWEEN 1 AND 8)
        );
        CREATE TABLE IF NOT EXISTS vip_purchases (
          user_id uuid REFERENCES users(id) ON DELETE CASCADE,
          rank integer CHECK(rank BETWEEN 1 AND 8),
          coins integer NOT NULL CHECK(coins>0),
          purchased_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY(user_id,rank)
        );
        CREATE TABLE IF NOT EXISTS vip_migrations (name text PRIMARY KEY);
      `);
      const marker=await connection.query("INSERT INTO vip_migrations(name) VALUES('level-vip-snapshot') ON CONFLICT DO NOTHING RETURNING name");
      if(marker.rowCount)await connection.query(`
        WITH daily AS (
          SELECT user_id,delta,(created_at AT TIME ZONE 'Europe/Istanbul')::date AS day,count(*) AS quantity
          FROM gift_ledger WHERE reason='gift' AND gift_xp IS NULL GROUP BY user_id,delta,day
        ), previous_levels AS (
          SELECT user_id,1+floor(sum(CASE WHEN delta=0 THEN least(quantity,3) ELSE quantity END)/10) AS level
          FROM daily GROUP BY user_id
        ), ranks AS (
          SELECT user_id, (SELECT count(*) FROM unnest($1::int[]) AS thresholds(required) WHERE required<=level) AS rank
          FROM previous_levels
        )
        INSERT INTO vip_entitlements(user_id,rank)
        SELECT user_id,rank FROM ranks WHERE rank>0 ON CONFLICT DO NOTHING
      `,[vipThresholds]);
      await connection.query('COMMIT');
    } catch(error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally { connection.release(); }
  }
  function prepareVip() {
    return vipReady ||= migrateVip().catch(error=>{vipReady=null;throw error});
  }
  async function vipFor(user) {
    if(user.role==='admin')return vipPrices.length;
    await prepareVip();
    return (await db.query('SELECT rank FROM vip_entitlements WHERE user_id=$1',[user.id])).rows[0]?.rank || 0;
  }
  async function purchaseVip(user,rank,quotedPrice,reply) {
    if(user.role==='admin'||!Number.isInteger(rank)||rank<1||rank>vipPrices.length)
      return reply(400,{error:'Geçersiz VIP kademesi.'});
    const price=vipPrices[rank-1];
    if(quotedPrice!==price)return reply(409,{error:'Fiyat değişti. VIP menüsünü yeniden aç.'});
    await prepareVip();
    const connection=await db.connect();
    try {
      await connection.query('BEGIN');
      await connection.query('SELECT pg_advisory_xact_lock(hashtext($1))',['vip:'+user.id]);
      const current=(await connection.query('SELECT rank FROM vip_entitlements WHERE user_id=$1',[user.id])).rows[0]?.rank || 0;
      if(rank!==current+1) {
        await connection.query('ROLLBACK');
        return reply(409,{error:'Yalnızca sıradaki VIP kademesini satın alabilirsin.'});
      }
      const wallet=await connection.query('UPDATE gift_wallets SET balance=balance-$2 WHERE user_id=$1 AND balance >= $2 RETURNING balance',[user.id,price]);
      if(!wallet.rowCount) {
        await connection.query('ROLLBACK');
        return reply(409,{error:'Yetersiz jeton bakiyesi.'});
      }
      await connection.query('INSERT INTO vip_purchases(user_id,rank,coins) VALUES($1,$2,$3)',[user.id,rank,price]);
      await connection.query(`INSERT INTO vip_entitlements(user_id,rank) VALUES($1,$2)
        ON CONFLICT(user_id) DO UPDATE SET rank=EXCLUDED.rank`,[user.id,rank]);
      await connection.query('COMMIT');
      return reply(200,{rank,balance:wallet.rows[0].balance});
    } catch(error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally { connection.release(); }
  }

  async function blocked(a,b) {
    await init();
    return (await db.query(`SELECT EXISTS(SELECT 1 FROM member_blocks
      WHERE (actor=$1 AND target=$2) OR (actor=$2 AND target=$1)) AS blocked`,[a,b])).rows[0].blocked;
  }
  function friendshipFilter(first,second) {
    return `f.member_a=LEAST(${first}::uuid,${second}::uuid)
      AND f.member_b=GREATEST(${first}::uuid,${second}::uuid)`;
  }
  function friendsOnly(first,second) {
    return `EXISTS(SELECT 1 FROM member_friendships f WHERE ${friendshipFilter(first,second)} AND f.accepted)`;
  }
  async function friendship(user,target) {
    const {rows:[row]}=await db.query(`SELECT u.id,
      EXISTS(SELECT 1 FROM member_blocks b WHERE (b.actor=$1 AND b.target=$2)
        OR (b.actor=$2 AND b.target=$1)) AS blocked,
      CASE WHEN f.accepted THEN 'friends' WHEN f.requested_by=$1 THEN 'outgoing'
        WHEN f.requested_by=$2 THEN 'incoming' ELSE 'none' END AS state
      FROM users u LEFT JOIN member_friendships f ON ${friendshipFilter('$1','$2')}
      WHERE u.id=$2 AND NOT u.blocked`,[user,target]);
    return row&&!row.blocked ? row.state : 'unavailable';
  }
  async function friendAction(user,target,action,reply) {
    if (action==='status') return reply(200,{state:await friendship(user,target)});
    if (action==='remove') {
      await db.query(`DELETE FROM member_friendships f WHERE ${friendshipFilter('$1','$2')}`,[user,target]);
      return reply(200,{state:await friendship(user,target)});
    }
    if (action!=='request'&&action!=='accept') return reply(400,{error:'Geçersiz arkadaşlık işlemi.'});
    const eligible=`EXISTS(SELECT 1 FROM users u WHERE u.id=$2 AND NOT u.blocked)
      AND NOT EXISTS(SELECT 1 FROM member_blocks b WHERE (b.actor=$1 AND b.target=$2)
        OR (b.actor=$2 AND b.target=$1))`;
    if (action==='request') await db.query(`INSERT INTO member_friendships(member_a,member_b,requested_by)
      SELECT LEAST($1::uuid,$2::uuid),GREATEST($1::uuid,$2::uuid),$1 WHERE ${eligible}
      ON CONFLICT DO NOTHING`,[user,target]);
    else await db.query(`UPDATE member_friendships f SET accepted=true
      WHERE ${friendshipFilter('$1','$2')} AND f.requested_by=$2 AND ${eligible}`,[user,target]);
    return reply(200,{state:await friendship(user,target)});
  }
  async function handle(req,url,reply) {
    const user=await account(req);
    if (!user) return reply(401,{error:'Üye girişi gerekli.'});
    await init();
    if (req.method==='GET'&&url==='/member-social/friends') {
      const {rows}=await db.query(`SELECT u.id,
        CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS name,
        CASE WHEN f.accepted THEN 'friends' WHEN f.requested_by=$1 THEN 'outgoing' ELSE 'incoming' END AS state
        FROM member_friendships f JOIN users u ON u.id=CASE WHEN f.member_a=$1 THEN f.member_b ELSE f.member_a END
        WHERE (f.member_a=$1 OR f.member_b=$1) AND NOT u.blocked AND NOT EXISTS (
          SELECT 1 FROM member_blocks b WHERE (b.actor=$1 AND b.target=u.id) OR (b.actor=u.id AND b.target=$1)
        ) ORDER BY (NOT f.accepted AND f.requested_by<>$1) DESC,name,u.id`,[user.id]);
      return reply(200,rows);
    }
    if (req.method==='GET'&&url==='/member-social/visitors') {
      await prepareVip();
      const rank=await vipFor(user);
      const balance=(await db.query('SELECT balance FROM gift_wallets WHERE user_id=$1',[user.id])).rows[0]?.balance || '0';
      const filter=`FROM profile_visits v JOIN users u ON u.id=v.visitor
        WHERE v.owner=$1 AND NOT u.blocked AND NOT EXISTS(
          SELECT 1 FROM member_blocks b WHERE (b.actor=v.owner AND b.target=v.visitor)
          OR (b.actor=v.visitor AND b.target=v.owner))`;
      const totals=await db.query('SELECT count(*)::int AS total '+filter,[user.id]);
      const visitors=rank ? (await db.query(`SELECT u.id,
        CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS name, v.last_seen
        ${filter} AND v.last_seen>now()-make_interval(days=>$2::int)
        ORDER BY v.last_seen DESC LIMIT $3`,[user.id,visitorDays[rank],visitorLimits[rank]])).rows : [];
      return reply(200,{rank,balance,total:totals.rows[0].total,visitors,days:visitorDays[rank],
        tiers:vipPrices.map((price,index)=>({vip:index+1,price,reward:vipRewards[index]+' · Özel oda emojileri '+vipEmojis[index].join(' ')}))});
    }
    if (req.method!=='POST'||req.headers.origin!==origin) return reply(403,{error:'Bu işleme izin verilmiyor.'});
    const {target,active,rank,price,action}=await body(req)||{};
    if(url==='/member-social/vip-buy')return purchaseVip(user,rank,price,reply);
    if (!uuid.test(target||'')||target===String(user.id)) return reply(400,{error:'Üye geçersiz.'});
    if (url==='/member-social/friend') return friendAction(user.id,target,action,reply);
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
      if (active) await db.query(`WITH blocked AS (
        INSERT INTO member_blocks(actor,target) SELECT $1,id FROM users WHERE id=$2 AND NOT blocked ON CONFLICT DO NOTHING
      ) DELETE FROM member_friendships f WHERE ${friendshipFilter('$1','$2')}`,[user.id,target]);
      else await db.query('DELETE FROM member_blocks WHERE actor=$1 AND target=$2',[user.id,target]);
      return reply(200,{active});
    }
    return reply(404,{error:'İşlem bulunamadı.'});
  }
  return {handle,init,blocked,prepareVip,vipFor,friendship,friendsOnly};
}
module.exports={createMemberSocial};
