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
const helper = await import(url((await read("lib/projectTrackerMiniOverview.js"))
  .replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))
  .replace('"./projectTrackerUnassignedActuals"', JSON.stringify(unassignedUrl))));
const existingSource = await read("app/api/admin/project-tracker/route.js");
const routeSource = await read("app/api/admin/project-tracker-mini-overview/route.js");
const componentSource = await read("components/ProjectTrackerMiniOverview.js");
const css = await read("components/ProjectTrackerMiniOverview.module.css");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = id(1), S = id(2), A = id(3), STAFF = id(4), CLOSED = id(5), OLD = id(6);
const project = { id: P, name: "Fixture Project", client_name: "Fixture Client", default_hourly_rate: 120, status: "active", deleted_at: null };
const source = { id: S, project_id: P, source_type: "original", approval_status: "approved" };
const allocation = { id: A, project_id: P, budget_source_id: S, status: "active", charge_out_spend: 320, hours_consumed: 2 };
const historySource = { ...source, id: CLOSED, approval_status: "closed" };
const historyAllocation = { ...allocation, id: OLD, budget_source_id: CLOSED, charge_out_spend: 999 };
const entry = (n, overrides = {}) => ({ id: id(n), project_id: P, staff_user_id: STAFF, budget_source_id: S, budget_allocation_id: A, hours: 1, custom_data: { charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: 180 }, ...overrides });
const orphan = entry(10, { budget_source_id: null, budget_allocation_id: null, custom_data: { budget_assignment: "unassigned", charge_role: "Ecologist", charge_rate_stamped: true, charge_rate_snapshot: 180, km: 3, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 2 } });
const availability = { activities: true, sources: true, allocations: true, entries: true, staffAllocations: true };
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

// Compare against the existing tracker aggregator, not a second handwritten oracle.
const existing = vm.createContext({ ...charge, ...unassigned, Date });
vm.runInContext(existingSource.replace(/^import .*;\n/gm, "").replace(/^export /gm, ""), existing);
function checkSpend(sources, allocations, entries, rates = [], p = project) {
  const expected = existing.buildProjectTracker(p, sources, allocations, [], entries, 0, {}, new Map(), new Map(), true,
    new Map(rates.map((row) => [row.staff_user_id, row.hourly_rate]))).financials.chargeOutSpend;
  const actual = helper.overviewCurrentSpend(p, sources, allocations, entries, rates, availability);
  assert.equal(actual, expected, `Overview matches tracker financial basis: ${expected}`);
}
checkSpend([source, historySource], [allocation, historyAllocation], [entry(11), orphan]);
checkSpend([historySource], [historyAllocation], [orphan]);
checkSpend([{ ...source, source_type: "variation" }], [allocation], [orphan]);
checkSpend([], [], [entry(12), orphan], [{ id: id(60), project_id: P, staff_user_id: STAFF, hourly_rate: 150 }]);
checkSpend([], [], [entry(13, { custom_data: {} })], [{ id: id(60), project_id: P, staff_user_id: STAFF, hourly_rate: 150 }]);
checkSpend([], [], [], []);
assert.equal(helper.overviewCurrentSpend(project, [source], [allocation], [orphan], [], { ...availability, entries: false }), null);
assert.equal(helper.overviewCurrentSpend(project, [source], [{ ...allocation, charge_out_spend: null }], [], [], availability), null);
assert.equal(helper.overviewCurrentSpend(project, [source], [allocation], [{ ...orphan, custom_data: { budget_assignment: "unassigned" } }], [], availability), null);
assert.equal(helper.overviewCurrentSpend({ ...project, default_hourly_rate: null }, [], [], [entry(14, { custom_data: {} })], [], availability), null);
assert.equal(helper.overviewCurrentSpend(project, [], [], [entry(14)], [], { ...availability, staffAllocations: false }), 180);
assert.equal(helper.overviewCurrentSpend(project, [], [], [entry(14, { custom_data: {} })], [], { ...availability, staffAllocations: false }), null);
assert.equal(helper.overviewCurrentSpend(project, [source], [allocation], [], [], { ...availability, staffAllocations: false }), 320);
assert.equal(helper.overviewCurrentSpend(project, [source], [{ ...allocation, budget_source_id: id(999) }], [], [], availability), null);
assert.equal(helper.overviewCurrentSpend(project, [source], [{ ...allocation, status: "unknown" }], [], [], availability), null);
assert.equal(helper.overviewCurrentSpend(project, [], [], [], [], { ...availability, staffAllocations: false }), 0);

function mockAdmin(input, errors = {}) {
  const calls = [];
  return { calls, from(table) {
    let columns, range, order, filters = [];
    const q = {
      select(value) { columns = value; return q; },
      is(key, value) { filters.push((row) => (row[key] ?? null) === value); return q; },
      eq(key, value) { filters.push((row) => row[key] === value); return q; },
      in(key, values) { filters.push((row) => values.includes(row[key])); return q; },
      order(key) { order = key; return q; },
      range(first, last) { range = [first, last]; return q; },
      then(resolve, reject) {
        calls.push({ table, columns, range, order });
        if (errors[table] && (errors[table] === true || range[0] >= errors[table])) return Promise.resolve({ error: { message: "private fixture database failure" }, data: null }).then(resolve, reject);
        const found = (input[table] || []).filter((row) => filters.every((filter) => filter(row))).sort((a, b) => a.id.localeCompare(b.id)).slice(range[0], range[1] + 1);
        const data = found.map((row) => Object.fromEntries(columns.split(",").map((key) => key.trim()).map((key) => [key, row[key]])));
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return q;
  } };
}
const tables = { projects: [project, { ...project, id: id(99), name: "Archived", status: "archived" }, { ...project, id: id(100), name: "Deleted", deleted_at: "2026-01-01" }], project_activities: [...rows, activity(38, "active", 0), { ...activity(39, "active", 0), is_active: false }], project_budget_sources: [source, historySource], project_budget_allocations: [allocation, historyAllocation], project_tracker_entries: [entry(11), orphan], project_allocations: [{ id: id(60), project_id: P, staff_user_id: STAFF, hourly_rate: 150 }] };
async function runApi({ input = tables, errors = {}, admin = true, authError = false, denied = false } = {}) {
  const db = mockAdmin(input, errors); const checks = [];
  const context = vm.createContext({ Response, Headers, ...helper,
    requireSession: async () => { checks.push("session"); return authError ? { error: Response.json({ error: "Not authenticated" }, { status: 401, headers: { Vary: "Accept" } }) } : { isAdmin: admin, admin: db }; },
    requirePortalResource: async (_access, resource) => { checks.push(resource); return denied ? Response.json({ error: "Access denied" }, { status: 403 }) : null; },
    serverError: () => Response.json({ error: "Server failure" }, { status: 500 }),
  });
  vm.runInContext(routeSource.replace(/^import .*;\n/gm, "").replace(/^export /gm, ""), context);
  const response = await context.GET(new Request("https://fixture.test/overview", { headers: { Authorization: "Bearer fixture" } }));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(response.headers.get("vary"), /Authorization/i);
  return { status: response.status, body: await response.json(), calls: db.calls, checks };
}
for (const options of [{ admin: false }, { authError: true }, { denied: true }]) {
  const result = await runApi(options);
  assert.equal(result.status, options.authError ? 401 : 403);
  assert.equal(result.calls.length, 0, "No portfolio reads before authorization");
}
assert.deepEqual((await runApi({ admin: false })).checks, ["session"]);
assert.deepEqual((await runApi({ denied: true })).checks, ["session", "admin.projects.tracker"]);
let result = await runApi();
assert.equal(result.status, 200);
assert.equal(result.body.projects.length, 1);
assert.equal(result.body.projects[0].currentSpend, 506);
assert.equal(result.body.projects[0].activities.current.length, 5);
assert(!JSON.stringify(result.body).includes("charge_rate_snapshot"));
assert(!JSON.stringify(result.body).includes("hourly_rate"));
assert(!JSON.stringify(result.body).includes("internal"));
assert(!JSON.stringify(result.body).includes("custom_data"));
assert(result.calls.every((call) => call.columns !== "*" && call.order === "id" && call.range[1] - call.range[0] === 999));
for (const table of ["project_budget_sources", "project_budget_allocations", "project_tracker_entries"]) {
  result = await runApi({ errors: { [table]: true } });
  assert.equal(result.status, 200); assert.equal(result.body.projects[0].currentSpend, null);
}
result = await runApi({ errors: { project_activities: true } });
assert.equal(result.body.projects[0].activities.available, false);
assert.equal(result.body.projects[0].currentSpend, 506);
result = await runApi({ errors: { projects: true } }); assert.equal(result.status, 503); assert(!JSON.stringify(result.body).includes("private fixture"));
const manyEntries = Array.from({ length: 2005 }, (_, i) => ({ ...orphan, id: id(10000 + i), hours: 0.25, custom_data: { ...orphan.custom_data, km: 0 } }));
result = await runApi({ input: { ...tables, project_tracker_entries: manyEntries } });
assert.equal(result.body.projects[0].currentSpend, 320 + 2005 * 0.25 * 180);
assert.equal(result.calls.filter((call) => call.table === "project_tracker_entries").length, 3);
result = await runApi({ input: { ...tables, project_tracker_entries: manyEntries }, errors: { project_tracker_entries: 1000 } });
assert.equal(result.body.projects[0].currentSpend, null, "A failed later entry page must not produce a partial total");
// More than one page and more than one ID batch; preserve all active projects and activities.
const manyProjects = Array.from({ length: 1002 }, (_, i) => ({ ...project, id: id(1000 + i), name: `Project ${i}` }));
const manyActivities = Array.from({ length: 1002 }, (_, i) => ({ ...activity(3000 + i, "not_commenced", 1002 - i), project_id: manyProjects[0].id }));
const large = { projects: manyProjects, project_activities: manyActivities, project_budget_sources: [], project_budget_allocations: [], project_tracker_entries: [], project_allocations: [] };
result = await runApi({ input: large });
assert.equal(result.body.projects.length, 1002);
assert.deepEqual(result.body.projects.find((p) => p.id === manyProjects[0].id).activities.next.map((item) => item.id), [id(4001), id(4000)]);
assert(result.calls.filter((call) => call.table === "projects").length >= 2);
assert(result.calls.filter((call) => call.table === "project_activities").length >= 4);
result = await runApi({ input: large, errors: { project_activities: 1000 } });
assert(result.body.projects.every((p) => p.activities.available === false), "A failed later page must not look complete");
assert.doesNotMatch(routeSource, /\.update\(|\.insert\(|\.delete\(|\.rpc\(/);

// Test real JSX loading/error/content/privacy and stale-auth transitions.
const require = createRequire(import.meta.url), swc = require("next/dist/build/swc");
const compiled = await swc.transform(componentSource, { filename: "ProjectTrackerMiniOverview.js", jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "classic", pragma: "createElement" } } }, module: { type: "es6" } });
const code = compiled.code.replace(/^import[^\n]*\n/gm, "").replace("export default function", "function") + "\nthis.Component = ProjectTrackerMiniOverview;";
const settle = () => new Promise((resolve) => setImmediate(resolve));
function uiHarness(initial) {
  let props = initial, cursor = 0, effects = [], tree; const slots = [], requests = [];
  const context = vm.createContext({ AbortController, Intl, Number,
    styles: new Proxy({}, { get: (_, name) => name }),
    createElement(type, attributes, ...children) { const props = { ...attributes, children }; return typeof type === "function" ? type(props) : { type, props }; },
    useState(initialValue) { const position = cursor++; if (!slots[position]) slots[position] = { value: typeof initialValue === "function" ? initialValue() : initialValue }; return [slots[position].value, (value) => { slots[position].value = typeof value === "function" ? value(slots[position].value) : value; }]; },
    useEffect(callback, deps) { const position = cursor++, previous = slots[position]; if (!previous || deps.some((value, i) => value !== previous.deps[i])) effects.push(() => { previous?.cleanup?.(); slots[position] = { deps, cleanup: callback() }; }); },
    fetch(url, init) { return new Promise((resolve, reject) => requests.push({ url, init, respond: (body, status = 200) => resolve(Response.json(body, { status })), fail: reject })); },
  });
  vm.runInContext(code, context);
  function render(next = props) { props = next; cursor = 0; tree = context.Component(props); const pending = effects; effects = []; pending.forEach((run) => run()); return tree; }
  function nodes(type) { const found = []; const visit = (node) => { if (Array.isArray(node)) return node.forEach(visit); if (!node || typeof node !== "object") return; if (node.type === type) found.push(node); visit(node.props.children); }; visit(tree); return found; }
  function text() { const visit = (node) => Array.isArray(node) ? node.map(visit).join(" ") : node && typeof node === "object" ? visit(node.props.children) : typeof node === "string" || typeof node === "number" ? String(node) : ""; return visit(tree).replace(/\s+/g, " "); }
  render(); return { render, nodes, text, requests };
}
const props = { isAdmin: true, session: { access_token: "fixture-token" } };
let ui = uiHarness({ ...props, isAdmin: false }); assert.equal(ui.requests.length, 0); assert.match(ui.text(), /Administrator access/);
ui = uiHarness({ ...props, session: null }); assert.equal(ui.requests.length, 0); assert.match(ui.text(), /Sign in/);
ui = uiHarness(props); assert.match(ui.text(), /Loading/); assert.equal(ui.requests[0].init.headers.Authorization, "Bearer fixture-token"); assert.equal(ui.requests[0].init.cache, "no-store");
const payload = (await runApi()).body;
ui.requests[0].respond(payload); await settle(); ui.render();
assert.equal(ui.nodes("table").length, 1); assert.equal(ui.nodes("caption").length, 1); assert.equal(ui.nodes("th").filter((n) => n.props.scope === "col").length, 4);
assert.match(ui.text(), /Fixture Project/); assert.match(ui.text(), /\$506\.00/); assert.match(ui.text(), /Paused/); assert.match(ui.text(), /QA review/); assert(!/internal spend|hourly rate|\$75\.00/i.test(ui.text()));
ui.nodes("button")[0].props.onClick(); ui.render(); assert.equal(ui.requests.length, 2); assert.equal(ui.requests[0].init.signal.aborted, true);
ui.requests[1].respond({ error: "Access denied" }, 403); await settle(); ui.render(); assert.match(ui.text(), /Access denied/); assert.equal(ui.nodes("table").length, 0); assert.equal(ui.nodes("div").filter((n) => n.props.role === "alert").length, 1);
ui = uiHarness(props); ui.requests[0].respond({ projects: [{ ...payload.projects[0], currentSpend: null, activities: { available: false, incomplete: false, current: [], next: [] } }] }); await settle(); ui.render(); assert.match(ui.text(), /Unavailable/); assert(!ui.text().includes("$0.00"));
ui = uiHarness(props); ui.requests[0].respond({ projects: [] }); await settle(); ui.render(); assert.match(ui.text(), /No active projects/);
ui = uiHarness(props); ui.requests[0].respond({ projects: [{ ...payload.projects[0], currentSpend: 0, activities: { available: true, incomplete: false, current: [], next: [] } }] }); await settle(); ui.render(); assert.match(ui.text(), /No current activity/); assert.match(ui.text(), /No next activity/); assert.match(ui.text(), /\$0\.00/);
ui = uiHarness(props); ui.requests[0].respond({ projects: [{ ...payload.projects[0], activities: { available: true, incomplete: true, current: [], next: [] } }] }); await settle(); ui.render(); assert.match(ui.text(), /some statuses are unknown/); assert(!ui.text().includes("No current activity"));
ui = uiHarness(props); ui.requests[0].respond({ projects: [{ ...payload.projects[0], activities: { ...payload.projects[0].activities, incomplete: true } }] }); await settle(); ui.render(); assert.match(ui.text(), /list may be incomplete/);
let opened = null; ui = uiHarness({ ...props, onOpenProject: (value) => { opened = value; } }); ui.requests[0].respond(payload); await settle(); ui.render(); ui.nodes("button").find((n) => n.props.className === "projectLink").props.onClick(); assert.equal(opened, P);
ui = uiHarness(props); ui.render({ ...props, session: { access_token: "different-token" } }); assert.equal(ui.requests[0].init.signal.aborted, true); ui.requests[0].respond(payload); await settle(); ui.render(); assert.equal(ui.nodes("table").length, 0);
ui.render({ ...props, isAdmin: false }); assert.equal(ui.requests[1].init.signal.aborted, true); ui.requests[1].respond(payload); await settle(); ui.render(); assert.equal(ui.nodes("table").length, 0);
assert.match(css, /overflow-x:\s*auto/); assert.match(css, /focus-visible/); assert.match(css, /max-width:\s*640px/); assert(!componentSource.includes("localStorage"));
console.log("Mini overview PASS: existing-tracker spend parity, status/order and ambiguous-data cases; admin/resource denial, privacy, read-only endpoint, pagination and failures; actual JSX loading, empty/error, refresh, status, callback, zero/unavailable and stale-auth states.");
