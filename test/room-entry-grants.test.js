'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {roomEntryGrants,entryGrantTiers}=require('../room-entry-grants');
const admin='00000000-0000-0000-0000-000000000001';
const user='00000000-0000-0000-0000-000000000002';
const expire='2026-12-06T07:00:00.000Z';

test('direct grants allow exactly the five entrance effects and positive public IDs',async()=>{
  assert.deepEqual(entryGrantTiers,['spotlight','gold','aurora','eclipse','management']);
  const grants=roomEntryGrants({query:async()=>{throw new Error('unexpected query');}});
  for(const id of [0,-2,'1.2','01',Number.MAX_SAFE_INTEGER+1,'9223372036854775808',{}])
    await assert.rejects(grants.give(admin,id,'spotlight'),TypeError);
  await assert.rejects(grants.give('bad',2,'spotlight'),TypeError);
  await assert.rejects(grants.give(admin,2,'some-new-asset'),TypeError);
  assert.equal(await grants.get('bad'),null);
});

test('grant SQL checks both active accounts and replaces the prior grant at exactly 72 hours',async()=>{
  const queries=[];
  const grants=roomEntryGrants({query:async(sql,params)=>{
    queries.push(sql);
    if(queries.length===1){
      assert.match(sql,/CREATE TABLE IF NOT EXISTS room_entry_grants/);
      assert.match(sql,/member_id uuid PRIMARY KEY REFERENCES users\(id\)/);
      assert.match(sql,/CHECK \(expires_at = granted_at \+ INTERVAL '72 hours'\)/);
      return {rows:[]};
    }
    assert.match(sql,/actor\.id=\$1 AND actor\.role='admin' AND NOT actor\.blocked/);
    assert.match(sql,/member\.public_id=\$2::bigint AND member\.role<>'admin' AND NOT member\.blocked/);
    assert.match(sql,/statement_timestamp\(\)\s*\+\s*INTERVAL '72 hours'/);
    assert.match(sql,/ON CONFLICT \(member_id\) DO UPDATE/);
    assert.match(sql,/expires_at=EXCLUDED\.expires_at/);
    assert.deepEqual(params,[admin,'2001','management']);
    return {rows:queries.length===2?[{public_id:'2001',tier:'management',expires_at:new Date(expire)}]:[]};
  }});
  assert.deepEqual(await grants.give(admin,2001,'management'),{publicId:'2001',tier:'management',expiresAt:expire});
  assert.equal(await grants.give(admin,'2001','management'),null);
  assert.equal(queries.length,3);
});

test('room access ignores expired grants, using DB time, and returns exact expiry to callers',async()=>{
  let reads=0;
  const grants=roomEntryGrants({query:async(sql,params)=>{
    if(sql.includes('CREATE TABLE'))return {rows:[]};
    assert.match(sql,/g\.expires_at>CURRENT_TIMESTAMP/);
    assert.match(sql,/NOT u\.blocked/);
    assert.deepEqual(params,[user]);
    return {rows:++reads<=2?[{tier:'gold',expires_at:new Date(expire)}]:[]};
  }});
  assert.deepEqual(await grants.getActive(user),{tier:'gold',expiresAt:expire});
  assert.equal(await grants.get(user),'gold');
  assert.equal(await grants.getActive(user),null);
});

test('a transient schema setup failure is retried on the next request',async()=>{
  let setup=0;
  const grants=roomEntryGrants({query:async sql=>{
    if(sql.includes('CREATE TABLE')&&++setup===1)throw new Error('db down');
    return {rows:[]};
  }});
  await assert.rejects(grants.get(user),/db down/);
  assert.equal(await grants.get(user),null);
  assert.equal(setup,2);
});
