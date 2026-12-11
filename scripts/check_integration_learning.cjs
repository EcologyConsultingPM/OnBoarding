"use strict";
// Runs shipped handlers/domain helpers/components. Authentication, storage and
// database transport are isolated; no credentials, live writes or network.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const babel = require("next/dist/compiled/babel/core");
const parser = require("@babel/parser");
const source = (file) => fs.readFileSync(path.join(root, file), "utf8");
const quiet = { warn() {}, log() {}, error() {} };
function load(file, dependencies = {}, globals = {}, override) {
  const code = babel.transformSync(override || source(file), { filename: file, babelrc: false, configFile: false,
    presets: [[require("next/dist/compiled/babel/preset-react"), { runtime: "classic" }]],
    plugins: [require("next/dist/compiled/babel/plugin-transform-modules-commonjs")] }).code;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, Response, URL, URLSearchParams,
    console: quiet, process: { env: { LD_STORAGE_BUCKET: "learning-private", NEXT_PUBLIC_SUPABASE_URL: "https://synthetic.supabase.co" } },
    fetch() { throw new Error("Network forbidden"); },
    require(name) { assert.ok(Object.hasOwn(dependencies, name), `Unisolated dependency ${name}`); return dependencies[name]; }, ...globals }, { filename: file });
  return module.exports;
}
const clean = (row) => JSON.parse(JSON.stringify(row));
const learning = load("lib/learningModule.js");
const workflow = load("lib/learningWorkflow.js");
const fileHelpers = load("lib/learningFiles.js");
const progressHelpers = load("lib/staffOnboardingProgress.js");
const nodeFile = "app/api/ld/[nodeId]/route.js";
const assignmentFile = "app/api/learning-assignments/[assignmentId]/route.js";
const assignmentsFile = "app/api/learning-assignments/route.js";
const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";
const node = (extra = {}) => ({ id: "node", title: "Approved module", node_type: "item", content_type: "learning_module", visibility: "staff", approval_status: "approved", locked: false, archived_at: null, updated_at: T0, ...extra });
const assignment = (extra = {}) => ({ id: "assignment", node_id: "node", user_id: "staff", assigned_by: "admin", status: "assigned", locked: false, archived_at: null, updated_at: T0, ld_nodes: node(), ...extra });
function database(initial = {}, options = {}) {
  const tables = clean(initial); const queries = []; const signed = [];
  function matches(row, filters) {
    return filters.every(([method, field, value]) => {
      if (method === "eq") return row[field] === value;
      if (method === "neq") return row[field] !== value;
      if (method === "is") return (row[field] ?? null) === value;
      if (method === "in") return value.includes(row[field]);
      return true;
    });
  }
  const admin = {
    auth: { admin: { listUsers: async () => ({ data: { users: options.users || [{ id: "staff", email: "synthetic@ecologyconsulting.au", user_metadata: { full_name: "Staff" } }] }, error: null }) } },
    storage: { from(bucket) { return { async createSignedUrl(objectPath, seconds, signingOptions) {
      signed.push({ bucket, objectPath, seconds, signingOptions });
      return options.signingError ? { error: { message: "Synthetic missing file" } } : { data: { signedUrl: "https://synthetic.supabase.co/storage/v1/object/sign/learning-private/file.pdf?token=test" } };
    } }; } },
    rpc: async (name, args) => { queries.push({ operation: "rpc", name, args }); return options.rpcResult || { error: { code: "PGRST202", message: "Not activated" } }; },
    from(table) {
      const q = { table, operation: "read", filters: [] }; const chain = {};
      for (const method of ["select", "eq", "neq", "is", "in", "order", "limit", "range"]) chain[method] = (...args) => { q.filters.push([method, ...args]); return chain; };
      for (const method of ["update", "insert", "delete", "upsert"]) chain[method] = (payload) => { q.operation = method; q.payload = payload; return chain; };
      function finish(single) {
        queries.push(clean(q));
        if (options.errorTable === table) return Promise.resolve({ data: null, error: { message: "Synthetic store unavailable" } });
        if (options.beforeWrite && q.operation !== "read") options.beforeWrite(q, tables);
        const rows = tables[table] ||= [];
        let found = rows.filter((row) => matches(row, q.filters));
        if (q.operation === "insert") {
          if (table === "learning_assignments" && rows.some((row) => row.node_id === q.payload.node_id && row.user_id === q.payload.user_id)) return Promise.resolve({ data: null, error: { code: "23505", message: "unique node/user" } });
          found = [{ id: `created-${rows.length}`, updated_at: T1, ...clean(q.payload) }]; rows.push(...found);
        }
        if (q.operation === "update") for (const row of found) Object.assign(row, clean(q.payload));
        if (q.operation === "delete" || q.operation === "upsert") throw new Error("Unprotected mutation forbidden");
        const range = q.filters.find(([method]) => method === "range");
        if (range) found = found.slice(range[1], range[2] + 1);
        const limit = q.filters.find(([method]) => method === "limit");
        if (limit) found = found.slice(0, limit[1]);
        return Promise.resolve({ data: single ? clean(found[0] || null) : clean(found), error: null });
      }
      chain.single = chain.maybeSingle = () => finish(true);
      chain.then = (yes, no) => finish(false).then(yes, no);
      return chain;
    },
  };
  return { admin, queries, signed, tables };
}
function route(file, db, { isAdmin = true, userId = "admin", denied = null } = {}) {
  const prefix = file.includes("[nodeId]") || file.includes("[assignmentId]") || file.includes("admin/staff") ? "../../../../lib/" : "../../../lib/";
  return load(file, {
    [`${prefix}serverAuth`]: { requireSession: async () => ({ admin: db.admin, user: { id: userId }, isAdmin }), serverError: (error) => Response.json({ error: error.message }, { status: 500 }) },
    [`${prefix}portalVisibility`]: { requirePortalResource: async () => denied },
    [`${prefix}learningModule`]: learning, [`${prefix}learningWorkflow`]: workflow,
    [`${prefix}learningFiles`]: fileHelpers, [`${prefix}auditLog`]: load("lib/auditLog.js"),
    [`${prefix}staffDirectory`]: load("lib/staffDirectory.js"), [`${prefix}staffOnboardingProgress`]: progressHelpers,
  });
}
const request = (body = {}, query = "") => ({ url: `https://offline.invalid/api${query}`, json: async () => body });
const context = (key, id) => ({ params: { [key]: id } });
function noDecisionEffects(db) { assert.equal((db.tables.portal_events || []).length, 0); assert.equal((db.tables.admin_audit_log || []).length, 0); }
let checks = 0;
async function check(name, run) { await run(); checks++; console.log(`PASS ${name}`); }
function readyContent() {
  const content = learning.createDefaultModuleContent();
  for (const key of Object.keys(content)) if (typeof content[key] === "string") content[key] = "Synthetic guidance";
  content.how = ["Prepare", "Record", "Review"]; content.evidence = ["Evidence"];
  return content;
}
function hooks() {
  const slots = []; let cursor = 0; let pending = [];
  const React = {
    createElement(type, props, ...children) { return { type, props: { ...(props || {}), children } }; }, Fragment: "fragment",
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial; return [slots[index], (next) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }]; },
    useRef(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; },
    useId: () => `test-${cursor++}`,
    useMemo(fn) { return fn(); },
    useCallback(fn, deps) { const index = cursor++; const prior = slots[index]; if (!prior || deps.some((v, i) => v !== prior.deps[i])) slots[index] = { fn, deps }; return slots[index].fn; },
    useEffect(fn, deps) { const index = cursor++; const prior = slots[index]; if (!prior || !deps || deps.some((v, i) => v !== prior.deps[i])) { pending.push(() => { prior?.cleanup?.(); slots[index] = { deps, cleanup: fn() }; }); } },
  };
  return { React, render(Component, props = {}) { cursor = 0; pending = []; const tree = Component(props); for (const effect of pending) effect(); return tree; } };
}
const nodes = (tree) => tree && typeof tree === "object" ? Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)] : [];
const text = (tree) => tree == null || typeof tree === "boolean" ? "" : typeof tree !== "object" ? String(tree) : Array.isArray(tree) ? tree.map(text).join(" ") : text(tree.props?.children);
const find = (tree, predicate) => { const result = nodes(tree).find(predicate); assert.ok(result, "Expected rendered control"); return result; };
const icons = new Proxy({}, { get: (_target, name) => name === "__esModule" ? false : () => null });
const settle = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };

(async () => {
  await check("LR-INT-01 every duplicate state and lost-response retry retains exact evidence", async () => {
    for (const status of ["assigned", "started", "submitted", "assessed", "returned", "competency_verified", "archived"]) {
      const existing = assignment({ status, locked: ["competency_verified", "archived"].includes(status), archived_at: status === "archived" ? T1 : null, submission_note: "Retained evidence", assessment_note: "Retained assessment", competency_scope: "Retained scope", verified_at: T1, reviewer_id: "reviewer" });
      const db = database({ ld_nodes: [node()], learning_assignments: [existing] });
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await route(assignmentsFile, db).POST(request({ nodeId: "node", userId: "staff", note: "Repeated" }));
        assert.equal(response.status, 409); assert.deepEqual(db.tables.learning_assignments[0], existing); noDecisionEffects(db);
      }
    }
    const db = database({ ld_nodes: [node()] }, { errorTable: "portal_events" });
    const response = await route(assignmentsFile, db).POST(request({ nodeId: "node", userId: "staff" }));
    assert.equal(response.status, 201); const body = await response.json(); assert.equal(body.notificationSent, false); assert.ok(body.notificationWarning);
  });
  await check("LR-INT-02 picker and creation reject invisible/withdrawn/locked nodes", async () => {
    for (const change of [{ visibility: "admin" }, { approval_status: "draft" }, { locked: true }, { locked: null }, { archived_at: T1 }, { node_type: "folder" }]) {
      const db = database({ ld_nodes: [node(change)] });
      const response = await route(assignmentsFile, db).POST(request({ nodeId: "node", userId: "staff" }));
      assert.equal(response.status, 409); assert.equal((db.tables.learning_assignments || []).length, 0); noDecisionEffects(db);
      const list = await route(assignmentsFile, db).GET(request()); assert.equal(list.status, 200); assert.equal((await list.json()).items.length, 0);
    }
    const db = database({ ld_nodes: [node()], learning_assignments: [assignment({ ld_nodes: node({ visibility: "admin" }), submission_note: "Evidence retained" })] });
    const response = await route(assignmentsFile, db, { isAdmin: false, userId: "staff" }).GET(request());
    const row = (await response.json()).assignments[0]; assert.equal(row.ld_nodes, null); assert.equal(row.contentAvailable, false); assert.ok(row.contentWarning); assert.equal(row.submission_note, "Evidence retained");
  });
  await check("LR-INT-03 every module action rejects concurrent state/lock/archive/version changes", async () => {
    for (const action of ["submit_review", "approve", "archive", null]) {
      for (const change of [{ approval_status: "archived" }, { locked: true }, { archived_at: T1 }, { updated_at: T1 }]) {
        const current = node({ approval_status: action === "approve" ? "pending_review" : "draft", module_content: readyContent() });
        const db = database({ ld_nodes: [current] }, { beforeWrite(q, tables) { if (q.table === "ld_nodes") Object.assign(tables.ld_nodes[0], change); } });
        const response = await route(nodeFile, db).PATCH(request({ loadedUpdatedAt: T0, ...(action ? { action } : { title: "Stale title" }) }), context("nodeId", "node"));
        assert.equal(response.status, 409); assert.notEqual(db.tables.ld_nodes[0].title, "Stale title"); noDecisionEffects(db);
      }
    }
    const db = database({ ld_nodes: [node({ approval_status: "pending_review", module_content: readyContent() })] });
    assert.equal((await route(nodeFile, db).PATCH(request({ action: "approve", loadedUpdatedAt: T0 }), context("nodeId", "node"))).status, 200);
    assert.ok(Date.parse(workflow.nextLearningTimestamp({ updated_at: T0 }, Date.parse(T0))) > Date.parse(T0));
    assert.notEqual(db.tables.ld_nodes[0].updated_at, T0); assert.equal(db.tables.ld_nodes[0].approval_status, "approved");
  });
  await check("LR-INT-03 assignment decisions and simultaneous submit use all CAS predicates with no conflict events", async () => {
    const actions = [["start", "assigned", false], ["submit", "started", false], ["assess", "submitted", true], ["verify", "assessed", true], ["return", "assessed", true], ["lock", "assigned", true], ["unlock", "assigned", true], ["archive", "assigned", true], ["restore", "archived", true]];
    for (const [action, status, isAdmin] of actions) {
      for (const change of [{ status: "returned" }, { locked: action !== "unlock" }, { archived_at: T1 }, { updated_at: T1 }]) {
        const current = assignment({ status, locked: action === "unlock" || action === "restore", archived_at: action === "restore" ? T0 : null });
        // A restore interleaving must actually change the already archived marker.
        const mutation = Object.hasOwn(change, "locked") ? { locked: !current.locked } : change;
        const db = database({ learning_assignments: [current] }, { beforeWrite(q, tables) { if (q.table === "learning_assignments") Object.assign(tables.learning_assignments[0], mutation); } });
        const response = await route(assignmentFile, db, { isAdmin, userId: isAdmin ? "admin" : "staff" }).PATCH(request({ action, loadedUpdatedAt: T0, note: "Decision", submissionNote: "Evidence" }), context("assignmentId", "assignment"));
        assert.equal(response.status, 409, `${action}/${JSON.stringify(change)}`); noDecisionEffects(db);
      }
    }
    const db = database({ learning_assignments: [assignment()] });
    const api = route(assignmentFile, db, { isAdmin: false, userId: "staff" });
    const submit = () => api.PATCH(request({ action: "submit", loadedUpdatedAt: T0, submissionNote: "Complete evidence" }), context("assignmentId", "assignment"));
    const responses = await Promise.all([submit(), submit()]); assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
    assert.equal(db.tables.portal_events.length, 1); assert.equal(db.tables.admin_audit_log.length, 1);
  });
  await check("LR-ADD-01 explicit administrator restoration retains every evidence field and lock", async () => {
    const previous = assignment({ status: "archived", locked: true, archived_at: T1, submission_note: "Evidence", assessment_note: "Assessment", competency_scope: "Scope", verified_at: T1, reviewer_id: "reviewer" });
    const db = database({ learning_assignments: [previous] });
    const response = await route(assignmentFile, db).PATCH(request({ action: "restore", loadedUpdatedAt: T0 }), context("assignmentId", "assignment"));
    assert.equal(response.status, 200); const restored = db.tables.learning_assignments[0];
    for (const key of ["submission_note", "assessment_note", "competency_scope", "verified_at", "reviewer_id"]) assert.equal(restored[key], previous[key]);
    assert.equal(restored.status, "competency_verified"); assert.equal(restored.locked, true); assert.equal(restored.archived_at, null);
    assert.equal(db.tables.admin_audit_log[0].before_data.submission_note, "Evidence");
    for (const [isAdmin, userId, action, expected] of [[false, "other", "restore", 403], [false, "staff", "restore", 403], [true, "admin", "unlock", 409], [true, "admin", "assess", 409]]) {
      const db = database({ learning_assignments: [previous] }); const result = await route(assignmentFile, db, { isAdmin, userId }).PATCH(request({ action, loadedUpdatedAt: T0, note: "Note" }), context("assignmentId", "assignment"));
      assert.equal(result.status, expected); noDecisionEffects(db);
    }
  });
  await check("Preserved assignment owner/evidence/decision requirements and browser version conflicts", async () => {
    for (const [isAdmin, userId, body, expected] of [[false, "other", { action: "start" }, 403], [false, "staff", { action: "submit" }, 400], [true, "admin", { action: "verify", note: "" }, 400], [false, "staff", { action: "start", loadedUpdatedAt: T1 }, 409]]) {
      const db = database({ learning_assignments: [assignment()] });
      const response = await route(assignmentFile, db, { isAdmin, userId }).PATCH(request({ loadedUpdatedAt: T0, ...body }), context("assignmentId", "assignment"));
      assert.equal(response.status, expected); noDecisionEffects(db);
    }
  });
  await check("LR-INT-04 controlled-node deletion denied and missing atomic function returns unapplied 503", async () => {
    for (const change of [{ approval_status: "approved" }, { locked: true }, { locked: null }, { archived_at: T1 }]) {
      const db = database({ ld_nodes: [node({ approval_status: "draft", ...change })] });
      const response = await route(nodeFile, db).DELETE(request({ loadedUpdatedAt: T0 }), context("nodeId", "node"));
      assert.equal(response.status, 409); assert.ok(!db.queries.some((q) => q.operation === "rpc")); noDecisionEffects(db);
    }
    for (const [rpcResult, expected] of [[undefined, 503], [{ error: { message: "LEARNING_REFERENCED" } }, 409], [{ error: { message: "LEARNING_CONFLICT" } }, 409], [{ data: node({ approval_status: "draft" }) }, 200]]) {
      const db = database({ ld_nodes: [node({ approval_status: "draft" })] }, { rpcResult });
      const result = await route(nodeFile, db).DELETE(request({ loadedUpdatedAt: T0 }), context("nodeId", "node")); assert.equal(result.status, expected);
    }
  });
  await check("LR-09 signed file handler enforces access, real reference and storage failures", async () => {
    for (const change of [{ visibility: "admin" }, { approval_status: "draft" }, { archived_at: T1 }]) {
      const db = database({ ld_nodes: [node({ content_type: null, storage_path: "file.pdf", ...change })] });
      const result = await route(nodeFile, db, { isAdmin: false, userId: "staff" }).PUT(request(), context("nodeId", "node")); assert.equal(result.status, 404); assert.equal(db.signed.length, 0);
    }
    for (const [storage_path, signingError, expected] of [[null, false, 404], ["../private.pdf", false, 409], ["file.pdf", true, 404], ["file.pdf", false, 200]]) {
      const db = database({ ld_nodes: [node({ content_type: null, storage_path, file_name: "Learning.pdf" })] }, { signingError });
      const response = await route(nodeFile, db, { isAdmin: false, userId: "staff" }).PUT(request(), context("nodeId", "node")); assert.equal(response.status, expected);
      if (expected === 200) { assert.ok((await response.json()).signedUrl); assert.equal(db.signed[0].seconds, 300); assert.equal(db.signed[0].bucket, "learning-private"); assert.equal(response.headers.get("Cache-Control"), "no-store"); }
    }
    assert.equal(fileHelpers.resolveLearningFile("file.pdf").status, 503);
    assert.equal(fileHelpers.resolveLearningFile("https://evil.invalid/file.pdf", { bucket: "learning-private", supabaseUrl: "https://synthetic.supabase.co" }).status, 409);
    assert.equal(fileHelpers.resolveLearningFile("https://synthetic.supabase.co/storage/v1/object/public/old-bucket/manual.pdf", { supabaseUrl: "https://synthetic.supabase.co" }).bucket, "old-bucket");
  });
  await check("LR-INT-05 real admin GET measures two people, new users, zero checklist and store errors", async () => {
    const users = ["a", "b", "new"].map((id) => ({ id, email: `${id}@ecologyconsulting.au`, user_metadata: { full_name: id } }));
    const records = { phases: [{ id: "phase" }], sections: [{ id: "section", phase_id: "phase" }], checklist_items: [{ id: "one", section_id: "section" }, { id: "two", section_id: "section" }, { id: "ld-topic", module_id: "module" }], staff_progress: [{ user_id: "a", item_id: "one", done: true }, { user_id: "a", item_id: "two", done: true }, { user_id: "b", item_id: "one", done: true }, { user_id: "b", item_id: "ld-topic", done: true }] };
    const db = database(records, { users }); const response = await route("app/api/admin/staff/route.js", db).GET(request());
    assert.equal(response.status, 200); const staff = (await response.json()).staff; assert.deepEqual(staff.map(({ done, total, percent }) => ({ done, total, percent })), [{ done: 2, total: 2, percent: 100 }, { done: 1, total: 2, percent: 50 }, { done: 0, total: 2, percent: 0 }]);
    const empty = database({}, { users }); const emptyRows = (await (await route("app/api/admin/staff/route.js", empty).GET(request())).json()).staff; assert.ok(emptyRows.every((person) => person.total === 0 && person.percent === 0));
    const failure = database(records, { users, errorTable: "staff_progress" }); assert.equal((await route("app/api/admin/staff/route.js", failure).GET(request())).status, 503);
    const directory = await route("app/api/admin/staff/route.js", failure).GET(request({}, "?directoryOnly=true")); assert.equal(directory.status, 200); assert.ok(!Object.hasOwn((await directory.json()).staff[0], "done"));
    const denied = database(records, { users }); assert.equal((await route("app/api/admin/staff/route.js", denied, { isAdmin: false, userId: "b" }).GET(request())).status, 403); assert.equal(denied.queries.length, 0);
    const paginated = database({ phases: [{ id: "phase" }], sections: [{ id: "section", phase_id: "phase" }], checklist_items: Array.from({ length: 501 }, (_, i) => ({ id: `item-${i}`, section_id: "section" })) });
    const measured = await progressHelpers.listStaffOnboardingProgress(paginated.admin, [{ id: "staff" }]); assert.equal(measured[0].total, 501); assert.ok(paginated.queries.some((q) => q.filters.some(([method, offset]) => method === "range" && offset === 500)));
  });
  await check("Rendered assignment conflict preserves typed evidence and sends loaded version", async () => {
    const h = hooks(); const calls = [];
    const Component = load("components/LearningAssignmentsPanel.js", { react: h.React, "lucide-react": icons, "../lib/AuthProvider": { useAuth: () => ({ session: { access_token: "test" } }) } }, { React: h.React, fetch: async (url, options) => { calls.push({ url, method: options.method, body: options.body && JSON.parse(options.body) }); return options.method === "PATCH" ? Response.json({ error: "Stale assignment; refresh" }, { status: 409 }) : Response.json({ assignments: [assignment({ contentAvailable: true })] }); } }).default;
    h.render(Component); await settle(); let tree = h.render(Component);
    find(tree, (n) => n.type === "textarea").props.onChange({ target: { value: "Unsaved evidence" } }); tree = h.render(Component);
    await find(tree, (n) => n.type === "button" && text(n).includes("Submit for review")).props.onClick(); tree = h.render(Component);
    assert.equal(find(tree, (n) => n.type === "textarea").props.value, "Unsaved evidence"); assert.equal(calls.find((c) => c.method === "PATCH").body.loadedUpdatedAt, T0); assert.ok(text(tree).includes("Stale assignment"));
  });
  await check("Rendered staff library downloads file, explains missing reference and preserves structured/Core Training routing", async () => {
    const h = hooks(); const calls = [];
    const Component = load("components/StaffLearningLibrary.js", { react: h.React, "lucide-react": icons, "../lib/AuthProvider": { useAuth: () => ({ session: { access_token: "test" } }) }, "./WorkspaceNav": () => null, "./CoreTrainingQuizzes": () => null, "./LearningAssignmentsPanel": () => null, "./LearningModuleDetail": () => null }, { React: h.React, fetch: async (url, options) => { calls.push({ url, method: options.method }); return options.method === "PUT" ? Response.json({ signedUrl: "https://synthetic.supabase.co/signed.pdf" }) : Response.json({ nodes: [node({ id: "file", content_type: null, storage_path: "file.pdf" }), node({ id: "missing", title: "Missing", content_type: null, storage_path: null }), node(), node({ id: "core", title: "01 Core Training Modules", node_type: "folder", content_type: null })] }); } }).default;
    h.render(Component); await settle(); let tree = h.render(Component);
    assert.ok(text(tree).includes("No file attached")); assert.ok(!nodes(tree).some((n) => n.type === "button" && text(n).includes("Missing")));
    await find(tree, (n) => n.type === "button" && n.props["aria-label"]?.includes("Request download")).props.onClick(); tree = h.render(Component);
    assert.ok(find(tree, (n) => n.type === "a").props.href.startsWith("https://")); assert.ok(calls.some((c) => c.method === "PUT" && c.url.includes("audience=staff")));
    await find(tree, (n) => n.type === "button" && text(n).includes("Open learning module")).props.onClick(); tree = h.render(Component); assert.equal(tree.props.audience, "staff"); assert.equal(tree.props.node.id, "node");
    tree.props.onBack(); tree = h.render(Component); await find(tree, (n) => n.type === "button" && text(n).includes("01 Core Training Modules")).props.onClick(); tree = h.render(Component); assert.ok(typeof tree.props.onBack === "function");
  });
  await check("LR-INT-05 unchanged onboarding list and report render measured API summaries", async () => {
    const raw = source("components/OnboardingWorkbook.js");
    const ast = parser.parse(raw, { sourceType: "module", plugins: ["jsx"] });
    const declarations = ast.program.body.filter((entry) => entry.type === "FunctionDeclaration" && ["pct", "relativeTime", "StaffProgress", "StaffReport"].includes(entry.id.name));
    assert.equal(declarations.length, 4);
    const extracted = 'const { useState, useEffect } = require("react");\n' + declarations.map((entry) => raw.slice(entry.start, entry.end)).join("\n") + "\nmodule.exports = { StaffProgress, StaffReport };";
    const h = hooks();
    const apiRows = clean(progressHelpers.projectOnboardingProgress([{ id: "a", name: "Person A", email: "a@ecologyconsulting.au" }, { id: "b", name: "Person B", email: "b@ecologyconsulting.au" }], [{ id: "one" }, { id: "two" }], [{ user_id: "a", item_id: "one", done: true }, { user_id: "a", item_id: "two", done: true }, { user_id: "b", item_id: "one", done: true }]));
    const consumers = load("components/OnboardingWorkbook.js", { react: h.React }, { React: h.React, C: {}, FONT: "Quicksand", ChevronRight: () => null, Users2: () => null, Check: () => null, db: { fetchStaffProgress: async () => ({ staff: apiRows }), fetchWorkbook: async () => ({ phases: [] }) } }, extracted);
    h.render(consumers.StaffProgress, { onToast() {} }); await settle(); let tree = h.render(consumers.StaffProgress, { onToast() {} });
    assert.ok(/2\s*\/\s*2\s*·\s*100\s*%/.test(text(tree))); assert.ok(/1\s*\/\s*2\s*·\s*50\s*%/.test(text(tree)));
    assert.ok(nodes(tree).some((entry) => entry.props?.style?.width === "50%"));
    find(tree, (entry) => entry.type === "button" && text(entry).includes("Person B")).props.onClick(); tree = h.render(consumers.StaffProgress, { onToast() {} });
    assert.equal(tree.type, consumers.StaffReport); assert.equal(tree.props.staff.percent, 50);
    const reportHooks = hooks();
    const reportConsumer = load("components/OnboardingWorkbook.js", { react: reportHooks.React }, { React: reportHooks.React, C: {}, FONT: "Quicksand", ChevronRight: () => null, Users2: () => null, Check: () => null, db: { fetchWorkbook: async () => ({ phases: [] }) } }, extracted);
    const report = reportHooks.render(reportConsumer.StaffReport, tree.props); assert.ok(/50\s*%/.test(text(report)));
  });
  const parsed = [nodeFile, assignmentFile, assignmentsFile, "app/api/admin/staff/route.js", "components/StaffLearningLibrary.js", "components/AdminLearningLibrary.js", "components/LearningAssignmentsPanel.js", "components/LearningModuleDetail.js", "lib/learningWorkflow.js", "lib/learningFiles.js", "lib/staffOnboardingProgress.js"];
  for (const file of parsed) parser.parse(source(file), { sourceType: "module", plugins: ["jsx"] });
  console.log(`Learning integration passed: ${checks} real-handler/domain/component groups; ${parsed.length} source files parsed. No live operations.`);
})().catch((error) => { console.error(error.stack); process.exitCode = 1; });
