import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
// In-process WebAssembly PostgreSQL only: no URL, socket, credentials or live writes.
const db = new PGlite();
const sql = await readFile(new URL("../sql/2026-12-11-monitoring-delivery.sql", import.meta.url), "utf8");
let cases = 0;
const test = (label) => { cases++; console.log(`PASS ${label}`); };
const one = async (query, params = []) => (await db.query(query, params)).rows[0];
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table regulatory_sources (id uuid primary key, failure_count integer, last_error text, last_successful_check_at timestamptz);
    create table regulatory_updates (id uuid primary key default gen_random_uuid(), source_id uuid, title text not null, summary text, source_url text, fingerprint text, affected_domains text[], severity text, status text, unique(source_id,fingerprint));
    create table bionet_watchlists (id uuid primary key);
    create table bionet_watch_events (id uuid primary key default gen_random_uuid(), watchlist_id uuid, source_url text, snapshot_hash text, change_summary text, assessment_status text);
    create table monday_briefs (id uuid primary key);
    create table compliance_register_items (id uuid primary key default gen_random_uuid(), monday_brief_id uuid, development_title text, severity text, jurisdiction text, effective_date date, legal_status text, affected_templates_procedures text, action_required text, source_url text);
    create table portal_events (id uuid primary key default gen_random_uuid(), recipient_id uuid not null, event_type text not null, severity text, title text not null, body text, href text, source_table text, source_id uuid);
  `);
  // Execute the actual reviewed alert schema first: it contains the defective all-status constraint.
  await db.exec(await readFile(new URL("../sql/2026-09-02-regulatory-source-health.sql", import.meta.url), "utf8"));
  await db.exec(sql);
  await db.exec(sql);
  assert.match(sql, /PREPARED \/ NOT APPLIED/);
  test("Actual prepared migration executes twice against synthetic in-memory PostgreSQL; no activation");
  await db.query("insert into regulatory_sources(id) values ($1)", [id(1)]);
  for (let cycle = 0; cycle < 2; cycle++) {
    await db.query("insert into regulatory_source_health_alerts(source_id,status) values($1,'open')", [id(1)]);
    await db.query("update regulatory_source_health_alerts set status='resolved', resolved_at=now() where source_id=$1 and status='open'", [id(1)]);
  }
  assert.equal((await one("select count(*)::int as n from regulatory_source_health_alerts where status='resolved' limit 1")).n, 2);
  await db.query("insert into regulatory_source_health_alerts(source_id,status) values($1,'open')", [id(1)]);
  await assert.rejects(db.query("insert into regulatory_source_health_alerts(source_id,status) values($1,'open')", [id(1)]), (error) => error.code === "23505");
  test("Partial unique OPEN index rejects a second open alert and preserves two recovery histories");
  const event = { recipient_id: id(2), event_type: "regulatory_update", source_table: "regulatory_updates", source_id: id(3), title: "Fixture", body: "Human review", severity: "review", href: "/?portal=admin" };
  const deliver = (events = [event]) => db.query("select monitoring_deliver_events($1::jsonb) as delivered", [JSON.stringify(events)]);
  await db.exec("create function reject_event() returns trigger language plpgsql as $$ begin raise exception 'fixture event failure'; end $$; create trigger reject_event before insert on portal_events for each row execute function reject_event();");
  await assert.rejects(deliver(), /fixture event failure/);
  assert.equal((await one("select count(*)::int as n from monitoring_delivery_receipts limit 1")).n, 0);
  await db.exec("drop trigger reject_event on portal_events;");
  await Promise.all(Array.from({ length: 5 }, () => deliver()));
  assert.equal((await one("select count(*)::int as n from portal_events limit 1")).n, 1);
  assert.equal((await one("select count(*)::int as n from monitoring_delivery_receipts limit 1")).n, 1);
  await deliver([event, { ...event, recipient_id: id(4) }]);
  assert.equal((await one("select count(*)::int as n from portal_events limit 1")).n, 2);
  test("Real event RPC rolls back failed persistence; overlapping retries retain one event per recipient identity");
  const legacy = { ...event, source_id: id(5) };
  await db.query("insert into portal_events(recipient_id,event_type,source_table,source_id,title) values($1,$2,$3,$4,$5)", [legacy.recipient_id, legacy.event_type, legacy.source_table, legacy.source_id, legacy.title]);
  await deliver([legacy]);
  assert.equal((await one("select count(*)::int as n from portal_events where source_id=$1 limit 1", [id(5)])).n, 1);
  // Duplicate legacy evidence is refused, never deleted or silently rewritten.
  await db.query("insert into portal_events(recipient_id,event_type,source_table,source_id,title) values($1,$2,$3,$4,$5)", [id(2), "regulatory_update", "regulatory_updates", id(6), "legacy"]);
  await db.query("insert into portal_events(recipient_id,event_type,source_table,source_id,title) values($1,$2,$3,$4,$5)", [id(2), "regulatory_update", "regulatory_updates", id(6), "legacy"]);
  await assert.rejects(deliver([{ ...event, source_id: id(6) }]), /MONITORING_LEGACY_DUPLICATES/);
  test("Existing single legacy event is adopted; ambiguous duplicate evidence blocks without deleting history");
  const hash = "a".repeat(64);
  const detection = () => db.query("select monitoring_bionet_detection($1,$2,$3) as id", [id(7), "https://offline.example/profile", hash]);
  await Promise.all(Array.from({ length: 5 }, detection));
  assert.equal((await one("select count(*)::int as n from bionet_watch_events limit 1")).n, 1);
  const detectionId = (await detection()).rows[0].id;
  assert.ok(detectionId);
  await assert.rejects(db.query("select monitoring_bionet_detection($1,$2,$3)", [id(7), "fixture", "invalid"]), /MONITORING_DETECTION_INPUT_INVALID/);
  test("Real BioNet detection RPC retains one watchlist/snapshot identity across repeated observations");
  await db.query("insert into monday_briefs(id) values($1)", [id(8)]);
  const update = { delivery_key: "0", title: "Legis: Fixture", summary: "Review", source_url: "https://offline.example/source", fingerprint: `legis-${id(8)}-Fixture`, affected_domains: ["Projects & Tracker"], severity: "review" };
  const register = { delivery_key: "0", development_title: "Fixture", action_required: "Human review" };
  const bridge = (destination, rows) => db.query("select monitoring_legis_destination($1,$2,$3::jsonb) as delivered", [id(8), destination, JSON.stringify(rows)]);
  await bridge("regulatory_updates", [update]);
  await db.exec("create function reject_register() returns trigger language plpgsql as $$ begin raise exception 'fixture register failure'; end $$; create trigger reject_register before insert on compliance_register_items for each row execute function reject_register();");
  await assert.rejects(bridge("compliance_register_items", [register]), /fixture register failure/);
  await bridge("regulatory_updates", [update]);
  assert.equal((await one("select count(*)::int as n from regulatory_updates limit 1")).n, 1);
  await db.exec("drop trigger reject_register on compliance_register_items;");
  await Promise.all(Array.from({ length: 4 }, () => bridge("compliance_register_items", [register])));
  assert.equal((await one("select count(*)::int as n from compliance_register_items limit 1")).n, 1);
  test("Real independent Legis destination RPCs preserve successful bridge and reconcile failed destination without duplication");
  await assert.rejects(db.query("select monitoring_deliver_events(null)"), /MONITORING_EVENT_INPUT_INVALID/);
  await assert.rejects(db.query("select monitoring_bionet_detection(null,null,null)"), /MONITORING_DETECTION_INPUT_INVALID/);
  await assert.rejects(db.query("select monitoring_legis_destination(null,null,null)"), /MONITORING_BRIDGE_INPUT_INVALID/);
  test("Null/malformed RPC inputs fail closed rather than returning false delivery success");
  await db.exec("set role authenticated;");
  await assert.rejects(deliver(), /permission denied/);
  await assert.rejects(db.query("select identity_key from monitoring_delivery_receipts limit 1"), /permission denied/);
  await db.exec("reset role;");
  test("Authenticated non-service callers cannot invoke RPC or read private delivery receipts");
  console.log(`Monitoring SQL passed: ${cases} in-memory PostgreSQL cases. This is isolated function/index evidence, not live schema parity or multi-session concurrency acceptance. Migration remains PREPARED / NOT APPLIED.`);
} finally { await db.close(); }
