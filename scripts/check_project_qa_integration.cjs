const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');
const React = require('react');
const render = require('react-dom/server').renderToStaticMarkup;
const babel = require('next/dist/compiled/babel/core');
const root = path.resolve(__dirname, '..');
let index = 0, states = [], overrides = {};
const auth = { session: { access_token: 'synthetic-not-a-real-token', user: { id: 'test-admin' } }, isAdmin: true };
const react = { ...React, useState(initial) { const i = index++; const value = Object.hasOwn(overrides, i) ? overrides[i] : typeof initial === 'function' ? initial() : initial; states[i] = value; return [value, () => {}]; } };
function check(ok, message) { if (!ok) throw new Error(message); console.log('PASS', message); }
function load(file, extra = '') {
  const m = new Module(path.join(root, file), module); m.filename = path.join(root, file); m.paths = Module._nodeModulePaths(path.dirname(m.filename));
  const old = m.require.bind(m);
  m.require = spec => {
    if (spec === 'react') return react;
    if (spec.startsWith('@babel/runtime/')) return old('next/dist/compiled/' + spec);
    if (spec.endsWith('AuthProvider')) return { useAuth: () => auth };
    if (spec.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
    if (spec.endsWith('ProjectQADashboard')) return { __esModule: true, default: props => React.createElement('div', { 'data-embedded-qa-project': props.projectId, 'data-setup-mode': props.setupMode || false }) };
    if (spec.startsWith('./')) return { __esModule: true, default: () => null, ACTIVITY_STATUS: {} };
    return old(spec);
  };
  const code = babel.transformSync(fs.readFileSync(m.filename, 'utf8') + extra, { presets: [['next/babel', { 'preset-env': { modules: 'commonjs' } }]], filename: m.filename, babelrc: false, configFile: false }).code;
  m._compile(code, m.filename); return m.exports;
}
function html(Component, props, state = {}) { index = 0; states = []; overrides = state; return render(React.createElement(Component, props)); }
const setup = load('components/AdminProjectSetup.js', '\nexport { PROJECT_SETUP_STAGES, ProjectDetail };');
check(setup.PROJECT_SETUP_STAGES.map(s => s.key).join(',') === 'details,team,deliverables,activities,schedule,qa,review', 'seven setup stages place QA after Schedule and before Review & activate');
const project = { id: 'project-a', name: 'Synthetic project A', client_name: 'Test client', activities_approval_status: 'draft' };
const props = { projectId: project.id, userId: 'test-admin', staff: [], auth: async () => { throw new Error('No network allowed'); }, notify() {}, fail() {}, onBack() {}, qaVisibility: 'visible' };
html(setup.ProjectDetail, props, { 0: project });
const stageIndex = states.findIndex(value => value === 'details');
check(stageIndex >= 0, 'real wizard state is rendered without a browser or API');
const qa = html(setup.ProjectDetail, props, { 0: project, [stageIndex]: 'qa' });
check(qa.includes('Stage 6 of 7') && qa.includes('data-embedded-qa-project="project-a"') && qa.includes('data-setup-mode="true"'), 'step 6 embeds only the saved selected project in setup mode');
check(!qa.includes('QA process setup →'), 'project header does not duplicate the Step 6 QA process setup shortcut');
check(qa.includes('Continue to Review &amp; activate') && !qa.includes('Save progress'), 'QA forms own their saves; continuation does not pretend to save an open form');
for (const visibility of ['hidden', 'loading', 'error']) {
  const restricted = html(setup.ProjectDetail, { ...props, qaVisibility: visibility }, { 0: project, [stageIndex]: 'qa' });
  check(!restricted.includes('data-embedded-qa-project'), visibility + ': wizard does not mount a QA workspace');
}
const review = html(setup.ProjectDetail, props, { 0: project, [stageIndex]: 'review' });
check(review.includes('Stage 7 of 7') && review.includes('QA G0 commencement approved'), 'step 7 shows separate QA configuration and commencement acceptance');
const tracker = load('components/AdminProjectTracker.js', '\nexport { TrackerDetailTabs };');
const tabs = html(tracker.TrackerDetailTabs, { detailView: 'qa', setDetailView() {}, qaVisibility: 'visible' });
check(tabs.indexOf('Work activities') < tabs.indexOf('Internal QA') && tabs.includes('aria-current="page"'), 'tracker Internal QA follows Work activities and indicates current view');
check(!html(tracker.TrackerDetailTabs, { detailView: 'overview', setDetailView() {}, qaVisibility: 'hidden' }).includes('Internal QA'), 'hidden QA does not create a tracker tab');
const selected = { id: 'project-a', name: 'Synthetic project A', status: 'active', health: 'On Track', financials: { remainingHours: 0, chargeOutSpend: 0, remainingBudget: 0 }, taskCompletion: 0, sources: [], allocations: [], entries: [], activities: [] };
const selectedHtml = html(tracker.default, { qaVisibility: 'visible' }, { 0: 'qa', 2: [selected], 3: true, 4: selected.id, 5: false });
check(selectedHtml.includes('data-embedded-qa-project="project-a"'), 'active tracker QA is bound to the selected project, not the portfolio');
const hiddenHtml = html(tracker.default, { qaVisibility: 'hidden' }, { 0: 'qa', 2: [selected], 3: true, 4: selected.id, 5: false });
check(!hiddenHtml.includes('data-embedded-qa-project'), 'visibility revocation prevents a QA workspace mount');
const setupSource = fs.readFileSync(path.join(root, 'components/AdminProjectSetup.js'), 'utf8');
check(setupSource.includes('auth("GET", `/api/project-qa?projectId=') && !setupSource.includes('auth("POST", `/api/project-qa'), 'setup navigation and readiness are GET-only, never initialise records or approve QA');
const workbook = fs.readFileSync(path.join(root, 'components/OnboardingWorkbook.js'), 'utf8');
check((workbook.match(/qaVisibility=\{qaVisibility\}/g) || []).length === 2, 'workbook passes actual resource visibility to both project areas');
const dashboardSource = fs.readFileSync(path.join(root, 'components/ProjectQADashboard.js'), 'utf8');
check(dashboardSource.includes('capabilities.canAllocate === true') && dashboardSource.includes('capabilities.canConfigure === true') && dashboardSource.includes('capabilities.actorId === userId'), 'embedding does not replace server allocation/configuration or actor checks');

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const workspace = (projectId, version, status = 'blocked') => ({ projectId, version, governance: { projectManagerId: 'pm', seniorEcologistId: 'se' }, gates: { G0: { status } } });

// Execute the component's actual QA hook/effect block. Only React's storage,
// event listeners and GET responses are doubled; no copied updater/effect logic.
function qaEffectHarness(helpers) {
  const begin = setupSource.indexOf('  const [qaState, setQaState] = useState(null);');
  const end = setupSource.indexOf('  const stageTopRef = useRef(null);', begin);
  check(begin >= 0 && end > begin, 'actual parent QA hook/effect block is available for execution');
  let state = null, renderedEffect, committedEffect, cleanup, memoCallback;
  const identityRef = { current: null }, listeners = new Map(), requests = [];
  const syntheticAuth = (method, url) => {
    check(method === 'GET' && url.startsWith('/api/project-qa?projectId='), 'parent QA effect issues only an isolated GET');
    const request = { method, url, ...deferred() };
    requests.push(request);
    return request.promise;
  };
  let scope = { projectId: 'project-a', userId: 'test-admin', qaVisibility: 'visible', session: auth.session, auth: syntheticAuth };
  const context = {
    ...helpers, PROJECT_SOURCES_CHANGED: 'synthetic-project-source-change',
    useState: () => [state, next => { state = typeof next === 'function' ? next(state) : next; }],
    useRef: () => identityRef,
    useCallback: (fn, deps) => {
      if (!memoCallback || deps.some((dep, i) => dep !== memoCallback.deps[i])) memoCallback = { fn, deps };
      return memoCallback.fn;
    },
    useEffect: (fn, deps) => { renderedEffect = { fn, deps }; },
    window: {
      addEventListener: (name, listener) => listeners.set(name, listener),
      removeEventListener: (name, listener) => { if (listeners.get(name) === listener) listeners.delete(name); },
    },
  };
  vm.createContext(context);
  vm.runInContext(`this.renderQa = function({ projectId, userId, qaVisibility, session, auth }) {\n${setupSource.slice(begin, end)}\nreturn { updateQaState, qaSetup };\n};`, context);
  function commit() {
    if (!committedEffect || renderedEffect.deps.some((dep, i) => dep !== committedEffect.deps[i])) {
      if (cleanup) cleanup();
      committedEffect = renderedEffect;
      cleanup = committedEffect.fn();
    }
  }
  return {
    requests,
    get state() { return state; },
    render(changes = {}, shouldCommit = true) {
      scope = { ...scope, ...changes };
      const result = context.renderQa(scope);
      if (shouldCommit) commit();
      return result;
    },
    commit,
    refresh: projectId => listeners.get(context.PROJECT_SOURCES_CHANGED)?.({ detail: { projectId } }),
    dispose() { if (cleanup) cleanup(); },
  };
}

(async () => {
  const { qaConfigurationSummary, qaWorkspaceStateUpdate } = await import('../lib/qa/configuration.mjs');
  check(!qaConfigurationSummary({ version: 0, governance: { projectManagerId: 'pm', seniorEcologistId: 'se' } }).configured, 'unsaved governance does not report configuration saved');
  const result = qaConfigurationSummary({ version: 1, governance: { projectManagerId: 'pm', seniorEcologistId: 'se' }, tasks: { a: { status: 'approved', ownerId: 'a', reviewerId: 'b', approverId: 'c', dueDate: '2026-12-10' }, b: { status: 'na_approved' }, c: { status: 'na_proposed', ownerId: 'a', reviewerId: 'a', approverId: 'c' } }, gates: { G0: { status: 'blocked' } } });
  check(result.configured && result.applicable === 2 && result.allocated === 1 && result.naApproved === 1 && result.naPending === 1 && !result.g0Approved, 'configuration counts retain authorised N/A and independent allocation without conferring G0 approval');

  const identity = { projectId: 'project-a' };
  const blocked = qaWorkspaceStateUpdate(null, { projectId: 'project-a', workspace: workspace('project-a', 2) }, identity);
  check(qaWorkspaceStateUpdate(blocked, { projectId: 'project-a', workspace: workspace('project-a', 1, 'approved') }, identity) === blocked, 'shared helper rejects a lower-version same-project workspace');
  const sameVersion = { ...workspace('project-a', 2), marker: 'same-version refresh' };
  check(qaWorkspaceStateUpdate(blocked, { projectId: 'project-a', workspace: sameVersion }, identity).workspace === sameVersion, 'shared helper accepts a same-version refresh');
  check(qaWorkspaceStateUpdate(blocked, { projectId: 'project-b', workspace: workspace('project-b', 99) }, identity) === blocked, 'shared helper rejects another project');
  check(qaWorkspaceStateUpdate(blocked, { projectId: 'project-a', workspace: workspace('project-b', 99) }, identity) === blocked, 'shared helper rejects a mismatched nested workspace project');
  const cleared = qaWorkspaceStateUpdate(blocked, { projectId: 'project-a', workspace: null }, identity);
  check(cleared.workspace === null && cleared.version === 2, 'explicit loading/error clear removes workspace while retaining the version floor');
  check(qaWorkspaceStateUpdate(cleared, { projectId: 'project-a', workspace: workspace('project-a', 1, 'approved') }, identity) === cleared, 'clear does not permit stale approved data to return');
  const changedIdentity = { projectId: 'project-a' };
  check(qaWorkspaceStateUpdate(blocked, { projectId: 'project-a', workspace: workspace('project-a', 0) }, changedIdentity).version === 0, 'a new identity does not inherit the previous session version floor');
  check(setupSource.includes('onWorkspaceChange={updateQaState}') && !setupSource.includes('onWorkspaceChange={setQaState}'), 'actual dashboard prop is wired to the same guarded updater as the GET effect');
  check(setupSource.includes('key={qaMountKey}') && setupSource.includes('const qaMountKey = `${projectId}:${actorId || "signed-out"}:admin`;') && !setupSource.includes('key={`${projectId}:${qaIdentity.generation}`}'), 'actual dashboard mount follows project/actor/audience, retaining drafts on same-actor credential revalidation');
  check(dashboardSource.includes('workspace: loading || error || pendingRefresh || revalidating ? null : workspace, summary: loading || error || pendingRefresh || revalidating ? null : data?.summary'), 'actual dashboard callback clears loading/error/pending assessment and carries server summary');

  const harness = qaEffectHarness({ qaConfigurationSummary, qaWorkspaceStateUpdate });
  let parent = harness.render();
  parent.updateQaState({ projectId: 'project-a', workspace: workspace('project-a', 2) });
  harness.requests[0].resolve({ ok: true, json: async () => ({ workspace: workspace('project-a', 1, 'approved') }) });
  await settle();
  check(harness.state.version === 2 && !qaConfigurationSummary(harness.state.workspace).g0Approved, 'actual deferred parent GET v1/approved cannot overwrite dashboard v2/blocked');
  const initialCallback = parent.updateQaState, initialRequests = harness.requests.length;
  parent = harness.render();
  check(parent.updateQaState === initialCallback && harness.requests.length === initialRequests, 'unchanged identity keeps callback stable and does not restart the actual GET effect');
  parent.updateQaState({ projectId: 'project-a', workspace: sameVersion });
  check(harness.state.workspace === sameVersion, 'actual parent callback accepts same-version workspace updates');
  const beforeWrongProject = harness.state;
  parent.updateQaState({ projectId: 'project-b', workspace: workspace('project-b', 99, 'approved') });
  parent.updateQaState({ projectId: 'project-b', workspace: null });
  check(harness.state === beforeWrongProject, 'another project callback cannot replace or clear the selected workspace');
  parent.updateQaState({ projectId: 'project-a', workspace: null });
  check(harness.state.workspace === null && !qaConfigurationSummary(harness.state.workspace).g0Approved, 'actual dashboard loading/error callback clears commencement readiness');
  parent.updateQaState({ projectId: 'project-a', workspace: workspace('project-a', 1, 'approved') });
  check(harness.state.workspace === null, 'actual callback also rejects stale data after a loading/error clear');
  parent.updateQaState({ projectId: 'project-a', workspace: sameVersion });

  let pending = harness.refresh('project-a');
  harness.requests.at(-1).resolve({ ok: false, json: async () => ({ error: 'synthetic permission denial' }) });
  await pending;
  check(harness.state.workspace === null, 'actual parent GET permission failure clears the workspace');
  parent.updateQaState({ projectId: 'project-a', workspace: sameVersion });
  pending = harness.refresh('project-a');
  harness.requests.at(-1).reject(new Error('synthetic read error'));
  await pending;
  check(harness.state.workspace === null, 'actual parent GET error clears the workspace');

  const requestCount = harness.requests.length;
  await harness.refresh('project-b');
  check(harness.requests.length === requestCount, 'another project source event cannot refresh selected QA');
  pending = harness.refresh('project-a');
  const oldProjectRequest = harness.requests.at(-1);
  const oldProjectCallback = parent.updateQaState;
  parent = harness.render({ projectId: 'project-b' }, false);
  check(!parent.qaSetup.configured && !parent.qaSetup.g0Approved, 'project change masks old readiness before effect cleanup');
  oldProjectCallback({ projectId: 'project-a', workspace: workspace('project-a', 99, 'approved') });
  oldProjectRequest.resolve({ ok: true, json: async () => ({ workspace: workspace('project-a', 99, 'approved') }) });
  await pending;
  check(harness.state.workspace === null, 'old project GET and callback are rejected even before effect cleanup');
  harness.commit();
  harness.requests.at(-1).resolve({ ok: true, json: async () => ({ workspace: workspace('project-b', 1) }) });
  await settle();
  check(harness.state.projectId === 'project-b' && harness.state.version === 1, 'new project can load its own independent version');

  pending = harness.refresh('project-b');
  const oldSessionRequest = harness.requests.at(-1), oldSessionCallback = parent.updateQaState;
  parent = harness.render({ session: { access_token: 'synthetic-new-session', user: { id: 'another-admin' } } }, false);
  check(!parent.qaSetup.configured, 'session change immediately masks previous identity readiness');
  oldSessionCallback({ projectId: 'project-b', workspace: workspace('project-b', 99, 'approved') });
  oldSessionRequest.resolve({ ok: true, json: async () => ({ workspace: workspace('project-b', 99, 'approved') }) });
  await pending;
  check(harness.state.version === 1 && harness.state.workspace.gates.G0.status === 'blocked', 'old same-project session GET and callback cannot restore stale data');
  harness.commit();
  harness.requests.at(-1).resolve({ ok: true, json: async () => ({ workspace: workspace('project-b', 0) }) });
  await settle();
  check(harness.state.version === 0, 'current session accepts its own lower initial version');

  for (const visibility of ['hidden', 'loading', 'error']) {
    harness.render({ qaVisibility: 'visible' });
    const visibleCallback = harness.render().updateQaState;
    visibleCallback({ projectId: 'project-b', workspace: workspace('project-b', 2) });
    const revokedRead = harness.refresh('project-b');
    const revokedRequest = harness.requests.at(-1);
    harness.render({ qaVisibility: visibility });
    check(harness.state === null, visibility + ': parent access effect explicitly clears QA state');
    visibleCallback({ projectId: 'project-b', workspace: workspace('project-b', 99, 'approved') });
    revokedRequest.resolve({ ok: true, json: async () => ({ workspace: workspace('project-b', 99, 'approved') }) });
    await revokedRead;
    check(harness.state === null, visibility + ': revoked callback and pending GET cannot restore QA');
  }
  harness.render({ qaVisibility: 'visible', session: null });
  check(harness.state === null, 'signed-out identity explicitly clears QA');
  harness.dispose();
  for (const request of harness.requests) request.resolve({ ok: true, json: async () => ({ workspace: workspace('project-b', 99, 'approved') }) });
  await settle();
  check(harness.state === null, 'all outstanding disposed synthetic reads remain unable to restore signed-out QA');
  console.log('All QA integration checks passed. Synthetic SSR, actual parent effect and deferred in-memory responses only; no browser, live HTTP/API or database writes.');
})().catch(error => { console.error(error); process.exitCode = 1; });
