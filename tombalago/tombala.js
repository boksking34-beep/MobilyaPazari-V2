'use strict';
const crypto=require('node:crypto');
const ROUND=150000, OPEN=12000, DRAW=1300, HOLD=4500, BOTS=250;
const MORE_BOTS_FROM_ROUND=Math.ceil(Date.parse('2026-12-09T15:25:00Z')/ROUND);
const NAMES='Deniz Ece Mert Defne Arda İrem Eylül Selin Kerem Duru Emir Elif Atlas Asya Eren Sarp Ceren Efe Melis Can Yağmur Nehir Barış Derin Yiğit Nisan İlayda Ozan Selma Rüzgar'.split(' ');
const INITIALS=['A','K','Y','S','T','B','D','E','G'];
const rivalName=i=>NAMES[(i-1)%NAMES.length]+' '+INITIALS[Math.floor((i-1)/NAMES.length)]+'.';
const COLORS=['bordo','lacivert','zumrut','hardal'];
const TIERS={20:{min:1,prizes:[100,200,1250]},50:{min:5,prizes:[250,500,5000]},100:{min:10,prizes:[500,1500,15000]}};
// Keep each round's advertised amounts, including during recovery of older rounds.
const NEW_PRIZES_FROM_ROUND=Math.ceil(Date.parse('2026-12-09T15:22:30Z')/ROUND);
const previousTombala={20:700,50:2000,100:10000};
const purchaseRound=now=>Math.floor(now/ROUND)+(now%ROUND>=OPEN?1:0);
function stagePrizes(tier,roundId){
  const prizes=TIERS[tier].prizes;
  return roundId<NEW_PRIZES_FROM_ROUND&&previousTombala[tier]?[prizes[0],prizes[1],previousTombala[tier]]:prizes;
}
const MAX_CARDS=30;
const validOp=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const STAGES=['1. Çinko','2. Çinko','Tombala'];
const range=(a,b)=>Array.from({length:b-a+1},(_,i)=>a+i);
function rng(secret,label){
  let k=0, buf=Buffer.alloc(0), p=0;
  function word(){if(p>=buf.length){buf=crypto.createHmac('sha256',secret).update(label+':'+k++).digest();p=0}const n=buf.readUInt32BE(p);p+=4;return n}
  return max=>{const limit=2**32-(2**32%max);let n;do n=word();while(n>=limit);return n%max}
}
function shuffle(a,random){a=[...a];for(let i=a.length-1;i;i--){const j=random(i+1);[a[i],a[j]]=[a[j],a[i]]}return a}
function card(random){
  const gaps=[[],[],[]];
  shuffle(range(0,8),random).forEach((c,i)=>gaps[i%3].push(c));
  shuffle(range(0,8),random).slice(0,3).forEach((c,r)=>gaps[r].push(gaps[r].includes(c)?range(0,8).find(n=>!gaps[r].includes(n)):c));
  const a=Array.from({length:3},()=>Array(9).fill(0));
  for(let c=0;c<9;c++){const rr=range(0,2).filter(r=>!gaps[r].includes(c));const ns=shuffle(range(c===0?1:c*10,c===8?90:c*10+9),random).slice(0,rr.length).sort((i,j)=>i-j);rr.forEach((r,i)=>a[r][c]=ns[i])}
  return a;
}
function build(secret,id,members=[]){
  const start=id*ROUND;
  const balls=shuffle(range(1,90),rng(secret,`${id}:balls`));
  const at=new Map(balls.map((n,i)=>[n,i]));
  const botCount=id<MORE_BOTS_FROM_ROUND?150:BOTS;
  const people=[...range(1,botCount).map(i=>({key:'b'+i,label:rivalName(i),isBot:true})),...members.flatMap(v=>range(1,v.quantity??1).map(i=>({key:'u'+v.member_id+':'+i,memberId:v.member_id,label:v.label,isBot:false,tier:v.tier??20})))];
  const candidates=people.map(p=>{const grid=card(rng(secret,`${id}:card:${p.key}`));return {...p,grid,color:COLORS[rng(secret,`${id}:color:${p.key}`)(COLORS.length)],completes:grid.map(row=>Math.max(...row.filter(Boolean).map(n=>at.get(n)))).sort((a,b)=>a-b)}});
  const awards=STAGES.map((stage,i)=>{
    const ix=Math.min(...candidates.map(p=>p.completes[i]));
    const tied=candidates.filter(p=>p.completes[i]===ix);
    const winner=tied[rng(secret,`${id}:tie:${i}`)(tied.length)];
    return {stage,index:ix,key:winner.key,label:winner.label,isBot:winner.isBot,card:winner.grid,color:winner.color,memberId:winner.memberId,prize:winner.isBot?0:stagePrizes(winner.tier,id)[i]};
  });
  const draws=balls.slice(0,awards[2].index+1).map((_,i)=>start+OPEN+(i+1)*DRAW+awards.filter(a=>a.index<i).length*HOLD);
  const events=awards.map((a,i)=>({...a,at:draws[a.index]+HOLD*awards.slice(0,i).filter(b=>b.index===a.index).length}));
  return {id,start,balls,draws,events,candidates,botCount};
}
function publicState(game,now,member){
  const n=game.draws.filter(t=>t<=now).length;
  const balls=game.balls.slice(0,n), drawn=new Set(balls);
  const events=game.events.filter(e=>e.at<=now).map(({stage,label,isBot,card,color,at,index,memberId,prize})=>({stage,label,isBot,card,color,at,prize,mine:!!member&&memberId===member,marks:game.balls.slice(0,index+1)}));
  const own=member?game.candidates.filter(p=>p.memberId===member):[];
  const leaders=game.candidates.filter(p=>p.isBot).map(p=>({label:p.label,count:p.grid.flat().filter(n=>drawn.has(n)).length})).sort((a,b)=>b.count-a.count).slice(0,5);
  return {id:game.id,now,closesAt:game.start+OPEN,nextRoundAt:game.start+ROUND,balls,nextBallAt:game.draws[n]??null,events,card:own[0]?.grid??null,color:own[0]?.color??null,cards:own.map(p=>({grid:p.grid,color:p.color})),leaders,bots:game.botCount,purchasePrizes:Object.fromEntries(Object.keys(TIERS).map(tier=>[tier,stagePrizes(tier,purchaseRound(now))])),players:new Set(game.candidates.filter(p=>!p.isBot).map(p=>p.memberId)).size};
}
function createTombala(db,{clock=Date.now}={}){
  let boot, seed; const cache=new Map();
  async function init(){if(!boot)boot=(async()=>{
    await db.query(`CREATE TABLE IF NOT EXISTS tombalago_seed (singleton int PRIMARY KEY CHECK(singleton=1), value text NOT NULL);
      CREATE TABLE IF NOT EXISTS tombalago_entry (round_id bigint NOT NULL, member_id text NOT NULL, label text NOT NULL, PRIMARY KEY(round_id,member_id));
      CREATE TABLE IF NOT EXISTS tombalago_settlement (round_id bigint PRIMARY KEY, winner_id text, won_at bigint NOT NULL);
      CREATE INDEX IF NOT EXISTS tombalago_settlement_winner ON tombalago_settlement(winner_id,won_at);
      CREATE TABLE IF NOT EXISTS tombalago_score_action
        (seq bigserial PRIMARY KEY, operation uuid UNIQUE NOT NULL, actor text NOT NULL, member_id text NOT NULL,
         kind text NOT NULL CHECK(kind IN ('grant','reset')), amount numeric(30,0) NOT NULL CHECK(amount>=0), at_ms bigint NOT NULL);
      CREATE INDEX IF NOT EXISTS tombalago_score_by_member ON tombalago_score_action(member_id,seq);
      ALTER TABLE tombalago_entry ADD COLUMN IF NOT EXISTS tier integer NOT NULL DEFAULT 20 CHECK(tier IN (20,50,100));
      ALTER TABLE tombalago_entry ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1 CHECK(quantity BETWEEN 1 AND 30);
      CREATE TABLE IF NOT EXISTS tombalago_tokens (
        operation uuid PRIMARY KEY, member_id text NOT NULL, actor text NOT NULL,
        kind text NOT NULL CHECK(kind IN ('grant','buy')), amount numeric(30,0) NOT NULL CHECK(amount<>0),
        round_id bigint, tier integer, quantity integer
      );
      ALTER TABLE tombalago_tokens ADD COLUMN IF NOT EXISTS at_ms bigint;
      CREATE INDEX IF NOT EXISTS tombalago_tokens_member ON tombalago_tokens(member_id);
      CREATE TABLE IF NOT EXISTS tombalago_token_reset (
        operation uuid PRIMARY KEY, member_id text NOT NULL, actor text NOT NULL,
        amount numeric NOT NULL CHECK(amount>=0), at_ms bigint NOT NULL
      );
      CREATE INDEX IF NOT EXISTS tombalago_token_reset_member ON tombalago_token_reset(member_id);
      CREATE TABLE IF NOT EXISTS tombalago_prize (
        round_id bigint NOT NULL, stage smallint NOT NULL, winner_id text NOT NULL, won_at bigint NOT NULL,
        amount int NOT NULL CHECK(amount>0), PRIMARY KEY(round_id,stage)
      );
      CREATE INDEX IF NOT EXISTS tombalago_entry_member_round ON tombalago_entry(member_id,round_id);
      CREATE INDEX IF NOT EXISTS tombalago_prize_winner ON tombalago_prize(winner_id,won_at);`);
    await db.query('INSERT INTO tombalago_seed VALUES (1,$1) ON CONFLICT DO NOTHING',[crypto.randomBytes(32).toString('hex')]);
    seed=(await db.query('SELECT value FROM tombalago_seed WHERE singleton=1')).rows[0].value;
  })().catch(e=>{boot=null;throw e});return boot}
  async function game(id,now){
    const locked=now>=id*ROUND+OPEN;
    if(locked&&cache.has(id))return cache.get(id);
    const {rows}=await db.query('SELECT member_id,label,tier,quantity FROM tombalago_entry WHERE round_id=$1 ORDER BY member_id',[id]);
    const compiled=build(seed,id,rows);
    if(locked){cache.set(id,compiled);if(cache.size>8)cache.delete(cache.keys().next().value)}
    return compiled;
  }
  // Serialize entry and first post-close snapshot for each round across server instances.
  async function lockedGame(id,now){
    if(now<id*ROUND+OPEN||cache.has(id))return game(id,now);
    const c=await db.connect();
    try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock($1::bigint)',[id]);
      const {rows}=await c.query('SELECT member_id,label,tier,quantity FROM tombalago_entry WHERE round_id=$1 ORDER BY member_id',[id]);
      const compiled=build(seed,id,rows);await c.query('COMMIT');cache.set(id,compiled);if(cache.size>8)cache.delete(cache.keys().next().value);return compiled;
    }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
  }
  async function tokenBalance(member,client=db){
    return (await client.query(`SELECT (
      (SELECT COALESCE(SUM(amount),0) FROM tombalago_tokens WHERE member_id=$1)+
      (SELECT COALESCE(SUM(amount),0) FROM tombalago_prize WHERE winner_id=$1)-
      (SELECT COALESCE(SUM(amount),0) FROM tombalago_token_reset WHERE member_id=$1)
    )::text AS balance`,[member])).rows[0].balance;
  }
  async function recoverMember(member,now){
    const id=Math.floor(now/ROUND);
    const {rows}=await db.query(`SELECT e.round_id FROM tombalago_entry e WHERE e.member_id=$1 AND e.round_id<=$2
      AND NOT EXISTS(SELECT 1 FROM tombalago_settlement s WHERE s.round_id=e.round_id)
      ORDER BY e.round_id DESC LIMIT 16`,[member,id]);
    for(const r of rows){const n=Number(r.round_id);if(now>=n*ROUND+OPEN)await settle(await lockedGame(n,now),now)}
  }
  async function join(member,input){
    const {tier,quantity,operation}=input??{}, offer=Number.isSafeInteger(tier)?TIERS[tier]:null;
    if(!offer||!Number.isSafeInteger(quantity)||quantity<offer.min||quantity>MAX_CARDS||!validOp(operation))return {status:400,error:'Kart adedi veya fiyat seçimi geçersiz.'};
    await init();const who=String(member.id);await recoverMember(who,clock());const c=await db.connect();
    try{
      await c.query('BEGIN');
      const locked=await c.query('SELECT 1 FROM tombalago_users WHERE id::text=$1 AND NOT blocked FOR UPDATE',[who]);
      if(!locked.rowCount){await c.query('ROLLBACK');return {status:403,error:'Üye girişi gerekli.'}}
      const prior=(await c.query('SELECT * FROM tombalago_tokens WHERE operation=$1',[operation])).rows[0];
      if(prior){await c.query('ROLLBACK');return prior.member_id===who&&prior.kind==='buy'&&prior.tier===tier&&prior.quantity===quantity?{status:200,round:Number(prior.round_id)}:{status:409,error:'Bu işlem numarası kullanılmış.'}}
      const proposed=clock();let id=purchaseRound(proposed);
      await c.query('SELECT pg_advisory_xact_lock($1::bigint)',[id]);
      if(clock()>=id*ROUND+OPEN){id=Math.floor(clock()/ROUND)+1;await c.query('SELECT pg_advisory_xact_lock($1::bigint)',[id])}
      const exists=(await c.query('SELECT 1 FROM tombalago_entry WHERE round_id=$1 AND member_id=$2',[id,who])).rowCount;
      if(exists){await c.query('ROLLBACK');return {status:409,error:'Bu tur için kartların zaten hazır.'}}
      const cost=BigInt(tier*quantity);
      if(BigInt(await tokenBalance(who,c))<cost){await c.query('ROLLBACK');return {status:409,error:'Tombala Jetonu yetersiz. Yönetimden isteyebilirsin.'}}
      await c.query("INSERT INTO tombalago_tokens (operation,member_id,actor,kind,amount,round_id,tier,quantity,at_ms) VALUES($1,$2,$2,'buy',$3,$4,$5,$6,$7)",[operation,who,String(-cost),id,tier,quantity,clock()]);
      await c.query('INSERT INTO tombalago_entry (round_id,member_id,label,tier,quantity) VALUES($1,$2,$3,$4,$5)',[id,who,String(member.username||'TombalaGo üyesi').slice(0,40),tier,quantity]);
      await c.query('COMMIT');return {status:200,round:id};
    }catch(e){await c.query('ROLLBACK').catch(()=>{});if(e.code==='23505')return {status:409,error:'Bu işlem numarası kullanılmış.'};throw e}finally{c.release()}
  }
  async function settle(g,now){
    if(!g.candidates.some(p=>!p.isBot))return;
    const eligible=g.events.map((e,i)=>({...e,i})).filter(e=>e.at<=now&&!e.isBot);
    if(eligible.length) await db.query(`INSERT INTO tombalago_prize(round_id,stage,winner_id,won_at,amount)
      SELECT $1, a.stage,a.winner_id,a.won_at,a.amount FROM jsonb_to_recordset($2::jsonb) AS a(stage smallint,winner_id text,won_at bigint,amount int)
      ON CONFLICT DO NOTHING`,[g.id,JSON.stringify(eligible.map(e=>({stage:e.i+1,winner_id:e.memberId,won_at:e.at,amount:e.prize})))]);
    const f=g.events[2];
    if(f.at<=now)await db.query('INSERT INTO tombalago_settlement(round_id,winner_id,won_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[g.id,null,f.at]);
  }
  async function scoreFor(member,client=db){
    const {rows:[score]}=await client.query(`WITH reset AS (
      SELECT COALESCE(MAX(seq),0) AS seq,COALESCE(MAX(at_ms),-1) AS at_ms FROM tombalago_score_action WHERE member_id=$1 AND kind='reset'
    ) SELECT
      ((SELECT COUNT(*) FROM tombalago_settlement CROSS JOIN reset WHERE winner_id=$1 AND won_at>reset.at_ms)+
       (SELECT COALESCE(SUM(amount),0) FROM tombalago_prize CROSS JOIN reset WHERE winner_id=$1 AND won_at>reset.at_ms))::text AS earned,
      (SELECT COALESCE(SUM(amount),0) FROM tombalago_score_action CROSS JOIN reset WHERE member_id=$1 AND kind='grant' AND tombalago_score_action.seq>reset.seq)::text AS granted`,[member]);
    return {...score,total:String(BigInt(score.earned)+BigInt(score.granted))};
  }
  async function adjust(actor,input){
    if(actor?.role!=='admin')return {error:'Yetki yok.',status:403};
    const {memberId,kind,amount,operation,expectedTokens}=input??{};
    if(kind==='previewTokenReset'||kind==='resetTokens'){
      if(typeof memberId!=='string'||!/^\d{1,18}$/.test(memberId)||
        (kind==='resetTokens'&&(!validOp(operation)||typeof expectedTokens!=='string'||!/^(0|[1-9]\d{0,49})$/.test(expectedTokens))))
        return {status:400,error:'Geçerli üye ID’si ve onaylanan bakiye gerekli.'};
      await init();
      if(kind==='previewTokenReset'){
        const {rows:[u]}=await db.query('SELECT id::text AS id,username FROM tombalago_users WHERE public_id::text=$1 AND NOT blocked',[memberId]);
        if(!u)return {status:404,error:'Üye bulunamadı.'};
        return {status:200,tokens:await tokenBalance(u.id),memberId,name:u.username||'TombalaGo üyesi'};
      }
      const c=await db.connect();
      try{
        await c.query('BEGIN');
        const {rows:[u]}=await c.query('SELECT id::text AS id,username FROM tombalago_users WHERE public_id::text=$1 AND NOT blocked FOR UPDATE',[memberId]);
        if(!u){await c.query('ROLLBACK');return {status:404,error:'Üye bulunamadı.'}}
        const who=String(actor.id), matches=old=>old.actor===who&&old.member_id===u.id&&old.amount===expectedTokens;
        const previous=async()=>(await c.query('SELECT actor,member_id,amount::text FROM tombalago_token_reset WHERE operation=$1',[operation])).rows[0];
        const old=await previous(), tokens=await tokenBalance(u.id,c);
        if(old?!matches(old):tokens!==expectedTokens){
          await c.query('ROLLBACK');return {status:409,error:old?'Bu işlem numarası kullanılmış.':'Bakiye değişti. Tekrar kontrol edip onayla.'};
        }
        if(!old){
          const inserted=await c.query('INSERT INTO tombalago_token_reset(operation,member_id,actor,amount,at_ms) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING operation',[operation,u.id,who,tokens,clock()]);
          if(!inserted.rowCount&&!matches(await previous())){await c.query('ROLLBACK');return {status:409,error:'Bu işlem numarası kullanılmış.'}}
        }
        const remaining=await tokenBalance(u.id,c);
        await c.query('COMMIT');return {status:200,tokens:remaining,name:u.username||'TombalaGo üyesi'};
      }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
    }
    if(typeof memberId!=='string'||!/^\d{1,18}$/.test(memberId)||!['grant','reset','tokens'].includes(kind)||
      typeof operation!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operation)||
      (kind!=='reset'&&(typeof amount!=='string'||!/^[1-9]\d{0,29}$/.test(amount))))return {error:'Üye ID’sini ve puan miktarını kontrol et.',status:400};
    const units=kind==='reset'?'0':amount;
    await init();
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      const {rows:[u]}=await c.query('SELECT id::text AS id,username FROM tombalago_users WHERE public_id::text=$1 AND NOT blocked FOR UPDATE',[memberId]);
      if(!u){await c.query('ROLLBACK');return {error:'Üye bulunamadı.',status:404}}
      if(kind==='tokens'){
        const insert=await c.query("INSERT INTO tombalago_tokens(operation,member_id,actor,kind,amount,at_ms) VALUES($1,$2,$3,'grant',$4,$5) ON CONFLICT(operation) DO NOTHING RETURNING operation",[operation,u.id,String(actor.id),units,clock()]);
        if(!insert.rowCount){
          const old=(await c.query('SELECT actor,member_id,kind,amount::text FROM tombalago_tokens WHERE operation=$1',[operation])).rows[0];
          if(!old||old.actor!==String(actor.id)||old.member_id!==u.id||old.kind!=='grant'||old.amount!==units){await c.query('ROLLBACK');return {status:409,error:'Bu işlem numarası kullanılmış.'}}
        }
        const tokens=await tokenBalance(u.id,c);
        await c.query('COMMIT');return {status:200,tokens,name:u.username||'TombalaGo üyesi'};
      }
      const entry=await c.query(`INSERT INTO tombalago_score_action(operation,actor,member_id,kind,amount,at_ms)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(operation) DO NOTHING RETURNING operation`,[operation,String(actor.id),u.id,kind,units,clock()]);
      if(!entry.rowCount){
        const {rows:[old]}=await c.query('SELECT actor,member_id,kind,amount::text FROM tombalago_score_action WHERE operation=$1',[operation]);
        if(!old||old.actor!==String(actor.id)||old.member_id!==u.id||old.kind!==kind||old.amount!==units){await c.query('ROLLBACK');return {error:'İşlem numarası başka bir işlemde kullanılmış.',status:409}}
      }
      const score=await scoreFor(u.id,c);
      await c.query('COMMIT');return {status:200,score,name:u.username||'TombalaGo üyesi'};
    }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
  }
  async function state(member=null){
    await init();const now=clock(),id=Math.floor(now/ROUND),g=await lockedGame(id,now);
    await settle(g,now);
    const view=publicState(g,now,member);
    if(member){
      view.score=await scoreFor(member);
      view.tokens=await tokenBalance(member);
      view.queued=Boolean((await db.query('SELECT 1 FROM tombalago_entry WHERE round_id=$1 AND member_id=$2',[id+1,member])).rowCount);
    }
    return view;
  }
  let ticking=false;
  async function tick(){
    if(ticking)return;
    ticking=true;
    try{await init();const now=clock(),id=Math.floor(now/ROUND);
      const {rows}=await db.query('SELECT DISTINCT e.round_id FROM tombalago_entry e WHERE e.round_id<=$1 AND NOT EXISTS(SELECT 1 FROM tombalago_settlement s WHERE s.round_id=e.round_id) ORDER BY e.round_id LIMIT 16',[id]);
      for(const r of rows){const n=Number(r.round_id);if(now>=n*ROUND+OPEN)await settle(await lockedGame(n,now),now)}
    }finally{ticking=false}
  }
  return {state,join,tick,adjust,init};
}
module.exports={ROUND,OPEN,BOTS,STAGES,TIERS,NEW_PRIZES_FROM_ROUND,MORE_BOTS_FROM_ROUND,MAX_CARDS,build,publicState,createTombala};
