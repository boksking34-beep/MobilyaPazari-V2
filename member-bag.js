'use strict';
(() => {
  const $=id=>document.getElementById(id);
  const tabs=$('bag-tabs'), cards=$('bag-items'), summary=$('bag-section'), dialog=$('bag-preview'), video=$('bag-video');
  const labels={frame:'Avatar çerçevesi',voice:'Konuşma halkası',name:'İsim efekti',entry:'Odaya giriş videosu'};
  const sources={purchase:'Mağaza',management:'Yönetim',rocket:'Roket ödülü',paid:'Jeton alım ödülü',staff:'Rol efekti',reward:'Ödül'};
  const categoryTitles={all:'Çantandaki efektler',entry:'Giriş efektlerin',frame:'Avatar çerçevelerin',voice:'Konuşma halkaların',name:'İsim efektlerin'};
  const knownCosmetics=new Set(['frame-violet','frame-royal','frame-ember','voice-stardust','voice-aurora','name-dusk','name-emerald','name-solar',
    'frame-imperial','voice-imperial','frame-admin-neon','voice-admin-neon']);
  const knownTiers=new Set(['spotlight','gold','aurora','eclipse','management']);
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const dateFormat=new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',dateStyle:'medium',timeStyle:'short'});
  let inventory=[], locked=new Set(), category='all', busy=false, loaded=false, offset=0, clockReaders=[], previewTrigger=null;
  const now=()=>Date.now()+offset;

  function el(tag, text='', css=''){
    const element=document.createElement(tag);
    if(text)element.textContent=text;
    if(css)element.className=css;
    return element;
  }
  function status(message,error=false){
    const notice=$('bag-status');
    notice.textContent=message;
    notice.dataset.error=String(error);
  }
  function hideAccess(){
    $('bag-access').hidden=$('bag-retry').hidden=$('bag-login').hidden=true;
  }
  function showAccess(kind){
    hideAccess();
    $('bag-access').hidden=false;
    $(kind==='auth'?'bag-login':'bag-retry').hidden=false;
  }
  function setProfile(id){
    if(typeof id!=='string'||!uuid.test(id))return false;
    const back=$('bag-back');
    back.href='/#profil/'+encodeURIComponent(id);
    back.textContent='‹ Profilime dön';
    back.removeAttribute('aria-label');
    return true;
  }
  async function bagApi(change){
    const aborter=new AbortController(), timeout=setTimeout(()=>aborter.abort(),10000);
    try{
      const options={cache:'no-store',credentials:'same-origin',signal:aborter.signal};
      if(change)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)});
      const response=await fetch('/api/member-bag',options);
      const payload=await response.json().catch(()=>null);
      if(!response.ok||!Array.isArray(payload?.items)){
        throw Object.assign(new Error(payload?.error||'Çanta bilgileri doğrulanamadı.'),{status:response.status});
      }
      return payload;
    }catch(error){
      if(aborter.signal.aborted)throw new Error('İşlem doğrulanamadı. İnternet bağlantını kontrol edip yeniden dene.');
      throw error;
    }finally{clearTimeout(timeout);}
  }
  function setState(state){
    const serverNow=typeof state.now==='number'?state.now:Date.parse(state.now);
    if(Number.isFinite(serverNow))offset=serverNow-Date.now();
    const seen=new Set();
    inventory=state.items.flatMap(item=>{
      if(!item||!Object.hasOwn(labels,item.category)||typeof item.id!=='string'||!item.id||item.id.length>120)return [];
      const key=item.category+'|'+item.id;
      if(seen.has(key))return [];
      seen.add(key);
      const end=item.expiresAt===null?null:Date.parse(item.expiresAt);
      if(end!==null&&!Number.isFinite(end))return [];
      return [{...item,key,end,name:typeof item.name==='string'&&item.name.trim()?item.name:labels[item.category]}];
    });
    locked=new Set((Array.isArray(state.lockedCategories)?state.lockedCategories:[]).filter(x=>Object.hasOwn(labels,x)));
    if(!setProfile(state.profileId||state.userId||state.memberId)&&!loaded)fetch('/auth/me',{cache:'no-store',credentials:'same-origin'})
      .then(r=>r.ok?r.json():null).then(data=>setProfile(data?.user?.id)).catch(()=>{});
    loaded=true;
  }
  function secondsLabel(seconds){
    const day=Math.floor(seconds/86400),hour=Math.floor(seconds/3600)%24,minute=Math.floor(seconds/60)%60;
    if(day)return day+' gün '+hour+' sa. kaldı';
    if(hour)return hour+' sa. '+minute+' dk. kaldı';
    if(minute)return minute+' dk. '+seconds%60+' sn. kaldı';
    return seconds+' sn. kaldı';
  }
  const active=item=>item.equipped===true&&(item.end===null||item.end>now());
  const expired=item=>item.end!==null&&item.end<=now();
  function timer(item){
    const wrap=el('p','','bag-timing'), relative=el('strong'), cutoff=el('small');
    wrap.append(relative,cutoff);
    const end=item.end;
    if(end===null){
      relative.textContent='Süresiz';
      cutoff.hidden=true;
      return wrap;
    }
    const date=el('time','Bitiş: '+dateFormat.format(end)+' (TSİ)');
    date.dateTime=new Date(end).toISOString();
    cutoff.append(date);
    const update=()=>{relative.textContent=expired(item)?'Süresi doldu':secondsLabel(Math.max(1,Math.ceil((end-now())/1000)));};
    update();
    if(!expired(item))clockReaders.push({end,update});
    return wrap;
  }
  function tierFor(item){
    if(item.category!=='entry')return null;
    const tier=typeof item.tier==='string'?item.tier:item.id.replace(/^entry[:-]/,'');
    return knownTiers.has(tier)?tier:null;
  }
  function art(item){
    const cover=el('div','','bag-art bag-art-'+item.category);
    cover.setAttribute('aria-hidden','true');
    if(item.category==='entry'){
      cover.dataset.tone=tierFor(item)||'';
      const ns='http://www.w3.org/2000/svg';
      const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
      svg.setAttribute('width','42');svg.setAttribute('height','42');svg.setAttribute('viewBox','0 0 40 40');
      path.setAttribute('d','M13 10.8c0-1.6 1.8-2.5 3.1-1.7l14.1 9.2c1.1.7 1.1 2.7 0 3.4l-14.1 9.2c-1.3.8-3.1-.1-3.1-1.7z M20 2.5a17.5 17.5 0 1 0 0 35 17.5 17.5 0 0 0 0-35z');
      path.setAttribute('fillRule','evenodd');path.setAttribute('fill','currentColor');svg.append(path);cover.append(svg);
    }else{
      const cosmetic=knownCosmetics.has(item.id)?' pg-'+item.id:'';
      if(item.category==='name')cover.append(el('strong',item.name,'bag-themed-text pg-cosmetic-name'+cosmetic));
      else{
        const avatar=el('span','','bag-thumb');
        const image=el('img');image.src='/icon-192.png';image.alt='';image.loading='lazy';
        avatar.append(image);
        if(cosmetic)avatar.append(el('span','','pg-cosmetic-'+item.category+cosmetic));
        cover.append(avatar);
      }
    }
    return cover;
  }
  function preview(item,tier,trigger){
    if(!tier||typeof dialog.showModal!=='function')return;
    previewTrigger=trigger;
    $('bag-preview-title').textContent=item.name;
    video.src='/entry-videos/'+tier+'-portrait.mp4';
    dialog.showModal();
  }
  dialog.addEventListener('close',()=>{
    video.pause();video.removeAttribute('src');video.load();
    if(previewTrigger?.isConnected)previewTrigger.focus({preventScroll:true});
    previewTrigger=null;
  });
  function paint(focusItem=''){
    if(!loaded)return;
    cards.hidden=tabs.hidden=summary.hidden=false;
    $('bag-section-title').textContent=categoryTitles[category];
    [...tabs.querySelectorAll('button')].forEach(button=>{
      button.setAttribute('aria-pressed',String(button.dataset.category===category));
      button.disabled=busy;
    });
    const displayed=inventory.filter(item=>category==='all'||item.category===category)
      .sort((a,b)=>Number(expired(a))-Number(expired(b))||Number(active(b))-Number(active(a)));
    const restrictions=new Set(locked);
    for(const item of inventory)if(active(item)&&item.protected===true)restrictions.add(item.category);
    $('bag-count').textContent=displayed.length+' efekt';
    clockReaders=[];
    cards.replaceChildren();
    let focusTarget=null;
    for(const item of displayed){
      const equipped=active(item),ended=expired(item),isProtected=item.protected===true;
      const card=el('article','','bag-card'+(equipped?' is-active':'')+(ended?' is-expired':''));
      const body=el('div','','bag-card-body'),chips=el('div','','bag-card-meta');
      chips.append(el('span',labels[item.category],'bag-chip'));
      if(equipped)chips.append(el('span','Kullanımda','bag-chip is-equipped'));
      if(isProtected)chips.append(el('span','Role özel','bag-chip is-protected'));
      if(Object.hasOwn(sources,item.source))chips.append(el('span',sources[item.source],'bag-chip'));
      const heading=el('h3',item.name,'bag-card-title');heading.tabIndex=-1;
      body.append(chips,heading,timer(item));
      const actions=el('div','','bag-actions');
      if(!ended&&(isProtected||restrictions.has(item.category))){
        body.append(el('p',isProtected?'Bu efekt rolün için sabit.':'Bu kategoride rolüne özel efekt kullanılıyor.','bag-lock-note'));
      }else if(!ended){
        const change=el('button',equipped?'Çıkar':'Kullan',equipped?'bag-remove':'bag-equip');
        change.type='button';change.disabled=busy;
        change.setAttribute('aria-label',item.name+(equipped?' efektini çıkar':' efektini kullan'));
        change.addEventListener('click',()=>update(item,equipped?null:item.id));
        actions.append(change);
      }
      if(dialog.showModal&&tierFor(item)){
        const start=el('button','Ön izleme');
        start.type='button';start.disabled=busy;
        start.setAttribute('aria-label',item.name+' ön izlemesi');
        start.addEventListener('click',()=>preview(item,tierFor(item),start));
        actions.append(start);
      }
      if(actions.children.length)body.append(actions);
      card.append(art(item),body);cards.append(card);
      if(item.key===focusItem)focusTarget=actions.querySelector('button:not(:disabled)')||heading;
    }
    if(!displayed.length){
      const empty=el('div','','bag-empty');
      empty.append(el('h3',category==='all'?'Çantan henüz boş':'Bu kategoride henüz efekt yok'));
      empty.append(el('p','Mağazadan aldığın efektleri ve kazandığın ödülleri burada göreceksin.'));
      const link=el('a','Efekt Mağazasını aç');link.href='/magaza';
      empty.append(link);cards.append(empty);
    }
    focusTarget?.focus({preventScroll:true});
  }
  function showError(error){
    if(error.status===401||error.status===403){
      loaded=false;inventory=[];clockReaders=[];cards.replaceChildren();
      const back=$('bag-back');back.href='/';back.textContent='‹ PartyGo';back.setAttribute('aria-label','PartyGo ana sayfa');
      tabs.hidden=summary.hidden=cards.hidden=true;
      showAccess('auth');
      status('Çantanı görmek için PartyGo hesabınla giriş yap.',true);
    }else{
      showAccess('retry');
      status(error.message||'Bir hata oldu. Lütfen yeniden dene.',true);
    }
  }
  async function load(){
    if(busy)return;
    busy=true;hideAccess();status('Çantan yükleniyor…');
    try{setState(await bagApi());status('');}
    catch(error){showError(error);}
    finally{busy=false;paint();}
  }
  async function update(item,itemId){
    if(!loaded||busy||expired(item)||item.protected===true)return;
    busy=true;hideAccess();
    const focusKey=item.key;
    for(const button of [...tabs.querySelectorAll('button'),...cards.querySelectorAll('button')])button.disabled=true;
    status('Seçimin kaydediliyor…');
    try{
      setState(await bagApi({category:item.category,itemId}));
      try{localStorage.setItem('partygo.cosmetics.changed',String(Date.now()));}catch{}
      status(item.name+(itemId?' kullanıma açıldı.':' çıkarıldı.'));
    }catch(error){
      // A still valid login may receive 403 for protected/unowned items; do not hide their inventory.
      if(error.status===403)status(error.message,true);
      else showError(error);
    }finally{busy=false;paint(focusKey);}
  }
  tabs.addEventListener('click',event=>{
    const trigger=event.target.closest('button[data-category]');
    if(!trigger||busy||!Object.hasOwn(categoryTitles,trigger.dataset.category))return;
    category=trigger.dataset.category;
    paint();
  });
  $('bag-retry').addEventListener('click',load);
  setInterval(()=>{
    if(!loaded||document.hidden)return;
    if(clockReaders.some(clock=>clock.end<=now())&&!busy){paint();return;}
    for(const clock of clockReaders)clock.update();
  },1000);
  document.addEventListener('visibilitychange',()=>{if(loaded&&!busy&&!document.hidden)paint();});
  load();
})();
