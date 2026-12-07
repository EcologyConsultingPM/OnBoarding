import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Execute real read-side code against local in-memory PostgREST fixtures only.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const dataUrl = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;
const chargeUrl = dataUrl(await read("lib/projectTrackerChargeRates.js"));
const charge = await import(chargeUrl);
const actuals = await import(dataUrl((await read("lib/projectTrackerUnassignedActuals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const allUrl = dataUrl((await read("lib/projectTrackerAllTimesheetTotals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl)));
const all = await import(allUrl);
const mini = await import(dataUrl((await read("lib/projectTrackerMiniOverview.js")).replace('"./projectTrackerAllTimesheetTotals"', JSON.stringify(allUrl))));
const adminSource = await read("app/api/admin/project-tracker/route.js");
const healthSource = await read("app/api/project-health-report/route.js");
const miniSource = await read("app/api/admin/project-tracker-mini-overview/route.js");
const staffSource = await read("app/api/project-tracker-entries/route.js");
const uiSource = await read("components/AdminProjectTracker.js");
const strip = (source) => source.replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
const trackerContext = vm.createContext({ Response, Headers, Date, ...charge, ...actuals, ...all });
vm.runInContext(strip(adminSource.slice(0, adminSource.indexOf("async function trackerData("))), trackerContext);

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = id(1), STAFF = id(2), COLLEAGUE = id(3), BASE = id(4), V1 = id(5), V2 = id(6), OLD = id(7), DRAFT = id(8), MOVE = id(9);
const A = id(10), AV1 = id(11), AV2 = id(12), OLD_A = id(13), INACTIVE_A = id(14), DRAFT_A = id(15);
const project = { id: P, name: "Accepted scope", client_name: "Client", status: "active", deleted_at: null, budget_dollars: 7505, budget_hours: 33.5, default_hourly_rate: 9999 };
const source = (sourceId, type, value, hours, approval = "approved") => ({ id: sourceId, project_id: P, source_type: type, approved_value: value, approved_hours: hours, approval_status: approval, source_code: sourceId, source_name: type });
const allocation = (allocationId, sourceId, hours = 0, spend = 0, cost = 0, status = "active") => ({ id: allocationId, project_id: P, budget_source_id: sourceId, status, staff_visible: true, allocation_code: "FIELD", allocation_name: "Field", allocation_hours: 1000, hours_consumed: hours, charge_out_spend: spend, internal_cost: cost });
const entry = (n, sourceId, allocationId, hours, rate, options = {}) => ({ id: id(n), project_id: P, staff_user_id: options.staff || STAFF, budget_source_id: sourceId, budget_allocation_id: allocationId, work_date: `2026-11-${String(1 + n % 28).padStart(2, "0")}`, hours, status: options.status || "completed", custom_data: rate === null ? { ...(options.meta || {}) } : { charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: rate, ...(options.meta || {}) } });
const original = source(OLD, "original", 80000, 400, "closed");
const item1b = source(V1, "variation", "7505", "33.5");
const card = { project_id: P, senior_ecologist_rate: 300, ecologist_rate: 200, project_manager_rate: 190, confirmed_by: id(90), confirmed_at: "2026-12-01T00:00:00Z" };

function mockAdmin(fixture, errors = {}) {
  const tables = structuredClone({ projects: [fixture.project || project], project_activities: [],
    project_allocations: [{ id: id(50), project_id: P, staff_user_id: STAFF, active: true, hourly_rate: 9999, allocated_hours: 20 }],
    project_tracker_settings: [{ project_id: P, tracker_visible: true }], project_tracker_templates: [{ project_id: P, locked: true, category_options: [], column_definitions: [] }],
    // A database primary key is unique; duplicate-ID reconciliation is tested
    // directly against the tracker helper rather than faking impossible DB rows.
    project_tracker_entries: [...new Map((fixture.entries || []).map((row) => [row.id, row])).values()], project_budget_sources: fixture.sources || [], project_budget_allocations: fixture.allocations || [], project_charge_rates: fixture.cards || [] });
  const calls = [], writes = [];
  return { tables, calls, writes, from(table) {
    let columns = "*", range = null, single = false; const filters = [], orders = [];
    const q = {
      select(value) { columns = value; return q; },
      is(key, value) { filters.push((row) => (row[key] ?? null) === value); return q; },
      eq(key, value) { filters.push((row) => row[key] === value); return q; },
      neq(key, value) { filters.push((row) => row[key] !== value); return q; },
      in(key, values) { filters.push((row) => values.includes(row[key])); return q; },
      order(key, options = {}) { orders.push([key, options.ascending !== false]); return q; },
      range(first, last) { range = [first, last]; return q; },
      limit(last) { range = [0, last - 1]; return q; },
      maybeSingle() { single = true; return q; },
      update() { writes.push([table, "update"]); throw new Error("Unexpected write"); },
      insert() { writes.push([table, "insert"]); throw new Error("Unexpected write"); },
      delete() { writes.push([table, "delete"]); throw new Error("Unexpected write"); },
      then(resolve, reject) {
        calls.push({ table, columns, range, orders });
        const failure = errors[table];
        if (failure && (failure.after === undefined || (range?.[0] ?? 0) >= failure.after)) return Promise.resolve({ data: null, error: failure.error || failure }).then(resolve, reject);
        let rows = (tables[table] || []).filter((row) => filters.every((filter) => filter(row))).slice();
        rows.sort((left, right) => { for (const [key, asc] of orders) { const c = String(left[key] ?? "").localeCompare(String(right[key] ?? "")); if (c) return asc ? c : -c; } return 0; });
        const count = rows.length;
        rows = range ? rows.slice(range[0], range[1] + 1) : rows;
        const fields = columns.split(/,(?![^()]*\))/).map((field) => field.trim());
        const data = rows.map((row) => Object.fromEntries(fields.map((field) => {
          if (!field.includes(":")) return [field, structuredClone(row[field])];
          const alias = field.split(":")[0];
          const relation = { project: ["projects", "project_id"], source: ["project_budget_sources", "budget_source_id"], allocation: ["project_budget_allocations", "budget_allocation_id"], activity: ["project_activities", "activity_id"] }[alias];
          const linked = relation && (tables[relation[0]] || []).find((item) => item.id === row[relation[1]]);
          return [alias, linked ? Object.fromEntries(field.slice(field.indexOf("(") + 1, -1).split(",").map((key) => [key.trim(), structuredClone(linked[key.trim()])])) : null];
        })));
        return Promise.resolve({ data: single ? data[0] || null : data, count, error: null }).then(resolve, reject);
      },
    };
    return q;
  } };
}
async function runRoute(sourceCode, db, staff = false) {
  const context = vm.createContext({ Response, Headers, Request, URL, Date, console, ...charge, ...actuals, ...all, ...mini,
    requireSession: async () => ({ admin: db, isAdmin: !staff, user: { id: STAFF } }),
    requirePortalResource: async () => null,
    serverError: (error) => Response.json({ error: error.message }, { status: 500 }),
    listDirectoryUsers: async () => [{ id: STAFF, name: "Staff" }, { id: COLLEAGUE, name: "Colleague" }],
    loadStaffProjectAssignments: async () => ({ legacy: true, rows: [], activities: [] }),
    summarizeStaffProjectAssignments: () => new Map(), emptyStaffProjectAssignmentSummary: () => ({}),
    selectWithHoursFlags: async (build, columns) => build(columns), hoursPayload: () => ({}),
  });
  vm.runInContext(strip(sourceCode), context);
  const response = await context.GET(new Request(`https://fixture.invalid/${staff ? `?projectId=${P}` : ""}`));
  if (!staff) {
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.match(response.headers.get("vary"), /Authorization/i);
  }
  return { status: response.status, body: await response.json() };
}
function tracker(fixture, rates = new Map()) {
  return trackerContext.buildProjectTracker(fixture.project || project, fixture.sources || [], fixture.allocations || [], [], fixture.entries || [], 1, {}, new Map(), new Map(), true, new Map(), rates);
}
async function check(fixture, expected) {
  const before = structuredClone(fixture), db = mockAdmin(fixture), beforeTables = structuredClone(db.tables);
  const rates = await all.loadCurrentTrackerRoleRates(db, [P]);
  const result = tracker(fixture, rates.get(P) || new Map());
  const health = await runRoute(healthSource, db), overview = await runRoute(miniSource, db), staff = await runRoute(staffSource, db, true);
  for (const response of [health, overview, staff]) assert.equal(response.status, 200, JSON.stringify(response.body));
  const row = health.body.rows[0], sf = staff.body.eligibleProjects.find((p) => p.id === P).financials, board = staff.body.board.totals;
  for (const [key, value] of Object.entries(expected)) assert.equal(result.financials[key], value, `Admin ${key}`);
  for (const [key, report] of Object.entries({ overallBudget: "budgetDollars", budgetHours: "budgetHours", usedHours: "usedHours", chargeOutSpend: "currentSpend", chargeOutSpendKnown: "chargeOutSpendKnown", chargeOutSpendComplete: "chargeOutSpendComplete", internalCost: "deliveryCost", estimatedProfit: "estimatedProfit", remainingBudget: "remainingBudget", remainingHours: "remainingHours", historicalUsedHours: "historicalUsedHours", historicalChargeOutSpend: "historicalChargeOutSpend", historicalInternalCost: "historicalInternalCost", lifetimeUsedHours: "lifetimeUsedHours", lifetimeChargeOutSpend: "lifetimeChargeOutSpend", lifetimeInternalCost: "lifetimeInternalCost" })) assert.equal(row[report], result.financials[key], `Health ${report} vs tracker ${key}`);
  assert.equal(overview.body.projects[0].currentSpend, result.financials.chargeOutSpend, "Mini spend matches all-entry tracker");
  for (const [admin, name] of Object.entries({ overallBudget: "budget", budgetHours: "budgetHours", usedHours: "usedHours", chargeOutSpend: "actualSpend", remainingBudget: "remainingBudget", remainingHours: "remainingHours" })) assert.equal(sf[name], result.financials[admin], `Staff ${name} vs tracker`);
  for (const [name, field] of Object.entries({ budget: "budget", budgetHours: "budgetHours", hoursConsumed: "usedHours", actualSpend: "actualSpend", remainingBudget: "remainingBudget", hoursRemaining: "remainingHours" })) assert.equal(board[name], sf[field], `Team board ${name} vs staff overview`);
  assert.equal(db.writes.length, 0, "Read paths must not write historical records");
  assert.deepEqual(db.tables, beforeTables); assert.deepEqual(fixture, before);
  const miniJson = JSON.stringify(overview.body), staffJson = JSON.stringify(staff.body);
  for (const key of ["custom_data", "charge_rate_snapshot", "hourly_rate", "internal_cost"]) assert(!miniJson.includes(key), `Mini response exposed ${key}`);
  for (const key of ["charge_rate_snapshot", "charge_role", "charge_rate_stamped", "internal_cost", "9999"]) assert(!staffJson.includes(key), `Staff response exposed ${key}`);
  return { result, row, overview: overview.body, staff: staff.body, calls: db.calls };
}

// Closed original's realistic daily records still count once against the sole
// approved variation; the old cache is not an extra source of hours or money.
const historicalEntries = Array.from({ length: 38 }, (_, n) => ({ ...entry(1000 + n, OLD, OLD_A, n === 37 ? 1 : 8, 136), work_date: new Date(Date.UTC(2026, 8, n + 1)).toISOString().slice(0, 10) }));
const brooklyn = { sources: [original, item1b], allocations: [allocation(OLD_A, OLD, 297, 40414.5, 24248.7), allocation(AV1, V1, 777, 88888, 66666)], entries: [...historicalEntries, entry(120, V1, AV1, 2, 175), entry(121, null, null, 1, 160, { meta: { budget_assignment: "unassigned", km: 10, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1.2 } })] };
let checked = await check(brooklyn, {
  originalBudget: 0, variationBudget: 7505, overallBudget: 7505, budgetHours: 33.5,
  usedHours: 300, chargeOutSpend: 297 * 136 + 2 * 175 + 160 + 12, internalCost: 300 * 75 + 9,
  historicalUsedHours: 297, historicalChargeOutSpend: 297 * 136, historicalInternalCost: 297 * 75,
  lifetimeUsedHours: 300, lifetimeChargeOutSpend: 297 * 136 + 2 * 175 + 160 + 12,
  estimatedProfit: 7505 - (300 * 75 + 9), remainingBudget: 7505 - (297 * 136 + 2 * 175 + 160 + 12), remainingHours: 33.5 - 300,
});
assert.equal(checked.row.health, "At Risk", "Historical work must contribute to overruns");
assert.equal(checked.result.entrySummary.submittedHours, 300); assert.equal(checked.result.entrySummary.all.length, 40);
assert.equal(checked.result.sources.length, 2); assert.equal(checked.result.financials.unassigned.hours, 1);

// Original plus multiple variations add once; draft, closed, internal moves and
// the cached register do not add funding. Their work and inactive allocations do
// contribute, while stale allocation caches are never counted as additional work.
const mixedEntries = [entry(130, BASE, A, 5, 200), entry(131, V1, AV1, 2, 200), entry(132, V2, AV2, 1, 250, { staff: COLLEAGUE }), entry(133, BASE, INACTIVE_A, 3, 200), entry(134, DRAFT, DRAFT_A, 1, 200, { status: "active" }), entry(135, null, null, 1, 150, { meta: { budget_assignment: "unassigned" } })];
const mixed = { project: { ...project, budget_dollars: 99999, budget_hours: 999 }, sources: [source(BASE, "original", 10000, 50), source(V1, "variation", 2500, 10), source(V2, "variation", 1000, 8), source(DRAFT, "variation", 5000, 20, "draft"), source(OLD, "variation", 9000, 90, "closed"), source(MOVE, "internal_reallocation", 8000, 80)], allocations: [allocation(A, BASE, 900, 99999, 88888), allocation(AV1, V1, 2, 400, 240), allocation(AV2, V2), allocation(INACTIVE_A, BASE, 3, 600, 360, "closed"), allocation(DRAFT_A, DRAFT, 1, 200, 120)], entries: [...mixedEntries, structuredClone(mixedEntries[0])] };
checked = await check(mixed, { originalBudget: 10000, variationBudget: 3500, overallBudget: 13500, budgetHours: 68, usedHours: 13, chargeOutSpend: 2600, internalCost: 13 * 75, estimatedProfit: 13500 - 13 * 75, historicalUsedHours: 4, historicalChargeOutSpend: 800, historicalInternalCost: 300, lifetimeUsedHours: 13, lifetimeChargeOutSpend: 2600 });
assert.equal(checked.result.financials.timesheetActuals.count, 6, "Duplicate ID is counted once");
assert.equal(checked.staff.board.totals.entryCount, 6);

const months = ["2026-10", "2026-11", "2026-12", "2027-01"];
await check({ project: { ...project, budget_dollars: 10000, budget_hours: 120 }, sources: months.map((month, index) => ({ ...source(id(200 + index), index ? "variation" : "original", 2500, 30), service_period_start: `${month}-01` })), allocations: months.map((_, index) => allocation(id(210 + index), id(200 + index), 1, 150, 90)), entries: months.map((month, index) => ({ ...entry(220 + index, id(200 + index), id(210 + index), 1, 150), work_date: `${month}-10` })) }, { originalBudget: 2500, variationBudget: 7500, overallBudget: 10000, budgetHours: 120, usedHours: 4, chargeOutSpend: 600, internalCost: 300, estimatedProfit: 9700, historicalUsedHours: 0 });
await check({ sources: [source(MOVE, "internal_reallocation", 7505, 33.5)] }, { originalBudget: 0, variationBudget: 0, overallBudget: 0, budgetHours: 0, usedHours: 0, chargeOutSpend: 0 });
checked = await check({ sources: [original], allocations: [allocation(OLD_A, OLD, 297, 40414.5, 24248.7)], entries: historicalEntries }, { overallBudget: 0, budgetHours: 0, usedHours: 297, chargeOutSpend: 297 * 136, internalCost: 297 * 75, estimatedProfit: -(297 * 75), historicalUsedHours: 297, lifetimeUsedHours: 297 });
assert.equal(checked.row.estimatedProfit, -(297 * 75));

// True legacy funding uses the project register; old personal/default rates
// cannot price entries. A confirmed current role card is an explicit fallback,
// but never replaces a valid historical snapshot or an invalid stamped one.
const legacy = { project: { ...project, budget_dollars: 1200, budget_hours: 8 }, entries: [entry(230, null, null, 2, 150), entry(231, null, null, 1, null)], cards: [card] };
checked = await check(legacy, { originalBudget: 1200, overallBudget: 1200, budgetHours: 8, usedHours: 3, chargeOutSpend: 500, internalCost: 225, estimatedProfit: 975, lifetimeChargeOutSpend: 500 });
assert.equal(checked.result.financials.timesheetActuals.currentRateFallbackCount, 1);
assert.equal(checked.result.financials.timesheetActuals.currentRateFallbackLabourCharge, 200);
checked = await check({ ...legacy, cards: [] }, { usedHours: 3, chargeOutSpend: null, chargeOutSpendKnown: 300, chargeOutSpendComplete: false, remainingBudget: null, internalCost: 225 });
assert.equal(checked.row.health, "Watch");
checked = await check({ ...legacy, entries: [entry(232, null, null, 1, null, { meta: { charge_rate_stamped: true, charge_role: "Ecologist", charge_rate_snapshot: "200" } })] }, { usedHours: 1, chargeOutSpend: null, chargeOutSpendKnown: 0, chargeOutSpendComplete: false });
assert.equal(checked.result.financials.timesheetActuals.currentRateFallbackCount, 0);

const missing = { code: "42P01", message: "relation does not exist" };
let db = mockAdmin(legacy, { project_budget_sources: missing, project_budget_allocations: missing });
let api = await runRoute(healthSource, db); assert.equal(api.status, 200); assert.equal(api.body.rows[0].currentSpend, 500);
db = mockAdmin(brooklyn, { project_budget_allocations: missing }); api = await runRoute(healthSource, db); assert.equal(api.status, 500, "Missing allocation metadata cannot silently erase historical classification");
db = mockAdmin(brooklyn, { project_budget_sources: { code: "42501", message: "Permission denied" } }); api = await runRoute(healthSource, db); assert.equal(api.status, 500);

const many = Array.from({ length: 2005 }, (_, n) => entry(10000 + n, n % 2 ? V1 : OLD, n % 2 ? AV1 : OLD_A, 0.25, 180));
checked = await check({ ...brooklyn, entries: many }, { usedHours: 2005 * 0.25, chargeOutSpend: 2005 * 0.25 * 180, internalCost: 2005 * 0.25 * 75, lifetimeUsedHours: 2005 * 0.25 });
assert(checked.calls.filter((call) => call.table === "project_tracker_entries" && call.range?.[0] === 2000).length >= 3, "Health, mini and staff reads must reach the third page");
db = mockAdmin({ ...brooklyn, entries: many }, { project_tracker_entries: { after: 1000, error: { code: "42501", message: "page unavailable" } } });
assert.equal((await runRoute(healthSource, db)).status, 500);
assert.equal((await runRoute(miniSource, db)).body.projects[0].currentSpend, null);
assert.equal((await runRoute(staffSource, db, true)).status, 500);
assert.equal(db.writes.length, 0);
assert.match(uiSource, /Historical work included:/); assert.match(uiSource, /historicalUsedHours/); assert.match(uiSource, /historicalChargeOutSpend/);
assert.match(uiSource, /subset of project actuals, included once/); assert.match(uiSource, /Full entry history remains available/);
for (const code of [healthSource, miniSource]) assert.doesNotMatch(code, /\.(?:update|insert|delete|rpc)\(/);
console.log("Accepted-scope PASS: approved original/multiple variations and legacy budgets; all-entry admin/health/staff/mini parity, closed/draft/unassigned work, cache and duplicate guards, snapshot/fallback/unpriced rates, 2,005-row paging and failures, privacy and no writes.");
