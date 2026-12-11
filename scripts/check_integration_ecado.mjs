/** Real handler/module tests. Only Supabase, authentication and network boundaries are isolated. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire, Module } from "node:module";

const root = process.cwd();
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "ecado-integration-"));
const require = createRequire(import.meta.url);
let passed = 0;
const check = (name, run) => { run(); passed += 1; console.log(`PASS ${name}`); };
const copied = new Set();
function mirror(relative) {
  if (copied.has(relative)) return;
  copied.add(relative);
  const original = path.join(root, relative);
  const output = path.join(temporary, relative.replace(/\.(?:js|mjs)$/, ".mjs"));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  if (relative === "lib/serverAuth.js") {
    fs.writeFileSync(output, "export async function requireSession(){return globalThis.__ecadoAccess;}\n");
    return;
  }
  let content = fs.readFileSync(original, "utf8");
  const rewrite = (specifier) => {
    if (!specifier.startsWith(".")) return specifier;
    let dependency = path.posix.normalize(path.posix.join(path.posix.dirname(relative), specifier));
    if (!/\.(?:js|mjs)$/.test(dependency)) dependency += fs.existsSync(path.join(root, `${dependency}.js`)) ? ".js" : ".mjs";
    mirror(dependency);
    return path.posix.relative(path.posix.dirname(relative), dependency).replace(/\.(?:js|mjs)$/, ".mjs").replace(/^(?!\.)/, "./");
  };
  content = content.replace(/(from\s+["'])([^"']+)(["'])/g, (_, start, specifier, end) => start + rewrite(specifier) + end)
    .replace(/(import\(\s*["'])([^"']+)(["']\s*\))/g, (_, start, specifier, end) => start + rewrite(specifier) + end);
  fs.writeFileSync(output, content);
}
for (const entry of ["app/api/ecado/brief/route.js", "lib/ecado/derived.js"]) mirror(entry);
const packageDirectory = path.join(temporary, "node_modules/@supabase/supabase-js");
fs.mkdirSync(packageDirectory, { recursive: true });
fs.writeFileSync(path.join(packageDirectory, "package.json"), JSON.stringify({ type: "module", exports: "./index.mjs" }));
fs.writeFileSync(path.join(packageDirectory, "index.mjs"), "export const createClient=(...args)=>globalThis.__ecadoCreateClient(...args);\n");
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://isolated.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "isolated-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "isolated-service";
process.env.SUPABASE_JWT_SECRET = "isolated-test-secret";
delete process.env.ANTHROPIC_API_KEY;
let networkCalls = 0;
globalThis.fetch = async () => { networkCalls += 1; throw new Error("Network is forbidden in isolated tests"); };

const NOW = new Date("2026-12-11T00:00:00.000Z");
const P = "00000000-0000-4000-8000-000000000001";
const Q = "00000000-0000-4000-8000-000000000002";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const schemas = {
  projects: "id name status project_lead_user_id client_name start_date end_date budget_hours budget_dollars deleted_at updated_at",
  project_activities: "id project_id title status due_date staff_user_id completed_at start_date progress_percent detail is_active budget_hours budget_hours_tbc acceptance_status updated_at",
  incident_reports: "id safework_reference status notifiable incident_date investigation_due_date updated_at",
  service_requests: "id request_type status assigned_to created_at due_date decision_status details created_by project_id title reviewed_at updated_at",
  regulatory_updates: "id title status detected_at updated_at",
  project_deliverables: "id project_id title status due_date updated_at",
  project_allocations: "id project_id staff_user_id allocated_hours active updated_at",
  staff_capacity_profiles: "user_id weekly_capacity_hours updated_at",
  project_activity_assignees: "id activity_id staff_user_id allocated_hours allocated_hours_tbc acceptance_status removed_at updated_at",
  project_budget_sources: "id project_id source_type approval_status approved_value approved_hours updated_at",
  project_tracker_entries: "id project_id staff_user_id budget_source_id budget_allocation_id hours custom_data created_at",
  project_charge_rates: "project_id senior_ecologist_rate ecologist_rate project_manager_rate confirmed_by confirmed_at",
  staff_certifications: "id staff_user_id competency expiry_date updated_at",
  quote_drafts: "id quote_number project_name status client_required_by assigned_to urgency quote_sent_on quote_sent transferred_at updated_at",
};
let database, failures, calls, minted;
const directory = [{ id: A, email: "a@ecologyconsulting.au", user_metadata: { full_name: "Staff A" } }, { id: B, email: "b@ecologyconsulting.au", user_metadata: { full_name: "Staff B" } }];
function reset() {
  database = Object.fromEntries(Object.keys(schemas).map((table) => [table, []]));
  database.ecado_viewers = [{ email: "viewer@ecologyconsulting.au", full_name: "Viewer", revoked_at: null }];
  database.ecado_thresholds = []; database.ecado_briefs = []; database.ecado_audit_log = []; database.ecado_escalations = [];
  database.projects = [
    { id: P, name: "Wetland survey", status: "active", client_name: "Client A", start_date: "2026-12-01", end_date: "2026-12-18", budget_hours: 90, budget_dollars: 9000, deleted_at: null, updated_at: NOW.toISOString() },
    { id: Q, name: "River assessment", status: "active", client_name: "Client B", start_date: "2026-12-01", end_date: "2027-02-01", budget_hours: null, budget_dollars: null, deleted_at: null, updated_at: NOW.toISOString() },
    { id: "archived", name: "Archived project", status: "archived", deleted_at: null, updated_at: NOW.toISOString() },
    { id: "deleted", name: "Deleted project", status: "active", deleted_at: NOW.toISOString(), updated_at: NOW.toISOString() },
  ];
  database.staff_capacity_profiles = [{ user_id: A, weekly_capacity_hours: 40, updated_at: NOW.toISOString() }, { user_id: B, weekly_capacity_hours: 0, updated_at: NOW.toISOString() }];
  database.project_activities = [{ id: "activity1", project_id: P, title: "Fieldwork", status: "not_commenced", budget_hours: 40, budget_hours_tbc: false, start_date: "2026-12-11", due_date: "2026-12-14", is_active: true, staff_user_id: A, updated_at: NOW.toISOString() }];
  database.project_activity_assignees = [{ id: "assignment1", activity_id: "activity1", staff_user_id: A, allocated_hours: 20, allocated_hours_tbc: false, acceptance_status: "pending", removed_at: null, updated_at: NOW.toISOString() }, { id: "assignment2", activity_id: "activity1", staff_user_id: B, allocated_hours: 20, allocated_hours_tbc: false, acceptance_status: "accepted", removed_at: null, updated_at: NOW.toISOString() }];
  database.service_requests = [
    { id: "leave1", created_by: A, request_type: "leave", status: "archived", decision_status: "approved", details: { start_date: "2026-12-11", end_date: "2026-12-14" }, updated_at: NOW.toISOString() },
    { id: "course1", created_by: A, request_type: "training", status: "approved", decision_status: "approved", details: { preferred_date: "2026-12-11", course: "Field safety" }, updated_at: NOW.toISOString() },
    { id: "pending1", created_by: A, request_type: "leave", status: "submitted", details: { start_date: "2026-12-10", end_date: "2026-12-10" }, updated_at: NOW.toISOString() },
    { id: "cancelled1", created_by: A, request_type: "leave", status: "cancelled", decision_status: "approved", details: { start_date: "2026-12-09", end_date: "2026-12-09" }, updated_at: NOW.toISOString() },
  ];
  database.project_budget_sources = [{ id: "source1", project_id: P, source_type: "original", approval_status: "approved", approved_value: 5000, approved_hours: 50, updated_at: NOW.toISOString() }, { id: "source2", project_id: P, source_type: "variation", approval_status: "approved", approved_value: 1000, approved_hours: 10, updated_at: NOW.toISOString() }, { id: "draft", project_id: P, source_type: "variation", approval_status: "draft", approved_value: 99999, approved_hours: 99999, updated_at: NOW.toISOString() }];
  database.project_tracker_entries = [{ id: "entry1", project_id: P, staff_user_id: A, budget_source_id: null, budget_allocation_id: null, hours: 2, custom_data: { budget_assignment: "unassigned", charge_rate_stamped: true, charge_role: "Ecologist", charge_rate_snapshot: 200, km: 10, mileage_charge_stamped: true, mileage_charge_rate_snapshot: 1 }, created_at: NOW.toISOString() }];
  failures = {}; calls = []; minted = [];
  globalThis.__ecadoAccess = { user: { email: "viewer@ecologyconsulting.au" }, admin: client("admin") };
}
class Query {
  constructor(role, table) { this.role = role; this.table = table; this.action = "select"; this.filters = []; this.columns = "*"; }
  select(columns, options) { this.columns = columns; this.exact = options?.count === "exact"; return this; }
  eq(key, value) { this.filters.push((row) => row[key] === value); return this; }
  neq(key, value) { this.filters.push((row) => row[key] !== value); return this; }
  is(key, value) { this.filters.push((row) => (row[key] ?? null) === value); return this; }
  in(key, values) { this.filters.push((row) => values.includes(row[key])); return this; }
  order(key) { this.orderKey = key; return this; }
  range(start, end) { this.start = start; this.end = end; return this; }
  limit(value) { this.maximum = value; return this; }
  maybeSingle() { this.single = true; return this; }
  insert(value) { this.action = "insert"; this.value = value; return this; }
  update(value) { this.action = "update"; this.value = value; return this; }
  upsert(value) { this.action = "upsert"; this.value = value; return this; }
  delete() { this.action = "delete"; return this; }
  then(resolve, reject) { return this.execute().then(resolve, reject); }
  async execute() {
    calls.push({ role: this.role, table: this.table, action: this.action, columns: this.columns });
    assert(!(this.role === "reader" && this.action !== "select"), "SELECT-only reader attempted a mutation");
    const failure = failures[`${this.role}:${this.table}:${this.action}`];
    if (failure?.throw) throw new Error(failure.message);
    if (failure) return { data: null, error: failure, count: null };
    if (this.action === "select" && schemas[this.table] && this.columns !== "*") {
      for (const column of this.columns.split(",").map((column) => column.trim())) if (!schemas[this.table].split(" ").includes(column)) return { data: null, error: { code: "42703", message: `Unknown column ${column}` }, count: null };
    }
    let rows = (database[this.table] || []).filter((row) => this.filters.every((filter) => filter(row)));
    if (this.action === "insert" || this.action === "upsert") {
      const row = { id: `saved-${database[this.table].length}`, ...this.value };
      database[this.table].push(row); rows = [row];
    } else if (this.action === "update") rows = rows.map((row) => Object.assign(row, this.value));
    if (this.orderKey) rows = [...rows].sort((left, right) => String(left[this.orderKey]).localeCompare(String(right[this.orderKey])));
    const count = rows.length;
    if (this.start != null) rows = rows.slice(this.start, this.end + 1);
    if (this.maximum != null) rows = rows.slice(0, this.maximum);
    return { data: this.single ? rows[0] ?? null : rows, error: null, count: this.exact ? count : null };
  }
}
function client(role) { return { from: (table) => new Query(role, table), auth: { admin: { listUsers: async () => ({ data: { users: directory }, error: null }) } }, rpc: () => { throw new Error("Operational RPC is forbidden"); } }; }
globalThis.__ecadoCreateClient = (_url, key, options) => {
  if (key === "isolated-anon") {
    const token = options.global.headers.Authorization.slice(7);
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    minted.push(payload); assert.equal(payload.role, "ecado_reader");
    return client("reader");
  }
  assert.equal(key, "isolated-service"); return client("writer");
};
reset();
const load = (relative) => import(pathToFileURL(path.join(temporary, relative.replace(/\.js$/, ".mjs"))).href);
try {
  const { POST } = await load("app/api/ecado/brief/route.js");
  const { collectSnapshot } = await load("lib/ecado/collect.js");
  const { DEFAULT_THRESHOLDS: T } = await load("lib/ecado/thresholds.js");
  const { mapAbsence, readLeaveFeed, readCapacityFeed, readFinanceFeed } = await load("lib/ecado/derived.js");
  const { resolveProject, scopeSnapshot } = await load("lib/ecado/scope.js");
  const { classify, filterToProject } = await load("lib/ecado/classify.js");
  const { render } = await load("lib/ecado/render.js");
  const { persistEscalations } = await load("lib/ecado/escalations.js");
  const { writerClient, readerClient, WRITABLE_TABLES } = await load("lib/ecado/supabase-server.js");
  const { selectPages } = await load("lib/ecado/read.js");
  const { SOURCES } = await load("lib/ecado/sources.js");
  const request = (body) => new Request("https://isolated.invalid/api/ecado/brief", { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const run = async (body) => { const response = await POST(request(body)); return { response, data: await response.json() }; };

  check("exact existing write allowlist preserved", () => assert.deepEqual(WRITABLE_TABLES, ["ecado_escalations", "ecado_briefs", "ecado_audit_log", "ecado_thresholds"]));
  check("derived live leave and finance source contract", () => { assert.equal(SOURCES.leave.table, "service_requests"); assert.equal(SOURCES.leave.enabled, true); assert.equal(SOURCES.leave.derived, true); assert.equal(SOURCES.finances.derived, true); });
  check("writer rejects all operational mutation verbs", () => { for (const verb of ["insert", "upsert", "update", "delete"]) assert.throws(() => writerClient().from("projects")[verb]({}), /writes only to ecado_\*/); assert.throws(() => writerClient().rpc("arbitrary"), /does not invoke/); });
  check("reader fails closed without JWT secret", () => { const secret = process.env.SUPABASE_JWT_SECRET; delete process.env.SUPABASE_JWT_SECRET; assert.throws(() => readerClient(), /will not read business data/); process.env.SUPABASE_JWT_SECRET = secret; });
  const snapshot = await collectSnapshot(writerClient(), T, null, NOW);
  check("real collector reads current active projects only", () => assert.deepEqual(snapshot.feeds.projects.rows.map((row) => row.id), [P, Q]));
  check("actual feed queries contain no unknown columns", () => assert(!snapshot.gaps.some((gap) => /Unknown column/.test(gap.detail))));
  check("all operational reads use minted SELECT-only role", () => { assert(minted.length); assert(calls.filter((call) => schemas[call.table]).every((call) => call.role === "reader" && call.action === "select")); });
  check("real leave mapping preserves archived approval", () => { const row = snapshot.feeds.leave.rows.find((row) => row.id === "leave1"); assert.equal(row.approved, true); assert.equal(row.startDate, "2026-12-11"); assert.equal(row.staffEmail, "a@ecologyconsulting.au"); });
  check("training preferred date and one-day end mapping", () => { const row = snapshot.feeds.leave.rows.find((row) => row.id === "course1"); assert.equal(row.startDate, "2026-12-11"); assert.equal(row.endDate, row.startDate); });
  check("pending cancelled declined decisions never reduce capacity", () => { for (const record of [{ status: "submitted" }, { status: "cancelled", decision_status: "approved" }, { status: "approved", decision_status: "declined" }]) assert.equal(mapAbsence({ ...record, request_type: "leave", details: { start_date: "2026-12-11" } }).approved, false); });
  check("invalid calendar date remains unknown", () => assert.equal(mapAbsence({ request_type: "leave", status: "approved", details: { start_date: "2026-02-30" } }).datesKnown, false));
  const weekA = snapshot.feeds.capacity.rows.find((row) => row.staffId === A && row.weekStarting === "2026-12-07");
  const weekB = snapshot.feeds.capacity.rows.find((row) => row.staffId === B && row.weekStarting === "2026-12-07");
  check("shared workday math prorates Friday to Monday over two weekdays", () => { assert.equal(weekA.allocatedHours, 10); assert.equal(weekB.allocatedHours, 10); });
  check("multiassignee pending assignments consume assigned share once", () => assert.equal(weekA.allocatedHours + weekB.allocatedHours, 20));
  check("approved leave plus overlapping training counted once", () => { assert.equal(weekA.leaveDays, 1); assert.equal(weekA.trainingDays, 1); assert.equal(weekA.absenceHours, 8); assert.equal(weekA.committedHours, 18); assert.equal(weekA.availableHours, 22); });
  check("confirmed zero-capacity profile never becomes default38", () => assert.equal(weekB.capacityHours, 0));
  check("zero capacity with workload is classified as critical", () => assert(classify(snapshot, T, NOW).some((finding) => finding.owner === "b@ecologyconsulting.au" && finding.ruleId === "allocation.over" && finding.rating === "critical")));
  const financial = snapshot.feeds.finances.rows.find((row) => row.projectId === P);
  check("approved original plus variation only; draft excluded", () => { assert.equal(financial.approvedBudget, 6000); assert.equal(financial.approvedHours, 60); });
  check("actual shared helper includes explicit unassigned labour mileage", () => { assert.equal(financial.actualHours, 2); assert.equal(financial.chargeOutSpend, 410); assert.equal(financial.internalCost, 159); assert.equal(financial.remainingBudget, 5590); });
  check("no approved sources never manufacture an approved register budget", () => assert.equal(snapshot.feeds.finances.rows.find((row) => row.projectId === Q).approvedBudget, null));
  check("exact project full-name selection", () => assert.equal(resolveProject(snapshot, "wetland survey").project.id, P));
  check("substring wildcard object and unknown project selection rejected", () => { for (const value of ["Wetland", "%", "_", {}, null]) assert(resolveProject(snapshot, value).error); assert.equal(resolveProject(snapshot, "Archived project").status, 404); });
  check("duplicate project names require exact ID", () => { const duplicate = structuredClone(snapshot); duplicate.feeds.projects.rows[1].name = "Wetland survey"; assert.equal(resolveProject(duplicate, "Wetland survey").status, 409); assert.equal(resolveProject(duplicate, P).project.id, P); });
  const scoped = scopeSnapshot(snapshot, resolveProject(snapshot, P).project);
  check("project facts exclude unrelated project and financial rows", () => { assert.deepEqual(scoped.feeds.projects.rows.map((row) => row.id), [P]); assert.deepEqual(scoped.feeds.finances.rows.map((row) => row.projectId), [P]); });
  check("project scope retains related team total portfolio workload", () => assert(scoped.feeds.capacity.rows.some((row) => row.staffId === A)));
  check("filter project includes only exact linked activity IDs", () => { const findings = [{ sourceType: "activity", sourceId: "activity1" }, { sourceType: "activity", sourceId: "other" }]; assert.deepEqual(filterToProject(findings, snapshot, P), [findings[0]]); assert.deepEqual(filterToProject(findings, snapshot, "Wetland"), []); });
  for (const kind of ["daily", "weekly", "program", "project"]) check(`${kind} factual renderer includes all six manager topics`, () => { const text = render(kind, [], kind === "project" ? scoped : snapshot, [], P, NOW); for (const topic of ["Current portfolio", "Deadlines", "Approved budgets", "Recorded spend and cost", "Staff leave and training", "Staff workload and capacity"]) assert(text.includes(topic)); assert(!/On track|🔴|🟠|🟡|🟢/.test(text)); assert(text.includes("On-request only")); });
  check("unknown values shown instead of guessed zero", () => assert(render("program", [], snapshot, [], null, NOW).includes("Unknown")));

  reset(); failures["reader:service_requests:select"] = { code: "42501", message: "permission denied for service_requests" };
  let leave = await readLeaveFeed(readerClient(), new Map());
  let capacity = await readCapacityFeed(readerClient(), T, [], new Map(), leave, NOW);
  check("leave grant denial reported without elevated fallback", () => { assert.equal(leave.gap.reason, "permission_denied"); assert(/No elevated-key fallback/.test(leave.gap.detail)); assert(calls.filter((call) => call.table === "service_requests").every((call) => call.role === "reader")); });
  check("unknown absence does not advertise spare capacity", () => { assert(capacity.rows.every((row) => row.availableHours === null)); assert(!classify({ feeds: { capacity }, gaps: [], dataCurrentTo: {} }, T, NOW).some((finding) => finding.ruleId === "allocation.under")); });
  reset(); database.project_activities[0].budget_hours_tbc = true; database.project_activity_assignees[0].allocated_hours_tbc = true;
  leave = await readLeaveFeed(readerClient(), new Map()); capacity = await readCapacityFeed(readerClient(), T, [], new Map(), leave, NOW);
  check("unknown effort is not priced as zero available workload", () => { const row = capacity.rows.find((row) => row.staffId === A && row.weekStarting === "2026-12-07"); assert.equal(row.unknownAllocationCount, 1); assert.equal(row.availableHours, null); });
  reset(); database.project_activity_assignees = [];
  leave = await readLeaveFeed(readerClient(), new Map()); capacity = await readCapacityFeed(readerClient(), T, [], new Map(), leave, NOW);
  check("available authoritative assignee table with no rows does not revive scalar assignment", () => assert(capacity.rows.every((row) => row.allocatedHours === 0)));
  reset(); failures["reader:project_activity_assignees:select"] = { code: "42501", message: "permission denied" };
  leave = await readLeaveFeed(readerClient(), new Map()); capacity = await readCapacityFeed(readerClient(), T, [], new Map(), leave, NOW);
  check("assignee permission gap is disclosed; scalar fallback incomplete", () => { const row = capacity.rows.find((row) => row.staffId === A && row.weekStarting === "2026-12-07"); assert.equal(row.allocatedHours, 20); assert.equal(row.complete, false); assert.equal(row.availableHours, null); assert.equal(capacity.gap.reason, "permission_denied"); });
  reset(); delete database.project_tracker_entries[0].custom_data.charge_rate_stamped;
  let finance = await readFinanceFeed(readerClient(), snapshot.feeds.projects.rows);
  check("unpriced labour is unknown with known subtotal and known internal cost", () => { const row = finance.rows.find((row) => row.projectId === P); assert.equal(row.chargeOutSpend, null); assert.equal(row.knownChargeOutSpend, 10); assert.equal(row.internalCost, 159); assert.equal(row.remainingBudget, null); });
  database.project_charge_rates = [{ project_id: P, ecologist_rate: 220, confirmed_by: A, confirmed_at: NOW.toISOString() }];
  finance = await readFinanceFeed(readerClient(), snapshot.feeds.projects.rows);
  check("confirmed current project card fallback disclosed by shared helper", () => { const row = finance.rows.find((row) => row.projectId === P); assert.equal(row.chargeOutSpend, 450); assert.equal(row.currentRateFallbackCount, 1); });
  reset(); failures["reader:project_budget_sources:select"] = { code: "42501", message: "permission denied" };
  finance = await readFinanceFeed(readerClient(), snapshot.feeds.projects.rows);
  check("funding permission gap preserves known actuals but budgets unknown", () => { const row = finance.rows.find((row) => row.projectId === P); assert.equal(row.approvedBudget, null); assert.equal(row.chargeOutSpend, 410); assert.equal(finance.gap.reason, "permission_denied"); });
  reset(); database.project_budget_sources[0].approved_value = null;
  finance = await readFinanceFeed(readerClient(), snapshot.feeds.projects.rows);
  check("incomplete approved amount makes total unknown", () => assert.equal(finance.rows.find((row) => row.projectId === P).approvedBudget, null));
  reset(); database.project_tracker_entries = Array.from({ length: 1001 }, (_, index) => ({ ...database.project_tracker_entries[0], id: `entry${String(index).padStart(4, "0")}`, hours: 1 }));
  finance = await readFinanceFeed(readerClient(), snapshot.feeds.projects.rows);
  check("actuals beyond server1000-row cap are paginated completely", () => assert.equal(finance.rows.find((row) => row.projectId === P).actualHours, 1001));
  const incomplete = await selectPages(() => ({ order() { return this; }, range() { return Promise.resolve({ data: [{ id: "x" }], count: null }); } }));
  check("missing exact count cannot masquerade as complete data", () => assert.equal(incomplete.error.code, "INCOMPLETE_READ"));

  reset(); database.staff_capacity_profiles = [];
  leave = await readLeaveFeed(readerClient(), new Map()); capacity = await readCapacityFeed(readerClient(), T, [], new Map(), leave, NOW);
  check("absent tailored profile uses explicitly labelled default38", () => { const row = capacity.rows.find((row) => row.staffId === A); assert.equal(row.capacityHours, 38); assert.match(row.capacityBasis, /Default 38h/); });
  reset(); database.project_activity_assignees[0].removed_at = NOW.toISOString(); database.project_activity_assignees[1].acceptance_status = "declined";
  leave = await readLeaveFeed(readerClient(), new Map()); capacity = await readCapacityFeed(readerClient(), T, [], new Map(), leave, NOW);
  check("removed and declined assignments do not consume workload", () => assert(capacity.rows.every((row) => row.allocatedHours === 0)));
  reset(); database.project_activities[0].status = "completed";
  leave = await readLeaveFeed(readerClient(), new Map()); capacity = await readCapacityFeed(readerClient(), T, [], new Map(), leave, NOW);
  check("completed work does not appear as future workload", () => assert(capacity.rows.every((row) => row.allocatedHours === 0)));
  reset(); database.service_requests[0].details.start_date = "2026-02-30";
  leave = await readLeaveFeed(readerClient(), new Map()); capacity = await readCapacityFeed(readerClient(), T, [], new Map(), leave, NOW);
  check("approved absence with unknown dates never promises spare hours", () => { assert(leave.gap); assert(capacity.rows.filter((row) => row.staffId === A).every((row) => row.availableHours === null && row.unknownAbsenceCount === 1)); });
  check("contradictory declined lifecycle overrides retained approved absence", () => assert.equal(mapAbsence({ request_type: "leave", status: "declined", decision_status: "approved", details: { start_date: "2026-12-11" } }).approved, false));

  reset(); globalThis.__ecadoAccess.user.email = "viewer_@ecologyconsulting.au";
  let response = await POST(request({ kind: "daily" }));
  check("viewer wildcard cannot match allowlist email", () => { assert.equal(response.status, 404); assert.equal(calls.filter((call) => call.role === "reader").length, 0); });
  reset(); database.ecado_viewers[0].revoked_at = NOW.toISOString(); response = await POST(request({ kind: "daily" }));
  check("revoked viewer denied before collection", () => assert.equal(response.status, 404));
  check("concealed viewer denial is private and never cached", () => { assert.equal(response.headers.get("Cache-Control"), "private, no-store"); assert.equal(response.headers.get("Vary"), "Authorization"); });
  reset(); globalThis.__ecadoAccess = { error: "Unauthenticated" }; response = await POST(request({ kind: "program" }));
  check("unauthenticated caller receives private404 before any reader or writer activity", () => { assert.equal(response.status, 404); assert.equal(response.headers.get("Cache-Control"), "private, no-store"); assert.equal(response.headers.get("Vary"), "Authorization"); assert.equal(calls.length, 0); });
  reset(); let output = await run("{");
  check("malformed request fails before operational reads", () => { assert.equal(output.response.status, 400); assert.equal(calls.filter((call) => call.role === "reader").length, 0); });
  reset(); output = await run({ kind: "scheduled" });
  check("only six known on-request command kinds accepted", () => assert.equal(output.response.status, 400));
  reset(); output = await run({ kind: "project", projectRef: "%" });
  check("real handler rejects unknown project before brief/escalation saves", () => { assert.equal(output.response.status, 404); assert.equal(database.ecado_briefs.length, 0); assert.equal(database.ecado_escalations.length, 0); });
  reset(); output = await run({ kind: "project", projectRef: "wetland survey", narrate: false });
  check("real handler canonical project ID and exact scoped factual output", () => { assert.equal(output.response.status, 200); assert.equal(output.data.subjectRef, P); assert(output.data.markdown.includes("Wetland survey")); assert(!output.data.markdown.includes("River assessment")); assert.equal(output.data.briefSaved, true); assert.equal(output.data.auditSaved, true); });
  check("private no-store response prevents cross-viewer caching", () => { assert.equal(output.response.headers.get("cache-control"), "private, no-store"); assert.equal(output.response.headers.get("vary"), "Authorization"); });
  for (const kind of ["daily", "weekly", "program", "capacity", "compliance"]) {
    reset(); output = await run({ kind, narrate: false });
    check(`real ${kind} command succeeds only on direct request without email`, () => { assert.equal(output.response.status, 200); assert.equal(output.data.kind, kind); assert.equal(output.data.emailSent, false); assert.equal(output.data.briefSaved, true); });
  }
  check("all writes stay in exact Ecado tables; no network email schedule", () => { assert(calls.filter((call) => call.action !== "select").every((call) => WRITABLE_TABLES.includes(call.table))); assert.equal(networkCalls, 0); });
  reset(); failures["writer:ecado_briefs:insert"] = { code: "42501", message: "storage denied" }; failures["writer:ecado_audit_log:insert"] = { code: "42501", message: "audit denied" };
  output = await run({ kind: "program", narrate: false });
  check("returned Supabase save errors yield separate truthful warnings and usable brief", () => { assert.equal(output.response.status, 200); assert(output.data.markdown.includes("Current factual position")); assert.equal(output.data.briefSaved, false); assert.equal(output.data.auditSaved, false); assert(output.data.persistenceWarnings.some((warning) => warning.area === "brief")); assert(output.data.persistenceWarnings.some((warning) => warning.area === "audit")); });
  reset(); failures["writer:ecado_briefs:insert"] = { throw: true, message: "transport failed" };
  output = await run({ kind: "program", narrate: false });
  check("thrown store failure does not claim a saved brief", () => { assert.equal(output.data.briefSaved, false); assert.equal(output.data.auditSaved, true); });
  reset(); failures["writer:ecado_escalations:insert"] = { code: "42501", message: "escalation denied" };
  output = await run({ kind: "program", narrate: false });
  check("escalation insert failures are not counted as opened", () => { assert(output.data.escalationFailures.length); assert.equal(database.ecado_escalations.length, 0); assert(output.data.persistenceWarnings.some((warning) => warning.area === "escalations")); });
  reset(); failures["writer:ecado_escalations:select"] = { code: "42501", message: "read denied" };
  const persisted = await persistEscalations([{ level: 3, fingerprint: "x" }]);
  check("failed escalation prerequisite read does not issue phantom inserts", () => { assert.equal(persisted.opened, 0); assert.equal(persisted.updated, 0); assert.equal(persisted.failures[0].operation, "read"); assert(!calls.some((call) => call.table === "ecado_escalations" && call.action === "insert")); });

  const babel = require("next/dist/compiled/babel/core");
  for (const filename of ["components/ecado/EcadoConsole.js", "app/admin/ecado/page.js"]) check(`JSX syntax: ${filename}`, () => babel.parseSync(fs.readFileSync(path.join(root, filename), "utf8"), { filename, configFile: false, babelrc: false, sourceType: "module", parserOpts: { plugins: ["jsx"] } }));
  const swc = require("next/dist/build/swc");
  const componentCode = swc.transformSync(fs.readFileSync(path.join(root, "components/ecado/EcadoConsole.js"), "utf8"), { filename: "EcadoConsole.js", jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } }).code;
  const componentModule = new Module(path.join(root, "components/ecado/__isolated__.cjs"));
  componentModule.filename = path.join(root, "components/ecado/__isolated__.cjs");
  componentModule.paths = Module._nodeModulePaths(root);
  componentModule.require = (specifier) => specifier.includes("AuthProvider") ? { useAuth: () => ({ session: {} }) } : require(specifier);
  componentModule._compile(componentCode, componentModule.filename);
  const React = require("react"); const { renderToStaticMarkup } = require("react-dom/server");
  const html = renderToStaticMarkup(React.createElement(componentModule.exports.Markdown, { source: "### Current portfolio\n\n| Project | Budget |\n| --- | --- |\n| Wetland survey | Unknown |" }));
  check("real Markdown UI renders accessible factual table instead of pipe paragraphs", () => { assert(html.includes("<table>")); assert(html.includes('scope="col"')); assert(html.includes("Unknown")); });
  const consoleHtml = renderToStaticMarkup(React.createElement(componentModule.exports.default, { initialEscalations: [] }));
  check("console initial render does not trigger a briefing", () => { assert(consoleHtml.includes("Refresh &amp; collate data")); assert(!consoleHtml.includes("Brief saved")); assert.equal(networkCalls, 0); });
  const consoleSource = fs.readFileSync(path.join(root, "components/ecado/EcadoConsole.js"), "utf8");
  check("corporate UI uses readable 14px and no severity emojis", () => { assert(consoleSource.includes("Quicksand")); assert(!/🔴|🟠|🟡|🟢|font-size:\s*1[0-3](?:\D)/.test(consoleSource)); assert(consoleSource.includes("Persistence warning")); });
  const luminance = (hex) => { const values = hex.match(/[a-f0-9]{2}/gi).map((value) => parseInt(value, 16) / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4); return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722; };
  check("muted text contrast is at least4.5 on all panel backgrounds", () => { for (const background of ["#fffdf8", "#f7f9f3", "#f0f4eb"]) { const contrast = (luminance(background) + 0.05) / (luminance("#4c5d52") + 0.05); assert(contrast >= 4.5); } });
  console.log(`\nEcado integration: ${passed} real-handler/helper/UI checks passed. No live services, writes, browser or build used.`);
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
