'use strict';

(()=>{
  let activeRoom='',inbox=[],loading=false,sessionChecked=false;
  const dialog=document.createElement('dialog');
  dialog.style.cssText='width:min(92vw,460px);max-height:75vh;overflow:auto;background:#251b37;color:#fff;padding:18px;border:1px solid #a984da;border-radius:15px';
  const title=document.createElement('h2');
  const feedback=document.createElement('p');feedback.setAttribute('role','status');
  const list=document.createElement('div');
  function button(label,action){
    const node=document.createElement('button');node.type='button';node.textContent=label;
    node.style.cssText='margin:4px;padding:8px;color:#fff;background:#51338b;border:1px solid #a984da;border-radius:8px;cursor:pointer';
    node.onclick=async()=>{
      node.disabled=true;feedback.textContent='';
      try{await action()}
      catch(error){feedback.textContent=error.message}
      finally{node.disabled=false}
    };
    return node;
  }
  dialog.append(title,button('Kapat',()=>dialog.close()),feedback,list);
  document.body.append(dialog);
  const inboxButtons=[...document.querySelectorAll('[data-room-inbox]')];
  const combined=[...document.querySelectorAll('[data-room-invitations]')];
  const actions=document.createElement('nav');
  actions.setAttribute('aria-label','Davet işlemleri');
  const receivedButton=button('Gelen davetler',()=>openInbox(true));
  const sendButton=button('Arkadaş davet et',()=>openSend(true));
  actions.append(receivedButton,sendButton);
  actions.hidden=true;
  dialog.insertBefore(actions,feedback);
  const indicator=button('Yeni oda daveti',()=>{show('inbox','Oda davetleri');renderInbox();refresh();indicator.disabled=false});
  indicator.hidden=true;
  indicator.style.cssText+=';position:fixed;top:calc(64px + env(safe-area-inset-top));right:12px;z-index:1001;box-shadow:0 3px 16px #0008';
  if(inboxButtons.length&&!combined.length)document.body.append(indicator);
  let mode='';
  async function api(path,data){
    const response=await fetch(path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{cache:'no-store'});
    if(response.status===401)throw Object.assign(new Error('Oda davetleri için giriş yap.'),{status:401});
    const result=await response.json();
    if(!response.ok)throw Error(result.error);
    return result;
  }
  const invitations=data=>api('/room-invitations',data);
  function href(room){
    return (room.startsWith('voice-')?'/sesli-odalar?room=':'/canli?room=')+encodeURIComponent(room);
  }
  let renderedInbox;
  function renderInbox(){
    renderedInbox=JSON.stringify(inbox);
    list.replaceChildren();
    if(!inbox.length)list.textContent='Bekleyen oda davetin yok.';
    for(const invite of inbox){
      const row=document.createElement('p');
      row.textContent=invite.sender_name+(invite.room.startsWith('voice-')?' · Sesli oda ':' · Canlı yayın ');
      const dismiss=()=>invitations({action:'dismiss',room:invite.room,target:invite.sender});
      row.append(button('Katıl',async()=>{await dismiss();location.assign(href(invite.room))}),
        button('Reddet',async()=>{await dismiss();await refresh()}));
      list.append(row);
    }
  }
  async function refresh(){
    if(loading||document.hidden||(!inboxButtons.length&&!combined.length))return;
    loading=true;
    try{
      inbox=await invitations();
      sessionChecked=true;
      indicator.hidden=!inbox.length;
      indicator.textContent='✉ Oda daveti ('+inbox.length+')';
      for(const node of inboxButtons){
        node.hidden=false;node.textContent='✉ Oda davetleri'+(inbox.length?' ('+inbox.length+')':'');
      }
      for(const node of combined){
        node.hidden=false;
        node.textContent=inbox.length?'✉ '+inbox.length:'✉';
        node.setAttribute('aria-label',inbox.length?'Davetler, '+inbox.length+' gelen davet':'Davetler');
      }
      if(mode==='inbox'&&dialog.open){
        const next=JSON.stringify(inbox);
        if(next!==renderedInbox)renderInbox();
      }
    }catch(error){
      if(error.status===401){
        indicator.hidden=true;
        for(const node of [...inboxButtons,...combined])node.hidden=true;
        if(mode==='inbox'&&dialog.open)dialog.close();
      }else if(mode==='inbox'&&dialog.open)feedback.textContent=error.message;
    }finally{loading=false}
  }
  function show(which,heading,useCombined=false){
    actions.hidden=!useCombined;
    sendButton.disabled=!activeRoom;
    receivedButton.setAttribute('aria-pressed',String(which==='inbox'));
    sendButton.setAttribute('aria-pressed',String(which==='send'));
    mode=which;title.textContent=heading;feedback.textContent='';list.replaceChildren();
    if(!dialog.open)dialog.showModal();
  }
  function openInbox(useCombined=false){
    show('inbox',useCombined?'Davetler':'Oda davetleri',useCombined);
    renderInbox();refresh();
  }
  for(const node of inboxButtons)node.onclick=()=>openInbox();
  for(const node of combined)node.onclick=()=>openInbox(true);
  async function openSend(useCombined=false){
    const room=activeRoom;
    if(!room)return;
    show('send',useCombined?'Davetler':'Arkadaşını davet et',useCombined);
    list.textContent='Arkadaşlar yükleniyor…';
    try{
      const friends=(await api('/member-social/friends')).filter(friend=>friend.state==='friends');
      if(!dialog.open||mode!=='send'||room!==activeRoom)return;
      list.replaceChildren();
      if(!friends.length)list.textContent='Önce bir üyeyle arkadaş ol.';
      for(const friend of friends)list.append(button(friend.name,async()=>{
        if(room!==activeRoom)throw Error('Oda bağlantısı kapandı.');
        const result=await invitations({action:'send',room,target:friend.id});
        feedback.textContent=result.sent?friend.name+' davet edildi.':'Bu arkadaşına zaten oda daveti gönderdin.';
      }));
    }catch(error){list.replaceChildren();feedback.textContent=error.message}
  }
  window.partygoRoomInvitations={setRoom(name){
    if(activeRoom!==name&&mode==='send'&&dialog.open)dialog.close();
    activeRoom=name;
    sendButton.disabled=!name;
    if(!sessionChecked)refresh();
  }};
  document.addEventListener('visibilitychange',refresh);
  addEventListener('pageshow',refresh);
  setInterval(refresh,8000);
  refresh();
})();
