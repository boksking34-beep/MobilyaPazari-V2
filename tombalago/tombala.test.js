'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {build,publicState,createTombala,ROUND,OPEN,TIERS,NEW_PRIZES_FROM_ROUND,MORE_BOTS_FROM_ROUND}=require('./tombala');
const {randomUUID}=require('node:crypto');
const a={id:'c368000d-3bc6-4b2c-8e29-5dcfd782f5ba',username:'Deneme',role:'user'};
const b={id:'e6a14599-a321-4c83-857a-eb8546368dee',username:'Yönetim',role:'admin'};
test('exact per-card prices, minimums and stage prizes',()=>{
  assert.deepEqual(TIERS,{20:{min:1,prizes:[100,200,1250]},50:{min:5,prizes:[250,500,5000]},100:{min:10,prizes:[500,1500,15000]}});
});
test('purchases use the prize schedule for their admission round',()=>{
  const first=NEW_PRIZES_FROM_ROUND;
  const g=build('demo-secret',first-1);
  assert.deepEqual(publicState(g,g.start+OPEN-1).purchasePrizes,{
    20:[100,200,700],50:[250,500,2000],100:[500,1500,10000]
  });
  assert.deepEqual(publicState(g,g.start+OPEN).purchasePrizes,{
    20:[100,200,1250],50:[250,500,5000],100:[500,1500,15000]
  });
});
test('150 bots, drawn numbers and three timed card reveals; undrawn data stays private',()=>{
  const g=build('demo-secret',12,[{member_id:a.id,label:a.username}]);
  assert.equal(g.candidates.length,151);
  const rivals=g.candidates.filter(p=>p.isBot);assert.equal(new Set(rivals.map(p=>p.label)).size,150);
  assert(rivals.every(p=>!p.label.startsWith('Bot ')&&p.label.endsWith('.')));assert.equal(new Set(g.balls).size,90);
  assert.equal(g.events.length,3);assert(g.events.every((e,i)=>i===0||e.at>g.events[i-1].at));
  assert(g.events[2].at<g.start+ROUND);
  assert(g.candidates.every(p=>p.grid.every(r=>r.filter(Boolean).length===5)&&new Set(p.grid.flat().filter(Boolean)).size===15));
  assert.equal(publicState(g,g.start).events.length,0);
  assert.equal(publicState(g,g.start).card,null);
  assert(publicState(g,g.start,a.id).card);
  for(const [i,e] of g.events.entries()){
    const v=publicState(g,e.at);assert.equal(v.events.length,i+1);assert(v.events[i].card);
    assert.equal(v.events[i].card.filter(r=>r.every(n=>!n||v.events[i].marks.includes(n))).length>=i+1,true);
    assert(!JSON.stringify(v).includes(a.id));
  }
});
test('250 automatic rivals start on the new round without changing older rounds',()=>{
  const old=build('demo-secret',MORE_BOTS_FROM_ROUND-1);
  const current=build('demo-secret',MORE_BOTS_FROM_ROUND,[{member_id:a.id,label:a.username}]);
  assert.equal(publicState(old,old.start).bots,150);
  const view=publicState(current,current.start+OPEN+2000);
  assert.equal(view.bots,250);assert.equal(view.players,1);assert.equal(view.leaders.length,5);
  const rivals=current.candidates.filter(p=>p.isBot);
  assert.equal(new Set(rivals.map(p=>p.label)).size,250);
  assert.deepEqual(rivals.slice(0,150).map(p=>p.label),old.candidates.map(p=>p.label));
  assert(current.events[2].at<current.start+ROUND);
});
let havePGlite=true;try{require.resolve('@electric-sql/pglite')}catch{havePGlite=false}
test('database: shared views, admission, audited grants and resets distinct from normal wallet',{skip:!havePGlite&&'Install optional PGlite to run the isolated SQL fixture.'},async()=>{
  const {PGlite}=require('@electric-sql/pglite');
  const raw=new PGlite();const db={query:(sql,args)=>!args&&sql.trim().split(';').filter(x=>x.trim()).length>1?raw.exec(sql):raw.query(sql,args).then(r=>({...r,rowCount:r.rows.length})),connect:async()=>({query:db.query,release(){}})};
  await raw.exec("CREATE TABLE tombalago_users (id uuid PRIMARY KEY,username text,public_id bigint,blocked boolean); CREATE TABLE gift_wallets(id uuid, balance bigint)");
  await db.query('INSERT INTO tombalago_users VALUES($1,$2,11,false),($3,$4,12,false)',[a.id,a.username,b.id,b.username]);
  await db.query('INSERT INTO gift_wallets VALUES($1,500)',[a.id]);
  let now=23*ROUND+100;const t=createTombala(db,{clock:()=>now});
  assert.equal((await t.join(a,{tier:20,quantity:1,operation:randomUUID()})).status,409);
  const grant={memberId:'11',kind:'tokens',amount:'1500',operation:randomUUID()};
  assert.equal((await t.adjust(a,grant)).status,403);assert.equal((await t.adjust(b,grant)).tokens,'1500');
  assert.equal((await t.adjust(b,grant)).tokens,'1500');
  await t.adjust(b,{...grant,memberId:'12',amount:'20',operation:randomUUID()});
  assert.equal((await t.join(a,{tier:50,quantity:4,operation:randomUUID()})).status,400);
  assert.equal((await t.join(a,{tier:100,quantity:9,operation:randomUUID()})).status,400);
  const buy={tier:50,quantity:5,operation:randomUUID()};
  assert.equal((await t.join(a,buy)).round,23);assert.equal((await t.join(a,buy)).round,23);
  assert.equal((await t.join(a,{...buy,operation:randomUUID()})).status,409);
  assert.equal((await t.join(b,{tier:20,quantity:1,operation:randomUUID()})).round,23);
  now=23*ROUND+OPEN+10000;
  const av=await t.state(a.id),bv=await t.state(b.id);
  assert.deepEqual(av.balls,bv.balls);assert.notDeepEqual(av.card,bv.card);assert.equal(av.cards.length,5);assert.equal(av.tokens,'1250');assert.equal(bv.tokens,'0');
  assert.equal(av.score.total,'0');assert.equal((await t.join(a,{tier:100,quantity:10,operation:randomUUID()})).round,24);assert((await t.state(a.id)).queued);assert.equal((await t.state(a.id)).tokens,'250');
  const input={memberId:'11',kind:'grant',amount:'1000000000000000000000',operation:randomUUID()};
  assert.equal((await t.adjust(a,input)).status,403);
  assert.equal((await t.adjust(b,input)).score.total,input.amount);
  assert.equal((await t.adjust(b,input)).score.total,input.amount);
  assert.equal((await t.adjust(b,{...input,amount:'5'})).status,409);
  await db.query('INSERT INTO tombalago_settlement VALUES(20,$1,$2)',[a.id,now-3]);
  now+=100;
  assert.equal((await t.adjust(b,{...input,kind:'reset',operation:randomUUID()})).score.total,'0');
  await db.query('INSERT INTO tombalago_settlement VALUES(19,$1,$2)',[a.id,now-1]);
  assert.equal((await t.state(a.id)).score.total,'0');
  await db.query('INSERT INTO tombalago_settlement VALUES(21,$1,$2)',[a.id,now+1]);
  assert.equal((await t.state(a.id)).score.total,'1');
  assert.equal((await db.query('SELECT balance FROM gift_wallets')).rows[0].balance,500);
  now=25*ROUND+OPEN+95000;await t.tick();
  const newer=await t.state();assert.equal(newer.id,25);assert.equal(newer.players,0);assert(newer.balls.length>0);
  const seed=(await db.query('SELECT value FROM tombalago_seed')).rows[0].value;
  let n=40, result;
  do{result=build(seed,++n,[{member_id:a.id,label:a.username,tier:100,quantity:10}])}while(!result.events.some(e=>e.memberId===a.id)&&n<2000);
  assert(result.events.some(e=>e.memberId===a.id));
  await db.query('INSERT INTO tombalago_entry(round_id,member_id,label,tier,quantity) VALUES($1,$2,$3,100,10)',[n,a.id,a.username]);
  now=result.events[2].at+1;
  const expected=result.events.reduce((amount,e,i)=>amount+(e.memberId===a.id?[500,1500,10000][i]:0),0);
  const prior=(await db.query('SELECT COALESCE(SUM(amount),0)::text AS amount FROM tombalago_prize WHERE winner_id=$1',[a.id])).rows[0].amount;
  let state=await t.state(a.id);
  assert.equal(state.score.earned,String(Number(prior)+expected+1));assert.equal(state.tokens,String(250+Number(prior)+expected));
  await t.state(a.id);await t.tick();state=await t.state(a.id);
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM tombalago_prize WHERE round_id=$1',[n])).rows[0].n,result.events.filter(e=>e.memberId===a.id).length);
  const earned=(await db.query('SELECT COALESCE(SUM(amount),0)::text AS amount FROM tombalago_prize WHERE winner_id=$1',[a.id])).rows[0].amount;
  assert.equal(state.tokens,String(250+Number(earned)));
  now=(n+1)*ROUND+100;
  const replayBuy={tier:50,quantity:5,operation:randomUUID()};
  assert.equal((await t.join(a,replayBuy)).status,200);
  assert.equal((await t.join(a,replayBuy)).status,200);
  assert.equal((await t.state(a.id)).tokens,earned);
  assert.equal((await db.query('SELECT balance FROM gift_wallets')).rows[0].balance,500);
  for(const [tier,quantity,prize] of [[20,12,1250],[50,12,5000],[100,12,15000]]){
    const start=NEW_PRIZES_FROM_ROUND+tier*100;
    let win;
    for(let round=start;round<start+400&&!win;round++){
      const candidate=build(seed,round,[{member_id:a.id,label:a.username,tier,quantity}]);
      if(candidate.events[2].memberId===a.id)win=candidate;
    }
    assert(win,'fixture must include a full-house win for tier '+tier);
    await db.query('INSERT INTO tombalago_entry(round_id,member_id,label,tier,quantity) VALUES($1,$2,$3,$4,$5)',[win.id,a.id,a.username,tier,quantity]);
    now=win.events[2].at+1;
    assert.equal((await t.state(a.id)).events[2].prize,prize);
    assert.equal((await db.query('SELECT amount FROM tombalago_prize WHERE round_id=$1 AND stage=3',[win.id])).rows[0].amount,prize);
  }
  const peek={memberId:'11',kind:'previewTokenReset'};
  assert.equal((await t.adjust(a,peek)).status,403);
  assert.equal((await t.adjust(b,{...peek,memberId:'449'})).status,404);
  const scoreBefore=(await t.state(a.id)).score, otherBefore=(await t.state(b.id)).tokens;
  const preview=await t.adjust(b,peek);
  assert.equal(preview.name,a.username);assert.equal(preview.memberId,'11');
  assert(BigInt(preview.tokens)>0n);
  assert.equal((await t.state(a.id)).tokens,preview.tokens);
  await t.adjust(b,{...grant,amount:'25',operation:randomUUID()});
  const reset={...peek,kind:'resetTokens',expectedTokens:preview.tokens,operation:randomUUID()};
  assert.equal((await t.adjust(a,reset)).status,403);
  assert.equal((await t.adjust(b,{...reset,expectedTokens:undefined})).status,400);
  assert.equal((await t.adjust(b,reset)).status,409);
  reset.expectedTokens=(await t.adjust(b,peek)).tokens;
  assert.equal((await t.adjust(b,reset)).tokens,'0');
  const after=await t.state(a.id);
  assert.equal(after.tokens,'0');assert.deepEqual(after.score,scoreBefore);
  assert.equal((await db.query('SELECT balance FROM gift_wallets')).rows[0].balance,500);
  assert.equal((await t.state(b.id)).tokens,otherBefore);
  await t.adjust(b,{...grant,amount:'20',operation:randomUUID()});
  assert.equal((await t.adjust(b,reset)).tokens,'20');
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM tombalago_token_reset')).rows[0].n,1);
  await raw.close();
});
