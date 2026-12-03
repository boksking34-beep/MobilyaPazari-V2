(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  let tab = crypto.randomUUID();
  const roster = el('musicListeners'), emptyRoster = el('musicListenerEmpty'), count = el('musicListenerCount');
  const feed = el('musicChatFeed'), messages = el('musicMessages'), emptyChat = el('musicChatEmpty');
  const form = el('musicChatForm'), input = el('musicChatInput'), send = el('musicChatSend'), status = el('musicChatStatus');
  let timer, reading = false, sending = false, online = false, away = false, requested = false;
  let listenerSignature, messageSignature, lastMessage;
  const chatRows=new Map();
  const windowMs=300000;
  let serverAnchor, monotonicAnchor, scopeWindow, scopeJoin, windowTimer;
  const serverTime=()=>serverAnchor===undefined?null:serverAnchor+(performance.now()-monotonicAnchor);
  function clearChatHistory(){
    messageSignature=undefined;
    lastMessage=undefined;
    chatRows.clear();
    messages.replaceChildren();
    emptyChat.hidden=false;
    text(emptyChat,'Henüz mesaj yok. İlk selamı sen ver!');
    feed.scrollTop=0;
  }
  function clearExpiredChat(){
    clearTimeout(windowTimer);
    const time=serverTime();
    if(time===null)return;
    const expected=Math.floor(time/windowMs)*windowMs;
    if(scopeWindow===undefined||scopeWindow<expected){
      scopeWindow=expected;
      clearChatHistory();
    }
    if(!away&&!denied&&!document.hidden)
      windowTimer=setTimeout(()=>{clearExpiredChat();refresh();},Math.max(10,scopeWindow+windowMs-time+15));
  }
  function scoped(data,elapsed){
    if([data.serverNow,data.chatWindow].every(Number.isFinite)){
      const current=serverTime()??-Infinity;
      // A response arriving late must never rewind the browser's cutoff.
      if(data.chatWindow>=(scopeWindow??data.chatWindow)){
        serverAnchor=Math.max(current,data.serverNow+Math.min(elapsed/2,1500));
        monotonicAnchor=performance.now();
      }
      clearExpiredChat();
    }
    const valid=Number.isFinite(data.chatJoinedAt)&&Number.isFinite(data.chatWindow)&&data.chatWindow===scopeWindow;
    if(valid&&data.chatJoinedAt!==scopeJoin){
      scopeJoin=data.chatJoinedAt;
      clearChatHistory();
    }
    const cutoff=valid?Math.max(scopeWindow,scopeJoin):Infinity;
    return {...data,messages:Array.isArray(data.messages)?data.messages.filter(m=>Date.parse(m.at)>=cutoff):[],
      reactions:Array.isArray(data.reactions)?data.reactions.filter(m=>(typeof m.at==='number'?m.at:Date.parse(m.at))>=cutoff):[]};
  }
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const make = (tag, value, css) => {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    if (css) node.className = css;
    return node;
  };
  const label = member => (typeof member.name === 'string' && member.name) || 'Üye';
  const dialog=el('musicPerson'), profile=el('musicPersonProfile'), cardClose=el('musicPersonClose');
  let cardTrigger, staffRole=null, invisible=false, currentPerson=null, mutating=false, denied=false;
  const staffTools=el('musicStaffTools'), visibility=el('musicStaffVisibility');
  const moderation=el('musicPersonModeration'), personStatus=el('musicPersonStatus');
  const actions=[...moderation.querySelectorAll('button[data-action]')];
  const staffName=role=>role==='management'?'Yönetim':role==='moderator'?'ADMİN':'';
  function applyStaff(role,hidden){
    staffRole=staffName(role)?role:null;
    invisible=Boolean(staffRole&&hidden);
    staffTools.hidden=!staffRole;
    visibility.setAttribute('aria-pressed',String(invisible));
    text(visibility,invisible?'Görünür ol':'Gizlen');
    visibility.setAttribute('aria-label',invisible?'Görünmez modu kapat':'Görünmez modu aç');
    input.placeholder=invisible?'Görünmez mod · sadece izle':'Bir mesaj yaz…';
    if(!dialog.hidden)paintModeration();
  }
  function paintModeration(){
    const member=currentPerson;
    const defined=Boolean(staffRole && member && uuid.test(member.id) && member.id!==ownId && member.staff!=='management');
    const canBan=defined&&(staffRole==='management'||member.staff!=='moderator');
    moderation.hidden=!defined||(!canBan&&Boolean(member.staff));
    for(const button of actions){
      const mode=button.dataset.action;
      button.hidden=mode==='kick'?!defined||Boolean(member.staff):
        mode==='permanent-ban'?(!canBan||staffRole!=='management'):!canBan;
      button.disabled=mutating;
    }
  }
  let ownId;
  function accessDenied(error){
    if(denied)return;
    denied=true;
    online=false;
    clearTimeout(timer);
    clearTimeout(windowTimer);
    clearChatHistory();
    staffTools.hidden=true;
    closeCard();
    controls();
    document.dispatchEvent(new CustomEvent('partygo:music-roster',{detail:{self:ownId,online:false,hidden:invisible}}));
    window.dispatchEvent(new CustomEvent('partygo:music-room-denied',{detail:error.message}));
  }
  function terminal(error){return error.code===401||error.reason==='ROOM_REMOVED'||error.reason==='ACCOUNT_BANNED';}
  visibility.addEventListener('click',async()=>{
    if(!staffRole||visibility.disabled)return;
    visibility.disabled=true;
    try{
      const state=await post('visibility',{hidden:!invisible});
      applyStaff(staffRole,state.hidden);
      controls();
      if(invisible)text(status,'Görünmez mod açık.');
      else text(status,'Görünür mod açık.');
      refresh();
    }catch(error){if(terminal(error))accessDenied(error);else text(status,error.message);}
    finally{visibility.disabled=false;}
  });
  moderation.addEventListener('click',async event=>{
    const control=event.target.closest('button[data-action]');
    const member=currentPerson;
    if(!control||control.hidden||mutating||!member||dialog.hidden)return;
    const action=control.dataset.action, hours=Number(control.dataset.hours||0);
    const ask=action==='kick'?'Uyku Odası’ndan çıkarılsın mı?':
      action==='permanent-ban'?'PartyGo hesabı kalıcı olarak engellensin mi?':
      'PartyGo hesabı '+hours+' saat uzaklaştırılsın mı?';
    if(!confirm(label(member)+' · '+ask))return;
    mutating=true;paintModeration();text(personStatus,'');
    try{
      await post('moderate',{target:member.id,action,hours});
      if(currentPerson===member)closeCard(true);
      text(status,action==='kick'?'Üye odadan çıkarıldı.':'Hesaba uzaklaştırma uygulandı.');
      refresh();
    }catch(error){
      if(terminal(error))accessDenied(error);
      else if(currentPerson===member)text(personStatus,error.message);
    }finally{mutating=false;if(!dialog.hidden)paintModeration();}
  });
  function closeCard(restoreFocus=false){
    if(dialog.hidden)return;
    dialog.hidden=true;
    if(restoreFocus&&cardTrigger?.isConnected)cardTrigger.focus({preventScroll:true});
    cardTrigger=null;
    currentPerson=null;
  }
  function avatarFor(member, enlarged=false) {
    const name=label(member);
    const initial=Array.from(name.trim())[0] || '•';
    const avatar=make('span',initial.toLocaleUpperCase('tr'),'music-listener-avatar');
    avatar.setAttribute('aria-hidden','true');
    if (member.kind==='system') {
      avatar.classList.add('music-system-avatar');
      avatar.textContent='♫';
    } else if (uuid.test(member.id) && member.avatar==='/profile/avatar?id='+member.id) {
      const img=make('img');
      img.alt='';
      if(!enlarged)img.loading='lazy';
      img.addEventListener('error',()=>img.remove(),{once:true});
      img.src=member.avatar;
      avatar.append(img);
    }
    return avatar;
  }
  function openCard(member,trigger){
    text(el('musicPersonName'),label(member));
    const bot=member.kind==='system';
    const staff=staffName(member.staff);
    text(el('musicPersonLabel'),bot?'BOT · Sistem koltuğu':staff || (Number.isInteger(member.level)?'Seviye '+member.level:'Üye'));
    dialog.dataset.staff=staff?member.staff:'';
    dialog.dataset.member=member.id;
    el('musicPersonAvatar').replaceChildren(avatarFor(member,true));
    profile.hidden=bot||!uuid.test(member.id);
    if (!profile.hidden) profile.href='/#profil/'+encodeURIComponent(member.id);
    else profile.removeAttribute('href');
    cardTrigger=trigger;
    currentPerson=member;
    text(personStatus,'');
    dialog.hidden=false;
    paintModeration();
    cardClose.focus({preventScroll:true});
  }
  el('musicInfoOpen').addEventListener('click',()=>el('musicInfo').showModal());
  const info=el('musicInfo');
  info.addEventListener('click',event=>{
    if(event.target!==info)return;
    const r=info.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)info.close();
  });
  cardClose.addEventListener('click',()=>closeCard(true));
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!dialog.hidden&&!info.open){event.preventDefault();closeCard(true);}
  });
  document.addEventListener('pointerdown',event=>{
    if(!dialog.hidden&&!dialog.contains(event.target)&&!roster.contains(event.target))closeCard();
  });
  let lastWidth=0,fullHeight=0,keyboard=false;
  function fitViewport() {
    const viewport=window.visualViewport;
    const width=Math.round(viewport?.width||innerWidth);
    const height=Math.round(viewport?.height||innerHeight);
    if (viewport && Math.abs(viewport.scale-1)>.01)return;
    if (Math.abs(lastWidth-width)>35){lastWidth=width;fullHeight=height;keyboard=false;}
    const focused=document.activeElement===input;
    keyboard=(focused||keyboard)&&fullHeight-height>95;
    if(!focused&&!keyboard)fullHeight=height;
    const root=document.documentElement;
    root.style.setProperty('--music-viewport',height+'px');
    root.classList.toggle('music-keyboard',keyboard);
    root.classList.toggle('music-keyboard-tight',keyboard&&height<320);
    root.classList.toggle('music-keyboard-very-tight',keyboard&&height<260);
  }
  window.visualViewport?.addEventListener('resize',fitViewport);
  window.addEventListener('resize',fitViewport);
  input.addEventListener('focus',fitViewport);
  input.addEventListener('blur',fitViewport);
  fitViewport();
  const formatter = new Intl.DateTimeFormat('tr-TR', {hour:'2-digit',minute:'2-digit'});
  function chatRow(message, self, animate){
    const row=make('li'), content=make('div',null,'music-message-content');
    const header=make('span',null,'music-message-author');
    const name=make('strong',label(message),'music-message-name');
    const photo=avatarFor({id:message.authorId,name:message.name,avatar:message.avatar});
    photo.classList.add('music-message-avatar');
    const staff=staffName(message.staff);
    if(staff){
      row.dataset.staff=message.staff;
      const badge=make('span',message.staff==='management'?'♛ YÖNETİM':staff,'music-chat-badge');
      badge.dataset.staff=message.staff;
      if(message.staff==='management')name.append(document.createTextNode(' '),make('span','Lv. 180','music-chat-level'));
      name.append(document.createTextNode(' '),badge);
    }
    header.append(name);
    const date=new Date(message.at);
    if(Number.isFinite(date.getTime())){
      const time=make('time',formatter.format(date));
      time.dateTime=date.toISOString();
      header.append(time);
    }
    if(message.authorId===self)row.classList.add('is-me');
    const body=make('p',null,'music-message-text');
    const catalog=window.partyGoVideoReactions;
    if(message.kind==='video'&&catalog&&Object.hasOwn(catalog,message.text)){
      const asset='/reaction-media/'+message.text;
      const visual=make('span',null,'music-chat-reaction');
      visual.setAttribute('aria-hidden','true');
      const poster=make('img');
      poster.alt='';poster.src=asset+'.webp';poster.loading='lazy';
      visual.append(poster);
      if(animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        const video=make('video');
        video.src=asset+'.mp4';video.poster=asset+'.webp';video.preload='none';video.muted=true;
        video.playsInline=true;video.autoplay=true;video.disablePictureInPicture=true;
        visual.append(video);
        const finish=()=>{video.pause();video.removeAttribute('src');video.remove();};
        video.addEventListener('ended',finish,{once:true});
        video.addEventListener('error',finish,{once:true});
        setTimeout(finish,2550);
      }
      body.classList.add('is-reaction');
      body.append(visual,make('span',catalog[message.text].title));
    }else{
      if(message.kind==='emoji')body.classList.add('is-emoji');
      body.textContent=message.text;
    }
    content.append(header,body);
    row.append(photo,content);
    return row;
  }
  function render(data) {
    if (!uuid.test(data?.self) || !Array.isArray(data?.listeners) || !Array.isArray(data?.messages)) throw Error('Oda verileri alınamadı.');
    ownId=data.self;
    applyStaff(data.staff,data.hidden);
    const signature = JSON.stringify(data.listeners);
    if (signature !== listenerSignature) {
      listenerSignature = signature;
      if(!dialog.hidden){
        const active=data.listeners.find(member=>member.id===dialog.dataset.member);
        if(!active)closeCard();
        else if(currentPerson?.staff!==active.staff){
          currentPerson=active;
          paintModeration();
        }
      }
      count.hidden = false;
      const systems = data.listeners.filter(member => member.kind === 'system').length;
      text(count, String(data.listeners.length - systems) + ' üye' + (systems ? ' + ' + systems + ' bot' : ''));
      emptyRoster.hidden = data.listeners.length > 0;
      text(emptyRoster, 'Henüz dinleyici yok.');
      const fragment=document.createDocumentFragment();
      const focused=roster.contains(document.activeElement)?document.activeElement.dataset.member:null;
      const previousScroll=roster.scrollLeft;
      let restoreFocus;
      for(const member of data.listeners){
        const li=make('li'), button=make('button',null,'music-roster-button');
        const bot=member.kind==='system';
        button.type='button';
        button.dataset.member=member.id;
        button.dataset.staff=member.staff||'';
        button.setAttribute('aria-label',label(member)+(bot?' · Bot':'')+' · Kişi kartı');
        button.append(avatarFor(member));
        button.setAttribute('aria-haspopup','dialog');
        button.addEventListener('click',()=>openCard(member,button));
        if(!dialog.hidden&&member.id===dialog.dataset.member)cardTrigger=button;
        if(member.id===focused)restoreFocus=button;
        if(bot)li.classList.add('is-system');
        if(member.id===data.self)li.classList.add('is-me');
        li.append(button);
        fragment.append(li);
      }
      roster.replaceChildren(fragment);
      roster.scrollLeft=previousScroll;
      restoreFocus?.focus({preventScroll:true});
    }
    document.dispatchEvent(new CustomEvent('partygo:music-roster',{detail:{
      self:data.self,listeners:data.listeners,reactions:data.reactions||[],reactionOptions:data.reactionOptions,
      hidden:invisible,online:true,serverNow:data.serverNow
    }}));
    const chatSignature = JSON.stringify(data.messages);
    if (chatSignature === messageSignature) return;
    messageSignature = chatSignature;
    const newest = data.messages.at(-1);
    const follow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 56 ||
      (newest?.id !== lastMessage && newest?.authorId === data.self);
    lastMessage = newest?.id;
    emptyChat.hidden = Boolean(newest);
    text(emptyChat, 'Henüz mesaj yok. İlk selamı sen ver!');
    const activeIds=new Set(data.messages.map(message=>message.id));
    for(const [id,entry] of chatRows)if(!activeIds.has(id)){entry.row.remove();chatRows.delete(id);}
    const latestVideo=data.messages.filter(message=>message.kind==='video'&&data.serverNow-Date.parse(message.at)<3100).at(-1)?.id;
    for(const [index,message] of data.messages.entries()){
      const signature=JSON.stringify(message);
      let entry=chatRows.get(message.id);
      if(!entry||entry.signature!==signature){
        const row=chatRow(message,data.self,!entry&&message.id===latestVideo);
        if(entry)entry.row.replaceWith(row);
        entry={row,signature};
        chatRows.set(message.id,entry);
      }
      const next=messages.children[index]||null;
      if(next!==entry.row)messages.insertBefore(entry.row,next);
    }
    if (follow) feed.scrollTop = feed.scrollHeight;
  }
  async function post(action, data) {
    const response = await fetch('/api/music-room/'+action,{method:'POST',headers:{'Content-Type':'application/json'},
      credentials:'same-origin',cache:'no-store',body:JSON.stringify({tab,...data}),
      signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(6500):undefined});
    const result = await response.json();
    if (!response.ok) {
      const error = Error(result.error || 'Bağlantı kurulamadı.');
      error.code = response.status;
      error.reason=result.code;
      throw error;
    }
    return result;
  }
  window.partygoMusicSendReaction=async(kind,key)=>{
    if(denied||!online||invisible)throw Error('Tepki göndermek için odaya görünür olarak bağlan.');
    try{
      const result=await post('reaction',{kind,key});
      refresh();
      return result;
    }catch(error){
      if(terminal(error))accessDenied(error);
      throw error;
    }
  };
  function controls() {
    input.disabled = !online || invisible || denied;
    send.disabled = !online || sending || invisible || denied;
  }
  async function refresh() {
    if (denied || away || document.hidden) return;
    if (reading) { requested = true; return; }
    reading = true;
    clearTimeout(timer);
    const visit=tab, sentAt=performance.now();
    try {
      const state = await post('social');
      if(away||visit!==tab)return;
      render(scoped(state,performance.now()-sentAt));
      online = true;
    } catch (error) {
      online = false;
      document.dispatchEvent(new CustomEvent('partygo:music-roster',{detail:{self:ownId,online:false,hidden:invisible}}));
      if (!listenerSignature) text(emptyRoster,'Dinleyicilere bağlanılıyor…');
      if (!messageSignature) text(emptyChat,'Sohbete bağlanılıyor…');
      if(terminal(error))accessDenied(error);
    } finally {
      reading = false;
      controls();
      if (!denied && !away && !document.hidden) timer = setTimeout(refresh,requested?0:(online?1900:4000));
      requested = false;
    }
  }
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const value = input.value;
    if (!value.trim() || sending || !online || invisible || denied) return;
    sending = true;
    controls();
    text(status,'');
    try {
      await post('chat',{text:value});
      if (input.value === value) input.value = '';
      refresh();
    } catch(error) {
      text(status,error.message || 'Mesaj gönderilemedi.');
      if(terminal(error))accessDenied(error);
      else if(error.code===403)refresh();
    } finally {
      sending = false;
      controls();
    }
  });
  window.addEventListener('pagehide',()=>{
    away = true;
    clearTimeout(timer);
    clearTimeout(windowTimer);
    clearChatHistory();
    const departing=tab;
    tab=crypto.randomUUID();
    scopeJoin=undefined;
    navigator.sendBeacon?.('/api/music-room/leave',new Blob([JSON.stringify({tab:departing})],{type:'application/json'}));
  });
  window.addEventListener('pageshow',()=>{if(away){away=false;clearExpiredChat();refresh();}});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){clearTimeout(timer);clearTimeout(windowTimer);}
    else{clearExpiredChat();refresh();}
  });
  refresh();
})();
