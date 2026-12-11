import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

// Real route, QA engine, directory and tracker helpers; no credentials, network,
// server, browser, mutations or fixtures persisted to disk.
const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const strip = source => source.replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
const chargeUrl = url(await read("lib/projectTrackerChargeRates.js"));
const charge = await import(chargeUrl);
const all = await import(url((await read("lib/projectTrackerAllTimesheetTotals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const tracker = await import(url((await read("lib/projectTrackerUnassignedActuals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(chargeUrl))));
const engine = await import(new URL("../lib/qa/engine.mjs", import.meta.url));
const configuration = await import(new URL("../lib/qa/configuration.mjs", import.meta.url));
const directoryContext = vm.createContext({ ...engine, ...configuration, Response, Date, structuredClone });
vm.runInContext(strip(await read("lib/qa/server.js")), directoryContext);
const helperSource = await read("lib/staffProjectOverviewServer.js");
const routeSource = await read("app/api/staff/project-overview/route.js");
const adminContext = vm.createContext({ ...charge, ...all, ...tracker, Date, Map, Set, Response, console, hoursPayload: () => ({}) });
vm.runInContext(strip(await read("app/api/admin/project-tracker/route.js")), adminContext);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = id(1), OTHER = id(2), ME = id(10), LEAD = id(11), SENIOR = id(12), MEMBER = id(13), PENDING = id(14), INACTIVE = id(15), REMOVED = id(16), EXTERNAL = id(17), DELETED = id(18), BANNED = id(19);
const NOW = "2026-12-10T00:00:00.000Z";
const person = (userId, extra = {}) => ({ id: userId, email: `${userId.slice(-3)}@ecologyconsulting.au`, user_metadata: { full_name: `Person ${userId.slice(-3)}` }, ...extra });
const users = [person(ME), person(LEAD), person(SENIOR), person(MEMBER), person(PENDING), person(INACTIVE, { user_metadata: { staff_directory_active: false } }), person(REMOVED), person(EXTERNAL, { email: "external@example.com" }), person(DELETED, { deleted_at: NOW }), person(BANNED, { banned_until: "2999-12-31T00:00:00Z" })];
const project = (projectId = P, extra = {}) => ({ id: projectId, name: projectId === P ? "Alpha project" : "Beta project", client_name: "Client company", description: "Project overview", start_date: "2026-01-01", end_date: "2026-12-31", status: "active", updated_at: NOW, deleted_at: null, project_lead_user_id: LEAD, overseeing_senior_ecologist_user_id: SENIOR, budget_dollars: 9000, budget_hours: 90, client_contact: "PRIVATE_CONTACT", sharepoint_link: "PRIVATE_EVIDENCE", ...extra });
const source = (n, extra = {}) => ({ id: id(n), project_id: P, source_type: "original", approval_status: "approved", approved_value: 1000, approved_hours: 10, source_name: "PRIVATE_SOURCE", ...extra });
const stamp = { charge_rate_stamped: true, charge_role: "Ecologist", charge_rate_snapshot: 180, internal_cost_stamped: true, internal_hourly_rate_snapshot: 70, notes: "PRIVATE_NOTES", personnel: "PRIVATE_PERSONNEL" };
const entry = (n, extra = {}) => ({ id: id(n), project_id: P, staff_user_id: ME, hours: 1, status: "active", budget_source_id: id(20), budget_allocation_id: id(30), custom_data: { ...stamp }, ...extra });
const activity = (n, extra = {}) => ({ id: id(n), project_id: P, title: `Activity ${n}`, task_category: "Fieldwork", staff_user_id: ME, status: "active", acceptance_status: "accepted", progress_percent: 20, start_date: "2026-12-01", due_date: "2026-12-20", is_active: true, detail: "PRIVATE_ACTIVITY_DETAIL", ...extra });
const assignment = (n, activityId, staff, extra = {}) => ({ id: id(n), activity_id: activityId, staff_user_id: staff, acceptance_status: "accepted", removed_at: null, role: "Field team", response_note: "PRIVATE_RESPONSE", ...extra });
const card = { project_id: P, senior_ecologist_rate: 350, ecologist_rate: 260, project_manager_rate: 220, confirmed_by: LEAD, confirmed_at: NOW };
function fixture() {
  return { projects: [project(), project(OTHER, { project_lead_user_id: null, overseeing_senior_ecologist_user_id: null })],
    project_allocations: [{ id: id(40), project_id: P, staff_user_id: MEMBER, role_on_project: "Ecologist", active: true, hourly_rate: 987654 }],
    project_activities: [], project_activity_assignees: [], project_schedule_items: [],
    project_budget_sources: [source(20), source(21, { source_type: "variation", approved_value: 200, approved_hours: 2 }), source(22, { approval_status: "closed", approved_value: 99999 }), source(23, { approval_status: "draft" }), source(24, { source_type: "internal_reallocation" })],
    project_tracker_entries: [entry(100), entry(101, { hours: 2, status: "completed", budget_source_id: id(22), budget_allocation_id: id(31) }), entry(102, { hours: 0.5, status: "qa_review", budget_source_id: null, budget_allocation_id: null, custom_data: { ...stamp, budget_assignment: "unassigned", import_file_name: "PRIVATE_IMPORT" } }), entry(103, { hours: 0.25, status: "not_commenced", budget_source_id: id(999), budget_allocation_id: id(998), custom_data: {} })],
    project_charge_rates: [card], project_qa_workspaces: [], portal_visibility_overrides: [] };
}
function likeRegex(pattern) {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === "\\" && i + 1 < pattern.length) source += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (c === "%") source += ".*";
    else if (c === "_") source += ".";
    else source += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, "i");
}
function database(input = fixture(), { failures = {}, directory = users, directoryError = null, repeat = {} } = {}) {
  const tables = structuredClone(input), calls = [], writes = [], authCalls = [];
  return { tables, calls, writes, authCalls, auth: { admin: { async listUsers({ page, perPage }) { authCalls.push({ page, perPage }); return directoryError ? { error: directoryError } : { data: { users: directory.slice((page - 1) * perPage, page * perPage) }, error: null }; } } }, from(table) {
    let columns = "*", options = {}, range = null, limit = null;
    const filters = [], orders = [];
    const q = {
      select(value, opts) { columns = value; options = opts || {}; return q; },
      eq(key, value) { filters.push(row => row[key] === value); return q; },
      is(key, value) { filters.push(row => (row[key] ?? null) === value); return q; },
      in(key, values) { filters.push(row => values.includes(row[key])); return q; },
      ilike(key, pattern) { calls.push({ type: "search", key, pattern }); filters.push(row => likeRegex(pattern).test(row[key] || "")); return q; },
      order(key, opts = {}) { orders.push([key, opts.ascending !== false]); return q; },
      limit(value) { limit = value; return q; },
      range(start, end) { range = [start, end]; return q; },
      insert() { writes.push(table); throw new Error("Writes forbidden"); }, update() { writes.push(table); throw new Error("Writes forbidden"); }, delete() { writes.push(table); throw new Error("Writes forbidden"); },
      then(resolve, reject) {
        calls.push({ table, columns, options, range, limit, orders });
        const failure = typeof failures[table] === "function" ? failures[table]({ range, columns, calls }) : failures[table];
        if (failure) return Promise.resolve(failure.nullData ? { data: null, error: null } : { data: null, error: failure }).then(resolve, reject);
        let rows = (tables[table] || []).filter(row => filters.every(filter => filter(row)));
        rows.sort((a, b) => { for (const [key, ascending] of orders) { const cmp = String(a[key] ?? "").localeCompare(String(b[key] ?? "")); if (cmp) return ascending ? cmp : -cmp; } return 0; });
        const count = options.count === "exact" ? rows.length : null;
        rows = range ? rows.slice(range[0], range[1] + 1) : rows;
        if (limit !== null) rows = rows.slice(0, limit);
        if (!range && limit === null) rows = rows.slice(0, 1000);
        if (repeat[table]) rows = repeat[table](rows, range);
        rows = rows.map(row => Object.fromEntries(columns.split(",").map(field => [field.trim(), structuredClone(row[field.trim()])])));
        return Promise.resolve({ data: rows, count, error: null }).then(resolve, reject);
      },
    }; return q;
  } };
}
let count = 0;
function check(name, work) { return Promise.resolve().then(work).then(() => { count += 1; console.log(`PASS ${count}: ${name}`); }); }
const fullVisibility = { "staff.projects": true, "staff.projects.activities": true, "staff.projects.tracker": true, "staff.qa": true };
async function get(db, query = "", opts = {}) {
  let sessionCalls = 0;
  const access = { user: person(ME), isAdmin: false, admin: db, ...opts.access };
  const ctx = vm.createContext({ ...engine, ...all, ...tracker, qaDirectory: directoryContext.qaDirectory, Response, Request, URL, Date, Map, Set, structuredClone,
    requireSession: async () => { sessionCalls += 1; if (opts.sessionError) throw new Error("PRIVATE_AUTH_FAILURE"); return opts.authError ? { error: Response.json({ error: "PRIVATE_AUTH_FAILURE" }, { status: 401 }) } : access; },
    visibilityForUser: async () => { if (opts.visibilityError) throw new Error("PRIVATE_VISIBILITY_FAILURE"); return { ...fullVisibility, ...opts.visibility }; },
  });
  vm.runInContext(`${strip(helperSource)}\n${strip(routeSource)}`, ctx);
  const headers = opts.unsigned ? {} : { authorization: "Bearer fixture-token" };
  const response = await ctx.GET(new Request(`https://fixture.test/api/staff/project-overview${query}`, { headers }));
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("Vary"), "Authorization");
  const body = await response.json();
  assert.equal(db.writes.length, 0);
  return { response, body, sessionCalls, ctx };
}
const detail = (db, opts) => get(db, `?projectId=${P}`, opts);
function parity(financials, data, rates = new Map([["Ecologist", 260]])) {
  const admin = adminContext.buildProjectTracker(data.projects[0], data.project_budget_sources, [], [], data.project_tracker_entries, 0, {}, new Map(), new Map(), true, new Map(), rates).financials;
  const expected = { budget: admin.overallBudget, actualSpend: admin.chargeOutSpend, remainingBudget: admin.remainingBudget, budgetHours: admin.budgetHours, usedHours: admin.usedHours, remainingHours: admin.remainingHours, budgetBasis: admin.budgetBasis };
  assert.deepEqual(financials, JSON.parse(JSON.stringify(expected)));
}

function approvedQAData(fieldPlan = false) {
  const data = fixture(), w = engine.createQAWorkspace(P); w.version = 2;
  w.governance.projectManagerId = LEAD; w.governance.seniorEcologistId = SENIOR;
  for (const task of Object.values(w.tasks)) task.status = "closed";
  for (const gate of Object.values(w.gates)) {
    const delegationId = `gate-${gate.id}`;
    w.delegations[delegationId] = { id: delegationId, projectId: P, delegateId: MEMBER, acceptedAt: NOW, revokedAt: null, effectiveFrom: "2026-01-01T00:00:00Z", expiresAt: "2999-12-31T00:00:00Z", scopes: [`gate:${gate.id}`] };
    Object.assign(gate, { status: "approved", ownerId: LEAD, reviewerId: SENIOR, approverId: MEMBER, approval: { version: gate.version, actorId: MEMBER, delegation: { id: delegationId }, declaration: "PRIVATE_DECLARATION" } });
  }
  if (fieldPlan) {
    const planId = "PRIVATE_PLAN", activityId = id(50);
    w.plans[planId] = { id: planId, status: "approved", version: 1, approval: { version: 1 }, requirementsVersion: 1, requirements: [{ userId: PENDING, activityId, readiness: { planVersion: 1, competenceExpiresAt: "2999-12-31T00:00:00Z", whs: true, access: true, equipment: true, emergency: true } }] };
    w.acknowledgements = [{ planId, planVersion: 1, userId: PENDING, activityId, requirementsVersion: 1 }];
    w.gates.G1.submission = { planId };
    data.project_activities = [activity(50, { staff_user_id: PENDING })];
    data.project_activity_assignees = [assignment(60, activityId, PENDING)];
  }
  data.project_qa_workspaces = [{ project_id: P, version: w.version, workspace: w }];
  return data;
}
const qaActor = projectMemberIds => ({ id: ME, isAdmin: false, projectMemberIds, activeUserIds: users.filter(user => user.user_metadata?.staff_directory_active !== false && !user.deleted_at && !user.banned_until && user.email.endsWith("@ecologyconsulting.au")).map(user => user.id) });
function assertGateProjection(qa, gateId, current) {
  assert.equal(qa.state, "configured");
  const gate = qa.gates.find(item => item.id === gateId);
  assert.deepEqual(gate, { id: gateId, label: engine.GATES.find(item => item.id === gateId).title, status: "approved", current });
  assert.ok(!JSON.stringify(qa).includes("PRIVATE"));
  for (const userId of [ME, LEAD, SENIOR, MEMBER, PENDING, INACTIVE, REMOVED]) assert.ok(!JSON.stringify(qa).includes(userId), "QA remains aggregate-only");
}

await check("early unsigned 401, bad session and safe infrastructure errors", async () => {
  for (const unsigned of [true, false]) { const db = database(); const result = await get(db, "", unsigned ? { unsigned, sessionError: true } : { authError: true }); assert.equal(result.response.status, 401); assert.equal(result.sessionCalls, unsigned ? 0 : 1); assert.equal(db.calls.length, 0); }
  const result = await get(database(), "", { sessionError: true }); assert.equal(result.response.status, 503); assert.ok(!JSON.stringify(result.body).includes("PRIVATE"));
});
await check("outside, inactive, deleted and banned actors are denied including administrators", async () => {
  for (const actor of [EXTERNAL, INACTIVE, DELETED, BANNED]) {
    const db = database(); const result = await get(db, "", { access: { user: users.find(user => user.id === actor), isAdmin: true } }); assert.equal(result.response.status, 403); assert.equal(db.calls.length, 0);
  }
  const absent = await get(database(fixture(), { directory: users.filter(user => user.id !== ME) })); assert.equal(absent.response.status, 403);
  const broken = await get(database(fixture(), { directoryError: { message: "PRIVATE_DIRECTORY" } })); assert.equal(broken.response.status, 503);
});
await check("resource denial and child-hidden projections do not read hidden sections", async () => {
  const deniedDb = database(); const denied = await get(deniedDb, "", { visibility: { "staff.projects": false } }); assert.equal(denied.response.status, 403); assert.equal(deniedDb.calls.length, 0);
  const db = database(); const result = await detail(db, { access: { isAdmin: true }, visibility: { "staff.projects.activities": false, "staff.projects.tracker": false, "staff.qa": false } });
  assert.equal(result.response.status, 200); assert.equal(result.body.canEdit, false); const p = result.body.project;
  assert.equal(p.financials, null); assert.equal(p.qa.state, "hidden"); assert.deepEqual(p.activities, []); assert.deepEqual(p.schedule, []);
  assert.deepEqual(p.availability, { team: "ready", activities: "hidden", schedule: "hidden", financials: "hidden" });
  for (const table of ["project_budget_sources", "project_tracker_entries", "project_charge_rates", "project_qa_workspaces", "project_schedule_items"]) assert.ok(!db.calls.some(call => call.table === table));
  assert.ok(db.calls.filter(call => call.table === "project_activities").every(call => !call.columns.includes("title")));
  assert.equal((await get(database(), "", { visibilityError: true })).response.status, 503);
});
await check("unassigned staff browse every active nondeleted project without gaining writes", async () => {
  const data = fixture(); data.projects.push(project(id(3), { status: "inactive" }), project(id(4), { deleted_at: NOW }));
  const before = structuredClone(data), db = database(data); const result = await get(db);
  assert.equal(result.response.status, 200); assert.equal(result.body.projects.length, 2); assert.equal(result.body.canEdit, false); assert.equal(result.body.projects[0].isTeamMember, false);
  assert.deepEqual(result.body.pagination, { offset: 0, limit: 25, total: 2, hasMore: false }); assert.deepEqual(db.tables, before);
  const d = await detail(db); assert.equal(d.body.project.isTeamMember, false); parity(d.body.project.financials, data);
  for (const projectId of [id(3), id(4), id(999)]) assert.equal((await get(db, `?projectId=${projectId}`)).response.status, 404);
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) assert.doesNotMatch(routeSource, new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b|export\\s+const\\s+${method}\\b`));
});
await check("strict bounded pagination, UUID and search validation with escaped literal ilike", async () => {
  for (const query of ["?offset=-1", "?offset=100001", "?offset=1.2", "?offset=1e2", "?offset=", "?limit=0", "?limit=26", "?limit=", "?limit=2&limit=3", "?projectId=bad", "?projectId=", "?search=a&search=b", `?search=${"x".repeat(121)}`, "?search=%00", "?search=*"]) assert.equal((await get(database(), query)).response.status, 400, query);
  const data = fixture(); data.projects = Array.from({ length: 30 }, (_, n) => project(id(1000 + n), { name: "Same name" }));
  const db = database(data); const result = await get(db, "?offset=5&limit=25"); assert.equal(result.response.status, 200); assert.equal(result.body.projects[0].id, id(1005)); assert.deepEqual(result.body.pagination, { offset: 5, limit: 25, total: 30, hasMore: false });
  assert.equal((await get(database(data), "?limit=25")).body.pagination.hasMore, true);
  const empty = await get(database(data), "?offset=50"); assert.equal(empty.body.projects.length, 0); assert.equal(empty.body.pagination.total, 30);
  data.projects = [project(P, { name: "100%_\\ literal,()" }), project(OTHER, { name: "100ab literal,()" })];
  const searchDb = database(data), search = "100%_\\ literal,()"; const found = await get(searchDb, `?search=${encodeURIComponent(search)}`); assert.equal(found.body.projects.length, 1); assert.equal(found.body.projects[0].id, P);
  assert.equal(searchDb.calls.find(call => call.type === "search").pattern, "%100\\%\\_\\\\ literal,()%");
  assert.equal((await get(database(data), "?search=missing")).body.pagination.total, 0);
});
await check("current internal team combines roles, accepted multiassignees, excludes pending/removed/inactive and time contributors", async () => {
  const data = fixture(); data.project_allocations.push({ id: id(41), project_id: P, staff_user_id: LEAD, role_on_project: "Lead ecologist", active: true }, { id: id(42), project_id: P, staff_user_id: ME, active: false }, { id: id(43), project_id: P, staff_user_id: INACTIVE, active: true });
  data.project_activities = [activity(50), activity(51), activity(52), activity(53, { is_active: false })];
  data.project_activity_assignees = [assignment(60, id(50), MEMBER), assignment(61, id(50), PENDING, { acceptance_status: "awaiting_response" }), assignment(62, id(50), INACTIVE), assignment(63, id(50), EXTERNAL), assignment(64, id(50), REMOVED, { removed_at: NOW }), assignment(65, id(51), ME, { acceptance_status: "declined" }), assignment(66, id(52), LEAD, { acceptance_status: "actioned", role: "Survey lead" }), assignment(67, id(53), ME)];
  data.project_schedule_items = [{ id: id(71), project_id: P, sort_order: 2, title: "Last", start_date: "2026-12-01", end_date: "2026-12-02", status: "active", progress_percent: 20, milestone: false, is_active: true, detail: "PRIVATE_SCHEDULE" }, { id: id(70), project_id: P, sort_order: 1, title: "First", start_date: null, end_date: null, status: "not_commenced", progress_percent: 0, milestone: true, is_active: true }, { id: id(72), project_id: P, sort_order: 0, title: "Inactive", is_active: false }];
  const result = await detail(database(data)); const p = result.body.project;
  assert.equal(p.teamCount, 3); assert.equal(p.isTeamMember, false); assert.deepEqual(new Set(p.team.map(person => person.id)), new Set([LEAD, SENIOR, MEMBER]));
  assert.deepEqual(p.team.find(person => person.id === LEAD).roles, ["Lead ecologist", "Project Manager", "Survey lead"]);
  assert.deepEqual(p.activities[0].assignees.map(person => person.id), [MEMBER, PENDING]); assert.equal(p.activities[0].assignees[1].acceptanceStatus, "awaiting_response"); assert.equal(p.activities[1].assignees.length, 0);
  assert.ok(p.activities.every(row => !row.canUpdate)); assert.equal(p.activities.length, 3); assert.deepEqual(p.schedule.map(row => row.id), [id(70), id(71)]);
  data.project_activity_assignees.push(assignment(68, id(50), ME));
  let own = (await detail(database(data))).body.project; assert.equal(own.isTeamMember, true); assert.equal(own.activities[0].canUpdate, true);
  own = (await detail(database(data), { access: { isAdmin: true, user: person(SENIOR) } })).body.project; assert.equal(own.isTeamMember, true); assert.ok(own.activities.every(row => !row.canUpdate), "Admin/allocation membership alone is not activity update authority");
});
await check("legacy scalar fallback only for absent/no-record joins, never revoked joins", async () => {
  const data = fixture(); data.project_activities = [activity(50)];
  for (const failure of [null, { code: "42P01", message: "missing table" }]) {
    const result = await detail(database(data, { failures: { project_activity_assignees: failure } })); assert.equal(result.body.project.isTeamMember, true); assert.equal(result.body.project.activities[0].canUpdate, true);
  }
  for (const extra of [{ acceptance_status: "removed" }, { acceptance_status: "declined" }, { removed_at: NOW }, { acceptance_status: "awaiting_response" }]) {
    data.project_activity_assignees = [assignment(60, id(50), ME, extra)]; const result = await detail(database(data)); assert.equal(result.body.project.isTeamMember, false); assert.equal(result.body.project.activities[0].canUpdate, false);
  }
  const broken = await detail(database(data, { failures: { project_activity_assignees: { code: "42501", message: "PRIVATE_ASSIGNMENT_FAILURE" } } })); assert.equal(broken.body.project.availability.team, "unavailable"); assert.equal(broken.body.project.teamCount, null); assert.equal(broken.body.project.availability.activities, "unavailable"); assert.deepEqual(broken.body.project.activities, []);
  data.project_activity_assignees = Array.from({ length: 201 }, (_, n) => assignment(1000 + n, id(50), MEMBER));
  const partial = await detail(database(data, { failures: { project_activity_assignees: ({ range }) => range[0] >= 200 ? { code: "42P01" } : null } }));
  assert.equal(partial.body.project.availability.activities, "unavailable"); assert.equal(partial.body.project.teamCount, null); assert.equal(partial.body.project.isTeamMember, false);
});
await check("approved/variation funding and all-status/unassigned/orphan/deduplicated spend match admin", async () => {
  const data = fixture(); data.project_tracker_entries.push(structuredClone(data.project_tracker_entries[0]));
  const result = await detail(database(data)); parity(result.body.project.financials, data); assert.equal(result.body.project.financials.budget, 1200); assert.equal(result.body.project.financials.usedHours, 3.75);
  const plain = await get(database(data), "", { access: { isAdmin: true } }); parity(plain.body.projects[0].financials, data); assert.equal(plain.body.canEdit, false);
});
await check("legacy/closed-only/null/zero/overspend budgets match admin without zero fallbacks", async () => {
  for (const scenario of ["legacy", "legacy_null", "closed", "null", "zero", "overspend", "variation_only"]) {
    const data = fixture();
    if (scenario.startsWith("legacy")) data.project_budget_sources = [];
    if (scenario === "legacy_null") { data.projects[0].budget_dollars = null; data.projects[0].budget_hours = null; }
    if (scenario === "closed") data.project_budget_sources = [source(22, { approval_status: "closed" })];
    if (scenario === "null") data.project_budget_sources = [source(20, { approved_value: null, approved_hours: null })];
    if (scenario === "zero") data.project_budget_sources = [source(20, { approved_value: 0, approved_hours: 0 })];
    if (scenario === "overspend") data.project_budget_sources = [source(20, { approved_value: 1, approved_hours: 1 })];
    if (scenario === "variation_only") data.project_budget_sources = [source(20, { approval_status: "closed" }), source(21, { source_type: "variation", approved_value: 200, approved_hours: 2 })];
    const f = (await detail(database(data))).body.project.financials; parity(f, data); if (["overspend", "closed", "zero"].includes(scenario)) assert.ok(f.remainingBudget < 0);
  }
});
await check("trusted/current/incomplete rates and invalid mileage coverage preserve null spend", async () => {
  for (const cards of [[], [{ ...card, confirmed_at: null }], [{ ...card, ecologist_rate: 0 }], [card, card]]) {
    const data = fixture(); data.project_charge_rates = cards; const f = (await detail(database(data))).body.project.financials; parity(f, data, new Map()); assert.equal(f.actualSpend, null); assert.equal(f.remainingBudget, null); assert.equal(f.usedHours, 3.75);
  }
  const data = fixture(); data.project_tracker_entries = [entry(100, { custom_data: { ...stamp, km: 2, mileage_charge_stamped: true, mileage_charge_rate_snapshot: -1 } })];
  assert.equal((await detail(database(data))).body.project.financials.actualSpend, null);
  data.project_tracker_entries = [entry(100, { custom_data: { ...stamp, charge_role: "Project Manager" } })]; assert.equal((await detail(database(data))).body.project.financials.actualSpend, null);
  data.project_tracker_entries = [entry(100, { hours: -1 })]; const invalid = (await detail(database(data))).body.project; assert.equal(invalid.financials, null); assert.equal(invalid.availability.financials, "unavailable");
  data.project_tracker_entries = [entry(100, { hours: 0, custom_data: {} })]; assert.equal((await detail(database(data))).body.project.financials.actualSpend, 0);
  data.project_tracker_entries = [entry(100)]; const stampedDb = database(data); assert.equal((await detail(stampedDb)).body.project.financials.actualSpend, 180); assert.ok(!stampedDb.calls.some(call => call.table === "project_charge_rates"));
  const missing = await detail(database(fixture(), { failures: { project_charge_rates: { code: "42P01" } } })); assert.equal(missing.body.project.financials.actualSpend, null);
});
await check("QA absent/configured/schema-missing/invalid states and aggregate-only privacy", async () => {
  let result = await detail(database()); assert.equal(result.body.project.qa.state, "not_configured"); assert.equal(result.body.project.qa.completionPercent, null); assert.deepEqual(result.body.project.qa.gates, []);
  result = await detail(database(fixture(), { failures: { project_qa_workspaces: { code: "42P01", message: "PRIVATE_SCHEMA" } } })); assert.equal(result.response.status, 200); assert.equal(result.body.project.qa.state, "unavailable");
  const data = fixture(), w = engine.createQAWorkspace(P); w.version = 2;
  w.tasks["00.01.01"].status = "closed"; w.tasks["00.01.02"].status = "na_approved"; w.tasks["00.01.03"].dueDate = "2000-01-01";
  w.tasks["00.04.03"].evidence = [{ title: "PRIVATE_EVIDENCE", url: "https://private.test/private" }]; w.tasks["00.04.03"].comments = [{ text: "PRIVATE_COMMENT" }];
  w.issues = { secret: { id: "PRIVATE_ISSUE", severity: "minor", title: "PRIVATE_REASON", verifiedAt: null }, verified: { verifiedAt: NOW } }; w.delegations = { private: { competenceEvidence: "PRIVATE_COMPETENCE" } };
  data.project_qa_workspaces = [{ project_id: P, version: 2, workspace: w }];
  result = await detail(database(data)); const qa = result.body.project.qa, expected = engine.summariseQA(w, NOW);
  assert.equal(qa.state, "configured"); for (const key of ["completionPercent", "acceptedTasks", "applicableTasks", "naApprovedTasks", "overdueTasks"]) assert.equal(qa[key], expected[key]); assert.equal(qa.openIssues, 1);
  assert.equal(qa.gates[0].label, engine.GATES[0].title); assert.equal(qa.gates[0].current, false); assert.equal(qa.stages[0].title, expected.stages[0].title);
  qa.gates.forEach(gate => assert.deepEqual(Object.keys(gate).sort(), ["current", "id", "label", "status"]));
  qa.stages.forEach(stage => { assert.deepEqual(Object.keys(stage).sort(), ["accepted", "applicable", "completionPercent", "id", "naApproved", "title", "total"]); assert.equal(stage.completionPercent, Math.round(stage.accepted / Math.max(1, stage.applicable) * 100)); });
  assert.ok(!JSON.stringify(result.body).includes("PRIVATE"));
  for (const invalidate of [row => { row.version = 3; }, row => { row.workspace.projectId = OTHER; }, row => { row.workspace.tasks = {}; }, row => { row.workspace.templateVersion = "old"; }]) {
    const invalid = structuredClone(data); invalidate(invalid.project_qa_workspaces[0]); assert.equal((await detail(database(invalid))).body.project.qa.state, "unavailable");
  }
});
await check("approved current-version G0 requires every owner/reviewer/approver to remain active on the current team", async () => {
  const positive = approvedQAData(), w = positive.project_qa_workspaces[0].workspace;
  assert.equal(directoryContext.qaSummary(w, { now: NOW, actor: qaActor([LEAD, SENIOR, MEMBER]) }).gates[0].ready, true);
  for (const opts of [{}, { access: { isAdmin: true } }, { visibility: { "staff.projects.activities": false } }]) {
    const result = await detail(database(positive), opts); assert.equal(result.body.project.isTeamMember, false); assertGateProjection(result.body.project.qa, "G0", true);
  }
  for (const role of ["ownerId", "reviewerId", "approverId"]) for (const state of ["removed", "inactive"]) {
    const data = approvedQAData(), workspace = data.project_qa_workspaces[0].workspace, staleId = state === "removed" ? REMOVED : INACTIVE;
    workspace.gates.G0[role] = staleId;
    if (role === "approverId") { workspace.gates.G0.approval.actorId = staleId; workspace.delegations["gate-G0"].delegateId = staleId; }
    data.project_allocations.push({ id: id(41), project_id: P, staff_user_id: staleId, active: state !== "removed" });
    assert.equal(engine.summariseQA(workspace, NOW).gates[0].ready, true, "Exact regression: context-free summary incorrectly reports ready");
    assert.deepEqual(engine.gateBlockers(workspace, "G0", NOW, null, qaActor([LEAD, SENIOR, MEMBER])), ["G0 current recorded approval authority and active independent signatories are required.", "All gate signatories must remain active project team members."]);
    for (const query of ["", `?projectId=${P}`]) {
      const db = database(data), result = await get(db, query), p = result.body.project || result.body.projects.find(item => item.id === P);
      assert.equal(result.response.status, 200); assertGateProjection(p.qa, "G0", false);
      assert.equal(db.calls.filter(call => call.table === "project_qa_workspaces").length, 1);
    }
    data.project_allocations.at(-1).active = true;
    const directory = users.map(user => user.id === staleId ? person(staleId) : user);
    assertGateProjection((await detail(database(data, { directory }))).body.project.qa, "G0", true);
  }
  const staleVersion = approvedQAData(); staleVersion.project_qa_workspaces[0].workspace.gates.G0.approval.version = 0;
  assertGateProjection((await detail(database(staleVersion))).body.project.qa, "G0", false);
  const duplicate = approvedQAData(); duplicate.project_qa_workspaces.push(structuredClone(duplicate.project_qa_workspaces[0]));
  assert.equal((await detail(database(duplicate))).body.project.qa.state, "unavailable");
});
await check("current field-plan participant membership controls approved G1 and downstream G2 currency", async () => {
  const positive = approvedQAData(true), members = [LEAD, SENIOR, MEMBER, PENDING];
  for (const gateId of ["G1", "G2"]) assert.deepEqual(engine.gateBlockers(positive.project_qa_workspaces[0].workspace, gateId, NOW, null, qaActor(members)), []);
  const control = await detail(database(positive));
  for (const gateId of ["G1", "G2"]) assertGateProjection(control.body.project.qa, gateId, true);
  for (const state of ["removed", "inactive"]) {
    const data = approvedQAData(true), workspace = data.project_qa_workspaces[0].workspace;
    if (state === "removed") data.project_activity_assignees[0].removed_at = NOW;
    const directory = state === "inactive" ? users.map(user => user.id === PENDING ? person(PENDING, { user_metadata: { staff_directory_active: false } }) : user) : users;
    const actor = qaActor([LEAD, SENIOR, MEMBER]);
    if (state === "inactive") actor.activeUserIds = actor.activeUserIds.filter(userId => userId !== PENDING);
    for (const gateId of ["G1", "G2"]) {
      assert.equal(engine.summariseQA(workspace, NOW).gates.find(gate => gate.id === gateId).ready, true);
      assert.deepEqual(engine.gateBlockers(workspace, gateId, NOW, null, actor), [`Current active project membership: ${PENDING}/${id(50)}`]);
    }
    for (const query of ["", `?projectId=${P}`]) {
      const result = await get(database(data, { directory }), query, { visibility: { "staff.projects.activities": false } }), p = result.body.project || result.body.projects.find(item => item.id === P);
      assertGateProjection(p.qa, "G0", true);
      for (const gateId of ["G1", "G2"]) assertGateProjection(p.qa, gateId, false);
    }
  }
});
await check("team read failures never claim current approval while preserving configured QA aggregates", async () => {
  const data = approvedQAData(true), expected = engine.summariseQA(data.project_qa_workspaces[0].workspace, NOW);
  for (const table of ["project_allocations", "project_activities", "project_activity_assignees"]) for (const query of ["", `?projectId=${P}`]) {
    const result = await get(database(data, { failures: { [table]: { code: "42501", message: "PRIVATE_TEAM_FAILURE" } } }), query), p = result.body.project || result.body.projects.find(item => item.id === P);
    assert.equal(result.response.status, 200); assert.equal(p.teamCount, null); assert.equal(p.qa.completionPercent, expected.completionPercent);
    assertGateProjection(p.qa, "G0", false); assertGateProjection(p.qa, "G1", false); assert.ok(p.qa.gates.every(gate => gate.current === false));
    assert.ok(!JSON.stringify(result.body).includes("PRIVATE"));
  }
});
await check("bounded paging beyond server caps, constant list finance queries and fail-closed later pages", async () => {
  const data = fixture(); data.projects = Array.from({ length: 25 }, (_, n) => project(id(n + 1)));
  data.project_tracker_entries = Array.from({ length: 2005 }, (_, n) => entry(2000 + n, { hours: 0.25 }));
  data.project_allocations = Array.from({ length: 205 }, (_, n) => ({ id: id(5000 + n), project_id: P, staff_user_id: MEMBER, role_on_project: "Ecologist", active: true }));
  const db = database(data), result = await get(db); assert.equal(result.response.status, 200); assert.equal(result.body.projects[0].financials.usedHours, 501.25);
  assert.equal(db.calls.filter(call => call.table === "project_tracker_entries").length, 3); assert.equal(db.calls.filter(call => call.table === "project_budget_sources").length, 1); assert.ok(db.calls.some(call => call.table === "project_allocations" && call.range[0] === 200));
  assert.ok(db.calls.filter(call => call.table).every(call => call.range || call.limit !== null));
  for (const table of ["project_tracker_entries", "project_budget_sources"]) {
    const broken = await detail(database(data, { failures: { [table]: ({ range }) => table === "project_budget_sources" || range[0] >= 1000 ? { code: "42501", message: "PRIVATE_PARTIAL_READ" } : null } })); assert.equal(broken.body.project.financials, null); assert.equal(broken.body.project.availability.financials, "unavailable"); assert.ok(!JSON.stringify(broken.body).includes("PRIVATE"));
  }
  const teamBroken = await detail(database(data, { failures: { project_allocations: ({ range }) => range[0] >= 200 ? { code: "42501" } : null } })); assert.equal(teamBroken.body.project.teamCount, null); assert.equal(teamBroken.body.project.availability.team, "unavailable");
  const projectsBroken = await get(database(data, { failures: { projects: { code: "42501", message: "PRIVATE_PROJECT_READ" } } })); assert.equal(projectsBroken.response.status, 503);
  const nullEntries = await detail(database(data, { failures: { project_tracker_entries: { nullData: true } } })); assert.equal(nullEntries.body.project.financials, null);
  const nullRates = await detail(database(fixture(), { failures: { project_charge_rates: { nullData: true } } })); assert.equal(nullRates.body.project.financials, null);
  const infinite = await detail(database(fixture(), { repeat: { project_tracker_entries: () => Array.from({ length: 1000 }, () => entry(100)) } })); assert.equal(infinite.body.project.financials, null);
});
await check("returned object allowlists and sensitive fields are never selected or serialized", async () => {
  const data = fixture(); data.project_activities = [activity(50)]; data.project_schedule_items = [{ id: id(70), project_id: P, sort_order: 1, title: "Milestone", is_active: true }];
  const db = database(data), result = await detail(db), p = result.body.project;
  const keys = (value, allowed) => assert.deepEqual(Object.keys(value).sort(), allowed.split(",").sort());
  keys(result.body, "project,visibility,canEdit,updatedAt"); keys(p, "id,name,clientName,description,startDate,endDate,status,updatedAt,isTeamMember,teamCount,financials,qa,team,activities,schedule,availability");
  keys(p.financials, "budget,actualSpend,remainingBudget,budgetHours,usedHours,remainingHours,budgetBasis"); keys(p.qa, "state,completionPercent,acceptedTasks,applicableTasks,naApprovedTasks,overdueTasks,openIssues,gates,stages");
  p.team.forEach(person => keys(person, "id,name,roles,isMe")); p.activities.forEach(row => { keys(row, "id,title,category,startDate,dueDate,status,progressPercent,assignees,isMine,locked,canViewOwnWork,canUpdate"); row.assignees.forEach(person => keys(person, "id,name,acceptanceStatus")); }); p.schedule.forEach(row => keys(row, "id,title,startDate,endDate,status,progressPercent,milestone"));
  const json = JSON.stringify(result.body); for (const word of ["PRIVATE", "custom_data", "charge_rate", "internalCost", "profit", "margin", "email", "user_metadata", "workspace", "delegation", "readiness", "987654"]) assert.ok(!json.includes(word), word);
  for (const call of db.calls.filter(call => call.table)) assert.doesNotMatch(call.columns, /client_contact|sharepoint|scope_of_works|internal_cost|profit|margin|default_hourly_rate|response_note/);
  const namesMissing = users.map(user => ({ ...user, user_metadata: { ...user.user_metadata, full_name: null } }));
  const neutral = await detail(database(data, { directory: namesMissing })); assert.ok(!JSON.stringify(neutral.body).includes("@")); assert.equal(neutral.body.project.team[0].name, "Staff member");
});
await check("real Supabase fluent builders work with collection validation and local mock fetch", async () => {
  const { createClient } = createRequire(import.meta.url)("@supabase/supabase-js"), data = fixture(), db = database(data);
  let fetches = 0;
  const client = createClient("https://fixture.invalid", "isolated-fixture-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async input => {
    fetches += 1; const parsed = new URL(String(input)), table = parsed.pathname.split("/").at(-1);
    assert.equal(parsed.hostname, "fixture.invalid"); assert.ok(parsed.pathname.startsWith("/rest/v1/"));
    const columns = parsed.searchParams.get("select").split(",");
    const rows = (data[table] || []).filter(row => table !== "projects" || row.id === P).map(row => Object.fromEntries(columns.map(key => [key, row[key]])));
    return new Response(JSON.stringify(rows), { status: 200, headers: { "Content-Type": "application/json" } });
  } } });
  const result = await detail(db, { access: { admin: { from: client.from.bind(client), auth: db.auth } } });
  assert.equal(result.response.status, 200); parity(result.body.project.financials, data); assert.ok(fetches > 0);
});
await check("directory is paginated and new files compile without a browser or build", async () => {
  const directory = Array.from({ length: 205 }, (_, n) => person(id(10000 + n))); directory.push(person(ME));
  const db = database(fixture(), { directory }); assert.equal((await get(db)).response.status, 200); assert.equal(db.authCalls.length, 2);
  const swc = createRequire(import.meta.url)("next/dist/build/swc");
  for (const [filename, source] of [["staffProjectOverviewServer.js", helperSource], ["route.js", routeSource]]) await swc.transform(source, { filename, jsc: { parser: { syntax: "ecmascript" }, target: "es2022" }, module: { type: "commonjs" } });
});
console.log(`PASS: ${count} isolated staff project overview backend groups; real-route auth, privacy allowlists, admin financial parity, bounded batched pages, QA aggregation and unavailable states. No live services, writes or browser tests.`);
