'use strict';

(() => {
  const views=new Map();
  const roomViews=new Map();

  function duration(seconds){
    const total=Math.max(0,Math.floor(seconds));
    const days=Math.floor(total/86400);
    const hours=Math.floor(total/3600)%24;
    const minutes=Math.floor(total/60)%60;
    if(days)return days+' gün'+(hours?' '+hours+' saat':'');
    if(hours)return hours+' saat'+(minutes?' '+minutes+' dakika':'');
    if(minutes)return minutes+' dakika';
    return total+' saniye';
  }

  function update(){
    if(document.hidden)return;
    for(const [node,view] of views){
      if(!node.isConnected){views.delete(node);continue}
      if(!view.visible())continue;
      const now=Date.now();
      if(view.status){
        const {online,seconds}=view.status;
        const text=seconds===null?'Son görülme bilgisi yok':
          (online?'Çevrimiçi · ':'Çevrim dışı · ')+duration(Number(seconds)+(now-view.loadedAt)/1000);
        if(node.textContent!==text)node.textContent=text;
        node.dataset.online=String(online);
      }
      if(now-view.requestedAt<15000)continue;
      view.requestedAt=now;
      fetch('/presence?id='+encodeURIComponent(view.id))
        .then(response=>response.ok?response.json():null)
        .then(data=>{
          if(data){view.status=data;view.loadedAt=Date.now();update()}
          else if(!view.status)node.textContent='Durum alınamadı';
        }).catch(()=>{if(!view.status)node.textContent='Durum alınamadı'});
    }
  }

  function badge(id,visible=()=>true){
    const node=document.createElement('small');
    node.className='memberPresence';
    node.textContent='Durum yükleniyor…';
    views.set(node,{id,visible,requestedAt:0});
    requestAnimationFrame(update);
    return node;
  }

  function updateRooms(){
    if(document.hidden)return;
    for(const [node,view] of roomViews){
      if(!node.isConnected){roomViews.delete(node);continue}
      if(!view.visible() || Date.now()-view.requestedAt<15000)continue;
      view.requestedAt=Date.now();
      fetch('/profile/room/'+encodeURIComponent(view.id))
        .then(response=>response.ok?response.json():null)
        .then(data=>{
          if(!node.isConnected)return;
          const room=data?.room;
          node.hidden=!room;
          if (!room) return;
          const live=room.kind==='live';
          node.href=(live?'/canli':'/sesli-odalar')+'?room='+encodeURIComponent(room.name);
          node.textContent=(live?'🔴 Canlı yayın':'🎙 Sesli oda')+' · '+room.title+
            (room.id?' · '+room.id:'')+' →';
        }).catch(()=>{node.hidden=true});
    }
  }

  function roomLink(id,visible=()=>true){
    const node=document.createElement('a');
    node.hidden=true;
    roomViews.set(node,{id,visible,requestedAt:0});
    requestAnimationFrame(updateRooms);
    return node;
  }

  setInterval(updateRooms,1000);
  document.addEventListener('visibilitychange',updateRooms);
  setInterval(update,1000);
  document.addEventListener('visibilitychange',update);
  window.memberPresence={badge,roomLink};
})();
