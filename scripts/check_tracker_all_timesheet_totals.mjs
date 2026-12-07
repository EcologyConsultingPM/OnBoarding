import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createRequire } from "node:module";

// Real route and shared pricing helpers, exercised only against memory fixtures.
// No application server, credentials, HTTP calls, database or persisted writes.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const dataUrl = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;
const chargeUrl = dataUrl(await read("lib/projectTrackerChargeRates.js"));
const charge = await import(chargeUrl);
const actual = await import(dataUrl((await read("lib/projectTrackerUnassignedActuals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const allActual = await import(dataUrl((await read("lib/projectTrackerAllTimesheetTotals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const periods = await import(dataUrl(await read("lib/projectBudgetPeriods.js")));
const routeSource = await read("app/api/admin/project-tracker/route.js");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = uuid(1), S = uuid(2), V = uuid(3), CLOSED = uuid(4), DRAFT = uuid(5);
const A = uuid(6), VA = uuid(7), CA = uuid(8), IA = uuid(9), MANUAL = uuid(10);
const ECO = uuid(11), SENIOR = "d07b78be-c1e7-4bf5-94fa-5366a59cb408", MANAGER = "577f0587-e75c-4c35-8013-1b334c348871";
const ADMIN = uuid(12), OTHER = uuid(13);
const project = { id: P, name: "Isolated fixture", status: "active", deleted_at: null, budget_dollars: 99999, budget_hours: 999, default_hourly_rate: 8888 };
const sources = [
  { id: S, project_id: P, source_type: "original", approval_status: "approved", approved_value: 5000, approved_hours: 30 },
  { id: V, project_id: P, source_type: "variation", approval_status: "approved", approved_value: 700, approved_hours: 4 },
  { id: uuid(14), project_id: P, source_type: "variation", approval_status: "approved", approved_value: 300, approved_hours: 2 },
  { id: CLOSED, project_id: P, source_type: "original", approval_status: "closed", approved_value: 9000, approved_hours: 60 },
  { id: DRAFT, project_id: P, source_type: "variation", approval_status: "draft", approved_value: 40000, approved_hours: 800 },
];
const alloc = (id, source, status, spend = 9999, hours = 99, cost = 9000) => ({ id, project_id: P, budget_source_id: source, status, hours_consumed: hours, charge_out_spend: spend, internal_cost: cost, allocation_value: 100000, allocation_hours: 1000 });
const allocations = [alloc(A, S, "active"), alloc(VA, V, "active"), alloc(CA, CLOSED, "closed"), alloc(IA, S, "closed"), alloc(MANUAL, S, "active", 450, 3, 220)];
function entry(n, staff, hours, rate, allocation, source, custom = {}) {
  return { id: uuid(n), project_id: P, staff_user_id: staff, budget_allocation_id: allocation, budget_source_id: source,
    hours, status: n % 2 ? "active" : "completed", activity_category: "Fieldwork", created_at: `2026-11-${String((n % 25) + 1).padStart(2, "0")}T00:00:00Z`,
    custom_data: { charge_rate_stamped: true, charge_role: charge.trackerChargeRole(staff), charge_rate_snapshot: rate, ...custom } };
}
const entries = [
  entry(20, ECO, 2, 180, A, S, { km: 10, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1.25 }),
  entry(21, MANAGER, 1.5, 150, CA, CLOSED, { km: 5, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1.5 }),
  entry(22, SENIOR, 1, 240, VA, V, { km: 8, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 0 }),
  entry(23, ECO, 0.5, 190, null, null, { km: 3, budget_assignment: "unassigned" }),
  entry(24, ECO, 1, 155, null, null), // orphaned/null assignment still counts
  entry(25, SENIOR, 0.25, 210, IA, S), // closed allocation on an approved source
];
function mockAdmin(tables, failures = {}) {
  const db = structuredClone(tables), calls = [], writes = [];
  return { db, calls, writes, auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: null }) } }, from(table) {
    let columns = "*", countMode = null, range = null, operation = "read", payload = null;
    const filters = [], order = [];
    const q = {
      select(value, options = {}) { columns = value; countMode = options.count ?? null; return q; },
      eq(key, value) { filters.push((r) => r[key] === value); return q; },
      neq(key, value) { filters.push((r) => r[key] !== value); return q; },
      is(key, value) { filters.push((r) => (r[key] ?? null) === value); return q; },
      in(key, values) { filters.push((r) => values.includes(r[key])); return q; },
      order(key, opts = {}) { order.push([key, opts.ascending !== false]); return q; },
      range(first, last) { range = [first, last]; return q; },
      update(value) { operation = "update"; payload = value; return q; },
      then(resolve, reject) {
        calls.push({ table, operation, columns, range, countMode });
        if (failures[table]) return Promise.resolve({ data: null, error: failures[table], count: null }).then(resolve, reject);
        if (operation !== "read") writes.push({ table, payload });
        let rows = (db[table] || []).filter((r) => filters.every((fn) => fn(r)));
        const count = countMode === "exact" ? rows.length : null;
        rows = [...rows].sort((a, b) => { for (const [key, asc] of order) { const v = String(a[key] || "").localeCompare(String(b[key] || "")); if (v) return asc ? v : -v; } return 0; });
        rows = range ? rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)) : rows.slice(0, 1000);
        rows = rows.map((row) => columns === "*" ? structuredClone(row) : Object.fromEntries(columns.split(",").map((key) => [key.trim(), structuredClone(row[key.trim()])])));
        return Promise.resolve({ data: rows, error: null, count }).then(resolve, reject);
      },
    };
    return q;
  } };
}
function context(admin) {
  const access = { admin, isAdmin: true, user: { id: ADMIN } };
  const ctx = vm.createContext({ Response, Request, URL, Date, console, ...charge, ...actual, ...allActual, ...periods,
    requireSession: async () => access, requirePortalResource: async () => null,
    serverError: (e) => Response.json({ error: e.message }, { status: 500 }) });
  vm.runInContext(routeSource.replace(/^import .*;\n/gm, "").replace(/^export /gm, ""), ctx);
  return ctx;
}
const tables = (rows, cards = []) => ({ projects: [project], project_budget_sources: sources, project_budget_allocations: allocations,
  project_tracker_entries: rows, project_charge_rates: cards, project_allocations: [{ id: uuid(15), project_id: P, staff_user_id: ECO, active: true, hourly_rate: 7777 }],
  project_activities: [], project_activity_assignees: [], project_tracker_settings: [] });
const admin = mockAdmin(tables(entries));
const tracker = context(admin);
const build = (rows, rates = new Map(), src = sources, allocs = allocations, proj = project) => tracker.buildProjectTracker(proj, src, allocs, [], rows, 1, {}, new Map(), new Map(), true, new Map([[ECO, 7777]]), rates);
const input = structuredClone({ entries, sources, allocations, project });
const mixed = build([...entries, entries[0], entry(26, OTHER, 999, 999, null, null, { km: 0 }), { ...entries[0], project_id: OTHER }].filter((e) => e.id !== uuid(26)));
const f = mixed.financials;
const expectedCharge = 2 * 180 + 10 * 1.25 + 1.5 * 150 + 5 * 1.5 + 240 + 0.5 * 190 + 155 + 0.25 * 210;
const expectedInternal = 2 * 75 + 10 * 0.9 + 1.5 * 70 + 5 * 0.9 + 81 + 8 * 0.9 + 0.5 * 75 + 3 * 0.9 + 75 + 0.25 * 81;
const round = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
assert.equal(f.originalBudget, 5000); assert.equal(f.variationBudget, 1000); assert.equal(f.overallBudget, 6000);
assert.equal(f.budgetHours, 36); assert.equal(f.usedHours, 6.25); assert.equal(f.remainingHours, 29.75);
assert.equal(f.chargeOutSpend, round(expectedCharge)); assert.equal(f.remainingBudget, round(6000 - expectedCharge));
assert.equal(f.internalCost, round(expectedInternal)); assert.equal(f.estimatedProfit, round(6000 - expectedInternal));
assert.equal(f.historicalUsedHours, 1.75); assert.equal(f.historicalChargeOutSpend, round(1.5 * 150 + 5 * 1.5 + 0.25 * 210));
assert.equal(f.lifetimeUsedHours, f.usedHours); assert.equal(f.lifetimeChargeOutSpend, f.chargeOutSpend);
assert.equal(mixed.entrySummary.count, 6); assert.equal(mixed.entrySummary.all.length, 6); assert.equal(f.unassigned.count, 1);
assert.equal(f.unassigned.chargeOutSpend, 95); assert.equal(f.chargeOutSpendComplete, true);
assert.equal(f.unattributedAllocationActuals.chargeOutSpend, 450); assert.equal(f.unattributedAllocationActuals.hours, 3);
assert.equal(f.unattributedAllocationActuals.internalCost, 220); assert.equal(f.unattributedAllocationActuals.includedInProjectTotals, false);
assert.equal(mixed.sources[0].allocations.find((a) => a.id === A).charge_out_spend, 9999, "Stored allocation display remains untouched");
assert.deepEqual({ entries, sources, allocations, project }, input, "No input rows or budgets are changed");
assert.equal(allActual.summarizeTrackerFinancialEntries([entries[0], entries[0]]).count, 1, "Shared aggregate deduplicates entry IDs");

// The current project card is used only where no trustworthy rate was ever
// stamped. Legacy stored mileage without a stamped charge remains reference-only.
const legacy = entry(30, ECO, 4, 0, CA, CLOSED, { charge_rate_stamped: false, charge_rate_snapshot: 888, km: 6, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 2 });
const byRole = new Map([["Ecologist", 260], ["Senior Ecologist", 500], ["Project Manager", 500]]);
let priced = build([entries[0], legacy], byRole).financials;
assert.equal(priced.chargeOutSpend, 2 * 180 + 10 * 1.25 + 4 * 260 + 6 * 2);
assert.equal(priced.timesheetActuals.currentRateFallbackCount, 1); assert.equal(priced.timesheetActuals.currentRateFallbackHours, 4);
assert.equal(priced.timesheetActuals.currentRateFallbackLabourCharge, 4 * 260);
assert.equal(priced.chargeOutSpendComplete, true);
assert.equal(build([entries[0]], new Map([["Ecologist", 999]])).financials.chargeOutSpend, 2 * 180 + 10 * 1.25, "Changed project card never reprices trusted snapshots");
let incomplete = build([entries[0], legacy]).financials;
assert.equal(incomplete.usedHours, 6); assert.equal(incomplete.timesheetActuals.unpricedLabourCount, 1);
assert.equal(incomplete.timesheetActuals.unpricedLabourHours, 4); assert.equal(incomplete.chargeOutSpendKnown, 2 * 180 + 10 * 1.25 + 6 * 2);
assert.equal(incomplete.chargeOutSpend, null); assert.equal(incomplete.remainingBudget, null); assert.equal(incomplete.chargeOutSpendComplete, false);
assert.equal(incomplete.internalCost, round(2 * 75 + 10 * 0.9 + 4 * 75 + 6 * 0.9));
const wrongRole = entry(31, ECO, 2, 120, A, S, { charge_role: "Project Manager" });
const invalidSnapshot = entry(32, ECO, 1, "120", A, S);
const invalidMileage = entry(33, ECO, 1, 120, A, S, { km: 4, mileage_charge_stamped: true, mileage_charge_rate_snapshot: -1 });
for (const invalid of [wrongRole, invalidSnapshot, invalidMileage]) {
  const x = build([invalid], byRole).financials;
  assert.equal(x.chargeOutSpend, null); assert.equal(x.remainingBudget, null); assert.equal(x.timesheetActuals.currentRateFallbackCount, 0);
}
assert.equal(build([invalidMileage], byRole).financials.timesheetActuals.invalidMileageCount, 1);
assert.equal(build([entry(34, ECO, 1, 180, null, null, { budget_assignment: "unassigned", charge_rate_stamped: false })], byRole).financials.unassigned.chargeOutSpend, 260);
const noSources = build([entries[0]], byRole, [], [], { ...project, budget_dollars: 5000, budget_hours: 30 }).financials;
assert.equal(noSources.overallBudget, 5000); assert.equal(noSources.budgetHours, 30); assert.equal(noSources.remainingBudget, 5000 - (2 * 180 + 10 * 1.25));
const variationOnly = build([entries[0]], byRole, [sources[3], sources[1]], allocations).financials;
assert.equal(variationOnly.overallBudget, 700); assert.equal(variationOnly.budgetHours, 4);

// Full route GET, >1,000 row pagination, card loading and access when rates
// cannot be resolved. Portfolio GET makes no event-read write.
const many = Array.from({ length: 2005 }, (_, n) => entry(1000 + n, ECO, 0.25, 0, A, S, { charge_rate_stamped: false, charge_rate_snapshot: null, km: 0 }));
const countProbe = mockAdmin(tables([...many, entries[0], { ...entry(4000, ECO, 1, 180, A, S), project_id: OTHER }]));
const countQuery = () => countProbe.from("project_tracker_entries").select("id", { count: "exact" }).eq("project_id", P).order("id");
const middle = await countQuery().range(1000, 1002);
assert.equal(middle.count, many.length + 1, "Exact count is filtered but not limited by the requested range.");
assert.deepEqual(middle.data.map((row) => row.id), [...many, entries[0]].map((row) => row.id).sort().slice(1000, 1003));
const capped = await countQuery().range(0, 1500);
assert.equal(capped.count, many.length + 1); assert.equal(capped.data.length, 1000, "The mock applies the server row cap after the range.");
const finalPage = await countQuery().range(2000, 2999);
assert.equal(finalPage.count, many.length + 1); assert.equal(finalPage.data.length, many.length + 1 - 2000);
const empty = await countProbe.from("project_tracker_entries").select("id", { count: "exact" }).eq("project_id", uuid(9999)).range(0, 999);
assert.equal(empty.count, 0); assert.deepEqual(empty.data, []);
assert.equal((await countProbe.from("project_tracker_entries").select("id").range(0, 0)).count, null, "Counts are returned only when requested.");

// A real client supplies counts and stable IDs; explicitly simulate malformed
// responses separately to ensure the route continues to fail closed.
async function scriptedPagination(pages) {
  return tracker.trackerPages(() => ({ order() { return this; }, range() { return Promise.resolve(pages.shift()); } }));
}
for (const pages of [
  [{ data: [], error: null, count: null }],
  [{ data: [], error: null, count: 1 }],
  [{ data: [{ id: "a" }, { id: "a" }], error: null, count: 2 }],
  [{ data: [{}], error: null, count: 1 }],
  [{ data: [{ id: "a" }], error: null, count: 2 }, { data: [{ id: "b" }], error: null, count: 3 }],
]) {
  const incomplete = await scriptedPagination(pages);
  assert.ok(incomplete.error, "Incomplete, inconsistent, or non-unique paging results are rejected.");
  assert.equal(incomplete.data, null); assert.equal(incomplete.partial, true);
}
const card = { project_id: P, senior_ecologist_rate: 300, ecologist_rate: 260, project_manager_rate: 200, confirmed_by: ADMIN, confirmed_at: "2026-12-01T00:00:00Z" };
const runGet = async (database) => { const response = await context(database).GET(new Request(`https://fixture.test/api/admin/project-tracker?projectId=${P}&view=portfolio`)); return { response, body: await response.json() }; };
const loadedAdmin = mockAdmin(tables([...many, entries[0]], [card]));
const before = structuredClone(loadedAdmin.db);
let result = await runGet(loadedAdmin);
assert.equal(result.response.status, 200, JSON.stringify(result.body));
assert.equal(result.body.project.financials.usedHours, 2005 * 0.25 + 2);
assert.equal(result.body.project.financials.chargeOutSpend, 2005 * 0.25 * 260 + 2 * 180 + 10 * 1.25);
assert.equal(result.body.project.financials.timesheetActuals.currentRateFallbackCount, 2005);
assert.equal(loadedAdmin.calls.filter((c) => c.table === "project_tracker_entries").length, 3);
assert.deepEqual(loadedAdmin.calls.filter((c) => c.table === "project_tracker_entries").map((c) => [c.countMode, c.range]), [["exact", [0, 999]], ["exact", [1000, 1999]], ["exact", [2000, 2999]]]);
assert.equal(loadedAdmin.calls.filter((c) => c.table === "project_charge_rates").length, 1);
assert.equal(loadedAdmin.writes.length, 0); assert.deepEqual(loadedAdmin.db, before);
const legacySenior = entry(40, SENIOR, 2, 0, A, S, { charge_rate_stamped: false });
const legacyManager = entry(41, MANAGER, 3, 0, A, S, { charge_rate_stamped: false });
result = await runGet(mockAdmin(tables([legacySenior, legacyManager], [{ ...card, senior_ecologist_rate: "300", project_manager_rate: "200" }])));
assert.equal(result.response.status, 200);
assert.equal(result.body.project.financials.chargeOutSpend, 2 * 300 + 3 * 200, "Fallback uses each employee's project role, not a default rate");
for (const cards of [[], [{ ...card, confirmed_at: null }], [{ ...card, ecologist_rate: null }], [card, card]]) {
  const db = mockAdmin(tables([legacy], cards));
  result = await runGet(db);
  assert.equal(result.response.status, 200); assert.equal(result.body.project.financials.usedHours, 4);
  assert.equal(result.body.project.financials.chargeOutSpend, null); assert.equal(result.body.project.financials.remainingBudget, null);
  assert.equal(result.body.project.financials.timesheetActuals.unpricedLabourCount, 1);
}
const noTable = mockAdmin(tables([legacy]), { project_charge_rates: { code: "42P01", message: "relation does not exist" } });
result = await runGet(noTable); assert.equal(result.response.status, 200); assert.equal(result.body.project.financials.chargeOutSpend, null);
const noEntriesTable = mockAdmin(tables([]), { project_tracker_entries: { code: "42P01", message: "entry table missing" } });
result = await runGet(noEntriesTable); assert.equal(result.response.status, 500, "Missing timesheet data cannot be reported as zero");
const onlyStamped = mockAdmin(tables([entries[0]]));
result = await runGet(onlyStamped); assert.equal(result.response.status, 200);
assert.equal(onlyStamped.calls.filter((c) => c.table === "project_charge_rates").length, 0, "Snapshot-only projects do not depend on today's card");

const swc = createRequire(import.meta.url)("next/dist/build/swc");
await swc.transform(routeSource, { filename: "route.js", jsc: { parser: { syntax: "ecmascript" }, target: "es2022" }, module: { type: "commonjs" } });
console.log("PASS: all-entry tracker totals, closed/active/unassigned/orphan work, approved variations, duplicate IDs, separate unattributed caches, role snapshots and project-card fallback, missing/invalid rates, stamped mileage, >2,000-row paginated GET and immutable in-memory fixtures. No live services or writes.");
