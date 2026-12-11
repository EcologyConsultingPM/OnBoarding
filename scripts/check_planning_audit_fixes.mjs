import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

// Offline only: no application server, browser, credentials, database or network.
const require = createRequire(import.meta.url);
const parser = require("@babel/parser");
const babel = require("@babel/core");
const preset = require("next/dist/compiled/babel/bundle").presetReact().default;
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
const paths = ["app/api/project-tracker-entries/route.js", "app/api/staff-timesheet-drafts/route.js", "app/api/staff-timesheet-drafts/process/route.js", "app/api/admin/staff-capacity/route.js", "components/StaffProjectTracker.js", "components/StaffDailyTimesheet.js", "components/StaffPortalTaskCalendar.js", "components/StaffTimesheetsWorkspace.js", "components/StaffCapacityPlanner.js", "components/StaffTrackerCustomField.js", "lib/projectTrackerCustomFields.js"];
const source = Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await read(path)])));
for (const [path, code] of Object.entries(source)) parser.parse(code, { sourceType: "module", plugins: ["jsx"] });
const tracker = source[paths[4]], daily = source[paths[5]], calendar = source[paths[6]], workspace = source[paths[7]];
const stripModule = (code) => code.replace(/^import[^\n]*\n/gm, "").replace(/^export default /gm, "").replace(/^export /gm, "");
const evaluate = (code, values, result) => {
  const context = vm.createContext({ Response, Request, URL, Date, console, ...values });
  vm.runInContext(`${code}\nthis.result = ${result};`, context);
  return { context, result: context.result };
};
const extract = (code, start, end) => {
  assert(code.includes(start), `Missing shipped block: ${start}`);
  assert(!end || code.includes(end), `Missing shipped block ending: ${end}`);
  return code.slice(code.indexOf(start), end ? code.indexOf(end, code.indexOf(start)) : undefined);
};
const declaration = (code, name) => {
  const tree = parser.parse(code, { sourceType: "module", plugins: ["jsx"] });
  let found;
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "VariableDeclarator" && node.id.name === name) found = code.slice(node.init.start, node.init.end);
    for (const [key, value] of Object.entries(node)) if (key !== "loc") {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") visit(value);
    }
  };
  visit(tree);
  assert(found, `Missing shipped declaration: ${name}`);
  return found;
};
const jsx = (code) => babel.transformSync(code, { babelrc: false, configFile: false, presets: [[preset, { runtime: "classic" }]] }).code;
const helpers = evaluate(stripModule(source[paths[10]]), {}, "({ trackerCustomColumns, requiredTrackerCustomFieldErrors })").result;
const custom = evaluate(jsx(stripModule(source[paths[9]])), { React }, "StaffTrackerCustomField").result;
const helperModule = async (path) => import(`data:text/javascript;base64,${Buffer.from(await read(path)).toString("base64")}`);
const scheduling = await helperModule("lib/staffCalendarScheduling.js");
const hours = await helperModule("lib/workActivityHours.js");
const { STANDARD_WORK_CATEGORIES } = await helperModule("lib/projectWorkCategories.js");
let groups = 0;
const check = async (label, run) => { await run(); groups += 1; console.log(`PASS ${label}`); };
const uuid = (n) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
const staffId = uuid(1), projectId = uuid(2), sourceId = uuid(3), allocationId = uuid(4), draftId = uuid(5);
const columns = [{ key: "survey_count", label: "Survey count", type: "number", required: true }, { key: "method", label: "Method", type: "select", options: ["Desk", "Field"], required: false }];
const project = { id: projectId, name: "Test project", isAssigned: true, template: { locked: true, column_definitions: columns, customColumns: columns }, sources: [{ id: sourceId, allocations: [{ id: allocationId, allocation_name: "Reporting", allocation_code: "reporting" }] }] };
let writes = [], drafts = [];
const memoryAdmin = { from(table) {
  let payload, mode = "read", matchId;
  const q = {
    select() { return q; }, eq(key, value) { if (key === "id") matchId = value; return q; }, order() { return q; },
    insert(data) { mode = "insert"; payload = data; return q; }, update(data) { mode = "update"; payload = data; return q; },
    maybeSingle: async () => ({ data: table === "staff_timesheet_drafts" ? drafts.find((row) => row.id === matchId) : null, error: null }),
    single: async () => {
      writes.push({ table, mode, data: plain(payload) });
      const row = { id: table === "staff_timesheet_drafts" ? draftId : uuid(6), ...(drafts.find((item) => item.id === matchId) || {}), ...payload };
      if (table === "staff_timesheet_drafts") { if (mode === "insert") drafts.push(row); else Object.assign(drafts.find((item) => item.id === matchId), payload); }
      return { data: row, error: null };
    },
    then(resolve, reject) {
      if (mode === "update") { writes.push({ table, mode, data: plain(payload) }); Object.assign(drafts.find((item) => item.id === matchId), payload); }
      return Promise.resolve({ data: table === "staff_timesheet_drafts" && mode === "read" ? drafts.filter((row) => !row.processed) : null, error: null }).then(resolve, reject);
    },
  };
  return q;
} };
const access = { user: { id: staffId }, admin: memoryAdmin, isAdmin: false };
const apiValues = {
  STANDARD_WORK_CATEGORIES,
  STATUSES: new Set(["not_commenced", "active", "need_info", "paused_other", "qa_review", "completed"]),
  validId: (value) => /^[0-9a-f-]{36}$/i.test(value || ""), text: (value, max = 5000) => typeof value === "string" ? value.trim().slice(0, max) : "",
  hours: (value) => Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 24 ? Number(value) : null,
  validBudgetDate: (value) => /^\d{4}-\d{2}-\d{2}$/.test(value), budgetEntryPeriodError: () => "",
  eligibleProjects: async () => ({ available: true, projects: [project] }), refreshTrackerAllocation: async () => {}, trackerResponseCustomData: (data) => data,
  requireSession: async () => access, requirePortalResource: async () => null, serverError: (error) => { throw error; },
  jsonError: (error, status = 400) => Response.json({ error }, { status }),
};
const create = evaluate(stripModule(extract(source[paths[0]], "export async function createTrackerEntry(", "export async function POST(request)")), apiValues, "createTrackerEntry").result;
const input = { projectId, sourceId, allocationId, workDate: "2026-12-10", activityCategory: "Reporting", activityInformation: "Work completed", hours: 2, status: "active", customData: { survey_count: 0 } };

await check("PT-02: staff API projects normalise customColumns without changing locked definitions", async () => {
  const tables = { project_allocations: [], projects: [{ id: projectId, name: project.name }], project_tracker_settings: [{ project_id: projectId, tracker_visible: true }], project_tracker_templates: [{ project_id: projectId, locked: true, column_definitions: columns }], project_budget_sources: [{ id: sourceId, project_id: projectId, approval_status: "approved" }], project_budget_allocations: [{ id: allocationId, project_id: projectId, budget_source_id: sourceId, status: "active", staff_visible: true }] };
  const snapshot = JSON.stringify(tables);
  const admin = { from(table) { const q = { select() { return q; }, eq() { return q; }, in() { return q; }, is() { return q; }, then(resolve, reject) { return Promise.resolve({ data: tables[table] || [], error: null }).then(resolve, reject); } }; return q; } };
  const eligible = evaluate(stripModule(extract(source[paths[0]], "export async function eligibleProjects(", "export async function refreshTrackerAllocation(")), {
    loadStaffProjectAssignments: async () => ({ rows: [], activities: [], legacy: false }), summarizeStaffProjectAssignments: () => new Map(), assignmentTableUnavailable: () => false,
    loadTrackerProjectPages: async (_admin, table) => ({ data: tables[table] || [], error: null }), uniqueTrackerEntries: (rows) => rows, trackerRatesForEntries: async () => new Map(), unavailable: () => false,
  }, "eligibleProjects").result;
  const result = await eligible({ admin, user: { id: staffId } }, staffId, true);
  assert.deepEqual(plain(result.projects[0].template.customColumns), columns);
  assert.equal(JSON.stringify(tables), snapshot);
  assert.deepEqual(plain(helpers.trackerCustomColumns({ column_definitions: columns })), columns);
  assert.deepEqual(plain(helpers.requiredTrackerCustomFieldErrors(columns, { survey_count: 0 })), {});
  assert.match(helpers.requiredTrackerCustomFieldErrors(columns, {})["survey_count"], /Survey count/);
});

await check("PT-02: rendered required numeric field reaches submitted customData and actual entry creator, including zero", async () => {
  const renderer = /trackerCustomColumns\(entryProject\?\.template\)\.map\([\s\S]*?\n/.exec(tracker)?.[0].trim().replace(/\}$/u, "");
  assert(renderer, "Use the shipped tracker custom-field renderer");
  const values = { React, CustomField: custom, ...helpers, entryProject: project, form: { ...input, projectId, customData: {} }, customFieldErrors: {}, setForm(update) { values.form = update(values.form); context.form = values.form; }, setCustomFieldErrors() {} };
  const { context, result: fields } = evaluate(jsx(`this.fields = ${renderer};`), values, "fields");
  const control = custom(fields[0].props);
  const inputElement = React.Children.toArray(control.props.children).find((child) => child?.type === "input");
  assert.equal(inputElement.props.type, "number"); assert.equal(inputElement.props.required, true);
  inputElement.props.onChange({ target: { value: "0" } });
  assert.equal(context.form.customData.survey_count, "0");
  const html = renderToStaticMarkup(React.createElement(custom, { column: columns[0], value: 0, error: "Required", setValue() {} }));
  assert.match(html, /value="0"/); assert.match(html, /aria-invalid="true"/); assert.match(html, /aria-describedby="st-custom-survey_count-error"/);
  assert.match(renderToStaticMarkup(React.createElement(custom, { column: columns[1], setValue() {} })), /<option value="Field">Field<\/option>/);
  const submit = evaluate(`const submit = ${declaration(tracker, "submit")};`, {
    ...helpers, form: { projectId, sourceId, allocationId, workDate: input.workDate, category: "Reporting", information: input.activityInformation, hours: "2", status: "active", customData: context.form.customData },
    entryProject: project, editingUnassigned: false, editingEntry: null, periodSelectionError: "", selectedSource: project.sources[0], selectedAllocation: project.sources[0].allocations[0],
    setCustomFieldErrors() {}, setError(error) { if (error) throw new Error(error); }, setSaving() {}, setEditingEntry() {}, setForm() {}, setMessage() {}, setTimeout() {}, blankForm: () => ({}), headers: () => ({}), loadBoard: async () => {}, load: async () => {},
    fetch: async (_url, options) => { const payload = JSON.parse(options.body); assert.equal(payload.customData.survey_count, "0"); const result = await create(access, payload); assert.equal(result.error, undefined); return Response.json(result); },
  }, "submit").result;
  await submit();
  assert.equal(writes.find((write) => write.table === "project_tracker_entries").data.custom_data.survey_count, "0");
  writes = [];
  assert.equal((await create(access, { ...input, customData: { survey_count: 0 } })).error, undefined);
  writes = [];
  assert.match((await create(access, { ...input, customData: {} })).error, /Survey count.*required/);
  assert.equal(writes.length, 0);
  assert.match(daily, /trackerCustomColumns\(selected\?\.template\)\.map/);
  assert.match(daily, /customData: form\.customData/);
});

await check("PT-03: Sydney summer, winter and leap-year month ends include a singleton last-day deadline", async () => {
  const previous = process.env.TZ; process.env.TZ = "Australia/Sydney";
  try {
    const declarations = extract(calendar, "        const year = today.getFullYear();", "        const response = await fetch");
    for (const [year, month, lastDay] of [[2026, 11, "31"], [2026, 5, "30"], [2028, 1, "29"]]) {
      const { start, end } = evaluate(declarations, { today: new Date(year, month, 10) }, "({start, end})").result;
      const expected = `${year}-${String(month + 1).padStart(2, "0")}-${lastDay}`;
      assert.equal(end, expected); assert(end >= expected && start <= expected);
    }
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});

await check("PT-04: actual capacityData preserves zero, defaults only missing/invalid values, and never mutates profiles", async () => {
  for (const [value, expected] of [[0, 0], ["0", 0], [undefined, 38], [null, 38], ["", 38], [-1, 38], [NaN, 38], [Infinity, 38], [19, 19]]) {
    for (const allocated of [0, 4]) {
      const profiles = value === undefined ? [] : [{ user_id: staffId, weekly_capacity_hours: value }];
      const snapshot = structuredClone(profiles);
      const tables = { staff_capacity_profiles: profiles, remote_tasks: allocated ? [{ id: uuid(20), assigned_to: staffId, task: "Allocated task", start_date: "2026-12-07", due_date: "2026-12-07", budget_hours: allocated }] : [] };
      const admin = { from(table) { const q = { select() { return q; }, eq() { return q; }, neq() { return q; }, in() { return q; }, is() { return q; }, not() { return q; }, then(resolve, reject) { return Promise.resolve({ data: tables[table] || [], error: null }).then(resolve, reject); }, insert() { throw new Error("Unexpected live write"); }, update() { throw new Error("Unexpected profile write"); } }; return q; } };
      const capacity = evaluate(stripModule(source[paths[3]]), { ...hours, ...scheduling, listDirectoryUsers: async () => [{ id: staffId, name: "Staff" }], loadQADeadlineEvents: async () => ({ events: [], ready: true }) }, "capacityData").result;
      const result = await capacity({ admin }, "2026-12-07", "2026-12-13");
      const person = result.people[0]; assert.equal(person.weeklyCapacityHours, expected);
      assert.equal(person.availableHours, Math.max(0, expected - allocated));
      if (expected === 0) { assert.equal(person.capacityPercent, null); assert.equal(person.status, allocated ? "over_capacity" : "full"); }
      assert.deepEqual(profiles, snapshot);
    }
  }
  assert.match(source[paths[8]], /person\.capacityPercent == null \? <span>No contracted capacity/);
});

await check("PT-06: actual board callback rejects late project/actor/generation responses and reports failed reads", async () => {
  const deferred = [];
  const requestRef = { current: 0 }, scope = { current: { projectId: "A", actorId: "staff-A" } };
  let board, boardError, loading;
  const values = { useCallback: (callback) => callback, sessionUserId: "staff-A", boardRequestRef: requestRef, boardScopeRef: scope, accessTokenRef: { current: "offline-token" }, headers: () => ({}), encodeURIComponent,
    setBoard: (value) => { board = value; }, setBoardError: (value) => { boardError = value; }, setBoardLoading: (value) => { loading = value; },
    fetch: async () => new Promise((resolve) => deferred.push(resolve)),
  };
  const load = evaluate(`const loadBoard = ${declaration(tracker, "loadBoard")};`, values, "loadBoard").result;
  const response = (id) => Response.json({ board: { available: true, entries: [{ projectId: id }] } });
  const a = load("A"); scope.current.projectId = "B";
  const b = load("B"); assert.equal(board, null); deferred[1](response("B")); await b;
  assert.equal(board.projectId, "B"); assert.equal(board.data.entries[0].projectId, "B");
  deferred[0](response("A")); await a; assert.equal(board.projectId, "B"); assert.equal(loading, false);
  const oldGeneration = load("B"), newGeneration = load("B"); deferred[3](response("B-new")); await newGeneration; deferred[2](response("B-old")); await oldGeneration;
  assert.equal(board.data.entries[0].projectId, "B-new");
  const oldActor = load("B"); scope.current.actorId = "staff-B"; deferred[4](response("old-actor")); await oldActor; assert.notEqual(board?.data.entries[0].projectId, "old-actor");
  scope.current.actorId = "staff-A";
  const failed = load("B"); deferred[5](Response.json({ error: "Board read failed" }, { status: 503 })); await failed;
  assert.equal(board, null); assert.match(boardError.message, /Board read failed/); assert.equal(loading, false);
  const missing = load("B"); deferred[6](Response.json({ board: { available: false } })); await missing; assert.match(boardError.message, /unavailable/);
  assert.match(tracker, /boardState\?\.projectId === form\.projectId && boardState\?\.actorId === sessionUserId/);
  assert.match(tracker, /return \(\) => \{ boardRequestRef\.current \+= 1; \}/);
  assert.match(tracker, /Retry project board/); assert.match(tracker, /Project timesheet history is unavailable/);
});

await check("PT-07: actual XLSX exporter keeps recorded and planned effort separate and retains zero", async () => {
  let output, sheet;
  const entries = [{ entry_type: "tracker_entry", hours: 2, budget_hours: 99 }, { entry_type: "activity_status", hours: null, budget_hours: 12 }, { entry_type: "tracker_entry", hours: 0 }, { entry_type: "activity_status", budget_hours: 0 }, { entry_type: "unknown", hours: 8, budget_hours: 9 }];
  const exportXlsx = evaluate(`const exportXlsx = ${declaration(workspace, "exportXlsx")};`, { filteredEntries: entries, STATUS: {}, formatDate: (value) => value || "", XLSX: { utils: { book_new: () => ({}), json_to_sheet: (rows) => { output = rows; return {}; }, book_append_sheet: (_book, value) => { sheet = value; } }, writeFile() {} } }, "exportXlsx").result;
  exportXlsx();
  assert.deepEqual(plain(output.map((row) => row["Recorded hours"])), [2, "", 0, "", ""]);
  assert.deepEqual(plain(output.map((row) => row["Planned activity hours"])), ["", 12, "", 0, ""]);
  assert.equal(output[1]["Record type"], "Project activity update"); assert(!("Hours" in output[0]));
  assert.equal(output.reduce((sum, row) => sum + Number(row["Recorded hours"]), 0), 2);
  assert.equal(sheet["!cols"].length, Object.keys(output[0]).length);
});

await check("PT-08 (latent): real draft POST/PATCH/process preserve Information required and reject unsupported statuses", async () => {
  writes = []; drafts = [];
  const draftApi = evaluate(stripModule(source[paths[1]]), apiValues, "({POST, PATCH})").result;
  const response = await draftApi.POST({ json: async () => ({ ...input, status: "need_info" }) });
  assert.equal(response.status, 201); assert.equal(drafts[0].status, "need_info");
  assert.equal((await draftApi.PATCH({ json: async () => ({ id: draftId, status: "need_info" }) })).status, 200);
  assert.equal(drafts[0].status, "need_info");
  writes = [];
  assert.equal((await draftApi.POST({ json: async () => ({ ...input, status: "invented" }) })).status, 400);
  assert.equal((await draftApi.PATCH({ json: async () => ({ id: draftId, status: "invented" }) })).status, 400);
  assert.equal(writes.length, 0);
  const processDrafts = evaluate(stripModule(source[paths[2]]), { ...apiValues, createTrackerEntry: create }, "POST").result;
  const processed = await processDrafts({}); assert.equal(processed.status, 200);
  assert.equal((await processed.json()).processed, 1);
  assert.equal(writes.find((row) => row.table === "project_tracker_entries").data.status, "need_info");
  assert.equal(drafts[0].status, "need_info");
});

await check("PT-09 (latent): date-only work dates and ISO processed timestamps use separate formatters", () => {
  const code = extract(daily, "function formatDate(", "// Persists whatever");
  const format = evaluate(code, {}, "({formatDate, formatTimestamp})").result;
  assert.match(format.formatDate("2026-12-10"), /10 Dec 2026/);
  assert.match(format.formatTimestamp("2026-12-10T06:19:00.000Z"), /10 Dec 2026/);
  assert.equal(format.formatTimestamp("invalid"), "—"); assert.equal(format.formatTimestamp(null), "—");
  assert.match(daily, /formatTimestamp\(row\.processedAt\)/);
});

await check("PT-10 (latent): daily errors/statuses are announced, controls associated, first invalid control focused without clearing input", async () => {
  assert.match(daily, /id="daily-entry-error" role="alert"/);
  assert.match(daily, /className="st-success" role="status"/);
  assert.match(daily, /role=\{processResult\.complete \? "status" : "alert"\}/);
  for (const id of ["projectId", "sourceId", "allocationId", "workDate", "category"]) assert.match(daily, new RegExp(`id="daily-${id}" aria-invalid=`));
  assert.match(daily, /id="daily-budget-selection-error" role="alert"/);
  assert.match(daily, /aria-describedby=\{selectionError \? "daily-budget-selection-error"/);
  let focus, error, fields;
  const form = { projectId, sourceId: "", allocationId: "", workDate: input.workDate, information: "Retain these typed notes", category: "Reporting" };
  const snapshot = JSON.stringify(form);
  const save = evaluate(`const saveEntry = ${declaration(daily, "saveEntry")};`, { form, STANDARD_WORK_CATEGORIES,
    setError: (value) => { error = value; }, setInvalidFields: (value) => { fields = value; },
    document: { getElementById: (id) => ({ focus: () => { focus = id; } }) }, fetch: () => { throw new Error("Invalid input must not be submitted"); },
  }, "saveEntry").result;
  await save(); assert.equal(focus, "daily-sourceId"); assert.match(error, /budget source and allocation/);
  assert.equal(fields.sourceId, true); assert.equal(JSON.stringify(form), snapshot);
  assert.doesNotMatch(await read("app/staff/timesheets/page.js"), /StaffTimesheetsHub|StaffDailyTimesheet/);
});

console.log(`Planning audit fixes passed: ${groups}/${groups} offline groups; ${paths.length} JS/JSX files parsed. PT-01 transaction/idempotency and PT-05 training overlap policy remain open.`);
