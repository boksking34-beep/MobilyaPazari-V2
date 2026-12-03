'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createLiveGifts}=require('../live-gifts');
const {packages,packageAmountKurus,submit,spend,gifts,giftXp}=require('../gift-wallet');
const catalog=require('../gift-catalog');

test('all package quotes use the exact kuruş rate, as in the displayed 19-package tariff',()=>{
 assert.deepEqual([...packages].map(coins=>[coins,packageAmountKurus(coins)/100]),[
  [200000,1200],[300000,1800],[400000,2400],[500000,3000],[600000,3600],[700000,4200],
  [800000,4800],[900000,5400],[1000000,6000],[1100000,6600],[1200000,7200],[1300000,7800],
  [1400000,8400],[1500000,9000],[1600000,9600],[1700000,10200],[1800000,10800],[1900000,11400],[2000000,12000],
 ]);
 for(const coins of [100,500,1000,2500,5000,100000,'200000',2000001])assert.equal(packageAmountKurus(coins),null);
});

test('new notices snapshot the server quote rather than a client-entered amount',async()=>{
 let insert;
 const db={query:async(sql,args)=>{insert={sql,args};return {rows:[{amount_kurus:args[5]}]}}};
 const row=await submit(db,{id:'test'},200000,'partygo-test',null);
 assert.match(insert.sql,/receipt,amount_kurus/);
 assert.equal(row.amount_kurus,120000);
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
 assert.deepEqual(room.data.packages[0],{coins:200000,amountKurus:120000});
 assert.deepEqual(room.data.packages.at(-1),{coins:2000000,amountKurus:1200000});
 assert.equal(Object.keys(room.data.gifts).length,20);
 for (const key of ['rose','lion','vault','yacht','phoenix']){
  assert.equal(Object.hasOwn(room.data.gifts,key),false);
  assert.equal((await call('/live-gifts/send',{gift:key,room:'seller-test'})).status,400);
 }
 const retiredOrder=await call('/live-gifts/topup',{coins:100000,amountKurus:60000,reference:'TEST-1234'});
 assert.equal(retiredOrder.status,409);
 for(const amountKurus of [undefined,119000,60000]){
  const stale=await call('/live-gifts/topup',{coins:200000,reference:'TEST-1234',amountKurus});
  assert.equal(stale.status,409);
 }
 assert.equal(writes,0);
});

test('each active gift uses the existing wallet and XP transaction for both room types',async()=>{
 const premium=Object.entries(catalog).filter(([,gift])=>gift.active);
 assert.equal(premium.length,20);
 assert.equal(new Set(premium.map(([,gift])=>gift.motion)).size,20);
 assert.equal(new Set(premium.map(([,gift])=>gift.asset+':'+gift.tile)).size,20);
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

test('each active gift has a distinct fast-start MP4 and a WebP atlas',()=>{
 const {readFileSync}=require('node:fs');
 const {join}=require('node:path');
 for(const [id,gift] of Object.entries(catalog)){
  if(!gift.active)continue;
  const video=readFileSync(join(__dirname,'..','gift-videos',id+'.mp4'));
  assert.equal(video.toString('ascii',4,8),'ftyp',id);
  const moov=video.indexOf(Buffer.from('moov')),mdat=video.indexOf(Buffer.from('mdat'));
  assert.ok(moov>0 && mdat>moov,id);
  const art=readFileSync(join(__dirname,'..','.'+gift.asset));
  assert.equal(art.toString('ascii',8,12),'WEBP',id);
 }
});

test('account checkout uses the room tariff and requires a signed-in member',async t=>{
 const vars={GIFT_PAYMENT_IBAN:'TR470000000000000000000000',GIFT_PAYMENT_RECIPIENT:'Fixture',GIFT_PAYMENT_BANK:'Fixture Bank'};
 for(const key of Object.keys(vars)){
  const before=process.env[key];process.env[key]=vars[key];
  t.after(()=>{if(before===undefined)delete process.env[key];else process.env[key]=before});
 }
 const oldOrder={id:'historic',coins:100000,amount_kurus:60000,status:'approved'};
 const requests=[];
 const db={query:async(sql,args)=>{
  requests.push({sql,args});
  if(sql.startsWith('SELECT balance'))return {rows:[{balance:'275000'}]};
  if(sql.includes('FROM gift_topups WHERE user_id'))return {rows:[oldOrder]};
  return {rows:[]};
 }};
 const handler=createLiveGifts({db,account:async req=>req.user});
 const call=(path,user)=>handler({method:'GET',headers:{},user},path,(status,data)=>({status,data}));
 const guest=await call('/live-gifts/topup-options',null);
 assert.equal(guest.status,401);
 assert.equal(requests.length,0);
 const checkout=await call('/live-gifts/topup-options',{id:'viewer',role:'user'});
 assert.equal(checkout.status,200);
 assert.equal(checkout.data.balance,'275000');
 assert.deepEqual(checkout.data.orders,[oldOrder]);
 assert.equal(checkout.data.payment.bank,vars.GIFT_PAYMENT_BANK);
 assert.equal(checkout.data.packages.length,19);
 assert.ok(requests.some(r=>r.sql.includes('FROM gift_topups WHERE user_id=$1')&&r.args[0]==='viewer'));
 assert.ok(!requests.some(r=>r.sql.includes('gifts_by_day')));
 const room=await call('/live-gifts',{id:'viewer',role:'user'});
 assert.deepEqual(checkout.data.packages,room.data.packages);
 assert.deepEqual(checkout.data.payment,room.data.payment);
});
