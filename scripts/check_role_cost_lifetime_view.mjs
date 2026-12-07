import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

// Offline fixtures only: real helper/API/JSX with mocked reads and no writes.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const chargeUrl = dataUrl(await read("lib/projectTrackerChargeRates.js"));
const charge = await import(chargeUrl);
const unassignedUrl = dataUrl((await read("lib/projectTrackerUnassignedActuals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl)));
const unassigned = await import(unassignedUrl);
const role = await import(dataUrl((await read("lib/projectTrackerRoleCosts.js"))
  .replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))
  .replace('"./projectTrackerUnassignedActuals"', JSON.stringify(unassignedUrl))));
const trackerTotals = await import(dataUrl((await read("lib/projectTrackerAllTimesheetTotals.js"))
  .replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const apiSource = await read("app/api/admin/project-tracker-role-costs/route.js");
const componentSource = await read("components/ProjectRoleCostOverview.js");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = uuid(1), Q = uuid(2), S = uuid(3), A = uuid(4), CLOSED_S = uuid(5), CLOSED_A = uuid(6), INACTIVE_A = uuid(7);
const GERARD = "d07b78be-c1e7-4bf5-94fa-5366a59cb408", EMILY = "4eef096c-91da-4135-839d-c8a67b3a5e6f", SIMON = "abd4449e-5294-4e18-ad2a-08403cc3e1ce";
const ECO = uuid(8), PM = "577f0587-e75c-4c35-8013-1b334c348871", ADMIN = uuid(9);
const project = { id: P, name: "Complete view fixture", status: "active", deleted_at: null, default_hourly_rate: 95, budget_dollars: 5555, budget_hours: 100 };
const sources = [
  { id: S, project_id: P, source_type: "original", approval_status: "approved" },
  { id: CLOSED_S, project_id: P, source_type: "original", approval_status: "closed" },
];
const allocations = [
  { id: A, project_id: P, budget_source_id: S, status: "active", hours_consumed: 6, charge_out_spend: 942.4 },
  { id: CLOSED_A, project_id: P, budget_source_id: CLOSED_S, status: "closed", hours_consumed: 3, charge_out_spend: 696 },
  { id: INACTIVE_A, project_id: P, budget_source_id: S, status: "inactive", hours_consumed: 1, charge_out_spend: 260 },
];
const entry = (id, staff, hours, snapshot, extra = {}) => ({
  id: uuid(id), project_id: P, staff_user_id: staff, budget_source_id: S, budget_allocation_id: A, hours,
  custom_data: { charge_rate_stamped: true, charge_role: charge.trackerChargeRole(staff), charge_rate_snapshot: snapshot }, ...extra,
});
const unassignedEntry = (id) => entry(id, ECO, 1.5, 180, { budget_source_id: null, budget_allocation_id: null,
  custom_data: { budget_assignment: "unassigned", charge_rate_stamped: true, charge_role: "Ecologist", charge_rate_snapshot: 180,
    km: 3, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1.25 } });
const entries = [
  entry(10, GERARD, 2, 210, { custom_data: { charge_rate_stamped: true, charge_role: "Senior Ecologist", charge_rate_snapshot: 210, km: 2, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1.2 } }),
  entry(11, EMILY, 3, 230, { budget_source_id: CLOSED_S, budget_allocation_id: CLOSED_A,
    custom_data: { charge_rate_stamped: true, charge_role: "Senior Ecologist", charge_rate_snapshot: 230, km: 4, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1.5 } }),
  entry(12, SIMON, 1, 260, { budget_allocation_id: INACTIVE_A,
    custom_data: { charge_rate_stamped: true, charge_role: "Senior Ecologist", charge_rate_snapshot: 260, km: 5, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 0 } }),
  unassignedEntry(13),
  entry(14, ECO, 2, 999, { budget_source_id: null, budget_allocation_id: null, custom_data: { kilometres: 4 } }),
  entry(15, PM, 4, 130),
  unassignedEntry(16), // Same values as entry 13, but a different entry: count both.
];
const rates = new Map([[P, new Map([["Senior Ecologist", 260], ["Ecologist", 180], ["Project Manager", 130], ["Mileage", 1.25]])]]);
const options = { projectId: P, entries: [...entries, structuredClone(entries[3]), entry(17, ECO, 99, 180, { project_id: Q })], sources, allocations,
  ratesByProject: rates, legacyRateByStaff: new Map([[ECO, 125]]), defaultHourlyRate: 95 }; // ignored company/staff defaults
const before = structuredClone({ project, sources, allocations, entries });
const overview = role.summarizeTrackerRoleCosts(options);
assert.deepEqual({ project, sources, allocations, entries }, before, "Read-only aggregation preserves budgets, entries and snapshots.");
assert.equal(overview.duplicateEntryCount, 1);
assert.equal(overview.lifetime.entryCount, 7);
assert.equal(overview.lifetime.assignedEntryCount, 4);
assert.equal(overview.lifetime.unassignedEntryCount, 2);
assert.equal(overview.lifetime.hours, 15);
assert.equal(overview.current.hours, 9);
assert.equal(overview.historical.hours, 4);
assert.equal(overview.otherHistory.hours, 2);
assert.equal(overview.unassigned.hours, 3);
const [senior, eco, manager, mileage] = overview.lifetime.rows;
assert.deepEqual([senior.role, eco.role, manager.role, mileage.role], ["Senior Ecologist", "Ecologist", "Project Manager", "Mileage"]);
assert.deepEqual([senior.quantity, eco.quantity, manager.quantity, mileage.quantity], [6, 5, 4, 21]);
assert.deepEqual([senior.currentChargeRate, eco.currentChargeRate, manager.currentChargeRate, mileage.currentChargeRate], [260, 180, 130, 1.25]);
assert.deepEqual([senior.chargeOutSpend, eco.chargeOutSpend, manager.chargeOutSpend], [1370, 900, 520]);
assert.deepEqual([senior.internalSpend, eco.internalSpend, manager.internalSpend], [486, 375, 280]);
const near = (a, b) => assert(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
near(mileage.chargeOutSpend, 15.9); near(mileage.internalSpend, 18.9);
near(overview.lifetime.totals.chargeOutSpend, 2805.9); near(overview.lifetime.totals.internalSpend, 1159.9);
near(overview.lifetime.totals.profit, 1646);
assert.equal(overview.lifetime.referenceOnlyKilometres, 4);
assert.equal(senior.historicalRatesDiffer, true);
const changed = role.summarizeTrackerRoleCosts({ ...options, ratesByProject: new Map([[P, new Map([["Senior Ecologist", 900], ["Ecologist", 800], ["Project Manager", 700], ["Mileage", 5]])]]) });
assert.equal(changed.lifetime.rows[0].currentChargeRate, 900);
assert.equal(changed.lifetime.rows[0].chargeOutSpend, senior.chargeOutSpend, "Current card changes cannot reprice recorded snapshots.");
assert.equal(changed.lifetime.rows[1].chargeOutSpend, 270 + 2 * 800 + 270, "Only unsnapshotted hours use the confirmed project role rate.");
assert.equal(changed.lifetime.rows[3].chargeOutSpend, mileage.chargeOutSpend, "Mileage history is not repriced.");
const missing = role.summarizeTrackerRoleCosts({ ...options, ratesByProject: new Map() });
assert.equal(missing.chargeRatesConfirmed, false);
assert.equal(missing.lifetime.rows[0].currentChargeRate, null);
assert.equal(missing.lifetime.rows[0].chargeOutSpend, 1370, "Recorded snapshots remain usable without a card.");
assert.equal(missing.lifetime.rows[1].chargeOutSpend, null, "A role containing unpriced work is unavailable, not a partial or zero total.");
assert.equal(missing.lifetime.rows[1].internalSpend, 375);
assert.equal(missing.lifetime.totals.chargeOutSpend, null);
assert.equal(missing.lifetime.totals.profit, null);
assert.equal(missing.lifetime.totals.profitMarginPercent, null);
assert.equal(missing.lifetime.rateIssues.missingProjectRateEntryCount, 1);
assert.equal(missing.lifetime.hours, 15);
assert.equal(missing.lifetime.totals.internalSpend, overview.lifetime.totals.internalSpend);
const badSnapshot = structuredClone(entries[0]);
badSnapshot.custom_data.charge_role = "Ecologist";
const conflict = role.summarizeTrackerRoleCosts({ ...options, entries: [badSnapshot] });
assert.equal(conflict.lifetime.rows[0].quantity, 2);
assert.equal(conflict.lifetime.rows[0].chargeOutSpend, null);
assert.equal(conflict.lifetime.rateIssues.invalidSnapshotEntryCount, 1);
assert.equal(conflict.lifetime.rateIssues.missingProjectRateEntryCount, 0);
assert.equal(conflict.lifetime.totals.internalSpend, 163.8);
const badMileage = structuredClone(entries[0]);
badMileage.custom_data.mileage_charge_rate_snapshot = "invalid";
const invalidMileage = role.summarizeTrackerRoleCosts({ ...options, entries: [badMileage] });
assert.equal(invalidMileage.lifetime.rows[0].chargeOutSpend, 420);
assert.equal(invalidMileage.lifetime.rows[3].chargeOutSpend, null);
assert.equal(invalidMileage.lifetime.totals.chargeOutSpend, null);
assert.equal(invalidMileage.lifetime.rateIssues.invalidMileageSnapshotEntryCount, 1);
assert.equal(invalidMileage.lifetime.totals.internalSpend, 163.8);
assert.equal(overview.lifetime.rateIssues.projectRateFallbackCount, 1);
assert.equal(overview.lifetime.rateIssues.projectRateFallbackHours, 2);
const trackerComplete = trackerTotals.summarizeTrackerFinancialEntries(entries, rates.get(P));
near(overview.lifetime.totals.chargeOutSpend, trackerComplete.chargeOutSpend);
near(overview.lifetime.totals.internalSpend, trackerComplete.internalCost);
assert.equal(overview.lifetime.rateIssues.projectRateFallbackCount, trackerComplete.currentRateFallbackCount);
assert.equal(overview.lifetime.rateIssues.projectRateFallbackHours, trackerComplete.currentRateFallbackHours);
const trackerMissing = trackerTotals.summarizeTrackerFinancialEntries(entries);
assert.equal(missing.lifetime.totals.chargeOutSpend, trackerMissing.chargeOutSpend);
assert.equal(missing.lifetime.rateIssues.missingProjectRateEntryCount, trackerMissing.unpricedLabourCount);
const trackerInvalidMileage = trackerTotals.summarizeTrackerFinancialEntries([badMileage], rates.get(P));
assert.equal(invalidMileage.lifetime.totals.chargeOutSpend, trackerInvalidMileage.chargeOutSpend);
assert.equal(invalidMileage.lifetime.rateIssues.invalidMileageSnapshotEntryCount, trackerInvalidMileage.invalidMileageCount);

function mockAdmin(tables, { pageCap = 1000, missingCount = false } = {}) {
  const calls = [];
  return { calls, from(table) {
    const op = { table, columns: "*", filters: [], limit: 1000, range: null, order: null };
    const q = {
      select(x) { op.columns = x; return q; }, eq(k, v) { op.filters.push(["eq", k, v]); return q; },
      neq(k, v) { op.filters.push(["neq", k, v]); return q; }, is(k, v) { op.filters.push(["is", k, v]); return q; },
      in(k, v) { op.filters.push(["in", k, v]); return q; }, limit(x) { op.limit = x; return q; },
      order(k) { op.order = k; return q; }, range(a, b) { op.range = [a, b]; return q; }, maybeSingle() { op.single = true; return q; },
      then(resolve, reject) {
        calls.push(structuredClone(op));
        let rows = (tables[table] || []).filter((r) => op.filters.every(([t, k, v]) => t === "eq" ? r[k] === v : t === "neq" ? r[k] !== v : t === "is" ? (r[k] ?? null) === v : v.includes(r[k])));
        if (op.order) rows = rows.slice().sort((a, b) => String(a[op.order]).localeCompare(String(b[op.order])));
        const count = missingCount ? null : rows.length;
        rows = op.range ? rows.slice(op.range[0], Math.min(op.range[1] + 1, op.range[0] + pageCap)) : rows.slice(0, op.limit);
        rows = rows.map((r) => Object.fromEntries(op.columns.split(",").map((k) => [k.trim(), structuredClone(r[k.trim()])])));
        return Promise.resolve({ data: op.single ? rows[0] || null : rows, count, error: null }).then(resolve, reject);
      },
    }; return q;
  } };
}
const card = { project_id: P, senior_ecologist_rate: 260, ecologist_rate: 180, project_manager_rate: 130, mileage_rate: 1.25, confirmed_by: ADMIN, confirmed_at: "2026-11-24T00:00:00Z" };
const tables = { projects: [project], project_budget_sources: sources, project_budget_allocations: allocations,
  project_allocations: [{ id: uuid(20), project_id: P, staff_user_id: ECO, hourly_rate: 125 }],
  project_charge_rates: [card], project_tracker_entries: [...entries, entry(17, ECO, 99, 180, { project_id: Q })] };
async function runApi(tableData, mockOptions = {}) {
  const admin = mockAdmin(tableData, mockOptions);
  const api = vm.createContext({ Response, Headers, URL, console: { error() {} }, ...charge, ...unassigned, ...role,
    requireSession: async () => ({ admin, isAdmin: true }), requirePortalResource: async () => null });
  vm.runInContext(apiSource.replace(/^import[^\n]*\n/gm, "").replace(/^export /gm, ""), api);
  const response = await api.GET(new Request(`https://offline.example/api/admin/project-tracker-role-costs?projectId=${P}`));
  return { admin, response, payload: await response.json() };
}
const { admin, response, payload } = await runApi(tables);
assert.equal(response.status, 200);
for (const scenario of ["unauthenticated", "staff", "denied"]) {
  const untouched = mockAdmin(tables);
  const ctx = vm.createContext({ Response, Headers, URL, console, ...charge, ...unassigned, ...role,
    requireSession: async () => ({ admin: untouched, isAdmin: scenario !== "staff", error: scenario === "unauthenticated" ? Response.json({ error: "unauthenticated" }, { status: 401 }) : null }),
    requirePortalResource: async () => scenario === "denied" ? Response.json({ error: "denied" }, { status: 403 }) : null });
  vm.runInContext(apiSource.replace(/^import[^\n]*\n/gm, "").replace(/^export /gm, ""), ctx);
  const blocked = await ctx.GET(new Request(`https://offline.example/api/admin/project-tracker-role-costs?projectId=${P}`));
  assert.equal(blocked.status, scenario === "unauthenticated" ? 401 : 403);
  assert.equal(untouched.calls.length, 0, "No financial reads without admin/resource permission.");
  assert.equal(blocked.headers.get("cache-control"), "private, no-store");
}
assert.equal(payload.overview.lifetime.hours, 15);
assert.equal(payload.overview.lifetime.entryCount, 7);
assert.equal(payload.overview.duplicateEntryCount, 0);
assert.deepEqual(payload.overview.lifetime.rows.map((r) => r.chargeOutSpend), overview.lifetime.rows.map((r) => r.chargeOutSpend));
const entryCall = admin.calls.find((c) => c.table === "project_tracker_entries");
assert.deepEqual(entryCall.filters, [["eq", "project_id", P]], "No date, status or allocation filter excludes actuals.");
assert.deepEqual(entryCall.range, [0, 999]);
assert(!admin.calls.some((call) => call.table === "project_allocations"), "No staff/company default rate read.");
assert.doesNotMatch(apiSource, /\.update\(|\.insert\(|\.delete\(|\.rpc\(/);
assert.deepEqual({ project, sources, allocations, entries }, before, "Mock API cannot alter project data.");
const large = Array.from({ length: 648 }, (_, i) => entry(1000 + i, ECO, 1, 180, i < 4 ? {} : {
  ...(i % 3 === 0 ? { budget_source_id: CLOSED_S, budget_allocation_id: CLOSED_A } : i % 3 === 1 ? { budget_source_id: null, budget_allocation_id: null } : {}),
  custom_data: i % 3 === 1 ? { budget_assignment: "unassigned" } : {},
}));
const noCard = await runApi({ ...tables, project_charge_rates: [], project_tracker_entries: large });
assert.equal(noCard.response.status, 200);
assert.equal(noCard.payload.overview.lifetime.entryCount, 648);
assert.equal(noCard.payload.overview.lifetime.hours, 648);
assert.equal(noCard.payload.overview.lifetime.rateIssues.missingProjectRateEntryCount, 644);
assert.equal(noCard.payload.overview.lifetime.rows[1].quantity, 648);
assert.equal(noCard.payload.overview.lifetime.rows[1].chargeOutSpend, null);
assert.equal(noCard.payload.overview.lifetime.totals.chargeOutSpend, null);
assert.equal(noCard.payload.overview.lifetime.totals.profit, null);
assert.equal(noCard.payload.overview.lifetime.totals.profitMarginPercent, null);
assert.equal(noCard.payload.overview.lifetime.totals.internalSpend, 48600);
assert(!JSON.stringify(noCard.payload).includes("charge_rate_snapshot"));
const partial = await runApi({ ...tables, project_charge_rates: [{ ...card, ecologist_rate: null }], project_tracker_entries: entries });
assert.equal(partial.response.status, 200);
assert.equal(partial.payload.overview.chargeRatesConfirmed, false);
assert.equal(partial.payload.overview.lifetime.rows[0].chargeOutSpend, 1370);
assert.equal(partial.payload.overview.lifetime.rows[1].chargeOutSpend, null);
assert.equal(partial.payload.overview.lifetime.rateIssues.missingProjectRateEntryCount, 1);
for (const cards of [[{ ...card, confirmed_by: null }], [card, card]]) {
  const uncertain = await runApi({ ...tables, project_charge_rates: cards, project_tracker_entries: entries });
  assert.equal(uncertain.response.status, 200);
  assert.equal(uncertain.payload.overview.chargeRatesConfirmed, false);
  assert.equal(uncertain.payload.overview.lifetime.rows[1].chargeOutSpend, null, "Unconfirmed or ambiguous cards are never guessed.");
}
const invalidViaApi = await runApi({ ...tables, project_tracker_entries: [badSnapshot, badMileage] });
assert.equal(invalidViaApi.response.status, 500, "Conflicting duplicate IDs must not select an arbitrary amount or rate.");
assert.equal(invalidViaApi.payload.overview, undefined);
assert(!JSON.stringify(invalidViaApi.payload).includes("snapshot"));
const conflictApi = await runApi({ ...tables, project_tracker_entries: [badSnapshot] });
assert.equal(conflictApi.payload.overview.lifetime.rateIssues.invalidSnapshotEntryCount, 1);
assert.equal(conflictApi.payload.overview.lifetime.totals.chargeOutSpend, null);
const many = Array.from({ length: 2005 }, (_, i) => entry(20000 + i, ECO, 0.25, 180, { custom_data: {} }));
const paged = await runApi({ ...tables, project_tracker_entries: many });
assert.equal(paged.response.status, 200);
assert.equal(paged.payload.overview.lifetime.entryCount, 2005);
assert.equal(paged.payload.overview.duplicateEntryCount, 0);
assert.equal(paged.payload.overview.lifetime.hours, 2005 * 0.25);
assert.equal(paged.payload.overview.lifetime.rows[1].chargeOutSpend, 2005 * 0.25 * 180);
assert.deepEqual(paged.admin.calls.filter((call) => call.table === "project_tracker_entries").map((call) => call.range), [[0, 999], [1000, 1999], [2000, 2999]]);
const capped = await runApi({ ...tables, project_tracker_entries: many }, { pageCap: 137 });
assert.equal(capped.response.status, 200); assert.equal(capped.payload.overview.lifetime.hours, 2005 * 0.25);
assert(capped.admin.calls.filter((call) => call.table === "project_tracker_entries").length > 3);
assert.equal((await runApi({ ...tables, project_tracker_entries: [...many, structuredClone(many[0])] })).response.status, 500, "Duplicate page IDs are rejected rather than silently counted twice");
assert.equal((await runApi(tables, { missingCount: true })).response.status, 500, "An unavailable exact count cannot imply a complete overview");

// Render the actual JSX and check default scope, labels, values and scope reset.
const swc = createRequire(import.meta.url)("next/dist/build/swc");
const compiled = await swc.transform(componentSource, { filename: "ProjectRoleCostOverview.js", jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "classic", pragma: "createElement" } } }, module: { type: "es6" } });
const code = compiled.code.replace(/^import[^\n]*\n/gm, "").replace("export default function", "function") + "\nthis.Component = ProjectRoleCostOverview;";
function harness(initialProps) {
  let props = initialProps, cursor = 0, effects = [], tree;
  const slots = [], requests = [];
  const ctx = vm.createContext({ AbortController, React: { Fragment: "fragment" },
    createElement: (type, attributes, ...children) => ({ type, props: { ...attributes, children } }),
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === "function" ? initial() : initial }; return [slots[i].value, (next) => { slots[i].value = typeof next === "function" ? next(slots[i].value) : next; }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { current: initial }; return slots[i]; },
    useEffect(cb, deps) { const i = cursor++, prev = slots[i]; if (!prev || deps.some((v, j) => v !== prev.deps[j])) effects.push(() => { prev?.cleanup?.(); slots[i] = { deps, cleanup: cb() }; }); },
    fetch(url, init) { return new Promise((resolve) => requests.push({ url, init, respond: (body) => resolve(Response.json(body)) })); },
  });
  vm.runInContext(code, ctx);
  const render = (newProps = props) => { props = newProps; cursor = 0; tree = ctx.Component(props); const pending = effects; effects = []; pending.forEach((f) => f()); return tree; };
  const nodes = (type) => { const out = []; const walk = (n) => { if (Array.isArray(n)) return n.forEach(walk); if (!n || typeof n !== "object") return; if (n.type === type) out.push(n); walk(n.props.children); }; walk(tree); return out; };
  const text = () => { const walk = (n) => Array.isArray(n) ? n.map(walk).join(" ") : n && typeof n === "object" ? n.type === "style" ? "" : walk(n.props.children) : typeof n === "string" || typeof n === "number" ? String(n) : ""; return walk(tree).replace(/\s+/g, " "); };
  render(); return { render, nodes, text, requests };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const props = { isAdmin: true, projectId: P, projectName: project.name, session: { access_token: "offline-token" } };
const ui = harness(props);
ui.requests[0].respond(payload); await settle(); ui.render();
assert.equal(ui.nodes("select")[0].props.value, "lifetime");
for (const text of ["Lifetime recorded actuals", "7 recorded entries", "4 assigned", "2 explicit unassigned", "1 other recorded entries", "15 h", "21 km", "$1,370.00", "$900.00", "$520.00", "$15.90", "$18.90", "$1,646.00", "Current project charge-out rate", "Calculated charge-out spend", "Internal spend", "Historical reference-only mileage"]) assert(ui.text().includes(text), `Missing rendered text: ${text}`);
ui.nodes("select")[0].props.onChange({ target: { value: "current" } }); ui.render();
assert.equal(ui.nodes("select")[0].props.value, "current");
assert(ui.text().includes("9 h"));
ui.render({ ...props, projectId: Q, projectName: "Second project" });
const otherOverview = role.summarizeTrackerRoleCosts({ projectId: Q });
ui.requests[1].respond({ projectId: Q, overview: otherOverview }); await settle(); ui.render();
assert.equal(ui.nodes("select")[0].props.value, "lifetime", "A project change resets the basis to complete history.");
assert(ui.text().includes("No recorded actuals"));
const unpricedUi = harness(props);
unpricedUi.requests[0].respond(noCard.payload); await settle(); unpricedUi.render();
for (const text of ["648 recorded entries", "648 h", "644 unpriced entries", "$48,600.00", "Unavailable", "Project Operations", "not zero"]) assert(unpricedUi.text().includes(text), `Missing unpriced display: ${text}`);
assert.equal(unpricedUi.nodes("select")[0].props.value, "lifetime");
const conflictUi = harness(props);
conflictUi.requests[0].respond(conflictApi.payload); await settle(); conflictUi.render();
for (const text of ["invalid or conflicting recorded role-rate snapshot", "review the recorded snapshot", "Unavailable", "$162.00"]) assert(conflictUi.text().includes(text), `Missing conflict display: ${text}`);
console.log("Role-cost lifetime view PASS: mixed active/closed/inactive/unassigned/orphan entries, exact-ID deduplication and distinct matching entries; Gerard/Emily/Simon senior; snapshots first, project-role fallback, unavailable missing/conflicting rates, mileage, internal spend/profit; read-only mocked API and rendered lifetime default/project reset. No live services or writes.");
