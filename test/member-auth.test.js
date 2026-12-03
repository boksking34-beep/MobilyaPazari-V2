'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {SESSION_SECONDS,sessionToken,sessionCookie,validateSignupUsername,validateSignupAvatar,
  lookupSession,issueSession,registerMember}=require('../member-auth');

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XP1oAAAAASUVORK5CYII=';
const token='a'.repeat(64);
const user={id:'user-id',email:'uye@example.com',role:'user',username:'İzmirli'};
const h=x=>createHash('sha256').update(x).digest('hex');

test('username preserves Turkish characters, normalizes whitespace and rejects reserved or unsafe names',()=>{
 assert.equal(validateSignupUsername('  Çağrı  Aras  '),'Çağrı Aras');
 for(const name of ['Ar','12345','-..','uye42','Aras','YÖNETİM','YÖNETIM','name<script>','bad\nname','x'.repeat(41),null]){
  assert.equal(validateSignupUsername(name),null,String(name));
 }
});

test('registration avatar requires a recognized image signature, canonical base64 and size limit',()=>{
 assert.equal(validateSignupAvatar(png),png);
 const payload=png.split(',')[1];
 for(const input of [null,'',`data:image/jpeg;base64,${payload}`,`data:image/svg+xml;base64,${payload}`,png+'=',png.slice(0,-12),'data:image/png;base64,'+'a'.repeat(2_000_001)]){
  assert.equal(validateSignupAvatar(input),null);
 }
});

test('cookie is persistent, Secure, HttpOnly, same-site, and recognized only by its exact name and shape',()=>{
 assert.equal(SESSION_SECONDS,365*86400);
 assert.equal(sessionCookie(token),`mp_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=31536000`);
 assert.match(sessionCookie(token,{admin:true}),/Max-Age=604800$/);
 assert.match(sessionCookie(null),/mp_session=; .*Max-Age=0$/);
 assert.equal(sessionToken({headers:{cookie:`foo=1; mp_session=${token}; bar=2`}}),token);
 for(const cookie of [`fake_mp_session=${token}`,`mp_session=${token}f`,`mp_session=${'z'.repeat(64)}`,undefined]){
  assert.equal(sessionToken({headers:{cookie}}),null);
 }
});

test('new session stores only the SHA-256 token hash and a 365-day DB expiry',async()=>{
 let query;
 const t=await issueSession({query:async(sql,args)=>{query={sql,args};}},user.id);
 assert.match(t,/^[a-f0-9]{64}$/);
 assert.deepEqual(query.args,[h(t),user.id]);
 assert.match(query.sql,/CURRENT_TIMESTAMP\+INTERVAL '8760 hours'/);
 await issueSession({query:async(sql,args)=>{query={sql,args};}},user.id,{admin:true});
 assert.match(query.sql,/CURRENT_TIMESTAMP\+INTERVAL '168 hours'/);
});

test('active old sessions renew with database clock; fresh/expired sessions do not',async()=>{
 const found={...user,renew_due:true};
 let calls=[];
 const mock=row=>({query:async(sql,args)=>{
  calls.push({sql,args});
  return calls.length===1?{rows:row?[row]:[]}:{rowCount:1};
 }});
 assert.deepEqual(await lookupSession(mock(found),token,{renew:true}),{user,renewed:true});
 assert.equal(calls.length,2);
 for(const {sql,args} of calls){
  assert.deepEqual(args,[h(token)]);
  assert.match(sql,/s\.expires_at>CURRENT_TIMESTAMP/);
  assert.match(sql,/NOT u\.blocked/);
 }
 assert.match(calls[1].sql,/INTERVAL '8592 hours'/);
 calls=[];
 assert.deepEqual(await lookupSession(mock({...user,renew_due:false}),token,{renew:true}),{user,renewed:false});
 assert.equal(calls.length,1);
 calls=[];
 assert.deepEqual(await lookupSession(mock({...user,role:'admin',renew_due:true}),token,{renew:true}),
   {user:{...user,role:'admin'},renewed:false});
 assert.equal(calls.length,1);
 calls=[];
 assert.deepEqual(await lookupSession(mock(null),token,{renew:true}),{user:null,renewed:false});
 assert.equal(calls.length,1);
});

function registerDb({taken=false,conflict=false,failProfile=false}={}) {
 const statements=[];
 let released=false;
 const query=async(sql,args)=>{
  const flat=sql.trim().replace(/\s+/g,' ');
  statements.push([flat,args]);
  if(flat.startsWith('SELECT 1 FROM users'))return {rowCount:taken?1:0};
  if(flat.startsWith('INSERT INTO users'))return {rows:conflict?[]:[user]};
  if(flat.startsWith('INSERT INTO member_profiles')&&failProfile)throw Error('profile write failed');
  return {rows:[],rowCount:0};
 };
 return {statements,get released(){return released;},connect:async()=>({query,release:()=>{released=true;}})};
}
const request={email:user.email,passwordHash:'test-salt:test-hash',username:user.username,avatar:png};

test('registration holds a username lock and commits the account, profile and hashed session as one operation',async()=>{
 const db=registerDb();
 const out=await registerMember(db,request);
 assert.deepEqual(out.user,user);
 assert.match(out.token,/^[a-f0-9]{64}$/);
 const q=db.statements;
 assert.equal(q[0][0],'BEGIN');
 assert.match(q[1][0],/pg_advisory_xact_lock/);
 assert.match(q[2][0],/lower\(translate\(username,'ÇĞIİÖŞÜ','çğıiöşü'\)\)=lower\(translate\(\$1::text,'ÇĞIİÖŞÜ','çğıiöşü'\)\)/);
 assert.deepEqual(q[3][1],[request.email,request.passwordHash,request.username]);
 assert.deepEqual(q[4][1],[user.id,request.username,request.avatar]);
 assert.deepEqual(q[5][1],[h(out.token),user.id]);
 assert.equal(q[6][0],'COMMIT');
 assert.equal(db.released,true);
});

test('registration rejects collisions without new sessions and rolls back a failed profile write',async()=>{
 for(const [options,expected] of [[{taken:true},'username'],[{conflict:true},'conflict'],[{failProfile:true},null]]){
  const db=registerDb(options);
  if(expected)assert.deepEqual(await registerMember(db,request),{error:expected});
  else await assert.rejects(registerMember(db,request),/profile write failed/);
  assert.equal(db.statements.at(-1)[0],'ROLLBACK');
  assert.equal(db.statements.some(([sql])=>sql.startsWith('INSERT INTO sessions')),false);
  assert.equal(db.released,true);
 }
});
