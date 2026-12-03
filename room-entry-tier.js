'use strict';

const paidTiers=Object.freeze([
  [2_000_000n,'eclipse'],[1_000_000n,'aurora'],[500_000n,'gold'],[200_000n,'spotlight'],
]);

function entryTier(approvedCoins,admin=false){
  if(admin)return 'management';
  let total;
  try{total=BigInt(approvedCoins??0)}catch{return null;}
  return paidTiers.find(([minimum])=>total>=minimum)?.[1]??null;
}

async function readPaidEntryAccess(db,userId){
  // Approved amounts still qualify cumulatively. Only a dated approval can
  // start or renew use, and the database clock enforces seven full 24h days.
  const result=await db.query(`
    SELECT COALESCE(sum(coins),0)::text AS approved_coins,
           max(reviewed_at) FILTER (WHERE reviewed_at <= CURRENT_TIMESTAMP)
             + INTERVAL '168 hours' AS access_expires_at
    FROM gift_topups WHERE user_id=$1 AND status='approved'
    HAVING max(reviewed_at) FILTER (WHERE reviewed_at <= CURRENT_TIMESTAMP)
      > CURRENT_TIMESTAMP - INTERVAL '168 hours'
  `,[userId]);
  const row=result.rows[0];
  const tier=entryTier(row?.approved_coins);
  const expiry=new Date(row?.access_expires_at).getTime();
  return tier&&Number.isFinite(expiry)?{tier,expiresAt:new Date(expiry).toISOString()}:null;
}

async function readEntryTier(db,userId,{admin=false}={}){
  if(admin)return entryTier(0,true);
  return (await readPaidEntryAccess(db,userId))?.tier??null;
}

module.exports={entryTier,readEntryTier,readPaidEntryAccess};
