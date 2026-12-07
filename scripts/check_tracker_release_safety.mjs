import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

// Real route and helpers, in-memory PostgREST/auth fixtures only. No server,
// credentials, network, database, or persisted writes are used.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const dataUrl = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;
const chargeUrl = dataUrl(await read("lib/projectTrackerChargeRates.js"));
const charge = await import(chargeUrl);
const unassigned = await import(dataUrl((await read("lib/projectTrackerUnassignedActuals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const totals = await import(dataUrl((await read("lib/projectTrackerAllTimesheetTotals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const periods = await import(dataUrl(await read("lib/projectBudgetPeriods.js")));
const visibility = await import(dataUrl((await read("lib/portalVisibility.js")).replace('import { normaliseStaffEmail } from "./staffDirectory";', 'const normaliseStaffEmail = (s) => String(s || "").trim().toLowerCase();')));
const routeSource = await read("app/api/admin/project-tracker/route.js");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = uuid(1), ECO = uuid(2), ADMIN = uuid(3), S = uuid(4), A = uuid(5);
const missing = { code: "42P01", message: "relation does not exist" };
const forbidden = { code: "42501", message: "permission denied" };
const project = (id = P, extra = {}) => ({ id, name: `Project ${id}`, client_name: "Client", status: "active", deleted_at: null, budget_dollars: 5000, budget_hours: 100, ...extra });
const source = (id = S, extra = {}) => ({ id, project_id: P, source_code: `SRC-${id}`, source_name: "Approved scope", source_type: "original", approval_status: "approved", approved_value: 1000, approved_hours: 100, ...extra });
const allocation = (id = A, extra = {}) => ({ id, project_id: P, budget_source_id: S, allocation_code: `ALLOC-${id}`, allocation_name: "Field work", allocation_value: 1000000, allocation_hours: 10000, hours_consumed: 0, charge_out_spend: 0, internal_cost: 0, threshold_percent: 80, status: "active", ...extra });
const entry = (id, hours, rate, extra = {}) => ({ id, project_id: P, staff_user_id: ECO, budget_source_id: null, budget_allocation_id: null, hours, status: "active", activity_category: "Fieldwork", activity_information: "PRIVATE TIMESHEET DETAIL", notable_issues: "PRIVATE ISSUE", created_at: "2026-12-01T00:00:00Z", custom_data: { charge_rate_stamped: true, charge_role: charge.trackerChargeRole(ECO), charge_rate_snapshot: rate, private_marker: "PRIVATE CUSTOM DATA" }, ...extra });
const base = () => ({ projects: [project()], project_budget_sources: [source()], project_budget_allocations: [allocation()], project_tracker_entries: [entry(uuid(10), 1, 200)], project_activities: [], project_allocations: [], project_tracker_settings: [], project_activity_assignees: [], project_charge_rates: [], portal_visibility_overrides: [], portal_events: [] });

function mockAdmin(tables, options = {}) {
  const db = structuredClone(tables), calls = [], writes = [];
  const admin = {
    db, calls, writes,
    auth: { admin: { listUsers: async () => { calls.push({ table: "auth.users" }); return { data: { users: [] }, error: null }; } } },
    from(table) {
      let columns = "*", range = null, operation = "read", payload = null;
      const filters = [], order = [], inFilters = [];
      const q = {
        select(value) { columns = value; return q; },
        eq(key, value) { filters.push((r) => r[key] === value); return q; },
        neq(key, value) { filters.push((r) => r[key] !== value); return q; },
        is(key, value) { filters.push((r) => (r[key] ?? null) === value); return q; },
        in(key, values) { inFilters.push([key, [...values]]); filters.push((r) => values.includes(r[key])); return q; },
        order(key, opts = {}) { order.push([key, opts.ascending !== false]); return q; },
        range(first, last) { range = [first, last]; return q; },
        update(value) { operation = "update"; payload = value; return q; },
        then(resolve, reject) {
          const call = { table, columns, operation, range, order, inFilters };
          calls.push(call);
          if (operation !== "read") { writes.push({ table, payload }); return Promise.resolve({ data: null, error: null }).then(resolve, reject); }
          const failure = options.failure?.(call, calls) || null;
          if (failure) return Promise.resolve({ data: null, error: failure, count: null }).then(resolve, reject);
          let rows = (db[table] || []).filter((row) => filters.every((filter) => filter(row))).slice();
          rows.sort((a, b) => { for (const [key, asc] of order) { const cmp = String(a[key] ?? "").localeCompare(String(b[key] ?? "")); if (cmp) return asc ? cmp : -cmp; } return 0; });
          let count = rows.length;
          if (options.countOverride) count = options.countOverride(call, count);
          if (range) rows = rows.slice(range[0], Math.min(range[1] + 1, range[0] + (options.pageCap || 1000)));
          else rows = rows.slice(0, options.pageCap || 1000);
          rows = rows.map((row) => columns === "*" ? structuredClone(row) : Object.fromEntries(columns.split(",").map((key) => [key.trim(), structuredClone(row[key.trim()])] )));
          return Promise.resolve({ data: rows, error: null, count }).then(resolve, reject);
        },
      };
      return q;
    },
  };
  return admin;
}

async function get(tables, { query = "?view=portfolio", failures, pageCap, countOverride, isAdmin = true, authenticated = true, overrides = [], method = "GET" } = {}) {
  const withVisibility = { ...tables, portal_visibility_overrides: overrides.map((row) => ({ ...row, user_id: ADMIN })) };
  const admin = mockAdmin(withVisibility, { failure: failures, pageCap, countOverride });
  const access = { admin, isAdmin, user: { id: ADMIN, email: "tester@example.test" } };
  const ctx = vm.createContext({ Response, Request, URL, Date, console, ...charge, ...unassigned, ...totals, ...periods,
    requireSession: async () => authenticated ? access : { error: Response.json({ error: "Unauthenticated" }, { status: 401 }) },
    requirePortalResource: visibility.requirePortalResource,
    serverError: (error) => Response.json({ error: error.message }, { status: 500 }),
  });
  vm.runInContext(routeSource.replace(/^import .*;\n/gm, "").replace(/^export /gm, ""), ctx);
  const request = new Request(`https://offline.invalid/api/admin/project-tracker${query}`, { method, ...(method === "POST" ? { body: JSON.stringify({ projectId: P, action: "save_source" }), headers: { "content-type": "application/json" } } : {}) });
  const response = await ctx[method](request);
  return { response, body: await response.json(), admin };
}
const ok = (r) => assert.equal(r.response.status, 200, JSON.stringify(r.body));
const onlyVisibilityReads = (r) => assert(r.admin.calls.every((call) => call.table === "portal_visibility_overrides"), JSON.stringify(r.admin.calls));
const portfolio = (r) => r.body.project || r.body.projects.find((p) => p.id === P);

// More than 1,000 projects, sources and allocations, with IDs split in 500s.
// A small server cap additionally demonstrates count-aware pagination.
const projects = Array.from({ length: 1002 }, (_, n) => project(uuid(10000 + n)));
projects[0] = project();
const manySources = Array.from({ length: 1003 }, (_, n) => source(uuid(20000 + n), { source_type: n ? "variation" : "original", approved_value: 10, approved_hours: 1 }));
const manyAllocations = manySources.map((s, n) => allocation(uuid(30000 + n), { budget_source_id: s.id }));
const large = { ...base(), projects, project_budget_sources: manySources, project_budget_allocations: manyAllocations };
let r = await get(large, { pageCap: 137 });
ok(r);
assert.equal(r.body.projects.length, 1002);
assert.equal(portfolio(r).financials.overallBudget, 10030);
assert.equal(portfolio(r).financials.budgetHours, 1003);
assert.equal(portfolio(r).sources.length, 1003);
assert.equal(portfolio(r).sources.reduce((n, s) => n + s.allocations.length, 0), 1003);
for (const table of ["projects", "project_budget_sources", "project_budget_allocations"]) {
  const calls = r.admin.calls.filter((c) => c.table === table);
  assert(calls.length > 1, `${table} is paged`);
  assert(calls.every((c) => c.order[0]?.[0] === "id" && c.range), `${table} has stable bounded ordering`);
}
for (const call of r.admin.calls) for (const [key, values] of call.inFilters || []) if (key === "project_id") assert(values.length <= 500);
assert(r.admin.calls.filter((c) => c.table === "project_budget_sources").some((c) => c.inFilters[0][1].includes(projects.at(-1).id)), "Last ID batch is queried");
assert.equal(r.admin.writes.length, 0);

// Every later-page failure must fail the request, including missing-schema
// errors; a missing budget table cannot mask a different table's failure.
for (const table of ["projects", "project_budget_sources", "project_budget_allocations", "project_tracker_entries"]) {
  const testTables = table === "project_tracker_entries" ? { ...base(), project_tracker_entries: Array.from({ length: 1001 }, (_, n) => entry(uuid(50000 + n), 1, 200)) } : large;
  r = await get(testTables, { failures: (call) => call.table === table && call.range?.[0] >= 1000 ? missing : null });
  assert.equal(r.response.status, 500, `later ${table} error must fail`);
}
r = await get(large, { failures: (call) => call.table === "project_budget_sources" && call.inFilters[0]?.[1].includes(projects.at(-1).id) ? missing : null });
assert.equal(r.response.status, 500, "A failure in a subsequent empty/nonempty ID batch is partial");
r = await get(base(), { failures: (call) => call.table === "project_budget_sources" ? missing : call.table === "project_budget_allocations" ? forbidden : null });
assert.equal(r.response.status, 500, "Missing sources cannot suppress allocation permission failure");
r = await get(base(), { countOverride: (call, count) => call.table === "project_budget_sources" ? null : count });
assert.equal(r.response.status, 500, "Missing exact count is not silently accepted");
r = await get(large, { countOverride: (call, count) => call.table === "project_budget_sources" && call.range?.[0] > 0 ? count + 1 : count });
assert.equal(r.response.status, 500, "Changing counts are not published as complete");

// An unavailable source table is not an empty table: no cached budget is
// presented as approved, but known hours and spend remain visible.
r = await get(base(), { failures: (call) => call.table === "project_budget_sources" ? missing : null });
ok(r);
let f = portfolio(r).financials;
assert.equal(r.body.financialReady, false);
for (const key of ["originalBudget", "variationBudget", "overallBudget", "remainingBudget", "estimatedProfit", "budgetHours", "remainingHours", "profitabilityPercent", "utilisationPercent", "hoursVariance"]) assert.equal(f[key], null, key);
assert.equal(f.budgetBasis, "unavailable"); assert.equal(f.budgetVerified, false);
assert.equal(f.usedHours, 1); assert.equal(f.chargeOutSpend, 200); assert.equal(f.chargeOutSpendKnown, 200); assert.equal(f.internalCost, 75);
assert.equal(f.historicalActuals, null, "Historical classification is unknown without source data");

// Missing cached and approved source values are unknown; genuine zero is zero.
r = await get({ ...base(), projects: [project(P, { budget_dollars: null, budget_hours: null })], project_budget_sources: [], project_budget_allocations: [] });
ok(r); f = portfolio(r).financials;
for (const key of ["originalBudget", "overallBudget", "remainingBudget", "estimatedProfit", "budgetHours", "remainingHours"]) assert.equal(f[key], null, key);
assert.equal(f.budgetBasis, "legacy_unverified"); assert.equal(f.budgetVerified, false);
r = await get({ ...base(), project_budget_sources: [], project_budget_allocations: [] });
ok(r); f = portfolio(r).financials;
assert.equal(f.overallBudget, 5000); assert.equal(f.budgetHours, 100); assert.equal(f.budgetBasis, "legacy_unverified");
assert(portfolio(r).healthReasons.some((reason) => /unverified/i.test(reason)));
r = await get({ ...base(), project_budget_sources: [source(S, { approved_value: null, approved_hours: null })] });
ok(r); f = portfolio(r).financials;
assert.equal(f.originalBudget, null); assert.equal(f.overallBudget, null); assert.equal(f.estimatedProfit, null); assert.equal(f.budgetHours, null); assert.equal(f.remainingHours, null);
assert.equal(f.budgetBasis, "approved_sources_incomplete");
r = await get({ ...base(), project_budget_sources: [source(S, { approval_status: "draft" })] });
ok(r); f = portfolio(r).financials;
assert.equal(f.overallBudget, 0); assert.equal(f.budgetHours, 0); assert.equal(f.budgetBasis, "approved_sources");
r = await get(base(), { failures: (call) => call.table === "project_budget_allocations" ? missing : null });
ok(r); f = portfolio(r).financials;
assert.equal(f.overallBudget, 1000, "Missing allocation table does not discard known source budgets");
assert.equal(f.historicalActuals, null); assert.equal(f.unattributedAllocationActuals, null);

// Known subtotal alone crosses the risk boundary despite an unpriced row.
const unpriced = entry(uuid(12), 1, null, { custom_data: { charge_rate_stamped: true, charge_role: charge.trackerChargeRole(ECO), charge_rate_snapshot: null } });
for (const [known, health] of [[899, "Watch"], [900, "At Risk"], [1100, "At Risk"]]) {
  r = await get({ ...base(), project_tracker_entries: [entry(uuid(11), 1, known), unpriced] });
  ok(r); const p = portfolio(r); f = p.financials;
  assert.equal(p.computedHealth, health); assert.equal(f.chargeOutSpend, null); assert.equal(f.remainingBudget, null); assert.equal(f.chargeOutSpendKnown, known);
  if (health === "At Risk") assert(p.healthReasons.some((reason) => /Known charge-out subtotal \(incomplete\)/.test(reason)));
}
r = await get({ ...base(), project_budget_sources: [source(S, { approved_value: 0, approved_hours: 100 })], project_tracker_entries: [entry(uuid(11), 1, 200), unpriced] });
ok(r); assert.equal(portfolio(r).computedHealth, "At Risk"); assert.equal(portfolio(r).financials.chargeOutSpend, null);
assert(portfolio(r).healthReasons.some((reason) => /exceeds the zero overall budget/.test(reason)));
r = await get({ ...base(), project_budget_sources: [source(S, { approved_value: 1000, approved_hours: 0 })] });
ok(r); assert.equal(portfolio(r).computedHealth, "At Risk"); assert(portfolio(r).healthReasons.some((reason) => /exceed zero budgeted hours/.test(reason)));

// Independently gated views and inherited parent lock. Denials happen before
// tracker queries or writes. Portfolio-only access reveals aggregates, not rows.
for (const [query, key] of [["", "admin.projects.tracker"], ["?view=portfolio", "admin.projects.portfolio"]]) {
  r = await get(base(), { query, overrides: [{ resource_key: key, is_visible: false }] });
  assert.equal(r.response.status, 403); onlyVisibilityReads(r); assert.equal(r.admin.writes.length, 0);
  r = await get(base(), { query, overrides: [{ resource_key: "admin.projects", is_visible: false }, { resource_key: key, is_visible: true }] });
  assert.equal(r.response.status, 403); onlyVisibilityReads(r);
}
for (const method of ["POST", "DELETE"]) {
  r = await get(base(), { method, query: `?action=source&id=${S}&projectId=${P}`, overrides: [{ resource_key: "admin.projects.tracker", is_visible: false }] });
  assert.equal(r.response.status, 403, `${method} respects tracker visibility`); onlyVisibilityReads(r); assert.equal(r.admin.writes.length, 0);
}
r = await get(base(), { query: "?view=portfolio", overrides: [{ resource_key: "admin.projects.tracker", is_visible: false }] });
ok(r);
assert.equal(r.response.headers.get("cache-control"), "private, no-store"); assert.match(r.response.headers.get("vary"), /authorization/i);
assert(!JSON.stringify(r.body).includes("PRIVATE")); assert(!JSON.stringify(r.body).includes("custom_data")); assert(!JSON.stringify(r.body).includes("staff_user_id"));
assert.equal(portfolio(r).entrySummary.count, 1); assert.equal(portfolio(r).entrySummary.submittedHours, 1);
assert.equal(portfolio(r).entrySummary.all, undefined); assert.equal(portfolio(r).entrySummary.recent, undefined); assert.equal(portfolio(r).activityPosition, undefined);
assert.equal(portfolio(r).financials.overallBudget, 1000); assert.equal(portfolio(r).sources[0].allocations[0].allocation_name, "Field work", "Portfolio exports retain allocation information");
assert(!r.admin.calls.some((c) => c.table === "auth.users")); assert.equal(r.admin.writes.length, 0);
r = await get(base(), { query: `?view=portfolio&projectId=${P}` }); ok(r); assert.equal(r.body.project.entrySummary.all, undefined); assert(!JSON.stringify(r.body).includes("PRIVATE"));
r = await get(base(), { query: "", overrides: [{ resource_key: "admin.projects.portfolio", is_visible: false }] });
ok(r); assert.equal(portfolio(r).entrySummary.all.length, 1); assert.equal(portfolio(r).entrySummary.all[0].custom_data.private_marker, "PRIVATE CUSTOM DATA");
assert.deepEqual(r.admin.writes.map((w) => w.table), ["portal_events"]);
for (const options of [{ authenticated: false }, { isAdmin: false }]) { r = await get(base(), options); assert.equal(r.response.status, options.authenticated === false ? 401 : 403); assert.equal(r.admin.calls.length, 0); }

const swc = createRequire(import.meta.url)("next/dist/build/swc");
await swc.transform(routeSource, { filename: "route.js", jsc: { parser: { syntax: "ecmascript" }, target: "es2022" }, module: { type: "commonjs" } });
console.log("PASS: offline tracker release safety: 1,002 projects, 1,003 sources/allocations, bounded IDs and capped pages; partial/error/count failures; unavailable, legacy, incomplete and zero budgets; incomplete-spend risk boundary; per-view/inherited denies and portfolio redaction; no live calls.");
