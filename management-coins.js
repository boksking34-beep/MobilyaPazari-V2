'use strict';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const walletCap=String(Number.MAX_SAFE_INTEGER);
const operationCap=1000000000n;
const publicIdCap=9223372036854775807n;

class ManagementCoinsError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
function integral(value,max){
  if(typeof value==='number'&&!Number.isSafeInteger(value))return null;
  if(typeof value!=='number'&&typeof value!=='string')return null;
  const text=String(value).trim();
  return /^[1-9]\d{0,18}$/.test(text)&&BigInt(text)<=max?text:null;
}
const validUuid=id=>typeof id==='string'&&uuid.test(id);
const denied=()=>new ManagementCoinsError(403,'Bu işlem yalnızca Yönetim hesabına açık.');
const notFound=()=>new ManagementCoinsError(404,'Bu ID ile uygun bir üye bulunamadı.');
const invalid=message=>new ManagementCoinsError(400,message);
const conflict=()=>new ManagementCoinsError(409,'Bu işlem numarası farklı bir işlemde kullanılmış.');

function createManagementCoins({db,initializeWallet}){
  async function find(sql,actor,publicId,lock=false){
    if(!validUuid(actor)) throw denied();
    const {rows}=await sql.query(`
      SELECT id,role,blocked,public_id::text AS public_id,username FROM users
      WHERE id=$1 OR public_id=$2::bigint ORDER BY id ${lock?'FOR NO KEY UPDATE':''}
    `,[actor,publicId]);
    const manager=rows.find(row=>row.id===actor.toLowerCase());
    if(manager?.role!=='admin'||manager.blocked)throw denied();
    const target=rows.find(row=>row.public_id===publicId);
    if(!target||target.role==='admin'||target.blocked)throw notFound();
    return target;
  }

  const display=target=>({publicId:target.public_id,username:target.username||'uye'+target.public_id});

  async function recipient(actorId,publicId){
    const id=integral(publicId,publicIdCap);
    if(!id)throw invalid('Geçerli bir üye ID’si gir.');
    return display(await find(db,actorId,id));
  }

  async function transfer(actorId,data){
    const id=integral(data?.publicId,publicIdCap);
    const amount=integral(data?.amount,operationCap);
    if(!validUuid(actorId))throw denied();
    if(!id||!amount||!validUuid(data?.requestId))
      throw invalid('Üye ID’si, işlem numarası veya jeton miktarı geçersiz. 1–1.000.000.000 jeton gir.');
    const requestId=data.requestId.toLowerCase();
    await initializeWallet();
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      // Use a lock compatible with FK key-share checks by concurrent gift and
      // topup transactions that may update the same wallet.
      const target=await find(c,actorId,id,true);
      const ledger=await c.query(`
        INSERT INTO gift_ledger(id,user_id,delta,reason,actor_id)
        VALUES($1,$2,$3::bigint,'admin_adjustment',$4)
        ON CONFLICT(id) DO NOTHING RETURNING id
      `,[requestId,target.id,amount,actorId]);
      const alreadyApplied=ledger.rows.length===0;
      let balance;
      if(alreadyApplied){
        const {rows:[previous]}=await c.query(`
          SELECT l.user_id,l.actor_id,l.reason,l.delta::text AS amount,COALESCE(w.balance,0)::text AS balance
          FROM gift_ledger l LEFT JOIN gift_wallets w ON w.user_id=l.user_id WHERE l.id=$1::uuid
        `,[requestId]);
        if(previous?.user_id!==target.id||previous.actor_id!==actorId.toLowerCase()||
          previous.reason!=='admin_adjustment'||previous.amount!==amount)throw conflict();
        balance=previous.balance;
      }else{
        const {rows:[wallet]}=await c.query(`
          INSERT INTO gift_wallets(user_id,balance) VALUES($1,$2::bigint)
          ON CONFLICT(user_id) DO UPDATE SET balance=gift_wallets.balance+EXCLUDED.balance
          WHERE gift_wallets.balance<=$3::bigint-EXCLUDED.balance
          RETURNING balance::text AS balance
        `,[target.id,amount,walletCap]);
        if(!wallet)throw new ManagementCoinsError(409,'Bu yükleme üyenin jeton bakiye sınırını aşar.');
        balance=wallet.balance;
      }
      await c.query('COMMIT');
      return {...display(target),amount,balance,alreadyApplied};
    }catch(error){
      try{await c.query('ROLLBACK');}catch{}
      throw error;
    }finally{c.release();}
  }

  return {recipient,transfer};
}

module.exports={createManagementCoins};
