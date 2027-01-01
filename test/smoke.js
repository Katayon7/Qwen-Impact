// Headless smoke test: boots the game, runs frames, captures console errors + screenshots.
const { chromium } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'game');
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png' };
const server = http.createServer((req, res) => {
  let p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, {'Content-Type': MIME[path.extname(p)] || 'application/octet-stream'});
    res.end(data);
  });
});

(async () => {
  await new Promise(r => server.listen(8123, r));
  const bin = fs.readdirSync('/root/.cache/ms-playwright').find(d=>d.startsWith('chromium_headless_shell'));
  const exe = `/root/.cache/ms-playwright/${bin}/chrome-headless-shell-linux64/chrome-headless-shell`;
  const browser = await chromium.launch({ executablePath: exe, args: [
    '--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-gpu-sandbox'
  ]});
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const logs = [];
  page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', e => logs.push(`[PAGEERROR] ${e.message}\n${(e.stack||'').split('\n').slice(0,4).join('\n')}`));
  await page.goto('http://localhost:8123/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const state = await page.evaluate(() => ({
    hasWorld: !!window.WORLD, hasGame: !!(window.WORLD), three: typeof THREE !== 'undefined' ? THREE.REVISION : null,
    canvasSize: (()=>{const c=document.getElementById('game');return c?[c.width,c.height]:null})(),
  })).catch(e=>({evalError:String(e)}));
  await page.screenshot({ path: 'shot-boot.png' });
  // try starting the game
  const startInfo = await page.evaluate(() => {
    const btn = document.querySelector('#startBtn, .title button, #ui button');
    return { found: !!btn, text: btn ? btn.textContent : null };
  }).catch(e=>({err:String(e)}));
  console.log(JSON.stringify({ state, startInfo }, null, 1));
  console.log('--- LOGS ---');
  console.log(logs.slice(0, 40).join('\n') || '(none)');
  await browser.close();
  server.close();
})().catch(e => { console.error('HARNESS FAIL', e); process.exit(1); });
