'use strict';
(() => {
  const looks={
    spotlight:['Sahne Işığı','#84dbff'],
    gold:['Altın Geçit','#ffcb77'],
    aurora:['Kuzey Işıkları','#aee8db'],
    eclipse:['Altın Tutulma','#ffb66e'],
    management:['YÖNETİM · ÖZEL AÇILIŞ','#ffe2a7'],
  };
  const styles=document.createElement('style');
  styles.textContent=`
    .roomEntryFx{position:fixed;z-index:9000;top:max(65px,calc(env(safe-area-inset-top) + 44px));left:50%;
      width:min(90vw,460px);aspect-ratio:16/9;transform:translateX(-50%);pointer-events:none;isolation:isolate;overflow:hidden;
      border:1px solid color-mix(in srgb,var(--entry-accent) 70%,transparent);border-radius:20px;
      background:radial-gradient(ellipse at 50% 26%,color-mix(in srgb,var(--entry-accent) 29%,#11101d),#11101de8 78%);
      box-shadow:0 12px 38px #050407a8;text-align:center;color:#fff}
    .roomEntryFx.video-pending video{opacity:0}
    .roomEntryFx video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-2;opacity:1;transition:opacity .25s ease}
    .roomEntryFx::after{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(transparent 18%,#0a061310 47%,#090512f5 100%)}
    .roomEntryFx div{position:absolute;bottom:11%;left:8%;right:8%;line-height:1.3;text-shadow:0 2px 12px #000}
    .roomEntryFx small{font:800 clamp(9px,2.2vw,13px) system-ui;color:var(--entry-accent);letter-spacing:.14em;display:block}
    .roomEntryFx strong{font:800 clamp(15px,4.6vw,26px) system-ui;display:block;margin-top:4px;overflow-wrap:anywhere}
    .roomEntryFx[data-effect="management"]{border-width:2px;box-shadow:0 10px 48px #dd891b55,0 9px 22px #0009}
    .roomEntryFx[data-effect="management"] small{letter-spacing:.22em}
    @media (prefers-reduced-motion:reduce){.roomEntryFx{aspect-ratio:auto;min-height:74px}.roomEntryFx div{position:relative;inset:auto;margin:14px 9px}}
  `;
  document.head.append(styles);
  let current=null,timer=null;
  let queue=[];
  const recent=new Map();

  function dismiss(){
    clearTimeout(timer);
    const node=current?.node;
    current=null;
    if(!node)return;
    const clip=node.querySelector('video');
    if(clip){clip.pause();clip.removeAttribute('src');clip.load();}
    node.remove();
  }
  function next(){
    dismiss();
    while(queue.length && Date.now()-queue[0].at>11000)queue.shift();
    const event=queue.shift();
    if(!event||document.hidden)return;
    const {tier,name}=event;
    const [label,color]=looks[tier];
    const card=document.createElement('section');
    card.className='roomEntryFx video-pending';
    card.dataset.effect=tier;
    card.style.setProperty('--entry-accent',color);
    card.setAttribute('role','status');
    const caption=document.createElement('div');
    const tag=document.createElement('small');
    tag.textContent=label;
    const title=document.createElement('strong');
    title.textContent=name+' katıldı';
    caption.append(tag,title);
    card.append(caption);
    current={node:card,tier};
    document.body.append(card);
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(!reduced){
      const clip=document.createElement('video');
      clip.muted=true;
      clip.defaultMuted=true;
      clip.playsInline=true;
      clip.disablePictureInPicture=true;
      clip.setAttribute('aria-hidden','true');
      clip.src='/entry-videos/'+tier+'.mp4';
      clip.addEventListener('playing',()=>card.classList.remove('video-pending'),{once:true});
      card.prepend(clip);
      clip.play().catch(()=>{clip.remove();});
      card.animate?.([{opacity:0,transform:'translate(-50%,-6px) scale(.97)'},{opacity:1,transform:'translateX(-50%)'}],310);
    }
    timer=setTimeout(next,reduced?2200:(tier==='management'?4350:3400));
  }
  function show(participant){
    if(!participant||document.hidden)return false;
    let metadata;
    try{metadata=JSON.parse(participant.metadata||'{}');}catch{return false;}
    if(!metadata||!Object.hasOwn(looks,metadata.entryEffect))return false;
    const tier=metadata.entryEffect;
    if(tier==='management'&&metadata.admin!==true)return false;
    const key=metadata.member||participant.identity||participant.sid;
    if(!key||/^voice-monitor-|^monitor-/.test(String(participant.identity||'')))return false;
    const now=Date.now();
    if((recent.get(key)||0)>now-10000)return true;
    recent.set(key,now);
    if(recent.size>100)recent.delete(recent.keys().next().value);
    const event={tier,name:tier==='management'?'ARAS':String(participant.name||'Üye').slice(0,64),at:now};
    if(tier==='management'&&current?.tier!=='management'){
      queue.unshift(event);
      next();
    }else{
      if(queue.length<3)queue.push(event);
      if(!current)next();
    }
    return true;
  }
  function clear(){queue=[];recent.clear();dismiss();}
  window.partygoEntryFx={show,clear};
})();
