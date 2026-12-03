'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {ParticipantInfo_State, TrackSource, DataPacket_Kind}=require('livekit-server-sdk');
const {createVoiceRooms}=require('../voice-rooms');
const catalog=require('../voice-reaction-catalog');
const origin='https://mobilya-pazari-v2.onrender.com';
const uid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const owner=uid(1), seated=uid(2), listener=uid(3), hidden=uid(4), outsider=uid(5), joining=uid(6);
const room='voice-'+owner;
function fixture({failDelivery=false}={}){
  const participant=(identity,canPublish=false)=>({
    identity, name:'Deneme Üyesi',sid:'PA_'+identity,kind:0,state:ParticipantInfo_State.ACTIVE,metadata:'{"level":3}',
    permission:{canPublish,canPublishSources:canPublish?[TrackSource.MICROPHONE]:[]},
  });
  const people=[participant(owner),participant(seated,true),participant(listener),
    {...participant('voice-monitor-'+hidden,true),permission:{hidden:true,canPublish:true}},
    {...participant(joining,true),state:ParticipantInfo_State.JOINING}];
  const calls=[];
  const configuration={is_open:true,public_id:101,seat_limit:8,moderators:[],background:'lounge',password_hash:null};
  const db={async query(statement){
    if(statement.includes('CREATE TABLE IF NOT EXISTS voice_room_settings'))return {rows:[],rowCount:0};
    if(statement.startsWith('SELECT u.public_id,COALESCE'))return {rows:[configuration],rowCount:1};
    throw Error('Unexpected SQL: '+statement);
  }};
  const service={
    listParticipants:async()=>people,
    async sendData(roomName,body,kind,options){
      calls.push({roomName,body:JSON.parse(body.toString()),kind,options});
      if(failDelivery)throw Error('Synthetic LiveKit unavailable');
    },
  };
  const {handle}=createVoiceRooms({
    account:req=>req.user,body:req=>req.body,db,service:()=>service,level:async()=>({level:3}),vipFor:async()=>0,
    rolesFor:async()=>[],roomEvents:{preferences:async()=>null},
    moderation:{getRole:async id=>id===hidden?'moderator':null,isAccountBanned:async()=>null},lifecycleEnabled:false
  });
  const request=(user,action,fields={},site=origin)=>handle({
    method:'POST',headers:{origin:site},user:user?{id:user,role:'user'}:null,body:{action,room,...fields}
  },'/voice/control',(status,data)=>({status,data}));
  return {request,people,calls};
}

test('a valid seated sender emits the same compact server-authored event for HTTP, LiveKit and recovery state',async()=>{
  const f=fixture();
  const result=await f.request(seated,'video-reaction',{
    reactionId:'laugh',member:listener,sid:'forged',url:'https://not-the-gift.test/injected.mp4',target:owner,
  });
  assert.equal(result.status,201);
  assert.deepEqual(Object.keys(result.data),['type','id','member','sid','reactionId','at']);
  assert.equal(result.data.member,seated);
  assert.equal(result.data.sid,'PA_'+seated);
  assert.equal(result.data.reactionId,'laugh');
  assert.deepEqual(f.calls,[{roomName:room,body:result.data,kind:DataPacket_Kind.RELIABLE,options:{topic:'partygo.voice-video-reaction'}}]);
  const listenerState=await f.request(listener,'state');
  assert.deepEqual(listenerState.data.videoReactions,[result.data]);
  assert.deepEqual(listenerState.data.chat,[]);
});

test('listening, joining, hidden, unauthenticated and cross-site senders cannot publish; unlisted IDs are refused',async()=>{
  const f=fixture();
  for(const id of [listener,joining,outsider])assert.equal((await f.request(id,'video-reaction',{reactionId:'clap'})).status,409);
  assert.equal((await f.request(hidden,'video-reaction',{reactionId:'clap',invisible:true})).status,403);
  assert.equal((await f.request(null,'video-reaction',{reactionId:'clap'})).status,401);
  assert.equal((await f.request(seated,'video-reaction',{reactionId:'clap'},'https://external.test')).status,403);
  for(const reactionId of ['__proto__','../laugh','https://external.test/laugh',0,'not-listed'])
    assert.equal((await f.request(seated,'video-reaction',{reactionId})).status,400);
  assert.deepEqual(f.calls,[]);
  assert.equal(Object.keys(catalog).length,14);
});

test('occupied host can react, repeated video is limited and the existing emoji reaction continues independently',async()=>{
  const f=fixture();
  const first=await f.request(owner,'video-reaction',{reactionId:'cat'});
  assert.equal(first.status,201);
  assert.equal((await f.request(owner,'video-reaction',{reactionId:'wink'})).status,429);
  const emoji=await f.request(owner,'reaction',{target:owner,message:'😂',effect:'normal'});
  assert.equal(emoji.status,201);
  assert.equal(emoji.data.reaction,true);
  assert.equal(emoji.data.text,'😂');
  assert.equal(emoji.data.target,owner);
});

test('a replacement SID cannot inherit a previous avatar clip; LiveKit delivery failures still recover from state',async()=>{
  const f=fixture({failDelivery:true});
  const sent=await f.request(seated,'video-reaction',{reactionId:'facepalm'});
  assert.equal(sent.status,201);
  assert.deepEqual((await f.request(owner,'state')).data.videoReactions,[sent.data]);
  const old=f.people.findIndex(p=>p.identity===seated);
  f.people[old]={...f.people[old],sid:'PA_new_session'};
  assert.deepEqual((await f.request(owner,'state')).data.videoReactions,[]);
});
