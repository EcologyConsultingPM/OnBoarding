import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";
import Module, { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as monitoring from "../lib/monitoring.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => fs.readFileSync(`${root}${path}`, "utf8");
let cases = 0;
let unexpectedNetwork = 0;
const pass = (label) => { cases++; console.log(`PASS ${label}`); };
const env = { CRON_SECRET: "offline-only", BACKUP_STATUS_TOKEN: "offline-only", NEXT_PUBLIC_SUPABASE_URL: "https://offline.example", SUPABASE_SERVICE_ROLE_KEY: "offline-only" };
const plain = (value) => JSON.parse(JSON.stringify(value));
function load(path, exports, globals = {}, extra = "") {
  const context = vm.createContext({ ...monitoring, Request, Response, URL, Buffer, Date, Intl, AbortSignal, crypto, createHash: crypto.createHash, process: { env }, console: { warn() {}, error() {}, log() {} }, fetch() { unexpectedNetwork++; throw Error("External network prohibited"); }, ...globals });
  vm.runInContext(read(path).replace(/^import .*;\n/gm, "").replace(/^export /gm, "") + `\n${extra}\nthis.api = { ${exports.join(",")} };`, context);
  return context.api;
}
const request = (path, method = "GET", body, auth = "Bearer offline-only") => new Request(`https://offline.example/${path}`, { method, headers: { authorization: auth, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
function query(resolve) {
  return { operation: "select", values: null, filters: {}, columns: null, max: null,
    select(columns) { this.columns = columns; return this; }, insert(values) { this.operation = "insert"; this.values = values; return this; }, update(values) { this.operation = "update"; this.values = values; return this; }, upsert(values) { this.operation = "upsert"; this.values = values; return this; }, eq(key, value) { this.filters[key] = value; return this; }, order() { return this; }, lt() { return this; }, limit(value) { this.max = value; return this; },
    single() { return Promise.resolve(resolve(this)); }, maybeSingle() { return Promise.resolve(resolve(this)); }, then(ok, bad) { return Promise.resolve(resolve(this)).then(ok, bad); },
  };
}
const now = Date.now();
const coverage = Object.fromEntries(monitoring.COVERAGE_KEYS.map((key) => [key, true]));
const validBackup = { run_id: "fixture", status: "succeeded", started_at: new Date(now - 3600000).toISOString(), finished_at: new Date(now - 1800000).toISOString(), archive_bytes: 1000, archive_sha256: "a".repeat(64), retention_days: 1, coverage };
let saved = [];
const reporter = load("app/api/cron/backup-status/route.js", ["POST"], { createClient: () => ({ from() { return { async upsert(record) { saved.push(plain(record)); return { error: null }; } }; } }) });
for (const mutate of [
  (run) => { delete run.archive_bytes; }, (run) => { run.archive_bytes = 0; }, (run) => { run.archive_bytes = -1; }, (run) => { run.archive_bytes = 1.2; }, (run) => { run.archive_bytes = "100"; },
  (run) => { delete run.archive_sha256; }, (run) => { run.archive_sha256 = "x".repeat(64); }, (run) => { run.archive_sha256 = "a".repeat(63); },
  (run) => { delete run.coverage; }, (run) => { delete run.coverage.storage_objects; }, (run) => { run.coverage.database_data = "true"; },
  (run) => { delete run.started_at; }, (run) => { delete run.finished_at; }, (run) => { run.started_at = "invalid"; }, (run) => { run.started_at = "2026-02-31T01:00:00Z"; }, (run) => { run.started_at = run.finished_at; run.finished_at = validBackup.started_at; },
  (run) => { run.finished_at = new Date(now + 3600000).toISOString(); }, (run) => { delete run.retention_days; }, (run) => { run.retention_days = 31; }, (run) => { run.retention_days = 1.5; },
]) {
  const run = plain(validBackup); mutate(run);
  const response = await reporter.POST(request("backup", "POST", run));
  assert.equal(response.status, 400); assert.equal((await response.json()).code, "BACKUP_METADATA_INVALID"); assert.equal(saved.length, 0);
  assert.equal(monitoring.backupCoverageStatus(run).database, false);
  cases++;
}
assert.equal((await reporter.POST(request("backup", "POST", validBackup))).status, 200);
assert.equal(saved.length, 1); assert.equal(monitoring.backupCoverageStatus(saved[0]).database, true);
for (const status of ["running", "failed"]) {
  await reporter.POST(request("backup", "POST", { ...validBackup, status }));
  assert.ok(Object.values(saved.at(-1).coverage).every((value) => value === false));
}
assert.equal((await reporter.POST(request("backup", "POST", validBackup, "Bearer wrong"))).status, 401);
assert.equal(monitoring.backupCoverageStatus({ ...validBackup, started_at: new Date(now - 25 * 3600000).toISOString(), finished_at: new Date(now - 24.5 * 3600000).toISOString() }).expired, true);
pass("MON-BACKUP-METADATA: 20 malformed successes rejected before persistence; complete workflow payload, false failure coverage, authorisation and expiry");

const users = { admin: { async listUsers() { return { data: { users: [{ id: "admin-1", email: "admin@example.test" }, { id: "staff-1", email: "staff@example.test" }] }, error: null }; } } };
const syntheticFetch = async () => new Response("new official content", { status: 200 });
function sourceFixture({ kind = "regulatory", failEvents = false, failBaseline = false, failResolution = false, missingRpc = false, directoryError = false, failFailureState = false, failStart = false } = {}) {
  const state = { source: { id: "source-1", source_key: "fixture", title: "Fixture", source_url: "https://offline.example/source", category: "whs", last_fingerprint: "old", failure_count: 0 }, watch: { id: "watch-1", scientific_name: "Fixture species", profile_url: "https://offline.example/profile", last_observed_checksum: "old" }, detection: null, pending: [], eventAttempts: 0, delivered: new Map(), health: [], alerts: [], failureWrites: 0 };
  const flags = { failEvents, failBaseline, failResolution, missingRpc, directoryError, failFailureState, failStart };
  const admin = { auth: users,
    from(table) { return query((q) => {
      if (table === "system_health_runs") { state.health.push(plain(q.values)); return { error: flags.failStart && q.values.details.phase === "running" ? { message: "synthetic start-log failure" } : null }; }
      if (table === "admin_emails") return { data: [{ email: "admin@example.test" }], error: flags.directoryError ? { message: "secret provider detail" } : null };
      if (table === "regulatory_sources" || table === "bionet_watchlists") {
        const current = table === "regulatory_sources" ? state.source : state.watch;
        if (q.operation === "select") return { data: q.filters.id ? { ...current } : [{ ...current }], error: null };
        if (flags.failBaseline && (q.values.last_fingerprint || q.values.last_observed_checksum)) return { error: { message: "synthetic baseline failure" } };
        if (!q.values.last_fingerprint && !q.values.last_observed_checksum) { state.failureWrites++; if (flags.failFailureState) return { error: { message: "synthetic failure-state failure" } }; }
        Object.assign(current, q.values); return { error: null };
      }
      if (table === "regulatory_updates" || table === "bionet_watch_events") {
        if (q.operation === "select") return { data: q.filters.status || q.filters.assessment_status ? [...state.pending, ...(state.detection ? [state.detection] : [])] : state.detection, error: null };
        if (state.detection) return { error: { code: "23505" } };
        state.detection = { id: "detection-1", ...plain(q.values) }; return { data: state.detection, error: null };
      }
      if (table === "regulatory_source_health_alerts") {
        if (q.operation === "select") return { data: state.alerts.find((alert) => alert.status === "open") || null, error: null };
        if (q.operation === "insert") { const alert = { id: `alert-${state.alerts.length}`, ...q.values }; state.alerts.push(alert); return { data: alert, error: null }; }
        if (q.values.status === "resolved" && flags.failResolution) return { error: { code: "23505" } };
        for (const alert of state.alerts.filter((row) => !q.filters.status || row.status === q.filters.status)) Object.assign(alert, q.values);
        return { error: null };
      }
      throw Error(`Unexpected table ${table}`);
    }); },
    async rpc(name, args) {
      if (flags.missingRpc) return { error: { code: "PGRST202" } };
      if (name === "monitoring_bionet_detection") { state.detection ||= { id: "detection-1", snapshot_hash: args.p_snapshot_hash }; return { data: state.detection.id }; }
      assert.equal(name, "monitoring_deliver_events");
      if (args.p_events[0]?.event_type !== "regulatory_source_health") state.eventAttempts++;
      if (flags.failEvents) return { error: { message: "synthetic event failure" } };
      let count = 0;
      for (const event of args.p_events) { assert.equal(event.recipient_id, "admin-1"); const key = `${event.source_table}:${event.source_id}:${event.event_type}:${event.recipient_id}`; if (!state.delivered.has(key)) { state.delivered.set(key, plain(event)); count++; } }
      return { data: count };
    },
  };
  const path = kind === "regulatory" ? "app/api/jobs/regulatory-watch/route.js" : "app/api/jobs/bionet-watch/route.js";
  const api = load(path, ["GET"], { createClient: () => admin, fetch: syntheticFetch });
  return { ...api, state, flags };
}
for (const kind of ["regulatory", "bionet"]) {
  const f = sourceFixture({ kind, failEvents: true });
  const first = await (await f.GET(request(kind))).json();
  assert.equal(first.ok, false); assert.equal((first.outcomes || first.results)[0].delivery_pending, true);
  assert.equal(kind === "regulatory" ? f.state.source.last_fingerprint : f.state.watch.last_observed_checksum, "old");
  f.flags.failEvents = false;
  const recovered = await (await f.GET(request(kind))).json();
  assert.equal(recovered.ok, true); await f.GET(request(kind));
  const type = kind === "regulatory" ? "regulatory_update" : "bionet_watch_change";
  assert.equal([...f.state.delivered.values()].filter((event) => event.event_type === type).length, 1);
  assert.equal(f.state.detection.id, "detection-1"); assert.equal(f.state.health.at(-1).status, "healthy");
  pass(`${kind}: failed event retains baseline and detection; repeat recovery produces one permitted inbox identity`);
  const pending = sourceFixture({ kind });
  pending.state.pending.push({ id: "earlier-detection", title: "Review required: Earlier snapshot", summary: "Earlier retained change" });
  assert.equal((await (await pending.GET(request(kind))).json()).ok, true);
  assert.equal([...pending.state.delivered.values()].filter((event) => event.event_type === type).length, 2);
  pass(`${kind}: older retained pending snapshot is reconciled before the newer baseline advances`);
  const b = sourceFixture({ kind, failBaseline: true });
  assert.equal((await (await b.GET(request(kind))).json()).ok, false);
  assert.equal((await (await b.GET(request(kind))).json()).ok, false);
  b.flags.failBaseline = false;
  assert.equal((await (await b.GET(request(kind))).json()).ok, true);
  assert.equal([...b.state.delivered.values()].filter((event) => event.event_type === type).length, 1);
  pass(`${kind}: baseline failures cannot claim success or duplicate detection/delivery`);
  const logging = sourceFixture({ kind, failStart: true });
  assert.equal((await (await logging.GET(request(kind))).json()).ok, false);
  assert.equal(logging.state.health.at(-1).status, "failed");
  assert.equal(logging.state.health.at(-1).details.error_code, "JOB_MONITORING_WRITE_FAILED");
  for (const auth of ["Bearer wrong", "Basic offline-only", ""]) {
    const denied = sourceFixture({ kind }); assert.equal((await denied.GET(request(kind, "GET", null, auth))).status, 401); assert.equal(denied.state.health.length, 0); cases++;
  }
  pass(`${kind}: monitoring-write failure cannot create green completion evidence; denied schedulers do not write`);
  for (const flags of [{ missingRpc: true }, { directoryError: true }, { failEvents: true, failFailureState: true }]) {
    const e = sourceFixture({ kind, ...flags }); const body = await (await e.GET(request(kind))).json();
    assert.equal(body.ok, false); assert.doesNotMatch(JSON.stringify(body), /secret provider detail/); cases++;
  }
}
{
  const f = sourceFixture({ failResolution: true });
  f.state.alerts.push({ id: "resolved-1", status: "resolved" }, { id: "open-2", status: "open" });
  const body = await (await f.GET(request("regulatory"))).json();
  assert.equal(body.ok, false); assert.equal(body.outcomes[0].error_code, "REG_ALERT_RESOLUTION_WRITE_FAILED"); assert.equal(f.state.alerts[1].status, "open");
  f.flags.failResolution = false; assert.equal((await (await f.GET(request("regulatory"))).json()).ok, true);
  assert.equal(f.state.alerts[1].status, "resolved"); pass("AJ-REG-RECOVERY: second-resolution errors stay visible and are retried");
}
for (const failedDestination of ["regulatory_updates", "compliance_register_items"]) {
  const state = { brief: null, generated: 0, receipts: new Set(), inserted: {}, health: [], fail: true };
  const admin = { from(table) { return query((q) => {
    if (table === "system_health_runs") { state.health.push(q.values); return { error: null }; }
    if (table === "projects") return { data: [] };
    assert.equal(table, "monday_briefs");
    if (q.operation === "select") return { data: q.filters.week_of ? state.brief : null, error: null };
    if (q.operation === "upsert") { state.brief = { id: "brief-1", ...q.values }; return { data: state.brief }; }
    Object.assign(state.brief, q.values); return { error: null };
  }); }, async rpc(name, args) {
    assert.equal(name, "monitoring_legis_destination");
    if (args.p_destination === failedDestination && state.fail) return { error: { message: "synthetic destination failure" } };
    let count = 0; for (const row of args.p_rows) { const key = `${args.p_destination}:${row.delivery_key}`; if (!state.receipts.has(key)) { state.receipts.add(key); state.inserted[args.p_destination] = (state.inserted[args.p_destination] || 0) + 1; count++; } }
    return { data: count };
  } };
  const api = load("app/api/jobs/legis-brief/route.js", ["runLegisBrief"], { createClient: () => admin, fakeGenerate: async () => { state.generated++; return { bottom_line: "Fixture", developments: [{ title: "Fixture change", llc_recommendation: "update_llc", sources: [] }] }; } }, "generateBrief = fakeGenerate;");
  const first = await api.runLegisBrief(); assert.equal(first.ok, false); assert.equal(state.brief.status, "ready"); assert.equal(first.delivery.find((delivery) => delivery.destination === failedDestination).ok, false);
  state.fail = false; const second = await api.runLegisBrief(); assert.equal(second.ok, true); await api.runLegisBrief();
  assert.equal(state.generated, 1); assert.equal(state.inserted.regulatory_updates, 1); assert.equal(state.inserted.compliance_register_items, 1); assert.equal(state.brief.error_message, null);
  pass(`AJ-LEGIS-BRIDGE: ${failedDestination} partial failure retains content and independently recovers without regeneration/duplication`);
}
const healthPath = "app/api/admin/system-health/route.js";
const knownNow = Date.parse("2026-12-11T03:00:00Z");
class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [knownNow])); } static now() { return knownNow; } }
async function healthProjection(rows) {
  const reads = [];
  const access = { isAdmin: true, admin: { from(table) { return query((q) => {
    assert.ok(!q.columns.includes("*")); reads.push({ table, limit: q.max });
    if (table === "backup_runs") return { data: [] };
    const selected = rows.filter((row) => row.service_key === q.filters.service_key && (!q.filters.status || row.status === q.filters.status)).sort((a, b) => b.checked_at.localeCompare(a.checked_at));
    return { data: selected[0] || null, error: null };
  }); } } };
  const api = load(healthPath, ["GET"], { Date: FixedDate, requireSession: async () => access, requirePortalResource: async () => null, projectServiceHealth: (service, latest, success) => monitoring.projectServiceHealth(service, latest, success, knownNow) });
  const response = await api.GET(request("health")); assert.equal(response.status, 200); assert.match(response.headers.get("cache-control"), /private, no-store/);
  assert.equal(reads.length, 1 + monitoring.EXPECTED_SERVICES.length * 2); assert.ok(reads.every((read) => read.limit === (read.table === "backup_runs" ? 12 : 1)));
  return response.json();
}
const recent = monitoring.EXPECTED_SERVICES.map((service, index) => ({ id: `health-${index}`, service_key: service.key, status: "healthy", summary: "Synthetic completed check", checked_at: new Date(knownNow - 3600000).toISOString(), details: { phase: "completed" } }));
const empty = await healthProjection([]); assert.ok(empty.services.every((service) => service.state === "never_run"));
const stale = await healthProjection(recent.map((row) => ({ ...row, checked_at: "2026-01-01T00:00:00Z" }))); assert.ok(stale.services.every((service) => service.state === "stale"));
const healthy = await healthProjection(recent); assert.equal(healthy.recent_issues.length, 0);
const mixed = await healthProjection([...recent, { ...recent[15], id: "failure", status: "failed", checked_at: new Date(knownNow).toISOString(), details: { delivery_pending: true, error_code: "MONITORING_EVENT_DELIVERY_FAILED" } }]);
assert.equal(mixed.services[15].state, "delivery_failed"); assert.equal(mixed.services[15].latest_success.id, recent[15].id);
assert.equal(monitoring.projectServiceHealth(monitoring.EXPECTED_SERVICES[0], { ...recent[0], status: "failed" }, recent[0], knownNow).state, "failed");
assert.equal(monitoring.projectServiceHealth(monitoring.EXPECTED_SERVICES[0], { ...recent[0], checked_at: new Date(knownNow + 1).toISOString() }, null, knownNow).state, "unverified");
const weekday = monitoring.EXPECTED_SERVICES.find((service) => service.key === "job:regulatory-watch");
assert.equal(monitoring.projectServiceHealth(weekday, { ...recent[0], checked_at: "2026-12-11T18:00:00Z" }, null, Date.parse("2026-12-14T12:00:00Z")).state, "healthy");
pass("AJ-MONITORING-FRESHNESS: real protected API uses latest/last-success per 18 expected services; never, stale, failure, future, mixed and weekend cadence");
const require = createRequire(import.meta.url);
const React = require("react"); const render = require("react-dom/server").renderToStaticMarkup; const babel = require("next/dist/compiled/babel/core");
let panelData; let stateIndex;
const reactMock = { ...React, useEffect() {}, useCallback(fn) { return fn; }, useMemo(fn) { return fn(); }, useState(initial) { const index = stateIndex++; return [index === 0 ? panelData : index === 1 ? false : initial, () => {}]; } };
const filename = `${root}components/PortalSystemHealth.js`; const panel = new Module(filename); panel.filename = filename; panel.paths = Module._nodeModulePaths(root); const nativeRequire = panel.require.bind(panel);
panel.require = (specifier) => specifier === "react" ? reactMock : specifier.endsWith("AuthProvider") ? { useAuth: () => ({ session: { access_token: "offline-only" } }) } : specifier.startsWith("@babel/runtime/") ? nativeRequire(`next/dist/compiled/${specifier}`) : nativeRequire(specifier);
panel._compile(babel.transformSync(read("components/PortalSystemHealth.js"), { filename, presets: [[require.resolve("next/babel"), { "preset-env": { modules: "commonjs" } }]], babelrc: false, configFile: false }).code, filename);
for (const data of [empty, stale, mixed, { health_runs: [], recent_issues: [] }]) {
  panelData = data; stateIndex = 0; const markup = render(React.createElement(panel.exports.default)); assert.doesNotMatch(markup, /pm-system__metric good|None currently detected/); cases++;
}
panelData = healthy; stateIndex = 0; assert.match(render(React.createElement(panel.exports.default)), /None currently detected/);
pass("Actual health JSX: absent/stale/mixed evidence cannot render green assurance; complete current services can");
const audit = load("lib/auditLog.js", ["recordAudit", "auditFeedback", "compactAuditRecord"]);
for (const failure of [true, false]) {
  const state = { audits: [], sources: [] };
  const admin = { from(table) { return query((q) => {
    if (table === "admin_audit_log") { if (failure) return { error: { message: "sensitive provider message" } }; state.audits.push(q.values); return { error: null }; }
    assert.equal(table, "regulatory_sources"); const source = { id: "source-1", ...q.values }; state.sources.push(source); return { data: source };
  }); } };
  const api = load("app/api/regulatory-watch/route.js", ["POST"], { ...audit, requireSession: async () => ({ admin, isAdmin: true, user: { id: "admin-1" } }), requirePortalResource: async () => null });
  const response = await api.POST(request("regulatory", "POST", { action: "add_source", title: "Fixture", source_url: "https://offline.example/source", category: "whs" }));
  const body = await response.json(); assert.equal(response.status, 201); assert.equal(state.sources.length, 1); assert.equal(body.audit.recorded, !failure);
  if (failure) { assert.equal(body.warning_code, "AUDIT_WRITE_FAILED"); assert.match(body.warning, /action was saved/); assert.doesNotMatch(JSON.stringify(body), /sensitive provider/); } else { assert.equal(state.audits.length, 1); assert.equal(state.audits[0].actor_id, "admin-1"); }
  cases++;
}
pass("MON-AUDIT-LOSS: actual mutation + helper return truthful saved-state warnings, attributable success and no sensitive provider errors");
{
  const admin = { from(table) { return query((q) => table === "admin_audit_log" ? { error: { message: "sensitive audit provider message" } } : { data: { id: "watch-1", ...q.values }, error: null }); } };
  const api = load("app/api/bionet-watchlists/route.js", ["POST"], { ...audit, requireSession: async () => ({ admin, isAdmin: true, user: { id: "admin-1" } }), requirePortalResource: async () => null });
  const response = await api.POST(request("bionet", "POST", { scientificName: "Fixture", profileUrl: "https://threatenedspecies.bionet.nsw.gov.au/profile" }));
  assert.equal(response.status, 201); const body = await response.json(); assert.ok(body.watchlist); assert.equal(body.warning_code, "AUDIT_WRITE_FAILED"); assert.doesNotMatch(JSON.stringify(body), /sensitive audit provider/);
  pass("Owned BioNet mutation exposes saved-state audit warning without provider details");
}
const workflow = read(".github/workflows/private-daily-database-backup.yml"); const runbook = read("docs/Private_Daily_Backup_Runbook.md");
assert.match(workflow, /python3 scripts\/backup_storage_objects\.py --directory backup --verify/); assert.match(workflow, /tar -czf .*storage_objects storage_manifest\.json/); assert.match(workflow, /finished_at\\":\\"\$finished_at/); assert.match(runbook, /Storage file contents/); assert.doesNotMatch(runbook, /does not back up Supabase Storage/); assert.match(runbook, /separately authorised/); assert.match(runbook, /zero retained archives/);
pass("MON-BACKUP-RUNBOOK: configured combined archive and manifest contract, no live repair or restore claim");
assert.equal(unexpectedNetwork, 0);
console.log(`Monitoring integration passed: ${cases} offline cases; real handlers/domain/component, isolated services, zero external calls. SQL activation and live acceptance remain unapplied/unverified.`);
