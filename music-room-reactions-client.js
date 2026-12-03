'use strict';
(() => {
  const form=document.getElementById('musicChatForm'),roster=document.getElementById('musicListeners');
  if(!form||!roster||document.getElementById('musicReactions'))return;
  const baseEmoji=['❤️','👏','🔥','😂','😍','🎉','👍','🙌','🤪','🐒','🐥','🐸','🦆','🤡','🥸','😜'];
  const validEmoji=value=>typeof value==='string'&&value.length<=16&&
    /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D]*$/u.test(value);
  let emoji=baseEmoji;
  const catalog=window.partyGoVideoReactions||{};
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const seen=new Set(),active=new Map(),pending=new Map();
  const fresh=3300;
  let member=null,online=false,hidden=true,sending=false,mode='emoji',clock=0;
  let eligible=new Set();
  const now=()=>Date.now()+clock;
  const el=(tag,css,text)=>{
    const node=document.createElement(tag);
    if(css)node.className=css;
    if(text)node.textContent=text;
    return node;
  };
  const button=(css,label)=>{
    const node=el('button',css,label);
    node.type='button';
    return node;
  };
  const toggle=button('music-reactions-toggle','😊');
  toggle.hidden=true;
  toggle.setAttribute('aria-label','Tepkiler');
  toggle.title='Tepkiler';
  toggle.setAttribute('aria-expanded','false');
  toggle.setAttribute('aria-controls','musicReactions');
  const input=form.querySelector('input');
  if(input)input.before(toggle);else form.prepend(toggle);
  const panel=el('section','music-reactions-panel');
  panel.id='musicReactions';panel.hidden=true;panel.setAttribute('aria-label','Oda tepkileri');
  const tabs=el('div','music-reactions-tabs');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Tepki türü');
  const emojiTab=button('music-reactions-tab','Emoji'),videoTab=button('music-reactions-tab','Video tepki');
  const close=button('music-reactions-close','×');close.setAttribute('aria-label','Tepkileri kapat');
  tabs.append(emojiTab,videoTab,close);
  videoTab.hidden=!Object.keys(catalog).length;
  const grid=el('div','music-reactions-grid');
  const notice=el('p','music-reactions-notice');notice.setAttribute('role','status');
  const resultNotice=el('span','music-reactions-sr');
  resultNotice.setAttribute('role','status');
  panel.append(tabs,grid,notice);form.after(panel,resultNotice);

  function enabled(){return online&&!hidden&&Boolean(member)&&typeof window.partygoMusicSendReaction==='function';}
  function opened(value,returnFocus=false){
    panel.hidden=!value;
    toggle.setAttribute('aria-expanded',String(value));
    if(!value&&returnFocus&&!toggle.hidden)toggle.focus({preventScroll:true});
  }
  function syncButtons(){
    const disabled=sending||!enabled();
    toggle.hidden=!enabled();
    if(!enabled())opened(false);
    for(const choice of grid.querySelectorAll('button'))choice.disabled=disabled;
  }
  function chooseTab(next){
    mode=next;grid.replaceChildren();
    grid.dataset.mode=next;
    emojiTab.setAttribute('aria-pressed',String(next==='emoji'));
    videoTab.setAttribute('aria-pressed',String(next==='video'));
    notice.textContent='Tepkin profil resminde ve sohbette görünür.';
    for(const key of next==='emoji'?emoji:Object.keys(catalog)){
      const choice=button('music-reaction-choice',next==='emoji'?key:'');
      choice.setAttribute('aria-label',next==='emoji'?key:catalog[key].title+' · '+catalog[key].emotion);
      if(next==='video'){
        const thumb=el('span','music-reaction-thumb','🎬');
        const image=el('img');image.alt='';image.loading='lazy';image.decoding='async';
        image.src='/reaction-media/'+key+'.webp';
        image.addEventListener('error',()=>image.remove(),{once:true});
        thumb.append(image);
        choice.append(thumb,el('span','music-reaction-title',catalog[key].title));
      }
      choice.addEventListener('click',()=>send(next,key,choice));
      grid.append(choice);
    }
    syncButtons();
  }
  async function send(kind,key,choice){
    if(!enabled()||sending)return;
    const actor=member;
    sending=true;syncButtons();notice.textContent='Gönderiliyor…';
    try{
      const result=await window.partygoMusicSendReaction(kind,key);
      if(member!==actor)return;
      if(result?.reaction)enqueue(result.reaction);
      if(Array.isArray(result?.reactions))for(const item of result.reactions)enqueue(item);
      flush();
      resultNotice.textContent='Tepki gönderildi.';
      opened(false,true);
    }catch(error){
      if(member===actor){
        notice.textContent=error?.message||'Tepki gönderilemedi. Tekrar dene.';
        choice.focus({preventScroll:true});
      }
    }finally{sending=false;syncButtons();}
  }
  chooseTab(mode);
  toggle.addEventListener('click',()=>{
    if(!enabled())return;
    if(panel.hidden)chooseTab(mode);
    const show=panel.hidden;
    opened(show,!show);
    if(show)(mode==='emoji'?emojiTab:videoTab).focus({preventScroll:true});
  });
  emojiTab.addEventListener('click',()=>chooseTab('emoji'));
  videoTab.addEventListener('click',()=>chooseTab('video'));
  close.addEventListener('click',()=>opened(false,true));
  function escape(event){if(event.key==='Escape'&&!panel.hidden){event.preventDefault();opened(false,true);}}
  panel.addEventListener('keydown',escape);
  toggle.addEventListener('keydown',escape);

  function stop(effect){
    clearTimeout(effect.timer);
    if(effect.video){effect.video.pause();effect.video.removeAttribute('src');effect.video.load();}
    effect.layer.remove();
    if(active.get(effect.userId)===effect)active.delete(effect.userId);
  }
  function clear(){
    pending.clear();
    for(const effect of active.values())stop(effect);
  }
  function avatar(userId){
    if(!eligible.has(userId))return null;
    const node=roster.querySelector('[data-member="'+userId+'"] .music-listener-avatar');
    return node&&!node.closest('[hidden]')?node:null;
  }
  function enqueue(value){
    const at=typeof value?.at==='number'?value.at:Date.parse(value?.at);
    if(!value||typeof value.id!=='string'||!value.id||value.id.length>120||seen.has(value.id)||
      typeof value.userId!=='string'||!uuid.test(value.userId)||!Number.isFinite(at)||at<now()-fresh||at>now()+1700||
      !(value.kind==='emoji'&&validEmoji(value.key)||value.kind==='video'&&Object.hasOwn(catalog,value.key)))return;
    pending.set(value.id,{...value,userId:value.userId.toLowerCase(),at});
    while(pending.size>60)pending.delete(pending.keys().next().value);
  }
  function play(item,face){
    const previous=active.get(item.userId);
    if(previous&&previous.at>item.at)return;
    if(previous)stop(previous);
    if(active.size>=6)stop(active.values().next().value);
    const layer=el('span','music-reaction-layer');
    layer.setAttribute('aria-hidden','true');
    layer.dataset.kind=item.kind;
    const effect={...item,layer,video:null,timer:null};
    face.append(layer);
    active.set(item.userId,effect);
    effect.timer=setTimeout(()=>stop(effect),item.kind==='video'?2650:1800);
    if(item.kind==='emoji'){layer.textContent=item.key;return;}
    const poster=el('img','music-reaction-poster');
    poster.alt='';poster.src='/reaction-media/'+item.key+'.webp';
    poster.addEventListener('error',()=>poster.remove(),{once:true});
    layer.append(el('span','music-reaction-fallback','🎬'),poster);
    if(motion.matches)return;
    const video=el('video','music-reaction-video');
    effect.video=video;
    video.defaultMuted=video.muted=true;video.playsInline=true;video.preload='auto';
    video.disablePictureInPicture=true;video.disableRemotePlayback=true;
    video.setAttribute('muted','');video.setAttribute('playsinline','');
    video.addEventListener('volumechange',()=>{if(!video.muted)video.muted=true;});
    video.addEventListener('playing',()=>{layer.dataset.playing='true';});
    for(const name of ['pause','waiting','stalled','error'])video.addEventListener(name,()=>{delete layer.dataset.playing;});
    video.addEventListener('ended',()=>stop(effect),{once:true});
    video.src='/reaction-media/'+item.key+'.mp4';
    layer.append(video);
    video.play().catch(()=>{delete layer.dataset.playing;});
  }
  function flush(){
    if(!online||!member||document.hidden)return;
    for(const effect of active.values()){
      const face=avatar(effect.userId);
      if(!face){if(!eligible.has(effect.userId))stop(effect);}
      else if(!face.contains(effect.layer))face.append(effect.layer);
    }
    for(const item of [...pending.values()].sort((a,b)=>a.at-b.at)){
      if(now()-item.at>fresh){pending.delete(item.id);continue;}
      const face=avatar(item.userId);
      if(!face)continue;
      pending.delete(item.id);
      seen.add(item.id);
      while(seen.size>140)seen.delete(seen.values().next().value);
      play(item,face);
    }
  }
  document.addEventListener('partygo:music-roster',event=>{
    const data=event.detail||{};
    const next=typeof data.self==='string'&&uuid.test(data.self)?data.self.toLowerCase():null;
    if(member!==next){clear();seen.clear();clock=0;}
    member=next;online=data.online===true;hidden=data.hidden===true;
    const serverNow=typeof data.serverNow==='number'?data.serverNow:Date.parse(data.serverNow);
    if(Number.isFinite(serverNow))clock=serverNow-Date.now();
    const supplied=Array.isArray(data.reactionOptions)?[...new Set(data.reactionOptions.slice(0,80).filter(validEmoji))]:[];
    const choices=supplied.length?supplied:baseEmoji;
    const changed=emoji.length!==choices.length||emoji.some((key,index)=>key!==choices[index]);
    emoji=choices;
    if(changed&&mode==='emoji'&&!panel.hidden)chooseTab('emoji');
    eligible=new Set((Array.isArray(data.listeners)?data.listeners:[]).filter(person=>
      person?.kind!=='system'&&person?.hidden!==true&&typeof person?.id==='string'&&uuid.test(person.id)).map(p=>p.id.toLowerCase()));
    syncButtons();
    if(!online||!member||document.hidden){clear();return;}
    if(Array.isArray(data.reactions))for(const item of data.reactions.slice(-70))enqueue(item);
    flush();
  });
  new MutationObserver(()=>{if(pending.size||active.size)flush();}).observe(roster,{childList:true,subtree:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();else flush();});
  motion.addEventListener?.('change',()=>{for(const effect of active.values())stop(effect);});
})();
