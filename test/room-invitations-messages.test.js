'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRoomInvitations}=require('../room-invitations');
let PGlite;
try{({PGlite}=require('@electric-sql/pglite'));}catch{}
const id=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sender=id(1),recipient=id(2),stranger=id(3),unrelated=id(4);
const voice='voice-'+sender,live='seller-'+stranger;
const origin='https://mobilya-pazari-v2.onrender.com';
const send=(room=voice)=>({action:'send',room,target:recipient});
const act=(action,row)=>({action,room:row.room,target:row.sender,invite_version:row.invite_version});

test('durable message invitations retain the old schema and remain private to eligible recipients',{skip:!PGlite},async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
 await pg.exec(`
  CREATE TABLE users(id uuid PRIMARY KEY,role text,public_id bigint,username text,blocked boolean DEFAULT false);
  CREATE TABLE member_blocks(actor uuid,target uuid);
  CREATE TABLE delegated_account_bans(target_id uuid,expires_at timestamptz);
  CREATE TABLE room_invitations(sender uuid REFERENCES users(id),recipient uuid REFERENCES users(id),room text,expires_at timestamptz,
    PRIMARY KEY(recipient,sender,room));
  CREATE TABLE member_friendships(member_a uuid,member_b uuid,accepted boolean);
 `);
 const query=async(sql,args)=>{
  if(args===undefined&&sql.includes('CREATE TABLE'))return pg.exec(sql);
  const result=await pg.query(sql,args);
  return {...result,rowCount:result.rows.length||result.affectedRows||0};
 };
 await query(`INSERT INTO users(id,role,public_id,username) VALUES
   ($1,'user',101,'Deniz'),($2,'user',102,'Bora'),($3,'user',103,'Ada'),($4,'user',104,'Cem')`,[sender,recipient,stranger,unrelated]);
 await query('INSERT INTO member_friendships VALUES($1,$2,true)',[sender,recipient]);
 const friendsOnly=(a,b)=>`EXISTS(SELECT 1 FROM member_friendships f WHERE f.accepted
   AND f.member_a=LEAST(${a}::uuid,${b}::uuid) AND f.member_b=GREATEST(${a}::uuid,${b}::uuid))`;
 const inviteHandler=createRoomInvitations({
   db:{query},account:async req=>req.member?{id:req.member}:null,body:async req=>req.data,origin,
   memberSocial:{init:async()=>{},friendsOnly,friendship:async(a,b)=>
      (await query('SELECT 1 WHERE '+friendsOnly('$1','$2'),[a,b])).rowCount?'friends':'unavailable'},
   service:()=>({listParticipants:async room=>room===voice?[{identity:sender}]:
      room===live?[{identity:'host-'+stranger},{identity:'viewer-x',metadata:JSON.stringify({member:sender})}]:[]})
 });
 const request=(member,data,host=origin)=>inviteHandler({member,data,method:data?'POST':'GET',headers:{origin:host}},(status,result)=>({status,result}));
 await query("INSERT INTO room_invitations VALUES ($1,$2,$3,now()+interval '10 minutes')",[sender,recipient,voice]);
 assert.equal((await request(null)).status,401);
 assert.equal((await request(sender,send(),'https://not-partygo.invalid')).status,403);
 assert.equal((await request(stranger,send())).status,403);
 assert.equal((await request(sender,send('voice-feedback'))).status,409);
 const old=(await request(recipient)).result[0];
 assert.equal(old.sender_name,'Deniz');
 assert.equal(old.unread,true);
 assert.ok(old.invite_version);
 assert.equal((await request(sender)).result.length,0);
 assert.equal((await request(sender,send())).result.sent,false);
 assert.equal((await request(sender,send(live))).result.sent,true);
 const newer=(await request(recipient)).result.find(x=>x.room===live);
 const mark=[{sender:old.sender,room:old.room,invite_version:old.invite_version}];
 assert.equal((await request(unrelated,{action:'seen',invites:mark})).status,200);
 assert.equal((await request(recipient)).result.find(x=>x.room===voice).unread,true);
 assert.equal((await request(recipient,{action:'seen',invites:mark},'https://not-partygo.invalid')).status,403);
 assert.equal((await request(recipient,{action:'seen',invites:[{...mark[0],room:'/fake'}]})).status,400);
 assert.equal((await request(recipient,{action:'seen',invites:mark})).status,200);
 const afterRead=(await request(recipient)).result;
 assert.equal(afterRead.find(x=>x.room===voice).unread,false);
 assert.equal(afterRead.find(x=>x.room===live).unread,true);
 assert.equal((await request(unrelated,act('join',old))).status,409);
 assert.equal((await request(recipient,act('join',old))).status,200);
 assert.equal((await request(recipient,act('join',old))).status,409);
 assert.equal((await request(sender,send())).result.sent,true);
 const next=(await request(recipient)).result.find(x=>x.room===voice);
 assert.notEqual(next.invite_version,old.invite_version);
 await request(recipient,{action:'seen',invites:mark});
 assert.equal((await request(recipient)).result.find(x=>x.room===voice).unread,true);
 await query('INSERT INTO member_blocks VALUES($1,$2)',[recipient,sender]);
 assert.deepEqual((await request(recipient)).result,[]);
 assert.equal((await request(recipient,act('join',newer))).status,409);
 await pg.exec('TRUNCATE member_blocks');
 await query("UPDATE room_invitations SET expires_at=now()-interval '1 minute' WHERE room=$1",[voice]);
 assert.equal((await request(recipient)).result.length,1);
 assert.equal((await request(recipient,act('join',next))).status,409);
 assert.equal((await request(recipient,act('dismiss',newer))).status,200);
 assert.deepEqual((await request(recipient)).result,[]);
});
