// Persistent QA component regressions. Compile actual source and run its hooks/handlers.
// Only auth, DOM events and network replies are isolated; no browser or live service.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const root = require('node:path').resolve(__dirname, '..');
const requireApp = createRequire(root + '/package.json');
const swc = requireApp('next/dist/build/swc');
const read = p => fs.readFileSync(root + '/' + p, 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const results = [];
function check(id, message, detail) { results.push({ id, message, detail }); console.log(id + ': ' + message + (detail ? ' — ' + JSON.stringify(detail) : '')); }
async function compile(file, expose) {
  const code = (await swc.transform(read(file), { filename: file, jsc: { parser: { syntax: 'ecmascript', jsx: true }, target: 'es2022', transform: { react: { runtime: 'classic', pragma: 'createElement' } } }, module: { type: 'es6' } })).code;
  const projection = file === 'components/ProjectQADashboard.js'
    ? `const { qaStageProcess, qaGatePresentation } = (() => { ${read('lib/qa/process.mjs').replace(/^export /gm, '')}; return { qaStageProcess, qaGatePresentation }; })();\n`
    : '';
  return projection + code.replace(/^import[\s\S]*?;\n/gm, '').replace(/^export default /gm, '').replace(/^export /gm, '') + '\nglobalThis.Component = ' + expose + ';';
}
function eventTarget() {
  const map = new Map();
  return { map, addEventListener(k, fn) { if (!map.has(k)) map.set(k, new Set()); map.get(k).add(fn); }, removeEventListener(k, fn) { map.get(k)?.delete(fn); }, dispatchEvent(e) { for (const fn of [...(map.get(e.type) || [])]) fn(e); return true; } };
}
function harness(code, props = {}, extra = {}) {
  let cursor = 0, pendingEffects = [], tree;
  const slots = [], requests = [], emitted = [], storage = [];
  let session = { access_token: 'synthetic-token-A', user: { id: 'synthetic-staff' } };
  const window = { ...eventTarget(), location: { search: '', pathname: '/staff/notifications' }, localStorage: { getItem() { return ''; }, setItem(k, v) { storage.push([k,v]); }, removeItem() {} }, confirm: () => true, prompt: () => 'Synthetic reason', setInterval() { return 1; }, clearInterval() {} };
  const dispatch = window.dispatchEvent.bind(window);
  window.dispatchEvent = e => { emitted.push(e); return dispatch(e); };
  const document = { ...eventTarget(), visibilityState: 'visible', hidden: false, activeElement: { focus() {} }, body: { style: {} } };
  const depsChanged = (a, b) => !a || !b || a.length !== b.length || b.some((v, i) => !Object.is(v, a[i]));
  const context = vm.createContext({ console, Date, Math, JSON, URL, URLSearchParams, Intl, Response, AbortController, Blob, setTimeout() {}, clearTimeout() {}, requestAnimationFrame() {}, window, document, CustomEvent: class { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } }, React: { Fragment: 'fragment' },
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }),
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }; const set = value => { slots[i].value = typeof value === 'function' ? value(slots[i].value) : value; }; return [slots[i].value, set]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { kind: 'ref', value: { current: initial } }; return slots[i].value; },
    useCallback(fn, deps) { const i = cursor++; if (!slots[i] || depsChanged(slots[i].deps, deps)) slots[i] = { kind: 'callback', deps, value: fn }; return slots[i].value; },
    useMemo(fn, deps) { const i = cursor++; if (!slots[i] || depsChanged(slots[i].deps, deps)) slots[i] = { kind: 'memo', deps, value: fn() }; return slots[i].value; },
    useEffect(fn, deps) { const i = cursor++; const old = slots[i]; if (!old || depsChanged(old.deps, deps)) pendingEffects.push(() => { old?.cleanup?.(); slots[i] = { kind: 'effect', deps, cleanup: fn() }; }); },
    useAuth: () => ({ session, isAdmin: true, loading: false }), useRouter: () => ({ push() {} }),
    fetch(url, init = {}) { return new Promise(resolve => requests.push({ url: String(url), init, respond(body, status = 200) { resolve(Response.json(body, { status })); } })); },
    styles: new Proxy({}, { get: (_, key) => String(key) }),
    PROJECT_SOURCES_CHANGED: 'ec:project-sources-changed', signalProjectSourceChange: url => window.dispatchEvent({ type: 'ec:project-sources-changed', detail: { projectId: String(url).split('/')[3] } }),
    DeliverableQAWorkspace: 'DeliverableQAWorkspace',
    catalogue: JSON.parse(read('lib/qa/catalogue.json')), qaConfigurationSummary: () => ({}), ESTABLISHMENT_REGULATORY_TASK: '00.07.01', REGULATORY_CONSIDERATIONS: [], ANIMAL_ETHICS_EVIDENCE: [], ...extra });
  const icons = [...read('components/ProjectQADashboard.js').match(/import \{([^}]+)\} from "lucide-react"/)[1].split(','), 'BellRing', 'ClipboardList', 'Loader2', 'Trash2', 'Clock3', 'ChevronDown', 'XCircle', 'AlertTriangle', 'RefreshCw', 'UsersRound', 'Search', 'ClipboardCheck', 'Clock', 'AlertCircle', 'X', 'CalendarCheck', 'CircleCheckBig', 'CircleX', 'Send', 'RotateCcw', 'User'];
  for (let name of icons) { name = name.trim(); if (/^\w+$/.test(name)) context[name] = name; }
  vm.runInContext(code, context);
  const render = () => { cursor = 0; tree = context.Component(props); const effects = pendingEffects; pendingEffects = []; for (const fn of effects) fn(); return tree; };
  const nodes = predicate => { const found = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (!n || typeof n !== 'object') return; if (predicate(n)) found.push(n); walk(n.props?.children); if (typeof n.type === 'function' && ['Button', 'Empty', 'Status', 'Heading', 'Field', 'FormShell', 'Confirmation'].includes(n.type.name)) walk(n.type(n.props)); }; walk(tree); return found; };
  const textOf = n => Array.isArray(n) ? n.map(textOf).join(' ') : n && typeof n === 'object' ? textOf(n.props?.children) : typeof n === 'string' || typeof n === 'number' ? String(n) : '';
  const click = label => { const n = nodes(n => typeof n.props?.onClick === 'function' && textOf(n).replace(/\s+/g, ' ').trim() === label)[0]; assert(n, 'Missing control: ' + label + '; actual=' + nodes(n => typeof n.props?.onClick === 'function').map(textOf).join(' | ')); n.props.onClick(); render(); };
  render();
  return { slots, requests, window, document, emitted, storage, nodes, render, textOf, click, get tree() { return tree; }, setToken(value) { session = { ...session, access_token: value }; }, setUser(value) { session = value ? { access_token: 'synthetic-token-new', user: { id: value } } : null; } };
}

module.exports = { compile, harness, check, read, root, requireApp, settle };
