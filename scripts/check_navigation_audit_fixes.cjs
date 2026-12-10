/* Targeted, offline regression checks. No browser, credentials, network or live writes. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const React = require('react');
const renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup;
const babel = require('next/dist/compiled/babel/core');
const parser = require('@babel/parser');
const postcss = require('postcss');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const files = ['components/OnboardingWorkbook.js', 'lib/AuthProvider.js', 'components/WorkspaceNav.js', 'components/PortalVisibilityManager.js', 'app/api/portal-visibility/route.js', 'app/api/admin/portal-management/route.js', 'components/PortalManagement.js', 'components/StaffNotifications.js', 'app/login/page.js', 'app/change-password/page.js', 'app/reset-password/page.js'];
const sources = Object.fromEntries(files.map((file) => [file, read(file)]));
const parse = (source) => parser.parse(source, { sourceType: 'module', plugins: ['jsx'] });
const walk = (node, predicate, result = []) => {
  if (!node || typeof node !== 'object') return result;
  if (predicate(node)) result.push(node);
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'start', 'end', 'extra'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach((child) => walk(child, predicate, result));
    else if (value && typeof value === 'object') walk(value, predicate, result);
  }
  return result;
};
const slice = (source, node) => source.slice(node.start, node.end);
function declaration(source, name) {
  const nodes = walk(parse(source), (node) => node.type === 'VariableDeclarator' && node.id.name === name);
  assert.equal(nodes.length, 1, `unique ${name} declaration`);
  return nodes[0];
}
function callback(source, name) {
  const init = declaration(source, name).init;
  return slice(source, init.type === 'CallExpression' ? init.arguments[0] : init);
}
function evaluate(code, scope = {}) {
  return vm.runInNewContext(`(${code})`, { URL, URLSearchParams, Response, console: { error() {}, warn() {} }, ...scope });
}
function moduleCode(source) {
  return parse(source).program.body.map((node) => {
    if (node.type === 'ImportDeclaration') return '';
    if (node.type === 'ExportNamedDeclaration') return node.declaration ? slice(source, node.declaration) : '';
    return slice(source, node);
  }).join('\n');
}
function apiModule(source, scope) {
  const context = vm.createContext({ URL, URLSearchParams, Response, process: { env: {} }, console: { error() {}, warn() {} }, ...scope });
  vm.runInContext(moduleCode(source), context);
  return context;
}
let stateIndex = 0, stateOverrides = {}, authFixture = {};
const renderReact = {
  ...React,
  useState(initial) { const index = stateIndex++; return [Object.hasOwn(stateOverrides, index) ? stateOverrides[index] : typeof initial === 'function' ? initial() : initial, () => {}]; },
  useEffect() {},
  useMemo(fn) { return fn(); },
  useCallback(fn) { return fn; },
  useRef(value) { return { current: value }; },
};
function componentModule(file, extra = '') {
  const loaded = new Module(path.join(root, file), module);
  loaded.filename = path.join(root, file);
  loaded.paths = Module._nodeModulePaths(path.dirname(loaded.filename));
  const original = loaded.require.bind(loaded);
  loaded.require = (spec) => {
    if (spec === 'react') return renderReact;
    if (spec.startsWith('@babel/runtime/')) return original('next/dist/compiled/' + spec);
    if (spec === 'next/navigation') return { useRouter: () => ({ replace() {} }) };
    if (spec === 'next/link') return { __esModule: true, default: (props) => React.createElement('a', props) };
    if (spec.endsWith('AuthProvider')) return { useAuth: () => authFixture };
    if (spec.endsWith('supabaseClient')) return { supabase: {}, isSupabaseConfigured: true };
    if (spec.endsWith('PortalManagement')) return { __esModule: true, default: () => React.createElement('div', { 'data-management-mounted': 'true' }) };
    if (spec.startsWith('./') || spec.startsWith('../lib/')) return new Proxy({ __esModule: true, default: () => null }, { get: (target, key) => Object.hasOwn(target, key) ? target[key] : () => null });
    return original(spec);
  };
  const code = babel.transformSync(read(file) + extra, { presets: [['next/babel', { 'preset-env': { modules: 'commonjs' } }]], filename: loaded.filename, babelrc: false, configFile: false }).code;
  loaded._compile(code, loaded.filename);
  return loaded.exports;
}
function rendered(Component, states = {}, fixture = {}, props = {}) {
  stateIndex = 0; stateOverrides = states; authFixture = fixture;
  return renderToStaticMarkup(React.createElement(Component, props));
}
let groups = 0;
function pass(label) { groups += 1; console.log(`PASS ${label}`); }
const workbook = sources['components/OnboardingWorkbook.js'];
const auth = sources['lib/AuthProvider.js'];
const visibilitySource = sources['app/api/portal-visibility/route.js'];
const registry = read('lib/portalVisibility.js');
const css = read('app/globals.css');

async function main() {
  files.forEach((file) => parse(sources[file]));
  postcss.parse(css);
  pass('all 11 assigned JavaScript files and global CSS parse');

  const store = new Map([['ec_portal', 'admin'], ['ec-admin-portal-location', 'adminprojects'], ['ec-staff-portal-location', 'ldlibrary']]);
  const window = { location: { search: '?portal=staff&workspace=staffforms', href: 'https://portal.invalid/?portal=staff&workspace=staffforms' }, localStorage: { getItem: (key) => store.get(key) || null, setItem: (key, value) => store.set(key, value) }, history: { state: null, replaceState: (_, __, url) => { window.location.href = url; window.location.search = new URL(url).search; } } };
  const helperNodes = parse(workbook).program.body.filter((node) => (node.type === 'VariableDeclaration' && node.declarations.some((item) => ['PORTAL_WORKSPACE_MODES', 'LEGACY_WORKSPACE_MODES'].includes(item.id.name))) || (node.type === 'FunctionDeclaration' && node.id.name === 'resolvePortalWorkspace'));
  const helperScope = vm.createContext({ window, URLSearchParams });
  vm.runInContext(helperNodes.map((node) => slice(workbook, node)).join('\n'), helperScope);
  const resolve = helperScope.resolvePortalWorkspace;
  assert.equal(resolve('staff', true), 'staffforms');
  assert.equal(resolve('admin', true), 'adminprojects');
  window.location.search = '?portal=admin&workspace=adminprojects';
  assert.equal(resolve('admin', true), 'adminprojects');
  assert.equal(resolve('staff', true), 'ldlibrary');
  window.location.search = '?portal=staff&workspace=staffprojects';
  assert.equal(resolve('staff', true), 'ldlibrary', 'unsupported workspace falls back to a valid saved workspace');
  window.location.search = '?mode=portalmgmt';
  assert.equal(resolve('admin', true), 'portalmgmt', 'legacy event contract preserved');
  window.location.search = '?portal=admin&workspace=adminprojects';
  const modeExpression = slice(workbook, declaration(workbook, 'mode').init);
  const nextMode = evaluate(modeExpression, { workspaceLocation: { portal: 'admin', mode: 'adminprojects' }, activePortal: 'staff', resolvePortalWorkspace: resolve });
  assert.equal(nextMode, 'ldlibrary');
  const persistence = walk(parse(workbook), (node) => node.type === 'CallExpression' && node.callee.name === 'useEffect').find((node) => slice(workbook, node.arguments[0]).includes('window.localStorage.setItem(portalLocationKey, nextMode)'));
  let location;
  evaluate(slice(workbook, persistence.arguments[0]), { window, mode: nextMode, activePortal: 'staff', workspaceLocation: { portal: 'admin', mode: 'adminprojects' }, portalHomeMode: 'staffhome', portalLocationKey: 'ec-staff-portal-location', PORTAL_WORKSPACE_MODES: { staff: new Set(['staffhome', 'ldlibrary']) }, setWorkspaceLocation: (value) => { location = value; } })();
  assert.equal(store.get('ec-admin-portal-location'), 'adminprojects');
  assert.equal(store.get('ec-staff-portal-location'), 'ldlibrary');
  assert.equal(location.portal, 'staff');
  assert.equal(new URL(window.location.href).searchParams.get('portal'), 'staff');
  assert.equal(new URL(window.location.href).searchParams.get('workspace'), 'ldlibrary');
  // The actual provider initializer honours a query before stale storage; role resolution is separate.
  const portalInit = walk(parse(auth), (node) => node.type === 'VariableDeclarator' && node.id.type === 'ArrayPattern' && node.id.elements[0]?.name === 'portal')[0];
  assert.equal(evaluate(slice(auth, portalInit.init.arguments[0]), { window })(), 'staff');
  const effectivePortal = slice(auth, declaration(auth, 'effectivePortal').init);
  assert.equal(evaluate(effectivePortal, { isAdmin: false, portal: 'admin' }), 'staff');
  assert.equal(evaluate(effectivePortal, { isAdmin: true, portal: 'staff' }), 'staff');
  assert.equal(evaluate(effectivePortal, { isAdmin: true, portal: 'admin' }), 'admin');
  let chosen;
  const setPortal = evaluate(callback(auth, 'setPortal'), { adminChecked: true, session: {}, isAdmin: false, window, setPortalState: (value) => { chosen = value; } });
  setPortal('admin'); assert.equal(chosen, 'staff');
  const queryTransition = walk(parse(auth), (node) => node.type === 'IfStatement' && slice(auth, node.test) === 'lastPortalRequest.current !== requestedPortal')[0];
  const requestRef = { current: 'admin' };
  vm.runInNewContext(slice(auth, queryTransition), { requestedPortal: 'staff', lastPortalRequest: requestRef, setPortalState: (value) => { chosen = value; } });
  assert.equal(chosen, 'staff'); assert.equal(requestRef.current, 'staff', 'mounted provider applies incoming query before child effects');
  assert.match(auth, /useSearchParams\(\)\?\.get\("portal"\)/);
  assert.match(read('app/layout.js'), /export const dynamic = "force-dynamic"/, 'request-aware search parameters retain existing dynamic rendering');
  assert.match(auth, /if \(sameUser\) \{\s*setSession\(newSession\);\s*return;\s*\}/);
  assert.match(workbook, /visitedWorkspaces\.current\.pop\(\)/);
  assert.match(sources['components/WorkspaceNav.js'], /Return to \{audience/);
  pass('NAV-AC-01 explicit portal requests, role restriction, incoming saved workspace and atomic persistence');

  // Use the registry's actual protected-primary identity, not a guessed fixture email.
  const registryContext = apiModule(registry, { normaliseStaffEmail: (email) => String(email || '').trim().toLowerCase() });
  const primaryEmails = vm.runInContext('PRIMARY_ADMIN_EMAILS', registryContext);
  const primaryEmail = primaryEmails[0];
  const ordinary = { id: 'staff-1', email: 'worker@ecologyconsulting.au', name: 'Worker', active: true };
  const administrator = { id: 'admin-1', email: 'reviewer@ecologyconsulting.au', name: 'Reviewer', active: true };
  const protectedPerson = { id: 'primary-1', email: primaryEmail, name: 'Primary', active: true };
  const inactive = { id: 'inactive-1', email: 'inactive@ecologyconsulting.au', active: false };
  let writes = 0;
  function database(lock = false) {
    return { auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } }, from(table) {
      const result = table === 'admin_emails' ? { data: [{ email: administrator.email }], error: null } : { data: lock && table === 'portal_visibility_overrides' ? [{ resource_key: 'admin.portal_management', is_visible: false }] : [], error: null };
      const query = { select() { return this; }, in() { return this; }, eq() { return this; }, order() { return this; }, then(resolve) { return Promise.resolve(result).then(resolve); }, upsert() { writes += 1; return Promise.resolve({ error: null }); } };
      return query;
    } };
  }
  const regExports = {};
  for (const name of ['PORTAL_RESOURCES', 'PRIMARY_ADMIN_EMAILS', 'isPrimaryAdministrator', 'resourceDefinition', 'visibilityForUser', 'visibilitySchemaMissing', 'isAlwaysVisibleStaffResource', 'requirePortalResource', 'isProtectedPrimaryEmail']) regExports[name] = vm.runInContext(name, registryContext);
  const db = database();
  const manageAccess = { user: { id: protectedPerson.id, email: primaryEmail }, admin: db, isAdmin: true };
  const visibilityApi = apiModule(visibilitySource, { ...regExports, requireSession: async () => manageAccess, serverError: (error) => Response.json({ error: error.message }, { status: 500 }), normaliseStaffEmail: (email) => String(email).trim().toLowerCase(), listDirectoryUsers: async (_, options) => { assert.equal(options.activeOnly, true); return [ordinary, administrator, protectedPerson, inactive].filter((person) => person.active); } });
  const all = await (await visibilityApi.GET(new Request('https://portal.invalid/api/portal-visibility?scope=manage&resources=all'))).json();
  assert.ok(all.staff, JSON.stringify(all));
  assert.equal(all.staff.length, 3);
  assert.equal(all.staff.find((person) => person.id === ordinary.id).isAdmin, false);
  assert.equal(all.staff.find((person) => person.id === administrator.id).isAdmin, true);
  const pvm = sources['components/PortalVisibilityManager.js'];
  const eligibility = slice(pvm, declaration(pvm, 'eligibleStaff').init);
  assert.equal(evaluate(eligibility, { staff: all.staff, selected: { portal: 'staff' } }).length, 3);
  assert.equal(evaluate(eligibility, { staff: all.staff, selected: { portal: 'admin' } }).length, 2);
  const adminOnly = await (await visibilityApi.GET(new Request('https://portal.invalid/api/portal-visibility?scope=manage&resources=admin.portal_management'))).json();
  assert.equal(adminOnly.staff.length, 2);
  const deniedGrant = await visibilityApi.POST(new Request('https://portal.invalid/api/portal-visibility', { method: 'POST', body: JSON.stringify({ userId: ordinary.id, resourceKey: 'admin.portal_management', isVisible: true }) }));
  assert.equal(deniedGrant.status, 400); assert.equal(writes, 0);
  pass('NAV-AC-02 mixed Staff/Admin catalogue, selected-area filtering and unchanged POST eligibility');

  const locked = { user: { id: administrator.id, email: administrator.email }, isAdmin: true, admin: database(true) };
  const managementSource = sources['app/api/admin/portal-management/route.js'];
  for (const access of [locked, { ...locked, isAdmin: false }, { ...locked, user: { id: protectedPerson.id, email: primaryEmail } }]) {
    const managementApi = apiModule(managementSource, { ...regExports, requireSession: async () => access, serverError: (error) => Response.json({ error: error.message }, { status: 500 }), staffDirectoryRecord: (person) => ({ ...person, active: true }) });
    const expected = access.user.email === primaryEmail ? 200 : 403;
    assert.equal((await managementApi.GET(new Request('https://portal.invalid/api/admin/portal-management'))).status, expected);
    const post = await managementApi.POST(new Request('https://portal.invalid/api/admin/portal-management', { method: 'POST', body: JSON.stringify({ action: 'unsupported' }) }));
    assert.equal(post.status, expected === 200 ? 400 : 403);
  }
  assert.equal(writes, 0);
  assert.match(workbook, /managementVisibility !== "visible"/);
  assert.match(workbook, /mode === "staff" && managementVisibility === "visible"/);
  pass('NAV-AC-03 actual resource lock denies both API methods, protected primary bypass and direct UI gates');

  function passwordHarness(options = {}) {
    let updates = 0; let refreshedSession = null; let fetches = 0;
    const current = { access_token: 'fake-token', user: { app_metadata: { must_change_password: true } } };
    const supabase = { auth: {
      updateUser: async () => { updates += 1; if (options.updateThrows) throw new Error('offline'); return { error: options.updateError ? { message: 'Could not save.' } : null }; },
      getSession: async () => ({ data: { session: options.noSession ? null : current }, error: options.sessionError ? { message: 'offline' } : null }),
      refreshSession: async () => ({ data: { session: options.noRefresh ? null : { ...current, user: { app_metadata: { must_change_password: options.flagStillSet ? true : false } } } }, error: options.refreshError ? { message: 'offline' } : null }),
    } };
    const fetch = async (url, init) => { fetches += 1; assert.equal(url, '/api/clear-password-flag'); assert.equal(init.method, 'POST'); assert.equal(init.headers.Authorization, 'Bearer fake-token'); if (options.fetchRejects) throw new Error('offline'); return { ok: !options.http503, json: async () => { if (options.invalidJson) throw new Error('invalid JSON'); return { ok: !options.badPayload }; } }; };
    const complete = evaluate(callback(auth, 'completePasswordChange'), { supabase, fetch, setSession: (session) => { refreshedSession = session; } });
    const save = evaluate(callback(auth, 'setNewPassword'), { supabase, completePasswordChange: complete });
    return { save, complete, options, updates: () => updates, fetches: () => fetches, session: () => refreshedSession };
  }
  for (const key of ['http503', 'fetchRejects', 'invalidJson', 'badPayload', 'refreshError', 'noRefresh', 'flagStillSet', 'noSession', 'sessionError']) {
    const harness = passwordHarness({ [key]: true });
    const result = await harness.save('fake-password');
    assert.equal(result.passwordSaved, true, key); assert.match(result.error, /password was saved.*Retry completion/); assert.equal(harness.session(), null);
  }
  for (const key of ['updateThrows', 'updateError']) {
    const harness = passwordHarness({ [key]: true }); const result = await harness.save('fake-password');
    assert.equal(result.passwordSaved, false); assert.ok(result.error); assert.equal(harness.fetches(), 0);
  }
  const retry = passwordHarness({ http503: true });
  assert.ok((await retry.save('fake-password')).error); retry.options.http503 = false;
  assert.equal((await retry.complete()).error, null); assert.equal(retry.updates(), 1); assert.equal(retry.session().user.app_metadata.must_change_password, false);
  for (const file of ['app/change-password/page.js', 'app/reset-password/page.js']) {
    assert.match(sources[file], /passwordSaved \? completePasswordChange\(\) : setNewPassword\(password\)/);
    assert.match(sources[file], /Retry completion/);
  }
  pass('NAV-AC-05 completion HTTP/JSON/network/session failures are honest; retry never saves the password twice');

  for (const file of ['app/login/page.js', 'app/change-password/page.js', 'app/reset-password/page.js']) {
    const source = sources[file]; const openings = walk(parse(source), (node) => node.type === 'JSXOpeningElement');
    const attribute = (node, name) => node.attributes.find((item) => item.type === 'JSXAttribute' && item.name.name === name)?.value;
    const ids = new Set(openings.map((node) => attribute(node, 'id')?.value).filter(Boolean));
    const labels = new Set(openings.filter((node) => node.name.name === 'label').map((node) => attribute(node, 'htmlFor')?.value));
    for (const input of openings.filter((node) => node.name.name === 'input')) {
      const id = attribute(input, 'id')?.value;
      assert.ok(id && labels.has(id), `${file}: persistent visible label for ${id}`);
      assert.equal(attribute(input, 'className')?.value, 'ec-auth-field');
      assert.ok(attribute(input, 'autoComplete'));
      for (const describedId of attribute(input, 'aria-describedby').value.split(' ')) assert.ok(ids.has(describedId));
    }
    assert.ok(!source.includes('outline: "none"'));
    assert.match(source, /"alert" : "status"/);
  }
  assert.match(css, /\.ec-auth-field:focus-visible\s*\{\s*outline: 3px solid/);
  pass('NAV-AC-06 linked visible auth labels, autocomplete, help/error references and scoped visible focus');

  for (const [source, functionName] of [[pvm, 'PortalVisibilityManager'], [workbook, 'SettingsModal']]) {
    const fn = walk(parse(source), (node) => node.type === 'FunctionDeclaration' && node.id.name === functionName)[0];
    const effect = walk(fn, (node) => node.type === 'CallExpression' && node.callee.name === 'useEffect').find((node) => slice(source, node.arguments[0]).includes('dialog.showModal()'));
    const calls = [];
    const dialog = { showModal: () => calls.push('showModal'), close: () => calls.push('close'), querySelector: () => ({ focus: () => calls.push('initialFocus') }) };
    const cleanup = evaluate(slice(source, effect.arguments[0]), { dialogRef: { current: dialog }, openerRef: { current: { isConnected: true, focus: () => calls.push('restoreFocus') } } })();
    assert.equal(calls[0], 'showModal'); cleanup(); assert.ok(calls.includes('close')); assert.equal(calls.at(-1), 'restoreFocus');
    const nativeDialog = walk(fn, (node) => node.type === 'JSXOpeningElement' && node.name.name === 'dialog')[0];
    assert.ok(nativeDialog);
    const cancel = nativeDialog.attributes.find((item) => item.name?.name === 'onCancel').value.expression;
    let prevented = false, closed = false;
    evaluate(slice(source, cancel), { onClose: () => { closed = true; } })({ preventDefault: () => { prevented = true; } });
    assert.ok(prevented && closed);
  }
  assert.match(css, /\.ec-settings-dialog\s*\{[\s\S]*?max-height: calc\(100dvh - 40px\)/);
  pass('NAV-AC-07 native modal open/close, Escape cancellation and opener focus restoration (mocked lifecycle)');

  assert.match(sources['components/StaffNotifications.js'], /href="\/staff\/project-tracker"/);
  assert.ok(!sources['components/StaffNotifications.js'].includes('workspace=staffprojects'));
  pass('NAV-AC-08 canonical assigned project-work notification link');

  let loaded = false, error = '', data = null, attempts = 0;
  const load = evaluate(callback(workbook, 'load'), { setLoaded: (value) => { loaded = value; }, setLoadError: (value) => { error = value; }, setData: (value) => { data = value; }, db: { fetchWorkbook: async () => { attempts += 1; if (attempts === 1) throw new Error('offline'); return { phases: [], ldMonths: [] }; } } });
  await load(); assert.equal(loaded, true); assert.ok(error); assert.equal(data, null);
  await load(); assert.equal(loaded, true); assert.equal(error, ''); assert.ok(data);
  assert.ok(workbook.indexOf('if (loadError)') < workbook.indexOf('if (!loaded || !data)'));
  assert.match(workbook, /onClick=\{load\}>Retry/); assert.match(workbook, /onClick=\{signOut\}>Sign out/);
  pass('NAV-AC-09 rejected workbook fetch becomes recoverable; successful retry clears the error');

  for (const token of ['#3B7438', '#244638', '#A8B9A3', '#4197D0', '#A87C4F']) assert.ok(css.includes(token));
  assert.match(css, /family=Quicksand/);
  assert.match(workbook, /const FONT = "var\(--ec-font, 'Quicksand'/);
  assert.match(sources['components/PortalManagement.js'], /key: "staff.timesheets", label: "Project Tracker Entries"/);
  assert.match(workbook, /title: "Project Tracker Entries"/);
  assert.match(sources['components/PortalManagement.js'], /key: "admin.remote_operations", label: "Task Briefs & Remote Coordination"/);
  assert.ok(!sources['components/PortalManagement.js'].includes('label: "SaaS Domain Videos"'));
  pass('NAV-AC-10 scoped corporate tokens and consistent labels preserve persisted resource keys');

  const fixture = { session: { access_token: 'fake-token', user: { id: 'fake-user' } }, user: { id: 'fake-user', email: 'reviewer@ecologyconsulting.au' }, loading: false, isAdmin: true, portal: 'admin', mustChangePassword: true };
  const Login = componentModule('app/login/page.js').default;
  const login = rendered(Login, { 0: 'staff' }, fixture);
  assert.match(login, /<label[^>]+for="login-email"[^>]*>Email address<\/label>/);
  assert.match(login, /<label[^>]+for="login-password"[^>]*>Password<\/label>/);
  const forgot = rendered(Login, { 0: 'staff', 1: 'forgot' }, fixture);
  assert.match(forgot, /for="reset-email"/);
  const loginError = rendered(Login, { 0: 'staff', 4: 'error', 5: 'Synthetic sign-in failure' }, fixture);
  assert.match(loginError, /role="alert"[^>]*>Synthetic sign-in failure/);
  for (const file of ['app/change-password/page.js', 'app/reset-password/page.js']) {
    const Component = componentModule(file).default;
    const html = rendered(Component, { 2: 'error', 3: 'Password saved; completion pending.', 4: true }, fixture);
    assert.match(html, /Retry completion/); assert.match(html, /role="alert"/); assert.match(html, /disabled=""/);
    assert.ok(!html.includes('Taking you back in'));
  }
  const workbookModule = componentModule('components/OnboardingWorkbook.js', '\nexport { SettingsModal };');
  // Determine root useState slots from the actual AST, rather than hard-code
  // indices that move when an unrelated state is added by another workstream.
  const workbookFn = walk(parse(workbook), (node) => node.type === 'FunctionDeclaration' && node.id.name === 'OnboardingWorkbook')[0];
  const stateNames = walk(workbookFn, (node) => node.type === 'VariableDeclarator' && node.id.type === 'ArrayPattern' && node.init?.callee?.name === 'useState').map((node) => node.id.elements[0].name);
  const rootStates = (values) => Object.fromEntries(Object.entries(values).map(([name, value]) => { const index = stateNames.indexOf(name); assert.ok(index >= 0, name); return [index, value]; }));
  const rootData = { phases: [], ldMonths: [] };
  const baseStates = { data: rootData, loaded: true, workspaceLocation: { portal: 'admin', mode: 'portalmgmt' } };
  for (const status of ['hidden', 'loading', 'error', 'visible']) {
    const html = rendered(workbookModule.default, rootStates({ ...baseStates, managementAccess: { token: 'fake-token', status } }), fixture);
    assert.equal(html.includes('data-management-mounted="true"'), status === 'visible', status + ' root resource gate');
  }
  const recovery = rendered(workbookModule.default, rootStates({ loaded: true, loadError: 'Synthetic workbook failure' }), fixture);
  assert.match(recovery, /role="alert"/); assert.match(recovery, />Retry<\/button>/); assert.match(recovery, />Sign out<\/button>/);
  assert.ok(!recovery.includes('Loading the onboarding workbook'));
  const settings = rendered(workbookModule.SettingsModal, {}, fixture, { onClose() {}, onToast() {} });
  assert.match(settings, /<dialog[^>]+aria-labelledby="ec-settings-title"/);
  assert.match(settings, /for="settings-password"/); assert.match(settings, /for="settings-confirm"/);
  pass('actual React markup: login/reset labels, completion retry, guarded Portal Management mount, recoverable workbook and native Settings dialog');
  console.log(`Navigation audit regression passed: ${groups} groups. Fake data and source checks only; native keyboard/reflow and live auth are not exercised. NAV-AC-04 is intentionally deferred.`);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
