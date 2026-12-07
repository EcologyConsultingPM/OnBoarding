import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const webpack = require('webpack'), WebSocket = require('next/dist/compiled/ws');
const temp = await mkdtemp(join(tmpdir(), 'ec-import-browser-'));
const entry = join(root, 'scripts/.ec-import-browser-fixture.js');
const source = `import React from 'react'; import {createRoot} from 'react-dom/client'; import Importer from '../components/AdminTimesheetImporter';
const headers=['Date','Employee','Client','Job#','Client job','Hours','Expenses','Kms','Vehicle','Task','Notes'];
const rawRows=[2,3,4,5].map((n)=>({rowNumber:n,values:['2026-11-0'+n,'Alex Ng','Shire','1597','Creek survey',n,'','','','Travel','notes '+n]}));
window.calls=[];window.refreshes=0;window.saved=[];window.badNextPreview=false;
window.fetch=async(_url,opts)=>{
 if(opts.body instanceof FormData)return Response.json({fileName:'fixture.csv',sheetName:'Sheet1',headers,rawRows});
 const body=JSON.parse(opts.body);window.calls.push(body);
 if(body.rows.some(r=>r.budgetAssignment!=='unassigned'||r.budgetSourceId!==null||r.budgetAllocationId!==null))return Response.json({error:'all rows must be unassigned'},{status:400});
 if(body.action==='import'){
  if(!body.selectedOnly)return Response.json({error:'strict batch required'},{status:409});
  window.saved.push(...body.rows);return Response.json({success:true,importedCount:body.rows.length,totalHours:body.rows.reduce((a,b)=>a+Number(b.hours),0),totalCharge:100,allocationsRecalculated:0},{status:201});
 }
 const bad=window.badNextPreview;window.badNextPreview=false;
 const rows=body.rows.map(r=>{
  const dup=r.sourceRow===2||window.saved.some(s=>s.sourceRow!==r.sourceRow&&s.workDate===r.workDate&&Number(s.hours)===Number(r.hours));
  const projectId=r.projectId||'p',staffUserId=r.staffUserId||'s',senior=staffUserId==='senior';
  const chargeRate=senior?300:projectId==='p2'?250:200;
  return {...r,projectId,staffUserId,staffLabel:senior?'Senior Ng':'Alex Ng',projectLabel:projectId==='p2'?'Other project':'Creek survey',activityCategory:r.activityCategory==='Travel'?'Fieldwork & Travel':r.activityCategory,hours:Number(r.hours),
   budgetAssignment:bad?'assigned':'unassigned',budgetAllocationId:bad?'stale-allocation':null,budgetSourceId:bad?'stale-source':null,chargeRate,mileageChargeRate:0,chargeRole:senior?'Senior Ecologist':'Ecologist',chargeAmount:Number(r.hours)*chargeRate,
   allocationOptions:[{id:'allocation-option',label:'Should not appear'}],categoryOptions:['Fieldwork & Travel','Desktop Assessment'],issues:dup?[{code:'duplicate_existing',message:'Matching tracker entry'}]:[],warnings:[],isImportable:!dup&&r.duplicateDecision!=='skip',isSkipped:dup||r.duplicateDecision==='skip',hasMatchingDuplicate:dup,possibleDuplicates:dup?[{id:'old',workDate:r.workDate,staffLabel:'Alex Ng',activityCategory:'Fieldwork & Travel',hours:Number(r.hours),comments:'Prior',enteredByAdmin:false}]:[],fileOverlaps:[]};
 });
 return Response.json({rows,summary:{total:rows.length,totalHours:rows.filter(r=>r.isImportable).reduce((a,b)=>a+b.hours,0)},projectOptions:[{id:'p',name:'Creek survey',projectNumbers:['1597'],categoryOptions:['Fieldwork & Travel','Desktop Assessment']},{id:'p2',name:'Other project',categoryOptions:['Fieldwork & Travel','Desktop Assessment']}],staffOptions:[{id:'s',name:'Alex Ng'},{id:'senior',name:'Senior Ng'}],reconciliation:[]});
};
createRoot(document.getElementById('root')).render(React.createElement(Importer,{session:{access_token:'fixture'},onImported:async()=>{window.refreshes++;}}));`;

await writeFile(entry, source);
await writeFile(join(temp, 'jsx-loader.cjs'), `module.exports=function(source){return require(${JSON.stringify(require.resolve('next/dist/build/swc'))}).transformSync(source,{jsc:{parser:{syntax:'ecmascript',jsx:true},transform:{react:{runtime:'automatic'}}},module:{type:'es6'}}).code;};`);
try {
  await new Promise((resolve, reject) => webpack({mode:'development',entry,output:{path:temp,filename:'bundle.js'},devtool:false,resolve:{extensions:['.js','.jsx']},module:{rules:[{test:/\.js$/,include:root,exclude:/node_modules/,use:{loader:join(temp,'jsx-loader.cjs')}}]}}, (error, stats) => {
    if (error || stats.hasErrors()) reject(error || new Error(stats.toString({all:false,errors:true}))); else resolve();
  }));
  const css = (await readFile(join(root, 'app/globals.css'), 'utf8')).replace(/^@import[^\n]*\n/gm, '');
  const server = createServer(async (req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('content-type', 'application/javascript'); res.end(await readFile(join(temp, 'bundle.js'))); }
    else if (req.url === '/app.css') { res.setHeader('content-type', 'text/css'); res.end(css); }
    else { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/bundle.js"></script>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = join(temp, 'profile');
  const chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'], {stdio:'ignore'});
  let socket;
  try {
    let port;
    for (let i=0; i<100 && !port; i++) { try { port=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]); } catch { await new Promise(r=>setTimeout(r,100)); } }
    assert(port, 'Chromium started');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find(x=>x.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
    let id=0; const pending=new Map();
    socket.on('message',data=>{const m=JSON.parse(data.toString());if(!pending.has(m.id))return;const {resolve,reject}=pending.get(m.id);pending.delete(m.id);m.error?reject(new Error(m.error.message)):resolve(m.result);});
    const send=(method,params={})=>new Promise((resolve,reject)=>{const i=++id;pending.set(i,{resolve,reject});socket.send(JSON.stringify({id:i,method,params}));});
    const run=async(expression)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
    const until=async(expr)=>{for(let i=0;i<120;i++){if(await run(expr))return;await new Promise(r=>setTimeout(r,50));}throw new Error('Timed out: '+expr);};
    const idle="document.querySelector('[aria-label=\"Bulk timesheet import\"]').getAttribute('aria-busy')==='false'";
    const assertNoAllocationUI=async()=>{
      assert.equal(await run("!!document.querySelector('#ati-budget-mode, [data-budget-mode], [aria-label*=\"Budget allocation\"]')"),false);
      assert.equal(await run("/budget allocation|no budget assignment/i.test(document.querySelector('[aria-label=\"Bulk timesheet import\"]').textContent)"),false);
    };
    await send('Page.enable');
    await send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    await until("!!document.querySelector('[aria-label=\"Upload CSV or Excel timesheet\"]')");
    await run(`(()=>{const el=document.querySelector('[aria-label="Upload CSV or Excel timesheet"]');const dt=new DataTransfer();dt.items.add(new File(['fake'],'fixture.csv',{type:'text/csv'}));el.files=dt.files;el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until("!!document.querySelector('[aria-label=\"Map uploaded columns\"]')");
    await assertNoAllocationUI();
    assert.equal(await run("document.querySelector('[aria-label=\"Map uploaded columns\"]').textContent.includes('overall budget')"),true);
    await run("[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Check file')).click()");
    await until("!!document.querySelector('[aria-label=\"Duplicate check\"]')");
    assert.equal(await run("document.querySelector('[aria-label=\"Duplicate check\"]').textContent.includes('Row #2')"),true);
    assert.deepEqual(await run("(({projectNumber,projectName,clientName,sourceTask,comments})=>({projectNumber,projectName,clientName,sourceTask,comments}))(window.calls[0].rows[0])"),{projectNumber:'1597',projectName:'Creek survey',clientName:'Shire',sourceTask:'Travel',comments:'notes 2'});
    await run("[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Continue to review')).click()");
    await until("!!document.querySelector('[aria-label=\"Hours for source row 3\"]')");
    await assertNoAllocationUI();

    // Explicit project selection applies to all rows without reviving old allocation options.
    await run(`(()=>{const el=document.querySelector('[aria-label="Project for source row 3"]');el.value='p2';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(`${idle} && window.calls.at(-1).rows.every(r=>r.projectId==='p2')`);
    assert.equal(await run("document.querySelector('[aria-label=\"Project for source row 5\"]').value"),'p2');
    await run(`(()=>{const el=document.querySelector('[aria-label="Staff for source row 4"]');el.value='senior';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(`${idle} && window.calls.at(-1).rows.find(r=>r.sourceRow===4).staffUserId==='senior'`);
    await run(`(()=>{const el=document.querySelector('[aria-label="Activity category for source row 4"]');el.value='Desktop Assessment';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(`${idle} && window.calls.at(-1).rows.find(r=>r.sourceRow===4).activityCategory==='Desktop Assessment'`);
    await run(`(()=>{const el=document.querySelector('[aria-label="Hours for source row 3"]');el.value='3.5';el.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));})()`);
    await until(`${idle} && window.calls.at(-1).rows.find(r=>r.sourceRow===3).hours==3.5`);
    await assertNoAllocationUI();

    // A server that returns allocated pointers must not get past preflight.
    await run(`window.badNextPreview=true;document.querySelector('[aria-label="Hours for source row 3"]').closest('tr').querySelector('button').click()`);
    await until(`${idle} && document.querySelector('[role="alert"]')?.textContent.includes('did not confirm unassigned')`);
    assert.equal(await run("window.calls.filter(x=>x.action==='import').length"),0);
    assert.equal(await run('window.refreshes'),0);
    await run(`document.querySelector('[aria-label="Hours for source row 3"]').closest('tr').querySelector('button').click()`);
    await until('window.refreshes===1');
    await until("!document.querySelector('[aria-label=\"Hours for source row 3\"]')");
    assert.deepEqual(await run("window.calls.filter(x=>x.action==='import').map(x=>x.rows.map(r=>r.sourceRow))"),[[3]]);
    assert.equal(await run("window.calls.filter(x=>x.action==='import')[0].rows[0].hours"),3.5);
    assert.equal(await run("window.calls.filter(x=>x.action==='import')[0].rows[0].chargeRate"),250);
    for (const n of [4,5]) await run(`document.querySelector('[aria-label="Select source row ${n}"]').click()`);
    await until("[...document.querySelectorAll('button')].some(x=>x.textContent.includes('Review completed (2 selected)')&&!x.disabled)");
    await run("[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Review completed (2 selected)')).click()");
    await until('window.refreshes===2');
    assert.deepEqual(await run("window.calls.filter(x=>x.action==='import').map(x=>x.rows.map(r=>r.sourceRow))"),[[3],[4,5]]);
    assert.equal(await run("window.calls.filter(x=>x.action==='import')[1].rows.find(r=>r.sourceRow===4).chargeRate"),300);
    assert.equal(await run("window.calls.every(c=>c.rows.every(r=>r.budgetAssignment==='unassigned'&&r.budgetSourceId===null&&r.budgetAllocationId===null))"),true);
    await assertNoAllocationUI();
    await send('Emulation.setDeviceMetricsOverride',{width:375,height:900,deviceScaleFactor:1,mobile:false});
    assert.equal(await run("!!document.querySelector('[aria-label=\"Scrollable timesheet row review\"]')"),true);
    console.log('Chromium importer PASS: no allocation controls, explicit unassigned payloads, CSV mapping, duplicate display, project/staff/category/hour edits, rates, fail-closed preflight, individual/bulk completion and mobile review.');
  } finally { if(socket)socket.close(); chrome.kill(); await new Promise(resolve=>server.close(resolve)); }
} finally { await rm(entry,{force:true}); await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100}); }
