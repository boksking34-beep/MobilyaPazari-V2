'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createLiveGifts}=require('../live-gifts');
const {packages,packageAmountKurus,submit,spend,gifts,giftXp}=require('../gift-wallet');
const catalog=require('../gift-catalog');

test('all package quotes use the exact kuruş rate, including 100,000 for ₺600',()=>{
 assert.deepEqual([...packages].map(packageAmountKurus),[60,300,600,1500,3000,60000]);
 assert.equal(packageAmountKurus('100000'),null);
});

test('new notices snapshot the server quote rather than a client-entered amount',async()=>{
 let insert;
 const db={query:async(sql,args)=>{insert={sql,args};return {rows:[{amount_kurus:args[5]}]}}};
 const row=await submit(db,{id:'test'},100000,'partygo-test',null);
 assert.match(insert.sql,/receipt,amount_kurus/);
 assert.equal(row.amount_kurus,60000);
 assert.equal(insert.args[3],'PARTYGO-TEST');
});

test('both room catalogs expose the same new gifts; outdated topup quotes cannot create orders', async t=>{
 const payment={GIFT_PAYMENT_IBAN:'TR470000000000000000000000',GIFT_PAYMENT_RECIPIENT:'Test Account',GIFT_PAYMENT_BANK:'Test Bank'};
 for(const [key,value] of Object.entries(payment)){
  const before=process.env[key];process.env[key]=value;
  t.after(()=>{if(before===undefined)delete process.env[key];else process.env[key]=before});
 }
 let writes=0;
 const db={query:async(sql)=>{if(sql.startsWith('INSERT INTO gift_topups'))writes++;return {rows:[]}}};
 const handler=createLiveGifts({db,account:async()=>({id:'test',role:'user'}),body:async req=>req.fixture});
 const call=(path,fixture)=>handler({method:fixture?'POST':'GET',headers:{origin:'https://mobilya-pazari-v2.onrender.com'},fixture},path,(status,data)=>({status,data}));
 const [room,crossRoom]=await Promise.all([call('/live-gifts'),call('/live-gifts/voice-catalog')]);
 assert.ok(room.data.payment);
 assert.deepEqual(room.data.gifts,crossRoom.data.gifts);
 assert.deepEqual(room.data.giftXp,crossRoom.data.giftXp);
 assert.deepEqual(room.data.packages.at(-1),{coins:100000,amountKurus:60000});
 for(const amountKurus of [undefined,59000,50000]){
  const stale=await call('/live-gifts/topup',{coins:100000,reference:'TEST-1234',amountKurus});
  assert.equal(stale.status,409);
 }
 assert.equal(writes,0);
});

test('each premium gift uses the existing wallet and XP transaction for both room types',async()=>{
 const premium=Object.entries(catalog).filter(([,gift])=>gift.asset);
 assert.deepEqual(premium.map(([id])=>id),['vault','yacht','phoenix']);
 for(const [id,gift] of premium) for(const paid of [false,true]){
  const calls=[];
  const c={query:async(sql,args)=>{calls.push({sql,args});return {rowCount:1}},release(){}};
  const result=await spend({connect:async()=>c},{id:'sender',role:'user'},id,async()=>{},{paid,quantity:paid?2:1});
  const qty=paid?2:1;
  assert.equal(result.cost,qty*gifts[id]);
  assert.equal(result.xp,qty*giftXp[id]);
  assert.deepEqual(calls.find(q=>q.sql.startsWith('UPDATE')).args,['sender',qty*gift.coins]);
  assert.equal(calls.filter(q=>q.sql.startsWith('INSERT INTO gift_ledger')).length,qty);
  assert.equal(calls.at(-1).sql,'COMMIT');
 }
});
