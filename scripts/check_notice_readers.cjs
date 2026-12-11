#!/usr/bin/env node
"use strict";
// Executes the shipped JSX and GET handler. Auth, DB, browser and timers are
// isolated; actual staff-directory identity matching is loaded unchanged.
// No server, network, environment secrets, receipt writes or synthetic proof.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Module } = require("node:module");
const React = require("react");
const babel = require("next/dist/compiled/babel/core");
const parser = require("@babel/parser");
const root = path.resolve(__dirname, "..");
const routeFile = "app/api/notices/[noticeId]/readers/route.js";
const componentFile = "components/NoticeReaders.js";
const A = "10000000-0000-4000-8000-000000000001";
const B = "10000000-0000-4000-8000-000000000002";
const ME = "20000000-0000-4000-8000-000000000001";
const OTHER = "20000000-0000-4000-8000-000000000002";
const READ = "2026-12-10T03:00:00Z";
const tick = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));
const compiled = new Map();
let passed = 0;
async function check(name, run) { await run(); console.log(`PASS ${++passed}: ${name}`); }
function compile(file) {
  if (!compiled.has(file)) compiled.set(file, babel.transformSync(fs.readFileSync(path.join(root, file), "utf8"), {
    filename: path.join(root, file), babelrc: false, configFile: false,
    presets: [["next/babel", { "preset-env": { modules: "commonjs" } }]],
  }).code);
  return compiled.get(file);
}
function loader({ access, session } = {}) {
  const cache = new Map();
  function load(file) {
    if (file === "lib/serverAuth.js") return { requireSession: async request => {
      assert.equal(request.headers.get("authorization"), "Bearer isolated-token"); return access;
    } };
    if (file === "lib/AuthProvider.js") return { useAuth: () => ({ session }) };
    if (file.endsWith(".css")) return new Proxy({}, { get: (_, key) => key });
    if (cache.has(file)) return cache.get(file);
    const filename = path.join(root, file), mod = new Module(filename, module);
    mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
    const original = mod.require.bind(mod);
    mod.require = spec => {
      // Only the DOM portal boundary is isolated; the full component executes.
      if (spec === "react-dom") return { createPortal: child => React.createElement("isolated-portal", null, child) };
      if (spec.startsWith("@babel/runtime/")) return original(`next/dist/compiled/${spec}`);
      if (!spec.startsWith(".")) return original(spec);
      const relative = path.relative(root, path.resolve(path.dirname(filename), spec));
      const target = [relative, `${relative}.js`, `${relative}.mjs`].find(candidate => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile());
      assert(target && !target.startsWith(".."), `Owned module resolution: ${spec}`);
      return load(target);
    };
    cache.set(file, mod.exports); mod._compile(compile(file), filename); cache.set(file, mod.exports);
    return mod.exports;
  }
  return load;
}
function database({ notices = [{ id: A, status: "published" }, { id: B, status: "published" }], receipts = [], users = [], errorTable, throws, directoryError } = {}) {
  const calls = [], directoryCalls = [];
  const admin = {
    from(table) {
      const call = { table, operation: "read", filters: [], orders: [] }; calls.push(call);
      let one = false;
      const query = {
        select(columns) { call.columns = columns; return query; },
        eq(key, value) { call.filters.push([key, value]); return query; },
        order(key, options) { call.orders.push([key, options]); return query; },
        limit(n) { call.limit = n; return query; },
        range(start, end) { call.range = [start, end]; return query; },
        maybeSingle() { one = true; return query; },
        insert() { throw Error("Receipt write forbidden"); }, upsert() { throw Error("Receipt write forbidden"); },
        update() { throw Error("Receipt write forbidden"); }, delete() { throw Error("Receipt write forbidden"); },
        then(resolve, reject) {
          if (throws === table) return Promise.reject(Error("PRIVATE_DATABASE_HOST_UUID_SQL")).then(resolve, reject);
          if (errorTable === table) return Promise.resolve({ data: null, error: { message: "PRIVATE_DATABASE_HOST_UUID_SQL" } }).then(resolve, reject);
          let rows = (table === "notices" ? notices : receipts).filter(row => call.filters.every(([key, value]) => row[key] === value));
          if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
          if (call.limit) rows = rows.slice(0, call.limit);
          if (call.columns) rows = rows.map(row => Object.fromEntries(call.columns.split(",").map(key => [key.trim(), row[key.trim()]])));
          return Promise.resolve({ data: one ? rows[0] || null : rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    auth: { admin: { async listUsers(options) {
      directoryCalls.push(options);
      if (directoryError) return { data: null, error: { message: "PRIVATE_AUTH_DIRECTORY_EMAIL" } };
      const start = (options.page - 1) * options.perPage;
      return { data: { users: users.slice(start, start + options.perPage) }, error: null };
    } } },
  };
  return { admin, calls, directoryCalls };
}
async function api(db, { isAdmin = true, noticeId = A, offset = "", accessError } = {}) {
  const access = accessError ? { error: Response.json({ error: "Session required" }, { status: 401 }) } : { admin: db.admin, user: { id: ME }, isAdmin };
  const handler = loader({ access })(routeFile);
  assert.equal(handler.POST, undefined); assert.equal(handler.PATCH, undefined); assert.equal(handler.DELETE, undefined);
  const response = await handler.GET(new Request(`https://isolated.example/api/notices/${noticeId}/readers${offset ? `?offset=${offset}` : ""}`, { headers: { Authorization: "Bearer isolated-token" } }), { params: Promise.resolve({ noticeId }) });
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("vary"), "Authorization");
  return { response, body: await response.json() };
}
function find(tree, predicate, found = []) {
  if (Array.isArray(tree)) tree.forEach(node => find(node, predicate, found));
  else if (React.isValidElement(tree)) { if (predicate(tree)) found.push(tree); find(tree.props.children, predicate, found); }
  return found;
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(" ");
  if (React.isValidElement(tree)) return text(tree.props.children);
  return typeof tree === "string" || typeof tree === "number" ? String(tree) : "";
}
function events() {
  const listeners = new Map();
  return { listeners, addEventListener(key, fn) { if (!listeners.has(key)) listeners.set(key, new Set()); listeners.get(key).add(fn); }, removeEventListener(key, fn) { listeners.get(key)?.delete(fn); }, emit(key, event) { for (const fn of [...(listeners.get(key) || [])]) fn(event); } };
}
async function mount({ props = {}, transport = () => Response.json({ readers: [], hasMore: false, nextOffset: null }), file = componentFile, session } = {}) {
  const originals = Object.fromEntries(["window", "document", "fetch", "setTimeout", "clearTimeout"].map(key => [key, global[key]]));
  const timers = new Map(), slots = [], requests = [], window = { ...events(), innerWidth: 375, innerHeight: 640 };
  const document = { ...events(), body: {}, activeElement: null };
  let cursor = 0, dirty = true, pending = [], tree, serial = 0, now = 0;
  let currentProps = { noticeId: A, count: 0, actorId: ME, token: "isolated-token", noticeTitle: "Fixture notice", ...props };
  window.setTimeout = (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; };
  window.clearTimeout = id => timers.delete(id);
  global.window = window; global.document = document;
  global.setTimeout = window.setTimeout; global.clearTimeout = window.clearTimeout;
  global.fetch = (url, options = {}) => {
    assert(typeof url === "string" && url.startsWith("/api/notices"), "No external network allowed");
    const record = { url, ...options }; requests.push(record);
    return Promise.resolve().then(() => transport(record, requests.length));
  };
  const changed = (old, deps) => !old || !deps || deps.some((value, index) => !Object.is(value, old[index]));
  const hooks = {
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === "function" ? initial() : initial }; return [slots[i].value, next => { const value = typeof next === "function" ? next(slots[i].value) : next; if (!Object.is(value, slots[i].value)) { slots[i].value = value; dirty = true; } }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: { current: initial } }; return slots[i].value; },
    useId() { return `notice-fixture-${cursor++}`; },
    useMemo(fn, deps) { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { value: fn(), deps }; return slots[i].value; },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || changed(old.deps, deps)) pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const Component = loader({ session })(file).default;
  function connect() {
    for (const node of find(tree, node => node.ref && typeof node.ref === "object")) {
      if (node.ref.current) continue;
      const element = { kind: node.type, contains(target) { return target === this; }, getBoundingClientRect() { return { left: 330, right: 370, top: 610, bottom: 630 }; }, focus() { document.activeElement = this; node.props.onFocus?.({}); } };
      node.ref.current = element;
    }
  }
  function flush() {
    let rounds = 0;
    do {
      dirty = false; cursor = 0; pending = [];
      const dispatcher = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher, previous = dispatcher.current;
      dispatcher.current = hooks;
      try { tree = Component(currentProps); } finally { dispatcher.current = previous; }
      connect(); const effects = pending; pending = []; effects.forEach(fn => fn());
      assert(++rounds < 30, "Bounded render/effect loop");
    } while (dirty);
    return tree;
  }
  const ui = {
    requests, timers, window, document, flush,
    text: () => text(tree), nodes: predicate => find(tree, predicate),
    trigger: () => find(tree, node => node.type === "button" && node.props["aria-haspopup"] === "dialog")[0],
    panel: () => find(tree, node => node.props.role === "dialog")[0],
    button(label) { const node = find(tree, node => node.type === "button" && text(node).trim() === label)[0]; assert(node, `Missing ${label}: ${text(tree)}`); return node; },
    async settle() { for (let i = 0; i < 3; i++) { await tick(); flush(); } },
    async click(label) { ui.button(label).props.onClick(); flush(); await ui.settle(); },
    async open() { ui.trigger().props.onClick(); flush(); await ui.settle(); },
    async advance(ms) {
      const end = now + ms;
      while (true) {
        const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; timers.delete(next[0]); next[1].fn(); flush(); await ui.settle();
      }
      now = end; flush(); await ui.settle();
    },
    async update(next) { currentProps = { ...currentProps, ...next }; flush(); await ui.settle(); },
    stop() {
      slots.forEach(slot => slot?.cleanup?.());
      assert([...window.listeners.values(), ...document.listeners.values()].every(set => set.size === 0), "Event listeners cleaned up");
      assert.equal(timers.size, 0, "Delayed requests cleaned up");
      for (const [key, value] of Object.entries(originals)) { if (value === undefined) delete global[key]; else global[key] = value; }
    },
  };
  try { flush(); await ui.settle(); return ui; } catch (error) { ui.stop(); throw error; }
}
const result = (readers = [], extra = {}) => Response.json({ readers, hasMore: false, nextOffset: null, ...extra });
async function main() {
  await check("actual owned JS/JSX parses and compiles with Next Babel", () => {
    for (const file of [componentFile, "components/Noticeboard.js", routeFile]) { parser.parse(fs.readFileSync(path.join(root, file), "utf8"), { sourceType: "module", plugins: ["jsx"] }); compile(file); }
  });
  await check("admin-only GET denies staff before any DB/directory query; authentication remains authoritative", async () => {
    const db = database(); assert.equal((await api(db, { isAdmin: false })).response.status, 403); assert.equal(db.calls.length, 0); assert.equal(db.directoryCalls.length, 0);
    assert.equal((await api(db, { accessError: true })).response.status, 401); assert.equal(db.calls.length, 0);
  });
  await check("missing, malformed and every unpublished status deny receipts and directory reads", async () => {
    for (const status of ["draft", "submitted", "approved", "declined", "missing", "malformed"]) {
      const db = database({ notices: status === "missing" ? [] : [{ id: A, status }] });
      const { response } = await api(db, { noticeId: status === "malformed" ? "not-an-id" : A });
      assert.equal(response.status, 404); assert(!db.calls.some(call => call.table === "notice_receipts")); assert.equal(db.directoryCalls.length, 0);
    }
  });
  await check("exact published UUID is checked before exact scoped read; only safe names/read_at leave server", async () => {
    const users = [{ id: ME, email: "alex@ecologyconsulting.au", user_metadata: { firstName: "Alex", lastName: "Reader" } }, { id: OTHER, email: "other@ecologyconsulting.au" }];
    const db = database({ users, receipts: [{ id: "receipt-a", notice_id: A, staff_user_id: ME, read_at: READ }, { id: "receipt-b", notice_id: B, staff_user_id: OTHER, read_at: READ }] });
    const { response, body } = await api(db);
    assert.equal(response.status, 200); assert.deepEqual(body.readers, [{ name: "Alex Reader", read_at: READ }]);
    assert.deepEqual(db.calls[0].filters, [["id", A], ["status", "published"]]); assert.equal(db.calls[0].limit, 1);
    assert.deepEqual(db.calls[1].filters, [["notice_id", A]]); assert.equal(db.calls[1].columns, "staff_user_id, read_at");
    assert.deepEqual(db.calls[1].range, [0, 50]); assert.deepEqual(db.calls[1].orders.map(([key]) => key), ["read_at", "id"]);
    assert(!JSON.stringify(body).includes(ME)); assert(!JSON.stringify(body).includes("@")); assert(!JSON.stringify(body).includes("receipt-a"));
    assert(db.calls.every(call => call.operation === "read"));
  });
  await check("real directory helper paginates identities and rejects email/UUID fallbacks without invented readers", async () => {
    const users = Array.from({ length: 200 }, (_, i) => ({ id: `directory-${i}`, email: `fixture${i}@ecologyconsulting.au` }));
    users.push({ id: ME, email: "match@ecologyconsulting.au", user_metadata: { full_name: "Directory Match" } }, { id: OTHER, email: "fallback@ecologyconsulting.au", user_metadata: { name: OTHER } });
    const db = database({ users, receipts: [ME, OTHER, "absent"].map(staff_user_id => ({ notice_id: A, staff_user_id, read_at: READ })) });
    const { body } = await api(db); assert.deepEqual(body.readers.map(row => row.name), ["Directory Match", null, null]); assert.deepEqual(db.directoryCalls, [{ page: 1, perPage: 200 }, { page: 2, perPage: 200 }]);
  });
  await check("bounded pagination uses a lookahead, page offset and explicit partial ceiling", async () => {
    const receipts = Array.from({ length: 101 }, (_, i) => ({ notice_id: A, staff_user_id: `staff-${i}`, read_at: READ }));
    const db = database({ receipts }); const first = await api(db);
    assert.equal(first.body.readers.length, 50); assert.equal(first.body.hasMore, true); assert.equal(first.body.nextOffset, 50);
    const second = await api(db, { offset: "50" }); assert.equal(second.body.readers.length, 50); assert.equal(second.body.nextOffset, 100);
    const third = await api(db, { offset: "100" }); assert.equal(third.body.readers.length, 1); assert.equal(third.body.hasMore, false);
    for (const offset of ["-1", "Infinity", "1.5", "10001"]) { const denied = database(); assert.equal((await api(denied, { offset })).response.status, 400); assert.equal(denied.calls.length, 0); }
    const ceiling = database({ receipts: Array.from({ length: 10051 }, () => ({ notice_id: A, staff_user_id: ME })) });
    const limited = await api(ceiling, { offset: "10000" }); assert.equal(limited.body.hasMore, true); assert.equal(limited.body.nextOffset, null);
  });
  await check("empty/error/directory-unavailable responses are honest and never expose provider details or write receipts", async () => {
    const empty = database(); const e = await api(empty); assert.deepEqual(e.body.readers, []); assert.equal(empty.directoryCalls.length, 0);
    for (const options of [{ errorTable: "notices" }, { errorTable: "notice_receipts" }, { throws: "notice_receipts" }]) {
      const db = database(options); const { response, body } = await api(db); assert.equal(response.status, 503); assert.match(body.error, /retry/i); assert.doesNotMatch(JSON.stringify(body), /PRIVATE_/); assert(db.calls.every(call => call.operation === "read"));
    }
    const db = database({ directoryError: true, receipts: [{ notice_id: A, staff_user_id: ME, read_at: READ }] });
    const { body } = await api(db); assert.equal(body.namesUnavailable, true); assert.deepEqual(body.readers, [{ name: null, read_at: READ }]);
  });
  await check("999ms does not request; 1000ms GET opens; leaving before threshold cancels", async () => {
    const ui = await mount();
    try {
      ui.trigger().props.onPointerEnter({ pointerType: "mouse" }); await ui.advance(999); assert.equal(ui.requests.length, 0); assert.equal(ui.panel(), undefined);
      await ui.advance(1); assert.equal(ui.requests.length, 1); assert(ui.panel()); assert.match(ui.text(), /No recorded readers yet/);
      assert.equal(ui.requests[0].method, "GET"); assert.equal(ui.requests[0].cache, "no-store"); assert.equal(ui.requests[0].url, `/api/notices/${A}/readers?offset=0`);
      ui.document.emit("keydown", { key: "Escape", preventDefault() {} }); ui.flush();
      ui.trigger().props.onPointerEnter({ pointerType: "mouse" }); await ui.advance(999); ui.trigger().props.onPointerLeave(); await ui.advance(1001); assert.equal(ui.requests.length, 1); assert.equal(ui.panel(), undefined);
    } finally { ui.stop(); }
  });
  await check("click/touch/Enter/Space open immediately; focus opens after delay; Escape closes and cancels", async () => {
    for (const kind of ["click", "touch", "Enter", " ", "focus"]) {
      const ui = await mount();
      try {
        if (kind === "touch") { ui.trigger().props.onPointerEnter({ pointerType: "touch" }); assert.equal(ui.timers.size, 0); }
        if (kind === "focus") { ui.trigger().props.onFocus({}); await ui.advance(999); assert.equal(ui.requests.length, 0); await ui.advance(1); }
        else if (kind === "Enter" || kind === " ") ui.trigger().props.onKeyDown({ key: kind, preventDefault() {} });
        else ui.trigger().props.onClick();
        await ui.settle(); assert.equal(ui.requests.length, 1); assert.equal(ui.trigger().props["aria-expanded"], true);
        ui.document.emit("keydown", { key: "Escape", preventDefault() {} }); ui.flush(); await ui.advance(1001); assert.equal(ui.trigger().props["aria-expanded"], false); assert.equal(ui.requests.length, 1);
      } finally { ui.stop(); }
    }
  });
  await check("pointer can enter the portalled list, focus can enter it and fixed popup stays in viewport", async () => {
    const ui = await mount({ transport: () => result([{ name: "Alex Reader", read_at: READ }]) });
    try {
      await ui.open(); const panel = ui.panel(); assert(panel);
      const { left, top, width, maxHeight } = panel.props.style; assert(left >= 8 && top >= 8 && left + width <= ui.window.innerWidth - 8 && top + maxHeight <= ui.window.innerHeight - 8);
      ui.trigger().props.onPointerLeave(); await ui.advance(80); ui.panel().props.onPointerEnter(); await ui.advance(200); assert(ui.panel());
      ui.trigger().props.onBlur({ relatedTarget: ui.panel().ref.current }); ui.flush(); assert(ui.panel());
      ui.panel().props.onPointerLeave(); await ui.advance(160); assert.equal(ui.panel(), undefined); assert.equal(ui.requests.length, 1);
    } finally { ui.stop(); }
  });
  await check("zero/unknown timestamps and names, error/retry and historical caveat are honest", async () => {
    let attempt = 0;
    const ui = await mount({ props: { count: 2 }, transport: () => ++attempt === 1 ? Response.json({ error: "PRIVATE_PROVIDER_HOST" }, { status: 503 }) : result([{ name: null, read_at: null }, { name: "fallback@example.test", read_at: "bad" }]) });
    try {
      await ui.open(); assert.match(ui.text(), /Could not load notice readers/); assert.doesNotMatch(ui.text(), /PRIVATE_/);
      await ui.click("Retry"); assert.equal(ui.requests.length, 2); assert.equal(ui.nodes(node => node.type === "li").length, 2);
      assert.match(ui.text(), /Name unavailable/); assert.match(ui.text(), /Read time unavailable/); assert.doesNotMatch(ui.text(), /@|Invalid Date/); assert.match(ui.text(), /historical automatic receipts.*not proof/);
    } finally { ui.stop(); }
    const empty = await mount({ props: { count: 2 } }); try { await empty.open(); assert.match(empty.text(), /No reader records returned.*seen count may have changed/); } finally { empty.stop(); }
  });
  await check("name retry and partial pagination preserve saved rows and retry failed more without duplicated receipts", async () => {
    let attempts = 0;
    const ui = await mount({ props: { count: 51 }, transport: () => {
      attempts += 1;
      if (attempts === 1) return result([{ name: null, read_at: READ }], { namesUnavailable: true });
      if (attempts === 2) return result([{ name: "Alex Reader", read_at: READ }], { hasMore: true, nextOffset: 50 });
      if (attempts === 3) throw Error("PRIVATE_NETWORK_ERROR");
      return result([{ name: "Second Reader", read_at: READ }]);
    } });
    try {
      await ui.open(); assert.match(ui.text(), /names are temporarily unavailable/); await ui.click("Retry names"); assert.match(ui.text(), /Alex Reader/); assert.match(ui.text(), /more records are not shown yet/);
      await ui.click("Load more readers"); assert.match(ui.text(), /list above is partial/); assert.match(ui.text(), /Alex Reader/); assert.doesNotMatch(ui.text(), /PRIVATE_/);
      await ui.click("Retry more readers"); assert.equal(ui.nodes(node => node.type === "li").length, 2); assert.match(ui.text(), /Second Reader/); assert.equal(ui.requests[2].url, `/api/notices/${A}/readers?offset=50`); assert.equal(ui.requests[3].url, ui.requests[2].url);
    } finally { ui.stop(); }
  });
  await check("late responses cannot leak across notice/current actor/token; close cancels and reopen refetches", async () => {
    for (const change of [{ noticeId: B }, { actorId: OTHER }, { token: "rotated-token" }]) {
      let resolve;
      const ui = await mount({ transport: (_, n) => n === 1 ? new Promise(done => { resolve = done; }) : result([{ name: "Current Reader", read_at: READ }]) });
      try {
        ui.trigger().props.onClick(); await ui.settle(); assert.match(ui.text(), /Loading readers/);
        await ui.update(change); assert.equal(ui.panel(), undefined); assert.equal(ui.requests[0].signal.aborted, true);
        resolve(result([{ name: "Prior Private Reader", read_at: READ }])); await ui.settle(); assert.doesNotMatch(ui.text(), /Prior Private Reader/);
        await ui.open(); assert.match(ui.text(), /Current Reader/); assert.doesNotMatch(ui.text(), /Prior Private Reader/);
        assert.equal(ui.requests[1].url, `/api/notices/${change.noticeId || A}/readers?offset=0`); assert.equal(ui.requests[1].headers.Authorization, `Bearer ${change.token || "isolated-token"}`);
        ui.nodes(node => node.props["aria-label"] === "Close notice readers")[0].props.onClick(); ui.flush(); assert.equal(ui.panel(), undefined);
      } finally { ui.stop(); }
    }
  });
  await check("completed reader names disappear on notice/actor/token change and never populate the next scope", async () => {
    for (const change of [{ noticeId: B }, { actorId: OTHER }, { token: "rotated-token" }]) {
      const ui = await mount({ transport: (_, n) => result([{ name: n === 1 ? "Prior Scope Reader" : "Next Scope Reader", read_at: READ }]) });
      try {
        await ui.open(); assert.match(ui.text(), /Prior Scope Reader/);
        await ui.update(change); assert.equal(ui.panel(), undefined); assert.doesNotMatch(ui.text(), /Prior Scope Reader/); assert.equal(ui.requests.length, 1);
        await ui.open(); assert.match(ui.text(), /Next Scope Reader/); assert.doesNotMatch(ui.text(), /Prior Scope Reader/); assert.equal(ui.requests.length, 2);
      } finally { ui.stop(); }
    }
  });
  await check("closing an in-flight GET cancels it; completed readers are never reused on reopen", async () => {
    let resolve;
    const ui = await mount({ transport: (_, n) => n === 1 ? new Promise(done => { resolve = done; }) : result([{ name: "Fresh Reader", read_at: READ }]) });
    try {
      ui.trigger().props.onClick(); await ui.settle(); ui.document.emit("keydown", { key: "Escape", preventDefault() {} }); ui.flush(); assert.equal(ui.requests[0].signal.aborted, true);
      resolve(result([{ name: "Closed Reader", read_at: READ }])); await ui.settle(); assert.doesNotMatch(ui.text(), /Closed Reader/);
      await ui.open(); assert.match(ui.text(), /Fresh Reader/); ui.document.emit("pointerdown", { target: {} }); ui.flush(); assert.equal(ui.panel(), undefined);
      await ui.open(); assert.equal(ui.requests.length, 3); assert(ui.requests.every(request => request.method === "GET"));
    } finally { ui.stop(); }
  });
  await check("real compact/full board preserves admin-only counts, explicit seen, replies and draft approval", async () => {
    for (const compact of [false, true]) for (const isAdmin of [false, true]) {
      const session = { access_token: "isolated-token", user: { id: ME } };
      const ui = await mount({ file: "components/Noticeboard.js", props: { compact }, session, transport: () => Response.json({ userId: ME, isAdmin, notices: [
        { id: A, title: "Published fixture", status: "published", created_by: OTHER, read_count: isAdmin ? 1 : undefined },
        { id: B, title: "Awaiting fixture", status: "submitted", created_by: ME },
      ] }) });
      try {
        const readers = ui.nodes(node => typeof node.type === "function" && node.type.name === "NoticeReaders"); assert.equal(readers.length, isAdmin ? 1 : 0);
        if (isAdmin) { assert.equal(readers[0].props.noticeId, A); assert.equal(readers[0].props.actorId, ME); assert.equal(readers[0].props.token, session.access_token); assert.match(ui.text(), /Approve/); }
        assert.match(ui.text(), /Replies/); assert.match(ui.text(), /Mark as seen/); assert.match(ui.text(), /My notices/);
        await ui.click("New notice"); assert.match(ui.text(), /Submit for approval/); assert.match(ui.text(), /Save draft/);
        assert(ui.requests.every(request => (request.method || "GET") === "GET"));
      } finally { ui.stop(); }
    }
    const source = fs.readFileSync(path.join(root, "components/Noticeboard.js"), "utf8"); assert.match(source, /onClick=\{\(\) => markSeen\(n\.id\)\}/);
    assert.match(source, /session\.user\.id.*session\.access_token/);
  });
  console.log(`Notice readers: ${passed} compiled-handler/component fixture groups passed. No live calls or receipt writes.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
