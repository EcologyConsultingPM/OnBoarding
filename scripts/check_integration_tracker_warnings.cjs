#!/usr/bin/env node
"use strict";
// CV-04: execute compiled shipped tracker save handlers, my-activities PATCH,
// calendar and signal helper. Only auth/resource gates, database/HTTP and browser
// facilities are isolated. No network, service calls, builds or source rewriting.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Module } = require("node:module");
const React = require("react");
const { transformSync } = require("next/dist/build/swc");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1), MANAGER = id(2), OTHER = id(3), P = id(10), A = id(11), S = id(12);
const secret = "private-provider-token/host/sql: fixture failure";
const settle = () => new Promise(resolve => setImmediate(resolve));
const compiled = new Map();
const targets = new Set(["components/StaffProjectTracker.js", "components/AdminProjectTracker.js", "components/StaffPortalTaskCalendar.js"]);
let checks = 0;
async function check(name, run) { await run(); checks++; console.log("PASS " + name); }
function loader({ hooks = React, auth = () => ({}), access } = {}) {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const filename = path.join(root, file), mod = new Module(filename, module);
    mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
    const original = mod.require.bind(mod);
    mod.require = spec => {
      if (spec === "react") return hooks;
      if (spec === "lucide-react") return new Proxy({ __esModule: true }, { get: (_, key) => key === "__esModule" ? true : String(key) });
      if (spec.endsWith("AuthProvider")) return { useAuth: auth };
      if (spec.endsWith("serverAuth")) return { requireSession: async () => access, serverError: () => Response.json({ error: "Fixture server failure" }, { status: 500 }) };
      if (spec.endsWith("portalVisibility")) return { requirePortalResource: async () => null };
      if (spec.startsWith(".")) {
        const target = path.resolve(path.dirname(filename), spec), relative = path.relative(root, target + ".js");
        if (relative.startsWith("components/") && !targets.has(relative)) return { __esModule: true, default: path.basename(target) };
        if (target.startsWith(root + path.sep) && fs.existsSync(target + ".js")) return load(relative);
      }
      return original(spec);
    };
    if (!compiled.has(file)) compiled.set(file, transformSync(read(file), { filename, jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } }).code);
    cache.set(file, mod.exports); mod._compile(compiled.get(file), filename); cache.set(file, mod.exports);
    return mod.exports;
  }
  return load;
}
const activity = (extra = {}) => ({ id: A, project_id: P, staff_user_id: ME, title: "Fixture activity", budget_hours: 4, status: "not_commenced", progress_percent: 0, schedule_item_id: S, acceptance_status: "accepted", assigned_by: MANAGER, is_active: true, locked: false, isMine: true, ...extra });
const project = (row = activity()) => ({ id: P, name: "Fixture project", status: "Active", isAssigned: true, health: "On Track", healthReasons: [], clientName: "Fixture client", sources: [], taskCompletion: 0, activityPosition: [{ ...row, projectId: P, staffUserId: ME, assignedTo: "Fixture staff", actualHours: 0, remainingHours: 4, progressPercent: row.progress_percent }], activitySummary: {}, entrySummary: { count: 0, all: [] }, financials: { overallBudget: 1000, chargeOutSpend: 0, chargeOutSpendComplete: true, remainingBudget: 1000, budgetHours: 10, usedHours: 0, remainingHours: 10, timesheetActuals: {}, historicalActuals: {}, unassigned: {} } });
function api(kind, failures = {}) {
  const tables = { project_activities: [activity()], project_activity_assignees: [{ id: id(20), activity_id: A, staff_user_id: ME, acceptance_status: "accepted", assigned_by: MANAGER, allocated_hours: 4 }], projects: [{ id: P, status: "active", deleted_at: null }], project_schedule_items: [{ id: S, status: "not_commenced", progress_percent: 0 }], project_activity_history: [{ id: id(30), note: "Existing history retained" }], portal_events: [] };
  const calls = [];
  const phase = call => call.table === "project_activity_history" ? "history" : call.table === "project_schedule_items" ? "schedule" : call.table === "portal_events" ? "event" : call.table === "project_activities" && call.op === "update" ? "core" : "read";
  const matches = (row, filters) => filters.every(([op, key, value]) => op === "eq" ? row[key] === value : op === "neq" ? row[key] !== value : op === "is" ? (row[key] ?? null) === value : op === "in" ? value.includes(row[key]) : true);
  const admin = { from(table) {
    assert(Object.hasOwn(tables, table), "Unexpected table " + table);
    const call = { table, op: "read", filters: [], values: null, columns: "" };
    const q = {
      select(columns) { call.columns = columns; return q; },
      eq(key, value) { call.filters.push(["eq", key, value]); return q; }, neq(key, value) { call.filters.push(["neq", key, value]); return q; },
      is(key, value) { call.filters.push(["is", key, value]); return q; }, in(key, value) { call.filters.push(["in", key, value]); return q; }, order() { return q; }, limit() { return q; },
      insert(values) { call.op = "insert"; call.values = structuredClone(values); syncFailure(); return q; }, update(values) { call.op = "update"; call.values = structuredClone(values); syncFailure(); return q; },
      single() { return Promise.resolve().then(() => execute(true)); }, maybeSingle() { return Promise.resolve().then(() => execute(true)); },
      then(resolve, reject) { return Promise.resolve().then(() => execute(false)).then(resolve, reject); },
    };
    function syncFailure() { if (failures[phase(call)] === "throw-sync") { calls.push(structuredClone(call)); throw new Error(secret); } }
    function execute(single) {
      calls.push(structuredClone(call)); const outcome = failures[phase(call)];
      if (outcome === "throw") throw new Error(secret);
      if (outcome === "error") return { data: null, error: { message: phase(call) === "core" ? "Fixture genuine save failure" : secret } };
      let rows = tables[table].filter(row => matches(row, call.filters));
      if (call.op === "insert") { rows = (Array.isArray(call.values) ? call.values : [call.values]).map(value => ({ id: id(100 + tables[table].length), ...value })); tables[table].push(...rows); }
      if (call.op === "update") rows.forEach(row => Object.assign(row, call.values));
      const projected = rows.map(row => !call.columns ? structuredClone(row) : Object.fromEntries(call.columns.split(",").map(key => key.trim()).filter(key => Object.hasOwn(row, key)).map(key => [key, structuredClone(row[key])])));
      return { data: single ? projected[0] || null : projected, error: null };
    }
    return q;
  } };
  const handler = loader({ access: { admin, isAdmin: kind === "admin", user: { id: kind === "admin" ? MANAGER : ME } } })("app/api/my-activities/route.js").PATCH;
  return { tables, calls, run(body) { return handler(new Request(`https://offline.invalid/api/my-activities?id=${A}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })); } };
}
function environment() {
  const requests = [], emitted = [], storage = [], listeners = new Map(), values = new Map(), timers = new Map(); let serial = 0;
  const add = (key, fn) => { if (!listeners.has(key)) listeners.set(key, new Set()); listeners.get(key).add(fn); };
  const store = { getItem: key => values.get(key) || null, setItem(key, value) { values.set(key, value); storage.push([key, value]); }, removeItem(key) { values.delete(key); } };
  const window = { location: new URL("https://offline.invalid/staff/project-tracker"), localStorage: store, sessionStorage: store,
    addEventListener: add, removeEventListener: (key, fn) => listeners.get(key)?.delete(fn), dispatchEvent(event) { emitted.push(event); for (const fn of [...(listeners.get(event.type) || [])]) fn(event); },
    setTimeout(fn) { timers.set(++serial, { fn, interval: false }); return serial; }, clearTimeout(key) { timers.delete(key); }, setInterval(fn) { timers.set(++serial, { fn, interval: true }); return serial; }, clearInterval(key) { timers.delete(key); }, confirm: () => true };
  const document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {}, getElementById: () => null };
  const keys = ["window", "document", "fetch", "CustomEvent", "setTimeout", "clearTimeout", "setInterval", "clearInterval"];
  const originals = Object.fromEntries(keys.map(key => [key, global[key]]));
  Object.assign(global, { window, document, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } }, setTimeout: window.setTimeout, clearTimeout: window.clearTimeout, setInterval: window.setInterval, clearInterval: window.clearInterval });
  global.fetch = (url, init = {}) => { assert(String(url).startsWith("/api/"), "Offline transport forbids external calls"); return new Promise((resolve, reject) => requests.push({ url: String(url), init, done: false, resolve(response) { assert(!this.done); this.done = true; resolve(response); }, reply(body, status = 200) { this.resolve(Response.json(body, { status })); }, fail() { assert(!this.done); this.done = true; reject(new Error("Fixture refresh unavailable")); } })); };
  return { window, requests, emitted, storage, timers, pending(url, method = "GET") { const request = requests.find(row => !row.done && row.url.startsWith(url) && (row.init.method || "GET") === method); assert(request, "Missing " + method + " " + url); return request; }, restore() { Object.entries(originals).forEach(([key, value]) => { if (value === undefined) delete global[key]; else global[key] = value; }); } };
}
function ui(file, props = {}, kind = "staff") {
  let cursor = 0, effects = [], tree, dirty = true, session = { access_token: "offline-token", user: { id: kind === "admin" ? MANAGER : ME } };
  const slots = [], changed = (old, deps) => !old || deps.some((value, index) => !Object.is(value, old[index]));
  const hooks = { ...React,
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === "function" ? initial() : initial }; return [slots[i].value, value => { slots[i].value = typeof value === "function" ? value(slots[i].value) : value; dirty = true; }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: { current: initial } }; return slots[i].value; },
    useMemo(fn, deps) { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { value: fn(), deps }; return slots[i].value; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || changed(old.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  hooks.useCallback = (fn, deps) => hooks.useMemo(() => fn, deps);
  const Component = loader({ hooks, auth: () => ({ session, isAdmin: kind === "admin" }) })(file).default;
  const expand = node => React.isValidElement(node) && typeof node.type === "function" && ["TrackerDetailTabs", "StatusPill", "Metric"].includes(node.type.name) ? node.type(node.props) : node;
  function flush() { let count = 0; do { dirty = false; cursor = 0; effects = []; tree = Component(props); effects.forEach(fn => fn()); assert(++count < 25, "Bounded render/effect reconciliation"); } while (dirty); return tree; }
  function nodes(predicate, node, found = []) { if (arguments.length === 1) node = tree; node = expand(node); if (Array.isArray(node)) node.forEach(child => nodes(predicate, child, found)); else if (React.isValidElement(node)) { if (predicate(node)) found.push(node); nodes(predicate, node.props.children, found); } return found; }
  const text = node => { node = expand(node); return Array.isArray(node) ? node.map(text).join(" ") : React.isValidElement(node) ? text(node.props.children) : typeof node === "string" || typeof node === "number" ? String(node) : ""; };
  const button = label => { const node = nodes(node => node.type === "button" && text(node).replace(/\s+/g, " ").trim() === label)[0]; assert(node, "Missing button " + label + ": " + text(tree)); return node; };
  const click = label => { const result = button(label).props.onClick(); flush(); return result; };
  flush(); return { slots, props, flush, nodes, text, button, click, get tree() { return tree; }, stop() { slots.forEach(slot => slot?.cleanup?.()); }, actor() { session = { access_token: "other-token", user: { id: OTHER } }; flush(); }, token() { session = { ...session, access_token: "rotated-token" }; flush(); } };
}
const endpoint = kind => kind === "admin" ? "/api/admin/project-tracker" : "/api/project-tracker-entries";
const readBody = (kind, row = activity()) => kind === "admin" ? { projects: [project(row)], financialReady: true } : { board: { activities: [row], entries: [], allocations: [] } };
async function mount(env, kind) {
  const client = ui(`components/${kind === "admin" ? "Admin" : "Staff"}ProjectTracker.js`, kind === "staff" ? { initialProjectId: P, initialTab: "activities", embedded: true } : {}, kind);
  if (kind === "admin") { env.pending(endpoint(kind)).reply(readBody(kind)); }
  else { env.pending(endpoint(kind)).reply({ eligibleProjects: [project()], entryProjects: [project()], entries: [], ready: true }); env.pending("/api/my-activities").reply({ activities: [activity()] }); }
  await settle(); client.flush();
  if (kind === "staff") { env.pending(endpoint(kind)).reply(readBody(kind)); await settle(); client.flush(); }
  if (kind === "admin") client.click("Work activities");
  return client;
}
function edit(client, kind) {
  if (kind === "admin") client.click("Override");
  client.nodes(node => node.type === "select" && node.props.value === "not_commenced")[0].props.onChange({ target: { value: "paused_other" } }); client.flush();
  const note = kind === "admin" ? client.nodes(node => node.type === "textarea")[0] : client.nodes(node => node.type === "input" && node.props.placeholder === "Reason required")[0];
  note.props.onChange({ target: { value: "Fixture authorised pause reason" } }); client.flush();
  client.nodes(node => node.type === "input" && node.props.type === "number")[0].props.onChange({ target: { value: "45" } }); client.flush();
}
function assertSignal(env) {
  const emitted = env.emitted.filter(event => event.type === "ec:project-sources-changed"); assert.equal(emitted.length, 1); assert.equal(emitted[0].detail.projectId, P); assert.deepEqual(Object.keys(emitted[0].detail).sort(), ["changedAt", "projectId"]);
  const writes = env.storage.filter(([key]) => key === "ec:project-sources-changed"); assert.equal(writes.length, 1); assert.deepEqual(Object.keys(JSON.parse(writes[0][1])).sort(), ["changedAt", "nonce", "projectId"]);
  assert.equal(env.requests.filter(row => row.url.startsWith("/api/staff/capacity")).length, 2, "Mounted actual calendar refreshes once");
  assert.equal(env.requests.filter(row => row.init.method === "PATCH").length, 1, "No mutation replay or extra notification/history writes");
}
function savedText(client) { return client.nodes(node => node.props.role === "status").map(client.text).join(" "); }
async function main() {
  for (const kind of ["staff", "admin"]) for (const outcome of ["error", "throw", "throw-sync", "clean"]) await check(`compiled ${kind} + real PATCH ${outcome}: confirmed record, safe feedback, one calendar/source signal, reloads never replay`, async () => {
    const env = environment(); let client, calendar;
    try {
      const toasts = []; client = await mount(env, kind); client.props.onToast = text => toasts.push(text);
      calendar = ui("components/StaffPortalTaskCalendar.js"); env.pending("/api/staff/capacity").reply({ calendarEvents: [] }); await settle(); calendar.flush();
      edit(client, kind);
      const save = kind === "admin" ? "Save status override" : "Save status";
      const handler = client.button(save).props.onClick; handler(); handler(); client.flush();
      const fixture = api(kind, outcome === "clean" ? {} : { history: outcome, schedule: outcome, event: outcome });
      const mutation = env.pending("/api/my-activities", "PATCH"); const response = await fixture.run(JSON.parse(mutation.init.body)); const payload = await response.clone().json();
      assert.equal(response.status, 200); assert.equal(payload.saved, true); assert.equal(payload.activity.id, A); assert.equal(payload.activity.progress_percent, 45);
      assert.equal(payload.history_recorded, outcome === "clean"); assert.equal(fixture.tables.project_activity_history[0].note, "Existing history retained");
      assert.equal(fixture.calls.filter(row => row.table === "project_activities" && row.op === "update").length, 1);
      mutation.resolve(response); await settle(); client.flush(); calendar.flush(); assertSignal(env);
      assert.match(savedText(client), /Work activity saved/); assert.doesNotMatch(savedText(client), /audit record saved|staff notified|delivery schedule.*refreshed|private-provider-token|host\/sql/);
      if (kind === "admin") { assert.equal(client.nodes(node => node.type === "textarea").length, 0); assert.deepEqual(toasts, ["Work activity saved."]); assert.match(client.text(client.tree), /paused other/); }
      else assert(client.slots.some(slot => Array.isArray(slot.value) && slot.value.some(row => row.id === A && row.status === "paused_other" && row.progressPercent === 45)), "Confirmed saved staff activity reconciled immediately");
      if (outcome !== "clean") { for (const phrase of [/status history could not be confirmed/, /do not repeat the activity change/, /linked schedule could not be refreshed/, /portal notification could not be confirmed/]) assert.match(savedText(client), phrase); }
      else assert.doesNotMatch(savedText(client), /could not be confirmed|Saved, but|saved, but/);
      env.pending(endpoint(kind)).fail(); await settle(); client.flush(); assert.match(savedText(client), /Work activity saved/);
      if (outcome !== "clean") assert.match(savedText(client), /status history could not be confirmed/);
      if (kind === "staff") client.click("Retry project board"); else client.token();
      env.pending(endpoint(kind)).reply(readBody(kind, fixture.tables.project_activities[0])); await settle(); client.flush();
      for (const [key, timer] of [...env.timers]) { if (timer.interval) continue; env.timers.delete(key); timer.fn(); } await settle(); client.flush();
      if (outcome !== "clean") assert.match(savedText(client), /status history could not be confirmed/);
      assertSignal(env);
    } finally { client?.stop(); calendar?.stop(); env.restore(); }
  });
  for (const kind of ["staff", "admin"]) for (const scenario of ["core-error", "core-throw", "transport-loss", "missing-record", "wrong-record", "saved-false", "actor-change"]) await check(`compiled ${kind} ${scenario}: no save claim/signal, genuine unsaved errors retain pre-save drafts`, async () => {
    const env = environment(); let client;
    try {
      client = await mount(env, kind); edit(client, kind); client.click(kind === "admin" ? "Save status override" : "Save status"); const mutation = env.pending("/api/my-activities", "PATCH");
      if (scenario.startsWith("core-")) { const fixture = api(kind, { core: scenario === "core-error" ? "error" : "throw" }); mutation.resolve(await fixture.run(JSON.parse(mutation.init.body))); assert.equal(fixture.calls.filter(row => ["project_activity_history", "portal_events", "project_schedule_items"].includes(row.table) && row.op !== "read").length, 0); }
      else if (scenario === "transport-loss") mutation.fail();
      else { if (scenario === "actor-change") client.actor(); mutation.reply(scenario === "missing-record" ? { saved: true, history_warning: secret } : { saved: scenario !== "saved-false", activity: activity({ id: scenario === "wrong-record" ? id(99) : A, status: "paused_other", progress_percent: 45 }) }); }
      await settle(); client.flush(); assert.equal(env.emitted.filter(row => row.type === "ec:project-sources-changed").length, 0); assert.doesNotMatch(savedText(client), /Work activity saved/); assert.equal(env.requests.filter(row => row.init.method === "PATCH").length, 1);
      if (scenario !== "actor-change") { const note = kind === "admin" ? client.nodes(node => node.type === "textarea")[0] : client.nodes(node => node.type === "input" && node.props.placeholder === "Reason required")[0]; assert.equal(note.props.value, "Fixture authorised pause reason"); assert.equal(client.nodes(node => node.type === "select" && node.props.value === "paused_other").length, 1); assert(client.nodes(node => node.props.role === "alert").length); }
    } finally { client?.stop(); env.restore(); }
  });
  for (const kind of ["staff", "admin"]) await check(`compiled ${kind}: history_recorded false and additive read warning use static persistent feedback`, async () => {
    const env = environment(); let client;
    try { client = await mount(env, kind); edit(client, kind); client.click(kind === "admin" ? "Save status override" : "Save status"); env.pending("/api/my-activities", "PATCH").reply({ saved: true, activity: activity({ status: "paused_other", progress_percent: 45 }), history_recorded: false, notification_read_warning: secret }); await settle(); client.flush(); assert.match(savedText(client), /status history could not be confirmed/); assert.match(savedText(client), /pending notification could not be marked read/); assert.doesNotMatch(client.text(client.tree), /private-provider-token|host\/sql/); env.pending(endpoint(kind)).reply(readBody(kind)); await settle(); client.flush(); assert.match(savedText(client), /pending notification could not be marked read/); client.actor(); assert.doesNotMatch(savedText(client), /pending notification could not be marked read/); }
    finally { client?.stop(); env.restore(); }
  });
  console.log(`Tracker warning integration: ${checks} actual compiled handler-driven groups passed; no network, browser, live API/DB or build.`);
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
