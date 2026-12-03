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
    const limit=20;
    const create=(tag,cls,label)=>{
      const node=document.createElement(tag);
      if(cls)node.className=cls;
      if(label)node.textContent=label;
      return node;
    };
    function control(cls,label){
      const node=create('button',cls,label);node.type='button';return node;
    }
    const dialog=create('dialog','pgRoomInvitePicker');
    dialog.id='roomInvitePicker';
    dialog.setAttribute('aria-labelledby','roomInvitePickerTitle');
    const shell=create('div','pgRoomInviteShell'),header=create('header','pgRoomInviteHeader');
    const mark=create('span','pgRoomInviteMark','✉');mark.setAttribute('aria-hidden','true');
    const titleWrap=create('div','pgRoomInviteTitleWrap');
    const title=create('h2','','Arkadaşlarını davet et');title.id='roomInvitePickerTitle';
    const subtitle=create('p','','Seçtiğin kişilere davet, Mesajlar üzerinden gider.');
    const close=control('pgRoomInviteClose','×');close.setAttribute('aria-label','Davet penceresini kapat');close.autofocus=true;
    titleWrap.append(title,subtitle);header.append(mark,titleWrap,close);
    const field=create('div','pgRoomInviteSearch');
    const searchIcon=create('span','pgRoomInviteSearchIcon');searchIcon.setAttribute('aria-hidden','true');
    const input=create('input','');
    input.type='search';input.placeholder='Arkadaş ara';input.autocomplete='off';input.maxLength=80;
    input.setAttribute('aria-label','Arkadaş ara');
    field.append(searchIcon,input);
    const toolbar=create('div','pgRoomInviteTools');
    const count=create('span','');
    const clear=control('pgRoomInviteClear','Seçimi temizle');
    toolbar.append(count,clear);
    const list=create('ul','pgRoomInviteList');
    list.setAttribute('aria-label','Arkadaş listesi');
    const empty=create('p','pgRoomInviteEmpty');
    const feedback=create('p','pgRoomInviteFeedback');
    feedback.setAttribute('role','status');feedback.setAttribute('aria-atomic','true');
    const retry=control('pgRoomInviteRetry','Tekrar dene');retry.hidden=true;
    const foot=create('footer','pgRoomInviteFooter');
    const hint=create('small','','Bir veya birden fazla arkadaş seçebilirsin.');
    const send=control('pgRoomInviteSend','Davet gönder');send.disabled=true;
    foot.append(hint,send);
    shell.append(header,field,toolbar,list,empty,feedback,retry,foot);
    dialog.append(shell);document.body.append(dialog);
    let opening=0,rows=new Map(),selected=new Set(),loadState='idle',busy=false;
    const delivered={sent:'Gönderildi',already_invited:'Davet bekliyor',in_room:'Zaten odada',ineligible:'Davet gönderilemedi'};
    const byName=value=>value.normalize('NFC').toLocaleLowerCase('tr-TR').replace(/ı/g,'i')
      .normalize('NFD').replace(/\p{Diacritic}/gu,'');
    const sorter=new Intl.Collator('tr',{sensitivity:'base',numeric:true});
    function nameParts(name){
      return [...name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]||'')].join('').toLocaleUpperCase('tr-TR')||'P';
    }
    function updateControls(){
      const query=byName(input.value.trim());
      let visible=0;
      for(const row of rows.values()){
        const match=!query||byName(row.name).includes(query);
        row.item.hidden=!match;if(match)visible++;
        row.check.checked=selected.has(row.id);
        row.check.disabled=busy||Boolean(row.outcome);
        row.label.classList.toggle('is-selected',row.check.checked);
        row.label.classList.toggle('is-finished',Boolean(row.outcome));
        row.status.textContent=delivered[row.outcome]||'';
        const hasOutcome=Boolean(row.outcome);
        if(row.status.hidden===hasOutcome)row.status.hidden=!hasOutcome;
      }
      list.hidden=!visible;toolbar.hidden=loadState!=='ready'||!rows.size;
      empty.hidden=Boolean(visible);
      empty.textContent=loadState==='loading'?'Arkadaşlar yükleniyor…':loadState==='error'?'Arkadaş listesi alınamadı.':
        !rows.size?'Henüz davet edebileceğin bir arkadaşın yok.':'Aramana uygun arkadaş bulunamadı.';
      retry.hidden=loadState!=='error';
      input.disabled=loadState!=='ready'||!rows.size||busy;
      clear.disabled=busy||!selected.size;
      count.textContent=selected.size+' kişi seçildi';
      send.disabled=busy||!selected.size;
      send.textContent=busy?'Davetler gönderiliyor…':selected.size>1?selected.size+' kişiye davet gönder':'Davet gönder';
    }
    function addFriend(friend){
      const id=friend.id.toLowerCase();
      const name=typeof friend.name==='string'&&friend.name.trim()?friend.name.trim().slice(0,120):'PartyGo üyesi';
      const item=create('li','pgRoomInviteItem'),label=create('label','pgRoomInviteRow');
      const face=create('span','pgRoomInviteAvatar',nameParts(name));face.setAttribute('aria-hidden','true');
      const avatar=create('img','');
      avatar.alt='';avatar.loading='lazy';avatar.decoding='async';
      avatar.addEventListener('error',()=>avatar.remove(),{once:true});
      avatar.src='/profile/avatar?'+new URLSearchParams({id});
      face.append(avatar);
      const content=create('span','pgRoomInviteMember');
      const member=create('strong','pgRoomInviteName',name);member.title=name;
      const status=create('span','pgRoomInviteRowStatus');status.id='pgInviteStatus-'+id;status.hidden=true;
      content.append(member,status);
      const check=create('input','pgRoomInviteCheck');
      check.type='checkbox';check.setAttribute('aria-label',name);check.setAttribute('aria-describedby',status.id);
      const checkmark=create('span','pgRoomInviteCheckmark');checkmark.setAttribute('aria-hidden','true');
      label.append(face,content,check,checkmark);item.append(label);list.append(item);
      check.addEventListener('change',()=>{
        if(check.checked&&selected.size>=limit){
          check.checked=false;
          feedback.textContent='Bir seferde en fazla '+limit+' kişi seçebilirsin.';
          return;
        }
        if(check.checked)selected.add(id);else selected.delete(id);
        feedback.textContent='';updateControls();
      });
      rows.set(id,{id,name,item,label,check,status,outcome:null});
    }
    async function loadFriends(){
      const nonce=++opening,room=activeRoom;
      if(!dialog.open||!room)return;
      rows=new Map();selected=new Set();loadState='loading';busy=false;list.replaceChildren();
      feedback.textContent='';updateControls();
      try{
        const people=await api('/member-social/friends');
        if(nonce!==opening||activeRoom!==room||!dialog.open)return;
        if(!Array.isArray(people))throw new Error('Arkadaş listesi alınamadı.');
        const valid=people.filter(member=>member?.state==='friends'&&typeof member.id==='string'&&uuid.test(member.id))
          .sort((a,b)=>sorter.compare(a.name||'',b.name||''));
        for(const item of valid){if(!rows.has(item.id.toLowerCase()))addFriend(item);}
        loadState='ready';
      }catch(err){
        if(nonce!==opening||activeRoom!==room||!dialog.open)return;
        loadState='error';feedback.textContent=err.message;
      }
      updateControls();
    }
    input.addEventListener('input',updateControls);
    clear.addEventListener('click',()=>{selected.clear();feedback.textContent='';updateControls();});
    retry.addEventListener('click',loadFriends);
    close.addEventListener('click',()=>{if(!busy)dialog.close();});
    dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
    dialog.addEventListener('close',()=>{opening++;busy=false;close.disabled=false;});
    send.addEventListener('click',async()=>{
      if(!dialog.open||!activeRoom||!selected.size||busy)return;
      const room=activeRoom,nonce=opening,targets=[...selected];
      const isCurrent=()=>opening===nonce&&dialog.open&&room===activeRoom;
      busy=true;close.disabled=true;feedback.textContent='';updateControls();
      try{
        const result=await api(endpoint,{action:'send-batch',room,targets});
        if(!isCurrent())return;
        if(!Array.isArray(result.results))throw new Error('Davet sonucu alınamadı. Tekrar dene.');
        const sentSet=new Set(targets),settled=new Set();
        const totals={sent:0,already_invited:0,in_room:0,ineligible:0};
        for(const item of result.results){
          if(!item||!sentSet.has(item.target)||settled.has(item.target)||!Object.hasOwn(delivered,item.status))continue;
          settled.add(item.target);totals[item.status]++;
          rows.get(item.target).outcome=item.status;
          selected.delete(item.target);
        }
        const summary=[
          totals.sent?totals.sent+' kişiye davet gönderildi.':'',
          totals.already_invited?totals.already_invited+' kişinin daveti zaten bekliyor.':'',
          totals.in_room?totals.in_room+' kişi zaten odada.':'',
          totals.ineligible?totals.ineligible+' kişiye davet gönderilemedi.':'',
          settled.size!==targets.length?'Bazı davetler doğrulanamadı; onları tekrar gönderebilirsin.':''
        ].filter(Boolean);
        feedback.textContent=summary.join(' ');
      }catch(err){if(isCurrent())feedback.textContent=err.message;}
      finally{if(isCurrent()){busy=false;close.disabled=false;updateControls();}}
    });
    closeSend=()=>{if(dialog.open)dialog.close();};
    openSend=()=> {
      if(!activeRoom||dialog.open||typeof dialog.showModal!=='function')return;
      input.value='';dialog.showModal();void loadFriends();
    };
    for(const button of sendButtons){
      button.setAttribute('aria-label','Arkadaşlarını davet et');
      button.setAttribute('aria-controls',dialog.id);
      button.onclick=openSend;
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
