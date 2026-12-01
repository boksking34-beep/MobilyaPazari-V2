const { randomInt, randomUUID } = require('node:crypto');

const carromHoles = [[5,5],[95,5],[95,95],[5,95]];
const radius = 1.55;

function carromPieces() {
  const pieces = [{id:0,x:50,y:50,value:3}];
  for (const [count,distance] of [[6,3.2],[12,6.4]]) {
    for (let i=0;i<count;i++) {
      const angle = 2*Math.PI*i/count;
      pieces.push({id:pieces.length,x:50+distance*Math.cos(angle),y:50+distance*Math.sin(angle),value:1});
    }
  }
  return pieces;
}

function nextTurn(game) {
  game.turn = (game.turn+1)%game.players.length;
  game.die = null;
}

function legalTokens(game) {
  const player = game.players[game.turn];
  return player.tokens.flatMap((step,index) =>
    ((step === -1 && game.die === 6) || (step >= 0 && step + game.die <= 57)) ? [index] : []);
}

function ludoMove(game, action, data) {
  const player = game.players[game.turn];
  if (action === 'roll' && game.die === null) {
    game.die = randomInt(1,7);
    game.lastRoll = {player:player.name,die:game.die};
    if (!legalTokens(game).length) nextTurn(game);
    return true;
  }
  if (action !== 'move' || game.die === null || !legalTokens(game).includes(data.token)) return false;
  const step = player.tokens[data.token];
  const end = step === -1 ? 0 : step+game.die;
  player.tokens[data.token] = end;
  if (end < 52) {
    const cell = (end+player.color*13)%52;
    if (![0,8,13,21,26,34,39,47].includes(cell)) {
      for (const rival of game.players) {
        if (rival === player) continue;
        rival.tokens = rival.tokens.map(value =>
          value >= 0 && value < 52 && (value+rival.color*13)%52 === cell ? -1 : value);
      }
    }
  }
  if (player.tokens.every(value=>value===57)) game.winner = {name:player.name};
  if (game.die !== 6) nextTurn(game);
  game.die = null;
  return true;
}

function carromShot(game, { position, angle, power }) {
  if (![position,angle,power].every(Number.isFinite) ||
      position < 24 || position > 76 || Math.abs(angle) > 85 || power < 10 || power > 100) return false;
  const player = game.players[game.turn];
  const radians = angle*Math.PI/180;
  const direction = game.turn===0 ? 1 : -1;
  const striker = {id:-1,x:direction===1?position:100-position,y:direction===1?84:16,
    vx:direction*Math.sin(radians)*power/15,vy:-direction*Math.cos(radians)*power/15,value:0};
  const pieces = game.pieces.map(piece=>({...piece,vx:0,vy:0}));
  if (pieces.some(piece=>Math.hypot(piece.x-striker.x,piece.y-striker.y)<2*radius)) return false;
  pieces.push(striker);
  const frames = [];
  let points = 0;
  for (let tick=0;tick<400;tick++) {
    if (tick%4===0) frames.push(pieces.filter(p=>!p.pocket).map(({id,x,y})=>[id,Math.round(x*10)/10,Math.round(y*10)/10]));
    for (const piece of pieces) {
      if (piece.pocket) continue;
      piece.x+=piece.vx/3;
      piece.y+=piece.vy/3;
      if (carromHoles.some(([x,y])=>Math.hypot(x-piece.x,y-piece.y)<3.7)) {
        piece.pocket=true;
        points+=piece.value;
        continue;
      }
      for (const axis of ['x','y']) {
        if (piece[axis]<radius || piece[axis]>100-radius) {
          piece[axis]=Math.max(radius,Math.min(100-radius,piece[axis]));
          piece['v'+axis]*=-0.82;
        }
        piece['v'+axis]*=0.986;
      }
    }
    for (let i=0;i<pieces.length;i++) {
      const a=pieces[i];
      if (a.pocket) continue;
      for (let j=i+1;j<pieces.length;j++) {
        const b=pieces[j];
        if (b.pocket) continue;
        const dx=b.x-a.x,dy=b.y-a.y;
        const distance=Math.hypot(dx,dy);
        if (distance>=2*radius || distance===0) continue;
        const nx=dx/distance,ny=dy/distance;
        const overlap=(2*radius-distance)/2;
        a.x-=nx*overlap; a.y-=ny*overlap;
        b.x+=nx*overlap; b.y+=ny*overlap;
        const impulse=((a.vx-b.vx)*nx+(a.vy-b.vy)*ny)*0.94;
        if (impulse<=0) continue;
        a.vx-=impulse*nx; a.vy-=impulse*ny;
        b.vx+=impulse*nx; b.vy+=impulse*ny;
      }
    }
    if (pieces.every(p=>p.pocket||Math.hypot(p.vx,p.vy)<0.055)) break;
  }
  const earned = striker.pocket ? -1 : points;
  player.score = Math.max(0, player.score+earned);
  game.pieces = pieces.filter(p=>!p.pocket&&p.id!==-1).map(({id,x,y,value})=>({id,x,y,value}));
  game.shot = {frames,player:player.name,points:earned};
  if (!game.pieces.length) {
    const [a,b] = game.players;
    game.winner = a.score===b.score ? {draw:true} : {name:a.score>b.score?a.name:b.name};
  } else if (earned<=0) nextTurn(game);
  return true;
}

const raceCourse = ['straight', 'curve', 'straight', 'curve', 'straight', 'curve'];

function finishDuelRound(game, totalRounds) {
  game.round++;
  if (game.round < totalRounds) return;
  const [a, b] = game.players;
  game.winner = a.score === b.score ? {draw:true} : {name:a.score > b.score ? a.name : b.name};
}

function penaltyMove(game, action, lane, state) {
  if (!Number.isInteger(lane) || lane < 0 || lane > 2) return false;
  if (action === 'kick' && state.kick === undefined) {
    state.kick = lane;
    game.defending = true;
  } else if (action === 'save' && state.kick !== undefined) {
    const shooter = game.players[1 - game.turn];
    const goal = state.kick !== lane;
    if (goal) shooter.score++;
    game.lastPlay = {lane:state.kick, save:lane, goal};
    delete state.kick;
    game.defending = false;
    finishDuelRound(game, 10);
    return true;
  } else return false;
  nextTurn(game);
  return true;
}

function raceMove(game, action, driving) {
  if (action !== 'drive' || !['steady','boost','recharge'].includes(driving)) return false;
  const player = game.players[game.turn];
  if (driving === 'boost' && !player.fuel) return false;
  const straight = raceCourse[game.round] === 'straight';
  const distances = {steady:straight ? 4 : 5, boost:straight ? 9 : 2, recharge:straight ? 2 : 3};
  if (driving === 'boost') player.fuel--;
  if (driving === 'recharge') player.fuel = Math.min(2, player.fuel + 1);
  player.score += distances[driving];
  if (game.turn === 1) finishDuelRound(game, raceCourse.length);
  nextTurn(game);
  return true;
}

function seatPlayer(game, participant) {
  const color = [0, 2, 1, 3].find(option => !game.players.some(player => player.color === option));
  game.players.push({id:participant.identity,name:participant.name||'Üye',color,score:0,tokens:[-1,-1,-1,-1]});
  if (game.kind === 'racing') game.players.at(-1).fuel = 1;
}

function playRoomGame(roomState, participant, owner, online, data, reply) {
  const id = participant.identity;
  const game = roomState.game;
  const action = data.gameAction;
  if (action === 'read') return reply(200,game && data.gameId===game.id && data.revision===game.revision ? {} : {game:game||null});
  if (action === 'open' || action === 'reset' || action === 'start') {
    if (!owner) return reply(403,{error:'Bu işlemi oda sahibi yapabilir.'});
  }
  if (action === 'open') {
    if (game || !['ludo','carrom','penalty','racing'].includes(data.kind)) return reply(409,{error:'Önce mevcut oyunu kapat.'});
    roomState.game={id:randomUUID(),kind:data.kind,players:[],turn:0,die:null,revision:0,started:false};
    seatPlayer(roomState.game,participant);
    if (data.kind === 'penalty' || data.kind === 'racing') roomState.game.round = 0;
    if (data.kind === 'racing') roomState.game.course = raceCourse;
    if (data.kind === 'penalty') roomState.penalty = {};
    if (data.kind==='carrom') roomState.game.pieces=carromPieces();
    return reply(201,{game:roomState.game});
  }
  if (!game || data.gameId!==game.id || data.revision!==game.revision)
    return reply(409,{error:'Oyun güncellendi. Tekrar dene.'});
  if (action === 'reset') {
    delete roomState.game;
    delete roomState.penalty;
    return reply(200,{game:null});
  }
  if (action === 'join') {
    if (game.started || game.players.some(p=>p.id===id) || game.players.length >= (game.kind==='ludo'?4:2))
      return reply(409,{error:'Bu masaya şu anda katılamazsın.'});
    seatPlayer(game,participant);
  } else if (action === 'leave' && !game.started) {
    game.players=game.players.filter(p=>p.id!==id);
  } else if (action === 'start' && !game.started) {
    const players=game.players.filter(p=>online.some(member=>member.identity===p.id));
    if (players.length<2) return reply(409,{error:'Başlamak için odada en az iki kayıtlı oyuncu bulunmalı.'});
    game.players=players;
    game.started=true;
  } else {
    if (!game.started || game.winner || game.players[game.turn].id!==id)
      return reply(409,{error:'Şu anda hamle yapamazsın.'});
    const valid = {
      ludo: () => ludoMove(game, action, data),
      carrom: () => action === 'shoot' && carromShot(game, data),
      penalty: () => penaltyMove(game, action, data.lane, roomState.penalty),
      racing: () => raceMove(game, action, data.driving)
    }[game.kind]();
    if (!valid) return reply(400,{error:'Geçersiz hamle.'});
  }
  game.revision++;
  return reply(200,{game});
}

module.exports = { playRoomGame };
