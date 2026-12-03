const crypto=require('crypto');
const catalog=require('./gift-catalog');
const packages=new Set(Array.from({length:19},(_,index)=>(index+2)*100000));
// 100,000 coins cost exactly 60,000 kuruş. Every listed package divides by five.
const packageAmountKurus=coins=>packages.has(coins)?coins*3/5:null;
async function transaction(db,fn){
 const c=await db.connect();
 try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result}
 catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
}
async function submit(db,user,coins,reference,receipt){
 if(!user||!packages.has(coins))throw Error('Geçersiz paket');
 reference=String(reference||'').trim().toUpperCase();
 if(!/^[A-Z0-9-]{4,100}$/.test(reference))throw Error('Geçersiz işlem numarası');
 if(receipt!=null&&(typeof receipt!=='string'||receipt.length>2000000||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(receipt)))throw Error('Geçersiz dekont');
 return (await db.query('INSERT INTO gift_topups(id,user_id,coins,payment_reference,receipt,amount_kurus) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,status,amount_kurus',[crypto.randomUUID(),user.id,coins,reference,receipt||null,packageAmountKurus(coins)])).rows[0];
}
async function review(db,actor,id,approve){
 if(actor?.role!=='admin')throw Error('Yetki yok');
 return transaction(db,async c=>{
 const r=(await c.query("UPDATE gift_topups SET status=$2,reviewed_at=now(),reviewed_by=$3 WHERE id=$1 AND status='pending' RETURNING user_id,coins,status",[id,approve?'approved':'rejected',actor.id])).rows[0];
 if(!r)throw Error('Bekleyen işlem bulunamadı');
 if(approve){
 await c.query('INSERT INTO gift_wallets(user_id,balance) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET balance=gift_wallets.balance+EXCLUDED.balance',[r.user_id,r.coins]);
 await c.query("INSERT INTO gift_ledger(id,user_id,delta,reason,actor_id,topup_id) VALUES($1,$2,$3,'topup',$4,$5)",[crypto.randomUUID(),r.user_id,r.coins,actor.id,id]);
 }
 return r.status;
 });
}
const gifts=Object.freeze(Object.fromEntries(Object.entries(catalog).filter(([,gift])=>gift.active).map(([id,gift])=>[id,gift.coins])));
const giftXp=Object.freeze(Object.fromEntries(Object.entries(catalog).filter(([,gift])=>gift.active).map(([id,gift])=>[id,gift.xp])));
function giftCost(gift,admin){
 return admin?0:gifts[gift];
}
async function spend(db,user,gift,deliver=async()=>{},options={}){
 if(!user||!Object.hasOwn(gifts,gift))throw Error('Geçersiz hediye');
 const quantity=options.quantity??1;
 if(!Number.isInteger(quantity)||quantity<1||quantity>20)throw Error('Geçersiz hediye adedi');
 return transaction(db,async c=>{
  const admin=user.role==='admin',cost=giftCost(gift,admin),xp=cost?giftXp[gift]:0;
  const total=cost*quantity;
  if(total){
   const r=await c.query('UPDATE gift_wallets SET balance=balance-$2 WHERE user_id=$1 AND balance >= $2 RETURNING balance',[user.id,total]);
   if(!r.rowCount)throw Error('Yetersiz bakiye');
  }
  let last;
  for(let index=0;index<quantity;index++){
   const id=crypto.randomUUID();
   await c.query('INSERT INTO gift_ledger(id,user_id,delta,reason,actor_id,gift_key,gift_xp,uses_level_curve,uses_hard_curve) VALUES($1,$2,$3,$4,$2,$5,$6,true,true)',[id,user.id,-cost,admin?'admin_gift':'gift',gift,xp]);
   last={id,gift,cost,xp};
   await deliver(last,c,index);
  }
  return {...last,cost:total,xp:xp*quantity};
 });
}
module.exports={submit,review,spend,gifts,giftXp,giftCost,packages,packageAmountKurus};
