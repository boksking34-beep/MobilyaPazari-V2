const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { chromium } = require('playwright');
const { Pool } = require('pg');

const productionOrigin = 'https://mobilya-pazari-v2.onrender.com';
const room = 'seller-1';
const sessions = new Map([1, 2, 3].map(id => {
  const cookie = String(id).repeat(64);
  const hash = crypto.createHash('sha256').update(cookie).digest('hex');
  return [hash, { id, email: `user${id}@example.test`, role: id === 1 ? 'admin' : 'member' }];
}));

Pool.prototype.query = async function (sql, params) {
  if (sql.includes('FROM sessions s JOIN users')) return { rows: [sessions.get(params[0])].filter(Boolean) };
  if (sql.includes('COALESCE(') && sql.includes('FROM users')) return { rows: [{ name: 'Üye ' + params[0] }] };
  return { rows: [] };
};
if (process.env.MOCK_LIVEKIT) require(process.env.MOCK_LIVEKIT).installServer();
Object.assign(process.env, {
  PORT: '3009',
  LIVEKIT_URL: 'ws://127.0.0.1:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'secret',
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
  await new Promise(resolve => proxy.listen(3011, '127.0.0.1', resolve));
  const options = { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required'] };
  if (process.env.CHROMIUM_EXECUTABLE) options.executablePath = process.env.CHROMIUM_EXECUTABLE;
  const browser = await chromium.launch(options);
  try {
    async function open(id, watch) {
      const context = await browser.newContext({ viewport: { width: 393, height: 852 },
        permissions: ['camera', 'microphone'] });
      if (id) await context.addCookies([{ name: 'mp_session', value: String(id).repeat(64), url: site }]);
      await context.route('https://cdn.jsdelivr.net/npm/livekit-client@2.15.6/**',
        route => route.fulfill({ contentType: 'text/javascript', path: process.env.MOCK_CLIENT || '/tmp/alsat-livekit.js' }));
      const page = await context.newPage();
      page.on('pageerror', error => console.error('Browser error', id, error));
      await page.goto(site + '/canli' + (watch ? '?room=' + room : ''));
      return page;
    }

    const host = await open(1, false);
    await button(host, 'Yayın aç').click();
    await waitText(host, 'Yayın açık · ' + room);
    await stage(host, 1, 0);
    const guest = await open(2, true);
    const viewer = await open(0, true);
    await stage(viewer, 1, 1);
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
    console.log('LiveKit camera, microphone, split screen, moderation, chat, hearts and pinned product passed.');
  } finally {
    await browser.close();
    proxy.close();
  }
}

run().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
