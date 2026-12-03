'use strict';
(() => {
  const names = Object.fromEntries(Object.entries(window.partyGoGiftCatalog).map(([id,gift])=>[id,gift.name]));
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  // Equipment is public appearance only; ownership and authorisation remain server-side.
  const known={
    frame:new Set(['frame-violet','frame-royal','frame-ember','frame-imperial','frame-admin-neon']),
    voice:new Set(['voice-stardust','voice-aurora','voice-imperial','voice-admin-neon']),
    name:new Set(['name-dusk','name-emerald','name-solar']),
  };
  const validUser=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)?value.toLowerCase():null;
  const equipmentCache=new Map(), pendingEquipment=new Map(), nextEquipment=new Set();
  const bindings=new WeakMap(), arrivalGroups=new WeakMap();
  const defaultEmpty=Object.freeze({frame:null,voice:null,name:null});
  function normalizeEquipment(value){
    return Object.fromEntries(Object.keys(known).map(kind=>[kind,known[kind].has(value?.[kind])?value[kind]:null]));
  }
  function rememberEquipment(id,value,ttl){
    equipmentCache.delete(id);
    equipmentCache.set(id,{value,expires:Date.now()+ttl});
    if(equipmentCache.size>240)equipmentCache.delete(equipmentCache.keys().next().value);
  }
  async function fetchEquipment(ids){
    let result;
    try{
      const response=await fetch('/api/cosmetics/active?'+new URLSearchParams({ids:ids.join(',')}),
        {signal:AbortSignal.timeout(6500)});
      if(response.ok) result=(await response.json()).equippedByUserId;
    }catch{}
    for(const id of ids){
      const value=result?normalizeEquipment(result[id]):equipmentCache.get(id)?.value||defaultEmpty;
      rememberEquipment(id,value,result?45000:6000);
      const resolve=pendingEquipment.get(id)?.resolve;
      pendingEquipment.delete(id);
      resolve?.(value);
    }
  }
  function equipment(raw){
    const id=validUser(raw);
    if(!id)return Promise.resolve(defaultEmpty);
    const cached=equipmentCache.get(id);
    if(cached?.expires>Date.now())return Promise.resolve(cached.value);
    if(pendingEquipment.has(id))return pendingEquipment.get(id).promise;
    let resolve;
    const promise=new Promise(callback=>{resolve=callback;});
    pendingEquipment.set(id,{promise,resolve});
    nextEquipment.add(id);
    if(nextEquipment.size===1)queueMicrotask(()=>{
      const ids=[...nextEquipment];nextEquipment.clear();
      for(let i=0;i<ids.length;i+=25)fetchEquipment(ids.slice(i,i+25));
    });
    return promise;
  }
  function cosmeticMember(participant){
    if(!participant||participant.permissions?.hidden===true||/^(?:voice-)?monitor-/.test(participant.identity||''))return null;
    let data;
    try{data=JSON.parse(participant.metadata||'{}');}catch{}
    if(data?.invisible===true||data?.hidden===true)return null;
    return validUser(data?.member)||validUser(participant.identity);
  }
  function cosmeticPart(anchor,type,item){
    let overlay=anchor.querySelector(':scope > [data-pg-cosmetic-part="'+type+'"]');
    if(!item){overlay?.remove();return;}
    if(!overlay){
      overlay=element('span');
      overlay.dataset.pgCosmeticPart=type;
      overlay.setAttribute('aria-hidden','true');
      anchor.append(overlay);
    }
    const classes='pg-cosmetic-'+type+' pg-'+item;
    if(overlay.className!==classes)overlay.className=classes;
  }
  function drawAvatar(anchor,binding){
    const value=binding?.value;
    cosmeticPart(anchor,'frame',value?.frame);
    cosmeticPart(anchor,'voice',binding?.speaking&&value?.voice);
  }
  function syncAvatar(anchor){
    const binding=bindings.get(anchor);
    if(!binding)return;
    const cached=equipmentCache.get(binding.id);
    if(cached?.expires>Date.now()){
      binding.value=cached.value;
      drawAvatar(anchor,binding);
      return;
    }
    if(binding.pending)return;
    binding.pending=true;
    equipment(binding.id).then(value=>{
      if(bindings.get(anchor)!==binding)return;
      binding.pending=false;
      binding.value=value;
      drawAvatar(anchor,binding);
    });
  }
  function bindAnchor(anchor,raw,{speaking=false}={}){
    if(!anchor)return;
    const id=validUser(raw);
    const previous=bindings.get(anchor);
    if(!id){
      if(previous){bindings.delete(anchor);delete anchor.dataset.pgCosmeticUser;drawAvatar(anchor);}
      return;
    }
    if(previous?.id!==id){
      anchor.classList.add('pg-cosmetic-anchor');
      anchor.dataset.pgCosmeticUser=id;
      bindings.set(anchor,{id,speaking});
      drawAvatar(anchor);
    }else if(previous.speaking!==speaking){
      previous.speaking=speaking;
      drawAvatar(anchor,previous);
    }
    syncAvatar(anchor);
  }
  function wrapAvatar(avatar,raw){
    if(!avatar||!validUser(raw))return avatar;
    if(avatar.parentElement?.classList.contains('pg-cosmetic-avatar')){
      bindAnchor(avatar.parentElement,raw);
      return avatar.parentElement;
    }
    const anchor=element('span');
    anchor.className='pg-cosmetic-avatar';
    if(avatar.parentElement)avatar.before(anchor);
    anchor.append(avatar);
    bindAnchor(anchor,raw);
    return anchor;
  }
  function refreshAvatars(invalidate=false){
    if(invalidate===true)equipmentCache.clear();
    if(document.hidden)return;
    for(const anchor of document.querySelectorAll('[data-pg-cosmetic-user]'))syncAvatar(anchor);
  }
  document.addEventListener('visibilitychange',()=>refreshAvatars(true));
  window.addEventListener('storage',event=>{if(event.key==='partygo.cosmetics.changed')refreshAvatars(true);});
  window.addEventListener('partygo:cosmetics-changed',()=>refreshAvatars(true));
  function arrival(container,participant,stillPresent,label){
    const id=cosmeticMember(participant);
    if(!container||!id||document.hidden)return;
    let group=arrivalGroups.get(container);
    if(!group){group={recent:new Map(),active:new Map()};arrivalGroups.set(container,group);}
    const now=Date.now();
    if((group.recent.get(id)||0)>now-7000)return;
    group.recent.set(id,now);
    if(group.recent.size>50)group.recent.delete(group.recent.keys().next().value);
    equipment(id).then(value=>{
      if(!value.name||document.hidden||!container.isConnected||arrivalGroups.get(container)!==group||
        Date.now()-now>4500||!stillPresent())return;
      while(group.active.size>=3){
        const [first,timer]=group.active.entries().next().value;
        clearTimeout(timer);group.active.delete(first);first.remove();
      }
      const name=String(label||participant.name||'Üye').trim().slice(0,64)||'Üye';
      const ribbon=element('span',name);
      ribbon.className='pg-cosmetic-name pg-'+value.name;
      ribbon.dir='auto';
      const banner=element('div');
      banner.className='pg-cosmetic-arrival';
      banner.append(ribbon,element('span','katıldı'));
      container.append(banner);
      const timer=setTimeout(()=>{group.active.delete(banner);banner.remove();},3400);
      group.active.set(banner,timer);
    });
  }
  function clearArrivals(container){
    if(!container)return;
    for(const timer of arrivalGroups.get(container)?.active.values()||[])clearTimeout(timer);
    arrivalGroups.delete(container);
    container.replaceChildren();
  }
  window.partygoCosmetics={equipment,member:cosmeticMember,bindAnchor,wrapAvatar,refreshAvatars,arrival,clearArrivals};
  const frameLevel = 20;
  const styles = document.createElement('style');
  styles.textContent = `
    .pg-cosmetic-anchor{position:relative;overflow:visible}
    .pg-cosmetic-avatar{position:relative;display:inline-grid;place-items:center;width:max-content;max-width:100%;
      vertical-align:middle;flex:none;border-radius:50%;overflow:visible}
    .pg-cosmetic-arrivals{position:fixed;top:max(calc(env(safe-area-inset-top) + 57px),57px);left:10px;right:10px;
      z-index:11001;display:grid;justify-items:center;gap:5px;pointer-events:none;color:#f5f7ff}
    .pg-cosmetic-arrival{display:flex;align-items:center;gap:7px;max-width:min(360px,100%);padding:4px 9px;
      border:1px solid #d4def23d;background:#12192ce8;border-radius:99px;font:650 12px/1.25 system-ui;
      box-shadow:0 3px 12px #02041062}
    .pg-cosmetic-arrival .pg-cosmetic-name{min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
    .pg-cosmetic-arrival>span:last-child{white-space:nowrap}
    .giftRewardFrame {
      position: relative;
      display: inline-flex;
      vertical-align: middle;
      flex: none;
      margin: 27px 23px 17px;
      border-radius: 50%;
    }
    .giftRewardFrame::after {
      content: '';
      position: absolute;
      inset: -44.74% -34.21% -23.68%;
      pointer-events: none;
      background: center / 100% 100% no-repeat url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20128%20128%22%3E%0A%3Cdefs%3E%0A%20%20%3ClinearGradient%20id%3D%22gold%22%20x2%3D%220%25%22%20y2%3D%22100%25%22%3E%0A%20%20%20%20%3Cstop%20stop-color%3D%22%23fff3b2%22%2F%3E%3Cstop%20offset%3D%22.22%22%20stop-color%3D%22%23db9b39%22%2F%3E%0A%20%20%20%20%3Cstop%20offset%3D%22.45%22%20stop-color%3D%22%23fff0a0%22%2F%3E%3Cstop%20offset%3D%22.69%22%20stop-color%3D%22%23a35a19%22%2F%3E%0A%20%20%20%20%3Cstop%20offset%3D%22.87%22%20stop-color%3D%22%23e8aa48%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23ffdf83%22%2F%3E%0A%20%20%3C%2FlinearGradient%3E%0A%20%20%3Cg%20id%3D%22scroll%22%20stroke-linejoin%3D%22round%22%3E%0A%20%20%20%20%3Cpath%20fill%3D%22url(%23gold)%22%20stroke%3D%22%2367390d%22%20d%3D%22M63%2015C46%2012%2027%2023%2020%2038c-4%208-7%2012-13%2013%205%205%2011%204%2016%200C12%2064%2010%2079%2020%2087c-4-9-1-15%203-18-4%2020%202%2034%2017%2040-6-6-5-12-3-16%203%2016%2014%2024%2027%2026l1-6c-23-5-33-25-33-42%200-21%2011-33%2028-40z%22%2F%3E%0A%20%20%20%20%3Cpath%20fill%3D%22none%22%20stroke%3D%22%23fff1af%22%20stroke-width%3D%221.3%22%20stroke-linecap%3D%22round%22%20d%3D%22M47%2023C31%2027%2024%2039%2021%2047m17-12C25%2046%2019%2063%2018%2073m11-16c-5%2013-3%2028%202%2036m2-13c1%2012%205%2021%2013%2027%22%2F%3E%0A%20%20%20%20%3Cpath%20fill%3D%22url(%23gold)%22%20stroke%3D%22%23754114%22%20d%3D%22M30%2094c-9%200-14-6-12-12%202-5%209-4%209%201-4-2-6%202-4%205%202%203%207%202%209%200zm17%2015c-6%205-13%204-16%200%205%202%208-1%209-4z%22%2F%3E%0A%20%20%3C%2Fg%3E%0A%3C%2Fdefs%3E%0A%3Cuse%20href%3D%22%23scroll%22%2F%3E%3Cuse%20href%3D%22%23scroll%22%20transform%3D%22translate(128%200)%20scale(-1%201)%22%2F%3E%0A%3Ccircle%20cx%3D%2264%22%20cy%3D%2272%22%20r%3D%2241%22%20fill%3D%22none%22%20stroke%3D%22%23693b12%22%20stroke-width%3D%226.5%22%2F%3E%0A%3Ccircle%20cx%3D%2264%22%20cy%3D%2272%22%20r%3D%2241%22%20fill%3D%22none%22%20stroke%3D%22url(%23gold)%22%20stroke-width%3D%225%22%2F%3E%0A%3Ccircle%20cx%3D%2264%22%20cy%3D%2272%22%20r%3D%2239%22%20fill%3D%22none%22%20stroke%3D%22%23ffe9a3%22%20stroke-width%3D%22.85%22%2F%3E%0A%3Cpath%20fill%3D%22url(%23gold)%22%20stroke%3D%22%23714012%22%20stroke-linejoin%3D%22round%22%20d%3D%22M64%205l6%204%208-1%204%206%207%201-3%208%202%205-7%201-6%206-6%201-5%204-5-4-6-1-6-6-7-1%202-5-3-8%207-1%204-6%208%201z%22%2F%3E%0A%3Cpath%20fill%3D%22%23744016%22%20d%3D%22M46%2017q-1-8%207-5l2%205zm36%200q1-8-7-5l-2%205z%22%2F%3E%0A%3Cpath%20fill%3D%22url(%23gold)%22%20stroke%3D%22%23814314%22%20stroke-width%3D%221.2%22%20d%3D%22M64%209c-4%203-11%202-15%208l1%208%206%204%202%205%206%203%206-3%202-5%206-4%201-8c-4-6-11-5-15-8z%22%2F%3E%0A%3Cpath%20fill%3D%22%23552c12%22%20d%3D%22M51%2019q5-2%2010%204-7%201-10-4zm26%200q-5-2-10%204%207%201%2010-4zm-17%207h8l-4%204z%22%2F%3E%0A%3Cpath%20fill%3D%22none%22%20stroke%3D%22%23633310%22%20stroke-linecap%3D%22round%22%20d%3D%22M64%2029v3m-5-1q2%203%205%201%203%202%205-1%22%2F%3E%0A%3Cpath%20fill%3D%22url(%23gold)%22%20stroke%3D%22%23754114%22%20d%3D%22M64%20110l7%207-7%208-7-8z%22%2F%3E%0A%3C%2Fsvg%3E");
      filter: drop-shadow(0 1px 2px #42200980);
    }
    .giftFrameReward {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-top: 10px;
      color: #fff3cf;
      background: linear-gradient(115deg, #432b1c, #211914);
      border: 1px solid #967741;
      border-radius: 12px;
      padding: 8px 10px;
    }
    .giftFrameReward small { display: block; color: #eaddb9; }
    .giftFrameReward .giftRewardFrame { margin: 12px 9px 9px; }
    .giftFrameRewardSample {
      width: 38px;
      height: 38px;
      border-radius: 50%;
      background: radial-gradient(circle at 35% 25%, #694927, #251609 75%);
    }

`;
  document.head.append(styles);

  function frameAvatar(avatar, level) {
    if (!(level >= frameLevel) || !avatar?.parentElement) return;
    const target=avatar.parentElement.classList.contains('pg-cosmetic-avatar')?avatar.parentElement:avatar;
    if(target.parentElement?.classList.contains('giftRewardFrame'))return;
    const frame = element('span');
    frame.className = 'giftRewardFrame';
    target.before(frame);
    frame.append(target);
  }

  function frameReward(unlocked) {
    const card = element('div');
    card.className = 'giftFrameReward';
    const sample = element('span');
    sample.className = 'giftRewardFrame';
    sample.setAttribute('aria-hidden', 'true');
    const center = element('span');
    center.className = 'giftFrameRewardSample';
    sample.append(center);

    const copy = element('div');
    copy.append(element('strong', 'Altın Aslan'));
    copy.append(element('small', unlocked ? 'Profil çerçevesi kazanıldı' : '20. seviyede açılan profil çerçevesi'));
    card.append(sample, copy);
    return card;
  }

  async function show(area, userId, own, {avatar = area.lastElementChild,name,admin = false} = {}) {
    if (!userId) return;
    if(avatar)wrapAvatar(avatar,userId);
    const section = element('section');
    section.className = 'giftProfileLevel';
    section.hidden = true;
    area.append(section);
    try {
      const response = await fetch('/live-gifts/level?id=' + encodeURIComponent(userId));
      if (!response.ok || !section.isConnected) return;
      const data = await response.json();
      const tier = String(Math.min(180,Math.max(0,Math.floor(data.level/10)*10)));
      section.dataset.levelTier = tier;
      if (avatar) { avatar.dataset.levelTier = tier; avatar.classList.add('levelProfileAvatar'); }
      const frameUnlocked = data.level >= frameLevel;
      frameAvatar(avatar, data.level);
      if (name) {
        const badge = element('span','Seviye ' + data.level);
        badge.className = 'profileNameLevel';
        badge.dataset.levelTier = tier;
        if (data.badge) badge.dataset.badge = data.badge;
        name.append(' ',badge);
        if (admin) {
          const role = element('span','♛ YÖNETİM');
          role.className = 'profileAdminBadge';
          name.append(role);
        }
      }
      const heading = element('h3','Seviye ' + data.level);
      const maxed = data.level >= data.maxLevel;
      const amount = element('p', maxed ? 'En yüksek seviye' :
        data.xp.toLocaleString('tr-TR') + ' deneyim puanı · Sonraki seviyeye ' + data.xpRemaining.toLocaleString('tr-TR') + ' puan');
      const bar = element('progress');
      bar.max = data.xpRequired || 1;
      bar.value = data.xpInLevel || 0;
      bar.setAttribute('aria-label','Sonraki seviyeye ilerleme');
      section.append(heading, amount);
      if (!maxed) section.append(bar);
      if (data.next && !(own && data.next === frameLevel)) {
        section.append(element('p', data.next + '. seviyede ' + data.rewards[data.next] + ' açılır.'));
      }
      if (own) section.append(frameReward(frameUnlocked));
      if (data.showcase) {
        section.append(element('h4','Gönderilen hediyeler'));
        const list = element('ul');
        for (const item of data.showcase) list.append(element('li',names[item.gift] + ' × ' + item.count));
        section.append(list);
      }
      if (own && data.level >= 50) {
        const label = element('label','Sohbet rozeti');
        const select = element('select');
        for (const [key,name] of Object.entries(data.badges)) {
          const required = data.badgeLevels[key];
          const option = new Option(name + ' · Seviye ' + required,key);
          option.disabled = data.level < required;
          select.add(option);
        }
        select.value = data.badge || 'emerald';
        label.append(select);
        const button = element('button','Rozeti kaydet');
        button.type = 'button';
        const status = element('p');
        status.setAttribute('role','status');
        button.onclick = async () => {
          button.disabled = true;
          try {
            const result = await fetch('/live-gifts/level', {
              method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({badge:select.value}),
            });
            if (!result.ok) throw Error((await result.json()).error);
            const badge = name?.querySelector('.profileNameLevel');
            if (badge) badge.dataset.badge = select.value;
            status.textContent = 'Sohbet rozeti kaydedildi.';
          } catch (error) {
            status.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        };
        section.append(label,button,status);
      }
      const milestones = element('details');
      milestones.dataset.partygoLevelRewards = '';
      milestones.append(element('summary','Tüm seviye ödülleri'));
      const list = element('ul');
      for (const [required,reward] of Object.entries(data.rewards)) {
        list.append(element('li','Seviye '+required+' · '+reward+(data.level>=Number(required)?' ✓':'')));
      }
      milestones.append(list);
      section.append(milestones);
      if (own) visitorsPanel(section);
      section.hidden = false;
    } catch {}
  }
  function recordVisit(target,viewer) {
    if (!viewer || target===viewer) return;
    fetch('/member-social/visit',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({target})}).catch(()=>{});
  }
  function visitorsPanel(section) {
    const panel=element('details');
    panel.dataset.partygoProfileVisitors = '';
    panel.append(element('summary','Profil ziyaretçileri ve VIP'));
    const content=element('div');
    panel.append(content);
    const refresh=async()=>{
      if(!panel.open)return;
      content.textContent='Ziyaretçiler yükleniyor…';
      try {
        const result=await fetch('/member-social/visitors');
        const data=await result.json();
        if(!result.ok)throw Error(data.error);
        content.replaceChildren(element('p',data.total+' farklı üye profiline baktı.'),
          element('p',data.rank?'VIP '+data.rank+' · Son '+data.days+' gün':'Ziyaretçi isimleri VIP 1’de açılır.'));
        const visitors=element('ul');
        for(const visitor of data.visitors) {
          const entry=element('li');
          const link=element('a',visitor.name);
          link.href='/#profil/'+encodeURIComponent(visitor.id);
          entry.append(link,' · '+new Date(visitor.last_seen).toLocaleString('tr-TR'));
          visitors.append(entry);
        }
        if(data.rank&&!data.visitors.length)content.append(element('p','Bu dönemde ziyaretçi yok.'));
        if(visitors.children.length)content.append(visitors);
        const tiers=element('details');
        tiers.open = true;
        tiers.append(element('summary','VIP satın al'));
        tiers.append(element('p','Bakiye · '+data.balance+' jeton. Kademeler kalıcıdır ve sırayla açılır.'));
        const rewards=element('ul');
        for(const tier of data.tiers) {
          const item=element('li','VIP '+tier.vip+' · '+tier.price+' jeton · '+tier.reward);
          if(tier.vip<=data.rank)item.append(' · Açık');
          if(tier.vip===data.rank+1) {
            const buy=element('button','VIP '+tier.vip+' satın al');
            buy.type='button';
            const feedback=element('span');
            feedback.setAttribute('role','status');
            buy.onclick=async()=>{
              if(buy.disabled||!confirm('Kalıcı VIP '+tier.vip+' için '+tier.price+' jeton harcansın mı?'))return;
              buy.disabled=true;
              try {
                const response=await fetch('/member-social/vip-buy',{method:'POST',headers:{'Content-Type':'application/json'},
                  body:JSON.stringify({rank:tier.vip,price:tier.price})});
                const result=await response.json();
                if(!response.ok)throw Error(result.error);
                await refresh();
              } catch(error) {feedback.textContent=error.message;buy.disabled=false;}
            };
            item.append(' ',buy,' ',feedback);
          }
          rewards.append(item);
        }
        tiers.append(rewards);
        content.append(tiers);
      }catch(error){content.textContent=error.message||'Ziyaretçiler alınamadı.'}
    };
    panel.ontoggle=refresh;
    section.append(panel);
  }
  window.giftProfile = { show, frameAvatar, recordVisit };
})();
