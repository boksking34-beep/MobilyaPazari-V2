'use strict';
(() => {
const giftArt={"diamond":"<path d=\"M50 100 100 40 200 40 250 100 150 245Z\" fill=\"url(#gem)\"/><path d=\"M50 100H250M100 40 150 245 200 40M100 40 150 100 200 40\" fill=\"none\" stroke=\"#e5ffff\" stroke-width=\"4\"/>","crown":"<path d=\"M45 80 100 135 150 45 200 135 255 80 230 220H70Z\" fill=\"url(#gold)\" stroke=\"#fff0a0\" stroke-width=\"5\"/><ellipse cx=\"150\" cy=\"175\" rx=\"18\" ry=\"25\" fill=\"#b52fff\"/>","rocket":"<path d=\"M150 20Q225 100 185 205H115Q75 100 150 20Z\" fill=\"url(#metal)\"/><path d=\"M115 155 65 230 115 210M185 155 235 230 185 210\" fill=\"#e84262\"/><circle cx=\"150\" cy=\"110\" r=\"29\" fill=\"url(#gem)\"/><path d=\"M125 210 150 290 175 210\" fill=\"url(#gold)\"/>","car":"<path d=\"M25 165 55 140 95 85H195L245 140 280 165V215H25Z\" fill=\"url(#red)\"/><path d=\"M75 140 110 100H185L225 140Z\" fill=\"#94d8f4\"/><circle cx=\"80\" cy=\"215\" r=\"32\" fill=\"#171923\" stroke=\"#aaa\" stroke-width=\"8\"/><circle cx=\"225\" cy=\"215\" r=\"32\" fill=\"#171923\" stroke=\"#aaa\" stroke-width=\"8\"/>","jet":"<path d=\"M150 15Q170 25 170 115L280 205 275 225 170 185 165 245 200 270 195 280 150 265 105 280 100 270 135 245 130 185 25 225 20 205 130 115Q130 25 150 15Z\" fill=\"url(#metal)\" stroke=\"#b9d6ff\" stroke-width=\"3\"/>","rose":"<path d=\"M150 130Q170 210 135 280\" stroke=\"#37b96e\" stroke-width=\"12\" fill=\"none\"/><path d=\"M150 220Q60 145 85 225Q115 245 150 220M150 190Q240 120 215 195Z\" fill=\"#279c62\"/><g fill=\"url(#red)\" stroke=\"#ff809a\" stroke-width=\"2\"><ellipse cx=\"120\" cy=\"90\" rx=\"55\" ry=\"65\"/><ellipse cx=\"180\" cy=\"90\" rx=\"55\" ry=\"65\"/><ellipse cx=\"150\" cy=\"65\" rx=\"48\" ry=\"52\"/><ellipse cx=\"150\" cy=\"120\" rx=\"65\" ry=\"45\"/><ellipse cx=\"150\" cy=\"85\" rx=\"30\" ry=\"35\"/></g>","lion":"<path d=\"M150 15 185 38 225 30 235 70 275 95 255 140 275 185 235 205 215 250 175 240 150 280 125 240 85 250 65 205 25 185 45 140 25 95 65 70 75 30 115 38Z\" fill=\"url(#gold)\"/><ellipse cx=\"150\" cy=\"145\" rx=\"83\" ry=\"95\" fill=\"#e7aa55\"/><circle cx=\"95\" cy=\"80\" r=\"24\" fill=\"#e7aa55\"/><circle cx=\"205\" cy=\"80\" r=\"24\" fill=\"#e7aa55\"/><path d=\"M90 125 130 135M170 135 210 125\" stroke=\"#43251b\" stroke-width=\"10\"/><ellipse cx=\"150\" cy=\"190\" rx=\"50\" ry=\"38\" fill=\"#ffe0a0\"/><path d=\"M130 170H170L150 190Z\" fill=\"#43251b\"/><path d=\"M150 190V205M125 210Q150 230 175 210\" stroke=\"#43251b\" fill=\"none\" stroke-width=\"5\"/>","money":"<g transform=\"rotate(-15 150 150)\"><rect x=\"45\" y=\"75\" width=\"210\" height=\"135\" rx=\"12\" fill=\"#267b4d\" stroke=\"#c5ffc5\" stroke-width=\"6\"/><rect x=\"60\" y=\"90\" width=\"180\" height=\"105\" rx=\"8\" fill=\"none\" stroke=\"#9ee8a8\" stroke-width=\"4\"/><circle cx=\"150\" cy=\"142\" r=\"40\" fill=\"url(#gold)\"/><text x=\"150\" y=\"158\" text-anchor=\"middle\" font-size=\"48\" fill=\"#725014\">₺</text></g>","heart":"<path d=\"M150 255 45 145Q-5 45 80 40Q130 40 150 90Q170 40 220 40Q305 45 255 145Z\" fill=\"url(#red)\"/>"},giftDefs="<defs><linearGradient id=\"gold\" x2=\"1\" y2=\"1\"><stop stop-color=\"#fff6b0\"/><stop offset=\".5\" stop-color=\"#e8a32a\"/><stop offset=\"1\" stop-color=\"#75400a\"/></linearGradient><linearGradient id=\"gem\" x2=\"1\" y2=\"1\"><stop stop-color=\"#eaffff\"/><stop offset=\".5\" stop-color=\"#39bfff\"/><stop offset=\"1\" stop-color=\"#3635bd\"/></linearGradient><linearGradient id=\"metal\" x2=\"1\" y2=\"1\"><stop stop-color=\"#fff\"/><stop offset=\".5\" stop-color=\"#aabbd0\"/><stop offset=\"1\" stop-color=\"#47516d\"/></linearGradient><linearGradient id=\"red\" x2=\"1\" y2=\"1\"><stop stop-color=\"#ff9caa\"/><stop offset=\".45\" stop-color=\"#ef234d\"/><stop offset=\"1\" stop-color=\"#650d32\"/></linearGradient></defs>";const giftNames={rose:'Gül',heart:'Kalp',diamond:'Elmas',money:'Para yağmuru',crown:'Taç',rocket:'Roket',lion:'Aslan',car:'Spor araba',jet:'Jet'};
let audio;const mute=document.createElement('button');mute.textContent='Ses: Açık';mute.setAttribute('aria-pressed','false');let muted=true;mute.textContent='Hediye sesi: Kapalı';mute.setAttribute('aria-pressed','true');mute.onclick=()=>{muted=!muted;mute.textContent=muted?'Hediye sesi: Kapalı':'Hediye sesi: Açık';mute.setAttribute('aria-pressed',String(muted));if(muted&&audio)audio.suspend();if(!muted){const AC=window.AudioContext||window.webkitAudioContext;if(AC){audio=audio||new AC();audio.resume().catch(()=>{})}}};mute.hidden=true;function playGift(id){if(muted)return;try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;audio=audio||new AC();audio.resume().catch(()=>{});const notes={rose:[523,659,784],heart:[440,554,659],diamond:[784,1047,1319],money:[660,880,660,1047],crown:[392,523,659,784],rocket:[220,330,660,880],lion:[110,165,220,330],car:[130,195,260,390],jet:[180,270,405,810]}[id]||[440];notes.forEach((hz,i)=>{const t=audio.currentTime+i*.14,o=audio.createOscillator(),g=audio.createGain();o.type='sine';o.frequency.setValueAtTime(hz,t);g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.07,t+.035);g.gain.exponentialRampToValueAtTime(.0001,t+.28);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.3)})}catch(e){}}
let modelsPromise;
function giftModels() {
  if (!modelsPromise) modelsPromise = import('/live-gift-models.js').catch(() => null);
  return modelsPromise;
}
const giftSeen = new Set();
let giftOverlay;
function renderGift(event) {
  const { gift, id, sender, member } = event;
  if (!Object.hasOwn(giftArt, gift) || typeof id !== 'string' || giftSeen.has(id)) return;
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
  const poster = document.createElement('div');
  poster.style.cssText = 'width:100%;height:100%;display:grid;place-items:center;background:#101322';
  // Gift art is defined in the fixed local catalog.
  poster.innerHTML = '<svg viewBox="0 0 300 300" style="width:90%">' + giftDefs + giftArt[gift] + '</svg>';
  stage.append(poster);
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
    setTimeout(() => overlay.remove(), 2800);
    return;
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = '/gift-videos/' + gift + '.mp4';
  video.setAttribute('aria-hidden', 'true');
  stage.append(video);
  video.addEventListener('playing', () => { poster.hidden = true; }, { once: true });
  video.addEventListener('ended', () => overlay.remove(), { once: true });
  const fallback = () => {
    video.remove();
    giftModels().then(models => {
      if (!models || !overlay.isConnected) return;
      try { models.play(gift, poster, 3000, false); } catch {}
    });
  };
  video.play().catch(fallback);
  setTimeout(() => overlay.remove(), 6500);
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
    el('giftBalance').textContent = 'Bakiye: ' + data.balance + ' jeton';
    el('giftLevelStatus').hidden = !data.progress;
    if (data.progress) el('giftLevelStatus').textContent = 'Seviye ' + data.progress.level + ' · ' +
      (data.progress.level >= data.progress.maxLevel ? 'En yüksek seviye' :
        data.progress.xp + ' XP · Sonraki seviye için ' + (100 - data.progress.xp % 100) + ' XP');
    catalog.replaceChildren();
    for (const [id, name] of Object.entries(giftNames)) {
      const cost = data.admin || id === 'rose' ? 0 : data.gifts[id];
      const button = node('button');
      // The SVG fragments come from the fixed, local gift catalog.
      button.innerHTML = '<svg viewBox="0 0 300 300" aria-hidden="true">' +
        giftDefs.replaceAll('id="', 'id="' + id + '-') +
        giftArt[id].replaceAll('url(#', 'url(#' + id + '-') + '</svg>';
      button.append(document.createTextNode(name + ' · ' + (cost ? cost + ' jeton' : 'Ücretsiz')));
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
      giftModels().then(models => {
        if (!models || !button.isConnected) return;
        try {
          const image = node('img');
          image.alt = '';
          image.src = models.thumbnail(id);
          button.querySelector('svg')?.replaceWith(image);
        } catch {}
      });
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
