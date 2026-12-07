import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

// Run the real route and shared helpers against in-memory PostgREST fixtures.
// No live services, credentials, application server, or persisted writes.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const dataUrl = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;
const chargeUrl = dataUrl(await read("lib/projectTrackerChargeRates.js"));
const charge = await import(chargeUrl);
const actual = await import(dataUrl((await read("lib/projectTrackerUnassignedActuals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const allActual = await import(dataUrl((await read("lib/projectTrackerAllTimesheetTotals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const periods = await import(dataUrl(await read("lib/projectBudgetPeriods.js")));
const staffSource = await read("app/api/project-tracker-entries/route.js");
const adminSource = await read("app/api/admin/project-tracker/route.js");
const uiSource = await read("components/StaffProjectTracker.js");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = id(1), OTHER = id(2), S = id(3), V = id(4), CLOSED = id(5), DRAFT = id(6), INTERNAL = id(7);
const A = id(8), CLOSED_A = id(9), HIDDEN_A = id(10), OTHER_A = id(11), ME = id(12), COLLEAGUE = id(13), ADMIN = id(14);
const project = { id: P, name: "Fixture assigned", client_name: "Fixture client", status: "active", deleted_at: null, budget_dollars: 99999, budget_hours: 999 };
const otherProject = { id: OTHER, name: "Fixture ad hoc", client_name: "Private other client", status: "active", deleted_at: null, budget_dollars: 123, budget_hours: 1 };
const sources = [
  { id: S, project_id: P, source_type: "original", approval_status: "approved", approved_value: 5000, approved_hours: 30, source_code: "ORIG", source_name: "Original" },
  { id: V, project_id: P, source_type: "variation", approval_status: "approved", approved_value: 1000, approved_hours: 6, source_code: "VAR", source_name: "Variation" },
  { id: CLOSED, project_id: P, source_type: "original", approval_status: "closed", approved_value: 9000, approved_hours: 50 },
  { id: DRAFT, project_id: P, source_type: "variation", approval_status: "draft", approved_value: 90000, approved_hours: 900 },
  { id: INTERNAL, project_id: P, source_type: "internal_reallocation", approval_status: "approved", approved_value: 30000, approved_hours: 300 },
  { id: id(15), project_id: OTHER, source_type: "original", approval_status: "approved", approved_value: 1000, approved_hours: 10, source_code: "OTHER", source_name: "Other project" },
];
const allocations = [
  { id: A, project_id: P, budget_source_id: S, status: "active", staff_visible: true, allocation_code: "FIELD", allocation_name: "Field", allocation_hours: 12, hours_consumed: 999, charge_out_spend: 999999 },
  { id: CLOSED_A, project_id: P, budget_source_id: CLOSED, status: "closed", staff_visible: true, allocation_code: "OLD", allocation_name: "Old work", allocation_hours: 50, hours_consumed: 999, charge_out_spend: 999999 },
  { id: HIDDEN_A, project_id: P, budget_source_id: S, status: "active", staff_visible: false, allocation_code: "PRIVATECODE", allocation_name: "Private allocation name", allocation_hours: 20, hours_consumed: 999, charge_out_spend: 999999 },
  { id: OTHER_A, project_id: OTHER, budget_source_id: id(15), status: "active", staff_visible: true, allocation_code: "OTHER", allocation_name: "Other field", allocation_hours: 10, hours_consumed: 0 },
];
const stamp = { charge_rate_stamped: true, charge_role: "Ecologist", charge_rate_snapshot: 180, internal_hourly_rate_snapshot: 75, internal_cost_stamped: true, nested: { profit: 777, hourly_rate: 12, note: "public note" } };
function entry(n, overrides = {}) {
  return { id: id(n), project_id: P, staff_user_id: ME, entered_by_admin_id: null, budget_source_id: S, budget_allocation_id: A, activity_id: null, work_date: "2026-11-20", activity_category: "Fieldwork", activity_information: "Fixture work", hours: 1, status: "active", notable_issues: null, custom_data: structuredClone(stamp), created_at: "2026-11-21T00:00:00Z", updated_at: "2026-11-21T00:00:00Z", ...overrides };
}
const mixed = [
  entry(100, { hours: 2, custom_data: { ...stamp, km: 10, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1.25 } }),
  entry(101, { staff_user_id: COLLEAGUE, hours: 1.5, status: "completed", budget_source_id: CLOSED, budget_allocation_id: CLOSED_A }),
  entry(102, { hours: 1, status: "paused_other", budget_source_id: null, budget_allocation_id: null, custom_data: { ...stamp, budget_assignment: "unassigned", import_batch_id: "secret-import-batch", import_file_name: "private-timesheets.xlsx", import_source_client: "Private imported client", import_duplicate_review: { private: true } } }),
  entry(103, { hours: 0.5, status: "qa_review", budget_source_id: id(888), budget_allocation_id: id(889) }),
  entry(104, { hours: 0.25, status: "not_commenced", budget_allocation_id: HIDDEN_A, custom_data: { charge_rate_stamped: false, charge_rate_snapshot: 999 } }),
];
const card = { project_id: P, senior_ecologist_rate: 300, ecologist_rate: 260, project_manager_rate: 200, confirmed_by: ADMIN, confirmed_at: "2026-12-01" };
const baseTables = (entries = mixed, cards = [card]) => ({
  projects: [project, otherProject], project_budget_sources: sources, project_budget_allocations: allocations,
  project_tracker_entries: entries, project_charge_rates: cards,
  project_allocations: [{ project_id: P, staff_user_id: ME, active: true, allocated_hours: 24, hourly_rate: 8765 }],
  project_tracker_settings: [{ project_id: P, tracker_visible: true }, { project_id: OTHER, tracker_visible: true }],
  project_tracker_templates: [{ project_id: P, locked: true, category_options: [], column_definitions: [] }, { project_id: OTHER, locked: true, category_options: [], column_definitions: [] }],
  project_activities: [], project_activity_assignees: [],
});

function mockAdmin(input, failures = {}) {
  const tables = structuredClone(input), calls = [], writes = [];
  return { tables, calls, writes, from(table) {
    let columns = "*", range = null, operation = "read";
    const filters = [], orders = [];
    const query = {
      select(value) { columns = value; return query; },
      eq(key, value) { filters.push((row) => row[key] === value); return query; },
      neq(key, value) { filters.push((row) => row[key] !== value); return query; },
      is(key, value) { filters.push((row) => (row[key] ?? null) === value); return query; },
      in(key, values) { filters.push((row) => values.includes(row[key])); return query; },
      order(key, opts = {}) { orders.push([key, opts.ascending !== false]); return query; },
      range(first, last) { range = [first, last]; return query; },
      maybeSingle() { query.singleResult = true; return query; },
      single() { query.singleResult = true; return query; },
      insert() { operation = "insert"; return query; }, update() { operation = "update"; return query; }, delete() { operation = "delete"; return query; },
      then(resolve, reject) {
        calls.push({ table, columns, range, operation });
        if (operation !== "read") writes.push({ table, operation });
        const failure = typeof failures[table] === "function" ? failures[table](range) : failures[table];
        if (failure) return Promise.resolve({ data: null, error: failure }).then(resolve, reject);
        let rows = (tables[table] || []).filter((row) => filters.every((filter) => filter(row)));
        rows = [...rows].sort((left, right) => {
          for (const [key, ascending] of orders) {
            const order = String(left[key] ?? "").localeCompare(String(right[key] ?? ""));
            if (order) return ascending ? order : -order;
          }
          return 0;
        });
        rows = range ? rows.slice(range[0], range[1] + 1) : rows.slice(0, 1000);
        const fields = columns.split(/,(?![^()]*\))/).map((field) => field.trim());
        const result = rows.map((row) => {
          if (columns === "*") return structuredClone(row);
          const projected = {};
          for (const field of fields) {
            if (!field.includes(":")) projected[field] = structuredClone(row[field]);
            else {
              const alias = field.split(":")[0];
              const relation = { project: ["projects", "project_id"], source: ["project_budget_sources", "budget_source_id"], allocation: ["project_budget_allocations", "budget_allocation_id"], activity: ["project_activities", "activity_id"] }[alias];
              const linked = relation && (tables[relation[0]] || []).find((item) => item.id === row[relation[1]]);
              if (!linked) { projected[alias] = null; continue; }
              const inner = field.slice(field.indexOf("(") + 1, -1).split(",").map((key) => key.trim());
              projected[alias] = Object.fromEntries(inner.map((key) => [key, structuredClone(linked[key])]));
            }
          }
          return projected;
        });
        return Promise.resolve({ data: query.singleResult ? result[0] || null : result, error: null }).then(resolve, reject);
      },
    };
    return query;
  } };
}
function context(source, access, overrides = {}) {
  const ctx = vm.createContext({ Response, Request, URL, Date, console, ...charge, ...actual, ...allActual, ...periods,
    requireSession: async () => access,
    requirePortalResource: async () => null,
    serverError: (error) => Response.json({ error: error.message }, { status: 500 }),
    listDirectoryUsers: async () => [{ id: ME, name: "Fixture staff" }, { id: COLLEAGUE, name: "Fixture colleague" }],
    loadStaffProjectAssignments: async () => ({ legacy: true, rows: [], activities: [] }),
    summarizeStaffProjectAssignments: () => new Map(), emptyStaffProjectAssignmentSummary: () => ({}),
    selectWithHoursFlags: async (build, columns) => build(columns), hoursPayload: () => ({}),
    budgetEntryPeriodError: periods.staffBudgetEntryPeriodError,
    ...overrides,
  });
  vm.runInContext(source.replace(/^import .*;\n/gm, "").replace(/^export /gm, ""), ctx);
  return ctx;
}
const request = (query = "") => new Request(`https://fixture.test/api/project-tracker-entries${query}`);
async function get(db, query = `?projectId=${P}`, overrides = {}) {
  const access = { admin: db, isAdmin: false, user: { id: ME } };
  const ctx = context(staffSource, access, overrides);
  const response = await ctx.GET(request(query));
  return { response, body: await response.json(), ctx, access };
}
const round = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
function compare(body, expected) {
  const staff = body.eligibleProjects.find((p) => p.id === P).financials;
  const board = body.board.totals;
  assert.equal(staff.budget, expected.overallBudget);
  assert.equal(staff.budgetHours, expected.budgetHours);
  assert.equal(staff.usedHours, expected.usedHours);
  assert.equal(staff.actualSpend, expected.chargeOutSpend);
  assert.equal(staff.remainingBudget, expected.remainingBudget);
  assert.equal(staff.remainingHours, expected.remainingHours);
  assert.equal(board.budget, staff.budget);
  assert.equal(board.budgetHours, staff.budgetHours);
  assert.equal(board.hoursConsumed, staff.usedHours);
  assert.equal(board.actualSpend, staff.actualSpend);
  assert.equal(board.remainingBudget, staff.remainingBudget);
  assert.equal(board.hoursRemaining, staff.remainingHours);
}
const adminCtx = context(adminSource, { isAdmin: true, user: { id: ADMIN } });
function adminSummary(entries, rates = new Map(), sourceRows = sources, projectRow = project) {
  return adminCtx.buildProjectTracker(projectRow, sourceRows, allocations, [], entries, 1, {}, new Map(), new Map(), true, new Map(), rates).financials;
}

// Duplicate IDs, mixed statuses, closed allocations, unassigned and orphans all
// contribute exactly once. Stored allocation caches and internal reallocations do not.
const duplicate = [...mixed, structuredClone(mixed[0])];
const db = mockAdmin(baseTables(duplicate));
const before = structuredClone(db.tables);
let result = await get(db);
assert.equal(result.response.status, 200, JSON.stringify(result.body));
const expected = adminSummary(duplicate, new Map([["Ecologist", 260]]));
compare(result.body, expected);
const shared = allActual.summarizeTrackerFinancialEntries(duplicate, new Map([["Ecologist", 260]]));
assert.equal(shared.count, 5); assert.equal(shared.hours, 5.25);
assert.equal(shared.chargeOutSpend, round(2 * 180 + 12.5 + 1.5 * 180 + 180 + 0.5 * 180 + 0.25 * 260));
assert.equal(result.body.board.entries.length, 5);
assert.equal(result.body.board.totals.entryCount, 5);
assert.equal(result.body.board.totals.unassignedCount, 1);
assert.equal(result.body.board.totals.unassignedHours, 1);
assert.equal(result.body.entries.find((row) => row.id === id(102)).budgetAssignment, "unassigned");
assert.deepEqual(result.body.entries.find((row) => row.id === id(102)).customData, {});
assert.equal(result.body.eligibleProjects[0].financials.budget, 6000);
assert.equal(result.body.eligibleProjects[0].financials.budgetHours, 36);
assert.equal(result.body.board.allocations[0].hoursConsumed, 999, "Allocation display remains untouched");
assert.equal(result.body.board.entries.find((row) => row.id === id(104)).allocation, "Unallocated", "Hidden allocation names are never exposed on the team board");
const adHoc = result.body.entryProjects.find((p) => p.id === OTHER);
assert.equal(adHoc.isAssigned, false); assert.equal(adHoc.clientName, "");
assert.equal(adHoc.financials, undefined); assert.equal(adHoc.assignmentSummary, undefined); assert.equal(adHoc.allocatedHours, undefined);
const json = JSON.stringify(result.body);
for (const privateText of ["charge_rate_snapshot", "charge_role", "charge_rate_stamped", "internal_hourly_rate_snapshot", "internal_cost", "profit", "import_duplicate_review", "secret-import-batch", "private-timesheets.xlsx", "Private imported client", "mileage_charge_rate_snapshot", "PRIVATECODE", "Private allocation name", "8765", "Private other client"]) assert.ok(!json.includes(privateText), `Unexpected private metadata: ${privateText}`);
assert.equal(db.writes.length, 0); assert.deepEqual(db.tables, before);

// Missing, invalid, unconfirmed or ambiguous project role cards never become zero
// or guessed prices. A snapshot cannot be overridden by a new card.
for (const cards of [[], [{ ...card, confirmed_at: null }], [{ ...card, ecologist_rate: null }], [card, card]]) {
  const current = await get(mockAdmin(baseTables(mixed, cards)));
  assert.equal(current.response.status, 200, JSON.stringify(current.body));
  const f = current.body.eligibleProjects[0].financials;
  assert.equal(f.usedHours, 5.25); assert.equal(f.actualSpend, null); assert.equal(f.remainingBudget, null);
  assert.equal(current.body.board.totals.hoursConsumed, 5.25); assert.equal(current.body.board.totals.actualSpend, null); assert.equal(current.body.board.totals.remainingBudget, null);
  compare(current.body, adminSummary(mixed));
}
const wrongSnapshot = entry(105, { hours: 2, custom_data: { ...stamp, charge_role: "Project Manager" } });
const invalidMileage = entry(106, { hours: 1, custom_data: { ...stamp, km: 2, mileage_charge_stamped: true, mileage_charge_rate_snapshot: -1 } });
for (const invalid of [wrongSnapshot, invalidMileage]) {
  const current = await get(mockAdmin(baseTables([invalid], [card])));
  assert.equal(current.response.status, 200);
  assert.equal(current.body.eligibleProjects[0].financials.usedHours, invalid.hours);
  assert.equal(current.body.eligibleProjects[0].financials.actualSpend, null);
  assert.equal(current.body.board.totals.actualSpend, null);
}
const stampedOnlyDb = mockAdmin(baseTables([mixed[0]], []));
result = await get(stampedOnlyDb);
assert.equal(result.body.eligibleProjects[0].financials.actualSpend, 372.5);
assert.equal(stampedOnlyDb.calls.filter((call) => call.table === "project_charge_rates").length, 0);
const missingCardDb = mockAdmin(baseTables(mixed), { project_charge_rates: { code: "42P01", message: "relation does not exist" } });
result = await get(missingCardDb);
assert.equal(result.response.status, 200); assert.equal(result.body.eligibleProjects[0].financials.actualSpend, null);

// A second assigned project and distinct senior/manager roles must never use
// the first project's card or a generic hourly default.
const senior = "d07b78be-c1e7-4bf5-94fa-5366a59cb408";
const manager = "577f0587-e75c-4c35-8013-1b334c348871";
const secondRows = [entry(107, { project_id: OTHER, budget_source_id: id(15), budget_allocation_id: OTHER_A, staff_user_id: senior, hours: 2, custom_data: {} }), entry(108, { project_id: OTHER, budget_source_id: id(15), budget_allocation_id: OTHER_A, staff_user_id: manager, hours: 3, custom_data: {} })];
const twoProjects = baseTables([...mixed, ...secondRows], [card, { ...card, project_id: OTHER, senior_ecologist_rate: 400, project_manager_rate: 120 }]);
twoProjects.project_allocations.push({ project_id: OTHER, staff_user_id: ME, active: true, allocated_hours: 10 });
result = await get(mockAdmin(twoProjects));
assert.equal(result.response.status, 200);
assert.equal(result.body.eligibleProjects.find((p) => p.id === P).financials.actualSpend, expected.chargeOutSpend);
assert.equal(result.body.eligibleProjects.find((p) => p.id === OTHER).financials.actualSpend, 2 * 400 + 3 * 120);
assert.equal(result.body.eligibleProjects.find((p) => p.id === OTHER).financials.usedHours, 5);

// Pending assignments do not establish membership; accepted assignments do.
const acceptedProject = id(16), acceptedActivity = id(17), pendingActivity = id(18);
const memberships = baseTables([]);
memberships.projects.push({ ...otherProject, id: acceptedProject, name: "Accepted fixture" });
memberships.project_tracker_settings.push({ project_id: acceptedProject, tracker_visible: true });
memberships.project_tracker_templates.push({ project_id: acceptedProject, locked: true });
const assignments = { legacy: false, rows: [{ activity_id: pendingActivity, acceptance_status: "awaiting_response" }, { activity_id: acceptedActivity, acceptance_status: "accepted" }], activities: [{ id: pendingActivity, project_id: OTHER }, { id: acceptedActivity, project_id: acceptedProject }] };
result = await get(mockAdmin(memberships), `?projectId=${OTHER}`, { loadStaffProjectAssignments: async () => assignments });
assert.equal(result.response.status, 403);
result = await get(mockAdmin(memberships), `?projectId=${acceptedProject}`, { loadStaffProjectAssignments: async () => assignments });
assert.equal(result.response.status, 200);
assert.ok(result.body.eligibleProjects.some((p) => p.id === acceptedProject));

// A hidden allocation's labels stay neutral, while its own historical IDs and
// original category can still pass the unchanged retained-correction validation.
const hiddenEntry = entry(109, { budget_allocation_id: HIDDEN_A });
const hiddenData = baseTables([hiddenEntry]);
hiddenData.project_budget_sources[0].service_period_start = "2026-11-01";
hiddenData.project_budget_sources[0].service_period_end = "2026-11-30";
const hiddenDb = mockAdmin(hiddenData);
result = await get(hiddenDb);
const ownHidden = result.body.entries.find((e) => e.id === hiddenEntry.id);
assert.equal(ownHidden.allocationId, HIDDEN_A);
assert.equal(ownHidden.budgetSource.allocations[0].id, HIDDEN_A);
assert.equal(ownHidden.budgetSource.allocations[0].allocation_name, "Existing allocation");
const retained = await result.ctx.validateTrackerBudgetCorrection(result.access, hiddenEntry, { sourceId: S, allocationId: HIDDEN_A }, hiddenEntry.work_date, hiddenEntry.activity_category);
assert.equal(retained.sourceId, S); assert.equal(retained.allocationId, HIDDEN_A);

// Budget zero stays zero, while missing values remain null. Match the admin's
// legacy fallback only when no source rows exist, never when sources are closed.
let altered = baseTables([mixed[0]]);
altered.project_budget_sources = altered.project_budget_sources.map((s) => s.id === S ? { ...s, approved_value: null, approved_hours: null } : s);
result = await get(mockAdmin(altered));
assert.equal(result.body.eligibleProjects[0].financials.budget, null);
assert.equal(result.body.eligibleProjects[0].financials.budgetHours, null);
assert.equal(result.body.eligibleProjects[0].financials.remainingBudget, null);
assert.equal(result.body.board.totals.hoursRemaining, null);
assert.equal(result.body.board.totals.hoursConsumed, 2);
altered = baseTables([mixed[0]]);
altered.project_budget_sources = altered.project_budget_sources.filter((s) => s.project_id !== P);
result = await get(mockAdmin(altered));
assert.equal(result.body.eligibleProjects[0].financials.budget, 99999);
assert.equal(result.body.eligibleProjects[0].financials.budgetHours, 999);
compare(result.body, adminSummary([mixed[0]], new Map(), altered.project_budget_sources));
altered.projects[0].budget_dollars = null; altered.projects[0].budget_hours = null;
result = await get(mockAdmin(altered));
assert.equal(result.body.eligibleProjects[0].financials.budget, null); assert.equal(result.body.eligibleProjects[0].financials.budgetHours, null);
altered = baseTables([mixed[0]]);
altered.project_budget_sources = altered.project_budget_sources.filter((s) => s.project_id !== P || s.id === CLOSED);
result = await get(mockAdmin(altered));
assert.equal(result.body.eligibleProjects[0].financials.budget, 0); assert.equal(result.body.eligibleProjects[0].financials.budgetHours, 0);

const many = Array.from({ length: 2005 }, (_, n) => entry(1000 + n, { hours: 0.25, status: n % 2 ? "active" : "completed", budget_source_id: n % 3 ? S : CLOSED, budget_allocation_id: n % 3 ? A : CLOSED_A, custom_data: { charge_rate_stamped: false } }));
const largeDb = mockAdmin(baseTables([...many, mixed[0], structuredClone(many[0])]));
result = await get(largeDb);
assert.equal(result.response.status, 200, JSON.stringify(result.body));
const manyActual = allActual.summarizeTrackerFinancialEntries([...many, mixed[0], many[0]], new Map([["Ecologist", 260]]));
assert.equal(manyActual.count, 2006); assert.equal(manyActual.hours, 2005 * 0.25 + 2);
assert.equal(result.body.eligibleProjects[0].financials.usedHours, manyActual.hours);
assert.equal(result.body.eligibleProjects[0].financials.actualSpend, manyActual.chargeOutSpend);
assert.equal(result.body.board.totals.hoursConsumed, manyActual.hours);
assert.equal(result.body.board.totals.actualSpend, manyActual.chargeOutSpend);
assert.equal(result.body.board.entries.length, 2006);
assert.ok(largeDb.calls.filter((call) => call.table === "project_tracker_entries" && call.range?.[0] === 2000).length >= 3, "Eligible, entry picker, own history and team board page beyond 1,000");
assert.ok(largeDb.calls.filter((call) => call.table === "project_tracker_entries").every((call) => call.range && call.range[1] - call.range[0] === 999));
assert.equal(largeDb.writes.length, 0);

// An entry-page failure must not silently turn into zero hours.
const brokenDb = mockAdmin(baseTables(many), { project_tracker_entries: (range) => range?.[0] >= 1000 ? { code: "42501", message: "page unavailable" } : null });
result = await get(brokenDb); assert.equal(result.response.status, 500); assert.match(result.body.error, /page unavailable/);

// Preserve the existing self/project/resource gate; other-project entry picker
// eligibility does not grant a team board or new financial disclosure.
result = await get(mockAdmin(baseTables()), `?projectId=${OTHER}`);
assert.equal(result.response.status, 403);
const deniedDb = mockAdmin(baseTables());
result = await get(deniedDb, `?projectId=${P}`, { requirePortalResource: async () => Response.json({ error: "Resource denied" }, { status: 403 }) });
assert.equal(result.response.status, 403); assert.equal(deniedDb.calls.length, 0);
result = await get(mockAdmin(baseTables()), "?projectId=invalid"); assert.equal(result.response.status, 400);
const ownDb = mockAdmin(baseTables([mixed[0], { ...mixed[1], staff_user_id: COLLEAGUE }]));
result = await get(ownDb, "");
assert.equal(result.body.entries.length, 1); assert.equal(result.body.entries[0].id, mixed[0].id);

// Evaluate the exact UI formatters (including real zeros) and compile JSX.
const currencySource = uiSource.slice(uiSource.indexOf("function formatCurrency("), uiSource.indexOf("function normaliseActivity("));
const formatters = vm.createContext({ Intl, Number });
vm.runInContext(`${currencySource}\nthis.money = formatCurrency; this.hours = formatHours;`, formatters);
assert.equal(formatters.money(null), "—"); assert.equal(formatters.money(undefined), "—");
assert.equal(formatters.money(0), "$0"); assert.equal(formatters.hours(null), "—"); assert.equal(formatters.hours(0), "0.0 h");
assert.match(uiSource, /Some financial information is unavailable/);
assert.doesNotMatch(uiSource, /formatCurrency\(projectFinancials\.actualSpend\).*\|\|\s*0/);
const swc = createRequire(import.meta.url)("next/dist/build/swc");
await swc.transform(staffSource, { filename: "route.js", jsc: { parser: { syntax: "ecmascript" }, target: "es2022" }, module: { type: "commonjs" } });
await swc.transform(uiSource, { filename: "StaffProjectTracker.js", jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022" }, module: { type: "commonjs" } });
console.log("PASS: staff/admin/helper all-entry parity, approved budget and legacy fallback, snapshot/current/missing cards, invalid data, duplicate IDs, 2,005-entry pagination, privacy, authorization, neutral null formatting, immutable fixtures and JSX parsing. No live services or writes.");
