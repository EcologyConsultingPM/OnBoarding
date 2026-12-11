import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const WebSocket = require('next/dist/compiled/ws');
const temp = await mkdtemp(join(tmpdir(), 'ec-admin-geometry-'));
const markupFile = join(temp, 'admin.html');
execFileSync(process.execPath, ['scripts/check_integration_admin.cjs'], { cwd: root, env: { ...process.env, EC_ADMIN_FIXTURE_HTML: markupFile } });
const markup = await readFile(markupFile, 'utf8');
const css = (await readFile(join(root, 'app/globals.css'), 'utf8')).replace(/^@import[^\n]*\n/gm, '');
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="ec-display-auto" style="max-width:1320px;margin:auto;padding:20px;box-sizing:border-box">${markup}</main></body></html>`;
const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(html); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-port=0', `--user-data-dir=${temp}`, 'about:blank'], { stdio: 'ignore' });
let socket;
try {
  let port;
  for (let i = 0; i < 100 && !port; i++) { try { port = Number((await readFile(join(temp, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
  assert(port, 'Chromium ready');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  let id = 0; const pending = new Map();
  socket.on('message', payload => { const m = JSON.parse(payload.toString()); if (!pending.has(m.id)) return; const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(Error(m.error.message)) : resolve(m.result); });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); socket.send(JSON.stringify({ id: n, method, params })); });
  const run = async expression => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  await send('Page.enable'); await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
  for (let i = 0; i < 100; i++) { if (await run("document.readyState==='complete' && document.querySelectorAll('[data-domain]').length===12")) break; await new Promise(resolve => setTimeout(resolve, 50)); }
  const rows = [];
  for (const width of [375, 768, 1024, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1050, deviceScaleFactor: 1, mobile: false });
    const data = await run(`(() => { const grid=document.querySelector('.admin-tile-grid'); return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,columns:getComputedStyle(grid).gridTemplateColumns,cards:[...document.querySelectorAll('[data-domain]')].map(e=>{const r=e.getBoundingClientRect();return {id:e.dataset.domain,top:r.top,left:r.left,right:r.right,width:r.width}})} })()`);
    assert(data.documentWidth <= width + 1, `${width}: no page overflow`);
    const columns = width > 900 ? 3 : 1;
    assert.equal(data.columns.split(' ').length, columns, `${width}: expected columns`);
    for (let i = 0; i < data.cards.length; i++) {
      const card = data.cards[i]; assert(card.left >= -1 && card.right <= width + 1, `${width}: card contained`);
      if (i % columns) { assert(Math.abs(card.top - data.cards[i-1].top) <= 1, `${width}: same row`); assert(card.left > data.cards[i-1].left, `${width}: left-to-right`); }
      else if (i) assert(card.top > data.cards[i-1].top, `${width}: next row`);
    }
    rows.push(data);
    if (process.env.EC_UI_EVIDENCE_DIR && [375,1440].includes(width)) { const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}); await writeFile(join(process.env.EC_UI_EVIDENCE_DIR, `admin-${width}.png`),Buffer.from(shot.data,'base64')); }
  }
  if (process.env.EC_UI_EVIDENCE_DIR) await writeFile(join(process.env.EC_UI_EVIDENCE_DIR,'admin-browser.json'),JSON.stringify(rows,null,2)+'\n');
  console.log('PASS Chromium Admin: actual source-rendered cards, 375/768/1024/1440px, 3-column desktop row-major order, single-column mobile and no overflow.');
} finally { if(socket) socket.close(); chrome.kill(); await new Promise(resolve=>server.close(resolve)); await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100}); }
