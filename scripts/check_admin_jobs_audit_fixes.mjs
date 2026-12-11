import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import Module from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as monitoring from "../lib/monitoring.mjs";

// Offline only: route imports are replaced with synthetic clients. Any fetch
// fails immediately; no production environment, provider, job or SQL is used.
const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const paths = {
  healthJob: "app/api/jobs/system-health/route.js",
  healthAdmin: "app/api/admin/system-health/route.js",
  legisJob: "app/api/jobs/legis-brief/route.js",
  legisAdmin: "app/api/admin/legis/generate/route.js",
  regulatory: "app/api/regulatory-watch/route.js",
};
const sources = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await read(path)])));
let cases = 0;
let externalCalls = 0;
const noFetch = () => { externalCalls++; throw new Error("Network prohibited in admin-jobs audit checks."); };
const strip = (source) => source.replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
function load(source, exports, globals = {}) {
  const context = vm.createContext({ Response, Request, URL, Date, Intl, console, fetch: noFetch, process: { env: {} }, ...monitoring, ...globals });
  vm.runInContext(`${strip(source)}\nthis.testExports = { ${exports.join(", ")} };`, context);
  return context.testExports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const request = (path, method = "GET", body, auth) => new Request(`https://offline.example/${path}`, {
  method,
  headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(auth ? { authorization: auth } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const pass = (message) => console.log(`PASS ${message}`);
const serverError = () => Response.json({ error: "Synthetic server failure." }, { status: 500 });
const schema = await read("sql/2026-08-29-backup-monitoring.sql");
const allowedHealth = new Set(schema.match(/status in \(('healthy'[\s\S]*?)\)/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1)));
const eventsSchema = await read("sql/2026-08-27-portal-events.sql");
const allowedEvents = new Set(eventsSchema.match(/severity = any \(array\[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1)));

// AJ-HEALTH-STATUS: enforce the repository enum on the entire inserted batch.
function healthFixture(rpcResult, { rpcThrow = false, dependencyFailure = false, insertFailure = false } = {}) {
  const state = { clients: 0, rows: [], tables: [], rpcCalls: 0 };
  const admin = {
    from(table) {
      return {
        select() { return this; },
        async limit(limit) {
          assert.equal(limit, 1);
          state.tables.push(table);
          return { error: dependencyFailure && table === "projects" ? { code: "synthetic" } : null };
        },
        async insert(rows) {
          assert.equal(table, "system_health_runs");
          for (const row of rows) assert.ok(allowedHealth.has(row.status), `Unsupported SQL health status: ${row.status}`);
          state.rows = plain(rows);
          return { error: insertFailure ? { message: "Synthetic insert failure." } : null };
        },
      };
    },
    storage: { async listBuckets() { return { error: dependencyFailure ? { message: "Synthetic Storage failure." } : null }; } },
    async rpc(name, args) {
      assert.equal(name, "project_qa_notify_overdue");
      assert.ok(Number.isFinite(Date.parse(args.p_now)));
      state.rpcCalls++;
      if (rpcThrow) throw new Error("Synthetic RPC failure.");
      return rpcResult;
    },
  };
  const env = { CRON_SECRET: "offline-cron-only", NEXT_PUBLIC_SUPABASE_URL: "https://offline.example", SUPABASE_SERVICE_ROLE_KEY: "offline-service-only" };
  const api = load(sources.healthJob, ["GET"], { process: { env }, createClient() { state.clients++; return admin; } });
  return { ...api, state, env };
}
for (const code of ["42883", "PGRST202", "42P01", "PGRST205"]) {
  const f = healthFixture({ error: { code } });
  const response = await f.GET(request("api/jobs/system-health", "GET", null, "Bearer offline-cron-only"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(f.state.rows.length, 15);
  assert.equal(f.state.tables.length, 13);
  assert.deepEqual(f.state.rows, body.checks.map((check) => ({ ...check, checked_at: body.checked_at })));
  const reminder = f.state.rows.find((row) => row.service_key === "project-qa-reminders");
  assert.equal(reminder.status, "degraded");
  assert.equal(reminder.details.error_code, "QA_SCHEMA_REQUIRED");
  assert.equal(reminder.summary, "QA reminders await the reviewed database migration.");
  assert.equal(f.state.rows.filter((row) => row.status === "healthy").length, 14);
  cases++;
}
for (const options of [{}, { rpcThrow: true }, { dependencyFailure: true }]) {
  const f = healthFixture({ error: { code: "unexpected" } }, options);
  const response = await f.GET(request("api/jobs/system-health", "GET", null, "Bearer offline-cron-only"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(f.state.rows.length, 15);
  const reminder = f.state.rows.find((row) => row.service_key === "project-qa-reminders");
  assert.equal(reminder.status, "failed");
  assert.equal(reminder.details.error_code, "QA_REMINDER_DELIVERY_FAILED");
  cases++;
}
{
  const f = healthFixture({ data: 3, error: null });
  const body = await (await f.GET(request("api/jobs/system-health", "GET", null, "Bearer offline-cron-only"))).json();
  assert.equal(body.ok, true);
  assert.equal(f.state.rows.at(-1).details.delivered, 3);
  cases++;
}
{
  const f = healthFixture({ data: 0 });
  for (const auth of [undefined, "Bearer wrong", "Basic offline-cron-only"]) {
    assert.equal((await f.GET(request("api/jobs/system-health", "GET", null, auth))).status, 401);
    cases++;
  }
  f.env.CRON_SECRET = "";
  assert.equal((await f.GET(request("api/jobs/system-health", "GET", null, "Bearer offline-cron-only"))).status, 401);
  assert.equal(f.state.clients, 0);
  cases++;
}
pass("AJ-HEALTH-STATUS: all four missing-schema codes retain 15 SQL-valid rows; unexpected failures, success and cron denial stay distinct.");

// Use the existing visibility model, not a stub that merely returns 403.
const directory = load(await read("lib/staffDirectory.js"), ["normaliseStaffEmail"]);
const visibility = load(await read("lib/portalVisibility.js"), ["requirePortalResource"], directory);
function accessFixture({ primary = false, isAdmin = true, resource, hidden = false, queryError = false } = {}) {
  const state = { visibilityReads: 0, healthReads: 0 };
  const access = {
    isAdmin,
    user: { id: "offline-admin", email: primary ? "aaron.dooley@ecologyconsulting.au" : "offline-admin@ecologyconsulting.au" },
    admin: { from(table) {
      if (table === "portal_visibility_overrides") {
        state.visibilityReads++;
        return { select() { return this; }, eq() { return this; }, async in(_column, keys) {
          assert.ok(keys.includes(resource));
          return { data: hidden ? [{ resource_key: resource, is_visible: false }] : [], error: null };
        } };
      }
      assert.ok(["backup_runs", "system_health_runs"].includes(table));
      state.healthReads++;
      return { select(columns) { assert.ok(!columns.includes("*")); return this; }, eq() { return this; }, order() { return this; }, limit(n) {
        assert.equal(n, table === "backup_runs" ? 12 : 1); return this;
      }, async maybeSingle() { return { data: null, error: queryError ? { code: "synthetic" } : null }; },
      then(ok, bad) { return Promise.resolve({ data: [], error: queryError ? { code: "synthetic" } : null }).then(ok, bad); } };
    } },
  };
  return { access, state };
}
for (const primary of [false, true]) {
  const f = accessFixture({ primary, hidden: true, resource: "admin.portal_management" });
  const api = load(sources.healthAdmin, ["GET"], { requireSession: async () => f.access, ...visibility });
  const response = await api.GET(request("api/admin/system-health"));
  assert.equal(response.status, primary ? 200 : 403);
  assert.equal(f.state.healthReads, primary ? 1 + monitoring.EXPECTED_SERVICES.length * 2 : 0);
  assert.equal(f.state.visibilityReads, primary ? 0 : 1);
  if (primary) {
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.equal(response.headers.get("vary"), "Authorization");
    const body = await response.json();
    assert.equal(body.backup_coverage.database, false);
    assert.deepEqual(body.health_runs, []);
  }
  cases++;
}
{
  const f = accessFixture({ primary: true, queryError: true });
  const api = load(sources.healthAdmin, ["GET"], { requireSession: async () => f.access, ...visibility });
  const response = await api.GET(request("api/admin/system-health"));
  assert.equal(response.status, 500);
  assert.equal((await response.json()).code, "HEALTH_QUERY_FAILED");
  cases++;
}
for (const [source, method] of [[sources.healthAdmin, "GET"], [sources.legisAdmin, "POST"]]) {
  const unauthenticated = Response.json({ error: "No session." }, { status: 401 });
  const api = load(source, [method], { requireSession: async () => ({ error: unauthenticated }), runLegisBrief() { throw new Error("Must not run."); }, serverError,
    requirePortalResource() { throw new Error("Must not check visibility before authentication."); } });
  assert.equal(await api[method](request("api/admin/offline", method)), unauthenticated);
  const noAdmin = load(source, [method], { requireSession: async () => ({ isAdmin: false }), runLegisBrief() { throw new Error("Must not run."); }, serverError,
    requirePortalResource() { throw new Error("Must not check visibility before administrator check."); } });
  assert.equal((await noAdmin[method](request("api/admin/offline", method))).status, 403);
  cases += 2;
}

// AJ-LEGIS-WEEK and AJ-RESOURCE-GUARDS: execute both entry points against a
// ready synthetic brief. No model invocation or write is needed to verify keys.
function legisFixture(instant) {
  const state = { clients: 0, weeks: [] };
  class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [instant])); } static now() { return Date.parse(instant); } }
  const env = { CRON_SECRET: "offline-cron-only", NEXT_PUBLIC_SUPABASE_URL: "https://offline.example", SUPABASE_SERVICE_ROLE_KEY: "offline-service-only" };
  const job = load(sources.legisJob, ["GET", "runLegisBrief", "mondayOf"], { Date: FixedDate, process: { env }, createClient() {
    state.clients++;
    return { from(table) {
      if (table === "system_health_runs") return { async insert() { return { error: null }; } };
      assert.equal(table, "monday_briefs");
      return { select(columns) { assert.equal(columns, "id, status, developments, error_message"); return this; }, eq(column, value) {
        if (column === "week_of") state.weeks.push(value); else assert.equal(column, "id"); return this;
      }, update() { return this; }, then(ok, bad) { return Promise.resolve({ error: null }).then(ok, bad); }, async maybeSingle() { return { data: { id: "offline-ready-brief", status: "ready", developments: [] }, error: null }; } };
    } };
  } });
  return { ...job, state, env };
}
const instants = [
  ["2026-12-06T22:00:00Z", "2026-12-07"],
  ["2026-12-07T04:00:00Z", "2026-12-07"],
  ["2026-07-05T22:00:00Z", "2026-07-06"],
  ["2026-07-06T04:00:00Z", "2026-07-06"],
  ["2026-12-06T12:59:59Z", "2026-11-30"],
  ["2026-12-06T13:00:00Z", "2026-12-07"],
  ["2026-07-05T13:59:59Z", "2026-06-29"],
  ["2026-07-05T14:00:00Z", "2026-07-06"],
  ["2027-01-03T22:00:00Z", "2027-01-04"],
  ["2026-10-04T22:00:00Z", "2026-10-05"],
  ["2026-04-05T22:00:00Z", "2026-04-06"],
];
for (const [instant, week] of instants) {
  const f = legisFixture(instant);
  assert.equal(f.mondayOf(new Date(instant)), week);
  assert.equal((await f.GET(request("api/jobs/legis-brief", "GET", null, "Bearer offline-cron-only"))).status, 200);
  const primary = accessFixture({ primary: true, hidden: true, resource: "admin.regulatory_watch" });
  const manual = load(sources.legisAdmin, ["POST"], { requireSession: async () => primary.access, runLegisBrief: f.runLegisBrief, serverError, ...visibility });
  assert.equal((await manual.POST(request("api/admin/legis/generate", "POST"))).status, 200);
  assert.deepEqual(f.state.weeks, [week, week]);
  assert.equal(primary.state.visibilityReads, 0);
  cases++;
}
{
  const f = legisFixture(instants[0][0]);
  const hidden = accessFixture({ hidden: true, resource: "admin.regulatory_watch" });
  const api = load(sources.legisAdmin, ["POST"], { requireSession: async () => hidden.access, runLegisBrief: f.runLegisBrief, serverError, ...visibility });
  assert.equal((await api.POST(request("api/admin/legis/generate", "POST"))).status, 403);
  assert.equal(hidden.state.visibilityReads, 1);
  assert.equal(f.state.clients, 0);
  cases++;
  for (const auth of [undefined, "Bearer wrong", "Basic offline-cron-only"]) {
    assert.equal((await f.GET(request("api/jobs/legis-brief", "GET", null, auth))).status, 401);
    cases++;
  }
  f.env.CRON_SECRET = "";
  assert.equal((await f.GET(request("api/jobs/legis-brief", "GET", null, "Bearer offline-cron-only"))).status, 401);
  assert.equal(f.state.clients, 0);
  cases++;
}
const vercel = JSON.parse(await read("vercel.json"));
assert.equal(vercel.crons.find((job) => job.path === "/api/jobs/legis-brief").schedule, "0 22 * * 0");
pass("AJ-LEGIS-WEEK / AJ-RESOURCE-GUARDS: Sydney summer, winter, midnight, year and DST boundaries agree through cron/manual paths; real hidden-admin guards block reads and generation, primary access and cron denial remain intact.");

// AJ-EVENT-SEVERITY: exercise both emitters for every regulatory source value.
const auditHelpers = load(await read("lib/auditLog.js"), ["auditFeedback"]);
const expectedSeverity = { critical: "critical", action: "action_required", review: "review", information: "information" };
function regulatoryFixture(severity) {
  const state = { events: [], writes: [], recipients: 0 };
  let current = { id: "offline-update", title: "Synthetic official-source update", summary: "Synthetic summary", severity, status: "new" };
  const access = { isAdmin: true, user: { id: "offline-admin", email: "aaron.dooley@ecologyconsulting.au" }, admin: {
    auth: { admin: { async listUsers(options) {
      assert.equal(options.page, 1); assert.equal(options.perPage, 1000); state.recipients++;
      return { data: { users: [{ id: "offline-staff-1" }, { id: "offline-staff-2" }] }, error: null };
    } } },
    from(table) {
      if (table === "portal_events") return { async insert(rows) {
        const values = Array.isArray(rows) ? rows : [rows];
        for (const row of values) assert.ok(allowedEvents.has(row.severity), `Unsupported portal severity: ${row.severity}`);
        state.events.push(...plain(values)); return { error: null };
      } };
      assert.equal(table, "regulatory_updates");
      const query = { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: { ...current }, error: null }; },
        insert(values) { state.writes.push(plain(values)); current = { ...current, ...values }; return this; },
        update(values) { state.writes.push(plain(values)); current = { ...current, ...values }; return this; },
        async single() { return { data: { ...current }, error: null }; } };
      return query;
    },
  } };
  const api = load(sources.regulatory, ["POST", "PATCH", "portalEventSeverity"], { requireSession: async () => access, serverError,
    ...visibility, ...auditHelpers, recordAudit: async () => {}, compactAuditRecord: (row) => row });
  return { ...api, state };
}
for (const [sourceSeverity, portalSeverity] of Object.entries(expectedSeverity)) {
  const f = regulatoryFixture(sourceSeverity);
  assert.equal(f.portalEventSeverity(sourceSeverity), portalSeverity);
  const response = await f.POST(request("api/regulatory-watch", "POST", { action: "add_manual_update", title: "Synthetic official-source update", summary: "Synthetic summary", source_url: "https://offline.example/official", severity: sourceSeverity }));
  assert.equal(response.status, 201);
  assert.equal(f.state.events.length, 1);
  assert.equal(f.state.events[0].severity, portalSeverity);
  assert.equal(f.state.events[0].event_type, "regulatory_update");
  assert.equal(f.state.writes[0].severity, sourceSeverity, "Regulatory enum must not be changed.");
  const reviewed = await f.PATCH(request("api/regulatory-watch", "PATCH", { action: "review", id: "offline-update", status: "assessed", severity: sourceSeverity, notify_staff: true }));
  assert.equal(reviewed.status, 200);
  assert.equal(f.state.events.length, 3);
  for (const event of f.state.events.slice(1)) {
    assert.equal(event.severity, portalSeverity);
    assert.equal(event.event_type, "regulatory_update_assessed");
  }
  assert.ok((await reviewed.json()).update.staff_notified_at);
  cases++;
}
{
  const f = regulatoryFixture("critical");
  assert.equal((await f.PATCH(request("api/regulatory-watch", "PATCH", { action: "review", id: "offline-update", status: "reviewing", notify_staff: true }))).status, 400);
  assert.equal(f.state.events.length, 0);
  assert.equal(f.state.recipients, 0);
  assert.equal(f.portalEventSeverity("unrecognised"), "information");
  cases++;
}
pass("AJ-EVENT-SEVERITY: manual and assessed emitters preserve critical/review/information, map action to action_required and reject staff notification before assessment.");

// AJ-ARCHIVE-LIFETIME: pure display calculations; archives are never retrieved.
const { coverageStatus } = load(sources.healthAdmin, ["coverageStatus"]);
const now = Date.parse("2026-12-10T06:00:00Z");
const hour = 3600000;
const coverage = { database_roles: true, database_schema: true, database_data: true, storage_objects: true };
const archive = (age, retention_days = 1) => ({ status: "succeeded", started_at: new Date(now - age * hour).toISOString(), finished_at: new Date(now - age * hour).toISOString(), retention_days, coverage, archive_bytes: 1000, archive_sha256: "a".repeat(64) });
for (const [age, retention, expected] of [[23, 1, true], [24, 1, false], [25, 1, false], [29, 2, true], [31, 2, false]]) {
  const status = coverageStatus(archive(age, retention), now);
  assert.equal(status.database, expected);
  assert.equal(status.storage, expected);
  assert.equal(status.fresh, expected);
  assert.equal(status.stale, !expected);
  assert.equal(status.expired, age >= retention * 24);
  cases++;
}
for (const retention of [0, -1, 31, 1.5, "invalid"]) {
  assert.equal(coverageStatus(archive(1, retention), now).database, false);
  cases++;
}
assert.equal(coverageStatus({ ...archive(23), started_at: new Date(now - 25 * hour).toISOString() }, now).database, false, "Do not extend retention from the later completion report.");
assert.equal(coverageStatus({ ...archive(1), finished_at: null }, now).database, false);
assert.equal(coverageStatus({ ...archive(1), finished_at: "invalid" }, now).database, false);
assert.equal(coverageStatus({ ...archive(1), finished_at: new Date(now + hour).toISOString() }, now).database, false);
assert.equal(coverageStatus(null, now).database, false);
assert.equal(coverageStatus({ ...archive(1), retention_days: undefined }, now).database, false, "Incomplete legacy metadata is unverified.");
assert.equal(coverageStatus({ ...archive(25), retention_days: undefined }, now).database, false);
for (const status of ["running", "failed"]) assert.equal(coverageStatus({ ...archive(1), status }, now).database, false);
assert.equal(coverageStatus({ ...archive(80), status: "running", finished_at: null }, now).stale, true);
assert.equal(coverageStatus({ ...archive(1), status: "running", finished_at: null }, now).stale, false);
assert.equal(coverageStatus({ ...archive(1), coverage: { ...coverage, database_data: "true", storage_objects: false } }, now).database, false);
assert.equal(coverageStatus({ ...archive(1), coverage: { ...coverage, storage_objects: false } }, now).storage, false);
cases += 13;
pass("AJ-ARCHIVE-LIFETIME: one-day coverage expires at 24 hours; metadata-start expiry, daily grace, invalid/future/missing records, independent Storage scope and old running records are handled conservatively.");

// Compile and render the actual health panel offline with synthetic hook state.
const require = createRequire(import.meta.url);
const babel = require("next/dist/compiled/babel/core");
const React = require("react");
const render = require("react-dom/server").renderToStaticMarkup;
let panelData = null;
let stateIndex = 0;
const reactMock = { ...React, useEffect() {}, useCallback(fn) { return fn; }, useMemo(fn) { return fn(); }, useState(initial) {
  const index = stateIndex++;
  return [index === 0 ? panelData : index === 1 ? false : initial, () => {}];
} };
const filename = fileURLToPath(new URL("components/PortalSystemHealth.js", root));
const panelModule = new Module(filename);
panelModule.filename = filename;
panelModule.paths = Module._nodeModulePaths(fileURLToPath(root));
const nativeRequire = panelModule.require.bind(panelModule);
panelModule.require = (specifier) => {
  if (specifier === "react") return reactMock;
  if (specifier.endsWith("AuthProvider")) return { useAuth: () => ({ session: { access_token: "offline-session" } }) };
  if (specifier.startsWith("@babel/runtime/")) return nativeRequire(`next/dist/compiled/${specifier}`);
  return nativeRequire(specifier);
};
const panelSource = await read("components/PortalSystemHealth.js");
panelModule._compile(babel.transformSync(panelSource, { filename, presets: [["next/babel", { "preset-env": { modules: "commonjs" } }]], babelrc: false, configFile: false }).code, filename);
for (const age of [23, 25]) {
  const latest = archive(age);
  panelData = { latest_backup: latest, backup_coverage: plain(coverageStatus(latest, now)), backups: [], health_runs: [], recent_issues: [] };
  stateIndex = 0;
  const markup = render(React.createElement(panelModule.exports.default));
  if (age === 23) {
    assert.match(markup, /Roles, schema &amp; data/);
    assert.match(markup, /Independently archived/);
  } else {
    assert.match(markup, /Coverage expired/);
    assert.equal((markup.match(/Not currently verified/g) || []).length, 2);
    assert.doesNotMatch(markup, /Roles, schema &amp; data|Independently archived/);
  }
  assert.match(markup, /1-day retention/);
  cases++;
}
assert.doesNotMatch(panelSource, /retention_days \|\| 7/);
assert.equal(externalCalls, 0);
pass("Archive panel: actual JSX compiles and renders verified 23-hour versus unverified 25-hour coverage without a browser.");
console.log(`Admin-jobs audit fixes passed: ${cases} offline cases; process timezone ${Intl.DateTimeFormat().resolvedOptions().timeZone}; zero external calls. No migration, live write, schedule or backup configuration change.`);
