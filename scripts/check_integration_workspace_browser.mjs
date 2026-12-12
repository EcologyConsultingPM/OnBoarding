import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const WebSocket = require('next/dist/compiled/ws');
// Only the explicitly synthetic, read-only design routes. Never authenticated or live writes.
const origin = process.env.EC_UI_TEST_ORIGIN || 'http://127.0.0.1:3000';
assert(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin), 'Local synthetic app only');
const temp = await mkdtemp(join(tmpdir(), 'ec-workspace-ui-'));
const out = process.env.EC_UI_EVIDENCE_DIR;
if (out) await mkdir(out, { recursive: true });
const chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-port=0', `--user-data-dir=${temp}`, 'about:blank'], { stdio: 'ignore' });
let socket;
try {
  let port;
  for (let i=0;i<100&&!port;i++) { try { port=Number((await readFile(join(temp,'DevToolsActivePort'),'utf8')).split('\n')[0]); } catch { await new Promise(r=>setTimeout(r,100)); } }
  assert(port,'Chromium ready');
  const targets=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((r,j)=>{socket.once('open',r);socket.once('error',j);});
  let id=0; const pending=new Map();
  socket.on('message',p=>{const m=JSON.parse(p.toString());if(!pending.has(m.id))return;const {resolve,reject}=pending.get(m.id);pending.delete(m.id);m.error?reject(Error(m.error.message)):resolve(m.result);});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}));});
  const run=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const wait=async expression=>{for(let i=0;i<200;i++){if(await run(expression))return;await new Promise(r=>setTimeout(r,75));}throw Error(`Timeout: ${expression}`);};
  await send('Page.enable');
  const evidence=[];
  for (const route of ['/qa-preview','/staff-projects-preview']) {
    await send('Page.navigate',{url:origin+route});
    await wait("document.readyState==='complete' && document.querySelector('h1') && document.body.textContent.includes('preview')");
    await run('document.fonts.ready.then(()=>true)');
    for(const width of [375,768,1024,1440]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});
      await new Promise(r=>setTimeout(r,100));
      const data=await run(`(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,heading:[...document.querySelectorAll('h1,h2')].filter(e=>e.getClientRects().length).slice(0,6).map(e=>({text:e.textContent,font:getComputedStyle(e).fontFamily,size:getComputedStyle(e).fontSize,color:getComputedStyle(e).color})),nav:[...document.querySelectorAll('nav')].map(e=>({label:e.getAttribute('aria-label'),client:e.clientWidth,scroll:e.scrollWidth})),synthetic:document.body.textContent.includes('illustrative')}))()`);
      assert(data.documentWidth<=width+1,`${route} ${width}: page overflow ${data.documentWidth}`);
      assert(data.synthetic,`${route}: clearly synthetic`);
      assert(data.heading.every(h=>h.font.includes('Quicksand')),`${route}: corporate headings`);
      if(route==='/qa-preview') {
        const process=await run(`(()=>({tabs:[...document.querySelectorAll('[aria-label="Project QA views"] > button')].map(e=>e.textContent.trim()),stages:document.querySelectorAll('[data-qa-stage]').length,next:document.querySelector('[aria-label="Next required action"]')?.textContent,more:document.querySelector('[aria-label="More QA tools"]')?.options.length,overviewVisible:document.querySelector('[aria-label="QA overview"]')?.getClientRects().length>0}))()`);
        assert.deepEqual(process.tabs,['Overview','Stages & checks','Deliverable QA','Reviews & approvals']);
        assert.equal(process.stages,11); assert.equal(process.more,6);
        assert(process.next.includes('Next required action')); assert(process.overviewVisible);
        evidence.push({route,width,process});
      }
      evidence.push({route,...data});
      if(out&&[375,1440].includes(width)){const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,`${route.slice(1)}-${width}.png`),Buffer.from(shot.data,'base64'));}
    }
    if(route==='/qa-preview') {
      for(const label of ['Stages & checks','Deliverable QA','Reviews & approvals']) {
        await run(`[...document.querySelectorAll('[aria-label="Project QA views"] > button')].find(e=>e.textContent.trim()===${JSON.stringify(label)}).click()`);
        await wait(`document.querySelector('[aria-label="QA overview"]').hidden`);
        assert(await run(`document.querySelector('[aria-label="QA overview"]').getClientRects().length===0`),'Overview panels not repeated');
      }
      for(const value of ['fieldwork','evidence','issues','audit','dates']) {
        await run(`(()=>{const e=document.querySelector('[aria-label="More QA tools"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        await wait(`document.querySelector('[aria-label="More QA tools"]').value===${JSON.stringify(value)}`);
        assert(await run(`document.querySelector('[aria-label="QA overview"]').getClientRects().length===0`),'Secondary view has no repeated overview');
      }
      await run("[...document.querySelectorAll('[aria-label=\"Project QA views\"] > button')].find(e=>e.textContent.trim()==='Overview').click()");
      await wait(`!document.querySelector('[aria-label="QA overview"]').hidden`);
      await run("document.querySelector('[data-qa-stage=\"08\"]').click()");
      await wait("document.querySelector('[aria-label=\"Selected stage outcome\"]')?.textContent.includes('G3')");
      assert(await run("[...document.querySelectorAll('h2')].some(e=>e.getClientRects().length&&e.textContent.includes('BAM-C'))"),'Stage08 process opens correct checks');
      await run("[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Stages & checks').click()");
      for(const taskId of ['00.01.01','08.01','10.07']) {
        await run(`(()=>{document.querySelector('[aria-label="Close QA detail"]')?.click();const e=document.querySelector('input[placeholder="Search requirements, IDs or people"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(taskId)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await wait(`document.querySelector('[role="dialog"]')?.textContent.includes(${JSON.stringify(taskId)})`);
        const exact=await run(`(()=>{const d=document.querySelector('[role="dialog"]');return {id:${JSON.stringify(taskId)},text:d.querySelector('header').textContent,focused:document.activeElement.getAttribute('aria-label'),width:document.documentElement.scrollWidth}})()`);
        assert.equal(exact.focused,'Close QA detail','Drawer keyboard focus');
        evidence.push({route,exact});
        await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        await wait("!document.querySelector('[role=\"dialog\"]')");
      }
      await run("[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Deliverable QA').click()");
      assert(await run("!![...document.querySelectorAll('h2')].find(e=>e.textContent==='Deliverable QA workspace' && e.getClientRects().length)"),'Dedicated Deliverable QA workspace visible');
    } else {
      const navigation=await run("(()=>{const nav=document.querySelector('[aria-label=\"Project summary sections\"]');return [...nav.querySelectorAll('button')].map(e=>e.textContent)})()");
      assert(navigation.length>=3,'Staff brief section navigation retained');
      for(const label of navigation){await run(`[...document.querySelectorAll('[aria-label="Project summary sections"] button')].find(e=>e.textContent===${JSON.stringify(label)}).click()`);assert(await run('document.documentElement.scrollWidth<=innerWidth+1'),'Staff section contained');}
      assert(await run("document.querySelector('h1').textContent==='Staff projects'"),'Staff context retained');
    }
  }
  if(out)await writeFile(join(out,'workspace-browser.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('PASS actual Next synthetic QA/staff: 375/768/1024/1440px, no page overflow, Quicksand, exact Stage00/08/10 detail focus and Escape, dedicated Deliverable QA, staff section navigation. No live writes.');
} finally {if(socket)socket.close();chrome.kill();await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
