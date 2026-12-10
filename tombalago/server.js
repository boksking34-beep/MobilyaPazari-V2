'use strict';
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {createHash,timingSafeEqual}=require('node:crypto');
const {createTombala}=require('./tombala');
const auth=require('./accounts');
const {tokenReport}=require('./reports');
const {prefix:arasPrefix,createArasMedia}=require('./aras-media');
const assets=Object.fromEntries(Object.entries({
 '/':'tombala.html','/tombala':'tombala.html','/reports.js':'reports-ui.js','/robots.txt':'robots.txt','/defne.js':'defne.js','/aras.js':'aras.js','/machine-loop-v2.mp4':'machine-loop-v2.mp4','/machine-loop-v2.webp':'machine-loop-v2.webp','/defne-idle.mp4':'defne-idle.mp4','/defne-talk.mp4':'defne-talk.mp4','/manifest.webmanifest':'manifest.webmanifest','/icon-192.png':'icon-192.png',
 '/icon-512.png':'icon-512.png','/mark.svg':'mark.svg','/brand-192.png':'brand-192.png','/brand-512.png':'brand-512.png','/tombala-defne.webp':'tombala-defne.webp','/sw.js':'sw.js','/offline':'offline.html'
}).map(([key,name])=>[key,readFileSync(__dirname+'/'+name)]));
const script=assets['/'].toString().match(/<script>([\s\S]*?)<\/script>/)?.[1];
const hash=createHash('sha256').update(script).digest('base64');
const types={'/reports.js':'text/javascript; charset=utf-8','/aras.js':'text/javascript; charset=utf-8','/machine-loop-v2.mp4':'video/mp4','/machine-loop-v2.webp':'image/webp','/defne.js':'text/javascript; charset=utf-8','/defne-idle.mp4':'video/mp4','/defne-talk.mp4':'video/mp4','/mark.svg':'image/svg+xml','/':'text/html; charset=utf-8','/tombala':'text/html; charset=utf-8','/robots.txt':'text/plain; charset=utf-8','/manifest.webmanifest':'application/manifest+json','/tombala-defne.webp':'image/webp','/sw.js':'text/javascript; charset=utf-8','/offline':'text/html; charset=utf-8'};
const failure=(status,error)=>({status,error});
async function input(req){
 if(!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type']??''))throw failure(415,'JSON istek gerekli.');
 let n=0;const chunks=[];
 for await(const chunk of req){n+=chunk.length;if(n>4096)throw failure(413,'İstek çok büyük.');chunks.push(chunk);}
 try{const value=JSON.parse(Buffer.concat(chunks));if(!value||Array.isArray(value)||typeof value!=='object')throw Error();return value}
 catch{throw failure(400,'Geçersiz istek.')}
}
async function buildServer(db,{origin,clock=Date.now,trustProxy=false,openSignup=false,setupCodeSha256=''}={}){
 const url=new URL(origin);
 if(url.origin!==origin||!['https:','http:'].includes(url.protocol))throw Error('PUBLIC_ORIGIN tam köken olmalı (örnek: https://uygulama.example).');
 if(url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('HTTPS gerekli.');
 await auth.initAccounts(db);
 if(setupCodeSha256&&!/^[a-f0-9]{64}$/.test(setupCodeSha256))throw Error('TOMBALAGO_SETUP_CODE_SHA256 geçerli bir SHA-256 olmalı.');
 let canSetup=Boolean(setupCodeSha256)&&!await auth.hasOwner(db);
 const game=createTombala(db,{clock});
 const arasMedia=createArasMedia(db);
 const bucket=new Map();
 let sweep=0;
 function limited(key,max){
  const now=clock();
  if(now>sweep){sweep=now+60000;for(const [k,v] of bucket)if(v.until<=now)bucket.delete(k)}
  let b=bucket.get(key);
  if(!b||b.until<=now){if(bucket.size>=10000)return true;bucket.set(key,b={count:0,until:now+60000})}
  return ++b.count>max;
 }
 const cookieName=url.protocol==='https:'?'__Host-tombalago':'tombalago';
 const token=req=>((req.headers.cookie??'').split(/;\s*/).find(v=>v.startsWith(cookieName+'='))??'').slice(cookieName.length+1);
 const cookie=(res,value,max)=>res.setHeader('Set-Cookie',cookieName+'='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+max+(url.protocol==='https:'?'; Secure':''));
 const visible=u=>u?{name:u.username,publicId:u.public_id,management:u.role==='admin'}:null;
 const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  if(url.protocol==='https:')res.setHeader('Strict-Transport-Security','max-age=31536000');
  res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self' 'sha256-${hash}'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
  const reply=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))};
  let path;
  try{
   path=new URL(req.url,origin).pathname;
   if(path.startsWith(arasPrefix)&&(req.method==='GET'||req.method==='HEAD'))return await arasMedia(req,res,path);
   if(req.method==='GET'&&path==='/healthz'){await db.query('SELECT 1');return reply(200,{ok:true})}
   if((req.method==='GET'||req.method==='HEAD')&&(assets[path] instanceof Buffer)){
    const payload=assets[path],mime=types[path]??'image/png';
    if(mime==='video/mp4'){
     const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
     res.setHeader('Accept-Ranges','bytes');res.setHeader('Cache-Control','public, max-age=3600');
     if(range){
      const start=Number(range[1]),end=range[2]?Math.min(Number(range[2]),payload.length-1):payload.length-1;
      if(start>end||start>=payload.length){res.writeHead(416,{'Content-Range':'bytes */'+payload.length});return res.end()}
      res.writeHead(206,{'Content-Type':mime,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${payload.length}`});
      return res.end(req.method==='HEAD'?undefined:payload.subarray(start,end+1));
     }
    }
    res.writeHead(200,{'Content-Type':mime,'Content-Length':payload.length});return res.end(req.method==='HEAD'?undefined:payload);
   }
   if(req.method==='GET'&&path==='/api/tombala/state'){
    const u=await auth.account(db,token(req),clock());
    return reply(200,{...await game.state(u?.id),management:u?.role==='admin',account:visible(u),openSignup,setupAvailable:canSetup});
   }
   if(req.method==='GET'&&['/api/tombala/report','/api/tombala/report/team'].includes(path)){
    const user=await auth.account(db,token(req),clock());
    if(!user)return reply(401,failure(401,'Önce hesabına giriş yap.'));
    const team=path.endsWith('/team');
    if(team&&user.role!=='admin')return reply(403,failure(403,'Bu rapor yalnızca Yönetim için.'));
    if(limited('report:'+user.id,50))return reply(429,failure(429,'Biraz bekleyip tekrar dene.'));
    const q=new URL(req.url,origin).searchParams;
    await game.init();
    const result=await tokenReport(db,{user,team,period:q.get('period')??'round',now:clock(),memberId:q.get('memberId'),after:q.get('after')??'0',sheet:q.get('format')==='sheet'});
    return reply(result.status,result);
   }
   if(req.method!=='POST')return reply(404,failure(404,'Sayfa bulunamadı.'));
   if(req.headers.origin!==origin)return reply(403,failure(403,'Geçersiz istek kaynağı.'));
   if(['/api/signup','/api/login','/api/setup'].includes(path)){
    if(path==='/api/signup'&&!openSignup)return reply(403,failure(403,'Üye kaydı şimdilik kapalı.'));
    if(path==='/api/setup'&&!canSetup)return reply(404,failure(404,'Kurulum kapalı.'));
    const payload=await input(req);
    const forwarded=String(req.headers['x-forwarded-for']??'').split(',').at(-1).trim().slice(0,64);
    const ip=(trustProxy&&forwarded)||req.socket.remoteAddress||'unknown';
    if(limited('ip:'+ip, path==='/api/signup'?10:45)||limited('login:'+auth.normalizeHandle(payload.handle).slice(0,24),10))return reply(429,failure(429,'Çok fazla deneme. Bir dakika sonra tekrar dene.'));
    if(path==='/api/setup'){
     const code=payload.setupCode;
     if(typeof code!=='string'||code.length<24||code.length>128||!timingSafeEqual(createHash('sha256').update(code).digest(),Buffer.from(setupCodeSha256,'hex')))
      return reply(401,failure(401,'Kurulum kodu doğrulanamadı.'));
    }
    const result=path==='/api/signup'?await auth.createAccount(db,payload)
     :path==='/api/setup'?await auth.provisionOwner(db,payload):{status:200,user:await auth.login(db,payload)};
    if(path==='/api/setup'&&(result.user||await auth.hasOwner(db)))canSetup=false;
    if(!result.user)return reply(result.error?result.status:401,result.error?result:failure(401,'Kullanıcı adı veya parola yanlış.'));
    await auth.logout(db,token(req));
    cookie(res,await auth.session(db,result.user,clock()),auth.sessionSeconds);
    return reply(result.status,{account:visible(result.user)});
   }
   if(path==='/api/logout'){await auth.logout(db,token(req));cookie(res,'',0);return reply(200,{ok:true})}
   if(!['/api/tombala/join','/api/tombala/manage'].includes(path))return reply(404,failure(404,'Sayfa bulunamadı.'));
   const u=await auth.account(db,token(req),clock());
   if(!u)return reply(401,failure(401,'Önce hesabına giriş yap.'));
   if(path==='/api/tombala/manage'&&u.role!=='admin')return reply(403,failure(403,'Bu işlem yalnızca Yönetim için.'));
   const payload=await input(req);
   const result=path==='/api/tombala/join'?await game.join(u,payload):await game.adjust(u,payload);
   return reply(result.status,result);
  }catch(e){
   if(typeof e?.status==='number'&&res.headersSent===false)return reply(e.status,e);
   if(!res.headersSent)reply(503,failure(503,'TombalaGo geçici olarak kullanılamıyor.'));
   else res.end();
   if(process.env.NODE_ENV!=='test')console.error('TombalaGo request failed',path??'',e?.code??e?.name??'Error');
  }
 });
 server.requestTimeout=15000;server.headersTimeout=10000;
 return {server,game};
}
if(require.main===module){
 const {Pool}=require('pg');
 (async()=>{
  if(!process.env.DATABASE_URL)throw Error('Bağımsız TombalaGo veritabanı için DATABASE_URL gerekli.');
  const origin=process.env.PUBLIC_ORIGIN||process.env.RENDER_EXTERNAL_URL;
  if(!origin)throw Error('PUBLIC_ORIGIN gerekli (Render otomatik sağlar).');
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:8,connectionTimeoutMillis:10000});
  const {server,game}=await buildServer(pool,{origin,trustProxy:process.env.TRUST_PROXY==='1',openSignup:process.env.TOMBALAGO_OPEN_SIGNUP==='1',setupCodeSha256:process.env.TOMBALAGO_SETUP_CODE_SHA256});
  const interval=setInterval(()=>game.tick().catch(e=>console.error('TombalaGo rounds:',e?.code??e?.name)),3000);
  interval.unref();
  server.listen(Number(process.env.PORT??3000),'0.0.0.0',()=>console.log('TombalaGo hazır.'));
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{clearInterval(interval);server.close(()=>{void pool.end().then(()=>process.exit(0))})});
 })().catch(e=>{console.error('TombalaGo başlatılamadı:',e?.code??e?.message);process.exit(1)});
}
module.exports={buildServer};
