const test=require('node:test');
const assert=require('node:assert/strict');
const {submit,review,spend}=require('../gift-wallet');
function mock(rows=[]){const calls=[];const c={query:async(sql,args)=>{calls.push([sql,args]);return {rows:sql.startsWith('UPDATE')?rows:[],rowCount:sql.startsWith('UPDATE')?rows.length:0}},release(){}};return {calls,connect:async()=>c,query:c.query}}
test('non-admin cannot approve',async()=>{const db=mock();await assert.rejects(review(db,{role:'user'},'x',true));assert.equal(db.calls.length,0)});
test('invalid package rejected',async()=>{const db=mock();await assert.rejects(submit(db,{id:'x'},1,'ABCD'));assert.equal(db.calls.length,0)});
test('insufficient balance rolls back',async()=>{const db=mock();await assert.rejects(spend(db,{id:'x',role:'user'},'toast'));assert.ok(db.calls.some(([s])=>s==='ROLLBACK'));assert.ok(!db.calls.some(([s])=>s==='COMMIT'))});
test('admin gift is free',async()=>{const db=mock();const result=await spend(db,{id:'x',role:'admin'},'dragon');assert.equal(result.cost,0);assert.ok(!db.calls.some(([s])=>s.startsWith('UPDATE')));assert.ok(db.calls.some(([s])=>s==='COMMIT'))});
test('repeat approval rolls back',async()=>{const db=mock();await assert.rejects(review(db,{id:'x',role:'admin'},'y',true));assert.ok(db.calls.some(([s])=>s==='ROLLBACK'))});
