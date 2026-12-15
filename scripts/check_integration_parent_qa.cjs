// CV-01/CV-05: compiled actual parents AND nested QA/draft components.
// The hook/reconciliation adapter models keyed component instances and effect
// cleanup. External auth, workbook storage, DOM and HTTP are in-memory only.
// No browser, live API/DB, build, package changes or layer-under-test mocks.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const babel = require('next/dist/compiled/babel/core');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
const codeCache = new Map();
const settle = () => new Promise(resolve => setImmediate(resolve));
const targets = new Set(['AdminProjectSetup', 'ProjectDetail', 'AdminProjectTracker', 'OnboardingWorkbook', 'ProjectQADashboard', 'DeliverableQAWorkspace', 'TrackerDetailTabs', 'Button', 'Empty', 'Status', 'Heading', 'Field', 'FormShell', 'Confirmation', 'QAActionForm', 'QAGenerationForm', 'QAPlanActionForm', 'QAItemActionForm', 'QACommentActionForm']);
const targetFiles = new Set(['AdminProjectSetup.js', 'AdminProjectTracker.js', 'OnboardingWorkbook.js', 'ProjectQADashboard.js', 'DeliverableQAWorkspace.js']);
function eventTarget() {
  const listeners = new Map();
  return { addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); }, removeEventListener(type, fn) { listeners.get(type)?.delete(fn); }, dispatchEvent(event) { for (const fn of [...(listeners.get(event.type) || [])]) fn(event); } };
}
function harness(file, props = {}, subview = 'qa') {
  let serial = 0, current, tree, dirty = false, effects = [], commitEnabled = true;
  const instances = new Map(), modules = new Map(), requests = [], unmounted = [];
  const storage = new Map();
  let session = { access_token: 'synthetic-token-A', user: { id: 'synthetic-admin', email: 'synthetic@example.test' } };
  let portal = 'admin', isAdmin = true;
  const location = new URL(`https://example.test/portal?portal=admin&workspace=adminprojects&projectView=${subview}&projectId=synthetic-project`);
  const window = { ...eventTarget(), location, history: { state: null, replaceState() {} }, localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }, setTimeout() { return 1; }, clearTimeout() {}, setInterval() { return 1; }, clearInterval() {}, requestAnimationFrame() {}, confirm() { throw new Error('No mutation confirmation authorised in this harness'); }, crypto: { randomUUID: () => 'synthetic-uuid' } };
  const document = { ...eventTarget(), visibilityState: 'visible', hidden: false, activeElement: { focus() {} }, body: { style: {} } };
  const changed = (a, b) => !a || !b || a.length !== b.length || b.some((value, i) => !Object.is(value, a[i]));
  const hook = () => { assert(current, 'Hooks execute only inside actual components'); return [current, current.cursor++]; };
  const react = {
    Fragment: 'fragment',
    createElement(type, properties, ...children) { return { type, key: properties?.key, props: { ...(properties || {}), children } }; },
    useState(initial) { const [instance, i] = hook(); if (!instance.slots[i]) instance.slots[i] = { value: typeof initial === 'function' ? initial() : initial }; const slot = instance.slots[i]; return [slot.value, value => { const next = typeof value === 'function' ? value(slot.value) : value; if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; } }]; },
    useRef(initial) { const [instance, i] = hook(); if (!instance.slots[i]) instance.slots[i] = { value: { current: initial } }; return instance.slots[i].value; },
    useCallback(fn, deps) { const [instance, i] = hook(); if (!instance.slots[i] || changed(instance.slots[i].deps, deps)) instance.slots[i] = { value: fn, deps }; return instance.slots[i].value; },
    useMemo(fn, deps) { const [instance, i] = hook(); if (!instance.slots[i] || changed(instance.slots[i].deps, deps)) instance.slots[i] = { value: fn(), deps }; return instance.slots[i].value; },
    useEffect(fn, deps) { const [instance, i] = hook(), old = instance.slots[i]; if (commitEnabled && (!old || changed(old.deps, deps))) { instance.slots[i] = { deps, cleanup: old?.cleanup }; effects.push(() => { old?.cleanup?.(); instance.slots[i].cleanup = fn(); }); } },
  };
  const context = vm.createContext({ console, Date, Math, JSON, Set, Map, Intl, URL, URLSearchParams, Response, AbortController, Blob, structuredClone, window, document, setTimeout() {}, clearTimeout() {}, requestAnimationFrame() {}, CustomEvent: class { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } }, fetch(url, init = {}) {
    const address = String(url);
    assert.ok(address.startsWith('/api/'), 'Only synthetic relative API requests are permitted: ' + address);
    return new Promise((resolve, reject) => requests.push({ url: address, init, answered: false, respond(body, status = 200) { assert(!this.answered); this.answered = true; resolve(Response.json(body, { status })); }, fail() { assert(!this.answered); this.answered = true; reject(new Error('Synthetic transport failure')); } }));
  } });
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    if (filename.endsWith('.json')) return JSON.parse(fs.readFileSync(filename, 'utf8'));
    const module = { exports: {} }; modules.set(filename, module);
    const requireLocal = spec => {
      if (spec === 'react') return react;
      if (spec.startsWith('@babel/runtime/')) return require('next/dist/compiled/' + spec);
      if (spec === 'lucide-react') return new Proxy({ __esModule: true }, { get: (_, key) => key === '__esModule' ? true : String(key) });
      if (spec.endsWith('AuthProvider')) return { useAuth: () => ({ session, user: session?.user, portal, isAdmin, loading: false, setPortal(value) { portal = value; }, signOut() { session = null; } }) };
      if (spec.endsWith('supabaseClient')) return { supabase: { from() { const query = { select() { return this; }, eq() { return this; }, limit() { return this; }, then(fn) { return Promise.resolve({ data: [], error: null }).then(fn); } }; return query; } } };
      if (spec === '../lib/data') return { fetchWorkbook: async () => ({ phases: [], ldMonths: [] }) };
      if (spec.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
      if (!spec.startsWith('.')) return require(spec);
      let resolved = path.resolve(path.dirname(filename), spec);
      if (!fs.existsSync(resolved)) resolved += '.js';
      if (resolved.includes('/components/') && !targetFiles.has(path.basename(resolved))) return { __esModule: true, default: path.basename(resolved, '.js'), ACTIVITY_STATUS: {}, ProjectCloseOutSelector: 'ProjectCloseOutSelector', DraftOnboarding: 'DraftOnboarding', MyOnboarding: 'MyOnboarding' };
      return load(resolved);
    };
    if (!codeCache.has(filename)) codeCache.set(filename, babel.transformSync(fs.readFileSync(filename, 'utf8'), { presets: [['next/babel', { 'preset-env': { modules: 'commonjs' } }]], filename, babelrc: false, configFile: false }).code);
    const wrapper = new vm.Script('(function(require,module,exports){' + codeCache.get(filename) + '\n})', { filename }).runInContext(context);
    wrapper(requireLocal, module, module.exports);
    return module.exports;
  }
  const Component = load(path.join(root, file)).default;
  function expand(node, address, seen) {
    if (Array.isArray(node)) return node.map((child, i) => expand(child, address + '/' + (child?.key == null ? i : 'key:' + child.key), seen));
    if (!node || typeof node !== 'object' || !node.props) return node;
    if (typeof node.type === 'function' && targets.has(node.type.name)) {
      const identity = address + ':' + node.type.name + ':' + (node.key || '');
      let instance = instances.get(identity);
      if (!instance) { instance = { id: ++serial, type: node.type.name, slots: [], cursor: 0 }; instances.set(identity, instance); }
      seen.add(identity); instance.cursor = 0;
      const prior = current; current = instance;
      const result = node.type(node.props); current = prior;
      return { ...node, instanceId: instance.id, rendered: expand(result, identity + '/render', seen) };
    }
    return { ...node, props: { ...node.props, children: expand(node.props.children, address + '/children', seen) } };
  }
  function renderOnce() {
    effects = []; dirty = false;
    const seen = new Set();
    tree = expand(react.createElement(Component, props), 'root', seen);
    if (commitEnabled) {
      for (const [identity, instance] of instances) if (!seen.has(identity)) { for (const slot of instance.slots) slot?.cleanup?.(); unmounted.push(instance); instances.delete(identity); }
      const pending = effects; effects = []; pending.forEach(fn => fn());
    }
    return tree;
  }
  const flush = () => { let count = 0; do { renderOnce(); assert(++count <= 30, 'Bounded render/effect reconciliation'); } while (dirty && commitEnabled); return tree; };
  const nodes = predicate => { const found = []; const walk = node => { if (Array.isArray(node)) return node.forEach(walk); if (!node || typeof node !== 'object') return; if (predicate(node)) found.push(node); walk(node.rendered); walk(node.props?.children); }; walk(tree); return found; };
  const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.rendered || node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  const button = label => { const matches = nodes(node => node.type === 'button' && (text(node).replace(/\s+/g, ' ').trim() === label || (String(node.props.className || '').includes('aps-stage-tab') && text(node).replace(/\s+/g, ' ').trim().includes(label)))); const found = matches.find(node => node.props.role !== 'tab') || matches[0]; assert(found, 'Missing actual button: ' + label + '; actual=' + nodes(node => node.type === 'button').map(text).join(' | ')); return found; };
  const click = label => { button(label).props.onClick(); flush(); };
  const component = name => nodes(node => typeof node.type === 'function' && node.type.name === name)[0];
  const close = () => { for (const instance of instances.values()) for (const slot of instance.slots) slot?.cleanup?.(); instances.clear(); };
  flush();
  return { props, requests, storage, window, nodes, text, component, button, click, flush, close, unmounted, get tree() { return tree; }, setToken(token) { session = { ...session, access_token: token }; }, setActor(id, token = 'synthetic-token-new') { session = id ? { access_token: token, user: { id, email: 'other@example.test' } } : null; }, setPortal(value) { portal = value; }, beforeCommit(run) { commitEnabled = false; flush(); run(); commitEnabled = true; flush(); } };
}
const P = 'synthetic-project', A = 'synthetic-admin';
const project = { id: P, name: 'Synthetic project', client_name: 'Synthetic client', status: 'active', activities_approval_status: 'draft' };
const trackerProject = id => ({ id, name: id === P ? 'Synthetic project' : 'Other project', clientName: 'Synthetic client', health: 'On Track', healthReasons: [], status: 'Active', taskCompletion: 0, teamCount: 0, sources: [], activities: [], entries: [], allocations: [], activitySummary: {}, entrySummary: { count: 0, all: [] }, financials: { overallBudget: 1000, chargeOutSpend: 100, chargeOutSpendComplete: true, remainingBudget: 900, budgetHours: 10, usedHours: 1, remainingHours: 9, timesheetActuals: {}, historicalActuals: {}, unassigned: {} } });
let engine;
function bodyForQA(actor = A, id = P, version = 2) {
  const workspace = engine.createQAWorkspace(id);
  workspace.version = version;
  workspace.governance = { projectManagerId: actor, seniorEcologistId: 'synthetic-senior', delegatingAuthorityIds: [] };
  workspace.gates.G0 = { ...workspace.gates.G0, version: 3, status: 'approved', approval: { version: 3 } };
  return { workspace, project: { id, name: 'Synthetic current QA project' }, staff: [{ id: actor, name: 'Synthetic current administrator' }], audit: [], capabilities: { actorId: actor, canAllocate: true, canConfigure: true, supportedActions: engine.ACTION_TYPES }, summary: { deliverableSourceCurrent: true, gates: [{ id: 'G0', version: 3, ready: true }] }, deliverables: [], deliverableQALibrary: { version: 1, services: [{ id: 'MEMO' }], triggers: [] } };
}
async function respond(request, body, status = 200) { assert(request, 'Expected synthetic request'); request.respond(body, status); await settle(); }
async function loadReads(ui, { visibility = true, actor = A, qaStatus = 200 } = {}) {
  for (let round = 0; round < 8; round++) {
    const unanswered = ui.requests.filter(request => !request.answered);
    if (!unanswered.length) { ui.flush(); if (!ui.requests.some(request => !request.answered)) return; continue; }
    for (const request of unanswered) {
      if (request.url.includes('resources=admin.projects.qa')) await respond(request, { visibility: { 'admin.projects.qa': visibility } });
      else if (request.url.includes('/api/portal-visibility')) await respond(request, { visibility: {} });
      else if (request.url.startsWith('/api/project-qa?')) { const id = new URL(request.url, 'https://example.test').searchParams.get('projectId') || P; await respond(request, bodyForQA(actor, id), qaStatus); }
      else if (request.url === '/api/admin/project-tracker') await respond(request, { projects: [trackerProject(P), trackerProject('other-project')], financialReady: true });
      else if (request.url.startsWith('/api/admin/staff')) await respond(request, { staff: [{ id: actor, name: 'Synthetic named staff', active: true }, { id: 'inactive', name: 'Inactive', active: false }] });
      else if (request.url === '/api/projects') await respond(request, { projects: [project] });
      else if (request.url === '/api/deliverable-templates') await respond(request, { templates: [] });
      else if (request.url.endsWith('/activities')) await respond(request, { activities: [] });
      else if (request.url.endsWith('/deliverables')) await respond(request, { deliverables: [] });
      else if (request.url.startsWith('/api/projects/')) await respond(request, { project, schedule: [], allocations: [] });
      else assert.fail('Unrecognised synthetic URL ' + request.url);
    }
    ui.flush();
  }
  assert.fail('Synthetic read loading exceeded its bound');
}
function qaMask(ui) { return ui.nodes(node => node.type === 'div' && node.props.hidden === true && Object.hasOwn(node.props, 'inert') && node.props.inert === '')[0]; }
function draft(ui, value) {
  ui.click('Governance'); ui.click('Edit governance');
  const form = ui.component('QAActionForm'); assert(form, 'Actual QA drawer form mounted under parent');
  const field = ui.nodes(node => typeof node.type === 'function' && node.type.name === 'Field' && node.props.label === 'Reason for governance change')[0];
  assert(field, 'Actual drawer reason Field rendered'); field.props.onChange(value); ui.flush();
  return { id: ui.component('ProjectQADashboard').instanceId, formId: ui.component('QAActionForm').instanceId, value };
}
function assertDraft(ui, original) {
  assert.equal(ui.component('ProjectQADashboard')?.instanceId, original.id, 'Same actual dashboard instance');
  assert.equal(ui.component('QAActionForm')?.instanceId, original.formId, 'Same actual form instance');
  assert(ui.nodes(node => node.type === 'textarea' && node.props.value === original.value).length, 'Unsaved real child input value retained');
}
let passes = 0;
async function check(name, run) { await run(); passes++; console.log('PASS ' + name); }
async function main() {
  engine = await import(pathToFileURL(path.join(root, 'lib/qa/engine.mjs')));
  for (const [name, file, props, subview] of [
    ['setup', 'components/AdminProjectSetup.js', { initialProjectId: P, qaVisibility: 'loading' }, 'setup'],
    ['tracker', 'components/AdminProjectTracker.js', { initialProjectId: P, qaVisibility: 'loading' }, 'tracker'],
    ['workbook direct QA', 'components/OnboardingWorkbook.js', {}, 'qa'],
    ['workbook setup', 'components/OnboardingWorkbook.js', {}, 'setup'],
    ['workbook tracker', 'components/OnboardingWorkbook.js', {}, 'tracker'],
  ]) await check('CV-01 ' + name + ': real nested form persists on same-actor refresh, masked while visibility checks, removed on denial', async () => {
    const ui = harness(file, props, subview);
    try {
      assert(!ui.component('ProjectQADashboard'), 'Initial loading never mounts a private QA child');
      await settle(); ui.flush();
      if (!name.startsWith('workbook')) { await loadReads(ui); ui.props.qaVisibility = 'visible'; ui.flush(); }
      await loadReads(ui);
      if (subview === 'setup') ui.click('QA process setup');
      if (subview === 'tracker') {
        const internalQATabs = ui.nodes(node => node.type === 'button' && ui.text(node).replace(/\s+/g, ' ').trim() === 'Internal QA');
        assert(internalQATabs.length >= 2, 'Tracker exposes both project-card and selected-project Internal QA actions');
        internalQATabs.at(-1).props.onClick(); ui.flush();
        await loadReads(ui);
        assert(ui.component('ProjectQADashboard'), 'Selected-project Internal QA mounts after the tracker tab is opened');
        assert(!ui.component('QAActionForm'), 'Streamlined tracker entry view does not expose a mutation drawer');
        assert(ui.requests.every(request => !request.init.method || request.init.method === 'GET'), 'Tracker QA entry remains GET-only');
        assert.equal(Object.keys(bodyForQA().workspace.tasks).length, 251);
        return;
      }
      await loadReads(ui);
      const original = draft(ui, 'Unsaved exact parent ' + name);
      const key = ui.component('ProjectQADashboard').key;
      const readsBefore = ui.requests.length;
      ui.setToken('synthetic-token-B');
      if (!name.startsWith('workbook')) ui.props.qaVisibility = 'loading';
      ui.flush();
      assertDraft(ui, original); assert.equal(ui.component('ProjectQADashboard').key, key);
      assert(qaMask(ui), 'Retained private tree is hidden and inert during access revalidation');
      assert(ui.text(ui.tree).includes('Checking QA access'), 'Actual parent access status visible');
      const qaRequests = ui.requests.slice(readsBefore).filter(request => request.url.startsWith('/api/project-qa?'));
      assert(qaRequests.length, 'Dashboard revalidates actual token without remounting');
      assert(qaRequests.every(request => request.init.headers.Authorization === 'Bearer synthetic-token-B'));
      const form = ui.component('QAActionForm'); assert.equal(form.props.busy, true, 'Actual dashboard pauses open form during token revalidation');
      // Finish all child/domain reads, but deliberately hold the visibility GET.
      for (const request of ui.requests.filter(request => !request.answered && !request.url.includes('resources=admin.projects.qa'))) {
        if (request.url.startsWith('/api/project-qa?')) await respond(request, bodyForQA());
        else if (request.url === '/api/admin/project-tracker') await respond(request, { projects: [trackerProject(P)], financialReady: true });
        else if (request.url.startsWith('/api/admin/staff')) await respond(request, { staff: [] });
        else if (request.url === '/api/projects') await respond(request, { projects: [project] });
        else if (request.url.includes('/api/portal-visibility')) await respond(request, { visibility: {} });
        else assert.fail('Unexpected token refresh read: ' + request.url);
      }
      ui.flush(); assertDraft(ui, original); assert(qaMask(ui), 'Visibility mask stays after child credential read completes');
      if (name.startsWith('workbook')) await respond(ui.requests.find(request => !request.answered && request.url.includes('resources=admin.projects.qa')), { visibility: { 'admin.projects.qa': true } });
      else ui.props.qaVisibility = 'visible';
      ui.flush(); await loadReads(ui); assertDraft(ui, original); assert(!qaMask(ui));
      if (name.startsWith('workbook')) {
        ui.setToken('synthetic-token-C'); ui.flush();
        await respond(ui.requests.find(request => !request.answered && request.url.includes('resources=admin.projects.qa')), { visibility: { 'admin.projects.qa': false } });
      } else ui.props.qaVisibility = 'hidden';
      ui.flush(); assert(!ui.component('ProjectQADashboard'), 'Confirmed access denial removes private child');
      assert(!ui.component('QAActionForm'), 'Denied drawer is discarded');
      assert(ui.requests.every(request => !request.init.method || request.init.method === 'GET'), 'Lifecycle never replays any mutation');
      assert.equal(Object.keys(bodyForQA().workspace.tasks).length, 251);
    } finally { ui.close(); }
  });
  await check('CV-01 actual workbook: actor/signout/audience changes immediately mask private QA; old visibility success cannot restore it', async () => {
    const ui = harness('components/OnboardingWorkbook.js', {}, 'qa');
    try {
      await settle(); await loadReads(ui); const original = draft(ui, 'Private old actor draft');
      ui.setToken('synthetic-token-B'); ui.flush();
      const stale = ui.requests.find(request => !request.answered && request.url.includes('resources=admin.projects.qa'));
      ui.setActor('other-admin');
      ui.beforeCommit(() => { assert(!ui.component('ProjectQADashboard'), 'New actor is fail-closed before old effect cleanup'); });
      await respond(stale, { visibility: { 'admin.projects.qa': true } }); ui.flush();
      assert(!ui.component('ProjectQADashboard'), 'Stale aborted visibility success rejected');
      await loadReads(ui, { actor: 'other-admin' });
      assert.notEqual(ui.component('ProjectQADashboard').instanceId, original.id);
      assert(!ui.nodes(node => node.type === 'textarea' && node.props.value === original.value).length);
      ui.setPortal('staff'); ui.flush(); assert(!ui.component('ProjectQADashboard'), 'Audience switch clears admin QA');
      ui.setActor(null); ui.flush(); assert(!ui.component('ProjectQADashboard'), 'Signout leaves no private child');
    } finally { ui.close(); }
  });
  await check('CV-01 actual setup: readiness and callbacks expire on transport/token/access changes without changing the mount key', async () => {
    const ui = harness('components/AdminProjectSetup.js', { initialProjectId: P, qaVisibility: 'visible' }, 'setup');
    try {
      await loadReads(ui); ui.click('QA process setup'); await loadReads(ui);
      const qa = ui.component('ProjectQADashboard'), callback = qa.props.onWorkspaceChange, key = qa.key;
      ui.setToken('synthetic-token-B'); ui.flush();
      assert.equal(ui.component('ProjectQADashboard').key, key);
      assert.notEqual(ui.component('ProjectQADashboard').props.onWorkspaceChange, callback, 'Fresh callback generation is independent of stable key');
      callback({ projectId: P, ...bodyForQA() }); ui.flush();
      ui.click('Review & activate');
      const ready = ui.nodes(node => node.type === 'div' && ui.text(node).trim() === 'QA G0 commencement approved and current server readiness confirmed').at(-1);
      assert(ready); assert.equal(ready.props.style.color, '#a5772b', 'Old token callback cannot restore G0 readiness while new read is pending');
      await loadReads(ui); ui.props.qaVisibility = 'loading'; ui.flush();
      assert(ui.text(ui.tree).includes('Current QA G0 readiness not verified'));
      ui.setActor(null); ui.flush(); assert(!ui.component('ProjectDetail')); assert(!ui.component('ProjectQADashboard'));
    } finally { ui.close(); }
  });
  await check('CV-01 actual workbook: confirmed HTTP denial discards draft, transient visibility failure retains it only masked', async () => {
    const ui = harness('components/OnboardingWorkbook.js', {}, 'qa');
    try {
      await settle(); await loadReads(ui); const original = draft(ui, 'Retained transient check draft');
      ui.setToken('synthetic-token-B'); ui.flush();
      await respond(ui.requests.find(request => !request.answered && request.url.includes('resources=admin.projects.qa')), { error: 'Synthetic unavailable' }, 503); ui.flush();
      assertDraft(ui, original); assert(qaMask(ui)); assert(ui.text(ui.tree).includes('Could not check QA access'));
      ui.setToken('synthetic-token-C'); ui.flush();
      await respond(ui.requests.find(request => !request.answered && request.url.includes('resources=admin.projects.qa')), { error: 'Synthetic denied' }, 403); ui.flush();
      assert(!ui.component('ProjectQADashboard')); assert(!ui.component('QAActionForm'));
    } finally { ui.close(); }
  });
  await check('CV-05 actual setup: directory-only query, inactive filtering and visible HTTP error (not silent empty success)', async () => {
    const ui = harness('components/AdminProjectSetup.js', { initialProjectId: P, qaVisibility: 'loading' }, 'setup');
    try {
      const directory = ui.requests.find(request => request.url.includes('/api/admin/staff'));
      assert.equal(directory.url, '/api/admin/staff?directoryOnly=true');
      await respond(directory, { error: 'Synthetic directory unavailable' }, 503); await loadReads(ui);
      assert(ui.text(ui.tree).includes('Synthetic directory unavailable'), 'Real setup error reaches visible detail');
      assert.equal(ui.component('ProjectDetail').props.staff.length, 0);
      ui.setToken('synthetic-token-B'); ui.flush(); await loadReads(ui);
      assert.deepEqual(Array.from(ui.component('ProjectDetail').props.staff, row => row.id), [A]);
      assert(ui.requests.filter(request => request.url.includes('/api/admin/staff')).every(request => request.url.endsWith('?directoryOnly=true')));
    } finally { ui.close(); }
  });
  await check('CV-01 actual tracker: project change while access revalidates never carries the previous project draft', async () => {
    const ui = harness('components/AdminProjectTracker.js', { initialProjectId: P, qaVisibility: 'visible' }, 'tracker');
    try {
      await loadReads(ui);
      const internalQATabs = ui.nodes(node => node.type === 'button' && ui.text(node).replace(/\s+/g, ' ').trim() === 'Internal QA');
      assert(internalQATabs.length >= 2, 'Tracker exposes both project-card and selected-project Internal QA actions');
      internalQATabs.at(-1).props.onClick(); ui.flush(); await loadReads(ui);
      assert(ui.component('ProjectQADashboard'), 'Selected-project Internal QA mounts');
      assert(!ui.component('QAActionForm'), 'Streamlined tracker view has no governance draft drawer');
      ui.props.qaVisibility = 'loading'; ui.flush(); assert(qaMask(ui));
      const other = ui.nodes(node => node.type === 'button' && String(node.props.className || '').startsWith('apt-project ') && ui.text(node).includes('Other project'))[0];
      assert(other); other.props.onClick(); ui.flush();
      assert(!ui.component('ProjectQADashboard'), 'Project switch cannot mount a new private child on the old grant');
      ui.props.qaVisibility = 'visible'; ui.flush(); await loadReads(ui);
      assert.equal(ui.component('ProjectQADashboard').props.projectId, 'other-project');
      assert(!ui.component('QAActionForm'), 'Previous project mutation state is discarded');
      ui.setActor(null); ui.flush(); assert(!ui.component('ProjectQADashboard'));
    } finally { ui.close(); }
  });
  await check('CV-01 actual workbook setup: nested deliverable generation reason persists and signing stays paused through token/visibility reconciliation', async () => {
    const ui = harness('components/OnboardingWorkbook.js', {}, 'setup');
    try {
      await settle(); await loadReads(ui); ui.click('QA process setup'); await loadReads(ui); ui.click('Deliverable QA');
      const child = ui.component('DeliverableQAWorkspace'), form = ui.component('QAGenerationForm');
      assert(child); assert(form, 'Actual nested deliverable generation form');
      const value = 'Unsaved exact deliverable QA generation reason';
      const reason = ui.nodes(node => typeof node.type === 'function' && node.type.name === 'Field' && node.props.label === 'Generation or revision reason')[0];
      reason.props.onChange({ target: { value } });
      const capture = ui.nodes(node => node.props?.['aria-label'] === 'Deliverable-driven QA workspace')[0];
      capture.props.onInputCapture(); ui.flush();
      ui.setToken('synthetic-token-B'); ui.flush();
      assert.equal(ui.component('DeliverableQAWorkspace').instanceId, child.instanceId);
      assert.equal(ui.component('QAGenerationForm').instanceId, form.instanceId);
      assert.equal(ui.component('QAGenerationForm').props.busy, true);
      assert(qaMask(ui));
      await loadReads(ui);
      assert.equal(ui.component('QAGenerationForm').instanceId, form.instanceId);
      assert(ui.nodes(node => node.type === 'textarea' && node.props.value === value).length);
      assert.equal(await ui.component('DeliverableQAWorkspace').props.onAction({ type: 'raise_issue' }), false, 'Pending exact-version draft is never automatically submitted');
      assert(ui.requests.every(request => !request.init.method || request.init.method === 'GET'));
    } finally { ui.close(); }
  });
  console.log(`Parent QA integration: ${passes} isolated compiled actual-parent/nested-child checks passed. No live services or writes.`);
}
const watchdog = setTimeout(() => { console.error('Parent QA checks exceeded the bounded synthetic execution window.'); process.exitCode = 1; }, 45000);
main().catch(error => { console.error(error.stack); process.exitCode = 1; }).finally(() => clearTimeout(watchdog));
