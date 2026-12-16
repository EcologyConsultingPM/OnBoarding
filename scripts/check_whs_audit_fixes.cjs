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

async function rollups() {
  const { countWhsStatusGroups, firstAidHasActions, normaliseWhsForm, signalWhsRecordsChanged, WHS_RECORDS_CHANGED } = await import('../lib/whsMonitoringStatus.mjs');
  assert.deepEqual(countWhsStatusGroups(['draft', 'submitted', 'ready_for_review', 'approved', 'reviewed', 'actioned', 'archived'].map(status => ({ status }))), { draft: 1, in_review: 2, reviewed: 4 });
  assert.equal(firstAidHasActions({ restock_register: [{ item: 'fixture' }] }), true);
  assert.equal(firstAidHasActions({ selected_kits: [{ outcome: 'Failed — kit removed from service' }] }), true);
  assert.equal(firstAidHasActions({ selected_kits: [{ outcome: 'Pass' }], restock_register: [] }), false);
  assert.equal(normaliseWhsForm({ id: 'form-fixture', form_type: 'pre_mobilisation', status: 'submitted' }, 'Synthetic worker').recordKind, 'form');
  let emitted = 0;
  signalWhsRecordsChanged({ dispatchEvent: event => { assert.equal(event.type, WHS_RECORDS_CHANGED); emitted += 1; }, Event });
  assert.equal(emitted, 1); signalWhsRecordsChanged(null);
  const monitor = load('app/api/whs-monitor/route.js');
  const compliance = load('app/api/whs-compliance/route.js');
  let failures = new Set(), fixture = {}, userFailure = false, partialUsers = false;
  const queried = [];
  const query = table => {
    const record = { table };
    const q = {
      select(columns, options) { record.columns = columns; record.options = options; return q; },
      order() { return q; }, limit(limit) { record.limit = limit; return q; },
      then(resolve, reject) {
        queried.push(record);
        const data = fixture[table]?.data || [];
        const count = fixture[table]?.count ?? data.length;
        return Promise.resolve({ data: failures.has(table) ? null : data, count, error: failures.has(table) ? { message: 'PRIVATE_DATABASE_ERROR' } : null }).then(resolve, reject);
      },
    };
    return q;
  };
  const reset = () => {
    failures = new Set(); fixture = {}; userFailure = false; queried.length = 0; partialUsers = false; denied = null;
    access = { user: { id: 'worker' }, isAdmin: true, admin: { from: query, auth: { admin: { listUsers: async () => ({ data: { users: [], total: partialUsers ? 2 : 0 }, error: userFailure ? { message: 'PRIVATE_DIRECTORY_ERROR' } : null }) } } } };
  };
  for (const [api, sourceNames, key] of [[monitor, ['whs_drafts', 'toolbox_talk_records', 'incident_reports', 'whs_forms', 'first_aid_kit_checks'], 'summary'], [compliance, ['whs_forms', 'whs_audits'], 'totals']]) {
    for (const source of sourceNames) {
      reset(); failures.add(source);
      let response = await api.GET(request('GET')); assert.equal(response.status, 503, source);
      let data = await response.json(); assert.equal(data[key], undefined); assert.equal(data.unavailableSources.length, 1); assert.ok(!JSON.stringify(data).includes('PRIVATE_DATABASE_ERROR'));
      failures.clear(); response = await api.GET(request('GET')); assert.equal(response.status, 200, 'Successful retry'); data = await response.json(); assert.equal(data.partial, false);
      assert.ok(Object.values(data[key]).every(value => value === 0), 'Genuinely empty datasets return valid zero totals');
    }
    for (const source of sourceNames) {
      reset(); fixture[source] = { data: [], count: 1001 };
      const data = await (await api.GET(request('GET'))).json(); assert.equal(data.partial, true); assert.equal(data.partialSources.length, 1, source);
      assert.ok(queried.every(q => Number.isInteger(q.limit) && q.limit > 0 && q.options.count === 'exact'), 'All sources explicitly bounded with count metadata');
    }
  }
  reset(); userFailure = true; let response = await monitor.GET(request('GET')); assert.equal(response.status, 503); assert.equal((await response.json()).summary, undefined);
  reset(); partialUsers = true; assert.ok((await (await monitor.GET(request('GET'))).json()).partialSources.includes('Team directory'));
  reset(); fixture.incident_reports = { data: [{ id: 'incident-1', status: 'ready_for_review', incident_types: ['Near miss'], created_by: 'worker' }], count: 3 };
  const monitorData = await (await monitor.GET(request('GET'))).json(); assert.equal(monitorData.summary.totalIncidents, 1); assert.equal(monitorData.awaiting.length, 1); assert.equal(monitorData.partial, true, 'Detect lower server row caps');
  reset(); fixture.whs_forms = { data: [{ id: 'form-1', status: 'submitted', form_type: 'near_miss' }] }; fixture.whs_audits = { data: [{ id: 'old', form_id: 'form-1', outcome: 'fail', audited_at: '2026-12-01' }, { id: 'new', form_id: 'form-1', outcome: 'pass', audited_at: '2026-12-09', checks: [] }] };
  const complianceData = await (await compliance.GET(request('GET'))).json(); assert.equal(complianceData.totals.audited, 1); assert.equal(complianceData.failed, 0); assert.equal(complianceData.passed, 1);
  reset(); fixture.whs_forms = { data: ['submitted', 'reviewed', 'actioned', 'archived'].map((status, index) => ({ id: `form-${index}`, title: `Synthetic form ${index}`, form_type: 'pre_mobilisation', status, created_by: 'worker', updated_at: '2026-12-10' })) };
  fixture.first_aid_kit_checks = { data: [
    { id: 'first-aid-clear', checked_by: 'worker', selected_kits: [], restock_register: [] },
    { id: 'first-aid-actions', checked_by: 'worker', selected_kits: [], restock_register: [{ item: 'Synthetic restock' }] },
  ] };
  const submittedData = await (await monitor.GET(request('GET'))).json();
  assert.equal(submittedData.summary.totalForms, 4); assert.equal(submittedData.summary.totalFirstAid, 2);
  assert.equal(submittedData.summary.totalReviewedForms, 3); assert.equal(submittedData.summary.awaitingReview, 2);
  assert.deepEqual(submittedData.byStatus.forms, { draft: 0, in_review: 1, reviewed: 3 });
  assert.deepEqual(submittedData.byStatus.firstAid, { draft: 1, in_review: 1, reviewed: 0 });
  assert.equal(submittedData.awaiting.find(row => row.id === 'form-0').recordKind, 'form');
  assert.equal(submittedData.awaiting.find(row => row.id === 'first-aid-actions').recordKind, 'first_aid');
  assert.ok(!submittedData.awaiting.some(row => row.id === 'first-aid-clear'), 'Clear First Aid checks are recorded but not falsely awaiting review');
  assert.equal(submittedData.people[0].forms, 4); assert.equal(submittedData.people[0].inReview, 2); assert.equal(submittedData.people[0].reviewed, 3);
  assert.equal(submittedData.people[0].approved, undefined, 'A clear First Aid check is not counted as a reviewed form');
  reset(); access.isAdmin = false; assert.equal((await monitor.GET(request('GET'))).status, 403); assert.equal((await compliance.GET(request('GET'))).status, 403); assert.equal(queried.length, 0);
  reset(); denied = reply({ error: 'Denied' }, 403); assert.equal((await monitor.GET(request('GET'))).status, 403); assert.equal((await compliance.GET(request('GET'))).status, 403); assert.equal(queried.length, 0); denied = null;
  pass('WHG-006: every rollup source and directory failure, empty results, retry, caps and current-audit deduplication');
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
  const monitor = hooks(load('components/AdminWhsMonitor.js').default);
  const empty = { summary: { totalDrafts: 0, totalTalks: 0, totalIncidents: 0, totalFirstAid: 0, awaitingReview: 0 }, byStatus: { drafts: {}, talks: {}, incidents: {} }, awaiting: [], people: [], firstAid: [], partial: false, partialSources: [] };
  monitor.set(0, empty); monitor.set(1, 'Synthetic monitoring failure'); monitor.render();
  let html = monitor.html(); assert.ok(html.includes('role="alert"') && html.includes('Retry WHS dashboard')); assert.ok(!html.includes('All submitted WHS records have been actioned'));
  global.fetch = async () => reply(empty); await button(monitor, 'Retry WHS dashboard').props.onClick();
  html = monitor.html(); assert.ok(!html.includes('Synthetic monitoring failure') && html.includes('No records are currently awaiting review'));
  monitor.set(0, { ...empty, partial: true, partialSources: ['First aid checks'] }); html = monitor.html(); assert.ok(html.includes('Partial dataset') && html.includes('The dataset is partial'));
  global.fetch = async () => reply({ error: 'Reload failed' }, 503); await button(monitor, 'Refresh WHS dashboard').props.onClick();
  html = monitor.html(); assert.ok(html.includes('Reload failed') && !html.includes('wm-summary'), 'Failed refresh suppresses stale totals');
  monitor.set(1, '');
  monitor.set(0, {
    ...empty,
    summary: { ...empty.summary, totalForms: 4, totalFirstAid: 2, totalReviewedForms: 3, awaitingReview: 2 },
    byStatus: { forms: { draft: 0, in_review: 1, reviewed: 3 }, firstAid: { draft: 1, in_review: 1, reviewed: 0 }, drafts: { draft: 0, ready_for_review: 0, approved: 0 }, talks: {}, incidents: {} },
    awaiting: [{ id: 'form-fixture', kind: 'Daily Risk Assessment', title: 'Synthetic submission', author: 'Synthetic worker', recordKind: 'form', updated_at: '2026-12-10' }],
    firstAid: [{ id: 'first-aid-fixture', check_date: '2026-12-10', checked_by_name: 'Synthetic worker' }],
    people: [{ email: 'Synthetic worker', drafts: 0, talks: 0, incidents: 0, forms: 4, firstAid: 2, inReview: 2, reviewed: 3 }],
  });
  html = monitor.html();
  assert.ok(html.includes('Submitted forms') && html.includes('Reviewed / closed forms'));
  assert.ok(html.includes('1 in review') && html.includes('3 reviewed / closed') && html.includes('1 recorded / no action') && html.includes('1 action required'));
  assert.ok(html.includes('Submitted forms</th>') && html.includes('In review</th>') && html.includes('Reviewed / closed</th>'));
  assert.ok(html.includes('data-record-url="/api/whs-monitor/record?kind=form&amp;id=form-fixture"'), 'Queue uses the exact saved-form print reader');
  assert.ok(html.includes('data-record-url="/api/whs-monitor/record?kind=first_aid&amp;id=first-aid-fixture"'));
  const compliance = hooks(load('components/WhsComplianceDashboard.js').default);
  const emptyCompliance = { byForm: {}, failedByCat: {}, reviewStatus: {}, openActions: [], totals: { submitted: 0, awaiting: 0, failedChecks: 0, audited: 0 }, passed: 0, failed: 0, overall: null, medianReviewHours: null, partial: false };
  compliance.set(2, 'Synthetic compliance failure'); compliance.render();
  global.fetch = async url => reply(url.endsWith('/whs-compliance') ? emptyCompliance : { forms: [] }); await button(compliance, 'Retry compliance dashboard').props.onClick();
  html = compliance.html(); assert.ok(!html.includes('Synthetic compliance failure') && html.includes('No submissions yet'));
  compliance.set(0, { ...emptyCompliance, partial: true, partialSources: ['WHS audits'] }); html = compliance.html(); assert.ok(html.includes('Partial dataset'));
  // A failed load clears data before setting its error; loaded data plus an
  // error instead represents a saved-action warning with the register retained.
  compliance.set(0, null); compliance.set(2, 'Read unavailable'); compliance.render(); global.fetch = async () => reply({ error: 'Read unavailable' }, 503); await button(compliance, 'Retry compliance dashboard').props.onClick();
  html = compliance.html(); assert.ok(html.includes('Read unavailable') && !html.includes('wcd-metric-v'));
  pass('WHG-006: dashboard retry recovery, stale total suppression, truthful empty queues and partial-result warnings');

  let events = 0;
  const previousWindow = global.window;
  global.window = { dispatchEvent: event => { assert.equal(event.type, 'ecology:whs-records-changed'); events += 1; }, Event };
  try {
    const updated = hooks(load('components/WhsComplianceDashboard.js').default);
    updated.set(0, emptyCompliance); updated.set(3, { id: 'audit-fixture', form_type: 'near_miss', title: 'Synthetic form', details: {} });
    updated.render();
    global.fetch = async url => url.endsWith('/whs-compliance') ? reply(emptyCompliance) : reply({ forms: [] });
    await button(updated, 'Record audit').props.onClick();
    assert.equal(events, 1, 'A saved audit refreshes the parent monitoring dashboard');
    assert.equal(updated.html().includes('Synthetic compliance failure'), false);
  } finally {
    if (previousWindow === undefined) delete global.window; else global.window = previousWindow;
  }
  pass('WHG-010: saved audit completion broadcasts one cross-dashboard refresh event');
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
    await incidentRoutes(); await rollups(); await incidentUI(); await governanceUI(); await submittedRecordReader(); await dashboardUI(); await supportUI();
    console.log('WHS audit fixes: all targeted synthetic route, handler and static-render regressions passed.');
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
