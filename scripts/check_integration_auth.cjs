/* NAV-AC-04: isolated real handlers/domain SQL. No network, live writes or browser. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('@babel/parser');
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
function load(file, scope = {}) {
  const source = read(file);
  const parsed = parser.parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const code = parsed.program.body.map((node) => {
    if (node.type === 'ImportDeclaration') return '';
    if (node.type === 'ExportNamedDeclaration') node = node.declaration;
    return node ? source.slice(node.start, node.end) : '';
  }).join('\n');
  const context = vm.createContext({ Response, Request, console: { error() {} }, process: { env: {} }, ...scope });
  vm.runInContext(code, context, { filename: file });
  return context;
}
const helper = load('lib/server/passwordCompletion.js');
const sql = vm.runInContext('PASSWORD_COMPLETION_MIGRATION_SQL', helper);
assert.equal(read('sql/2026-12-11-password-completion.sql').split('\n').slice(2).join('\n').trim(), sql.trim(), 'Prepared release SQL must equal the exact offline-tested server contract.');
const userId = '10000000-0000-4000-8000-000000000001';
const otherId = '10000000-0000-4000-8000-000000000002';
const outsiderId = '10000000-0000-4000-8000-000000000003';
const email = 'worker@ecologyconsulting.au';
let groups = 0;
function pass(label) { groups += 1; console.log(`PASS ${label}`); }
async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users(id uuid primary key, email text, encrypted_password text,
        raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}',
        updated_at timestamptz default now());
      create table auth.audit_log_entries(id uuid primary key default gen_random_uuid(),
        payload jsonb, created_at timestamptz default now());
    `);
    const insertUser = async (id, flagged = true) => db.query(
      'insert into auth.users(id,email,encrypted_password,raw_app_meta_data) values($1,$2,$3,$4::jsonb)',
      [id, id === userId ? email : 'other@ecologyconsulting.au', 'temporary-password-hash', JSON.stringify({ must_change_password: flagged, portal_access: 'staff', unrelated_key: 'preserved' })],
    );
    await insertUser(userId); // Legacy account present before migration: no backfilled proof.
    await db.exec(sql);
    await db.exec(sql); // Reviewed migration is repeatable and does not erase evidence.
    await insertUser(otherId);
    await insertUser(outsiderId);
    const metadata = async (id = userId) => (await db.query('select raw_app_meta_data from auth.users where id=$1', [id])).rows[0]?.raw_app_meta_data;
    const audit = async (action, actor = userId, extra = {}) => db.query(
      'insert into auth.audit_log_entries(payload) values($1::jsonb)',
      [JSON.stringify({ action, actor_id: actor, ...extra })],
    );
    const passwordUpdate = async (id = userId, hash = 'genuinely-changed-password-hash', success = true) => {
      await db.exec('begin');
      try {
        await db.query('update auth.users set encrypted_password=$2,updated_at=now() where id=$1', [id, hash]);
        await audit('user_updated_password', id);
        await audit('user_modified', id);
        if (!success) throw new Error('synthetic Auth transaction failure');
        await db.exec('commit');
      } catch (error) {
        await db.exec('rollback');
        if (success) throw error;
      }
    };
    let rpcCalls = 0, authCalls = 0;
    let options = {};
    const admin = {
      rpc: async (name, parameters) => {
        rpcCalls += 1;
        assert.equal(name, 'portal_complete_password_change');
        assert.deepEqual(Object.keys(parameters), ['p_user_id']);
        if (options.rpcThrows) throw new Error('offline');
        if (options.rpcError) return { data: null, error: { code: options.rpcError } };
        if (options.malformed) return { data: { ok: 'true' }, error: null };
        try {
          const result = await db.query('select public.portal_complete_password_change($1) as result', [parameters.p_user_id]);
          return { data: result.rows[0].result, error: null };
        } catch (error) { return { data: null, error: { code: error.code } }; }
      },
      auth: { admin: { updateUserById() { assert.fail('standalone flag update must never be called'); } } },
    };
    const route = load('app/api/clear-password-flag/route.js', {
      completeVerifiedPasswordChange: helper.completeVerifiedPasswordChange,
      process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://fake.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' } },
      createClient: (_, key, config) => {
        assert.equal(config.auth.persistSession, false);
        assert.equal(config.auth.autoRefreshToken, false);
        if (key === 'service') return admin;
        return { auth: { getUser: async (token) => {
          authCalls += 1;
          if (options.authThrows) throw new Error('offline');
          if (token !== 'verified-token') return { data: null, error: { message: 'invalid' } };
          return { data: { user: { id: options.identity || userId, email, app_metadata: await metadata(options.identity || userId) } }, error: null };
        } } };
      },
    });
    const call = (body, token = 'verified-token') => route.POST(new Request('https://portal.invalid/api/clear-password-flag', {
      method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {},
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    let response = await call({ userId: otherId, email: 'other@ecologyconsulting.au', passwordSaved: true, password_changed_at: '2099-01-01', must_change_password: false });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'PASSWORD_CHANGE_NOT_VERIFIED');
    assert.equal((await metadata()).must_change_password, true);
    assert.equal((await metadata(otherId)).must_change_password, true);
    pass('actual POST rejects direct clear and forged client proof/target; legacy and newly issued flags remain set');

    await db.query("update auth.users set raw_user_meta_data=$2::jsonb,updated_at='2099-01-01' where id=$1", [userId, JSON.stringify({ must_change_password: false, password_updated_at: '2099-01-01', passwordSaved: true })]);
    await audit('user_modified');
    await audit('login');
    await audit(undefined); // Missing action must not become proof through SQL NULL logic.
    await audit('user_updated_password', otherId);
    await audit('user_updated_password', userId, { traits: { user_id: otherId } });
    await audit('user_updated_password', 'not-a-uuid');
    assert.equal((await call()).status, 403);
    await passwordUpdate(userId, 'failed-transaction-hash', false);
    assert.equal((await call()).status, 403);
    assert.equal((await metadata()).must_change_password, true);
    pass('metadata/timestamps/login/other actor/malformed audit are not proof; rolled-back Auth update cannot clear');

    const beforeAuth = authCalls, beforeRpc = rpcCalls;
    assert.equal((await call(undefined, '')).status, 401);
    assert.equal(authCalls, beforeAuth); assert.equal(rpcCalls, beforeRpc);
    assert.equal((await call(undefined, 'unverified-token')).status, 401);
    assert.equal(rpcCalls, beforeRpc);
    pass('missing and invalid bearer tokens cannot invoke completion');

    await passwordUpdate();
    // A benign user-profile update after the password save does not discard proof.
    await db.query("update auth.users set raw_user_meta_data='{\"name\":\"Worker\"}',updated_at=now() where id=$1", [userId]);
    await audit('user_modified');
    await db.exec(sql); // Re-running installation must preserve a pending completion.
    await db.exec(`create function public.reject_completion_write() returns trigger language plpgsql as $$begin
      if NEW.raw_app_meta_data->>'must_change_password'='false' then raise exception 'synthetic write failure'; end if;
      return NEW; end;$$;
      create trigger reject_completion_write before update on auth.users for each row execute function public.reject_completion_write();`);
    response = await call();
    assert.equal(response.status, 500);
    assert.equal((await response.json()).code, 'PASSWORD_COMPLETION_FAILED');
    assert.equal((await metadata()).must_change_password, true);
    await db.exec('drop trigger reject_completion_write on auth.users');
    response = await call({ userId: otherId });
    assert.equal(response.status, 200); assert.equal((await response.json()).ok, true);
    assert.equal((await metadata()).must_change_password, false);
    assert.equal((await metadata()).unrelated_key, 'preserved');
    assert.equal((await metadata(otherId)).must_change_password, true);
    response = await call();
    assert.equal(response.status, 200); assert.equal((await response.json()).alreadyComplete, true);
    pass('successful password update completes only the token user; write failure retains flag/evidence; completion retry is idempotent');

    // Simulate a repeated administrator temporary-password issuance while true.
    await db.query("update auth.users set encrypted_password='second-temporary-hash',raw_app_meta_data=raw_app_meta_data||'{\"must_change_password\":true}'::jsonb where id=$1", [userId]);
    assert.equal((await call()).status, 403);
    await passwordUpdate(userId, 'second-user-password-hash');
    await db.query("update auth.users set encrypted_password='third-temporary-hash' where id=$1", [userId]);
    await audit('user_modified', outsiderId, { traits: { user_id: userId } });
    assert.equal((await call()).status, 403);
    // Even absent an administrator audit event, a password replacement invalidates proof.
    await passwordUpdate(userId, 'fourth-user-password-hash');
    await db.query("update auth.users set encrypted_password='unaudited-administrator-reset' where id=$1", [userId]);
    assert.equal((await call()).status, 403);
    // Actual successful update without PostgreSQL audit enabled stays fail-closed.
    await db.query("update auth.users set encrypted_password='unaudited-user-password' where id=$1", [userId]);
    assert.equal((await call()).status, 403);
    await passwordUpdate(userId, 'audited-recovery-password');
    assert.equal((await call()).status, 200);
    pass('new and repeated issuance invalidate old proof, including missing admin audit; recovery password update completes normally');

    await db.query("update auth.users set raw_app_meta_data=raw_app_meta_data||'{\"must_change_password\":true}'::jsonb where id=$1", [userId]);
    assert.equal((await call()).status, 403, 'reasserting mandatory flag after completion discards prior evidence');
    for (const code of ['PGRST202', '42883', '42501', '42P01']) {
      options = { rpcError: code };
      response = await call(); assert.equal(response.status, 503);
      assert.equal((await response.json()).code, 'PASSWORD_COMPLETION_SCHEMA_REQUIRED');
      assert.equal((await metadata()).must_change_password, true);
    }
    for (const fixture of [{ rpcError: 'XX000' }, { rpcThrows: true }, { malformed: true }, { authThrows: true }]) {
      options = fixture;
      response = await call(); assert.equal(response.status, 500);
      assert.equal((await metadata()).must_change_password, true);
    }
    options = { identity: '10000000-0000-4000-8000-000000009999' };
    assert.equal((await call()).status, 401);
    options = {};
    pass('missing migration/permissions and provider/malformed-response failures never clear a flag or report success');

    // Ordinary legacy recovery accounts with an absent flag must still satisfy
    // the provider's explicit false refresh check, without password proof.
    await db.query("update auth.users set raw_app_meta_data='{\"portal_access\":\"staff\"}' where id=$1", [outsiderId]);
    options = { identity: outsiderId };
    response = await call(); assert.equal(response.status, 200);
    assert.equal((await metadata(outsiderId)).must_change_password, false);
    assert.equal((await metadata(outsiderId)).portal_access, 'staff');
    assert.equal((await call()).status, 200);
    options = {};
    pass('ordinary recovery accounts with absent flags retain explicit-false completion compatibility and retry');

    for (const role of ['anon', 'authenticated']) {
      const permissions = (await db.query(`select
        has_function_privilege($1,'public.portal_complete_password_change(uuid)','execute') as rpc,
        has_table_privilege($1,'portal_auth_private.password_completion_evidence','insert') as evidence,
        has_table_privilege($1,'auth.audit_log_entries','insert') as audit`, [role])).rows[0];
      assert.equal(permissions.rpc, false); assert.equal(permissions.evidence, false); assert.equal(permissions.audit, false);
    }
    assert.equal((await db.query("select has_function_privilege('service_role','public.portal_complete_password_change(uuid)','execute') as allowed")).rows[0].allowed, true);
    pass('private evidence/audit writes and direct RPC execution are denied to browser roles; service-only RPC contract');

    let adminLookups = 0, serviceClients = 0;
    let flagged = true, adminMode = false;
    const serverAuth = load('lib/serverAuth.js', {
      process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://fake.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' } },
      isPrimaryAdministrator: () => adminMode,
      createClient: (_, key) => {
        if (key === 'anon') return { auth: { getUser: async () => ({ data: { user: { id: userId, email, app_metadata: { must_change_password: flagged } } }, error: null }) } };
        serviceClients += 1;
        return { from(table) { assert.equal(table, 'admin_emails'); return { select() { return this; }, ilike() { return this; }, async maybeSingle() { adminLookups += 1; return { data: adminMode ? { email } : null }; } }; } };
      },
    });
    const sessionRequest = new Request('https://portal.invalid/api/business', { headers: { Authorization: 'Bearer stale-JWT-with-flag-false' } });
    for (const mode of [false, true]) {
      adminMode = mode;
      const access = await serverAuth.requireSession(sessionRequest);
      assert.equal(access.error.status, 403);
      assert.equal((await access.error.json()).code, 'PASSWORD_CHANGE_REQUIRED');
    }
    assert.equal(adminLookups, 0); assert.equal(serviceClients, 0);
    flagged = false;
    assert.equal((await serverAuth.requireSession(sessionRequest)).isAdmin, true);
    adminMode = false;
    assert.equal((await serverAuth.requireSession(sessionRequest)).isAdmin, false);
    assert.equal((await serverAuth.requireSession(new Request('https://portal.invalid/api/business'))).error.status, 401);
    pass('shared requireSession denies flagged staff/primary admins before business access using fresh Auth state, without implicit sign-out');
    console.log(`Authentication integration passed: ${groups} groups. SQL is prepared, NOT applied; no live auth or browser was exercised.`);
  } finally { await db.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
