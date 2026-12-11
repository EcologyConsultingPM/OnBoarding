#!/usr/bin/env node
"use strict";
// Compile shipped routes, components and their local domain helpers. Only
// authentication/permissions, email, database and React hook runtime are isolated.
// Never replace recordAudit, auditFeedback, auditEcado, closeEscalation or a tested handler.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Module } = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const babel = require("next/dist/compiled/babel/core");
const root = path.resolve(__dirname, "..");
const originalFetch = global.fetch;
const originalWindow = global.window;
const originalWarn = console.warn, originalError = console.error;
const compiled = new Set();
const privateError = "PRIVATE_STORE_DETAILS_not_for_client";
const stamp = "2026-12-11T00:00:00.000Z";
const staffId = "00000000-0000-4000-8000-000000000001";
const adminId = "00000000-0000-4000-8000-000000000002";
const users = [{ id: staffId, email: "staff@ecologyconsulting.au", user_metadata: { full_name: "Fixture staff" } }, { id: adminId, email: "admin@ecologyconsulting.au", user_metadata: { full_name: "Fixture administrator" } }];
let access, denied = null, db, hooks, emailFails = false, groups = 0;
const auth = { session: { access_token: "isolated-token", user: users[0] } };
const clone = value => structuredClone(value);
const pass = message => { groups++; console.log(`PASS ${groups}: ${message}`); };
const request = (method, body, query = "") => new Request(`https://isolated.invalid/api/check${query}`, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const node = extra => ({ id: "node", title: "Field learning", node_type: "item", content_type: "learning_module", visibility: "staff", approval_status: "approved", locked: false, archived_at: null, updated_at: stamp, ...extra });
const assignment = extra => ({ id: "assignment", node_id: "node", user_id: staffId, assigned_by: adminId, status: "assessed", locked: false, archived_at: null, updated_at: stamp, ld_nodes: node(), ...extra });
const service = extra => ({ id: "request", created_by: staffId, title: "Equipment request", request_type: "other", details: { priority: "Normal", request_details: "Replacement field equipment" }, status: "submitted", locked: false, archived_at: null, updated_at: stamp, created_at: stamp, ...extra });
function database(initial = {}) {
  const tables = clone(initial), calls = [], faults = {};
  let nextId = 0;
  function from(table) {
    const op = { table, action: "select", filters: [], values: null, single: false, columns: null };
    const q = {
      select(columns) { op.columns = columns; return q; },
      eq(key, value) { op.filters.push(row => row[key] === value); return q; },
      neq(key, value) { op.filters.push(row => row[key] !== value); return q; },
      is(key, value) { op.filters.push(row => (row[key] ?? null) === value); return q; },
      in(key, values) { op.filters.push(row => values.includes(row[key])); return q; },
      not(key, _operator, value) { op.filters.push(row => row[key] !== value); return q; },
      order(key, options) { op.order = [key, options?.ascending !== false]; return q; },
      limit(max) { op.max = max; return q; }, range(start, end) { op.range = [start, end]; return q; },
      insert(values) { op.action = "insert"; op.values = clone(values); return q; },
      update(values) { op.action = "update"; op.values = clone(values); return q; },
      upsert(values) { op.action = "upsert"; op.values = clone(values); return q; },
      single() { op.single = true; return q; }, maybeSingle() { op.single = true; return q; },
      then(resolve, reject) { return Promise.resolve().then(() => {
        calls.push({ table, action: op.action, values: clone(op.values) });
        const fault = faults[`${table}:${op.action}`];
        if (fault === "throw") throw new Error(privateError);
        if (fault === "returned") return { data: null, error: { message: table.endsWith("audit_log") ? privateError : `Synthetic ${table} store unavailable`, code: "isolated" } };
        const rows = tables[table] ||= [];
        let found = rows.filter(row => op.filters.every(filter => filter(row)));
        if (op.action === "insert" || op.action === "upsert") {
          found = (Array.isArray(op.values) ? op.values : [op.values]).map(value => ({ id: `saved-${++nextId}`, updated_at: stamp, ...clone(value) }));
          rows.push(...found);
        }
        if (op.action === "update") found.forEach(row => Object.assign(row, clone(op.values)));
        if (op.order) { const [key, ascending] = op.order; found.sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1)); }
        const count = found.length;
        if (op.max != null) found = found.slice(0, op.max);
        if (op.range) found = found.slice(op.range[0], op.range[1] + 1);
        return { data: clone(op.single ? found[0] || null : found), count, error: null };
      }).then(resolve, reject); },
    };
    return q;
  }
  const client = { from,
    auth: { admin: { listUsers: async () => ({ data: { users: clone(users) }, error: null }), getUserById: async id => ({ data: { user: clone(users.find(user => user.id === id)) }, error: null }) } },
    rpc: async (name, args) => {
      calls.push({ table: name, action: "rpc", values: clone(args) });
      const fault = faults[`${name}:rpc`];
      if (fault === "throw") throw new Error(privateError);
      if (fault === "returned") return { data: null, error: { code: "PGRST202", message: privateError } };
      if (name === "learning_delete_unused_draft") { const current = tables.ld_nodes.find(row => row.id === args.p_node_id); tables.ld_nodes = tables.ld_nodes.filter(row => row.id !== args.p_node_id); return { data: clone(current), error: null }; }
      if (name === "ensure_quote_draft_project") { tables.quote_draft_projects = [{ id: "bridge", quote_id: "quote", project_id: "project", status: "pending_review" }]; return { data: [{ id: "bridge" }], error: null }; }
      throw new Error(`Unisolated RPC ${name}`);
    },
  };
  return { client, tables, calls, faults };
}
function reset(seed = {}, isAdmin = true) {
  db = database({ admin_emails: [{ email: users[1].email }], ecado_viewers: [{ email: users[0].email, full_name: "Fixture viewer", revoked_at: null }], ...seed });
  denied = null; emailFails = false;
  access = { admin: db.client, user: isAdmin ? users[1] : users[0], isAdmin };
  return db;
}
const cache = new Map();
function load(file) {
  file = path.resolve(root, file);
  if (cache.has(file)) return cache.get(file).exports;
  const mod = new Module(file, module); mod.filename = file; mod.paths = Module._nodeModulePaths(path.dirname(file));
  cache.set(file, mod);
  const nativeRequire = mod.require.bind(mod);
  mod.require = spec => {
    if (spec === "react") return hooks || React;
    if (spec === "@supabase/supabase-js") return { createClient: () => db.client };
    if (spec.endsWith("/serverAuth")) return { requireSession: async () => access, serverError: () => Response.json({ error: "Unexpected server error" }, { status: 500 }) };
    if (spec.endsWith("/portalVisibility")) return { requirePortalResource: async () => denied, isPrimaryAdministrator: () => access.isAdmin };
    if (spec.endsWith("/transactionalEmail")) return { sendPortalEmail: async () => ({ sent: !emailFails }) };
    if (spec.endsWith("/AuthProvider")) return { useAuth: () => auth };
    if (spec.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_target, key) => String(key) }) };
    if (spec.startsWith(".")) {
      const base = path.resolve(path.dirname(file), spec);
      const resolved = [base, `${base}.js`, `${base}.mjs`, `${base}/index.js`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      assert.ok(resolved, `Resolve local dependency ${spec} of ${file}`);
      if (/\.(js|mjs)$/.test(resolved)) return load(resolved);
    }
    return nativeRequire(spec);
  };
  const code = babel.transformSync(fs.readFileSync(file, "utf8"), { filename: file, babelrc: false, configFile: false,
    parserOpts: { plugins: ["importAttributes"] },
    presets: [[require("next/dist/compiled/babel/preset-react"), { runtime: "automatic" }]],
    plugins: [require("next/dist/compiled/babel/plugin-transform-modules-commonjs")],
  }).code;
  compiled.add(path.relative(root, file));
  mod._compile(code, file);
  return mod.exports;
}
const routes = {
  service: "app/api/service-requests/route.js", decision: "app/api/service-requests/[requestId]/route.js",
  assignments: "app/api/learning-assignments/route.js", assignment: "app/api/learning-assignments/[assignmentId]/route.js",
  whs: "app/api/whs-audits/route.js", capacity: "app/api/admin/staff-capacity/route.js", node: "app/api/ld/[nodeId]/route.js",
  categories: "app/api/quote-deliverable-categories/route.js", deliverables: "app/api/quote-pipeline/[quoteId]/deliverables/route.js",
  bridge: "app/api/quote-pipeline/[quoteId]/draft-project/route.js", support: "app/api/psychosocial-support/route.js",
  restricted: "app/api/admin/restricted-workflows/route.js", ecado: "app/api/ecado/escalations/close/route.js",
};
const scenarios = [
  { name: "personal request submission", route: "service", method: "POST", body: { request_type: "other", title: "Field equipment", details: { priority: "Normal", request_details: "Replacement equipment" } }, query: "?scope=mine", seed: {}, admin: false, record: "request", table: "service_requests", mutation: "insert", notification: true },
  ...["approve", "decline", "close", "cancel"].map(action => ({ name: `request ${action}`, route: "decision", method: "PATCH", body: { action, loadedUpdatedAt: stamp }, query: action === "cancel" ? "?scope=mine" : "", args: { params: { requestId: "request" } }, seed: { service_requests: [service()] }, admin: action !== "cancel", record: "request", table: "service_requests", mutation: "update", expectedStatus: { approve: "approved", decline: "declined", close: "closed", cancel: "cancelled" }[action], notification: action !== "cancel" })),
  { name: "learning assignment", route: "assignments", method: "POST", body: { nodeId: "node", userId: staffId }, seed: { ld_nodes: [node()] }, record: "assignment", table: "learning_assignments", mutation: "insert", notification: true },
  { name: "competency verification", route: "assignment", method: "PATCH", body: { action: "verify", note: "Verified field scope", loadedUpdatedAt: stamp }, args: { params: { assignmentId: "assignment" } }, seed: { learning_assignments: [assignment()] }, record: "assignment", table: "learning_assignments", mutation: "update", expectedStatus: "competency_verified", notification: true },
  { name: "WHS audit decision", route: "whs", method: "POST", body: { form_id: "form", outcome: "fail", findings: "Site access risk", corrective_action: "Verify access", corrective_due: "2026-12-18" }, seed: { whs_forms: [{ id: "form", title: "Field WHS", created_by: staffId, status: "submitted" }] }, record: "audit", auditField: "auditTrail", table: "whs_audits", mutation: "insert", whs: true, notification: true },
  { name: "WHS corrective closure", route: "whs", method: "PATCH", body: { audit_id: "audit", corrective_status: "closed" }, seed: { whs_audits: [{ id: "audit", form_id: "form", outcome: "fail", corrective_status: "open", corrective_action: "Verify access", audited_at: stamp, auditor_id: adminId }], whs_forms: [{ id: "form", created_by: staffId, status: "actioned", title: "Field WHS" }] }, record: "audit", auditField: "auditTrail", table: "whs_audits", mutation: "update", whs: true, notification: true },
  { name: "WHS saved projection reconciliation", route: "whs", method: "PATCH", body: { audit_id: "audit", action: "reconcile" }, seed: { whs_audits: [{ id: "audit", form_id: "form", outcome: "pass", corrective_status: "none", audited_at: stamp, auditor_id: adminId }], whs_forms: [{ id: "form", created_by: staffId, status: "submitted", title: "Field WHS" }] }, record: "audit", auditField: "auditTrail", table: "whs_forms", mutation: "update", reconcile: true },
  { name: "capacity approved leave", route: "capacity", method: "POST", body: { action: "create_approved_leave", staffUserId: staffId, leaveType: "annual_leave", startDate: "2026-12-14", endDate: "2026-12-15" }, seed: {}, record: "leave", table: "service_requests", mutation: "insert", notification: true },
  { name: "unused learning draft deletion", route: "node", method: "DELETE", body: { loadedUpdatedAt: stamp }, args: { params: { nodeId: "node" } }, seed: { ld_nodes: [node({ approval_status: "draft" })] }, table: "learning_delete_unused_draft", mutation: "rpc", deleted: true },
  { name: "category creation", route: "categories", method: "POST", body: { label: "Field report" }, seed: {}, record: "category", table: "quote_deliverable_categories", mutation: "insert" },
  { name: "category lock", route: "categories", method: "PATCH", body: { id: "category", action: "lock" }, seed: { quote_deliverable_categories: [{ id: "category", label: "Field report", locked: false }] }, record: "category", table: "quote_deliverable_categories", mutation: "update" },
  { name: "quote deliverable creation", route: "deliverables", method: "POST", body: { title: "Field report" }, args: { params: { quoteId: "quote" } }, seed: { quote_pipeline: [{ id: "quote", superseded: false }] }, record: "deliverable", table: "quote_deliverables", mutation: "insert" },
  { name: "quote deliverable lock", route: "deliverables", method: "PATCH", body: { id: "deliverable", action: "lock" }, args: { params: { quoteId: "quote" } }, seed: { quote_deliverables: [{ id: "deliverable", quote_id: "quote", locked: false }] }, record: "deliverable", table: "quote_deliverables", mutation: "update" },
  { name: "draft project creation", route: "bridge", method: "POST", body: { action: "create" }, args: { params: { quoteId: "quote" } }, seed: {}, record: "draftProject", table: "ensure_quote_draft_project", mutation: "rpc" },
  { name: "draft project approval", route: "bridge", method: "POST", body: { action: "approve", note: "Reviewed scope" }, args: { params: { quoteId: "quote" } }, seed: { quote_draft_projects: [{ id: "bridge", quote_id: "quote", project_id: "project", status: "pending_review" }] }, record: "draftProject", table: "quote_draft_projects", mutation: "update", expectedStatus: "approved" },
  { name: "confidential support submission", route: "support", method: "POST", body: { summary: "Private support request", urgency: "priority" }, seed: {}, admin: false, record: "case", table: "psychosocial_support_cases", mutation: "insert", privateSummary: true },
  { name: "restricted margin save", route: "restricted", method: "POST", body: { mode: "margins", projectId: "project", approvedRevenue: 1000, reconciledActualCost: 500 }, seed: {}, record: "margin", table: "commercial_margin_snapshots", mutation: "upsert" },
  { name: "restricted margin approval", route: "restricted", method: "PATCH", body: { mode: "margins", id: "margin", action: "approve" }, seed: { commercial_margin_snapshots: [{ id: "margin", project_id: "project", status: "review", locked: false }] }, record: "margin", table: "commercial_margin_snapshots", mutation: "update", expectedStatus: "approved" },
  { name: "restricted support closure", route: "restricted", method: "PATCH", body: { mode: "psychosocial", id: "case", action: "close" }, seed: { psychosocial_support_cases: [{ id: "case", status: "triaged", locked: false }] }, record: "case", table: "psychosocial_support_cases", mutation: "update", expectedStatus: "closed" },
];
async function invoke(scenario) {
  const response = await load(routes[scenario.route])[scenario.method](request(scenario.method, scenario.body, scenario.query), scenario.args);
  return { response, body: await response.json() };
}
async function routeChecks() {
  for (const s of scenarios) {
    for (const mode of ["healthy", "returned", "throw"]) {
      reset(s.seed, s.admin !== false);
      if (mode !== "healthy") db.faults["admin_audit_log:insert"] = mode;
      if (mode !== "healthy" && s.notification) { db.faults["portal_events:insert"] = "returned"; emailFails = true; }
      if (mode !== "healthy" && s.whs) db.faults["whs_forms:update"] = "returned";
      const { response, body } = await invoke(s);
      assert.ok(response.ok, `${s.name}/${mode}: ${JSON.stringify(body)}`);
      const outcome = body[s.auditField || "audit"];
      assert.equal(outcome.recorded, mode === "healthy", s.name);
      assert.equal(db.calls.filter(call => call.table === s.table && call.action === s.mutation).length, 1, "No replay of the saved mutation");
      assert.equal(db.calls.filter(call => call.table === "admin_audit_log" && call.action === "insert").length, 1, "One existing audit attempt only");
      if (s.record) { assert.ok(body[s.record]?.id, "Confirmed saved record retained"); if (s.expectedStatus) assert.equal(body[s.record].status, s.expectedStatus); }
      if (s.deleted) { assert.equal(body.success, true); assert.equal(db.tables.ld_nodes.length, 0); }
      if (s.reconcile) { assert.equal(body.reconciled, true); assert.equal(db.calls.filter(call => call.table === "whs_audits" && call.action !== "select").length, 0); assert.equal(db.calls.filter(call => call.table === "portal_events").length, 0); }
      if (mode !== "healthy") {
        assert.equal(body.warning_code, "AUDIT_WRITE_FAILED");
        assert.match(body.warning, /saved.*audit record.*could not be saved/);
        assert.match(body.warning, /do not repeat the saved action/);
        assert.ok(!JSON.stringify(body).includes(privateError), "Audit error details do not leak");
        if (s.whs) { assert.match(body.warning, /form status could not be synchronised/); assert.equal(body.reconciliationRequired, true); assert.ok(body.audit.form_id, "Business audit is not overwritten by feedback"); }
        if (s.notification && !s.whs && s.route !== "capacity") assert.ok(body.notificationWarning, "Notification warning retained alongside audit warning");
        if (s.route === "capacity") assert.ok(body.event_warning, "Existing event warning retained");
      } else { assert.ok(!body.warning_code); assert.ok(!body.warning); }
      if (s.privateSummary) assert.ok(!JSON.stringify(db.calls.find(call => call.table === "admin_audit_log").values).includes("Private support request"), "Audit remains compact and excludes confidential summary");
    }
    // Failure before the primary commit must not manufacture audit evidence.
    reset(s.seed, s.admin !== false); db.faults[`${s.table}:${s.mutation}`] = "returned";
    const failed = await invoke(s);
    if (s.reconcile) { assert.ok(failed.response.ok); assert.equal(failed.body.reconciled, false); }
    else assert.ok(!failed.response.ok, `${s.name}: failed commit must not succeed`);
    assert.equal(db.calls.filter(call => call.table === "admin_audit_log").length, 0);
    // A denied external permission performs no business or audit mutation.
    reset(s.seed, s.admin !== false); denied = Response.json({ error: "Denied" }, { status: 403 });
    assert.equal((await invoke(s)).response.status, 403);
    assert.equal(db.calls.filter(call => call.action !== "select").length, 0);
    pass(`${s.name}: healthy, returned/thrown audit failure, committed record, no replay, failed commit and denial`);
  }
  const s = scenarios[0]; reset({ service_requests: [service({ submission_key: "receipt" })] }, false);
  const replay = await invoke({ ...s, body: { ...s.body, submissionKey: "receipt" } });
  assert.equal(replay.body.replayed, true); assert.ok(!replay.body.audit, "A replay does not invent historical audit durability");
  assert.equal(db.calls.filter(call => call.action !== "select").length, 0);
  pass("Existing request receipt replay remains read-only and does not claim or recreate historical audit evidence");
}
async function ecadoChecks() {
  const route = load(routes.ecado);
  for (const mode of ["healthy", "returned", "throw"]) {
    reset({ ecado_escalations: [{ id: "escalation", closed_at: null }] }, false);
    if (mode !== "healthy") db.faults["ecado_audit_log:insert"] = mode;
    const response = await route.POST(request("POST", { id: "escalation", reason: "Verified closure evidence" }));
    const body = await response.json();
    assert.equal(response.status, 200); assert.equal(body.ok, true); assert.equal(body.audit.recorded, mode === "healthy");
    assert.ok(db.tables.ecado_escalations[0].closed_at); assert.equal(db.tables.ecado_escalations[0].closed_by, users[0].email);
    assert.equal(db.calls.filter(call => call.table === "ecado_escalations" && call.action === "update").length, 1);
    assert.equal(db.calls.filter(call => call.table === "ecado_audit_log" && call.action === "insert").length, 1);
    if (mode !== "healthy") { assert.equal(body.warning_code, "AUDIT_WRITE_FAILED"); assert.match(body.warning, /escalation was closed/); assert.match(body.warning, /do not repeat the saved closure/); assert.doesNotMatch(body.warning, /brief|PRIVATE_STORE_DETAILS/); }
    else assert.ok(!body.warning);
  }
  for (const closedAt of [null, stamp]) {
    reset({ ecado_escalations: [{ id: "escalation", closed_at: closedAt }] }, false);
    const response = await route.POST(request("POST", { id: "escalation", reason: closedAt ? "Verified closure evidence" : "short" }));
    assert.equal(response.status, 400); assert.equal(db.calls.filter(call => call.table === "ecado_audit_log").length, 0);
  }
  reset({}, false); access = { error: Response.json({}, { status: 401 }) };
  assert.equal((await route.POST(request("POST", { id: "escalation", reason: "Verified closure evidence" }))).status, 404);
  assert.equal(db.calls.length, 0);
  pass("Ecado real access, writer guard, closure helper and route: safe closure-specific outcome, healthy/failure/denied/already-closed paths");
}
function nodes(tree, predicate, found = []) {
  if (Array.isArray(tree)) { tree.forEach(child => nodes(child, predicate, found)); return found; }
  if (!React.isValidElement(tree)) return found;
  if (predicate(tree)) found.push(tree);
  nodes(tree.props.children, predicate, found); return found;
}
function text(tree) {
  if (tree == null || typeof tree === "boolean") return "";
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (React.isValidElement(tree)) return text(tree.props.children);
  return String(tree);
}
function harness(file, props = {}) {
  const slots = []; let index = 0, tree;
  hooks = { ...React,
    useState(initial) { const i = index++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }]; },
    useMemo: fn => fn(), useCallback: fn => fn, useEffect: () => {},
    useRef(initial) { const i = index++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
  };
  // Each component gets the hook runtime captured in its compiled import.
  cache.delete(path.resolve(root, file));
  const Component = load(file).default;
  const render = () => { index = 0; tree = Component(props); return tree; };
  const h = { render, set(i, value) { slots[i] = value; }, get tree() { return tree; }, button(label) { const button = nodes(tree, child => child.type === "button" && text(child).trim() === label)[0]; assert.ok(button, `Find actual ${label} control`); return button; }, notice() { return nodes(tree, child => child.props.role === "status").map(child => renderToStaticMarkup(child)).join(" "); } };
  render(); return h;
}
async function componentChecks() {
  global.window = { confirm: () => true, setTimeout: () => 0, clearTimeout() {}, localStorage: { removeItem() {}, getItem: () => null, setItem() {} } };
  const safeWarning = load("lib/auditLog.js").auditFeedback({ ok: false, recorded: false, code: "AUDIT_WRITE_FAILED", warning: "The action was saved, but its audit record could not be saved. Ask an administrator to review the missing audit evidence; do not repeat the saved action." });
  const transport = (saved, list) => {
    const calls = [];
    global.fetch = async (url, options = {}) => { assert.ok(String(url).startsWith("/api/"), "No external transport"); calls.push({ url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null }); return Response.json((options.method || "GET") === "GET" ? list : saved); };
    return calls;
  };
  let calls = transport({ request: service({ status: "approved" }), ...safeWarning, notificationWarning: "Decision saved; notification unavailable." }, { requests: [service({ status: "approved" })] });
  const admin = harness("components/AdminServiceRequests.js"); admin.set(0, [service()]); admin.set(7, "request"); admin.render();
  await admin.button("Approve").props.onClick(); admin.render();
  assert.match(admin.notice(), /audit record could not be saved/); assert.match(admin.notice(), /notification unavailable/);
  assert.equal(calls.filter(call => call.method === "PATCH").length, 1); assert.equal(calls.filter(call => call.method === "GET").length, 1); assert.equal(calls[0].body.loadedUpdatedAt, stamp);
  pass("Actual AdminServiceRequests approve control shows audit plus notification warnings after one save and reload");
  calls = transport({ assignment: assignment({ status: "competency_verified" }), ...safeWarning, notificationWarning: "Learning notification unavailable." }, { assignments: [assignment({ status: "competency_verified" })] });
  const learning = harness("components/LearningAssignmentsPanel.js", { admin: true }); learning.set(0, [assignment()]); learning.set(8, { assignment: "Verified field scope" }); learning.render();
  await learning.button("Verify competency").props.onClick(); learning.render();
  assert.match(learning.notice(), /Competency verified/); assert.match(learning.notice(), /audit record could not be saved/); assert.match(learning.notice(), /Learning notification unavailable/);
  assert.equal(calls.filter(call => call.method === "PATCH").length, 1); assert.equal(calls.filter(call => call.method === "GET").length, 1); assert.equal(calls[0].body.note, "Verified field scope");
  pass("Actual LearningAssignmentsPanel verification consumes saved audit and notification warnings without replay");
  calls = transport({ assignment: assignment(), ...safeWarning, notificationSent: true }, { assignments: [] });
  const create = harness("components/LearningAssignmentsPanel.js", { admin: true }); create.set(3, "node"); create.set(4, staffId); create.render(); await create.button("Assign").props.onClick(); create.render();
  assert.match(create.notice(), /Learning assigned/); assert.match(create.notice(), /Portal notification recorded/); assert.match(create.notice(), /audit record could not be saved/); assert.equal(calls.filter(call => call.method === "POST").length, 1);
  pass("Actual learning Assign control retains recorded notification and missing audit evidence independently");
  calls = transport({ request: service(), ...safeWarning, notificationWarning: "Receipt unavailable." }, { requests: [service()] });
  const staff = harness("components/StaffServiceRequests.js"); staff.set(1, "other"); staff.set(2, "Field equipment"); staff.set(3, { priority: "Normal", request_details: "Replacement equipment" }); staff.render();
  const submit = nodes(staff.tree, child => child.type === "button" && /Submit for review/.test(text(child)))[0]; assert.ok(submit); await submit.props.onClick(); staff.render();
  assert.match(staff.notice(), /Request submitted/); assert.match(staff.notice(), /audit record could not be saved/); assert.match(staff.notice(), /Receipt unavailable/); assert.equal(calls.filter(call => call.method === "POST").length, 1); assert.ok(calls[0].url.includes("scope=mine"));
  pass("Actual staff submission consumes saved warnings, preserves personal scope and sends one mutation");
  calls = transport({ request: service({ status: "cancelled" }), ...safeWarning }, { requests: [service({ status: "cancelled" })] });
  staff.set(0, [service()]); staff.set(4, false); staff.render(); const withdraw = nodes(staff.tree, child => child.type === "button" && /Withdraw/.test(text(child)))[0]; assert.ok(withdraw); await withdraw.props.onClick(); staff.render();
  assert.match(staff.notice(), /Request withdrawn/); assert.match(staff.notice(), /audit record could not be saved/); assert.equal(calls.filter(call => call.method === "PATCH").length, 1);
  pass("Actual staff withdrawal shows the saved audit warning instead of clean success and does not retry");
}
async function main() {
  global.fetch = () => { throw new Error("Live network forbidden"); };
  console.warn = () => {}; console.error = () => {};
  try { reset(); await routeChecks(); await ecadoChecks(); await componentChecks();
    console.log(`PASS: ${groups} audit-feedback groups; ${scenarios.length * 5 + 1} shared-route scenarios; real Ecado routes and five component action flows; ${compiled.size} source files Babel-compiled.`);
  } finally { global.fetch = originalFetch; if (originalWindow === undefined) delete global.window; else global.window = originalWindow; console.warn = originalWarn; console.error = originalError; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
