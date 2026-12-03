'use strict';
(() => {
  const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const icons={
    mention:'<path d="M16.5 14V8.5m0 3.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Zm0 0v2a2.5 2.5 0 0 0 5 0v-2a9.5 9.5 0 1 0-4.7 8.2"/>',
    friend:'<circle cx="9" cy="7" r="3.2"/><path d="M2.7 20v-2.3A4.6 4.6 0 0 1 7.3 13h3.4a4.6 4.6 0 0 1 4.6 4.7V20m4-13v8m-4-4h8"/>',
    message:'<path d="M21 10.7a7.7 7.7 0 0 1-7.7 7.7h-3l-4.5 3 .8-4.1A7.7 7.7 0 1 1 21 10.7Z"/><path d="M9 11h.01M12.5 11h.01M16 11h.01"/>'
  };
  const friendshipLabels={
    none:'Arkadaş ekle',incoming:'Arkadaşlık isteğini kabul et',outgoing:'Arkadaşlık isteği gönderildi',
    friends:'Arkadaşsınız',unavailable:'Arkadaşlık kapalı'
  };
  function metadata(participant){
    try{return JSON.parse(participant?.metadata||'{}')||{};}catch{return {};}
  }
  function available({id,viewer,participant,actorHidden=false}){
    if(actorHidden||typeof id!=='string'||!uuid.test(id)||typeof viewer!=='string'||!uuid.test(viewer)||
      id.toLowerCase()===viewer.toLowerCase()||!participant)return false;
    const data=metadata(participant),identity=participant.identity||'';
    return !participant.permissions?.hidden&&!participant.permission?.hidden&&!/^(?:voice-)?monitor-/i.test(identity)&&
      !/^(?:support-bot|feedback-support|system)(?:$|[-:])/i.test(identity)&&data.invisible!==true&&data.support!==true&&data.system!==true;
  }
  function icon(node,type,label){
    if(!node||!Object.hasOwn(icons,type))return;
    if(node.dataset.personAction!==type||!node.querySelector('svg')){
      node.dataset.personAction=type;
      node.innerHTML='<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'+icons[type]+'</svg>';
    }
    if(node.getAttribute('aria-label')!==label){
      node.setAttribute('aria-label',label);node.title=label;
    }
  }
  function mentionFor(participant,fallback=''){
    const data=metadata(participant);
    for(const candidate of [data.username,fallback,participant?.name]){
      if(typeof candidate!=='string')continue;
      const name=candidate.normalize('NFC').trim().replace(/\s+/gu,' ');
      if(!/^[\p{L}\p{N}_ .-]{1,40}$/u.test(name)||!/[\p{L}\p{N}]/u.test(name))continue;
      return name.includes(' ')||/^[.-]|[.-]$/u.test(name)?'@"'+name+'"':'@'+name;
    }
    return '';
  }
  function insertMention(input,tag,dialog){
    if(!input||input.hidden||input.disabled||input.readOnly||!tag)return false;
    const current=input.value||'';
    const position=Number.isInteger(input.selectionEnd)?input.selectionEnd:current.length;
    const before=current.slice(0,position),after=current.slice(position);
    const gap=before&&!/\s$/u.test(before)?' ':'';
    const suffix=!after||!/^\s/u.test(after)?' ':'';
    const next=before+gap+tag+suffix+after;
    if(input.maxLength>0&&next.length>input.maxLength)return false;
    if(dialog?.open)dialog.close();
    input.value=next;
    input.focus({preventScroll:true});
    const caret=before.length+gap.length+tag.length+suffix.length;
    input.setSelectionRange?.(caret,caret);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    return true;
  }
  function addressMentions(node,text){
    const value=String(text??'');
    const pattern=/(^|[^\p{L}\p{N}_.-])(@(?:"[\p{L}\p{N}_ .-]{1,40}"|[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]{0,38}[\p{L}\p{N}_])?))(?![\p{L}\p{N}_])/gu;
    let cursor=0;
    for(const match of value.matchAll(pattern)){
      const index=match.index+match[1].length;
      node.append(value.slice(cursor,index));
      const tag=document.createElement('span');
      tag.className='pg-room-chat-mention';tag.textContent=match[2];node.append(tag);
      cursor=index+match[2].length;
    }
    node.append(value.slice(cursor));
  }
  async function friendship(target,action){
    if(!uuid.test(target)||!['status','request','accept'].includes(action))throw new Error('İşlem yapılamadı.');
    const result=await fetch('/member-social/friend',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({target,action})});
    const payload=await result.json().catch(()=>null);
    if(!result.ok||!Object.hasOwn(friendshipLabels,payload?.state))throw Error(payload?.error||'Arkadaşlık durumu alınamadı.');
    return payload.state;
  }
  function messageLink(anchor,target,enabled){
    icon(anchor,'message','Mesaj gönder');
    const allowed=enabled&&uuid.test(target);
    anchor.setAttribute('aria-disabled',String(!allowed));
    if(allowed)anchor.href='/?mesaj='+encodeURIComponent(target);
    else anchor.removeAttribute('href');
  }
  window.partygoRoomPersonActions=Object.freeze({available,icon,mentionFor,insertMention,addressMentions,friendship,friendshipLabels,messageLink});
})();
