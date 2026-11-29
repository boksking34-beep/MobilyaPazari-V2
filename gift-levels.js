const { gifts } = require('./gift-wallet');

const badges = Object.freeze({ emerald: 'Zümrüt', violet: 'Mor', gold: 'Altın' });
const rewards = Object.freeze({
  10: 'Canlı sohbet rozeti',
  20: 'Profil çerçevesi',
  30: 'Yayına giriş animasyonu',
  40: 'Hediye vitrini',
  50: 'Kişiselleştirilebilir sohbet rozeti',
});
const costs = Object.fromEntries(Object.entries(gifts).map(([gift, cost]) => [-cost, gift]));
costs[0] = 'rose';

function progress(giftCount) {
  const xp = 10 * Number(giftCount || 0);
  const level = 1 + Math.floor(xp / 100);
  return { xp, level, next: Object.keys(rewards).map(Number).find(required => required > level) || null };
}

async function readLevel(db, userId, { showcase = false } = {}) {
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
  const data = { ...progress(row.earned), badge: row.badge || null };
  if (showcase && data.level >= 40) {
    const history = await db.query(`SELECT delta,count(*) AS quantity FROM gift_ledger
      WHERE user_id=$1 AND reason='gift' GROUP BY delta ORDER BY quantity DESC, delta`, [userId]);
    data.showcase = history.rows.filter(row => costs[row.delta]).map(row =>
      ({ gift: costs[row.delta], count: Number(row.quantity) }));
  }
  return data;
}

async function setBadge(db, userId, badge) {
  if (!Object.hasOwn(badges, badge)) return null;
  const before = await readLevel(db, userId);
  if (before.level < 50) return null;
  await db.query(`INSERT INTO gift_badges(user_id,badge) VALUES($1,$2)
    ON CONFLICT(user_id) DO UPDATE SET badge=EXCLUDED.badge`, [userId,badge]);
  return { ...before, badge };
}

module.exports = { progress, readLevel, setBadge, rewards, badges };
