'use strict';
(() => {
  const id = name => document.getElementById(name);
  const roomPanel=id('room'), tools=id('roomCustomBackgroundTools'), file=id('roomCustomBackgroundFile');
  const pick=id('roomCustomBackgroundPick'), save=id('roomCustomBackgroundSave'), reset=id('roomCustomBackgroundReset');
  const pending=id('roomCustomBackgroundPreview'), note=id('roomCustomBackgroundNote');
  if(!roomPanel||!tools||!file||!pick||!save||!reset||!pending||!note)return;
  const roomPattern=/^voice-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const revisionPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const accepted=new Set(['image/jpeg','image/png','image/webp','image/avif','image/heic','image/heif']);
  let active=null, owner=false, version=null, candidate=null, candidateTicket=0, busy=false, msg='';
  let photoUrl=null, displayed=null, flight=null, current=false, syncing=false;
  function paint(){
    tools.hidden=!owner||!active;
    pick.disabled=busy;
    save.disabled=busy||!candidate;
    save.hidden=!candidate;
    reset.disabled=busy;
    reset.hidden=!version&&!candidate;
    reset.textContent=candidate?'Seçimi iptal et':'Fotoğrafı kaldır';
    note.textContent=msg || (version?'Özel arka plan açık. Hazır temaya dönmek için fotoğrafı kaldır.':'Bir fotoğraf seç. Kaydettiğinde odadaki herkes görür.');
  }
  function dropPreview(){
    candidateTicket++;
    candidate=null;
    pending.hidden=true;
    pending.removeAttribute('src');
    file.value='';
  }
  function removePhoto(){
    if(flight){flight.abort();flight=null;}
    if(photoUrl){URL.revokeObjectURL(photoUrl);photoUrl=null;}
    roomPanel.removeAttribute('data-custom-background');
    roomPanel.style.removeProperty('--room-custom-background');
    displayed=null;
  }
  function wipe(){
    removePhoto();dropPreview();active=null;owner=false;busy=false;msg='';version=null;current=false;paint();
  }
  async function fetchPhoto(){
    if(!active||!version||displayed===version||flight||roomPanel.hidden)return;
    const request=new AbortController();
    const room=active, rev=version;
    flight=request;
    let next=null;
    try{
      const query=new URLSearchParams({room,v:rev});
      const response=await fetch('/voice/background/image?'+query,{credentials:'same-origin',signal:request.signal,cache:'no-store'});
      if(!response.ok||!response.headers.get('content-type')?.toLowerCase().startsWith('image/jpeg'))return;
      const blob=await response.blob();
      if(!blob.size||blob.size>1500000||request.signal.aborted||active!==room||version!==rev||roomPanel.hidden)return;
      next=URL.createObjectURL(blob);
      const probe=new Image();probe.src=next;
      await probe.decode();
      if(request.signal.aborted||active!==room||version!==rev||roomPanel.hidden)return;
      if(photoUrl)URL.revokeObjectURL(photoUrl);
      photoUrl=next;next=null;displayed=rev;
      roomPanel.style.setProperty('--room-custom-background','url("'+photoUrl+'")');
      roomPanel.setAttribute('data-custom-background','');
    }catch{}finally{
      if(next)URL.revokeObjectURL(next);
      if(flight===request)flight=null;
    }
  }
  function update(room,rev,canEdit){
    if(!roomPattern.test(room||'')||roomPanel.hidden){if(active)wipe();return;}
    if(active!==room){
      wipe();
      active=room;
    }
    owner=canEdit===true;
    const received=(typeof rev==='string'&&revisionPattern.test(rev))?rev:null;
    if(rev!==undefined){
      current=true;
      if(received!==version){
        version=received;
        removePhoto();
      }
    }
    paint();void fetchPhoto();
  }
  async function pollVersion(){
    if(!active||roomPanel.hidden||current||syncing)return;
    const room=active;
    syncing=true;
    try{
      const response=await fetch('/voice/background?'+new URLSearchParams({room}),{credentials:'same-origin',signal:AbortSignal.timeout(4500),cache:'no-store'});
      if(response.ok){
        const data=await response.json();
        if(active===room&&!current)update(room,data.version,owner);
      }
    }catch{}finally{syncing=false;}
  }
  async function convert(image){
    if(!image||image.size>12*1024*1024||!accepted.has(image.type))
      throw Error('12 MB altında bir fotoğraf seç (JPG, PNG, WebP, AVIF veya HEIC).');
    let bitmap;
    try{bitmap=await createImageBitmap(image);}catch{throw Error('Bu fotoğrafı telefon okuyamadı. JPG veya PNG olarak tekrar seç.');}
    try{
      const ratio=Math.min(1,1440/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
      canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      const ctx=canvas.getContext('2d',{alpha:false});
      if(!ctx)throw Error('Fotoğraf hazırlanamadı.');
      ctx.fillStyle='#121726';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      let photo=canvas.toDataURL('image/jpeg',.84);
      if(photo.length>1400000)photo=canvas.toDataURL('image/jpeg',.68);
      if(!photo.startsWith('data:image/jpeg;base64,')||photo.length>1950000)
        throw Error('Fotoğraf çok büyük. Daha küçük bir fotoğraf seç.');
      return photo;
    }finally{bitmap.close();}
  }
  async function put(image){
    if(!active||!owner||busy)return;
    const room=active;
    busy=true;msg=image?'Fotoğraf kaydediliyor…':'Hazır temaya dönülüyor…';paint();
    try{
      const response=await fetch('/voice/background',{method:'POST',headers:{'Content-Type':'application/json'},
        credentials:'same-origin',body:JSON.stringify({room,image}),signal:AbortSignal.timeout(14000)});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||'Arka plan kaydedilemedi.');
      if(active===room){
        dropPreview();
        msg=image?'Fotoğraf kaydedildi.':'Özel fotoğraf kaldırıldı.';
        update(room,data.version,true);
      }
    }catch(error){if(active===room)msg=error.message||'Arka plan kaydedilemedi.';}
    finally{if(active===room){busy=false;paint();}}
  }
  pick.addEventListener('click',()=>{msg='';file.click();});
  file.addEventListener('change',async()=>{
    if(!owner||!active||busy)return;
    const image=file.files?.[0];
    if(!image)return;
    const room=active,ticket=++candidateTicket;
    msg='Fotoğraf hazırlanıyor…';paint();
    try{
      const result=await convert(image);
      if(active!==room||ticket!==candidateTicket)return;
      candidate=result;pending.src=result;pending.hidden=false;
      msg='Önizleme hazır. Odaya uygulamak için kaydet.';
    }catch(error){if(active===room&&ticket===candidateTicket)msg=error.message;}
    if(active===room&&ticket===candidateTicket){file.value='';paint();}
  });
  save.addEventListener('click',()=>{if(candidate)void put(candidate);});
  reset.addEventListener('click',()=>{
    if(candidate){dropPreview();msg='';paint();return;}
    if(version)void put(null);
  });
  new MutationObserver(()=>{if(roomPanel.hidden&&active)wipe();})
    .observe(roomPanel,{attributes:true,attributeFilter:['hidden']});
  window.partygoVoiceBackground={update,pollVersion,clear:wipe};
})();
