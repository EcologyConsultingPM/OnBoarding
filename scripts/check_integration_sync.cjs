// Actual shipped components, helper and DELETE handler; only external auth,
// transport, browser events/timers and database operations are isolated.
// No network, credentials, browser, live database writes, migrations or builds.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const swc = require('next/dist/build/swc');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));
let checks = 0;
async function check(name, run) { await run(); checks += 1; console.log('PASS ' + name); }
async function compile(file, name) {
  const code = (await swc.transform(read(file), {
    filename: file, jsc: { parser: { syntax: 'ecmascript', jsx: true }, target: 'es2022', transform: { react: { runtime: 'classic', pragma: 'createElement' } } }, module: { type: 'es6' },
  })).code;
  return code.replace(/^import[\s\S]*?;\n/gm, '').replace(/^export default /gm, '').replace(/^export /gm, '') + '\nglobalThis.Component = ' + name + ';';
}
function target() {
  const listeners = new Map();
  return { listeners, addEventListener(key, fn) { if (!listeners.has(key)) listeners.set(key, new Set()); listeners.get(key).add(fn); }, removeEventListener(key, fn) { listeners.get(key)?.delete(fn); }, dispatchEvent(event) { for (const fn of [...(listeners.get(event.type) || [])]) fn(event); return true; } };
}
function environment() {
  let now = Date.parse('2026-12-11T03:00:00Z'), serial = 0;
  const timers = new Map(), emitted = [], storage = [];
  class ClockDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const window = { ...target(), location: { pathname: '/staff/notifications', search: '' }, confirm: () => true, prompt: () => 'Synthetic reason',
    localStorage: { getItem: () => '', setItem(key, value) { storage.push([key, value]); }, removeItem() {} },
    setTimeout(fn, delay) { const id = ++serial; timers.set(id, { fn, at: now + delay, interval: 0 }); return id; },
    clearTimeout(id) { timers.delete(id); }, setInterval(fn, delay) { const id = ++serial; timers.set(id, { fn, at: now + delay, interval: delay }); return id; }, clearInterval(id) { timers.delete(id); },
  };
  const dispatch = window.dispatchEvent.bind(window);
  window.dispatchEvent = event => { emitted.push(event); return dispatch(event); };
  const document = { ...target(), visibilityState: 'visible', hidden: false, body: { style: {} } };
  function advance(ms) {
    now += ms;
    for (let count = 0; count < 100; count++) {
      const due = [...timers.entries()].find(([, item]) => item.at <= now);
      if (!due) return;
      const [id, item] = due;
      if (item.interval) item.at = now + item.interval; else timers.delete(id);
      item.fn();
    }
    throw new Error('Unbounded timer loop');
  }
  return { window, document, emitted, storage, timers, advance, Date: ClockDate };
}
function harness(code, props = {}, env = environment(), extra = {}) {
  let cursor = 0, pendingEffects = [], tree;
  const slots = [], requests = [];
  let session = { access_token: 'synthetic-token-A', user: { id: 'synthetic-staff' } };
  const changed = (a, b) => !a || !b || a.length !== b.length || b.some((v, i) => !Object.is(v, a[i]));
  const context = vm.createContext({ console, Date: env.Date, Math, JSON, URL, URLSearchParams, Intl, Response, Request, AbortController, Blob, FormData, Set, Map,
    window: env.window, document: env.document, CustomEvent: class { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } },
    setTimeout: env.window.setTimeout, clearTimeout: env.window.clearTimeout, setInterval: env.window.setInterval, clearInterval: env.window.clearInterval,
    React: { Fragment: 'fragment' }, createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }; return [slots[i].value, value => { slots[i].value = typeof value === 'function' ? value(slots[i].value) : value; }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { kind: 'ref', value: { current: initial } }; return slots[i].value; },
    useCallback(fn, deps) { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { kind: 'callback', deps, value: fn }; return slots[i].value; },
    useMemo(fn, deps) { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { kind: 'memo', deps, value: fn() }; return slots[i].value; },
    useEffect(fn, deps) { const i = cursor++; const old = slots[i]; if (!old || changed(old.deps, deps)) pendingEffects.push(() => { old?.cleanup?.(); slots[i] = { kind: 'effect', deps, cleanup: fn() }; }); },
    useAuth: () => ({ session, isAdmin: true, loading: false }), useRouter: () => ({ push() {} }),
    fetch(url, init = {}) { return new Promise((resolve, reject) => requests.push({ url: String(url), init, respond(body, status = 200) { resolve(Response.json(body, { status })); }, fail(error = new Error('Synthetic network failure')) { reject(error); } })); },
    ProjectTrackerExport: 'ProjectTrackerExport', AdminTimesheetImporter: 'AdminTimesheetImporter', ProjectRoleCostOverview: 'ProjectRoleCostOverview', ProjectQADashboard: 'ProjectQADashboard',
    budgetPeriodLabel: () => '', monthBudgetPeriod: () => ({}), serviceMonthForSource: () => '', STANDARD_WORK_CATEGORIES: [], ...extra,
  });
  vm.runInContext(read('lib/projectTrackerDates.mjs').replace(/^export /gm, ''), context);
  vm.runInContext(read('lib/projectTrackerImportFocus.mjs').replace(/^export /gm, ''), context);
  // Execute the real signal and subscription helper, not a mocked emitter.
  vm.runInContext(read('lib/projectSourceSignals.js').replace(/^export /gm, ''), context);
  const iconFiles = ['AdminProjectTracker', 'RemoteTasks', 'StaffPortalEvents', 'StaffPortalTaskCalendar', 'AdminOnboardingAssignments', 'AdminTimesheetImporter'];
  for (const file of iconFiles) {
    const imports = read('components/' + file + '.js').match(/import \{([^{}]+)\} from "lucide-react"/);
    for (const name of (imports?.[1] || '').split(',').map(value => value.trim()).filter(Boolean)) context[name] = name;
  }
  if (extra.prelude) vm.runInContext(extra.prelude.replace(/^import[^\n]*\n/gm, ''), context);
  vm.runInContext(code, context);
  const render = () => { cursor = 0; tree = context.Component(props); const effects = pendingEffects; pendingEffects = []; effects.forEach(fn => fn()); return tree; };
  const nodes = predicate => {
    const found = [];
    const walk = node => { if (Array.isArray(node)) return node.forEach(walk); if (!node || typeof node !== 'object') return; if (predicate(node)) found.push(node); walk(node.props?.children); if (typeof node.type === 'function' && ['TrackerDetailTabs', 'Metric', 'Reconciliation'].includes(node.type.name)) walk(node.type(node.props)); };
    walk(tree); return found;
  };
  const textOf = node => Array.isArray(node) ? node.map(textOf).join(' ') : node && typeof node === 'object' ? textOf(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
  const button = label => { const node = nodes(node => node.type === 'button' && typeof node.props?.onClick === 'function' && (node.props['aria-label'] === label || textOf(node).replace(/\s+/g, ' ').trim() === label))[0]; assert(node, 'Missing button ' + label + ': ' + nodes(node => node.type === 'button').map(textOf).join(' | ')); return node; };
  const click = label => { const result = button(label).props.onClick(); render(); return result; };
  const input = label => { const node = nodes(node => node.props?.['aria-label'] === label)[0]; assert(node, 'Missing input ' + label); return node; };
  const unmount = () => slots.filter(slot => slot?.kind === 'effect').forEach(slot => slot.cleanup?.());
  render();
  return { slots, requests, env, render, nodes, textOf, click, button, input, unmount, props, get tree() { return tree; }, setToken(value) { session = { ...session, access_token: value }; }, setIdentity(id) { session = id ? { access_token: 'synthetic-token-B', user: { id } } : null; } };
}
const project = (remaining = 100, id = 'synthetic-project') => ({ id, name: 'Synthetic project', status: 'Active', health: 'On Track', healthReasons: [], clientName: 'Synthetic client', sources: [], teamCount: 0, taskCompletion: 0, activityPosition: [], activitySummary: {}, entrySummary: { count: 0, all: [] }, financials: { overallBudget: 1000, chargeOutSpend: 1000 - remaining, chargeOutSpendComplete: true, remainingBudget: remaining, budgetHours: 10, usedHours: 1, remainingHours: 9, timesheetActuals: {}, historicalActuals: {}, unassigned: {} } });
const event = (extra = {}) => ({ id: 'synthetic-event', source_table: 'project_activities', source_id: 'synthetic-activity', event_type: 'project_activity_assigned', title: 'Synthetic assignment', created_at: '2026-12-11T03:00:00Z', acceptance_status: 'awaiting_response', activity_exists: true, activity_active: true, ...extra });
const task = (extra = {}) => ({ id: 'synthetic-task', status: 'awaiting_acceptance', project: 'Free-text project, not an ID', task: 'Synthetic brief', due_date: '2026-12-12', budget_hours: 1, ...extra });
const source = (ui, id = 'synthetic-project') => ui.env.window.dispatchEvent({ type: 'ec:project-sources-changed', detail: { projectId: id } });
const getRequests = ui => ui.requests.filter(request => !request.init.method || request.init.method === 'GET');
async function reply(request, body, status = 200) { request.respond(body, status); await settle(); }
function routeFixture({ rows = [{ id: 'module-a', staff_user_id: 'staff-a', title: 'Synthetic onboarding' }], outcome = 'ok', isAdmin = true, accessError = null, deletionError = false } = {}) {
  const persisted = rows.map(row => ({ ...row })); const calls = [];
  const admin = { from(table) {
    calls.push(table);
    if (table === 'assigned_modules') {
      let key, value;
      const q = { delete() { return q; }, eq(k, v) { key = k; value = v; return q; }, async select() {
        if (deletionError) return { data: null, error: { message: 'Synthetic deletion rejected' } };
        const data = persisted.filter(row => row[key] === value);
        for (const row of data) persisted.splice(persisted.indexOf(row), 1);
        return { data, error: null };
      } }; return q;
    }
    if (table === 'portal_events') return { async insert(values) {
      calls.push(plain(values));
      if (outcome === 'throw') throw new Error('secret-provider-token: synthetic failure');
      return { error: outcome === 'error' ? { message: 'secret-provider-token: synthetic failure' } : null };
    } };
    throw new Error('Unexpected table ' + table);
  } };
  const context = vm.createContext({ Response, requireSession: async () => accessError ? { error: Response.json({ error: 'Unauthorised' }, { status: accessError }) } : { isAdmin, admin }, serverError: error => Response.json({ error: error.message }, { status: 500 }) });
  vm.runInContext(read('app/api/admin/onboarding-assignments/route.js').replace(/^import[^\n]*\n/gm, '').replace(/^export /gm, '') + '\nglobalThis.remove = DELETE;', context);
  return { persisted, calls, remove: body => context.remove({ json: async () => body }) };
}
async function main() {
  const trackerCode = await compile('components/AdminProjectTracker.js', 'AdminProjectTracker');
  const importerCode = await compile('components/AdminTimesheetImporter.js', 'AdminTimesheetImporter');
  const remoteCode = await compile('components/RemoteTasks.js', 'RemoteTasks');
  const eventsCode = await compile('components/StaffPortalEvents.js', 'StaffPortalEvents');
  const calendarCode = await compile('components/StaffPortalTaskCalendar.js', 'StaffPortalTaskCalendar');
  const onboardingCode = await compile('components/AdminOnboardingAssignments.js', 'AdminOnboardingAssignments');
  await check('SYNC-01 actual tracker retains mounted actual importer file/mapping/review/selection through signals, token rotation and failure', async () => {
    const ui = harness(trackerCode);
    await reply(ui.requests[0], { projects: [project()], financialReady: true }); ui.render();
    ui.click('Timesheets'); ui.click('Import weekly timesheets');
    const importerNode = () => ui.nodes(node => node.type === 'AdminTimesheetImporter')[0];
    assert(importerNode());
    const importer = harness(importerCode, importerNode().props, ui.env, { prelude: read('lib/projectWorkCategories.js').replace(/^export /gm, '') + '\n' + read('lib/projectTimesheetImport.js').replace(/^export /gm, '') });
    importer.input('Upload CSV or Excel timesheet').props.onChange({ target: { files: [new Blob(['synthetic csv'])] } });
    await reply(importer.requests[0], { fileName: 'synthetic.csv', sheetName: 'CSV', headers: ['Work Date', 'Employee Name', 'Project Number', 'Hours', 'Activity Category'], rawRows: [{ rowNumber: 2, values: ['11/12/2026', 'Synthetic staff', 'EC-123', 2, 'Field survey'] }] }); importer.render();
    importer.click('Check file');
    const row = { sourceRow: 2, workDate: '2026-12-11', staffName: 'Synthetic staff', staffUserId: 'synthetic-staff', projectId: 'synthetic-project', activityCategory: 'Field survey', hours: 2, comments: 'Unfinished review note', isImportable: true, budgetAssignment: 'unassigned', budgetSourceId: null, budgetAllocationId: null, chargeRate: 100 };
    await reply(importer.requests[1], { rows: [row], summary: { totalHours: 2 }, projectOptions: [], staffOptions: [] }); importer.render(); importer.click('Continue to review');
    importer.input('Select source row 2').props.onChange(); importer.render();
    const retained = () => { assert(importerNode(), 'Importer must stay mounted'); Object.assign(importer.props, importerNode().props); importer.render(); assert.match(importer.textOf(importer.tree), /synthetic.csv/); assert.equal(importer.input('Select source row 2').props.checked, true); assert.equal(importer.input('Notes for source row 2').props.defaultValue, 'Unfinished review note'); };
    source(ui, 'unrelated-project'); ui.render(); retained();
    await reply(ui.requests[1], { projects: [project(50)], financialReady: true }); ui.render(); retained();
    source(ui); ui.render(); retained(); ui.requests[2].fail(); await settle(); ui.render(); retained(); assert.match(ui.textOf(ui.tree), /Synthetic network failure/);
    ui.setToken('synthetic-token-B'); ui.render(); ui.render(); retained(); assert.equal(ui.requests[3].init.headers.Authorization, 'Bearer synthetic-token-B');
    await reply(ui.requests[3], { projects: [], financialReady: true }); ui.render(); retained();
    ui.unmount(); importer.unmount();
  });
  await check('SYNC-08 reverse-order success/older failure and selected project are latest-only', async () => {
    const ui = harness(trackerCode);
    await reply(ui.requests[0], { projects: [project(), project(75, 'second-project')], financialReady: true }); ui.render();
    source(ui); source(ui);
    assert.equal(ui.requests[1].init.signal.aborted, true);
    await reply(ui.requests[2], { projects: [project(50), project(25, 'second-project')], financialReady: true }); ui.render();
    await reply(ui.requests[1], { projects: [project(100)], financialReady: false }); ui.render();
    assert.equal(ui.slots.find(slot => slot?.kind === 'state' && Array.isArray(slot.value) && slot.value[0]?.financials)?.value[0].financials.remainingBudget, 50);
    const selection = ui.nodes(node => node.type === 'button' && node.props.className?.startsWith('apt-project'))[1];
    assert(selection, 'Real second-project selection control'); selection.props.onClick(); ui.render();
    source(ui); source(ui);
    await reply(ui.requests[4], { projects: [project(20), project(10, 'second-project')], financialReady: true }); ui.render();
    ui.requests[3].fail(); await settle(); ui.render();
    assert.doesNotMatch(ui.textOf(ui.tree), /Synthetic network failure/);
    assert(ui.slots.some(slot => slot?.kind === 'state' && slot.value === 'second-project'), 'Latest portfolio refresh retains selected project');
    assert.equal(ui.slots.find(slot => slot?.kind === 'state' && Array.isArray(slot.value) && slot.value[0]?.financials)?.value[0].financials.remainingBudget, 20);
    ui.unmount();
  });
  for (const identity of ['other-staff', null]) await check('SYNC-01/08 tracker identity transition ' + identity + ' clears private drafts and rejects pending old data', async () => {
    const ui = harness(trackerCode); await reply(ui.requests[0], { projects: [project()], financialReady: true }); ui.render(); ui.click('Timesheets'); ui.click('Import weekly timesheets'); source(ui);
    ui.setIdentity(identity); ui.render(); ui.render();
    assert.equal(ui.nodes(node => node.type === 'AdminTimesheetImporter').length, 0);
    await reply(ui.requests[1], { projects: [project(999)], financialReady: true }); ui.render();
    assert.equal(ui.slots.find(slot => slot?.kind === 'state' && Array.isArray(slot.value))?.value.length, 0);
    ui.unmount();
  });
  for (const action of ['accept', 'decline', 'withdraw', 'assign']) await check('SYNC-04 saved remote ' + action + ' refreshes mounted calendar with minimal null-project envelope', async () => {
    const env = environment();
    const remote = harness(remoteCode, { isAdmin: ['withdraw', 'assign'].includes(action), staffStates: ['awaiting_acceptance'], showHome: false }, env);
    await reply(remote.requests[0], { tasks: [task()], staff: [{ id: 'synthetic-staff', name: 'Synthetic staff' }] }); remote.render();
    const calendar = harness(calendarCode, {}, env); await reply(calendar.requests[0], { calendarEvents: [] }); calendar.render();
    if (action === 'assign') {
      remote.click('Assign a task');
      const controls = remote.nodes(node => ['input', 'select'].includes(node.type) && typeof node.props.onChange === 'function');
      for (const [index, value] of [[0, 'synthetic-staff'], [1, 'Free-text project'], [2, 'Synthetic new brief']]) { controls[index].props.onChange({ target: { value } }); remote.render(); }
      // Each controlled change uses the latest render, avoiding stale fixture closures.
      const projectInput = remote.nodes(node => node.type === 'input' && node.props.placeholder === 'Project name or number')[0]; projectInput.props.onChange({ target: { value: 'Free-text project' } }); remote.render();
      remote.nodes(node => node.type === 'input' && node.props.placeholder === 'One-line description')[0].props.onChange({ target: { value: 'Synthetic new brief' } }); remote.render();
      remote.nodes(node => node.type === 'select' && node.props.value === '')[0].props.onChange({ target: { value: 'synthetic-staff' } }); remote.render();
      remote.click('Send task brief');
    } else {
      remote.click(action === 'withdraw' ? 'Review' : 'Respond to task');
      if (action === 'decline') { remote.nodes(node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Unfinished availability reason' } }); remote.render(); }
      remote.click(action === 'accept' ? 'Accept task' : action === 'decline' ? 'Decline / reassign' : 'Withdraw');
    }
    const mutation = remote.requests.find(request => ['POST', 'PATCH', 'DELETE'].includes(request.init.method)); assert(mutation);
    await reply(mutation, { task: task({ status: action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : action === 'withdraw' ? 'withdrawn' : 'awaiting_acceptance' }), event_warning: 'secret-provider-token' }); remote.render();
    assert.equal(getRequests(calendar).length, 2);
    const emitted = env.emitted.filter(event => event.type === 'ec:project-sources-changed'); assert.equal(emitted.length, 1); assert.equal(emitted[0].detail.projectId, null); assert.deepEqual(Object.keys(emitted[0].detail).sort(), ['changedAt', 'projectId']);
    assert.equal(env.storage.length, 1); assert.deepEqual(Object.keys(JSON.parse(env.storage[0][1])).sort(), ['changedAt', 'nonce', 'projectId']);
    const refresh = getRequests(remote).at(-1); refresh.fail(); await settle(); remote.render(); assert.doesNotMatch(remote.textOf(remote.tree), /secret-provider-token/);
    assert.equal(remote.requests.filter(request => ['POST', 'PATCH', 'DELETE'].includes(request.init.method)).length, 1, 'No replay after refresh/delivery failure');
    remote.unmount(); calendar.unmount();
  });
  await check('SYNC-04 failed remote mutation does not emit freshness or clear note', async () => {
    const ui = harness(remoteCode, { isAdmin: false }); await reply(ui.requests[0], { tasks: [task()] }); ui.render(); ui.click('Respond to task');
    ui.nodes(node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Unsent task note' } }); ui.render(); ui.click('Accept task');
    await reply(ui.requests[1], { error: 'Synthetic conflict' }, 409); ui.render(); assert.equal(ui.env.emitted.length, 0); assert.equal(ui.nodes(node => node.type === 'textarea')[0].props.value, 'Unsent task note'); ui.unmount();
  });
  await check('SYNC-05 task notes survive refresh, external resolution, token rotation and errors', async () => {
    const ui = harness(remoteCode, { isAdmin: false, staffStates: ['awaiting_acceptance'] }); await reply(ui.requests[0], { tasks: [task()] }); ui.render(); ui.click('Respond to task'); ui.nodes(node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Copied unsent availability note' } }); ui.render();
    source(ui); await reply(getRequests(ui).at(-1), { tasks: [task({ status: 'accepted' })] }); ui.render(); assert.equal(ui.input('Retained unsent task note').props.value, 'Copied unsent availability note'); assert.doesNotMatch(ui.textOf(ui.tree), /Accept task/);
    ui.setToken('synthetic-token-B'); ui.render(); ui.render(); getRequests(ui).at(-1).fail(); await settle(); ui.render(); assert.equal(ui.input('Retained unsent task note').props.value, 'Copied unsent availability note');
    ui.setIdentity('other-staff'); ui.render(); ui.render(); assert.equal(ui.nodes(node => node.type === 'textarea').length, 0); ui.unmount();
  });
  await check('SYNC-05 inbox source/storage/focus/visibility/manual/bounded polling retains decline inputs and last-loaded time on failure', async () => {
    const ui = harness(eventsCode, { limit: 30 }); await reply(ui.requests[0], { events: [event()] }); ui.render(); ui.click('Decline');
    ui.nodes(node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Unsent reassignment note' } }); ui.render();
    source(ui); ui.render(); assert.equal(ui.nodes(node => node.type === 'textarea')[0].props.value, 'Unsent reassignment note');
    await reply(getRequests(ui).at(-1), { events: [event(), event({ id: 'new-event', source_id: 'new-activity', title: 'Newly assigned activity' })] }); ui.render(); assert.match(ui.textOf(ui.tree), /Newly assigned activity/);
    ui.env.advance(800); ui.env.window.dispatchEvent({ type: 'focus' }); assert.equal(getRequests(ui).length, 3); await reply(getRequests(ui).at(-1), { events: [event()] }); ui.render();
    ui.env.advance(800); ui.env.window.dispatchEvent({ type: 'storage', key: 'other-key' }); assert.equal(getRequests(ui).length, 3); ui.env.window.dispatchEvent({ type: 'storage', key: 'ec:project-sources-changed' }); assert.equal(getRequests(ui).length, 4); await reply(getRequests(ui).at(-1), { events: [event()] }); ui.render();
    ui.env.document.visibilityState = 'hidden'; ui.env.advance(60000); assert.equal(getRequests(ui).length, 4); ui.env.document.visibilityState = 'visible'; ui.env.document.dispatchEvent({ type: 'visibilitychange' }); assert.equal(getRequests(ui).length, 5); await reply(getRequests(ui).at(-1), { events: [event()] }); ui.render();
    ui.env.advance(60000); assert.equal(getRequests(ui).length, 6); await reply(getRequests(ui).at(-1), { events: [event()] }); ui.render();
    const stamp = ui.slots.filter(slot => slot?.kind === 'state').find(slot => typeof slot.value === 'string' && /^2026-12-11T/.test(slot.value)).value;
    ui.click('Refresh updates'); getRequests(ui).at(-1).fail(); await settle(); ui.render(); assert.match(ui.textOf(ui.tree), /last loaded updates and unsent notes are retained/); assert.equal(ui.nodes(node => node.type === 'textarea')[0].props.value, 'Unsent reassignment note'); assert(ui.slots.some(slot => slot?.value === stamp));
    ui.click('Refresh updates'); await reply(getRequests(ui).at(-1), { events: [event({ acceptance_status: 'accepted' })] }); ui.render(); assert.equal(ui.input('Retained unsent activity note').props.value, 'Unsent reassignment note'); assert.equal(ui.nodes(node => node.type === 'button' && ui.textOf(node).trim() === 'Decline').length, 0);
    ui.click('Refresh updates'); await reply(getRequests(ui).at(-1), { events: [] }); ui.render(); assert.equal(ui.input('Retained unsent activity note').props.value, 'Unsent reassignment note');
    ui.unmount(); const count = getRequests(ui).length; ui.env.advance(60000); source(ui); assert.equal(getRequests(ui).length, count);
  });
  for (const warning of [null, 'Returned provider insertion failure', 'Thrown provider failure']) await check('SYNC-04/06 activity response recorded, never claims delivery (' + warning + ')', async () => {
    const env = environment(); const ui = harness(eventsCode, { limit: 30 }, env); await reply(ui.requests[0], { events: [event()] }); ui.render();
    const calendar = harness(calendarCode, {}, env); await reply(calendar.requests[0], { calendarEvents: [] }); calendar.render(); ui.click('Accept');
    const id = '11111111-1111-4111-8111-111111111111'; await reply(ui.requests[1], { activity: { acceptance_status: 'accepted', project_id: id }, event_warning: warning, recipientId: warning ? 'manager' : null }); ui.render();
    assert.match(ui.textOf(ui.tree), /Activity response recorded\./); assert.doesNotMatch(ui.textOf(ui.tree), /sent to the Project Manager/); assert.doesNotMatch(ui.textOf(ui.tree), /provider/); if (warning) assert.match(ui.textOf(ui.tree), /notification could not be confirmed/);
    assert.equal(getRequests(calendar).length, 2); assert.equal(env.emitted[0].detail.projectId, id);
    assert.equal(ui.requests.filter(request => request.url.includes('my-activities')).length, 1);
    const reconcile = getRequests(ui).at(-1);
    if (reconcile !== ui.requests[0]) { await reply(reconcile, { events: [event({ acceptance_status: 'accepted' })] }); ui.render(); }
    if (warning) assert.match(ui.textOf(ui.tree), /notification could not be confirmed/, 'Delivery warning survives successful reconciliation');
    ui.unmount(); calendar.unmount();
  });
  await check('SYNC-05 source bursts queue one authoritative follow-up, reverse responses and identity changes cannot revive old inbox notes', async () => {
    const ui = harness(eventsCode); await reply(ui.requests[0], { events: [event()] }); ui.render(); ui.click('Decline'); ui.nodes(node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Private unfinished note' } }); ui.render(); source(ui); ui.env.advance(800); source(ui); source(ui); assert.equal(getRequests(ui).length, 2);
    await reply(getRequests(ui)[1], { events: [event()] }); assert.equal(getRequests(ui).length, 3); ui.render(); ui.click('Refresh updates'); const latest = getRequests(ui).at(-1); await reply(latest, { events: [event({ title: 'Fresh event title' })] }); ui.render(); await reply(getRequests(ui)[2], { events: [event({ title: 'Stale title' })] }); ui.render(); assert.match(ui.textOf(ui.tree), /Fresh event title/); assert.doesNotMatch(ui.textOf(ui.tree), /Stale title/);
    ui.setToken('synthetic-token-B'); ui.render(); ui.render(); assert.equal(ui.nodes(node => node.type === 'textarea')[0].props.value, 'Private unfinished note'); assert.equal(getRequests(ui).at(-1).init.headers.Authorization, 'Bearer synthetic-token-B'); const old = getRequests(ui).at(-1);
    ui.setIdentity('other-staff'); ui.render(); ui.render(); await reply(old, { events: [event()] }); ui.render(); assert.equal(ui.nodes(node => node.type === 'textarea').length, 0); assert.equal(ui.nodes(node => node.type === 'article').length, 0); ui.setIdentity(null); ui.render(); ui.render(); assert.match(ui.textOf(ui.tree), /Sign in/); ui.unmount();
  });
  for (const outcome of ['ok', 'error', 'throw']) await check('SYNC-07 actual DELETE confirms removal and UI removes row despite notification ' + outcome, async () => {
    const api = routeFixture({ outcome }); const response = await api.remove({ module_id: 'module-a' }); const body = await response.json(); assert.equal(response.status, 200); assert.equal(api.persisted.length, 0); assert.equal(body.removed_count, 1); assert.equal(body.notificationSent, outcome === 'ok'); assert.doesNotMatch(JSON.stringify(body), /secret-provider-token/);
    const ui = harness(onboardingCode); await reply(ui.requests[0], { modules: [{ id: 'module-a', title: 'Synthetic onboarding', staff_name: 'Synthetic staff', state: 'active' }] }); ui.render(); ui.click('Delete'); await reply(ui.requests[1], body); ui.render(); assert.equal(ui.nodes(node => node.type === 'article').length, 0); if (outcome !== 'ok') assert.match(ui.textOf(ui.tree), /removed, but its portal notification could not be recorded/); assert.equal(ui.requests.filter(request => request.init.method === 'DELETE').length, 1); ui.unmount();
  });
  await check('SYNC-07 all-staff removal, missing/deletion-failed and admin/auth boundaries', async () => {
    const rows = [{ id: 'a', staff_user_id: 'staff-a', title: 'A' }, { id: 'b', staff_user_id: 'staff-a', title: 'B' }, { id: 'c', staff_user_id: 'staff-b', title: 'C' }]; const api = routeFixture({ rows, outcome: 'error' }); const response = await api.remove({ staff_user_id: 'staff-a' }); assert.equal(response.status, 200); assert.equal((await response.json()).removed_count, 2); assert.deepEqual(api.persisted.map(row => row.id), ['c']);
    for (const [options, status] of [[{ rows: [] }, 404], [{ isAdmin: false }, 403], [{ accessError: 401 }, 401], [{ deletionError: true }, 400]]) { const denied = routeFixture(options); assert.equal((await denied.remove({ module_id: 'module-a' })).status, status); assert(!denied.calls.includes('portal_events')); }
  });
  await check('SYNC-05 deferred notification expiry reappears on authoritative refresh without losing copied notes', async () => {
    const ui = harness(eventsCode); await reply(ui.requests[0], { events: [event()] }); ui.render(); ui.click('Decline');
    ui.nodes(node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Copied note before deferral' } }); ui.render(); ui.click('Defer 1 day');
    await reply(ui.requests[1], { ok: true }); ui.render(); assert.equal(ui.input('Retained unsent activity note').props.value, 'Copied note before deferral');
    await reply(getRequests(ui).at(-1), { events: [] }); ui.render();
    ui.env.advance(24 * 60 * 60 * 1000); await reply(getRequests(ui).at(-1), { events: [event()] }); ui.render();
    assert(ui.button('Hide activity'), 'Expanded context survives deferral and expiry'); assert.equal(ui.nodes(node => node.type === 'textarea')[0].props.value, 'Copied note before deferral'); ui.unmount();
  });
  for (const status of [404, 409]) await check('SYNC-04/05 failed stale activity action ' + status + ' keeps note without success signal or replay', async () => {
    const ui = harness(eventsCode); await reply(ui.requests[0], { events: [event()] }); ui.render(); ui.click('Decline'); ui.nodes(node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Unsent reason retained on stale action' } }); ui.render(); ui.click('Decline');
    await reply(ui.requests[1], { error: 'Synthetic stale activity' }, status); ui.render(); assert.equal(ui.env.emitted.length, 0); assert.equal(ui.input('Retained unsent activity note').props.value, 'Unsent reason retained on stale action'); assert.equal(ui.requests.filter(request => request.url.includes('my-activities')).length, 1); ui.unmount();
  });
  await check('SYNC-07 confirmed removal rejects older register GET and missing-record failure retains the row', async () => {
    const module = { id: 'module-a', title: 'Synthetic onboarding', staff_name: 'Synthetic staff', state: 'draft' };
    const ui = harness(onboardingCode); await reply(ui.requests[0], { modules: [module] }); ui.render(); ui.click('Refresh'); const pending = ui.requests[1]; ui.click('Delete');
    await reply(ui.requests[2], { ok: true, removed_count: 1, notificationSent: false, notificationWarning: 'Assignment removed, notification unavailable.' }); ui.render(); await reply(pending, { modules: [module] }); ui.render(); assert.equal(ui.nodes(node => node.type === 'article').length, 0); assert.equal(pending.init.signal.aborted, true);
    ui.click('Refresh'); await reply(getRequests(ui).at(-1), { modules: [module] }); ui.render(); ui.click('Delete'); await reply(ui.requests.at(-1), { error: 'The onboarding assignment was not found.' }, 404); ui.render(); assert.equal(ui.nodes(node => node.type === 'article').length, 1); assert.match(ui.textOf(ui.tree), /not found/); ui.setIdentity(null); ui.render(); ui.render(); assert.equal(ui.nodes(node => node.type === 'article').length, 0); ui.unmount();
  });
  await check('Real signal helper survives denied storage; subscription coalesces bursts, suppresses hidden reloads and cleans up', async () => {
    const env = environment(); env.window.localStorage.setItem = () => { throw new Error('Synthetic denied storage'); };
    const ctx = vm.createContext({ window: env.window, document: env.document, Date: env.Date, Math, JSON, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } } }); vm.runInContext(read('lib/projectSourceSignals.js').replace(/^export /gm, '') + '\nglobalThis.signal = signalProjectSourceChange; globalThis.subscribe = subscribeProjectSourceRefresh;', ctx);
    let count = 0; const cleanup = ctx.subscribe(() => count++); ctx.signal('/api/projects/canonical-fixture/activities'); ctx.signal('/api/remote-tasks'); assert.equal(count, 1); env.advance(750); assert.equal(count, 2); assert.equal(env.emitted[1].detail.projectId, null); env.document.visibilityState = 'hidden'; env.advance(60000); assert.equal(count, 2); cleanup(); env.document.visibilityState = 'visible'; env.advance(60000); assert.equal(count, 2); assert.equal(env.timers.size, 0);
  });
  console.log('Integration sync: ' + checks + ' isolated actual-source checks passed. No live services were called.');
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
