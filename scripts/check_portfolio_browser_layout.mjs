import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createRequire, Module } from "node:module";
import { fileURLToPath } from "node:url";

// Chromium checks the actual rendered component and CSS using local mock data.
// No login, network service, or live database is used.
const root = fileURLToPath(new URL("..", import.meta.url));
const component = join(root, "components/ProjectHealthReport.js");
const source = await readFile(component, "utf8");
const css = (await readFile(join(root, "app/globals.css"), "utf8")).replace(/^@import[^\n]*\n/gm, "") + "\n" + await readFile(join(root, "components/ProjectTrackerMiniOverview.module.css"), "utf8");
const require = createRequire(import.meta.url);
const React = require("react"), { renderToStaticMarkup } = require("react-dom/server"), { transformSync } = require("next/dist/build/swc"), WebSocket = require("next/dist/compiled/ws");
const projects = [
  { id: "p1", name: "Long ecological project " + "unbrokenidentifier".repeat(8), clientName: "Northern catchment client", health: "At Risk", taskCompletion: 78, teamCount: 3, trackerVisible: true, financials: { chargeOutSpend: 152500, remainingBudget: -327, estimatedProfit: 14000, remainingHours: 4 }, activitySummary: {} },
  { id: "p2", name: "River restoration", clientName: "Regional council", health: "On Track", taskCompletion: 25, teamCount: 2, trackerVisible: true, financials: { chargeOutSpend: 250, remainingBudget: 500, estimatedProfit: 100, remainingHours: 13 }, activitySummary: {} },
];
let index = 0;
const state = [projects, true, "", false, { client: "", health: "", sort: "risk_first" }];
const fakeReact = { ...React, useState(initial) { const i = index++; return [i in state ? state[i] : initial, () => {}]; }, useEffect: () => {}, useMemo: (fn) => fn(), useCallback: (fn) => fn };
const workFile = join(root, "components/ProjectTrackerMiniOverview.js");
const workMod = new Module(workFile); workMod.filename = workFile; workMod.paths = Module._nodeModulePaths(dirname(workFile));
const workRequire = workMod.require.bind(workMod);
workMod.require = (name) => name === "./ProjectTrackerMiniOverview.module.css" ? { __esModule: true, default: new Proxy({}, { get: (_target, key) => key }) } : workRequire(name);
workMod._compile(transformSync(await readFile(workFile, "utf8"), { jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } }).code, workFile);
const work = projects.map((p) => ({ id: p.id, activities: { available: true, incomplete: false, current: [{ id: `${p.id}-a`, title: "Active field survey with an extended description", status: "active" }], next: [{ id: `${p.id}-b`, title: "Prepare ecological report", status: "not_commenced" }, { id: `${p.id}-c`, title: "Client review", status: "not_commenced" }] } }));
const mod = new Module(component); mod.filename = component; mod.paths = Module._nodeModulePaths(dirname(component));
const originalRequire = mod.require.bind(mod);
mod.require = (name) => {
  if (name === "react") return fakeReact;
  if (name === "../lib/AuthProvider") return { useAuth: () => ({ session: { access_token: "fixture" } }) };
  if (name === "./ProjectTrackerExport") return { __esModule: true, default: () => React.createElement("button", { className: "apt-export" }, "Export report") };
  if (name === "./ProjectTrackerMiniOverview") return { usePortfolioWork: () => ({ projects: work, loading: false, error: "", reload() {} }), PortfolioActivityList: workMod.exports.PortfolioActivityList };
  return originalRequire(name);
};
mod._compile(transformSync(source, { jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } }).code, component);
const markup = renderToStaticMarkup(mod.exports.default({ view: "portfolio", onManageProject() {}, onOpenProjectTracker() {} }));
const buttons = ["Initiate & plan", "Project Tracker", "Portfolio tracker overview", "Health report", "Project Close-out"].map((name) => `<button role="tab" class="admin-subtab">${name}</button>`).join("");
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div class="ec-display-auto"><div class="wb-layout" style="max-width:1280px;margin:0 auto;padding:40px 32px 80px;display:flex;gap:32px;align-items:flex-start;background:#f4f4ee"><main style="flex:1;min-width:0"><div style="display:flex;flex-direction:column;gap:20px"><div class="admin-subtabs" role="tablist">${buttons}</div>${markup}</div></main></div></div></body></html>`;
const server = createServer((req, res) => { if (req.url === "/app.css") { res.setHeader("content-type", "text/css; charset=utf-8"); res.end(css); } else { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(html); } });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const temp = await mkdtemp(join(tmpdir(), "portfolio-layout-"));
const chrome = spawn(process.env.CHROME_BIN || "chromium", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${temp}`, "about:blank"], { stdio: "ignore" });
let socket;
try {
  let port;
  for (let i = 0; i < 100 && !port; i++) { try { port = Number((await readFile(join(temp, "DevToolsActivePort"), "utf8")).split("\n")[0]); } catch { await new Promise((r) => setTimeout(r, 100)); } }
  assert(port, "Chromium must start");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  let id = 0; const pending = new Map();
  socket.on("message", (payload) => { const m = JSON.parse(payload.toString()); if (!pending.has(m.id)) return; const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); socket.send(JSON.stringify({ id: n, method, params })); });
  const run = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  await send("Page.enable"); await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  for (let i = 0; i < 100; i++) { if (await run("document.readyState === 'complete' && !!document.querySelector('.phr-table')")) break; await new Promise((r) => setTimeout(r, 50)); }
  for (const [viewport, manual] of [[320, ""], [375, ""], [768, ""], [1024, ""], [1440, ""], [1440, "mobile"], [1440, "tablet"]]) {
    await send("Emulation.setDeviceMetricsOverride", { width: viewport, height: 1000, deviceScaleFactor: 1, mobile: false });
    await run(`document.querySelector('body > div').className = ${JSON.stringify(manual ? `ec-display-${manual}` : "ec-display-auto")}`);
    const size = await run(`(() => {
      const wrap = document.querySelector('.phr-table-wrap'), table = document.querySelector('.phr-table'), report = document.querySelector('.phr'), tabs = document.querySelector('.admin-subtabs');
      const cells = [...table.tBodies[0].rows[0].cells], actions = [...table.querySelectorAll('.phr-actions button')];
      const r = (el) => {const q=el.getBoundingClientRect(); return {left:q.left,right:q.right,width:q.width,height:q.height};};
      return {viewport:innerWidth, documentWidth:document.documentElement.scrollWidth, report:r(report), table:r(table), wrap:r(wrap), wrapScroll:wrap.scrollWidth, cellDisplay:getComputedStyle(cells[0]).display, before:getComputedStyle(cells[0],'::before').content, labels:cells.map(cell=>cell.dataset.label), work:cells.find(cell=>cell.dataset.label==='Current work').textContent, next:cells.find(cell=>cell.dataset.label==='Next two activities').textContent, actions:actions.map(r), tabs:[...tabs.querySelectorAll('button')].map(r), font:getComputedStyle(report).fontFamily};
    })()`);
    const label = `${viewport}px${manual ? ` ${manual}` : ""}`;
    assert.ok(size.documentWidth <= viewport + 1, `${label}: no page-level horizontal overflow: ${JSON.stringify(size)}`);
    assert.ok(size.report.left >= -1 && size.report.right <= viewport + 1, `${label}: report fits the viewport`);
    assert.ok(size.wrap.right <= size.report.right + 1, `${label}: table scroll area is contained`);
    for (const tab of size.tabs) assert.ok(tab.left >= 0 && tab.right <= viewport + 1, `${label}: project tab remains visible`);
    assert.match(size.font, /Archivo/, `${label}: uses portal body font`);
    assert.equal(size.labels.length, 11, `${label}: all existing and new columns remain`);
    assert.match(size.work, /Active field survey/); assert.match(size.next, /Prepare ecological report/); assert.match(size.next, /Client review/);
    const stacked = size.report.width <= 660;
    assert.equal(size.cellDisplay === "block", stacked, `${label}: mobile rows use a stacked layout based on container width`);
    if (stacked) {
      assert.notEqual(size.before, "none", `${label}: stacked rows have field labels`);
      for (const action of size.actions) {
        assert.ok(action.height >= 43, `${label}: row actions have usable touch targets`);
        assert.ok(action.left >= size.wrap.left - 1 && action.right <= size.wrap.right + 1, `${label}: row actions fit without sideways scrolling`);
      }
    } else if (size.table.width > size.wrap.width + 1) assert.ok(size.wrapScroll > size.wrap.width, `${label}: any table overflow is local and scrollable`);
    if (!manual && [375, 1440].includes(viewport)) { const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); await writeFile(`/tmp/ec-portfolio-${viewport}.png`, Buffer.from(shot.data, "base64")); }
  }
  console.log("Chromium portfolio PASS: 320/375/768/1024/1440px and manually constrained mobile/tablet widths, no page overflow, readable responsive rows, tabs, and touch targets.");
} finally { if (socket) socket.close(); chrome.kill(); await new Promise((resolve) => server.close(resolve)); await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
