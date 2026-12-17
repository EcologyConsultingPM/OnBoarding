const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const babel = require('next/dist/compiled/babel/core');

// This check has no real database, storage or network adapter. It compiles the
// existing route/components with Next's installed Babel, then runs synthetic
// handlers and static React rendering. No browser, migrations or build is used.
const root = path.resolve(__dirname, '..');
let access, denied = null, currentHooks;
const auth = { session: { access_token: 'synthetic-token', user: { id: 'worker' } }, loading: false };
const calls = [];
const storage = { from: () => ({ upload: async () => ({ error: null }) }) };
const originalFetch = global.fetch;
const css = new Proxy({}, { get: (_, key) => String(key) });
const ReactMock = {
  ...React,
  useState(initial) {
    const i = currentHooks.index++;
    if (!(i in currentHooks.slots)) currentHooks.slots[i] = typeof initial === 'function' ? initial() : initial;
    const h = currentHooks;
    return [h.slots[i], value => { h.slots[i] = typeof value === 'function' ? value(h.slots[i]) : value; }];
  },
  useRef(initial) {
    const i = currentHooks.index++;
    if (!(i in currentHooks.slots)) currentHooks.slots[i] = { current: initial };
    return currentHooks.slots[i];
  },
  useId: () => 'whs-fixture',
  useMemo: fn => fn(),
  useCallback: fn => fn,
  useEffect: () => {},
};
const nullComponent = { __esModule: true, default: () => null };
function load(file) {
  const filename = path.join(root, file);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  const old = m.require.bind(m);
  m.require = spec => {
    if (spec === 'react') return ReactMock;
    if (spec.startsWith('@babel/runtime/')) return old('next/dist/compiled/' + spec);
    if (spec.endsWith('/serverAuth')) return { requireSession: async () => access, serverError: () => Response.json({ error: 'Unexpected server error' }, { status: 500 }) };
    if (spec.endsWith('/portalVisibility')) return { requirePortalResource: async () => denied };
    if (spec.endsWith('/AuthProvider')) return { useAuth: () => auth };
    if (spec.endsWith('/supabaseClient')) return { supabase: { storage } };
    if (spec.endsWith('.module.css')) return { __esModule: true, default: css };
    if (spec === '../route') return load('app/api/incident-reports/route.js');
    if (spec.endsWith('/incident-reports/route')) return { INCIDENT_COLUMNS: 'id' };
    if (spec.endsWith('/formSchemas')) return { FORM_SCHEMAS: { site_erp: { label: 'Site ERP' } }, whsFormDisplayTitle: (_, title) => title };
    if (spec.endsWith('/psychosocialSupportFields')) return load('lib/psychosocialSupportFields.js');
    if (spec === './CompletedWhsPrintButton') return { __esModule: true, default: props => React.createElement('button', { 'data-record-url': props.recordUrl || '', 'data-record': props.record ? 'true' : 'false' }, 'Print / Save PDF') };
    if (['./WorkspaceNav', './GovernanceBulkImport', './GovernanceReviewBulkImport', './WhsComplianceDashboard', './BlankWhsFormPrint', './PreMobilisationBiologicalRecord', './GeneralEcologicalSwmsRecord'].includes(spec)) return nullComponent;
    return old(spec);
  };
  const code = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    presets: [['next/babel', { 'preset-env': { modules: 'commonjs' } }]], filename, babelrc: false, configFile: false,
  }).code;
  m._compile(code, filename);
  return m.exports;
}
function hooks(component, props = {}) {
  const h = { slots: [], index: 0 };
  h.render = () => { currentHooks = h; h.index = 0; h.tree = component(props); return h.tree; };
  h.html = () => renderToStaticMarkup(h.render());
  h.set = (index, value) => { h.slots[index] = value; };
  h.render();
  return h;
}
function nodes(tree, predicate, out = []) {
  if (Array.isArray(tree)) { tree.forEach(node => nodes(node, predicate, out)); return out; }
  if (!React.isValidElement(tree)) return out;
  if (predicate(tree)) out.push(tree);
  nodes(tree.props.children, predicate, out);
  return out;
}
function text(tree) {
  if (tree == null || typeof tree === 'boolean') return '';
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (React.isValidElement(tree)) return text(tree.props.children);
  return String(tree);
}
const find = (h, predicate) => { const found = nodes(h.tree, predicate)[0]; assert.ok(found, 'Synthetic control exists'); return found; };
const button = (h, label) => find(h, node => node.type === 'button' && text(node).includes(label));
const reply = (body, status = 200) => Response.json(body, { status });
const request = (method = 'POST', body = {}) => new Request('https://synthetic.invalid/api/whs', { method, body: method === 'GET' ? undefined : JSON.stringify(body) });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const pass = message => console.log('PASS:', message);

async function incidentRoutes() {
  const route = load('app/api/incident-reports/[reportId]/route.js');
  const args = { params: { reportId: 'incident-fixture' } };
  let report, queryError = false, updateError = false, racingStatus = null, mutations = 0;
  let actor = 'worker', admin = false;
  const query = () => {
    let values = null;
    const sourceStatus = report?.status;
    const filters = [];
    const q = {
      select: () => q, eq(key, value) { filters.push([key, value]); return q; },
      update(value) { values = value; mutations += 1; return q; },
      async maybeSingle() {
        if (!values) return { data: report ? { ...report } : null, error: queryError ? { message: 'PRIVATE_DATABASE_ERROR' } : null };
        if (racingStatus) report.status = racingStatus;
        assert.ok(filters.some(([key, value]) => key === 'status' && value === sourceStatus), 'Mutation includes the loaded source status');
        const matched = filters.every(([key, value]) => report && report[key] === value);
        if (updateError) return { data: null, error: { message: 'Synthetic save failure' } };
        if (!matched) return { data: null, error: null };
        Object.assign(report, values);
        return { data: { ...report }, error: null };
      },
    };
    return q;
  };
  const reset = status => {
    report = { id: 'incident-fixture', created_by: 'worker', status, incident_description: 'Saved description' };
    mutations = 0; queryError = false; updateError = false; racingStatus = null; actor = 'worker'; admin = false;
    access = { user: { get id() { return actor; } }, get isAdmin() { return admin; }, admin: { from: query } };
  };
  for (const isAdmin of [false, true]) {
    reset('approved'); admin = isAdmin;
    assert.equal((await route.POST(request(), args)).status, 409);
    assert.equal((await route.PATCH(request('PATCH', { incidentDescription: 'Changed' }), args)).status, 409);
    assert.equal(mutations, 0); assert.equal(report.status, 'approved');
  }
  reset('ready_for_review');
  let response = await route.POST(request(), args);
  assert.equal(response.status, 200); assert.equal((await response.json()).report.incident_description, 'Saved description'); assert.equal(mutations, 0);
  reset('draft');
  response = await route.POST(request(), args); assert.equal(response.status, 200); assert.equal(report.status, 'ready_for_review'); assert.equal(mutations, 1);
  assert.equal((await route.POST(request(), args)).status, 200); assert.equal(mutations, 1, 'Repeat review submission has no second mutation');
  for (const state of ['approved', 'ready_for_review']) {
    reset('draft'); racingStatus = state;
    assert.equal((await route.POST(request(), args)).status, 409); assert.equal(report.status, state);
    reset('draft'); racingStatus = state;
    assert.equal((await route.PATCH(request('PATCH', { incidentDescription: 'Changed' }), args)).status, 409);
    assert.equal(report.incident_description, 'Saved description'); assert.equal(report.status, state);
  }
  reset('draft'); assert.equal((await route.PATCH(request('PATCH', { incidentDescription: 'Changed' }), args)).status, 200); assert.equal(report.incident_description, 'Changed');
  reset('ready_for_review'); assert.equal((await route.PATCH(request('PATCH', { incidentDescription: 'Updated review details' }), args)).status, 200); assert.equal(report.status, 'ready_for_review');
  reset('archived'); assert.equal((await route.POST(request(), args)).status, 409); assert.equal(mutations, 0);
  reset('draft'); actor = 'outsider'; assert.equal((await route.POST(request(), args)).status, 403); assert.equal(mutations, 0);
  reset('draft'); report = null; assert.equal((await route.POST(request(), args)).status, 404);
  reset('draft'); queryError = true; response = await route.POST(request(), args); assert.equal(response.status, 503); assert.ok(!(await response.text()).includes('PRIVATE_DATABASE_ERROR'));
  reset('draft'); updateError = true; assert.equal((await route.POST(request(), args)).status, 400);
  access = { error: reply({ error: 'Sign in' }, 401) }; assert.equal((await route.POST(request(), args)).status, 401);
  pass('WHG-001: approved protection, idempotent review, status CAS races, owner/admin boundaries and failed reads');
}

async function manualArchiveRoutes() {
  const route = load('app/api/whs-forms/[formId]/route.js');
  const id = '00000000-0000-4000-8000-000000000001';
  let form, audit, missing = false, readError = false, updateError = false, race = false;
  let updates = [], logs = [], writes = 0;
  const accessError = null;
  const from = table => {
    const filters = [];
    let values = null;
    const q = {
      select: () => q,
      eq(key, value) { filters.push([key, value]); return q; },
      is(key, value) { filters.push([key, value]); return q; },
      order: () => q, limit: () => q,
      update(value) { values = structuredClone(value); writes += 1; updates.push(value); return q; },
      insert(value) { logs.push(structuredClone(value)); return Promise.resolve({ error: null }); },
      async maybeSingle() {
        if (table === 'whs_forms' && values) {
          if (race) form.status = 'archived';
          if (updateError) return { data: null, error: { message: 'PRIVATE_DATABASE_ERROR' } };
          if (!filters.every(([key, value]) => form && form[key] === value)) return { data: null, error: null };
          Object.assign(form, values); return { data: { ...form }, error: null };
        }
        if (table === 'whs_forms') return { data: missing ? null : { ...form }, error: readError ? { message: 'PRIVATE_DATABASE_ERROR' } : null };
        if (table === 'whs_audits') return { data: audit ? { ...audit } : null, error: readError ? { message: 'PRIVATE_DATABASE_ERROR' } : null };
        throw new Error('Unexpected read: ' + table);
      },
    };
    return q;
  };
  const reset = (status = 'submitted') => {
    form = { id, form_type: 'near_miss', title: 'Synthetic saved form', status, updated_at: '2026-12-10', reviewed_at: '2026-12-09', reviewed_by: 'original-admin', review_note: 'Original saved audit note', details: { private: 'PRIVATE_FORM_DETAILS' } };
    audit = { id: 'audit-fixture', form_id: id, outcome: 'pass', corrective_status: 'closed', findings: 'Original audit reasoning' };
    missing = false; readError = false; updateError = false; race = false; denied = null;
    updates = []; logs = []; writes = 0;
    access = { error: accessError, user: { id: 'worker' }, isAdmin: true, admin: { from } };
  };
  const patch = (body, recordId = id) => route.PATCH(request('PATCH', body), { params: { formId: recordId } });
  for (const action of ['reviewed', 'actioned']) {
    reset(); const response = await patch({ action, review_note: 'Manual review shortcut' });
    assert.equal(response.status, 409); assert.equal((await response.json()).code, 'WHS_AUDIT_REQUIRED');
    assert.equal(writes, 0); assert.equal(logs.length, 0);
  }
  reset(); assert.equal((await patch({ action: 'unknown' })).status, 400);
  assert.equal((await patch({ action: 'archived' }, 'not-a-uuid')).status, 400);
  assert.equal((await route.PATCH(new Request('https://synthetic.invalid/api/whs-forms', { method: 'PATCH', body: '{invalid' }), { params: { formId: id } })).status, 400);
  reset(); missing = true; assert.equal((await patch({ action: 'archived' })).status, 404);
  reset(); audit = null; const unaudited = await patch({ action: 'archived' });
  assert.equal(unaudited.status, 409); assert.equal((await unaudited.json()).code, 'WHS_AUDIT_REQUIRED'); assert.equal(writes, 0);
  reset('reviewed'); audit.corrective_status = 'open'; assert.equal((await patch({ action: 'archived' })).status, 409); assert.equal(writes, 0);
  reset('actioned'); assert.equal((await patch({ action: 'archived' })).status, 409); assert.equal(writes, 0);
  reset(); readError = true; const readFailure = await patch({ action: 'archived' });
  assert.equal(readFailure.status, 503); assert.ok(!(await readFailure.text()).includes('PRIVATE_DATABASE_ERROR')); assert.equal(writes, 0);
  reset('reviewed'); updateError = true; assert.equal((await patch({ action: 'archived' })).status, 409); assert.equal(writes, 1); assert.equal(logs.length, 0);
  reset('reviewed'); race = true; assert.equal((await patch({ action: 'archived' })).status, 409); assert.equal(form.status, 'archived'); assert.equal(logs.length, 0);
  reset('archived'); assert.equal((await patch({ action: 'archived' })).status, 409); assert.equal(writes, 0);
  reset('reviewed'); const originalAudit = structuredClone(audit), note = form.review_note, reviewedAt = form.reviewed_at, reviewer = form.reviewed_by;
  const response = await patch({ action: 'archived', review_note: 'REPLACE AUDIT NOTE' });
  assert.equal(response.status, 200); const result = await response.json();
  assert.equal(result.form.status, 'archived'); assert.equal(result.form.locked, true);
  assert.deepEqual(updates, [{ status: 'archived' }], 'Archive cannot rewrite review fields, form details or submission keys');
  assert.equal(form.review_note, note); assert.equal(form.reviewed_at, reviewedAt); assert.equal(form.reviewed_by, reviewer); assert.deepEqual(audit, originalAudit);
  assert.equal(logs.length, 1); assert.equal(logs[0].action, 'archived'); assert.equal(logs[0].entity_type, 'whs_form'); assert.equal(logs[0].entity_id, id);
  assert.equal(logs[0].after_data.saved_audit_id, 'audit-fixture'); assert.equal(result.auditTrail.recorded, true);
  assert.ok(!fs.readFileSync(path.join(root, 'app/api/whs-forms/[formId]/route.js'), 'utf8').includes('details,status'), 'The archive response projection excludes confidential saved details');
  reset('archived');
  const auditResponse = await load('app/api/whs-audits/route.js').POST(request('POST', { form_id: id, outcome: 'pass', checks: [] }));
  assert.equal(auditResponse.status, 409, 'An archived form cannot be re-audited or reopened through the canonical audit API');
  assert.equal(writes, 0); assert.equal(logs.length, 0); assert.deepEqual(audit, originalAudit);
  reset('reviewed'); access.isAdmin = false; assert.equal((await patch({ action: 'archived' })).status, 403); assert.equal(writes, 0);
  reset('reviewed'); denied = reply({ error: 'Denied' }, 403); assert.equal((await patch({ action: 'archived' })).status, 403); assert.equal(writes, 0); denied = null;
  access = { error: reply({ error: 'Sign in' }, 401) }; assert.equal((await patch({ action: 'archived' })).status, 401); assert.equal(writes, 0);
  pass('WHG-005: review/actioned shortcuts rejected, archive requires supported saved audit plus closed actions, CAS races, retained evidence and permissions');
}

async function rollups() {
  const { countWhsStatusGroups, firstAidHasActions, normaliseWhsForm, signalWhsRecordsChanged, whsFormLifecycle, WHS_RECORDS_CHANGED } = await import('../lib/whsMonitoringStatus.mjs');
  assert.deepEqual(countWhsStatusGroups(['draft', 'submitted', 'ready_for_review', 'approved', 'reviewed', 'actioned', 'archived'].map(status => ({ status }))), { draft: 1, in_review: 2, reviewed: 4 });
  assert.equal(firstAidHasActions({ restock_register: [{ item: 'fixture' }] }), true);
  assert.equal(firstAidHasActions({ selected_kits: [{ outcome: 'Failed — kit removed from service' }] }), true);
  assert.equal(firstAidHasActions({ inventory_revision: 2, selected_kits: [{ outcome: 'Pass', items_need_replacing: true }] }), true);
  assert.equal(firstAidHasActions({ inventory_revision: 1, selected_kits: [{ outcome: 'Pass', items_need_replacing: true }] }), false);
  assert.equal(firstAidHasActions({ selected_kits: [{ outcome: 'Pass' }], restock_register: [] }), false);
  assert.equal(whsFormLifecycle({ status: 'submitted' }).key, 'awaiting_review');
  assert.equal(whsFormLifecycle({ status: 'submitted' }, { outcome: 'pass', corrective_status: 'none' }).key, 'projection_required');
  assert.equal(whsFormLifecycle({ status: 'reviewed' }).active, true);
  assert.equal(whsFormLifecycle({ status: 'actioned' }).key, 'audit_required');
  assert.equal(whsFormLifecycle({ status: 'reviewed' }, { outcome: 'pass', corrective_status: 'none' }).key, 'completed');
  assert.equal(whsFormLifecycle({ status: 'reviewed' }, { outcome: 'pass', corrective_status: 'none' }).active, false);
  assert.equal(whsFormLifecycle({ status: 'actioned' }, { outcome: 'fail', corrective_status: 'open' }).active, true);
  assert.equal(whsFormLifecycle({ status: 'archived' }, { outcome: 'pass', corrective_status: 'closed' }).active, false);
  assert.equal(whsFormLifecycle({ status: 'archived' }).auditComplete, false);
  assert.equal(whsFormLifecycle({ status: 'reviewed' }, { outcome: 'unknown', corrective_status: 'closed' }).auditComplete, false);
  assert.equal(normaliseWhsForm({ id: 'form-fixture', form_type: 'pre_mobilisation', status: 'submitted' }, 'Synthetic worker').recordKind, 'form');
  let emitted = 0;
  signalWhsRecordsChanged({ dispatchEvent: event => { assert.equal(event.type, WHS_RECORDS_CHANGED); emitted += 1; }, Event });
  assert.equal(emitted, 1); signalWhsRecordsChanged(null);
  const submissions = load('app/api/whs-submissions/route.js');
  const { WHS_FORM_TYPES } = await import('../lib/whsMonitoringStatus.mjs');
  let failures = new Set(), fixture = {}, userFailure = false;
  const queried = [];
  const query = table => {
    const record = { table };
    const q = {
      select(columns, options) { record.columns = columns; record.options = options; return q; },
      order() { return q; }, range(start, end) { record.start = start; record.end = end; return q; },
      then(resolve, reject) {
        queried.push(record);
        const data = fixture[table]?.data || [], count = fixture[table]?.count ?? data.length;
        return Promise.resolve({ data: failures.has(table) ? null : data, count, error: failures.has(table) ? { message: 'PRIVATE_DATABASE_ERROR' } : null }).then(resolve, reject);
      },
    };
    return q;
  };
  const reset = () => {
    failures = new Set(); fixture = {}; userFailure = false; queried.length = 0; denied = null;
    access = { user: { id: 'worker' }, isAdmin: true, admin: { from: query, auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: userFailure ? { message: 'PRIVATE_DIRECTORY_ERROR' } : null }) } } } };
  };
  for (const source of ['whs_forms', 'whs_audits', 'first_aid_kit_checks']) {
    reset(); failures.add(source);
    let response = await submissions.GET(request('GET')); assert.equal(response.status, 503, source);
    let data = await response.json(); assert.equal(data.summary, undefined); assert.ok(!JSON.stringify(data).includes('PRIVATE_DATABASE_ERROR'));
    failures.clear(); response = await submissions.GET(request('GET')); assert.equal(response.status, 200, 'Successful retry');
    data = await response.json(); assert.equal(data.partial, false); assert.equal(data.summary.savedForms, 0);
    assert.equal(data.summary.activeForms, 0); assert.equal(data.summary.awaitingReview, 0); assert.equal(data.summary.completed, 0);
    reset(); fixture[source] = { data: [], count: 1001 };
    const partial = await (await submissions.GET(request('GET'))).json(); assert.equal(partial.partial, true); assert.equal(partial.partialSources.length, 1);
    assert.ok(queried.every(q => q.start === 0 && q.end === 999 && q.options.count === 'exact'), 'All register sources explicitly bounded with exact count metadata');
  }
  reset(); userFailure = true;
  response = await submissions.GET(request('GET')); assert.equal(response.status, 200);
  assert.equal((await response.json()).missingAuthors, true); assert.ok(!JSON.stringify(await submissions.GET(request('GET'))).includes('PRIVATE_DIRECTORY_ERROR'));
  const formFixture = (id, status, extra = {}) => ({ id, form_type: 'near_miss', title: 'Synthetic form ' + id, status, created_by: 'worker', created_at: '2026-12-10', updated_at: '2026-12-10', details: 'PRIVATE_FORM_DETAILS', submission_key: 'PRIVATE_KEY', ...extra });
  reset(); fixture.whs_forms = { data: [formFixture('form-1', 'reviewed')] };
  fixture.whs_audits = { data: [{ id: 'new', form_id: 'form-1', outcome: 'pass', corrective_status: 'closed', audited_at: '2026-12-09' }, { id: 'old', form_id: 'form-1', outcome: 'fail', corrective_status: 'open', audited_at: '2026-12-01' }] };
  const dedup = await (await submissions.GET(request('GET'))).json();
  assert.equal(dedup.forms[0].currentAudit.id, 'new'); assert.equal(dedup.forms[0].lifecycle, 'completed');
  assert.equal(dedup.summary.completed, 1); assert.equal(dedup.summary.correctiveOpen, 0);
  assert.ok(!JSON.stringify(dedup).includes('PRIVATE_FORM_DETAILS')); assert.ok(!JSON.stringify(dedup).includes('PRIVATE_KEY'));
  reset();
  fixture.whs_forms = { data: [formFixture('form-awaiting', 'submitted'), formFixture('form-complete', 'reviewed'), formFixture('form-action', 'actioned'), formFixture('form-archived', 'archived')] };
  fixture.whs_audits = { data: [{ id: 'complete-audit', form_id: 'form-complete', outcome: 'pass', corrective_status: 'closed', audited_at: '2026-12-09' }, { id: 'action-audit', form_id: 'form-action', outcome: 'fail', corrective_status: 'open', corrective_action: 'Record control', corrective_due: '2026-12-20', audited_at: '2026-12-10' }, { id: 'archive-audit', form_id: 'form-archived', outcome: 'pass', corrective_status: 'closed', audited_at: '2026-12-08' }] };
  fixture.first_aid_kit_checks = { data: [
    { id: 'first-aid-clear', checked_by: 'worker', selected_kits: [], restock_register: [] },
    { id: 'first-aid-actions', checked_by: 'worker', selected_kits: [], restock_register: [{ item: 'Synthetic restock' }] },
    { id: 'first-aid-revision-two', checked_by: 'worker', inventory_revision: 2, selected_kits: [{ outcome: 'Pass', items_need_replacing: true }], restock_register: [] },
  ] };
  const data = await (await submissions.GET(request('GET'))).json();
  assert.equal(data.summary.savedForms, 4); assert.equal(data.summary.savedFirstAid, 3); assert.equal(data.summary.activeForms, 2);
  assert.equal(data.summary.awaitingReview, 1); assert.equal(data.summary.correctiveOpen, 1); assert.equal(data.summary.completed, 1); assert.equal(data.summary.archived, 1); assert.equal(data.summary.firstAidActions, 2);
  assert.equal(data.forms.find(row => row.id === 'form-awaiting').recordKind, 'form');
  assert.equal(data.forms.find(row => row.id === 'form-archived').active, false);
  assert.equal(data.forms.find(row => row.id === 'form-complete').auditComplete, true);
  assert.ok(!data.forms.some(row => ['form-complete', 'form-archived'].includes(row.id) && row.active), 'Audited reviewed and archived forms leave the active register');
  assert.equal(data.firstAid.find(row => row.id === 'first-aid-clear').lifecycle, 'first_aid_recorded');
  assert.equal(data.firstAid.find(row => row.id === 'first-aid-clear').auditComplete, false);
  assert.equal(data.firstAid.find(row => row.id === 'first-aid-revision-two').lifecycle, 'first_aid_action');
  assert.ok(!data.firstAid.some(row => row.lifecycle === 'awaiting_review'), 'A clear First Aid check is recorded, not falsely awaiting audit');
  reset();
  fixture.whs_forms = { data: ['submitted', 'reviewed', 'actioned', 'archived'].map((status, index) => formFixture('status-' + index, status)) };
  const noAudits = await (await submissions.GET(request('GET'))).json();
  assert.equal(noAudits.summary.completed, 0, 'Form status alone cannot count as a completed audit');
  assert.equal(noAudits.summary.needsReconciliation, 2); assert.equal(noAudits.summary.archived, 1);
  assert.equal(noAudits.forms.find(row => row.id === 'status-0').lifecycle, 'awaiting_review');
  assert.equal(noAudits.forms.find(row => row.id === 'status-1').lifecycle, 'audit_required');
  reset(); fixture.whs_forms = { data: [formFixture('projection', 'submitted')] };
  fixture.whs_audits = { data: [{ id: 'projection-audit', form_id: 'projection', outcome: 'pass', corrective_status: 'closed', audited_at: '2026-12-10' }] };
  const projection = await (await submissions.GET(request('GET'))).json(); assert.equal(projection.forms[0].lifecycle, 'projection_required'); assert.equal(projection.forms[0].active, true);
  reset(); fixture.whs_forms = { data: [formFixture('unsupported', 'reviewed')] };
  fixture.whs_audits = { data: [{ id: 'unsupported-audit', form_id: 'unsupported', outcome: 'unknown', corrective_status: 'closed', audited_at: '2026-12-10' }] };
  const unsupported = await (await submissions.GET(request('GET'))).json(); assert.equal(unsupported.forms[0].auditComplete, false); assert.equal(unsupported.forms[0].active, true);
  reset(); access.isAdmin = false; assert.equal((await submissions.GET(request('GET'))).status, 403); assert.equal(queried.length, 0);
  reset(); denied = reply({ error: 'Denied' }, 403); assert.equal((await submissions.GET(request('GET'))).status, 403); assert.equal(queried.length, 0); denied = null;
  reset(); access = { error: reply({ error: 'Sign in' }, 401) }; assert.equal((await submissions.GET(request('GET'))).status, 401); assert.equal(queried.length, 0);
  assert.ok(WHS_FORM_TYPES.includes('first_aid_kit'));
  pass('WHG-006: unified source counts, audit-evidence lifecycle, confidential metadata, current-audit deduplication, failures and permissions');
}

async function incidentUI() {
  const component = load('components/IncidentReportWorkspace.js').default;
  const h = hooks(component);
  let html = h.html();
  const repeated = nodes(h.tree, n => n.type === 'label' && /^(Witness|Action|Signatory) \d/.test(text(n)));
  assert.equal(repeated.length, 16, 'All repeated controls have persistent row-numbered labels');
  assert.ok(repeated.every(label => nodes(label, n => n.type === 'input').length === 1));
  let typeButton = button(h, 'Near miss'); assert.equal(typeButton.props['aria-pressed'], false); typeButton.props.onClick(); h.render(); assert.equal(button(h, 'Near miss').props['aria-pressed'], true);
  const description = () => find(h, n => n.type === 'textarea' && String(n.props.id).endsWith('-description'));
  const save = () => find(h, n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await save(); h.render(); assert.equal(description().props['aria-invalid'], true); assert.ok(h.html().includes('role="alert"'));
  description().props.onChange({ target: { value: 'First saved details' } }); h.render();
  calls.length = 0;
  let pending = deferred(); global.fetch = (...args) => { calls.push(args); return pending.promise; };
  const first = save(), duplicate = save(); assert.equal(calls.length, 1, 'Synchronous duplicate save blocked'); h.render(); assert.equal(button(h, 'Saving').props.disabled, true); assert.equal(find(h, n => n.type === 'fieldset').props.disabled, true);
  pending.resolve(reply({ report: { id: 'saved-report', status: 'draft' } })); await Promise.all([first, duplicate]);
  h.render(); assert.equal(button(h, 'Submit for review').props.disabled, false); assert.ok(h.html().includes('Saved report status: <strong>Draft'));
  description().props.onChange({ target: { value: 'Edited since save' } }); h.render();
  assert.equal(button(h, 'Submit for review').props.disabled, true); assert.ok(h.html().includes('Save changes before submitting for review'));
  const before = calls.length; await button(h, 'Submit for review').props.onClick(); assert.equal(calls.length, before, 'Programmatic dirty submit blocked');
  global.fetch = async (...args) => { calls.push(args); return reply({ error: 'Save failed' }, 500); };
  await save(); h.render(); assert.equal(button(h, 'Submit for review').props.disabled, true); assert.ok(h.html().includes('Save failed'));
  pending = deferred(); global.fetch = (...args) => { calls.push(args); return pending.promise; };
  const update = save(); h.render(); assert.equal(button(h, 'Submit for review').props.disabled, true); assert.equal(button(h, 'Start new').props.disabled, true);
  assert.equal(JSON.parse(calls.at(-1)[1].body).incidentDescription, 'Edited since save');
  pending.resolve(reply({ report: { id: 'saved-report', status: 'draft' } })); await update;
  h.render(); assert.equal(button(h, 'Submit for review').props.disabled, false);
  pending = deferred(); global.fetch = (...args) => { calls.push(args); return pending.promise; };
  const submit = button(h, 'Submit for review').props.onClick;
  const count = calls.length, submitOne = submit(), submitTwo = submit(); await save(); assert.equal(calls.length, count + 1, 'Duplicate submit and overlapping save blocked');
  h.render(); assert.equal(button(h, 'Update report').props.disabled, true); assert.equal(button(h, 'Submitting').props.disabled, true);
  pending.resolve(reply({ report: { id: 'saved-report', status: 'ready_for_review' } })); await Promise.all([submitOne, submitTwo]); h.render();
  assert.ok(h.html().includes('Ready for review')); assert.equal(button(h, 'Submit for review').props.disabled, true);
  button(h, 'Add witness').props.onClick(); h.render(); assert.ok(h.html().includes('Witness 2 contact details'));
  button(h, 'Start new').props.onClick(); h.render(); assert.ok(!h.html().includes('Saved report status'));
  pass('WHG-002/009: Save → Edit → Submit, failed save, duplicate clicks, overlap locks, returned status and row labels');
}

async function governanceUI() {
  const { default: component, ConsultationFeedback } = load('components/InternalGovernance.js');
  const comments = [{ id: 'feedback-1', author_id: 'worker', body: 'Keep the safety issue visible.\nSecond line <script>unsafe</script>', created_at: '2026-12-10T01:02:03Z' }, { id: 'feedback-2', author_id: 'other', body: 'OTHER_PRIVATE_COMMENT', created_at: '2026-12-10T01:02:03Z' }];
  let html = renderToStaticMarkup(React.createElement(ConsultationFeedback, { comments, staff: [{ id: 'worker', name: 'Synthetic Worker' }], isAdmin: true }));
  assert.ok(html.includes('Synthetic Worker') && html.includes('<time dateTime=') && html.includes('Keep the safety issue visible'));
  assert.ok(!html.includes('<script>unsafe</script>') && html.includes('&lt;script&gt;'));
  html = renderToStaticMarkup(React.createElement(ConsultationFeedback, { comments, userId: 'worker' })); assert.ok(html.includes('Keep the safety issue visible') && !html.includes('OTHER_PRIVATE_COMMENT'));
  html = renderToStaticMarkup(React.createElement(ConsultationFeedback, { comments, userId: undefined })); assert.ok(!html.includes('OTHER_PRIVATE_COMMENT')); assert.ok(html.includes('You have not submitted'));
  html = renderToStaticMarkup(React.createElement(ConsultationFeedback, { comments: [], isAdmin: true })); assert.ok(html.includes('No consultation feedback has been submitted'));
  const h = hooks(component, { isAdmin: true });
  h.set(0, [{ id: 'doc-fixture', title: 'Pending governance', doc_type: 'procedure', status: 'pending_approval', version: '1.0', comments, acknowledgement_count: 2 }]);
  h.set(1, [{ id: 'worker', name: 'Synthetic Worker' }]); h.set(2, false); h.set(6, 'doc-fixture');
  html = h.html(); assert.ok(html.includes('Pending approval') && html.includes('Keep the safety issue visible') && html.includes('Staff acknowledgements recorded: 2'));
  button(h, 'Create document').props.onClick(); h.render();
  const typeLabel = find(h, n => n.type === 'label' && text(n).startsWith('Document type'));
  const values = nodes(typeLabel, n => n.type === 'option').map(n => n.props.value); assert.deepEqual(values, ['policy', 'procedure']);
  assert.ok(h.html().includes('Plans &amp; controls'), 'Existing category navigation remains readable');
  const source = fs.readFileSync(path.join(root, 'app/api/internal-governance/route.js'), 'utf8');
  assert.match(source, /const DOCUMENT_TYPES = new Set\(\["policy", "procedure"\]\)/);
  assert.match(source, /if \(!access.isAdmin && comment.author_id !== access.user.id\) return/);
  const bulk = hooks(load('components/GovernanceBulkImport.js').default);
  const procedure = { name: 'EC-WHS-SOP-001.pdf', size: 100, type: 'application/pdf' }, plan = { name: 'EC-WHS-PSY-001.pdf', size: 100, type: 'application/pdf' };
  find(bulk, n => n.type === 'input' && n.props.multiple).props.onChange({ target: { files: [procedure, plan] } }); bulk.render();
  assert.ok(bulk.html().includes('Unavailable: document type is not supported for creation')); assert.ok(text(button(bulk, 'Stage')).includes('Stage 1 document'));
  calls.length = 0; global.fetch = async (url, options) => { calls.push([url, options]); return options.method === 'POST' ? reply({ document: { id: 'new-procedure' } }) : reply({ document: { id: 'new-procedure' } }); };
  await button(bulk, 'Stage').props.onClick(); bulk.render();
  const creates = calls.filter(([, options]) => options.method === 'POST'); assert.equal(creates.length, 1); assert.equal(JSON.parse(creates[0][1].body).doc_type, 'procedure');
  assert.ok(bulk.html().includes(plan.name)); assert.ok(!bulk.html().includes(procedure.name), 'Unsupported rows remain pending without creating them');
  pass('WHG-003/004: creation allowlist fallback, unsupported intake blocked, feedback during pending approval and staff privacy');
}

async function submittedRecordReader() {
  const route = load('app/api/whs-monitor/record/route.js');
  const id = '00000000-0000-4000-8000-000000000001';
  let failure = false, missing = false, lookupError = false;
  access = { isAdmin: true, user: { id: 'worker' }, admin: { from(table) {
    assert.equal(table, 'whs_forms');
    const q = {
      select(columns) { assert.ok(!columns.includes('submission_key')); assert.ok(!columns.includes('created_by')); return q; },
      eq(key, value) { assert.equal(key, 'id'); assert.equal(value, id); return q; },
      async maybeSingle() { return { data: missing ? null : { id, form_type: 'pre_mobilisation', title: 'Synthetic saved form', status: 'submitted', details: { proceedStatus: 'clear' }, reviewed_by: 'admin-fixture', reviewed_at: '2026-12-10' }, error: lookupError ? { message: 'PRIVATE_DATABASE_ERROR' } : null }; },
    };
    return q;
  } } };
  const url = `https://synthetic.invalid/api/whs-monitor/record?kind=form&id=${id}`;
  let response = await route.GET(new Request(url));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.record.form_type, 'pre_mobilisation'); assert.equal(result.record.details.status, 'submitted');
  assert.equal(result.record.details.details.proceedStatus, 'clear');
  assert.ok(!JSON.stringify(result).includes('submission_key'));
  lookupError = true; assert.equal((await route.GET(new Request(url))).status, 500); lookupError = false;
  missing = true; assert.equal((await route.GET(new Request(url))).status, 404); missing = false;
  access.isAdmin = false; assert.equal((await route.GET(new Request(url))).status, 403);
  access.isAdmin = true;
  assert.equal((await route.GET(new Request(url.replace('kind=form', 'kind=invalid')))).status, 400);
  pass('WHG-010: saved-form print reads one authorised record, excludes submission keys and handles missing/denied records');
}

async function dashboardUI() {
  const component = load('components/WhsComplianceDashboard.js').default;
  const { WHS_FORM_TYPES } = await import('../lib/whsMonitoringStatus.mjs');
  const summary = { savedForms: 0, activeForms: 0, awaitingReview: 0, correctiveOpen: 0, completed: 0, archived: 0, needsReconciliation: 0, savedFirstAid: 0, firstAidActions: 0 };
  const empty = { forms: [], firstAid: [], summary, partial: false, partialSources: [], missingAuthors: false };
  const form = (id, extra = {}) => ({ id, kind: 'form', recordKind: 'form', form_type: 'near_miss', title: 'Synthetic form ' + id, status: 'submitted', lifecycle: 'awaiting_review', lifecycleLabel: 'Awaiting review & approval', active: true, auditComplete: false, currentAudit: null, author: 'Synthetic worker', created_at: '2026-12-10', form_date: '2026-12-10', notifiable_flag: false, ...extra });
  // useState slots: data, records, error and the view filter at index 9.
  const h = hooks(component);
  h.set(0, null); h.set(1, []); h.set(2, 'Synthetic register failure'); h.render();
  let html = h.html(); assert.ok(html.includes('role="alert"') && html.includes('Retry register'));
  global.fetch = async () => reply(empty); await button(h, 'Retry register').props.onClick(); h.render();
  html = h.html(); assert.ok(!html.includes('Synthetic register failure') && html.includes('No active records in this view'));
  h.set(0, { ...empty, partial: true, partialSources: ['WHS audits'] });   h.set(0, empty); h.render();
  global.fetch = async () => reply({ error: 'Reload failed' }, 503); await button(h, 'Refresh register').props.onClick(); h.render();
  html = h.html(); assert.ok(html.includes('Reload failed') && !html.includes('class="wcd-register"'), 'Failed refresh suppresses stale saved records');
  h.set(0, empty); h.set(2, ''); h.set(1, []);
  const forms = WHS_FORM_TYPES.map((form_type, index) => form('form-' + index, { form_type, title: 'Synthetic form ' + index }));
  const completed = form('completed-form', { form_type: 'near_miss', title: 'Completed saved form', status: 'reviewed', lifecycle: 'completed', lifecycleLabel: 'Audit complete / locked', active: false, auditComplete: true, currentAudit: { id: 'completed-audit', outcome: 'pass', corrective_status: 'closed' } });
  const archived = form('archived-form', { form_type: 'hazard_report', title: 'Archived saved form', status: 'archived', lifecycle: 'archived', lifecycleLabel: 'Archived / locked', active: false, auditComplete: true, currentAudit: { id: 'archive-audit', outcome: 'pass', corrective_status: 'closed' } });
  const firstAid = { id: 'first-aid-form', kind: 'first_aid', recordKind: 'first_aid', form_type: 'first_aid_check', title: 'First Aid Kit Check', status: 'recorded', lifecycle: 'first_aid_recorded', lifecycleLabel: 'Recorded — no action flagged', active: true, auditComplete: false, currentAudit: null, author: 'Synthetic worker', created_at: '2026-12-10', form_date: '2026-12-10' };
  const records = [...forms, completed, archived, firstAid];
  const populated = { ...empty, forms: records.filter(row => row.kind === 'form'), firstAid: [firstAid],
    summary: { ...summary, savedForms: 14, savedFirstAid: 1, activeForms: 12, awaitingReview: 12, completed: 1, archived: 1 } };
  h.set(0, populated); h.set(1, records); h.set(2, ''); h.render();
  html = h.html();
  assert.equal((html.match(/Submitted forms register/g) || []).length, 1, 'Only one Submitted forms register is rendered');
  assert.ok(html.includes('Print / Save PDF opens the selected saved record only') && html.includes('A4 landscape for the controlled SWMS page'));
  assert.ok(!html.includes('wm-queue') && !html.includes('Status breakdown') && !html.includes('By team member'));
  assert.ok(html.includes('Synthetic form 0') && !html.includes('Completed saved form') && !html.includes('Archived saved form'), 'Active view excludes audited-completed and archived records');
  for (const row of [...forms, firstAid]) {
    const print = find(h, node => typeof node.type === 'function' && node.props.recordUrl === `/api/whs-monitor/record?kind=${row.recordKind}&id=${row.id}`);
    assert.equal(print.props.record, undefined, 'Print reads the exact saved record rather than current summary metadata');
    assert.equal(print.props.token, 'synthetic-token');
  }
  h.set(9, 'completed'); h.render();
  for (const row of [completed, archived]) find(h, node => typeof node.type === 'function' && node.props.recordUrl === `/api/whs-monitor/record?kind=form&id=${row.id}`);
  h.set(9, 'active'); h.render();
  h.set(9, 'completed'); html = h.html();
  assert.ok(html.includes('Completed saved form') && html.includes('Archived saved form') && !html.includes('Synthetic form 0'));
  h.set(9, 'active');
  const openAction = form('action-form', { title: 'Open action saved form', status: 'actioned', lifecycle: 'corrective_open', lifecycleLabel: 'Corrective action open', auditComplete: true, currentAudit: { id: 'action-audit', outcome: 'fail', corrective_status: 'open', corrective_action: 'Record the missing control', corrective_due: '2026-01-01' } });
  const actionFirstAid = { ...firstAid, id: 'first-aid-action', title: 'First Aid action check', lifecycle: 'first_aid_action', lifecycleLabel: 'Action required — restock / replace' };
  h.set(0, { ...empty, summary: { ...summary, savedForms: 2, activeForms: 2, awaitingReview: 1, correctiveOpen: 1, savedFirstAid: 1, firstAidActions: 1 } });
  h.set(1, [form('awaiting-form'), openAction, actionFirstAid]); h.render();
  html = h.html(); assert.ok(html.includes('Open action saved form') && html.includes('Record the missing control') && html.includes('OVERDUE') && html.includes('First Aid action check'));
  assert.ok(html.includes('Close corrective action'), 'Only the recorded audit action can be closed');
  find(h, node => typeof node.type === 'function' && node.props.recordUrl === '/api/whs-monitor/record?kind=first_aid&id=first-aid-action');
  h.set(9, 'corrective'); html = h.html(); assert.ok(!html.includes('Synthetic form awaiting-form'));
  h.set(9, 'active');
  const reviewedNoAudit = form('reviewed-no-audit', { title: 'Status without saved audit', status: 'reviewed', lifecycle: 'audit_required', lifecycleLabel: 'Audit required — reconcile status', active: true, auditComplete: false });
  h.set(1, [reviewedNoAudit]); h.render(); html = h.html();
  assert.ok(html.includes('Status without saved audit') && html.includes('The form status is not backed by a saved audit'));
  assert.ok(html.includes('Review / Audit'));

  const previousWindow = global.window;
  let events = 0;
  global.window = { dispatchEvent: event => { assert.equal(event.type, 'ecology:whs-records-changed'); events += 1; }, Event };
  try {
    const updated = hooks(component);
    const awaiting = form('review-form');
    const completeFixture = { ...empty, forms: [completed], summary: { ...summary, savedForms: 1, completed: 1 } };
    updated.set(0, { ...empty, forms: [awaiting], summary: { ...summary, savedForms: 1, activeForms: 1, awaitingReview: 1 } });
    updated.set(1, [awaiting]); updated.render();
    const fetchCalls = [];
    global.fetch = async (url, options) => {
      fetchCalls.push([url, options]);
      if (String(url) === '/api/whs-monitor/record?kind=form&id=review-form') return reply({ record: { id: 'review-form', form_type: 'near_miss', title: awaiting.title, details: { id: 'review-form', status: 'submitted', private: 'SYNTHETIC_SUBMITTED_DETAILS' } } });
      if (String(url) === '/api/whs-submissions') return reply(completeFixture);
      if (String(url) === '/api/whs-audits' && options.method === 'POST') return reply({ audit: { id: 'saved-audit' } }, 201);
      throw new Error('Unexpected fetch ' + url);
    };
    await button(updated, 'Review / Audit').props.onClick(); updated.render();
    assert.ok(find(updated, node => node.props.role === 'dialog'));
    assert.ok(!updated.html().includes('SYNTHETIC_SUBMITTED_DETAILS'), 'Confidential details stay collapsed until requested');
    find(updated, node => typeof node.type === 'function' && node.props.details?.private === 'SYNTHETIC_SUBMITTED_DETAILS');
    assert.ok(updated.html().includes('View submitted form'), 'The exact saved details are available through the collapsed viewer');
    const saving = button(updated, 'Record audit & complete review').props.onClick;
    const first = saving(); updated.render(); const duplicate = button(updated, 'Recording audit…').props.onClick(); updated.render(); assert.equal(button(updated, 'Recording audit…').props.disabled, true);
    await Promise.all([first, duplicate]); updated.render();
    const audits = fetchCalls.filter(([url, options]) => url === '/api/whs-audits' && options.method === 'POST');
    assert.equal(audits.length, 1, 'Duplicate audit clicks never replay the decision');
    assert.equal(events, 1, 'A completed saved audit broadcasts one cross-dashboard refresh event');
    assert.ok(!updated.html().includes('role="dialog"'), 'Saved audit closes the modal');
    assert.ok(!updated.html().includes('Completed saved form'), 'Real saved-audit refresh removes the completed record from Active');
    const secondUpdated = hooks(component);
    const openRow = form('close-form', { title: 'Saved corrective action', status: 'actioned', lifecycle: 'corrective_open', lifecycleLabel: 'Corrective action open', currentAudit: { id: 'close-audit', outcome: 'fail', corrective_status: 'open', corrective_action: 'Correct the control' } });
    secondUpdated.set(0, { ...empty, summary: { ...summary, savedForms: 1, activeForms: 1, correctiveOpen: 1 } });
    secondUpdated.set(1, [openRow]); secondUpdated.render();
    global.fetch = async (url, options) => {
      if (url === '/api/whs-audits' && options.method === 'PATCH') {
        assert.deepEqual(JSON.parse(options.body), { audit_id: 'close-audit', corrective_status: 'closed' }); return reply({ audit: { corrective_status: 'closed' } });
      }
      if (url === '/api/whs-submissions') return reply(empty);
      throw new Error('Unexpected fetch ' + url);
    };
    await button(secondUpdated, 'Close corrective action').props.onClick(); secondUpdated.render();
    assert.ok(secondUpdated.html().includes('No active records in this view'));
    assert.equal(events, 2, 'Closing the saved action also refreshes the dashboard');
  } finally {
    if (previousWindow === undefined) delete global.window; else global.window = previousWindow;
  }
  pass('WHG-006/010: single register, all exact-print types, audit-backed active/completed filters, open action retention, duplicate-save locks and refresh signals');
}

async function supportUI() {
  const h = hooks(load('components/PsychosocialSupportCard.js').default);
  let html = h.html(); assert.ok(html.includes('Preferred contact (optional)') && html.includes('Support or review requested (required)'));
  const labels = nodes(h.tree, n => n.type === 'label'); assert.equal(labels.length, 3); assert.ok(labels.every(n => nodes(n, c => ['input', 'textarea', 'select'].includes(c.type)).length === 1));
  await button(h, 'Submit confidential request').props.onClick(); h.render();
  const summary = find(h, n => n.type === 'textarea'); assert.equal(summary.props['aria-invalid'], true); assert.ok(summary.props['aria-describedby']); html = h.html(); assert.ok(html.includes('role="alert"'));
  const cssSource = fs.readFileSync(path.join(root, 'components/WhsAuditFixes.module.css'), 'utf8');
  for (const value of ['Quicksand-Regular.ttf', 'Quicksand-Bold.ttf', '#3b7438', '#244638', '#4197d0', '#a87c4f', '.feedback', '.supportField', 'grid-column: 1 / -1']) assert.ok(cssSource.includes(value), value);
  require('postcss').parse(cssSource);
  pass('WHG-009: persistent support labels, summary error association and parseable isolated corporate styling');
}

(async () => {
  try {
    global.fetch = () => { throw new Error('No network adapter exists in this test'); };
    await incidentRoutes(); await manualArchiveRoutes(); await rollups(); await incidentUI(); await governanceUI(); await submittedRecordReader(); await dashboardUI(); await supportUI();
    console.log('WHS audit fixes: all targeted synthetic route, handler and static-render regressions passed.');
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
