'use strict';
(() => {
  const el = id => document.getElementById(id);
  const message = el('message');
  const money = new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'});
  const time = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
  const labels = {pending:'Onay bekliyor',reported:'Onay bekliyor',approved:'Onaylandı',rejected:'Reddedildi'};
  const routes = {
    jeton: {list:'/live-gifts/admin/payments', decision:'/live-gifts/admin/review'},
    boost: {list:'/boost/admin-payments', approve:'/boost/approve', reject:'/boost/reject'},
  };
  let mode = 'waiting';
  let busy = false;
  const data = {};

  function element(tag,text,className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  async function api(path, body) {
    const response = await fetch(path,body === undefined ? {} : {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'İşlem tamamlanamadı.');
    return result;
  }

  function button(label, action, primary = false) {
    const item = element('button',label,primary ? 'primary' : '');
    item.type = 'button';
    item.onclick = action;
    return item;
  }

  async function displayReceipt(id) {
    try {
      const result = await api('/live-gifts/admin/receipt?id=' + encodeURIComponent(id));
      if (typeof result.receipt !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(result.receipt))
        throw Error('Dekont bulunamadı.');
      el('receipt').src = result.receipt;
      el('receiptDialog').showModal();
    } catch (error) { message.textContent=error.message; }
  }

  function review(kind, order, approve) {
    if (busy || el('review').open) return;
    const gift = kind === 'jeton';
    const amount = money.format(gift ? order.amount_kurus/100 : order.amount);
    const dialog = el('review');
    el('reviewTitle').textContent = approve ? 'Ödemeyi onayla' : 'Ödemeyi reddet';
    el('reviewBody').textContent = approve ? amount + ' tutarındaki havale banka hareketlerinde doğrulandı mı? ' +
      (gift ? order.coins + ' jeton üyenin bakiyesine yüklenecek.' :
        'İlan ' + order.days + ' gün öne çıkarılacak.') : 'Bu ödeme bildirimi reddedilsin mi?';
    el('reviewAction').textContent = approve ? 'Doğruladım, onayla' : 'Reddet';
    el('reviewAction').className = approve ? 'primary' : '';
    dialog.returnValue = 'cancel';
    dialog.addEventListener('close',async () => {
      if (dialog.returnValue !== 'confirm') return;
      busy = true;
      render();
      let resultMessage;
      try {
        await api(gift ? routes.jeton.decision : (approve ? routes.boost.approve : routes.boost.reject),
          gift ? {id:order.id,approve} : {id:order.id});
        resultMessage = approve ? (gift ? 'Onaylandı ve jetonlar yüklendi.' : 'Onaylandı ve ilan öne çıkarıldı.') :
          'Ödeme bildirimi reddedildi.';
      } catch (error) { resultMessage = error.message; }
      await load(resultMessage);
    },{once:true});
    dialog.showModal();
  }

  function render() {
    for (const kind of Object.keys(routes)) {
      const holder = el(kind);
      const list = data[kind]?.[mode] || [];
      holder.replaceChildren();
      if (!data[kind]) { holder.append(element('p','Ödeme listesi yüklenemedi.')); continue; }
      if (!list.length) { holder.append(element('p',mode==='waiting'?'Bekleyen ödeme yok.':'Kayıt yok.')); continue; }
      for (const order of list) {
        const gift = kind==='jeton';
        const card = element('article');
        card.append(element('h3',gift ? order.coins+' jeton' : (order.title||'İlan bulunamadı')+' · '+order.days+' gün'),
          element('p',money.format(gift?order.amount_kurus/100:order.amount)+' · '+labels[order.status]),
          element('p','Üye ID '+(order.public_id||order.user_id||'—')+(order.payer_email?' · '+order.payer_email:''),'metadata'),
          element('p',(gift?'Banka işlem no ':'Havale açıklaması / sipariş no ')+(gift?order.payment_reference:order.id),'metadata'));
        if (order.created_at) card.append(element('p','Oluşturulma '+time.format(new Date(order.created_at)),'metadata'));
        if (order.expires_at) card.append(element('p','Öne çıkarma bitişi '+time.format(new Date(order.expires_at)),'metadata'));
        const actions = element('div',null,'actions');
        if (gift && order.has_receipt) actions.append(button('Dekontu aç',()=>displayReceipt(order.id)));
        if (mode==='waiting') {
          const approve = button('Onayla',()=>review(kind,order,true),true);
          const reject = button('Reddet',()=>review(kind,order,false));
          approve.disabled = busy || (!gift && !order.can_apply);
          reject.disabled = busy;
          actions.append(approve,reject);
          if (!gift && !order.can_apply) card.append(element('p','İlan mevcut veya üyeye ait olduğunda öne çıkarma uygulanabilir.'));
        }
        if (actions.childElementCount) card.append(actions);
        holder.append(card);
      }
    }
  }

  async function load(resultMessage = '') {
    busy=true;
    el('refresh').disabled=true;
    message.textContent=resultMessage||'Ödemeler yükleniyor…';
    try {
      const results = await Promise.allSettled(Object.values(routes).map(route=>api(route.list)));
      const errors=[];
      Object.keys(routes).forEach((kind,index)=>{
        const result=results[index];
        if (result.status==='fulfilled') data[kind]=result.value;
        else { delete data[kind]; errors.push(result.reason.message); }
      });
      if (errors.length) message.textContent=[resultMessage,...new Set(errors)].filter(Boolean).join(' · ');
      else if (!resultMessage) message.textContent='';
    } finally {
      busy=false;
      el('refresh').disabled=false;
      el('waiting').textContent='Bekleyenler ('+Object.values(data).reduce((count,item)=>count+item.waiting.length,0)+')';
      render();
    }
  }

  for (const tab of ['waiting','recent']) el(tab).onclick=()=>{
    mode=tab;
    for (const item of ['waiting','recent']) el(item).setAttribute('aria-pressed',String(item===tab));
    render();
  };
  el('refresh').onclick=()=>{if(!busy)load()};
  const grantForm=el('entryGrantForm');
  if(grantForm)grantForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const member=el('entryGrantMember'), tier=el('entryGrantTier'), button=el('entryGrantSend'), status=el('entryGrantStatus');
    const publicId=member.value.trim(), selected=tier.value;
    const label=tier.selectedOptions[0]?.textContent;
    if(button.disabled||!grantForm.reportValidity()||!selected)return;
    button.disabled=member.disabled=tier.disabled=true;
    status.textContent='Giriş efekti tanımlanıyor…';
    try{
      const grant=await api('/yonetim/giris-efektleri/ver',{publicId,tier:selected});
      status.textContent='Üye '+grant.publicId+' · '+label+' · Bitiş: '+time.format(new Date(grant.expiresAt));
      grantForm.reset();
    }catch(error){status.textContent=error.message;}
    finally{button.disabled=member.disabled=tier.disabled=false;}
  });

  el('receiptDialog').addEventListener('close',()=>el('receipt').removeAttribute('src'));
  load();
})();
