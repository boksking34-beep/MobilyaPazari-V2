'use strict';
(() => {
  const catalog=window.partyGoGiftCatalog;
  const colors=['#ff5c85','#ff5677','#64caff','#82e99c','#ffc557','#ff7d49','#ffa95b','#ff5461','#a8d9ff'];
  const moves=[
    ['translateY(56px) rotate(-16deg) scale(.64)','translateY(-8px) rotate(6deg) scale(1.06)','translateY(-19px) rotate(-3deg)'],
    ['scale(.46)','scale(1.16)','translateY(-17px) scale(1.04)'],
    ['translateY(-32px) rotate(-24deg) scale(.66)','rotate(10deg) scale(1.08)','translateY(-14px) rotate(-4deg)'],
    ['translateY(-65px) rotate(-14deg) scale(.62)','rotate(4deg) scale(1.08)','translateY(12px) rotate(-2deg)'],
    ['translateY(-58px) scale(.78)','translateY(4px) scale(1.09)','translateY(-10px) scale(1.04)'],
    ['translate(-50px,115px) rotate(14deg) scale(.56)','translate(4px,-10px) rotate(2deg) scale(1.05)','translate(65px,-70px) rotate(10deg) scale(.84)'],
    ['translateY(30px) scale(.58)','translateY(-4px) scale(1.13)','translateY(-9px) scale(1.08)'],
    ['translate(-95vw,32px) scale(.68)','translate(4px,0) scale(1.06)','translate(28px,-4px) scale(1.05)'],
    ['translate(-88vw,66px) rotate(-11deg) scale(.55)','translate(0,0) rotate(-4deg) scale(1.03)','translate(60px,-45px) rotate(-9deg) scale(.84)'],
  ];
  const premiumMoves={
    treasure:['translateY(-88px) rotate(-13deg) scale(.48)','translateY(5px) scale(1.07)','translateY(-9px) scale(1.13)'],
    cruise:['translateX(-92vw) rotate(-11deg) scale(.55)','translate(-6px,5px) rotate(-3deg) scale(1.04)','translate(84px,-17px) rotate(-1deg) scale(.96)'],
    rise:['translateY(125px) rotate(17deg) scale(.53)','translateY(-13px) rotate(-6deg) scale(1.12)','translateY(-75px) rotate(-10deg) scale(1.02)'],
  };
  const styles=document.createElement('style');
  styles.textContent=`
    .alsatGiftScene{position:fixed;inset:0;z-index:9999;pointer-events:none;display:grid;place-items:center;
      isolation:isolate;overflow:hidden;text-align:center;background:#08061145}
    .alsatGiftScene::before{content:'';position:absolute;z-index:-1;inset:0;background:radial-gradient(ellipse at 50% 45%,color-mix(in srgb,var(--fx-light) 31%,transparent),transparent 55%)}
    .alsatGiftStage{position:relative;width:min(88vw,420px);height:min(88vw,420px);display:grid;place-items:center;isolation:isolate}
    .alsatGiftStage::before{content:'';position:absolute;z-index:-1;bottom:16%;left:12%;width:76%;height:12%;border-radius:50%;
      background:radial-gradient(ellipse,var(--fx-light),transparent 68%);opacity:.52;filter:blur(10px);transform:scaleY(.6)}
    .alsatGiftObject{height:100%;width:100%;display:block;background:url('/gift-effect-art.webp') no-repeat;
      background-size:300% 300%;filter:drop-shadow(0 13px 11px #000a) drop-shadow(0 0 16px color-mix(in srgb,var(--fx-light) 48%,transparent))}
    .alsatGiftScene[data-motion="cruise"] .alsatGiftStage::before{width:110%;left:-5%;height:10%;bottom:22%;filter:blur(6px)}
    .alsatGiftScene[data-motion="treasure"] .alsatGiftSpark{border-radius:25%;width:8px;height:8px}
    .alsatGiftScene[data-motion="rise"] .alsatGiftSpark{width:3px;height:9px;background:#ffd875}
    .partyGoGiftVideo{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;opacity:0;
      border-radius:20%;mask-image:radial-gradient(ellipse at center,#000 46%,#000 58%,transparent 75%)}
    .alsatGiftScene[data-video="playing"] .partyGoGiftVideo{opacity:1;transition:opacity .18s}
    .alsatGiftScene[data-video="playing"] .alsatGiftObject,.alsatGiftScene[data-video="playing"] .alsatGiftSpark{visibility:hidden}
    .alsatGiftScene[data-video="playing"] .alsatGiftCaption{z-index:1}
    .alsatGiftCaption{position:absolute;top:88%;max-width:98%;padding:7px 14px;border:1px solid #fff2d25c;border-radius:100px;
      background:#100b19c4;backdrop-filter:blur(12px);color:#fff0d0;font:700 clamp(13px,3.5vw,18px) system-ui;overflow-wrap:anywhere}
    .alsatGiftSpark{position:absolute;left:50%;top:48%;z-index:-1;width:4px;height:4px;border-radius:50%;background:var(--fx-light);
      box-shadow:0 0 8px 2px var(--fx-light);opacity:0}
    .alsatGiftScene[data-gift="car"] .alsatGiftStage::after,.alsatGiftScene[data-gift="jet"] .alsatGiftStage::after{
      content:'';position:absolute;z-index:-1;top:47%;inset-inline:-17%;height:24%;opacity:.35;
      background:linear-gradient(90deg,transparent,var(--fx-light),transparent) center 90%/100% 2px no-repeat;
    }`;
  document.head.append(styles);
  const preload=new Image();
  preload.src='/gift-effect-art.webp';

  function applyArt(art,gift) {
    if(gift.asset) {
      art.style.backgroundImage='url("'+gift.asset+'")';
      art.style.backgroundPosition=gift.tile===undefined?'center':(gift.tile%2*100)+'% '+(Math.floor(gift.tile/2)*100)+'%';
      art.style.backgroundSize=gift.tile===undefined?'contain':'200% 200%';
    } else {
      art.style.backgroundPosition=(gift.sprite%3*50)+'% '+Math.floor(gift.sprite/3)*50+'%';
    }
    art.setAttribute('aria-hidden','true');
    return art;
  }

  function thumbnail(id,className) {
    const art=document.createElement('span');
    art.className=className;
    return applyArt(art,catalog[id]);
  }

  function clearVideo(video) {
    if (!video?.isConnected) return;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }

  function dismiss(scene) {
    if (!scene) return;
    clearVideo(scene.querySelector('video'));
    scene.remove();
  }

  function play(id,caption) {
    if(!Object.hasOwn(catalog,id))return null;
    const gift=catalog[id];
    const scene=document.createElement('div');
    scene.className='alsatGiftScene';
    scene.dataset.gift=id;
    if(gift.motion)scene.dataset.motion=gift.motion;
    scene.setAttribute('aria-hidden','true');
    scene.style.setProperty('--fx-light',gift.color || colors[gift.sprite]);
    const stage=document.createElement('div');
    stage.className='alsatGiftStage';
    const art=document.createElement('span');
    art.className='alsatGiftObject';
    applyArt(art,gift);
    const label=document.createElement('strong');
    label.className='alsatGiftCaption';
    label.textContent=caption;
    stage.append(art,label);
    scene.append(stage);
    document.body.append(scene);
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration=gift.active?4350:3200;
    if(!reduced) {
      const horizontal=['steam','wake','road','curtain','splash'].includes(gift.motion);
      const entryDefault=horizontal?'translate(-75%,24%) rotate(-10deg) scale(.55)':'translateY(65px) rotate(-13deg) scale(.5)';
      const exitDefault=horizontal?'translate(34%,-8%) rotate(4deg) scale(1.04)':'translateY(-27px) rotate(5deg) scale(1.05)';
      const [entry,settle,exit]=gift.active?[entryDefault,'translateY(-5px) scale(1.03)',exitDefault]:
        (gift.motion ? premiumMoves[gift.motion] : moves[gift.sprite]);
      art.animate?.([
        {opacity:0,transform:entry},{opacity:1,transform:settle,offset:.28},
        {opacity:1,transform:settle,offset:.42},{opacity:1,transform:exit,offset:.82},
        {opacity:0,transform:exit},
      ],{duration,easing:'cubic-bezier(.2,.7,.25,1)',fill:'both'});
      label.animate?.([{opacity:0},{opacity:1,offset:.24},{opacity:1,offset:.91},{opacity:0}],duration);
      for(let i=0;i<18;i++){
        const spark=document.createElement('i');
        spark.className='alsatGiftSpark';
        const angle=i*Math.PI*2/18;
        const distance=75+(i%5)*16;
        const x=Math.cos(angle)*distance*(gift.motion==='cruise'?1.6:1);
        const y=Math.sin(angle)*distance-(gift.motion==='rise'?40:0);
        stage.prepend(spark);
        spark.animate?.([
          {opacity:0,transform:'translate(0,0) scale(.15)'},
          {opacity:.92,offset:.28},
          {opacity:0,transform:'translate('+x+'px,'+y+'px) scale(.45)'},
        ],{duration:1250+(i%5)*190,delay:280+(i%3)*120});
      }
    }
    if(gift.active&&!reduced){
      const video=document.createElement('video');
      video.className='partyGoGiftVideo';
      video.muted=true;
      video.defaultMuted=true;
      video.playsInline=true;
      video.disablePictureInPicture=true;
      video.preload='auto';
      const stop=()=>{delete scene.dataset.video;clearVideo(video)};
      video.addEventListener('playing',()=>{if(scene.isConnected)scene.dataset.video='playing'},{once:true});
      video.addEventListener('error',stop,{once:true});
      video.addEventListener('ended',()=>dismiss(scene),{once:true});
      video.src='/gift-videos/'+id+'.mp4';
      stage.prepend(video);
      video.play().catch(stop);
    }
    setTimeout(()=>dismiss(scene),reduced?2200:duration+100);
    return scene;
  }

  window.alsatGiftEffects={play,thumbnail,dismiss};
})();
