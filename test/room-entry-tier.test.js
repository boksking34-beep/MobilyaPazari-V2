'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {entryTier,readEntryTier,readPaidEntryAccess}=require('../room-entry-tier');

test('cumulative approved purchases unlock four effects at exact thresholds',()=>{
 const expected={0:null,199999:null,200000:'spotlight',499999:'spotlight',500000:'gold',
  999999:'gold',1000000:'aurora',1999999:'aurora',2000000:'eclipse',3000000:'eclipse'};
 for(const [amount,effect] of Object.entries(expected))assert.equal(entryTier(amount),effect,amount);
 assert.equal(entryTier('not a number'),null);
});

test('management gets the dedicated entrance independently of purchases',async()=>{
 const errorDb={query:async()=>{throw Error('should not query purchases')}};
 assert.equal(await readEntryTier(errorDb,'admin',{admin:true}),'management');
 assert.equal(entryTier(99999999,true),'management');
});

test('only approved bank topups are used, never the current wallet balance',async()=>{
 const db={query:async(sql,args)=>{
  assert.match(sql,/sum\(coins\)/);
  assert.match(sql,/FROM gift_topups WHERE user_id=\$1 AND status='approved'/);
  assert.match(sql,/HAVING max\(reviewed_at\) FILTER \(WHERE reviewed_at <= CURRENT_TIMESTAMP\)\s+> CURRENT_TIMESTAMP - INTERVAL '168 hours'/);
  assert.doesNotMatch(sql,/created_at|wallet_balance/);
  assert.deepEqual(args,['member']);
  return {rows:[{approved_coins:'1000000',access_expires_at:'2026-12-10T05:30:00Z'}]};
 }};
 assert.equal(await readEntryTier(db,'member'),'aurora');
});

test('paid access includes the actual expiry for both room token types',async()=>{
 const expiry='2026-12-10T05:30:00.000Z';
 const db={query:async()=>({rows:[{approved_coins:'200000',access_expires_at:new Date(expiry)}]})};
 assert.deepEqual(await readPaidEntryAccess(db,'member'),{tier:'spotlight',expiresAt:expiry});
});

test('missing or expired approvals return no paid entrance',async()=>{
 const db={query:async()=>({rows:[]})};
 assert.equal(await readEntryTier(db,'member'),null);
});

test('a valid approval can renew the cumulative tier but not bypass its minimum',async()=>{
 const tier=total=>readEntryTier({query:async()=>({rows:[{approved_coins:total,access_expires_at:'2026-12-10T05:30:00Z'}]})},'member');
 assert.equal(await tier('199999'),null);
 assert.equal(await tier('2000000'),'eclipse');
});

test('every enabled entrance video is exactly ten seconds, including the portrait management cut',()=>{
 const {readFileSync}=require('node:fs');
 const {join}=require('node:path');
 for(const id of ['spotlight','gold','aurora','eclipse','management'].flatMap(id=>[id,id+'-portrait'])){
  const video=readFileSync(join(__dirname,'..','entry-videos',id+'.mp4'));
  const movieHeader=video.indexOf('mvhd');
  assert.ok(movieHeader>0,id);
  assert.equal(video[movieHeader+4],0,id);
  assert.equal(video.readUInt32BE(movieHeader+20)/video.readUInt32BE(movieHeader+16),10,id);
  assert.ok(video.indexOf('moov')<video.indexOf('mdat'),id);
 }
});


test('all entry themes have a separate sound mix and chronological impact cues',()=>{
 const {statSync}=require('node:fs');
 const {join}=require('node:path');
 const timing=require('../entry-source/impact-timing.json');
 assert.deepEqual(Object.keys(timing),['spotlight','gold','aurora','eclipse','management']);
 for(const [id,impacts] of Object.entries(timing)){
  assert.ok(statSync(join(__dirname,'..','entry-audio',id+'.mp3')).size > 1000);
  assert.ok(impacts.length>=2 && impacts.every(([s,weight],i)=>s>0 && s<10 && weight>0 && (!i || s>impacts[i-1][0])),id);
 }
});
