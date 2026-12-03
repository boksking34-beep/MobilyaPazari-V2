'use strict';
(() => {
  const byId=id=>document.getElementById(id);
  const elements={
    scope:byId('staff-scope'), title:byId('staff-title'), role:byId('staff-role'), notice:byId('staff-notice'),
    login:byId('staff-login'), retry:byId('staff-retry'), ban:byId('staff-ban'), roles:byId('staff-roles'),
    management:byId('staff-management'), coins:byId('staff-coins'), list:byId('staff-list'), empty:byId('staff-empty'), dialog:byId('staff-confirm')
  };
  let staffRole=null,busy=false;
  const banForm=byId('ban-form'),roleForm=byId('role-form');
  const banResult=byId('ban-result'),roleResult=byId('role-result');
  const coinsForm=byId('coins-form'),coinsResult=byId('coins-result');
  const coinsRecipientInput=byId('coins-recipient-id'),coinsAmountInput=byId('coins-amount');
  const pendingKey='partygo-management-coin-retry-v1';
  let pendingTransfer=null,coinsRestored=false;
  const validId=id=>/^[1-9][0-9]{0,18}$/.test(id)&&BigInt(id)<=9223372036854775807n;
  const feedback=(element,message,error=false)=>{
    element.dataset.error=String(error);
    element.textContent=message;
  };
  async function request(action,data,base='/api/staff/'){
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),12000);
    try{
      const opts={cache:'no-store',credentials:'same-origin',signal:controller.signal};
      if(data!==undefined)Object.assign(opts,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      const response=await fetch(base+action,opts);
      const payload=await response.json().catch(()=>null);
      if(!response.ok||!payload){
        const error=new Error(payload?.error||'İşlem doğrulanamadı. Tekrar dene.');
        error.status=response.status;
        throw error;
      }
      return payload;
    }catch(error){
      if(controller.signal.aborted)throw new Error('Bağlantı zaman aşımına uğradı. İşlem durumunu kontrol et.');
      throw error;
    }finally{clearTimeout(timeout);}
  }
  function clearAccess(error){
    staffRole=null;
    elements.title.textContent='Personel paneli';
    document.title='Personel paneli · PartyGo';
    elements.role.hidden=elements.ban.hidden=elements.roles.hidden=elements.management.hidden=elements.coins.hidden=true;
    elements.login.hidden=error.status!==401;
    elements.retry.hidden=[401,403].includes(error.status);
    const message=error.status===401?'Personel paneli için giriş yapmalısın.':
      error.status===403?'Bu panel yalnızca ADMİN ve Yönetim hesaplarına açıktır.':'Personel yetkileri kontrol edilemedi.';
    elements.scope.textContent=message;
    feedback(elements.notice,error.status!==401&&error.status!==403?(error.message||'Bağlantıyı kontrol et.'):'',true);
  }
  function drawRoles(all){
    elements.list.replaceChildren();
    const active=Array.isArray(all)?all.filter(item=>item?.active===true&&validId(String(item.publicId))):[];
    elements.empty.hidden=active.length>0;
    for(const member of active){
      const row=document.createElement('li'),name=document.createElement('span'),button=document.createElement('button');
      name.textContent=(member.username||'Üye')+' · Üye No: '+member.publicId;
      button.type='button';
      button.textContent='Yetkiyi kaldır';
      button.setAttribute('aria-label',(member.username||'Üye')+' için ADMİN yetkisini kaldır');
      button.addEventListener('click',()=>{
        if(!busy&&staffRole==='management')changeRole(String(member.publicId),false,member.username);
      });
      row.append(name,button);
      elements.list.append(row);
    }
  }
  async function loadState(){
    elements.retry.disabled=true;
    try{
      const state=await request('state');
      if(!['moderator','management'].includes(state.role))throw Object.assign(new Error(),{status:403});
      staffRole=state.role;
      const management=staffRole==='management';
      const title=management?'Yönetim paneli':'ADMİN paneli';
      elements.title.textContent=title;
      document.title=title+' · PartyGo';
      elements.scope.textContent=management?
        'ADMİN yetkisini yönetebilir ve üye ya da ADMİN hesaplarına geçici hesap yasağı uygulayabilirsin.':
        'Yalnızca normal üyelere 2 veya 24 saatlik hesap yasağı uygulayabilirsin. ADMİN veya Yönetim hesaplarını yasaklayamaz, yetki veremezsin.';
      elements.role.textContent=management?'♛ YÖNETİM':'ADMİN';
      elements.role.dataset.role=staffRole;
      elements.role.hidden=elements.ban.hidden=false;
      elements.management.hidden=elements.roles.hidden=elements.coins.hidden=!management;
      elements.login.hidden=elements.retry.hidden=true;
      feedback(elements.notice,'');
      if(management){drawRoles(state.moderators);restorePendingTransfer();}
      return true;
    }catch(error){clearAccess(error);return false;}
    finally{elements.retry.disabled=false;}
  }
  function ask(title,text,approve,destructive){
    const dial=elements.dialog;
    if(typeof dial.showModal!=='function')return Promise.resolve(window.confirm(text));
    return new Promise(resolve=>{
      byId('confirm-title').textContent=title;
      byId('confirm-text').textContent=text;
      const approveButton=byId('confirm-approve');
      approveButton.textContent=approve;
      approveButton.classList.toggle('danger',destructive);
      dial.returnValue='cancel';
      dial.addEventListener('close',()=>resolve(dial.returnValue==='approve'),{once:true});
      dial.showModal();
    });
  }
  function setBusy(value){
    busy=value;
    for(const button of document.querySelectorAll('#staff-ban button,#staff-roles button,#staff-coins button'))button.disabled=value;
  }
  function writeFailure(slot,error){
    if(error.status===401){clearAccess(error);return;}
    feedback(slot,error.message||'İşlem tamamlanamadı.',true);
  }
  banForm.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy||!staffRole)return;
    const publicId=banForm.elements.publicId.value.trim(),hours=Number(banForm.elements.hours.value);
    if(!validId(publicId)||![2,24].includes(hours)){feedback(banResult,'Geçerli bir üye numarası ve süre seç.',true);return;}
    const returnFocus=event.submitter;
    setBusy(true);
    feedback(banResult,'');
    try{
      if(!await ask('Hesap yasağını onayla',
        'Üye No '+publicId+' için '+hours+' saatlik yasağı uygulamak üzeresin. Bu süre boyunca üye hesabını kullanamaz.',
        'Yasağı uygula',true))return;
      const result=await request('ban',{publicId,hours});
      const expiry=new Date(result.expiresAt);
      if(!Number.isFinite(expiry.getTime()))throw new Error('Yasak bitiş zamanı doğrulanamadı.');
      const local=new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',dateStyle:'medium',timeStyle:'short'}).format(expiry);
      feedback(banResult,(result.username||'Üye')+' (Üye No: '+result.publicId+') yasaklandı. Bitiş: '+local+' (Türkiye saati).');
      banForm.reset();
    }catch(error){writeFailure(banResult,error);}
    finally{setBusy(false);if(staffRole)returnFocus?.focus();}
  });
  async function changeRole(publicId,active,name){
    if(busy||staffRole!=='management')return;
    if(!validId(publicId)){feedback(roleResult,'Geçerli bir üye numarası gir.',true);return;}
    const returnFocus=document.activeElement;
    setBusy(true);
    feedback(roleResult,'');
    try{
      const who=name?name+' (Üye No: '+publicId+')':'Üye No '+publicId;
      if(!await ask(active?'ADMİN yetkisi ver':'ADMİN yetkisini kaldır',
        active?who+' normal üyelere geçici hesap yasağı uygulayabilecek.':who+' artık ADMİN işlemlerini kullanamayacak.',
        active?'Yetki ver':'Yetkiyi kaldır',!active))return;
      const result=await request('role',{publicId,active});
      feedback(roleResult,(result.username||'Üye')+' (Üye No: '+result.publicId+') için ADMİN yetkisi '+(result.active?'verildi.':'kaldırıldı.'));
      roleForm.reset();
      await loadState();
    }catch(error){writeFailure(roleResult,error);}
    finally{
      setBusy(false);
      if(staffRole==='management')(returnFocus?.isConnected?returnFocus:byId('role-id')).focus();
    }
  }
  roleForm.addEventListener('submit',event=>{
    event.preventDefault();
    const action=event.submitter?.value;
    if(action!=='grant'&&action!=='revoke')return;
    changeRole(roleForm.elements.publicId.value.trim(),action==='grant');
  });
  const validAmount=value=>/^[1-9][0-9]{0,9}$/.test(value)&&BigInt(value)<=1000000000n;
  const coinCount=value=>BigInt(value).toLocaleString('tr-TR');
  const coinApi=(action,data)=>request(action,data,'/api/management-coins/');
  function savePendingTransfer(pending){
    pendingTransfer=pending;
    try{
      if(pending)sessionStorage.setItem(pendingKey,JSON.stringify(pending));
      else sessionStorage.removeItem(pendingKey);
    }catch{}
  }
  function restorePendingTransfer(){
    if(coinsRestored)return;
    coinsRestored=true;
    try{
      const pending=JSON.parse(sessionStorage.getItem(pendingKey)||'null');
      if(!pending||!validId(pending.publicId)||!validAmount(pending.amount)||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(pending.requestId))return;
      pendingTransfer=pending;
      coinsRecipientInput.value=pending.publicId;
      coinsAmountInput.value=pending.amount;
      feedback(coinsResult,'Önceki gönderim doğrulanamadı. Aynı alıcı ve tutarla yeniden deneyebilirsin; ikinci kez jeton eklenmez.',true);
    }catch{}
  }
  coinsForm.addEventListener('input',()=>{
    if(pendingTransfer&&(coinsRecipientInput.value.trim()!==pendingTransfer.publicId||
        coinsAmountInput.value.trim()!==pendingTransfer.amount))savePendingTransfer(null);
    feedback(coinsResult,'');
  });
  coinsForm.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy||staffRole!=='management')return;
    const publicId=coinsRecipientInput.value.trim(),amount=coinsAmountInput.value.trim();
    if(!validId(publicId)||!validAmount(amount)){
      feedback(coinsResult,'Geçerli bir üye numarası ve 1–1.000.000.000 arasında tam sayı jeton miktarı gir.',true);
      return;
    }
    const focusTarget=event.submitter||byId('coins-review');
    let submitted=false;
    setBusy(true);
    coinsRecipientInput.readOnly=coinsAmountInput.readOnly=true;
    feedback(coinsResult,'Alıcı kontrol ediliyor…');
    try{
      if(pendingTransfer&&(pendingTransfer.publicId!==publicId||pendingTransfer.amount!==amount))savePendingTransfer(null);
      const recipient=await coinApi('recipient?id='+encodeURIComponent(publicId));
      if(String(recipient.publicId)!==publicId||typeof recipient.username!=='string'||!recipient.username.trim()){
        throw new Error('Alıcı kimliği doğrulanamadı. Jeton gönderilmedi.');
      }
      const label=recipient.username+' (Üye No: '+publicId+')';
      feedback(coinsResult,'Alıcı: '+label+'.');
      if(!await ask('Jeton gönderimini onayla',
        label+' hesabına '+coinCount(amount)+' PartyGo jetonu eklenecek. Onay verirsen bakiye hemen artar.',
        'Jetonları gönder',true)){
        feedback(coinsResult,'Gönderim iptal edildi.');
        return;
      }
      const requestId=pendingTransfer?.requestId||globalThis.crypto.randomUUID();
      savePendingTransfer({publicId,amount,requestId});
      submitted=true;
      feedback(coinsResult,'Jetonlar gönderiliyor…');
      const result=await coinApi('transfer',{publicId,amount,requestId});
      if(String(result.publicId)!==publicId||result.amount!==amount||
          typeof result.balance!=='string'||!/^[0-9]{1,19}$/.test(result.balance)){
        throw new Error('Gönderim sonucu doğrulanamadı.');
      }
      savePendingTransfer(null);
      coinsForm.reset();
      feedback(coinsResult,(result.alreadyApplied?'Önceki gönderim doğrulandı. ':'')+
        (result.username||recipient.username)+' (Üye No: '+publicId+') hesabına '+coinCount(result.amount)+
        ' jeton eklendi. Yeni bakiye: '+coinCount(result.balance)+' jeton.');
    }catch(error){
      if(error.status===401){clearAccess(error);return;}
      const uncertain=submitted&&(!error.status||error.status<300||error.status>=500);
      feedback(coinsResult,uncertain?
        'Gönderim doğrulanamadı. Aynı alıcı ve tutarla yeniden deneyebilirsin; ikinci kez jeton eklenmez.':
        (error.message||'Jeton gönderilemedi.'),true);
    }finally{
      coinsRecipientInput.readOnly=coinsAmountInput.readOnly=false;
      setBusy(false);
      if(staffRole==='management')focusTarget.focus();
    }
  });
  elements.retry.addEventListener('click',loadState);
  loadState();
})();
