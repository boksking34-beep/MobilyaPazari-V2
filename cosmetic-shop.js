(() => {
  'use strict';
  const $ = (name) => document.getElementById(name);
  const names = { frame:'Avatar çerçeveleri', voice:'Ses balonları', name:'İsim girişleri' };
  const kind = { frame:'Avatar çerçevesi', voice:'Konuşma halkası', name:'İsim giriş efekti' };
  const copy = {
    frame:'Profil fotoğrafının çevresinde görünür.',
    voice:'Odada konuşurken avatarının çevresinde canlanır. Mikrofon sesini değiştirmez.',
    name:'Sesli veya canlı odaya girdiğinde kullanıcı adını kısa süre öne çıkarır. Video girişlerinden bağımsızdır.'
  };
  const choices = new Set(['frame-violet','frame-royal','frame-ember','voice-stardust','voice-aurora','name-dusk','name-emerald','name-solar']);
  const numerals = new Intl.NumberFormat('tr-TR');
  const money = (n) => numerals.format(n)+' jeton';
  let state, category='all', mine=false, selection=null, busy=false, trigger=null;
  const dialog = $('confirm-dialog');

  function el(tag, value, classes) {
    const node=document.createElement(tag);
    if(value)node.textContent=value;
    if(classes)node.className=classes;
    return node;
  }
  function button(value, cls, action) {
    const b=el('button',value,cls);b.type='button';b.onclick=()=>action(b);return b;
  }
  async function api(action, body) {
    const res=await fetch('/api/cosmetics/'+action, body===undefined ?
      {cache:'no-store'} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await res.json().catch(()=>({}));
    if(!res.ok)throw Object.assign(new Error(result.error||'Bağlantı kurulamadı. Tekrar dene.'),{status:res.status});
    return result;
  }
  function visual(item, label='PartyGo Üyesi') {
    const section=el('div','','art art-'+item.category+' tone-'+item.id);
    section.setAttribute('aria-hidden','true');
    if(item.category==='name') {
      section.append(el('div',label,'pg-cosmetic-name pg-'+item.id));
    } else {
      const avatar=el('div','','preview-avatar');
      const logo=el('img');logo.alt='';logo.src='/icon-192.png';
      avatar.append(logo,el('span','','pg-cosmetic-'+item.category+' pg-'+item.id));section.append(avatar);
    }
    return section;
  }
  function paint() {
    $('retry').hidden=true;
    const signed=state.balance!=null;
    $('wallet').hidden=!signed;$('signin').hidden=signed;
    $('inventory').hidden=!signed;
    if(!signed)mine=false;
    $('inventory').setAttribute('aria-pressed',String(mine));
    if(signed)$('balance').textContent=state.unlimitedCoins?'Sınırsız jeton':money(state.balance);
    const walletAction=$('wallet').querySelector('a');
    walletAction.href=state.unlimitedCoins?'/personel-paneli':'/jeton-al';
    walletAction.textContent=state.unlimitedCoins?'Jeton aktar':'Jeton al';
    $('list-title').textContent=mine?'Koleksiyonum':category==='all'?'Öne çıkan efektler':names[category];
    document.querySelectorAll('[data-category]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.category===category)));
    const owned=new Set(state.owned||[]), equipped=state.equipped||{};
    const cards=(state.items||[]).filter(item=>choices.has(item.id)&&(category==='all'||item.category===category)&&(!mine||owned.has(item.id)));
    $('count').textContent=cards.length+' efekt';
    $('cards').replaceChildren();
    for(const item of cards) {
      const isOwned=owned.has(item.id), active=equipped[item.category]===item.id;
      const card=el('article','', 'card');card.dataset.itemId=item.id;
      const art=visual(item);
      const preview=button('', 'preview', b=>open('preview',item,b));
      preview.setAttribute('aria-label',item.name+' önizlemesi');preview.append(art);
      const body=el('div','','card-body');
      body.append(el('small',kind[item.category],'kind'),el('h3',item.name));
      const info=el('p',active?'Kullanımda':isOwned?'Koleksiyonunda':money(item.price),'price'+(isOwned?' owned':''));
      body.append(info);
      if(signed) {
        if(isOwned)body.append(button(active?'Çıkar':'Kullan',active?'quiet':'primary',b=>changeEquip(item,active,b)));
        else body.append(button(state.unlimitedCoins?'Koleksiyona ekle':'Satın al','primary',b=>open('buy',item,b)));
      } else {
        const signin=el('a','Giriş yap','primary');signin.href=$('signin').getAttribute('href');body.append(signin);
      }
      if(state.canGrant)body.append(button('Ücretsiz hediye et','quiet grant',b=>open('grant',item,b)));
      card.append(preview,body);$('cards').append(card);
    }
    if(!cards.length) {
      const empty=el('p',mine?'Bu kategoride henüz bir efektin yok.':'Bu kategoride henüz efekt yok.','empty');
      $('cards').append(empty);
      if(mine)$('cards').append(button('Mağazayı keşfet','quiet',()=>{mine=false;category='all';paint();}));
    }
  }
  async function load() {
    $('retry').hidden=true;$('status').textContent='Mağaza yükleniyor…';
    try {
      state=await api('shop');
      $('status').textContent='';paint();
    } catch(err) {
      $('status').textContent=err.message;
      if(err.status===401){$('signin').hidden=false;$('status').textContent='Efektleri görmek için PartyGo hesabınla giriş yap.';}
      else $('retry').hidden=false;
    }
  }
  function open(action,item,b) {
    if(busy)return;
    trigger=b;selection={action,item};$('dialog-error').textContent='';$('recipient').value='';
    $('dialog-art').replaceChildren(visual(item));
    $('confirm-title').textContent=item.name;
    $('dialog-copy').textContent=action==='buy' ? (state.unlimitedCoins?'Yönetim avantajı: Bakiyenden jeton düşmez. '+copy[item.category]:`Koleksiyonuna eklemek için bakiyenden ${money(item.price)} düşer. ${copy[item.category]}`) : action==='grant' ?
      'Efekt, seçtiğin üyenin koleksiyonuna eklenir. Hiçbir bakiyeden jeton düşmez.' : copy[item.category];
    $('recipient-label').hidden=action!=='grant';$('recipient').required=action==='grant';
    $('confirm').hidden=action==='preview';
    $('confirm').textContent=action==='grant'?'Ücretsiz gönder':state.unlimitedCoins?'Ücretsiz ekle':'Satın al · '+money(item.price);
    dialog.showModal();
    if(action==='grant')$('recipient').focus();else $('close').focus();
  }
  async function changeEquip(item,active,button) {
    if(busy)return;
    button.disabled=true;busy=true;
    try {
      state=await api('equip',{itemId:active?null:item.id,category:item.category});
      try { localStorage.setItem('partygo.cosmetics.changed',String(Date.now())); } catch {}
      paint();$('status').textContent=item.name+(active?' çıkarıldı.':' kullanıma açıldı.');
      $('cards').querySelector(`[data-item-id="${item.id}"] button:not(.preview)`)?.focus({preventScroll:true});
    } catch(err) {$('status').textContent=err.message;}
    finally {button.disabled=false;busy=false;}
  }
  $('action-form').onsubmit=async (event)=>{
    event.preventDefault();
    if(!selection||selection.action==='preview'||busy)return;
    const {action,item}=selection;
    busy=true;$('confirm').disabled=true;$('close').disabled=true;$('dialog-error').textContent='';
    try {
      const data={itemId:item.id};
      if(action==='grant')data.publicId=$('recipient').value.trim();
      state=await api(action,data);
      dialog.close();paint();
      $('cards').querySelector(`[data-item-id="${item.id}"] button:not(.preview)`)?.focus({preventScroll:true});
      $('status').textContent=action==='grant'?
        (state.alreadyOwned?'Bu efekt zaten üyenin koleksiyonunda.':item.name+' · '+data.publicId+' numaralı üyeye hediye edildi.') :
        (state.alreadyOwned?'Bu efekt zaten koleksiyonunda.':'Efekt koleksiyonuna eklendi. Karttaki “Kullan” düğmesiyle etkinleştirebilirsin.');
    } catch(err) {$('dialog-error').textContent=err.message;}
    finally {$('confirm').disabled=false;$('close').disabled=false;busy=false;}
  };
  $('close').onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('close',()=>{if(trigger?.isConnected)trigger.focus({preventScroll:true});trigger=null;selection=null;});
  document.querySelectorAll('[data-category]').forEach(b=>{b.onclick=()=>{if(!state||busy)return;category=b.dataset.category;paint();};});
  $('inventory').onclick=()=>{if(!state||busy)return;mine=!mine;category='all';$('status').textContent='';paint();};
  $('retry').onclick=load;
  load();
})();
