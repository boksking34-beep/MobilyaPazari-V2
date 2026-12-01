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
  const yards = [[2,2],[11,2],[11,11],[2,11]];
  const finish = [
    step=>[step-51,7], step=>[7,step-51], step=>[65-step,7], step=>[7,65-step],
  ];
  let game = null;
  let selectedKind = null;
  let room = null;
  let busy = false;
  let animation = null;

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const safeCells = new Set([0,8,13,21,26,34,39,47]);
  const surfaces = new Map();
  const scale = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  board.width = board.height = Math.round(360 * scale);

  function circle(x, y, radius, fill) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function gradient(x, y, radius, light, middle, dark) {
    const fill = ctx.createRadialGradient(x-radius/3, y-radius/3, 0, x, y, radius);
    fill.addColorStop(0, light);
    fill.addColorStop(.62, middle);
    fill.addColorStop(1, dark);
    return fill;
  }

  function panel(x, y, width, height, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function wood(dark) {
    const fill = ctx.createLinearGradient(0, 0, 360, 340);
    fill.addColorStop(0, dark ? '#7e4428' : '#f7d5a1');
    fill.addColorStop(.5, dark ? '#3c1d15' : '#eab981');
    fill.addColorStop(1, dark ? '#945639' : '#c79159');
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, 360, 360);
    for (let line = 0; line < 155; line++) {
      const y = line * 2.34;
      const drift = Math.sin(line * 1.7) * 8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(125, y+drift, 240, y-drift, 360, y+drift/2);
      ctx.strokeStyle = line % 3 ? '#411c1115' : '#fff0c527';
      ctx.lineWidth = .8;
      ctx.stroke();
    }
  }

  function surface(kind, paint) {
    ctx.setTransform(board.width/360, 0, 0, board.height/360, 0, 0);
    if (!surfaces.has(kind)) {
      paint();
      const texture = document.createElement('canvas');
      texture.width = board.width;
      texture.height = board.height;
      texture.getContext('2d').drawImage(board, 0, 0);
      surfaces.set(kind, texture);
    }
    ctx.drawImage(surfaces.get(kind), 0, 0, 360, 360);
  }

  function star(x, y) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5 - Math.PI / 2;
      const radius = i % 2 ? 3 : 7;
      ctx.lineTo(x+Math.cos(angle)*radius, y+Math.sin(angle)*radius);
    }
    ctx.closePath();
    ctx.fillStyle = '#36241a';
    ctx.fill();
  }

  function ludoSurface() {
    wood(true);
    panel(4, 4, 352, 352, 12, '#d6a970', '#ffdf9c');
    ctx.save();
    ctx.translate(8, 8);
    ctx.scale(344/360, 344/360);
    wood(false);
    yards.forEach(([x,y], color) => {
      const left = (x-2)*24;
      const top = (y-2)*24;
      panel(left+2, top+2, 140, 140, 9,
        gradient(left+72, top+72, 100, '#fff2ca', colors[color], '#2e1b23'), '#fff0cd');
      panel(left+33, top+33, 78, 78, 12, '#fff1d4', '#43281e');
      for (const dx of [0,1]) for (const dy of [0,1]) {
        circle((x+dx)*24+12, (y+dy)*24+12, 10, '#674937');
        circle((x+dx)*24+12, (y+dy)*24+12, 8.5, '#d9be95');
      }
      for (let step = 52; step < 57; step++) {
        const [a,b] = finish[color](step);
        panel(a*24+1, b*24+1, 22, 22, 3, colors[color], '#fff1d4');
      }
    });
    track.forEach(([x,y], index) => {
      panel(x*24+1, y*24+1, 22, 22, 3, index%13===0 ? colors[index/13] : '#fff2db', '#98744b');
      if (safeCells.has(index)) star(x*24+12, y*24+12);
    });
    const corners = [[144,144],[216,144],[216,216],[144,216]];
    [1,2,3,0].forEach((color, index) => {
      ctx.beginPath();
      ctx.moveTo(180, 180);
      ctx.lineTo(...corners[index]);
      ctx.lineTo(...corners[(index+1)%4]);
      ctx.closePath();
      ctx.fillStyle = colors[color];
      ctx.fill();
      ctx.strokeStyle = '#ffe4ac';
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawLudo(previous, progress = 1, die) {
    surface('ludo', ludoSurface);
    ctx.save();
    ctx.translate(8, 8);
    ctx.scale(344/360, 344/360);
    const tokens = game.players.flatMap(player => player.tokens.map((step, index) => {
      const cell = value => value === -1
        ? [yards[player.color][0]+index%2, yards[player.color][1]+Math.floor(index/2)]
        : value < 52 ? track[(value+13*player.color)%52] : finish[player.color](value);
      let [x,y] = cell(step);
      const old = previous?.players.find(item => item.id === player.id)?.tokens[index];
      let lift = 0;
      if (old !== undefined && old !== step && progress < 1) {
        const moving = old >= 0 && step > old;
        const phase = moving ? old + (step-old)*progress : progress;
        const [fromX,fromY] = cell(moving ? Math.floor(phase) : old);
        const [toX,toY] = cell(moving ? Math.min(step, Math.floor(phase)+1) : step);
        const fraction = moving ? phase % 1 : progress;
        x = fromX+(toX-fromX)*fraction;
        y = fromY+(toY-fromY)*fraction;
        lift = Math.sin(fraction*Math.PI)*5;
      }
      return {x,y,lift, index, color: colors[player.color]};
    }));
    const groups = new Map();
    for (const token of tokens) {
      const key = [token.x, token.y].join(',');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(token);
    }
    for (const stack of groups.values()) stack.forEach(({x,y,lift,index,color}, slot) => {
      const spread = stack.length > 1 ? 6 : 0;
      x = x*24+12+Math.cos(slot*2*Math.PI/stack.length)*spread;
      y = y*24+12+Math.sin(slot*2*Math.PI/stack.length)*spread;
      const size = stack.length > 1 ? 6.5 : 9;
      circle(x+1, y+3, size+1, '#1b111750');
      y -= lift;
      circle(x, y+1.5, size, '#2b1720');
      circle(x, y, size, gradient(x,y,size,'#ffefdb',color,'#35212a'));
      ctx.fillStyle = '#160d18';
      ctx.font = 'bold 9px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(index+1, x, y+3);
    });
    ctx.restore();
    if (die) drawDie(die, progress);
  }

  const pips = [[],[4],[0,8],[0,4,8],[0,2,6,8],[0,2,4,6,8],[0,2,3,5,6,8]];

  function drawDie(value, progress) {
    ctx.save();
    ctx.translate(180, 180);
    ctx.rotate((1-progress)*Math.PI*2);
    panel(-22, -20, 46, 46, 9, '#25151b85');
    panel(-23, -23, 46, 46, 9, gradient(0,0,32,'#fffdf7','#f6e0b6','#bc9867'), '#fff8e4');
    for (const dot of pips[value]) circle((dot%3-1)*12, (Math.floor(dot/3)-1)*12, 3, '#36212a');
    ctx.restore();
  }

  function carromSurface() {
    wood(true);
    panel(7, 7, 346, 346, 13, '#492719', '#ce9059');
    panel(12, 12, 336, 336, 8, '#c48c57', '#2d160f');
    ctx.save();
    ctx.clip();
    wood(false);
    ctx.restore();
    ctx.strokeStyle = '#9b4035';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(28, 28, 304, 304);
    for (const radius of [12, 33, 38]) {
      ctx.beginPath();
      ctx.arc(180, 180, radius, 0, 2*Math.PI);
      ctx.stroke();
    }
    for (const y of [57.6, 302.4]) {
      panel(86.4, y-6, 187.2, 12, 6, '#f6cc92', '#873a2e');
      for (const x of [86.4, 273.6]) circle(x,y,5,'#a84639');
    }
    for (const [x,y] of [[18,18],[342,18],[342,342],[18,342]]) {
      circle(x,y,16,'#8a5737');
      circle(x,y,13.3,gradient(x,y,13.3,'#3e2727','#1e1218','#090608'));
    }
  }

  function disc(id, x, y, opacity = 1) {
    const radius = id === -1 ? 7.7 : 6;
    const palette = id === -1 ? ['#fff9dc','#e7b859','#775023']
      : id === 0 ? ['#ffd0c1','#c34b51','#63202a']
      : id % 2 ? ['#fffbea','#e9ce9f','#967049'] : ['#c7976c','#593832','#251619'];
    ctx.save();
    ctx.globalAlpha = opacity;
    circle(x+1, y+2, radius+1, '#4e281d60');
    circle(x, y, radius, gradient(x,y,radius,...palette));
    ctx.beginPath();
    ctx.arc(x, y, radius*.63, 0, 2*Math.PI);
    ctx.strokeStyle = '#fff2cf65';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  function drawCarrom(frame, nextFrame, fraction = 0) {
    surface('carrom', carromSurface);
    const pieces = frame || game.pieces.map(({id,x,y}) => [id,x,y]);
    const following = new Map(nextFrame?.map(piece => [piece[0], piece]));
    for (const [id,x,y] of pieces) {
      const next = following.get(id);
      if (next) disc(id, (x+(next[1]-x)*fraction)*3.6, (y+(next[2]-y)*fraction)*3.6);
      else disc(id, x*3.6, y*3.6, nextFrame ? 1-fraction : 1);
    }
    if (frame || aim.hidden) return;
    const [position, angle, power] = inputs.map(input => Number(input.value));
    const direction = game.turn === 0 ? 1 : -1;
    const x = (direction === 1 ? position : 100-position)*3.6;
    const y = (direction === 1 ? 84 : 16)*3.6;
    const radians = angle*Math.PI/180;
    const dx = direction*Math.sin(radians);
    const dy = -direction*Math.cos(radians);
    const length = 18+power*.8;
    ctx.beginPath();
    ctx.moveTo(x+dx*10, y+dy*10);
    ctx.lineTo(x+dx*length, y+dy*length);
    ctx.strokeStyle = '#4a2420';
    ctx.lineWidth = 2;
    ctx.setLineDash([4,5]);
    ctx.stroke();
    ctx.setLineDash([]);
    disc(-1,x,y);
  }

  function playEffect(duration, draw, complete) {
    const start = performance.now();
    const animate = now => {
      const progress = Math.min(1, (now-start)/duration);
      if (progress >= 1) {
        animation = null;
        complete();
        return;
      }
      draw(progress);
      animation = requestAnimationFrame(animate);
    };
    animation = requestAnimationFrame(animate);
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

  function render(previous) {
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
      const showTurn = () => {
        drawLudo();
        if (yourTurn && game.die === null) add('Zar at','roll');
        if (yourTurn && game.die !== null) player.tokens.forEach((step,token) => {
          if ((step===-1 && game.die===6) || (step>=0 && step+game.die<=57))
            add((token+1)+'. taşı oynat','move',{token});
        });
      };
      if (previous?.id !== game.id || reduceMotion.matches) { showTurn(); return; }
      const moved = game.players.some((p,i) => p.tokens.some((step,j) => step !== previous.players[i]?.tokens[j]));
      if (moved) playEffect(440, progress => drawLudo(previous,progress), showTurn);
      else if (game.lastRoll) {
        playEffect(620, progress => drawLudo(null,progress,
          progress < .76 ? 1+Math.floor(progress*24)%6 : game.lastRoll.die), showTurn);
      } else showTurn();
    } else if (game.kind==='carrom') {
      status.textContent=summary+' · '+game.players.map(p=>p.name+' '+p.score).join(' / ');
      const showTurn=()=>{
        aim.hidden=!yourTurn;
        drawCarrom();
        if (yourTurn) add('Atış yap','shoot',()=>Object.fromEntries(
          inputs.map((input,i)=>[['position','angle','power'][i],Number(input.value)])));
      };
      if (!game.shot?.frames.length || reduceMotion.matches || previous?.id !== game.id) { showTurn(); return; }
      const frames = game.shot.frames;
      playEffect(frames.length*24, progress => {
        const position = progress*frames.length;
        const index = Math.floor(position);
        drawCarrom(frames[index], frames[index+1], position-index);
      }, showTurn);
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
        const previous=game;
        game=response.game;
        render(previous);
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
