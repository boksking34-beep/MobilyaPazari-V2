'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../voice-room.js'),'utf8');
const gesture=source.slice(source.indexOf('let browsingRooms = false;'),source.indexOf('function makeSleepRoomCard('));
const edge={closest:()=>null};
const chat={closest:selector=>selector.includes('#roomChat')?chat:null};
const picker={closest:selector=>selector.includes('#emojiTray')?picker:null};

function fixture() {
  const room={name:'voice-00000000-0000-4000-8000-000000000009',state:'connected'};
  const handlers={},joins=[],tray={hidden:true};
  let hit=edge,readCount=0,completeRead;
  const roomPanel={hidden:false,contains:node=>[edge,chat,picker].includes(node),addEventListener:(name,fn)=>{handlers[name]=fn;}};
  const scope={
    connection:room,joining:false,videoReactionSending:false,
    el:id=>id==='room'?roomPanel:tray,
    document:{querySelector:()=>null,elementFromPoint:()=>hit,scrollingElement:{scrollHeight:720,clientHeight:720,scrollTop:0}},
    api:()=>{readCount++;return new Promise(resolve=>{completeRead=resolve;});},
    join:(name,hidden,previous)=>joins.push({name,hidden,previous}), status:()=>{},
  };
  vm.createContext(scope);
  vm.runInContext(gesture,scope);
  const touch=(y)=>({identifier:1,clientX:120,clientY:y});
  return {room,scope,joins,tray,apiCalls:()=>readCount,hit:node=>{hit=node;},
    down:(target=edge)=>handlers.touchstart({touches:[touch(500)],target}),
    move:()=>handlers.touchmove({touches:[touch(460)]}),
    up:()=>handlers.touchend({touches:[],changedTouches:[touch(390)]}),
    async resolved(){completeRead([{room:'voice-feedback',locked:false}]);await new Promise(setImmediate);}
  };
}

test('video taps, drag into chat and picker turns never request a second room',()=>{
  const f=fixture();
  f.down(chat);f.up();
  f.down();f.hit(picker);f.up();
  f.down();f.hit(chat);f.move();f.hit(edge);f.up();
  f.tray.hidden=false;f.down();f.up();
  f.tray.hidden=true;f.scope.videoReactionSending=true;f.down();f.up();
  assert.equal(f.apiCalls(),0);
  assert.equal(f.joins.length,0);
});

test('opening/sending a reaction cancels an in-flight room browse even after the tray closes',async()=>{
  const f=fixture();
  f.down();f.up();
  assert.equal(f.apiCalls(),1);
  f.scope.cancelVoiceRoomSwipe();
  f.tray.hidden=false;f.tray.hidden=true;
  await f.resolved();
  assert.equal(f.joins.length,0);
});

test('an intentional swipe on the room surface still switches normally',async()=>{
  const f=fixture();
  f.down();f.hit(edge);f.move();f.up();
  assert.equal(f.apiCalls(),1);
  await f.resolved();
  assert.deepEqual(f.joins,[{name:'voice-feedback',hidden:false,previous:f.room}]);
});
