const { gifts } = require('./gift-wallet');

const badgeThemes = [[60,"ruby","Yakut"],[70,"sapphire","Safir"],[80,"copper","Bakır"],[90,"jade","Yeşim"],[100,"platinum","Platin"],[110,"amethyst","Ametist"],[120,"aurora","Kuzey Işıkları"],[130,"flame","Alev"],[140,"ocean","Okyanus"],[150,"obsidian","Obsidyen"],[160,"solar","Güneş"],[170,"galaxy","Galaksi"],[180,"imperial","İmparator"]];
const badges = Object.freeze({ emerald: 'Zümrüt', violet: 'Mor', gold: 'Altın',
  ...Object.fromEntries(badgeThemes.map(([,key,name])=>[key,name])),
});
const badgeLevels = Object.freeze({emerald:50,violet:50,gold:50,
  ...Object.fromEntries(badgeThemes.map(([level,key])=>[key,level])),
});
const reactionPacks = [
  [0,'Temel',['❤️','👏','🔥','😂','😍','🎉','👍','🙌','🤪','🐒','🐥','🐸','🦆','🤡','🥸','😜']],
  [60,'Destek',['💜','🤝','💯']],
  [80,'Eğlence',['🤩','🎊','🕺']],
  [100,'Sahne',['🎤','🎶','⭐']],
  [120,'Gece',['🌙','🌌','🔮']],
  [140,'Okyanus',['🌊','🐬','🐚']],
  [160,'Galaksi',['🚀','🪐','☄️']],
  [180,'İmparator',['👑','🐉','🏆']],
];
const reactionEffects = [
  [0,'normal','Klasik'],[90,'spark','Kıvılcım'],[130,'wave','Işık dalgası'],
  [170,'comet','Kuyruklu yıldız'],[180,'crown','Altın taç'],
];
const chatLimits = [[0,300],[70,450],[110,650],[150,900]];
const roomRewards = {
  ...Object.fromEntries(reactionPacks.slice(1).map(([level,name])=>[level,name+' emoji paketi'])),
  ...Object.fromEntries(reactionEffects.slice(1).map(([level,,name])=>[level,name+' tepki efekti'])),
  ...Object.fromEntries(chatLimits.slice(1).map(([level,limit])=>[level,'Oda sohbetinde '+limit+' karakter'])),
  180:'İmparator emoji paketi ve Altın taç efekti',
};
function voicePerks(level, vip = 0) {
  return {
    reactions: [...reactionPacks.filter(([required])=>level>=required).flatMap(([, ,emoji])=>emoji), ...vipEmojis.slice(0,vip).flat()],
    effects: reactionEffects.filter(([required])=>level>=required).map(([,key,name])=>({key,name})),
    chatLimit: chatLimits.filter(([required])=>level>=required).at(-1)?.[1] ?? 300,
  };
}
const rewards = Object.freeze({
  10: 'Canlı sohbet rozeti',
  20: 'Profil çerçevesi',
  30: 'Yayına giriş animasyonu',
  40: 'Hediye vitrini',
  50: 'Kişiselleştirilebilir sohbet rozeti',
  ...Object.fromEntries(badgeThemes.map(([level,,name])=>[level,name+' rozeti ve '+roomRewards[level]])),
});
const maxLevel = Math.max(...Object.keys(rewards).map(Number));
const costs = Object.fromEntries(Object.entries(gifts).map(([gift, cost]) => [-cost, gift]));
Object.assign(costs,{0:'rose','-10':'heart','-50':'diamond','-100':'money','-250':'crown','-500':'rocket','-1000':'lion','-2500':'car'});

const vipThresholds=[10,30,50,70,90,110,140,180];
const vipRewards=[
  'Ziyaretçi isimleri · 10 kişilik liste · 24 saat',
  '25 kişilik ziyaretçi listesi · 3 günlük geçmiş',
  '40 kişilik ziyaretçi listesi · 7 günlük geçmiş',
  '60 kişilik ziyaretçi listesi · 14 günlük geçmiş',
  '75 kişilik ziyaretçi listesi · 21 günlük geçmiş',
  '100 kişilik ziyaretçi listesi · 30 günlük geçmiş',
  '150 kişilik ziyaretçi listesi · 60 günlük geçmiş',
  '200 kişilik ziyaretçi listesi · 90 günlük geçmiş',
];
const vipEmojis=[['✨','🤗'],['🥳','😎'],['💎','🌟'],['🦋','🎈'],['🐅','🦁'],['⚡','🔱'],['🌠','🛸'],['🦅','🏅']];

function progress(giftCount) {
  return progressFromXp(10 * Number(giftCount || 0));
}

function progressFromXp(xp) {
  const level = Math.min(maxLevel, 1 + Math.floor(xp / 100));
  return { xp, level, maxLevel, next: Object.keys(rewards).map(Number).find(required => required > level) || null };
}

async function readLevel(db, userId, { showcase = false, admin = false } = {}) {
  const result = await db.query(`
    WITH gifts_by_day AS (
      SELECT delta, (created_at AT TIME ZONE 'Europe/Istanbul')::date AS sent_day, count(*) AS quantity
      FROM gift_ledger WHERE user_id=$1 AND reason='gift' AND gift_xp IS NULL
      GROUP BY delta, sent_day
    )
    SELECT COALESCE(sum(CASE WHEN delta=0 THEN least(quantity,3) ELSE quantity END),0) * 10
      + COALESCE((SELECT sum(gift_xp) FROM gift_ledger WHERE user_id=$1 AND reason='gift'),0) AS earned_xp,
      (SELECT badge FROM gift_badges WHERE user_id=$1) AS badge
    FROM gifts_by_day
  `, [userId]);
  const row = result.rows[0] || {};
  const data = admin ? {xp:null,level:maxLevel,maxLevel,next:null,badge:row.badge||'imperial'} :
    { ...progressFromXp(Number(row.earned_xp || 0)), badge: row.badge || null };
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
  if (before.level < badgeLevels[badge]) return null;
  await db.query(`INSERT INTO gift_badges(user_id,badge) VALUES($1,$2)
    ON CONFLICT(user_id) DO UPDATE SET badge=EXCLUDED.badge`, [userId,badge]);
  return { ...before, badge };
}

module.exports = { progress, readLevel, setBadge, rewards, badges, badgeLevels, voicePerks, vipThresholds, vipRewards, vipEmojis };
