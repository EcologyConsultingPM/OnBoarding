#!/usr/bin/env node
"use strict";
// CV-05: full shipped components, handlers and directory/progress helpers.
// Only authentication, external adapters, CSS imports and browser transport are
// isolated. No replacement component/handler/domain implementation, live calls,
// credentials, persistent writes, installed database, build or browser required.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Module } = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const babel = require("next/dist/compiled/babel/core");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STAFF = id(1), INACTIVE = id(2), ACTOR = id(3), RECORD = id(4);
const DIRECTORY = "/api/admin/staff?directoryOnly=true";
const LIST = "/api/admin/induction-checklists?limit=50&offset=0";
let groups = 0;
const pass = name => console.log(`PASS ${++groups}: ${name}`);
const settle = () => new Promise(resolve => setImmediate(resolve));
const sourceFiles = new Set();

function loader({ hooks = React, auth = () => ({}), access, supabase } = {}) {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const filename = path.join(root, file);
    const mod = new Module(filename, module);
    mod.filename = filename;
    mod.paths = Module._nodeModulePaths(path.dirname(filename));
    const original = mod.require.bind(mod);
    mod.require = spec => {
      if (spec === "react") return hooks;
      if (spec.endsWith("AuthProvider")) return { useAuth: auth };
      if (spec.endsWith("serverAuth")) return {
        requireSession: async () => access(),
        serverError: failure => Response.json({ error: failure.message || "Directory unavailable." }, { status: 500 }),
      };
      if (spec.endsWith("supabaseClient")) return { supabase };
      if (spec.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
      if (spec.startsWith(".")) {
        let target = path.resolve(path.dirname(filename), spec);
        if (!path.extname(target)) target += ".js";
        assert.ok(target.startsWith(root + path.sep), "Local dependency must stay in the app");
        return load(path.relative(root, target));
      }
      assert.ok(spec === "lucide-react" || spec.startsWith("react/") || spec.startsWith("@babel/runtime/") || spec.startsWith("node:"), `Unexpected external dependency ${spec}`);
      if (spec.startsWith("@babel/runtime/")) return original(`next/dist/compiled/${spec}`);
      return original(spec);
    };
    const compiled = babel.transformSync(read(file), {
      filename, babelrc: false, configFile: false,
      presets: [[require.resolve("next/babel"), { "preset-env": { modules: "commonjs" } }]],
    });
    assert.ok(compiled.code, `Compiled ${file}`);
    sourceFiles.add(file);
    cache.set(file, mod.exports);
    mod._compile(compiled.code, filename);
    cache.set(file, mod.exports);
    return mod.exports;
  }
  return load;
}

function fixtures(options = {}) {
  const queries = [], usersCalls = [];
  const users = options.users || [
    { id: STAFF, email: "directory.fixture@ecologyconsulting.au", user_metadata: { first_name: "Directory", last_name: "Fixture", full_name: "Directory Fixture", phone: "0400000000" } },
    { id: INACTIVE, email: "inactive.fixture@ecologyconsulting.au", user_metadata: { full_name: "Inactive Fixture", staff_directory_active: false } },
    { id: id(99), email: "external@example.test", user_metadata: { full_name: "Excluded outsider" } },
  ];
  const tables = {
    phases: [{ id: "phase" }], sections: [{ id: "section", phase_id: "phase" }],
    checklist_items: [{ id: "one", section_id: "section" }, { id: "two", section_id: "section" }, { id: "unrelated", section_id: "not-onboarding" }],
    staff_progress: [{ user_id: STAFF, item_id: "one", done: true }, { user_id: STAFF, item_id: "unrelated", done: true }],
    staff_induction_checklists: [{ id: RECORD, employee_name: "Saved independent checklist", position: "Ecologist", commencement_date: null, staff_user_id: STAFF, version: 1, answers: {} }],
  };
  const admin = {
    auth: { admin: { async listUsers(args) {
      usersCalls.push(args);
      if (options.directoryThrow) throw new Error("Directory transport unavailable.");
      if (options.directoryError) return { data: null, error: { message: "Staff directory could not be read." } };
      return { data: { users: users.slice((args.page - 1) * args.perPage, args.page * args.perPage) }, error: null };
    } } },
    from(table) {
      let columns, span, maximum, single = false;
      const filters = [];
      const chain = {
        select(value) { columns = value; return chain; },
        order() { return chain; },
        range(a, b) { span = [a, b]; return chain; },
        limit(value) { maximum = value; return chain; },
        eq(field, value) { filters.push(row => row[field] === value); return chain; },
        in(field, values) { filters.push(row => values.includes(row[field])); return chain; },
        maybeSingle() { single = true; return chain; },
        insert() { throw Error("Persistent mutation forbidden"); },
        update() { throw Error("Persistent mutation forbidden"); },
        delete() { throw Error("Persistent mutation forbidden"); },
        async then(resolve, reject) {
          try {
            assert.ok(span || maximum || (table === "portal_visibility_overrides" && filters.length === 2), "Actual helper/handler must bound or identity-scope its reads");
            queries.push({ table, columns, span, maximum });
            if (options.progressFailure === table) return resolve({ data: null, error: { message: "Progress fixture unavailable" } });
            if (options.progressThrow === table) throw Error("Progress transport fixture unavailable");
            let rows = (tables[table] || []).filter(row => filters.every(fn => fn(row)));
            if (span) rows = rows.slice(span[0], span[1] + 1);
            if (maximum) rows = rows.slice(0, maximum);
            resolve({ data: single ? rows[0] || null : rows, error: null });
          } catch (failure) { reject(failure); }
        },
      };
      return chain;
    },
  };
  const access = () => options.denied ? { error: Response.json({ error: "Session expired." }, { status: 401 }) } : { admin, user: { id: ACTOR }, isAdmin: options.nonAdmin !== true };
  const load = loader({ access });
  return { options, queries, usersCalls, tables, staff: load("app/api/admin/staff/route.js"), induction: load("app/api/admin/induction-checklists/route.js"), load };
}
const request = (url, init = {}) => new Request(`https://offline.invalid${url}`, init);
const get = (env, url) => env.staff.GET(request(url));

function find(tree, predicate, result = []) {
  if (Array.isArray(tree)) { tree.forEach(node => find(node, predicate, result)); return result; }
  if (!React.isValidElement(tree)) return result;
  if (predicate(tree)) result.push(tree);
  find(tree.props.children, predicate, result);
  return result;
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(" ");
  if (React.isValidElement(tree)) return text(tree.props.children);
  return typeof tree === "string" || typeof tree === "number" ? String(tree) : "";
}

// Deterministic hook scheduler runs each full compiled component's actual states,
// callbacks, effects and cleanup; real React elements/SSR render the resulting UI.
function mount(file, env, failureMode) {
  const saved = { fetch: global.fetch, window: global.window };
  const calls = [], listeners = new Map(), slots = [];
  let cursor = 0, pending = [], dirty = true, tree;
  let auth = { session: { access_token: "offline-token", user: { id: ACTOR } }, loading: false };
  const depsChanged = (before, after) => !before || !after || before.length !== after.length || after.some((value, index) => !Object.is(value, before[index]));
  const hooks = { ...React,
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === "function" ? initial() : initial };
      return [slots[index].value, update => {
        const next = typeof update === "function" ? update(slots[index].value) : update;
        if (!Object.is(next, slots[index].value)) { slots[index].value = next; dirty = true; }
      }];
    },
    useRef(initial) { const index = cursor++; if (!slots[index]) slots[index] = { value: { current: initial } }; return slots[index].value; },
    useMemo(fn, deps) { const index = cursor++; if (!slots[index] || depsChanged(slots[index].deps, deps)) slots[index] = { value: fn(), deps }; return slots[index].value; },
    useEffect(fn, deps) { const index = cursor++, before = slots[index]; if (!before || depsChanged(before.deps, deps)) pending.push(() => { before?.cleanup?.(); slots[index] = { deps, cleanup: fn() }; }); },
  };
  hooks.useCallback = (fn, deps) => hooks.useMemo(() => fn, deps);
  global.window = {
    confirm: () => true,
    addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
  };
  global.fetch = async (url, init = {}) => {
    assert.ok(url === DIRECTORY || url === LIST || url.startsWith("/api/admin/induction-checklists?id="), `Unexpected actual URL: ${url}`);
    assert.ok(!init.method || init.method === "GET", "This focused harness is read-only");
    assert.equal(init.cache, "no-store");
    assert.equal(init.headers.Authorization, `Bearer ${auth.session.access_token}`);
    calls.push({ url, init });
    if (url === DIRECTORY && failureMode === "transport") throw Error("Offline directory connection failed.");
    // Malformed transport fixtures are separate contract tests; normal/failure
    // database paths always run the real directory handler below.
    if (url === DIRECTORY && failureMode === "nonjson") return new Response("Unavailable", { status: 503 });
    if (url === DIRECTORY && failureMode === "misleading") return Response.json({ staff: [{ id: "must-not-render", name: "Rejected response staff" }] }, { status: 503 });
    return url === DIRECTORY ? env.staff.GET(request(url, init)) : env.induction.GET(request(url, init));
  };
  const Component = loader({ hooks, auth: () => auth })(file).default;
  function flush() {
    let rounds = 0;
    do {
      cursor = 0; pending = []; dirty = false;
      tree = Component({});
      const effects = pending; pending = []; effects.forEach(fn => fn());
      assert.ok(++rounds < 25, "No render/effect loop");
    } while (dirty);
    return tree;
  }
  function stop() {
    slots.forEach(slot => slot?.cleanup?.());
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete global[key]; else global[key] = value; }
    assert.ok([...listeners.values()].every(set => set.size === 0), "Effect subscriptions cleaned up");
  }
  flush();
  return { calls, flush, stop, get tree() { return tree; }, html: () => renderToStaticMarkup(tree), rotate() { auth = { ...auth, session: { ...auth.session, access_token: "rotated-token" } }; flush(); } };
}

async function main() {
  for (const table of ["phases", "sections", "checklist_items", "staff_progress"]) {
    const env = fixtures({ progressFailure: table });
    const response = await get(env, DIRECTORY);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.staff.length, 2); assert.ok(body.staff.some(row => row.id === STAFF));
    assert.ok(body.staff.every(row => !Object.hasOwn(row, "done") && !Object.hasOwn(row, "progressMeasured")));
    assert.equal(env.queries.length, 0, "Directory-only never touches onboarding storage");
    assert.equal((await get(env, "/api/admin/staff")).status, 503, "Default must remain fail-closed for unavailable measured progress");
  }
  const thrown = fixtures({ progressThrow: "staff_progress" });
  assert.equal((await get(thrown, "/api/admin/staff")).status, 503);
  assert.equal((await get(thrown, DIRECTORY)).status, 200);
  pass("real directory GET remains independent across all four progress-store failures and thrown transport failure; measured default retains 503");

  const measured = fixtures();
  const response = await get(measured, "/api/admin/staff");
  const body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.progressScope, "onboarding_checklist");
  assert.deepEqual([...body.staff].sort((a, b) => a.id.localeCompare(b.id)).map(({ done, total, percent, progressMeasured }) => ({ done, total, percent, progressMeasured })), [
    { done: 1, total: 2, percent: 50, progressMeasured: true },
    { done: 0, total: 2, percent: 0, progressMeasured: true },
  ]);
  const previousFetch = global.fetch;
  try {
    const calls = [];
    global.fetch = (url, init) => { calls.push(url); return measured.staff.GET(request(url, init)); };
    const data = loader({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "offline-token" } } }) } } })("lib/data.js");
    assert.equal((await data.fetchStaffProgress()).staff.find(row => row.id === STAFF).percent, 50);
    assert.deepEqual(calls, ["/api/admin/staff"]);
    measured.options.progressFailure = "staff_progress";
    await assert.rejects(data.fetchStaffProgress(), /could not be measured/);
  } finally { global.fetch = previousFetch; }
  pass("real measured default and actual fetchStaffProgress consumer retain scope, 50%/zero results, default URL and explicit unavailable-progress error");

  for (const options of [{ denied: true }, { nonAdmin: true }]) {
    const env = fixtures(options), result = await get(env, DIRECTORY);
    assert.equal(result.status, options.denied ? 401 : 403);
    assert.equal(env.usersCalls.length, 0); assert.equal(env.queries.length, 0);
  }
  pass("real directory handler denies expired/non-admin sessions before external adapters");

  const files = ["components/PortalStaffList.js", "components/AdminStaffInduction.js"];
  for (const file of files) {
    const env = fixtures({ progressFailure: "staff_progress" }), ui = mount(file, env);
    try {
      await settle(); ui.flush();
      assert.equal(ui.calls.filter(call => call.url === DIRECTORY).length, 1);
      assert.ok(env.queries.every(q => ["staff_induction_checklists", "portal_visibility_overrides"].includes(q.table)));
      if (file.includes("Induction")) {
        assert.match(ui.html(), /Saved independent checklist/);
        find(ui.tree, n => n.type === "button" && text(n).includes("New checklist"))[0].props.onClick(); ui.flush();
        const select = find(ui.tree, n => n.type === "select")[0];
        assert.deepEqual(find(select, n => n.type === "option").map(n => n.props.value).sort(), ["", STAFF, INACTIVE].sort());
        assert.match(ui.html(), /Inactive Fixture.*inactive/);
        assert.match(ui.html(), /does not change My Onboarding progress/);
      } else {
        assert.match(ui.html(), /Directory Fixture/); assert.doesNotMatch(ui.html(), /Inactive Fixture/);
        find(ui.tree, n => n.type === "select")[0].props.onChange({ target: { value: "all" } }); ui.flush();
        assert.match(ui.html(), /Inactive Fixture/);
        assert.match(ui.html(), /Historical|historic/);
        assert.match(ui.html(), /Aaron Dooley and Tony Webster/);
      }
    } finally { ui.stop(); }
  }
  pass("both actual compiled components request directoryOnly=true, render staff despite progress outage, preserve active/history/account choices and induction records");

  for (const file of files) {
    for (const mode of ["returned", "thrown", "transport", "nonjson", "misleading", "denied", "nonAdmin"]) {
      const env = fixtures({ directoryError: mode === "returned", directoryThrow: mode === "thrown", denied: mode === "denied", nonAdmin: mode === "nonAdmin" });
      const ui = mount(file, env, mode);
      try {
        await settle(); ui.flush();
        assert.ok(find(ui.tree, n => n.props.role === "alert").length > 0, `${file}: ${mode} visibly fails`);
        assert.doesNotMatch(ui.html(), /Rejected response staff|Directory Fixture|No staff records match/);
        if (file.includes("Induction")) {
          assert.match(ui.html(), /Staff accounts could not be loaded/);
          assert.match(ui.html(), /name only/);
          if (mode !== "denied" && mode !== "nonAdmin") assert.match(ui.html(), /Saved independent checklist/);
          find(ui.tree, n => n.type === "button" && text(n).includes("New checklist"))[0].props.onClick(); ui.flush();
          assert.equal(find(ui.tree, n => n.type === "option").length, 1);
          assert.equal(find(ui.tree, n => n.type === "button" && text(n).includes("Create checklist"))[0].props.disabled, undefined);
        }
      } finally { ui.stop(); }
    }
  }
  pass("both actual components reject non-OK bodies, returned/thrown directory errors, network/non-JSON responses and 401/403 with clear alerts instead of silent empty-directory success");

  for (const file of files) {
    const env = fixtures({ directoryError: true }), ui = mount(file, env);
    try {
      await settle(); ui.flush(); assert.ok(find(ui.tree, n => n.props.role === "alert").length);
      env.options.directoryError = false; ui.rotate(); await settle(); ui.flush();
      if (file.includes("Induction")) { find(ui.tree, n => n.type === "button" && text(n).includes("New checklist"))[0].props.onClick(); ui.flush(); }
      assert.match(ui.html(), /Directory Fixture/);
      assert.equal(find(ui.tree, n => n.props.role === "alert").length, 0);
      assert.equal(ui.calls.filter(call => call.url === DIRECTORY).length, 2);
    } finally { ui.stop(); }
  }
  pass("both components recover on fresh-token directory reload, clear prior failure and clean up actual effects");

  const empty = fixtures({ users: [] }), ui = mount(files[0], empty);
  try { await settle(); ui.flush(); assert.match(ui.html(), /No staff records match/); assert.equal(find(ui.tree, n => n.props.role === "alert").length, 0); } finally { ui.stop(); }
  pass("successful genuinely empty Staff List still renders its legitimate empty state");
  postcss.parse(read("components/AdminStaffInduction.module.css"));
  assert.doesNotMatch(read("components/AdminStaffInduction.module.css"), /align-items:\s*start\s*;/);
  pass("induction CSS parses and all three harmless alignment warnings use flex-start");
  console.log(`Directory integration PASS: ${groups} groups; ${sourceFiles.size} complete source modules compiled with project Babel. No live services, database connections, writes, build or browser.`);
}
main().catch(failure => { console.error(failure.stack); process.exitCode = 1; });
