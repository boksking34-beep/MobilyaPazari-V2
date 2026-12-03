'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createLiveGifts}=require('../live-gifts');

const sender='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const host='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const viewer='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const absent='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const origin='https://mobilya-pazari-v2.onrender.com';

function setup({voice=false,block=false}={}){
 const writes=[],broadcasts=[];
 const room=(voice?'voice-':'seller-')+host;
 const active=(id,name,isHost=false)=>({
  identity:voice?id:(isHost?'host-'+id:'viewer-'+name),
  name,metadata:JSON.stringify({member:id}),permission:{canPublish:isHost}
 });
 const participants=[active(host,'Host',true),active(sender,'Sender'),active(viewer,'Viewer'),{identity:'viewer-visitor',name:'Visitor'}];
 const client={
  async query(sql,args){
   writes.push({sql,args});
   return {rowCount:1,rows:[]};
  },release(){}
 };
 const db={
  connect:async()=>client,
  async query(sql,args){
   if(sql.startsWith('SELECT id FROM users WHERE')){
    if(voice)return {rowCount:args[0].length,rows:[]};
    return {rowCount:block&&args[0]===viewer?0:1,rows:[]};
   }
   return {rowCount:0,rows:[]};
  }
 };
 const handler=createLiveGifts({db,account:async()=>({id:sender,role:'user'}),body:async req=>req.data,
  service:()=>({listParticipants:async()=>participants,sendData:async(name,payload)=>broadcasts.push([name,JSON.parse(payload)])})});
 const call=(extra,path='/live-gifts/send')=>handler({
  method:extra?'POST':'GET',headers:{origin},data:{room,gift:'balloons',price:500,...extra}
 },path,(status,data)=>({status,data}));
 return {call,writes,broadcasts,room};
}

test('a live gift credits the selected viewer, not the host or their agency',async()=>{
 const {call,writes,broadcasts,room}=setup();
 const r=await call({recipient:viewer});
 assert.equal(r.status,200);
 assert.equal(r.data.event.recipientId,viewer);
 assert.equal(r.data.event.recipient,'Viewer');
 assert.equal(r.data.cost,500);
 assert.equal(writes.find(x=>x.sql.startsWith('INSERT INTO live_gift_deliveries')).args[2],viewer);
 assert.ok(!writes.some(x=>x.sql.includes('INSERT INTO broadcaster_quota')));
 assert.equal(broadcasts[0][0],room);
 assert.equal(broadcasts[0][1].recipientId,viewer);
 const ann=await call(null,'/live-gifts/announcements');
 assert.equal(ann.data[0].recipient,'Viewer');
});

test('live gifts to the broadcaster still count for their agency',async()=>{
 const {call,writes}=setup();
 const r=await call({recipient:host});
 assert.equal(r.status,200);
 assert.equal(writes.find(x=>x.sql.includes('INSERT INTO broadcaster_quota')).args[1],host);
});

test('a stale or blocked live recipient cannot charge a wallet or fall back to the host',async()=>{
 for(const fixture of [{opts:{},id:absent},{opts:{block:true},id:viewer}]){
  const {call,writes,broadcasts}=setup(fixture.opts);
  const r=await call({recipient:fixture.id});
  assert.equal(r.status,409);assert.equal(writes.length,0);assert.equal(broadcasts.length,0);
 }
});

test('voice gifting still supports multiple distinct recipients and correct total charge',async()=>{
 const {call,writes}=setup({voice:true});
 const r=await call({recipients:[viewer,host]});
 assert.equal(r.status,200);
 assert.equal(r.data.cost,1000);
 assert.deepEqual(writes.filter(x=>x.sql.startsWith('INSERT INTO voice_gift_deliveries')).map(x=>x.args[2]),[viewer,host]);
});
