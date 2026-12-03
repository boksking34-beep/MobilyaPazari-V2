'use strict';

(()=>{
  const endpoint='/room-invitations';
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const validRoom=room=>typeof room==='string'&&(room==='voice-feedback'||
    (room.startsWith('voice-')&&uuid.test(room.slice(6)))||(room.startsWith('seller-')&&uuid.test(room.slice(7))));
  const keyOf=item=>JSON.stringify([item.sender,item.room,item.invite_version||'']);
  let viewer=null,inbox=[],state='idle',error='',flight=null,generation=0,revision=0;
  const marking=new Set();
  const subscribers=new Set();

  async function api(path,data){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8500);
    try{
      const response=await fetch(path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:controller.signal}:
        {cache:'no-store',signal:controller.signal});
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result)throw Object.assign(new Error(result?.error||'Oda davetlerine bağlanılamadı.'),{status:response.status});
      return result;
    }catch(err){
      if(controller.signal.aborted)throw new Error('Bağlantı zaman aşımına uğradı. Tekrar dene.');
      throw err;
    }finally{clearTimeout(timer);}
  }
  function snapshot(){return {items:inbox.slice(),state,error};}
  function publish(){for(const sub of subscribers)sub(snapshot());}
  function roomHref(room){
    if(!validRoom(room))return '';
    return (room.startsWith('voice-')?'/sesli-odalar?room=':'/canli?room=')+encodeURIComponent(room);
  }
  function validInvite(item){
    return item&&uuid.test(item.sender)&&validRoom(item.room)&&typeof item.sender_name==='string';
  }
  function setViewer(memberId){
    if(!uuid.test(memberId||''))memberId=null;
    if(viewer===memberId)return;
    viewer=memberId;inbox=[];marking.clear();error='';
    generation++;revision=0;flight=null;state=viewer?'loading':'idle';
    publish();
    if(viewer)refresh();
  }
  function refresh(){
    if(flight)return flight;
    if(!viewer||document.hidden)return Promise.resolve();
    const expectedGeneration=generation,expectedRevision=revision;
    const pending=api(endpoint).then(result=>{
      if(generation!==expectedGeneration||revision!==expectedRevision)return;
      if(!Array.isArray(result))throw new Error('Oda davetlerine bağlanılamadı.');
      inbox=result.filter(validInvite);state='ready';error='';publish();
    }).catch(err=>{
      if(generation!==expectedGeneration||revision!==expectedRevision)return;
      if(err.status===401){inbox=[];state='idle';error='';}
      else{inbox=[];state='error';error=err.message||'Oda davetlerine bağlanılamadı.';}
      publish();
    }).finally(()=>{if(flight===pending)flight=null;});
    flight=pending;
    return pending;
  }
  async function markSeen(items){
    if(!viewer)return;
    const seen=items.filter(item=>item.unread===true&&typeof item.invite_version==='string'&&!marking.has(keyOf(item))).slice(0,50);
    if(!seen.length)return;
    const expected=generation,keys=new Set(seen.map(keyOf));
    for(const key of keys)marking.add(key);
    try{
      await api(endpoint,{action:'seen',invites:seen.map(({sender,room,invite_version})=>({sender,room,invite_version}))});
      if(expected!==generation)return;
      revision++;
      inbox=inbox.map(row=>keys.has(keyOf(row))?{...row,unread:false}:row);
      publish();
    }catch{}finally{
      if(expected===generation)for(const key of keys)marking.delete(key);
    }
  }
  async function actOnInvite(action,item){
    if(!viewer||!validInvite(item)||!['join','dismiss'].includes(action))return;
    const expected=generation,href=roomHref(item.room),key=keyOf(item);
    try{
      await api(endpoint,{action,room:item.room,target:item.sender,invite_version:item.invite_version});
    }catch(err){
      if(err.status===409||err.status===401)refresh();
      throw err;
    }
    if(expected!==generation)return;
    revision++;inbox=inbox.filter(row=>keyOf(row)!==key);publish();
    if(action==='join')location.assign(href);
  }
  function subscribe(listener){
    subscribers.add(listener);
    listener(snapshot());
    return ()=>subscribers.delete(listener);
  }

  const sendButtons=[...document.querySelectorAll('[data-room-invitations]')];
  let activeRoom='',closeSend=()=>{},openSend=()=>{};
  if(sendButtons.length){
    const dialog=document.createElement('dialog');
    dialog.setAttribute('aria-label','Arkadaşını odaya davet et');
    dialog.style.cssText='width:min(92vw,460px);max-height:75vh;overflow:auto;background:#251b37;color:#fff;padding:18px;border:1px solid #a984da;border-radius:15px';
    const title=document.createElement('h2');title.textContent='Arkadaşını davet et';
    const feedback=document.createElement('p');feedback.setAttribute('role','status');
    const list=document.createElement('div');
    function button(label,action){
      const node=document.createElement('button');node.type='button';node.textContent=label;
      node.style.cssText='margin:4px;padding:9px;color:#fff;background:#51338b;border:1px solid #a984da;border-radius:8px;cursor:pointer;min-height:44px';
      node.onclick=async()=>{
        node.disabled=true;feedback.textContent='';
        try{await action();}
        catch(err){if(dialog.open)feedback.textContent=err.message;}
        finally{node.disabled=false;}
      };
      return node;
    }
    const close=button('Kapat',()=>dialog.close());close.autofocus=true;
    dialog.append(title,close,feedback,list);
    document.body.append(dialog);
    closeSend=()=>{if(dialog.open)dialog.close();};
    let opening=0;
    dialog.addEventListener('close',()=>{opening++;});
    openSend=async ()=>{
      const room=activeRoom,request=++opening;
      if(!room||typeof dialog.showModal!=='function')return;
      dialog.showModal();feedback.textContent='';list.textContent='Arkadaşlar yükleniyor…';
      try{
        const result=await api('/member-social/friends');
        if(!dialog.open||request!==opening||room!==activeRoom)return;
        const friends=Array.isArray(result)?result.filter(friend=>friend.state==='friends'&&uuid.test(friend.id)):[];
        list.replaceChildren();
        if(!friends.length)list.textContent='Önce bir üyeyle arkadaş ol.';
        for(const friend of friends)list.append(button(friend.name||'PartyGo üyesi',async ()=>{
          if(room!==activeRoom)throw Error('Oda bağlantısı kapandı.');
          const result=await api(endpoint,{action:'send',room,target:friend.id});
          if(dialog.open&&request===opening)
            feedback.textContent=result.sent?(friend.name||'Üye')+' davet edildi.':'Davet zaten gönderilmiş veya bu üyeye şu anda gönderilemiyor.';
        }));
      }catch(err){if(dialog.open&&request===opening){list.replaceChildren();feedback.textContent=err.message;}}
    };
    for(const button of sendButtons){
      button.setAttribute('aria-label','Arkadaşını davet et');button.onclick=openSend;
    }
  }
  window.partygoRoomInvitations={setRoom(name){
    if(!validRoom(name))name='';
    if(activeRoom!==name)closeSend();
    activeRoom=name;
    for(const button of sendButtons){
      button.hidden=!name;
      button.textContent='✉';
    }
  },setViewer,refresh,markSeen,actOnInvite,subscribe,roomHref};
  document.addEventListener('visibilitychange',refresh);
  addEventListener('pageshow',refresh);
  setInterval(refresh,8000);
  window.dispatchEvent(new Event('partygo-room-invitations-ready'));
})();
