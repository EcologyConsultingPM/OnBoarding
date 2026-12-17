import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { createRequire } from "node:module";

// Real source handlers/domain code and React components; only the database,
// session, delivery and unrelated child components are isolated. Never live writes.
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const require = createRequire(`${root}/package.json`);
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));
const noNetwork = () => { throw new Error("External network forbidden in forms integration checks"); };
const quiet = { log() {}, warn() {}, error() {} };
const domain = async file => import(`data:text/javascript;base64,${Buffer.from(read(file)).toString("base64")}`);
const validation = await domain("lib/serviceRequestValidation.mjs");
const preMob = await domain("lib/preMobilisationChecklist.js");
const scheduling = await domain("lib/staffCalendarScheduling.js");
const audit = await domain("lib/auditLog.js");
const monitoringStatus = await domain("lib/whsMonitoringStatus.mjs");
const results = [];
const request = (method = "GET", body, url = "https://fixture.invalid/api/service-requests") => new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const args = id => ({ params: { requestId: id } });
const version = "2026-12-11T00:00:00.000Z";
const record = (extra = {}) => ({ id: "request", created_by: "staff", request_type: "leave", title: "Synthetic leave", status: "submitted", locked: false, updated_at: version, archived_at: null, created_at: version, details: { start_date: "2026-12-14", end_date: "2026-12-14", leave_type: "Annual leave" }, ...extra });
const accessFor = (db, id = "staff", isAdmin = false) => ({ admin: db.admin, user: { id, email: `${id}@example.test` }, isAdmin });
function load(file, access, extra = {}) {
  const code = read(file).replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, "");
  return vm.runInNewContext(code + "\n;({GET:typeof GET==='undefined'?null:GET,POST:typeof POST==='undefined'?null:POST,PATCH:typeof PATCH==='undefined'?null:PATCH,capacityData:typeof capacityData==='undefined'?null:capacityData});", {
    Response, Request, URL, Date, Object, JSON, Buffer, crypto, fetch: noNetwork, console: quiet,
    requireSession: async () => access, serverError: error => Response.json({ error: error.message }, { status: 500 }),
    requirePortalResource: async () => null, ...audit,
    sendPortalEmail: async () => ({ sent: true }), resolveServiceRequestUsers: async () => [], serviceRequestUserName: () => "Staff member",
    PRIMARY_ADMIN_EMAILS: ["admin@example.test"], ...validation, ...monitoringStatus, ...extra,
  }, { filename: file });
}
function database(initial = {}, options = {}) {
  const tables = plain(initial), calls = [];
  const admin = { from(table) {
    const c = { table, operation: "read", filters: [] }; calls.push(c);
    let one = false, max = Infinity, ordering = null;
    const q = {
      select(columns) { c.columns = columns; return q; }, order(key, order) { ordering = [key, order?.ascending !== false]; return q; }, limit(n) { max = n; return q; },
      eq(key, value) { c.filters.push([key, value, "eq"]); return q; }, neq(key, value) { c.filters.push([key, value, "neq"]); return q; },
      in(key, value) { c.filters.push([key, value, "in"]); return q; }, is(key, value) { c.filters.push([key, value, "is"]); return q; },
      not(key, op, value) { c.filters.push([key, value, "not"]); return q; },
      insert(values) { c.operation = "insert"; c.values = plain(values); return q; }, update(values) { c.operation = "update"; c.values = plain(values); return q; },
      single() { one = true; return q; }, maybeSingle() { one = true; return q; },
      then(resolve, reject) { return Promise.resolve().then(async () => {
        await options.beforeExecute?.(c, tables);
        const error = options.error?.(c);
        if (error) return { data: null, error };
        const matches = row => c.filters.every(([key, value, op]) => op === "neq" ? row[key] !== value : op === "in" ? value.includes(row[key]) : op === "is" ? value === null ? row[key] == null : row[key] === value : op === "not" ? row[key] != value : row[key] === value);
        let rows = (tables[table] || []).filter(matches);
        if (ordering) rows.sort((a, b) => String(a[ordering[0]] || "").localeCompare(String(b[ordering[0]] || "")) * (ordering[1] ? 1 : -1));
        rows = rows.slice(0, max);
        if (c.operation === "insert") {
          const values = Array.isArray(c.values) ? c.values : [c.values];
          if (table === "whs_forms" && values.some(v => (tables[table] || []).some(row => row.created_by === v.created_by && row.submission_key === v.submission_key))) return { data: null, error: { code: "23505" } };
          rows = values.map((row, i) => ({ id: `${table}-${(tables[table] || []).length + i + 1}`, created_at: version, ...(table === "whs_audits" ? { audited_at: version } : {}), ...row }));
          tables[table] = [...(tables[table] || []), ...rows];
        } else if (c.operation === "update") rows.forEach(row => Object.assign(row, c.values));
        return { data: plain(one ? rows[0] || null : rows), error: null };
      }).then(resolve, reject); },
    };
    return q;
  }, auth: { admin: {
    listUsers: async () => options.usersError ? { error: { message: "Synthetic directory failure" } } : ({ data: { users: options.users || [{ id: "admin", email: "admin@example.test" }, { id: "staff", email: "staff@example.test" }] } }),
    getUserById: async id => ({ data: { user: { id, email: `${id}@example.test` } } }),
  } } };
  return { admin, tables, calls };
}
async function check(id, name, fn) { await fn(); results.push({ id, name }); console.log(`PASS ${id}: ${name}`); }
async function capacity(db) {
  const access = accessFor(db, "admin", true);
  return load("app/api/admin/staff-capacity/route.js", access, {
    listDirectoryUsers: async () => [{ id: "staff", name: "Synthetic staff" }], confirmedHours: v => v == null ? null : Number(v),
    selectWithHoursFlags: async (fn, columns) => await fn(columns), ...scheduling,
    loadQADeadlineEvents: async () => ({ ready: true, events: [] }), STANDARD_WORK_CATEGORIES: [],
  }).capacityData(access, "2026-12-14", "2026-12-20");
}
const rounded = value => Math.round(value * 100) / 100;
await check("FW-01", "training spans, workdays, overlap union and contracted hours", async () => {
  for (const [start, end, days] of [["2026-12-14", "2026-12-14", 1], ["2026-12-14", "2026-12-16", 3], ["2026-12-19", "2026-12-20", 0], ["2026-12-11", "2026-12-15", 2]]) {
    const db = database({ service_requests: [record({ request_type: "training", status: "approved", details: { preferred_date: start, end_date: end, course: "Accreditation" } })] });
    const data = await capacity(db), person = data.people[0];
    assert.equal(person.trainingHours, rounded(days * 38 / 5)); assert.equal(person.availableHours, rounded(38 - days * 38 / 5));
    assert.equal(person.capacityPercent, Math.round(days / 5 * 100)); assert.equal(data.calendarEvents.filter(e => e.type === "training").length, 1);
  }
  const db = database({ service_requests: [record({ status: "approved", details: { start_date: "2026-12-14", end_date: "2026-12-15" } }), record({ id: "duplicate-leave", status: "approved" }), record({ id: "training", request_type: "training", status: "approved", details: { preferred_date: "2026-12-15", end_date: "2026-12-16" } })], staff_capacity_profiles: [{ user_id: "staff", weekly_capacity_hours: 20 }] });
  const person = (await capacity(db)).people[0];
  assert.equal(person.leaveDays, 2); assert.equal(person.trainingDays, 2); assert.equal(person.unavailableDays, 3);
  assert.equal(person.unavailableHours, 20 / 5 * 3); assert.equal(person.availableHours, 20 - 20 / 5 * 3);
});
await check("FW-02", "approve then close retains leave/training planning; unknown and denied closures excluded", async () => {
  for (const type of ["leave", "training"]) {
    const row = record({ request_type: type, status: "approved", decision_status: "approved", details: type === "training" ? { preferred_date: "2026-12-14" } : record().details });
    const db = database({ service_requests: [row] });
    const before = await capacity(db);
    const api = load("app/api/service-requests/[requestId]/route.js", accessFor(db, "admin", true));
    assert.equal((await api.PATCH(request("PATCH", { action: "close", loadedUpdatedAt: version }), args(row.id))).status, 200);
    const after = await capacity(db);
    assert.equal(after.people[0].availableHours, before.people[0].availableHours); assert.equal(after.calendarEvents.length, before.calendarEvents.length);
    assert.equal(db.tables.service_requests[0].decision_status, "approved"); assert.equal(db.tables.service_requests[0].locked, true);
  }
  for (const state of [{ status: "closed" }, { status: "closed", decision_status: "declined" }, { status: "cancelled", decision_status: "approved" }, { status: "declined" }]) {
    const data = await capacity(database({ service_requests: [record(state)] }));
    assert.equal(data.people[0].availableHours, 38); assert.equal(data.calendarEvents.length, 0);
  }
  const failing = database({}, { error: c => c.table === "service_requests" && c.filters.some(([key, value]) => key === "request_type" && value === "training") ? { message: "Training read unavailable" } : null });
  await assert.rejects(capacity(failing), /Training read unavailable/);
});
await check("FW-03", "loaded version and state/lock CAS preserve every concurrent winner without side effects", async () => {
  for (const [isAdmin, action, winner] of [[false, "cancel", { status: "closed", locked: true }], [false, "cancel", { status: "approved", decision_status: "approved" }], [true, "approve", { status: "declined", decision_status: "declined" }], [true, "decline", { status: "closed", locked: true }], [true, "approve", { updated_at: "2026-12-11T01:00:00Z" }], [false, "cancel", { locked: true }]]) {
    let audits = 0;
    const db = database({ service_requests: [record()] }, { beforeExecute(c, tables) { if (c.table === "service_requests" && c.operation === "update") Object.assign(tables.service_requests[0], winner); } });
    const api = load("app/api/service-requests/[requestId]/route.js", accessFor(db, isAdmin ? "admin" : "staff", isAdmin), { recordAudit: async (...args) => { audits += 1; return audit.recordAudit(...args); } });
    assert.equal((await api.PATCH(request("PATCH", { action, loadedUpdatedAt: version }), args("request"))).status, 409);
    for (const [key, value] of Object.entries(winner)) assert.equal(db.tables.service_requests[0][key], value);
    assert.equal(audits, 0); assert.equal(db.calls.filter(c => c.table === "portal_events").length, 0);
    const write = db.calls.find(c => c.operation === "update");
    for (const key of ["id", "status", "locked", "updated_at", "archived_at"]) assert(write.filters.some(([k]) => k === key));
  }
  const db = database({ service_requests: [record()] }), api = load("app/api/service-requests/[requestId]/route.js", accessFor(db));
  for (const body of [{ action: "cancel" }, { action: "cancel", loadedUpdatedAt: "old-version" }]) assert.equal((await api.PATCH(request("PATCH", body), args("request"))).status, 409);
  assert.equal(db.calls.filter(c => c.operation === "update").length, 0);
  assert.equal((await api.PATCH(request("PATCH", { action: "cancel", loadedUpdatedAt: version }), args("request"))).status, 200);
});
await check("FW-04", "dual-role personal audience owner cancellation and independent admin resource checks", async () => {
  const db = database({ service_requests: [record({ created_by: "admin" }), record({ id: "other", created_by: "staff" })] });
  const resources = [], access = accessFor(db, "admin", true);
  const permissions = { requirePortalResource: async (_, resource) => { resources.push(resource); return resource === "admin.service_requests" ? Response.json({ error: "Denied" }, { status: 403 }) : null; } };
  const api = load("app/api/service-requests/route.js", access, permissions);
  const mine = await (await api.GET(request("GET", undefined, "https://fixture.invalid/api/service-requests?scope=mine"))).json();
  assert.deepEqual(mine.requests.map(r => r.id), ["request"]); assert.deepEqual(mine.staff, []);
  assert.equal((await api.GET(request())).status, 403);
  const mutation = load("app/api/service-requests/[requestId]/route.js", access, permissions);
  assert.equal((await mutation.PATCH(request("PATCH", { action: "cancel", loadedUpdatedAt: version }, "https://fixture.invalid/api/service-requests/request?scope=mine"), args("request"))).status, 200);
  assert.equal((await mutation.PATCH(request("PATCH", { action: "cancel", loadedUpdatedAt: version }, "https://fixture.invalid/api/service-requests/other?scope=mine"), args("other"))).status, 403);
  assert(resources.includes("staff.service_requests"));
  const ordinary = await (await load("app/api/service-requests/route.js", accessFor(db)).GET(request())).json(); assert.deepEqual(ordinary.requests.map(r => r.id), ["other"]);
  const unrestricted = await (await load("app/api/service-requests/route.js", access).GET(request())).json(); assert.equal(unrestricted.requests.length, 2);
  const submit = await api.POST(request("POST", { request_type: "training", title: "Accreditation", details: { course: "Synthetic course", business_benefit: "Competency" } }, "https://fixture.invalid/api/service-requests?scope=mine")); assert.equal(submit.status, 201); assert.equal((await submit.json()).request.created_by, "admin");
});
function validPreMob(blocked = false) {
  const form = preMob.createEmptyPreMobilisationForm();
  form.metadata = { project: "Synthetic field project", jobNumber: "TEST", location: "Synthetic site", date: "2026-12-14", departureTime: "07:00", expectedReturnTime: "17:00", completedBy: "Synthetic staff", additionalStaff: "", communicationOfficer: "Office", vehicleRegistration: "TEST", vehicleType: "4WD wagon", odometer: "100", vehicleLogBook: "Yes" };
  form.conditions = { weatherConditions: "Sunny / Clear", comments: "", fireDangerRating: "Moderate", lightningStormActivity: "No activity", liveTrafficHazardsChecked: true, mobileCoverage: "Full" };
  form.approval = { name: "Synthetic staff", position: "Ecologist", signedAt: "2026-12-14T06:55", signature: "data:image/png;base64,c2lnbmF0dXJl", failedItemsAction: blocked ? "PRIVATE Office instruction" : "" };
  form.checks = form.checks.map(row => ({ ...row, outcome: "pass" })); form.biologicalChecks = form.biologicalChecks.map(row => ({ ...row, outcome: "yes" }));
  if (blocked) form.biologicalChecks[0] = { ...form.biologicalChecks[0], outcome: "no", action: "PRIVATE control" };
  form.proceedStatus = blocked ? "blocked" : "cleared";
  return form;
}
await check("FW-05", "real validated blocked/clear payloads, permitted events, returned failures and duplicate replay", async () => {
  const allowed = [...read("sql/2026-08-27-portal-events.sql").match(/check \(severity[^\n]+/)[0].matchAll(/'([a-z_]+)'::text/g)].map(m => m[1]);
  for (const blocked of [false, true]) {
    const db = database({ admin_emails: [{ email: "admin@example.test" }] }, { error: c => c.table === "portal_events" && !allowed.includes(c.values[0].severity) ? { message: "Severity constraint" } : null });
    const api = load("app/api/whs-forms/route.js", accessFor(db), preMob);
    const body = { form_type: "pre_mobilisation", title: "Pre-mobilisation", details: validPreMob(blocked) };
    const response = await api.POST(request("POST", body)); assert.equal(response.status, 201);
    assert.equal((await response.json()).notificationWarning, undefined); assert.equal(db.tables.portal_events[0].severity, blocked ? "action_required" : "information"); assert(!JSON.stringify(db.tables.portal_events).includes("PRIVATE"));
    const replay = await api.POST(request("POST", body)); assert.equal(replay.status, 200); assert.equal((await replay.json()).duplicate, true); assert.equal(db.tables.whs_forms.length, 1); assert.equal(db.tables.portal_events.length, 1);
  }
  for (const failure of ["event", "recipients", "directory", "lookup"]) {
    const db = database({ admin_emails: [] }, { users: failure === "recipients" ? [] : undefined, usersError: failure === "directory", error: c => failure === "event" && c.table === "portal_events" || failure === "lookup" && c.table === "admin_emails" ? { message: "PRIVATE_DATABASE_ERROR" } : null });
    const response = await load("app/api/whs-forms/route.js", accessFor(db), preMob).POST(request("POST", { form_type: "pre_mobilisation", title: "Checklist", details: validPreMob(true) }));
    assert.equal(response.status, 201); const data = await response.json(); assert.match(data.notificationWarning, /form was saved/); assert.match(data.notificationWarning, /do not proceed/); assert(!data.notificationWarning.includes("PRIVATE_DATABASE_ERROR")); assert.equal(db.tables.whs_forms.length, 1);
  }
});
await check("FW-06", "mirrored incidents forbid independent decisions and project authorised live source status", async () => {
  const db = database();
  assert.equal((await load("app/api/whs-forms/route.js", accessFor(db)).POST(request("POST", { form_type: "injury_incident", title: "Synthetic incident", details: { incidentType: "Injury" } }))).status, 201);
  const form = db.tables.whs_forms[0], mirror = db.tables.service_requests[0];
  form.id = mirror.details.whs_form_id = "00000000-0000-4000-8000-000000000099";
  const api = load("app/api/service-requests/[requestId]/route.js", accessFor(db, "admin", true));
  for (const action of ["approve", "decline", "close"]) assert.equal((await api.PATCH(request("PATCH", { action, loadedUpdatedAt: null }), args(mirror.id))).status, 409);
  const source = load("app/api/whs-forms/[formId]/route.js", accessFor(db, "admin", true));
  const manual = await source.PATCH(request("PATCH", { action: "actioned", review_note: "Control required" }), { params: { formId: form.id } });
  assert.equal(manual.status, 409); assert.equal((await manual.json()).code, "WHS_AUDIT_REQUIRED");
  assert.equal(form.status, "submitted");
  const list = await (await load("app/api/service-requests/route.js", accessFor(db, "admin", true)).GET(request())).json();
  assert.equal(list.requests[0].whsReview.status, "submitted"); assert.equal(list.summary.pending, 0); assert.equal(mirror.status, "submitted");
  const blocked = await (await load("app/api/service-requests/route.js", accessFor(db, "admin", true), { requirePortalResource: async (_, key) => key === "admin.whs_monitoring" ? Response.json({ error: "Denied" }, { status: 403 }) : null }).GET(request())).json();
  assert.equal(blocked.requests[0].whsReview.available, false); assert.equal(blocked.requests[0].whsReview.status, null);
});
await check("FW-07", "saved audits and closure projections reconcile idempotently without second decisions or events", async () => {
  let fail = true;
  const db = database({ whs_forms: [{ id: "form", title: "Synthetic assessment", created_by: "staff", status: "submitted", updated_at: version }], service_requests: [record({ request_type: "whs_incident", details: { whs_form_id: "form" } })] }, { error: c => fail && c.table === "whs_forms" && c.operation === "update" ? { message: "Synthetic projection failure" } : null });
  const api = load("app/api/whs-audits/route.js", accessFor(db, "admin", true));
  const payload = { form_id: "form", outcome: "fail", findings: "Missing control", corrective_action: "Record control", corrective_due: "2026-12-14" };
  const response = await api.POST(request("POST", payload)); assert.equal(response.status, 201); const initial = await response.json(); assert(initial.warning); assert.equal(db.tables.whs_forms[0].status, "submitted");
  assert.equal((await api.POST(request("POST", payload))).status, 409);
  fail = false;
  const eventsBefore = (db.tables.portal_events || []).length;
  const repair = await api.PATCH(request("PATCH", { action: "reconcile", audit_id: initial.audit.id, outcome: "pass" })); assert.equal(repair.status, 200); assert.equal((await repair.json()).reconciled, true); assert.equal(db.tables.whs_forms[0].status, "actioned"); assert.match(db.tables.whs_forms[0].review_note, /Missing control/); assert.equal(db.tables.whs_audits.length, 1); assert.equal(db.tables.whs_audits[0].outcome, "fail"); assert.equal(db.tables.portal_events.length, eventsBefore);
  assert.equal((await (await api.PATCH(request("PATCH", { action: "reconcile", audit_id: initial.audit.id }))).json()).replayed, true);
  fail = true;
  const close = await api.PATCH(request("PATCH", { audit_id: initial.audit.id, corrective_status: "closed" })); assert.equal(close.status, 200); assert((await close.json()).warning); assert.equal(db.tables.whs_audits[0].corrective_status, "closed");
  fail = false;
  const eventsAfterClose = db.tables.portal_events.length;
  assert.equal((await api.PATCH(request("PATCH", { audit_id: initial.audit.id, corrective_status: "closed" }))).status, 200); assert.equal(db.tables.whs_forms[0].status, "reviewed"); assert.equal(db.tables.portal_events.length, eventsAfterClose); assert.equal(db.tables.whs_audits.length, 1); assert.equal(db.tables.whs_audits[0].findings, payload.findings);
  const mirrorView = await (await load("app/api/service-requests/route.js", accessFor(db, "admin", true)).GET(request())).json(); assert.equal(mirrorView.requests[0].whsReview.status, "reviewed"); assert.equal(db.tables.service_requests[0].status, "submitted");
  db.tables.whs_audits.push({ ...initial.audit, id: "later-audit", audited_at: "2026-12-12T00:00:00Z" });
  assert.equal((await api.PATCH(request("PATCH", { action: "reconcile", audit_id: initial.audit.id }))).status, 409);
  assert.equal((await load("app/api/whs-audits/route.js", accessFor(db)).PATCH(request("PATCH", { action: "reconcile", audit_id: initial.audit.id }))).status, 403);
});

const React = require("react"), Module = require("node:module"), babel = require("next/dist/compiled/babel/core");
const render = require("react-dom/server").renderToStaticMarkup;
const session = { access_token: "synthetic", user: { id: "staff" } };
let currentHooks;
const ReactMock = { ...React,
  useState(initial) { const h = currentHooks, i = h.index++; if (!(i in h.slots)) h.slots[i] = typeof initial === "function" ? initial() : initial; return [h.slots[i], value => { h.slots[i] = typeof value === "function" ? value(h.slots[i]) : value; }]; },
  useRef(initial) { const h = currentHooks, i = h.index++; if (!(i in h.slots)) h.slots[i] = { current: initial }; return h.slots[i]; }, useEffect() {}, useCallback: fn => fn, useMemo: fn => fn(),
};
const nullChild = { __esModule: true, default: () => null };
function component(file) {
  const filename = path.join(root, file), m = new Module(filename); m.filename = filename; m.paths = Module._nodeModulePaths(root);
  m.require = spec => {
    if (spec === "react") return ReactMock;
    if (spec === "lucide-react") return new Proxy({}, { get: () => () => null });
    if (spec.endsWith("/AuthProvider")) return { useAuth: () => ({ session }) };
    if (spec.endsWith("/formSchemas")) return { FORM_SCHEMAS: { site_erp: { label: "SSERP" } }, FORM_GROUPS: [], whsFormDisplayTitle: (_, title) => title };
    if (spec.endsWith("/serviceRequestTypes")) return vm.runInNewContext(read("lib/serviceRequestTypes.js").replace(/^import .*;\n/gm, "").replace(/^export /gm, "") + "\n;({SERVICE_REQUEST_TYPES});", Object.fromEntries(["CalendarDays", "Globe", "GraduationCap", "LifeBuoy", "ListTodo", "Package"].map(name => [name, () => null])));
    if (spec.endsWith("/serviceRequestValidation.mjs")) return validation;
    if (spec.endsWith("/serviceRequestOverview.mjs")) return { getRequestStaffName: () => "Synthetic staff" };
    if (spec.endsWith("/formCardMeta")) return { CARD_META: {} };
    if (spec.endsWith("/formImageUploads")) return { createFormImageUploadManager: () => ({ cancelAll() {} }) };
    if (spec.endsWith(".module.css")) return { __esModule: true, default: {} };
    if (spec.startsWith("./")) return spec === "./WhsCorporateBrand" ? { WhsCorporateHeader: () => null, WhsCorporateFooter: () => null } : nullChild;
    if (spec.startsWith("@babel/runtime/")) return require("next/dist/compiled/" + spec);
    return require(spec);
  };
  m._compile(babel.transformSync(read(file), { presets: [[require.resolve("next/babel"), { "preset-env": { modules: "commonjs" } }]], filename, babelrc: false, configFile: false }).code, filename);
  const names = [...read(file).matchAll(/const (?:\[([\w]+),[^\]]+\]|([\w]+)) = use(?:State|Ref)\(/g)].map(match => match[1] || match[2]);
  const h = { slots: [], index: 0, render() { currentHooks = h; h.index = 0; h.tree = m.exports.default({}); return h.tree; }, html() { return render(h.render()); }, set(name, value) { const i = names.indexOf(name); assert(i >= 0, `Hook ${name} exists`); h.slots[i] = value; } };
  h.render(); return h;
}
function nodes(tree, predicate, out = []) {
  if (Array.isArray(tree)) { tree.forEach(node => nodes(node, predicate, out)); return out; }
  if (!React.isValidElement(tree)) return out;
  if (predicate(tree)) out.push(tree); nodes(tree.props.children, predicate, out); return out;
}
const text = tree => tree == null || typeof tree === "boolean" ? "" : Array.isArray(tree) ? tree.map(text).join("") : React.isValidElement(tree) ? text(tree.props.children) : String(tree);
const button = (h, label) => { const found = nodes(h.tree, n => n.type === "button" && text(n).includes(label))[0]; assert(found, `Control ${label} exists`); return found; };
const reply = (body, status = 200) => Response.json(body, { status });
const originalFetch = global.fetch, originalWindow = global.window;
try {
  global.fetch = noNetwork;
  global.window = { confirm: () => true, setTimeout: () => 1 };
  await check("FW-08", "history loading, each source failure, retained partial records and successful empty retry", async () => {
    const h = component("components/StaffForms.js"); h.set("view", "history");
    let html = h.html(); assert(html.includes("Loading submission history")); assert(!html.includes("Nothing submitted yet"));
    for (const failingSource of ["whs-forms", "first-aid-kit-checks"]) {
      h.set("whsHistory", [{ id: "retained", title: "Retained record", form_type: "hazard_report", created_at: version, status: "submitted" }]);
      h.set("historyState", { loading: false, loaded: false, error: "Initial history unavailable" }); h.render();
      global.fetch = async url => url.includes(failingSource) ? reply({ error: `Synthetic ${failingSource} failure` }, 503) : url.includes("whs-forms") ? reply({ forms: [{ id: "fresh", title: "Fresh record", form_type: "hazard_report", created_at: version, status: "actioned" }] }) : reply({ checks: [] });
      await button(h, "Retry submission history").props.onClick(); html = h.html();
      assert(html.includes(`Synthetic ${failingSource} failure`)); assert(html.includes('role="alert"')); assert(html.includes("Partial or previously loaded history")); assert(!html.includes("Nothing submitted yet"));
      assert(html.includes(failingSource === "whs-forms" ? "Retained record" : "Fresh record"));
      global.fetch = async url => reply(url.includes("whs-forms") ? { forms: [] } : { checks: [] });
      await button(h, "Retry submission history").props.onClick(); html = h.html(); assert(html.includes("Nothing submitted yet")); assert(!html.includes("Synthetic"));
    }
    // Delayed completion announces loading, and an older concurrent read cannot
    // overwrite a newer successful history refresh.
    h.set("historyState", { loading: false, loaded: false, error: "Retry" }); h.render();
    const pending = []; global.fetch = () => new Promise(resolve => pending.push(resolve));
    const oldLoad = button(h, "Retry submission history").props.onClick;
    const first = oldLoad(); assert(h.html().includes("Loading submission history"));
    global.fetch = async url => reply(url.includes("whs-forms") ? { forms: [] } : { checks: [] });
    await oldLoad(); pending[0](reply({ forms: [{ id: "stale", title: "STALE_RECORD", form_type: "hazard_report", created_at: version }] })); pending[1](reply({ checks: [] })); await first;
    assert(!h.html().includes("STALE_RECORD")); assert(h.html().includes("Nothing submitted yet"));
    h.set("historyState", { loading: false, loaded: false, error: "Retry identity" }); h.render();
    const waiting = []; global.fetch = () => new Promise(resolve => waiting.push(resolve)); const identityRead = button(h, "Retry submission history").props.onClick();
    session.user = { id: "different-staff" }; h.render(); waiting[0](reply({ forms: [{ id: "old-user", title: "OTHER_PERSON_RECORD", form_type: "hazard_report", created_at: version }] })); waiting[1](reply({ checks: [] })); await identityRead;
    assert(!h.html().includes("OTHER_PERSON_RECORD")); session.user = { id: "staff" };
  });
  await check("FW-05", "parent component surfaces saved-form warnings from bespoke form callbacks", async () => {
    const h = component("components/StaffForms.js"); h.set("view", "form"); h.set("activeKey", "pre_mobilisation"); h.render();
    const child = nodes(h.tree, n => typeof n.props.authFetch === "function")[0]; assert(child);
    global.fetch = async () => reply({ form: { id: "saved" }, notificationWarning: "Your form was saved. Notification delivery unavailable. Do not resubmit." }, 201);
    const response = await child.props.authFetch("POST", "/api/whs-forms", { form_type: "pre_mobilisation" }); assert.equal(response.status, 201); assert.equal((await response.json()).form.id, "saved");
    assert(h.html().includes("Notification delivery unavailable")); assert(h.html().includes('role="status"'));
    h.set("view", "hub"); assert(h.html().includes("Notification delivery unavailable"));
  });
  await check("FW-04", "staff withdrawal uses personal audience and the exact loaded version", async () => {
    const h = component("components/StaffServiceRequests.js"), row = record(); h.set("requests", [row]); h.set("loading", false); h.render();
    const calls = []; global.fetch = async (url, options) => { calls.push([url, options]); return options?.method === "PATCH" ? reply({ request: { ...row, status: "cancelled" } }) : reply({ requests: [] }); };
    await button(h, "Withdraw").props.onClick(); assert(calls[0][0].endsWith("request?scope=mine")); assert.equal(JSON.parse(calls[0][1].body).loadedUpdatedAt, version); assert.equal(calls[1][0], "/api/service-requests?scope=mine");
    h.set("requests", [{ ...row, locked: true }]); assert(!h.html().includes("Withdraw"));
  });
  await check("FW-06", "Service Desk renders WHS source status with no ordinary decision controls", async () => {
    const h = component("components/AdminServiceRequests.js"); h.set("requests", [record({ request_type: "whs_incident", details: { whs_form_id: "source" }, whsReview: { status: "actioned", available: true, href: "/?mode=whsmonitor" } })]); h.set("actionFor", "request");
    const html = h.html(); assert(html.includes("WHS source status")); assert(html.includes("actioned")); assert(html.includes("queue copy is read-only")); assert(!html.includes("> Approve")); assert(!html.includes("> Deny")); assert(!html.includes("Review &amp; action"));
    h.set("requests", [record()]); assert(h.html().includes("> Approve")); assert(h.html().includes("> Deny"));
  });
} finally { global.fetch = originalFetch; if (originalWindow === undefined) delete global.window; else global.window = originalWindow; }
console.log(`Forms integration: ${results.length} real-handler/domain/component checks passed; no live services, migrations, or writes.`);
