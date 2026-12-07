import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

// Real code against in-memory PostgREST fixtures only: no network, credentials,
// application server, database or persisted writes.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const dataUrl = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;
const chargeUrl = dataUrl(await read("lib/projectTrackerChargeRates.js"));
const charge = await import(chargeUrl);
const unassigned = await import(dataUrl((await read("lib/projectTrackerUnassignedActuals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const allUrl = dataUrl((await read("lib/projectTrackerAllTimesheetTotals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl)));
const all = await import(allUrl);
const mini = await import(dataUrl((await read("lib/projectTrackerMiniOverview.js")).replace('"./projectTrackerAllTimesheetTotals"', JSON.stringify(allUrl))));
const adminSource = await read("app/api/admin/project-tracker/route.js");
const miniSource = await read("app/api/admin/project-tracker-mini-overview/route.js");
const healthSource = await read("app/api/project-health-report/route.js");
const componentSource = await read("components/ProjectTrackerMiniOverview.js");
const strip = (source) => source.replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
const tracker = vm.createContext({ Response, Headers, Date, ...charge, ...unassigned, ...all });
vm.runInContext(strip(adminSource.slice(0, adminSource.indexOf("async function trackerData("))), tracker);

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = id(1), Q = id(2), R = id(3), S = id(4), V = id(5), CLOSED = id(6), DRAFT = id(7), A = id(8), CA = id(9), OLD_A = id(10), M = id(11), ECO = id(12);
const SENIOR = "d07b78be-c1e7-4bf5-94fa-5366a59cb408", PM = "577f0587-e75c-4c35-8013-1b334c348871";
const project = { id: P, name: "Mixed scope", client_name: "Client", status: "active", deleted_at: null, budget_dollars: 99999, budget_hours: 999, default_hourly_rate: 9999 };
const source = (sourceId, type, status, value, hours) => ({ id: sourceId, project_id: P, source_type: type, approval_status: status, approved_value: value, approved_hours: hours });
const sources = [source(S, "original", "approved", 5000, 30), source(V, "variation", "approved", 700, 4), source(CLOSED, "original", "closed", 9000, 60), source(DRAFT, "variation", "draft", 40000, 500), source(id(13), "internal_reallocation", "approved", 80000, 900)];
const allocation = (allocationId, sourceId, status, spend = 100000) => ({ id: allocationId, project_id: P, budget_source_id: sourceId, status, hours_consumed: 900, charge_out_spend: spend, internal_cost: 80000 });
const allocations = [allocation(A, S, "active"), allocation(CA, CLOSED, "closed"), allocation(OLD_A, S, "closed"), allocation(M, V, "active", 123456)];
const entry = (n, staff, hours, rate, sourceId = S, allocationId = A, extra = {}) => ({ id: id(n), project_id: P, staff_user_id: staff, budget_source_id: sourceId, budget_allocation_id: allocationId, hours, custom_data: { charge_rate_stamped: true, charge_role: charge.trackerChargeRole(staff), charge_rate_snapshot: rate, ...extra } });
const recorded = [
  entry(100, ECO, 2, 180, S, A, { km: 10, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1.25 }),
  entry(101, PM, 1.5, 150, CLOSED, CA),
  entry(102, SENIOR, 1, 240, V, M),
  entry(103, ECO, 0.5, 190, null, null, { budget_assignment: "unassigned" }),
  entry(104, ECO, 1, 155, null, null),
  entry(105, SENIOR, 0.25, 210, S, OLD_A),
  entry(106, ECO, 0.5, 200, id(999), id(998)),
  entry(107, PM, 2, null, S, A, { charge_rate_stamped: false }),
  entry(108, SENIOR, 1, null, null, null, { charge_rate_stamped: false, budget_assignment: "unassigned" }),
];
const card = { project_id: P, senior_ecologist_rate: "300", ecologist_rate: 260, project_manager_rate: 200, confirmed_by: id(50), confirmed_at: "2026-12-01T00:00:00Z" };
const baseTables = (entries = recorded, cards = [card]) => ({ projects: [project], project_activities: [], project_allocations: [{ id: id(500), project_id: P, staff_user_id: ECO, active: true, hourly_rate: 7777 }], project_budget_sources: sources, project_budget_allocations: allocations, project_tracker_entries: entries, project_charge_rates: cards });

function mockAdmin(tables, failures = {}, pageCap = 1000) {
  const db = structuredClone(tables), calls = [], writes = [];
  return { db, calls, writes, from(table) {
    let columns = "*", range = null; const filters = [], orders = [];
    const q = {
      select(value) { columns = value; return q; },
      is(key, value) { filters.push((row) => (row[key] ?? null) === value); return q; },
      eq(key, value) { filters.push((row) => row[key] === value); return q; },
      neq(key, value) { filters.push((row) => row[key] !== value); return q; },
      in(key, values) { filters.push((row) => values.includes(row[key])); return q; },
      order(key, options = {}) { orders.push([key, options.ascending !== false]); return q; },
      range(first, last) { range = [first, last]; return q; },
      update() { writes.push(table); throw new Error("Unexpected write"); },
      insert() { writes.push(table); throw new Error("Unexpected write"); },
      delete() { writes.push(table); throw new Error("Unexpected write"); },
      then(resolve, reject) {
        calls.push({ table, columns, range, orders });
        const failure = failures[table];
        if (failure && (failure.after === undefined || (range?.[0] ?? 0) >= failure.after)) return Promise.resolve({ data: null, error: failure.error || failure }).then(resolve, reject);
        let rows = (db[table] || []).filter((row) => filters.every((filter) => filter(row))).slice();
        rows.sort((a, b) => { for (const [key, asc] of orders) { const compared = String(a[key] ?? "").localeCompare(String(b[key] ?? "")); if (compared) return asc ? compared : -compared; } return 0; });
        const count = rows.length;
        rows = range ? rows.slice(range[0], Math.min(range[1] + 1, range[0] + pageCap)) : rows.slice(0, pageCap);
        rows = rows.map((row) => columns === "*" ? structuredClone(row) : Object.fromEntries(columns.split(",").map((key) => key.trim()).map((key) => [key, structuredClone(row[key])])));
        return Promise.resolve({ data: rows, count, error: null }).then(resolve, reject);
      },
    };
    return q;
  } };
}
async function run(sourceCode, db, options = {}) {
  const checks = [];
  const ctx = vm.createContext({ Response, Headers, Request, URL, Date, ...charge, ...unassigned, ...all, ...mini,
    requireSession: async () => { checks.push("session"); return options.authError ? { error: Response.json({ error: "Not authenticated" }, { status: 401 }) } : { admin: db, isAdmin: options.admin !== false }; },
    requirePortalResource: async (_access, resource) => { checks.push(resource); return options.denied ? Response.json({ error: "Denied" }, { status: 403 }) : null; },
    serverError: (error) => Response.json({ error: error.message }, { status: 500 }),
  });
  vm.runInContext(strip(sourceCode), ctx);
  const response = await ctx.GET(new Request("https://offline.invalid", { headers: { Authorization: "Bearer fixture" } }));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(response.headers.get("vary"), /Authorization/i);
  return { status: response.status, body: await response.json(), checks };
}
async function compare(tables) {
  const db = mockAdmin(tables), original = structuredClone(db.db);
  const rates = await all.loadCurrentTrackerRoleRates(db, tables.projects.map((p) => p.id));
  const overview = await run(miniSource, db), health = await run(healthSource, db);
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  assert.equal(health.status, 200, JSON.stringify(health.body));
  for (const p of tables.projects.filter((x) => x.status === "active" && x.deleted_at == null)) {
    const f = tracker.buildProjectTracker(p, tables.project_budget_sources, tables.project_budget_allocations, [], tables.project_tracker_entries, 0, {}, new Map(), new Map(), true, new Map(), rates.get(p.id) || new Map()).financials;
    const m = overview.body.projects.find((row) => row.id === p.id);
    const h = health.body.rows.find((row) => row.id === p.id);
    assert(m && h, `Project ${p.id} exists in both`);
    for (const [field, reportField] of Object.entries({ overallBudget: "budgetDollars", budgetHours: "budgetHours", usedHours: "usedHours", chargeOutSpend: "currentSpend", chargeOutSpendKnown: "chargeOutSpendKnown", chargeOutSpendComplete: "chargeOutSpendComplete", internalCost: "deliveryCost", estimatedProfit: "estimatedProfit", remainingBudget: "remainingBudget", remainingHours: "remainingHours", historicalUsedHours: "historicalUsedHours", historicalChargeOutSpend: "historicalChargeOutSpend", historicalInternalCost: "historicalInternalCost", lifetimeUsedHours: "lifetimeUsedHours", lifetimeChargeOutSpend: "lifetimeChargeOutSpend", lifetimeInternalCost: "lifetimeInternalCost" })) assert.equal(h[reportField], f[field], `${p.name}: health ${reportField} vs tracker ${field}`);
    assert.equal(m.currentSpend, f.chargeOutSpend, `${p.name}: mini vs tracker spend`);
    assert.equal(h.timesheetActuals.count, f.timesheetActuals.count);
    assert.equal(h.timesheetActuals.unpricedLabourCount, f.timesheetActuals.unpricedLabourCount);
    assert.equal(h.unassigned.chargeOutSpend, f.unassigned.chargeOutSpend);
    if (!f.chargeOutSpendComplete && h.health !== "At Risk") assert.equal(h.health, "Watch");
  }
  assert.equal(db.writes.length, 0); assert.deepEqual(db.db, original);
  return { overview, health, db };
}

// Snapshots, confirmed per-role current cards and all classifications.
// Allocation caches are deliberately huge and stale. Real DB IDs are unique;
// accidental overlap in a paged result is rejected, not double-counted.
assert.equal(all.uniqueTrackerEntries([...recorded, recorded[0]]).length, 9);
let x = await compare(baseTables(recorded));
let row = x.health.body.rows[0];
assert.equal(row.budgetDollars, 5700); assert.equal(row.budgetHours, 34);
assert.equal(row.usedHours, 9.75); assert.equal(row.currentSpend, 1940);
assert.equal(row.timesheetActuals.count, 9); assert.equal(row.timesheetActuals.currentRateFallbackCount, 2);
assert.equal(row.lifetimeChargeOutSpend, row.currentSpend);
assert.equal(row.historicalUsedHours, 2.25);
assert.equal(row.unassigned.count, 2); assert.equal(row.unassigned.chargeOutSpend, 395);
assert.equal(x.overview.body.projects[0].currentSpend, 1940);
assert(!JSON.stringify(x.overview.body).includes("charge_rate_snapshot"));
assert(!JSON.stringify(x.overview.body).includes("custom_data"));

// Card missing, unconfirmed, incomplete, duplicate, invalid stamped snapshot,
// and invalid stamped mileage all remain unknown; known subtotal is retained.
for (const cards of [[], [{ ...card, confirmed_at: null }], [{ ...card, project_manager_rate: null }], [card, card]]) {
  x = await compare(baseTables(recorded, cards)); row = x.health.body.rows[0];
  assert.equal(row.currentSpend, null); assert.equal(row.remainingBudget, null); assert.equal(row.lifetimeChargeOutSpend, null);
  assert.equal(row.health, "Watch"); assert.equal(x.health.body.summary.onTrack, 0); assert.equal(x.health.body.summary.watch, 1);
  assert(row.chargeOutSpendKnown > 0); assert.equal(x.overview.body.projects[0].currentSpend, null);
}
for (const invalid of [entry(109, ECO, 1, "180"), entry(110, ECO, 1, 180, S, A, { charge_role: "Project Manager" }), entry(111, ECO, 1, 180, S, A, { km: 2, mileage_charge_stamped: true, mileage_charge_rate_snapshot: -1 })]) {
  x = await compare(baseTables([invalid], [card]));
  assert.equal(x.health.body.rows[0].currentSpend, null);
  assert.equal(x.health.body.rows[0].health, "Watch");
}
// A current card never replaces a bad stamped record or an older valid snapshot.
x = await compare(baseTables([recorded[0]], [{ ...card, ecologist_rate: 9999 }]));
assert.equal(x.health.body.rows[0].currentSpend, 372.5);
assert.equal(x.db.calls.filter((c) => c.table === "project_charge_rates").length, 1, "Only direct test oracle loads card for snapshot-only work");
x = await compare(baseTables([], [])); assert.equal(x.health.body.rows[0].currentSpend, 0);

// Variation-only and legacy register budget; no default or staff-rate guessing.
const variant = { ...baseTables([recorded[0]], []), project_budget_sources: [sources[2], sources[1]] };
x = await compare(variant); assert.equal(x.health.body.rows[0].budgetDollars, 700);
const legacy = { ...baseTables([entry(120, ECO, 2, null, null, null, { charge_rate_stamped: false })], []), project_budget_sources: [], project_budget_allocations: [] };
x = await compare(legacy); assert.equal(x.health.body.rows[0].budgetDollars, 99999); assert.equal(x.health.body.rows[0].currentSpend, null);
const multiple = { ...baseTables(), projects: [project, { ...project, id: Q, name: "Empty" }, { ...project, id: R, name: "Legacy", budget_dollars: 1000, budget_hours: 10 }], project_tracker_entries: [...recorded, { ...entry(121, ECO, 2, null, null, null, { charge_rate_stamped: false }), project_id: R }] };
x = await compare(multiple); assert.equal(x.health.body.rows.find((p) => p.id === Q).currentSpend, 0); assert.equal(x.health.body.rows.find((p) => p.id === R).currentSpend, null);

// Portfolio project pagination and 500-ID batches must preserve distinct cards.
const portfolioProjects = Array.from({ length: 1002 }, (_, n) => ({ ...project, id: id(40000 + n), name: `Portfolio ${n}`, budget_dollars: 1000, budget_hours: 10 }));
const portfolio = { projects: portfolioProjects, project_activities: [], project_allocations: [], project_budget_sources: [], project_budget_allocations: [],
  project_tracker_entries: portfolioProjects.map((p, n) => ({ ...entry(50000 + n, ECO, 1, null, null, null, { charge_rate_stamped: false }), project_id: p.id })),
  project_charge_rates: portfolioProjects.map((p, n) => ({ ...card, project_id: p.id, ecologist_rate: 100 + n })),
};
x = await compare(portfolio);
assert.equal(x.overview.body.projects.length, 1002); assert.equal(x.health.body.rows.length, 1002);
assert.equal(x.health.body.rows.find((p) => p.id === portfolioProjects[1001].id).currentSpend, 1101);
assert(x.db.calls.filter((c) => c.table === "project_charge_rates").length >= 9);
assert(x.db.calls.filter((c) => c.table === "projects").length >= 4);

// More than two entry pages, and >1,000 budget sources/allocations; a failed
// later page must never publish a partial result or an invented legacy budget.
const many = Array.from({ length: 2005 }, (_, n) => entry(10000 + n, ECO, 0.25, null, S, A, { charge_rate_stamped: false }));
const manySources = Array.from({ length: 1002 }, (_, n) => source(id(20000 + n), "variation", "approved", 10, 1));
const manyAllocations = Array.from({ length: 1002 }, (_, n) => allocation(id(30000 + n), S, "active"));
const large = { ...baseTables(many), project_budget_sources: [sources[0], ...manySources], project_budget_allocations: [...allocations, ...manyAllocations] };
x = await compare(large); row = x.health.body.rows[0];
assert.equal(row.usedHours, 2005 * 0.25); assert.equal(row.currentSpend, 2005 * 0.25 * 260); assert.equal(row.budgetDollars, 15020);
assert(x.db.calls.filter((c) => c.table === "project_tracker_entries").length >= 6);
assert(x.db.calls.filter((c) => c.table === "project_budget_sources").length >= 2);
assert(x.db.calls.filter((c) => c.table === "project_budget_allocations").length >= 2);
let cappedDb = mockAdmin(large, {}, 137);
const capped = await run(healthSource, cappedDb);
assert.equal(capped.status, 200); assert.equal(capped.body.rows[0].budgetDollars, 15020);
assert.equal(capped.body.rows[0].usedHours, 2005 * 0.25);
const missing = { code: "42P01", message: "relation does not exist" };
let db = mockAdmin(large, { project_tracker_entries: { after: 1000, error: missing } });
assert.equal((await run(miniSource, db)).body.projects[0].currentSpend, null);
assert.equal((await run(healthSource, db)).status, 500);
db = mockAdmin(baseTables([...recorded, recorded[0]]));
assert.equal((await run(healthSource, db)).status, 500, "Overlapping report IDs cannot silently change totals");
db = mockAdmin(large, { project_budget_sources: { after: 1000, error: missing } });
assert.equal((await run(healthSource, db)).status, 500);
db = mockAdmin(large, { project_budget_allocations: { after: 1000, error: missing } });
assert.equal((await run(healthSource, db)).status, 500);
db = mockAdmin(baseTables([recorded[7]]), { project_charge_rates: missing });
assert.equal((await run(miniSource, db)).body.projects[0].currentSpend, null);
assert.equal((await run(healthSource, db)).body.rows[0].currentSpend, null);

// An unavailable budget-source table is not evidence of a zero-source legacy
// project: do not present the cached project budget as approved or as zero.
db = mockAdmin(baseTables([recorded[0]]), { project_budget_sources: missing });
let safety = (await run(healthSource, db)).body.rows[0];
assert.equal(safety.fundingReady, false);
for (const field of ["budgetDollars", "budgetHours", "remainingBudget", "remainingHours", "estimatedProfit"]) assert.equal(safety[field], null, `Missing source table: ${field}`);
assert.equal(safety.usedHours, 2); assert.equal(safety.currentSpend, 372.5);
db = mockAdmin({ ...baseTables([recorded[0]]), projects: [{ ...project, budget_dollars: null, budget_hours: null }], project_budget_sources: [], project_budget_allocations: [] });
safety = (await run(healthSource, db)).body.rows[0];
for (const field of ["budgetDollars", "budgetHours", "remainingBudget", "remainingHours", "estimatedProfit"]) assert.equal(safety[field], null, `Null legacy budget: ${field}`);
assert.equal(safety.usedHours, 2); assert.equal(safety.health, "Watch");
// Even when total spend is unavailable, a known subtotal over the threshold is
// enough to identify financial risk; never publish it as complete spend.
db = mockAdmin({ ...baseTables([entry(800, ECO, 2, 2600), entry(801, ECO, 1, null, null, null, { charge_rate_stamped: false })], []), project_budget_sources: [source(S, "original", "approved", 5700, 100)] });
safety = (await run(healthSource, db)).body.rows[0];
assert.equal(safety.currentSpend, null); assert.equal(safety.remainingBudget, null);
assert.equal(safety.chargeOutSpendKnown, 5200); assert.equal(safety.health, "At Risk");

// Denials have no reads; mini endpoint keeps the resource check, and both are
// private/no-store and never write. Card errors other than missing schema fail.
for (const sourceCode of [miniSource, healthSource]) for (const options of [{ authError: true }, { admin: false }]) {
  db = mockAdmin(baseTables()); const result = await run(sourceCode, db, options);
  assert.equal(result.status, options.authError ? 401 : 403); assert.equal(db.calls.length, 0);
}
for (const sourceCode of [miniSource, healthSource]) { db = mockAdmin(baseTables()); assert.equal((await run(sourceCode, db, { denied: true })).status, 403); assert.equal(db.calls.length, 0); }
db = mockAdmin(baseTables(), { project_charge_rates: { code: "42501", message: "permission denied" } });
assert.equal((await run(miniSource, db)).status, 500); assert.equal((await run(healthSource, db)).status, 500);
for (const sourceCode of [miniSource, healthSource]) assert.doesNotMatch(sourceCode, /\.(update|insert|delete|rpc)\(/);

// Compile the relocated work cells and test the actual report's spend display.
const swc = createRequire(import.meta.url)("next/dist/build/swc");
for (const [name, sourceCode, jsx] of [["mini.js", miniSource, false], ["health.js", healthSource, false], ["helper.js", await read("lib/projectTrackerMiniOverview.js"), false], ["component.js", componentSource, true]]) {
  await swc.transform(sourceCode, { filename: name, jsc: { parser: { syntax: "ecmascript", jsx }, target: "es2022" }, module: { type: "commonjs" } });
}
const compiled = await swc.transform(componentSource, { filename: "component.js", jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "classic", pragma: "createElement" } } }, module: { type: "es6" } });
function renderWork(activities) {
  const context = vm.createContext({ Intl, Number, AbortController, React: { Fragment: "fragment" }, styles: new Proxy({}, { get: (_target, key) => key }), createElement(type, attrs, ...children) { return typeof type === "function" ? type({ ...attrs, children }) : { type, props: { ...attrs, children } }; } });
  vm.runInContext(compiled.code.replace(/^import[^\n]*\n/gm, "").replace(/^export /gm, "") + "\nthis.Component = PortfolioActivityList;", context);
  const tree = context.Component({ activities, kind: "current" });
  const text = (node) => Array.isArray(node) ? node.map(text).join(" ") : node && typeof node === "object" ? text(node.props.children) : typeof node === "string" || typeof node === "number" ? String(node) : "";
  return text(tree).replace(/\s+/g, " ");
}
assert.match(renderWork(null), /Unavailable/);
assert.match(renderWork({ available: true, current: [] }), /No current activity/);
const reportCompiled = await swc.transform(await read("components/ProjectHealthReport.js"), { filename: "report.js", jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "classic", pragma: "createElement" } } }, module: { type: "es6" } });
const reportContext = vm.createContext({ Intl });
vm.runInContext(reportCompiled.code.replace(/^import[^\n]*\n/gm, "").replace(/^export default /gm, "") + "\nthis.spend = (value) => money(financialSpend({ chargeOutSpend: value })); this.scope = financialScopeNote;", reportContext);
assert.equal(reportContext.spend(null), "Unavailable"); assert.equal(reportContext.spend(undefined), "Unavailable"); assert.equal(reportContext.spend(0), "$0");
assert.match(reportContext.scope, /historical and unassigned work/);
console.log("PASS: offline all-entry admin/mini/health parity; approved variation budgets; duplicate, closed, legacy, unassigned and orphan entries; role snapshots/cards and missing/invalid rates; unknown and UI states; paginated entries/budgets and failure/auth/privacy/read-only cases.");
