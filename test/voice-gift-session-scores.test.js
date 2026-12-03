'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {ParticipantInfo_State}=require('livekit-server-sdk');
const {createLiveGifts}=require('../live-gifts');

const origin='https://mobilya-pazari-v2.onrender.com';
const sender='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', host='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', viewer='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const room='voice-'+host;
const participant=(identity,sid,canPublish=false)=>({identity,sid,name:'Üye',permission:{canPublish},state:ParticipantInfo_State.ACTIVE});

test('invalid voice room and non-visible participants do not touch the database',async()=>{
  const gifts=createLiveGifts({db:null});
  assert.deepEqual(await gifts.voiceSessionScores('seller-'+host,[participant(host,'PA_host')]),{});
  assert.deepEqual(await gifts.voiceSessionScores(room,[
    {identity:host,sid:'not a SID'},
    {...participant(host,'PA_host'),permission:{hidden:true}},
    {...participant(viewer,'PA_viewer'),state:ParticipantInfo_State.DISCONNECTED},
    {...participant(viewer,'PA_viewer'),kind:4},
    participant('voice-monitor-'+host,'PA_host'),
    participant(host,'PA_host'),participant(host,'PA_host_new')
  ]),{});
});

let PGlite;
try{({PGlite}=require('@electric-sql/pglite'));}catch{}
test('SQL gift sends score each visible recipient once per current session, preserving wallet, agency and rollback',{skip:!PGlite},async t=>{
  const sql=new PGlite();
  t.after(()=>sql.close());
  await sql.exec(`CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL,public_id bigint UNIQUE,blocked boolean NOT NULL DEFAULT false)`);
  for(const [i,id] of [sender,host,viewer].entries()){
    await sql.query('INSERT INTO users(id,role,public_id) VALUES($1,$2,$3)',[id,'user',100+i]);
  }
  const query=async(text,args)=>{
    const result=await sql.query(text,args);
    return {...result,rowCount:result.rows.length||result.affectedRows||0};
  };
  let writes=0, failSecond=false;
  const db={query:(text,args)=>text.startsWith('CREATE TABLE')?sql.exec(text):query(text,args),
    connect:async()=>({
      query(text,args){
        if(text.startsWith('INSERT INTO voice_gift_deliveries')&&++writes===2&&failSecond) throw Error('fixture rollback');
        return query(text,args);
      },release(){}
    })
  };
  let participants=[participant(sender,'PA_sender'),participant(host,'PA_host',true),participant(viewer,'PA_viewer')];
  const sent=[];
  const service=()=>({listParticipants:async()=>participants,sendData:async(...event)=>sent.push(event)});
  const makeGift=(role='user')=>createLiveGifts({db,service,account:async()=>({id:sender,role}),body:async req=>req.payload});
  const gifts=makeGift();
  await gifts.initialize();
  await query('INSERT INTO gift_wallets(user_id,balance) VALUES($1,10000)',[sender]);
  const send=(handler,recipients)=>handler({method:'POST',headers:{origin},payload:{room,gift:'balloons',price:500,recipients}},'/live-gifts/send',(status,data)=>({status,data}));
  assert.deepEqual(await gifts.voiceSessionScores(room,participants),{});
  // A historical record arrived before session scores existed.
  await query(`INSERT INTO gift_ledger(id,user_id,delta,reason,actor_id) VALUES('dddddddd-dddd-4ddd-8ddd-dddddddddddd',$1,0,'gift',$1)`,[sender]);
  await query(`INSERT INTO voice_gift_deliveries(gift_id,room,recipient_id) VALUES('dddddddd-dddd-4ddd-8ddd-dddddddddddd',$1,$2)`,[room,viewer]);

  failSecond=true;
  await assert.rejects(send(gifts,[host,viewer]),/fixture rollback/);
  assert.deepEqual(await gifts.voiceSessionScores(room,participants),{});
  assert.equal(sent.length,0);
  const balance=async()=>Number((await query('SELECT balance FROM gift_wallets WHERE user_id=$1',[sender])).rows[0].balance);
  assert.equal(await balance(),10000);
  assert.equal((await query('SELECT recipient,points FROM broadcaster_quota')).rows.length,0);

  failSecond=false;
  const result=await send(gifts,[host,viewer]);
  assert.equal(result.status,200);
  assert.equal(result.data.cost,1000);
  assert.equal(await balance(),9000);
  assert.deepEqual(await gifts.voiceSessionScores(room,participants),{[host]:'500',[viewer]:'500'});
  assert.deepEqual(await gifts.voiceSessionScores('voice-feedback',participants),{});
  await query('UPDATE users SET blocked=true WHERE id=$1',[viewer]);
  assert.deepEqual(await gifts.voiceSessionScores(room,participants),{[host]:'500'});
  await query('UPDATE users SET blocked=false WHERE id=$1',[viewer]);
  assert.deepEqual(await gifts.voiceSessionScores(room,participants.filter(p=>p.identity!==viewer)),{[host]:'500'});
  assert.equal(sent.length,1);
  const quota=(await query('SELECT recipient,points FROM broadcaster_quota')).rows;
  assert.equal(quota.length,1);
  assert.equal(quota[0].recipient,host);
  assert.equal(Number(quota[0].points),500);

  participants=participants.map(p=>p.identity===viewer?{...p,sid:'PA_viewer_rejoined'}:p);
  assert.deepEqual(await gifts.voiceSessionScores(room,participants),{[host]:'500'});
  // Existing zero-cost management gifts still award full display value.
  const admin=makeGift('admin');
  const free=await send(admin,[viewer]);
  assert.equal(free.status,200);
  assert.equal(free.data.cost,0);
  assert.equal(await balance(),9000);
  assert.deepEqual(await admin.voiceSessionScores(room,participants),{[host]:'500',[viewer]:'500'});
  assert.equal((await query('SELECT 1 FROM voice_gift_deliveries')).rows.length,4);
});
