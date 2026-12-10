import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// This test uses only a new in-memory PostgreSQL instance and synthetic data.
// Nothing connects to Supabase or accesses an actual Storage service.
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const actor = id(1);
const missingActor = id(2);
const statuses = ['in_review', 'pending_approval', 'published', 'rejected', 'archived', 'superseded'];
const timestamp = '2026-01-02T03:04:05Z';
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => (await query(sql, params))[0];
const call = async (documentId, actorId = actor) =>
  (await one('select public.delete_governance_draft($1::uuid, $2::uuid) as result', [documentId, actorId])).result;
const migration = await readFile(new URL('../sql/2026-12-10-governance-draft-delete.sql', import.meta.url), 'utf8');

async function asRole(role, action) {
  // PGlite is a single-session database. Reset role even if the operation fails.
  await db.exec(`set role ${role}`);
  try { return await action(); } finally { await db.exec('reset role'); }
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create role unrelated;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key);
    create table storage.objects (id uuid primary key, bucket_id text not null, name text not null);
    create table public.policy_documents (
      id uuid primary key, created_by uuid references auth.users(id), doc_type text not null default 'policy',
      title text not null, category text not null default 'Field work', version text not null default '1.0',
      body text, document_link text, storage_path text, status text not null default 'draft'
        check (status in ('draft','in_review','pending_approval','published','rejected','archived','superseded')),
      consultation_starts_at timestamptz, submitted_for_approval_at timestamptz,
      approved_at timestamptz, published_at timestamptz,
      review_assigned_to uuid references auth.users(id), review_assigned_at timestamptz, review_completed_at timestamptz,
      supersedes_document_id uuid references public.policy_documents(id),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    );
    create table public.policy_document_versions (
      id uuid primary key, document_id uuid not null references public.policy_documents(id) on delete cascade,
      version text not null, status text not null, title text not null, body text, document_link text,
      storage_path text, changed_by uuid not null references auth.users(id), change_note text,
      recorded_at timestamptz not null default now()
    );
    create table public.policy_document_comments (id uuid primary key, document_id uuid not null references public.policy_documents(id) on delete cascade, body text not null);
    create table public.policy_acknowledgements (id uuid primary key, document_id uuid not null references public.policy_documents(id) on delete cascade);
    create table public.portal_events (id uuid primary key, source_table text, source_id uuid);
    create table public.admin_audit_log (
      id uuid primary key default gen_random_uuid(), actor_id uuid references auth.users(id) on delete set null,
      action text not null, entity_type text not null, entity_id uuid, resource_key text,
      before_data jsonb, after_data jsonb, reason text, created_at timestamptz not null default now()
    );
    grant usage on schema public to service_role;
    grant select on public.policy_documents, public.policy_document_versions, public.policy_document_comments,
      public.policy_acknowledgements, public.portal_events to service_role;
    grant delete, update on public.policy_documents to service_role;
    grant insert on public.admin_audit_log to service_role;
  `);
  await query('insert into auth.users(id) values ($1)', [actor]);
  // Run the file as-is, twice to ensure it can be safely reapplied.
  await db.exec(migration);
  await db.exec(migration);

  const signature = 'public.delete_governance_draft(uuid,uuid)';
  for (const role of ['anon', 'authenticated', 'unrelated']) {
    const privilege = await one('select has_function_privilege($1, $2, $3) as allowed', [role, signature, 'EXECUTE']);
    assert.equal(privilege.allowed, false, `${role} cannot execute`);
    await asRole(role, () => assert.rejects(call(id(999)), /permission denied for function/i));
  }
  assert.equal((await one('select has_function_privilege($1, $2, $3) as allowed', ['service_role', signature, 'EXECUTE'])).allowed, true);
  const publicAcl = await one(`select exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
    where p.oid = $1::regprocedure and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ) as allowed`, [signature]);
  assert.equal(publicAcl.allowed, false, 'PUBLIC cannot execute');

  const snapshots = async () => {
    const result = {};
    for (const table of ['policy_documents', 'policy_document_versions', 'policy_document_comments', 'policy_acknowledgements', 'portal_events', 'admin_audit_log']) {
      result[table] = (await one(`select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) as data from public.${table} t`)).data;
    }
    result.storage = (await one("select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) as data from storage.objects t")).data;
    return result;
  };
  const document = async (n, options = {}) => {
    const { status = 'draft', title = `Draft ${n}`, path = `private/${n}/source.pdf`, supersedes = null } = options;
    await query(`insert into public.policy_documents (id, created_by, title, status, body, document_link, storage_path, supersedes_document_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8)`, [id(n), actor, title, status, `Body ${n}`, `https://example.test/${n}`, path, supersedes]);
    return id(n);
  };
  const version = async (n, documentId, options = {}) => {
    const { status = 'draft', path = `private/versions/${n}.pdf`, at = timestamp } = options;
    await query(`insert into public.policy_document_versions (id,document_id,version,status,title,body,document_link,storage_path,changed_by,change_note,recorded_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [id(n), documentId, `v${n}`, status, `Version ${n}`, `Old body ${n}`, `https://example.test/v${n}`, path, actor, `Note ${n}`, at]);
  };
  const rpc = documentId => asRole('service_role', () => call(documentId));

  // Storage is represented by rows that the service role cannot modify. Keeping
  // rows (including shared paths) proves the SQL does not remove stored objects.
  await query("insert into storage.objects(id,bucket_id,name) values ($1,'governance-documents',$2),($3,'governance-documents',$4),($5,'governance-documents',$6)",
    [id(10), 'private/shared/source.pdf', id(11), 'private/versions/301.pdf', id(12), 'private/versions/302.pdf']);
  const storageBefore = (await snapshots()).storage;
  const first = await document(100, { path: 'private/shared/source.pdf', title: 'First deletable draft' });
  await version(302, first, { path: 'private/versions/302.pdf', at: '2026-01-03T00:00:00Z' });
  await version(301, first, { path: 'private/versions/301.pdf', at: '2026-01-02T00:00:00Z' });
  await version(303, first, { path: 'private/shared/source.pdf', at: '2026-01-02T00:00:00Z' });
  const originalDoc = (await one('select to_jsonb(d) as value from public.policy_documents d where id=$1', [first])).value;
  const originalVersions = (await one("select jsonb_agg(to_jsonb(v) order by v.recorded_at,v.id) as value from public.policy_document_versions v where document_id=$1", [first])).value;
  const firstResult = await rpc(first);
  assert.deepEqual(firstResult, { id: first, title: 'First deletable draft', status: 'deleted' });
  assert.equal((await query('select id from public.policy_documents where id=$1', [first])).length, 0);
  assert.equal((await query('select id from public.policy_document_versions where document_id=$1', [first])).length, 0, 'draft versions cascade');
  const firstAudit = await one('select actor_id,action,entity_type,entity_id,resource_key,before_data,after_data,reason from public.admin_audit_log where entity_id=$1', [first]);
  assert.equal(firstAudit.actor_id, actor);
  assert.equal(firstAudit.action, 'governance.draft_deleted');
  assert.equal(firstAudit.entity_type, 'policy_document');
  assert.equal(firstAudit.entity_id, first);
  assert.equal(firstAudit.resource_key, 'admin.internal_governance');
  assert.deepEqual(firstAudit.before_data, { document: originalDoc, versions: originalVersions }, 'full document and sorted version snapshots');
  assert.equal(firstAudit.before_data.document.storage_path, 'private/shared/source.pdf');
  assert.deepEqual(firstAudit.before_data.versions.map(v => v.storage_path), ['private/versions/301.pdf', 'private/shared/source.pdf', 'private/versions/302.pdf']);
  assert.deepEqual(firstAudit.after_data, { removed_from_register: true, private_storage_retained: true });
  assert.match(firstAudit.reason, /deleted.*draft/i);

  // Independent calls simulate the handler's multi-selection: shared files and an
  // approved document that refers to the same path must remain untouched.
  const shared = await document(104, { status: 'published', path: 'private/shared/source.pdf' });
  const second = await document(101, { path: 'private/shared/source.pdf' });
  const third = await document(102);
  await version(304, third);
  const unselected = await document(103, { path: 'private/shared/source.pdf' });
  await version(305, unselected);
  const beforeMulti = await snapshots();
  assert.deepEqual([(await rpc(second)).status, (await rpc(third)).status], ['deleted', 'deleted']);
  const afterMulti = await snapshots();
  for (const docId of [second, third]) {
    const audit = afterMulti.admin_audit_log.find(row => row.entity_id === docId);
    assert.deepEqual(audit.before_data.document, beforeMulti.policy_documents.find(row => row.id === docId));
    assert.deepEqual(audit.before_data.versions, beforeMulti.policy_document_versions.filter(row => row.document_id === docId));
  }
  assert.deepEqual(afterMulti.policy_documents, beforeMulti.policy_documents.filter(row => ![second, third].includes(row.id)));
  assert.deepEqual(afterMulti.policy_document_versions, beforeMulti.policy_document_versions.filter(row => ![second, third].includes(row.document_id)));
  assert.equal(afterMulti.admin_audit_log.length, beforeMulti.admin_audit_log.length + 2);
  assert.equal(afterMulti.policy_document_versions.find(row => row.document_id === unselected).id, id(305));
  assert.equal((await query('select id from public.policy_documents where id=$1', [shared])).length, 1);
  assert.deepEqual((await snapshots()).storage, storageBefore);

  // All refusals must leave every table, including audit and storage, unchanged.
  async function refused(documentId, pattern) {
    const before = await snapshots();
    const result = await rpc(documentId);
    assert.equal(result.id, documentId);
    assert.equal(result.status, 'error');
    assert.match(result.message, pattern);
    assert.deepEqual(await snapshots(), before, `refusal for ${documentId} did not mutate any data`);
  }
  await refused(id(999), /not found/i);
  await refused(first, /not found/i);
  for (let i = 0; i < statuses.length; i++) {
    const doc = await document(120 + i, { status: statuses[i] });
    await refused(doc, /only drafts/i);
  }
  const protectedColumns = [
    'consultation_starts_at', 'submitted_for_approval_at', 'approved_at', 'published_at',
    'review_assigned_to', 'review_assigned_at', 'review_completed_at',
  ];
  for (let i = 0; i < protectedColumns.length; i++) {
    const doc = await document(140 + i);
    const column = protectedColumns[i];
    await query(`update public.policy_documents set ${column}=$2 where id=$1`, [doc, column === 'review_assigned_to' ? actor : timestamp]);
    await refused(doc, /history.*retained/i);
  }
  const commentDoc = await document(160);
  await query("insert into public.policy_document_comments(id,document_id,body) values ($1,$2,'A comment')", [id(400), commentDoc]);
  await refused(commentDoc, /history.*retained/i);
  const ackDoc = await document(161);
  await query('insert into public.policy_acknowledgements(id,document_id) values ($1,$2)', [id(401), ackDoc]);
  await refused(ackDoc, /history.*retained/i);
  const eventDoc = await document(162);
  await query("insert into public.portal_events(id,source_table,source_id) values ($1,'policy_documents',$2)", [id(402), eventDoc]);
  await refused(eventDoc, /history.*retained/i);
  for (let i = 0; i < statuses.length; i++) {
    const doc = await document(170 + i);
    await version(410 + i, doc, { status: statuses[i] });
    await refused(doc, /history.*retained/i);
  }
  const parent = await document(180);
  const child = await document(181, { supersedes: parent });
  await refused(parent, /history.*retained/i);
  assert.equal((await rpc(child)).status, 'deleted', 'outgoing supersedes link alone does not block deleting an unused revision');
  assert.equal((await rpc(parent)).status, 'deleted', 'removing an unused child clears the dependent restriction');
  const unrelatedEventDoc = await document(182);
  await query("insert into public.portal_events(id,source_table,source_id) values ($1,'other_table',$2),($3,'policy_documents',$4)", [id(403), unrelatedEventDoc, id(404), id(999)]);
  assert.equal((await rpc(unrelatedEventDoc)).status, 'deleted', 'only events with matching table and ID block deletion');

  // Actor foreign-key failure, explicit audit failure, and a failure *after* the
  // audit insert each roll back the document, versions, and audit together.
  const rollbackDoc = await document(190, { path: 'private/shared/source.pdf' });
  await version(490, rollbackDoc);
  for (const [docId, actorId, pattern] of [[null, actor, /required/i], [rollbackDoc, null, /required/i], [rollbackDoc, missingActor, /foreign key/i]]) {
    const before = await snapshots();
    await assert.rejects(() => asRole('service_role', () => call(docId, actorId)), pattern);
    assert.deepEqual(await snapshots(), before, 'invalid arguments or actor roll back');
  }
  await db.exec(`create function public.fixture_fail_audit() returns trigger language plpgsql as $$
    begin raise exception 'fixture audit failure'; end $$;
    create trigger fixture_fail_audit before insert on public.admin_audit_log for each row execute function public.fixture_fail_audit();`);
  let before = await snapshots();
  await assert.rejects(() => rpc(rollbackDoc), /fixture audit failure/i);
  assert.deepEqual(await snapshots(), before, 'failed audit rolls back the operation');
  await db.exec('drop trigger fixture_fail_audit on public.admin_audit_log');
  await db.exec(`create function public.fixture_fail_delete() returns trigger language plpgsql as $$
    begin raise exception 'fixture delete failure'; end $$;
    create trigger fixture_fail_delete before delete on public.policy_documents for each row execute function public.fixture_fail_delete();`);
  before = await snapshots();
  await assert.rejects(() => rpc(rollbackDoc), /fixture delete failure/i);
  assert.deepEqual(await snapshots(), before, 'failed deletion rolls back the already-inserted audit');
  await db.exec('drop trigger fixture_fail_delete on public.policy_documents');
  assert.equal((await rpc(rollbackDoc)).status, 'deleted');
  assert.deepEqual((await snapshots()).storage, storageBefore);

  // Load the actual route module, replacing only its imported auth functions as
  // in check_governance_review_bulk.mjs. The DELETE function itself is unaltered.
  let route = await readFile(new URL('../app/api/internal-governance/route.js', import.meta.url), 'utf8');
  const authImport = 'import { requireSession, serverError } from "../../../lib/serverAuth";';
  const visibilityImport = 'import { requirePortalResource } from "../../../lib/portalVisibility";';
  assert(route.includes(authImport) && route.includes(visibilityImport), 'route test must mock the actual imports');
  route = route.replace(authImport, 'const { requireSession, serverError } = globalThis.__governanceDraftDeleteTest;')
    .replace(visibilityImport, 'const { requirePortalResource } = globalThis.__governanceDraftDeleteTest;');
  let config = {};
  let operations = [];
  let storageAccesses = 0;
  const admin = {
    async rpc(name, params) {
      operations.push(['rpc', name, params]);
      if (config.rpc) return config.rpc(name, params);
      return { data: { id: params.p_document_id.toLowerCase(), title: 'Test draft', status: 'deleted' }, error: null };
    },
    from() { throw Error('DELETE must not directly access database tables'); },
    get storage() { storageAccesses++; throw Error('DELETE must not access Storage'); },
  };
  globalThis.__governanceDraftDeleteTest = {
    async requireSession() {
      operations.push(['session']);
      return config.sessionError ? { error: config.sessionError } : { isAdmin: config.isAdmin !== false, user: { id: actor }, admin };
    },
    async requirePortalResource(access, resource) {
      operations.push(['resource', resource]);
      assert.equal(access.admin, admin);
      return config.denied ? Response.json({ error: 'Forbidden' }, { status: 403 }) : null;
    },
    serverError: error => Response.json({ error: error.message }, { status: 500 }),
  };
  try {
    const { DELETE } = await import(`data:text/javascript;base64,${Buffer.from(route).toString('base64')}`);
    async function request(body, settings = {}, raw = false) {
      config = settings; operations = [];
      const response = await DELETE(new Request('http://local/api/internal-governance', {
        method: 'DELETE', headers: { 'content-type': 'application/json' }, body: raw ? body : JSON.stringify(body),
      }));
      return { response, body: await response.json(), operations: structuredClone(operations) };
    }
    const firstId = id(0xabcdef);
    const secondId = id(0xabcdee);
    let out = await request({ ids: [firstId] }, { sessionError: Response.json({ error: 'Unauthenticated' }, { status: 401 }) });
    assert.equal(out.response.status, 401);
    assert.deepEqual(out.operations, [['session']]);
    out = await request({ ids: [firstId] }, { isAdmin: false });
    assert.equal(out.response.status, 403);
    assert.match(out.body.error, /administrators only/i);
    assert.deepEqual(out.operations, [['session']]);
    out = await request({ ids: [firstId] }, { denied: true });
    assert.equal(out.response.status, 403);
    assert.deepEqual(out.operations, [['session'], ['resource', 'admin.internal_governance']]);

    const invalidBodies = [null, {}, { ids: null }, { ids: [] }, { ids: 'not-an-array' },
      { ids: ['not-a-uuid'] }, { ids: [42] }, { ids: [null] }, { ids: [` ${firstId}`] },
      { ids: [firstId, firstId] }, { ids: [firstId, firstId.toUpperCase()] },
      { ids: Array.from({ length: 51 }, (_, i) => id(1000 + i)) }];
    for (const body of invalidBodies) {
      out = await request(body);
      assert.equal(out.response.status, 400, `invalid request ${JSON.stringify(body)}`);
      assert.deepEqual(out.operations, [['session'], ['resource', 'admin.internal_governance']]);
    }
    out = await request('{broken', {}, true);
    assert.equal(out.response.status, 400);
    assert.match(out.body.error, /choose the drafts/i);
    assert.deepEqual(out.operations, [['session'], ['resource', 'admin.internal_governance']]);

    out = await request({ ids: [firstId.toUpperCase()] });
    assert.equal(out.response.status, 200);
    assert.equal(out.response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(out.body.results, [{ id: firstId, title: 'Test draft', status: 'deleted' }]);
    assert.deepEqual(out.operations, [['session'], ['resource', 'admin.internal_governance'], ['rpc', 'delete_governance_draft', { p_document_id: firstId.toUpperCase(), p_actor_id: actor }]]);

    out = await request({ ids: [firstId, secondId] }, { rpc: async (_name, params) => ({ data: params.p_document_id === firstId
      ? { id: firstId, title: 'One', status: 'deleted' }
      : { id: secondId, title: 'Two', status: 'error', message: 'Controlled history retained.' }, error: null }) });
    assert.equal(out.response.status, 200);
    assert.equal(out.response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(out.body.results, [{ id: firstId, title: 'One', status: 'deleted' }, { id: secondId, title: 'Two', status: 'error', message: 'Controlled history retained.' }]);
    assert.deepEqual(out.operations.filter(op => op[0] === 'rpc').map(op => op[2]), [
      { p_document_id: firstId, p_actor_id: actor }, { p_document_id: secondId, p_actor_id: actor },
    ]);

    const fiftyIds = Array.from({ length: 50 }, (_, i) => id(2000 + i));
    out = await request({ ids: fiftyIds });
    assert.equal(out.response.status, 200);
    assert.equal(out.body.results.length, 50);
    assert.deepEqual(out.body.results.map(result => result.id), fiftyIds);
    assert.equal(out.operations.filter(op => op[0] === 'rpc').length, 50);
    assert.equal(out.response.headers.get('cache-control'), 'no-store');

    // Errors, exceptions, empty/mismatched/unrecognised RPC replies are never
    // reported as success, and later selected IDs are still attempted.
    const oldConsoleError = console.error;
    const logs = [];
    console.error = (...args) => logs.push(args);
    try {
      for (const result of [
        { data: null, error: { message: 'secret DB failure' } },
        { data: null, error: null },
        { data: { id: secondId, status: 'deleted' }, error: null },
        { data: { id: firstId, status: 'unexpected' }, error: null },
        new Error('network failed'),
      ]) {
        out = await request({ ids: [firstId, secondId] }, { rpc: async (_name, params) => {
          if (params.p_document_id === secondId) return { data: { id: secondId, status: 'deleted' }, error: null };
          if (result instanceof Error) throw result;
          return result;
        } });
        assert.equal(out.response.status, 200);
        assert.equal(out.response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(out.body.results[0], { id: firstId, status: 'error', message: 'Could not confirm deletion. Refresh the register before trying again.' });
        assert.deepEqual(out.body.results[1], { id: secondId, status: 'deleted' });
        assert.equal(out.operations.filter(op => op[0] === 'rpc').length, 2);
        assert(!JSON.stringify(out.body).includes('secret DB failure'));
      }
      assert.equal(logs.length, 2, 'only explicit RPC errors and exceptions are logged');
    } finally { console.error = oldConsoleError; }

    // End-to-end offline: the unmodified handler calls the actual migrated SQL
    // through a Supabase-shaped RPC adapter running as service_role.
    const apiDelete = await document(220, { path: 'private/shared/source.pdf' });
    await version(520, apiDelete, { path: 'private/versions/301.pdf' });
    const apiRefuse = await document(221, { status: 'published', path: 'private/shared/source.pdf' });
    out = await request({ ids: [apiDelete, apiRefuse] }, { rpc: async (name, params) => {
      assert.equal(name, 'delete_governance_draft');
      return { data: await asRole('service_role', () => call(params.p_document_id, params.p_actor_id)), error: null };
    } });
    assert.equal(out.response.status, 200);
    assert.equal(out.response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(out.body.results.map(result => result.status), ['deleted', 'error']);
    assert.deepEqual(out.body.results.map(result => result.id), [apiDelete, apiRefuse]);
    assert.equal((await query('select id from public.policy_documents where id=$1', [apiDelete])).length, 0);
    assert.equal((await query('select id from public.policy_documents where id=$1', [apiRefuse])).length, 1);
    const apiAudit = await one('select before_data from public.admin_audit_log where entity_id=$1', [apiDelete]);
    assert.equal(apiAudit.before_data.document.storage_path, 'private/shared/source.pdf');
    assert.equal(apiAudit.before_data.versions[0].storage_path, 'private/versions/301.pdf');
    assert.equal(storageAccesses, 0, 'DELETE handler never accesses Storage');
    assert.deepEqual((await snapshots()).storage, storageBefore, 'no stored object is deleted');
  } finally { delete globalThis.__governanceDraftDeleteTest; }

  // Stable, minimal checks only: selection is restricted to visible drafts,
  // deletion is admin-only, and selected IDs go to the governance DELETE API.
  const ui = await readFile(new URL('../components/InternalGovernance.js', import.meta.url), 'utf8');
  assert.match(ui, /isAdmin\s*&&\s*folder\s*===\s*["']management["'][\s\S]{0,160}document\.status\s*===\s*["']draft["']/);
  assert.match(ui, /api\(["']DELETE["']\s*,\s*\{\s*ids:/);
  assert.match(ui, /onClick=\{deleteSelectedDrafts\}/);

  console.log('PASS governance draft deletion: actual PGlite migration/RPC, complete audit snapshots and retained storage, all status/history guards, role ACLs and rollback; real DELETE auth, validation, mixed/error results, no-store, no Storage access and offline end-to-end wiring.');
} finally {
  await db.close();
}
