'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../voice-room.js'),'utf8');
const userId='80000000-0000-4000-8000-000000000001';
const room='voice-'+userId,feedback='voice-feedback';
const now=100;
const resume={name:room,until:now+60000,key:'lease',invisible:true,mic:false,audio:false};

function fixture(path='/sesli-odalar'){
  const location={href:'https://example.test'+path};
  const history={state:{tab:'current'},replaceState(state,title,url){assert.equal(state,this.state);location.href=url.href}};
  const scope={URL,location,history};
  vm.createContext(scope);
  vm.runInContext(source.slice(source.indexOf('const voiceRoomName='),source.indexOf('function rememberRoom(')),scope);
  return {location,sync:(name)=>scope.syncVoiceRoomLocation(name),
    select:(query,saved=resume,navigation='navigate')=>scope.selectVoiceRoomEntry(new URLSearchParams(query),saved,navigation,userId,now)};
}

test('reloads and history restores keep the saved room even if the old URL still points to Feedback',()=>{
  const f=fixture();
  for(const kind of ['reload','back_forward']){
    const result=f.select('room=voice-feedback',resume,kind);
    assert.equal(result.name,room);
    assert.equal(result.resume,resume);
  }
});
test('a fresh Feedback invite or explicit room selection is still allowed',()=>{
  const f=fixture();
  assert.equal(f.select('room=voice-feedback').name,feedback);
  assert.equal(f.select('room=voice-feedback').resume,null);
  assert.equal(f.select('odam=1',null).name,room);
  assert.equal(f.select('room=missing',null),null);
  assert.equal(f.select('',{...resume,until:now}),null);
});
test('every successful entry replaces the stale URL and exit removes only room routing keys',()=>{
  const f=fixture('/sesli-odalar?room=voice-feedback&uye=obsolete&odam=1&source=keep#note');
  f.sync(room);
  assert.equal(f.location.href,'https://example.test/sesli-odalar?source=keep&room='+room+'#note');
  f.sync();
  assert.equal(f.location.href,'https://example.test/sesli-odalar?source=keep#note');
});
