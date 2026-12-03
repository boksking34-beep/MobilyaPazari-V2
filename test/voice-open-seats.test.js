'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {ParticipantInfo_State,TrackSource}=require('livekit-server-sdk');
const {createVoiceRooms,feedbackRoom}=require('../voice-rooms');

const uid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [owner,guest,other,monitor,management,outsider]=[1,2,3,4,5,6].map(uid);
const room='voice-'+owner;
const origin='https://mobilya-pazari-v2.onrender.com';

function fixture({permanent=false,open=true}={}){
  const roomName=permanent?feedbackRoom:room;
  const person=(identity,permission={})=>({
    identity,sid:'sid-'+identity,name:'Üye',kind:0,state:ParticipantInfo_State.ACTIVE,permission,tracks:[],
  });
  const host=permanent?management:owner;
  const participants=[person(host,{canPublish:true,canPublishSources:[TrackSource.MICROPHONE]}),person(guest),person(other),person('voice-monitor-'+monitor,{hidden:true})];
  const updates=[];
  const config={is_open:open,seat_limit:4,moderators:[],background:'forest',public_id:101};
  let updateHook=null;
  const client={
    listParticipants:async()=>participants,
    updateParticipant:async(name,identity,{permission})=>{
      updates.push({room:name,identity,permission});
      if(updateHook&&await updateHook(identity,permission)===false)return;
      participants.find(p=>p.identity===identity).permission=permission;
    },
  };
  const db={query:async sql=>{
    const rows=sql.includes('CREATE TABLE IF NOT EXISTS voice_room_settings')?[]:
      sql.startsWith('SELECT u.public_id,COALESCE')?[config]:
      sql.startsWith("SELECT id FROM users WHERE public_id=1")?[{id:management}]:null;
    if(!rows)throw Error('Unexpected query: '+sql);
    return {rows,rowCount:rows.length};
  }};
  const {handle}=createVoiceRooms({
    account:req=>req.user,body:req=>req.data,db,service:()=>client,lifecycleEnabled:false,
    roomEvents:{preferences:async()=>null},vipFor:async()=>0,
    moderation:{getRole:async id=>id===monitor?'moderator':null,isAccountBanned:async()=>null},
  });
  const call=(who,action,extras={},requestOrigin=origin)=>handle({
    method:'POST',headers:{origin:requestOrigin},user:who?{id:who,role:who===management?'admin':'user'}:null,
    data:{room:roomName,action,...extras},
  },'/voice/control',(status,data)=>({status,data}));
  return {call,updates,participants,config,setUpdate(fn){updateHook=fn;}};
}
const state=async(f,user=guest)=>(await f.call(user,'state')).data;

test('ordinary listeners claim open seats through move without permission request or target approval',async()=>{
  const f=fixture();
  const sit=await f.call(guest,'move',{seat:2,target:other});
  assert.deepEqual(sit,{status:200,data:{ok:true,seat:2}});
  assert.equal(f.updates.length,1);
  assert.equal(f.updates[0].identity,guest);
  assert.deepEqual(f.updates[0].permission.canPublishSources,[TrackSource.MICROPHONE]);
  assert.equal(f.updates[0].permission.canPublishData,false);
  assert.deepEqual((await state(f)).seats,{[guest]:2});
  assert.deepEqual((await state(f)).requests,[]);
  assert.equal((await f.call(owner,'approve',{target:other})).status,400);
  assert.equal((await f.call(guest,'move',{seat:3})).status,200);
  assert.equal(f.updates.length,1,'switching a speaking seat must not reset existing mic permissions');
  assert.equal((await f.call(guest,'release')).status,200);
  assert.equal(f.updates.at(-1).permission.canPublish,false);
  assert.equal((await f.call(other,'move',{seat:3})).status,200);
});

test('occupied, locked, reserved, nonexistent and closed seats cannot be claimed',async()=>{
  const f=fixture();
  assert.equal((await f.call(owner,'seat-lock',{seat:3,locked:true})).status,200);
  for(const seat of [1,3,5,'2'])assert.equal((await f.call(guest,'move',{seat})).status,409);
  assert.equal((await f.call(owner,'move',{seat:3})).status,409);
  assert.equal((await f.call(guest,'seat-lock',{seat:3,locked:false})).status,403);
  assert.equal((await f.call(owner,'seat-lock',{seat:3,locked:false})).status,200);
  assert.equal((await f.call(guest,'move',{seat:3})).status,200);
  assert.equal((await f.call(other,'move',{seat:3})).status,409);
  assert.equal((await f.call(owner,'seat-lock',{seat:3,locked:true})).status,409);
  assert.equal((await fixture({open:false}).call(guest,'move',{seat:2})).status,404);
});

test('anonymous, invisible, absent, joining or wrong-origin callers may not take seats',async()=>{
  const f=fixture();
  assert.equal((await f.call(null,'move',{seat:2})).status,401);
  assert.equal((await f.call(guest,'move',{seat:2},'https://outside.test')).status,403);
  assert.equal((await f.call(monitor,'move',{seat:2,invisible:true})).status,403);
  assert.equal((await f.call(outsider,'move',{seat:2})).status,409);
  f.participants.find(p=>p.identity===guest).state=ParticipantInfo_State.JOINING;
  assert.equal((await f.call(guest,'move',{seat:2})).status,409);
  assert.equal(f.updates.length,0);
});

test('simultaneous competing claims and stale permission snapshots cannot replace the first claimant',async()=>{
  const f=fixture();
  let reached,unblock;
  const blocked=new Promise(resolve=>{unblock=resolve;});
  const firstGrant=new Promise(resolve=>{reached=resolve;});
  f.setUpdate(async()=>{reached();await blocked;return false;});
  const first=f.call(guest,'move',{seat:2});
  await firstGrant;
  assert.equal((await f.call(other,'move',{seat:2})).status,409);
  unblock();
  assert.equal((await first).status,200);
  assert.equal((await f.call(other,'move',{seat:2})).status,409);
  assert.deepEqual((await state(f)).seats,{[guest]:2});
  assert.equal(f.updates.length,1);
});

test('Feedback preserves Management seat and both real guest chairs; legacy request and optional invite do not need approval',async()=>{
  const f=fixture({permanent:true});
  assert.equal((await f.call(guest,'move',{seat:1})).status,409);
  assert.equal((await f.call(management,'move',{seat:2})).status,409);
  assert.equal((await f.call(guest,'request')).data.seat,2);
  assert.equal((await f.call(management,'invite',{target:other})).status,200);
  assert.equal((await f.call(other,'accept-invite')).data.seat,3);
  assert.equal((await f.call(guest,'move',{seat:4})).status,409);
  assert.deepEqual((await state(f)).seats,{[guest]:2,[other]:3});
});

test('a failed transport permission update releases the reservation for another member',async()=>{
  const f=fixture();
  f.setUpdate(async()=>{throw Error('local transport update failed');});
  await assert.rejects(f.call(guest,'move',{seat:2}),/local transport update failed/);
  f.setUpdate(null);
  assert.equal((await f.call(other,'move',{seat:2})).status,200);
  assert.deepEqual((await state(f)).seats,{[other]:2});
});
