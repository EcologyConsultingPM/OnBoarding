// Bounded parent UI regressions. Compile the actual shipped components with
// installed Next SWC; isolate imports, auth, transport, window and React hooks.
// No browser, live network/database, migrations, build or other test runner.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const swc = require('next/dist/build/swc');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const monitoringStatusSource = read('lib/whsMonitoringStatus.mjs').replace(/^export /gm, '');
const settle = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));
let checks = 0;
async function check(name, run) { await run(); checks += 1; console.log('PASS ' + name); }
async function compile(file, name) {
  const source = read(file);
  const code = (await swc.transform(source, {
    filename: file,
    jsc: { parser: { syntax: 'ecmascript', jsx: true }, target: 'es2022', transform: { react: { runtime: 'classic', pragma: 'createElement' } } },
    module: { type: 'es6' },
  })).code;
  const icons = source.match(/import \{([^{}]+)\} from "lucide-react"/)?.[1].split(',').map(value => value.trim()).filter(Boolean) || [];
  return { code: code.replace(/^import[\s\S]*?;\n/gm, '').replace(/^export default /gm, '').replace(/^export /gm, '') + '\nglobalThis.Component = ' + name + ';', icons };
}
function harness(compiled, props = {}) {
  let cursor = 0, tree, pendingEffects = [];
  const slots = [], requests = [], listeners = new Map();
  const events = [];
  const session = { access_token: 'synthetic-token', user: { id: 'synthetic-worker' } };
  const changed = (before, after) => !before || !after || before.length !== after.length || after.some((value, index) => !Object.is(value, before[index]));
  const window = {
    Event,
    localStorage: { getItem: () => '', setItem() {}, removeItem() {} },
    addEventListener(type, handler) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(handler); },
    removeEventListener(type, handler) { listeners.get(type)?.delete(handler); },
    confirm() { throw new Error('No confirm/mutation adapter exists in this test'); },
    dispatchEvent(event) { events.push(event); },
  };
  const context = vm.createContext({
    console, Date, Math, JSON, Intl, Set, Map, Event, Response, AbortController, URL, URLSearchParams, window,
    React: { Fragment: 'fragment' },
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, value => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value; }];
    },
    useRef(initial) { const index = cursor++; if (!slots[index]) slots[index] = { kind: 'ref', value: { current: initial } }; return slots[index].value; },
    useCallback(fn, deps) { const index = cursor++; if (!slots[index] || changed(slots[index].deps, deps)) slots[index] = { kind: 'callback', deps, value: fn }; return slots[index].value; },
    useMemo(fn, deps) { const index = cursor++; if (!slots[index] || changed(slots[index].deps, deps)) slots[index] = { kind: 'memo', deps, value: fn() }; return slots[index].value; },
    useEffect(fn, deps) {
      const index = cursor++, old = slots[index];
      if (!old || changed(old.deps, deps)) pendingEffects.push(() => { old?.cleanup?.(); slots[index] = { kind: 'effect', deps, cleanup: fn() }; });
    },
    useAuth: () => ({ session, isAdmin: true, loading: false }),
    fetch(url, init = {}) {
      const urlString = String(url);
      assert.ok(['/api/whs-compliance', '/api/whs-forms', '/api/whs-audits', '/api/admin/project-tracker'].includes(urlString), 'Unexpected synthetic request: ' + urlString);
      return new Promise((resolve, reject) => requests.push({ url: urlString, init, respond(body, status = 200) { resolve(Response.json(body, { status })); }, fail() { reject(new Error('Synthetic transport failure')); } }));
    },
    FORM_SCHEMAS: { site_erp: { label: 'Site ERP' } }, whsFormDisplayTitle: (_, title) => title,
    styles: new Proxy({}, { get: (_, key) => String(key) }),
    PreMobilisationBiologicalRecord: 'PreMobilisationBiologicalRecord', GeneralEcologicalSwmsRecord: 'GeneralEcologicalSwmsRecord', CompletedWhsPrintButton: 'CompletedWhsPrintButton',
    ProjectTrackerExport: 'ProjectTrackerExport', AdminTimesheetImporter: 'AdminTimesheetImporter', ProjectRoleCostOverview: 'ProjectRoleCostOverview', ProjectQADashboard: 'ProjectQADashboard',
    budgetPeriodLabel: () => '', monthBudgetPeriod: () => ({}), serviceMonthForSource: () => '', STANDARD_WORK_CATEGORIES: [], PROJECT_SOURCES_CHANGED: 'ec:project-sources-changed',
    ...Object.fromEntries(compiled.icons.map(name => [name, name])),
  });
  vm.runInContext(monitoringStatusSource, context);
  vm.runInContext(compiled.code, context);
  const render = () => { cursor = 0; tree = context.Component(props); const effects = pendingEffects; pendingEffects = []; effects.forEach(fn => fn()); return tree; };
  const nodes = predicate => {
    const found = [];
    const walk = node => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object' || !node.props) return;
      if (predicate(node)) found.push(node);
      walk(node.props.children);
      // Expand actual pure local children, including the tracker tab controls.
      // Imported child panels remain sentinels; their mounting and props matter.
      if (typeof node.type === 'function' && ['TrackerDetailTabs', 'Metric', 'Gauge'].includes(node.type.name)) walk(node.type(node.props));
    };
    walk(tree); return found;
  };
  const textOf = node => Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  const button = label => {
    const node = nodes(node => node.type === 'button' && textOf(node).replace(/\s+/g, ' ').trim() === label)[0];
    assert.ok(node, 'Missing actual component button: ' + label); return node;
  };
  const click = label => { const result = button(label).props.onClick(); render(); return result; };
  const unmount = () => slots.filter(slot => slot?.kind === 'effect').forEach(slot => slot.cleanup?.());
  render();
  return { requests, events, render, nodes, button, click, textOf, unmount, props, get tree() { return tree; } };
}
const hasClass = (ui, name) => ui.nodes(node => String(node.props.className || '').split(/\s+/).includes(name)).length > 0;
const mutations = ui => ui.requests.filter(request => !['GET', undefined].includes(request.init.method));
async function reply(request, body, status = 200) { assert.ok(request, 'Expected synthetic request'); request.respond(body, status); await settle(); }
const savedForm = { id: 'synthetic-form', form_type: 'near_miss', title: 'Synthetic saved form', status: 'submitted', author: 'Synthetic worker', created_at: '2026-12-11T03:00:00Z' };
function complianceFixture(idKey = 'id') {
  const audit = { [idKey]: 'synthetic-audit', form_id: savedForm.id, outcome: 'pass', checks: [{ label: 'Saved check', status: 'pass' }], corrective_status: 'none' };
  return { byForm: { 'Near Miss': 1 }, failedByCat: {}, reviewStatus: { submitted: 1 }, openActions: [], totals: { submitted: 1, awaiting: 0, failedChecks: 0, audited: 1 }, passed: 1, failed: 0, overall: 100, medianReviewHours: 1, partial: false, auditByForm: { [savedForm.id]: audit } };
}
async function loadCompliance(ui, fixture, start = 0) {
  assert.equal(ui.requests[start].url, '/api/whs-compliance');
  assert.equal(ui.requests[start + 1].url, '/api/whs-forms');
  await reply(ui.requests[start], fixture); await reply(ui.requests[start + 1], { forms: [savedForm] }); ui.render();
}
const trackerProject = () => ({
  id: 'synthetic-project', name: 'Synthetic project', status: 'Active', health: 'On Track', healthReasons: [], clientName: 'Synthetic client', sources: [], teamCount: 0, taskCompletion: 0,
  activityPosition: [], activitySummary: {}, entrySummary: { count: 0, all: [] },
  financials: { overallBudget: 1000, chargeOutSpend: 100, chargeOutSpendComplete: true, remainingBudget: 900, budgetHours: 10, usedHours: 1, remainingHours: 9, timesheetActuals: {}, historicalActuals: {}, unassigned: {} },
});
async function main() {
  const complianceCode = await compile('components/WhsComplianceDashboard.js', 'WhsComplianceDashboard');
  const trackerCode = await compile('components/AdminProjectTracker.js', 'AdminProjectTracker');
  for (const idKey of ['id', 'audit_id']) await check('PARENT-01 saved-audit ' + idKey + ' reconciliation is PATCH-only and warning keeps the recovery button', async () => {
    const ui = harness(complianceCode), fixture = complianceFixture(idKey);
    try {
      await loadCompliance(ui, fixture);
      assert.equal(ui.button('Audited').props.disabled, true, 'Saved audit disables another decision');
      assert.equal(ui.button('Reconcile saved audit').props.disabled, false);
      const operation = ui.click('Reconcile saved audit');
      assert.equal(ui.button('Reconciling…').props.disabled, true);
      assert.equal(mutations(ui).length, 1);
      const patch = mutations(ui)[0];
      assert.equal(patch.url, '/api/whs-audits'); assert.equal(patch.init.method, 'PATCH');
      assert.equal(patch.init.headers.Authorization, 'Bearer synthetic-token');
      assert.deepEqual(JSON.parse(patch.init.body), { action: 'reconcile', audit_id: 'synthetic-audit' }, 'No form/outcome/checks or new-decision payload');
      const warning = 'Audit saved; form history synchronisation still needs reconciliation.';
      await reply(patch, { audit: fixture.auditByForm[savedForm.id], warning });
      ui.render(); assert.equal(hasClass(ui, 'wcd-metric-v'), false, 'Authoritative reload hides old totals');
      await loadCompliance(ui, fixture, 3); await operation; ui.render();
      assert.ok(ui.nodes(node => node.props.role === 'alert' && ui.textOf(node).includes(warning)).length, 'Server warning is rendered inline');
      assert.ok(hasClass(ui, 'wcd-metric-v'), 'Loaded metrics remain with a saved-action warning');
      assert.equal(ui.button('Reconcile saved audit').props.disabled, false, 'Warning must not replace the loaded register');
      assert.equal(ui.button('Audited').props.disabled, true);
      assert.equal(ui.events.filter(event => event.type === 'ecology:whs-records-changed').length, 1, 'Successful reconciliation refreshes the parent monitoring dashboard');
      assert.equal(ui.nodes(node => node.type === 'button' && ui.textOf(node).trim() === 'Record audit').length, 0, 'No new-decision modal');
      assert.equal(mutations(ui).length, 1, 'Successful refresh never replays a decision/mutation');
      // Retry reconciliation from the warning state, without recording an audit.
      const retry = ui.click('Reconcile saved audit');
      assert.deepEqual(JSON.parse(mutations(ui)[1].init.body), { action: 'reconcile', audit_id: 'synthetic-audit' });
      await reply(mutations(ui)[1], { audit: fixture.auditByForm[savedForm.id] });
      await loadCompliance(ui, fixture, 6); await retry; ui.render();
      assert.equal(ui.nodes(node => node.props.role === 'alert').length, 0, 'Successful retry clears the warning');
      assert.equal(ui.button('Reconcile saved audit').props.disabled, false);
      assert.ok(mutations(ui).every(request => request.init.method === 'PATCH'), 'No POST/new audit decision during recovery');
    } finally { ui.unmount(); }
  });
  await check('PARENT-02 failed reconciliation retains loaded data, warning/error and retry control without a new decision', async () => {
    const ui = harness(complianceCode);
    try {
      await loadCompliance(ui, complianceFixture());
      const operation = ui.click('Reconcile saved audit');
      await reply(mutations(ui)[0], { error: 'Synthetic reconciliation conflict' }, 409); await operation; ui.render();
      assert.match(ui.textOf(ui.tree), /Synthetic reconciliation conflict/);
      assert.ok(hasClass(ui, 'wcd-metric-v'));
      assert.equal(ui.button('Reconcile saved audit').props.disabled, false);
      assert.equal(ui.button('Audited').props.disabled, true);
      assert.equal(ui.requests.length, 3, 'Rejected action causes no refresh or replay');
    } finally { ui.unmount(); }
  });
  await check('PARENT-03 genuine refresh failure is fail-closed and suppresses previously loaded totals/register', async () => {
    const ui = harness(complianceCode);
    try {
      const fixture = complianceFixture(); await loadCompliance(ui, fixture);
      const operation = ui.click('Reconcile saved audit'); await reply(mutations(ui)[0], { audit: fixture.auditByForm[savedForm.id] });
      await reply(ui.requests[3], { error: 'Synthetic read unavailable' }, 503); await reply(ui.requests[4], { forms: [savedForm] }); await operation; ui.render();
      assert.match(ui.textOf(ui.tree), /Synthetic read unavailable/);
      assert.equal(hasClass(ui, 'wcd-metric-v'), false, 'Stale totals must remain suppressed');
      assert.equal(hasClass(ui, 'wcd-register'), false, 'Stale register must remain suppressed');
      assert.equal(ui.button('Retry compliance dashboard').props.disabled, false);
      assert.equal(mutations(ui).length, 1);
      const retry = ui.click('Retry compliance dashboard'); await loadCompliance(ui, fixture, 5); await retry; ui.render();
      assert.ok(hasClass(ui, 'wcd-metric-v')); assert.equal(ui.button('Reconcile saved audit').props.disabled, false);
      assert.equal(mutations(ui).length, 1, 'Read retry does not replay saved audit');
    } finally { ui.unmount(); }
  });
  await check('PARENT-04 actual tracker QA tab excludes ordinary metrics/detail panels and restores them on return', async () => {
    const ui = harness(trackerCode, { qaVisibility: 'visible' });
    try {
      await reply(ui.requests[0], { projects: [trackerProject()], financialReady: true }); ui.render();
      assert.ok(hasClass(ui, 'apt-metrics')); assert.ok(hasClass(ui, 'apt-grid'));
      ui.click('Internal QA');
      const qa = ui.nodes(node => node.type === 'ProjectQADashboard');
      assert.equal(qa.length, 1); assert.equal(qa[0].props.projectId, 'synthetic-project'); assert.equal(qa[0].props.embedded, true);
      assert.equal(hasClass(ui, 'apt-metrics'), false, 'QA has no ordinary project metrics');
      assert.equal(hasClass(ui, 'apt-grid'), false, 'QA has no ordinary detail grid/panels');
      assert.equal(hasClass(ui, 'apt-card'), false, 'QA has no ordinary detail cards');
      assert.ok(hasClass(ui, 'apt-project-list'), 'Project selection remains available');
      assert.doesNotMatch(ui.textOf(ui.tree), /All recorded timesheet hours and costs|No budget assignment:/);
      for (const [visibility, message] of [['loading', 'Checking QA access…'], ['error', 'Could not check QA access. Please refresh.'], ['hidden', 'You do not have access to Internal QA.']]) {
        ui.props.qaVisibility = visibility; ui.render();
        assert.equal(ui.nodes(node => node.type === 'ProjectQADashboard').length, visibility === 'hidden' ? 0 : 1, 'Same-actor revalidation retains the authorised child; confirmed denial removes it');
        if (visibility !== 'hidden') assert.ok(ui.nodes(node => node.props.hidden === true && node.props.inert === '').length, 'Retained private QA is hidden and inert while access is rechecked');
        assert.ok(ui.nodes(node => node.props.role === 'status' && ui.textOf(node).includes(message)).length);
        assert.equal(hasClass(ui, 'apt-metrics'), false); assert.equal(hasClass(ui, 'apt-grid'), false);
      }
      ui.props.qaVisibility = 'visible'; ui.render(); ui.click('Overview');
      assert.equal(ui.nodes(node => node.type === 'ProjectQADashboard').length, 0);
      assert.ok(hasClass(ui, 'apt-metrics')); assert.ok(hasClass(ui, 'apt-grid')); assert.ok(hasClass(ui, 'apt-card'));
      ui.click('Budget & variations'); assert.ok(hasClass(ui, 'apt-allocations')); assert.ok(hasClass(ui, 'apt-metrics'));
      ui.click('Internal QA'); assert.equal(hasClass(ui, 'apt-allocations'), false); assert.equal(hasClass(ui, 'apt-metrics'), false);
      assert.equal(mutations(ui).length, 0, 'Detail navigation never mutates project data');
      assert.equal(ui.requests.length, 1, 'Tab/access-state changes do not refetch portfolio');
    } finally { ui.unmount(); }
  });
  console.log('Parent integration UI: ' + checks + ' isolated actual-component checks passed. No live services were called.');
}
// Keep Node alive until completion and fail boundedly if a synthetic response
// is missing; pending Promises alone would otherwise allow a silent exit.
const watchdog = setTimeout(() => { console.error('Parent UI checks timed out waiting for a synthetic response.'); process.exitCode = 1; }, 15000);
main().catch(error => { console.error(error.stack); process.exitCode = 1; }).finally(() => clearTimeout(watchdog));
