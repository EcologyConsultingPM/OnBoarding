import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

// Isolated in-memory PostgreSQL only. Never uses credentials, network or live data.
const db = new PGlite();
const read = (name) => readFile(new URL(`../sql/${name}`, import.meta.url), 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = uuid(1), staff = uuid(2), otherStaff = uuid(3);
const project = uuid(4), source = uuid(5), allocation = uuid(6), allocation2 = uuid(7);
const project2 = uuid(8), source2 = uuid(9), allocation3 = uuid(10), legacyId = uuid(11);
const aliases = [
  ['External consultation', 'General Project Management'],
  ['Travel', 'Fieldwork & Travel'],
  ['GIS/Mapping', 'GIS/Mapping'],
  ['Review', 'QA Review'],
  ['Desktop / Field plan', 'Desktop Assessment'],
  ['Internal consultation', 'Internal Meeting'],
  ['Quotes and tenders', 'Other'],
  ['qoutes and tenders', 'Other'],
];
const query = (sql, params = []) => db.query(sql, params);
const one = async (sql, params = []) => (await query(sql, params)).rows[0];
let next = 100;
const hash = (text) => createHash('sha256').update(text).digest('hex');
const entry = (date, hours = 1, { p = project, s = source, a = allocation, km = 0,
  notes = 'Import source work', category = 'General Project Management', who = staff,
  review = { decision: 'new', expected_entries: [] }, fingerprint = null, ...custom } = {}) => ({
  project_id: p, budget_source_id: s, budget_allocation_id: a, staff_user_id: who,
  work_date: date, activity_category: category, activity_information: notes, hours,
  custom_data: { budget_assignment: a === null ? 'unassigned' : 'assigned', km,
    import_source_row: 2, import_file_name: 'fixture.csv', import_source_task: category,
    import_expected_charge_rate: 174, import_charge_role: 'Ecologist', import_expected_mileage_rate: 1.25,
    import_duplicate_review: review, import_fingerprint: fingerprint || hash(`fixture-${next++}`), ...custom },
});
const unassigned = (date, hours, options = {}) => entry(date, hours, { ...options, s: null, a: null });
const run = async (entries, who = actor, name = 'ec_import_weekly_timesheets_reviewed') =>
  (await one(`select public.${name}($1,$2,$3::jsonb) as result`, [who, uuid(next++), JSON.stringify(entries)])).result;
const state = async () => ({
  entries: (await query('select * from public.project_tracker_entries order by id')).rows,
  allocations: (await query('select * from public.project_budget_allocations order by id')).rows,
  events: (await query('select * from public.portal_events order by id')).rows,
  audit: (await query('select * from public.admin_audit_log order by id')).rows,
});
const atomicReject = async (rows, pattern, who = actor, name) => {
  const before = await state();
  await assert.rejects(run(rows, who, name), pattern);
  assert.deepEqual(await state(), before, 'Failure must roll back entries, totals, notifications and audit.');
};

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz,email text);
    create table public.portal_visibility_overrides(user_id uuid,resource_key text,is_visible boolean);
    create table public.projects(id uuid primary key,name text,status text,deleted_at timestamptz,default_hourly_rate numeric,
      budget_dollars numeric,budget_hours numeric,start_date text,created_by uuid);
    create table public.project_allocations(project_id uuid,staff_user_id uuid,hourly_rate numeric);
    create table public.portal_events(id uuid primary key default gen_random_uuid(),recipient_id uuid,event_type text,severity text,title text,body text,href text,source_table text,source_id uuid);
    create table public.admin_audit_log(id uuid primary key default gen_random_uuid(),actor_id uuid,action text,entity_type text,entity_id uuid,project_id uuid,resource_key text,before_data jsonb,after_data jsonb,reason text);
    create function public.project_closeout_can_manage(uuid) returns boolean language sql as $$select $1='${actor}'::uuid$$;
  `);
  for (const migration of ['2026-08-28-project-tracker-foundation.sql', '2026-11-05-project-budget-service-periods.sql', '2026-11-19-timesheet-import-atomic.sql']) await db.exec(await read(migration));
  // An existing manually entered row precedes the financial stamping policy.
  await db.exec(`
    insert into auth.users(id,email) values('${actor}','admin@example.test'),('${staff}','staff@example.test'),('${otherStaff}','other@example.test');
    insert into public.projects(id,name,status,default_hourly_rate) values('${project}','P1','active',111),('${project2}','P2','active',111);
    insert into public.project_budget_sources(id,project_id,source_code,source_name,source_type,approval_status)
      values('${source}','${project}','S1','P1 source','original','approved'),('${source2}','${project2}','S2','P2 source','original','approved');
    insert into public.project_budget_allocations(id,project_id,budget_source_id,allocation_code,allocation_name,status,staff_visible)
      values('${allocation}','${project}','${source}','GENERAL1','General Project Management','active',true),
            ('${allocation2}','${project}','${source}','GENERAL2','General Project Management','active',true),
            ('${allocation3}','${project2}','${source2}','GENERAL3','General Project Management','active',true);
    insert into public.project_allocations values('${project}','${staff}',130);
    insert into public.project_tracker_entries(id,project_id,budget_source_id,budget_allocation_id,staff_user_id,work_date,activity_category,activity_information,hours,status,custom_data)
      values('${legacyId}','${project}','${source}','${allocation}','${staff}','2026-11-01','General Project Management','Old staff entry',2,'completed','{}');
  `);
  for (let i = 0; i < aliases.length; i++) {
    await query(`insert into public.project_tracker_entries(project_id,budget_source_id,budget_allocation_id,staff_user_id,work_date,activity_category,activity_information,hours,status,custom_data)
      values($1,$2,$3,$4,$5,$6,'Historical staff entry',1,'completed','{}')`,
      [project, source, allocation, staff, `2026-10-${String(i + 1).padStart(2, '0')}`, aliases[i][0]]);
  }
  await query(`insert into public.project_tracker_entries(project_id,budget_source_id,budget_allocation_id,staff_user_id,work_date,activity_category,activity_information,hours,status,custom_data)
    values($1,$2,$3,$4,'2026-10-09','Fieldwork & Travel','Historical canonical entry',1,'completed','{}')`, [project, source, allocation, staff]);
  for (const migration of ['2026-11-20-tracker-role-charge-rates.sql', '2026-11-20-timesheet-reconciliation.sql', '2026-11-24-timesheet-unassigned-import.sql', '2026-11-24-tracker-role-mileage-costs.sql']) await db.exec(await read(migration));
  const save = async (p, rates, stamp = null) => (await one('select public.ec_save_project_charge_rates($1,$2,$3,$4::jsonb) as card', [p, actor, stamp, JSON.stringify(rates)])).card;
  const rates = { 'Senior Ecologist': 207, Ecologist: 174, 'Project Manager': 163, Mileage: 1.25 };
  let card = await save(project, rates);
  await save(project2, rates);

  const migration = await read('2026-12-03-timesheet-four-field-duplicates.sql');
  assert(migration.indexOf('pg_advisory_xact_lock') < migration.indexOf('lock table public.project_tracker_entries'));
  assert(migration.indexOf('lock table public.project_tracker_entries') < migration.indexOf('perform p.id from public.projects'));
  const wrapperBefore = (await one("select pg_get_functiondef('public.ec_import_weekly_timesheets(uuid,uuid,jsonb)'::regprocedure) as body")).body;
  const guardBefore = (await one("select pg_get_functiondef('public.check_project_tracker_entry_service_period()'::regprocedure) as body")).body;
  const beforeMigration = await state();
  await db.exec(migration); await db.exec(migration);
  assert.deepEqual(await state(), beforeMigration, 'Additive migration and reapplication must not change historical data.');
  assert.equal((await one("select pg_get_functiondef('public.ec_import_weekly_timesheets(uuid,uuid,jsonb)'::regprocedure) as body")).body, wrapperBefore);
  assert.equal((await one("select pg_get_functiondef('public.check_project_tracker_entry_service_period()'::regprocedure) as body")).body, guardBefore);
  for (const role of ['anon', 'authenticated']) assert.equal((await one("select has_function_privilege($1,'public.ec_import_weekly_timesheets_reviewed(uuid,uuid,jsonb)','execute') as allowed", [role])).allowed, false);
  assert.equal((await one("select has_function_privilege('service_role','public.ec_import_weekly_timesheets_reviewed(uuid,uuid,jsonb)','execute') as allowed")).allowed, true);
  for (const role of ['anon', 'authenticated']) assert.equal((await one("select has_function_privilege($1,'public.ec_timesheet_import_task_key(text)','execute') as allowed", [role])).allowed, false);
  assert.equal((await one("select has_function_privilege('service_role','public.ec_timesheet_import_task_key(text)','execute') as allowed")).allowed, true);
  assert.equal((await one("select provolatile from pg_catalog.pg_proc where oid='public.ec_timesheet_import_task_key(text)'::regprocedure")).provolatile, 'i');

  // All approved aliases compare symmetrically against their canonical targets;
  // this includes historic tracker rows and punctuation/case normalization.
  for (let i = 0; i < aliases.length; i++) {
    const [oldTask, canonicalTask] = aliases[i];
    const keys = await one('select public.ec_timesheet_import_task_key($1) as old_key,public.ec_timesheet_import_task_key($2) as canonical_key', [oldTask, canonicalTask]);
    assert.equal(keys.old_key, keys.canonical_key);
    await atomicReject([unassigned(`2026-10-${String(i + 1).padStart(2, '0')}`, 1, { category: canonicalTask, notes: 'Different note', km: 3 })], /identical entry/);
  }
  await atomicReject([unassigned('2026-10-09', 1, { category: 'TRAVEL' })], /identical entry/);
  assert.equal((await one("select public.ec_timesheet_import_task_key('Unmapped — Survey') as task")).task, 'unmapped survey');

  // Existing staff entry: changes to notes, km, case and punctuation cannot bypass.
  await atomicReject([entry('2026-11-01', 2, { notes: 'Different notes', km: 31, category: 'general--project   MANAGEMENT' })], /identical entry/);
  await atomicReject([unassigned('2026-11-01', 2, { notes: 'Different again', km: 5 })], /identical entry/);
  await atomicReject([entry('2026-11-01', 2, { a: allocation2, notes: 'Another funded allocation' })], /identical entry/);
  // Same date/staff/category/hours on another project is distinct.
  let result = await run([entry('2026-11-01', 2, { p: project2, s: source2, a: allocation3 })]);
  assert.equal(result.importedCount, 1);
  // Different hours are permitted with a 'new' decision and no snapshots.
  result = await run([entry('2026-11-01', 1, { notes: 'Different hours on same day' })]);
  assert.equal(result.importedCount, 1);
  // Old separate metadata, including stale/oversized snapshot arrays, is ignored.
  result = await run([entry('2026-11-01', 0.5, { review: { decision: 'separate', expected_entries: Array(60).fill({ id: 'stale' }) } })]);
  assert.equal(result.importedCount, 1);
  // Same-batch distinct hours need no separate decision, in either budget mode.
  result = await run([entry('2026-11-02', 1), unassigned('2026-11-02', 0.5, { km: 10 })]);
  assert.equal(result.importedCount, 2); assert.equal(result.allocationsRecalculated, 1);
  assert.equal(result.unassignedCount, 1); assert.equal(result.unassignedHours, 0.5);
  assert.equal(result.unassignedLabourCharge, 87); assert.equal(result.unassignedMileageCharge, 12.5);
  assert.equal(result.unassignedInternalCost, 46.5);
  await atomicReject([entry('2026-11-02', 0.5, { a: allocation2, km: 0, notes: 'Previously unassigned' })], /identical entry/);
  await atomicReject([unassigned('2026-11-02', 1, { km: 4, notes: 'Previously funded' })], /identical entry/);
  // Different staff, date or category may be imported without changing the rule.
  result = await run([entry('2026-11-01', 2, { who: otherStaff }), entry('2026-11-03', 2)]);
  assert.equal(result.importedCount, 2);
  result = await run([unassigned('2026-11-01', 2, { category: 'QA Review' })]);
  assert.equal(result.importedCount, 1);

  // Any repeated identity within a submitted batch rolls back even an earlier insert.
  await atomicReject([entry('2026-11-04', 1, { notes: 'First' }), unassigned('2026-11-04', 1, { notes: 'Second', km: 17 })], /identical entry/);
  // Re-import is all-or-nothing at SQL level; clients must omit skipped duplicates.
  await atomicReject([entry('2026-11-05', 0.5), entry('2026-11-01', 2, { notes: 'Existing duplicate' })], /identical entry/);
  result = await run([entry('2026-11-05', 0.5)]); assert.equal(result.importedCount, 1);
  await atomicReject([entry('2026-11-05', 0.5, { notes: 'Reimport', km: 8 }), entry('2026-11-06', 0.5)], /identical entry/);
  assert.equal((await one("select count(*) as n from public.project_tracker_entries where work_date='2026-11-06'")).n, 0);
  // Wrapper delegates to the updated function; reviewed payload is still required.
  await atomicReject([entry('2026-11-01', 2, { km: 20 })], /identical entry/, actor, 'ec_import_weekly_timesheets');
  await atomicReject([entry('2026-11-06', 1, { review: null })], /current duplicate-review/);
  await atomicReject([entry('2026-11-06')], /active administrator/, staff);

  // Confirm recalculation uses trusted snapshots, legacy fallback and project scope.
  for (const [p, a] of [[project, allocation], [project2, allocation3]]) {
    const stored = await one('select hours_consumed,charge_out_spend,internal_cost from public.project_budget_allocations where project_id=$1 and id=$2', [p, a]);
    const computed = await one(`select coalesce(sum(hours),0) as hours,
      coalesce(sum(public.ec_tracker_entry_charge_total(project_id,staff_user_id,hours,custom_data)),0) as charge,
      coalesce(sum(public.ec_tracker_entry_internal_cost(staff_user_id,hours,custom_data)),0) as cost
      from public.project_tracker_entries where project_id=$1 and budget_allocation_id=$2`, [p, a]);
    assert.equal(Number(stored.hours_consumed), Number(computed.hours));
    assert.equal(Number(stored.charge_out_spend), Number(computed.charge));
    assert.equal(Number(stored.internal_cost), Number(computed.cost));
  }
  assert.equal(Number((await one('select hours_consumed from public.project_budget_allocations where id=$1', [allocation2])).hours_consumed), 0);
  assert.equal((await one('select custom_data from public.project_tracker_entries where id=$1', [legacyId])).custom_data.charge_rate_stamped, undefined);
  const actuals = await one("select coalesce(sum(hours),0) as h,coalesce(sum(public.ec_tracker_entry_charge_total(project_id,staff_user_id,hours,custom_data)),0) as charge from public.project_tracker_entries where project_id=$1 and budget_source_id is null and budget_allocation_id is null and custom_data->>'budget_assignment'='unassigned'", [project]);
  assert.equal(Number(actuals.h), 2.5); assert.equal(Number(actuals.charge), 447.5);

  // Stale labour or mileage rates and failures after recalc roll back the full batch.
  card = await save(project, { ...rates, Ecologist: 180, Mileage: 2 }, card.updated_at);
  await atomicReject([entry('2026-11-07', 1)], /charge rate changed/);
  await atomicReject([entry('2026-11-07', 1, { km: 4, import_expected_charge_rate: 180 })], /Mileage charge rate/);
  const current = { import_expected_charge_rate: 180, import_expected_mileage_rate: 2 };
  await db.exec('alter table public.portal_events add constraint test_fail_events check(false) not valid;');
  await atomicReject([entry('2026-11-07', 1, current), unassigned('2026-11-08', 0.5, current)], /test_fail_events/);
  await db.exec('alter table public.portal_events drop constraint test_fail_events;');
  await db.exec("alter table public.admin_audit_log add constraint test_fail_audit check(action<>'weekly_timesheets_imported') not valid;");
  await atomicReject([entry('2026-11-07', 1, current), unassigned('2026-11-08', 0.5, current)], /test_fail_audit/);
  await db.exec('alter table public.admin_audit_log drop constraint test_fail_audit;');
  result = await run([entry('2026-11-07', 1, current), unassigned('2026-11-08', 0.5, current)]);
  assert.equal(result.importedCount, 2); assert.equal(result.notificationsCreated, 1);

  // The legacy unique fingerprint index is deliberately retained. If a saved
  // entry's key is later corrected while its fingerprint remains immutable, an
  // identical original-source fingerprint can still fail despite differing hours.
  const preservedFingerprint = hash('immutable historical source fingerprint');
  await run([entry('2026-11-09', 1, { ...current, fingerprint: preservedFingerprint })]);
  await query("update public.project_tracker_entries set hours=2 where work_date='2026-11-09' and project_id=$1", [project]);
  await atomicReject([entry('2026-11-09', 1, { ...current, fingerprint: preservedFingerprint })], /project_tracker_import_fingerprint_unique/);
  // PGlite runs these on one connection: this checks serialization at the RPC
  // boundary but is not a substitute for a real multi-session PostgreSQL race test.
  const race = await Promise.allSettled([run([entry('2026-11-10', 1, current)]), run([entry('2026-11-10', 1, { ...current, notes: 'Different racing submission' })])]);
  assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(race.filter((x) => x.status === 'rejected').length, 1);
  console.log('Four-field import SQL PASS: additive/idempotent migration; staff/history, project and budget scope; notes/km ignored; different hours; batch rollback and reimports; rates, totals, notifications/audit and ACL. PGlite only.');
} finally {
  await db.close();
}
