#!/usr/bin/env node
// Read-only browser verification. Never starts the app, uses port 3000, or calls live APIs.
// The only substitutions are a strictly local synthetic GET response and SVG icons.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WebSocket = require('next/dist/compiled/ws');
const babel = require('next/dist/compiled/babel/core');
const postcss = require('postcss');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const evidenceDir = process.env.EC_NOTICE_READERS_EVIDENCE_DIR || '/home/ubuntu/qa-work/platform-integration-20261211';
const evidencePath = join(evidenceDir, 'notice-readers-browser.json');
const logPath = join(evidenceDir, 'notice-readers-browser.log');
const noticeId = '10000000-0000-4000-8000-000000000001';
const exactPath = `/api/notices/${noticeId}/readers?offset=0`;
const syntheticToken = 'explicitly-synthetic-browser-token';
const syntheticUuid = '20000000-0000-4000-8000-000000000001';
const privateSentinel = 'SYNTHETIC_PRIVATE_FIELD_NOT_FOR_UI';
const longName = 'Synthetic long reader ' + 'L'.repeat(180);
const markupName = '<img src=x onerror="window.__syntheticXss=true">';
const syntheticData = {
  readers: [
    { name: 'Synthetic Alex Reader', read_at: '2026-12-10T03:00:00Z', email: 'hidden@example.invalid', staff_user_id: syntheticUuid, receipt_id: privateSentinel },
    { name: 'synthetic-email@example.invalid', read_at: 'not-a-date', email: privateSentinel },
    { name: syntheticUuid, read_at: null, internal: privateSentinel },
    { name: null, read_at: '2026-12-10T05:00:00Z' },
    { name: longName, read_at: '2026-12-10T06:00:00Z' },
    { name: markupName, read_at: null },
  ], hasMore: false, nextOffset: null, synthetic: true,
};
const report = { startedAt: new Date().toISOString(), fixture: 'Explicitly synthetic, loopback-only; actual NoticeReaders.js + Next Babel + installed React 18 / ReactDOM UMD + actual CSS-module processing. Only lucide SVG icons substituted.', checks: [], httpRequests: [], browserErrors: [], logs: [], status: 'RUNNING' };
const log = text => { report.logs.push(text); console.log(text); };
let temp, server, chrome, socket, send, run, browserOrigin;
let fatal;
try {
  await mkdir(evidenceDir, { recursive: true });
  temp = await mkdtemp(join(tmpdir(), 'ec-notice-readers-browser-'));
  const componentPath = join(root, 'components/NoticeReaders.js');
  const cssPath = join(root, 'components/NoticeReaders.module.css');
  const component = await readFile(componentPath, 'utf8');
  const css = await readFile(cssPath, 'utf8');
  const compiled = babel.transformSync(component, {
    filename: componentPath, babelrc: false, configFile: false,
    presets: [[require.resolve('next/babel'), {
      'preset-env': { modules: 'commonjs', targets: { chrome: '120' } },
      'preset-react': { runtime: 'classic' },
      'transform-runtime': { helpers: false, regenerator: false },
    }]],
  }).code;
  const cssResult = await postcss([
    require('next/dist/compiled/postcss-modules-values'),
    require('next/dist/compiled/postcss-modules-local-by-default')({ mode: 'local' }),
    require('next/dist/compiled/postcss-modules-extract-imports'),
    require('next/dist/compiled/postcss-modules-scope')({ generateScopedName: name => `NoticeReaders_browser__${name}` }),
  ]).process(css, { from: cssPath, map: false });
  const mapping = {};
  cssResult.root.walkRules(':export', rule => { rule.walkDecls(d => { mapping[d.prop] = d.value; }); rule.remove(); });
  assert.deepEqual(Object.keys(mapping).sort(), ['trigger', 'panel', 'header', 'close', 'list', 'partial', 'action', 'caveat'].sort());
  const reactPath = join(dirname(require.resolve('react/package.json')), 'umd/react.development.js');
  const domPath = join(dirname(require.resolve('react-dom/package.json')), 'umd/react-dom.development.js');
  report.source = {
    componentPath, cssPath,
    componentSha256: createHash('sha256').update(component).digest('hex'),
    cssSha256: createHash('sha256').update(css).digest('hex'),
    reactVersion: require('react/package.json').version,
    reactDomVersion: require('react-dom/package.json').version,
    nextVersion: require('next/package.json').version,
    cssModuleMapping: mapping,
  };
  assert.match(report.source.reactVersion, /^18\./);
  const fixtureJs = `
window.__requests=[]; window.__events=[]; window.__violations=[]; window.__syntheticXss=false;
const originalFetch=window.fetch.bind(window);
window.fetch=(input,options={})=>{
 const url=new URL(typeof input==='string'?input:input.url,location.href);
 const method=String(options.method||'GET').toUpperCase();
 const record={url:url.pathname+url.search,origin:url.origin,method,authorization:new Headers(options.headers).get('authorization'),cache:options.cache,at:performance.now()};
 window.__requests.push(record);
 if(url.origin!==location.origin||record.url!==${JSON.stringify(exactPath)}||method!=='GET'||record.authorization!==${JSON.stringify(`Bearer ${syntheticToken}`)}){
  window.__violations.push(record); return Promise.reject(new Error('Non-fixture fetch blocked'));
 }
 return originalFetch(url.href,options);
};
for(const type of ['pointerenter','pointerleave','click','focusin'])document.addEventListener(type,event=>{
 if(event.target.matches?.('[aria-haspopup="dialog"]'))window.__events.push({type,pointerType:event.pointerType||null,at:performance.now(),trusted:event.isTrusted});
},true);
const icon=props=>React.createElement('svg',{width:props.size||14,height:props.size||14,'aria-hidden':'true',viewBox:'0 0 14 14'},React.createElement('path',{d:'M2 7h10',stroke:'currentColor'}));
const dependencies={'react':React,'react-dom':ReactDOM,'lucide-react':{Eye:icon,X:icon},'./NoticeReaders.module.css':${JSON.stringify(mapping)}};
const module={exports:{}};
(function(require,module,exports){${compiled}\n})(name=>{if(!(name in dependencies))throw new Error('Unexpected dependency '+name);return dependencies[name];},module,module.exports);
const props={noticeId:${JSON.stringify(noticeId)},actorId:'synthetic-browser-actor',token:${JSON.stringify(syntheticToken)},count:6,noticeTitle:'Explicitly synthetic browser notice'};
const reactRoot=ReactDOM.createRoot(document.getElementById('root'));
ReactDOM.flushSync(()=>reactRoot.render(React.createElement(module.exports.default,props)));
setTimeout(()=>window.__ready=true,30);
`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Synthetic NoticeReaders browser fixture</title><link rel="stylesheet" href="/readers.css"><style>html,body{margin:0;min-height:100%;font-family:Arial,sans-serif}#root{position:fixed;top:110px;right:20px}#before{position:fixed;top:45px;left:20px}.fixture-label{margin:10px;font-size:12px;max-width:calc(100vw - 20px)}</style></head><body><p class="fixture-label">Explicitly synthetic read-only reader data. No live notice, identity, API or receipts.</p><button id="before">Before reader trigger</button><div id="root"></div><script src="/react.js"></script><script src="/react-dom.js"></script><script src="/fixture.js"></script></body></html>`;
  const assets = new Map([
    ['/', ['text/html; charset=utf-8', html]],
    ['/readers.css', ['text/css; charset=utf-8', cssResult.root.toString()]],
    ['/react.js', ['text/javascript; charset=utf-8', await readFile(reactPath)]],
    ['/react-dom.js', ['text/javascript; charset=utf-8', await readFile(domPath)]],
    ['/fixture.js', ['text/javascript; charset=utf-8', fixtureJs]],
  ]);
  for (const [path, [, content]] of assets) await writeFile(join(temp, path === '/' ? 'index.html' : path.slice(1)), content);
  server = createServer((request, response) => {
    const entry = { method: request.method, path: request.url, at: new Date().toISOString(), authorization: request.headers.authorization || null };
    report.httpRequests.push(entry);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'none'; object-src 'none'");
    if (request.method !== 'GET') { response.writeHead(405); response.end('Fixture is read-only'); return; }
    if (request.url === exactPath) {
      if (request.headers.authorization !== `Bearer ${syntheticToken}`) { response.writeHead(403); response.end('{}'); return; }
      response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(syntheticData)); return;
    }
    const asset = assets.get(request.url);
    if (asset) { response.writeHead(200, { 'Content-Type': asset[0] }); response.end(asset[1]); return; }
    if (request.url === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    response.writeHead(404); response.end('No such synthetic fixture route');
  });
  // Port 3000 is explicitly forbidden, including the rare ephemeral-port collision.
  for (;;) {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    if (server.address().port !== 3000) break;
    await new Promise(r => server.close(r));
  }
  browserOrigin = `http://127.0.0.1:${server.address().port}`;
  report.origin = browserOrigin;
  chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${join(temp, 'chromium')}`, 'about:blank'], { stdio: 'ignore' });
  let chromePort;
  for (let i = 0; i < 100 && !chromePort; i++) { try { chromePort = Number((await readFile(join(temp, 'chromium/DevToolsActivePort'), 'utf8')).split('\n')[0]); } catch { await sleep(100); } }
  assert(chromePort, 'Chromium ready');
  const targets = await (await fetch(`http://127.0.0.1:${chromePort}/json/list`)).json();
  socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { socket.once('open', r); socket.once('error', j); });
  let serial = 0;
  const pending = new Map();
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve: result => { clearTimeout(timeout); resolve(result); }, reject: error => { clearTimeout(timeout); reject(error); } });
    socket.send(JSON.stringify({ id, method, params }));
  });
  socket.on('message', payload => {
    const message = JSON.parse(payload.toString());
    if (message.method === 'Runtime.exceptionThrown') report.browserErrors.push(message.params.exceptionDetails);
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      if (request.url.startsWith(browserOrigin + '/')) send('Fetch.continueRequest', { requestId }).catch(e => report.browserErrors.push(String(e)));
      else {
        report.browserErrors.push({ blockedExternalRequest: request.url });
        send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      }
    }
    if (!pending.has(message.id)) return;
    const task = pending.get(message.id); pending.delete(message.id);
    message.error ? task.reject(new Error(message.error.message)) : task.resolve(message.result);
  });
  run = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const wait = async (expression, timeout = 4500) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await run(expression)) return; await sleep(35); }
    throw new Error(`Timeout: ${expression}`);
  };
  const triggerSelector = '[aria-haspopup="dialog"]';
  const panelSelector = '[role="dialog"]';
  const point = selector => run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  const move = async (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, pointerType: 'mouse' });
  const moveTo = async selector => { const p = await point(selector); await move(p.x, p.y); };
  const click = async selector => {
    const p = await point(selector); await move(p.x, p.y);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
  };
  const key = async (name, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk });
  };
  const fresh = async (width = 768, height = 760, mobile = false) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await move(2, 2);
    await send('Page.navigate', { url: browserOrigin + '/' });
    await wait('window.__ready===true && !!document.querySelector(\'[aria-haspopup="dialog"]\')');
    assert.equal(await run('window.__requests.length'), 0, 'Fresh fixture has no readers fetch');
  };
  const requests = () => run('window.__requests');
  const readyPanel = () => wait("!!document.querySelector('[role=\"dialog\"] li')");
  const check = async (name, fn) => {
    try { const details = await fn(); report.checks.push({ name, status: 'PASS', details }); log(`PASS ${report.checks.length}: ${name}`); }
    catch (error) { report.checks.push({ name, status: 'FAIL', error: error.stack || String(error) }); log(`FAIL ${report.checks.length}: ${name}: ${error.message}`); }
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await check('Real mouse hover does not fetch before threshold; opens after approximately one second with exact notice GET', async () => {
    await fresh(); await moveTo(triggerSelector); await sleep(650);
    assert.equal((await requests()).length, 0, 'No early hover fetch');
    assert.equal(await run(`!!document.querySelector('${panelSelector}')`), false);
    await readyPanel();
    const result = await run(`(()=>{const enter=window.__events.find(e=>e.type==='pointerenter');return {requests:window.__requests,enter,elapsedMs:window.__requests[0].at-enter.at}})()`);
    assert.equal(result.enter.pointerType, 'mouse'); assert.equal(result.enter.trusted, true);
    assert.equal(result.requests.length, 1); assert.equal(result.requests[0].url, exactPath);
    assert.equal(result.requests[0].method, 'GET'); assert.equal(result.requests[0].cache, 'no-store');
    // Broad real-browser boundary only. Existing unit tests own exact 999/1000ms checks.
    assert(result.elapsedMs >= 900 && result.elapsedMs < 3500, `Hover delay ${result.elapsedMs}ms`);
    return result;
  });
  await check('Pointer leave before threshold cancels the delayed GET and popup', async () => {
    await fresh(); await moveTo(triggerSelector); await sleep(250); await move(2, 2); await sleep(1250);
    assert.equal((await requests()).length, 0); assert.equal(await run(`!!document.querySelector('${panelSelector}')`), false);
    return { requests: await requests(), events: await run('window.__events'), waitedAfterLeaveMs: 1250 };
  });
  await check('Pointer transfer from trigger into portaled panel stays open; leaving panel closes', async () => {
    await fresh(); await moveTo(triggerSelector); await readyPanel(); await moveTo('[role="dialog"] header'); await sleep(400);
    assert.equal(await run(`!!document.querySelector('${panelSelector}')`), true);
    assert.equal((await requests()).length, 1, 'Transfer does not refetch');
    await move(2, 2); await wait(`!document.querySelector('${panelSelector}')`);
    return { stayedOpenAfterTransferMs: 400, closedOnPanelLeave: true, requests: await requests() };
  });
  await check('Real mouse click opens immediately without waiting for hover delay', async () => {
    await fresh(); await click(triggerSelector); await readyPanel();
    const result = await run(`(()=>{const click=window.__events.find(e=>e.type==='click');return {click,requests:window.__requests,elapsedMs:window.__requests[0].at-click.at}})()`);
    assert.equal(result.click.trusted, true); assert.equal(result.requests.length, 1);
    assert(result.elapsedMs >= 0 && result.elapsedMs < 800, `Click-to-GET ${result.elapsedMs}ms`);
    return result;
  });
  await check('Real Tab focuses trigger; Enter opens immediately', async () => {
    await fresh(); await key('Tab', 'Tab', 9); assert.equal(await run('document.activeElement.id'), 'before');
    await key('Tab', 'Tab', 9); assert.equal(await run(`document.activeElement.matches('${triggerSelector}')`), true);
    assert.equal((await requests()).length, 0, 'Tab alone does not immediately fetch');
    const before = await run('performance.now()'); await key('Enter', 'Enter', 13); await readyPanel();
    const result = { requests: await requests(), elapsedMs: (await requests())[0].at - before, focused: await run('document.activeElement.getAttribute("aria-label")') };
    assert.equal(result.requests.length, 1); assert(result.elapsedMs < 800);
    return result;
  });
  await check('Escape from panel keyboard focus closes and restores trigger focus without reopening', async () => {
    await fresh(); await key('Tab', 'Tab', 9); await key('Tab', 'Tab', 9); await key('Enter', 'Enter', 13); await readyPanel();
    await key('Tab', 'Tab', 9);
    assert.equal(await run('document.activeElement.getAttribute("aria-label")'), 'Close notice readers');
    await key('Escape', 'Escape', 27); await wait(`!document.querySelector('${panelSelector}')`);
    assert.equal(await run(`document.activeElement.matches('${triggerSelector}')`), true);
    await sleep(1250); assert.equal((await requests()).length, 1); assert.equal(await run(`!!document.querySelector('${panelSelector}')`), false);
    return { focused: await run('document.activeElement.getAttribute("aria-label")'), requests: await requests(), noReopenAfterMs: 1250 };
  });
  await check('Real touch cancel does not schedule hover; touch tap opens immediately', async () => {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await fresh(375, 640, true); let p = await point(triggerSelector);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
    await sleep(100); await send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await sleep(1250);
    assert.equal((await requests()).length, 0, 'Cancelled touch must not trigger hover load');
    assert.equal(await run(`!!document.querySelector('${panelSelector}')`), false);
    p = await point(triggerSelector); const before = await run('performance.now()');
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 2 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await readyPanel();
    const result = { requests: await requests(), events: await run('window.__events'), elapsedMs: (await requests())[0].at - before };
    assert.equal(result.requests.length, 1); assert(result.elapsedMs < 800);
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    return result;
  });
  await check('375 / 768 / 1440 viewport containment at all four trigger corners with actual CSS', async () => {
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    const measurements = [];
    for (const width of [375, 768, 1440]) for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
      const height = width === 375 ? 640 : 900;
      await fresh(width, height);
      await run(`(()=>{const h=document.getElementById('root');h.style.top=${JSON.stringify(corner.startsWith('top') ? '80px' : `${height - 50}px`)};h.style.right=${JSON.stringify(corner.endsWith('right') ? '8px' : 'auto')};h.style.left=${JSON.stringify(corner.endsWith('left') ? '8px' : 'auto')};return true})()`);
      await click(triggerSelector); await readyPanel();
      const result = await run(`(()=>{const p=document.querySelector('${panelSelector}'),r=p.getBoundingClientRect(),s=getComputedStyle(p);return {viewportWidth:innerWidth,viewportHeight:innerHeight,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,documentWidth:document.documentElement.scrollWidth,position:s.position,overflow:s.overflowY,boxSizing:s.boxSizing,className:p.className}})()`);
      assert.equal(result.viewportWidth, width); assert(result.left >= 7 && result.right <= width - 7, `${width} ${corner}: horizontal containment`);
      assert(result.top >= 7 && result.bottom <= height - 7, `${width} ${corner}: vertical containment`);
      assert(result.documentWidth <= width + 1); assert.equal(result.position, 'fixed'); assert.equal(result.boxSizing, 'border-box'); assert.equal(result.overflow, 'auto'); assert.equal(result.className, mapping.panel);
      measurements.push({ corner, ...result });
    }
    return measurements;
  });
  await check('Safe reader projection, name fallbacks, timestamp honesty, length cap, literal markup, and receipt caveat', async () => {
    await fresh(); await click(triggerSelector); await readyPanel();
    const result = await run(`(()=>{const p=document.querySelector('${panelSelector}');return {text:p.textContent,names:[...p.querySelectorAll('li strong')].map(e=>e.textContent),times:[...p.querySelectorAll('li span')].map(e=>e.textContent),injectedImages:p.querySelectorAll('img').length,xss:window.__syntheticXss,dialogLabel:p.getAttribute('aria-label'),expanded:document.querySelector('${triggerSelector}').getAttribute('aria-expanded'),controls:document.querySelector('${triggerSelector}').getAttribute('aria-controls'),panelId:p.id}})()`);
    assert.deepEqual(result.names, ['Synthetic Alex Reader', 'Name unavailable', 'Name unavailable', 'Name unavailable', longName.slice(0, 120), markupName]);
    assert(!result.text.includes('@')); assert(!result.text.includes(syntheticUuid)); assert(!result.text.includes(privateSentinel)); assert(!result.text.includes('hidden@example.invalid'));
    assert(result.times[0].startsWith('Recorded ')); assert.equal(result.times[1], 'Read time unavailable'); assert.equal(result.times[2], 'Read time unavailable');
    assert.equal(result.injectedImages, 0); assert.equal(result.xss, false);
    assert.match(result.text, /historical automatic receipts.*not proof of understanding/);
    assert.equal(result.dialogLabel, 'Notice readers'); assert.equal(result.expanded, 'true'); assert.equal(result.controls, result.panelId);
    return result;
  });
  await check('All observed reader requests are exact synthetic GETs; zero POST or external access', async () => {
    const current = await requests();
    assert.equal(await run('window.__violations.length'), 0);
    assert.equal(report.browserErrors.length, 0, 'No browser exceptions or blocked external requests');
    const readerRequests = report.httpRequests.filter(r => r.path.startsWith('/api/'));
    assert(readerRequests.length > 0);
    assert(readerRequests.every(r => r.path === exactPath && r.method === 'GET' && r.authorization === `Bearer ${syntheticToken}`));
    assert.equal(report.httpRequests.filter(r => r.method === 'POST').length, 0);
    assert(report.httpRequests.every(r => r.method === 'GET'));
    return { readerGetCount: readerRequests.length, totalHttpRequests: report.httpRequests.length, postCount: 0, externalRequestCount: 0, currentReaderRequests: current };
  });
} catch (error) {
  fatal = error;
  report.fatalError = error.stack || String(error);
  log(`FATAL: ${error.message}`);
} finally {
  if (socket) socket.close();
  if (chrome) {
    const exited = new Promise(r => { if (chrome.exitCode !== null || chrome.signalCode !== null) r(); else chrome.once('exit', r); });
    chrome.kill(); await Promise.race([exited, sleep(3000)]);
    if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill('SIGKILL');
  }
  if (server) await new Promise(r => server.close(r));
  if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  report.passed = report.checks.filter(c => c.status === 'PASS').length;
  report.failed = report.checks.filter(c => c.status === 'FAIL').length;
  report.status = fatal || report.failed ? 'FAIL' : 'PASS';
  report.completedAt = new Date().toISOString();
  log(`${report.status}: ${report.passed} passed, ${report.failed} failed${fatal ? ', fatal fixture error' : ''}. Actual component/CSS; synthetic loopback only; zero app/source/API/package/SQL/Git changes.`);
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(evidencePath, JSON.stringify(report, null, 2) + '\n');
  await writeFile(logPath, report.logs.join('\n') + '\n');
}
if (report.status !== 'PASS') process.exitCode = 1;
