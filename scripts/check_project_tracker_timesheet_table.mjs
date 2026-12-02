import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createRequire, Module } from "node:module";
import { fileURLToPath } from "node:url";

// Run with: node scripts/check_project_tracker_timesheet_table.mjs
// Requires Chromium (or set CHROME_BIN). No new project dependencies are needed.
const root = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { transformSync } = require("next/dist/build/swc");
const WebSocket = require("next/dist/compiled/ws");
const trackerFile = join(root, "components/AdminProjectTracker.js");
const source = await readFile(trackerFile, "utf8");
const css = (await readFile(join(root, "app/globals.css"), "utf8")).replace(/^@import[^\n]*\n/gm, "");
const longNote = "Field notes with line breaks & <literal text>.\n" + "VeryLongUnbrokenWord".repeat(35) + "\nFinal line is retained in full.";
const entries = [
  { id: "entry-long", staff_name: "Alex Example", work_date: "2026-11-30", activity_category: "Fieldwork", activity_information: longNote, hours: 7.5, status: "completed", custom_data: { km: 42 } },
  { id: "entry-short", staff_name: "Casey Short", work_date: "2026-11-29", activity_category: "Administration", activity_information: "Short note", hours: 1, status: "active", custom_data: {} },
  { id: "entry-empty", staff_name: "Jordan Empty", work_date: "2026-11-28", activity_category: "Review", activity_information: null, hours: 2, status: "need_info", custom_data: {} },
];
const project = { id: "project-1", name: "Test project", clientName: "Test client", health: "On Track", taskCompletion: 20, financials: {}, sources: [], entrySummary: { all: entries } };

// Render the actual component with a populated project and Timesheets tab selected.
// Hooks are mocked only to put this otherwise asynchronous page in a stable state.
const overrides = new Map([[0, "timesheets"], [2, [project]], [3, true], [4, project.id], [5, false]]);
const updates = new Map();
let stateIndex = 0;
const fakeReact = {
  ...React,
  useState(initial) {
    const index = stateIndex++;
    const value = overrides.has(index) ? overrides.get(index) : typeof initial === "function" ? initial() : initial;
    return [value, (next) => updates.set(index, typeof next === "function" ? next(value) : next)];
  },
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useEffect: () => {},
};
const moduleUnderTest = new Module(trackerFile);
moduleUnderTest.filename = trackerFile;
moduleUnderTest.paths = Module._nodeModulePaths(dirname(trackerFile));
const originalRequire = moduleUnderTest.require.bind(moduleUnderTest);
moduleUnderTest.require = (name) => {
  if (name === "react") return fakeReact;
  if (name === "../lib/AuthProvider") return { useAuth: () => ({ session: { access_token: "test" }, isAdmin: true }) };
  if (["./ProjectTrackerExport", "./AdminTimesheetImporter", "./ProjectRoleCostOverview", "./ProjectTrackerMiniOverview"].includes(name)) return { __esModule: true, default: () => null };
  if (name === "../lib/projectBudgetPeriods") return { budgetPeriodLabel: () => "", monthBudgetPeriod: () => ({}), serviceMonthForSource: () => "" };
  if (name === "../lib/projectSourceSignals") return { PROJECT_SOURCES_CHANGED: "project-sources-changed" };
  return originalRequire(name);
};
const compiled = transformSync(source, { jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } });
moduleUnderTest._compile(compiled.code, trackerFile);
const tree = moduleUnderTest.exports.default({});
const markup = renderToStaticMarkup(tree);

function findElements(node, predicate, results = []) {
  if (Array.isArray(node)) { node.forEach((child) => findElements(child, predicate, results)); return results; }
  if (!React.isValidElement(node)) return results;
  if (predicate(node)) results.push(node);
  findElements(node.props.children, predicate, results);
  return results;
}
const editButton = findElements(tree, (element) => element.type === "button" && element.props["aria-label"] === "Edit Alex Example's 2026-11-30 timesheet entry")[0];
assert.ok(editButton, "The real row has an accessible edit button");
editButton.props.onClick();
const editedEntry = [...updates.values()].find((update) => update?.id === "entry-long");
assert.equal(editedEntry?.activityInformation, longNote, "Opening the editor must retain the complete, unmodified description");
assert.equal(entries[0].activity_information, longNote, "Rendering and editing must not mutate the stored note");
assert.equal(findElements(tree, (element) => element.type === "button" && element.props["aria-label"]?.startsWith("Delete ")).length, entries.length, "Every row retains its delete action");
assert.equal(findElements(tree, (element) => element.type === "details").length, 2, "Empty descriptions show a placeholder rather than an empty disclosure");
// A partial import must refresh totals without showing the full loading screen,
// which would unmount the importer and discard all remaining review rows.
overrides.set(17, true);
stateIndex = 0;
const importTree = moduleUnderTest.exports.default({});
const importer = findElements(importTree, (element) => typeof element.props?.onImported === "function")[0];
assert(importer, "The importer is mounted within the timesheet tab");
const originalFetch = globalThis.fetch;
updates.clear();
try {
  globalThis.fetch = async () => Response.json({ projects: [project], financialReady: true });
  await importer.props.onImported({ importedCount: 1 });
  assert(!updates.has(5), "Refreshing after a partial completion must not toggle the parent loading screen");
  assert.equal(updates.get(2)[0].id, project.id, "The tracker data is refreshed");
  globalThis.fetch = async () => Response.json({ error: "Refresh failed" }, { status: 500 });
  await assert.rejects(() => importer.props.onImported({ importedCount: 1 }), /Refresh failed/, "Refresh failures must be reported after a saved batch");
} finally { globalThis.fetch = originalFetch; }
overrides.set(17, false);
// The portfolio tab must also be reachable when there is no selected project.
overrides.set(0, "mini-overview");
overrides.set(2, []);
overrides.set(4, "");
stateIndex = 0;
const portfolioTree = moduleUnderTest.exports.default({});
const overview = findElements(portfolioTree, (element) => typeof element.type === "function" && element.props.isAdmin === true && typeof element.props.onOpenProject === "function")[0];
assert(overview, "Mini overview renders without a selected project");
overview.props.onOpenProject("project-from-overview");
assert.equal(updates.get(4), "project-from-overview", "A project link selects that project");
assert.equal(updates.get(0), "overview", "A project link returns to its detail overview");

const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body>${markup}</body></html>`;
const server = createServer((req, res) => {
  if (req.url === "/app.css") { res.writeHead(200, { "content-type": "text/css" }); res.end(css); }
  else { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(html); }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const temp = await mkdtemp(join(tmpdir(), "tracker-table-test-"));
const chrome = spawn(process.env.CHROME_BIN || "chromium", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${temp}`, "about:blank"], { stdio: "ignore" });
let socket;
try {
  let port;
  for (let attempt = 0; attempt < 100 && !port; attempt++) {
    try { port = Number((await readFile(join(temp, "DevToolsActivePort"), "utf8")).split("\n")[0]); }
    catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  assert.ok(port, "Chromium did not start; set CHROME_BIN to a Chromium executable");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  let id = 0;
  const pending = new Map();
  socket.on("message", (payload) => {
    const message = JSON.parse(payload.toString());
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id;
    pending.set(requestId, { resolve, reject });
    socket.send(JSON.stringify({ id: requestId, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  await send("Page.enable");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate("document.readyState === 'complete' && !!document.querySelector('.apt-timesheet-table')")) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(await evaluate("!!document.querySelector('.apt-timesheet-table')"), true, "The tracker fixture loaded");

  for (const width of [1600, 1024, 375]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    const result = await evaluate(`(() => {
      const wrap = document.querySelector('.apt-timesheet-table-wrap');
      const table = wrap.querySelector('table');
      wrap.scrollLeft = 0;
      const rows = [...table.tBodies[0].rows];
      const long = rows[0].querySelector('details');
      long.open = false;
      const preview = long.querySelector('.apt-entry-description__preview');
      const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      const layouts = rows.map(row => {
        const cell = row.cells[9];
        const buttons = [...cell.querySelectorAll('button')];
        return { cell: rect(cell), buttons: buttons.map(rect), labels: buttons.map(button => button.textContent.trim()) };
      });
      return { wrapWidth: wrap.clientWidth, wrap: rect(wrap), scrollWidth: wrap.scrollWidth, tableWidth: table.getBoundingClientRect().width, cols: table.querySelectorAll('col').length,
        previewHeight: preview.clientHeight, previewScrollHeight: preview.scrollHeight, clamp: getComputedStyle(preview).webkitLineClamp,
        previewText: preview.textContent, empty: rows[2].cells[5].textContent.trim(), layouts };
    })()`);
    assert.equal(result.cols, 10, `All ten columns are defined at ${width}px`);
    assert.equal(result.previewText, longNote, "Collapsed preview retains the full source text");
    assert.equal(result.empty, "—", "An empty note has an unobtrusive placeholder");
    assert.equal(result.clamp, "2", "Description preview uses a two-line clamp");
    assert.ok(result.previewScrollHeight > result.previewHeight, `The long note is visually truncated at ${width}px`);
    if (width === 375) assert.ok(result.scrollWidth > result.wrapWidth, "Small viewports scroll the table horizontally");
    for (const { cell, buttons, labels } of result.layouts) {
      assert.deepEqual(labels, ["Edit", "Delete"]);
      assert.equal(buttons.length, 2);
      for (const button of buttons) {
        assert.ok(button.left >= cell.left - 1 && button.right <= cell.right + 1 && button.width > 0 && button.height > 0, `Action remains inside its cell at ${width}px`);
        assert.ok(button.left >= result.wrap.left - 1 && button.right <= result.wrap.right + 1, `Pinned action remains visible at ${width}px`);
      }
      const [first, second] = buttons;
      assert.ok(first.right <= second.left + 1 || second.right <= first.left + 1 || first.bottom <= second.top + 1 || second.bottom <= first.top + 1, `Action buttons do not overlap at ${width}px`);
    }
  }
  const press = async (key, code, keyCode) => {
    const text = key === "Enter" ? "\r" : key === " " ? " " : "";
    await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, text, unmodifiedText: text, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  };
  await evaluate("document.querySelector('.apt-timesheet-table tbody input[type=checkbox]').focus()");
  await press("Tab", "Tab", 9);
  assert.equal(await evaluate("document.activeElement.tagName"), "SUMMARY", "Tab reaches the disclosure from its row checkbox");
  const documentNode = await send("DOM.getDocument");
  const summaryNode = await send("DOM.querySelector", { nodeId: documentNode.root.nodeId, selector: ".apt-entry-description summary" });
  const disclosureState = async () => {
    const { nodes } = await send("Accessibility.getPartialAXTree", { nodeId: summaryNode.nodeId, fetchRelatives: false });
    return nodes[0].properties.find((property) => property.name === "expanded")?.value.value;
  };
  assert.equal(await disclosureState(), false, "Assistive technology receives the collapsed state");
  await press("Enter", "Enter", 13);
  const expanded = await evaluate(`(() => { const d = document.querySelector('.apt-entry-description'); const full = d.querySelector('.apt-entry-description__full'); return { open: d.open, full: full.textContent, fullVisible: getComputedStyle(full).display !== 'none', preview: getComputedStyle(d.querySelector('.apt-entry-description__preview')).display, label: getComputedStyle(d.querySelector('.apt-entry-description__less')).display }; })()`);
  assert.equal(expanded.open, true, "Enter expands a description");
  assert.equal(await disclosureState(), true, "Assistive technology receives the expanded state");
  assert.equal(expanded.full, longNote, "The expanded note preserves every character and newline");
  assert.equal(expanded.fullVisible, true);
  assert.equal(expanded.preview, "none");
  assert.notEqual(expanded.label, "none");
  await press(" ", "Space", 32);
  assert.equal(await evaluate("document.querySelector('.apt-entry-description').open"), false, "Space collapses the description again");
  await press("Tab", "Tab", 9);
  assert.match(await evaluate("document.activeElement.getAttribute('aria-label')"), /^Edit Alex Example/, "Tab reaches the row's edit action");
  await press("Tab", "Tab", 9);
  assert.match(await evaluate("document.activeElement.getAttribute('aria-label')"), /^Delete Alex Example/, "Tab reaches the row's delete action");
  const visibleAction = await evaluate(`(() => { const wrap = document.querySelector('.apt-timesheet-table-wrap').getBoundingClientRect(); const action = document.activeElement.getBoundingClientRect(); return { wrapLeft: wrap.left, wrapRight: wrap.right, actionLeft: action.left, actionRight: action.right }; })()`);
  assert.ok(visibleAction.actionLeft >= visibleAction.wrapLeft - 1 && visibleAction.actionRight <= visibleAction.wrapRight + 1, `Keyboard focus scrolls the action into the mobile table viewport: ${JSON.stringify(visibleAction)}`);
  await evaluate("document.querySelector('.apt-entry-description summary').click()");
  assert.equal(await evaluate("document.querySelector('.apt-entry-description').open"), true, "Click expands the description");
  assert.equal(await evaluate("document.querySelectorAll('.apt-entry-description')[1].open"), false, "Expanding one note does not expand other rows");
  console.log("Project tracker timesheet table passed: responsive action layout, retained descriptions, click and keyboard disclosure, and full-note editing.");
} finally {
  if (socket) socket.close();
  chrome.kill();
  await new Promise((resolve) => server.close(resolve));
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
