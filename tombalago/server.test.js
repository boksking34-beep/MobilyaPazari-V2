'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {buildServer}=require('./server');
const {ROUND}=require('./tombala');
function fixture(raw) {
 const query=(sql,args)=>!args&&sql.trim().split(';').filter(x=>x.trim()).length>1?raw.exec(sql):raw.query(sql,args).then(r=>({...r,rowCount:r.rows.length}));
 return {query,connect:async()=>({query,release(){}})};
}
test('independent HTTPS-oriented API: guarded setup, members, live round, grant and reset', async t=>{
 const raw=new PGlite(), db=fixture(raw);
 const clock=()=>Math.floor(Date.parse('2026-12-11T00:00:00Z')/ROUND)*ROUND+10;
 const origin='https://tombalago.example';
 const setupCode='test-only-code-not-a-production-secret';
 const {server}=await buildServer(db,{clock,origin,setupCodeSha256:createHash('sha256').update(setupCode).digest('hex'),openSignup:true});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await raw.close()});
 const root='http://127.0.0.1:'+server.address().port;
 const get=(path,cookie='')=>fetch(root+path,{headers:{cookie}});
 const post=(path,body,cookie='',site=origin)=>fetch(root+path,{method:'POST',headers:{origin:site,'content-type':'application/json',cookie},body:JSON.stringify(body)});
 const jar=r=>r.headers.get('set-cookie').split(';')[0];
 let r=await get('/');assert.equal(r.status,200);assert.match(await r.text(),/<title>TombalaGo/);assert.match(r.headers.get('content-security-policy'),/sha256-/);
 r=await fetch(root+'/defne-idle.mp4',{headers:{Range:'bytes=0-127'}});
 assert.equal(r.status,206);assert.equal(r.headers.get('content-type'),'video/mp4');
 assert.equal((await r.arrayBuffer()).byteLength,128);
 r=await get('/manifest.webmanifest');const manifest=await r.json();assert.equal(manifest.name,'TombalaGo');assert.equal(manifest.theme_color,'#410d1b');
 r=await get('/mark.svg');assert.equal(r.headers.get('content-type'),'image/svg+xml');assert.match(await r.text(),/viewBox="0 0 128 128"/);
 for(const icon of manifest.icons){r=await get(icon.src);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');const bytes=Buffer.from(await r.arrayBuffer());assert.equal(bytes[25],6);}
 r=await get('/api/tombala/state');const initial=await r.json();assert.equal(initial.bots,250);assert.equal(initial.setupAvailable,true);assert.equal(initial.account,null);
 assert.deepEqual(initial.purchasePrizes,{20:[100,200,1250],50:[250,500,5000],100:[500,1500,15000]});
 const credentials={handle:'Oyuncu35',password:'oyuncu-uzun-sifre'};
 assert.equal((await post('/api/signup',credentials,'','https://wrong.example')).status,403);
 r=await post('/api/signup',{...credentials,role:'admin'});assert.equal(r.status,201);
 assert.match(r.headers.get('set-cookie'),/^__Host-tombalago=.+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600; Secure$/);
 const member=jar(r), data=(await r.json()).account;
 assert.equal(data.management,false);assert.equal(data.name,'Oyuncu35');
 assert.equal((await post('/api/signup',{...credentials,handle:'oyuncu35'})).status,409);
 assert.equal((await post('/api/tombala/manage',{kind:'tokens',memberId:data.publicId,amount:'40',operation:randomUUID()},member)).status,403);
 assert.equal((await post('/api/tombala/join',{tier:20,quantity:1,operation:randomUUID()},member)).status,409);
 const ownerCredentials={handle:'Aras35',password:'Test8-Wq'};
 assert.equal((await post('/api/setup',{...ownerCredentials,setupCode:'test-only-code-not-the-right-value'})).status,401);
 assert.equal((await post('/api/setup',{...ownerCredentials,password:'short77',setupCode})).status,400);
 r=await post('/api/setup',{...ownerCredentials,setupCode});assert.equal(r.status,201);const owner=jar(r);const ownerInfo=(await r.json()).account;assert.equal(ownerInfo.management,true);assert.equal(ownerInfo.name,'Aras35');
 assert.equal((await post('/api/setup',{...ownerCredentials,handle:'yonetim2',setupCode})).status,404);
 const request={memberId:data.publicId,amount:'40',operation:randomUUID(),kind:'tokens'};
 r=await post('/api/tombala/manage',request,owner);assert.equal(r.status,200);assert.equal((await r.json()).tokens,'40');
 r=await post('/api/tombala/join',{tier:20,quantity:1,operation:randomUUID()},member);assert.equal(r.status,200);
 let state=await (await get('/api/tombala/state',member)).json();assert.equal(state.tokens,'20');assert.equal(state.cards.length,1);
 r=await post('/api/tombala/manage',{memberId:data.publicId,kind:'previewTokenReset'},owner);
 assert.equal((await r.json()).tokens,'20');
 r=await post('/api/tombala/manage',{memberId:data.publicId,kind:'resetTokens',expectedTokens:'20',operation:randomUUID()},owner);
 assert.equal(r.status,200);assert.equal((await r.json()).tokens,'0');
 state=await (await get('/api/tombala/state',member)).json();assert.equal(state.tokens,'0');assert.equal(state.cards.length,1);
 const report='/api/tombala/report';
 assert.equal((await get(report)).status,401);
 assert.equal((await get(report+'/team',member)).status,403);
 assert.equal((await get(report+'?memberId='+ownerInfo.publicId,member)).status,400);
 assert.equal((await get(report+'?period=invalid',member)).status,400);
 const privateReport=await get(report+'?period=round',member);assert.equal(privateReport.headers.get('cache-control'),'no-store');
 const [ownReport]=(await privateReport.json()).rows;
 assert.deepEqual(ownReport,{memberId:data.publicId,name:'Oyuncu35',cards:'1',rounds:'1',spent:'20',won:'0',lost:'20',net:'-20',granted:'40',older:'0',reset:'20'});
 const {rows:[idRow]}=await db.query('SELECT id FROM tombalago_users WHERE public_id=$1',[data.publicId]);
 const rid=Math.floor(clock()/ROUND);
 await db.query('INSERT INTO tombalago_prize VALUES($1,1,$2,$3,100)',[rid,idRow.id,clock()]);
 await db.query("INSERT INTO tombalago_tokens(operation,member_id,actor,kind,amount) VALUES($1,$2,$2,'grant',70)",[randomUUID(),idRow.id]);
 for(const period of ['day','week']){
  const team=await get(report+'/team?period='+period+'&memberId='+data.publicId,owner);
  assert.equal(team.status,200);const {rows:[row]}=await team.json();
  assert.deepEqual(row,{...ownReport,won:'100',net:'80',lost:'0',older:'70'});
 }
 const team=await (await get(report+'/team',owner)).json();assert.deepEqual(team.rows.map(r=>r.memberId),[data.publicId,ownerInfo.publicId]);
 assert(!JSON.stringify(team).includes('password'));
 assert.equal((await get(report+'/team?format=sheet',member)).status,403);
 assert.equal((await get(report+'?format=sheet',member)).status,400);
 for(let i=0;i<23;i++)await db.query("INSERT INTO tombalago_users (id,username,handle,password_hash) VALUES($1,$2,$2,'fixture')",[randomUUID(),'Üye'+i]);
 const grid=await get(report+'/team?format=sheet&period=week',owner);
 assert.equal(grid.headers.get('cache-control'),'no-store');assert.equal(grid.status,200);
 const all=await grid.json();assert.equal(all.rows.length,25);assert.equal(new Set(all.rows.map(r=>r.memberId)).size,25);assert.equal(all.next,null);
 assert.equal((await (await get(report+'/team',owner)).json()).rows.length,20);

 r=await post('/api/logout',{},member);assert.equal(r.status,200);assert.equal((await (await get('/api/tombala/state',member)).json()).account,null);
 r=await post('/api/login',{...credentials,handle:' oyuncu35 '});assert.equal(r.status,200);assert.equal((await r.json()).account.publicId,data.publicId);
 r=await post('/api/login',{...ownerCredentials,handle:'ARAS35'});assert.equal(r.status,200);assert.equal((await r.json()).account.publicId,ownerInfo.publicId);
});
test('signup and setup are disabled by default', async t=>{
 const raw=new PGlite(), db=fixture(raw), origin='http://localhost';
 const {server}=await buildServer(db,{origin});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await raw.close()});
 const root='http://127.0.0.1:'+server.address().port;
 const r=await fetch(root+'/api/signup',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'});assert.equal(r.status,403);
 assert.equal((await fetch(root+'/api/setup',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'})).status,404);
 const s=await (await fetch(root+'/api/tombala/state')).json();assert.equal(s.openSignup,false);assert.equal(s.setupAvailable,false);
});

test('calendar reports follow Turkish midnight and Monday, with a live round window',()=>{
 const {reportWindow}=require('./reports');
 const sunday=Date.parse('2026-12-13T20:59:59.999Z'), monday=sunday+1;
 assert.equal(reportWindow('day',sunday).since,Date.parse('2026-12-12T21:00:00Z'));
 assert.equal(reportWindow('week',sunday).since,Date.parse('2026-12-06T21:00:00Z'));
 assert.equal(reportWindow('day',monday).since,monday);assert.equal(reportWindow('week',monday).since,monday);
 assert.deepEqual(reportWindow('round',monday+5),{since:Math.floor(monday/ROUND)*ROUND,round:Math.floor(monday/ROUND)});
});
