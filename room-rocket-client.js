'use strict';
(() => {
  const byId=id=>document.getElementById(id);
  const roomPanel=byId('room'),widget=byId('roomRocketWidget'),dialog=byId('roomRocketDialog'),ribbon=byId('roomRocketRibbon');
  if(!ribbon)return;
  const roomPattern=/^voice-(?:feedback|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
  const publicCode=/^S-[0-9]{1,16}$/;
  const stages=[
    null,
    {points:'1000000', title:'1. patlama', reward:'İlk 20 kişiye 500 jeton', slots:20},
    {points:'3000000', title:'2. patlama', reward:'İlk 3 kişiye 1 saatlik oda giriş efekti', slots:3},
    {points:'5000000', title:'3. patlama', reward:'Patlama anında odada bulunan herkese Çantam’da rastgele 1 saatlik ses halkası', slots:null},
  ];
  const numbers=new Intl.NumberFormat('tr-TR');
  const seenFeed=new Map(), seenLocal=new Map(), pendingFeed=[], pendingCinema=[];
  let context=null, enteredAt=0,state=null,stateBusy=false,stateAgain=false,stateTimer=null,feedBusy=false;
  let showing=null,showTimer=null,cinemaBusy=false,renderKey='',claimBusy=false;
  const asMoney=value=>{
    try{const raw=String(value??'0');return /^\d{1,36}$/.test(raw)?BigInt(raw):0n;}
    catch{return 0n;}
  };
  const date=value=>{
    if(typeof value==='number')return value;
    return /^\d{10,16}$/.test(value||'')?Number(value):Date.parse(value);
  };
  const el=(tag,text,cls)=>{
    const n=document.createElement(tag);
    if(text)n.textContent=text;
    if(cls)n.className=cls;
    return n;
  };
  function rocketIcon(){
    const NS='http://www.w3.org/2000/svg', icon=document.createElementNS(NS,'svg');
    icon.setAttribute('viewBox','0 0 36 36');icon.setAttribute('aria-hidden','true');
    icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');
    icon.setAttribute('stroke-width','1.55');icon.setAttribute('stroke-linecap','round');
    icon.setAttribute('stroke-linejoin','round');
    const body=document.createElementNS(NS,'path');
    body.setAttribute('d','M13 22.5c1-6.8 5-13.5 14.9-16.3 0 9.2-4.5 16.2-11.2 19.5Zm-.5-3.2L8 20.8 6.4 24l6.5.1m5.2 2 .1 4.3 3.3-1.5 1-4.8M12.4 26.7 8.5 30.6m6.6-2.6-1.8 3');
    const windowDot=document.createElementNS(NS,'circle');
    windowDot.setAttribute('cx','22');windowDot.setAttribute('cy','14');windowDot.setAttribute('r','2.4');
    icon.append(body,windowDot);
    return icon;
  }
  function safeEvent(data,defaultRoom){
    const tier=Number(data?.tier);
    if(!Number.isInteger(tier)||tier<1||tier>3||typeof data.id!=='string'||!data.id||data.id.length>120)return null;
    const room=roomPattern.test(data.room||'')?data.room:roomPattern.test(data.roomCode||'')?data.roomCode:
      roomPattern.test(defaultRoom||'')?defaultRoom:null;
    const created=date(data.createdAt),expires=date(data.expiresAt);
    if(!room||!Number.isFinite(created)||!Number.isFinite(expires)||expires<=created)return null;
    return {
      id:data.id,tier,room,code:publicCode.test(data.roomCode||'')?data.roomCode:room,
      roomName:typeof data.roomName==='string'&&data.roomName.trim()?data.roomName.trim().slice(0,80):'Sesli oda',
      created,expires,
      remaining:data.remaining!=null&&Number.isInteger(Number(data.remaining))?Math.max(0,Math.min(1000,Number(data.remaining))):null,
      claimed:data.claimed===true,eligible:data.eligible===true,
      earnedEffect:data.earnedEffect,
    };
  }
  function remember(map,id){
    map.set(id,Date.now());
    for(const [key,at] of map)if(Date.now()-at>12*60000)map.delete(key);
    while(map.size>240)map.delete(map.keys().next().value);
  }
  function available(){
    return !document.hidden&&byId('minimizedRoom')?.hidden!==false;
  }
  function currentVoiceRoom(){
    if(!roomPanel||roomPanel.hidden||!document.body.classList.contains('in-room'))return null;
    if(typeof connection==='undefined'||!connection||connection.state!=='connected'||!roomPattern.test(connection.name||''))return null;
    return connection;
  }
  function syncRoom(){
    if(!widget)return;
    const room=currentVoiceRoom();
    const visibleRoom=room&&!room.invisible?room:null;
    const key=visibleRoom?visibleRoom.name+':'+(visibleRoom.localParticipant?.sid||visibleRoom.localParticipant?.identity||''):null;
    if(key===context?.key||(!key&&!context))return;
    if(context)window.partygoRocketCinema?.cancel?.();
    context=key?{key,room:visibleRoom.name}:null;
    enteredAt=Date.now();
    state=null;
    renderKey='';
    pendingCinema.length=0;
    widget.hidden=!context;
    if(!context&&dialog.open)dialog.close();
    if(showing?.room===room?.name){clearRibbon();nextRibbon();}
    if(context){
      paintWidget();
      refreshSoon();
    }
  }
  function clearRibbon(){
    clearTimeout(showTimer);showTimer=null;showing=null;
    ribbon.hidden=true;
    ribbon.replaceChildren();
  }
  function nextRibbon(){
    if(!available()||showing)return;
    while(pendingFeed.length){
      const event=pendingFeed.shift();
      const now=Date.now();
      if(now>=event.expires||now-event.created>60000||currentVoiceRoom()?.name===event.room)continue;
      showing=event;
      const route='/sesli-odalar?room='+encodeURIComponent(event.room);
      const link=el('a','', 'pgRocketRibbonLink');
      link.href=route;
      if(window.parent!==window&&location.pathname==='/sesli-oda-anasayfa')link.target='_top';
      link.setAttribute('aria-label',event.roomName+' · Oda Roketi '+stages[event.tier].title+' · '+stages[event.tier].reward+' · Odaya git');
      const art=el('span','', 'pgRocketRibbonArt');art.append(rocketIcon());
      const copy=el('span','', 'pgRocketRibbonCopy');
      copy.append(el('strong','Oda Roketi · '+stages[event.tier].title),
        el('small',event.roomName+' · '+stages[event.tier].reward));
      link.append(art,copy,el('span','Odaya git ›','pgRocketRibbonAction'));
      ribbon.dataset.tier=String(event.tier);
      ribbon.replaceChildren(link);
      ribbon.hidden=false;
      if(window.parent!==window&&location.pathname==='/sesli-oda-anasayfa')
        window.parent.postMessage({type:'partygo-public-rocket-shown',id:event.id},location.origin);
      const finish=()=>{
        if(showing===event&&document.activeElement===link&&Date.now()<event.expires){
          showTimer=setTimeout(finish,1200);
          return;
        }
        clearRibbon();nextRibbon();
      };
      showTimer=setTimeout(finish,Math.min(10700,Math.max(200,event.expires-now)));
      return;
    }
  }
  async function get(path,options){
    const response=await fetch('/api/room-rocket'+path,{cache:'no-store',signal:AbortSignal.timeout(6500),...options});
    const data=await response.json();
    if(!response.ok)throw Error(typeof data?.error==='string'?data.error:'Roket bilgisi alınamadı.');
    return data;
  }
  async function feed(){
    if(!available()||feedBusy)return;
    feedBusy=true;
    try{
      const data=await get('/feed');
      const events=(Array.isArray(data.events)?data.events:[]).map(event=>safeEvent(event)).filter(Boolean)
        .sort((a,b)=>a.created-b.created);
      for(const event of events){
        if(seenFeed.has(event.id)||event.expires<=Date.now()||event.created>Date.now()+15000||Date.now()-event.created>45000)continue;
        remember(seenFeed,event.id);
        if(currentVoiceRoom()?.name!==event.room)pendingFeed.push(event);
      }
      if(pendingFeed.length>6)pendingFeed.splice(0,pendingFeed.length-6);
      nextRibbon();
    }catch{}finally{feedBusy=false;}
  }
  async function animateNext(){
    if(cinemaBusy||!available()||!context||dialog?.open||!window.partygoRocketCinema?.play)return;
    cinemaBusy=true;
    try{
      while(pendingCinema.length&&context&&available()&&!dialog?.open){
        const event=pendingCinema.shift();
        if(context.room!==event.room||Date.now()-event.created>40000)continue;
        try{await window.partygoRocketCinema.play(event.tier);}catch{}
      }
    }finally{cinemaBusy=false;}
  }
  async function refreshRoom(){
    syncRoom();
    if(!context||!available())return;
    if(stateBusy){stateAgain=true;return;}
    stateBusy=true;
    const current=context;
    try{
      const result=await get('/'+encodeURIComponent(current.room));
      if(context!==current)return;
      const events=(Array.isArray(result.events)?result.events:[]).map(event=>safeEvent(event,current.room))
        .filter(event=>event&&event.room===current.room)
        .sort((a,b)=>a.created-b.created);
      state={...result,events};
      const now=Date.now();
      for(const event of events){
        if(seenLocal.has(event.id))continue;
        remember(seenLocal,event.id);
        // Rejoining a room or navigating from an active reward ribbon offers
        // its reward, but does not replay a blast that already happened.
        if(event.created>=enteredAt&&event.created<=now+15000&&now-event.created<=30000){
          pendingCinema.push(event);
        }
      }
      paintWidget();
      animateNext();
    }catch{}finally{
      stateBusy=false;
      if(stateAgain){stateAgain=false;refreshSoon();}
    }
  }
  function refreshSoon(){
    if(!widget||stateTimer)return;
    stateTimer=setTimeout(()=>{stateTimer=null;refreshRoom();},160);
  }
  function effectTitle(raw){
    if(typeof raw==='string')return raw.slice(0,90);
    if(raw&&typeof raw.effectName==='string')return raw.effectName.slice(0,90);
    if(raw&&typeof raw.name==='string')return raw.name.slice(0,90);
    return '';
  }
  function currentEvents(){
    const now=Date.now();
    return (state?.events||[]).filter(event=>event.expires>now||event.tier===3&&event.earnedEffect).slice(-3).reverse();
  }
  const icon=widget?.querySelector('.pgRoomRocketMark');
  if(icon)icon.append(rocketIcon());
  function paintWidget(){
    if(!widget||!context)return;
    const currentTier=Math.min(3,Math.max(0,Math.floor(Number(state?.tier)||0)));
    const next=Number(state?.nextTier)||Math.min(3,currentTier+1);
    const points=asMoney(state?.points);
    const threshold=asMoney(state?.threshold??stages[next]?.points);
    const supplied=state?.percent==null?NaN:Number(state.percent);
    const percent=currentTier===3?100:Math.min(100,Math.max(0,
      Math.floor(Number.isFinite(supplied)?supplied:threshold?Number(points*100n/threshold):0)));
    const events=currentEvents();
    const claimable=events.filter(event=>event.tier<3&&event.expires>Date.now()&&event.eligible&&!event.claimed&&event.remaining>0);
    const recent=claimable[0]||events[0];
    widget.dataset.tier=String(recent?.tier||next);
    const progress=byId('roomRocketProgress');
    progress.value=percent;
    byId('roomRocketPercent').textContent='%'+percent;
    byId('roomRocketStatus').textContent=recent?.tier<3&&recent.remaining!==null ?
      recent.remaining+' / '+stages[recent.tier].slots+' yer' : recent?.earnedEffect?'Ses halkası verildi':currentTier===3?'Tamamlandı':next+'. patlamaya';
    byId('roomRocketOpen').setAttribute('aria-label','Oda Roketi · yüzde '+percent+' · '+byId('roomRocketStatus').textContent);
    byId('roomRocketPointText').textContent=currentTier===3?
      numbers.format(points)+' puan · 3 patlama tamamlandı':
      numbers.format(points)+' / '+numbers.format(threshold)+' roket puanı';
    byId('roomRocketOpen').classList.toggle('hasClaim',claimable.length>0);
    const key=JSON.stringify(events.map(event=>[event.id,event.remaining,event.claimed,event.eligible,event.earnedEffect]))+':'+claimBusy;
    if(renderKey===key)return;
    renderKey=key;
    const list=byId('roomRocketClaims');
    const focused=document.activeElement?.dataset.rocketEvent;
    const cards=events.map(event=>{
      const row=el('li','', 'pgRocketClaim');
      row.dataset.tier=String(event.tier);
      const title=el('strong',stages[event.tier].title);
      const description=el('span',stages[event.tier].reward);
      row.append(title,description);
      if(event.tier===3){
        const won=effectTitle(event.earnedEffect);
        row.append(el('small',won?'Çantam’a eklendi: '+won:
          event.eligible||event.claimed?'Ödülün Çantam’a otomatik eklendi.':'Ödül patlama anında odada bulunan üyelere otomatik verildi.'));
      }else{
        const timeLabel=event.expires>Date.now()?
          new Intl.DateTimeFormat('tr-TR',{timeStyle:'short'}).format(event.expires)+'’a kadar':'Süre doldu';
        row.append(el('small',(event.remaining??0)+' / '+stages[event.tier].slots+' yer kaldı · '+timeLabel));
        if(event.claimed)row.append(el('small','Ödülü aldın.'));
        else if(event.expires<=Date.now())row.append(el('small','Ödül süresi doldu.'));
        else if(event.remaining===0)row.append(el('small','Kontenjan doldu.'));
        else if(!event.eligible)row.append(el('small','Bu ödülü almaya uygun değilsin.'));
        else if(event.remaining>0){
          const button=el('button',event.tier===1?'500 jetonu al':'Giriş efektini al');
          button.type='button';button.disabled=claimBusy;button.dataset.rocketEvent=event.id;
          button.addEventListener('click',()=>claim(event));
          row.append(button);
        }
      }
      return row;
    });
    if(!cards.length)cards.push(el('li','Şu anda alınabilecek bir roket ödülü yok.','pgRocketClaimEmpty'));
    list.replaceChildren(...cards);
    if(focused)[...list.querySelectorAll('[data-rocket-event]')].find(p=>p.dataset.rocketEvent===focused&&!p.disabled)?.focus();
  }
  async function claim(event){
    if(!context||claimBusy||event.tier===3||event.claimed||!event.eligible||!(event.remaining>0)||Date.now()>=event.expires)return;
    const current=context;
    claimBusy=true;
    const feedback=byId('roomRocketFeedback');
    feedback.textContent='Ödül alınıyor…';
    paintWidget();
    let claimed=false;
    try{
      const result=await get('/'+encodeURIComponent(current.room)+'/claim',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({eventId:event.id})});
      if(context!==current)return;
      const row=state?.events?.find(item=>item.id===event.id);
      if(row){row.claimed=true;row.remaining=Math.max(0,row.remaining-1);}
      claimed=true;
      const title=effectTitle(result.effectName)||'Oda giriş efekti';
      feedback.textContent=Number(result.tier)===1?
        numbers.format(asMoney(result.coins))+' jeton bakiyene eklendi.':title+' 1 saatliğine Çantam’a eklendi.';
    }catch(error){
      if(context===current)feedback.textContent=error.message||'Ödül alınamadı.';
    }finally{
      claimBusy=false;
      if(context===current){
        paintWidget();
        if(claimed)feedback.focus();
        refreshSoon();
      }
    }
  }
  if(widget){
    byId('roomRocketOpen').addEventListener('click',()=>{
      if(!context||dialog.open)return;
      byId('roomRocketFeedback').textContent='';
      paintWidget();dialog.showModal();refreshSoon();
    });
    dialog.addEventListener('close',animateNext);
    dialog.addEventListener('click',event=>{
      if(event.target!==dialog)return;
      const b=dialog.getBoundingClientRect();
      if(event.clientX<b.left||event.clientX>b.right||event.clientY<b.top||event.clientY>b.bottom)dialog.close();
    });
    const observer=new MutationObserver(()=>{syncRoom();refreshSoon();});
    observer.observe(roomPanel,{attributes:true,attributeFilter:['hidden']});
    observer.observe(document.body,{attributes:true,attributeFilter:['class']});
    const minimized=byId('minimizedRoom');
    if(minimized){
      new MutationObserver(()=>{
        if(!minimized.hidden){clearRibbon();pendingFeed.length=0;}
        syncRoom();feed();
      }).observe(minimized,{attributes:true,attributeFilter:['hidden']});
      addEventListener('message',event=>{
        if(event.origin!==location.origin||event.source!==byId('minimizedHome')?.contentWindow||
          event.data?.type!=='partygo-public-rocket-shown'||typeof event.data.id!=='string'||
          !event.data.id||event.data.id.length>120)return;
        remember(seenFeed,event.data.id);
        for(let i=pendingFeed.length-1;i>=0;i--)if(pendingFeed[i].id===event.data.id)pendingFeed.splice(i,1);
        if(showing?.id===event.data.id){clearRibbon();nextRibbon();}
      });
    }
    syncRoom();
    setInterval(refreshRoom,3000);
  }
  window.partygoRocketUI={refresh:refreshSoon};
  feed();
  setInterval(feed,3500);
  document.addEventListener('visibilitychange',()=>{
    if(available()){nextRibbon();syncRoom();refreshSoon();feed();}
  });
})();
