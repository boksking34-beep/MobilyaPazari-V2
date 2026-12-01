(() => {
  const consolePanel = el('roomGameConsole');
  const toggle = el('roomGamesOpen');
  const menu = el('roomGamesMenu');
  const gameNames = {ludo:'Ludo',carrom:'Carrom',penalty:'Penaltı Düellosu',racing:'Pist Düellosu'};
  const board = el('roomGamesBoard');
  const ctx = board.getContext('2d');
  const actions = el('roomGameActions');
  const status = el('roomGameStatus');
  const aim = el('roomGameAim');
  const inputs = ['carromPosition','carromAngle','carromPower'].map(el);
  const colors = ['#e85a62','#429f65','#e8ad37','#5288de'];
  const track = [
    [1,6],[2,6],[3,6],[4,6],[5,6],[6,5],[6,4],[6,3],[6,2],[6,1],[6,0],[7,0],[8,0],
    [8,1],[8,2],[8,3],[8,4],[8,5],[9,6],[10,6],[11,6],[12,6],[13,6],[14,6],[14,7],[14,8],
    [13,8],[12,8],[11,8],[10,8],[9,8],[8,9],[8,10],[8,11],[8,12],[8,13],[8,14],[7,14],[6,14],
    [6,13],[6,12],[6,11],[6,10],[6,9],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8],[0,7],[0,6],
  ];
  const colorNames = ['Kırmızı','Yeşil','Sarı','Mavi'];
  const yards = [[2,2],[12,2],[12,12],[2,12]];
  const finish = [
    step=>[step-51,7], step=>[7,step-51], step=>[65-step,7], step=>[7,65-step],
  ];
  let game = null;
  let selectedKind = null;
  let room = null;
  let busy = false;
  let animation = null;

  function circle(x,y,r,color) {
    ctx.beginPath();
    ctx.fillStyle=color;
    ctx.arc(x,y,r,0,2*Math.PI);
    ctx.fill();
  }

  function drawLudo() {
    ctx.fillStyle='#f0e6d3';
    ctx.fillRect(0,0,360,360);
    yards.forEach(([x,y],color)=>{
      ctx.fillStyle=colors[color];
      ctx.fillRect((x-2)*24,(y-2)*24,144,144);
      for (let step=52;step<=57;step++) {
        const [a,b]=finish[color](step);
        ctx.fillRect(a*24+1,b*24+1,22,22);
      }
    });
    track.forEach(([x,y],i)=>{
      ctx.fillStyle=i%13===0?colors[i/13]:'#fffaf1';
      ctx.fillRect(x*24+1,y*24+1,22,22);
    });
    for (const player of game.players) {
      player.tokens.forEach((step,index)=>{
        const [x,y]=step===-1
          ? [yards[player.color][0]+index%2,yards[player.color][1]+Math.floor(index/2)]
          : step<52 ? track[(step+13*player.color)%52] : finish[player.color](step);
        const px=x*24+8+(index%2)*8,py=y*24+8+Math.floor(index/2)*8;
        circle(px,py,8,'#291c30');
        circle(px,py,6,colors[player.color]);
        ctx.fillStyle='#101010';
        ctx.font='bold 9px system-ui';
        ctx.textAlign='center';
        ctx.fillText(index+1,px,py+3);
      });
    }
  }

  function drawCarrom(frame) {
    ctx.fillStyle='#d59e62';
    ctx.fillRect(0,0,360,360);
    ctx.strokeStyle='#855032';
    ctx.lineWidth=3;
    ctx.strokeRect(20,20,320,320);
    circle(180,180,31,'#c08850');
    for (const [x,y] of [[5,5],[95,5],[95,95],[5,95]]) circle(x*3.6,y*3.6,13,'#3a261f');
    ctx.beginPath();
    for (const y of [16,84]) { ctx.moveTo(86,y*3.6);ctx.lineTo(274,y*3.6); }
    ctx.stroke();
    const pieces=frame||game.pieces.map(({id,x,y})=>[id,x,y]);
    for (const [id,x,y] of pieces) {
      circle(x*3.6,y*3.6,6.4,'#67422f');
      circle(x*3.6,y*3.6,5.4,id===-1?'#f9ce55':id===0?'#ad294c':id%2?'#f4dcaa':'#573423');
    }
    if (!frame && !aim.hidden) {
      const [position,angle,power]=inputs.map(input=>Number(input.value));
      const direction=game.turn===0?1:-1;
      const x=(direction===1?position:100-position)*3.6;
      const y=(direction===1?84:16)*3.6;
      const radians=angle*Math.PI/180;
      circle(x,y,6.4,'#f9ce55');
      ctx.strokeStyle='#7d351e';
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.lineTo(x+direction*Math.sin(radians)*power,y-direction*Math.cos(radians)*power);
      ctx.stroke();
    }
  }

  function add(label,gameAction,extra) {
    const item=document.createElement('button');
    item.type='button';
    item.textContent=label;
    item.onclick=()=>request(gameAction,typeof extra==='function'?extra():extra);
    actions.append(item);
  }

  function renderDuel(summary, player, yourTurn) {
    const score = game.players.map(p => p.name + ' ' + p.score).join(' / ');
    if (game.winner) {
      status.textContent = summary + ' · ' + score;
      return;
    }
    if (game.kind === 'penalty') {
      const lastPlay = game.lastPlay ? (game.lastPlay.goal ? 'Gol!' : 'Kurtarış!') + ' · ' : '';
      status.textContent = lastPlay + summary + ' · ' + score + ' · ' + (game.defending ? 'Kurtarış' : 'Penaltı') + ' ' + (game.round + 1) + '/10';
      if (yourTurn) ['Sol','Orta','Sağ'].forEach((label, lane) =>
        add(label, game.defending ? 'save' : 'kick', {lane}));
      return;
    }
    const straight = game.course[game.round] === 'straight';
    status.textContent = summary + ' · ' + score + ' · Etap ' + (game.round + 1) + '/' + game.course.length +
      (straight ? ' · Düzlük' : ' · Viraj') + (yourTurn ? ' · Enerji ' + player.fuel + '/2' : '');
    if (yourTurn) {
      add('Dengeli sürüş +' + (straight ? 4 : 5), 'drive', {driving:'steady'});
      if (player.fuel) add('Hızlan +' + (straight ? 9 : 2), 'drive', {driving:'boost'});
      add('Enerji topla +' + (straight ? 2 : 3), 'drive', {driving:'recharge'});
    }
  }

  function render() {
    actions.replaceChildren();
    aim.hidden=true;
    board.hidden=!game || game.kind!==selectedKind || !['ludo','carrom'].includes(game.kind);
    el('roomGameTitle').textContent=gameNames[selectedKind];
    if (animation!==null) cancelAnimationFrame(animation);
    animation=null;
    if (!game) {
      status.textContent=isOwner(room)?'Ücretsiz bir oyun masası aç.':'Oda sahibinin '+gameNames[selectedKind]+' masası açması bekleniyor.';
      if (isOwner(room)) add(gameNames[selectedKind]+' masası aç','open',{kind:selectedKind});
      return;
    }
    if (game.kind!==selectedKind) {
      status.textContent='Odada '+gameNames[game.kind]+' masası açık.';
      const show=document.createElement('button');
      show.type='button';
      show.textContent=gameNames[game.kind]+' masasına geç';
      show.onclick=()=>{selectedKind=game.kind;render()};
      actions.append(show);
      return;
    }
    const index=game.players.findIndex(player=>player.id===String(user.id));
    if (isOwner(room)) add('Masayı kapat','reset');
    if (!game.started) {
      const capacity=game.kind==='ludo'?4:2;
      const names=game.players.map(player=>player.name).join(', ');
      const waiting=game.players.length<2?'Maç için masada en az iki oyuncu olmalı.':
        (isOwner(room)?'Hazırsanız Oyunu başlat’a dokun.':'Oda sahibinin oyunu başlatması bekleniyor.');
      status.textContent=game.players.length+'/'+capacity+' oyuncu'+(names?' · '+names:'')+' — '+waiting;
      if (game.kind==='ludo') drawLudo();
      else if (game.kind==='carrom') drawCarrom();
      if (index<0 && game.players.length<capacity) add('Masaya katıl','join');
      if (index>=0) add('Masadan ayrıl','leave');
      if (isOwner(room) && game.players.length>=2) add('Oyunu başlat','start');
      return;
    }
    const player=game.players[game.turn];
    const yourTurn=!game.winner && index===game.turn;
    const summary=game.winner?(game.winner.draw?'Berabere':'Kazanan: '+game.winner.name):
      (yourTurn?'Sıra sende':'Sıra: '+player.name);
    if (game.kind==='ludo') {
      status.textContent=summary+(index>=0?' · Rengin: '+colorNames[game.players[index].color]:'')+
        (game.lastRoll?' · Son zar: '+game.lastRoll.die:'');
      drawLudo();
      if (yourTurn && game.die===null) add('Zar at','roll');
      if (yourTurn && game.die!==null) {
        player.tokens.forEach((step,token)=>{
          if ((step===-1&&game.die===6)||(step>=0&&step+game.die<=57)) add((token+1)+'. taşı oynat','move',{token});
        });
      }
    } else if (game.kind==='carrom') {
      status.textContent=summary+' · '+game.players.map(p=>p.name+' '+p.score).join(' / ');
      const showTurn=()=>{
        aim.hidden=!yourTurn;
        drawCarrom();
        if (yourTurn) add('Atış yap','shoot',()=>Object.fromEntries(
          inputs.map((input,i)=>[['position','angle','power'][i],Number(input.value)])));
      };
      if (!game.shot?.frames.length) { showTurn(); return; }
      const frames=game.shot.frames;
      const start=performance.now();
      const animate=now=>{
        const index=Math.floor((now-start)/24);
        if (index>=frames.length) { animation=null; showTurn(); return; }
        drawCarrom(frames[index]);
        animation=requestAnimationFrame(animate);
      };
      animation=requestAnimationFrame(animate);
    } else renderDuel(summary, player, yourTurn);
  }

  async function request(gameAction,extra) {
    if (busy || consolePanel.hidden || !room || room!==connection) return;
    const activeRoom=room;
    busy=true;
    try {
      const response=await api('/voice/control',{action:'game',room:activeRoom.name,gameAction,
        gameId:game?.id,revision:game?.revision,...extra});
      if (room!==activeRoom || connection!==activeRoom || consolePanel.hidden) return;
      if ('game' in response && (response.game || game || gameAction!=='read' || !actions.children.length)) {
        game=response.game;
        render();
      }
    } catch(error) {
      if (room===activeRoom && !consolePanel.hidden) status.textContent=error.message;
    } finally {
      busy=false;
    }
  }

  inputs.forEach(input=>input.addEventListener('input',()=>{if (!aim.hidden) drawCarrom()}));
  function showMenu(open) {
    menu.hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
  }
  toggle.onclick=()=>showMenu(menu.hidden);
  document.addEventListener('click',event=>{
    if(!menu.hidden && !menu.contains(event.target) && !toggle.contains(event.target))showMenu(false);
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !menu.hidden){showMenu(false);toggle.focus()}
  });
  function selectGame(kind) {
    if (!connection) return;
    showMenu(false);
    selectedKind=kind;
    room=connection;
    game=null;
    if (animation!==null) cancelAnimationFrame(animation);
    animation=null;
    actions.replaceChildren();
    aim.hidden=true;
    board.hidden=true;
    el('roomGameTitle').textContent=gameNames[kind];
    status.textContent='Masa kontrol ediliyor…';
    consolePanel.hidden=false;
    el('roomGamesClose').focus();
    request('read');
  }
  for (const tile of menu.querySelectorAll('[data-room-game]')) {
    tile.onclick=()=>selectGame(tile.dataset.roomGame);
  }
  function collapse() {
    consolePanel.hidden=true;
    showMenu(false);
    room=null;
    if (animation!==null) cancelAnimationFrame(animation);
    animation=null;
  }
  el('roomGamesClose').onclick=()=>{collapse();toggle.focus()};
  setInterval(()=>{
    if (!connection) showMenu(false);
    if (consolePanel.hidden) return;
    if (connection!==room) { collapse(); return; }
    request('read');
  },1200);
})();
