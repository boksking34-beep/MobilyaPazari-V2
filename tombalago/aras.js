'use strict';
(()=>{
 if(new URLSearchParams(location.search).get('defne')==='1')return;
 const $=id=>document.getElementById(id), root='/host/aras/v1/';
 const stageClips={'1. Çinko':'birinci-cinko.mp4','2. Çinko':'ikinci-cinko.mp4','Tombala':'tombala.mp4'};
 const panel=$('arasPanel'),intro=$('arasClip'),button=$('arasSound'),note=$('arasNote'),banner=$('arasBanner'),title=$('hostTitle');
 const audio=$('arasVoice'),host=panel.parentElement;
 const drop=$('arasDrop'),dropVideo=$('arasDropVideo'),dropNumber=$('arasDropNumber');
 const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
 let enabled=false,introPlayed=false,greetedRound=null,last=null, active=null, pending=[], run=0, maxTimer, context=null,node=null, queuedUi=[];
 let dropToken=0,dropTimeout,dropFrame;
 const decoded=new Map;
 const mediaURL=file=>root+file;
 const AudioCtor=window.AudioContext||window.webkitAudioContext;
 panel.hidden=false;$('arasTools').hidden=false;
 host.classList.add('aras-host');host.setAttribute('aria-label','TombalaGo sunucusu Aras');
 title.hidden=true;
 intro.poster=mediaURL('poster.webp');
 if(!motion.matches)dropVideo.src='/ball-drop-v1.mp4';
 function hideDrop(){
  ++dropToken;clearTimeout(dropTimeout);cancelAnimationFrame(dropFrame);
  dropVideo.onended=dropVideo.onerror=null;dropVideo.pause();
  panel.dataset.drop='false';drop.dataset.reveal='false';dropNumber.textContent='';
 }
 function showDrop(value){
  if(motion.matches||document.hidden||(active&&active.kind!=='ball')||!Number.isInteger(value)||value<1||value>90)return;
  hideDrop();
  const id=dropToken;
  if(!dropVideo.getAttribute('src'))dropVideo.src='/ball-drop-v1.mp4';
  dropNumber.textContent=String(value);
  try{dropVideo.currentTime=0}catch{}
  const reveal=()=>{if(id===dropToken)drop.dataset.reveal='true'};
  const tick=()=>{
   if(id!==dropToken)return;
   if(dropVideo.currentTime>=.77){reveal();return}
   dropFrame=requestAnimationFrame(tick)
  };
  dropVideo.onended=reveal;
  dropVideo.onerror=()=>{if(id===dropToken)hideDrop()};
  dropTimeout=setTimeout(()=>{if(id===dropToken)hideDrop()},1170);
  dropVideo.play().then(()=>{
   if(id!==dropToken)return;
   panel.dataset.drop='true';dropFrame=requestAnimationFrame(tick)
  }).catch(()=>{if(id===dropToken)hideDrop()});
 }
 motion.addEventListener?.('change',()=>{if(motion.matches)hideDrop()});
 function sync(){
  button.setAttribute('aria-pressed',String(enabled));
  button.textContent=enabled?'Aras’ın sesini kapat':'Aras’ın sesini aç';
 }
 function kill(){
  clearTimeout(maxTimer);maxTimer=null;
  audio.onended=audio.onerror=null;audio.pause();
  intro.onended=intro.onerror=null;intro.pause();
  if(node){node.onended=null;try{node.stop()}catch{}node=null}
 }
 function idle(){panel.dataset.playing='false';banner.textContent=''}
 function remember(task){
  if(task.kind==='award')queuedUi.push(task);
 }
 function finish(id){
  if(id!==run||!active)return;
  remember(active);kill();active=null;idle();
  if(!pending.some(x=>x.kind==='award')&&queuedUi.length){
   const end=queuedUi.at(-1);queuedUi=[];
   if(end.round===last?.id&&!document.hidden)window.arasHost.onStageDone?.(end.event,end.round);
  }
  next();
 }
 function getClip(url){
  let p=decoded.get(url);
  if(!p){
    p=fetch(url).then(r=>{if(!r.ok)throw Error('audio');return r.arrayBuffer()})
      .then(b=>context.decodeAudioData(b)).catch(e=>{decoded.delete(url);throw e});
    decoded.set(url,p);
  }
  return p;
 }
 async function playAudio(task,id){
  const url=mediaURL(task.file);
  if(context?.state==='running'){
   try{
    const buffer=await getClip(url);
    if(id!==run||!enabled||!active)return;
    node=context.createBufferSource();node.buffer=buffer;node.connect(context.destination);node.onended=()=>finish(id);node.start();return;
   }catch(e){}
  }
  if(id!==run||!enabled||!active)return;
  audio.src=url;audio.onended=audio.onerror=()=>finish(id);
  try{await audio.play()}catch{if(id===run){note.textContent='Ses başlamadı. Ses düğmesini kapatıp tekrar açabilirsin.';finish(id)}}
 }
 function next(){
  if(active||document.hidden)return;
  while(pending.length){
   const t=pending.shift();
   if(Date.now()>t.until||(!enabled&&t.kind!=='award'))continue;
   if(t.kind==='intro'){introPlayed=true;greetedRound=t.round}
   active=t;const id=++run;
   maxTimer=setTimeout(()=>finish(id),t.kind==='ball'?4200:7700);
   if(t.kind==='ball'){
    note.textContent='Aras’ın anonsu: '+t.value;
    void playAudio(t,id);return;
   }
   hideDrop();
   if(t.kind==='award'){banner.textContent=t.event.stage+' · '+(t.event.mine?'Sen':t.event.label);note.textContent=banner.textContent}
   else note.textContent='Aras · Hoş geldiniz';
   intro.muted=!enabled;intro.src=mediaURL(t.file)+(t.kind==='award'?'?v=sunucu-2':'');
   intro.onended=intro.onerror=()=>finish(id);
   intro.play().then(()=>{if(id===run&&active)panel.dataset.playing='true'}).catch(async()=>{
    if(id!==run||!active)return;
    if(!intro.muted){intro.muted=true;try{await intro.play();if(id===run&&active)panel.dataset.playing='true';return}catch{}}
    finish(id)
   });
   return;
  }
 }
 function add(tasks){
  if(!tasks.length)return;
  pending.push(...tasks);
  // Keep prize scenes when the connection catches up; do not narrate a long stale backlog.
  if(pending.length>16){const drop=pending.length-16;for(let i=0,n=0;i<pending.length&&n<drop;){if(pending[i].kind==='ball'){pending.splice(i,1);n++}else i++}}
  next();
 }
 function stop(){
  ++run;kill();hideDrop();active=null;pending=[];queuedUi=[];idle();
 }
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){stop();last=null}
 });
 button.onclick=()=>{
  enabled=!enabled;sync();intro.muted=!enabled;
  if(!enabled){
   pending=pending.filter(t=>t.kind==='award');
   if(active?.kind==='ball')finish(run);
   if(active?.kind==='intro'){++run;kill();active=null;idle();next()}
   note.textContent='Ses kapalı.';
   return;
  }
  if(AudioCtor){
   try{context??=new AudioCtor();void context.resume().catch(()=>{})}catch{}
  }
  note.textContent='Ses açık.';
  if(!introPlayed&&active?.kind!=='award'){
   if(active){++run;kill();active=null;idle()}
   pending.unshift(greeting(last?.id??null,Date.now()));next()
  }
 };
 function greeting(round,t){return {kind:'intro',file:'acilis.mp4',round,until:t+8000}}
 sync();
 window.arasHost={handlesAwards:true,onStageDone:null,update(s){
  if(document.hidden)return;
  const old=last;last=s;
  if(!old){
   if(introPlayed&&greetedRound===null)greetedRound=s.id;
   return;
  }
  const newRound=old.id!==s.id;
  if(newRound)stop();
  const first=newRound?0:old.balls.length;
  const stageStart=newRound?0:old.events.length;
  const t=Date.now(),queue=[];
  if(enabled){
   for(let i=first;i<s.balls.length;i++){
    const n=s.balls[i];if(!Number.isInteger(n)||n<1||n>90)continue;
    queue.push({sort:i*8,kind:'ball',file:String(n).padStart(2,'0')+'.m4a',until:t+12500,value:n});
   }
  }
  for(let i=stageStart;i<s.events.length;i++){
   const event=s.events[i],file=stageClips[event.stage];
   if(!file||s.now-event.at>7000)continue;
   queue.push({sort:((event.marks?.length??s.balls.length)-1)*8+1+i,kind:'award',file,event,round:s.id,until:t+12500});
  }
  queue.sort((a,b)=>a.sort-b.sort);
  if(newRound&&enabled&&greetedRound!==s.id)queue.unshift(greeting(s.id,t));
  add(queue);
  if(s.balls.length>first)showDrop(s.balls.at(-1));
 }};
})();
