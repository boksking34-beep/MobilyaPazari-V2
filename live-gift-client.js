'use strict';
(() => {
const giftCatalog=window.partyGoGiftCatalog;
let audio;const mute=document.createElement('button');mute.textContent='Ses: Açık';mute.setAttribute('aria-pressed','false');let muted=true;mute.textContent='Hediye sesi: Kapalı';mute.setAttribute('aria-pressed','true');mute.onclick=()=>{muted=!muted;mute.textContent=muted?'Hediye sesi: Kapalı':'Hediye sesi: Açık';mute.setAttribute('aria-pressed',String(muted));if(muted&&audio)audio.suspend();if(!muted){const AC=window.AudioContext||window.webkitAudioContext;if(AC){audio=audio||new AC();audio.resume().catch(()=>{})}}};mute.hidden=true;function playGift(id){if(muted)return;try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;audio=audio||new AC();audio.resume().catch(()=>{});const notes={rose:[523,659,784],heart:[440,554,659],diamond:[784,1047,1319],money:[660,880,660,1047],crown:[392,523,659,784],rocket:[220,330,660,880],lion:[110,165,220,330],car:[130,195,260,390],jet:[180,270,405,810]}[id]||[440];notes.forEach((hz,i)=>{const t=audio.currentTime+i*.14,o=audio.createOscillator(),g=audio.createGain();o.type='sine';o.frequency.setValueAtTime(hz,t);g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.07,t+.035);g.gain.exponentialRampToValueAtTime(.0001,t+.28);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.3)})}catch(e){}}
function giftPicture(gift) {
  return window.alsatGiftEffects.thumbnail(gift,'liveGiftPicture');
}
const giftSeen = new Set();
let giftOverlay;
function renderGift(event) {
  const { gift, id, sender, recipient } = event;
  if (!Object.hasOwn(giftCatalog, gift) || typeof id !== 'string' || giftSeen.has(id)) return;
  giftSeen.add(id);
  if (giftSeen.size > 100) giftSeen.delete(giftSeen.values().next().value);
  window.partygoGiftRibbon?.local(event,'live');
  playGift(gift);
  window.alsatGiftEffects?.dismiss(giftOverlay);
  const caption=String(sender || 'Üye').slice(0,80)+(recipient?' → '+String(recipient).slice(0,80):'')+' · '+giftCatalog[gift].name;
  giftOverlay=window.alsatGiftEffects?.play(gift,caption);
}

  const dialog = el('giftDialog');
  const message = el('giftMessage');
  const catalog = el('giftCatalog');
  const giftConfirm = el('giftConfirm');
  let busy = false;
  let opener;
  let pageScroll = 0;
  let touch = null;
  const selectRecipient=el('liveGiftRecipient');
  const personCard=el('livePersonCard');
  let profileId=null;
  const memberId=participant=>{
    try {
      const id=JSON.parse(participant?.metadata||'{}').member;
      return typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id)?id:null;
    }catch{return null;}
  };
  function hostParticipant(){
    if(!room||!code)return null;
    const identity='host-'+code.slice(7);
    return room.localParticipant?.identity===identity?room.localParticipant:room.remoteParticipants?.get(identity);
  }
  function recipients(){
    const host=hostParticipant();
    const people=[host,room?.localParticipant,...(room?.remoteParticipants?.values()||[])];
    return new Map(people.reduce((rows,p)=>{
      const id=memberId(p);
      if(id&&!rows.some(([key])=>id===key))rows.push([id,p]);
      return rows;
    },[]));
  }
  function refreshRecipients(preferred){
    if(!dialog.open)return;
    const previous=preferred??selectRecipient.value;
    const entries=recipients();
    const host=memberId(hostParticipant());
    const options=[new Option('Bir alıcı seç','')];
    for(const [id,p] of entries)options.push(new Option((p.name||'Üye')+(id===host?' · Yayıncı':''),id));
    if(previous&&!entries.has(previous)){
      options.push(new Option('Seçilen üye yayından ayrıldı',previous));
      options.at(-1).disabled=true;
    }
    selectRecipient.replaceChildren(...options);
    selectRecipient.value=previous||host||'';
  }
  selectRecipient.addEventListener('change',()=>{message.textContent='';});

  let profileSession=0;
  function personShortcuts(id,participant,connected,revision){
    const shortcuts=window.partygoRoomPersonActions;
    const wrap=el('livePersonShortcuts'),mention=el('livePersonMention'),friend=el('livePersonFriend'),
      message=el('livePersonMessage'),notice=el('livePersonFeedback');
    const allowed=()=>Boolean(shortcuts?.available({id,viewer:member?.id,participant:recipients().get(id),
      actorHidden:liveInvisible===true}));
    const current=()=>room===connected&&personCard.open&&profileSession===revision&&profileId===id&&allowed();
    const tag=shortcuts?.mentionFor(participant,participant.name);
    wrap.hidden=!allowed();
    mention.onclick=friend.onclick=message.onclick=null;
    shortcuts?.icon(mention,'mention','Odada etiketle');
    shortcuts?.icon(friend,'friend','Arkadaş ekle');
    let state=null,loading=true;
    function paint(){
      const permitted=current()&&!loading&&state&&state!=='unavailable';
      mention.disabled=!permitted||!tag;
      friend.disabled=!permitted||!['none','incoming'].includes(state);
      shortcuts?.icon(friend,'friend',shortcuts.friendshipLabels[state]||'Arkadaş ekle');
      shortcuts?.messageLink(message,id,Boolean(permitted&&state==='friends'));
    }
    paint();
    if(wrap.hidden)return;
    mention.onclick=()=>{
      if(mention.disabled||!current())return;
      if(!shortcuts.insertMention(el('chatText'),tag,personCard))notice.textContent='Etiket için mesajında yeterli yer yok.';
    };
    message.onclick=event=>{
      if(!current()||loading||state!=='friends'||message.getAttribute('aria-disabled')==='true'){
        event.preventDefault();return;
      }
      personCard.close();
    };
    async function update(action){
      loading=true;paint();
      try{
        const next=await shortcuts.friendship(id,action);
        if(!current())return;
        state=next;
        notice.textContent=action==='status'?(state==='none'?'Mesajlaşmak için önce arkadaşlık isteği gönder.':''):
          (shortcuts.friendshipLabels[state]||'');
      }catch(error){if(current())notice.textContent=error.message;}
      finally{loading=false;if(current())paint();}
    }
    friend.onclick=()=>{
      if(friend.disabled||!current())return;
      return update(state==='incoming'?'accept':'request');
    };
    update('status');
  }
  function openProfile(participant){
    const id=memberId(participant);
    if(!id||participant?.permissions?.hidden===true||/^(?:voice-)?monitor-/i.test(participant.identity||''))return;
    profileId=id;
    const revision=++profileSession;
    const current=recipients().get(id);
    el('livePersonName').textContent=(current||participant).name||'Üye';
    const portrait=el('livePersonAvatar');
    portrait.hidden=true;
    portrait.removeAttribute('src');
    if(member)chatAvatar(portrait,participant);
    el('livePersonProfile').href='/#profil/'+encodeURIComponent(id);
    el('livePersonFeedback').textContent='';
    el('livePersonGift').hidden=!member||id===String(member.id)||!current;
    if(!personCard.open)personCard.showModal();
    personShortcuts(id,current||participant,room,revision);
  }
  function attachProfileTrigger(label,participant){
    if(!memberId(participant)||participant?.permissions?.hidden===true||/^(?:voice-)?monitor-/i.test(participant.identity||''))return;
    const trigger=document.createElement('button');
    trigger.type='button';
    trigger.className='livePersonTrigger';
    trigger.setAttribute('aria-label',(participant.name||'Üye')+' profil kartını aç');
    label.replaceWith(trigger);
    trigger.append(label);
    trigger.onclick=()=>openProfile(participant);
  }
  el('sellerName').onclick=()=>openProfile(hostParticipant());
  el('livePersonGift').onclick=()=>{
    if(!recipients().has(profileId)){
      el('livePersonFeedback').textContent='Bu kişi artık yayında değil.';return;
    }
    personCard.close();
    openPanel(el('openGifts'),profileId);
  };


  catalog.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') touch = { id:event.pointerId, x:event.clientX, y:event.clientY, moved:false };
    else touch = null;
  });
  catalog.addEventListener('pointermove', event => {
    if (touch?.id === event.pointerId && Math.hypot(event.clientX-touch.x,event.clientY-touch.y) > 10)
      touch.moved = true;
  });
  catalog.addEventListener('pointercancel', event => {
    if (touch?.id === event.pointerId) touch.moved = true;
  });
  dialog.addEventListener('close', () => {
    if (giftConfirm.open) giftConfirm.close('cancel');
    opener?.focus({preventScroll:true});
    if (window.scrollY !== pageScroll) window.scrollTo(0,pageScroll);
  });

  function confirmGift(text) {
    el('giftConfirmText').textContent = text;
    giftConfirm.returnValue = 'cancel';
    const accepted = new Promise(resolve => {
      giftConfirm.addEventListener('close', () => resolve(giftConfirm.returnValue === 'send'), {once:true});
    });
    giftConfirm.showModal();
    return accepted;
  }
  const formatMoney = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });

  async function api(path = '', data) {
    const response = await fetch('/live-gifts' + path, data === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    return result;
  }

  function node(tag, value) {
    const element = document.createElement(tag);
    if (value) element.textContent = value;
    return element;
  }

  async function operation(action) {
    if (busy) return;
    busy = true;
    message.textContent = '';
    try { await action(); }
    catch (error) { message.textContent = error.message; }
    finally { busy = false; }
  }

  async function adminOrders() {
    const list = el('giftAdminOrders');
    const orders = await api('/admin');
    list.replaceChildren();
    if (!orders.length) list.append(node('p', 'Bekleyen ödeme bildirimi yok.'));
    for (const order of orders) {
      const card = node('section');
      card.append(node('p', 'Üye ID ' + (order.public_id || order.user_id) + ' · ' + order.coins + ' jeton · ' +
        formatMoney.format(order.amount_kurus / 100) + ' · İşlem no ' + order.payment_reference));
      for (const approve of [true, false]) {
        const button = node('button', approve ? 'Ödemeyi onayla' : 'Reddet');
        button.onclick = () => operation(async () => {
          if (!confirm(approve ? 'Bu işlem numarası ve tutar banka hesabına ulaştı mı?' : 'Ödeme bildirimi reddedilsin mi?'))
            return;
          await api('/admin/review', { id: order.id, approve });
          await adminOrders();
          message.textContent = approve ? 'Ödeme onaylandı, jetonlar yüklendi.' : 'Bildirim reddedildi.';
        });
        card.append(button);
      }
      if (order.has_receipt) {
        const button = node('button', 'Dekontu göster');
        button.onclick = () => operation(async () => {
          const { receipt } = await api('/admin/receipt?id=' + encodeURIComponent(order.id));
          if (typeof receipt !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(receipt)) return;
          const image = node('img');
          image.src = receipt;
          image.alt = 'Üyenin gönderdiği dekont';
          button.replaceWith(image);
        });
        card.append(button);
      }
      list.append(card);
    }
  }

  async function loadPanel() {
    const data = await api();
    el('giftBalance').textContent = data.admin ? 'Yönetim · Sınırsız hediye' : 'Bakiye: ' + data.balance + ' jeton';
    el('giftLevelStatus').hidden = !data.progress;
    if (data.progress) el('giftLevelStatus').textContent = 'Seviye ' + data.progress.level + ' · ' +
      (data.progress.level >= data.progress.maxLevel ? 'En yüksek seviye' :
        data.progress.xp.toLocaleString('tr-TR') + ' XP · Sonraki seviye için ' + data.progress.xpRemaining.toLocaleString('tr-TR') + ' XP');
    catalog.replaceChildren();
    for (const [id, price] of Object.entries(data.gifts)) {
      if (!Object.hasOwn(giftCatalog,id)) continue;
      const name=giftCatalog[id].name;
      const cost = data.admin ? 0 : price;
      const xp = cost ? data.giftXp[id] : 0;
      const button = node('button');
      button.append(giftPicture(id),document.createTextNode(name + ' · ' + (cost ? cost + ' jeton' : 'Ücretsiz') + ' · '+xp+' XP'));
      button.onclick = event => {
        if (event.detail && touch?.moved) return;
        operation(async () => {
        if (!room) throw Error('Önce canlı yayına bağlanın');
        const recipient=selectRecipient.value;
        const target=recipients().get(recipient);
        if(!target)throw Error('Yayında olan bir alıcı seç.');
        if (cost && BigInt(data.balance) < BigInt(cost)) throw Error('Yetersiz bakiye. Aşağıdan jeton yükleyebilirsiniz.');
        if (cost && !await confirmGift((target.name||'Üye')+' → '+name + ' · ' + cost + ' jeton · +'+xp+' XP')) return;
        if (!room || !dialog.open) return;
        if(!recipients().has(recipient))throw Error('Seçtiğin kişi artık yayında değil.');
        const result = await api('/send', { room: code, gift: id, price:cost, recipient });
        dialog.close();
        renderGift(result.event);
        if (result.event.progress && typeof result.event.member === 'string')
          liveLevels.set(result.event.member,result.event.progress);
        const reached = result.event.progress?.level > data.progress?.level;
        status(reached ? 'Seviye ' + result.event.progress.level + ' açıldı!' : 'Hediye gönderildi'+(result.xp?' · +'+result.xp+' XP':''));
        });
      };
      catalog.append(button);

    }
    topup.render(data);
    el('giftAdmin').hidden = !data.admin;
    if (data.admin) await adminOrders();
  }

  el('giftManagement').onclick = () => location.assign('/yonetim/odemeler');
  function openPanel(trigger,preferred){
    if (busy) return;
    if (!dialog.open) {
      opener=trigger;
      pageScroll=window.scrollY;
      touch=null;
      selectRecipient.replaceChildren();
      dialog.showModal();
    }
    refreshRecipients(preferred);
    if (!member) {
      message.textContent='Hediye göndermek için PartyGo hesabınıza giriş yapın.';
      return;
    }
    operation(loadPanel);
  }
  el('openGifts').onclick=event=>openPanel(event.currentTarget);
  const topup = window.setupGiftTopup({el, api, refresh:loadPanel, operation, message});
  mute.hidden = false;
  dialog.querySelector('header').after(mute);
  window.liveGiftEffects = { render:renderGift, attachProfileTrigger, refreshRecipients, controls(active) {
    if (!active) {
      if (dialog.open) dialog.close();
      if(personCard.open)personCard.close();
      window.alsatGiftEffects?.dismiss(giftOverlay);
      window.partygoGiftRibbon?.clearLocal();
      giftSeen.clear();
    }
  }};
})();
