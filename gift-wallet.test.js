delete process.env.GIFT_REAL_PAYMENTS_ENABLED;
const test=require('node:test');
const assert=require('node:assert/strict');
const {submit,review,spend}=require('./gift-wallet');
function mock(rows=[]){const calls=[];const c={query:async(sql,args)=>{calls.push([sql,args]);return {rows:sql.startsWith('UPDATE')?rows:[],rowCount:sql.startsWith('UPDATE')?rows.length:0}},release(){}};return {calls,connect:async()=>c,query:c.query}}
test('payment disabled rejects even admin',async()=>{const db=mock();await assert.rejects(review(db,{role:'admin'},'x',true),/Gerçek ödeme kapalı/);assert.equal(db.calls.length,0)});
test('non-admin cannot approve even with payment flag enabled in isolated test',async()=>{const old=process.env.GIFT_REAL_PAYMENTS_ENABLED;try{process.env.GIFT_REAL_PAYMENTS_ENABLED='true';for(const actor of [undefined,{role:'user'},{role:'moderator'}]){const db=mock();await assert.rejects(review(db,actor,'x',true),/Yetki yok/);assert.equal(db.calls.length,0)}}finally{if(old===undefined)delete process.env.GIFT_REAL_PAYMENTS_ENABLED;else process.env.GIFT_REAL_PAYMENTS_ENABLED=old}});
test('invalid package rejected',async()=>{const db=mock();await assert.rejects(submit(db,{id:'x'},1,'ABCD'),/Gerçek ödeme kapalı/);assert.equal(db.calls.length,0)});
test('non-admin gift rejected before SQL',async()=>{const db=mock();await assert.rejects(spend(db,{id:'x',role:'user'},'money'),/yalnızca yönetici/);assert.equal(db.calls.length,0)});
test('admin gift is free',async()=>{const db=mock();const result=await spend(db,{id:'x',role:'admin'},'lion');assert.equal(result.cost,0);assert.ok(!db.calls.some(([s])=>s.startsWith('UPDATE')));assert.ok(db.calls.some(([s])=>s==='COMMIT'))});
test('repeat approval rolls back in isolated payment test',async()=>{const old=process.env.GIFT_REAL_PAYMENTS_ENABLED;try{process.env.GIFT_REAL_PAYMENTS_ENABLED='true';const db=mock();await assert.rejects(review(db,{id:'x',role:'admin'},'y',true),/Bekleyen/);assert.ok(db.calls.some(([s])=>s==='ROLLBACK'));}finally{if(old===undefined)delete process.env.GIFT_REAL_PAYMENTS_ENABLED;else process.env.GIFT_REAL_PAYMENTS_ENABLED=old}});
