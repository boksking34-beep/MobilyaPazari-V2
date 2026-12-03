'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createRoomEntryAccess,entryAccessMetadata}=require('../room-entry-access');
const instant=Date.parse('2026-12-03T08:00:00.000Z');
const later='2026-12-03T08:00:01.000Z';
const past='2026-12-03T08:00:00.000Z';

test('a gifted lion takes precedence over paid entrance, but does not mark the member admin',async()=>{
 const access=createRoomEntryAccess({
  grants:async id=>{assert.equal(id,'member');return {tier:'management',expiresAt:later};},
  paid:async()=>assert.fail('active manual assignment already selected'),now:()=>instant
 });
 assert.deepEqual(entryAccessMetadata(await access('member')),
  {entryEffect:'management',entryEffectGranted:true,entryEffectExpiresAt:later});
});

test('grant invalid at exact expiry, falls back to active paid tier',async()=>{
 const access=createRoomEntryAccess({
  grants:async()=>({tier:'management',expiresAt:past}),
  paid:async()=>({tier:'aurora',expiresAt:later}),now:()=>instant
 });
 assert.deepEqual(entryAccessMetadata(await access('member')),
  {entryEffect:'aurora',entryEffectGranted:false,entryEffectExpiresAt:later});
});

test('both expired, missing, or unavailable rights fail closed, never impacting entrance to the room',async()=>{
 const access=createRoomEntryAccess({
  grants:async()=>{throw Error('grant lookup failed')},
  paid:async()=>({tier:'eclipse',expiresAt:past}),now:()=>instant
 });
 assert.equal(await access('member'),null);
 assert.deepEqual(entryAccessMetadata(await access(null)),
  {entryEffect:null,entryEffectGranted:false,entryEffectExpiresAt:null});
});

test('the management account retains its own entrance independent of paid or gifted terms',async()=>{
 const access=createRoomEntryAccess({grants:async()=>assert.fail(),paid:async()=>assert.fail(),now:()=>instant});
 assert.deepEqual(entryAccessMetadata(await access('admin',{admin:true})),
  {entryEffect:'management',entryEffectGranted:false,entryEffectExpiresAt:null});
});
