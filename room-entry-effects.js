'use strict';
(() => {
  const looks={
    spotlight:'#84dbff',gold:'#ffcb77',aurora:'#aee8db',eclipse:'#ffb66e',management:'#ffe2a7',
  };
  const videoVersion='cinema-aras-lion-v3';
  const styles=document.createElement('style');
  styles.textContent=`
    .roomEntryFx{position:fixed;inset:0;width:100%;height:100%;height:100dvh;z-index:11000;
      pointer-events:none;isolation:isolate;overflow:hidden;text-align:center;color:#fff;
      margin:0;padding:0;border:0;border-radius:0;max-width:none;max-height:none;box-sizing:border-box;
      background:radial-gradient(ellipse at 50% 35%,color-mix(in srgb,var(--entry-accent) 27%,#100e18),#08070d 82%)}
    .roomEntryFx.video-pending video{opacity:0}
    .roomEntryFx video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;
      z-index:-2;opacity:1;transition:opacity .25s ease;margin:0;border:0;border-radius:0;max-width:none;max-height:none}
    .roomEntryFx::after{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(transparent 54%,#0a061350 76%,#090512d0 100%)}
    .roomEntryIdentity{position:absolute;bottom:max(calc(env(safe-area-inset-bottom) + 26px),13%);left:5%;right:5%;
      margin:auto;width:max-content;max-width:90%;display:flex;align-items:center;gap:11px;text-align:left;
      padding:8px 14px 8px 8px;border:1px solid color-mix(in srgb,var(--entry-accent) 45%,transparent);
      border-radius:999px;background:#11101cad;box-shadow:0 8px 30px #03020785;line-height:1.18;text-shadow:0 2px 8px #000}
    .roomEntryAvatar{position:relative;flex:0 0 52px;width:52px;height:52px;border-radius:50%;overflow:hidden;
      background:#3d304d;box-shadow:0 0 0 1px var(--entry-accent);display:grid;place-items:center;
      color:var(--entry-accent);font:800 17px system-ui;text-shadow:none}
    .roomEntryAvatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%}
    .roomEntryAvatar img[hidden]{display:none}
    .roomEntryCaption{display:grid;gap:4px;min-width:0}
    .roomEntryName{font:800 clamp(16px,4.3vw,25px) system-ui;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .roomEntryLevel{color:var(--entry-accent);font:800 11px system-ui;letter-spacing:.07em}
    .roomEntryFx--management .roomEntryIdentity{gap:10px;padding:8px 13px 8px 9px;
      border-radius:16px;border-color:#e6bc7373;background:#141009dd}
    .roomEntryFx--management .roomEntryAvatar{flex-basis:40px;width:40px;height:40px;background:#372a1b}
    .roomEntryFx--management .roomEntryCaption{gap:5px}
    .roomEntryManagementTop{display:flex;align-items:center;flex-wrap:wrap;gap:5px 8px}
    .roomEntryManagementTop .roomEntryName{color:#fff0cd;font-size:clamp(16px,4vw,20px)}
    .roomEntryManagementTop .roomEntryLevel{white-space:nowrap;font-size:10px}
    .roomEntryManagementRole{border:1px solid #e9ba636e;border-radius:999px;
      padding:2px 6px;background:#3b2b12;color:#fff1c7;font:800 10px system-ui;white-space:nowrap}
    .roomEntryArrival{color:#f9f2e6;font:600 12px system-ui}
    @media (orientation:landscape) and (max-height:480px){.roomEntryIdentity{bottom:max(env(safe-area-inset-bottom),7%)}}
  `;
  document.head.append(styles);
  let current=null,timer=null;
  let queue=[];
  const recent=new Map();
  let entranceEnabled=true,effectsSoundOn=true,roomSoundOn=false,audioCtx=null;
  const visualKey='partygo.roomEntranceEffects';
  const isEnabled=()=>entranceEnabled;
  const sounds=new Map();
  const soundButtons=()=>document.querySelectorAll('[data-entry-sound]');
  // Previous versions only wrote 'off' when the listener explicitly chose it.
  try{effectsSoundOn=localStorage.getItem('partygo.entrySound')!=='off';entranceEnabled=localStorage.getItem(visualKey)!=='off';}catch{}
  const soundAllowed=()=>entranceEnabled&&effectsSoundOn&&roomSoundOn;
  function paintSound(){
    for(const button of soundButtons()){
      button.setAttribute('aria-pressed',String(effectsSoundOn));
      button.textContent=(soundAllowed()?'🔊':'🔇')+' Giriş sesi';
      button.title=!entranceEnabled?'Giriş efektleri kapalı':effectsSoundOn?(roomSoundOn?'Giriş sesini kapat':'Oda sesi açılınca giriş sesi çalar'):'Giriş sesini aç';
    }
  }
  function syncPlayingSound(){
    const clip=current?.node.querySelector('video');
    if(clip)playEffectSound(current.node,clip,current.tier);
  }
  function primeAudio(){
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio||!entranceEnabled||!effectsSoundOn||navigator.userActivation?.hasBeenActive===false)return;
    try{
      if(!audioCtx){
        audioCtx=new Audio();
        audioCtx.addEventListener('statechange',()=>{
          if(audioCtx.state==='running')syncPlayingSound();
          else stopEffectSound();
        });
      }
      if(audioCtx.state==='running')syncPlayingSound();
      else audioCtx.resume().then(syncPlayingSound,()=>{});
    }catch{}
  }
  function setRoomAudio(enabled){
    roomSoundOn=Boolean(enabled);
    paintSound();
    if(soundAllowed())syncPlayingSound();
    else stopEffectSound();
  }
  function stopEffectSound(){
    const source=current?.sound;
    if(!source)return;
    current.sound=null;
    try{source.stop();source.disconnect();}catch{}
  }
  function bufferFor(tier){
    if(!sounds.has(tier)){
      const request=fetch('/entry-audio/'+tier+'.mp3?v='+videoVersion).then(response=>{
        if(!response.ok)throw Error('Ses alınamadı');
        return response.arrayBuffer();
      }).then(bytes=>audioCtx.decodeAudioData(bytes))
        .catch(error=>{sounds.delete(tier);throw error;});
      sounds.set(tier,request);
    }
    return sounds.get(tier);
  }
  async function playEffectSound(card,clip,tier){
    if(!soundAllowed()||!audioCtx||audioCtx.state!=='running'||current?.sound)return;
    try{
      const buffer=await bufferFor(tier);
      if(!soundAllowed()||audioCtx.state!=='running'||current?.node!==card||current.sound||
        clip.paused||clip.ended||clip.seeking||clip.readyState<3||document.hidden)return;
      const offset=clip.currentTime;
      if(offset>=buffer.duration)return;
      const source=audioCtx.createBufferSource();
      source.buffer=buffer;
      source.connect(audioCtx.destination);
      current.sound=source;
      source.start(0,offset);
      source.onended=()=>{if(current?.sound===source)current.sound=null;source.disconnect();};
    }catch{}
  }
  function clearOtherEntrances(){
    const legacyVoice=document.getElementById('adminEntry');
    if(legacyVoice)legacyVoice.hidden=true;
    document.getElementById('giftLevelEntry')?.remove();
    for(const id of ['voiceCosmeticArrivals','liveCosmeticArrivals']){
      const node=document.getElementById(id);
      if(node)window.partygoCosmetics?.clearArrivals(node);
    }
  }
  function paintVisual(){
    for(const button of document.querySelectorAll('[data-entry-visual]')){
      button.setAttribute('aria-pressed',String(entranceEnabled));
      button.textContent='Giriş efektleri: '+(entranceEnabled?'Açık':'Kapalı');
    }
    for(const button of document.querySelectorAll('[data-entry-settings]')){
      button.dataset.entryOff=String(!entranceEnabled);
      button.title=entranceEnabled?'Efekt ayarları':'Efekt ayarları · Giriş efektleri kapalı';
    }
  }
  function setEntranceEnabled(enabled){
    entranceEnabled=Boolean(enabled);
    if(!entranceEnabled){clear();clearOtherEntrances();}
    paintVisual();
    paintSound();
  }
  function bindVisual(){
    const modal=document.getElementById('pgEntrySettings');
    if(!modal)return;
    paintVisual();
    let opener=null;
    for(const button of document.querySelectorAll('[data-entry-settings]')){
      if(typeof modal.showModal!=='function'){
        button.removeAttribute('aria-haspopup');
        button.removeAttribute('aria-controls');
        button.removeAttribute('aria-expanded');
        button.addEventListener('click',toggleVisual);
        continue;
      }
      button.addEventListener('click',()=>{
        if(modal.open)return;
        modal.showModal();
        opener=button;
        button.setAttribute('aria-expanded','true');
      });
    }
    modal.querySelector('[data-entry-settings-close]')?.addEventListener('click',()=>modal.close());
    modal.addEventListener('close',()=>{
      if(!opener)return;
      opener.setAttribute('aria-expanded','false');
      if(opener.isConnected)opener.focus();
      opener=null;
    });
    modal.querySelector('[data-entry-visual]')?.addEventListener('click',toggleVisual);
  }
  function toggleVisual(){
    setEntranceEnabled(!entranceEnabled);
    try{localStorage.setItem(visualKey,entranceEnabled?'on':'off');}catch{}
    if(soundAllowed())primeAudio();
  }
  window.addEventListener('storage',event=>{
    if(event.key===visualKey||event.key===null){
      try{setEntranceEnabled(localStorage.getItem(visualKey)!=='off');}catch{}
    }
    if(event.key==='partygo.entrySound'||event.key===null){
      try{effectsSoundOn=localStorage.getItem('partygo.entrySound')!=='off';setRoomAudio(roomSoundOn);}catch{}
    }
  });
  function bindSound(){
    paintSound();
    for(const button of soundButtons())button.addEventListener('click',()=>{
      effectsSoundOn=!effectsSoundOn;
      try{localStorage.setItem('partygo.entrySound',effectsSoundOn?'on':'off');}catch{}
      setRoomAudio(roomSoundOn);
      if(soundAllowed())primeAudio();
    });
  }
  const bindSettings=()=>{bindSound();bindVisual();};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bindSettings,{once:true});
  else bindSettings();
  // A shared room link can connect without a tap. Resume from the current video
  // position on the first real gesture (a click also covers keyboard activation).
  function unlockOnGesture(event){
    if(event.isTrusted&&soundAllowed()&&audioCtx?.state!=='running')primeAudio();
  }
  for(const type of ['pointerdown','pointerup','click']){
    document.addEventListener(type,unlockOnGesture,{capture:true,passive:true});
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)stopEffectSound();
    else if(soundAllowed()&&audioCtx)primeAudio();
  });

  function dismiss(){
    clearTimeout(timer);
    const node=current?.node;
    stopEffectSound();
    current=null;
    if(!node)return;
    const clip=node.querySelector('video');
    if(clip){clip.pause();clip.removeAttribute('src');clip.load();}
    node.remove();
  }
  function next(){
    dismiss();
    while(queue.length && Date.now()-queue[0].at>11000)queue.shift();
    if(document.hidden||!entranceEnabled)return;
    let event;
    while((event=queue.shift())&&event.validUntil<=Date.now()){}
    if(!event)return;
    const {tier,name,level,id}=event;
    const card=document.createElement('section');
    card.className='roomEntryFx video-pending';
    card.dataset.effect=tier;
    card.style.setProperty('--entry-accent',looks[tier]);
    card.setAttribute('role','status');
    const management=tier==='management'&&event.admin;
    if(management)card.classList.add('roomEntryFx--management');
    card.setAttribute('aria-label',management
      ? name+', seviye '+level+', Yönetim, giriş yaptı'
      : name+' katıldı, seviye '+level);
    const identity=document.createElement('div');
    identity.className='roomEntryIdentity';
    const avatar=document.createElement('span');
    avatar.className='roomEntryAvatar';
    avatar.setAttribute('aria-hidden','true');
    const placeholder=document.createElement('span');
    placeholder.textContent=Array.from(name)[0]?.toLocaleUpperCase('tr-TR')||'Ü';
    avatar.append(placeholder);
    if(id){
      const img=document.createElement('img');
      img.alt='';
      img.hidden=true;
      img.decoding='async';
      img.onload=()=>{img.hidden=false;placeholder.remove();};
      img.onerror=()=>img.remove();
      img.src='/profile/avatar?id='+encodeURIComponent(id);
      avatar.append(img);
    }
    const caption=document.createElement('span');
    caption.className='roomEntryCaption';
    const title=document.createElement('strong');
    title.className='roomEntryName';
    title.textContent=name;
    const badge=document.createElement('span');
    badge.className='roomEntryLevel';
    badge.textContent='LVL '+level;
    if(management){
      const line=document.createElement('span');
      line.className='roomEntryManagementTop';
      const role=document.createElement('span');
      role.className='roomEntryManagementRole';
      role.textContent='Yönetim';
      const arrival=document.createElement('span');
      arrival.className='roomEntryArrival';
      arrival.textContent='giriş yaptı';
      line.append(title,badge,role);
      caption.append(line,arrival);
    }else caption.append(title,badge);
    identity.append(avatar,caption);
    card.append(identity);
    current={node:card,tier,admin:management};
    document.body.append(card);
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reduced){timer=setTimeout(next,2200);return;}
    const clip=document.createElement('video');
    clip.muted=true;
    clip.defaultMuted=true;
    clip.playsInline=true;
    clip.disablePictureInPicture=true;
    clip.setAttribute('aria-hidden','true');
    const portrait=matchMedia('(orientation: portrait)').matches;
    clip.src='/entry-videos/'+tier+(portrait?'-portrait':'')+'.mp4?v='+videoVersion;
    let started=false;
    clip.addEventListener('playing',()=>{
      if(current?.node!==card)return;
      playEffectSound(card,clip,tier);
      if(started)return;
      started=true;
      card.classList.remove('video-pending');
      clearTimeout(timer);
      timer=setTimeout(next,11250); // hard stop only if playback cannot finish
    });
    for(const reason of ['waiting','pause','seeking'])clip.addEventListener(reason,()=>{if(current?.node===card)stopEffectSound();});
    clip.addEventListener('seeked',syncPlayingSound);
    clip.addEventListener('ended',()=>{if(current?.node===card)next();},{once:true});
    clip.addEventListener('error',()=>clip.remove(),{once:true});
    card.prepend(clip);
    timer=setTimeout(next,10000);
    clip.play().catch(()=>clip.remove());
    card.animate?.([{opacity:0},{opacity:1}],280);
  }
  function show(participant){
    if(!entranceEnabled)return true; // consume only room-entry visuals, not gifts or rocket
    if(!participant||document.hidden)return false;
    let metadata;
    try{metadata=JSON.parse(participant.metadata||'{}');}catch{return false;}
    if(!metadata||!Object.hasOwn(looks,metadata.entryEffect))return false;
    const tier=metadata.entryEffect;
    const admin=metadata.admin===true;
    if(tier==='management'&&!admin&&metadata.entryEffectGranted!==true)return false;
    const validUntil=admin?Infinity:Date.parse(metadata.entryEffectExpiresAt??'');
    if(!admin&&!(validUntil>Date.now()))return false;
    const key=metadata.member||participant.identity||participant.sid;
    if(!key||/^voice-monitor-|^monitor-/.test(String(participant.identity||'')))return false;
    const now=Date.now();
    if((recent.get(key)||0)>now-10000)return true;
    recent.set(key,now);
    if(recent.size>100)recent.delete(recent.keys().next().value);
    const rawId=metadata.member||participant.identity;
    const id=typeof rawId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(rawId)?rawId:null;
    const levelValue=Number(metadata.level??metadata.progress?.level);
    const level=Number.isInteger(levelValue)&&levelValue>=0?Math.min(180,levelValue):(admin?180:1);
    const name=String(metadata.username||participant.name||'Üye').trim().slice(0,64)||'Üye';
    const event={tier,id,name,level,at:now,admin,validUntil};
    if(tier==='management'&&admin&&!current?.admin){
      queue.unshift(event);
      next();
    }else{
      if(queue.length<3)queue.push(event);
      if(!current)next();
    }
    return true;
  }
  function clear(){queue=[];recent.clear();dismiss();}
  window.partygoEntryFx={show,clear,setRoomAudio,primeAudio,isEnabled};
})();
