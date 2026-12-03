'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {entryTier,readEntryTier}=require('../room-entry-tier');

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
  assert.deepEqual(args,['member']);
  return {rows:[{approved_coins:'1000000'}]};
 }};
 assert.equal(await readEntryTier(db,'member'),'aurora');
});
