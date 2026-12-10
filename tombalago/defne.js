'use strict';
(()=>{
  if(new URLSearchParams(location.search).get('defne')!=='1')return;
  const $=id=>document.getElementById(id);
  const box=$('defneStudio'),idle=$('defneIdle'),talk=$('defneTalk'),caption=$('defneCaption'),button=$('defneSound');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const synth=window.speechSynthesis;
  const numbers=['','bir','iki','üç','dört','beş','altı','yedi','sekiz','dokuz'];
  const tens=['','on','yirmi','otuz','kırk','elli','altmış','yetmiş','seksen','doksan'];
  const count=n=>[tens[Math.floor(n/10)],numbers[n%10]].filter(Boolean).join(' ');
  const trVoice=()=>synth?.getVoices().filter(v=>/^tr(?:[-_]|$)/i.test(v.lang)).sort((a,b)=>Number(b.localService)-Number(a.localService))[0];
  let on=false,speaking=false,current=null,pending=null,lastStage='',lastBall='',lastRound=null,captionTimer,spokenTimer,wake=0;
  box.hidden=false;$('defneTools').hidden=false;
  function toggleMotion(say){
    const running=!document.hidden&&!reduced.matches;
    if(!running){idle.pause();talk.pause();box.dataset.talking='false';return}
    if(!idle.getAttribute('src'))idle.src='/defne-idle.mp4';
    void idle.play().catch(()=>{});
    if(say){
      if(!talk.getAttribute('src'))talk.src='/defne-talk.mp4';
      void talk.play().then(()=>{if(speaking)box.dataset.talking='true'}).catch(()=>{});
    }else{box.dataset.talking='false';talk.pause();}
  }
  toggleMotion(false);
  function paint(line,win=false){
    caption.textContent=line;box.dataset.winner=String(win);
    clearTimeout(captionTimer);
    captionTimer=setTimeout(()=>{box.dataset.winner='false'},4000);
  }
  function finish(id){
    if(id!==wake)return;
    clearTimeout(spokenTimer);speaking=false;current=null;toggleMotion(false);
    const next=pending;pending=null;
    if(next&&on&&!document.hidden)read(next);
  }
  function read(item){
    if(!on||!synth||document.hidden)return;
    if(speaking){if(!pending||item.priority>=pending.priority)pending=item;return}
    const selected=trVoice();
    const utterance=new SpeechSynthesisUtterance(selected?.localService&&item.name?item.speech+' '+item.name+'.':item.speech);
    utterance.lang='tr-TR';utterance.rate=1.05;
    if(selected)utterance.voice=selected;
    const id=++wake;current=utterance;speaking=true;
    utterance.onstart=()=>{if(id===wake){toggleMotion(true)}};
    utterance.onend=()=>finish(id);
    utterance.onerror=e=>{
      if(id!==wake)return;
      if(!['interrupted','canceled'].includes(e.error)){
        on=false;pending=null;sync();paint('Türkçe ses açılamadı. Anonsları burada okuyabilirsin.');
      }
      finish(id);
    };
    spokenTimer=setTimeout(()=>{if(id===wake){synth.cancel();finish(id)}},8500);
    try{synth.speak(utterance)}catch{on=false;sync();finish(id)}
  }
  function sync(){button.setAttribute('aria-pressed',String(on));button.textContent=on?'Defne’nin sesini kapat':'Defne’nin sesini aç'}
  button.addEventListener('click',()=>{
    if(!synth||!window.SpeechSynthesisUtterance){paint('Bu tarayıcı sesli anonsu desteklemiyor. Yazılı anonslar açık.');return}
    on=!on;
    if(!on){wake++;pending=null;speaking=false;current=null;clearTimeout(spokenTimer);synth.cancel();toggleMotion(false)}
    else{const speech='Merhaba, ben Defne. Tombala masasına hoş geldin!';paint(speech);read({speech,priority:1});}
    sync();
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){wake++;pending=null;speaking=false;current=null;clearTimeout(spokenTimer);if(on)synth?.cancel()}
    toggleMotion(false);
  });
  reduced.addEventListener?.('change',()=>toggleMotion(speaking));
  window.defnePreview={update(s){
    const stage=s.events.at(-1), stageKey=stage?s.id+':'+stage.stage:'', n=s.balls.at(-1), ballKey=n?s.id+':'+n:'';
    if(lastRound!==s.id){
      const init=lastRound===null;lastRound=s.id;lastStage=stageKey;lastBall=ballKey;pending=null;
      if(!init)paint('Yeni tur başladı.');
      return;
    }
    const won=!!stage&&stageKey!==lastStage, ball=!!n&&ballKey!==lastBall;
    lastStage=stageKey;lastBall=ballKey;
    if(won){
      const name=stage.mine?'Sen':stage.label;
      const speech={'1. Çinko':'Birinci çinko!','2. Çinko':'İkinci çinko!','Tombala':'Tombala!'}[stage.stage]??'Kazanan belli oldu.';
      const text=(ball?n+' çıktı. ':'')+speech+(name?' '+name:'');
      paint(text,true);
      read({speech:(ball?count(n)+'. ':'')+speech,name:stage.mine?'Tebrikler':name,priority:2});
    }else if(ball){
      paint('Çıkan sayı: '+n+'.');read({speech:count(n)+'!',priority:1});
    }
  }};
})();
