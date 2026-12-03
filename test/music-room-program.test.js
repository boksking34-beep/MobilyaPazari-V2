'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {getMusicRoomNow,playlist,cycleMs,startOfProgram}=require('../music-room-program');
test('the music room is a permanent system seat and uses a full, deterministic rotating sequence',()=>{
  assert.ok(playlist.length>=6);
  assert.equal(new Set(playlist.map(p=>p.id)).size,playlist.length);
  assert.ok(playlist.every(p=>/^[A-Za-z0-9_-]{11}$/.test(p.id)&&Number.isInteger(p.duration)&&p.duration>0&&p.youtubeTitle?.length>0));
  let now=startOfProgram;
  for(let n=0;n<playlist.length*2;n++){
    const current=playlist[n%playlist.length];
    const start=getMusicRoomNow(now);
    const end=getMusicRoomNow(now+current.duration*1000-1);
    assert.equal(start.track,current);
    assert.equal(start.startSeconds,0);
    assert.equal(end.track,current);
    assert.equal(end.startSeconds,current.duration-1);
    assert.equal(start.endsAt,end.endsAt);
    assert.deepEqual(start.dj,{name:'PartyGo DJ',kind:'system',active:true,seat:1});
    assert.equal(start.next,playlist[(n+1)%playlist.length]);
    assert.deepEqual(start.fallback[0],start.next);
    assert.ok(start.fallback.every(p=>p.id!==current.id));
    now=start.endsAt;
  }
  assert.equal(now-startOfProgram,2*cycleMs);
  assert.equal(getMusicRoomNow(startOfProgram-1).track,playlist.at(-1));
  const instant=getMusicRoomNow(startOfProgram+4860);
  const later=getMusicRoomNow(startOfProgram+cycleMs+4860);
  assert.equal(instant.track,later.track);assert.equal(later.startSeconds,4);
});

test('BLOK3 and Sagopa Kajmer each have three official videos mixed into the existing line-up',()=>{
  const expected={
    BLOK3:['Sevmeyi Denemedin','Kusura Bakma','Kırgınım'],
    'Sagopa Kajmer':['Galiba','Toz Taneleri','Avutsun Bahaneler'],
  };
  for (const [artist,titles] of Object.entries(expected)) {
    assert.deepEqual(playlist.filter(track=>track.artist===artist).map(track=>track.title),titles);
  }
  assert.ok(playlist.some(track=>track.artist==='Tarkan'));
  assert.ok(playlist.some(track=>track.artist==='Sezen Aksu'));
  assert.ok(playlist.every((track,i)=>track.artist!==playlist[(i+1)%playlist.length].artist||track.artist==='Sertab Erener'));
});
