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

async function readEntryTier(db,userId,{admin=false}={}){
  if(admin)return entryTier(0,true);
  const result=await db.query("SELECT COALESCE(sum(coins),0)::text AS approved_coins FROM gift_topups WHERE user_id=$1 AND status='approved'",[userId]);
  return entryTier(result.rows[0]?.approved_coins);
}

module.exports={entryTier,readEntryTier};
