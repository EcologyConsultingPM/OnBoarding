import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Offline only: compile the shipped handlers and their actual delivery/QA/auth
// and budget-generator imports. Only Supabase/Auth/RPC services use in-memory
// fixtures; no network, live writes, or handler/domain-helper replacements.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const sourceUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const categorySource = await read("lib/projectWorkCategories.js");
const categoryUrl = sourceUrl(categorySource);
const { STANDARD_WORK_CATEGORIES: categories } = await import(categoryUrl);
const expected = [
  "WHS/Field plan", "Desktop Research / Assessment", "Preparation",
  "Fieldwork & Travel", "Data Management", "Reporting", "GIS/Mapping", "QA Review",
  "Client Consultation", "General Project Management", "Internal Meeting", "Other",
];
assert.deepEqual(categories, expected, "The shared list must have the exact approved spelling and order.");
assert.equal(new Set(categories).size, categories.length, "Categories must not be duplicated.");

const wbsSource = (await read("lib/ecologicalWbs.js")).replace('"./projectWorkCategories.js"', JSON.stringify(categoryUrl));
const { TIME_CATEGORIES, ECOLOGICAL_WBS, wbsForDeliverable } = await import(sourceUrl(wbsSource));
assert.strictEqual(TIME_CATEGORIES, categories, "WBS must reference the same shared list, not a copy.");
for (const [code, activities] of Object.entries(ECOLOGICAL_WBS)) {
  for (const activity of activities) assert.ok(categories.includes(activity.category), `${code}: ${activity.title} has a non-standard category ${activity.category}`);
}
const common = ECOLOGICAL_WBS.FFA;
for (const [title, category] of [
  ["Desktop ecological research and constraints review", "Desktop Research / Assessment"],
  ["Field plan, access and WHS preparation", "WHS/Field plan"],
  ["Internal project kickoff", "Internal Meeting"],
  ["Internal pre-report meeting", "Internal Meeting"],
]) assert.equal(common.find((row) => row.title === title)?.category, category, `${title} should be classified by its actual work`);
assert.equal(ECOLOGICAL_WBS.PCA.find((row) => row.title === "Pre-clearing plan, access and WHS preparation")?.category, "WHS/Field plan");
const customFallback = [{ title: "Existing custom plan", category: "Custom legacy category" }];
assert.strictEqual(wbsForDeliverable("UNKNOWN", customFallback), customFallback, "Existing custom deliverable templates are not rewritten.");

const setupUi = await read("components/AdminProjectSetup.js");
const calendarUi = await read("components/StaffCapacityPlanner.js");
const trackerUi = await read("components/ProjectTrackerSetup.js");
assert.match(setupUi, /row\.taskCategory\s*&&\s*!TASK_CATEGORIES\.includes\(row\.taskCategory\)/, "Activity editor must retain the selected legacy option.");
assert.match(setupUi, /<option value=\{row\.taskCategory\}>\{row\.taskCategory\} \(legacy\)<\/option>/);
assert.match(calendarUi, /!unassignedModal\.scheduleItemId\s*&&\s*modalInitialRef\.current\?\.taskCategory\s*&&\s*!STANDARD_WORK_CATEGORIES\.includes\(modalInitialRef\.current\.taskCategory\)/, "Calendar editor must retain its original legacy value only for an existing activity.");
assert.match(calendarUi, /<option value=\{modalInitialRef\.current\.taskCategory\}>\{modalInitialRef\.current\.taskCategory\} \(original\)<\/option>/);
assert.match(calendarUi, /!unchangedCategory\s*&&\s*!STANDARD_WORK_CATEGORIES\.includes\(unassignedModal\.taskCategory\)/, "New or changed calendar categories must be standard.");
assert.match(calendarUi, /STANDARD_WORK_CATEGORIES\.map\(/, "Calendar activity selection must use the shared list.");
assert.match(trackerUi, /categories:\s*\[\.\.\.STANDARD_WORK_CATEGORIES\]/, "New tracker UI defaults must use all shared categories.");
const quoteUpdate = trackerUi.slice(trackerUi.indexOf("const current = template || blankTemplate();"), trackerUi.indexOf("setQuoteImport(", trackerUi.indexOf("const current = template || blankTemplate();")));
assert.doesNotMatch(quoteUpdate, /categories\s*:/, "Quote guidance imports must not replace an existing custom category list or turn a new template into a subset.");

const uuid = (n) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
const projectId = uuid(1), userId = uuid(2), activityId = uuid(3), sourceId = uuid(4), allocationId = uuid(5);
const copy = (value) => JSON.parse(JSON.stringify(value));
function fixture(template) {
  return {
    admin_emails: [{ email: "admin@ecologyconsulting.au" }],
    project_qa_workspaces: [],
    projects: [{ id: projectId, name: "Offline fixture", status: "active", budget_hours: 24, budget_dollars: 2400, activities_approval_status: "draft" }],
    project_allocations: [{ project_id: projectId, staff_user_id: userId, active: true }],
    project_tracker_templates: template ? [{ id: uuid(6), project_id: projectId, locked: false, ...template }] : [],
    project_budget_sources: [{ id: sourceId, project_id: projectId, source_type: "original", approved_hours: 24, approved_value: 2400 }],
    project_budget_allocations: [{ id: allocationId, project_id: projectId, budget_source_id: sourceId, allocation_name: "Historic budget", allocation_hours: 24, hours_consumed: 7, status: "active", staff_visible: true }],
    project_activities: [{ id: activityId, project_id: projectId, is_active: true, title: "Legacy activity", task_category: "Legacy category", budget_hours: 8 }],
    project_activity_assignees: [], project_tracker_settings: [], portal_events: [], project_tracker_setting_events: [], project_approval_history: [],
  };
}
function database(seed, delivery = {}) {
  const tables = structuredClone(seed), writes = [], rpcCalls = [], generationReads = [];
  let next = 100;
  const admin = {
    async rpc(name, args) {
      rpcCalls.push({ name, args: copy(args) });
      assert.equal(name, "ec_reconcile_project_assignment_delivery");
      assert.deepEqual(copy(args), { p_project_id: projectId, p_actor_id: userId });
      if (delivery.throws) throw new Error("Synthetic assignment delivery transport failure");
      return delivery.result || { data: null, error: { code: "PGRST202", message: "Offline prepared RPC is not installed" } };
    },
    from(table) {
    const query = { operation: "select", filters: [], payload: null, head: false, limit: null, columns: "*" };
    const matches = (row) => query.filters.every(([op, key, value]) => op === "eq" ? row[key] === value : op === "neq" ? row[key] !== value : op === "in" ? value.includes(row[key]) : op === "is" ? (row[key] ?? null) === value : op === "ilike" ? String(row[key]).toLowerCase() === String(value).toLowerCase() : true);
    const execute = (single = false) => {
      tables[table] ||= [];
      // Deliberate external read snapshot for this non-financial category test:
      // generator sees no activities to price and takes its shipped skip guard.
      // Approval's own activity query still sees the retained historical rows.
      // Neither the real generator nor stored budgets/activities are replaced.
      if (table === "project_activities" && query.operation === "select" && query.columns === "id, task_category, budget_hours, staff_user_id") {
        generationReads.push({ table, columns: query.columns });
        return { data: [], count: 0, error: null };
      }
      let rows = tables[table].filter(matches);
      if (query.operation !== "select") writes.push({ table, operation: query.operation, payload: copy(query.payload) });
      if (query.operation === "update") rows.forEach((row) => Object.assign(row, structuredClone(query.payload)));
      if (query.operation === "insert") {
        rows = (Array.isArray(query.payload) ? query.payload : [query.payload]).map((value) => ({ id: uuid(next++), ...structuredClone(value) }));
        tables[table].push(...rows);
      }
      if (query.operation === "upsert") {
        const values = Array.isArray(query.payload) ? query.payload : [query.payload];
        rows = values.map((value) => {
          let row = tables[table].find((item) => item.project_id === value.project_id);
          if (!row) { row = { id: uuid(next++) }; tables[table].push(row); }
          Object.assign(row, structuredClone(value));
          return row;
        });
      }
      if (query.limit != null) rows = rows.slice(0, query.limit);
      return { data: query.head ? null : single ? copy(rows[0] || null) : copy(rows), count: rows.length, error: null };
    };
    const builder = {
      select(columns = "*", options) { query.columns = columns; query.head = Boolean(options?.head); return this; },
      eq(key, value) { query.filters.push(["eq", key, value]); return this; },
      neq(key, value) { query.filters.push(["neq", key, value]); return this; },
      is(key, value) { query.filters.push(["is", key, value]); return this; },
      ilike(key, value) { query.filters.push(["ilike", key, value]); return this; },
      in(key, value) { query.filters.push(["in", key, value]); return this; },
      limit(value) { query.limit = value; return this; },
      order() { return this; },
      insert(value) { query.operation = "insert"; query.payload = value; return this; },
      update(value) { query.operation = "update"; query.payload = value; return this; },
      upsert(value) { query.operation = "upsert"; query.payload = value; return this; },
      single() { return Promise.resolve(execute(true)); },
      maybeSingle() { return Promise.resolve(execute(true)); },
      then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject); },
    };
    return builder;
  } };
  return { tables, writes, rpcCalls, generationReads, access: { admin, isAdmin: true, user: { id: userId, email: "admin@ecologyconsulting.au", app_metadata: {} } } };
}
const require = createRequire(import.meta.url);
const babel = require("next/dist/compiled/babel/core");
const compiled = new Map();
async function routes(path, db, names) {
  const modules = new Map(), base = fileURLToPath(root);
  const context = vm.createContext({ Response, Request, URL, console, structuredClone,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://offline.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "offline-anon", SUPABASE_SERVICE_ROLE_KEY: "offline-service" } },
    fetch: () => assert.fail("Offline category tests must not make network calls") });
  function load(file) {
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} }; modules.set(file, module);
    if (file.endsWith(".json")) { module.exports = JSON.parse(readFileSync(file, "utf8")); return module.exports; }
    if (!compiled.has(file)) compiled.set(file, babel.transformSync(readFileSync(file, "utf8"), {
      presets: [["next/babel", { "preset-env": { modules: "commonjs", targets: { node: "current" } } }]],
      filename: file, babelrc: false, configFile: false,
    }).code);
    const isolatedRequire = (specifier) => {
      if (specifier === "@supabase/supabase-js") return { createClient: (url, key, options) => {
        assert.equal(url, "https://offline.invalid"); assert.equal(options.auth.persistSession, false);
        if (key === "offline-service") return db.access.admin;
        assert.equal(key, "offline-anon");
        return { auth: { getUser: async (token) => token === "offline-token" ? { data: { user: db.access.user }, error: null } : { data: null, error: { message: "Invalid token" } } } };
      } };
      if (specifier.startsWith("@babel/runtime/")) return require(`next/dist/compiled/${specifier}`);
      assert.ok(specifier.startsWith("."), `Unexpected external dependency ${specifier}`);
      const target = resolve(dirname(file), specifier);
      const found = [target, `${target}.js`, `${target}.mjs`, `${target}.json`].find(candidate => existsSync(candidate));
      assert.ok(found, `Unresolved actual import ${specifier} from ${file}`);
      return load(found);
    };
    const execute = vm.runInContext(`(function(require,module,exports){\n${compiled.get(file)}\n})`, context, { filename: file });
    execute(isolatedRequire, module, module.exports);
    return module.exports;
  }
  const actual = load(resolve(base, path));
  for (const name of names) assert.equal(typeof actual[name], "function", `Compiled handler ${name}`);
  return actual;
}
const request = (body) => new Request("https://example.test/", { method: "POST", headers: { authorization: "Bearer offline-token", "content-type": "application/json" }, body: JSON.stringify(body) });
const get = () => new Request(`https://example.test/?projectId=${projectId}`, { headers: { authorization: "Bearer offline-token" } });
const assertBudgetAndHistoryUntouched = (before, db) => {
  for (const table of ["project_budget_sources", "project_budget_allocations", "project_activities"]) assert.deepEqual(db.tables[table], before[table], `${table} changed`);
  assert.ok(!db.writes.some(({ table }) => ["project_budget_sources", "project_budget_allocations", "project_activities"].includes(table)), "No historical activity or budget writes are permitted.");
};

// The standard default appears only when no template exists. Existing custom or
// empty lists remain exactly as stored, including on partial template saves.
for (const [existing, expectedCategories] of [[null, expected], [{ category_options: ["Old / custom", "Reporting"] }, ["Old / custom", "Reporting"]], [{ category_options: [] }, []]]) {
  const db = database(fixture(existing));
  const handlers = await routes("app/api/admin/project-tracker-template/route.js", db, ["GET", "PUT"]);
  assert.deepEqual((await (await handlers.GET(get())).json()).template.categories, expectedCategories);
  if (existing) {
    const response = await handlers.PUT(request({ projectId, templateName: "Edited instructions", instructions: "Changed" }));
    assert.equal(response.status, 200);
    assert.deepEqual(db.tables.project_tracker_templates[0].category_options, expectedCategories, "A partial edit must not rewrite stored categories.");
  } else {
    const response = await handlers.PUT(request({ projectId }));
    assert.equal(response.status, 200);
    assert.deepEqual(db.tables.project_tracker_templates[0].category_options, expected);
  }
}

// Quick-enable creates a standard template, preserves custom values, and refuses
// to silently populate an already-existing empty template.
for (const [existing, status, expectedCategories] of [[null, 200, expected], [{ category_options: ["Custom", "Old legacy"] }, 200, ["Custom", "Old legacy"]], [{ category_options: [] }, 409, []]]) {
  const before = fixture(existing), db = database(before);
  const { POST } = await routes("app/api/admin/project-tracker-setup/route.js", db, ["POST"]);
  const response = await POST(request({ action: "activate_staff_timesheets", projectId }));
  assert.equal(response.status, status);
  assert.deepEqual(db.tables.project_tracker_templates[0].category_options, expectedCategories);
  if (existing) assert.ok(!db.writes.some((write) => write.table === "project_tracker_templates" && Object.hasOwn(write.payload, "category_options")), "Existing quick-enabled categories must not be rewritten.");
  assertBudgetAndHistoryUntouched(before, db);
}

// Approval creates standard templates but preserves old/custom/empty templates.
for (const [existing, expectedCategories] of [[null, expected], [{ category_options: ["Historical", "Custom"] }, ["Historical", "Custom"]], [{ category_options: [] }, []]]) {
  const before = fixture(existing), db = database(before);
  const { POST } = await routes("app/api/projects/[projectId]/activities/approval/route.js", db, ["POST"]);
  const response = await POST(request({ action: "administrator_override", reason: "Approved offline test" }), { params: { projectId } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(db.tables.project_tracker_templates[0].category_options, expectedCategories);
  assert.equal(db.rpcCalls.length, 1, "Approval must call the actual imported delivery helper exactly once.");
  assert.equal(db.generationReads.length, 1, "Actual generator must use the isolated no-pricing activity read.");
  assert.equal(body.notified, 0);
  assert.match(body.event_warning, /migration.*awaiting activation/i, "Missing prepared RPC is a saved-approval warning, not a 500.");
  if (existing) assert.ok(!db.writes.some((write) => write.table === "project_tracker_templates" && Object.hasOwn(write.payload, "category_options")), "Approval must not replace existing template categories.");
  if (existing && !expectedCategories.length) assert.match(body.tracker_warning, /existing tracker template/);
  assertBudgetAndHistoryUntouched(before, db);
}

// Actual delivery helper outcomes remain connected to the compiled approval
// handler. External RPC fixtures do not replace either function under test.
for (const [delivery, warning, notified] of [
  [{ result: { data: { success: true, notified: 2, reconciled: 2 }, error: null } }, null, 2],
  [{ result: { data: null, error: { code: "TEST_DELIVERY", message: "Synthetic delivery unavailable" } } }, /Synthetic delivery unavailable/, 0],
  [{ throws: true }, /transport failure/, 0],
  [{ result: { data: { success: true, notified: "2" }, error: null } }, /receipt could not be verified/, 0],
]) {
  const before = fixture({ category_options: ["Historical", "Custom"] }), db = database(before, delivery);
  const { POST } = await routes("app/api/projects/[projectId]/activities/approval/route.js", db, ["POST"]);
  const response = await POST(request({ action: "administrator_override", reason: "Approved offline test" }), { params: { projectId } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true); assert.equal(body.notified, notified);
  if (warning) assert.match(body.event_warning, warning); else assert.equal(body.event_warning, null);
  assert.equal(db.tables.projects[0].activities_approval_status, "approved");
  assert.equal(db.tables.project_approval_history.length, 1, "Saved approval history must not be replayed.");
  assert.equal(db.rpcCalls.length, 1);
  assert.equal(db.generationReads.length, 1);
  assert.deepEqual(db.tables.project_tracker_templates[0].category_options, before.project_tracker_templates[0].category_options);
  assertBudgetAndHistoryUntouched(before, db);
}

for (const invalidSession of [false, true]) {
  const before = fixture(null);
  if (!invalidSession) before.admin_emails = [];
  const db = database(before);
  const { POST } = await routes("app/api/projects/[projectId]/activities/approval/route.js", db, ["POST"]);
  const deniedRequest = invalidSession
    ? new Request("https://example.test/", { method: "POST", headers: { authorization: "Bearer invalid-token" }, body: JSON.stringify({ action: "administrator_override", reason: "Approved offline test" }) })
    : request({ action: "administrator_override", reason: "Approved offline test" });
  assert.equal((await POST(deniedRequest, { params: { projectId } })).status, invalidSession ? 401 : 403);
  assert.equal(db.writes.length, 0); assert.equal(db.rpcCalls.length, 0); assert.equal(db.generationReads.length, 0);
  assert.deepEqual(db.tables, before, "Unauthorised approval must leave every fixture table untouched.");
}

console.log("Standard work category foundation checks passed (offline).");
