'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {ParticipantInfo_State:LK}=require('livekit-server-sdk');
const {createVoiceRooms,feedbackRoom}=require('../voice-rooms');

const owner='00000000-0000-0000-0000-000000000001';
const viewer='00000000-0000-0000-0000-000000000002';
const admin='00000000-0000-0000-0000-000000000003';
const room='voice-'+owner;
const origin='https://mobilya-pazari-v2.onrender.com';
const visible=(identity)=>({identity,state:LK.ACTIVE,kind:0,sid:'participant-'+identity});
const hidden={...visible('voice-monitor-'+admin),permission:{hidden:true}};

process.env.LIVEKIT_API_KEY='test-local-key';
process.env.LIVEKIT_API_SECRET='test-local-secret-for-voice-lifecycle';
process.env.LIVEKIT_URL='wss://localhost.invalid';

function fixture() {
  let now=Date.parse('2026-12-03T07:00:00Z');
  let open=true;
  let joinUntil=0;
  let participants=[];
  let roomVisible=true;
  let beforeClose;
  let readOverride;
  let closings=0;
  let eventClosings=0;
  let roomListError;
  const requests=[];
  const config={owner_id:owner,public_id:'103',title:'Ay Işığı',password_hash:null,background:'forest',moderators:[],seat_limit:12,has_cover:true,name:'Oda sahibi'};
  const result=rows=>({rows,rowCount:rows.length});
  const db={query:async(sql,args)=>{
    if(sql.includes('CREATE TABLE IF NOT EXISTS voice_room_settings'))return result([]);
    if(sql.startsWith('SELECT owner_id FROM voice_room_settings'))return result(open?[{owner_id:owner}]:[]);
    if(sql.includes('FROM voice_room_settings s JOIN users')&&sql.includes('WHERE s.is_open'))return result(open?[{...config,is_open:open,locked:false}]:[]);
    if(sql.startsWith('SELECT u.public_id,COALESCE(s.background'))return result([{...config,is_open:open}]);
    if(sql.startsWith("SELECT id FROM users WHERE public_id=1"))return result([{id:admin}]);
    if(sql.includes(" AS name FROM users WHERE id=$1 AND NOT blocked"))return result([{name:'Üye'}]);
    if(sql.includes('SET is_open=false,join_lease_until=NULL')){
      await beforeClose?.();
      if(!open||joinUntil>now)return result([]);
      assert.deepEqual(args,[owner]);
      assert.match(sql,/join_lease_until<=CURRENT_TIMESTAMP/);
      open=false;closings++;
      return result([{closed_at:new Date(now).toISOString()}]);
    }
    if(sql.includes('UPDATE voice_room_events SET active=false')){
      assert.deepEqual(args,[room,new Date(now).toISOString()]);
      assert.match(sql,/started_at<=\$2::timestamptz/);
      eventClosings++;
      return result([]);
    }
    if(sql.includes('join_lease_until')&&sql.includes("INTERVAL '45 seconds'")){
      if(sql.includes('INSERT INTO'))open=true;
      if(!open)return result([]);
      joinUntil=Math.max(joinUntil,now+45_000);
      return result([{owner_id:owner}]);
    }
    throw Error('Unexpected SQL: '+sql);
  }};
  const client={
    listRooms:async()=>{
      if(roomListError)throw Error(roomListError);
      return roomVisible?[{name:room}]:[];
    },
    listParticipants:async(name)=>{
      requests.push(name);
      if(name===feedbackRoom||!roomVisible)throw Object.assign(new Error('not found'),{status:404});
      if(readOverride)return readOverride();
      return participants;
    },
    deleteRoom:async()=>assert.fail('Empty-room maintenance must not hard-delete a LiveKit room'),
    removeParticipant:async()=>assert.fail('An invisible admin must not be kicked'),
  };
  const lifecycle=createVoiceRooms({
    account:req=>req.account,body:req=>req.payload,db,service:()=>client,
    level:async()=>({level:1}),displayName:async(_id,name)=>name,rolesFor:async()=>[],
    lifecycleClock:()=>now,lifecycleEnabled:false,
  });
  const run=(account=viewer,payload=null)=>lifecycle.handle({
    method:payload?'POST':'GET',headers:{origin},
    account:{id:account,role:account===admin?'admin':'user'},payload
  },payload?'/voice/control':'/voice/rooms',(status,body)=>({status,body}));
  return {
    run, reconcile:lifecycle.reconcileEmptyRooms,
    step:ms=>{now+=ms;}, setParticipants:rows=>{participants=rows;},
    setLive:value=>{roomVisible=value;},
    setRead:value=>{readOverride=value;}, setBeforeClose:value=>{beforeClose=value;},
    setLease:ms=>{joinUntil=now+ms;}, setRoomListError:value=>{roomListError=value;},
    get snapshot(){return {open,closings,eventClosings,config,requests};}
  };
}

test('room disappears from directory immediately and closes after grace; owner can reopen',async()=>{
  const f=fixture();
  assert.deepEqual((await f.run()).body.map(({room,listeners})=>({room,listeners})),[{room:feedbackRoom,listeners:0}]);
  await f.reconcile();
  f.step(59_999);await f.reconcile();
  assert.equal(f.snapshot.open,true);
  f.step(1);await f.reconcile();
  assert.equal(f.snapshot.open,false);
  assert.equal(f.snapshot.eventClosings,1);
  assert.equal(f.snapshot.config.title,'Ay Işığı');
  assert.equal(f.snapshot.config.seat_limit,12);
  assert.equal((await f.run(viewer,{action:'join',room})).status,404);
  const opened=await f.run(owner,{action:'join',room});
  assert.equal(opened.status,200);
  const jwt=JSON.parse(Buffer.from(opened.body.token.split('.')[1],'base64url'));
  assert.equal(jwt.roomConfig.departureTimeout,60);
  assert.equal(jwt.roomConfig.emptyTimeout,60);
  assert.equal(jwt.video.room,room);
  assert.equal(f.snapshot.open,true);
  assert.equal((await f.run(viewer,{action:'join',room:feedbackRoom})).status,200);
});

test('invisible real admin remains connected and invisible; bot and disconnected roster entries are not people',async()=>{
  const f=fixture();
  f.setParticipants([hidden,{...visible(viewer),kind:4},{...visible(owner),state:LK.DISCONNECTED}]);
  assert.equal((await f.run()).body.some(item=>item.room===room),false);
  await f.reconcile();f.step(120_000);await f.reconcile();
  assert.equal(f.snapshot.closings,0);
  f.setParticipants([visible(viewer)]);
  assert.ok((await f.run()).body.some(item=>item.room===room&&item.listeners===1));
  f.setParticipants([{...visible(viewer),kind:4},{...visible(owner),state:LK.DISCONNECTED}]);
  await f.reconcile();f.step(60_000);await f.reconcile();
  assert.equal(f.snapshot.closings,1);
});

test('network reconnect may use its valid resume during the empty grace but old links may not reopen',async()=>{
  const f=fixture();
  f.setParticipants([visible(owner)]);
  const first=await f.run(viewer,{action:'join',room});
  assert.equal(first.status,200);
  f.setParticipants([]);await f.reconcile();f.step(30_000);
  assert.equal((await f.run(viewer,{action:'join',room})).status,404);
  const again=await f.run(viewer,{action:'join',room,resume:first.body.resume.key});
  assert.equal(again.status,200);
  f.setParticipants([visible(viewer)]);f.step(60_000);await f.reconcile();
  assert.equal(f.snapshot.closings,0);
});

test('fresh roster and token lease both guard against a concurrent join during the closing sweep',async()=>{
  const f=fixture();
  let reads=0;
  await f.reconcile();f.step(60_000);
  f.setRead(()=>++reads===1?[]:[visible(viewer)]);
  await f.reconcile();
  assert.equal(f.snapshot.closings,0);
  assert.equal(reads,2);
  f.setRead(null);await f.reconcile();f.step(60_000);
  f.setBeforeClose(()=>f.setLease(45_000));
  await f.reconcile();
  assert.equal(f.snapshot.closings,0);
  f.setBeforeClose(null);f.step(45_000);
  await f.reconcile();
  assert.equal(f.snapshot.closings,1);
});

test('only confirmed departure closes a short-leased explicit last leave; outages buy a fresh grace window',async()=>{
  const f=fixture();
  f.setParticipants([visible(viewer)]);
  assert.equal((await f.run(viewer,{action:'leave',room})).status,200);
  f.step(4_000);await f.reconcile();
  assert.equal(f.snapshot.closings,0);
  f.setParticipants([]);await f.reconcile();
  assert.equal(f.snapshot.closings,1);
  const outage=fixture();
  await outage.reconcile();outage.step(60_000);
  outage.setRoomListError('connection reset');
  await assert.rejects(outage.reconcile(),/connection reset/);
  outage.setRoomListError(null);await outage.reconcile();
  assert.equal(outage.snapshot.closings,0);
  outage.step(60_000);await outage.reconcile();
  assert.equal(outage.snapshot.closings,1);
});
