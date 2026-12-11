import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { coreTrainingDraftKey, readCoreTrainingDraft, resumeCoreTrainingAttempt } from "../lib/coreTrainingDraft.mjs";

// Local-only regression: no credentials, network, browser, database or file writes.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const babel = require("next/dist/compiled/babel/core");
const parser = require("@babel/parser");
const source = (file) => fs.readFileSync(path.join(root, file), "utf8");
const files = [
  "components/AdminSpeciesProfiles.js", "components/AdminLearningLibrary.js", "components/CoreTrainingQuizzes.js",
  "components/LearningModuleDetail.js", "components/LearningAssignmentsPanel.js",
  "components/BioNetWatchlistsPanel.js", "app/api/grade-quiz/route.js",
  "app/api/ld/[nodeId]/route.js", "app/api/learning-assignments/route.js",
  "app/api/learning-assignments/[assignmentId]/route.js", "app/api/jobs/bionet-watch/route.js",
  "lib/coreTrainingDraft.mjs",
];
for (const file of files) parser.parse(source(file), { sourceType: "module", plugins: ["jsx"] });
let groups = 0;
const check = async (name, run) => { await run(); groups += 1; console.log(`PASS ${name}`); };
const quietConsole = { warn() {}, error() {}, log() {} };
function load(file, dependencies = {}, globals = {}) {
  const code = babel.transformSync(source(file), {
    filename: path.join(root, file), babelrc: false, configFile: false,
    presets: [[require("next/dist/compiled/babel/preset-react"), { runtime: "classic" }]],
    plugins: [require("next/dist/compiled/babel/plugin-transform-modules-commonjs")],
  }).code;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module, exports: module.exports, Response, URL, console: quietConsole,
    fetch: () => { throw new Error("Unexpected network access in regression"); },
    require: (name) => { assert.ok(Object.hasOwn(dependencies, name), `Unmocked import ${name}`); return dependencies[name]; },
    ...globals,
  }, { filename: file });
  return module.exports;
}
function database(resolve) {
  const queries = [];
  const admin = { from(table) {
    const query = { table, operation: "read", filters: [] };
    const chain = {};
    for (const name of ["select", "eq", "neq", "is", "contains", "limit", "order", "like"]) chain[name] = (...args) => { query.filters.push([name, ...args]); return chain; };
    for (const name of ["update", "insert", "upsert", "delete"]) chain[name] = (payload) => { query.operation = name; query.payload = payload; return chain; };
    const finish = () => { queries.push(query); return Promise.resolve(resolve(query)); };
    chain.single = finish; chain.maybeSingle = finish;
    chain.then = (yes, no) => finish().then(yes, no);
    return chain;
  } };
  return { admin, queries };
}
function route(file, access, denied = null) {
  const prefix = file.includes("[nodeId]") || file.includes("[assignmentId]") ? "../../../../lib/" : "../../../lib/";
  const learning = load("lib/learningModule.js");
  return load(file, {
    [`${prefix}serverAuth`]: { requireSession: async () => access, serverError: () => Response.json({ error: "Mock server error" }, { status: 500 }) },
    [`${prefix}portalVisibility`]: { requirePortalResource: async (_access, resource) => { assert.ok(resource.includes("learning")); return denied; } },
    [`${prefix}learningModule`]: learning,
    [`${prefix}learningWorkflow`]: load("lib/learningWorkflow.js"),
    [`${prefix}learningFiles`]: load("lib/learningFiles.js"),
    [`${prefix}auditLog`]: load("lib/auditLog.js"),
  });
}
const request = (body) => ({ json: async () => body });
const clean = (value) => JSON.parse(JSON.stringify(value));
function storage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
}
function hooks() {
  const slots = []; let cursor = 0; let pending = []; let tree;
  const React = {
    createElement(type, props, ...children) { return { type, props: { ...(props || {}), children } }; },
    Fragment: "fragment",
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial; return [slots[index], (next) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }]; },
    useRef(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; },
    useCallback: (fn) => fn, useMemo: (fn) => fn(),
    useId() { return `test-${cursor++}`; },
    useEffect(fn, deps) {
      const index = cursor++; const prior = slots[index];
      if (!prior || !deps || deps.some((value, i) => value !== prior.deps?.[i])) {
        pending.push(() => { prior?.cleanup?.(); const cleanup = fn(); slots[index] = { deps, cleanup }; });
      }
    },
  };
  return { React, render(Component, props = {}) { cursor = 0; pending = []; tree = Component(props); for (const effect of pending) effect(); return tree; }, get tree() { return tree; } };
}
function nodes(tree) {
  if (!tree || typeof tree !== "object") return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
const text = (node) => node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(text).join(" ") : text(node.props?.children);
const find = (tree, test) => { const node = nodes(tree).find(test); assert.ok(node, "Expected synthetic rendered control"); return node; };
const icons = new Proxy({}, { get: (_target, name) => name === "__esModule" ? false : () => null });
const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

await check("LR-01 selected species editor opens, marks dirty edits and saves", async () => {
  const h = hooks(); const dirty = []; const mutations = [];
  const profile = { name: "Synthetic flora", common: "Test", listing: "Vulnerable", habitat: "Original", diag: "Record", atts: [] };
  const Component = load("components/AdminSpeciesProfiles.js", {
    react: h.React, "lucide-react": icons,
    "../lib/AuthProvider": { useAuth: () => ({ session: { access_token: "synthetic" } }) },
    "../lib/floraData": { FLORA_PROFILES: [profile] }, "../lib/faunaData": { FAUNA_PROFILES: [] },
    "../lib/surveyFlora": { SURVEY_FLORA: { readme: { Purpose: "Test" } } }, "../lib/surveyFauna": { SURVEY_FAUNA: { readme: {} } },
    "../lib/mergeSpeciesOverrides": { mergeOverrides: (rows) => rows },
    "./SurveyRequirements": () => null, "./BioNetWatchlistsPanel": () => null,
    "../lib/useUnsavedGuard": { __esModule: true, default: (value) => dirty.push(value) },
  }, { React: h.React, window: { confirm: () => true }, fetch: async (_url, options) => {
    if (options.method === "POST") mutations.push(JSON.parse(options.body));
    return Response.json({ overrides: [], submissions: [] });
  } }).default;
  let tree = h.render(Component); await settle();
  find(tree, (n) => n.type === "input" && n.props.placeholder?.startsWith("Search scientific")).props.onChange({ target: { value: "Synthetic" } });
  tree = h.render(Component);
  find(tree, (n) => n.props?.title === "Edit profile").props.onClick();
  tree = h.render(Component); assert.ok(text(tree).includes("Edit species profile")); assert.equal(dirty.at(-1), false);
  find(tree, (n) => n.type === "textarea" && n.props.value === "Original").props.onChange({ target: { value: "Changed" } });
  tree = h.render(Component); assert.equal(dirty.at(-1), true);
  await find(tree, (n) => n.type === "button" && n.props.className === "spe-save").props.onClick();
  tree = h.render(Component); assert.equal(mutations[0].fields.habitat, "Changed"); assert.ok(!text(tree).includes("Edit species profile"));
});

await check("LR-02 auth/resource guards and incomplete legacy submissions never disclose a key", async () => {
  const quiz = { id: "legacy", type: "mc", questions: [{ id: "one", options: ["a", "b"] }, { id: "two", options: ["c", "d", "e"] }] };
  const make = () => database((query) => ({ data: query.table === "resource_folders" ? [{ quizzes: [quiz] }] : { answers: { one: 0, two: 2, obsolete: 9 } }, error: null }));
  for (const status of [401, 403]) {
    const db = make(); const denied = Response.json({ error: "Denied" }, { status });
    const access = status === 401 ? { error: denied } : { admin: db.admin, user: { id: "a" } };
    const response = await route("app/api/grade-quiz/route.js", access, status === 403 ? denied : null).POST(request({ quizId: "legacy", answers: {} }));
    assert.equal(response.status, status); assert.equal(db.queries.length, 0);
  }
  for (const answers of [undefined, {}, { one: 0 }, [], { one: "0", two: 2 }, { one: -1, two: 2 }, { one: 0, two: 3 }, { one: 0, two: 1.5 }, { one: 0, two: 2, unknown: 0 }]) {
    const db = make();
    const response = await route("app/api/grade-quiz/route.js", { admin: db.admin, user: { id: "a" } }).POST(request({ quizId: "legacy", answers }));
    assert.equal(response.status, 400); const body = await response.json();
    assert.ok(!JSON.stringify(body).includes("correctIndex")); assert.ok(!body.results);
    assert.ok(!db.queries.some((query) => query.table === "quiz_answer_keys"));
  }
  const db = make();
  const response = await route("app/api/grade-quiz/route.js", { admin: db.admin, user: { id: "a" } }).POST(request({ quizId: "legacy", answers: { one: 0, two: 1 } }));
  const body = await response.json(); assert.equal(response.status, 200); assert.equal(body.score, 1); assert.equal(body.total, 2); assert.ok(!body.results.some((result) => result.questionId === "obsolete"));
  assert.ok(db.queries[0].filters.some(([name, field]) => name === "contains" && field === "quizzes"));
  const missing = database(() => ({ data: [], error: null }));
  assert.equal((await route("app/api/grade-quiz/route.js", { admin: missing.admin }).POST(request({ quizId: "missing", answers: { one: 0 } }))).status, 404);
  const badKey = database((query) => ({ data: query.table === "resource_folders" ? [{ quizzes: [quiz] }] : { answers: { one: 0 } }, error: null }));
  const badResponse = await route("app/api/grade-quiz/route.js", { admin: badKey.admin }).POST(request({ quizId: "legacy", answers: { one: 0, two: 1 } }));
  assert.equal(badResponse.status, 409); assert.ok(!(await badResponse.json()).results);
});

await check("LR-03 controlled-content edits require unlocked drafts; approval rechecks readiness", async () => {
  const module = load("lib/learningModule.js"); const ready = module.createDefaultModuleContent();
  for (const field of Object.keys(ready)) if (typeof ready[field] === "string") ready[field] = "Synthetic guidance";
  ready.how = ["Prepare", "Record", "Review"]; ready.evidence = ["Record"];
  const base = { id: "node", approval_status: "draft", locked: false, archived_at: null, content_type: "learning_module", module_content: ready, updated_at: "2026-01-01T00:00:00Z" };
  for (const state of [{ approval_status: "approved" }, { approval_status: "pending_review" }, { locked: true }, { locked: null }, { archived_at: "2026-01-02" }]) {
    for (const change of [{ title: "Changed" }, { description: "Changed" }, { module_content: { why: "Changed" } }, { visibility: "admin" }]) {
      const current = { ...base, ...state }; const db = database(() => ({ data: current, error: null }));
      const response = await route("app/api/ld/[nodeId]/route.js", { isAdmin: true, admin: db.admin, user: { id: "a" } }).PATCH(request(change), { params: { nodeId: "node" } });
      assert.equal(response.status, 409); assert.ok(!db.queries.some((query) => query.operation === "update"));
    }
  }
  const db = database((query) => ({ data: query.operation === "read" ? base : { ...base, ...query.payload }, error: null }));
  const response = await route("app/api/ld/[nodeId]/route.js", { isAdmin: true, admin: db.admin, user: { id: "a" } }).PATCH(request({ title: "Draft revision", loadedUpdatedAt: base.updated_at }), { params: { nodeId: "node" } });
  assert.equal(response.status, 200); assert.equal((await response.json()).node.approval_status, "draft");
  const write = db.queries.find((query) => query.operation === "update");
  assert.ok(write.filters.some(([name, field, value]) => name === "eq" && field === "approval_status" && value === "draft"));
  assert.ok(write.filters.some(([name, field]) => name === "eq" && field === "updated_at"));
  const conflict = database((query) => ({ data: query.operation === "read" ? base : null, error: null }));
  assert.equal((await route("app/api/ld/[nodeId]/route.js", { isAdmin: true, admin: conflict.admin }).PATCH(request({ title: "Stale" }), { params: { nodeId: "node" } })).status, 409);
  for (const complete of [false, true]) {
    const current = { ...base, approval_status: "pending_review", module_content: complete ? ready : {} };
    const db = database((query) => ({ data: query.operation === "read" ? current : { ...current, ...query.payload }, error: null }));
    const response = await route("app/api/ld/[nodeId]/route.js", { isAdmin: true, admin: db.admin, user: { id: "a" } }).PATCH(request({ action: "approve", loadedUpdatedAt: current.updated_at }), { params: { nodeId: "node" } });
    assert.equal(response.status, complete ? 200 : 409);
  }
});

await check("LR-04 two-user browser draft isolation and ownerless legacy refusal", async () => {
  const store = storage();
  store.setItem("ec-core-training-draft:quiz", JSON.stringify({ answers: { 1: "D" } }));
  assert.equal(readCoreTrainingDraft(store, "a", "quiz"), null);
  store.setItem(coreTrainingDraftKey("a", "quiz"), JSON.stringify({ ownerId: "a", quizId: "quiz", answers: { 1: "B" }, updatedAt: "2026-01-02T00:00:00Z" }));
  assert.deepEqual(readCoreTrainingDraft(store, "a", "quiz").answers, { 1: "B" });
  assert.equal(readCoreTrainingDraft(store, "b", "quiz"), null);
  store.setItem(coreTrainingDraftKey("b", "quiz"), JSON.stringify({ ownerId: "a", quizId: "quiz", answers: { 1: "D" } }));
  assert.equal(readCoreTrainingDraft(store, "b", "quiz"), null);
  assert.equal(coreTrainingDraftKey("", "quiz"), "");
});

await check("LR-05 newer drafts resume editable; stale drafts do not replace submitted results", async () => {
  const submission = { submittedAt: "2026-01-02T00:00:00Z", answers: { 1: "A" }, score: 1, total: 1 };
  const old = { updatedAt: "2026-01-01T00:00:00Z", answers: { 1: "D" } };
  const newer = { updatedAt: "2026-01-03T00:00:00Z", answers: { 1: "B" } };
  assert.equal(resumeCoreTrainingAttempt(old, null, submission).result, submission);
  const resumed = resumeCoreTrainingAttempt(null, newer, submission);
  assert.equal(resumed.result, null); assert.equal(resumed.previousResult, submission); assert.deepEqual(resumed.answers, { 1: "B" });
  assert.deepEqual(resumeCoreTrainingAttempt({ updatedAt: "2026-01-04T00:00:00Z", answers: {} }, newer, submission).answers, {});
});

await check("LR-04/05 real runner submit–retake–autosave–reopen and account reset", async () => {
  const h = hooks(); const store = storage(); const timers = new Map(); let timerId = 0;
  let ownerId = "a"; let draft = null; let prior = null; const calls = [];
  let holdSave = false; let releaseSave;
  const quiz = { quizId: "quiz", code: "T", title: "Synthetic quiz", careerLevel: "Basics", questionCount: 1, threshold: { passMark: 1 }, questions: [{ number: 1, prompt: "Synthetic question", options: [{ key: "A", text: "First" }, { key: "B", text: "Second" }] }] };
  const Component = load("components/CoreTrainingQuizzes.js", {
    react: h.React, "lucide-react": icons, "../lib/AuthProvider": { useAuth: () => ({ session: { user: { id: ownerId }, access_token: "synthetic" } }) },
    "../lib/coreTrainingDraft.mjs": { coreTrainingDraftKey, readCoreTrainingDraft, resumeCoreTrainingAttempt },
  }, { React: h.React,
    window: { localStorage: store, clearTimeout: (id) => timers.delete(id), setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; }, scrollTo() {} },
    document: { getElementById: () => null },
    fetch: async (url, options) => {
      calls.push(options.method || "GET");
      if (options.method === "PATCH") {
        if (holdSave) { holdSave = false; await new Promise((resolve) => { releaseSave = resolve; }); }
        draft = { answers: JSON.parse(options.body).answers, updatedAt: new Date().toISOString() };
        return Response.json({ autosavedAt: draft.updatedAt });
      }
      if (options.method === "POST") { prior = { answers: JSON.parse(options.body).answers, submittedAt: "2026-01-02T00:00:00Z", score: 1, total: 1, passed: true, passMark: 1 }; draft = null; return Response.json({ ...prior, submission: { submittedAt: prior.submittedAt, summary: "Passed" } }); }
      return Response.json(url.includes("?quizId=") ? { quiz, draft, submission: prior } : { careerLevels: [{ careerLevel: "Basics", quizzes: [quiz] }], latestSubmissions: {} });
    },
  }).default;
  const render = () => h.render(Component);
  let tree = render(); await settle(); tree = render();
  find(tree, (n) => n.type === "button" && n.props.className === "ctq-level-card").props.onClick(); tree = render();
  await find(tree, (n) => n.type === "button" && n.props.className === "ctq-module-card").props.onClick(); tree = render();
  find(tree, (n) => n.type === "input" && n.props.type === "radio").props.onChange(); tree = render();
  // Leave a pending debounce. A deliberate submit must cancel it, not recreate a draft afterward.
  assert.equal(timers.size, 1);
  await find(tree, (n) => n.type === "button" && n.props.className === "ctq-submit").props.onClick();
  assert.equal(timers.size, 0); assert.equal(store.getItem(coreTrainingDraftKey("a", "quiz")), null); tree = render();
  await find(tree, (n) => n.type === "button" && n.props.className === "ctq-retake").props.onClick(); tree = render();
  const radios = nodes(tree).filter((n) => n.type === "input" && n.props.type === "radio");
  assert.ok(radios.every((n) => !n.props.disabled)); radios[1].props.onChange(); tree = render();
  holdSave = true;
  const [pendingId, pendingFn] = [...timers][0]; timers.delete(pendingId);
  const pendingSave = pendingFn(); await settle(); assert.equal(typeof releaseSave, "function");
  nodes(tree).filter((n) => n.type === "input" && n.props.type === "radio")[0].props.onChange(); tree = render();
  const submissionsBefore = calls.filter((method) => method === "POST").length;
  const submitting = find(tree, (n) => n.type === "button" && n.props.className === "ctq-submit").props.onClick();
  await settle(); assert.equal(calls.filter((method) => method === "POST").length, submissionsBefore, "Submission must await the in-flight draft save");
  releaseSave(); await pendingSave;
  assert.equal(readCoreTrainingDraft(store, "a", "quiz").answers["1"], "A", "An older autosave must not remove newer browser answers");
  await submitting; tree = render(); assert.equal(draft, null); assert.equal(timers.size, 0);
  await find(tree, (n) => n.type === "button" && n.props.className === "ctq-retake").props.onClick(); tree = render();
  nodes(tree).filter((n) => n.type === "input" && n.props.type === "radio")[1].props.onChange(); tree = render();
  for (const [id, fn] of timers) { timers.delete(id); await fn(); } await settle();
  assert.equal(draft.answers["1"], "B");
  find(tree, (n) => n.type === "button" && n.props.className === "ctq-back").props.onClick(); tree = render();
  await find(tree, (n) => n.type === "button" && n.props.className === "ctq-module-card").props.onClick(); tree = render();
  assert.ok(nodes(tree).filter((n) => n.type === "input").some((n) => n.props.checked && !n.props.disabled));
  assert.ok(text(tree).includes("Previous attempt:")); assert.ok(!nodes(tree).some((n) => n.props?.className === "ctq-retake"));
  ownerId = "b"; render(); await settle(); tree = render(); assert.ok(!nodes(tree).some((n) => n.props?.className === "ctq-question-list"));
  assert.ok(calls.includes("PATCH") && calls.includes("POST"));
});

await check("LR-06 saved assignment/transition survives returned and thrown notification failures", async () => {
  for (const file of ["app/api/learning-assignments/route.js", "app/api/learning-assignments/[assignmentId]/route.js"]) {
    for (const failure of ["returned", "thrown", null]) {
      const current = { id: "assignment", user_id: "staff", assigned_by: "admin", status: "submitted", locked: false, ld_nodes: { title: "Synthetic" } };
      const db = database((query) => {
        if (query.table === "portal_events") {
          if (failure === "thrown") throw new Error("Synthetic notification failure");
          return { error: failure ? { message: "Synthetic notification failure" } : null };
        }
        if (query.table === "ld_nodes") return { data: { id: "node", title: "Synthetic", node_type: "item", visibility: "staff", approval_status: "approved", locked: false, content_type: "learning_module" }, error: null };
        return { data: { ...current, ...(query.payload || {}) }, error: null };
      });
      const api = route(file, { isAdmin: true, admin: db.admin, user: { id: "admin" } });
      const response = file.includes("[assignmentId]") ? await api.PATCH(request({ action: "assess", note: "Checked evidence" }), { params: { assignmentId: "assignment" } }) : await api.POST(request({ nodeId: "node", userId: "staff" }));
      const body = await response.json(); assert.equal(response.status, file.includes("[assignmentId]") ? 200 : 201); assert.ok(body.assignment);
      assert.equal(body.notificationSent, !failure); assert.equal(Boolean(body.notificationWarning), Boolean(failure));
      assert.ok(db.queries.some((query) => ["update", "insert"].includes(query.operation)));
    }
  }
  assert.ok(!source("components/LearningAssignmentsPanel.js").includes("Learning assigned and notification sent"));
  assert.match(source("components/LearningAssignmentsPanel.js"), /data\.notificationWarning/);
});

await check("LR-07 canonical BioNet notice destination and real assessment payload/refresh", async () => {
  assert.match(source("app/api/jobs/bionet-watch/route.js"), /href: "\/\?portal=admin&workspace=speciesprofiles"/);
  assert.ok(!source("app/api/jobs/bionet-watch/route.js").includes("area=species"));
  assert.match(source("components/OnboardingWorkbook.js"), /mode === "speciesprofiles"/);
  const h = hooks(); let reviewed = false; const calls = [];
  const Component = load("components/BioNetWatchlistsPanel.js", { react: h.React, "lucide-react": icons, "../lib/AuthProvider": { useAuth: () => ({ session: { access_token: "synthetic" } }) } }, { React: h.React, fetch: async (_url, options) => {
    calls.push({ method: options.method, body: options.body ? JSON.parse(options.body) : null });
    if (options.method === "PATCH") reviewed = true;
    return Response.json({ watchlists: [], events: reviewed ? [] : [{ id: "event", assessment_status: "detected", detected_at: "2026-01-01", change_summary: "Synthetic source change" }] });
  } }).default;
  let tree = h.render(Component); await settle(); tree = h.render(Component);
  find(tree, (n) => n.type === "textarea").props.onChange({ target: { value: "Operational effect checked" } });
  find(tree, (n) => n.type === "select").props.onChange({ target: { value: "actioned" } }); tree = h.render(Component);
  await find(tree, (n) => n.type === "button" && text(n) === "Record assessment").props.onClick(); tree = h.render(Component);
  assert.deepEqual(calls.find((call) => call.method === "PATCH").body, { eventId: "event", status: "actioned", note: "Operational effect checked" });
  assert.equal(calls.at(-1).method, "GET"); assert.ok(text(tree).includes("No BioNet profile changes are awaiting assessment"));
});

await check("LR-03 editor immutability and LR-08 label/status/focus source safeguards", async () => {
  const detail = source("components/LearningModuleDetail.js");
  assert.match(detail, /const editable = admin && module\?\.approval_status === "draft" && module\?\.locked === false/);
  assert.match(detail, /readOnly=\{!editable\}/); assert.match(detail, /\{editable \? <footer/);
  assert.match(detail, /htmlFor=\{id\}/); assert.match(detail, /aria-describedby/);
  for (const file of ["components/LearningModuleDetail.js", "components/LearningAssignmentsPanel.js", "components/CoreTrainingQuizzes.js"]) {
    assert.ok(source(file).includes('role="alert"')); assert.ok(source(file).includes('role="status"'));
  }
  const panel = source("components/LearningAssignmentsPanel.js");
  for (const label of ["Learning module<select", "Staff member<select", "Evidence for review<textarea", "Reviewer feedback<textarea"]) assert.ok(panel.includes(label));
  assert.match(source("components/CoreTrainingQuizzes.js"), /querySelector\('input\[type="radio"\]'\)\?\.focus\(\)/);
});

await check("LR-03/08 rendered editor permits unlocked drafts only and associates visible labels", async () => {
  for (const state of [{ approval_status: "draft", locked: false }, { approval_status: "draft", locked: true }, { approval_status: "pending_review", locked: false }, { approval_status: "approved", locked: false }]) {
    const h = hooks(); const learning = load("lib/learningModule.js");
    const Component = load("components/LearningModuleDetail.js", {
      react: h.React, "lucide-react": icons, "../lib/learningModule": learning,
      "../lib/AuthProvider": { useAuth: () => ({ session: { access_token: "synthetic" } }) },
    }, { React: h.React, fetch: async () => Response.json({ node: { id: "node", title: "Controlled", description: "Existing purpose", ...state, module_content: { how: ["First", "Second", "Third"] } } }) }).default;
    const props = { node: { id: "node" } };
    h.render(Component, props); await settle(); let tree = h.render(Component, props);
    const editable = state.approval_status === "draft" && !state.locked;
    assert.equal(nodes(tree).some((n) => n.type === "input" && n.props["aria-label"] === "Module title"), editable);
    assert.equal(nodes(tree).some((n) => n.type === "button" && text(n).includes("Save module draft")), editable);
    if (!editable) assert.ok(text(tree).includes("This controlled version is read-only"));
    if (editable) {
      const fields = nodes(tree).filter((n) => typeof n.type === "function" && ["ListField", "TextField"].includes(n.type.name));
      assert.ok(fields.length > 0);
      for (const field of fields) {
        const fieldTree = h.render(field.type, field.props);
        const controls = nodes(fieldTree).filter((n) => ["input", "textarea"].includes(n.type));
        if (!controls.length && field.type.name === "ListField") {
          assert.ok(nodes(fieldTree).some((n) => n.type === "button" && text(n) === "Add item"));
          continue;
        }
        assert.ok(controls.length > 0);
        for (const control of controls) {
          assert.ok(control.props.id && control.props["aria-describedby"]);
          assert.ok(nodes(fieldTree).some((n) => n.type === "label" && n.props.htmlFor === control.props.id));
        }
      }
    }
  }
});
console.log(`Learning audit fixes passed: ${groups} isolated regression groups; ${files.length} JavaScript files parsed.`);
