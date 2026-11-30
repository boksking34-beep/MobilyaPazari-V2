'use strict';

(() => {
  const panel=document.getElementById('roomNotices');
  if (!panel) return;
  let fetching=false, expiry, signature, stream, lastSnapshot=0;
  let notices=[];
  const active=()=>document.body.classList.contains(panel.dataset.activeClass);
  function render() {
    clearTimeout(expiry);
    notices=notices.filter(notice=>notice.deadline>performance.now());
    const next=JSON.stringify(notices.map(({id,message})=>[id,message]));
    if (next!==signature) {
      signature=next;
      panel.replaceChildren(...notices.map(notice=>{
        const row=document.createElement('div');
        const prefix=document.createElement('strong');
        prefix.textContent='#Notice : ';
        row.append(prefix,document.createTextNode(notice.message));
        return row;
      }));
    }
    panel.hidden=notices.length===0;
    if (notices.length) expiry=setTimeout(render,Math.max(0,Math.min(...notices.map(item=>item.deadline))-performance.now()));
  }
  function apply({now,items}) {
    const timestamp=Date.parse(now);
    if (timestamp<lastSnapshot) return;
    lastSnapshot=timestamp;
    const received=performance.now();
    notices=items.map(item=>({...item,deadline:received+Date.parse(item.expires_at)-timestamp}));
    render();
  }
  async function readSnapshot() {
    if (fetching||document.hidden||!active()) return;
    fetching=true;
    try {
      const response=await fetch('/room-notices',{cache:'no-store'});
      if (!response.ok) return;
      const payload=await response.json();
      if (active()) apply(payload);
    } catch {
      // The last successful response still expires locally.
    } finally { fetching=false; }
  }
  function refresh() {
    if (!active()) {
      stream?.close();stream=null;
      notices=[];lastSnapshot=0;render();
      return;
    }
    if (!stream&&typeof EventSource==='function') {
      stream=new EventSource('/room-notices/stream');
      stream.onmessage=event=>{if(active())apply(JSON.parse(event.data))};
      stream.onerror=readSnapshot;
    }
    if (!stream||stream.readyState!==EventSource.OPEN) readSnapshot();
  }
  new MutationObserver(refresh).observe(document.body,{attributes:true,attributeFilter:['class']});
  document.addEventListener('visibilitychange',()=>{render();refresh()});
  addEventListener('pagehide',()=>{stream?.close();stream=null});
  addEventListener('pageshow',refresh);
  setInterval(refresh,4000);
  refresh();
})();
