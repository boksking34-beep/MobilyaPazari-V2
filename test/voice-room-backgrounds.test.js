'use strict';
const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/2wBDAQYGBgkICREJCREkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDwqiiivrSz/9k=','base64');
const test=require('node:test');
const assert=require('node:assert/strict');
const {ParticipantInfo_State}=require('livekit-server-sdk');
const {createVoiceRoomBackgrounds,validBackgroundJpeg,normalizeBackgroundJpeg}=require('../voice-room-backgrounds');
const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', member='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const outsider='cccccccc-cccc-4ccc-8ccc-cccccccccccc', moderator='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const room='voice-'+owner, origin='https://fixture.invalid';

function iccFixture(order=[1,2]){
 const profile=Buffer.alloc(128);
 profile.writeUInt32BE(profile.length,0);
 profile.write('RGB ',16,'latin1');
 profile.write('acsp',36,'latin1');
 const segments=order.map(index=>{
   const chunk=profile.subarray(64*(index-1),64*index);
   const label=Buffer.from('ICC_PROFILE\0');
   const marker=Buffer.alloc(4);
   marker.writeUInt16BE(0xffe2,0);
   marker.writeUInt16BE(chunk.length+label.length+4,2);
   return Buffer.concat([marker,label,Buffer.from([index,2]),chunk]);
 });
 return Buffer.concat([jpeg.subarray(0,20),...segments,jpeg.subarray(20)]);
}

test('recognized browser ICC chunks are stripped before storage; invalid order and trailing data are rejected',()=>{
 assert.deepEqual(normalizeBackgroundJpeg(iccFixture()),jpeg);
 assert.equal(normalizeBackgroundJpeg(iccFixture([2,1])),null);
 assert.equal(normalizeBackgroundJpeg(Buffer.concat([iccFixture(),Buffer.from('trailing')])),null);
});

test('inspects real baseline JPEG scan and rejects appended, truncated, oversized or metadata-bearing data',()=>{
 assert.equal(validBackgroundJpeg(jpeg),true);
 const huge=Buffer.from(jpeg), sof=jpeg.indexOf(Buffer.from([255,192]));
 huge.writeUInt16BE(1921,sof+5);
 const scan=jpeg.indexOf(Buffer.from([255,218]));
 const malformed=Buffer.concat([jpeg.subarray(0,scan+2+jpeg.readUInt16BE(scan+2)+1),jpeg.subarray(-2)]);
 const metadata=Buffer.concat([jpeg.subarray(0,20),Buffer.from([255,225,0,6,80,75,3,4]),jpeg.subarray(20)]);
 for(const invalid of [Buffer.concat([jpeg,Buffer.from('suffix')]),huge,malformed,metadata,jpeg.subarray(0,-2),Buffer.alloc(1500001)]){
   assert.equal(validBackgroundJpeg(invalid),false);
 }
});

let PGlite;
try{({PGlite}=require('@electric-sql/pglite'));}catch{}
test('only owner changes a photo; members need an active exact-room connection and a matching version',{skip:!PGlite},async t=>{
 const sql=new PGlite();
 t.after(()=>sql.close());
 await sql.exec('CREATE TABLE users(id uuid PRIMARY KEY,blocked boolean NOT NULL DEFAULT false);CREATE TABLE voice_room_settings(owner_id uuid PRIMARY KEY REFERENCES users(id))');
 for(const id of [owner,member,outsider,moderator])await sql.query('INSERT INTO users(id) VALUES($1)',[id]);
 await sql.query('INSERT INTO voice_room_settings(owner_id) VALUES($1)',[owner]);
 const db={query:async(text,args)=>{
   const result=await sql.query(text,args);
   return {...result,rowCount:result.rows.length||result.affectedRows||0};
 }};
 const live=(id,hidden=false)=>({identity:hidden?'voice-monitor-'+id:id,permission:{hidden},sid:'PA_test',state:ParticipantInfo_State.ACTIVE});
 let roster=[live(owner),live(member),live(moderator,true)];
 const factory=()=>createVoiceRoomBackgrounds({db,origin,account:async req=>req.user?{id:req.user}:null,body:async req=>req.data,
   service:()=>({async listParticipants(target){assert.equal(target,room);return roster;}}),ensureSettings:async()=>{}});
 const service=factory();
 const call=(user,{data,path='/voice/background',v,from=origin,roomName=room,api=service}={})=>{
   const url=path+'?room='+roomName+(v?'&v='+v:'');
   return api.handle({user,data,url,headers:{origin:from},method:data?'POST':'GET'},path,
     (status,body)=>({status,body}),jpeg=>({status:200,jpeg:Buffer.from(jpeg)}));
 };
 const upload={room,image:'data:image/jpeg;base64,'+iccFixture().toString('base64')};
 assert.equal((await call(null)).status,401);
 assert.equal((await call(member,{data:upload})).status,403);
 assert.equal((await call(owner,{data:upload,from:'https://bad.invalid'})).status,403);
 assert.equal((await call(owner,{data:{...upload,room:'voice-feedback'}})).status,403);
 assert.equal((await call(owner,{data:{...upload,image:upload.image+'AAAA'}})).status,400);
 const first=await call(owner,{data:upload});
 assert.equal(first.status,200);
 assert.equal(await factory().version(owner),first.body.version);
 assert.equal((await call(outsider)).status,404);
 assert.equal((await call(outsider,{path:'/voice/background/image',v:first.body.version})).status,404);
 const meta=await call(member);
 assert.deepEqual(meta,{status:200,body:first.body});
 const reading=await call(moderator,{path:'/voice/background/image',v:first.body.version});
 assert.equal(reading.status,200);
 assert.deepEqual(reading.jpeg,jpeg);
 roster=[live(owner),{...live(member),state:ParticipantInfo_State.DISCONNECTED},{...live(moderator,true),permission:{hidden:false}}];
 assert.equal((await call(member)).status,404);
 assert.equal((await call(moderator)).status,404);
 roster=[live(owner),live(member),live(moderator,true)];
 await sql.query('UPDATE users SET blocked=true WHERE id=$1',[member]);
 assert.equal((await call(member,{path:'/voice/background/image',v:first.body.version})).status,404);
 const second=await call(owner,{data:upload});
 assert.notEqual(first.body.version,second.body.version);
 assert.equal((await call(moderator,{path:'/voice/background/image',v:first.body.version})).status,404);
 assert.equal((await call(moderator,{path:'/voice/background/image',v:second.body.version})).status,200);
 assert.deepEqual(await call(owner,{data:{room,image:null}}),{status:200,body:{version:null}});
 assert.equal(await service.version(owner),null);
});
