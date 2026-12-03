'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createLiveGifts}=require('../live-gifts');
const {createRoomRocket,voiceNames,entryNames}=require('../room-rocket');
const {createMemberBag}=require('../member-bag-service');
const {createCosmeticStore}=require('../cosmetic-store');
const {createDelegatedModeration}=require('../delegated-moderation');
let PGlite;
try {({PGlite}=require('@electric-sql/pglite'))} catch {}
const origin='https://mobilya-pazari-v2.onrender.com';
const reply=(status,data)=>({status,...data});
const uid=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uid(1),sender=uid(2),admin=uid(26);
const room='voice-'+owner;

test('three room rocket levels, single settlement, secure visibility, and temporary bag equipment',{skip:!PGlite},async t=>{
  const pg=new PGlite();
  t.after(()=>pg.close());
  const query=async (q,values)=>{
    if(values===undefined && q.includes(';') && q.includes('CREATE TABLE'))return pg.exec(q);
    const result=await pg.query(q,values);
    return {...result,rowCount:result.rows.length||result.affectedRows||0};
  };
  await pg.exec(`
    CREATE TABLE users(id uuid PRIMARY KEY, role text NOT NULL, public_id bigint UNIQUE, username text, blocked boolean NOT NULL DEFAULT false);
    CREATE TABLE voice_room_settings(owner_id uuid PRIMARY KEY REFERENCES users(id),password_hash text,is_open boolean,title text);
  `);
  for(let n=1;n<=28;n++)await query('INSERT INTO users(id,role,public_id,username) VALUES($1,$2,$3,$4)',[uid(n),n===26?'admin':'user',100+n,'Üye '+n]);
  await query("INSERT INTO voice_room_settings VALUES($1,NULL,true,'Sahne Odası')",[owner]);
  let sid='RM_first_session';
  const shown=Array.from({length:25},(_,i)=>({identity:uid(i+1),sid:'PA_'+(i+1),state:2,kind:0,name:'Üye',permission:{canPublish:i===0}}));
  const roster=[...shown,{identity:'voice-monitor-'+admin,sid:'PA_staff',state:2,kind:0,permission:{hidden:true}},
    {identity:uid(27),sid:'PA_joining',state:0,kind:0}, {identity:'support-bot',state:2,kind:4}];
  const media=()=>({listRooms:async()=>[{name:room,sid,numParticipants:roster.length}],
    listParticipants:async()=>roster,sendData:async()=>{}});
  const db={query,connect:async()=>({query,release(){}})};
  const moderation=createDelegatedModeration({db});
  await moderation.getRole(owner);
  const account=async req=>req.member?{id:req.member,role:req.member===admin?'admin':'user'}:null;
  const body=async req=>req.body;
  const rocket=createRoomRocket({db,account,body,service:media,origin,ensureSettings:async()=>{},initializeWallet:()=>gifts.initialize()});
  const gifts=createLiveGifts({db,account,body,service:media,roomRocket:rocket});
  await gifts.initialize();await rocket.init();
  for(const id of [sender,uid(3),uid(4)])await query('INSERT INTO gift_wallets VALUES($1,10000)',[id]);
  const fake=async (member,path,body,base=origin)=>rocket.handle({
    member,method:body?'POST':'GET',headers:{origin:base},body
  },'/api/room-rocket/'+path,reply);
  const gift=async member=>gifts({member,method:'POST',headers:{origin},
    body:{room,gift:'balloons',price:500,recipients:[owner]}},'/live-gifts/send',reply);
  const seed=points=>query(`INSERT INTO room_rocket_progress VALUES($1,$2,$3) ON CONFLICT(room,session_sid) DO UPDATE SET points=EXCLUDED.points`,[room,sid,points]);
  const feed=()=>fake(sender,'feed');
  const state=()=>fake(sender,'S-101');
  assert.equal((await fake(null,'feed')).status,401);
  assert.equal((await fake(uid(28),'S-101')).status,403);
  assert.equal((await state()).points,0);
  await seed(999_500);
  assert.equal((await gift(sender)).status,200);
  const first=await state();
  assert.deepEqual([first.points,first.tier,first.nextTier,first.threshold],[1_000_000,1,2,3_000_000]);
  assert.equal(first.events[0].remaining,20);
  const one=first.events[0].id;
  const claim=(id,eventId,site=origin)=>fake(id,room+'/claim',{eventId},site);
  assert.equal((await claim(uid(28),one)).status,403);
  assert.equal((await claim(uid(27),one)).status,403);
  assert.equal((await claim(admin,one)).status,403);
  assert.equal((await claim(owner,one,'https://untrusted.invalid')).status,403);
  assert.equal((await claim(owner,randomUUID())).status,404);
  const award=await claim(owner,one);
  assert.equal(award.coins,500);
  assert.deepEqual(await claim(owner,one),award);
  for(let n=2;n<=20;n++)assert.equal((await claim(uid(n),one)).coins,500);
  assert.equal((await claim(uid(21),one)).status,409);
  const total=(await query("SELECT count(*)::int AS n,SUM(delta)::int AS total FROM gift_ledger WHERE reason='room_rocket'")).rows[0];
  assert.deepEqual(total,{n:20,total:10_000});
  assert.equal((await feed()).events.length,1);
  assert.equal((await feed()).events[0].roomName,'Sahne Odası');

  await seed(2_999_500);
  assert.equal((await gift(uid(3))).status,200);
  const second=(await state()).events.find(e=>e.tier===2);
  const entry=await claim(owner,second.id);
  assert.equal(entry.status,200);
  assert.ok(Object.hasOwn(entryNames,entry.effectId)&&entry.effectId!=='management');
  assert.ok(Math.abs(Date.parse(entry.expiresAt)-Date.now()-3_600_000)<5000);
  for(let n=2;n<=3;n++)assert.equal((await claim(uid(n),second.id)).status,200);
  assert.equal((await claim(uid(4),second.id)).status,409);

  // A locked room cannot appear in the public feed even if it later reopens.
  await query("UPDATE voice_room_settings SET password_hash='private' WHERE owner_id=$1",[owner]);
  await seed(4_999_500);
  assert.equal((await gift(uid(4))).status,200);
  const complete=await state();
  assert.equal(complete.tier,3);assert.equal(complete.nextTier,null);assert.equal(complete.percent,100);
  const third=complete.events.find(e=>e.tier===3);
  assert.ok(Object.values(voiceNames).includes(third.earnedEffect));
  assert.equal((await claim(owner,third.id)).status,404);
  const voices=await query("SELECT user_id,category,item_id,EXTRACT(epoch FROM expires_at-granted_at)::int AS seconds FROM room_rocket_awards WHERE event_id=$1",[third.id]);
  assert.equal(voices.rowCount,26);
  assert.ok(voices.rows.every(r=>r.category==='voice'&&voiceNames[r.item_id]&&r.seconds===3600));
  assert.ok(!voices.rows.some(r=>r.user_id===uid(27)||r.user_id===uid(28)));
  await new Promise(r=>setTimeout(r,1280));
  assert.deepEqual((await feed()).events,[]);
  await query('UPDATE voice_room_settings SET password_hash=NULL WHERE owner_id=$1',[owner]);
  const store=createCosmeticStore({db,account,body,origin,initializeWallet:gifts.initialize,
    temporaryVoice:ids=>rocket.equipment(ids,'voice')});
  const valid='2099-12-31T01:00:00Z';
  const bag=createMemberBag({db,account,body,rocket,origin,prepareShop:store.prepare,initializeWallet:gifts.initialize,
    grants:async()=>null,paid:async()=>({tier:'spotlight',expiresAt:valid}),roles:async()=>null});
  const bagRequest=(member,input,base=origin)=>bag.handle({member,method:input?'POST':'GET',headers:{origin:base},body:input},reply);
  assert.equal((await bagRequest(null)).status,401);
  assert.equal((await bagRequest(owner,{category:'entry',itemId:'management'})).status,403);
  assert.equal((await bagRequest(owner,{category:'entry',itemId:null},'https://untrusted.invalid')).status,403);
  assert.equal((await bagRequest(admin,{category:'entry',itemId:null})).status,403);
  const inventory=await bagRequest(owner);
  assert.equal(inventory.profileId,owner);
  const voice=inventory.items.find(item=>item.category==='voice');
  assert.ok(voice&&voice.source==='rocket'&&!voice.equipped);
  const marked=await bagRequest(owner,{category:'voice',itemId:voice.id});
  assert.ok(marked.items.some(item=>item.id===voice.id&&item.equipped));
  const active=()=>store.handle({method:'GET',url:'/api/cosmetics/active?ids='+owner},'/api/cosmetics/active',reply);
  assert.equal((await active()).equippedByUserId[owner].voice,voice.id);
  await bagRequest(owner,{category:'voice',itemId:null});
  assert.equal((await active()).equippedByUserId[owner]?.voice??null,null);
  await bagRequest(owner,{category:'entry',itemId:entry.effectId});
  assert.equal((await bag.entryForUser(owner)).tier,entry.effectId);
  await bagRequest(owner,{category:'entry',itemId:null});
  assert.equal(await bag.entryForUser(owner),null);
  await query("UPDATE room_rocket_awards SET granted_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE event_id=$1",[third.id]);
  assert.equal((await bagRequest(owner,{category:'voice',itemId:voice.id})).status,403);
  assert.ok(!(await bagRequest(owner)).items.some(item=>item.category==='voice'));

  // A newly opened LiveKit room has its own milestones and cannot claim old rewards.
  sid='RM_reopened';
  await new Promise(r=>setTimeout(r,1280));
  assert.deepEqual((await feed()).events,[]);
  assert.equal((await state()).points,0);
  assert.equal((await claim(sender,one)).status,404);
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM room_rocket_events')).rows[0].n,3);
});
