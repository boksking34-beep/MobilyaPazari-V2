const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {Pool}=require('pg');const db=new Pool({connectionString:process.env.DATABASE_URL});
const {createDelegatedModeration}=require('./delegated-moderation');
const {createStaffRuntime,banMessage}=require('./staff-runtime');
const moderation=createDelegatedModeration({db});
const publicOrigin='https://mobilya-pazari-v2.onrender.com';
const key=a=>crypto.createHash('sha256').update(JSON.stringify([a.title,a.price,a.city,a.category,a.description,a.phone,a.image,a.product||''])).digest('hex');

const hash=t=>crypto.createHash('sha256').update(t).digest('hex');
const derive=(p,s)=>new Promise((ok,no)=>crypto.scrypt(p,s,64,(e,k)=>e?no(e):ok(k.toString('hex'))));
const {sessionToken,sessionCookie,validateSignupUsername,validateSignupAvatar,lookupSession,issueSession,registerMember}=require('./member-auth');
async function account(req,res){
  const token=sessionToken(req);
  const {user,renewed}=await lookupSession(db,token,{renew:Boolean(res)});
  if(user){
    const expiry=await moderation.isAccountBanned(user.id);
    if(expiry){req.temporaryBanExpiresAt=expiry;return null;}
  }
  if(renewed)res.setHeader('Set-Cookie',sessionCookie(token));
  return user;
}
async function body(req,max=14000000){
  let b='';
  for await(const c of req){b+=c;if(b.length>max)throw Error('İstek çok büyük')}
  return JSON.parse(b);
}
const attempts=new Map();
const cleanupAttempts=setInterval(()=>{const now=Date.now();for(const [ip,a] of attempts)if(now-a[1]>600000)attempts.delete(ip)},600000);
cleanupAttempts.unref();
async function auth(req,res,url,reply){
  if(url==='/auth/me'){
    if(req.method!=='GET')return reply(405,{error:'Geçersiz işlem'});
    const user=await account(req,res);
    if(req.temporaryBanExpiresAt)return reply(200,{user:null,ban:{expiresAt:req.temporaryBanExpiresAt,message:banMessage(req.temporaryBanExpiresAt)}});
    return reply(200,{user:user?{...user,staffRole:await moderation.getRole(user.id)}:null});
  }
  if(req.method!=='POST')return reply(405,{error:'Geçersiz işlem'});
  if(req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Geçersiz kaynak'});
  if(url==='/auth/logout'){
    const token=sessionToken(req);
    if(token){
      await markPresenceLogout(hash(token));
      await roomEvents.logout(hash(token)).catch(()=>{});
    }
    res.setHeader('Set-Cookie',sessionCookie(null));
    return reply(200,{ok:true});
  }
  const ip=String(req.headers['x-forwarded-for']||'').split(',').pop().trim()||req.socket.remoteAddress;
  const now=Date.now();let a=attempts.get(ip)||[0,now];
  if(now-a[1]>600000)a=[0,now];
  if(++a[0]>30)return reply(429,{error:'Daha sonra tekrar deneyin'});
  attempts.set(ip,a);
  const b=await body(req,url==='/auth/register'?2_012_000:14_000_000);
  const email=String(b.email||'').trim().toLowerCase(),p=typeof b.password==='string'?b.password:'';
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return reply(400,{error:'Geçerli bir e-posta adresi gir.'});
  if(url==='/auth/register'&&(p.length<4||p.length>8))return reply(400,{error:'Kayıt şifresi 4–8 karakter olmalı.'});
  if(url==='/auth/login'&&(p.length<4||p.length>128))return reply(400,{error:'Geçersiz şifre uzunluğu.'});
  if(url==='/auth/activate'&&(p.length<12||p.length>128))return reply(400,{error:'Yönetici şifresi 12–128 karakter olmalı.'});
  let u,token;
  if(url==='/auth/activate'){
    if(email!=='boksking34@gmail.com'||!process.env.ADMIN_SETUP_CODE||hash(String(b.code||''))!==hash(process.env.ADMIN_SETUP_CODE))return reply(403,{error:'Aktivasyon geçersiz'});
    const salt=crypto.randomBytes(16).toString('hex');
    u=(await db.query("INSERT INTO users(email,password_hash,role) SELECT $1,$2,'admin' WHERE NOT EXISTS(SELECT 1 FROM users WHERE role='admin') ON CONFLICT DO NOTHING RETURNING id,email,role,username",[email,salt+':'+await derive(p,salt)])).rows[0];
    if(!u)return reply(409,{error:'Aktivasyon kullanılmış'});
  }else if(url==='/auth/register'){
    if(email==='boksking34@gmail.com')return reply(403,{error:'Yönetici hesabı ayrı kurulur'});
    const username=validateSignupUsername(b.username);
    if(!username)return reply(400,{error:'Geçerli bir kullanıcı adı seç. 3–40 karakter ve en az bir harf gerekli.'});
    const avatar=validateSignupAvatar(b.avatar);
    if(!avatar)return reply(400,{error:'Geçerli bir JPG, PNG veya WebP profil fotoğrafı seç.'});
    const salt=crypto.randomBytes(16).toString('hex');
    const result=await registerMember(db,{email,passwordHash:salt+':'+await derive(p,salt),username,avatar});
    if(result.error==='username')return reply(409,{error:'Bu kullanıcı adı zaten kullanılıyor.'});
    if(result.error)return reply(409,{error:'Kayıt oluşturulamadı. E-posta zaten kayıtlıysa giriş yap.'});
    u=result.user;token=result.token;
  }else if(url==='/auth/login'){
    u=(await db.query('SELECT * FROM users WHERE email=$1',[email])).rows[0];
    const [salt,h]=(u?.password_hash||'0000000000000000:'+ '0'.repeat(128)).split(':');
    const k=await derive(p,salt);
    if(!u||u.blocked||!crypto.timingSafeEqual(Buffer.from(k,'hex'),Buffer.from(h,'hex')))return reply(401,{error:'Giriş başarısız'});
  }else return reply(404,{error:'Bulunamadı'});
  const expiry=await moderation.isAccountBanned(u.id);
  if(expiry)return reply(403,{error:banMessage(expiry),expiresAt:expiry});
  const admin=u.role==='admin';
  const staffRole=await moderation.getRole(u.id);
  res.setHeader('Set-Cookie',sessionCookie(token||await issueSession(db,u.id,{admin}),{admin}));
  return reply(200,{user:{id:u.id,email:u.email,role:u.role,username:u.username??null,staffRole}});
}

async function boost(req,url,reply){const u=await account(req);if(!u)return reply(401,{error:'Giriş gerekli'});const admin=u.role==='admin';if(req.method==='GET'){
if(url==='/boost/admin-payments'){
  if(!admin)return reply(403,{error:'Bu ekran yöneticiye özel'});
  const projection=`SELECT o.id,o.days,o.amount,o.status,o.created_at,o.approved_at,o.expires_at,
    l.payload->>'title' AS title,u.public_id,u.email AS payer_email,
    COALESCE(l.owner_id=o.user_id,false) AS can_apply
    FROM boost_orders o LEFT JOIN listings l ON l.id=o.listing_id JOIN users u ON u.id=o.user_id
    WHERE o.amount>0`;
  const [waiting,recent]=await Promise.all([
    db.query(projection+" AND o.status='reported' ORDER BY o.created_at"),
    db.query(projection+" AND o.status IN ('approved','rejected') ORDER BY COALESCE(o.approved_at,o.created_at) DESC LIMIT 30")
  ]);
  return reply(200,{waiting:waiting.rows,recent:recent.rows});
}
if(url==='/boost/settings')return reply(200,(await db.query('SELECT * FROM boost_settings WHERE id=1')).rows[0]);if(url==='/boost/orders')return reply(200,(await db.query("SELECT o.*,l.payload->>'title' AS title,u.email AS payer_email FROM boost_orders o JOIN listings l ON l.id=o.listing_id JOIN users u ON u.id=o.user_id WHERE ($1 OR o.user_id=$2) ORDER BY o.created_at DESC LIMIT 500",[admin,u.id])).rows);return reply(404,{error:'Bulunamadı'})}if(req.method!=='POST'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});const b=await body(req);let q;if(url==='/boost/settings'&&admin){const p=[b.price_day,b.price_week,b.price_month].map(Number);const iban=String(b.iban||'').replace(/\s/g,'').toUpperCase();if(!/^TR\d{24}$/.test(iban)||p.some(n=>!Number.isInteger(n)||n<1||n>1000000)||!String(b.bank_name||'').trim()||!String(b.account_holder||'').trim())return reply(400,{error:'Banka bilgilerini ve fiyatları kontrol edin'});q=await db.query('UPDATE boost_settings SET bank_name=$1,account_holder=$2,iban=$3,price_day=$4,price_week=$5,price_month=$6 WHERE id=1 RETURNING id',[String(b.bank_name).slice(0,100),String(b.account_holder).slice(0,100),iban,...p])}else if(url==='/boost/free'){q=await db.query("WITH claim AS (INSERT INTO free_boost_claims(user_id) SELECT $1 WHERE EXISTS(SELECT 1 FROM listings WHERE id=$2 AND owner_id=$1) ON CONFLICT DO NOTHING RETURNING user_id) INSERT INTO boost_orders(user_id,listing_id,days,amount,status,approved_at,expires_at) SELECT user_id,$2,1,0,'approved',now(),now()+interval '1 day' FROM claim RETURNING id",[u.id,String(b.id)])}else if(url==='/boost/order'){const d=Number(b.days);if(![1,7,30].includes(d))return reply(400,{error:'Paket geçersiz'});q=await db.query("INSERT INTO boost_orders(user_id,listing_id,days,amount) SELECT $1,l.id,$3,CASE $3 WHEN 1 THEN s.price_day WHEN 7 THEN s.price_week ELSE s.price_month END FROM listings l CROSS JOIN boost_settings s WHERE l.id=$2 AND l.owner_id=$1 AND s.iban<>'' RETURNING id,amount",[u.id,String(b.id),d])}else if(url==='/boost/report'){q=await db.query("UPDATE boost_orders SET status='reported' WHERE id=$1 AND user_id=$2 AND status='pending' RETURNING id",[b.id,u.id])}else if(url==='/boost/approve'&&admin){q=await db.query("UPDATE boost_orders SET status='approved',approved_at=now(),expires_at=now()+days*interval '1 day' WHERE id=$1 AND status='reported' AND EXISTS (SELECT 1 FROM listings l WHERE l.id=boost_orders.listing_id AND l.owner_id=boost_orders.user_id) RETURNING id,expires_at",[b.id])}else if(url==='/boost/reject'&&admin){q=await db.query("UPDATE boost_orders SET status='rejected' WHERE id=$1 AND status='reported' RETURNING id",[b.id])}else if(url==='/boost/block'&&admin){if(typeof b.blocked!=='boolean')return reply(400,{error:'Ban durumu geçersiz'});
q=await db.query(`
  WITH updated_user AS (
    UPDATE users SET blocked=$2 WHERE email=$1 AND role='user' RETURNING id
  ), revoked_sessions AS (
    DELETE FROM sessions USING updated_user
    WHERE sessions.user_id=updated_user.id AND $2
  )
  SELECT id FROM updated_user
`,[String(b.email),b.blocked])}else return reply(403,{error:'Yetki yok'});return reply(q.rowCount?200:409,q.rows[0]||{error:'İşlem yapılamadı; hak, ilan veya banka ayarlarını kontrol edin'})}
let profileSymbolSchema;
function ensureProfileSymbol() {
  return profileSymbolSchema ||= db.query(
    "ALTER TABLE member_profiles ADD COLUMN IF NOT EXISTS profile_symbol text CHECK (profile_symbol IN ('woman','man'))"
  ).catch(error=>{profileSymbolSchema=null;throw error});
}
async function profile(req,url,reply){
if (req.method==='GET' && url.startsWith('/profile/room/')) {
  const id=url.slice('/profile/room/'.length);
  if (!memberId.test(id)) return reply(400,{error:'Geçersiz üye'});
  const viewer=await account(req);
  if (!viewer) return reply(401,{error:'Üye girişi gerekli'});
  return reply(200,{room:await roomPresence.find(viewer.id,id.toLowerCase())});
}
if (req.method==='GET' && url.startsWith('/profile/symbol/')) {
  const id=url.slice('/profile/symbol/'.length);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return reply(400,{error:'Geçersiz üye'});
  await ensureProfileSymbol();
  const {rows:[member]}=await db.query('SELECT p.profile_symbol FROM users u LEFT JOIN member_profiles p ON p.user_id=u.id WHERE u.id=$1 AND NOT u.blocked',[id]);
  return reply(member?200:404,member||{error:'Üye bulunamadı'});
}
if(req.method==='GET'&&url.startsWith('/profile/find/')){let q=decodeURIComponent(url.slice(14)).trim().replace(/^@/,'');if(!q||q.length>40)return reply(400,{error:'Kullanıcı adı veya ID girin'});let p=(await db.query("SELECT id FROM users WHERE NOT blocked AND (public_id::text=$1 OR lower(COALESCE(username,'uye'||public_id::text))=lower($1))",[q])).rows[0];return reply(p?200:404,p||{error:'Üye bulunamadı'})}if(req.method==='GET'&&url==='/profile/management'){return reply(200,(await db.query("SELECT id FROM users WHERE role='admin' AND NOT blocked ORDER BY created_at LIMIT 1")).rows[0]||{})}if(req.method==='GET'&&url.startsWith('/profile/shop/')){await ensureProfileSymbol();let id=url.split('/').pop();if(!/^[a-f0-9-]{36}$/i.test(id))return reply(400,{error:'Geçersiz mağaza'});let p=(await db.query("SELECT u.id,u.role,u.public_id,COALESCE(u.username,'uye'||u.public_id::text) AS username,u.member_type,u.verified,u.trust_score,(SELECT count(*)::int FROM shop_follows WHERE shop_id=u.id) AS followers,(SELECT count(*)::int FROM shop_follows WHERE user_id=u.id) AS following,CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS shop_name,p.bio,p.city,p.avatar,p.cover,p.theme,p.profile_symbol FROM users u LEFT JOIN member_profiles p ON p.user_id=u.id WHERE u.id=$1 AND NOT u.blocked",[id])).rows[0];if(p)p.staffRole=await moderation.getRole(p.id);return reply(p?200:404,p||{error:'Mağaza bulunamadı'})}const u=await account(req);if(!u)return reply(401,{error:'Giriş gerekli'});if(url==='/profile/trust'&&req.method==='POST'){if(u.role!=='admin'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});let b=await body(req);if(b.score!==null&&(!Number.isInteger(b.score)||b.score<0||b.score>100))return reply(400,{error:'0-100 arası puan girin'});let r=await db.query("UPDATE users SET trust_score=$2 WHERE id=$1 AND member_type='seller'",[b.id,b.score]);return reply(r.rowCount?200:400,{ok:!!r.rowCount})}if(url==='/profile/verify'&&req.method==='POST'){if(u.role!=='admin'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});let b=await body(req);let r=await db.query("UPDATE users SET verified=$2 WHERE id=$1 AND member_type='seller' AND NOT blocked",[b.id,b.verified===true]);return reply(r.rowCount?200:400,{ok:!!r.rowCount})}if(url!=='/profile/me')return reply(404,{error:'Bulunamadı'});await ensureProfileSymbol();if(req.method==='GET')return reply(200,(await db.query("SELECT u.public_id,COALESCE(u.username,'uye'||u.public_id::text) AS username,u.member_type,u.verified,u.trust_score,(SELECT count(*)::int FROM shop_follows WHERE shop_id=u.id) AS followers,(SELECT count(*)::int FROM shop_follows WHERE user_id=u.id) AS following,COALESCE(u.username,'uye'||u.public_id::text) AS shop_name,p.bio,p.city,p.avatar,p.cover,p.theme,p.profile_symbol FROM users u LEFT JOIN member_profiles p ON p.user_id=u.id WHERE u.id=$1",[u.id])).rows[0]||{});if(req.method!=='POST'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});let b=await body(req),name=String(b.shop_name||'').trim().slice(0,80),avatar=String(b.avatar||'');const symbol=b.profile_symbol;
if (symbol!==undefined && symbol!==null && symbol!=='woman' && symbol!=='man')
  return reply(400,{error:'Geçersiz profil simgesi'});
const gif=avatar.startsWith('data:image/gif;base64,');if(!name||avatar.length>(gif?10666690:2000000)||(gif&&(!/^data:image\/gif;base64,R0lGOD(?:dh|lh)/.test(avatar)||Buffer.byteLength(avatar.slice('data:image/gif;base64,'.length),'base64')>8000000))||(avatar&&!/^data:(image\/(jpeg|png|webp|gif)|video\/(mp4|webm));base64,[A-Za-z0-9+/=]+$/.test(avatar)))return reply(400,{error:'Mağaza adı veya fotoğraf geçersiz'});if(!/^[\p{L}\p{N}_ .-]{3,40}$/u.test(name)||/^\d+$/.test(name)||(/^uye[0-9]+$/i.test(name)&&!(await db.query("SELECT 1 FROM users WHERE id=$1 AND 'uye'||public_id::text=lower($2)",[u.id,name])).rowCount))return reply(400,{error:'İsim 3-40 karakter olmalı; sadece rakam veya ayrılmış üye adı kullanılamaz'});let cover=String(b.cover||''),theme=String(b.theme||'#176b4b');if(cover.length>1500000||(cover&&!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(cover))||!/^#[0-9a-f]{6}$/i.test(theme))return reply(400,{error:'Kapak fotoğrafı veya tema geçersiz'});try{await db.query('UPDATE users SET username=$2 WHERE id=$1',[u.id,name])}catch(e){if(e.code==='23505')return reply(409,{error:'Bu isim zaten kullanılıyor'});throw e}await db.query('INSERT INTO member_profiles(user_id,shop_name,bio,city,avatar,cover,theme,profile_symbol) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(user_id) DO UPDATE SET shop_name=EXCLUDED.shop_name,bio=EXCLUDED.bio,city=EXCLUDED.city,avatar=EXCLUDED.avatar,cover=COALESCE($6,member_profiles.cover),theme=COALESCE($7,member_profiles.theme),profile_symbol=CASE WHEN $9::boolean THEN EXCLUDED.profile_symbol ELSE member_profiles.profile_symbol END',[u.id,name,String(b.bio||'').slice(0,500),String(b.city||'').slice(0,60),avatar,cover,theme,symbol??null,symbol!==undefined]);await db.query("UPDATE users SET verified=CASE WHEN member_type<>$2 THEN false ELSE verified END,member_type=$2 WHERE id=$1",[u.id,b.member_type==='seller'?'seller':'customer']);return reply(200,{ok:true})}
async function support(req,url,reply){const u=await account(req);if(!u)return reply(401,{error:'Destek için giriş yapın'});const admin=u.role==='admin';if(req.method==='GET'&&url==='/support/inbox'){if(!admin)return reply(403,{error:'Yetki yok'});return reply(200,(await db.query("SELECT u.id,u.email,u.member_type,u.verified,p.shop_name,p.city,p.avatar,count(m.id) FILTER (WHERE NOT m.from_admin AND m.read_at IS NULL)::int AS unread,max(m.created_at) AS latest FROM support_messages m JOIN users u ON u.id=m.user_id LEFT JOIN member_profiles p ON p.user_id=u.id GROUP BY u.id,u.email,u.member_type,u.verified,p.shop_name,p.city,p.avatar ORDER BY latest DESC LIMIT 200")).rows)}if(req.method==='GET'&&url==='/support/unread'){let q=admin?"SELECT count(*)::int AS count FROM support_messages WHERE NOT from_admin AND read_at IS NULL":"SELECT count(*)::int AS count FROM support_messages WHERE user_id=$1 AND from_admin AND read_at IS NULL";return reply(200,(await db.query(q,admin?[]:[u.id])).rows[0])}if(req.method!=='POST'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});let b=await body(req),id=admin?String(b.user_id||''):u.id;if(!/^[a-f0-9-]{36}$/i.test(id))return reply(400,{error:'Üye seçin'});if(url==='/support/thread'){await db.query('UPDATE support_messages SET read_at=now() WHERE user_id=$1 AND from_admin<>$2 AND read_at IS NULL',[id,admin]);return reply(200,(await db.query('SELECT * FROM (SELECT id,from_admin,message,created_at FROM support_messages WHERE user_id=$1 ORDER BY id DESC LIMIT 100) t ORDER BY id',[id])).rows)}if(url==='/support/send'){let m=String(b.message||'').trim();if(!m||m.length>2000)return reply(400,{error:'Mesaj 1-2000 karakter olmalı'});let q=await db.query("INSERT INTO support_messages(user_id,from_admin,message) SELECT $1,$2,$3 WHERE (SELECT count(*) FROM support_messages WHERE user_id=$1 AND from_admin=$2 AND created_at>now()-interval '1 minute')<10",[id,admin,m]);return reply(q.rowCount?200:429,q.rowCount?{ok:true}:{error:'Bir dakika bekleyin'})}return reply(404,{error:'Bulunamadı'})}
const manifest={id:'/',name:'PartyGo',short_name:'PartyGo',lang:'tr',start_url:'/',scope:'/',display:'standalone',background_color:'#0e0c19',theme_color:'#0e0c19',share_target:{action:'/sesli-odalar',method:'GET',enctype:'application/x-www-form-urlencoded',params:{url:'yt_url',text:'yt_text',title:'yt_title'}},icons:[192,512].map(n=>({src:'/icon-'+n+'.png?v=partygo-2',sizes:n+'x'+n,type:'image/png',purpose:'any'}))};
const icons=Object.fromEntries([192,512].map(size=>[size,fs.readFileSync(path.join(__dirname,'partygo-icon-'+size+'.png'))]));
const sw="self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.mode==='navigate'&&new URL(e.request.url).origin===self.location.origin&&new URL(e.request.url).pathname!=='/sesli-oda-anasayfa'&&new URL(e.request.url).searchParams.get('voiceHome')!=='1')e.respondWith(fetch(e.request).catch(()=>new Response('<meta charset=utf-8><h2>PartyGo</h2><p>İnternet bağlantınızı kontrol edip tekrar deneyin.</p><a href=/ >Tekrar dene</a>',{headers:{'Content-Type':'text/html; charset=utf-8'}})))})";


let analyticsReady;
function analyticsInit(){return analyticsReady||(analyticsReady=db.query("CREATE TABLE IF NOT EXISTS visitor_daily (day date NOT NULL, visitor text NOT NULL, last_seen timestamptz NOT NULL DEFAULT now(), views integer NOT NULL DEFAULT 0, instagram boolean NOT NULL DEFAULT false, PRIMARY KEY(day,visitor))").catch(e=>{analyticsReady=null;throw e}))}
async function analytics(req,res,url,reply){
if(url==='/analytics/stats'&&req.method==='GET'){const u=await account(req);if(u?.role!=='admin')return reply(403,{error:'Yetki yok'});await analyticsInit();return reply(200,(await db.query("SELECT count(DISTINCT visitor)::int AS total, count(*) FILTER (WHERE day=(now() AT TIME ZONE 'Europe/Istanbul')::date)::int AS today, count(DISTINCT visitor) FILTER (WHERE last_seen>now()-interval '5 minutes')::int AS online, COALESCE(sum(views),0)::int AS views, count(DISTINCT visitor) FILTER (WHERE instagram)::int AS instagram FROM visitor_daily")).rows[0])}
if(url!=='/analytics/visit'||req.method!=='POST'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});
const b=await body(req);if(!/^[a-f0-9-]{36}$/i.test(String(b.id||'')))return reply(400,{error:'Geçersiz ziyaret'});
if((await account(req))?.role==='admin')return reply(200,{ok:true});
await analyticsInit();await db.query("INSERT INTO visitor_daily(day,visitor,views,instagram) VALUES((now() AT TIME ZONE 'Europe/Istanbul')::date,$1,$2,$3) ON CONFLICT(day,visitor) DO UPDATE SET last_seen=now(),views=visitor_daily.views+EXCLUDED.views,instagram=visitor_daily.instagram OR EXCLUDED.instagram",[hash(b.id),b.view===true?1:0,b.instagram===true]);return reply(200,{ok:true})}
const analyticsScript=`<script>(async()=>{try{let me=await fetch('/auth/me').then(r=>r.json());if(me.user?.role==='admin'){let box=document.createElement('section');box.style.cssText='padding:16px;margin:12px;border:1px solid #b99b55;border-radius:12px;background:#123e32;color:white';box.textContent='Canlı ziyaretçi istatistikleri yükleniyor…';document.body.prepend(box);let refresh=async()=>{try{let d=await fetch('/analytics/stats').then(r=>r.json());box.textContent=d.error||('Canlı ziyaretçi istatistikleri | Toplam: '+d.total+' | Bugün: '+d.today+' | Son 5 dk: '+d.online+' | Sayfa açılışı: '+d.views+' | Instagram: '+d.instagram)}catch(e){box.textContent='İstatistikler alınamadı'}};refresh();setInterval(refresh,30000);return}if(!localStorage.getItem('mp_analytics_choice')){let box=document.createElement('div');box.style.cssText='padding:12px;background:#fff;color:#222;border:1px solid #ccc';box.textContent='Anonim ziyaret istatistiklerine izin veriyor musunuz? ';for(let choice of ['Evet','Hayır']){let btn=document.createElement('button');btn.textContent=choice;btn.onclick=()=>{localStorage.setItem('mp_analytics_choice',choice);box.remove();if(choice==='Evet')start()};box.append(btn)}document.body.append(box)}else if(localStorage.getItem('mp_analytics_choice')==='Evet')start();function start(){let id=localStorage.getItem('mp_visitor');if(!id){id=crypto.randomUUID();localStorage.setItem('mp_visitor',id)}let instagram=/instagram/i.test(document.referrer)||/instagram/i.test(new URLSearchParams(location.search).get('utm_source')||'');let send=view=>fetch('/analytics/visit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,view,instagram})}).catch(()=>{});send(true);setInterval(()=>{if(!document.hidden)send(false)},60000)}}catch(e){}})();</script>`;
const livePeers=new Map();
async function liveSignal(req,url,reply){const u=await account(req);if(u?.role!=='admin'||req.method!=='POST'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});const b=await body(req);if(!/^[a-f0-9-]{36}$/.test(b.peer||''))return reply(400,{error:'Cihaz geçersiz'});const now=Date.now();for(const [k,p] of livePeers)if(now-p.at>30000)livePeers.delete(k);const key=u.id+':'+b.peer;if(!livePeers.has(key)){if(livePeers.size>=10)return reply(429,{error:'Test dolu'});livePeers.set(key,{at:now,queue:[],mode:b.mode})}const p=livePeers.get(key);p.at=now;if(b.target&&b.signal){const q=livePeers.get(u.id+':'+b.target);if(!q||q.queue.length>=100||JSON.stringify(b.signal).length>65536)return reply(400,{error:'Sinyal geçersiz'});q.queue.push({from:b.peer,signal:b.signal});return reply(200,{ok:true})}return reply(200,{peers:[...livePeers.entries()].filter(([k,v])=>k.startsWith(u.id+':')&&k!==key&&v.mode!==p.mode).map(([k])=>k.slice(u.id.length+1)),messages:p.queue.splice(0)})}
const { createGuestHandler, liveKitRoomService } = require('./live-guests');
const { configureLiveRoom, listLiveBroadcasts, liveRoomOccupants, liveRoomPattern } = require('./live-room-lifecycle');
const { createLiveGifts, paymentDetails } = require('./live-gifts');
const {createRoomRocket}=require('./room-rocket');
const roomRocket=createRoomRocket({db,account,body,service:liveKitRoomService,origin:publicOrigin,
  ensureSettings:()=>voiceRooms.ensureSettings(),initializeWallet:()=>liveGifts.initialize()});
const liveGifts = createLiveGifts({db, account, body,roomRocket});
const {createManagementCoins}=require('./management-coins');
const managementCoins=createManagementCoins({db,initializeWallet:liveGifts.initialize});
async function coinManagement(req,url,reply){
  const lookup=url==='/api/management-coins/recipient';
  if(!lookup&&url!=='/api/management-coins/transfer')return reply(404,{error:'İşlem bulunamadı.'});
  if(req.method!==(lookup?'GET':'POST'))return reply(405,{error:'Geçersiz işlem.'});
  if(!lookup&&req.headers.origin!==publicOrigin)return reply(403,{error:'Geçersiz kaynak.'});
  const user=await account(req);
  if(!user)return reply(401,{error:'Giriş gerekli.'});
  if(user.role!=='admin')return reply(403,{error:'Jeton aktarımı yalnızca Yönetim hesabına açık.'});
  try {
    if(lookup){
      const publicId=new URL(req.url,publicOrigin).searchParams.get('id');
      return reply(200,await managementCoins.recipient(user.id,publicId));
    }
    let input;
    try{input=await body(req,4096);}catch{return reply(400,{error:'Geçersiz aktarım bilgisi.'});}
    return reply(200,await managementCoins.transfer(user.id,input));
  }catch(error){
    if(Number.isInteger(error.status)&&error.status>=400&&error.status<500)return reply(error.status,{error:error.message});
    throw error;
  }
}
const {createCosmeticStore}=require('./cosmetic-store');
const cosmeticStore=createCosmeticStore({db,account,body,initializeWallet:liveGifts.initialize,staffRoles:moderation.getRoles,
  temporaryVoice:ids=>roomRocket.equipment(ids,'voice'),prepareTemporary:roomRocket.init,clearTemporaryVoice:roomRocket.clearVoice,
  origin:process.env.PARTYGO_ORIGIN||'https://mobilya-pazari-v2.onrender.com'});
const cosmeticStatic=new Map([
  ['/cantam',['member-bag.html','text/html; charset=utf-8']],
  ['/member-bag.js',['member-bag.js','text/javascript; charset=utf-8']],
  ['/member-bag.css',['member-bag.css','text/css; charset=utf-8']],
  ['/room-rocket-client.js',['room-rocket-client.js','text/javascript; charset=utf-8']],
  ['/room-rocket-cinema.js',['room-rocket-cinema.js','text/javascript; charset=utf-8']],
  ['/room-rocket.css',['room-rocket.css','text/css; charset=utf-8']],
  ['/magaza',['cosmetic-shop.html','text/html; charset=utf-8']],
  ['/personel-paneli',['staff-panel.html','text/html; charset=utf-8']],
  ['/staff-panel.js',['staff-panel.js','text/javascript; charset=utf-8']],
  ['/staff-panel.css',['staff-panel.css','text/css; charset=utf-8']],
  ['/cosmetic-shop.js',['cosmetic-shop.js','text/javascript; charset=utf-8']],
  ['/cosmetic-shop.css',['cosmetic-shop.css','text/css; charset=utf-8']],
  ['/voice-seat-fit.css',['voice-seat-fit.css','text/css; charset=utf-8']],
  ['/room-person-actions.css',['room-person-actions.css','text/css; charset=utf-8']],
  ['/room-person-actions.js',['room-person-actions.js','text/javascript; charset=utf-8']],
  ['/room-effect-settings.css',['room-effect-settings.css','text/css; charset=utf-8']],
  ['/music-room.css',['music-room.css','text/css; charset=utf-8']],
  ['/music-room-client.js',['music-room-client.js','text/javascript; charset=utf-8']],
  ['/music-room-social-client.js',['music-room-social-client.js','text/javascript; charset=utf-8']],
  ['/music-room-reactions-client.js',['music-room-reactions-client.js','text/javascript; charset=utf-8']],
  ['/music-room-reactions.css',['music-room-reactions.css','text/css; charset=utf-8']],
  ['/music-room-cover.svg',['music-room-cover.svg','image/svg+xml']],
  ['/room-invite-picker.css',['room-invite-picker.css','text/css; charset=utf-8']],
  ['/voice-custom-background-client.js',['voice-custom-background-client.js','text/javascript; charset=utf-8']],
  ['/voice-reaction-video.css',['voice-reaction-video.css','text/css; charset=utf-8']],
  ['/voice-reaction-catalog.js',['voice-reaction-catalog.js','text/javascript; charset=utf-8']],
  ['/voice-gift-scores.css',['voice-gift-scores.css','text/css; charset=utf-8']],
  ['/gift-ribbon.css',['gift-ribbon.css','text/css; charset=utf-8']],
  ['/cosmetic-effects.css',['cosmetic-effects.css','text/css; charset=utf-8']]
]);
const {roomEntryGrants}=require('./room-entry-grants');
const {createRoomEntryAccess,entryAccessMetadata}=require('./room-entry-access');
const entryGrants=roomEntryGrants(db);
const legacyEntryAccess=createRoomEntryAccess({grants:entryGrants.getActive,paid:liveGifts.paidEntryAccess});
const {createMemberBag}=require('./member-bag-service');
const memberBag=createMemberBag({db,account,body,rocket:roomRocket,grants:entryGrants.getActive,
  paid:liveGifts.paidEntryAccess,roles:moderation.getRole,initializeWallet:liveGifts.initialize,
  prepareShop:cosmeticStore.prepare,origin:publicOrigin});
const entryAccess=(id,options)=>options?.admin||!id?legacyEntryAccess(id,options)
  :memberBag.entryForUser(id).catch(()=>legacyEntryAccess(id,options));
const giftCatalog = require('./gift-catalog');
const liveGiftScripts = Object.fromEntries(['gift-catalog.js','gift-effects.js','gift-topup-client.js','role-badges-client.js','member-presence-client.js','pull-refresh.js','agency-ranking-client.js','live-gift-client.js','live-gift-models.js','live-gift-announcements.js','gift-profile-client.js','live-camera-effects.js','payment-admin.js','coin-topup-page.js','room-entry-effects.js']
  .map(name => ['/'+name, fs.readFileSync(path.join(__dirname,name))]));
const coinTopupPage = fs.readFileSync(path.join(__dirname,'coin-topup.html'));
const paymentAdminPage = fs.readFileSync(path.join(__dirname,'payment-admin.html'));
const onboarding = Object.fromEntries(['auth-page.html','auth-page.js','install-welcome.html','install-welcome.js']
  .map(name=>[name,fs.readFileSync(path.join(__dirname,name))]));

const giftVideoPaths = new Map(Object.keys(giftCatalog).filter(id=>giftCatalog[id].sprite!==null||giftCatalog[id].active)
  .map(id => ['/gift-videos/'+id+'.mp4', path.join(__dirname,'gift-videos',id+'.mp4')]));
const giftArtFiles = new Map([...new Set(Object.values(giftCatalog).map(gift=>gift.asset).filter(Boolean))]
  .map(asset=>[asset,fs.readFileSync(path.join(__dirname,'.'+asset))]));
const entryCreditsPage=fs.readFileSync(path.join(__dirname,'room-entry-credits.html'));
const entryThemeIds=['spotlight','gold','aurora','eclipse','management'];
const entryVideoPaths = new Map(entryThemeIds.flatMap(id=>[id,id+'-portrait'])
  .map(id=>['/entry-videos/'+id+'.mp4',path.join(__dirname,'entry-videos',id+'.mp4')]));
const entryAudioPaths = new Map(entryThemeIds
  .map(id=>['/entry-audio/'+id+'.mp3',path.join(__dirname,'entry-audio',id+'.mp3')]));
const voiceReactionIds=Object.keys(require('./voice-reaction-catalog'));
const reactionVideoPaths=new Map(voiceReactionIds.map(id=>['/reaction-media/'+id+'.mp4',path.join(__dirname,'reaction-media',id+'.mp4')]));
const reactionPosterPaths=new Map(voiceReactionIds.map(id=>['/reaction-media/'+id+'.webp',path.join(__dirname,'reaction-media',id+'.webp')]));
function sendGiftVideo(req,res,file) {
  const size=fs.statSync(file).size;
  const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'public, max-age=86400'};
  let start=0,end=size-1;
  if(req.headers.range){
    const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(range&&(range[1]||range[2])){
      if(range[1]){start=Number(range[1]);if(range[2])end=Math.min(Number(range[2]),end)}
      else start=Math.max(0,size-Number(range[2]));
    }else start=size;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end){
      res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end();
    }
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  headers['Content-Length']=end-start+1;
  res.writeHead(req.headers.range?206:200,headers);
  if(req.method==='HEAD')return res.end();
  fs.createReadStream(file,{start,end}).on('error',()=>res.destroy()).pipe(res);
}
const staffRuntime=createStaffRuntime({moderation,account,body,service:liveKitRoomService,origin:publicOrigin});
const onAccountBanned=id=>staffRuntime.enqueueEviction(id);
const liveGuests = createGuestHandler({account,body,service:liveKitRoomService,moderation,onAccountBanned});
if(process.env.LIVEKIT_URL)setInterval(()=>staffRuntime.sweep().catch(error=>console.error('Moderation sweep:',error.code||error.name)),30000).unref();
const {createVoiceRooms}=require('./voice-rooms');
const {createMemberSocial}=require('./member-social');
const memberSocial=createMemberSocial({db,account,body,initializeWallet:liveGifts.initialize});
memberSocial.prepareVip().catch(error=>console.error('VIP migration:',error.code||error.message));
const broadcasterDisplayName=async(id,name)=>{
  try{await liveGifts.initialize();return await broadcasterName(db,id,name)}catch{return name}
};
const rolesFor=async id=>{
  try{await liveGifts.initialize();return await memberRoleBadges(db,id)}catch{return []}
};
const {createRoomEvents}=require('./room-events');
const roomEvents=createRoomEvents(db,'https://mobilya-pazari-v2.onrender.com');
const {createVoiceRoomBackgrounds}=require('./voice-room-backgrounds');
const personalRoomBackgrounds=createVoiceRoomBackgrounds({db,account,body,service:liveKitRoomService,origin:publicOrigin,
  ensureSettings:()=>voiceRooms.ensureSettings()});
const voiceRooms=createVoiceRooms({account,body,db,roomEvents,moderation,onAccountBanned,
  customBackgroundVersion:ownerId=>personalRoomBackgrounds.version(ownerId),sessionHash:req=>{
  const match=(req.headers.cookie||'').match(/(?:^|;\s*)mp_session=([a-f0-9]{64})(?:;|$)/);
  return match && hash(match[1]);
},service:liveKitRoomService,level:liveGifts.level,voiceSessionScores:liveGifts.voiceSessionScores,entryAccess,vipFor:memberSocial.vipFor,displayName:broadcasterDisplayName,rolesFor});
const {createRoomPresence,roomPublicId,memberId}=require('./room-presence');
const roomPresence=createRoomPresence({db,service:liveKitRoomService,blocked:memberSocial.blocked,
  ensureVoiceSettings:voiceRooms.ensureSettings});
const {createBroadcasters,broadcasterName,memberRoleBadges}=require('./broadcasters');
const broadcasters=createBroadcasters({db,account,body,initialize:liveGifts.initialize});
const broadcasterPage=fs.readFileSync(path.join(__dirname,'broadcasters.html'));
const {createAgencyFamily}=require('./agency-family');
const agencyFamily=createAgencyFamily({db,account,initialize:liveGifts.initialize,origin:'https://mobilya-pazari-v2.onrender.com'});
const agencyFamilyPage=fs.readFileSync(path.join(__dirname,'agency-family.html'));
const screenAwakeScript = fs.readFileSync(path.join(__dirname,'screen-awake.js'));
const screenAwakeTag = '<script defer src="/screen-awake.js"></script>';
const musicRoomPage=fs.readFileSync(path.join(__dirname,'music-room.html'));
const {getMusicRoomNow}=require('./music-room-program');
const musicRoomSocial=require('./music-room-social').createMusicRoomSocial({db,account,body,memberSocial,initializeWallet:liveGifts.initialize,origin:publicOrigin,moderation,onAccountBanned});
const voiceRoomPage=fs.readFileSync(path.join(__dirname,'voice-room.html'),'utf8').replace('</body>',screenAwakeTag+'</body>');
const voiceRoomScript=fs.readFileSync(path.join(__dirname,'voice-room.js'));
const levelTiers=fs.readFileSync(path.join(__dirname,'level-tiers.css'));
const voiceLounge=fs.readFileSync(path.join(__dirname,'voice-lounge.webp'));
const voiceGiftArt=fs.readFileSync(path.join(__dirname,'voice-gift-art.webp'));
const giftEffectArt=fs.readFileSync(path.join(__dirname,'gift-effect-art.webp'));
const monitorPage = fs.readFileSync(path.join(__dirname,'admin-monitor.html'));
const {createRoomNotices}=require('./room-notices');
const roomNotices=createRoomNotices({db,account,origin:'https://mobilya-pazari-v2.onrender.com'});
const roomNoticeClient=fs.readFileSync(path.join(__dirname,'room-notice-client.js'));
const {createRoomInvitations}=require('./room-invitations');
const roomInvitations=createRoomInvitations({db,account,body,service:liveKitRoomService,memberSocial,origin:'https://mobilya-pazari-v2.onrender.com'});
const roomInvitationClient=fs.readFileSync(path.join(__dirname,'room-invitation-client.js'));
const liveRoomPage = fs.readFileSync(path.join(__dirname, 'live-room.html'), 'utf8').replace('</html>',screenAwakeTag+'</html>');
setInterval(() => liveGuests.sweep().catch(() => {}), 5000).unref();
let presenceReady;
function initPresence(){
  return presenceReady ||= db.query(`CREATE TABLE IF NOT EXISTS member_presence (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_seen timestamptz NOT NULL,
    online_since timestamptz
  )`).then(()=>db.query('ALTER TABLE member_presence ADD COLUMN IF NOT EXISTS online_since timestamptz')).catch(error=>{presenceReady=null;throw error});
}
async function recordPresence(req,reply){
  if(req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});
  const user=await account(req);
  if(!user)return reply(401,{error:'Giriş gerekli'});
  await initPresence();
  await db.query(`INSERT INTO member_presence(user_id,last_seen,online_since) VALUES($1,now(),now())
    ON CONFLICT(user_id) DO UPDATE SET last_seen=EXCLUDED.last_seen,
      online_since=CASE WHEN member_presence.last_seen>now()-interval '90 seconds' AND member_presence.online_since IS NOT NULL
        THEN member_presence.online_since ELSE EXCLUDED.online_since END
    WHERE member_presence.last_seen<now()-interval '15 seconds' OR member_presence.online_since IS NULL`,[user.id]);
  return reply(200,{ok:true});
}
async function publicPresence(id){
  await initPresence();
  const {rows:[status]}=await db.query(`WITH presence AS (
    SELECT p.last_seen,p.online_since,
      p.online_since IS NOT NULL AND p.last_seen>now()-interval '90 seconds' AND EXISTS (
        SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.expires_at>now()
      ) AS online
    FROM users u LEFT JOIN member_presence p ON p.user_id=u.id
    WHERE u.id=$1 AND NOT u.blocked
  )
  SELECT COALESCE(online,false) AS online,
    floor(extract(epoch FROM (now()-CASE WHEN online THEN COALESCE(online_since,last_seen)
      ELSE last_seen END)))::bigint AS seconds FROM presence`,[id]);
  return status||null;
}
async function markPresenceLogout(cookieHash){
  const {rows:[session]}=await db.query('DELETE FROM sessions WHERE token_hash=$1 RETURNING user_id',[cookieHash]);
  if(!session)return;
  await initPresence().catch(()=>{});
  await db.query(`UPDATE member_presence p SET online_since=NULL,
    last_seen=CASE WHEN p.last_seen>now()-interval '90 seconds' THEN now() ELSE p.last_seen END
    WHERE p.user_id=$1 AND NOT EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=p.user_id AND s.expires_at>now())`,[session.user_id]).catch(error=>console.error('Çıkış durumu:',error.code||error.message));
}

async function onlineMembers(){
  await initPresence();
  const {rows}=await db.query(`SELECT u.public_id,COALESCE(u.username,'uye'||u.public_id::text) AS name,
    u.member_type,p.last_seen FROM member_presence p JOIN users u ON u.id=p.user_id
    WHERE p.last_seen>now()-interval '90 seconds' AND NOT u.blocked AND u.role='user'
    AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.expires_at>now())
    ORDER BY p.last_seen DESC`);
  return rows;
}

const {createTombala}=require('./tombala');
const tombala=createTombala(db);
const tombalaPage=fs.readFileSync(path.join(__dirname,'tombala.html'),'utf8');
const tombalaTicker=setInterval(()=>tombala.tick().catch(error=>console.error('Tombala:',error.code||error.name)),10000);
tombalaTicker.unref();
http.createServer(async(req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');res.setHeader('Strict-Transport-Security','max-age=31536000');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");const url=new URL(req.url,'http://localhost').pathname;const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};if(url==='/tombala-defne.webp'&&req.method==='GET'){
  try{const art=fs.readFileSync(path.join(__dirname,'tombala-defne.webp'));res.setHeader('Cache-Control','public, max-age=86400');res.writeHead(200,{'Content-Type':'image/webp'});return res.end(art)}
  catch{return reply(404,{error:'Görsel bulunamadı.'})}
}if(url==='/tombala'&&req.method==='GET'){
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(tombalaPage);
}if(url==='/api/tombala/state'&&req.method==='GET'){
  try{const u=await account(req);return reply(200,{...await tombala.state(u?String(u.id):null),management:u?.role==='admin'})}
  catch(e){return reply(503,{error:'Tombala geçici olarak kullanılamıyor.'})}
}if(url==='/api/tombala/join'&&req.method==='POST'){
  if(req.headers.origin!==publicOrigin)return reply(403,{error:'Geçersiz istek.'});
  try{const u=await account(req);if(!u)return reply(401,{error:'Üye girişi gerekli.'});const result=await tombala.join(u,await body(req,1500));return reply(result.status,result)}
  catch(e){return reply(503,{error:'Katılım tamamlanamadı.'})}
}if(url==='/api/tombala/manage'&&req.method==='POST'){
  if(req.headers.origin!==publicOrigin)return reply(403,{error:'Geçersiz istek.'});
  try{const u=await account(req);if(u?.role!=='admin')return reply(403,{error:'Yetki yok.'});
    const result=await tombala.adjust(u,await body(req,2000));return reply(result.status,result);
  }catch(e){return reply(503,{error:'İşlem tamamlanamadı.'})}
}if(url.startsWith('/api/management-coins/')){
  try{return await coinManagement(req,url,reply)}
  catch(error){
    console.error('PartyGo coin transfer:',error.code||error.name);
    return reply(503,{error:'Jeton aktarımı şu anda kullanılamıyor.'});
  }
}if(url.startsWith('/api/staff/')){
  try{return await staffRuntime.handle(req,url,reply)}
  catch(error){
    console.error('PartyGo staff:',error.code||error.name);
    return reply(503,{error:'Yetki paneli şu anda kullanılamıyor.'});
  }
}if(url.startsWith('/api/room-rocket/')||url==='/api/member-bag'){
  try{return url==='/api/member-bag'?await memberBag.handle(req,reply):await roomRocket.handle(req,url,reply)}
  catch(error){
    console.error('PartyGo rocket/bag:',error.code||error.name);
    return reply(503,{error:'Bu işlem şu anda kullanılamıyor.'});
  }
}if(url.startsWith('/api/cosmetics/')){
  try{return await cosmeticStore.handle(req,url,reply)}
  catch(error){
    console.error('PartyGo mağaza:',error.code||error.name);
    return reply(503,{error:'Mağaza şu anda kullanılamıyor.'});
  }
}if(['GET','HEAD'].includes(req.method)&&(cosmeticStatic.has(url)||/^\/cosmetic-art\/[a-z0-9-]{1,64}\.svg$/.test(url))){
  const [file,type]=cosmeticStatic.get(url)||[url.slice(1),'image/svg+xml'];
  try{
    const data=await fs.promises.readFile(path.join(__dirname,file));
    res.writeHead(200,{'Content-Type':type,'Content-Length':data.length,'Cache-Control':'no-cache'});
    return res.end(req.method==='HEAD'?undefined:data);
  }catch(error){
    return reply(error.code==='ENOENT'?404:503,{error:'Bulunamadı.'});
  }
}if(req.method==='GET'&&url==='/yayinci'){
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  return res.end(broadcasterPage);
}if(req.method==='GET'&&url==='/role-badges'){
  const id=new URL(req.url,'http://localhost').searchParams.get('id')||'';
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))return reply(400,{badges:[]});
  return reply(200,{badges:await rolesFor(id)});
}if(req.method==='GET'&&url==='/ajans-aile'){
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  return res.end(agencyFamilyPage);
}if(url.startsWith('/agency-family/')){
  try{return await agencyFamily(req,res,url,reply)}
  catch(error){
    console.error('Ajans aile grubu:',error.code||error.name);
    return reply(503,{error:'Aile grubu geçici olarak açılamadı.'});
  }
}if(url==='/broadcaster'){
  try{return await broadcasters(req,reply,res)}
  catch(error){
    if(error.constraint==='broadcaster_guild_registration_pkey')return reply(409,{error:'Yayıncı yalnızca ilk kayıt olduğu ajansya üye olabilir.'});
    if(error.code==='23505')return reply(409,{error:'Bu ajans adı kullanılıyor veya zaten bir ajansdasın.'});
    return reply(503,{error:'Yayıncı işlemi tamamlanamadı.'});
  }
}if(url.startsWith('/api/music-room/')&&url!=='/api/music-room/now'){
  res.setHeader('Cache-Control','private, no-store');
  try{return await musicRoomSocial.handle(req,url,reply);}
  catch(error){
    console.error('Uyku Odası sohbeti:',error.code||error.name);
    return reply(503,{error:'Oda sohbetine geçici olarak bağlanılamadı.'});
  }
}if(url==='/api/music-room/now'||url==='/uyku-odasi'||url==='/muzik-odasi'){
  if(req.method!=='GET'&&req.method!=='HEAD')return reply(405,{error:'Geçersiz işlem.'});
  if(url==='/muzik-odasi'){res.writeHead(308,{Location:'/uyku-odasi'});return res.end();}
  try{
    const user=await account(req,res);
    res.setHeader('Cache-Control','private, no-store');
    if(url==='/api/music-room/now'){
      if(!user)return req.temporaryBanExpiresAt
        ? reply(403,{code:'ACCOUNT_BANNED',error:banMessage(req.temporaryBanExpiresAt)})
        : reply(401,{error:'Giriş gerekli.'});
      if(await musicRoomSocial.removed(user.id))return reply(403,{code:'ROOM_REMOVED',error:'Uyku Odası’ndan çıkarıldın. 1 dakika sonra yeniden girebilirsin.'});
      return reply(200,getMusicRoomNow());
    }
    if(!user){res.writeHead(303,{Location:'/giris?next=%2Fuyku-odasi'});return res.end();}
    if(await musicRoomSocial.removed(user.id)){
      res.writeHead(303,{Location:'/sesli-odalar'});return res.end();
    }
    res.setHeader('X-Robots-Tag','noindex');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), autoplay=(self "https://www.youtube.com")');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; frame-src https://www.youtube.com; style-src 'self' 'unsafe-inline'; connect-src 'self' https://www.youtube.com; img-src 'self' data: https://i.ytimg.com; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    return res.end(req.method==='HEAD'?undefined:musicRoomPage);
  }catch(error){
    console.error('Uyku Odası:',error.code||error.name);
    return reply(503,{error:'Uyku Odası şu anda açılamadı.'});
  }
}if(req.method==='GET'&&url==='/sesli-odalar'){
  res.setHeader('Permissions-Policy','camera=(), microphone=(self), autoplay=(self "https://www.youtube.com"), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://cdn.jsdelivr.net https://www.youtube.com https://s.ytimg.com; frame-src 'self' https://www.youtube.com; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.livekit.cloud wss://*.livekit.cloud; img-src 'self' data: blob:; media-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  return res.end(voiceRoomPage);
}if((req.method==='GET'||req.method==='HEAD')&&giftArtFiles.has(url)){
  const art=giftArtFiles.get(url);
  res.writeHead(200,{'Content-Type':'image/webp','Content-Length':art.length,'Cache-Control':'public, max-age=86400'});
  return res.end(req.method==='HEAD'?undefined:art);
}if(req.method==='GET'&&url==='/gift-effect-art.webp'){
  res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'public, max-age=86400'});
  return res.end(giftEffectArt);
}if(req.method==='GET'&&url==='/voice-gift-art.webp'){
  res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'public, max-age=86400'});
  return res.end(voiceGiftArt);
}if(req.method==='GET'&&url==='/yonetim-feedback.gif'){
  res.writeHead(200,{'Content-Type':'image/gif','Cache-Control':'public, max-age=3600'});
  return res.end(fs.readFileSync(path.join(__dirname,'yonetim-feedback.gif')));
}if(req.method==='GET'&&url==='/voice-lounge.webp'){
  res.setHeader('Cache-Control','public, max-age=86400');
  res.writeHead(200,{'Content-Type':'image/webp'});
  return res.end(voiceLounge);
}if(req.method==='GET'&&url==='/level-tiers.css'){
  res.writeHead(200,{'Content-Type':'text/css; charset=utf-8'});
  return res.end(levelTiers);
}if(req.method==='GET'&&url==='/screen-awake.js'){
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
  return res.end(screenAwakeScript);
}if(req.method==='GET'&&url==='/room-games-client.js'){
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
  return res.end(fs.readFileSync(path.join(__dirname,'room-games-client.js')));
}if(req.method==='GET'&&url==='/voice-room.js'){
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
  return res.end(voiceRoomScript);
}if(url==='/voice/background'||url==='/voice/background/image'){
  try{return await personalRoomBackgrounds.handle(req,url,reply,photo=>{
    res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':photo.length,'Cache-Control':'private, no-store',
      'Content-Security-Policy':"default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy':'same-origin'});
    return res.end(req.method==='HEAD'?undefined:photo);
  });}
  catch(error){
    console.error('Oda arka planı:',error.code||error.name);
    return reply(503,{error:'Oda arka planı işlemi şu anda tamamlanamadı.'});
  }
}if(url==='/voice/rooms'||url==='/voice/control'||url==='/voice/art'){
  try{return await voiceRooms.handle(req,url,reply,photo=>{
    res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=300'});
    return res.end(photo);
  })}
  catch{return reply(503,{error:'Sesli oda işlemi tamamlanamadı. Tekrar dene.'})}
}if(req.method==='GET'&&url==='/presence'){
  const id=new URL(req.url,'http://localhost').searchParams.get('id')||'';
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))return reply(400,{error:'Geçersiz profil'});
  try{
    const status=await publicPresence(id);
    return status?reply(200,status):reply(404,{error:'Üye bulunamadı'});
  }catch{return reply(503,{error:'Durum geçici olarak alınamadı'});}
}if(req.method==='POST'&&url==='/presence'){
  try{return await recordPresence(req,reply)}catch{return reply(503,{error:'Çevrimiçi durum kaydedilemedi'})}
}if(req.method==='GET'&&url==='/room-invitation-client.js'){
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
  return res.end(roomInvitationClient);
}if(url==='/room-invitations'){
  try{return await roomInvitations(req,reply)}
  catch(error){
    console.error('Oda daveti:',error.code||error.name);
    return reply(503,{error:'Oda daveti işlemi tamamlanamadı.'});
  }
}if(req.method==='GET'&&url==='/room-notice-client.js'){
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
  return res.end(roomNoticeClient);
}if(url==='/room-notices'||(url==='/room-notices/stream'&&req.method==='GET')){
  try{return await roomNotices(req,res,url,reply)}
  catch(error){
    console.error('Oda duyurusu:',error.code||error.name);
    return reply(503,{error:'Duyuru işlemi tamamlanamadı.'});
  }
}if(req.method==='GET'&&(url==='/yonetim/izleme'||url==='/manage/online')){
  try{
    const user=await account(req);
    if(!user&&url==='/yonetim/izleme'){res.writeHead(303,{Location:'/'});return res.end()}
    if(user?.role!=='admin')return reply(403,{error:'Bu ekran yöneticiye özel'});
    if(url==='/manage/online')return reply(200,await onlineMembers());
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.livekit.cloud wss://*.livekit.cloud; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'");
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    return res.end(monitorPage);
  }catch{return reply(503,{error:'İzleme ekranı açılamadı'})}
}if(req.method==='GET'&&(url==='/auth-page.js'||url==='/install-welcome.js')){
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-cache'});
  return res.end(onboarding[url.slice(1)]);
}if(req.method==='GET'&&(url==='/giris'||url==='/hos-geldin')){
  try{
    const user=await account(req);
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Robots-Tag','noindex');
    if((url==='/giris'&&user)||(url==='/hos-geldin'&&!user)){
      const next=new URL(req.url,'http://localhost').searchParams.get('next');
      res.writeHead(303,{Location:user?(['/magaza','/cantam','/uyku-odasi'].includes(next)?next:'/'):'/giris'});
      return res.end();
    }
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    return res.end(onboarding[url==='/giris'?'auth-page.html':'install-welcome.html']);
  }catch{return reply(503,{error:'Oturum geçici olarak kontrol edilemedi.'});}
}if(req.method==='GET'&&url==='/jeton-al'){
  res.setHeader('X-Robots-Tag','noindex');
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  return res.end(coinTopupPage);
}if(req.method==='GET'&&url==='/yonetim/odemeler'){
  try{
    const user=await account(req);
    if(!user){res.writeHead(303,{Location:'/'});return res.end()}
    if(user.role!=='admin')return reply(403,{error:'Bu ekran yöneticiye özel'});
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    return res.end(paymentAdminPage);
  }catch{return reply(503,{error:'Ödeme yönetimi oturumu kontrol edilemedi'})}
}if(url==='/yonetim/giris-efektleri/ver'){
  if(req.method!=='POST')return reply(405,{error:'Geçersiz işlem.'});
  if(req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Geçersiz istek kaynağı.'});
  try{
    const user=await account(req);
    if(!user)return reply(401,{error:'Giriş gerekli.'});
    if(user.role!=='admin')return reply(403,{error:'Bu işlem Yönetim hesabına özel.'});
    let data;
    try{data=await body(req);}catch{return reply(400,{error:'Geçersiz istek.'});}
    if(!data||typeof data!=='object'||typeof data.publicId!=='string'||typeof data.tier!=='string')
      return reply(400,{error:'Üye ID ve giriş efekti gerekli.'});
    const grant=await entryGrants.give(String(user.id),data.publicId,data.tier);
    return grant?reply(200,grant):reply(404,{error:'Etkin bir üye bulunamadı; Yönetim hesabı seçilemez.'});
  }catch(error){
    if(error instanceof TypeError)return reply(400,{error:'Üye ID veya giriş efekti geçersiz.'});
    console.error('Giriş efekti tanımlama:',error.code||error.name);
    return reply(503,{error:'Giriş efekti şu anda tanımlanamadı.'});
  }
}if(req.method==='GET'&&url==='/giris-efekti-kaynaklari'){
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  return res.end(entryCreditsPage);
}if(req.method==='GET'&&entryAudioPaths.has(url)){
  const asset=fs.readFileSync(entryAudioPaths.get(url));
  res.writeHead(200,{'Content-Type':'audio/mpeg','Content-Length':asset.length,'Cache-Control':'public, max-age=86400'});
  return res.end(asset);
}if((req.method==='GET'||req.method==='HEAD')&&reactionPosterPaths.has(url)){
  try{
    const poster=await fs.promises.readFile(reactionPosterPaths.get(url));
    res.writeHead(200,{'Content-Type':'image/webp','Content-Length':poster.length,'Cache-Control':'public, max-age=86400'});
    return res.end(req.method==='HEAD'?undefined:poster);
  }catch(error){return reply(error.code==='ENOENT'?404:503,{error:'Tepki görseli bulunamadı.'});}
}if((req.method==='GET'||req.method==='HEAD')&&reactionVideoPaths.has(url)){
  try{return sendGiftVideo(req,res,reactionVideoPaths.get(url));}
  catch(error){return reply(error.code==='ENOENT'?404:503,{error:'Tepki videosu bulunamadı.'});}
}if((req.method==='GET'||req.method==='HEAD')&&(giftVideoPaths.has(url)||entryVideoPaths.has(url))){
  return sendGiftVideo(req,res,giftVideoPaths.get(url)||entryVideoPaths.get(url));
}if(req.method==='GET'&&Object.hasOwn(liveGiftScripts,url)){
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
  return res.end(liveGiftScripts[url]);
}if(url==='/live-gifts'||url.startsWith('/live-gifts/')){
  try{return await liveGifts(req,url,reply)}
  catch{return reply(503,{error:'Hediye işlemi tamamlanamadı. Tekrar deneyin.'})}
}if(url==='/live-guest'){
  try{return await liveGuests.handle(req,reply)}
  catch{return reply(503,{error:'Konuk işlemi tamamlanamadı. Tekrar deneyin.'})}
}if(req.method==='GET'&&url==='/profile/avatar'){
  const id=new URL(req.url,'http://localhost').searchParams.get('id')||'';
  if(!/^[a-f0-9-]{36}$/i.test(id))return reply(400,{error:'Geçersiz profil'});
  try {
    const photo=(await db.query("SELECT p.avatar FROM member_profiles p JOIN users u ON u.id=p.user_id WHERE u.id::text=$1 AND NOT u.blocked",[id])).rows[0]?.avatar;
    const image=typeof photo==='string'&&/^data:(image\/(?:gif|jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photo);
    if(!image)return reply(404,{error:'Profil resmi yok'});
    res.writeHead(200,{'Content-Type':image[1]});
    return res.end(Buffer.from(image[2],'base64'));
  }catch{return reply(503,{error:'Profil resmi alınamadı'})}
}if(req.method==='GET'&&url==='/live-avatar'){try{const id=new URL(req.url,'http://localhost').searchParams.get('id')||'';if(!/^[a-zA-Z0-9-]{1,80}$/.test(id))return reply(400,{});const p=(await db.query('SELECT p.avatar FROM member_profiles p JOIN users u ON u.id=p.user_id WHERE u.id::text=$1 AND NOT u.blocked',[id])).rows[0];return reply(200,{avatar:p?.avatar||null})}catch(e){return reply(404,{})}}if(req.method==='GET'&&url==='/live-active'){
  try {
    const client=liveKitRoomService();
    if(!client)return reply(503,{error:'Yayın altyapısı hazır değil'});
    return reply(200,await listLiveBroadcasts(client,async(room,viewers)=>{
      const {rows:[owner]}=await db.query("SELECT COALESCE(u.username,'uye'||u.public_id::text) AS name,u.public_id,p.avatar FROM users u LEFT JOIN member_profiles p ON p.user_id=u.id WHERE u.id::text=$1 AND NOT u.blocked",[room.slice(7)]);
      return owner ? {room,id:roomPublicId('live',owner.public_id),name:owner.name,avatar:owner.avatar,viewers} : null;
    }));
  }catch{return reply(503,{error:'Aktif yayınlar alınamadı'})}
}if(req.method==='GET'&&url==='/canli'){res.setHeader('Permissions-Policy','camera=(self), microphone=(self), geolocation=()');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.livekit.cloud wss://*.livekit.cloud; img-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'");res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(liveRoomPage)}if(req.method==='POST'&&url==='/live-sfu-token'){try{if(req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Geçersiz kaynak'});const u=await account(req),b=await body(req);const publish=b.mode==='host';
if(req.temporaryBanExpiresAt)return reply(403,{error:banMessage(req.temporaryBanExpiresAt),expiresAt:req.temporaryBanExpiresAt});
const staffRole=u?await moderation.getRole(u.id):null;
const hidden=b.mode==='monitor';
if(hidden&&!staffRole)return reply(403,{error:'Görünmez mod ADMİN ve Yönetim hesaplarına özel.'});
if(publish&&!u)return reply(403,{error:'Üye girişi gerekli'});const room=publish?'seller-'+u.id:String(b.room||'');if(!liveRoomPattern.test(room))return reply(400,{error:'Geçersiz yayın'});const ws=(process.env.LIVEKIT_URL||'').trim(),key=(process.env.LIVEKIT_API_KEY||'').trim(),secret=(process.env.LIVEKIT_API_SECRET||'').trim();if(!ws||!key||!secret)return reply(503,{error:'Yayın altyapısı hazır değil'});const {AccessToken}=require('livekit-server-sdk');
const {rows:[liveOwner]}=await db.query('SELECT public_id FROM users WHERE id::text=$1 AND NOT blocked',[room.slice(7)]);
if (!liveOwner) return reply(404,{error:'Yayın bulunamadı'});
const roomId=roomPublicId('live',liveOwner.public_id);
if (!publish) {
  const {host}=await liveRoomOccupants(liveKitRoomService(),room);
  if (!host) return reply(404,{error:'Yayın sona erdi'});
}
if(hidden){
  const token=new AccessToken(key,secret,{identity:'monitor-'+u.id,ttl:'1m',metadata:JSON.stringify({member:u.id,staffRole,invisible:true})});
  token.addGrant({roomJoin:true,room,hidden:true,canSubscribe:true,canPublish:false,canPublishData:false,canUpdateOwnMetadata:false});
  return reply(200,{url:ws,room,roomId,token:await configureLiveRoom(token,room).toJwt(),serverNow:Date.now()});
}
const identity=publish?'host-'+u.id:'viewer-'+crypto.randomUUID();const profile=u?(await db.query("SELECT COALESCE(username,'uye'||public_id::text) AS name FROM users WHERE id=$1",[u.id])).rows[0]:null;const [progress,entrance]=u?await Promise.all([liveGifts.level(u.id,{admin:u.role==='admin'}).catch(()=>null),entryAccess(u.id,{admin:u.role==='admin'}).catch(()=>null)]):[null,null];
const at=new AccessToken(key,secret,{identity,ttl:'5m',name:u?.role==='admin'?'ARAS':profile?await broadcasterDisplayName(u.id,profile.name):'Misafir',metadata:JSON.stringify({member:u?String(u.id):null,username:u?.role==='admin'?'ARAS':profile?.name,admin:u?.role==='admin',staffRole,progress,...entryAccessMetadata(entrance),roles:u?await rolesFor(u.id):[]})});at.addGrant({roomJoin:true,room,canPublish:publish,canSubscribe:true,canPublishData:true,canUpdateOwnMetadata:false});const token=await configureLiveRoom(at,room).toJwt();return reply(200,{url:ws,room,roomId,token,serverNow:Date.now()})}catch(e){return reply(400,{error:'Yayın bağlantısı hazırlanamadı'})}}if(req.method==='GET'&&url==='/live-sfu-status'){return reply(200,{configured:Boolean(process.env.LIVEKIT_URL&&process.env.LIVEKIT_API_KEY&&process.env.LIVEKIT_API_SECRET),provider:'livekit',legacyTestAvailable:true})}if(url==='/live-signal'){try{return await liveSignal(req,url,reply)}catch(e){return reply(400,{error:'Sinyal işlemi başarısız'})}}if(req.method==='GET'&&url==='/live-webrtc'){try{const u=await account(req);if(u?.role!=='admin')return reply(403,{error:'Yetki yok'});res.setHeader('Permissions-Policy','camera=(self), microphone=(self), geolocation=()');res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end("<!doctype html><html lang=\"tr\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>PartyGo WebRTC Test</title><style>body{background:#101820;color:white;font:16px system-ui;padding:16px}video{width:100%;max-height:60vh;background:black}button{padding:12px;margin:6px}</style><h1>PartyGo • İki cihaz testi</h1><p>İki cihazda da yönetici hesabıyla giriş yapın. Birinde yayıncı, diğerinde izleyici seçin.</p><video id=\"v\" autoplay playsinline controls></video><button id=\"host\">Yayıncı</button><button id=\"watch\">İzleyici</button><button id=\"end\">Durdur</button><p id=\"status\"></p><script>const peer=crypto.randomUUID(),v=document.getElementById('v'),status=document.getElementById('status');let pc,stream,mode,target,timer,busy=false,pending=[];async function api(extra={}){const r=await fetch('/live-signal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({peer,mode,...extra})});if(!r.ok)throw Error('Sinyal bağlantısı: '+r.status);return r.json()}async function send(signal){await api({target,signal})}function setup(){pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});pc.onicecandidate=e=>{if(e.candidate&&target)send({candidate:e.candidate.toJSON()}).catch(e=>status.textContent=e.message)};pc.ontrack=e=>{v.srcObject=e.streams[0];v.muted=false;v.play().catch(()=>{})};pc.onconnectionstatechange=()=>status.textContent='Bağlantı: '+pc.connectionState;if(stream)stream.getTracks().forEach(t=>pc.addTrack(t,stream))}async function poll(){if(busy||!mode)return;busy=true;try{const d=await api();if(!mode)return;if(mode==='host'&&!target&&d.peers.length){target=d.peers[0];setup();await pc.setLocalDescription(await pc.createOffer());await send({description:pc.localDescription.toJSON()})}for(const m of d.messages){if(target&&m.from!==target)continue;target=m.from;if(!pc)setup();const s=m.signal;if(s.description){await pc.setRemoteDescription(s.description);for(const c of pending)await pc.addIceCandidate(c);pending=[];if(s.description.type==='offer'&&mode==='watch'){await pc.setLocalDescription(await pc.createAnswer());await send({description:pc.localDescription.toJSON()})}}else if(s.candidate){if(pc.remoteDescription)await pc.addIceCandidate(s.candidate);else pending.push(s.candidate)}}}catch(e){status.textContent=e.message}finally{busy=false}}async function start(m){if(mode)return;mode=m;try{if(m==='host'){stream=await navigator.mediaDevices.getUserMedia({video:true,audio:true});if(!mode){stream.getTracks().forEach(t=>t.stop());return}v.muted=true;v.srcObject=stream}status.textContent='Diğer cihaz bekleniyor';timer=setInterval(poll,1000);await poll()}catch(e){mode=null;status.textContent=e.message}}function stop(){clearInterval(timer);mode=null;if(pc)pc.close();if(stream)stream.getTracks().forEach(t=>t.stop());v.srcObject=null;status.textContent='Durduruldu. Yeniden başlamak için sayfayı yenileyin.';document.getElementById('host').disabled=true;document.getElementById('watch').disabled=true}document.getElementById('host').onclick=()=>start('host');document.getElementById('watch').onclick=()=>start('watch');document.getElementById('end').onclick=stop;addEventListener('pagehide',stop);</script></html>")}catch(e){return reply(503,{error:'Oturum kontrolü başarısız'})}}if(req.method==='GET'&&url==='/live-multi'){try{const u=await account(req);if(u?.role!=='admin')return reply(403,{error:'Yetki yok'});res.setHeader('Permissions-Policy','camera=(self), microphone=(self), geolocation=()');res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end("<!doctype html><html lang=\"tr\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>PartyGo WebRTC Test</title><style>body{background:#101820;color:white;font:16px system-ui;padding:16px}video{width:100%;max-height:60vh;background:black}button{padding:12px;margin:6px}</style><h1>PartyGo • Çoklu yayın testi</h1><p>İki cihazda da yönetici hesabıyla giriş yapın. Birinde yayıncı, en fazla dört diğer cihazda izleyici seçin.</p><div style=\"background:#b91c1c;padding:10px;border-radius:10px\">● CANLI TESTİ · Bağlı cihaz: <span id=\"count\">0</span></div><video id=\"v\" autoplay playsinline controls></video><button id=\"host\">Yayıncı</button><button id=\"watch\">İzleyici</button><button id=\"end\">Durdur</button><p id=\"status\"></p><script>const peer=crypto.randomUUID(),v=document.getElementById('v'),status=document.getElementById('status'),count=document.getElementById('count');let stream,mode,timer,busy=false;const links=new Map();async function api(extra={}){const r=await fetch('/live-signal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({peer,mode,...extra})});if(!r.ok)throw Error('Sinyal bağlantısı: '+r.status);return r.json()}function send(target,signal){return api({target,signal})}function setup(id){const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]}),link={pc,pending:[]};links.set(id,link);pc.onicecandidate=e=>{if(e.candidate&&mode)send(id,{candidate:e.candidate.toJSON()}).catch(()=>{})};pc.ontrack=e=>{v.srcObject=e.streams[0];v.muted=false;v.play().catch(()=>{})};pc.onconnectionstatechange=()=>{count.textContent=[...links.values()].filter(l=>l.pc.connectionState==='connected').length;status.textContent='Bağlantı: '+pc.connectionState};if(stream)stream.getTracks().forEach(t=>pc.addTrack(t,stream));return link}async function poll(){if(busy||!mode)return;busy=true;try{const d=await api();if(!mode)return;for(const [id,l] of links)if(!d.peers.includes(id)){l.pc.close();links.delete(id)}if(mode==='host')for(const id of d.peers.slice(0,4)){if(links.has(id))continue;const {pc}=setup(id);await pc.setLocalDescription(await pc.createOffer());await send(id,{description:pc.localDescription.toJSON()})}for(const m of d.messages){if(!d.peers.includes(m.from))continue;if(mode==='host'&&!links.has(m.from))continue;if(mode==='watch'&&links.size&&!links.has(m.from))continue;const l=links.get(m.from)||setup(m.from),pc=l.pc,s=m.signal;if(s.description){await pc.setRemoteDescription(s.description);for(const c of l.pending)await pc.addIceCandidate(c);l.pending=[];if(s.description.type==='offer'&&mode==='watch'){await pc.setLocalDescription(await pc.createAnswer());await send(m.from,{description:pc.localDescription.toJSON()})}}else if(s.candidate){if(pc.remoteDescription)await pc.addIceCandidate(s.candidate);else l.pending.push(s.candidate)}}count.textContent=[...links.values()].filter(l=>l.pc.connectionState==='connected').length}catch(e){status.textContent=e.message}finally{busy=false}}async function start(m){if(mode)return;mode=m;try{if(m==='host'){stream=await navigator.mediaDevices.getUserMedia({video:true,audio:true});if(!mode){stream.getTracks().forEach(t=>t.stop());return}v.muted=true;v.srcObject=stream}status.textContent='Bağlantı bekleniyor';timer=setInterval(poll,1000);await poll()}catch(e){mode=null;status.textContent=e.message}}function stop(){clearInterval(timer);mode=null;for(const l of links.values())l.pc.close();links.clear();if(stream)stream.getTracks().forEach(t=>t.stop());v.srcObject=null;count.textContent='0';status.textContent='Durduruldu. Yeniden başlamak için sayfayı yenileyin.';document.getElementById('host').disabled=true;document.getElementById('watch').disabled=true}document.getElementById('host').onclick=()=>start('host');document.getElementById('watch').onclick=()=>start('watch');document.getElementById('end').onclick=stop;addEventListener('pagehide',stop);</script></html>")}catch(e){return reply(503,{error:'Oturum kontrolü başarısız'})}}if(req.method==='GET'&&url==='/live-test'){try{const u=await account(req);if(u?.role!=='admin')return reply(403,{error:'Yetki yok'});res.setHeader('Permissions-Policy','camera=(self), microphone=(self), geolocation=()');res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end("<!doctype html><html lang=\"tr\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>PartyGo Kamera Testi</title><style>body{background:#101820;color:white;font:16px system-ui;padding:20px}video{width:100%;max-height:65vh;background:black;border-radius:16px}button,a{padding:12px;color:white;background:#b91c1c;border:0;border-radius:10px;margin:8px;display:inline-block}</style><h1>PartyGo • Yönetici kamera testi</h1><p>Bu yerel önizlemedir; izleyicilere yayın yapılmaz.</p><video id=\"v\" autoplay muted playsinline></video><button id=\"start\">Kamera ve mikrofonu aç</button><button id=\"stop\">Durdur</button><a href=\"/\">Ana sayfa</a><p id=\"status\" role=\"status\"></p><script>let stream;const v=document.getElementById('v'),status=document.getElementById('status'),start=document.getElementById('start');function stop(){if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;v.srcObject=null;status.textContent='Kamera ve mikrofon kapalı';}start.onclick=async()=>{start.disabled=true;try{stop();stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:true});v.srcObject=stream;status.textContent='Kamera ve mikrofon erişimi sağlandı. Ses aktarımı henüz test edilmedi.'}catch(e){status.textContent='İzin veya cihaz hatası: '+e.name}finally{start.disabled=false}};document.getElementById('stop').onclick=stop;window.addEventListener('pagehide',stop);</script></html>")}catch(e){return reply(503,{error:'Oturum kontrolü başarısız'})}}if(req.method==='GET'&&url==='/google1267d8f5090595d9.html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end('google-site-verification: google1267d8f5090595d9.html')}if(req.method==='GET'&&url==='/robots.txt'){res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});return res.end('User-agent: *\nAllow: /\nDisallow: /auth/\nDisallow: /manage/\nDisallow: /support/\nSitemap: https://mobilya-pazari-v2.onrender.com/sitemap.xml\n')}if(req.method==='GET'&&url==='/sitemap.xml'){res.writeHead(200,{'Content-Type':'application/xml; charset=utf-8'});return res.end('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://mobilya-pazari-v2.onrender.com/</loc></url></urlset>')} if(req.method==='GET'){if(url==='/manifest.webmanifest'){res.writeHead(200,{'Content-Type':'application/manifest+json'});return res.end(JSON.stringify(manifest))}if(url==='/sw.js'){res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8'});return res.end(sw+"\n\nself.addEventListener('push',event=>{\n  let data;\n  try { data=event.data?.json(); } catch { return; }\n  if(!data?.title || !data?.url?.startsWith('/sesli-odalar?room=voice-')) return;\n  event.waitUntil(self.registration.showNotification(data.title,{\n    body:data.body,icon:'/icon-192.png',tag:'partygo-event-'+data.id,data:{url:data.url}\n  }));\n});\nself.addEventListener('notificationclick',event=>{\n  event.notification.close();\n  const url=event.notification.data?.url;\n  if(typeof url==='string' && url.startsWith('/sesli-odalar?room=voice-'))\n    event.waitUntil(self.clients.openWindow(url));\n});")}if(url==='/icon-192.png'||url==='/icon-512.png'){res.writeHead(200,{'Content-Type':'image/png'});return res.end(icons[url.includes('192')?192:512])}}if((url==='/api'&&req.method!=='GET')||url.startsWith('/profile/')){let u;try{u=await account(req)}catch(e){return reply(503,{error:'Oturum kontrolü geçici olarak başarısız'})}if(!u){return reply(401,{error:'Giriş gerekli'})}}if(url==='/share-qr'&&req.method==='GET'){try{if(!await account(req))return reply(401,{error:'Giriş gerekli'});const id=new URL(req.url,'http://localhost').searchParams.get('id');if(!/^[a-f0-9]{64}$/i.test(id||''))return reply(400,{error:'Geçersiz ilan'});const png=await require('qrcode').toBuffer('https://mobilya-pazari-v2.onrender.com/?ilan='+id,{width:360,margin:4,errorCorrectionLevel:'M'});res.writeHead(200,{'Content-Type':'image/png'});return res.end(png)}catch(e){return reply(503,{error:'QR oluşturulamadı'})}}if(url.startsWith('/analytics/')){try{return await analytics(req,res,url,reply)}catch(e){return reply(503,{error:'İstatistikler geçici olarak alınamadı'})}}if(url.startsWith('/member-social/')){try{return await memberSocial.handle(req,url,reply)}catch{return reply(503,{error:'Üye işlemi tamamlanamadı.'})}}if(url.startsWith('/dm/')){try{const u=await account(req);if(!u)return reply(401,{error:'Giriş gerekli'});await db.query('CREATE TABLE IF NOT EXISTS private_messages (id bigserial PRIMARY KEY, sender uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, recipient uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz)');await db.query('CREATE INDEX IF NOT EXISTS private_messages_recipient_idx ON private_messages(recipient,id)');await db.query('CREATE INDEX IF NOT EXISTS private_messages_sender_idx ON private_messages(sender,id)');await memberSocial.init();if(req.method==='GET'&&url==='/dm/inbox'){return reply(200,(await db.query(`SELECT DISTINCT ON (peer) peer, message, created_at, EXISTS(SELECT 1 FROM users u WHERE u.id=x.sender AND u.role='admin') AS from_admin, (SELECT count(*) FROM private_messages n WHERE n.recipient=$1 AND n.sender=x.peer AND n.read_at IS NULL)::int AS unread FROM (SELECT CASE WHEN sender=$1 THEN recipient ELSE sender END AS peer,sender,message,created_at,id FROM private_messages WHERE sender=$1 OR recipient=$1) x WHERE ${memberSocial.friendsOnly('$1','x.peer')} AND EXISTS(SELECT 1 FROM users u WHERE u.id=x.peer AND NOT u.blocked) AND NOT EXISTS(SELECT 1 FROM member_blocks b WHERE (b.actor=$1 AND b.target=x.peer) OR (b.actor=x.peer AND b.target=$1)) ORDER BY peer,id DESC LIMIT 100`,[u.id])).rows)}if(req.method!=='POST'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});let b=await body(req),peer=String(b.peer||'');if(!/^[a-f0-9-]{36}$/i.test(peer)||peer===u.id)return reply(400,{error:'Geçersiz üye'});if(await memberSocial.friendship(u.id,peer)!=='friends')return reply(403,{error:'Özel mesajlaşmak için arkadaşlık isteğinin kabul edilmesi gerekiyor.'});if(url==='/dm/thread'){let rows=(await db.query('SELECT id,sender,message,created_at,EXISTS(SELECT 1 FROM users u WHERE u.id=private_messages.sender AND u.role=\'admin\') AS from_admin FROM private_messages WHERE (sender=$1 AND recipient=$2) OR (sender=$2 AND recipient=$1) ORDER BY id DESC LIMIT 100',[u.id,peer])).rows;await db.query('UPDATE private_messages SET read_at=now() WHERE recipient=$1 AND sender=$2 AND read_at IS NULL AND id <= $3',[u.id,peer,rows[0]?.id||0]);return reply(200,rows.reverse())}if(url==='/dm/send'){let msg=String(b.message||'').trim();if(!msg||msg.length>2000)return reply(400,{error:'Mesaj 1–2000 karakter olmalı'});let count=(await db.query("SELECT count(*)::int AS n FROM private_messages WHERE sender=$1 AND created_at>now()-interval '1 minute'",[u.id])).rows[0].n;if(count>=15)return reply(429,{error:'Biraz bekleyin'});let result=await db.query(`INSERT INTO private_messages(sender,recipient,message) SELECT $1,id,$3 FROM users WHERE id=$2 AND NOT blocked AND ${memberSocial.friendsOnly('$1','$2')} AND NOT EXISTS(SELECT 1 FROM member_blocks b WHERE (b.actor=$1 AND b.target=$2) OR (b.actor=$2 AND b.target=$1)) RETURNING id`,[u.id,peer,msg]);return result.rowCount?reply(200,{ok:true}):reply(403,{error:'Bu üyeyle mesajlaşma kapalı.'})}return reply(404,{error:'Bulunamadı'})}catch(e){return reply(503,{error:'Mesaj işlemi başarısız'})}}if(url.startsWith('/social/')){try{const u=await account(req);if(!u)return reply(401,{error:'Giriş yapın'});if(req.method==='GET'&&url==='/social/me'){return reply(200,{likes:(await db.query('SELECT listing_id FROM listing_likes WHERE user_id=$1',[u.id])).rows.map(x=>x.listing_id),follows:(await db.query('SELECT shop_id FROM shop_follows WHERE user_id=$1',[u.id])).rows.map(x=>x.shop_id)})}if(req.method!=='POST'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});let b=await body(req),id=String(b.id||'');if(url==='/social/like'){if(b.active===true)await db.query('INSERT INTO listing_likes SELECT $1,id FROM listings WHERE id=$2 ON CONFLICT DO NOTHING',[u.id,id]);else await db.query('DELETE FROM listing_likes WHERE user_id=$1 AND listing_id=$2',[u.id,id]);return reply(200,{ok:true})}if(url==='/social/follow'){if(id===u.id)return reply(400,{error:'Kendi mağazanızı takip edemezsiniz'});if(b.active===true)await db.query("INSERT INTO shop_follows SELECT $1,id FROM users WHERE id=$2 AND NOT blocked ON CONFLICT DO NOTHING",[u.id,id]);else await db.query('DELETE FROM shop_follows WHERE user_id=$1 AND shop_id=$2',[u.id,id]);return reply(200,{ok:true})}return reply(404,{error:'Bulunamadı'})}catch(e){return reply(400,{error:'İşlem başarısız'})}}if(url.startsWith('/support/')){try{return await support(req,url,reply)}catch(e){return reply(400,{error:'Destek işlemi başarısız'})}}if(url.startsWith('/profile/')){try{return await profile(req,url,reply)}catch(e){return reply(400,{error:'Profil işlemi başarısız'})}}if(url.startsWith('/boost/')){try{return await boost(req,url,reply)}catch(e){return reply(400,{error:'İşlem başarısız'})}}if(url.startsWith('/manage/')){try{const u=await account(req);if(!u)return reply(401,{error:'Giriş gerekli'});if(req.method==='GET'&&url==='/manage/users'){if(u.role!=='admin')return reply(403,{error:'Yetki yok'});return reply(200,(await db.query('SELECT id,email,role,created_at,blocked,member_type,verified,trust_score FROM users ORDER BY created_at DESC LIMIT 500')).rows)}if(req.method!=='POST'||req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Yetki yok'});const b=await body(req);const id=String(b.id||'');if(url==='/manage/delete'){const r=await db.query("DELETE FROM listings WHERE id=$1 AND (owner_id=$2 OR $3='admin')",[id,u.id,u.role]);return reply(r.rowCount?200:403,{ok:!!r.rowCount})}if(url==='/manage/edit'){const price=Number(b.price),title=String(b.title||'').trim().slice(0,100),description=String(b.description||'').slice(0,1000);if(!title||!Number.isFinite(price)||price<=0)return reply(400,{error:'Bilgileri kontrol edin'});const r=await db.query("UPDATE listings SET payload=payload || $4::jsonb WHERE id=$1 AND (owner_id=$2 OR $3='admin')",[id,u.id,u.role,JSON.stringify({price,title,description})]);return reply(r.rowCount?200:403,{ok:!!r.rowCount})}return reply(404,{error:'Bulunamadı'})}catch(e){return reply(400,{error:'İşlem başarısız'})}}if(url.startsWith('/auth/')){try{return await auth(req,res,url,reply)}catch(e){return reply(400,{error:'İşlem başarısız'})}}if(url==='/api'&&req.method==='GET'){try{const r=await db.query("SELECT l.id,l.payload,l.owner_id,u.trust_score,(SELECT count(*)::int FROM shop_follows WHERE user_id=l.owner_id) AS following,(SELECT count(*)::int FROM listing_likes k WHERE k.listing_id=l.id) AS likes,(SELECT count(*)::int FROM shop_follows f WHERE f.shop_id=l.owner_id) AS followers,COALESCE(u.verified AND u.member_type='seller' AND NOT u.blocked,false) AS verified,CASE WHEN NOT u.blocked THEN CASE WHEN length(p.avatar)>2000000 THEN '/profile/avatar?id='||u.id::text ELSE p.avatar END END AS owner_avatar,u.role AS owner_role,COALESCE(u.username,'uye'||u.public_id::text) AS shop_name,EXISTS(SELECT 1 FROM boost_orders o WHERE o.listing_id=l.id AND o.status='approved' AND o.expires_at>now()) AS boosted FROM listings l LEFT JOIN users u ON u.id=l.owner_id LEFT JOIN member_profiles p ON p.user_id=u.id ORDER BY boosted DESC,l.created_at DESC");return reply(200,r.rows.map(x=>({...x.payload,id:x.id,owner_id:x.owner_id,boosted:x.boosted,likes:x.likes,followers:x.followers,following:x.following,trust_score:x.trust_score,verified:x.verified,shop_name:x.shop_name,owner_avatar:x.owner_avatar,owner_role:x.owner_role})));}catch(e){return reply(503,{error:'Veritabanı bağlantısı başarısız.'})}}if(url==='/api'&&req.method==='POST'){try{const user=await account(req);if(!user)return reply(401,{error:'Önce giriş yapın'});if(req.headers.origin!=='https://mobilya-pazari-v2.onrender.com')return reply(403,{error:'Geçersiz kaynak'});let b='';for await(const c of req){b+=c;if(b.length>14000000)return reply(413,{error:'Fotoğraf çok büyük.'})}let a=JSON.parse(b);let phone=String(a.phone||'').replace(/\D/g,'');if(phone.length===10)phone='90'+phone;if(phone.length===11&&phone.startsWith('0'))phone='90'+phone.slice(1);if(!String(a.title||'').trim()||!String(a.city||'').trim()||!/^90\d{10}$/.test(phone)||!Number.isFinite(+a.price)||+a.price<=0)return reply(400,{error:'Ürün, şehir, fiyat ve telefon bilgilerini kontrol edin.'});let item={title:String(a.title).trim().slice(0,100),price:+a.price,city:String(a.city).trim().slice(0,60),category:String(a.category),product:String(a.product||'Diğer'),description:String(a.description||'').slice(0,1000),phone,image:typeof a.image==='string'&&a.image.length<=900000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(a.image)?a.image:''};const validImage=v=>typeof v==='string'&&v.length<=900000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v);if(Array.isArray(a.images)){if(a.images.length>5||!a.images.every(validImage))return reply(400,{error:'En fazla 5 fotoğraf yükleyin'});item.images=a.images;if(a.images.length)item.image=a.images[0]}if(a.video){if(typeof a.video!=='string'||a.video.length>7000000||!/^data:video\/(mp4|webm);base64,[A-Za-z0-9+/=]+$/.test(a.video))return reply(400,{error:'Video en fazla 5 MB MP4 veya WebM olabilir'});item.video=a.video}const r=await db.query('INSERT INTO listings(id,payload,owner_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[key(item),JSON.stringify(item),user.id]);if(r.rowCount)await db.query("UPDATE users SET member_type='seller' WHERE id=$1",[user.id]);return r.rowCount?reply(201,{ok:true}):reply(200,{duplicate:true})}catch(e){console.error(e.message);return reply(400,{error:'İlan kaydedilemedi.'})}}if((url==='/'||url==='/sesli-oda-anasayfa')&&req.method==='GET'){
  // The voice-room document keeps the call alive while showing the home feed.
  if(url==='/sesli-oda-anasayfa'||new URL(req.url,'http://localhost').searchParams.get('voiceHome')==='1'){
    res.setHeader('X-Frame-Options','SAMEORIGIN');
    res.setHeader('Content-Security-Policy',res.getHeader('Content-Security-Policy').replace("frame-ancestors 'none'","frame-ancestors 'self'"));
  }
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(fs.readFileSync(path.join(__dirname,'index.html'),'utf8').replace('</html>',screenAwakeTag+'</html>').replace(/<\/body>/i,analyticsScript+"<a href='/canli' style='position:fixed;top:85px;right:12px;z-index:900;background:#d71942;color:white;padding:9px 14px;border-radius:24px;text-decoration:none;font-weight:bold'>🔴 Canlı Yayın</a>"+"</body>"))}reply(404,{error:'Bulunamadı'})}).listen(Number(process.env.PORT)||3010,'0.0.0.0',()=>{
  console.log('PartyGo V2: http://127.0.0.1:3010');
  liveGifts.initialize().then(()=>console.log('PartyGo: hediye ve jeton şeması hazır. Jeton havalesi '+(paymentDetails()?'yapılandırıldı.':'yapılandırılmadı.'))).catch(error=>console.error('Yayıncı altyapısı başlatılamadı:',error.message));
});
