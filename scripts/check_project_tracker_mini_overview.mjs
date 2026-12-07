import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

// Offline tests: actual aggregation and route source with in-memory PostgREST;
// SWC compiles the actual component into a tiny React-hook harness.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const url = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;
const chargeUrl = url(await read("lib/projectTrackerChargeRates.js"));
const charge = await import(chargeUrl);
const unassignedUrl = url((await read("lib/projectTrackerUnassignedActuals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl)));
const unassigned = await import(unassignedUrl);
const allUrl = url((await read("lib/projectTrackerAllTimesheetTotals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl)));
const all = await import(allUrl);
const helper = await import(url((await read("lib/projectTrackerMiniOverview.js")).replace('"./projectTrackerAllTimesheetTotals"', JSON.stringify(allUrl))));
const existingSource = await read("app/api/admin/project-tracker/route.js");
const routeSource = await read("app/api/admin/project-tracker-mini-overview/route.js");
const componentSource = await read("components/ProjectTrackerMiniOverview.js");
const css = await read("components/ProjectTrackerMiniOverview.module.css");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = id(1), S = id(2), A = id(3), STAFF = id(4), CLOSED = id(5), OLD = id(6), DRAFT = id(7);
const project = { id: P, name: "Fixture Project", client_name: "Fixture Client", default_hourly_rate: 9999, status: "active", deleted_at: null };
const source = { id: S, project_id: P, source_type: "original", approval_status: "approved", approved_value: 1000, approved_hours: 10 };
const allocation = { id: A, project_id: P, budget_source_id: S, status: "active", charge_out_spend: 320, hours_consumed: 2, internal_cost: 200 };
const historySource = { ...source, id: CLOSED, approval_status: "closed" };
const historyAllocation = { ...allocation, id: OLD, budget_source_id: CLOSED, status: "closed", charge_out_spend: 999 };
const entry = (n, overrides = {}) => ({ id: id(n), project_id: P, staff_user_id: STAFF, budget_source_id: S, budget_allocation_id: A, hours: 1, status: "completed", custom_data: { charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: 180 }, ...overrides });
const orphan = entry(10, { budget_source_id: null, budget_allocation_id: null, custom_data: { budget_assignment: "unassigned", charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: 180, km: 3, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 2 } });
const historyEntry = entry(11, { budget_source_id: CLOSED, budget_allocation_id: OLD, hours: 0.5, custom_data: { charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: 160 } });
const legacyEntry = entry(12, { budget_source_id: null, budget_allocation_id: null, custom_data: { charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: 130 } });
const activeEntry = entry(13);
const card = { project_id: P, senior_ecologist_rate: 300, ecologist_rate: 250, project_manager_rate: 200, confirmed_by: id(90), confirmed_at: "2026-12-01" };
const activity = (n, status, order, created = "2026-01-01T00:00:00Z") => ({ id: id(n), project_id: P, title: `Activity ${n}`, status, sort_order: order, created_at: created, is_active: true });
const rows = [activity(30, "not_commenced", 5), activity(31, "active", 3), activity(32, "paused_other", 1), activity(33, "qa_review", 2), activity(34, "need_info", 4), activity(35, "not_commenced", 5, "2026-02-01T00:00:00Z"), activity(36, "completed", 0), activity(37, "not_commenced", null), activity(29, "not_commenced", 5)];
const summary = helper.summarizeOverviewActivities(rows);
assert.deepEqual(summary.current.map((a) => a.id), [id(32), id(33), id(31), id(34)]);
assert.deepEqual(summary.next.map((a) => a.id), [id(29), id(30)]);
assert.deepEqual(helper.summarizeOverviewActivities([activity(1, "not_commenced", null), activity(2, "not_commenced", -1)]).next.map((a) => a.id), [id(2), id(1)]);
assert.deepEqual(helper.summarizeOverviewActivities([activity(2, "completed", 1)]).current, []);
assert.deepEqual(helper.summarizeOverviewActivities([activity(2, "completed", 1)]).next, []);
assert.equal(helper.summarizeOverviewActivities([activity(8, "unrecognised", 1)]).incomplete, true);
assert.equal(helper.summarizeOverviewActivities([], false).available, false);
assert.equal(helper.summarizeOverviewActivities([{ ...activity(9, "active", 1), title: " " }]).current[0].title, "Untitled activity");

// Compare the actual helper with the existing tracker and with explicit totals;
// closed, draft, legacy, orphan and unassigned entries count, caches do not.
const existing = vm.createContext({ ...charge, ...unassigned, ...all, Date });
vm.runInContext(existingSource.slice(0, existingSource.indexOf("async function trackerData(")).replace(/^import .*;\n/gm, "").replace(/^export /gm, ""), existing);
function checkSpend(sources, allocations, entries, expected, rates = new Map(), p = project) {
  const trackerSpend = existing.buildProjectTracker(p, sources, allocations, [], entries, 0, {}, new Map(), new Map(), true, new Map(), rates).financials.chargeOutSpend;
  const actual = helper.overviewCurrentSpend(p, entries, rates, true);
  assert.equal(actual, expected, "Explicit all-entry spend");
  assert.equal(actual, trackerSpend, "Overview matches actual tracker");
}
const mixedEntries = [activeEntry, historyEntry, orphan, legacyEntry];
checkSpend([source, historySource], [allocation, historyAllocation], mixedEntries, 180 + 80 + 186 + 130);
checkSpend([historySource], [historyAllocation], [historyEntry, orphan], 80 + 186);
checkSpend([{ ...source, source_type: "variation" }], [allocation], [orphan], 186);
checkSpend([], [], [activeEntry, orphan], 180 + 186);
checkSpend([source, { ...source, id: DRAFT, approval_status: "draft" }], [allocation], [entry(14, { budget_source_id: DRAFT, budget_allocation_id: id(900), status: "active" })], 180);
checkSpend([], [], [entry(15, { custom_data: {} })], 250, new Map([["Ecologist", 250]]));
checkSpend([], [], [entry(16, { custom_data: {} })], null);
checkSpend([], [], [], 0);
checkSpend([source], [{ ...allocation, charge_out_spend: null, status: "unknown", budget_source_id: id(999) }], [], 0);
checkSpend([source], [{ ...allocation, charge_out_spend: 999999 }], [activeEntry, activeEntry], 180);
checkSpend([], [], [entry(17, { custom_data: { charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: "180" } })], null, new Map([["Ecologist", 250]]));
checkSpend([], [], [entry(18, { custom_data: { charge_role: "Project Manager", charge_rate_stamped: true, charge_rate_snapshot: 180 } })], null, new Map([["Ecologist", 250]]));
checkSpend([], [], [entry(19, { custom_data: { charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: 180, km: 2, mileage_charge_stamped: true, mileage_charge_rate_snapshot: -1 } })], null);
assert.equal(helper.overviewCurrentSpend(project, [activeEntry], new Map(), false), null);
assert.equal(helper.overviewCurrentSpend(project, [entry(20, { hours: -1 })], new Map(), true), null);
assert.equal(helper.overviewCurrentSpend({ ...project, default_hourly_rate: 1234 }, [entry(21, { custom_data: {} })], new Map(), true), null);
assert.equal(helper.overviewCurrentSpend(project, [{ ...activeEntry, project_id: id(999) }], new Map(), true), 0);

function mockAdmin(input, errors = {}, cap = 1000) {
  const calls = [], writes = [], tables = structuredClone(input), before = structuredClone(tables);
  return { calls, writes, tables, before, from(table) {
    let columns, range, filters = []; const orders = [];
    const q = {
      select(value) { columns = value; return q; },
      is(key, value) { filters.push((row) => (row[key] ?? null) === value); return q; },
      eq(key, value) { filters.push((row) => row[key] === value); return q; },
      in(key, values) { filters.push((row) => values.includes(row[key])); return q; },
      order(key, options = {}) { orders.push([key, options.ascending !== false]); return q; },
      range(first, last) { range = [first, last]; return q; },
      update() { writes.push([table, "update"]); throw new Error("Unexpected write"); },
      insert() { writes.push([table, "insert"]); throw new Error("Unexpected write"); },
      delete() { writes.push([table, "delete"]); throw new Error("Unexpected write"); },
      then(resolve, reject) {
        calls.push({ table, columns, range, orders });
        const failure = errors[table];
        if (failure && (failure === true || typeof failure === "number" && range[0] >= failure || typeof failure === "object")) return Promise.resolve({ error: typeof failure === "object" ? failure : { message: "private fixture database failure" }, data: null }).then(resolve, reject);
        const found = (tables[table] || []).filter((row) => filters.every((filter) => filter(row))).slice();
        found.sort((a, b) => { for (const [key, asc] of orders) { const compared = String(a[key] ?? "").localeCompare(String(b[key] ?? "")); if (compared) return asc ? compared : -compared; } return 0; });
        const data = found.slice(range[0], Math.min(range[1] + 1, range[0] + cap)).map((row) => Object.fromEntries(columns.split(",").map((key) => key.trim()).map((key) => [key, structuredClone(row[key])])));
        return Promise.resolve({ data, count: found.length, error: null }).then(resolve, reject);
      },
    };
    return q;
  } };
}
const tables = { projects: [project, { ...project, id: id(99), name: "Archived", status: "archived" }, { ...project, id: id(100), name: "Deleted", deleted_at: "2026-01-01" }], project_activities: [...rows, activity(38, "active", 0), { ...activity(39, "active", 0), is_active: false }], project_budget_sources: [source, historySource], project_budget_allocations: [allocation, historyAllocation], project_tracker_entries: mixedEntries, project_allocations: [{ id: id(60), project_id: P, staff_user_id: STAFF, hourly_rate: 9999 }], project_charge_rates: [card] };
async function runApi({ input = tables, errors = {}, admin = true, authError = false, denied = false, deniedResources = [], query = "", cap = 1000 } = {}) {
  const db = mockAdmin(input, errors, cap); const checks = [];
  const context = vm.createContext({ Response, Headers, URL, ...helper, ...all,
    requireSession: async () => { checks.push("session"); return authError ? { error: Response.json({ error: "Not authenticated" }, { status: 401, headers: { Vary: "Accept" } }) } : { isAdmin: admin, admin: db }; },
    requirePortalResource: async (_access, resource) => { checks.push(resource); return denied || deniedResources.includes(resource) ? Response.json({ error: "Access denied" }, { status: 403 }) : null; },
    serverError: () => Response.json({ error: "Server failure" }, { status: 500 }),
  });
  vm.runInContext(routeSource.replace(/^import .*;\n/gm, "").replace(/^export /gm, ""), context);
  const response = await context.GET(new Request(`https://fixture.invalid/overview${query}`, { headers: { Authorization: "Bearer fixture" } }));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(response.headers.get("vary"), /Authorization/i);
  assert.deepEqual(db.writes, []); assert.deepEqual(db.tables, db.before, "Read-only GET cannot mutate saved entries or cards");
  return { status: response.status, body: await response.json(), calls: db.calls, checks };
}
for (const options of [{ admin: false }, { authError: true }, { denied: true }]) {
  const result = await runApi(options);
  assert.equal(result.status, options.authError ? 401 : 403);
  assert.equal(result.calls.length, 0, "No portfolio reads before authorization");
}
assert.deepEqual((await runApi({ admin: false })).checks, ["session"]);
assert.deepEqual((await runApi({ denied: true })).checks, ["session", "admin.projects.tracker"]);
for (const [query, allowed, deniedResource] of [["?view=portfolio", "admin.projects.portfolio", "admin.projects.tracker"], ["", "admin.projects.tracker", "admin.projects.portfolio"]]) {
  let check = await runApi({ query, deniedResources: [allowed] });
  assert.equal(check.status, 403); assert.deepEqual(check.checks, ["session", allowed]); assert.equal(check.calls.length, 0, "Denied access cannot read data");
  check = await runApi({ query, deniedResources: [deniedResource] });
  assert.equal(check.status, 200); assert.deepEqual(check.checks, ["session", allowed], "The other view's restriction must not interfere");
}
let result = await runApi();
assert.equal(result.status, 200);
assert.equal(result.body.projects.length, 1);
assert.equal(result.body.projects[0].currentSpend, 576);
assert.equal(result.body.projects[0].activities.current.length, 5);
for (const key of ["charge_rate_snapshot", "hourly_rate", "internal", "custom_data", "staff_user_id", "staff_name", "notes", "timesheets"]) assert(!JSON.stringify(result.body).includes(key), `Private field ${key}`);
assert.deepEqual(Object.keys(result.body.projects[0]).sort(), ["activities", "clientName", "currentSpend", "id", "name"]);
assert.deepEqual(Object.keys(result.body.projects[0].activities.current[0]).sort(), ["id", "status", "title"]);
assert(result.calls.every((call) => call.columns !== "*" && call.orders[0][0] === "id" && call.range[1] - call.range[0] === 999));
assert(!result.calls.some((call) => ["project_budget_sources", "project_budget_allocations", "project_allocations", "project_charge_rates"].includes(call.table)), "Snapshot-only spend does not depend on caches, staff rates or current role cards");
// Tables no longer read by mini cannot turn stored entry spend into zero/null.
for (const table of ["project_budget_sources", "project_budget_allocations", "project_allocations"]) {
  result = await runApi({ errors: { [table]: true } });
  assert.equal(result.status, 200); assert.equal(result.body.projects[0].currentSpend, 576);
  assert(!result.calls.some((call) => call.table === table));
}
result = await runApi({ errors: { project_tracker_entries: true } });
assert.equal(result.status, 200); assert.equal(result.body.projects[0].currentSpend, null);
result = await runApi({ errors: { project_activities: true } });
assert.equal(result.body.projects[0].activities.available, false);
assert.equal(result.body.projects[0].currentSpend, 576);
result = await runApi({ errors: { projects: true } }); assert.equal(result.status, 503); assert(!JSON.stringify(result.body).includes("private fixture"));

const unstamped = entry(22, { hours: 2, custom_data: {} });
const fallbackTables = { ...tables, project_tracker_entries: [activeEntry, unstamped] };
result = await runApi({ input: fallbackTables });
assert.equal(result.body.projects[0].currentSpend, 180 + 2 * 250, "Valid historical snapshot plus confirmed current-role fallback");
assert(result.calls.some((call) => call.table === "project_charge_rates" && call.orders[0][0] === "project_id"));
for (const cards of [[], [{ ...card, confirmed_at: null }], [{ ...card, ecologist_rate: null }], [card, card]]) {
  result = await runApi({ input: { ...fallbackTables, project_charge_rates: cards } });
  assert.equal(result.status, 200); assert.equal(result.body.projects[0].currentSpend, null, "Missing, unconfirmed, invalid or ambiguous cards are unpriced");
}
result = await runApi({ input: fallbackTables, errors: { project_charge_rates: { code: "42P01", message: "relation does not exist" } } });
assert.equal(result.status, 200); assert.equal(result.body.projects[0].currentSpend, null);
result = await runApi({ input: fallbackTables, errors: { project_charge_rates: { code: "42501", message: "private fixture denied" } } });
assert.equal(result.status, 500); assert(!JSON.stringify(result.body).includes("private fixture"));
result = await runApi({ input: { ...tables, project_charge_rates: [{ ...card, ecologist_rate: 9999 }] } });
assert.equal(result.body.projects[0].currentSpend, 576, "Current card never reprices snapshots");

const manyEntries = Array.from({ length: 2005 }, (_, i) => ({ ...orphan, id: id(10000 + i), hours: 0.25, custom_data: { ...orphan.custom_data, km: 0 } }));
result = await runApi({ input: { ...tables, project_tracker_entries: manyEntries } });
assert.equal(result.body.projects[0].currentSpend, 2005 * 0.25 * 180);
assert.equal(result.calls.filter((call) => call.table === "project_tracker_entries").length, 3);
assert(result.calls.some((call) => call.table === "project_tracker_entries" && call.range[0] === 2000));
result = await runApi({ input: { ...tables, project_tracker_entries: manyEntries }, errors: { project_tracker_entries: 1000 } });
assert.equal(result.body.projects[0].currentSpend, null, "A failed later entry page must not produce a partial total");
// More than one page and more than one ID batch; preserve all active projects and activities.
const manyProjects = Array.from({ length: 1002 }, (_, i) => ({ ...project, id: id(1000 + i), name: `Project ${i}` }));
const manyActivities = Array.from({ length: 1002 }, (_, i) => ({ ...activity(3000 + i, "not_commenced", 1002 - i), project_id: manyProjects[0].id }));
const large = { projects: manyProjects, project_activities: manyActivities, project_budget_sources: [], project_budget_allocations: [], project_tracker_entries: [], project_allocations: [], project_charge_rates: [] };
result = await runApi({ input: large });
assert.equal(result.body.projects.length, 1002);
assert.deepEqual(result.body.projects.find((p) => p.id === manyProjects[0].id).activities.next.map((item) => item.id), [id(4001), id(4000)]);
assert(result.calls.filter((call) => call.table === "projects").length >= 2);
assert(result.calls.filter((call) => call.table === "project_activities").length >= 4);
result = await runApi({ input: large, errors: { project_activities: 1000 } });
assert(result.body.projects.every((p) => p.activities.available === false), "A failed later page must not look complete");
result = await runApi({ input: large, cap: 100, query: "?view=portfolio" });
assert.equal(result.body.projects.length, 1002, "A lower server page cap cannot silently omit projects");
assert.deepEqual(result.body.projects.find((p) => p.id === manyProjects[0].id).activities.next.map((item) => item.id), [id(4001), id(4000)], "A lower server page cap cannot silently truncate the work plan");
result = await runApi({ input: { ...tables, project_activities: [...rows, rows[0]] }, query: "?view=portfolio" });
assert.equal(result.body.projects[0].activities.available, false, "Duplicate paging keys cannot masquerade as a complete work plan");
assert.doesNotMatch(routeSource, /\.(?:update|insert|delete|rpc)\(/);

// Exercise the real portfolio work hook and work cells with deterministic hooks.
const require = createRequire(import.meta.url), swc = require("next/dist/build/swc");
const compiled = await swc.transform(componentSource, { filename: "ProjectTrackerMiniOverview.js", jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "classic", pragma: "createElement" } } }, module: { type: "es6" } });
const code = compiled.code.replace(/^import[^\n]*\n/gm, "").replace(/^export /gm, "") + "\nthis.getWork = usePortfolioWork; this.List = PortfolioActivityList;";
const settle = () => new Promise((resolve) => setImmediate(resolve));
function uiHarness(initial) {
  let props = initial, cursor = 0, effects = [], work; const slots = [], requests = [];
  const context = vm.createContext({ AbortController, Intl, Number, React: { Fragment: "fragment" },
    styles: new Proxy({}, { get: (_, name) => name }),
    createElement(type, attributes, ...children) { const props = { ...attributes, children }; return typeof type === "function" ? type(props) : { type, props }; },
    useState(initialValue) { const position = cursor++; if (!slots[position]) slots[position] = { value: typeof initialValue === "function" ? initialValue() : initialValue }; return [slots[position].value, (value) => { slots[position].value = typeof value === "function" ? value(slots[position].value) : value; }]; },
    useEffect(callback, deps) { const position = cursor++, previous = slots[position]; if (!previous || deps.some((value, i) => value !== previous.deps[i])) effects.push(() => { previous?.cleanup?.(); slots[position] = { deps, cleanup: callback() }; }); },
    fetch(url, init) { return new Promise((resolve, reject) => requests.push({ url, init, respond: (body, status = 200) => resolve(Response.json(body, { status })), fail: reject })); },
  });
  vm.runInContext(code, context);
  function render(next = props) { props = next; cursor = 0; work = context.getWork(props.session, props.enabled); const pending = effects; effects = []; pending.forEach((run) => run()); return work; }
  function text(kind = "current", id = P) {
    const project = work.projects.find((row) => row.id === id);
    const tree = context.List({ activities: project?.activities, kind, loading: work.loading, error: work.error });
    const visit = (node) => Array.isArray(node) ? node.map(visit).join(" ") : node && typeof node === "object" ? visit(node.props.children) : typeof node === "string" || typeof node === "number" ? String(node) : "";
    return visit(tree).replace(/\s+/g, " ");
  }
  render(); return { render, text, requests };
}
const props = { enabled: true, session: { access_token: "fixture-token" } };
let ui = uiHarness({ ...props, enabled: false }); assert.equal(ui.requests.length, 0);
ui = uiHarness({ ...props, session: null }); assert.equal(ui.requests.length, 0);
ui = uiHarness(props); assert.match(ui.text(), /Loading/);
assert.equal(ui.requests[0].url, "/api/admin/project-tracker-mini-overview?view=portfolio");
assert.equal(ui.requests[0].init.headers.Authorization, "Bearer fixture-token"); assert.equal(ui.requests[0].init.cache, "no-store");
const payload = (await runApi({ query: "?view=portfolio" })).body;
ui.requests[0].respond(payload); await settle(); ui.render();
assert.match(ui.text(), /Paused/); assert.match(ui.text(), /QA review/); assert.match(ui.text("next"), /Activity 29/); assert.match(ui.text("next"), /Activity 30/); assert(!ui.text("next").includes("Activity 35"));
assert(!/internal spend|hourly rate|staff_user_id|custom_data/i.test(ui.text()));
ui.render().reload(); ui.render(); assert.equal(ui.requests.length, 2); assert.equal(ui.requests[0].init.signal.aborted, true);
ui.requests[1].respond({ error: "Access denied" }, 403); await settle(); assert.match(ui.render().error, /Access denied/); assert.match(ui.text(), /Unavailable/);
ui = uiHarness(props); ui.requests[0].respond({ projects: [{ ...payload.projects[0], activities: { available: false, incomplete: false, current: [], next: [] } }] }); await settle(); ui.render(); assert.match(ui.text(), /Unavailable/);
ui = uiHarness(props); ui.requests[0].respond({ projects: [{ ...payload.projects[0], activities: { available: true, incomplete: false, current: [], next: [] } }] }); await settle(); ui.render(); assert.match(ui.text(), /No current activity/); assert.match(ui.text("next"), /No next activity/);
ui = uiHarness(props); ui.requests[0].respond({ projects: [{ ...payload.projects[0], activities: { available: true, incomplete: true, current: [], next: [] } }] }); await settle(); ui.render(); assert.match(ui.text(), /some statuses are unknown/); assert(!ui.text().includes("No current activity"));
ui = uiHarness(props); ui.requests[0].respond({ projects: [{ ...payload.projects[0], activities: { ...payload.projects[0].activities, incomplete: true } }] }); await settle(); ui.render(); assert.match(ui.text(), /list may be incomplete/);
ui = uiHarness(props); ui.render({ ...props, session: { access_token: "different-token" } }); assert.equal(ui.requests[0].init.signal.aborted, true); ui.requests[0].respond(payload); await settle(); assert.match(ui.render().projects.length.toString(), /^0$/);
ui.render({ ...props, enabled: false }); assert.equal(ui.requests[1].init.signal.aborted, true); ui.requests[1].respond(payload); await settle(); assert.equal(ui.render().projects.length, 0);
const trackerSource = await read("components/AdminProjectTracker.js");
const reportSource = await read("components/ProjectHealthReport.js");
assert.doesNotMatch(trackerSource, /Mini project overview|ProjectTrackerMiniOverview|mini-overview/);
assert.match(trackerSource, /<TrackerDetailTabs detailView=\{detailView\}/, "The real detail tabs remain");
assert.match(reportSource, /data-label="Current work"/); assert.match(reportSource, /data-label="Next two activities"/); assert.match(reportSource, /data-label="Quote spend"/);
assert(!componentSource.includes("localStorage"));
console.log("Portfolio work PASS: tracker detail navigation, existing portfolio work columns and spend, independent permissions, privacy/no writes, pagination, status/order, retry, unavailable and stale-auth states.");
