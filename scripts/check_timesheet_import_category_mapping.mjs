import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import * as XLSX from 'xlsx';
import { PGlite } from '@electric-sql/pglite';
import * as imports from '../lib/projectTimesheetImport.js';
import * as periods from '../lib/projectBudgetPeriods.js';
import * as reconciliation from '../lib/projectTimesheetReconciliation.js';
import { STANDARD_WORK_CATEGORIES } from '../lib/projectWorkCategories.js';

const expectedStandard = [
  'WHS/Field plan', 'Desktop Research / Assessment', 'Preparation', 'Fieldwork & Travel',
  'Data Management', 'Reporting', 'GIS/Mapping', 'QA Review', 'Client Consultation',
  'General Project Management', 'Internal Meeting', 'Other',
];
const desktop = expectedStandard[1];
const desktopAliases = ['Desktop research', 'Desktop / field plan', 'Desktop Assessment', desktop];
const rules = [
  ['External consultation', 'General Project Management'], ['Travel', 'Fieldwork & Travel'],
  ['GIS/Mapping', 'GIS/Mapping'], ['Review', 'QA Review'],
  ['Desktop / Field plan', desktop], ['Desktop research', desktop], ['Desktop Assessment', desktop],
  ['Internal consultation', 'Internal Meeting'], ['Quotes and tenders', 'Other'], ['qoutes and tenders', 'Other'],
];
assert.deepEqual(STANDARD_WORK_CATEGORIES, expectedStandard);
assert.deepEqual(imports.TIMESHEET_IMPORT_CATEGORY_RULES, rules);
for (const [source, target] of rules) {
  assert.equal(imports.resolveTimesheetImportCategory(`  ${source.toUpperCase()}  `, [source]), target);
  assert.equal(imports.timesheetCanonicalTaskKey(source), imports.timesheetCanonicalTaskKey(target));
}
for (const name of expectedStandard) assert.equal(imports.resolveTimesheetImportCategory(name.toUpperCase()), name);
assert.equal(imports.resolveTimesheetImportCategory('Reporting'), 'Reporting');
assert.equal(imports.resolveTimesheetImportCategory('Unknown project-specific'), '');
assert.notEqual(imports.timesheetCanonicalTaskKey('WHS/Field plan'), imports.timesheetCanonicalTaskKey(desktop));
assert.notEqual(imports.timesheetCanonicalTaskKey('Reporting'), imports.timesheetCanonicalTaskKey(desktop));
assert.deepEqual(imports.timesheetImportStandardOptions(['Desktop Assessment', 'Other', 'Custom project category']), expectedStandard);
assert.deepEqual(imports.timesheetImportCategoryOptions(['Desktop / field plan', 'custom']), expectedStandard);

// API and spreadsheet fixture: the real route and parser, no live services.
const source = await readFile(new URL('../app/api/admin/project-tracker-timesheet-import/route.js', import.meta.url), 'utf8');
const stripped = source.replace(/^import[\s\S]*?;\s*$/gm, '').replace(/export /g, '');
const actor = '00000000-0000-4000-8000-000000000001';
const staff = '00000000-0000-4000-8000-000000000002';
const project = '00000000-0000-4000-8000-000000000003';
const project2 = '00000000-0000-4000-8000-000000000006';
const tables = {
  projects: [
    { id: project, name: 'Test project', client_name: 'Test client', status: 'active', deleted_at: null },
    { id: project2, name: 'Another project', client_name: 'Other', status: 'active', deleted_at: null },
  ],
  project_budget_sources: [],
  project_budget_allocations: [{ id: 'allocation', project_id: project, allocation_name: 'Custom allocation', status: 'active', staff_visible: true }],
  project_tracker_templates: [
    { project_id: project, category_options: ['Desktop / field plan', 'Desktop Assessment', 'Reporting', 'other', 'Custom project category'] },
    { project_id: project2, category_options: ['Travel', 'Fieldwork & Travel', 'Special task'] },
  ],
  quote_draft_projects: [], quote_drafts: [],
};
let existing = [];
let lastRPC;
class Query {
  constructor(table) { this.table = table; this.filters = []; this.start = 0; this.end = 99999; }
  select() { return this; }
  eq(k, v) { this.filters.push((r) => r[k] === v); return this; }
  is(k, v) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
  in(k, values) { this.filters.push((r) => values.includes(r[k])); return this; }
  gt(k, v) { this.filters.push((r) => Number(r[k]) > v); return this; }
  gte(k, v) { this.filters.push((r) => r[k] >= v); return this; }
  lte(k, v) { this.filters.push((r) => r[k] <= v); return this; }
  order() { return this; }
  range(start, end) { this.start = start; this.end = end; return this; }
  then(resolve) {
    const rows = this.table === 'project_tracker_entries' ? existing : tables[this.table] || [];
    return Promise.resolve({ data: rows.filter((r) => this.filters.every((f) => f(r))).slice(this.start, this.end + 1), error: null }).then(resolve);
  }
}
const admin = {
  from: (table) => new Query(table),
  auth: { admin: { listUsers: async () => ({ data: { users: [{ id: staff, email: 'alex@example.test', user_metadata: { full_name: 'Alex Example' } }] }, error: null }) } },
  rpc: async (name, args) => {
    lastRPC = { name, args };
    existing.push(...args.p_entries.map((entry, i) => ({ ...entry, id: `saved-${existing.length}-${i}`, updated_at: '2026-11-10T00:00:00Z' })));
    return { data: { success: true, importedCount: args.p_entries.length }, error: null };
  },
};
const context = {
  ...imports, ...periods, ...reconciliation, Date, Response, Headers, Request, FormData, File, console, XLSX, createHash, randomUUID, Map, Set,
  trackerChargeRole: () => 'Ecologist',
  loadTrackerChargeRates: async () => new Map([project, project2].map((id) => [id, new Map([['Ecologist', 170], ['Mileage', 1]])])),
};
vm.createContext(context);
vm.runInContext(stripped + '\nthis.api={handleUpload,buildPreview,handleImport};', context);
const access = { admin, user: { id: actor }, isAdmin: true };
const headers = ['Date', 'Employee', 'Client', 'Client job', 'Hours', 'Task', 'Notes'];
const matrix = [headers,
  ['5/11/2026', 'Alex Example', 'Test client', 'Test project', 1, 'Desktop research', 'research'],
  ['6/11/2026', 'Alex Example', 'Test client', 'Test project', 2, 'Reporting', 'report'],
  ['7/11/2026', 'Alex Example', 'Test client', 'Test project', 3, 'Desktop / Field plan', 'legacy'],
  ['8/11/2026', 'Alex Example', 'Test client', 'Test project', 4, 'Desktop Assessment', 'old target'],
  ['9/11/2026', 'Alex Example', 'Test client', 'Test project', 5, 'Internal consultation', 'meeting'],
  ['10/11/2026', 'Alex Example', 'Test client', 'Test project', 6, 'Custom project category', 'unmapped'],
];
const expected = [desktop, 'Reporting', desktop, desktop, 'Internal Meeting', 'Custom project category'];
const stableTables = JSON.stringify(tables);
for (const type of ['csv', 'xlsx', 'xls']) {
  existing = [];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), 'Weekly');
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: type === 'xls' ? 'biff8' : type });
  const form = new FormData();
  form.append('file', new File([bytes], `timesheet.${type}`));
  const response = await context.api.handleUpload(new Request('https://test/import', { method: 'POST', body: form }));
  assert.equal(response.status, 200);
  const file = await response.json();
  const rawRows = imports.mapRawTimesheetRows(file.rawRows, imports.inferTimesheetColumnMap(file.headers));
  const inputs = rawRows.map((row) => ({ ...row, budgetAssignment: 'unassigned' }));
  let preview = await context.api.buildPreview(admin, inputs);
  assert.deepEqual(Array.from(preview.rows, (row) => row.activityCategory), expected, `${type}: first preview`);
  assert.equal(preview.summary.ready, 5);
  assert(preview.rows[5].issues.some((issue) => issue.code === 'unmatched_category'));
  assert.equal(preview.rows[5].sourceTask, 'Custom project category');
  for (const option of preview.projectOptions) assert.deepEqual(Array.from(option.categoryOptions), expectedStandard, 'Project choices must be identical exact standard labels');
  for (const row of preview.rows) assert.deepEqual(Array.from(row.categoryOptions), expectedStandard);
  for (let round = 0; round < 3; round++) {
    preview = await context.api.buildPreview(admin, preview.rows);
    assert.deepEqual(Array.from(preview.rows, (row) => row.activityCategory), expected);
    assert(preview.rows[5].issues.some((issue) => issue.code === 'unmatched_category'));
  }
  // A manually selected standard category always wins over the original task,
  // including when the reviewed project changes and the row is previewed again.
  const manual = preview.rows.map((row, i) => ({ ...row, projectId: project2, ...(i === 0 ? { activityCategory: 'Reporting' } : {}), ...(i === 5 ? { activityCategory: 'WHS/Field plan' } : {}) }));
  preview = await context.api.buildPreview(admin, manual);
  assert.equal(preview.rows[0].activityCategory, 'Reporting');
  assert.equal(preview.rows[5].activityCategory, 'WHS/Field plan');
  assert(preview.rows.every((row) => row.projectId === project2));
  preview = await context.api.buildPreview(admin, preview.rows);
  assert.equal(preview.rows[0].activityCategory, 'Reporting');
  assert.equal(preview.rows[0].sourceTask, 'Desktop research');
  assert.equal(preview.summary.ready, 6);
  const result = await context.api.handleImport(access, { fileName: `timesheet.${type}`, rows: preview.rows, selectedOnly: true });
  assert.equal(result.status, 201);
  assert.equal(lastRPC.name, 'ec_import_weekly_timesheets_reviewed');
  assert.deepEqual(Array.from(lastRPC.args.p_entries, (e) => e.activity_category), ['Reporting', 'Reporting', desktop, desktop, 'Internal Meeting', 'WHS/Field plan']);
  assert.equal(lastRPC.args.p_entries[0].custom_data.import_source_task, 'Desktop research');
  assert.equal(lastRPC.args.p_entries[5].custom_data.import_source_task, 'Custom project category');
  const reimport = await context.api.buildPreview(admin, preview.rows.map((row) => ({ ...row, duplicateDecision: '', comments: 'Different notes', km: 13 })));
  assert(reimport.rows.every((row) => row.isSkipped && row.hasMatchingDuplicate));
  assert.equal((await context.api.handleImport(access, { rows: reimport.rows, selectedOnly: true })).status, 409);
  assert.equal(JSON.stringify(tables), stableTables, 'Preview and import must not rewrite templates or budgets');
}

// All historic desktop spellings block all four incoming spellings; reporting and
// WHS remain distinct, and notes/km never change the established duplicate key.
const baseRow = { sourceRow: 2, workDate: '2026-11-05', staffName: 'Alex Example', staffUserId: staff, projectName: 'Test project', projectId: project, hours: 1, budgetAssignment: 'unassigned', comments: 'Changed', km: 25 };
for (const historical of desktopAliases) for (const incoming of desktopAliases) {
  existing = [{ id: 'historic', project_id: project, staff_user_id: staff, work_date: baseRow.workDate, activity_category: historical, activity_information: 'Old notes', hours: 1, custom_data: { km: 1 }, updated_at: '2026-11-05T12:00:00Z' }];
  const preview = await context.api.buildPreview(admin, [{ ...baseRow, activityCategory: incoming, sourceTask: incoming }]);
  assert.equal(preview.rows[0].activityCategory, desktop);
  assert.equal(preview.rows[0].isSkipped, true, `${historical} vs ${incoming}`);
  assert.equal(preview.rows[0].hasMatchingDuplicate, true);
}
for (const distinct of ['Reporting', 'WHS/Field plan']) {
  const preview = await context.api.buildPreview(admin, [{ ...baseRow, activityCategory: distinct }]);
  assert.equal(preview.rows[0].isImportable, true, `${distinct} is not desktop`);
}
existing = [];
const sameFile = await context.api.buildPreview(admin, desktopAliases.map((category, i) => ({ ...baseRow, sourceRow: i + 2, activityCategory: category, sourceTask: category })));
assert.equal(sameFile.rows[0].isImportable, true);
assert(sameFile.rows.slice(1).every((row) => row.isSkipped && row.issues.some((issue) => issue.code === 'duplicate_file')));
console.log('Category mapping PASS: exact project-independent choices; CSV/XLSX/XLS; legacy templates, overrides, switching, repeated previews, completion, reimport and alias duplicates.');

// Actual atomic RPC on isolated in-memory PostgreSQL, never live credentials/data.
const db = new PGlite();
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz,email text);
    create table public.portal_visibility_overrides(user_id uuid,resource_key text,is_visible boolean);
    create table public.projects(id uuid primary key,name text,status text,deleted_at timestamptz,default_hourly_rate numeric,budget_dollars numeric,budget_hours numeric,start_date text,created_by uuid);
    create table public.project_allocations(project_id uuid,staff_user_id uuid,hourly_rate numeric);
    create table public.portal_events(id uuid primary key default gen_random_uuid(),recipient_id uuid,event_type text,severity text,title text,body text,href text,source_table text,source_id uuid);
    create table public.admin_audit_log(id uuid primary key default gen_random_uuid(),actor_id uuid,action text,entity_type text,entity_id uuid,project_id uuid,resource_key text,before_data jsonb,after_data jsonb,reason text);
    create function public.project_closeout_can_manage(uuid) returns boolean language sql as $$select $1='${actor}'::uuid$$;
  `);
  const readMigration = (name) => readFile(new URL(`../sql/${name}`, import.meta.url), 'utf8');
  const runMigration = async (name) => db.exec(await readMigration(name));
  for (const migration of ['2026-08-28-project-tracker-foundation.sql', '2026-11-05-project-budget-service-periods.sql', '2026-11-19-timesheet-import-atomic.sql']) await runMigration(migration);
  const sourceId = '00000000-0000-4000-8000-000000000004';
  const allocationId = '00000000-0000-4000-8000-000000000005';
  await db.exec(`
    insert into auth.users(id,email) values('${actor}','admin@example.test'),('${staff}','alex@example.test');
    insert into public.projects(id,name,status,default_hourly_rate) values('${project}','Test project','active',170);
    insert into public.project_budget_sources(id,project_id,source_code,source_name,source_type,approval_status) values('${sourceId}','${project}','ORIGINAL','Original','original','approved');
    insert into public.project_budget_allocations(id,project_id,budget_source_id,allocation_code,allocation_name,status,staff_visible) values('${allocationId}','${project}','${sourceId}','DESKTOP','Desktop / field plan','active',true);
  `);
  for (let i = 0; i < desktopAliases.length; i++) {
    await db.query("insert into public.project_tracker_entries(project_id,budget_source_id,budget_allocation_id,staff_user_id,work_date,activity_category,activity_information,hours,status,custom_data) values($1,$2,$3,$4,$5,$6,'Historic',1,'completed','{}')", [project, sourceId, allocationId, staff, `2026-11-0${i + 1}`, desktopAliases[i]]);
  }
  for (const migration of ['2026-11-20-tracker-role-charge-rates.sql', '2026-11-20-timesheet-reconciliation.sql', '2026-11-24-timesheet-unassigned-import.sql', '2026-11-24-tracker-role-mileage-costs.sql', '2026-12-03-timesheet-four-field-duplicates.sql']) await runMigration(migration);
  await db.query('select public.ec_save_project_charge_rates($1,$2,$3,$4::jsonb)', [project, actor, null, JSON.stringify({ Ecologist: 170, 'Senior Ecologist': 200, 'Project Manager': 150, Mileage: 1 })]);
  const prior = await readMigration('2026-12-03-timesheet-four-field-duplicates.sql');
  const migration = await readMigration('2026-12-03-timesheet-desktop-research-alias.sql');
  const rpcDefinition = (sql) => sql.match(/create or replace function public\.ec_import_weekly_timesheets_reviewed\([\s\S]*?\$fn\$;/i)?.[0];
  const oldRPC = rpcDefinition(prior), newRPC = rpcDefinition(migration);
  assert(oldRPC && newRPC);
  assert.equal(newRPC.replace("'desktop assessment','desktop research assessment'", "'desktop assessment'"), oldRPC, 'RPC must only change the renamed target allocation guard');
  const topLevel = migration.replace(/create or replace function[\s\S]*?\$fn\$;/gi, '').replace(/^\s*--.*$/gm, '').trim();
  assert.match(topLevel, /^begin;\s*commit;$/i, 'Migration must only replace function definitions');
  const snapshot = async () => ({
    entries: (await db.query('select * from public.project_tracker_entries order by id')).rows,
    budgets: (await db.query('select * from public.project_budget_allocations order by id')).rows,
    events: (await db.query('select * from public.portal_events order by id')).rows,
    audit: (await db.query('select * from public.admin_audit_log order by id')).rows,
  });
  const before = await snapshot();
  await db.exec(migration); await db.exec(migration);
  assert.deepEqual(await snapshot(), before, 'Idempotent migration must not rewrite entries, budgets, events or audit');
  for (const value of [...desktopAliases, ...expectedStandard, ...rules.flat(), ' DESKTOP   RESEARCH ', 'Unknown', 'résumé']) {
    const sqlKey = (await db.query('select public.ec_timesheet_import_task_key($1) as key', [value])).rows[0].key;
    assert.equal(sqlKey, imports.timesheetCanonicalTaskKey(value), `JS/SQL duplicate identity for ${value}`);
  }
  for (const fn of ['ec_timesheet_import_task_key(text)', 'ec_import_weekly_timesheets_reviewed(uuid,uuid,jsonb)']) for (const role of ['anon', 'authenticated', 'service_role']) {
    const allowed = (await db.query('select has_function_privilege($1,$2,$3) as allowed', [role, `public.${fn}`, 'execute'])).rows[0].allowed;
    assert.equal(allowed, role === 'service_role', `${fn}: ${role}`);
  }
  let serial = 0;
  const entry = (category, date, hours = 1, extra = {}) => ({
    project_id: project, budget_source_id: null, budget_allocation_id: null, staff_user_id: staff,
    work_date: date, activity_category: category, activity_information: 'Different note', hours,
    custom_data: { budget_assignment: 'unassigned', km: 9, import_source_row: 2, import_file_name: 'test.csv', import_source_task: category, import_expected_charge_rate: 170, import_charge_role: 'Ecologist', import_expected_mileage_rate: 1, import_duplicate_review: { decision: 'new', expected_entries: [] }, import_fingerprint: createHash('sha256').update(`guard-${serial++}`).digest('hex') },
    ...extra,
  });
  const run = (rows) => db.query('select public.ec_import_weekly_timesheets_reviewed($1,$2,$3::jsonb) as result', [actor, randomUUID(), JSON.stringify(rows)]);
  for (let i = 0; i < desktopAliases.length; i++) for (const incoming of desktopAliases) {
    await assert.rejects(run([entry(incoming, `2026-11-0${i + 1}`)]), /identical entry/, `${desktopAliases[i]} vs ${incoming}`);
  }
  assert.deepEqual(await snapshot(), before, 'All duplicate rejects must leave data unchanged');
  await assert.rejects(run([entry('Reporting', '2026-11-12'), entry(desktop, '2026-11-01')]), /identical entry/);
  assert.deepEqual(await snapshot(), before, 'A duplicate later in the batch rolls back earlier work');
  await assert.rejects(run([entry('Desktop research', '2026-11-13'), entry('Desktop Assessment', '2026-11-13')]), /identical entry/);
  assert.deepEqual(await snapshot(), before, 'Same-batch aliases must roll back atomically');
  const badAllocation = entry(desktop, '2026-11-14', 1, { budget_source_id: sourceId, budget_allocation_id: allocationId });
  badAllocation.custom_data.budget_assignment = 'assigned';
  await assert.rejects(run([badAllocation]), /Budget allocation no longer matches/);
  assert.deepEqual(await snapshot(), before, 'New desktop target cannot consume a differently named legacy allocation');
  const result = await run([entry(desktop, '2026-11-01', 2), entry('Reporting', '2026-11-01'), entry('WHS/Field plan', '2026-11-01')]);
  assert.equal(result.rows[0].result.importedCount, 3, 'Different hours and distinct categories stay importable');
  await assert.rejects(run([entry('Desktop / field plan', '2026-11-01', 2)]), /identical entry/, 'A fresh reimport is blocked');
} finally {
  await db.close();
}
console.log('Atomic desktop category guard PASS (isolated PGlite): SQL/JS parity, all alias directions, ACL, allocation safety, idempotence and rollback; no live writes.');
