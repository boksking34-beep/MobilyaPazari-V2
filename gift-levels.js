const { gifts } = require('./gift-wallet');

const badges = Object.freeze({ emerald: 'Zümrüt', violet: 'Mor', gold: 'Altın' });
const rewards = Object.freeze({
  10: 'Canlı sohbet rozeti',
  20: 'Profil çerçevesi',
  30: 'Yayına giriş animasyonu',
  40: 'Hediye vitrini',
  50: 'Kişiselleştirilebilir sohbet rozeti',
});
const maxLevel = Math.max(...Object.keys(rewards).map(Number));
const costs = Object.fromEntries(Object.entries(gifts).map(([gift, cost]) => [-cost, gift]));
costs[0] = 'rose';

function progress(giftCount) {
  const xp = 10 * Number(giftCount || 0);
  const level = Math.min(maxLevel, 1 + Math.floor(xp / 100));
  return { xp, level, maxLevel, next: Object.keys(rewards).map(Number).find(required => required > level) || null };
}

async function readLevel(db, userId, { showcase = false, admin = false } = {}) {
  const result = await db.query(`
    WITH gifts_by_day AS (
      SELECT delta, (created_at AT TIME ZONE 'Europe/Istanbul')::date AS sent_day, count(*) AS quantity
      FROM gift_ledger WHERE user_id=$1 AND reason='gift'
      GROUP BY delta, sent_day
    )
    SELECT COALESCE(sum(CASE WHEN delta=0 THEN least(quantity,3) ELSE quantity END),0) AS earned,
      (SELECT badge FROM gift_badges WHERE user_id=$1) AS badge
    FROM gifts_by_day
  `, [userId]);
  const row = result.rows[0] || {};
  const data = admin ? {xp:null,level:maxLevel,maxLevel,next:null,badge:row.badge||'gold'} :
    { ...progress(row.earned), badge: row.badge || null };
  if (showcase && data.level >= 40) {
    const history = await db.query(`SELECT gift_key,delta,count(*) AS quantity FROM gift_ledger
      WHERE user_id=$1 AND (reason='gift' OR ($2 AND reason='admin_gift' AND gift_key IS NOT NULL))
      GROUP BY gift_key,delta`, [userId,admin]);
    const counts = new Map();
    for (const row of history.rows) {
      const gift = row.gift_key || costs[row.delta];
      if (Object.hasOwn(gifts,gift)) counts.set(gift,(counts.get(gift)||0)+Number(row.quantity));
    }
    data.showcase = [...counts].sort((a,b)=>b[1]-a[1]).map(([gift,count])=>({gift,count}));
  }
  return data;
}

async function setBadge(db, userId, badge, admin = false) {
  if (!Object.hasOwn(badges, badge)) return null;
  const before = await readLevel(db, userId,{admin});
  if (before.level < 50) return null;
  await db.query(`INSERT INTO gift_badges(user_id,badge) VALUES($1,$2)
    ON CONFLICT(user_id) DO UPDATE SET badge=EXCLUDED.badge`, [userId,badge]);
  return { ...before, badge };
}

module.exports = { progress, readLevel, setBadge, rewards, badges };
