'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createCosmeticStore}=require('../cosmetic-store');

const ids={
  manager:'00000000-0000-0000-0000-000000000001',
  buyer:'00000000-0000-0000-0000-000000000002',
  other:'00000000-0000-0000-0000-000000000003',
  blocked:'00000000-0000-0000-0000-000000000004'
};
const origin='https://fixture.invalid';
const handle=(store,action,{user,role='user',payload,method=payload?'POST':'GET',from=origin,query=''}={})=>{
  const pathname='/api/cosmetics/'+action;
  const req={url:pathname+query,method,headers:{origin:from},user:user?{id:ids[user],role}:null,payload};
  return store.handle(req,pathname,(status,data)=>({status,data}));
};
const makeStore=(db)=>createCosmeticStore({db,origin,account:async req=>req.user,body:async req=>req.payload,initializeWallet:async()=>{}});

test('guests can see Turkish catalog without database access; bad methods and cross-origin writes rejected',async()=>{
  const store=makeStore(null);
  const {data}=await handle(store,'shop');
  assert.equal(data.items.length,8);
  assert.deepEqual(data.items[0],{id:'frame-violet',category:'frame',name:'Mor Yıldız',price:20000});
  assert.equal(data.authenticated,false);
  assert.equal(data.balance,null);
  assert.equal(data.canGrant,false);
  assert.equal((await handle(store,'buy',{method:'GET'})).status,405);
  assert.equal((await handle(store,'buy',{payload:{itemId:'frame-violet'},from:'https://other.invalid'})).status,403);
  assert.equal((await handle(store,'buy',{payload:{itemId:'frame-violet'}})).status,401);
  assert.equal((await handle(store,'grant',{user:'buyer',payload:{itemId:'frame-violet',publicId:'300'}})).status,403);
  assert.equal((await handle(store,'active',{query:'?ids='+encodeURIComponent("abc'")})).status,400);
});

let PGlite;
try{({PGlite}=require('@electric-sql/pglite'));}catch{}
test('isolated PostgreSQL: permanent ownership, exact-ID managed grants, debits, rollback, equip and blocked reads',{skip:!PGlite},async t=>{
  const sql=new PGlite();
  t.after(()=>sql.close());
  await sql.exec(`
    CREATE TABLE users(id uuid PRIMARY KEY, public_id bigint NOT NULL UNIQUE, username text, role text NOT NULL, blocked boolean NOT NULL);
    CREATE TABLE gift_wallets(user_id uuid PRIMARY KEY REFERENCES users(id), balance bigint NOT NULL CHECK(balance>=0));
    INSERT INTO users VALUES
      ('${ids.manager}',1,'Yönetim','admin',false),
      ('${ids.buyer}',200,'Alıcı','user',false),
      ('${ids.other}',300,'Deneme','user',false),
      ('${ids.blocked}',400,'Engelli','user',true);
    INSERT INTO gift_wallets VALUES ('${ids.buyer}',95000),('${ids.manager}',1234);
  `);
  const query=async (str,values)=>{const result=await sql.query(str,values);return {...result,rowCount:result.rows.length||result.affectedRows||0};};
  const db={
    query:async (str,values)=>{
      if(str.includes('CREATE TABLE')) return sql.exec(str);
      return query(str,values);
    },
    connect:async ()=>({query,release(){}})
  };
  const store=makeStore(db);
  const buy=itemId=>handle(store,'buy',{user:'buyer',payload:{itemId}});
  const grant=(publicId,itemId,user='manager')=>handle(store,'grant',{user,role:'admin',payload:{publicId,itemId}});
  const equip=(category,itemId)=>handle(store,'equip',{user:'buyer',payload:{category,itemId}});
  const balance=async()=>Number((await query('SELECT balance FROM gift_wallets WHERE user_id=$1',[ids.buyer])).rows[0].balance);

  const reserved=()=>handle(store,'active',{query:'?ids='+ids.manager+','+ids.buyer});
  assert.deepEqual((await reserved()).data,{equippedByUserId:{
    [ids.manager]:{frame:'frame-imperial',voice:'voice-imperial',name:null}
  }});
  assert.equal((await buy('frame-imperial')).status,400);
  assert.equal((await grant('200','voice-imperial')).status,400);
  assert.equal((await equip('frame','frame-imperial')).status,400);
  assert.equal(await balance(),95000);
  await query('UPDATE users SET blocked=true WHERE id=$1',[ids.manager]);
  assert.deepEqual((await reserved()).data,{equippedByUserId:{}});
  await query('UPDATE users SET blocked=false WHERE id=$1',[ids.manager]);

  const first=await buy('frame-violet');
  assert.equal(first.status,200);
  assert.equal(first.data.balance,75000);
  assert.equal(first.data.alreadyOwned,false);
  assert.deepEqual(first.data.owned,['frame-violet']);
  assert.equal((await buy('frame-violet')).data.alreadyOwned,true);
  assert.equal((await buy('frame-ember')).status,409);
  assert.equal(await balance(),75000);
  assert.equal((await query("SELECT 1 FROM cosmetic_ownership WHERE item_id='frame-ember'")).rows.length,0);

  assert.equal((await grant('0300','frame-royal')).status,400);
  assert.equal((await grant('400','frame-royal')).status,404);
  assert.equal((await grant('1','frame-royal')).status,404);
  assert.equal((await grant('300','frame-royal','buyer')).status,403);
  const gift=await grant('200','frame-royal');
  assert.equal(gift.data.publicId,'200');
  assert.equal(gift.data.username,'Alıcı');
  assert.equal(gift.data.balance,1234);
  assert.equal(await balance(),75000);
  assert.equal((await grant('200','frame-royal')).data.alreadyOwned,true);
  assert.equal((await buy('frame-royal')).data.alreadyOwned,true);
  assert.equal(await balance(),75000);
  const audit=(await query('SELECT source,actor_id,coins_charged FROM cosmetic_ownership ORDER BY coins_charged')).rows;
  assert.deepEqual(audit,[
    {source:'management',actor_id:ids.manager,coins_charged:0},
    {source:'purchase',actor_id:ids.buyer,coins_charged:20000}
  ]);

  assert.equal((await equip('name','frame-violet')).status,400);
  assert.equal((await equip('voice','voice-aurora')).status,403);
  assert.equal((await equip('frame','frame-royal')).data.equipped.frame,'frame-royal');
  assert.equal((await equip('frame','frame-violet')).data.equipped.frame,'frame-violet');
  const persisted=makeStore(db);
  const publicRead=()=>handle(persisted,'active',{query:'?ids='+ids.buyer+','+ids.other});
  assert.deepEqual((await publicRead()).data,{equippedByUserId:{[ids.buyer]:{frame:'frame-violet',voice:null,name:null}}});
  await query('UPDATE users SET blocked=true WHERE id=$1',[ids.buyer]);
  assert.deepEqual((await publicRead()).data,{equippedByUserId:{}});
  await query('UPDATE users SET blocked=false WHERE id=$1',[ids.buyer]);
  assert.equal((await equip('frame',null)).data.equipped.frame,null);
  assert.deepEqual((await publicRead()).data,{equippedByUserId:{}});
  assert.deepEqual((await handle(persisted,'shop',{user:'buyer'})).data.owned,['frame-royal','frame-violet']);
  const managementClaim=await handle(store,'buy',{user:'manager',role:'admin',payload:{itemId:'name-solar'}});
  assert.equal(managementClaim.status,200);
  assert.equal(managementClaim.data.unlimitedCoins,true);
  assert.equal(managementClaim.data.balance,1234);
  assert.ok(managementClaim.data.owned.includes('name-solar'));
  const otherShop=await handle(persisted,'shop',{user:'buyer'});
  assert.equal(otherShop.data.unlimitedCoins,false);
});
