'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createDelegatedModeration}=require('../delegated-moderation');

const users=Array.from({length:6},(_,i)=>'a0000000-0000-0000-0000-00000000000'+(i+1));
const [manager,moderator,staff,regular,blocked,guest]=users;
const voice='voice-'+regular, live='seller-'+regular;

test('invalid guest IDs, room names, and duration do not attempt database actions',async()=>{
  const service=createDelegatedModeration({db:null});
  assert.equal(await service.getRole('guest-session'),null);
  assert.equal(await service.isBanned('live',live,'guest-session'),null);
  await assert.rejects(service.ban(manager,'live',voice,regular,2),{status:400});
  await assert.rejects(service.ban(manager,'live',live,regular,3),{status:400});
  await assert.rejects(service.ban(manager,'live',live,regular,'2'),{status:400});
  await assert.rejects(service.setModerator(manager,'00200',true),{status:400});
  await assert.rejects(service.setModerator(manager,200,'false'),{status:400});
});

let PGlite;
try{({PGlite}=require('@electric-sql/pglite'));}catch{}
test('isolated PostgreSQL enforces delegated roles, room-scoped exact durations, and keeps an audit history',{skip:!PGlite},async t=>{
  const sql=new PGlite();
  t.after(()=>sql.close());
  await sql.exec('CREATE TABLE users(id uuid PRIMARY KEY, public_id bigint NOT NULL UNIQUE, username text, role text NOT NULL, blocked boolean NOT NULL)');
  for(let i=0;i<users.length-1;i++) await sql.query('INSERT INTO users VALUES ($1,$2,$3,$4,$5)',
    [users[i],i===0?1:100*(i+1),i===1?'Moderatör':null,i===0?'admin':'user',i===4]);
  const query=(text,params)=>sql.query(text,params);
  const db={query:(text,params)=>text.includes('CREATE TABLE')?sql.exec(text):query(text,params),
    connect:async()=>({query,release(){}})};
  const service=createDelegatedModeration({db});
  assert.equal(await service.getRole(manager),'management');
  assert.equal(await service.getRole(moderator),null);
  assert.equal(await service.getRole(guest),null);
  await assert.rejects(service.listModerators(regular),{status:403});
  await assert.rejects(service.setModerator(regular,'200',true),{status:403});
  await assert.rejects(service.setModerator(manager,'1',true),{status:404});
  await assert.rejects(service.setModerator(manager,'500',true),{status:404});
  assert.deepEqual(await service.setModerator(manager,'200',true),{targetId:moderator,publicId:'200',username:'Moderatör',active:true});
  await service.setModerator(manager,'200',true);
  await service.setModerator(manager,'300',true);
  assert.equal(await service.getRole(moderator.toUpperCase()),'moderator');
  assert.deepEqual(await service.getRoles([manager,moderator.toUpperCase(),regular,blocked,'guest',manager]),
    {[manager]:'management',[moderator]:'moderator'});
  assert.deepEqual(new Set((await service.listModerators(manager)).map(row=>row.publicId)),new Set(['200','300']));
  assert.equal((await query('SELECT role FROM users WHERE id=$1',[moderator])).rows[0].role,'user');

  await assert.rejects(service.ban(regular,'voice',voice,staff,2),{status:403});
  await assert.rejects(service.ban(moderator,'voice',voice,moderator,2),{status:403});
  await assert.rejects(service.ban(moderator,'voice',voice,staff,2),{status:403});
  await assert.rejects(service.ban(moderator,'voice',voice,manager,2),{status:403});
  await assert.rejects(service.ban(moderator,'voice',voice,blocked,2),{status:404});
  const twoHours=await service.ban(moderator,'voice',voice,regular,2);
  assert.equal(await service.isBanned('voice',voice,regular),twoHours.expiresAt);
  await assert.rejects(service.ban(moderator,'voice',voice,regular,24),{status:409});
  assert.equal(await service.isBanned('voice','voice-feedback',regular),null);
  assert.equal(await service.isBanned('live',live,regular),null);
  const day=await service.ban(manager,'live',live,staff,24);
  assert.equal(await service.isBanned('live',live,staff),day.expiresAt);
  const timing=(await query(`
    SELECT extract(epoch from expires_at-created_at)::int AS seconds FROM delegated_moderation_audit
    WHERE action='room_ban' ORDER BY id
  `)).rows.map(row=>row.seconds);
  assert.deepEqual(timing,[7200,86400]);

  const restarted=createDelegatedModeration({db});
  assert.equal(await restarted.isBanned('voice',voice,regular),twoHours.expiresAt);
  await query("UPDATE delegated_room_bans SET expires_at=now()-INTERVAL '1 second' WHERE target_id=$1",[regular]);
  assert.equal(await restarted.isBanned('voice',voice,regular),null);
  await query('UPDATE users SET blocked=true WHERE id=$1',[moderator]);
  assert.equal(await service.getRole(moderator),null);
  assert.equal((await service.listModerators(manager)).some(row=>row.publicId==='200'),false);
  await assert.rejects(service.ban(moderator,'voice',voice,regular,2),{status:403});
  await service.setModerator(manager,'200',false);
  await query('UPDATE users SET blocked=false WHERE id=$1',[moderator]);
  assert.equal(await service.getRole(moderator),null);
  assert.deepEqual((await query('SELECT action FROM delegated_moderation_audit ORDER BY id')).rows.map(row=>row.action),
    ['grant','grant','room_ban','room_ban','revoke']);

  assert.equal(await service.isAccountBanned(staff),null);
  const suspension=await service.banAccount(manager,'300',2);
  assert.deepEqual(suspension,{targetId:staff,publicId:'300',username:'uye300',expiresAt:suspension.expiresAt});
  assert.equal(await service.isAccountBanned(staff),suspension.expiresAt);
  assert.deepEqual(await service.listAccountBannedIds(),[staff]);
  assert.deepEqual(await service.listAccountBannedIds(360),[staff]);
  assert.deepEqual(await service.listAccountBannedIds({recentSeconds:360}),[staff]);
  await query("UPDATE delegated_account_bans SET issued_at=now()-INTERVAL '361 seconds' WHERE target_id=$1",[staff]);
  assert.deepEqual(await service.listAccountBannedIds(360),[]);
  assert.deepEqual(await service.listAccountBannedIds(),[staff]);
  assert.deepEqual(await service.getRoles([manager,staff]),{[manager]:'management'});
  assert.equal(await service.getRole(staff),null);
  await assert.rejects(service.banAccount(staff,'400',24),{status:403});
  await assert.rejects(service.banAccount(manager,'999',24),{status:404});
  await assert.rejects(service.banAccount(manager,1,24),{status:403});
  assert.equal((await query('SELECT blocked FROM users WHERE id=$1',[staff])).rows[0].blocked,false);
  await query("UPDATE delegated_account_bans SET expires_at=now()-INTERVAL '1 second' WHERE target_id=$1",[staff]);
  assert.equal(await service.isAccountBanned(staff),null);
  assert.deepEqual(await service.listAccountBannedIds(),[]);
  assert.equal(await service.getRole(staff),'moderator');
  assert.equal(await service.isBanned('live',live,staff),day.expiresAt);

  const fromUuid=await service.banAccountById(staff,regular,24);
  assert.equal(await restarted.isAccountBanned(regular),fromUuid.expiresAt);
  await assert.rejects(service.banAccountById(staff,regular,2),{status:409});
  assert.equal(await restarted.isAccountBanned(regular),fromUuid.expiresAt);
  assert.equal(await restarted.isBanned('voice',voice,regular),null);
  const accountAudit=(await query(`
    SELECT duration_hours,extract(epoch from expires_at-created_at)::int AS seconds,room_id
    FROM delegated_moderation_audit WHERE action='account_ban' ORDER BY id
  `)).rows;
  assert.deepEqual(accountAudit,[
    {duration_hours:2,seconds:7200,room_id:null},
    {duration_hours:24,seconds:86400,room_id:null}
  ]);
});
