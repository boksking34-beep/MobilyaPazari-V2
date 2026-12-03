'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRoomInvitations}=require('../room-invitations');
let PGlite;
try{({PGlite}=require('@electric-sql/pglite'));}catch{}
const id=n=>'fe150000-001a-40f0-b00d-'+String(n).padStart(12,'0');
const inviter=id(1),fresh=id(2),existing=id(3),present=id(4),blockedFriend=id(5),nonfriend=id(6),
  banned=id(7),blockedAccount=id(8),hiddenFriend=id(9),host=id(10),missing=id(11),connecting=id(12);
const voice='voice-'+inviter,live='seller-'+host;
const origin='https://mobilya-pazari-v2.onrender.com';
const visible=identity=>({identity,state:2,kind:0});
const batch=(targets,room=voice)=>({action:'send-batch',room,targets});
const lookup=(action,target=id(1))=>({action,room:voice,target});

test('single and batch invitations share secure eligible member writes and a single visible room lookup',{skip:!PGlite},async t=>{
  const pg=new PGlite();t.after(()=>pg.close());
  await pg.exec(`
    CREATE TABLE users(id uuid PRIMARY KEY,role text,public_id bigint,username text,blocked boolean NOT NULL DEFAULT false);
    CREATE TABLE member_blocks(actor uuid,target uuid);
    CREATE TABLE member_friendships(member_a uuid,member_b uuid,accepted boolean);
    CREATE TABLE delegated_account_bans(target_id uuid,expires_at timestamptz);
  `);
  const query=async(sql,args)=>{
    if(args===undefined&&sql.includes('CREATE TABLE'))return pg.exec(sql);
    const result=await pg.query(sql,args);
    return {...result,rowCount:result.rows.length||result.affectedRows||0};
  };
  for(let i=1;i<=12;i++)if(id(i)!==missing)
    await query(`INSERT INTO users VALUES($1,'user',$2,$3,$4)`,[id(i),i,'Üye '+i,id(i)===blockedAccount]);
  for(const target of [fresh,existing,present,blockedFriend,banned,blockedAccount,hiddenFriend,host,connecting])
    await query('INSERT INTO member_friendships VALUES($1,$2,true)',[inviter,target]);
  await query('INSERT INTO member_friendships VALUES($1,$2,false)',[inviter,nonfriend]);
  await query('INSERT INTO member_blocks VALUES($1,$2)',[blockedFriend,inviter]);
  await query("INSERT INTO delegated_account_bans VALUES($1,now()+interval '1 hour')",[banned]);
  let lookups=0;
  let voiceRoster=[visible(inviter),visible(present),visible(blockedFriend),visible(nonfriend),visible(missing),
    {...visible(hiddenFriend),permission:{hidden:true}},{...visible(connecting),state:1},{identity:'support-bot',kind:4,state:2}];
  let liveRoster=[visible('host-'+host),
    {...visible('viewer-alpha'),metadata:JSON.stringify({member:inviter})},
    {...visible('viewer-charlie'),metadata:JSON.stringify({member:fresh})},
    {...visible('viewer-hidden'),metadata:JSON.stringify({member:hiddenFriend,invisible:true})},
    {...visible('viewer-invalid-metadata'),metadata:'{'}];
  const friendsOnly=(a,b)=>`EXISTS(SELECT 1 FROM member_friendships f WHERE f.accepted
    AND f.member_a=LEAST(${a}::uuid,${b}::uuid) AND f.member_b=GREATEST(${a}::uuid,${b}::uuid))`;
  const handler=createRoomInvitations({
    db:{query},origin,body:async req=>req.data,account:async req=>req.member?{id:req.member}:null,
    service:()=>({listParticipants:async room=>{lookups++;return room===voice?voiceRoster:room===live?liveRoster:[];}}),
    memberSocial:{init:async()=>{},friendsOnly,friendship:async(a,b)=>(await query('SELECT 1 WHERE '+friendsOnly('$1','$2'),[a,b])).rowCount?'friends':'unavailable'},
  });
  const ask=(member,data,host=origin)=>handler({member,data,method:data?'POST':'GET',headers:{origin:host}},
    (status,result)=>({status,result}));
  assert.equal((await ask(null,batch([fresh]))).status,401);
  assert.equal((await ask(inviter,batch([fresh]),'https://other.invalid')).status,403);
  assert.equal((await ask(inviter,batch([]))).status,400);
  assert.equal((await ask(inviter,batch([fresh,'bad-id']))).status,400);
  assert.equal((await ask(inviter,batch(Array.from({length:21},(_,i)=>id(i+50))))).status,400);
  assert.equal((await ask(inviter,batch([fresh],'invented'))).status,400);
  assert.equal(lookups,0);
  assert.deepEqual(await ask(inviter,lookup('send',existing)),{status:200,result:{sent:true}});
  assert.equal(lookups,1);
  const existingRow=(await ask(existing)).result[0];
  await ask(existing,{action:'seen',invites:[{sender:inviter,room:voice,invite_version:existingRow.invite_version}]});
  const order=[existing,fresh,fresh.toUpperCase(),blockedFriend,present,nonfriend,banned,inviter,blockedAccount,missing,hiddenFriend,connecting];
  const response=await ask(inviter,batch(order));
  assert.equal(lookups,2);
  assert.deepEqual(response,{status:200,result:{results:[
    {target:existing,status:'already_invited'},{target:fresh,status:'sent'},
    {target:blockedFriend,status:'ineligible'},{target:present,status:'in_room'},
    {target:nonfriend,status:'ineligible'},{target:banned,status:'ineligible'},
    {target:inviter,status:'ineligible'},{target:blockedAccount,status:'ineligible'},
    {target:missing,status:'ineligible'},{target:hiddenFriend,status:'sent'},{target:connecting,status:'sent'},
  ]}});
  assert.equal((await ask(existing)).result[0].unread,false);
  assert.equal((await ask(fresh)).result[0].unread,true);
  assert.deepEqual((await ask(present)).result,[]);
  assert.deepEqual((await ask(banned)).result,[]);
  assert.deepEqual((await ask(blockedFriend)).result,[]);
  assert.deepEqual(await ask(inviter,lookup('send',present)),{status:200,result:{sent:false}});
  assert.equal(lookups,3);
  assert.deepEqual(await ask(inviter,batch([host,fresh,hiddenFriend],live)),{status:200,result:{results:[
    {target:host,status:'in_room'},{target:fresh,status:'in_room'},{target:hiddenFriend,status:'sent'}
  ]}});
  assert.equal(lookups,4);
  liveRoster=liveRoster.slice(1);
  assert.equal((await ask(inviter,batch([fresh],live))).status,409);
  voiceRoster=[{...visible(inviter),permission:{hidden:true}}];
  assert.equal((await ask(inviter,batch([fresh]))).status,409);
  assert.equal((await ask(inviter,lookup('send',fresh))).status,409);

  // Expired invitations may be sent again, and concurrent submissions create one unread row.
  voiceRoster=[visible(inviter)];
  await query("UPDATE room_invitations SET expires_at=now()-interval '2 seconds' WHERE recipient=$1 AND room=$2",[existing,voice]);
  const concurrent=await Promise.all([ask(inviter,batch([existing])),ask(inviter,batch([existing]))]);
  assert.deepEqual(concurrent.map(r=>r.result.results[0].status).sort(),['already_invited','sent']);
  assert.equal((await ask(existing)).result[0].unread,true);
  assert.equal((await query('SELECT 1 FROM room_invitations WHERE recipient=$1 AND room=$2',[existing,voice])).rowCount,1);
});
