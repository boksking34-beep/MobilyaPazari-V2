'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createManagementCoins}=require('../management-coins');

const [admin,delegate,member,blocked,otherAdmin]=['a','b','c','d','e'].map(c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12));
const request=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const payload=(publicId,amount,requestId)=>({publicId,amount,requestId});

test('rejects malformed identifiers and amounts before database work',async()=>{
  const coins=createManagementCoins({db:null,initializeWallet:()=>assert.fail('unexpected initialization')});
  for(const amount of [0,-1,1.5,'1e2','1.0','1,000','-1',1000000001,Number.MAX_SAFE_INTEGER+1,{},null]){
    await assert.rejects(coins.transfer(admin,payload(300,amount,request(1))),{status:400});
  }
  await assert.rejects(coins.transfer(admin,payload('0300',1,request(1))),{status:400});
  await assert.rejects(coins.recipient(admin,'9223372036854775808'),{status:400});
  await assert.rejects(coins.transfer(admin,payload(300,1,'not UUID')),{status:400});
  await assert.rejects(coins.transfer('anonymous',payload(300,1,request(1))),{status:403});
});

let PGlite;
try{({PGlite}=require('@electric-sql/pglite'));}catch{}
test('isolated SQL verifies an atomic ledger-and-wallet grant, concurrent retry, caps, and zero other awards',{skip:!PGlite},async t=>{
  const sql=new PGlite();
  t.after(()=>sql.close());
  await sql.exec('CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL,public_id bigint UNIQUE,username text,blocked boolean NOT NULL DEFAULT false)');
  for(const [id,role,publicId,username,isBlocked] of [
    [admin,'admin',1,'ARAS',false],[delegate,'user',200,'Delegeli',false],
    [member,'user',300,null,false],[blocked,'user',400,'Engelli',true],
    [otherAdmin,'admin',500,'Diğer Yönetim',false]
  ]){
    await sql.query('INSERT INTO users VALUES($1,$2,$3,$4,$5)',[id,role,publicId,username,isBlocked]);
  }
  await sql.exec(fs.readFileSync(require.resolve('../live-gifts.sql'),'utf8'));
  // PGlite provides one SQL connection. Queue concurrent requests at checkout so
  // statements from separate transactions cannot mix on the fixture connection.
  let turn=Promise.resolve();
  const query=(text,params)=>sql.query(text,params);
  const db={query,async connect(){
    const previous=turn;
    let release;
    turn=new Promise(resolve=>{release=resolve;});
    await previous;
    return {query,release};
  }};
  const coins=createManagementCoins({db,initializeWallet:async()=>{}});
  assert.deepEqual(await coins.recipient(admin,'200'),{publicId:'200',username:'Delegeli'});
  assert.deepEqual(await coins.recipient(admin,300),{publicId:'300',username:'uye300'});
  for(const id of ['1','400','500','999'])await assert.rejects(coins.recipient(admin,id),{status:404});
  await assert.rejects(coins.recipient(delegate,300),{status:403});
  await assert.rejects(coins.transfer(delegate,payload(300,100,request(1))),{status:403});

  const duplicate=payload(200,1000000000,request(12));
  const retryPair=await Promise.all([coins.transfer(admin,duplicate),coins.transfer(admin,duplicate)]);
  assert.deepEqual(retryPair,[
    {publicId:'200',username:'Delegeli',amount:'1000000000',balance:'1000000000',alreadyApplied:false},
    {publicId:'200',username:'Delegeli',amount:'1000000000',balance:'1000000000',alreadyApplied:true}
  ]);
  await assert.rejects(coins.transfer(admin,payload(200,10,request(12))),{status:409});
  await assert.rejects(coins.transfer(admin,payload(300,1000000000,request(12))),{status:409});
  await assert.rejects(coins.transfer(otherAdmin,duplicate),{status:409});
  const ledger=(await query('SELECT user_id,actor_id,delta::text,reason,topup_id,gift_xp FROM gift_ledger')).rows;
  assert.deepEqual(ledger,[{user_id:delegate,actor_id:admin,delta:'1000000000',reason:'admin_adjustment',topup_id:null,gift_xp:null}]);
  assert.deepEqual((await query('SELECT user_id,balance::text FROM gift_wallets')).rows,[{user_id:delegate,balance:'1000000000'}]);
  for(const table of ['gift_topups','broadcaster_quota']){
    assert.equal((await query('SELECT 1 FROM '+table)).rows.length,0);
  }

  await query('INSERT INTO gift_wallets VALUES($1,$2)',[member,'9007199254740990']);
  await assert.rejects(coins.transfer(admin,payload(300,2,request(13))),{status:409});
  assert.equal((await query('SELECT id FROM gift_ledger WHERE id=$1',[request(13)])).rows.length,0);
  const capped=await coins.transfer(admin,payload(300,1,request(13)));
  assert.equal(capped.balance,'9007199254740991');
  assert.equal((await coins.transfer(admin,payload(300,1,request(13)))).alreadyApplied,true);

  await query('UPDATE users SET role=$1 WHERE id=$2',['user',admin]);
  await assert.rejects(coins.transfer(admin,payload(200,1,request(14))),{status:403});
});
