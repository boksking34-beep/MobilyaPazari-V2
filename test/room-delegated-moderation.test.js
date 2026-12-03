'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {scryptSync}=require('node:crypto');
const {ParticipantInfo_State}=require('livekit-server-sdk');
const {createVoiceRooms}=require('../voice-rooms');
const {createGuestHandler}=require('../live-guests');

const uid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [owner,target,mod,peer,ownerAdmin,otherMod]=[1,2,3,4,5,6].map(uid);
const origin='https://mobilya-pazari-v2.onrender.com';
const voice='voice-'+owner,live='seller-'+owner;
const expiresAt='2099-01-01T02:00:00.000Z';
const account=id=>({id,role:id===ownerAdmin?'admin':'user'});
const person=(identity,{member=null,hidden=false}={})=>({
  identity,state:ParticipantInfo_State.ACTIVE,kind:0,sid:'sid-'+identity,
  metadata:JSON.stringify({member}),permission:{hidden}
});
const reply=(status,data)=>({status,data});
const post=(id,payload)=>({method:'POST',headers:{origin},user:account(id),payload});

function sanctions(){
 const roles=new Map([[ownerAdmin,'management'],[mod,'moderator'],[peer,'moderator'],[otherMod,'moderator']]);
 const calls=[],active=new Set();
 const moderation={
  getRole:async id=>roles.get(id)??null,
  isAccountBanned:async id=>active.has(id)?expiresAt:null,
  banAccountById:async (actor,id,hours)=>{
   if(roles.get(id)==='management'||(roles.get(actor)==='moderator'&&roles.has(id)))
    throw Object.assign(new Error('Bu yetkili uzaklaştırılamaz.'),{status:403});
   calls.push([actor,id,hours]);active.add(id);return {expiresAt};
  },
 };
 return {moderation,calls,active};
}
function voiceFixture({locked=false}={}){
 const {moderation,calls,active}=sanctions();
 process.env.LIVEKIT_API_KEY='isolated-key';
 process.env.LIVEKIT_API_SECRET='isolated-secret-voice-door';
 process.env.LIVEKIT_URL='wss://example.invalid';
 const config={is_open:true,seat_limit:20,moderators:[],background:'forest',public_id:101,
  password_hash:locked?'abcd:'+scryptSync('oda-şifre','abcd',32).toString('hex'):null};
 const participants=[person(owner),person(target),person(peer),person(ownerAdmin),person('voice-monitor-'+mod,{hidden:true})];
 const removed=[],global=[];
 const db={query:async(sql)=>{
  const rows=sql.includes('CREATE TABLE IF NOT EXISTS voice_room_settings')?[]:
   sql.startsWith('SELECT u.public_id,COALESCE')?[config]:
   sql.includes('AS name FROM users')?[{name:'Deneme'}]:
   sql.includes('join_lease_until')?[{owner_id:owner}]:null;
  if(!rows)throw Error('Unexpected SQL: '+sql);
  return {rows,rowCount:rows.length};
 }};
 const client={
  listParticipants:async()=>participants,
  removeParticipant:async(room,id)=>{removed.push([room,id]);},
 };
 const {handle}=createVoiceRooms({account:r=>r.user,body:r=>r.payload,db,service:()=>client,
   level:async()=>({level:3}),displayName:async(_id,name)=>name,rolesFor:async()=>[],vipFor:async()=>null,
   roomEvents:{preferences:async()=>null},moderation,onAccountBanned:id=>global.push(id),lifecycleEnabled:false});
 const send=(id,action,extras={})=>handle(post(id,{room:voice,action,...extras}),'/voice/control',reply);
 return {send,participants,removed,global,calls,active};
}
function liveFixture(){
 const {moderation,calls}=sanctions();
 const viewerId='viewer-'+uid(21),peerViewerId='viewer-'+uid(22),anonymous='viewer-'+uid(23);
 const participants=[person('host-'+owner),person(viewerId,{member:target}),
   person(peerViewerId,{member:peer}),person(anonymous),person('monitor-'+mod,{member:mod,hidden:true}),
   person('monitor-'+ownerAdmin,{member:ownerAdmin,hidden:true})];
 const removed=[],global=[];
 const client={listParticipants:async()=>participants,removeParticipant:async(room,id)=>{removed.push([room,id]);}};
 const {handle}=createGuestHandler({account:r=>r.user,body:r=>r.payload,service:()=>client,
  moderation,onAccountBanned:id=>global.push(id)});
 const send=(id,action,extras={})=>handle(post(id,{room:live,action,...extras}),reply);
 return {send,participants,removed,global,calls,viewerId,peerViewerId,anonymous};
}

test('voice delegated staff may subscribe invisibly without inheriting management privileges or bypassing room password',async()=>{
 const {send}=voiceFixture({locked:true});
 assert.equal((await send(target,'join',{invisible:true})).status,403);
 assert.equal((await send(mod,'join',{invisible:true})).data.code,'password_required');
 const joined=await send(mod,'join',{invisible:true,password:'oda-şifre'});
 assert.equal(joined.status,200);
 const claims=JSON.parse(Buffer.from(joined.data.token.split('.')[1],'base64url'));
 assert.equal(claims.sub,'voice-monitor-'+mod);
 assert.equal(claims.video.hidden,true);
 assert.equal(claims.video.canSubscribe,true);
 assert.equal(claims.video.canPublish,false);
 assert.equal(claims.video.canPublishData,false);
 assert.equal(claims.video.canUpdateOwnMetadata,false);
 const meta=JSON.parse(claims.metadata);
 assert.equal(meta.admin,false);
 assert.equal(meta.staffRole,'moderator');
 assert.equal(meta.username,'Deneme');
 assert.equal(meta.level,3);
 assert.equal(joined.data.staffRole,'moderator');
 assert.equal((await send(mod,'chat',{invisible:true,message:'gizli kalmalı'})).status,403);
 assert.equal((await send(mod,'close',{invisible:true})).status,403);
});

test('hidden voice staff sanctions use trusted targets, exact hours and account-level join gate',async()=>{
 const f=voiceFixture();
 assert.equal((await f.send(owner,'temporary-ban',{target,hours:2})).status,403);
 assert.equal((await f.send(otherMod,'temporary-ban',{target,hours:2,invisible:true})).status,409);
 assert.equal((await f.send(mod,'temporary-ban',{target,hours:'2',invisible:true})).status,400);
 assert.equal((await f.send(mod,'temporary-ban',{target:'voice-monitor-'+mod,hours:2,invisible:true})).status,404);
 assert.equal((await f.send(mod,'temporary-ban',{target:peer,hours:2,invisible:true})).status,403);
 assert.equal((await f.send(mod,'temporary-ban',{target:ownerAdmin,hours:24,invisible:true})).status,403);
 assert.deepEqual((await f.send(mod,'temporary-ban',{target,hours:24,invisible:true})),{status:200,data:{ok:true,expiresAt,disconnected:true}});
 assert.deepEqual(f.calls,[[mod,target,24]]);
 assert.deepEqual(f.removed,[[voice,target]]);
 assert.deepEqual(f.global,[target]);
 assert.deepEqual((await f.send(target,'join')).data,{code:'account_temporarily_banned',error:'Hesabın geçici olarak uzaklaştırıldı.',expiresAt});
 f.active.delete(target);
 assert.equal((await f.send(target,'join')).status,200);
});

test('voice owner cannot transport-kick delegated staff; management can moderate a delegated peer',async()=>{
 const f=voiceFixture();
 assert.equal((await f.send(owner,'remove',{target:peer})).status,403);
 assert.equal((await f.send(owner,'remove',{target:ownerAdmin})).status,403);
 assert.deepEqual(f.removed,[]);
 assert.equal((await f.send(ownerAdmin,'temporary-ban',{target:peer,hours:2})).status,200);
 assert.deepEqual(f.calls,[[ownerAdmin,peer,2]]);
 assert.deepEqual(f.removed,[[voice,peer]]);
});

test('live sanction requires room connection and a signed member target; monitor identity stays hidden',async()=>{
 const f=liveFixture();
 const args={identity:f.viewerId,hours:24};
 assert.equal((await f.send(owner,'temporary-ban',args)).status,403);
 assert.equal((await f.send(otherMod,'temporary-ban',args)).status,409);
 assert.equal((await f.send(mod,'temporary-ban',{...args,hours:3})).status,400);
 assert.equal((await f.send(mod,'temporary-ban',{...args,identity:f.anonymous})).status,404);
 assert.equal((await f.send(mod,'temporary-ban',{...args,identity:f.peerViewerId})).status,403);
 assert.equal((await f.send(owner,'remove',{identity:f.peerViewerId})).status,403);
 assert.deepEqual((await f.send(mod,'temporary-ban',{...args,targetId:ownerAdmin})),{status:200,data:{ok:true,expiresAt,disconnected:true}});
 assert.deepEqual(f.calls,[[mod,target,24]]);
 assert.deepEqual(f.removed,[[live,f.viewerId]]);
 assert.deepEqual(f.global,[target]);
});

test('live management may sanction a delegated participant and the real host account',async()=>{
 const f=liveFixture();
 assert.equal((await f.send(ownerAdmin,'temporary-ban',{identity:f.peerViewerId,hours:2})).status,200);
 assert.equal((await f.send(ownerAdmin,'temporary-ban',{identity:'host-'+owner,hours:24})).status,200);
 assert.deepEqual(f.calls,[[ownerAdmin,peer,2],[ownerAdmin,owner,24]]);
 assert.deepEqual(f.removed,[[live,f.peerViewerId],[live,'host-'+owner]]);
});
