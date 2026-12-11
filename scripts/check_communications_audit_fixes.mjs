import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createRequire } from "node:module";
import { SERVICE_REQUEST_SCHEMA, isCalendarDate, serviceRequestPriority, validateServiceRequestDetails, validateServiceRequestSubmission } from "../lib/serviceRequestValidation.mjs";
import { auditFeedback } from "../lib/auditLog.js";

// Local, isolated fixtures only. No browser, network, production client or secrets.
const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
let passed = 0;
async function check(name, run) { await run(); passed += 1; console.log(`PASS ${name}`); }
const logs = [];
const quietConsole = { warn: (...args) => logs.push(args), error: (...args) => logs.push(args) };

async function route(path, access, extra = {}, exports = ["GET", "POST", "PATCH", "DELETE", "DATASETS", "DATASET_RESOURCES"]) {
  const source = (await read(path)).replace(/^import[\s\S]*?;\n/gm, "").replace(/^export \{[^\n]*\};?\n?/gm, "").replace(/^export /gm, "");
  const bindings = {
    Response, Request, URL, console: quietConsole,
    requireSession: async () => access,
    serverError: (error) => Response.json({ error: error.message || "Server error" }, { status: 500 }),
    requirePortalResource: async () => null,
    recordAudit: async () => {}, compactAuditRecord: (value) => value,
    auditFeedback,
    sendPortalEmail: async () => ({ sent: true }),
    resolveServiceRequestUsers: async () => [], serviceRequestUserName: () => "Staff member",
    listDirectoryUsers: async () => [{ id: "staff-a", name: "Alex", active: true }],
    serviceRequestPriority, validateServiceRequestSubmission, ...extra,
  };
  const names = exports.map((name) => `${name}: typeof ${name} === 'undefined' ? undefined : ${name}`).join(",");
  return vm.runInNewContext(`${source}\n;({${names}});`, bindings, { filename: path });
}

function database(tables = {}, options = {}) {
  const calls = [];
  const admin = {
    from(table) {
      const call = { table, operation: "read", filters: [] }; calls.push(call);
      let mode = "many";
      const query = {
        select(columns) { call.columns = columns; return query; },
        order() { return query; }, limit(value) { call.limit = value; return query; },
        eq(key, value) { call.filters.push((row) => row[key] === value); return query; },
        is(key, value) { call.filters.push((row) => (row[key] ?? null) === value); return query; },
        in(key, values) { call.filters.push((row) => values.includes(row[key])); return query; },
        or(expression) {
          call.or = expression;
          const match = /^status\.eq\.published,created_by\.eq\.(.+)$/.exec(expression);
          assert(match, "Unexpected notice visibility predicate");
          call.filters.push((row) => row.status === "published" || row.created_by === match[1]);
          return query;
        },
        insert(values) { call.operation = "insert"; call.values = values; return query; },
        update(values) { call.operation = "update"; call.values = values; return query; },
        upsert(values, settings) { call.operation = "upsert"; call.values = values; call.settings = settings; return query; },
        delete() { call.operation = "delete"; return query; },
        single() { mode = "one"; return query; }, maybeSingle() { mode = "one"; return query; },
        then(resolve, reject) {
          try {
            if (options.throwTable === table) throw new Error("Mock database unavailable");
            if (options.errorTable === table) return Promise.resolve({ data: null, error: { message: "Mock insert rejected", code: "23514" } }).then(resolve, reject);
            let rows = (tables[table] || []).filter((row) => call.filters.every((filter) => filter(row)));
            if (call.operation === "insert") rows = Array.isArray(call.values) ? call.values : [{ id: "saved-id", ...call.values }];
            if (call.operation === "update") rows = rows.map((row) => ({ ...row, ...call.values }));
            return Promise.resolve({ data: mode === "one" ? rows[0] || null : rows, error: null }).then(resolve, reject);
          } catch (error) { return Promise.reject(error).then(resolve, reject); }
        },
      };
      return query;
    },
    auth: { admin: {
      listUsers: async () => ({ data: { users: [{ id: "staff-a", email: "a@example.test" }, { id: "staff-b", email: "b@example.test" }] } }),
      getUserById: async (id) => ({ data: { user: { id, email: `${id}@example.test` } } }),
    } },
  };
  return { admin, calls };
}
const accessFor = (db, id = "staff-a", isAdmin = false) => ({ admin: db.admin, user: { id, email: `${id}@example.test` }, isAdmin });
const request = (method = "GET", body, url = "https://portal.example.test/api/fixture") => new Request(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
const noticePath = "app/api/notices/route.js";
const receiptPath = "app/api/notices/[noticeId]/route.js";
const creationPath = "app/api/service-requests/route.js";
const actionPath = "app/api/service-requests/[requestId]/route.js";
const exportPath = "app/api/admin/exports/route.js";
const noticeRows = [
  { id: "published-a", created_by: "staff-a", status: "published", body: "Public A", admin_note: "Private review A" },
  { id: "published-b", created_by: "staff-b", status: "published", body: "Public B", admin_note: "Private review B" },
  { id: "draft-a", created_by: "staff-a", status: "draft", body: "Private A" },
  { id: "draft-b", created_by: "staff-b", status: "draft", body: "Private B" },
  { id: "declined-a", created_by: "staff-a", status: "declined", admin_note: "Own decision A" },
  { id: "declined-b", created_by: "staff-b", status: "declined", admin_note: "Own decision B" },
  { id: "submitted-b", created_by: "staff-b", status: "submitted" },
  { id: "approved-b", created_by: "staff-b", status: "approved" },
];

for (const id of ["staff-a", "staff-b"]) await check(`RC-R01 ${id}: published-or-own visibility and private review notes`, async () => {
  const db = database({ notices: noticeRows, notice_receipts: [{ notice_id: "published-b", staff_user_id: "staff-a" }] });
  const api = await route(noticePath, accessFor(db, id));
  const response = await api.GET(request()); const body = await response.json();
  assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
  const expected = noticeRows.filter((row) => row.status === "published" || row.created_by === id).map((row) => row.id);
  assert.deepEqual(body.notices.map((row) => row.id), expected);
  assert.equal(body.notices.find((row) => row.created_by !== id).admin_note, null);
  assert(db.calls.find((call) => call.table === "notices").or);
  assert.equal(body.notices.find((row) => row.id === "published-b").has_receipt, id === "staff-a");
});
await check("RC-R01 administrator review remains unrestricted with historical receipt counts", async () => {
  const db = database({ notices: noticeRows, notice_receipts: [{ notice_id: "published-b", staff_user_id: "staff-a" }] });
  const api = await route(noticePath, accessFor(db, "administrator", true));
  const body = await (await api.GET(request())).json();
  assert.equal(body.notices.length, noticeRows.length);
  assert.equal(body.notices[1].admin_note, "Private review B"); assert.equal(body.notices[1].read_count, 1);
  assert.equal(db.calls[0].or, undefined);
});
await check("RC-R01 notice errors and unauthorised responses are private/no-store", async () => {
  const db = database({}, { errorTable: "notices" });
  const api = await route(noticePath, accessFor(db));
  assert.equal((await api.GET(request())).headers.get("cache-control"), "private, no-store");
  const unauthorised = await route(noticePath, { error: Response.json({ error: "Session required" }, { status: 401 }) });
  const response = await unauthorised.GET(request()); assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const throwing = await route(noticePath, accessFor(database({}, { throwTable: "notices" })));
  assert.equal((await throwing.GET(request())).headers.get("cache-control"), "private, no-store");
});
await check("RC-R06 unpublished/missing receipts never write, including for owners and admins", async () => {
  for (const [id, isAdmin] of [["staff-a", false], ["staff-b", false], ["administrator", true]]) {
    for (const noticeId of ["draft-a", "declined-b", "submitted-b", "approved-b", "missing"]) {
      const db = database({ notices: noticeRows }); const api = await route(receiptPath, accessFor(db, id, isAdmin));
      assert.equal((await api.POST(request("POST"), { params: { noticeId } })).status, 404);
      assert(!db.calls.some((call) => call.table === "notice_receipts"));
    }
  }
});
await check("RC-R06 explicit published receipt remains recipient-scoped and idempotent", async () => {
  const db = database({ notices: noticeRows }); const api = await route(receiptPath, accessFor(db));
  for (let index = 0; index < 2; index += 1) assert.equal((await api.POST(request("POST"), { params: { noticeId: "published-b" } })).status, 200);
  const inserts = db.calls.filter((call) => call.table === "notice_receipts");
  assert.equal(inserts.length, 2);
  assert.deepEqual(plain(inserts[0].values), { notice_id: "published-b", staff_user_id: "staff-a" });
  assert.equal(inserts[0].settings.ignoreDuplicates, true);
});
await check("RC-R06 list-load and compact rendering do not automatically mark notices seen", async () => {
  const source = await read("components/Noticeboard.js");
  assert.doesNotMatch(source, /notices\.filter\([\s\S]*?\.forEach\(/);
  assert.match(source, /onClick=\{\(\) => markSeen\(n\.id\)\}/); assert.match(source, /Mark as seen/);
  assert.match(source, /Includes historical automatic receipts/);
  const parser = createRequire(import.meta.url)("@babel/parser");
  const ast = parser.parse(source, { sourceType: "module", plugins: ["jsx"] });
  let effects = 0;
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (node.type === "CallExpression" && node.callee?.name === "useEffect") {
      effects += 1; assert.doesNotMatch(source.slice(node.start, node.end), /POST|markSeen/);
    }
    for (const value of Object.values(node)) { if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === "object") walk(value); }
  }
  walk(ast); assert.equal(effects, 1);
});

await check("RC-R03 every equipment label and ordinary task priority maps explicitly", () => {
  for (const [label, priority] of [["Routine", "normal"], ["Required soon", "high"], ["Urgent safety or delivery need", "urgent"], ["Low", "low"], ["Normal", "normal"], ["High", "high"], ["Urgent", "urgent"]]) assert.equal(serviceRequestPriority(label), priority);
  assert.equal(serviceRequestPriority("invented"), null);
});
const valid = {
  leave: { leave_type: "Annual leave", start_date: "2026-12-10", end_date: "2026-12-11" },
  training: { course: "Accreditation", business_benefit: "Maintain skills" },
  equipment: { item: "GPS", project_or_use: "Field surveys", priority: "Routine" },
  task: { project_related: "No", category: "Mapping", estimated_hours: "0", priority: "High", task_details: "Prepare map" },
  other: { priority: "Normal", request_details: "Support required" },
  remote_issue: { issue_type: "Handover", priority: "Urgent", issue_details: "Arrange coverage" },
};
await check("RC-R07 server schema agrees with every current form field/option", async () => {
  const source = (await read("lib/serviceRequestTypes.js")).replace(/^import[^\n]*\n/gm, "").replace("export const", "const");
  const types = vm.runInNewContext(`${source}\n;SERVICE_REQUEST_TYPES`, Object.fromEntries(["CalendarDays", "Globe", "GraduationCap", "LifeBuoy", "ListTodo", "Package"].map((key) => [key, null])));
  assert.deepEqual(Object.keys(SERVICE_REQUEST_SCHEMA).sort(), Object.keys(types).sort());
  for (const [type, metadata] of Object.entries(types)) {
    assert.deepEqual(Object.keys(SERVICE_REQUEST_SCHEMA[type]).sort(), plain(metadata.fields.map((field) => field.id).sort()));
    for (const field of metadata.fields) {
      const rule = SERVICE_REQUEST_SCHEMA[type][field.id]; assert.equal(rule.required, Boolean(field.required), `${type}.${field.id} required`);
      assert.equal(rule.type, field.type === "textarea" ? "text" : field.type || "text");
      if (field.options) assert.deepEqual(rule.options, plain(field.options));
    }
  }
});
await check("RC-R07 required fields and all valid request types", () => {
  for (const [type, details] of Object.entries(valid)) {
    assert.equal(validateServiceRequestDetails(type, details), null);
    assert(validateServiceRequestDetails(type, {}));
    for (const [key, rule] of Object.entries(SERVICE_REQUEST_SCHEMA[type])) if (rule.required) {
      const missing = { ...details }; delete missing[key]; assert(validateServiceRequestDetails(type, missing), `${type}.${key} required`);
    }
  }
  assert(validateServiceRequestDetails("leave", [])); assert(validateServiceRequestDetails("leave", null));
});
await check("RC-R07 real calendar dates, leap years, order, finite non-negative numbers and options", () => {
  for (const value of ["2026-02-29", "2026-04-31", "2026-13-01", "2026-01-00", "0000-01-01", "not a date", 20261210]) assert.equal(isCalendarDate(value), false);
  assert.equal(isCalendarDate("2028-02-29"), true);
  assert(validateServiceRequestDetails("leave", { ...valid.leave, end_date: "2026-12-09" }));
  assert.equal(validateServiceRequestDetails("leave", { ...valid.leave, end_date: valid.leave.start_date }), null);
  assert(validateServiceRequestDetails("leave", { ...valid.leave, leave_type: "Invented" }));
  for (const estimated_hours of [-1, "-1", "Infinity", "NaN", {}, true]) assert(validateServiceRequestDetails("task", { ...valid.task, estimated_hours }));
  assert.equal(validateServiceRequestDetails("task", { ...valid.task, estimated_hours: 0 }), null);
  assert(validateServiceRequestDetails("training", { ...valid.training, preferred_date: "2026-02-30" }));
  assert(validateServiceRequestSubmission({ request_type: "task", details: valid.task, dueDate: "2026-02-30" }));
  assert(validateServiceRequestSubmission({ request_type: "task", details: valid.task, priority: "invented" }));
  assert(validateServiceRequestSubmission({ request_type: "task", details: valid.task, estimatedHours: -2 }));
  assert(validateServiceRequestSubmission({ request_type: "leave", details: { ...valid.leave, due_date: "2026-02-30" } }));
  assert(validateServiceRequestSubmission({ request_type: "leave", details: { ...valid.leave, estimated_hours: "-1" } }));
  assert(validateServiceRequestSubmission({ request_type: "leave", details: { ...valid.leave, priority: "invented" } }));
});
await check("RC-R07 invalid direct requests stop before insertion", async () => {
  for (const details of [{}, [], { ...valid.leave, end_date: "2026-12-09" }, { ...valid.leave, start_date: "2026-02-30" }, { ...valid.leave, leave_type: "Invented" }]) {
    const db = database(); const api = await route(creationPath, accessFor(db));
    const response = await api.POST(request("POST", { request_type: "leave", title: "Leave request", details }));
    assert.equal(response.status, 400); assert(!db.calls.some((call) => call.operation === "insert"));
  }
});
await check("RC-R03/07 future request inserts preserve detail labels, workflow, zero hours and retry replay", async () => {
  for (const [label, priority] of [["Routine", "normal"], ["Required soon", "high"], ["Urgent safety or delivery need", "urgent"]]) {
    const db = database(); const api = await route(creationPath, accessFor(db));
    const response = await api.POST(request("POST", { request_type: "equipment", title: "Field equipment", details: { ...valid.equipment, priority: label } }));
    assert.equal(response.status, 201); const body = await response.json();
    assert.equal(body.request.priority, priority); assert.equal(body.request.details.priority, label); assert.equal(body.request.status, "submitted");
  }
  const db = database(); const api = await route(creationPath, accessFor(db));
  const body = await (await api.POST(request("POST", { request_type: "task", title: "Mapping task", details: { ...valid.task, estimated_hours: 0 }, estimatedHours: 0 }))).json();
  assert.equal(body.request.estimated_hours, 0);
  const historical = { id: "original", created_by: "staff-a", submission_key: "retry", status: "approved", details: {} };
  const replayDb = database({ service_requests: [historical] }); const replay = await route(creationPath, accessFor(replayDb));
  const result = await (await replay.POST(request("POST", { request_type: "leave", title: "Retry unchanged", details: {}, submissionKey: "retry" }))).json();
  assert.equal(result.replayed, true); assert.equal(result.request.status, "approved"); assert(!replayDb.calls.some((call) => call.operation === "insert"));
});

await check("RC-R02 submission event failures preserve the saved request and independently attempt receipt emails", async () => {
  for (const options of [{ errorTable: "portal_events" }, { throwTable: "portal_events" }]) {
    const db = database({ admin_emails: [{ email: "a@example.test" }] }, options); let emails = 0;
    const api = await route(creationPath, accessFor(db), { sendPortalEmail: async () => { emails += 1; return { sent: true }; } });
    const response = await api.POST(request("POST", { request_type: "leave", title: "Leave request", details: valid.leave })); const body = await response.json();
    assert.equal(response.status, 201); assert.equal(body.request.status, "submitted"); assert.equal(emails, 2);
    assert.match(body.notificationWarning, /request was saved.*Administrator portal notifications/);
    assert.equal(db.calls.find((call) => call.table === "portal_events").values[0].severity, "action_required");
  }
});
await check("RC-R02 submission email failures are warnings rather than failed business saves", async () => {
  const db = database({ admin_emails: [{ email: "a@example.test" }] });
  const api = await route(creationPath, accessFor(db), { sendPortalEmail: async () => ({ sent: false, reason: "not_configured" }) });
  const response = await api.POST(request("POST", { request_type: "training", title: "Accreditation", details: valid.training })); const body = await response.json();
  assert.equal(response.status, 201); assert.match(body.notificationWarning, /administrator emails were not sent/); assert.match(body.notificationWarning, /receipt email was not sent/);
});

const existing = { id: "request-id", created_by: "staff-a", title: "Leave request", status: "submitted", locked: false, decision_status: null };
await check("RC-R02 denial event errors warn while decision, reviewer, audit and email attempt remain saved", async () => {
  for (const options of [{ errorTable: "portal_events" }, { throwTable: "portal_events" }]) {
    const db = database({ service_requests: [existing] }, options); let emails = 0; let audits = 0;
    const api = await route(actionPath, accessFor(db, "administrator", true), { sendPortalEmail: async () => { emails += 1; return { sent: true }; }, recordAudit: async () => { audits += 1; } });
    const response = await api.PATCH(request("PATCH", { action: "decline", note: "Review complete", loadedUpdatedAt: existing.updated_at ?? null }), { params: { requestId: existing.id } });
    const body = await response.json(); assert.equal(response.status, 200); assert.equal(body.request.status, "declined");
    assert.equal(body.request.decision_status, "declined"); assert.equal(body.request.reviewed_by, "administrator"); assert(body.request.reviewed_at);
    assert.match(body.notificationWarning, /decision was saved.*portal notification/); assert.equal(emails, 1); assert.equal(audits, 1);
    assert.equal(db.calls.find((call) => call.table === "portal_events").values.severity, "action_required");
  }
});
await check("RC-R02 successful notifications and email failures are reported honestly", async () => {
  for (const sent of [true, false, "throw"]) {
    const db = database({ service_requests: [existing] });
    const api = await route(actionPath, accessFor(db, "administrator", true), { sendPortalEmail: async () => { if (sent === "throw") throw new Error("Provider unavailable"); return { sent }; } });
    const response = await api.PATCH(request("PATCH", { action: "approve", loadedUpdatedAt: existing.updated_at ?? null }), { params: { requestId: existing.id } }); const body = await response.json();
    assert.equal(response.status, 200); assert.equal(body.request.status, "approved");
    if (sent === true) assert.equal(body.notificationWarning, undefined); else assert.match(body.notificationWarning, /email/);
  }
});
await check("RC-R02 existing request ownership and final/locked transitions remain enforced", async () => {
  for (const record of [{ ...existing, locked: true }, { ...existing, status: "closed" }, { ...existing, status: "cancelled" }]) {
    const db = database({ service_requests: [record] }); const api = await route(actionPath, accessFor(db, "administrator", true));
    assert.equal((await api.PATCH(request("PATCH", { action: "approve", loadedUpdatedAt: existing.updated_at ?? null }), { params: { requestId: existing.id } })).status, 409);
    assert(!db.calls.some((call) => call.operation === "update"));
  }
  const db = database({ service_requests: [existing] }); const api = await route(actionPath, accessFor(db, "staff-b"));
  assert.equal((await api.PATCH(request("PATCH", { action: "cancel", loadedUpdatedAt: existing.updated_at ?? null }), { params: { requestId: existing.id } })).status, 403);
});
for (const options of [{ errorTable: "portal_events" }, { throwTable: "portal_events" }]) await check(`RC-R02 quote assignment saved with ${options.errorTable ? "insert error" : "thrown error"} warning`, async () => {
  const db = database({}, options); const api = await route("app/api/quote-drafts/route.js", accessFor(db, "administrator", true));
  const response = await api.POST(request("POST", { clientName: "Client", assignedTo: "staff-a" })); const body = await response.json();
  assert.equal(response.status, 201); assert.equal(body.draft.assigned_to, "staff-a"); assert.equal(body.draft.status, "awaiting_contact");
  assert.match(body.notificationWarning, /enquiry was saved/); assert.equal(db.calls.find((call) => call.table === "portal_events").values.severity, "action_required");
});
await check("RC-R02 quote reassignment retains its workflow and returns a delivery warning", async () => {
  const current = { id: "quote-id", assigned_to: "staff-b", client_name: "Client", status: "awaiting_contact" };
  const db = database({ quote_drafts: [current] }, { errorTable: "portal_events" });
  const api = await route("app/api/quote-drafts/[draftId]/route.js", accessFor(db, "administrator", true));
  const response = await api.PATCH(request("PATCH", { action: "save", clientName: "Client", assignedTo: "staff-a" }), { params: { draftId: current.id } }); const body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.draft.status, "awaiting_contact"); assert.equal(body.draft.assigned_to, "staff-a"); assert(body.notificationWarning);
});
await check("RC-R02 repaired event emitters comply with the checked-in severity constraint", async () => {
  const sql = await read("sql/2026-08-27-portal-events.sql");
  const allowed = [...sql.match(/check \(severity[^\n]+/)[0].matchAll(/'([a-z_]+)'::text/g)].map((match) => match[1]);
  for (const path of [creationPath, actionPath, "app/api/quote-drafts/route.js", "app/api/quote-drafts/[draftId]/route.js"]) {
    const source = await read(path); assert.doesNotMatch(source, /severity: [^\n]*"action"|"service_request_declined", "action"/);
    for (const match of source.matchAll(/severity: "([a-z_]+)"/g)) assert(allowed.includes(match[1]));
  }
  assert(allowed.includes("action_required"));
  for (const path of ["components/AdminServiceRequests.js", "components/QuoteDraftWorkspace.js"]) assert.match(await read(path), /notificationWarning/);
});

const resourceKeys = {
  projects: "admin.projects", activities: "admin.projects", schedule: "admin.projects", allocations: "admin.projects", closeouts: "admin.projects", improvements: "admin.projects",
  service_requests: "admin.service_requests", whs_forms: "admin.whs_monitoring", regulatory_sources: "admin.regulatory_watch.source_health",
};
await check("RC-R08 every operational export checks its domain grant before any dataset read", async () => {
  for (const [dataset, expectedKey] of Object.entries(resourceKeys)) {
    const db = database(); let actualKey;
    const api = await route(exportPath, accessFor(db, "denied-administrator", true), { requirePortalResource: async (access, key) => { actualKey = key; assert.equal(access.user.id, "denied-administrator"); return Response.json({ error: "Explicit resource denial" }, { status: 403 }); } });
    const response = await api.GET(request("GET", undefined, `https://portal.example.test/api/admin/exports?dataset=${dataset}`));
    assert.equal(response.status, 403); assert.equal(actualKey, expectedKey); assert.equal(db.calls.length, 0);
  }
});
await check("RC-R08 administrator and own-property dataset allow-lists remain enforced", async () => {
  const db = database(); const staff = await route(exportPath, accessFor(db));
  assert.equal((await staff.GET(request())).status, 403);
  const api = await route(exportPath, accessFor(db, "administrator", true));
  assert.deepEqual(Object.keys(api.DATASETS).sort(), Object.keys(resourceKeys).sort());
  for (const dataset of ["invented", "constructor", "__proto__", "toString"]) assert.equal((await api.GET(request("GET", undefined, `https://portal.example.test/api/admin/exports?dataset=${dataset}`))).status, 400);
  assert.equal(db.calls.length, 0);
});
function parseCsv(csv) {
  const rows = []; let row = [], value = "", quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (char === '"') { if (quoted && csv[index + 1] === '"') { value += '"'; index += 1; } else quoted = !quoted; }
    else if (char === "," && !quoted) { row.push(value); value = ""; }
    else if (char === "\r" && csv[index + 1] === "\n" && !quoted) { row.push(value); rows.push(row); row = []; value = ""; index += 1; }
    else value += char;
  }
  row.push(value); rows.push(row); return rows;
}
await check("RC-R04 structured closeout CSV retains legacy content, revisions and submission/locking provenance", async () => {
  const record = { id: "closeout-id", project_id: "project-id", status: "closed", delivery_summary: 'Legacy summary, "quoted"', lessons_learned: "Legacy lesson", report_data: { summary: "Current master report\nwith detail", achievements: ["Saved structured content"] }, report_revision: 9, review_round: 2, initiated_at: "2026-12-01T01:00:00Z", locked_at: "2026-12-09T01:00:00Z", locked_by: "reviewer", approved_at: "2026-12-10T01:00:00Z", approved_by: "reviewer", archived_at: null };
  const db = database({ project_closeouts: [record] }); const api = await route(exportPath, accessFor(db, "administrator", true));
  const response = await api.GET(request("GET", undefined, "https://portal.example.test/api/admin/exports?dataset=closeouts"));
  assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
  const [columns, values] = parseCsv(await response.text()); const row = Object.fromEntries(columns.map((key, index) => [key, values[index]]));
  assert.equal(row.delivery_summary, record.delivery_summary); assert.equal(row.lessons_learned, "Legacy lesson");
  assert.deepEqual(JSON.parse(row.report_data), record.report_data); assert.equal(row.report_revision, "9"); assert.equal(row.review_round, "2");
  assert.equal(row.locked_at, record.locked_at); assert.equal(row.approved_at, record.approved_at); assert.equal(row.locked_by, "reviewer");
  assert.equal(db.calls[0].limit, 2000); assert.match(db.calls[0].columns, /report_data/);
  assert.match(await read("sql/2026-11-03-project-close-report.sql"), /update public\.project_closeouts set locked_at = t, locked_by = p_actor_id/);
});
await check("Communications changed JS/JSX files parse using the installed parser", async () => {
  const parser = createRequire(import.meta.url)("@babel/parser");
  for (const path of [noticePath, receiptPath, creationPath, actionPath, exportPath, "app/api/quote-drafts/route.js", "app/api/quote-drafts/[draftId]/route.js", "components/Noticeboard.js", "components/StaffServiceRequests.js", "components/AdminServiceRequests.js", "components/QuoteDraftWorkspace.js", "lib/serviceRequestValidation.mjs"]) parser.parse(await read(path), { sourceType: "module", plugins: ["jsx"] });
});
console.log(`Communications audit fixes: ${passed} targeted fixture groups passed. No live calls or writes.`);
