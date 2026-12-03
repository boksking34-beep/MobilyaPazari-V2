'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {AccessToken, TokenVerifier, ParticipantInfo_State}=require('livekit-server-sdk');
const {configureLiveRoom,liveRoomOccupants,listLiveBroadcasts}=require('../live-room-lifecycle');
const active=identity=>({identity,state:ParticipantInfo_State.ACTIVE});
const inactive=identity=>({identity,state:ParticipantInfo_State.DISCONNECTED});

test('live join tokens sign the native room departure and never-joined timeouts without changing grants',async()=>{
  const key='local-room-test-key', secret='local-room-test-signing-secret';
  const room='seller-owner';
  const jwt=new AccessToken(key,secret,{identity:'host-owner',ttl:'5m'});
  jwt.addGrant({roomJoin:true,room,canPublish:true});
  const verified=await new TokenVerifier(key,secret).verify(await configureLiveRoom(jwt,room).toJwt());
  assert.equal(verified.roomConfig.name,room);
  assert.equal(verified.roomConfig.departureTimeout,5);
  assert.equal(verified.roomConfig.emptyTimeout,30);
  assert.equal(verified.video.roomJoin,true);
  assert.equal(verified.video.room,room);
  assert.equal(verified.video.canPublish,true);
});

test('inactive or invisible participants do not make an empty live stage public',async()=>{
  const client={listParticipants:async()=>[inactive('host-owner'),active('monitor-admin'),
    {...active('viewer-hidden'),permission:{hidden:true}}]};
  assert.deepEqual(await liveRoomOccupants(client,'seller-owner'),{host:undefined,viewers:0});
});

test('a visible host is listed, counting connected viewers and the guest but not the host',async()=>{
  const host=active('host-owner');
  const client={listParticipants:async()=>[host,active('viewer-1'),active('viewer-guest'),inactive('viewer-left'),active('monitor-admin')]};
  assert.deepEqual(await liveRoomOccupants(client,'seller-owner'),{host,viewers:2});
});

test('a departing room cannot break the list; current rooms and room state are not closed by polling',async()=>{
  const client={
    listRooms:async()=>['seller-gone','seller-empty','seller-nohost','seller-open','voice-feedback'].map(name=>({name})),
    listParticipants:async(room)=>{
      if(room==='seller-gone')throw Object.assign(Error('Room not found'),{status:404,code:'not_found'});
      if(room==='seller-nohost')return [active('viewer-still-connected')];
      if(room==='seller-open')return [active('host-open'),active('viewer-now')];
      if(room==='seller-empty')return [];
      throw Error('Unexpected lookup: '+room);
    },
    deleteRoom:async()=>{throw Error('Directory must never delete a room');},
  };
  assert.deepEqual(await listLiveBroadcasts(client,(room,viewers)=>({room,viewers})),[{room:'seller-open',viewers:1}]);
});

test('unexpected LiveKit failures are not reported as an empty directory',async()=>{
  const client={listParticipants:async()=>{throw Object.assign(Error('Upstream unavailable'),{status:503})}};
  await assert.rejects(()=>liveRoomOccupants(client,'seller-open'),/Upstream unavailable/);
});
