#!/usr/bin/env node
"use strict";
// Offline integration: full shipped JSX and route modules, real React elements,
// canonical task fields and validator. A deterministic React dispatcher drives
// hooks/effects; only auth/permission, database, email and browser transport are
// fixture boundaries. No component, submit handler, validator or project-scope
// helper is replaced. Never start a server, browser or contact live services.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Module } = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const babel = require("next/dist/compiled/babel/core");
const root = path.resolve(__dirname, "..");
const P = "00000000-0000-4000-8000-000000000001";
const ME = "00000000-0000-4000-8000-000000000002";
const ADMIN = "00000000-0000-4000-8000-000000000003";
const A = "00000000-0000-4000-8000-000000000004";
const actor = { id: ME, email: "fixture.staff@example.invalid" };
const settle = () => new Promise(resolve => setImmediate(resolve));
let groups = 0;
const pass = name => console.log(`PASS ${++groups}: ${name}`);
const source = file => fs.readFileSync(path.join(root, file), "utf8");
const compiled = new Map();
function compile(file) {
  if (!compiled.has(file)) {
    const result = babel.transformSync(source(file), {
      filename: path.join(root, file), babelrc: false, configFile: false,
      presets: [["next/babel", { "preset-env": { modules: "commonjs" } }]],
    });
    assert.ok(result.code, `Full module compiles: ${file}`);
    compiled.set(file, result.code);
  }
  return compiled.get(file);
}
function loader(boundaries = {}) {
  const cache = new Map();
  function load(file) {
    if (Object.hasOwn(boundaries, file)) return boundaries[file];
    if (cache.has(file)) return cache.get(file);
    const filename = path.join(root, file), mod = new Module(filename, module);
    mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
    const original = mod.require.bind(mod);
    mod.require = spec => {
      if (spec.startsWith("@babel/runtime/")) return original(`next/dist/compiled/${spec}`);
      if (!spec.startsWith(".")) return original(spec);
      const relative = path.relative(root, path.resolve(path.dirname(filename), spec));
      const resolved = [relative, `${relative}.js`, `${relative}.mjs`].find(candidate => Object.hasOwn(boundaries, candidate) || fs.existsSync(path.join(root, candidate)));
      assert.ok(resolved && !resolved.startsWith(".."), `Local module stays in project: ${spec}`);
      return load(resolved);
    };
    cache.set(file, mod.exports);
    mod._compile(compile(file), filename);
    cache.set(file, mod.exports);
    return mod.exports;
  }
  return load;
}
function find(tree, predicate, result = []) {
  if (Array.isArray(tree)) { tree.forEach(node => find(node, predicate, result)); return result; }
  if (!React.isValidElement(tree)) return result;
  if (predicate(tree)) result.push(tree);
  find(tree.props.children, predicate, result); return result;
}
function database({ allocated = true, project = true, archived = false, auditFailure = null } = {}) {
  const tables = {
    projects: project ? [{ id: P, status: archived ? "archived" : "active" }] : [],
    project_allocations: allocated ? [{ id: A, project_id: P, staff_user_id: ME, active: true }] : [],
    service_requests: [], admin_audit_log: [], portal_events: [],
    admin_emails: [{ email: "fixture.admin@example.invalid" }],
    project_activities: [{ id: A, project_id: P, staff_user_id: null, task_category: "Historic category", budget_hours: 120 }],
    project_schedule_items: [{ id: A, project_id: P, title: "Retained schedule" }],
    project_activity_history: [{ id: A, note: "Retained activity history" }],
    project_tracker_entries: [{ id: A, hours: 2 }],
  };
  const untouched = structuredClone(Object.fromEntries(Object.entries(tables).filter(([name]) => !["service_requests", "admin_audit_log", "portal_events"].includes(name))));
  const calls = [], writes = [];
  const admin = { from(table) {
    assert.ok(Object.hasOwn(tables, table), `Only fixture tables may be accessed: ${table}`);
    let operation = "read", values, columns = "", maximum;
    const filters = [];
    function execute(single = false) {
      calls.push({ table, operation, columns, filters: structuredClone(filters) });
      let rows = tables[table].filter(row => filters.every(([key, value]) => row[key] === value));
      if (operation === "insert") {
        if (table === "admin_audit_log" && auditFailure) {
          if (auditFailure === "throw") throw Error("Fixture audit transport failed");
          return { data: null, error: { message: "Fixture audit insert failed" } };
        }
        assert.ok(["service_requests", "admin_audit_log", "portal_events"].includes(table), `No activity/assignment/schedule/history writes: ${table}`);
        rows = (Array.isArray(values) ? values : [values]).map((value, index) => ({ id: `${table}-fixture-${tables[table].length + index}`, ...structuredClone(value) }));
        tables[table].push(...rows); writes.push({ table, values: structuredClone(values) });
      }
      if (maximum != null) rows = rows.slice(0, maximum);
      if (columns) rows = rows.map(row => Object.fromEntries(columns.split(",").map(key => key.trim()).filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]])));
      return { data: structuredClone(single ? rows[0] || null : rows), error: null };
    }
    const q = {
      select(value) { columns = value; return q; }, eq(key, value) { filters.push([key, value]); return q; }, order() { return q; }, limit(value) { maximum = value; return q; },
      insert(value) { operation = "insert"; values = value; return q; },
      update() { throw Error("No source updates permitted"); }, delete() { throw Error("No source deletes permitted"); },
      single: async () => execute(true), maybeSingle: async () => execute(true),
      then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject); },
    };
    return q;
  }, auth: { admin: { listUsers: async () => ({ data: { users: [{ id: ADMIN, email: "fixture.admin@example.invalid" }] }, error: null }) } } };
  return { admin, tables, calls, writes, assertUntouched() { for (const [name, rows] of Object.entries(untouched)) assert.deepEqual(tables[name], rows, name); } };
}
function server(options = {}) {
  const db = database(options), resources = [], emails = [];
  const access = { user: actor, isAdmin: options.isAdmin !== false, admin: db.admin };
  const load = loader({
    "lib/serverAuth.js": {
      requireSession: async request => { assert.match(request.headers.get("authorization") || "", /^Bearer offline-/); return access; },
      serverError: error => Response.json({ error: error.message }, { status: 500 }),
    },
    "lib/portalVisibility.js": { requirePortalResource: async (_, resource) => {
      resources.push(resource);
      return options.denied === resource ? Response.json({ error: "Fixture personal resource denied" }, { status: 403 }) : null;
    } },
    "lib/transactionalEmail.js": { sendPortalEmail: async value => { emails.push(value); return { sent: options.emailFailure !== true }; } },
  });
  const route = load("app/api/service-requests/route.js");
  return { ...db, resources, emails, access, route, post(url, body) {
    return route.POST(new Request(`https://fixture.invalid${url}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer offline-fixture" }, body: JSON.stringify(body) }));
  } };
}
function eventHub() {
  const listeners = new Map();
  return { listeners, addEventListener(key, fn) { if (!listeners.has(key)) listeners.set(key, new Set()); listeners.get(key).add(fn); }, removeEventListener(key, fn) { listeners.get(key)?.delete(fn); }, emit(key, value = {}) { for (const fn of listeners.get(key) || []) fn(value); } };
}
function planner(serverFixture, { mode = "staff", event: eventOverrides = {}, email = actor.email, gate = null, onSelectStaff = null } = {}) {
  const saved = { window: global.window, document: global.document, fetch: global.fetch };
  const window = eventHub(), document = { ...eventHub(), hidden: false }, timers = new Map();
  let timerId = 0, allowDiscard = true, confirms = 0, tree, cursor = 0, dirty = true, pending = [];
  const slots = [], requests = [];
  Object.assign(window, { setInterval(fn, ms) { timers.set(++timerId, { fn, ms }); return timerId; }, clearInterval(id) { timers.delete(id); }, confirm() { confirms++; return allowDiscard; } });
  global.window = window; global.document = document;
  const session = { access_token: "offline-component", user: { id: ME, email } };
  global.fetch = async (url, init = {}) => {
    assert.ok(typeof url === "string" && url.startsWith("/api/"), "No external network transport permitted");
    const record = { url, init, body: init.body ? JSON.parse(init.body) : null }; requests.push(record);
    if (!init.method || init.method === "GET") {
      assert.ok(url.startsWith(mode === "staff" ? "/api/staff/capacity?" : "/api/admin/staff-capacity?"), url);
      const startDate = new URL(url, "https://fixture.invalid").searchParams.get("start");
      return Response.json({ ready: true, canEdit: mode === "admin", people: [{ id: ME, name: "Fixture staff", email: actor.email, weeklyCapacityHours: 38, availableHours: 38, allocatedHours: 0, status: "available" }], calendarEvents: [{ id: `activity-${A}`, type: "activity", projectId: P, projectName: "Saved project name", title: "Saved unassigned survey", taskCategory: "Fieldwork & Travel", detail: "Saved survey instructions", startDate, endDate: startDate, staffUserId: null, budgetHours: 0, hoursTbc: true, activityBudgetHours: 120, ...eventOverrides }] });
    }
    assert.equal(url, "/api/service-requests?scope=mine", "Personal planner always selects personal request scope");
    assert.equal(init.method, "POST"); assert.equal(init.headers.Authorization, "Bearer offline-component");
    if (gate) await gate;
    const response = await serverFixture.post(url, record.body);
    record.response = response.clone(); return response;
  };
  // This is a small deterministic renderer dispatcher, not a replacement for
  // the actual React module, JSX, component or any of its handlers/helpers.
  const hooks = {
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === "function" ? initial() : initial }; return [slots[i].value, next => { const value = typeof next === "function" ? next(slots[i].value) : next; if (!Object.is(value, slots[i].value)) { slots[i].value = value; dirty = true; } }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: { current: initial } }; return slots[i].value; },
    useMemo(fn, deps) { const i = cursor++; if (!slots[i] || deps.some((value, index) => !Object.is(value, slots[i].deps[index]))) slots[i] = { value: fn(), deps }; return slots[i].value; },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((value, index) => !Object.is(value, old.deps[index]))) pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const Component = loader({ "lib/AuthProvider.js": { useAuth: () => ({ session }) } })("components/StaffCapacityPlanner.js").default;
  function render() {
    cursor = 0; dirty = false; pending = [];
    const dispatcher = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
    const previous = dispatcher.current; dispatcher.current = hooks;
    try { tree = Component({ mode, onSelectStaff }); } finally { dispatcher.current = previous; }
    const effects = pending; pending = []; effects.forEach(fn => fn()); return tree;
  }
  function flush() { let rounds = 0; do { render(); assert.ok(++rounds < 30, "Effects settle without a render loop"); } while (dirty); return tree; }
  const controls = () => find(tree, node => ["input", "select", "textarea"].includes(node.type) && node.props.name);
  const ui = {
    requests, window, document, timers, flush, get tree() { return tree; }, html: () => renderToStaticMarkup(tree),
    get confirms() { return confirms; }, discard(value) { allowDiscard = value; },
    open() { const button = find(tree, node => node.type === "button" && node.props.title?.includes("click to request this work"))[0]; assert.ok(button); button.props.onClick(); flush(); },
    controls, field(name) { const field = controls().find(node => node.props.name === name); assert.ok(field, `Canonical field rendered: ${name}`); return field; },
    change(name, value) { ui.field(name).props.onChange({ target: { value } }); flush(); },
    submitButton() { return find(tree, node => node.type === "button" && node.props.className === "scp-modal-save")[0]; },
    async submit() { await ui.submitButton().props.onClick(); flush(); },
    close() { find(tree, node => node.type === "button" && node.props["aria-label"] === "Close service request")[0].props.onClick(); flush(); },
    stop() { slots.forEach(slot => slot?.cleanup?.()); Object.entries(saved).forEach(([key, value]) => { if (value === undefined) delete global[key]; else global[key] = value; }); assert.equal(timers.size, 0); assert.ok([...window.listeners.values(), ...document.listeners.values()].every(set => set.size === 0), "All subscriptions cleaned up"); serverFixture.assertUntouched(); },
  };
  flush(); return ui;
}
async function ready(fixture, options) { const ui = planner(fixture, options); await settle(); ui.flush(); return ui; }
const posts = ui => ui.requests.filter(record => record.init.method === "POST");
const fill = ui => { ui.change("estimated_hours", "0"); ui.change("priority", "High"); };
async function main() {
  const load = loader(), validation = load("lib/serviceRequestValidation.mjs"), types = load("lib/serviceRequestTypes.js");
  for (const file of ["components/StaffCapacityPlanner.js", "app/api/service-requests/route.js", "lib/useUnsavedGuard.js"]) compile(file);
  assert.deepEqual(types.SERVICE_REQUEST_TYPES.task.fields.filter(field => field.required).map(field => field.id), Object.entries(validation.SERVICE_REQUEST_SCHEMA.task).filter(([, rule]) => rule.required).map(([key]) => key));
  pass("full planner/route/dependency Babel compilation and matching real task form/validator required fields");

  let s = server();
  const legacy = { request_type: "task", title: "Take on: survey", projectId: P, details: { source: "capacity_calendar_unassigned", note: "Requesting this be assigned to me." } };
  assert.equal(validation.validateServiceRequestSubmission(legacy), "Add is this project related? before submitting.");
  const rejected = await s.post("/api/service-requests?scope=mine", legacy);
  assert.equal(rejected.status, 400); assert.equal(s.tables.service_requests.length, 0); s.assertUntouched();
  pass("CV-02 legacy note-only payload rejected by both actual validator and real POST, before insertion");

  s = server(); let ui = await ready(s);
  try {
    ui.open();
    assert.deepEqual(ui.controls().map(node => node.props.name), types.SERVICE_REQUEST_TYPES.task.fields.map(field => field.id));
    for (const field of types.SERVICE_REQUEST_TYPES.task.fields) assert.equal(Boolean(ui.field(field.id).props.required), Boolean(field.required), field.id);
    assert.equal(ui.field("project_related").props.value, "Yes"); assert.equal(ui.field("project_related").props.disabled, true);
    assert.equal(ui.field("project").props.value, "Saved project name"); assert.equal(ui.field("project").props.readOnly, true);
    assert.equal(ui.field("category").props.value, "Fieldwork & Travel"); assert.equal(ui.field("task_details").props.value, "Saved survey instructions");
    assert.equal(ui.field("preferred_assignee").props.value, actor.email);
    for (const name of ["estimated_hours", "priority", "due_date"]) assert.equal(ui.field(name).props.value, "", `No guessed ${name}`);
    assert.match(ui.html(), /aria-modal="true"/); assert.match(ui.html(), /Task requests are not assigned until approved/);
    pass("actual shared task fields: known context only; no calendar budget/zero/TBC converted into estimated effort, no invented priority/deadline or assignment");
    await ui.submit(); assert.equal(posts(ui).length, 0); assert.match(ui.html(), /Add estimated hours before submitting/);
    ui.change("estimated_hours", "1"); await ui.submit(); assert.match(ui.html(), /Add priority before submitting/); assert.equal(posts(ui).length, 0);
    ui.change("priority", "High");
    for (const value of ["-1", "Infinity", "NaN"]) { ui.change("estimated_hours", value); await ui.submit(); assert.match(ui.html(), /finite, non-negative number/); assert.equal(posts(ui).length, 0); }
    ui.change("estimated_hours", "0"); ui.change("priority", "Invented"); await ui.submit(); assert.match(ui.html(), /Choose a valid priority/); assert.equal(posts(ui).length, 0);
    ui.change("priority", "High"); ui.change("due_date", "2026-02-30"); await ui.submit(); assert.match(ui.html(), /real calendar date/); assert.equal(posts(ui).length, 0);
    ui.change("due_date", "2026-12-18"); ui.change("task_details", " "); await ui.submit(); assert.match(ui.html(), /Add task details, deliverable and dependencies/); assert.equal(posts(ui).length, 0);
    ui.change("task_details", "x".repeat(12001)); await ui.submit(); assert.match(ui.html(), /12,000 characters or fewer/); assert.equal(posts(ui).length, 0);
    ui.change("task_details", "Person-authored deliverable and dependencies");
    pass("actual submit blocks missing/negative/non-finite/invalid-select/impossible-date/blank/oversize fields without transport or clearing inputs");
    await ui.submit();
    assert.equal(posts(ui).length, 1); const request = posts(ui)[0], body = request.body;
    assert.equal(validation.validateServiceRequestSubmission(body), null); assert.equal(request.url, "/api/service-requests?scope=mine");
    assert.equal(body.projectId, P); assert.equal(body.request_type, "task"); assert.equal(body.title, "Take on: Saved unassigned survey");
    assert.equal(body.details.estimated_hours, "0"); assert.equal(body.details.priority, "High"); assert.equal(body.details.due_date, "2026-12-18");
    assert.equal(body.details.task_details, "Person-authored deliverable and dependencies"); assert.equal(body.details.source, "capacity_calendar_unassigned");
    for (const name of ["assigned_to", "staffUserId", "estimatedHours", "action"]) assert.equal(Object.hasOwn(body, name), false, name);
    assert.equal(s.tables.service_requests.length, 1); const saved = s.tables.service_requests[0];
    assert.equal(saved.created_by, ME); assert.equal(saved.project_id, P); assert.equal(saved.estimated_hours, 0); assert.equal(saved.priority, "high"); assert.equal(saved.due_date, "2026-12-18"); assert.equal(saved.status, "submitted"); assert.equal(saved.assigned_to, undefined);
    assert.deepEqual(s.resources, ["staff.service_requests"]); assert.equal(s.access.isAdmin, true);
    assert.ok(s.calls.some(call => call.table === "project_allocations" && JSON.stringify(call.filters) === JSON.stringify([["project_id", P], ["staff_user_id", ME], ["active", true]])));
    assert.equal(s.tables.admin_audit_log[0].resource_key, "staff.service_requests");
    assert.match(ui.html(), /awaiting review, not assigned/); assert.equal(ui.submitButton().props.disabled, true); assert.ok(ui.controls().every(node => node.props.disabled));
    await ui.submit(); assert.equal(posts(ui).length, 1); ui.close(); assert.equal(find(ui.tree, node => node.props["aria-label"] === "Request unassigned work").length, 0);
    pass("actual component payload reaches real POST: dual-role personal permission/allocation, user-entered zero effort, priority/date projection, submitted-only state, no assignment or repeat after confirmed save");
  } finally { ui.stop(); }

  for (const options of [{ allocated: false }, { archived: true }, { project: false }, { denied: "staff.service_requests" }]) {
    s = server(options); ui = await ready(s);
    try {
      ui.open(); fill(ui); await ui.submit();
      assert.equal(posts(ui).length, 1); assert.equal(posts(ui)[0].response.ok, false); assert.equal(s.tables.service_requests.length, 0); assert.equal(s.writes.length, 0);
      assert.equal(ui.field("estimated_hours").props.value, "0"); assert.equal(ui.field("priority").props.value, "High"); assert.equal(ui.submitButton().props.disabled, false);
      assert.match(ui.html(), options.denied ? /personal resource denied/ : options.allocated === false ? /not allocated to the selected project/ : /Choose an active project/);
      assert.equal(posts(ui)[0].body.projectId, P); assert.deepEqual(s.resources, ["staff.service_requests"]);
    } finally { ui.stop(); }
  }
  pass("real POST remains authoritative: dual-role with no allocation, archived/missing project and denied personal resource fail; no project omission, grant, fallback or mutation; draft retained");

  s = server({ isAdmin: false }); ui = await ready(s, { email: null, event: { type: "field_survey", projectName: "", taskCategory: "", detail: "", budgetHours: 99, hoursTbc: false } });
  try {
    ui.open(); assert.equal(ui.field("category").props.value, ""); assert.equal(ui.field("task_details").props.value, ""); assert.equal(ui.field("estimated_hours").props.value, "");
    assert.equal(ui.field("preferred_assignee").props.value, "");
    assert.equal(ui.field("project").props.readOnly, false);
    await ui.submit(); assert.match(ui.html(), /Add task category before submitting/); assert.equal(posts(ui).length, 0);
    ui.change("project", "Person-supplied project label"); ui.change("category", "Person-supplied category"); fill(ui);
    await ui.submit(); assert.match(ui.html(), /Add task details, deliverable and dependencies/); assert.equal(posts(ui).length, 0);
    ui.change("task_details", "Person-supplied task, deliverable and dependencies"); await ui.submit();
    assert.equal(s.tables.service_requests.length, 1); assert.equal(posts(ui)[0].body.projectId, P); assert.equal(posts(ui)[0].body.details.project, "Person-supplied project label");
    assert.equal(posts(ui)[0].body.details.category, "Person-supplied category");
  } finally { ui.stop(); }
  pass("field-survey caller asks person for unknown category/details/effort/priority; labels never substitute or assign project identity");

  s = server(); ui = await ready(s);
  try {
    ui.open(); ui.change("estimated_hours", "2.25");
    const before = ui.requests.length; ui.window.emit("ec:project-sources-changed"); ui.window.emit("focus"); ui.flush();
    assert.equal(ui.requests.length, before); assert.equal(ui.field("estimated_hours").props.value, "2.25"); assert.match(ui.html(), /Updates pending/);
    let prevented = false; const event = { preventDefault() { prevented = true; } }; ui.window.emit("beforeunload", event); assert.equal(prevented, true);
    ui.discard(false); ui.close(); assert.equal(ui.confirms, 1); assert.equal(ui.field("estimated_hours").props.value, "2.25");
    ui.discard(true); ui.close(); assert.equal(ui.confirms, 2); await settle(); ui.flush(); assert.ok(ui.requests.length > before); assert.equal(posts(ui).length, 0);
  } finally { ui.stop(); }
  pass("actual unsaved guard + source/focus effects preserve request editor, defer calendar refresh and require deliberate dirty discard");

  let release; const gate = new Promise(resolve => { release = resolve; });
  s = server({ emailFailure: true }); ui = await ready(s, { gate });
  try {
    ui.open(); fill(ui); const submitting = ui.submitButton().props.onClick(); ui.flush();
    assert.equal(ui.submitButton().props.disabled, true); assert.ok(ui.controls().every(node => node.props.disabled)); ui.close(); assert.ok(ui.field("category"));
    await ui.submit(); assert.equal(posts(ui).length, 1); release(); await submitting; ui.flush();
    assert.equal(s.tables.service_requests.length, 1); assert.match(ui.html(), /request was saved/); assert.match(ui.html(), /receipt email was not sent/); assert.equal(ui.submitButton().props.disabled, true);
    await ui.submit(); assert.equal(posts(ui).length, 1);
  } finally { release(); ui.stop(); }
  pass("real in-flight form locks close/resubmit and real post-save notification warning preserves confirmed success without replay");

  for (const auditFailure of ["return", "throw"]) {
    s = server({ auditFailure, emailFailure: true }); ui = await ready(s);
    try {
      ui.open(); fill(ui); await ui.submit();
      const body = await posts(ui)[0].response.json();
      assert.equal(posts(ui)[0].response.status, 201); assert.equal(body.audit.recorded, false); assert.equal(body.warning_code, "AUDIT_WRITE_FAILED");
      assert.equal(s.tables.service_requests.length, 1); assert.equal(s.tables.admin_audit_log.length, 0);
      assert.match(ui.html(), /audit record could not be saved/); assert.match(ui.html(), /receipt email was not sent/); assert.equal(ui.submitButton().props.disabled, true);
      await ui.submit(); assert.equal(posts(ui).length, 1);
    } finally { ui.stop(); }
  }
  pass("actual audit helper returned/thrown external failures reach real POST saved feedback and planner status alongside notification warnings, never replaying the saved request");

  let selected = 0; s = server(); ui = await ready(s, { mode: "admin", onSelectStaff: () => { selected++; }, event: { taskCategory: "Historic category", hoursTbc: false } });
  try {
    assert.ok(ui.requests[0].url.startsWith("/api/admin/staff-capacity?")); assert.match(ui.html(), /Add calendar item/); assert.match(ui.html(), /Approved training/);
    find(ui.tree, node => node.props.className === "scp-calendar-staff")[0].props.onClick(); assert.equal(selected, 1);
    const button = find(ui.tree, node => node.type === "button" && node.props.title?.includes("drag onto a staff member"))[0]; assert.equal(button.props.draggable, true); button.props.onClick(); ui.flush();
    assert.match(ui.html(), /Assign or reschedule activity/); assert.match(ui.html(), /Historic category \(original\)/); assert.match(ui.html(), /Save activity &amp; notify|Assign &amp; notify/);
    assert.equal(find(ui.tree, node => node.props["aria-label"] === "Request unassigned work").length, 0); assert.equal(posts(ui).length, 0);
  } finally { ui.stop(); }
  pass("actual admin planner retains endpoint, staff selection, training legend, draggable activity editor and original-category path; no personal request modal or assignment writes");
  console.log(`Planner request integration PASS: ${groups} groups; full compiled component/POST and real validator; all transport, auth/database/email isolated. No browser, live APIs/DB, build or release.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
