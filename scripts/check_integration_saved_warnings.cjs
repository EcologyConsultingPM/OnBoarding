#!/usr/bin/env node
"use strict";
// CV-03 UI regression: full shipped components and local helpers compile with
// Next Babel. The real React dispatcher drives hooks/effects and actual JSX
// handlers. Only auth, fetch, browser events/timers and CSS runtime assets are
// isolated. No component/domain helper/handler replacement, server or live calls.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Module } = require("node:module");
const React = require("react");
const babel = require("next/dist/compiled/babel/core");
const root = path.resolve(__dirname, "..");
const compiled = new Map();
const settle = () => new Promise(resolve => setImmediate(resolve));
const P = "00000000-0000-4000-8000-000000000001";
const ME = "00000000-0000-4000-8000-000000000002";
const warning = "The action was saved, but its audit record could not be saved. Ask an administrator to review the missing evidence; do not repeat the saved action.";
const privateTransport = "PRIVATE_PROVIDER_HOST_SQL_TOKEN";
let groups = 0;
const pass = name => console.log(`PASS ${++groups}: ${name}`);
function compile(file) {
  if (!compiled.has(file)) compiled.set(file, babel.transformSync(fs.readFileSync(path.join(root, file), "utf8"), {
    filename: path.join(root, file), babelrc: false, configFile: false,
    presets: [["next/babel", { "preset-env": { modules: "commonjs" } }]],
  }).code);
  return compiled.get(file);
}
function loader(session) {
  const cache = new Map();
  function load(file) {
    if (file === "lib/AuthProvider.js") return { useAuth: () => ({ session }) };
    if (file.endsWith(".css")) return {}; // Framework asset, not a replaced component.
    if (cache.has(file)) return cache.get(file);
    const filename = path.join(root, file), mod = new Module(filename, module);
    mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
    const original = mod.require.bind(mod);
    mod.require = spec => {
      if (spec.startsWith("@babel/runtime/")) return original(`next/dist/compiled/${spec}`);
      if (!spec.startsWith(".")) return original(spec);
      const relative = path.relative(root, path.resolve(path.dirname(filename), spec));
      const target = [relative, `${relative}.js`, `${relative}.mjs`, `${relative}.json`].find(candidate => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile());
      assert.ok(target && !target.startsWith(".."), `Local module stays in project: ${spec}`);
      if (target.endsWith(".json")) return original(path.join(root, target));
      return load(target);
    };
    cache.set(file, mod.exports); mod._compile(compile(file), filename); cache.set(file, mod.exports);
    return mod.exports;
  }
  return load;
}
function find(tree, predicate, found = []) {
  if (Array.isArray(tree)) tree.forEach(node => find(node, predicate, found));
  else if (React.isValidElement(tree)) { if (predicate(tree)) found.push(tree); find(tree.props.children, predicate, found); }
  return found;
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(" ");
  if (React.isValidElement(tree)) return tree.type === "style" ? "" : text(tree.props.children);
  return typeof tree === "string" || typeof tree === "number" ? String(tree) : "";
}
function hub() {
  const listeners = new Map();
  return { listeners, addEventListener(key, fn) { if (!listeners.has(key)) listeners.set(key, new Set()); listeners.get(key).add(fn); }, removeEventListener(key, fn) { listeners.get(key)?.delete(fn); } };
}
async function mount(file, { read, mutate, props = {} }) {
  const originals = Object.fromEntries(["window", "document", "fetch", "setTimeout", "clearTimeout"].map(key => [key, global[key]]));
  const timers = new Map(), window = hub(), document = { ...hub(), hidden: false };
  let serial = 0, cursor = 0, dirty = true, pending = [], tree, readFails = false;
  const requests = [], slots = [];
  const schedule = (fn, ms, interval = false) => { timers.set(++serial, { fn, ms, interval }); return serial; };
  Object.assign(window, { setTimeout: (fn, ms) => schedule(fn, ms), clearTimeout: id => timers.delete(id), setInterval: (fn, ms) => schedule(fn, ms, true), clearInterval: id => timers.delete(id), confirm: () => true, prompt: () => "Human-authored unlock reason" });
  global.window = window; global.document = document; global.setTimeout = window.setTimeout; global.clearTimeout = window.clearTimeout;
  global.fetch = async (url, init = {}) => {
    assert.ok(typeof url === "string" && url.startsWith("/api/"), "External transport forbidden");
    const record = { url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null }; requests.push(record);
    if (record.method === "GET") { if (readFails) throw Error("Fixture refresh unavailable"); return Response.json(read(url)); }
    const result = mutate(record); return Response.json(result.body, { status: result.status || 200 });
  };
  const changed = (old, deps) => !old || !deps || deps.some((value, index) => !Object.is(value, old[index]));
  const hooks = {
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === "function" ? initial() : initial }; return [slots[i].value, next => { const value = typeof next === "function" ? next(slots[i].value) : next; if (!Object.is(value, slots[i].value)) { slots[i].value = value; dirty = true; } }]; },
    useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: { current: initial } }; return slots[i].value; },
    useId() { const i = cursor++; return `offline-${i}`; },
    useMemo(fn, deps) { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { value: fn(), deps }; return slots[i].value; },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || changed(old.deps, deps)) pending.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  let Component;
  function flush() {
    let rounds = 0;
    do {
      dirty = false; cursor = 0; pending = [];
      const dispatcher = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher, previous = dispatcher.current;
      dispatcher.current = hooks;
      try { tree = Component(props); } finally { dispatcher.current = previous; }
      const effects = pending; pending = []; effects.forEach(fn => fn());
      assert.ok(++rounds < 30, "Bounded effect/render loop");
    } while (dirty);
    return tree;
  }
  const ui = {
    requests, flush, get tree() { return tree; }, text: () => text(tree), nodes: predicate => find(tree, predicate),
    button(label) { const node = find(tree, node => node.type === "button" && text(node).replace(/\s+/g, " ").trim() === label)[0]; assert.ok(node, `Missing button ${label}: ${text(tree)}`); return node; },
    async click(label) { const result = ui.button(label).props.onClick(); flush(); await result; await ui.settle(); },
    change(predicate, value) { const node = find(tree, predicate)[0]; assert.ok(node, "Input rendered"); node.props.onChange({ target: { value } }); flush(); },
    async settle() { for (let i = 0; i < 3; i++) { await settle(); flush(); } },
    expire() { for (const [id, timer] of [...timers]) if (!timer.interval) { timers.delete(id); timer.fn(); } flush(); },
    readFails(value) { readFails = value; },
    mutations: () => requests.filter(record => record.method !== "GET"),
    status() { return find(tree, node => node.props.role === "status").map(text).join(" "); },
    stop() { slots.forEach(slot => slot?.cleanup?.()); assert.ok([...window.listeners.values(), ...document.listeners.values()].every(set => set.size === 0), "Subscriptions cleaned up"); assert.ok([...timers.values()].every(timer => !timer.interval), "Polling cleaned up"); Object.entries(originals).forEach(([key, value]) => { if (value === undefined) delete global[key]; else global[key] = value; }); },
  };
  try { Component = loader({ access_token: "offline-token", user: { id: ME, email: "fixture@example.invalid" } })(file).default; flush(); await ui.settle(); return ui; }
  catch (error) { ui.stop(); throw error; }
}
const input = placeholder => node => node.type === "input" && node.props.placeholder === placeholder;
const select = node => node.type === "select";
const textarea = node => node.type === "textarea";
function saved(ui, notice, count = 1) {
  assert.match(ui.status(), new RegExp(notice.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(ui.status(), /audit record could not be saved/);
  ui.expire(); assert.match(ui.status(), /audit record could not be saved/, "Warning survives clean-success expiry");
  assert.equal(ui.mutations().length, count, "No committed mutation replayed");
  assert.doesNotMatch(ui.text(), new RegExp(privateTransport));
}
const category = { id: "category", label: "Saved category", active: true, locked: false };
const deliverable = { id: "deliverable", title: "Saved scope", status: "active", locked: false };
const bridge = { id: "bridge", status: "pending_review", projects: { name: "Saved draft" } };
const quoteRead = (url, rows = {}) => url === "/api/quote-deliverable-categories" ? { categories: [rows.category || category] } : url.endsWith("/deliverables") ? { deliverables: [rows.deliverable || deliverable] } : { draftProject: rows.bridge === null ? null : rows.bridge || bridge };
const quoteProps = { quotes: [{ id: P, client: "Fixture client", project: "Fixture quote", status: "successful" }] };
async function chooseQuote(ui) { ui.change(select, P); await ui.settle(); }
async function main() {
  for (const file of ["components/ecado/EcadoConsole.js", "components/QuoteGovernanceWorkspace.js", "components/PsychosocialSupportCard.js", "components/AdminRestrictedWorkflows.js", "components/AdminLearningLibrary.js", "components/StaffCapacityPlanner.js"]) compile(file);
  pass("all six full owned component modules compile with Next Babel");

  for (const failed of [false, true]) {
    const row = { id: "escalation", title: "Fixture escalation", rating: "high", opened_at: "2026-12-11" };
    const ui = await mount("components/ecado/EcadoConsole.js", { props: { initialEscalations: [row] }, read: () => ({ escalations: [] }), mutate: () => failed ? { status: 409, body: { error: "Genuine closure conflict" } } : { body: { closed: true, warning } } });
    try {
      await ui.click("Close escalation"); ui.change(textarea, "Verified human closure evidence"); await ui.click("Close with reason");
      if (failed) { assert.equal(ui.nodes(textarea)[0].props.value, "Verified human closure evidence"); assert.match(ui.text(), /Genuine closure conflict/); assert.equal(ui.status(), ""); }
      else { saved(ui, "Escalation closed."); assert.equal(ui.nodes(node => node.props.role === "dialog").length, 0); assert.equal(ui.nodes(node => node.type === "button" && text(node) === "Close escalation").length, 0); }
      assert.equal(ui.mutations().length, 1);
    } finally { ui.stop(); }
  }
  pass("Ecado confirmed closure removes closed item/modal and retains warning; failed closure retains reason and item");

  for (const kind of ["category", "deliverable"]) {
    let sends = 0;
    const ui = await mount("components/QuoteGovernanceWorkspace.js", { props: quoteProps, read: quoteRead, mutate: () => ({ body: ++sends === 1 ? {} : { warning } }) });
    try {
      if (kind === "deliverable") await chooseQuote(ui);
      const field = kind === "category" ? "Category name" : "Deliverable title", button = kind === "category" ? "Add category" : "Add deliverable";
      ui.change(input(field), "Clean saved item"); await ui.click(button); // Leaves the normal clean-success timer pending.
      ui.change(input(field), "Warned saved item"); ui.readFails(true); await ui.click(button);
      saved(ui, kind === "category" ? "Deliverable category added." : "Quote deliverable added.", 2);
      assert.equal(ui.nodes(input(field))[0].props.value, ""); assert.match(ui.text(), /Fixture refresh unavailable/);
      ui.readFails(false); await chooseQuote(ui); saved(ui, kind === "category" ? "Deliverable category added." : "Quote deliverable added.", 2);
    } finally { ui.stop(); }
  }
  pass("category/deliverable create capture responses: previous clean timer and failed/successful refresh cannot erase saved warning");

  for (const kind of ["category", "deliverable"]) for (const action of ["lock", "unlock", "archive", "restore"]) {
    const rows = kind === "category" ? { category: { ...category, locked: action === "unlock", active: action !== "restore" } } : { deliverable: { ...deliverable, locked: action === "unlock", status: action === "restore" ? "archived" : "active" } };
    const ui = await mount("components/QuoteGovernanceWorkspace.js", { props: quoteProps, read: url => quoteRead(url, rows), mutate: () => ({ body: { warning } }) });
    try {
      if (kind === "deliverable") await chooseQuote(ui);
      const title = action === "unlock" ? "Unlock with a reason" : `${action[0].toUpperCase()}${action.slice(1)} ${kind}`;
      const button = ui.nodes(node => node.type === "button" && node.props.title === title)[kind === "deliverable" && action === "unlock" && rows.category?.locked ? 1 : 0];
      assert.ok(button, title); await button.props.onClick(); await ui.settle();
      saved(ui, `${kind === "category" ? "Category" : "Deliverable"} ${{ lock: "locked", unlock: "unlocked", archive: "archived", restore: "restored" }[action]}.`);
      assert.equal(ui.mutations()[0].body.action, action);
      if (action === "unlock") assert.equal(ui.mutations()[0].body.reason, "Human-authored unlock reason");
    } finally { ui.stop(); }
  }
  pass("all category/deliverable lock/unlock/archive/restore actual JSX actions show appropriate saved warnings with original reason payloads");

  for (const action of ["create", "approve", "reject", "activate"]) {
    const rows = { bridge: action === "create" ? null : { ...bridge, status: action === "activate" ? "approved" : "pending_review" } };
    const ui = await mount("components/QuoteGovernanceWorkspace.js", { props: { ...quoteProps, onQuoteChanged: () => { throw Error(privateTransport); } }, read: url => quoteRead(url, rows), mutate: () => ({ body: { draftProject: { ...bridge, status: action === "create" ? "pending_review" : action === "approve" ? "approved" : action === "reject" ? "rejected" : "active" }, warning } }) });
    try {
      await chooseQuote(ui); ui.change(textarea, "Human-authored decision");
      await ui.click({ create: "Create draft project", approve: "Approve", reject: "Reject", activate: "Activate project" }[action]);
      saved(ui, action === "create" ? "Draft project created for review." : `Draft project ${{ approve: "approved", reject: "rejected", activate: "activated" }[action]}.`);
      assert.equal(ui.nodes(textarea)[0].props.value, ""); assert.match(ui.text(), /action was saved, but the quote view could not be refreshed/);
      assert.equal(ui.mutations()[0].body.note, "Human-authored decision");
    } finally { ui.stop(); }
  }
  pass("all draft bridge actions keep saved response and clear confirmed note despite thrown post-save quote callback; no private error/replay");

  for (const kind of ["category", "deliverable", "bridge"]) {
    const ui = await mount("components/QuoteGovernanceWorkspace.js", { props: quoteProps, read: quoteRead, mutate: () => ({ status: 409, body: { error: "Genuine governance conflict" } }) });
    try {
      if (kind !== "category") await chooseQuote(ui);
      const field = kind === "bridge" ? textarea : input(kind === "category" ? "Category name" : "Deliverable title");
      ui.change(field, "Human-authored unsaved input");
      await ui.click(kind === "bridge" ? "Approve" : kind === "category" ? "Add category" : "Add deliverable");
      assert.equal(ui.nodes(field)[0].props.value, "Human-authored unsaved input");
      assert.match(ui.text(), /Genuine governance conflict/); assert.equal(ui.status(), ""); assert.equal(ui.mutations().length, 1);
    } finally { ui.stop(); }
  }
  pass("rejected category/deliverable/bridge mutations keep author input and never display saved feedback");

  for (const failed of [false, true]) {
    const ui = await mount("components/PsychosocialSupportCard.js", { read: () => ({ cases: [] }), mutate: () => failed ? { status: 400, body: { error: "Genuine submission rejected" } } : { body: { case: { id: "case" }, warning } } });
    try {
      ui.change(textarea, "Private human-authored support summary"); ui.change(node => node.type === "input", "Phone contact");
      if (!failed) ui.readFails(true); await ui.click("Submit confidential request");
      if (failed) { assert.equal(ui.nodes(textarea)[0].props.value, "Private human-authored support summary"); assert.equal(ui.nodes(node => node.type === "input")[0].props.value, "Phone contact"); assert.equal(ui.status(), ""); }
      else { saved(ui, "Confidential support request submitted."); assert.equal(ui.nodes(textarea)[0].props.value, ""); assert.equal(ui.nodes(node => node.type === "input")[0].props.value, ""); assert.match(ui.text(), /Fixture refresh unavailable/); }
      assert.equal(ui.mutations().length, 1);
    } finally { ui.stop(); }
  }
  pass("confidential support warning remains after failed reload; only confirmed submitted fields clear, rejected inputs remain");

  const margin = { id: "margin", project_id: P, status: "draft", locked: false };
  const support = { id: "case", urgency: "standard", confidential_summary: "Fixture private summary", status: "triaged", locked: false, retention_review_at: "2027-12-11" };
  for (const action of ["save", "review", "approve", "unlock", "triage", "action", "close", "case-unlock"]) {
    const psychosocial = ["triage", "action", "close", "case-unlock"].includes(action);
    const ui = await mount("components/AdminRestrictedWorkflows.js", { read: () => ({ margins: [{ ...margin, locked: action === "unlock" }], projects: [{ id: P, name: "Fixture project" }], cases: [{ ...support, status: action === "triage" ? "submitted" : "triaged", locked: action === "case-unlock" }] }), mutate: () => ({ body: { warning } }) });
    try {
      if (psychosocial) await ui.click("Psychosocial cases");
      if (action === "save") { ui.change(select, P); ui.change(input("Approved revenue"), "100"); }
      const label = { save: "Save draft", review: "Review", approve: "Approve & lock", unlock: "Unlock", triage: "Triage", action: "Action", close: "Close & lock", "case-unlock": "Unlock" }[action];
      ui.readFails(true); await ui.click(label);
      saved(ui, { save: "Margin draft saved.", review: "Margin reviewed.", approve: "Margin approved and locked.", unlock: "Margin unlocked.", triage: "Confidential case triaged.", action: "Confidential case action recorded.", close: "Confidential case closed and locked.", "case-unlock": "Confidential case unlocked." }[action]);
      if (action === "save") assert.equal(ui.nodes(input("Approved revenue"))[0].props.value, "");
      ui.readFails(false); await ui.click("Refresh"); saved(ui, psychosocial ? "Confidential case" : "Margin");
    } finally { ui.stop(); }
  }
  pass("restricted margin save/review/approve/unlock and case triage/action/close/unlock preserve action-specific warning over failed/successful refresh");

  for (const failed of [false, true]) {
    const ui = await mount("components/AdminRestrictedWorkflows.js", { read: () => ({ margins: [], projects: [{ id: P, name: "Fixture project" }] }), mutate: () => ({ status: failed ? 409 : 201, body: failed ? { error: "Genuine margin conflict" } : { warning } }) });
    try { ui.change(select, P); ui.change(input("Source / reconciliation note"), "Human margin reconciliation"); await ui.click("Save draft"); assert.equal(ui.nodes(input("Source / reconciliation note"))[0].props.value, failed ? "Human margin reconciliation" : ""); if (failed) assert.equal(ui.status(), ""); assert.equal(ui.mutations().length, 1); } finally { ui.stop(); }
  }
  pass("rejected restricted margin save retains author input and never claims saved warning");

  for (const failed of [false, true]) {
    let deleted = false;
    const node = { id: "node", title: "Unused draft", node_type: "folder", approval_status: "draft", locked: false, childCount: 0, updated_at: "2026-12-11", visibility: "staff" };
    const ui = await mount("components/AdminLearningLibrary.js", { read: () => ({ nodes: deleted ? [] : [node], trail: [] }), mutate: record => { if (record.method === "PATCH") return { body: { node } }; if (failed) return { status: 409, body: { error: "Genuine referenced draft conflict" } }; deleted = true; return { body: { deleted: true, warning } }; } });
    try {
      const rename = ui.nodes(node => node.type === "button" && node.props.title === "Rename")[0]; await rename.props.onClick(); await ui.settle(); // Prior clean notification timer.
      const remove = ui.nodes(node => node.type === "button" && node.props.title === "Delete unused draft")[0];
      if (!failed) ui.readFails(true); await remove.props.onClick(); await ui.settle();
      if (failed) { assert.equal(ui.status(), ""); assert.equal(ui.nodes(node => node.type === "button" && node.props.title === "Delete unused draft").length, 1); }
      else { saved(ui, "Learning item deleted.", 2); assert.match(ui.text(), /Fixture refresh unavailable/); ui.readFails(false); await ui.click("Library"); saved(ui, "Learning item deleted.", 2); }
      assert.equal(ui.mutations().filter(record => record.method === "DELETE").length, 1);
    } finally { ui.stop(); }
  }
  pass("unused learning delete warning survives prior clean timer and refresh failure; rejected deletion keeps draft and issues one DELETE");

  for (const failed of [false, true]) for (const isLeave of [false, true]) {
    const ui = await mount("components/StaffCapacityPlanner.js", { read: url => { const startDate = new URL(url, "https://fixture.invalid").searchParams.get("start"); return { ready: true, canEdit: true, people: [{ id: ME, name: "Fixture staff", email: "fixture@example.invalid", weeklyCapacityHours: 38, availableHours: 38, allocatedHours: 0, status: "available" }], calendarEvents: [{ id: "activity-fixture", type: "activity", title: "Existing project activity", projectId: P, staffUserId: ME, startDate, endDate: startDate }] }; }, mutate: () => failed ? { status: 409, body: { error: "Genuine calendar conflict" } } : { status: 201, body: { warning, event_warning: privateTransport, notificationWarning: "Saved receipt email was not sent." } } });
    try {
      await ui.click("Add calendar item");
      if (isLeave) { ui.nodes(node => node.type === "input" && node.props.type === "radio")[1].props.onChange(); ui.flush(); }
      const staff = ui.nodes(node => node.type === "select" && find(node, child => child.type === "option" && child.props.value === ME).length)[0]; staff.props.onChange({ target: { value: ME } }); ui.flush();
      if (!isLeave) ui.change(input("e.g. Review biodiversity policy update"), "Human-authored manual task");
      await ui.click(isLeave ? "Add approved leave & notify" : "Assign & notify");
      if (failed) { assert.ok(ui.nodes(node => node.type === "select" && node.props.value === ME).length); assert.match(ui.text(), /Genuine calendar conflict/); assert.equal(ui.status().includes("audit record could not be saved"), false); }
      else {
        saved(ui, isLeave ? "Approved leave entry created." : "Manual assignment created."); assert.match(ui.status(), /portal notification could not be confirmed/); assert.match(ui.status(), /Saved receipt email was not sent/);
        assert.equal(ui.nodes(node => node.type === "select" && node.props.value === ME).length, 0);
        ui.readFails(true); await ui.click("Refresh"); saved(ui, isLeave ? "Approved leave entry created." : "Manual assignment created.");
        ui.readFails(false); await ui.click("Refresh"); saved(ui, isLeave ? "Approved leave entry created." : "Manual assignment created.");
      }
      assert.equal(ui.mutations().length, 1); assert.equal(ui.mutations()[0].url, isLeave ? "/api/admin/staff-capacity" : "/api/remote-tasks");
      if (isLeave) assert.equal(ui.mutations()[0].body.action, "create_approved_leave");
    } finally { ui.stop(); }
  }
  pass("planner approved leave/manual assignment show audit plus safe event/receipt warning through refresh; rejected editor retained and no mutation replay");
  console.log(`CV-03 saved-warning UI integration PASS: ${groups} groups; ${compiled.size} complete modules compiled, six actual components exercised; no live transport, browser, API edits or build.`);
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
