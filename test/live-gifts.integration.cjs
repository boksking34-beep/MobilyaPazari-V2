const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { chromium } = require('playwright');
const { Pool } = require('pg');

const productionOrigin = 'https://mobilya-pazari-v2.onrender.com';
const memberId = id => '00000000-0000-4000-8000-00000000000' + id;
const room = 'seller-' + memberId(1);
const sessions = new Map([1, 2, 3].map(id => {
  const cookie = String(id).repeat(64);
  const hash = crypto.createHash('sha256').update(cookie).digest('hex');
  return [hash, { id: memberId(id), email: `user${id}@example.test`, role: id === 1 ? 'admin' : 'member' }];
}));

const realQuery = Pool.prototype.query;
Pool.prototype.query = async function (sql, params) {
  if (sql.includes('FROM sessions s JOIN users')) return { rows: [sessions.get(params[0])].filter(Boolean) };
  if (sql.includes('COALESCE(') && sql.includes('FROM users')) return { rows: [{ name: 'Üye ' + String(params[0]).slice(-1) }] };
  return realQuery.call(this, sql, params);
};
if (process.env.MOCK_LIVEKIT) require(process.env.MOCK_LIVEKIT).installServer();
Object.assign(process.env, {
  PORT: '3009',
  LIVEKIT_URL: 'ws://127.0.0.1:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'secret',
  GIFT_PAYMENT_IBAN: 'TR470000000000000000000000',
  GIFT_PAYMENT_RECIPIENT: 'Test Alıcısı',
  GIFT_PAYMENT_BANK: 'Test Bankası',
});
require('../server');

const proxy = http.createServer((request, response) => {
  const headers = { ...request.headers };
  if (request.method === 'POST') headers.origin = productionOrigin;
  const upstream = http.request({ host: '127.0.0.1', port: 3009, path: request.url,
    method: request.method, headers }, result => {
    const outgoing = { ...result.headers };
    if (outgoing['content-security-policy']) {
      outgoing['content-security-policy'] = outgoing['content-security-policy']
        .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:7880 http://127.0.0.1:7880");
    }
    response.writeHead(result.statusCode, outgoing);
    result.pipe(response);
  });
  upstream.on('error', () => response.writeHead(502).end());
  request.pipe(upstream);
});
const site = 'http://127.0.0.1:3011';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const waitText = (page, text) => page.getByText(text, { exact: true }).waitFor();
const stage = (page, videos, audio) => page.waitForFunction(({ videos, audio }) => {
  const box = document.getElementById('stage');
  return box.querySelectorAll('video').length === videos &&
    box.querySelectorAll('audio').length === audio &&
    box.classList.contains('split') === (videos > 1);
}, { videos, audio });

async function run() {
  const database = new Pool({ connectionString: process.env.DATABASE_URL });
  await database.query("CREATE TABLE users(id uuid PRIMARY KEY, public_id integer, role text DEFAULT 'member', blocked boolean DEFAULT false)");
  await database.query("INSERT INTO users(id,public_id,role) VALUES ($1,100,'admin'),($2,200,'member'),($3,300,'member')",
    [memberId(1), memberId(2), memberId(3)]);
  await database.query(require('node:fs').readFileSync(require('node:path').join(__dirname,'../live-gifts.sql'),'utf8'));
  await database.query("INSERT INTO gift_ledger(id,user_id,delta,reason,actor_id) SELECT gen_random_uuid(),$1,-50,'gift',$1 FROM generate_series(1,89)",[memberId(2)]);
  await database.query("INSERT INTO gift_ledger(id,user_id,delta,reason,actor_id) SELECT gen_random_uuid(),$1,-50,'gift',$1 FROM generate_series(1,490)",[memberId(3)]);
  await database.query("INSERT INTO gift_ledger(id,user_id,delta,reason,actor_id) SELECT gen_random_uuid(),$1,0,'gift',$1 FROM generate_series(1,5)",[memberId(3)]);
  await database.end();
  await new Promise(resolve => proxy.listen(3011, '127.0.0.1', resolve));
  const options = { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
  if (process.env.CHROMIUM_EXECUTABLE) options.executablePath = process.env.CHROMIUM_EXECUTABLE;
  const browser = await chromium.launch(options);
  try {
    async function open(id, watch) {
      const context = await browser.newContext({ viewport: { width: 393, height: 852 },
        permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'] });
      if (id) await context.addCookies([{ name: 'mp_session', value: String(id).repeat(64), url: site }]);
      await context.route('https://cdn.jsdelivr.net/npm/livekit-client@2.15.6/**',
        route => route.fulfill({ contentType: 'text/javascript', path: process.env.MOCK_CLIENT || '/tmp/alsat-livekit.js' }));
      await context.route('https://cdn.jsdelivr.net/npm/three@0.160.1/**',
        route => route.fulfill({ contentType:'text/javascript', path:'/tmp/alsat-three-module.js',
          headers:{ 'access-control-allow-origin':'*' } }));
      const page = await context.newPage();
      page.on('pageerror', error => console.error('Browser error', id, error));
      await page.goto(site + '/canli' + (watch ? '?room=' + room : ''));
      return page;
    }

    const host = await open(1, false);
    await button(host, 'Yayın aç').click();
    await host.waitForFunction(()=>document.querySelector('#broadcastPreview').srcObject?.active);
    await button(host, 'Hazırlığı kapat').click();
    await host.waitForFunction(()=>!document.querySelector('#broadcastPreview').srcObject);
    await button(host, 'Yayın aç').click();
    await host.getByLabel('Kamera efekti').selectOption('mono');
    assert.match(await host.locator('#broadcastPreview').evaluate(v=>v.style.filter),/grayscale/);
    await button(host, 'Canlı yayını başlat').click();
    await waitText(host, 'Yayın açık · ' + room);
    await stage(host, 1, 0);
    const guest = await open(2, true);
    const viewer = await open(0, false);
    await viewer.getByRole('link',{name:/Üye 1.*Yayına gir/}).click();
    await stage(viewer, 1, 1);
    await viewer.getByText('Lv. 50',{exact:true}).waitFor();
    await viewer.waitForFunction(()=>{
      const video=document.querySelector('#stage video');
      if(!video?.videoWidth)return false;
      const canvas=document.createElement('canvas');canvas.width=120;canvas.height=72;
      const context=canvas.getContext('2d');context.drawImage(video,0,0,120,72);
      const {data}=context.getImageData(0,0,120,72);
      let color=0, visible=0;
      for(let i=0;i<data.length;i+=4){
        if(Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2])>7)color++;
        if(data[i]>20)visible++;
      }
      return visible>200 && color<10;
    });
    const advanced = await open(3,true);
    await viewer.getByText('✦ Üye 3 · Seviye 50 yayına katıldı',{exact:true}).waitFor();
    const profile = await advanced.evaluate(async id=>(await fetch('/live-gifts/level?id='+id)).json(),memberId(3));
    assert.equal(profile.xp,4930);
    assert.equal(profile.showcase.find(x=>x.gift==='rose').count,5);
    const response = await advanced.evaluate(async ()=>(await fetch('/live-gifts/level',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({badge:'violet'}),
    })).json());
    assert.equal(response.badge,'violet');
    await advanced.close();
    assert.equal(await button(viewer, 'Görüntülü konuk ol').count(), 0);
    await button(guest, 'Görüntülü konuk ol').click();
    await host.getByText('Üye 2 · Görüntülü', { exact: false }).waitFor();
    await stage(viewer, 1, 1);
    await button(host, 'Onayla').click();
    await button(guest, 'Kamera ve mikrofonu aç').waitFor();
    await stage(viewer, 1, 1);
    await button(guest, 'Kamera ve mikrofonu aç').click();
    await stage(viewer, 2, 2);
    await stage(host, 2, 1);
    await stage(guest, 2, 1);
    const tracks = await viewer.locator('#stage video').evaluateAll(nodes =>
      nodes.map(video => video.srcObject?.getVideoTracks().length));
    assert.deepEqual(tracks, [1, 1]);
    await button(host, 'Kamera kapat').click();
    await stage(host, 1, 1);
    await button(host, 'Kamera aç').click();
    await stage(host, 2, 1);

    await guest.locator('#chatText').fill('Konuk test yorumu');
    await button(guest, 'Gönder').click();
    await waitText(viewer, 'Konuk test yorumu');
    await viewer.locator('#heart').click();
    await host.locator('.floatHeart').waitFor();
    host.once('dialog', dialog => dialog.accept('Köşe koltuk · 13500 TL'));
    await button(host, 'Ürün sabitle').click();
    await waitText(viewer, 'Köşe koltuk · 13500 TL');

    const home = await host.context().newPage();
    await home.goto(site);
    await home.evaluate(id=>{
      const area=document.createElement('div');area.id='testGiftProfile';
      area.append(document.createElement('img'));document.body.append(area);
      window.giftProfile.show(area,id,false);
    },memberId(3));
    await home.locator('#testGiftProfile .giftLevelFrame').waitFor({state:'attached'});
    await home.getByText('Elmas × 490',{exact:true}).waitFor({state:'attached'});
    const openGift = page => button(page, '🎁 Hediye').click();
    const closeGift = page => button(page, 'Hediye panelini kapat').click();
    await openGift(guest);
    await guest.waitForFunction(()=>document.querySelectorAll('#giftCatalog img').length===9);
    await button(guest, 'IBAN’ı kopyala').click();
    assert.equal(await guest.evaluate(()=>navigator.clipboard.readText()),'TR470000000000000000000000');
    await button(guest, 'Hesap sahibini kopyala').click();
    assert.equal(await guest.evaluate(()=>navigator.clipboard.readText()),'Test Alıcısı');
    await button(guest, 'Gül · Ücretsiz').click();
    await host.waitForFunction(()=>document.querySelector('#giftVideoScene video')?.currentTime>.05);
    await host.locator('#liveGiftEffect').getByText('Üye 2 · Gül').waitFor();
    await viewer.locator('#liveGiftEffect').getByText('Üye 2 · Gül').waitFor();
    await home.bringToFront();
    await home.getByText('🎁 Üye 2, Üye 1 adlı yayıncıya Gül gönderdi.',{exact:true}).waitFor();
    await home.close();

    await openGift(guest);
    await guest.getByText('Bakiye: 0 jeton').waitFor();
    await guest.getByLabel('Banka işlem numarası').fill('TEST-0001');
    await guest.getByLabel('Dekont görseli (isteğe bağlı)').setInputFiles({
      name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVQIHWP4DwABAQEAG7buVgAAAABJRU5ErkJggg==','base64'),
    });
    await button(guest, 'Ödeme bildir').click();
    await guest.getByText('Ödeme bildirimin alındı. Yönetici onayı bekleniyor.').waitFor();
    await closeGift(guest);

    await openGift(host);
    await host.getByText(/Üye ID 200.*TEST-0001/).waitFor();
    await button(host, 'Dekontu göster').click();
    await host.getByAltText('Üyenin gönderdiği dekont').waitFor();
    host.once('dialog', popup => popup.accept());
    await button(host, 'Ödemeyi onayla').click();
    await host.getByText('Ödeme onaylandı, jetonlar yüklendi.').waitFor();
    assert.equal(await host.getByRole('button',{name:/· Ücretsiz$/}).count(),9);
    await host.getByText(/Seviye 50 · En yüksek seviye/).waitFor();
    const adminLevel = await host.evaluate(async()=>(await fetch('/live-gifts/level',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({badge:'emerald'}),
    })).json());
    assert.equal(adminLevel.level,50);
    assert.equal(adminLevel.badge,'emerald');
    await button(host, 'Jet · Ücretsiz').click();
    await viewer.waitForFunction(()=>document.querySelector('#giftVideoScene video')?.currentTime>.05);
    await viewer.locator('#liveGiftEffect').getByText('Üye 1 · Jet').waitFor();
    await openGift(host);
    await host.getByText('Bakiye: 0 jeton').waitFor();
    await closeGift(host);

    await openGift(guest);
    await guest.getByText('Bakiye: 100 jeton').waitFor();
    await guest.waitForTimeout(10_000);
    await button(guest, 'Elmas · 50 jeton').click();
    await button(guest, 'Hediyeyi gönder').click();
    await viewer.locator('#liveGiftEffect').getByText('Üye 2 · Elmas').waitFor();
    await openGift(guest);
    await guest.getByText('Bakiye: 50 jeton').waitFor();
    await guest.getByText(/Seviye 10 · 910 XP/).waitFor();
    await closeGift(guest);
    await guest.locator('#chatText').fill('Rozet testi');
    await button(guest,'Gönder').click();
    await viewer.locator('#chatLog .giftLevelBadge').getByText('Lv. 10').waitFor();

    await button(host, 'Konuğu çıkar').click();
    await stage(viewer, 1, 1);
    await waitText(guest, 'Konukluk sona erdi. Yayını izlemeye devam edebilirsiniz.');
    await button(guest, 'Sesli konuk ol').click();
    await host.getByText('Üye 2 · Sesli', { exact: false }).waitFor();
    await button(host, 'Onayla').click();
    await button(guest, 'Mikrofonu aç').click();
    await stage(viewer, 1, 2);
    assert.equal(await button(guest, 'Kamera kapat').isVisible(), false);
    await button(guest, 'Konukluktan ayrıl').click();
    await stage(viewer, 1, 1);
    await button(guest, 'Sesli konuk ol').waitFor();

    await button(guest, 'Sesli konuk ol').click();
    await button(host, 'Onayla').click();
    await button(guest, 'Mikrofonu aç').click();
    await stage(viewer, 1, 2);
    await button(host, 'Ayrıl').click();
    await stage(viewer, 0, 0);
    console.log('LiveKit camera, microphone, split screen, moderation, chat, hearts and pinned product, free gift, bank transfer review, paid gift, video gifts, preview, one-tap entry, admin gifts, clipboard home announcements membership rewards, admin level 50 and camera effect streamed to viewer passed.');
  } finally {
    await browser.close();
    proxy.close();
  }
}

run().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
