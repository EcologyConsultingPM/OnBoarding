#!/usr/bin/env node
"use strict";
// CV-04: execute the compiled shipped handlers/components and real hours/signal
// helpers. Only auth/resource gates, directory, database, transport and browser
// facilities are isolated. No layer-under-test mocks, live services or builds.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Module } = require("node:module");
const React = require("react");
const { transformSync } = require("next/dist/build/swc");
const parser = require("@babel/parser");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1), OTHER = id(2), MANAGER = id(3), P = id(10), A = id(11), S = id(12), T = id(13);
const secret = "private-provider-token/host/sql: fixture failure";
const settle = () => new Promise(resolve => setImmediate(resolve));
const remoteFile = "app/api/remote-tasks/route.js", activityFile = "app/api/my-activities/route.js";
const compiled = new Map();
let checks = 0;
async function check(name, run) { await run(); checks++; console.log("PASS " + name); }
function loader({ hooks = React, auth = () => ({}), access, resource = () => null, directory = [{ id: ME, name: "Fixture staff" }], resourceCalls = [] } = {}) {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const filename = path.join(root, file), mod = new Module(filename, module);
    mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
    const original = mod.require.bind(mod);
    mod.require = spec => {
      if (spec === "react") return hooks;
      if (spec === "next/navigation") return { useRouter: () => ({ push() {} }) };
      if (spec.endsWith("AuthProvider")) return { useAuth: auth };
      if (spec.endsWith("serverAuth")) return { requireSession: async () => access, serverError: () => Response.json({ error: "Fixture server error" }, { status: 500 }) };
      if (spec.endsWith("portalVisibility")) return { requirePortalResource: async (actor, key) => { resourceCalls.push(key); return resource(actor, key); } };
      if (spec.endsWith("staffDirectory")) return { listDirectoryUsers: async () => directory };
      if (spec.startsWith(".")) {
        const target = path.resolve(path.dirname(filename), spec);
        if (target.startsWith(root + path.sep) && fs.existsSync(target + ".js")) return load(path.relative(root, target + ".js"));
      }
      return original(spec);
    };
    if (!compiled.has(file)) compiled.set(file, transformSync(read(file), { filename, jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } }).code);
    cache.set(file, mod.exports); mod._compile(compiled.get(file), filename); cache.set(file, mod.exports);
    return mod.exports;
  }
  return load;
}
const task = (extra = {}) => ({ id: T, assigned_to: ME, created_by: MANAGER, project: "Free text project, never a UUID", task: "Fixture brief", status: "awaiting_acceptance", due_date: "2026-12-12", ...extra });
const activity = (extra = {}) => ({ id: A, project_id: P, staff_user_id: ME, title: "Fixture activity", budget_hours: 4, budget_hours_tbc: false, status: "not_commenced", progress_percent: 0, schedule_item_id: S, acceptance_status: "awaiting_response", assigned_by: MANAGER, is_active: true, locked: false, ...extra });
const assignment = (extra = {}) => ({ id: id(20), activity_id: A, staff_user_id: ME, allocated_hours: 2, allocated_hours_tbc: false, acceptance_status: "awaiting_response", assigned_by: MANAGER, ...extra });
function database({ failures = {}, existingTask = task(), existingActivity = activity(), assignments = [assignment()], legacy = false, projectActive = true } = {}) {
  const tables = { remote_tasks: existingTask ? [structuredClone(existingTask)] : [], project_activities: [structuredClone(existingActivity)], project_activity_assignees: structuredClone(assignments), projects: [{ id: P, status: projectActive ? "active" : "archived", deleted_at: null }], project_schedule_items: [{ id: S, status: "not_commenced", progress_percent: 0 }], portal_events: [{ id: id(30), recipient_id: ME, source_table: "remote_tasks", source_id: T, read_at: null }, { id: id(31), recipient_id: OTHER, source_table: "remote_tasks", source_id: T, read_at: null }, { id: id(32), recipient_id: ME, source_table: "project_activities", source_id: A, read_at: null }, { id: id(33), recipient_id: OTHER, source_table: "project_activities", source_id: A, read_at: null }], project_activity_history: [{ id: id(40), note: "Existing retained history" }] };
  const calls = []; let serial = 100;
  const phase = call => call.table === "portal_events" ? call.op === "insert" ? "event_insert" : "event_read"
    : call.table === "project_activity_history" ? "history"
      : call.table === "project_schedule_items" ? "schedule_write"
        : call.table === "project_activities" && call.filters.some(([_, key]) => key === "schedule_item_id") ? "schedule_read"
          : `${call.table}_${call.op}`;
  const matches = (row, filters) => filters.every(([op, key, value]) => op === "eq" ? row[key] === value : op === "neq" ? row[key] !== value : op === "is" ? (row[key] ?? null) === value : op === "in" ? value.includes(row[key]) : op === "not" ? !String(value).replace(/[()]/g, "").split(",").includes(row[key]) : true);
  const admin = { from(table) {
    assert(Object.hasOwn(tables, table), "Unexpected database table " + table);
    const call = { table, op: "read", filters: [], columns: "", values: null };
    const syncFailure = () => { if (failures[phase(call)] === "throw-sync") { calls.push(structuredClone(call)); throw new Error(secret); } };
    const q = {
      select(columns) { call.columns = columns; return q; },
      eq(key, value) { call.filters.push(["eq", key, value]); return q; }, neq(key, value) { call.filters.push(["neq", key, value]); return q; },
      is(key, value) { call.filters.push(["is", key, value]); return q; }, in(key, value) { call.filters.push(["in", key, value]); return q; },
      not(key, op, value) { call.filters.push(["not", key, value]); return q; }, order() { return q; }, limit() { return q; },
      insert(values) { call.op = "insert"; call.values = structuredClone(values); syncFailure(); return q; }, update(values) { call.op = "update"; call.values = structuredClone(values); syncFailure(); return q; },
      single() { return Promise.resolve().then(() => execute(true)); }, maybeSingle() { return Promise.resolve().then(() => execute(true)); },
      then(resolve, reject) { return Promise.resolve().then(() => execute(false)).then(resolve, reject); },
    };
    function execute(single) {
      calls.push(structuredClone(call));
      if (legacy && table === "project_activity_assignees") return { data: null, error: { code: "42P01", message: "project_activity_assignees does not exist" } };
      const configured = failures[phase(call)];
      const outcome = typeof configured === "function" ? configured(call) : configured;
      if (outcome === "throw") throw new Error(secret);
      if (outcome === "error") return { data: null, error: { message: secret, code: "23514" } };
      let rows = tables[table].filter(row => matches(row, call.filters));
      if (call.op === "insert") { rows = (Array.isArray(call.values) ? call.values : [call.values]).map(value => ({ id: id(serial++), ...value })); tables[table].push(...rows); }
      if (call.op === "update") rows.forEach(row => Object.assign(row, call.values));
      const projected = rows.map(row => !call.columns ? structuredClone(row) : Object.fromEntries(call.columns.split(",").map(key => key.trim()).filter(key => Object.hasOwn(row, key)).map(key => [key, structuredClone(row[key])])));
      return { data: single ? projected[0] || null : projected, error: null };
    }
    return q;
  } };
  return { admin, calls, tables };
}
function api(file, options = {}) {
  const db = database(options), resourceCalls = [];
  const access = options.authStatus ? { error: Response.json({ error: "Session unavailable" }, { status: options.authStatus }) } : { admin: db.admin, isAdmin: options.isAdmin ?? false, user: { id: options.actor || ME } };
  const resource = () => options.resourceDenied ? Response.json({ error: "Resource unavailable" }, { status: 403 }) : null;
  const handlers = loader({ access, resource, resourceCalls })(file);
  return { ...db, resourceCalls, run(method, body, suffix = "") { return handlers[method](new Request(`https://offline.invalid/api/fixture${suffix}`, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) })); } };
}
const assignBody = { assigned_to: ME, project: "Fixture project", task: "Fixture new brief" };
async function result(api, method, body, suffix = "") { const response = await api.run(method, body, suffix); return { response, status: response.status, body: await response.clone().json() }; }
function writes(api, table) { return api.calls.filter(call => call.table === table && call.op !== "read"); }
function safe(body) { assert.doesNotMatch(JSON.stringify(body), /private-provider-token|host\/sql/); assert.equal(body.error, undefined); assert.equal(body.saved, true); }
function environment() {
  const requests = [], emitted = [], storage = [], listeners = new Map(), docListeners = new Map(), timers = new Map(); let timerId = 0;
  const add = (map, key, fn) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(fn); };
  const window = { location: new URL("https://offline.invalid/staff/notifications"), confirm: () => true,
    addEventListener: (key, fn) => add(listeners, key, fn), removeEventListener: (key, fn) => listeners.get(key)?.delete(fn),
    dispatchEvent(event) { emitted.push(event); for (const fn of [...(listeners.get(event.type) || [])]) fn(event); return true; },
    localStorage: { setItem(key, value) { storage.push([key, value]); } },
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; }, clearTimeout(key) { timers.delete(key); },
    setInterval(fn) { timers.set(++timerId, fn); return timerId; }, clearInterval(key) { timers.delete(key); },
  };
  const document = { visibilityState: "visible", addEventListener: (key, fn) => add(docListeners, key, fn), removeEventListener: (key, fn) => docListeners.get(key)?.delete(fn) };
  const originals = Object.fromEntries(["window", "document", "fetch", "CustomEvent"].map(key => [key, global[key]]));
  global.window = window; global.document = document; global.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options.detail; } };
  global.fetch = (url, init = {}) => {
    assert(String(url).startsWith("/api/"), "Offline transport forbids external network access");
    return new Promise((resolve, reject) => requests.push({ url: String(url), init, done: false, resolve(response) { this.done = true; resolve(response); }, reply(body, status = 200) { this.resolve(Response.json(body, { status })); }, fail() { this.done = true; reject(new Error("Fixture refresh unavailable")); } }));
  };
  const pending = (url, method = "GET") => { const request = requests.find(item => !item.done && item.url.startsWith(url) && (item.init.method || "GET") === method); assert(request, "Missing pending " + method + " " + url); return request; };
  return { window, document, requests, emitted, storage, timers, pending, restore() { Object.entries(originals).forEach(([key, value]) => { if (value === undefined) delete global[key]; else global[key] = value; }); } };
}
function ui(file, props = {}) {
  let cursor = 0, effects = [], tree, dirty = true, session = { access_token: "offline-token", user: { id: ME } };
  const slots = [];
  const changed = (old, deps) => !old || deps.some((value, index) => !Object.is(value, old[index]));
  const hooks = { ...React,
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === "function" ? initial() : initial }; return [slots[i].value, value => { slots[i].value = typeof value === "function" ? value(slots[i].value) : value; dirty = true; }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: { current: initial } }; return slots[i].value; },
    useMemo(fn, deps) { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { value: fn(), deps }; return slots[i].value; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || changed(old.deps, deps)) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  hooks.useCallback = (fn, deps) => hooks.useMemo(() => fn, deps);
  const Component = loader({ hooks, auth: () => ({ session }) })(file).default;
  function flush() { let count = 0; do { dirty = false; cursor = 0; effects = []; tree = Component(props); const pending = effects; effects = []; pending.forEach(fn => fn()); assert(++count < 20, "Bounded framework/effect rendering"); } while (dirty); return tree; }
  function nodes(predicate, node, found = []) { if (arguments.length === 1) node = tree; if (Array.isArray(node)) node.forEach(child => nodes(predicate, child, found)); else if (React.isValidElement(node)) { if (predicate(node)) found.push(node); nodes(predicate, node.props.children, found); } return found; }
  const text = node => Array.isArray(node) ? node.map(text).join(" ") : React.isValidElement(node) ? text(node.props.children) : typeof node === "string" || typeof node === "number" ? String(node) : "";
  const button = label => { const found = nodes(node => node.type === "button" && text(node).replace(/\s+/g, " ").trim() === label)[0]; assert(found, "Missing button " + label + ": " + text(tree)); return found; };
  const click = label => { const output = button(label).props.onClick(); flush(); return output; };
  flush(); return { flush, nodes, text, button, click, get tree() { return tree; }, stop() { slots.forEach(slot => slot?.cleanup?.()); }, actor(value) { session = value ? { access_token: "other-token", user: { id: value } } : null; flush(); }, token() { session = { ...session, access_token: "rotated-token" }; flush(); } };
}
const event = () => ({ id: id(32), source_table: "project_activities", source_id: A, project_id: P, event_type: "project_activity_assigned", title: "Fixture assigned activity", body: "Fixture details", created_at: "2026-12-11T03:00:00Z", acceptance_status: "awaiting_response", activity_exists: true, activity_active: true, read_at: null });
async function initial(env, client, kind) { env.pending(kind === "remote" ? "/api/remote-tasks" : "/api/portal-events").reply(kind === "remote" ? { tasks: [task()], staff: [{ id: ME, name: "Fixture staff" }] } : { events: [event()] }); await settle(); client.flush(); }
async function mountCalendar(env) { const calendar = ui("components/StaffPortalTaskCalendar.js"); env.pending("/api/staff/capacity").reply({ calendarEvents: [] }); await settle(); calendar.flush(); return calendar; }
function assertSignal(env, projectId) {
  const signals = env.emitted.filter(event => event.type === "ec:project-sources-changed"); assert.equal(signals.length, 1); assert.equal(signals[0].detail.projectId, projectId);
  assert.deepEqual(Object.keys(signals[0].detail).sort(), ["changedAt", "projectId"]); assert.equal(env.storage.length, 1);
  assert.deepEqual(Object.keys(JSON.parse(env.storage[0][1])).sort(), ["changedAt", "nonce", "projectId"]);
  assert.equal(env.requests.filter(request => request.url.startsWith("/api/staff/capacity")).length, 2, "Mounted real calendar refreshes exactly once");
}
async function main() {
  await check("owned JS/JSX parses with Babel; compiled handlers/components load", async () => {
    for (const file of [remoteFile, activityFile, "components/RemoteTasks.js", "components/StaffPortalEvents.js", "scripts/check_integration_saved_activity.cjs"]) parser.parse(read(file), { sourceType: file.endsWith(".cjs") ? "script" : "module", plugins: ["jsx"] });
  });
  for (const method of ["POST", "PATCH", "DELETE"]) for (const outcome of ["ok", "error", "throw", "throw-sync"]) await check(`real remote ${method}: notification ${outcome} preserves one committed task`, async () => {
    const fixture = api(remoteFile, { isAdmin: method !== "PATCH", existingTask: method === "POST" ? null : task(), failures: { event_insert: outcome } });
    const saved = await result(fixture, method, method === "POST" ? assignBody : method === "PATCH" ? { id: T, action: "accept" } : undefined, method === "DELETE" ? `?id=${T}` : "");
    assert.equal(saved.status, method === "POST" ? 201 : 200); safe(saved.body); assert(saved.body.task.id); assert.equal(writes(fixture, "remote_tasks").length, 1); assert.equal(fixture.tables.remote_tasks.length, 1);
    assert.equal(Boolean(saved.body.event_warning), outcome !== "ok"); assert.equal(writes(fixture, "portal_events").filter(call => call.op === "insert")[0].values.recipient_id, method === "PATCH" ? MANAGER : ME);
  });
  for (const outcome of ["error", "throw", "throw-sync"]) await check(`real remote acceptance unread mark ${outcome}: notification still attempted and exact recipient preserved`, async () => {
    const fixture = api(remoteFile, { failures: { event_read: outcome } }); const saved = await result(fixture, "PATCH", { id: T, action: "accept" });
    assert.equal(saved.status, 200); safe(saved.body); assert(saved.body.notification_read_warning); assert.equal(saved.body.event_warning, null);
    const mark = writes(fixture, "portal_events").find(call => call.op === "update");
    if (outcome !== "throw-sync") assert.deepEqual(mark.filters.filter(([_, key]) => key === "recipient_id"), [["eq", "recipient_id", ME]]);
    else assert.equal(mark.filters.length, 0, "Synchronous construction failure precedes filters and performs no update");
    assert.equal(writes(fixture, "portal_events").filter(call => call.op === "insert").length, 1); assert.equal(fixture.tables.portal_events.find(row => row.id === id(31)).read_at, null);
  });
  const taskActions = { accept: ["awaiting_acceptance", "accepted", false, MANAGER], decline: ["awaiting_acceptance", "declined", false, MANAGER], submit: ["accepted", "submitted", false, MANAGER], revise: ["submitted", "revising", true, ME], complete: ["submitted", "complete", true, ME], withdraw: ["accepted", "withdrawn", true, ME] };
  for (const [action, [before, after, isAdmin, recipient]] of Object.entries(taskActions)) await check(`real task ${action} preserves workflow and exact event recipient`, async () => {
    const fixture = api(remoteFile, { isAdmin, actor: isAdmin ? MANAGER : ME, existingTask: task({ status: before }), failures: { event_insert: "throw" } });
    const saved = await result(fixture, "PATCH", { id: T, action, decline_reason: "Fixture availability reason", review_note: "Fixture review note" });
    assert.equal(saved.status, 200); safe(saved.body); assert.equal(saved.body.task.status, after); assert.equal(writes(fixture, "portal_events").find(call => call.op === "insert").values.recipient_id, recipient);
  });
  for (const [phase, field, actionBody] of [["history", "history_warning", { status: "active" }], ["schedule_read", "schedule_warning", { action: "accept" }], ["schedule_write", "schedule_warning", { action: "accept" }], ["event_insert", "event_warning", { action: "accept" }], ["event_read", "notification_read_warning", { action: "accept" }]]) for (const outcome of ["error", "throw", ...(phase === "schedule_read" ? [] : ["throw-sync"])]) await check(`real activity ${phase} ${outcome}: confirmed record and independent follow-ups survive`, async () => {
    const fixture = api(activityFile, { existingActivity: activity({ acceptance_status: actionBody.status ? "accepted" : "awaiting_response" }), assignments: [assignment({ acceptance_status: actionBody.status ? "accepted" : "awaiting_response" })], failures: { [phase]: outcome } });
    const saved = await result(fixture, "PATCH", { id: A, ...actionBody }); assert.equal(saved.status, 200); safe(saved.body); assert.equal(saved.body.activity.id, A); assert(saved.body[field]); assert.equal(writes(fixture, "project_activities").length, 1);
    assert.equal(saved.body.activity.acceptance_status, "accepted"); assert.equal(saved.body.activity.assignment.staffUserId, ME);
    if (phase === "history") { assert.equal(saved.body.history_recorded, false); assert.equal(fixture.tables.project_activity_history.length, 1); assert.equal(fixture.tables.project_activities[0].status, "active"); assert(writes(fixture, "project_schedule_items").length); }
    else assert.equal(saved.body.history_recorded, null);
    assert.equal(writes(fixture, "portal_events").filter(call => call.op === "insert").length, 1);
    assert.equal(writes(fixture, "portal_events").find(call => call.op === "insert").values[0].recipient_id, MANAGER);
    assert.equal(fixture.tables.portal_events.find(row => row.id === id(33)).read_at, null);
  });
  await check("real activity simultaneous history/schedule/event failures retain all warnings and actual saved progress", async () => {
    const fixture = api(activityFile, { existingActivity: activity({ acceptance_status: "accepted" }), assignments: [assignment({ acceptance_status: "accepted" })], failures: { history: "error", schedule_write: "throw", event_insert: "throw-sync" } });
    const saved = await result(fixture, "PATCH", { id: A, status: "completed", responseNote: "Fixture delivery complete" }); assert.equal(saved.status, 200); safe(saved.body);
    for (const field of ["history_warning", "schedule_warning", "event_warning"]) assert(saved.body[field]); assert.equal(saved.body.activity.status, "completed"); assert.equal(saved.body.activity.progress_percent, 100); assert.equal(saved.body.history_recorded, false);
  });
  await check("real administrator override attempts each unique active recipient history after one failure; no removed/self notification", async () => {
    const assignments = [assignment(), assignment({ id: id(21), staff_user_id: OTHER }), assignment({ id: id(22), staff_user_id: OTHER }), assignment({ id: id(23), staff_user_id: MANAGER }), assignment({ id: id(24), staff_user_id: id(4), acceptance_status: "removed" })];
    const fixture = api(activityFile, { isAdmin: true, actor: MANAGER, assignments, failures: { history: "error" } });
    const saved = await result(fixture, "PATCH", { id: A, administratorOverride: true, status: "paused_other", overrideReason: "Fixture reviewed administrator override" });
    assert.equal(saved.status, 200); safe(saved.body); assert.equal(saved.body.history_recorded, false);
    assert.deepEqual(writes(fixture, "project_activity_history").map(call => call.values.staff_user_id).sort(), [ME, OTHER, MANAGER].sort());
    assert(writes(fixture, "project_activity_history").every(call => call.values.changed_by === MANAGER && call.values.note.startsWith("Administrator override:")));
    assert.deepEqual(writes(fixture, "portal_events").find(call => call.op === "insert").values.map(row => row.recipient_id).sort(), [ME, OTHER].sort()); assert.deepEqual(fixture.resourceCalls, ["admin.projects.tracker"]);
  });
  await check("real mixed recipient history failure preserves recorded rows, attempts remaining history and reports incomplete evidence", async () => {
    const fixture = api(activityFile, { isAdmin: true, actor: MANAGER, assignments: [assignment(), assignment({ id: id(21), staff_user_id: OTHER }), assignment({ id: id(22), staff_user_id: id(4) })],
      failures: { history: call => call.values.staff_user_id === OTHER ? "error" : "ok" } });
    const saved = await result(fixture, "PATCH", { id: A, administratorOverride: true, status: "paused_other", overrideReason: "Fixture reviewed paused status" });
    assert.equal(saved.status, 200); safe(saved.body); assert.equal(saved.body.history_recorded, false); assert(saved.body.history_warning);
    assert.equal(writes(fixture, "project_activity_history").length, 3); assert.equal(fixture.tables.project_activity_history.length, 3);
    assert.deepEqual(fixture.tables.project_activity_history.slice(1).map(row => row.staff_user_id), [ME, id(4)]);
    assert.equal(fixture.tables.project_activity_history[0].note, "Existing retained history"); assert.equal(writes(fixture, "portal_events").find(call => call.op === "insert").values.length, 3);
  });
  for (const legacy of [false, true]) for (const action of ["accept", "decline", "actioned"]) await check(`real activity ${action} (${legacy ? "legacy" : "joined"}) preserves response and recipient; no duplicate read write`, async () => {
    const fixture = api(activityFile, { legacy }); const saved = await result(fixture, "PATCH", { id: A, action, responseNote: "Fixture response context" });
    assert.equal(saved.status, 200); safe(saved.body); assert.equal(saved.body.activity.acceptance_status, { accept: "accepted", decline: "declined", actioned: "actioned" }[action]); assert.equal(saved.body.activity.response_note, "Fixture response context");
    assert.equal(saved.body.multiAssigneeReady, !legacy); assert.equal(saved.body.history_recorded, null); assert.equal(saved.body.event_warning, null); assert.equal(saved.body.notification_read_warning, null);
    assert.equal(writes(fixture, "portal_events").filter(call => call.op === "update").length, 1); assert.equal(writes(fixture, "portal_events").find(call => call.op === "insert").values[0].recipient_id, MANAGER);
  });
  await check("real activity successful status history is confirmed only when actually inserted", async () => {
    const fixture = api(activityFile, { assignments: [assignment({ acceptance_status: "accepted" })] }); const saved = await result(fixture, "PATCH", { id: A, status: "active" });
    assert.equal(saved.status, 200); safe(saved.body); assert.equal(saved.body.history_recorded, true); assert.equal(saved.body.history_warning, null); assert.equal(fixture.tables.project_activity_history.length, 2); assert.equal(fixture.tables.project_activity_history[1].changed_by, ME);
  });
  await check("real handlers retain presave errors/auth/state/resource and do not emit follow-ups", async () => {
    const scenarios = [[remoteFile, { authStatus: 401 }, "POST", assignBody, 401], [remoteFile, {}, "POST", assignBody, 403], [remoteFile, { isAdmin: true }, "POST", { ...assignBody, assigned_to: OTHER }, 400], [remoteFile, { actor: OTHER }, "PATCH", { id: T, action: "accept" }, 403], [remoteFile, { existingTask: task({ status: "accepted" }) }, "PATCH", { id: T, action: "accept" }, 400], [activityFile, { authStatus: 401 }, "PATCH", { id: A, action: "accept" }, 401], [activityFile, { resourceDenied: true }, "PATCH", { id: A, action: "accept" }, 403], [activityFile, { actor: OTHER }, "PATCH", { id: A, action: "accept" }, 403], [activityFile, { existingActivity: activity({ locked: true }) }, "PATCH", { id: A, action: "accept" }, 409], [activityFile, { projectActive: false }, "PATCH", { id: A, action: "accept" }, 410], [activityFile, { assignments: [assignment({ acceptance_status: "accepted" })] }, "PATCH", { id: A, action: "accept" }, 409], [activityFile, {}, "PATCH", { id: A, administratorOverride: true, status: "active" }, 403], [activityFile, { isAdmin: true }, "PATCH", { id: A, administratorOverride: true, status: "active", overrideReason: "short" }, 400]];
    for (const [file, options, method, body, status] of scenarios) { const fixture = api(file, options), saved = await result(fixture, method, body); assert.equal(saved.status, status); assert.equal(saved.body.saved, undefined); assert.equal(fixture.calls.filter(call => call.op !== "read").length, 0); }
    for (const file of [remoteFile, activityFile]) for (const outcome of ["error", "throw"]) { const table = file === remoteFile ? "remote_tasks" : "project_activities", fixture = api(file, { failures: { [`${table}_update`]: outcome } }); const saved = await result(fixture, "PATCH", file === remoteFile ? { id: T, action: "accept" } : { id: A, action: "accept" }); assert.equal(saved.status, outcome === "error" ? 400 : 500); assert.equal(saved.body.saved, undefined); assert.equal(writes(fixture, "portal_events").length, 0); assert.equal(writes(fixture, "project_activity_history").length, 0); }
  });
  for (const method of ["POST", "PATCH", "DELETE"]) await check(`compiled RemoteTasks + real ${method}: warning survives failed/successful GET; calendar/source once and no replay`, async () => {
    const env = environment(); let client, calendar;
    try {
      client = ui("components/RemoteTasks.js", { isAdmin: method !== "PATCH" }); await initial(env, client, "remote"); calendar = await mountCalendar(env);
      const fixture = api(remoteFile, { isAdmin: method !== "PATCH", failures: { event_insert: "throw", ...(method === "PATCH" ? { event_read: "error" } : {}) } });
      if (method === "POST") { client.click("Assign a task"); for (const [placeholder, value] of [["Project name or number", "Fixture project"], ["One-line description", "Fixture new brief"]]) { client.nodes(node => node.type === "input" && node.props.placeholder === placeholder)[0].props.onChange({ target: { value } }); client.flush(); } client.nodes(node => node.type === "select")[0].props.onChange({ target: { value: ME } }); client.flush(); client.click("Send task brief"); }
      else { client.click(method === "PATCH" ? "Respond to task" : "Review"); client.click(method === "PATCH" ? "Accept task" : "Withdraw"); }
      const mutation = env.pending("/api/remote-tasks", method), response = await fixture.run(method, mutation.init.body ? JSON.parse(mutation.init.body) : undefined, method === "DELETE" ? `?id=${T}` : ""); mutation.resolve(response); await settle(); client.flush();
      assertSignal(env, null); assert.match(client.text(client.tree), /Task saved, but its portal notification could not be confirmed/); if (method === "PATCH") assert.match(client.text(client.tree), /pending notification could not be marked read/);
      env.pending("/api/remote-tasks").fail(); await settle(); client.flush(); assert.match(client.text(client.tree), /Task saved, but/); assert.doesNotMatch(client.text(client.tree), /private-provider-token/);
      client.click("Refresh task briefs"); env.pending("/api/remote-tasks").reply({ tasks: fixture.tables.remote_tasks }); await settle(); client.flush(); assert.match(client.text(client.tree), /Task saved, but/);
      assert.equal(env.requests.filter(request => request.url.startsWith("/api/remote-tasks") && request.init.method === method).length, 1); assert.equal(writes(fixture, "remote_tasks").length, 1); assert.equal(env.emitted.length, 1);
    } finally { client?.stop(); calendar?.stop(); env.restore(); }
  });
  for (const action of ["accept", "decline", "actioned"]) await check(`compiled StaffPortalEvents + real ${action}: resolves record, all safe warnings visible, calendar/source once and no replay`, async () => {
    const env = environment(); let client, calendar;
    try {
      client = ui("components/StaffPortalEvents.js", { limit: 30 }); await initial(env, client, "activity"); calendar = await mountCalendar(env);
      if (action === "decline") { client.click("Decline"); client.nodes(node => node.type === "textarea")[0].props.onChange({ target: { value: "Fixture reassignment reason" } }); client.flush(); }
      client.click({ accept: "Accept", decline: "Decline", actioned: "Actioned" }[action]);
      const fixture = api(activityFile, { failures: { schedule_read: "throw", event_read: "error", event_insert: "throw-sync" } }), mutation = env.pending("/api/my-activities", "PATCH");
      // Real handler supplies the authoritative saved response, not a mocked handler result.
      mutation.resolve(await fixture.run("PATCH", JSON.parse(mutation.init.body), `?id=${A}`)); await settle(); client.flush();
      assertSignal(env, P); assert.match(client.text(client.tree), /Activity response recorded/); assert.match(client.text(client.tree), /linked schedule could not be refreshed/); assert.match(client.text(client.tree), /Project Manager notification could not be confirmed/); assert.match(client.text(client.tree), /pending notification could not be marked read/);
      assert.doesNotMatch(client.text(client.tree), /private-provider-token|administrator workflow audit/); assert.equal(client.nodes(node => node.type === "button" && client.text(node).trim() === "Accept").length, 0);
      assert.equal(env.requests.filter(request => request.url === "/api/portal-events" && request.init.method === "PATCH").length, 0, "No duplicate follow-up event write");
      const refresh = env.requests.find(request => !request.done && request.url.startsWith("/api/portal-events")); if (refresh) { refresh.fail(); await settle(); client.flush(); }
      client.click("Refresh updates"); env.pending("/api/portal-events").reply({ events: [{ ...event(), acceptance_status: fixture.tables.project_activity_assignees[0].acceptance_status }] }); await settle(); client.flush(); assert.match(client.text(client.tree), /notification could not be confirmed/);
      assert.equal(env.requests.filter(request => request.url.startsWith("/api/my-activities") && request.init.method === "PATCH").length, 1); assert.equal(writes(fixture, "project_activities").length, 1); assert.equal(env.emitted.length, 1);
    } finally { client?.stop(); calendar?.stop(); env.restore(); }
  });
  await check("compiled activity client consumes additive history feedback; reconciliation never hides missing history", async () => {
    const env = environment(); let client;
    try { client = ui("components/StaffPortalEvents.js"); await initial(env, client, "activity"); client.click("Accept"); env.pending("/api/my-activities", "PATCH").reply({ saved: true, activity: { id: A, project_id: P, acceptance_status: "accepted" }, history_recorded: false, history_warning: secret }); await settle(); client.flush(); assert.match(client.text(client.tree), /some or all status history could not be confirmed/); assert.match(client.text(client.tree), /do not repeat the activity change to recreate history/); assert.doesNotMatch(client.text(client.tree), /private-provider-token/); client.click("Refresh updates"); env.pending("/api/portal-events").reply({ events: [] }); await settle(); client.flush(); assert.match(client.text(client.tree), /status history could not be confirmed/); } finally { client?.stop(); env.restore(); }
  });
  for (const kind of ["remote", "activity"]) for (const scenario of ["presave-error", "missing-record", "actor-change"]) await check(`compiled ${kind} ${scenario}: no save signal, retained draft except actual actor change`, async () => {
    const env = environment(); let client;
    try {
      client = ui(kind === "remote" ? "components/RemoteTasks.js" : "components/StaffPortalEvents.js", kind === "remote" ? { isAdmin: false } : {}); await initial(env, client, kind);
      client.click(kind === "remote" ? "Respond to task" : "Decline"); client.nodes(node => node.type === "textarea")[0].props.onChange({ target: { value: "Unsent private note" } }); client.flush(); client.click(kind === "remote" ? "Accept task" : "Decline");
      const mutation = env.pending(kind === "remote" ? "/api/remote-tasks" : "/api/my-activities", "PATCH");
      if (scenario === "actor-change") client.actor(OTHER);
      mutation.reply(scenario === "presave-error" ? { error: "Fixture genuine state conflict" } : scenario === "missing-record" ? {} : kind === "remote" ? { saved: true, task: task({ status: "accepted" }) } : { saved: true, activity: { id: A, project_id: P, acceptance_status: "declined" } }, scenario === "presave-error" ? 409 : 200);
      await settle(); client.flush(); assert.equal(env.emitted.length, 0);
      if (scenario === "actor-change") assert.doesNotMatch(client.text(client.tree), /Unsent private note/); else assert.equal(client.nodes(node => node.type === "textarea")[0].props.value, "Unsent private note");
      assert.equal(env.requests.filter(request => request.init.method === "PATCH").length, 1);
    } finally { client?.stop(); env.restore(); }
  });
  console.log(`CV-04 saved activity integration: ${checks} compiled actual-source groups passed; no network, live API/DB, migrations or build.`);
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
