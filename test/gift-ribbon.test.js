'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createLiveGifts}=require('../live-gifts');
const [sender,host,...viewers]=['a','b','c','d','e','f'].map(c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12));
const origin='https://mobilya-pazari-v2.onrender.com';

function setup({voice=false,locked=false,hiddenSender=false,hiddenTarget=false,failedCommit=false,failedBroadcast=false}={}){
 const room=(voice?'voice-':'seller-')+host;
 const order=[];
 const participant=(id,name,isHost=false,hidden=false)=>({
   identity:voice?id:isHost?'host-'+id:hidden?'monitor-'+id:'viewer-'+id,
   sid:'PA_'+id,metadata:JSON.stringify({member:id}),name,
   permission:{canPublish:isHost,hidden}
 });
 const participants=[participant(host,'Yayıncı',true),participant(sender,'Gönderen',false,hiddenSender),
   ...viewers.map((id,index)=>participant(id,'Alıcı '+(index+1),false,hiddenTarget&&index===0))];
 const broadcasts=[];
 const db={
   async query(sql,args){
     if(sql.startsWith('SELECT id FROM users'))return {rowCount:Array.isArray(args[0])?args[0].length:1,rows:[]};
     if(sql.includes('FROM voice_room_settings'))return {rows:[{locked}]};
     return {rows:[]};
   },
   async connect(){return {release(){},async query(sql){
     if(sql==='COMMIT'&&failedCommit)throw Error('fixture commit error');
     if(['BEGIN','COMMIT','ROLLBACK'].includes(sql))order.push(sql);
     return {rowCount:1,rows:[]};
   }};}
 };
 const gifts=createLiveGifts({db,account:async()=>({id:sender,role:'user'}),
  body:async req=>req.payload,service:()=>({
    listParticipants:async()=>participants,
    sendData(_room,data){
      order.push('broadcast');
      if(failedBroadcast)throw Error('fixture transport unavailable');
      broadcasts.push(JSON.parse(data));
    }
  })});
 const request=(path,payload)=>gifts({method:payload?'POST':'GET',headers:{origin},payload},'/live-gifts/'+path,(status,data)=>({status,data}));
 return {order,broadcasts,send:()=>request('send',{room,gift:'balloons',price:500,...(voice?{recipients:viewers}:{recipient:viewers[0]})}),
   announcements:()=>request('announcements')};
}

test('live local and public events share trusted member IDs, source and timestamp after commit',async()=>{
 const f=setup();
 const {data}=await f.send();
 const [publicItem]=(await f.announcements()).data;
 assert.deepEqual(f.order,['BEGIN','COMMIT','broadcast']);
 assert.deepEqual(f.broadcasts,[data.event]);
 assert.equal(publicItem.senderId,sender);
 assert.equal(publicItem.recipientId,viewers[0]);
 assert.equal(publicItem.source,'live');
 assert.equal(publicItem.at,data.event.at);
 assert.equal(publicItem.recipientCount,1);
 assert.deepEqual(publicItem.recipients,[{id:viewers[0],name:'Alıcı 1'}]);
 assert.equal(publicItem.member,undefined);
});

test('voice multi-recipient details are capped, keep actual count and remain local in a locked room',async()=>{
 for(const locked of [false,true]){
   const f=setup({voice:true,locked});
   const {data}=await f.send();
   assert.equal(data.event.source,'voice');
   assert.equal(data.event.recipientCount,viewers.length);
   assert.equal(data.event.recipientId,undefined);
   assert.deepEqual(data.event.recipients.map(person=>person.id),viewers.slice(0,3));
   assert.deepEqual(f.broadcasts,[data.event]);
   const publicItems=(await f.announcements()).data;
   assert.equal(publicItems.length,locked?0:1);
   if(!locked)assert.deepEqual(publicItems[0].recipients,data.event.recipients);
 }
});

test('hidden participants are anonymized locally and excluded from the public gift stream',async()=>{
 for(const party of ['hiddenSender','hiddenTarget']){
   const f=setup({[party]:true});
   assert.equal((await f.send()).status,200);
   assert.deepEqual((await f.announcements()).data,[]);
   const [event]=f.broadcasts;
   const serialized=JSON.stringify(event);
   assert.equal(serialized.includes(party==='hiddenSender'?sender:viewers[0]),false);
   assert.equal(serialized.includes('Gizli üye'),true);
 }
});

test('failed commit never publishes; failed LiveKit delivery does not turn a committed gift into a failed request',async t=>{
 const rejected=setup({failedCommit:true});
 await assert.rejects(rejected.send(),/fixture commit error/);
 assert.deepEqual(rejected.order,['BEGIN','ROLLBACK']);
 assert.deepEqual((await rejected.announcements()).data,[]);

 t.mock.method(console,'error',()=>{});
 const committed=setup({failedBroadcast:true});
 assert.equal((await committed.send()).status,200);
 assert.deepEqual(committed.order,['BEGIN','COMMIT','broadcast']);
 assert.equal((await committed.announcements()).data.length,1);
});
