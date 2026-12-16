#!/usr/bin/env node
"use strict";
// Real staff route/domain/components; only auth/database/browser transport and
// unrelated export side effects are isolated. Never call live services or write data.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { Module } = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { transformSync } = require("next/dist/build/swc");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const strip = source => source.replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = id(30), ME = id(100), OTHER = id(101), NOW = "2026-12-11T00:00:00Z";
let groups = 0;
const pass = name => { groups++; console.log(`PASS ${groups}: ${name}`); };
const settle = () => new Promise(resolve => setImmediate(resolve));
function find(tree, predicate, result = []) {
  if (Array.isArray(tree)) { tree.forEach(node => find(node, predicate, result)); return result; }
  if (!React.isValidElement(tree)) return result;
  if (predicate(tree)) result.push(tree);
  find(tree.props.children, predicate, result); return result;
}
function loader(hooks = React, getAuth = () => ({})) {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const filename = path.join(root, file), mod = new Module(filename, module);
    mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
    const original = mod.require.bind(mod);
    mod.require = spec => {
      if (spec === "react") return hooks;
      if (spec === "next/link") return { __esModule: true, default: props => React.createElement("a", props) };
      if (spec.endsWith("AuthProvider")) return { useAuth: getAuth };
      if (spec.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_, key) => spec.includes("ProjectHealthReport") && key === "root" ? "staff-portfolio" : String(key) }) };
      if (spec.endsWith("ProjectTrackerExport")) return { __esModule: true, default: () => null };
      if (spec.endsWith("staffProjectNavigation")) return load("lib/staffProjectNavigation.js");
      if (spec.endsWith("projectSourceSignals")) return load("lib/projectSourceSignals.js");
      if (spec.endsWith("ProjectTrackerMiniOverview")) return load("components/ProjectTrackerMiniOverview.js");
      if (spec.endsWith("WorkspaceNav")) return load("components/WorkspaceNav.js");
      return original(spec);
    };
    const code = transformSync(read(file), { filename, jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } }).code;
    mod._compile(code, filename); cache.set(file, mod.exports); return mod.exports;
  }
  return load;
}
function environment(href) {
  const listeners = new Map(), docListeners = new Map(), timers = new Map(), storage = new Map(); let timerId = 0;
  const add = (map, key, fn) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(fn); };
  const remove = (map, key, fn) => map.get(key)?.delete(fn);
  const window = { location: new URL(href), localStorage: { getItem: key => storage.get(key) || null }, history: { state: {}, replaceState(state, _, destination) { this.state = state; window.location = new URL(destination, window.location.origin); } }, addEventListener: (key, fn) => add(listeners, key, fn), removeEventListener: (key, fn) => remove(listeners, key, fn) };
  const document = { visibilityState: "visible", addEventListener: (key, fn) => add(docListeners, key, fn), removeEventListener: (key, fn) => remove(docListeners, key, fn) };
  return { window, document, storage, listeners, docListeners, timers, interval(fn) { timers.set(++timerId, fn); return timerId; }, clearInterval(id) { timers.delete(id); }, emit(key, event = {}) { for (const fn of listeners.get(key) || []) fn(event); }, emitDocument(key) { for (const fn of docListeners.get(key) || []) fn(); } };
}
function harness(file, props, href) {
  const env = environment(href), saved = { window: global.window, document: global.document, fetch: global.fetch, setInterval: global.setInterval, clearInterval: global.clearInterval };
  global.window = env.window; global.document = env.document; global.setInterval = fn => env.interval(fn); global.clearInterval = id => env.clearInterval(id);
  const slots = [], requests = []; let cursor = 0, pending = [], dirty = true, tree, auth = { session: { access_token: "offline-token", user: { id: ME } } };
  const hooks = { ...React,
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === "function" ? initial() : initial }; return [slots[i].value, next => { const value = typeof next === "function" ? next(slots[i].value) : next; if (!Object.is(value, slots[i].value)) { slots[i].value = value; dirty = true; } }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: { current: initial } }; return slots[i].value; },
    useMemo(fn, deps) { const i = cursor++; if (!slots[i] || deps.some((value, index) => !Object.is(value, slots[i].deps[index]))) slots[i] = { value: fn(), deps }; return slots[i].value; },
    useCallback(fn, deps) { return this.useMemo(() => fn, deps); },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((value, index) => !Object.is(value, old.deps[index]))) pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  // Destructured useCallback does not carry a receiver.
  hooks.useCallback = (fn, deps) => hooks.useMemo(() => fn, deps);
  global.fetch = (url, init = {}) => {
    assert.ok(url.startsWith("/api/"), "Only fixture relative endpoints allowed"); assert.ok(!init.method || init.method === "GET", "UI remains read-only");
    return new Promise((resolve, reject) => requests.push({ url, init, respond(body, status = 200) { resolve(Response.json(body, { status })); }, fail: reject }));
  };
  const load = loader(hooks, () => auth), Component = load(file).default;
  const render = () => { cursor = 0; dirty = false; pending = []; tree = Component(props); const effects = pending; pending = []; effects.forEach(run => run()); return tree; };
  const flush = () => { let rounds = 0; do { render(); assert.ok(++rounds < 20, "Effects settle without a render loop"); } while (dirty); return tree; };
  const stop = () => { slots.forEach(slot => slot?.cleanup?.()); Object.entries(saved).forEach(([key, value]) => { if (value === undefined) delete global[key]; else global[key] = value; }); };
  flush(); return { env, requests, flush, render, stop, auth(next) { auth = next; }, get tree() { return tree; }, html() { return renderToStaticMarkup(tree); } };
}
function database() {
  const tables = { projects: Array.from({ length: 30 }, (_, n) => ({ id: id(n + 1), name: `Project ${String(n + 1).padStart(2, "0")}`, status: "active", deleted_at: null })), project_activities: [
    { id: id(200), project_id: P, title: "Unlocked assigned work", staff_user_id: ME, acceptance_status: "accepted", locked: false, is_active: true },
    { id: id(201), project_id: P, title: "Locked assigned work", staff_user_id: ME, acceptance_status: "actioned", locked: true, is_active: true },
    { id: id(202), project_id: P, title: "Pending work", staff_user_id: ME, acceptance_status: "pending", locked: false, is_active: true },
    { id: id(203), project_id: P, title: "Removed work", staff_user_id: ME, acceptance_status: "accepted", locked: false, is_active: true },
    { id: id(204), project_id: P, title: "Colleague work", staff_user_id: OTHER, acceptance_status: "accepted", locked: false, is_active: true },
  ], project_activity_assignees: [{ id: id(300), activity_id: id(203), staff_user_id: ME, acceptance_status: "removed", removed_at: NOW }], project_allocations: [], project_schedule_items: [] };
  const calls = [];
  return { tables, calls, from(table) {
    let columns = "", options = {}, span = null, max = null; const filters = [];
    const q = { select(value, opts) { columns = value; options = opts || {}; return q; }, eq(key, value) { filters.push(row => row[key] === value); return q; }, is(key, value) { filters.push(row => (row[key] ?? null) === value); return q; }, in(key, values) { filters.push(row => values.includes(row[key])); return q; }, ilike() { return q; }, order() { return q; }, limit(value) { max = value; return q; }, range(a, b) { span = [a, b]; return q; }, insert() { throw Error("Offline test forbids writes"); }, update() { throw Error("Offline test forbids writes"); }, delete() { throw Error("Offline test forbids writes"); }, then(resolve, reject) { calls.push({ table, columns, span, max }); let rows = (tables[table] || []).filter(row => filters.every(fn => fn(row))); const count = options.count ? rows.length : null; if (span) rows = rows.slice(span[0], span[1] + 1); if (max !== null) rows = rows.slice(0, max); rows = rows.map(row => Object.fromEntries(columns.split(",").map(key => [key, row[key]]))); return Promise.resolve({ data: rows, count, error: null }).then(resolve, reject); } }; return q;
  }, auth: { admin: { listUsers: async () => ({ data: { users: [{ id: ME, email: "fixture@ecologyconsulting.au", user_metadata: { full_name: "Fixture staff" } }, { id: OTHER, email: "other@ecologyconsulting.au", user_metadata: { full_name: "Colleague" } }] }, error: null }) } } };
}
async function routeChecks() {
  const engine = await import(new URL("../lib/qa/engine.mjs", `file://${__filename}`));
  const directory = vm.createContext({ ...engine, Date, Response, structuredClone }); vm.runInContext(strip(read("lib/qa/server.js")), directory);
  const db = database(), before = structuredClone(db.tables);
  let denied = false;
  const ctx = vm.createContext({ ...engine, qaDirectory: directory.qaDirectory, Response, Request, URL, Date, Map, Set, requireSession: async () => ({ user: { id: ME, email: "fixture@ecologyconsulting.au" }, admin: db }), visibilityForUser: async () => ({ "staff.projects": !denied, "staff.projects.activities": true, "staff.projects.tracker": false, "staff.qa": false }) });
  vm.runInContext(strip(read("lib/staffProjectOverviewServer.js")) + "\n" + strip(read("app/api/staff/project-overview/route.js")), ctx);
  const get = query => ctx.GET(new Request(`https://fixture.invalid/api/staff/project-overview${query}`, { headers: { authorization: "Bearer offline-token" } }));
  const first = await get("?offset=0&limit=25"), list = await first.json(); assert.equal(first.status, 200); assert.ok(!list.projects.some(p => p.id === P));
  const response = await get(`?projectId=${P}`), body = await response.json(); assert.equal(response.status, 200); assert.equal(body.project.id, P); assert.equal(body.canEdit, false); assert.equal(response.headers.get("Vary"), "Authorization"); assert.match(response.headers.get("Cache-Control"), /private, no-store/);
  const [unlocked, locked, pending, removed, colleague] = body.project.activities;
  assert.deepEqual([unlocked.canUpdate, unlocked.canViewOwnWork, unlocked.locked], [true, true, false]);
  assert.deepEqual([locked.canUpdate, locked.canViewOwnWork, locked.locked], [false, true, true]);
  for (const row of [pending, removed, colleague]) assert.equal(row.canUpdate, false);
  for (const row of [pending, removed, colleague]) assert.equal(row.canViewOwnWork, false);
  const overview = loader()("components/StaffProjectOverview.js");
  const html = renderToStaticMarkup(React.createElement(overview.ProjectActivities, { project: body.project, readOnly: false, visibility: { tracker: true } }));
  assert.equal((html.match(/Open my work/g) || []).length, 1); assert.equal((html.match(/View my locked work/g) || []).length, 1); assert.match(html, /Locked for project-lead review/); assert.match(html, /Awaiting acceptance/);
  denied = true; assert.equal((await get(`?projectId=${P}`)).status, 403); denied = false;
  db.tables.projects.at(-1).status = "inactive"; assert.equal((await get(`?projectId=${P}`)).status, 404); db.tables.projects.at(-1).status = "active";
  assert.deepEqual(db.tables, before); assert.ok(db.calls.every(call => call.span || call.max !== null));
  pass("real GET + domain: independent page-two detail, locks/readiness, accepted/pending/removed/unrelated staff, resource denial, revoked project, privacy and zero writes");
}
async function main() {
  await routeChecks();
  const load = loader(), nav = load("lib/staffProjectNavigation.js"), overview = load("components/StaffProjectOverview.js");
  const parent = nav.staffProjectReturnHref({ projectId: P, tab: "activities", search: "Project", offset: 25 });
  assert.match(parent, /offset=25/); assert.equal(nav.allowlistedStaffProjectReturn(parent), parent);
  for (const hostile of ["https://evil.invalid/staff/projects?projectId=" + P, "//evil.invalid/staff/projects?projectId=" + P, "/staff/projects/../qa?projectId=" + P, "/staff/projects?projectId=" + P + "&tab=unknown", "/staff/projects?projectId=" + P + "&offset=26", "/staff/projects?projectId=" + P + "&next=https://evil.invalid", "/staff/projects?projectId=" + P + "&projectId=" + P, "/staff/projects?projectId=" + P + "#secret", "/staff/projects?projectId=not-a-uuid"]) assert.equal(nav.allowlistedStaffProjectReturn(hostile), null, hostile);
  pass("safe navigation domain: only canonical relative staff briefs, bounded single context and UUIDs; malicious redirect markers rejected");
  for (const status of ["approved", "closed", "na_approved"]) {
    const qa = { state: "configured", gates: [{ id: "G0", label: "Establishment", status, current: false }] };
    const html = renderToStaticMarkup(React.createElement(overview.ProjectQA, { project: { qa }, readOnly: false }));
    assert.match(html, /badge earth/); assert.match(html, /Historical approval — not current/); assert.doesNotMatch(html, /badge green/);
    qa.gates[0].current = true;
    assert.match(renderToStaticMarkup(React.createElement(overview.ProjectQA, { project: { qa }, readOnly: false })), /badge green.*Current approval/);
  }
  assert.match(renderToStaticMarkup(React.createElement(overview.ProjectQA, { project: { qa: { state: "configured", gates: [{ id: "G0", status: "not_started", current: false }] } } })), /Not started/);
  pass("real QA summary renderer: explicit earth historical approval versus green current approval and ordinary unapproved status");
  const workHref = nav.staffProjectWorkHref("/staff/project-tracker", P, parent);
  assert.equal(nav.staffProjectParentFromLocation(`https://fixture.invalid${nav.staffProjectWorkHref("/staff/qa", P, parent)}`), parent);
  let ui = harness("components/WorkspaceNav.js", { audience: "staff" }, `https://fixture.invalid${workHref}`);
  try {
    ui.env.storage.set("ec-staff-portal-location", "staffhome"); ui.env.emit("popstate"); ui.flush();
    const links = find(ui.tree, node => node.props.className === "workspace-nav__button" || node.props.className === "workspace-nav__home");
    assert.equal(links[0].props.href, parent); assert.equal(links[1].props.href, "/?portal=staff&workspace=staffhome"); assert.match(ui.html(), /Back to project brief/);
    ui.env.window.localStorage.getItem = () => { throw Error("Storage unavailable"); }; ui.env.emit("popstate"); ui.flush();
    assert.equal(find(ui.tree, node => node.props.className === "workspace-nav__button")[0].props.href, parent, "Explicit brief return survives storage denial");
  } finally { ui.stop(); }
  ui = harness("components/WorkspaceNav.js", { audience: "admin" }, `https://fixture.invalid${workHref}`);
  try { assert.equal(find(ui.tree, node => node.props.className === "workspace-nav__button")[0].props.href, "/?portal=admin"); } finally { ui.stop(); }
  ui = harness("components/WorkspaceNav.js", { audience: "staff" }, `https://fixture.invalid/staff/qa?returnTo=${encodeURIComponent("https://evil.invalid")}`);
  try { assert.equal(find(ui.tree, node => node.props.className === "workspace-nav__button")[0].props.href, "/?portal=staff"); assert.doesNotMatch(ui.html(), /evil/); } finally { ui.stop(); }
  pass("real shared navigation effects: explicit Back to brief, separate resumptive Staff portal, unchanged Admin fallback and rejected external return");
  ui = harness("components/StaffProjectOverview.js", {}, `https://fixture.invalid${parent}`);
  try {
    assert.ok(ui.requests.some(r => r.url.includes("offset=25") && r.url.includes("search=Project")));
    assert.ok(ui.requests.some(r => r.url.endsWith(`projectId=${P}`)));
    const directory = ui.requests.find(r => r.url.includes("offset=")), detail = ui.requests.find(r => r.url.includes("projectId="));
    directory.respond({ projects: [{ id: id(1), name: "Other directory project" }], pagination: { total: 30, hasMore: false }, visibility: { activities: true, tracker: true, qa: true } });
    detail.respond({ project: { id: P, name: "Retained page-two brief", activities: [{ id: id(200), title: "Own work", canUpdate: true }], qa: { state: "not_configured" } }, visibility: { activities: true, tracker: true, qa: true } });
    await settle(); ui.flush();
    assert.match(ui.html(), /Retained page-two brief/); assert.equal(find(ui.tree, node => node.props["aria-selected"] === true)[0].props.id, "project-tab-activities");
    const panel = find(ui.tree, node => node.props.id === "project-summary-panel")[0]; assert.equal(panel.props.children.props.returnHref, parent);
    assert.equal(new URL(ui.env.window.location.href).searchParams.get("offset"), "25");
    assert.equal(find(ui.tree, node => node.type?.name === "WorkspaceNav").length, 1); assert.equal(find(ui.tree, node => node.type?.name === "WorkspaceNav")[0].props.showBack, false);
    const tokenRotationRequests = ui.requests.length; ui.auth({ session: { access_token: "rotated-token", user: { id: ME } } }); ui.flush(); assert.match(ui.html(), /Retained page-two brief/); assert.equal(ui.requests.length, tokenRotationRequests);
    ui.auth({ session: { access_token: "other-token", user: { id: OTHER } } }); ui.flush(); assert.doesNotMatch(ui.html(), /Retained page-two brief/);
  } finally { ui.stop(); }
  pass("real brief state/effects: page/search/tab/project restored independently of returned directory, compact single nav, same-user rotation retained and identity switch clears data");
  ui = harness("components/StaffProjectOverview.js", {}, `https://fixture.invalid${parent}`);
  try {
    ui.requests.find(r => r.url.includes("offset=")).respond({ projects: [{ id: id(1), name: "Other directory project" }], pagination: { total: 1, hasMore: false }, visibility: { activities: true, tracker: true, qa: true } });
    ui.requests.find(r => r.url.includes("projectId=")).respond({ error: "Project not found." }, 404);
    await settle(); ui.flush(); assert.match(ui.html(), /Project not found/); assert.doesNotMatch(ui.html(), /Read-only overview/);
    assert.equal(new URL(ui.env.window.location.href).searchParams.get("projectId"), P);
    assert.equal(ui.requests.filter(r => r.url.includes("projectId=")).length, 1, "Removed return target never triggers an alternative detail read");
    const genericWork = find(ui.tree, node => node.type === "a" && node.props.className === "secondaryButton")[0];
    assert.ok(genericWork.props.href.includes("returnTo=")); assert.equal(new URL(genericWork.props.href, "https://fixture.invalid").searchParams.has("projectId"), false, "Generic personal-work action does not suggest assignment to the unrelated brief");
  } finally { ui.stop(); }
  pass("real brief removed-project return: explicit 404, no alternative project substitution and generic personal-work link carries context without granting assignment");
  const financial = balance => ({ projects: [{ id: P, name: "Portfolio fixture", clientName: "Client", health: "On Track", teamCount: 1, trackerVisible: true, taskCompletion: 40, financials: { overallBudget: 200, chargeOutSpend: 200 - balance, remainingBudget: balance, estimatedProfit: balance, remainingHours: balance / 10, utilisationPercent: 50 }, activitySummary: {} }], financialReady: true });
  const activities = title => ({ projects: [{ id: P, activities: { available: true, current: [{ id: id(200), title, status: "active" }], next: [] } }] });
  ui = harness("components/ProjectHealthReport.js", { view: "portfolio" }, "https://fixture.invalid/?portal=admin&workspace=adminprojects&projectView=portfolio");
  try {
    const respondPair = async (start, balance, title, failFinancial = false, failWork = false) => {
      const pair = ui.requests.slice(start); assert.equal(pair.length, 2);
      const finance = pair.find(r => !r.url.includes("mini-overview")), work = pair.find(r => r.url.includes("mini-overview"));
      finance.respond(failFinancial ? { error: "Offline financial error" } : financial(balance), failFinancial ? 503 : 200);
      work.respond(failWork ? { error: "Offline activity error" } : activities(title), failWork ? 503 : 200);
      await settle(); ui.flush();
    };
    await respondPair(0, 100, "Old activity"); assert.match(ui.html(), /Old activity/); assert.match(ui.html(), /Financials loaded/); assert.match(ui.html(), /Activities loaded/);
    const clickRefresh = () => find(ui.tree, node => node.type === "button" && node.props.children === "Refresh portfolio")[0].props.onClick();
    let start = ui.requests.length; clickRefresh(); ui.flush(); await respondPair(start, 50, "New activity"); assert.match(ui.html(), /New activity/); assert.doesNotMatch(ui.html(), /Old activity/);
    assert.equal(find(ui.tree, node => node.type === "td" && node.props["data-label"] === "Remaining budget")[0].props.children, "$50");
    start = ui.requests.length; clickRefresh(); ui.flush(); await respondPair(start, 20, "Newest activity", true); assert.match(ui.html(), /Newest activity/); assert.match(ui.html(), /Financial refresh failed/); assert.match(ui.html(), /previous figures retained, not current/); assert.equal(find(ui.tree, node => node.type === "td" && node.props["data-label"] === "Remaining budget")[0].props.children, "$50");
    start = ui.requests.length; clickRefresh(); ui.flush(); await respondPair(start, 0, "Ignored", false, true); assert.match(ui.html(), /Project activities are unavailable/); assert.equal(find(ui.tree, node => node.type === "td" && node.props["data-label"] === "Remaining budget")[0].props.children, "$0");
    start = ui.requests.length; ui.env.emit("ec:project-sources-changed"); ui.flush(); await respondPair(start, -50, "Signal refreshed activity"); assert.equal(find(ui.tree, node => node.type === "td" && node.props["data-label"] === "Remaining budget")[0].props.children, "-$50");
    start = ui.requests.length; ui.env.emit("focus"); ui.env.emit("ec:project-sources-changed"); ui.flush(); assert.equal(ui.requests.length, start, "Rapid source/focus burst is bounded");
    ui.env.document.visibilityState = "hidden"; ui.env.emit("focus"); ui.env.emitDocument("visibilitychange"); ui.flush(); assert.equal(ui.requests.length, start, "Hidden reports do not refresh");
    ui.auth({ session: { access_token: "other-token", user: { id: OTHER } } }); ui.render(); assert.doesNotMatch(ui.html(), /Portfolio fixture/); ui.flush();
    assert.ok(ui.requests.slice(-2).every(r => r.init.headers.Authorization === "Bearer other-token"));
    assert.ok(ui.requests.every(r => r.init.cache === "no-store" && r.init.signal));
  } finally { ui.stop(); }
  assert.ok([...ui.env.listeners.values()].every(set => set.size === 0)); assert.equal(ui.env.timers.size, 0);
  pass("real financial report + actual portfolio hook: both endpoints/manual/source refresh, both displays, independent failure recovery, zero/negative semantics, no live claim, bounded/hidden refresh, actor guard and subscription cleanup");
  ui = harness("components/ProjectHealthReport.js", { view: "portfolio" }, "https://fixture.invalid/");
  try {
    const stale = ui.requests.slice();
    ui.auth({ session: { access_token: "new-actor-token", user: { id: OTHER } } }); ui.flush();
    assert.ok(stale.every(request => request.init.signal.aborted));
    stale.find(r => !r.url.includes("mini-overview")).respond(financial(999));
    stale.find(r => r.url.includes("mini-overview")).respond(activities("Stale actor activity"));
    await settle(); ui.flush(); assert.doesNotMatch(ui.html(), /Stale actor activity|Portfolio fixture/);
    ui.requests.slice(2).find(r => !r.url.includes("mini-overview")).respond(financial(50));
    ui.requests.slice(2).find(r => r.url.includes("mini-overview")).respond(activities("Authorised activity"));
    await settle(); ui.flush(); assert.match(ui.html(), /Authorised activity/);
    find(ui.tree, node => node.type === "button" && node.props.children === "Refresh portfolio")[0].props.onClick(); ui.flush();
    ui.requests.slice(4).find(r => !r.url.includes("mini-overview")).respond({ error: "Portfolio permission removed" }, 403);
    ui.requests.slice(4).find(r => r.url.includes("mini-overview")).respond({ error: "Access removed" }, 403);
    await settle(); ui.flush(); assert.doesNotMatch(ui.html(), /Portfolio fixture|\$50|Authorised activity/); assert.match(ui.html(), /Portfolio permission removed/);
  } finally { ui.stop(); }
  pass("real portfolio race/security: aborted old-actor financial and activity responses ignored; 403 clears previously authorised figures and work");
  const css = read("components/StaffProjectOverview.module.css"); postcss.parse(css); postcss.parse(read("components/ProjectHealthReport.module.css"));
  const fontSizes = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map(match => Number(match[1]));
  assert(fontSizes.length > 0 && fontSizes.every(size => size >= 14), "Staff projects CSS must use a minimum 14px font size.");
  assert.doesNotMatch(css, /linear-gradient/); assert.match(css, /--muted: #4d6056/); assert.match(css, /ECQuicksand/); assert.doesNotMatch(read("app/staff/projects/page.js"), /WorkspaceNav/);
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  const lum = hex => rgb(hex).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
  for (const [ink, surface] of [["#4d6056", "#f4f6f2"], ["#263f39", "#ffffff"], ["#1a4e43", "#ffffff"], ["#704a22", "#ffffff"], ["#8f622c", "#f5ecdf"]]) { const a = lum(ink), b = lum(surface); assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5, `${ink} on ${surface}`); }
  pass("scoped enterprise design: 14px minimum, Quicksand, solid surfaces, darker read-only/nav/lock text contrast >=4.5 and no duplicate page navigation");
  console.log(`Staff integration PASS: ${groups} real route/domain/component groups. External transport fully isolated; no browser, live services, writes, migrations or build.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
