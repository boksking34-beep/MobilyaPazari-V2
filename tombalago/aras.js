'use strict';
(()=>{
 const $=id=>document.getElementById(id),film=$('machineFilm'),stage=$('machineTrack');
 const audio=$('arasVoice'),button=$('arasSound'),note=$('arasNote');
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
 const AudioCtor=window.AudioContext||window.webkitAudioContext;
 const root='/host/aras/v1/';
 const awards=new Map([['1. Çinko','anons-birinci-cinko.m4a'],['2. Çinko','anons-ikinci-cinko.m4a'],['Tombala','anons-tombala-tam.m4a']]);
 const points=[[58.466,56.049],[61.115,60.599],[64.083,66.314],[66.651,74.357],[68.660,79.613],[69.770,81.925]];
 const stops=[0,.20,.40,.64,.83,1];
 const urls=new Map();
 let last=null,ball=null,replayTimer,enabled=false,context=null,node=null,voiceBusy=false,voiceTimer,generation=0,voiceQueue=[];
 const isBall=x=>Number.isInteger(x)&&x>=1&&x<=90;
 function keepCamera(){
  if(document.hidden||reduced.matches){film.pause();return}
  if(!film.getAttribute('src'))film.src='/machine-loop-v2.mp4';
  film.play().catch(()=>{});
 }
 function clearScene(){
  clearTimeout(replayTimer);stage.replaceChildren();ball=null;
 }
 function renderBall(value,animate=true,duration=715){
  if(!isBall(value))return;
  const moving=animate&&!reduced.matches&&typeof stage.animate==='function';
  const old=ball;
  for(const child of [...stage.children])if(child!==old)child.remove();
  if(old){
   if(moving){
    // Release the finished ball without flashing or changing the studio.
    const fade=old.animate([{opacity:1},{opacity:0}],{duration:125,fill:'forwards',easing:'ease-out'});
    fade.onfinish=()=>old.remove();
   }else old.remove();
  }
  const el=document.createElement('span');el.className='machine-ball';
  el.dataset.value=String(value);el.textContent=String(value);
  el.style.left=points.at(-1)[0]+'%';el.style.top=points.at(-1)[1]+'%';
  stage.append(el);ball=el;
  if(moving){
   el.animate(points.map(([x,y],i)=>({
    offset:stops[i],left:x+'%',top:y+'%',opacity:i===0?0:1,
    transform:'translate(-50%,-50%) rotate('+(-93+i*18.6)+'deg)',
    easing:i<4?'cubic-bezier(.28,.33,.69,1)':'ease-out'
   })),{duration});
  }
 }
 function decode(url){
  let p=urls.get(url);
  if(!p){
   p=fetch(url).then(r=>{if(!r.ok)throw Error('audio');return r.arrayBuffer()})
    .then(b=>context.decodeAudioData(b)).catch(e=>{urls.delete(url);throw e});
   urls.set(url,p);
  }
  return p;
 }
 function endVoice(g){
  if(g!==generation||!voiceBusy)return;
  ++generation;clearTimeout(voiceTimer);
  if(node){node.onended=null;try{node.stop()}catch{}node=null}
  audio.onended=audio.onerror=null;audio.pause();voiceBusy=false;
  nextVoice();
 }
 function stopVoice(){
  voiceQueue=[];endVoice(generation);
 }
 async function nextVoice(){
  if(voiceBusy||!enabled||document.hidden)return;
  const next=voiceQueue.shift();if(!next)return;
  if(Date.now()-next.at>(next.file?6500:2450)){void nextVoice();return}
  voiceBusy=true;const g=++generation;
  const url=root+(next.file??String(next.value).padStart(2,'0')+'.m4a');
  note.textContent=next.file?'Ödül anonsu: '+next.stage:'Sayı anonsu: '+next.value;
  voiceTimer=setTimeout(()=>endVoice(g),next.stage==='Tombala'?6600:next.file?4100:1800);
  if(context?.state==='running'){
   try{
    const data=await decode(url);if(g!==generation||!enabled||!voiceBusy)return;
    node=context.createBufferSource();node.buffer=data;node.connect(context.destination);node.onended=()=>endVoice(g);node.start();return;
   }catch{}
  }
  if(g!==generation||!enabled||!voiceBusy)return;
  audio.src=url;audio.onended=audio.onerror=()=>endVoice(g);
  try{await audio.play()}catch{if(g===generation){note.textContent='Ses başlamadı. Yeniden açmayı dene.';endVoice(g)}}
 }
 button.onclick=()=>{
  enabled=!enabled;button.setAttribute('aria-pressed',String(enabled));
  button.textContent=enabled?'Sayı sesini kapat':'Sayı sesini aç';
  if(!enabled){stopVoice();note.textContent='Sayı sesi kapalı.';return}
  if(AudioCtor){try{context??=new AudioCtor();void context.resume().catch(()=>{})}catch{}}
  note.textContent='Sayı sesi açık.';
 };
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){last=null;clearTimeout(replayTimer);stopVoice()}
  keepCamera();
 });
 reduced.addEventListener?.('change',keepCamera);
 keepCamera();
 window.tgMachine={update(s){
  if(document.hidden)return;
  const old=last;last={id:s.id,length:s.balls.length,stages:new Set(s.events.map(e=>e.stage))};
  if(!old){
   clearScene();renderBall(s.balls.at(-1),false);return
  }
  if(old.id!==s.id){clearScene();stopVoice()}
  const first=old.id===s.id?old.length:0;
  const values=s.balls.slice(first).filter(isBall).slice(-2);
  if(values.length){
   clearTimeout(replayTimer);
   renderBall(values[0],true,values.length===1?715:410);
   if(values.length===2)replayTimer=setTimeout(()=>renderBall(values[1]),420);
  }
  if(enabled){
   const now=Date.now();
   const milestones=s.events.filter(e=>awards.has(e.stage)&&(old.id!==s.id||!old.stages.has(e.stage))
    &&e.at<=s.now&&s.now-e.at<4500).map(e=>({file:awards.get(e.stage),stage:e.stage,at:now}));
   const newVoice=values.map(value=>({value,at:now}));
   // Announce the number that resolves the award, then play the matching Aras excerpt.
   const pendingAwards=voiceQueue.filter(item=>item.file);
   if(milestones.length)voiceQueue=[...pendingAwards,...newVoice.slice(-1),...milestones];
   else if(newVoice.length)voiceQueue=[...pendingAwards,...voiceQueue.filter(item=>!item.file).concat(newVoice).slice(-2)];
   void nextVoice();
  }
 }};
})();
