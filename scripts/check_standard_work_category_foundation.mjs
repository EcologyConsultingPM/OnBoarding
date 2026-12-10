import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Offline only: evaluate the real route bodies with in-memory database doubles.
// No network, migrations, or writes to stored project data.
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
    projects: [{ id: projectId, name: "Offline fixture", status: "active", budget_hours: 24, budget_dollars: 2400, activities_approval_status: "draft" }],
    project_allocations: [{ project_id: projectId, staff_user_id: userId, active: true }],
    project_tracker_templates: template ? [{ id: uuid(6), project_id: projectId, locked: false, ...template }] : [],
    project_budget_sources: [{ id: sourceId, project_id: projectId, source_type: "original", approved_hours: 24, approved_value: 2400 }],
    project_budget_allocations: [{ id: allocationId, project_id: projectId, budget_source_id: sourceId, allocation_name: "Historic budget", allocation_hours: 24, hours_consumed: 7, status: "active", staff_visible: true }],
    project_activities: [{ id: activityId, project_id: projectId, is_active: true, title: "Legacy activity", task_category: "Legacy category", budget_hours: 8 }],
    project_activity_assignees: [], project_tracker_settings: [], portal_events: [], project_tracker_setting_events: [], project_approval_history: [],
  };
}
function database(seed) {
  const tables = structuredClone(seed), writes = [];
  let next = 100;
  const admin = { from(table) {
    const query = { operation: "select", filters: [], payload: null, head: false, limit: null };
    const matches = (row) => query.filters.every(([op, key, value]) => op === "eq" ? row[key] === value : op === "neq" ? row[key] !== value : op === "in" ? value.includes(row[key]) : op === "is" ? (row[key] ?? null) === value : true);
    const execute = (single = false) => {
      tables[table] ||= [];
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
      select(_columns, options) { query.head = Boolean(options?.head); return this; },
      eq(key, value) { query.filters.push(["eq", key, value]); return this; },
      neq(key, value) { query.filters.push(["neq", key, value]); return this; },
      is(key, value) { query.filters.push(["is", key, value]); return this; },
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
  return { tables, writes, access: { admin, isAdmin: true, user: { id: userId } } };
}
async function routes(path, db, names) {
  let source = await read(path);
  source = source.replace(/^import .*?;\s*$/gm, "").replace(/^export\s+/gm, "");
  const context = { guardQAGate: async () => null, Response, URL, console, STANDARD_WORK_CATEGORIES: categories, requireSession: async () => db.access,
    serverError: (error) => Response.json({ error: error.message }, { status: 500 }),
    // Stub out the unrelated budget generator: tests must never touch budgets.
    generateTrackerFromActivities: async () => ({ skipped: true }) };
  vm.runInNewContext(`${source}\nglobalThis.handlers = { ${names.join(", ")} };`, context, { filename: path });
  return context.handlers;
}
const request = (body) => ({ json: async () => body });
const get = () => ({ url: `https://example.test/?projectId=${projectId}` });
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
  if (existing) assert.ok(!db.writes.some((write) => write.table === "project_tracker_templates" && Object.hasOwn(write.payload, "category_options")), "Approval must not replace existing template categories.");
  if (existing && !expectedCategories.length) assert.match(body.tracker_warning, /existing tracker template/);
  assertBudgetAndHistoryUntouched(before, db);
}

console.log("Standard work category foundation checks passed (offline).");
