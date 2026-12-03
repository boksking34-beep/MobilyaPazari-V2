'use strict';
(() => {
  const catalog=window.partyGoGiftCatalog;
  if(!catalog||!document.body)return;
  const banner=document.getElementById('giftAnnouncement')||document.body.appendChild(document.createElement('div'));
  banner.id='giftAnnouncement';
  banner.classList.add('pgGiftRibbon');
  banner.hidden=true;
  banner.setAttribute('role','status');
  banner.setAttribute('aria-live','polite');
  banner.setAttribute('aria-atomic','true');
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const clean=(text,fallback)=>typeof text==='string'&&text.trim()?text.trim().slice(0,64):fallback;
  const idOf=value=>typeof value==='string'&&uuid.test(value)?value.toLowerCase():null;
  const pending=[], seen=new Map();
  const duration=5300;
  let active=null, timeout=null, reading=false, warmed=false;

  function node(tag,cls,text){
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text)el.textContent=text;
    return el;
  }
  function initials(name){
    return name.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toLocaleUpperCase('tr-TR')||'Ü';
  }
  function avatar(person){
    const face=node('span','pgGiftRibbonAvatar',initials(person.name));
    if(!person.id)return face;
    const photo=document.createElement('img');
    photo.alt='';
    photo.loading='eager';
    photo.decoding='async';
    photo.addEventListener('error',()=>photo.remove(),{once:true});
    photo.src='/profile/avatar?id='+encodeURIComponent(person.id);
    face.append(photo);
    return face;
  }
  function names(label,text){
    const area=node('span','pgGiftRibbonNames');
    area.append(node('small','',label),node('strong','',text));
    return area;
  }
  function imageFor(gift){
    const art=node('span','pgGiftRibbonArt');
    if(gift.asset){
      art.style.backgroundImage='url("'+gift.asset+'")';
      art.style.backgroundPosition=gift.tile===undefined?'center':(gift.tile%2*100)+'% '+Math.floor(gift.tile/2)*100+'%';
      art.style.backgroundSize=gift.tile===undefined?'contain':'200% 200%';
    }else{
      art.style.backgroundPosition=(gift.sprite%3*50)+'% '+Math.floor(gift.sprite/3)*50+'%';
    }
    return art;
  }
  function draw(item){
    const visual=node('div','pgGiftRibbonVisual');
    visual.setAttribute('aria-hidden','true');
    if(item.gift.color)visual.style.setProperty('--giftRibbonAccent',item.gift.color);
    const sender=node('div','pgGiftRibbonPerson pgGiftRibbonSender');
    sender.append(avatar(item.sender),names('Gönderen',item.sender.name));
    const middle=node('div','pgGiftRibbonMiddle');
    middle.append(imageFor(item.gift),node('strong','',item.gift.name));
    const receiver=node('div','pgGiftRibbonPerson pgGiftRibbonReceiver');
    const faces=node('span','pgGiftRibbonStack');
    for(const person of item.recipients)faces.append(avatar(person));
    if(item.recipientCount>item.recipients.length)
      faces.append(node('span','pgGiftRibbonMore','+'+(item.recipientCount-item.recipients.length)));
    receiver.append(names(item.recipientCount===1?'Alıcı':item.recipientCount+' alıcı',item.recipientLabel),faces);
    visual.append(sender,middle,receiver);
    const locality=item.source==='voice'?'Sesli odada':'Canlı yayında';
    const label=item.recipientCount>1 ? item.recipientCount+' alıcı: '+item.recipients.map(person=>person.name).join(', ')+(item.recipientCount>item.recipients.length?' ve diğer üyeler':'') : item.recipientLabel;
    banner.replaceChildren(visual,node('span','pgGiftRibbonA11y',locality+' '+item.sender.name+' hediye gönderdi: '+item.gift.name+' · '+label+'.'));
    banner.dataset.giftAnnouncementId=item.id;
    banner.hidden=false;
    if(!item.local&&window.parent!==window&&location.pathname==='/sesli-oda-anasayfa')
      window.parent.postMessage({type:'partygo-public-gift-shown',id:item.id},location.origin);
  }
  function clearActive(){
    clearTimeout(timeout);timeout=null;active=null;
    banner.hidden=true;
    banner.replaceChildren();
    delete banner.dataset.giftAnnouncementId;
  }
  function available(){
    return !document.hidden&&document.getElementById('minimizedRoom')?.hidden!==false;
  }
  function advance(){
    if(!available()||active)return;
    while(pending.length){
      const item=pending.shift();
      if(Date.now()-item.time>26000)continue;
      active=item;
      draw(item);
      timeout=setTimeout(()=>{clearActive();advance();},duration);
      return;
    }
  }
  function normalize(item,origin){
    if(!item||typeof item.id!=='string'||!item.id||item.id.length>120||
      typeof item.gift!=='string'||!Object.hasOwn(catalog,item.gift))return null;
    const source=origin||item.source;
    if(source!=='voice'&&source!=='live')return null;
    const time=Number(item.at);
    if(!origin&&(!Number.isFinite(time)||Date.now()-time>26000))return null;
    const sender={id:idOf(item.senderId),name:clean(item.sender,'Üye')};
    const recipientLabel=clean(item.recipient,'Üye');
    const recipients=[];
    for(const raw of Array.isArray(item.recipients)?item.recipients.slice(0,3):[]){
      if(!raw||typeof raw.name!=='string')continue;
      const id=idOf(raw.id);
      if(id&&recipients.some(person=>person.id===id))continue;
      recipients.push({id,name:clean(raw.name,'Üye')});
    }
    if(!recipients.length)recipients.push({id:idOf(item.recipientId),name:recipientLabel});
    const declared=Number(item.recipientCount);
    const recipientCount=Number.isInteger(declared)&&declared<=1000?Math.max(recipients.length,declared):recipients.length;
    return {id:item.id,source,local:Boolean(origin),time:origin?Date.now():time,gift:catalog[item.gift],sender,
      recipientLabel:recipientCount===1?recipients[0].name:recipientLabel,recipientCount,recipients};
  }
  function accept(item,origin){
    const event=normalize(item,origin);
    if(!event)return false;
    if(seen.has(event.id))return true;
    remember(event.id);
    if(event.local){
      // A gift in this room is shown promptly; queued public notices don't
      // delay it or cause the same ID to render twice via polling.
      if(active&&!active.local)clearActive();
      const tail=pending.findIndex(item=>!item.local);
      pending.splice(tail<0?pending.length:tail,0,event);
    }else pending.push(event);
    if(pending.length>6)pending.length=6;
    advance();
    return true;
  }
  function remember(id){
    if(!seen.has(id))seen.set(id,Date.now());
    while(seen.size>160)seen.delete(seen.keys().next().value);
  }
  function clearLocal(){
    for(let i=pending.length-1;i>=0;i--)if(pending[i].local)pending.splice(i,1);
    if(active?.local)clearActive();
    advance();
  }
  async function poll(){
    if(!available()||reading)return;
    reading=true;
    try{
      const response=await fetch('/live-gifts/announcements',{signal:AbortSignal.timeout(7500)});
      if(!response.ok)return;
      const list=await response.json();
      if(!Array.isArray(list))return;
      const items=list.filter(item=>normalize(item,null));
      if(!warmed){
        // Entering a page shows only the newest fresh public announcement.
        // Mark older returned IDs seen so a subsequent poll can't replay them.
        for(const item of items.slice(0,-1))remember(item.id);
        if(items.length)accept(items.at(-1),null);
      }else for(const item of items)accept(item,null);
      warmed=true;
      advance();
    }catch{}finally{reading=false;}
  }
  const minimized=document.getElementById('minimizedRoom');
  if(minimized){
    // The PartyGo home iframe is the only visible public ribbon while the
    // voice room is tucked away; don't replay its displayed IDs on return.
    new MutationObserver(()=>{
      if(minimized.hidden){advance();poll();}
      else{clearActive();pending.length=0;}
    }).observe(minimized,{attributes:true,attributeFilter:['hidden']});
    addEventListener('message',event=>{
      const home=document.getElementById('minimizedHome');
      if(event.origin!==location.origin||event.source!==home?.contentWindow||
        event.data?.type!=='partygo-public-gift-shown'||typeof event.data.id!=='string'||
        !event.data.id||event.data.id.length>120)return;
      remember(event.data.id);
      for(let i=pending.length-1;i>=0;i--)if(pending[i].id===event.data.id)pending.splice(i,1);
      if(active?.id===event.data.id){clearActive();advance();}
    });
  }
  window.partygoGiftRibbon={local:(item,source)=>accept(item,source),clearLocal};
  poll();
  setInterval(poll,3000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){advance();poll();}});
})();
