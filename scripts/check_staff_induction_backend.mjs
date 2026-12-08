import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { STAFF_INDUCTION_TEMPLATE } from '../lib/staffInductionTemplate.mjs';

const root = new URL('../', import.meta.url);
const read = (file) => readFile(new URL(file, root), 'utf8');
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const manager = uid(1), staff = uid(2), other = uid(3), outsider = uid(4), manager2 = uid(5), blocked = uid(6);
const ids = STAFF_INDUCTION_TEMPLATE.phases.flatMap(p => p.sections.flatMap(s => s.items.map(i => i.id)));
assert.equal(ids.length, 54);
assert.equal(new Set(ids).size, 54);
const entry = (overrides = {}) => ({ done: false, date: null, notes: '', link: '', ...overrides });

let modulePath;
try { modulePath = createRequire(import.meta.url).resolve('@electric-sql/pglite'); }
catch { console.error('Isolated SQL tests require the existing @electric-sql/pglite development dependency.'); process.exit(1); }
const { PGlite } = await import(pathToFileURL(modulePath).href);
const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create role ecado_reader; create role ecado_readonly; grant ecado_reader to service_role;
alter default privileges in schema public grant select on tables to ecado_reader, ecado_readonly;
create schema auth;
create table auth.users (id uuid primary key, email text, deleted_at timestamptz, banned_until timestamptz);
create table public.admin_emails (email text primary key);
create table public.portal_visibility_overrides (user_id uuid, resource_key text, is_visible boolean);
create table public.staff_progress (id uuid primary key, marker text);
insert into public.staff_progress values ('${uid(99)}', 'legacy data');
`);
const migration = await read('sql/2026-12-08-staff-induction-checklists.sql');
await db.exec(migration);
await db.exec(migration);
const hardening = await read('sql/2026-12-08-staff-induction-hardening.sql');
await db.exec(hardening);
await db.exec(hardening);
await db.query('insert into auth.users(id,email) values ($1,$2),($3,$4),($5,$6),($7,$8),($9,$10),($11,$12)',
  [manager,'admin.fixture@ecologyconsulting.au', staff,'person.fixture@ecologyconsulting.au', other,'other.fixture@ecologyconsulting.au', outsider,'external.fixture@example.test', manager2,'admin2.fixture@ecologyconsulting.au', blocked,'blocked.fixture@ecologyconsulting.au']);
await db.query('insert into public.admin_emails(email) values ($1),($2),($3)', ['admin.fixture@ecologyconsulting.au','admin2.fixture@ecologyconsulting.au','blocked.fixture@ecologyconsulting.au']);
await db.query("insert into public.portal_visibility_overrides values ($1,'admin.whs',false)", [blocked]);
const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0];
for (const role of ['anon', 'authenticated', 'ecado_reader', 'ecado_readonly']) {
  for (const table of ['staff_induction_checklists','staff_induction_checklist_audit']) {
    for (const privilege of ['SELECT','INSERT','UPDATE','DELETE']) {
      assert.equal((await scalar('select has_table_privilege($1,$2,$3) as allowed', [role, `public.${table}`, privilege])).allowed, false);
    }
    assert.equal((await scalar('select relrowsecurity from pg_class where oid=$1::regclass', [`public.${table}`])).relrowsecurity, true);
  }
  assert.equal((await scalar("select has_function_privilege($1, 'public.ec_mutate_staff_induction_checklist(text,uuid,uuid,integer,text,text,date,uuid,text,text[],jsonb,boolean)', 'execute') as allowed", [role])).allowed, false);
}
assert.equal((await scalar("select has_function_privilege('service_role', 'public.ec_mutate_staff_induction_checklist(text,uuid,uuid,integer,text,text,date,uuid,text,text[],jsonb,boolean)', 'execute') as allowed")).allowed, true);
for (const privilege of ['INSERT','UPDATE','DELETE']) assert.equal((await scalar("select has_table_privilege('service_role','public.staff_induction_checklists',$1) as allowed", [privilege])).allowed, false);
assert.equal((await scalar("select has_table_privilege('service_role','public.staff_induction_checklist_audit','SELECT') as allowed")).allowed, false);
async function asRole(role, work) {
  await db.exec(`set role ${role}`);
  try { return await work(); } finally { await db.exec('reset role'); }
}
for (const role of ['anon','authenticated']) {
  await assert.rejects(asRole(role, () => db.query('select id from public.staff_induction_checklists limit 1')), /permission denied/i);
  await assert.rejects(asRole(role, () => db.query('select id from public.staff_induction_checklist_audit limit 1')), /permission denied/i);
}

// Real route, with only the shared auth and Supabase adapters replaced; all
// persistence and constraints execute in the isolated in-memory database.
let actor = manager, admin = true, primary = false, portal = true, authError = null, failReads = false, calls = 0;
const healthRows = [];
const columns = 'id, employee_name, position, commencement_date, staff_user_id, template_version, answers, version, created_at, created_by, updated_at, updated_by';
function from(table) {
  if (table === 'system_health_runs') return {insert: async (row) => { healthRows.push(row); return {error:null}; }};
  assert.equal(table, 'staff_induction_checklists');
  let id, end = 25, start = 0, single = false;
  const q = {
    select(value) { assert.equal(value.replace(/\s/g,''), columns.replace(/\s/g,'')); return q; },
    eq(key,value) { assert.equal(key,'id'); id = value; return q; },
    limit() { return q; }, maybeSingle() { single = true; return q; }, order() { return q; },
    range(a,b) { start = a; end = b; return q; },
    async then(resolve, reject) {
      calls++;
      try {
        if (failReads) return resolve({ data: null, error: { code: 'XX000', message: 'private fixture should not leak' } });
        const rows = await asRole('service_role', async () => {
          const where = id ? 'where id=$1' : '';
          const values = id ? [id] : [];
          return (await db.query(`select ${columns} from public.staff_induction_checklists ${where} order by created_at desc, id desc limit ${id ? 1 : end-start+1} offset ${id ? 0 : start}`, values)).rows;
        });
        resolve({ data: single ? rows[0] || null : rows, error: null });
      } catch (error) { reject(error); }
    },
  };
  return q;
}
async function rpc(name, p) {
  calls++;
  assert.equal(name, 'ec_mutate_staff_induction_checklist');
  try {
    const result = await asRole('service_role', () => db.query(`select public.ec_mutate_staff_induction_checklist(
      $1::text,$2::uuid,$3::uuid,$4::integer,$5::text,$6::text,$7::date,$8::uuid,$9::text,
      case when $10::jsonb is null then null else array(select jsonb_array_elements_text($10::jsonb)) end,$11::jsonb,$12::boolean) as result`,
    [p.p_action,p.p_actor_id,p.p_id,p.p_expected_version,p.p_employee_name,p.p_position,p.p_commencement_date,p.p_staff_user_id,p.p_template_version,
      p.p_template_item_ids === null ? null : JSON.stringify(p.p_template_item_ids),JSON.stringify(p.p_answers),p.p_actor_is_primary ?? false]));
    return { data: result.rows[0].result, error: null };
  } catch (error) { return { data: null, error: { code: error.code, message: error.message } }; }
}
globalThis.__inductionTest = {
  session: async () => authError ? { error: Response.json({error:'Not authenticated'}, {status:401}) } : { user: {id:actor}, isAdmin:admin, admin:{from,rpc} },
  resource: async (access, key) => { assert.equal(key, 'admin.whs'); return portal ? null : Response.json({error:'Denied'}, {status:403}); },
  primary: () => primary,
};
const moduleUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
let source = await read('app/api/admin/induction-checklists/route.js');
source = source.replace(/import \{ requireSession \} from "[^"]+";/, 'const requireSession = (...args) => globalThis.__inductionTest.session(...args);')
  .replace(/import \{ isPrimaryAdministrator, requirePortalResource \} from "[^"]+";/, 'const isPrimaryAdministrator = () => globalThis.__inductionTest.primary(); const requirePortalResource = (...args) => globalThis.__inductionTest.resource(...args);')
  .replace(/import \{ STAFF_INDUCTION_TEMPLATE \} from "[^"]+";/, `const STAFF_INDUCTION_TEMPLATE = ${JSON.stringify(STAFF_INDUCTION_TEMPLATE)};`);
const api = await import(moduleUrl(source));
const req = (query = '') => new Request(`https://local.test/api/admin/induction-checklists${query}`);
const post = (body, headers = {'content-type':'application/json'}) => new Request('https://local.test/api/admin/induction-checklists', {method:'POST',headers,body:typeof body === 'string' ? body : JSON.stringify(body)});
const json = async response => ({ status:response.status, body:await response.json(), headers:response.headers });
const create = (name = 'Synthetic Person', staffId = null) => ({action:'create', employee_name:name, position:null, commencement_date:null, staff_user_id:staffId});
const save = (record, answers = record.answers) => ({action:'save', id:record.id, version:record.version, employee_name:record.employee_name, position:record.position, commencement_date:record.commencement_date, answers});
let response;
// All unauthenticated, non-admin, and admin-WHS-disabled GET/POST calls fail
// before the privileged database client is touched.
for (const mode of ['anonymous','staff','blocked']) {
  authError = mode === 'anonymous'; admin = mode !== 'staff'; portal = mode !== 'blocked';
  const before = calls;
  for (const result of [await api.GET(req()), await api.GET(req(`?id=${uid(10)}`)), await api.POST(post(create()))]) {
    assert.equal(result.status, mode === 'anonymous' ? 401 : 403);
    assert.match(result.headers.get('cache-control'), /no-store/);
  }
  assert.equal(calls, before);
}
authError = false; admin = true; portal = true;
for (const body of [
  {}, {action:'create'}, create('  '), create('x'.repeat(161)), {...create(), position:42},
  {...create(), commencement_date:'2026-02-30'}, {...create(), commencement_date:'0000-01-01'},
  {...create(), staff_user_id:'bad'}, {...create(), extra:true}, {...create(), p_actor_is_primary:true},
]) assert.equal((await api.POST(post(body))).status, 400, JSON.stringify(body));
assert.equal((await api.POST(post('{'))).status, 400);
assert.equal((await api.POST(post(create(), {'content-type':'text/plain'}))).status, 415);
assert.equal((await api.POST(post('x'.repeat(131073)))).status, 413);
assert.equal((await api.POST(post({...create(), staff_user_id:outsider}))).status, 400);
assert.equal((await api.POST(post({...create(), staff_user_id:uid(12345)}))).status, 400);
response = await json(await api.POST(post(create('Synthetic Pre-account'))));
assert.equal(response.status,201); assert.deepEqual(response.body.record.answers, {});
assert.equal(response.body.record.staff_user_id,null); assert.equal(response.body.record.version,1);
assert.equal(response.body.record.created_by,manager); assert.equal(response.body.record.template_version,'staff-induction-2026-12-v1');
const first = response.body.record;
response = await json(await api.POST(post({...create('Synthetic Account',staff), position:'Ecologist', commencement_date:'2024-02-29'})));
assert.equal(response.status,201); const second = response.body.record;
assert.notEqual(second.id, first.id); assert.equal(second.staff_user_id,staff);
assert.deepEqual(second.answers, {});
response = await json(await api.GET(req('?limit=1&offset=0')));
assert.equal(response.status,200); assert.equal(response.body.records.length,1); assert.equal(response.body.hasMore,true);
const page2 = await json(await api.GET(req('?limit=1&offset=1')));
assert.equal(page2.body.records.length,1); assert.equal(page2.body.hasMore,false);
assert.notEqual(response.body.records[0].id,page2.body.records[0].id);
assert.equal((await api.GET(req(`?id=${first.id}`))).status,200);
assert.equal((await api.GET(req(`?id=${uid(88)}`))).status,404);
for (const query of ['?id=nope','?id='+first.id+'&limit=1','?limit=0','?limit=101','?offset=-1','?offset=1000001','?limit=2&limit=3','?secret=x']) assert.equal((await api.GET(req(query))).status,400,query);
failReads=true; response = await json(await api.GET(req())); failReads=false;
assert.equal(response.status,500); assert.doesNotMatch(JSON.stringify(response.body),/private fixture/);
const answer = {[ids[0]]:entry({done:true, date:'2024-02-29', notes:'Synthetic notes', link:'https://example.test/path'})};
for (const bad of [
  null, [], {'not-an-item':entry()}, {[ids[0]]:{}}, {[ids[0]]:entry({done:'true'})},
  {[ids[0]]:entry({date:'2026-02-29'})}, {[ids[0]]:entry({date:''})}, {[ids[0]]:entry({notes:'x'.repeat(2001)})},
  {[ids[0]]:entry({link:'http://example.test'})}, {[ids[0]]:entry({link:'https://user:pass@example.test'})},
  {[ids[0]]:entry({link:'https://'})}, {[ids[0]]:entry({notes:'\u0000'})}, {[ids[0]]:{...entry(), extra:'x'}},
]) assert.equal((await api.POST(post(save(first,bad)))).status,400,JSON.stringify(bad));
assert.equal((await api.POST(post({...save(first), version:0}))).status,400);
assert.equal((await api.POST(post({...save(first), staff_user_id:staff}))).status,400, 'save cannot reassign an unrelated staff account');
response = await json(await api.POST(post(save(first,answer))));
assert.equal(response.status,200); const saved = response.body.record;
assert.equal(saved.version,2); assert.deepEqual(saved.answers,answer); assert.equal(saved.updated_by,manager);
response = await json(await api.POST(post({...save(first,{[ids[1]]:entry({done:true})}),employee_name:'Stale edit'})));
assert.equal(response.status,409); assert.equal(response.body.code,'VERSION_CONFLICT');
response = await json(await api.POST(post(save(saved,{}))));
assert.equal(response.status,400, 'omitting a previously saved answer is not a silent deletion');
assert.deepEqual((await json(await api.GET(req(`?id=${first.id}`)))).body.record.answers, answer);
assert.deepEqual((await json(await api.GET(req(`?id=${second.id}`)))).body.record.answers, {});
response = await json(await api.POST(post(save(saved,{...answer,[ids[1]]:entry({notes:'Second fixture'})}))));
assert.equal(response.status,200); const savedAgain = response.body.record; assert.equal(savedAgain.version,3);
assert.deepEqual(savedAgain.answers[ids[0]],answer[ids[0]]);
assert.equal((await api.POST(post({...save(savedAgain),id:uid(88)}))).status,404);

// SQL rejects forged actor/access, malformed direct service writes and unknown
// row IDs even if a caller somehow bypasses route validation.
let args = { p_action:'save', p_actor_id:other, p_id:first.id, p_expected_version:3, p_employee_name:'Fixture', p_position:null, p_commencement_date:null, p_staff_user_id:null, p_template_version:'staff-induction-2026-12-v1', p_template_item_ids:null, p_answers:savedAgain.answers };
assert.equal((await rpc('ec_mutate_staff_induction_checklist',args)).error.code,'42501');
assert.equal((await rpc('ec_mutate_staff_induction_checklist',{...args,p_actor_id:blocked})).error.code,'42501');
assert.equal((await rpc('ec_mutate_staff_induction_checklist',{...args,p_actor_id:manager,p_answers:{...savedAgain.answers,'not-real':entry()}})).error.code,'22023');
assert.equal((await rpc('ec_mutate_staff_induction_checklist',{...args,p_actor_id:manager,p_answers:{...savedAgain.answers,[ids[0]]:entry({date:'2026-02-30'})}})).error.code,'22023');
assert.equal((await rpc('ec_mutate_staff_induction_checklist',{...args,p_actor_id:manager,p_answers:{...savedAgain.answers,[ids[0]]:entry({link:'http://example.test'})}})).error.code,'22023');
await db.query('update public.staff_induction_checklists set template_version=$1 where id=$2', ['fixture-older-version',first.id]);
response = await json(await api.POST(post(save(savedAgain))));
assert.equal(response.status,409); assert.equal(response.body.code,'TEMPLATE_VERSION_MISMATCH');
await db.query('update public.staff_induction_checklists set template_version=$1 where id=$2', ['staff-induction-2026-12-v1',first.id]);
actor = manager2;
response = await json(await api.POST(post(save(savedAgain,{...savedAgain.answers,[ids[1]]:entry({done:true})}))));
assert.equal(response.status,200); const newest = response.body.record; assert.equal(newest.updated_by,manager2);
assert.equal((await scalar('select count(*)::int as n from public.staff_induction_checklist_audit where checklist_id=$1',[first.id])).n,4);
assert.equal((await scalar('select count(*)::int as n from public.staff_progress where marker=$1',['legacy data'])).n,1);

// The actual editor serializes all rows, including untouched false/null entries.
const allAnswers = Object.fromEntries(ids.map(id => [id, entry()]));
allAnswers[ids[2]] = entry({notes:'Line one\nLine two — synthetic', link:'https://example.test/?q=sample'});
response = await json(await api.POST(post(save(second,allAnswers))));
assert.equal(response.status,200); assert.deepEqual(response.body.record.answers,allAnswers);
assert.deepEqual((await json(await api.GET(req(`?id=${first.id}`)))).body.record.answers,newest.answers);
response = await json(await api.POST(post(create('Same synthetic account',staff))));
assert.equal(response.status,201); assert.notEqual(response.body.record.id,second.id);
assert.deepEqual(response.body.record.answers,{});

// Only the server's authenticated primary-admin decision may override the
// WHS visibility override checked inside the privileged database function.
actor = blocked; primary = true;
response = await json(await api.POST(post(create('Primary fixture'))));
assert.equal(response.status,201); assert.equal(response.body.record.created_by,blocked);
primary = false; actor = manager2;

// Audit failure must roll back record changes, including version and timestamp.
await db.exec("create function public.fail_induction_audit() returns trigger language plpgsql as $$ begin raise exception 'test audit failure'; end; $$; create trigger fail_induction_audit before insert on public.staff_induction_checklist_audit for each row execute function public.fail_induction_audit();");
response = await json(await api.POST(post({...save(newest),employee_name:'Must Roll Back'})));
assert.equal(response.status,500); assert.doesNotMatch(JSON.stringify(response.body),/test audit failure/);
assert.equal(healthRows.at(-1).details.error_code,'INDUCTION_STORAGE_ERROR');
assert.equal(healthRows.at(-1).details.operation,'save');
assert.doesNotMatch(JSON.stringify(healthRows.at(-1)),/Must Roll Back|test audit failure|Synthetic/);
const after = (await json(await api.GET(req(`?id=${first.id}`)))).body.record;
assert.equal(after.employee_name,newest.employee_name); assert.equal(after.version,newest.version); assert.deepEqual(after.answers,newest.answers);
assert.equal((await api.POST(post(create('Rollback creation')))).status,500);
assert.equal((await scalar('select count(*)::int as n from public.staff_induction_checklists')).n,4);
await db.close();
delete globalThis.__inductionTest;
console.log('Induction backend tests passed: in-memory PostgreSQL migration/reapplication, ACL/RLS, authenticated WHS-admin gate, validation, pagination, account checks, independent records, optimistic conflict/no silent overwrite, actor/audit, rollback and legacy-data preservation.');
