'use strict';
(() => {
const giftNames={rose:'Gül',heart:'Kalp',diamond:'Elmas',money:'Para yağmuru',crown:'Taç',rocket:'Roket',lion:'Aslan',car:'Spor araba',jet:'Jet'};
let audio;const mute=document.createElement('button');mute.textContent='Ses: Açık';mute.setAttribute('aria-pressed','false');let muted=true;mute.textContent='Hediye sesi: Kapalı';mute.setAttribute('aria-pressed','true');mute.onclick=()=>{muted=!muted;mute.textContent=muted?'Hediye sesi: Kapalı':'Hediye sesi: Açık';mute.setAttribute('aria-pressed',String(muted));if(muted&&audio)audio.suspend();if(!muted){const AC=window.AudioContext||window.webkitAudioContext;if(AC){audio=audio||new AC();audio.resume().catch(()=>{})}}};mute.hidden=true;function playGift(id){if(muted)return;try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;audio=audio||new AC();audio.resume().catch(()=>{});const notes={rose:[523,659,784],heart:[440,554,659],diamond:[784,1047,1319],money:[660,880,660,1047],crown:[392,523,659,784],rocket:[220,330,660,880],lion:[110,165,220,330],car:[130,195,260,390],jet:[180,270,405,810]}[id]||[440];notes.forEach((hz,i)=>{const t=audio.currentTime+i*.14,o=audio.createOscillator(),g=audio.createGain();o.type='sine';o.frequency.setValueAtTime(hz,t);g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.07,t+.035);g.gain.exponentialRampToValueAtTime(.0001,t+.28);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.3)})}catch(e){}}
const giftOrder=['rose','heart','diamond','money','crown','rocket','lion','car','jet'];
function giftPicture(gift) {
  const index=giftOrder.indexOf(gift);
  const art=document.createElement('span');
  art.className='liveGiftPicture';
  art.style.backgroundPosition=(index%3*50)+'% '+(Math.floor(index/3)*50)+'%';
  art.setAttribute('aria-hidden','true');
  return art;
}
const giftSeen = new Set();
let giftOverlay;
function renderGift(event) {
  const { gift, id, sender, member } = event;
  if (!Object.hasOwn(giftNames, gift) || typeof id !== 'string' || giftSeen.has(id)) return;
  giftSeen.add(id);
  if (giftSeen.size > 100) giftSeen.delete(giftSeen.values().next().value);
  playGift(gift);
  giftOverlay?.remove();
  const overlay = document.createElement('div');
  giftOverlay = overlay;
  overlay.id = 'liveGiftEffect';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;pointer-events:none;display:grid;place-content:center;justify-items:center;gap:6px;text-align:center;background:#0008;color:#ffe7a2';
  const stage = document.createElement('div');
  stage.id = 'giftVideoScene';
  stage.append(giftPicture(gift));
  const avatar = document.createElement('img');
  avatar.hidden = true;
  avatar.alt = '';
  avatar.style.cssText = 'width:38px;height:38px;border-radius:50%;object-fit:cover;border:2px solid #ffe7a2';
  if (typeof member === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(member))
    chatAvatar(avatar, { metadata: JSON.stringify({ member }) });
  const label = document.createElement('b');
  label.textContent = String(sender || 'Üye').slice(0, 80) + ' · ' + giftNames[gift];
  overlay.append(stage, avatar, label);
  document.body.append(overlay);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setTimeout(()=>overlay.remove(),2850);
    return;
  }
  const video=document.createElement('video');
  video.muted=true;
  video.playsInline=true;
  video.setAttribute('aria-hidden','true');
  video.src='/gift-videos/'+gift+'.mp4';
  stage.append(video);
  video.hidden=true;
  video.addEventListener('playing',()=>{
    video.hidden=false;
    stage.classList.add('hasGiftVideo');
  },{once:true});
  video.addEventListener('ended',()=>overlay.remove(),{once:true});
  video.play().catch(()=>{
    video.remove();
    stage.animate?.([{opacity:0,transform:'scale(.7)'},{opacity:1,transform:'scale(1.05)',offset:.22},{opacity:1,transform:'scale(1)',offset:.85},{opacity:0,transform:'scale(.94)'}],2850);
    setTimeout(()=>overlay.remove(),2850);
  });
  setTimeout(()=>overlay.remove(),6500);
}

  const dialog = el('giftDialog');
  const message = el('giftMessage');
  const catalog = el('giftCatalog');
  const giftConfirm = el('giftConfirm');
  let busy = false;
  let opener;
  let pageScroll = 0;
  let touch = null;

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
  const orderStatus = { pending: 'İnceleniyor', approved: 'Onaylandı', rejected: 'Reddedildi' };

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
        data.progress.xp + ' XP · Sonraki seviye için ' + (100 - data.progress.xp % 100) + ' XP');
    catalog.replaceChildren();
    for (const [id, name] of Object.entries(giftNames)) {
      const cost = data.admin || id === 'rose' ? 0 : data.gifts[id];
      const button = node('button');
      button.append(giftPicture(id),document.createTextNode(name + ' · ' + (cost ? cost + ' jeton' : 'Ücretsiz')));
      button.onclick = event => {
        if (event.detail && touch?.moved) return;
        operation(async () => {
        if (!room) throw Error('Önce canlı yayına bağlanın');
        if (cost && BigInt(data.balance) < BigInt(cost)) throw Error('Yetersiz bakiye. Aşağıdan jeton yükleyebilirsiniz.');
        if (cost && !await confirmGift(name + ' · ' + cost + ' jeton')) return;
        if (!room || !dialog.open) return;
        const result = await api('/send', { room: code, gift: id });
        dialog.close();
        renderGift(result.event);
        if (result.event.progress && typeof result.event.member === 'string')
          liveLevels.set(result.event.member,result.event.progress);
        const reached = result.event.progress?.level > data.progress?.level;
        status(reached ? 'Seviye ' + result.event.progress.level + ' açıldı!' : 'Hediye gönderildi');
        });
      };
      catalog.append(button);

    }
    el('giftTopup').hidden = !data.payment;
    el('giftAdmin').hidden = !data.admin;
    if (data.payment) {
      el('giftBank').textContent = data.payment.bank;
      el('giftIban').textContent = data.payment.iban;
      el('giftRecipient').textContent = data.payment.recipient;
      const select = el('giftPackage');
      const selected = select.value;
      select.replaceChildren(...data.packages.map(item => {
        const option = node('option', item.coins + ' jeton · ' + formatMoney.format(item.amountKurus / 100));
        option.value = item.coins;
        return option;
      }));
      if (selected) select.value = selected;
      el('giftOrders').replaceChildren(...data.orders.map(order =>
        node('p', order.coins + ' jeton · ' + formatMoney.format(order.amount_kurus / 100) + ' · ' + orderStatus[order.status])));
    }
    if (data.admin) await adminOrders();
  }

  el('giftManagement').onclick = () => location.assign('/yonetim/odemeler');
  el('openGifts').onclick = event => {
    if (!dialog.open) {
      opener = event.currentTarget;
      pageScroll = window.scrollY;
      touch = null;
      dialog.showModal();
    }
    if (!member) {
      message.textContent = 'Hediye göndermek için AlSat360 hesabınıza giriş yapın.';
      return;
    }
    operation(loadPanel);
  };
  async function copyPayment(field, label) {
    const value = el(field).textContent;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      el('giftCopyStatus').textContent = label + ' kopyalandı.';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el(field));
      selection.removeAllRanges();
      selection.addRange(range);
      el('giftCopyStatus').textContent = label + ' seçildi. Telefonun kopyalama menüsünü kullanabilirsin.';
    }
  }
  el('copyGiftIban').onclick = () => copyPayment('giftIban', 'IBAN');
  el('copyGiftRecipient').onclick = () => copyPayment('giftRecipient', 'Hesap sahibi');
  el('giftTopupForm').onsubmit = event => {
    event.preventDefault();
    operation(async () => {
      const file = el('giftReceipt').files[0];
      let receipt = null;
      if (file) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 1_400_000)
          throw Error('1,4 MB altında JPG, PNG veya WebP yükleyin.');
        receipt = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(Error('Dekont okunamadı'));
          reader.readAsDataURL(file);
        });
      }
      await api('/topup', { coins: Number(el('giftPackage').value), reference: el('giftReference').value, receipt });
      event.target.reset();
      await loadPanel();
      message.textContent = 'Ödeme bildirimin alındı. Yönetici onayı bekleniyor.';
    });
  };
  mute.hidden = false;
  dialog.querySelector('header').after(mute);
  window.liveGiftEffects = { render: renderGift, controls(active) {
    if (!active) {
      if (dialog.open) dialog.close();
      giftOverlay?.remove();
      giftSeen.clear();
    }
  }};
})();
