import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";
import { STANDARD_WORK_CATEGORIES } from "../lib/projectWorkCategories.js";
import * as periods from "../lib/projectBudgetPeriods.js";

const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const expected = ["WHS/Field plan", "Desktop Research / Assessment", "Preparation", "Fieldwork & Travel", "Data Management", "Reporting", "GIS/Mapping", "QA Review", "Client Consultation", "General Project Management", "Internal Meeting", "Other"];
assert.deepEqual(STANDARD_WORK_CATEGORIES, expected);

const { monthBudgetPeriod, staffAllocationMatchesCategory: match, staffBudgetEntryPeriodError: budgetError, selectStaffBudgetForDate: select, staffMissingBudgetMessage: missing } = periods;
const prep = { id: "prep-old", allocation_name: "Preparation (pre-fieldwork, pre-report set up)", allocation_code: "preparation_pre_fieldwork_pre_report_set" };
const desk = { id: "desk-old", allocation_name: "Desktop/Field plan", allocation_code: "desktop_research_assessment" };
const whs = { id: "whs", allocation_name: "WHS/Field plan", allocation_code: "whs_field_plan" };
const newDesk = { id: "desk", allocation_name: "Desktop Research / Assessment", allocation_code: "desktop_research_assessment" };
assert(match(prep, "Preparation"));
assert(!match(prep, "Fieldwork & Travel"));
assert(!match(desk, "WHS/Field plan"));
assert(!match(desk, "Desktop Research / Assessment"), "A matching code cannot override the ambiguous legacy name.");
assert(match(desk, "Desktop/Field plan"), "The original historical category remains valid.");
assert(!match({ ...whs, allocation_code: "desktop_research_assessment" }, "Desktop Research / Assessment"), "Recognised conflicting names must not be interchangeable.");
assert(match({ allocation_name: "Other specialised name", allocation_code: "reporting" }, "Reporting"), "Retain existing code-based compatibility when the name does not contradict a known category.");
const nov = { id: "nov", approval_status: "approved", ...monthBudgetPeriod("2026-11"), allocations: [prep, desk, whs, newDesk] };
assert.equal(budgetError(nov, "2026-11-01", prep, "Preparation"), "");
assert.match(budgetError(nov, "2026-11-01", desk, "WHS/Field plan"), /matching the activity category/);
assert.match(budgetError(nov, "2026-12-01", prep, "Preparation"), /service period/);
assert.match(budgetError(nov, "2026-02-30", prep, "Preparation"), /valid work date/);
assert.equal(budgetError(nov, "2026-11-20", desk, "WHS/Field plan", { retainHistorical: true }), "");
assert.match(budgetError(nov, "2026-12-01", desk, "WHS/Field plan", { retainHistorical: true }), /service period/);
const form = { workDate: "2026-11-10", sourceId: "", allocationId: "", category: "Preparation" };
assert.equal(select({ sources: [nov] }, form).allocationId, prep.id);
assert.equal(select({ sources: [{ ...nov, allocations: [desk] }] }, { ...form, category: "WHS/Field plan" }).allocationId, "");
const multiple = { ...nov, allocations: [prep, { ...prep, id: "prep-second" }] };
assert.equal(select({ sources: [multiple] }, form).allocationId, "", "Multiple matching allocations require an explicit choice.");
assert.equal(select({ sources: [multiple] }, { ...form, sourceId: "nov", allocationId: "prep-second" }).allocationId, "prep-second");
assert.match(missing({ sources: [multiple] }, form.workDate, multiple, form.category), /more than one/);
const unrestricted = { id: "legacy", approval_status: "approved", allocations: [desk] };
const legacyForm = select({ sources: [unrestricted] }, { ...form, category: "WHS/Field plan" });
assert.equal(legacyForm.allocationId, "", "A sole ambiguous unrestricted allocation must not be silently selected.");
assert.match(missing({ sources: [unrestricted] }, form.workDate, unrestricted, "WHS/Field plan"), /Choose the correct allocation/);
assert.equal(select({ sources: [unrestricted] }, { ...legacyForm, allocationId: desk.id }).allocationId, desk.id, "The legacy unrestricted rule remains available by explicit selection.");
assert.equal(select({ sources: [nov, { ...nov, id: "nov2" }] }, form).sourceId, "", "Multiple eligible sources require a deliberate choice.");
assert.match(missing({ sources: [nov, { ...nov, id: "nov2" }] }, form.workDate, null, form.category), /more than one/);
assert.equal(select({ sources: [{ ...nov, approval_status: "closed" }] }, form).allocationId, "");
assert.deepEqual(select({ sources: [unrestricted, nov] }, { ...form, sourceId: "legacy", allocationId: desk.id }, { preserve: true }), { ...form, sourceId: "legacy", allocationId: desk.id });

const route = await read("app/api/project-tracker-entries/route.js");
const drafts = await read("app/api/staff-timesheet-drafts/route.js");
const process = await read("app/api/staff-timesheet-drafts/process/route.js");
const tracker = await read("components/StaffProjectTracker.js");
const daily = await read("components/StaffDailyTimesheet.js");
const require = createRequire(import.meta.url);
const parser = require("@babel/parser");
for (const source of [tracker, daily]) {
  parser.parse(source, { sourceType: "module", plugins: ["jsx"] });
  assert.match(source, /import \{ STANDARD_WORK_CATEGORIES \}/);
  assert.match(source, /STANDARD_WORK_CATEGORIES\.map\(/);
  assert.match(source, /category: ""/);
  assert.match(source, /STANDARD_WORK_CATEGORIES\.includes\(activity\.taskCategory\)/);
  assert.doesNotMatch(source, /template\?\.category_options\?\.\[0\]/);
}
assert.match(tracker, /Original category/);
assert.match(daily, /Original draft category/);
assert.match(process, /activityCategory: draft\.activity_category/);
const savedDraftCode = daily.slice(daily.indexOf("function savedDraftRow("), daily.indexOf("export default function StaffDailyTimesheet"));
const savedDraftContext = {};
vm.createContext(savedDraftContext);
vm.runInContext(`${savedDraftCode}\nthis.savedDraftRow = savedDraftRow;`, savedDraftContext);
const projected = savedDraftContext.savedDraftRow({ id: "draft", project_id: "p", budget_source_id: "s", budget_allocation_id: "a", activity_category: "Desktop/Field plan", activity_information: "Older work", work_date: "2026-11-01", hours: 2, status: "active" }, { name: "Project", sources: [{ id: "s", allocations: [{ id: "a", allocation_code: "DESKTOP", allocation_name: "Desktop/Field plan" }] }] });
assert.equal(projected.category, "Desktop/Field plan");
assert.equal(projected.allocationLabel, "DESKTOP · Desktop/Field plan");

const ids = {
  staff: "10000000-0000-4000-8000-000000000001", project: "10000000-0000-4000-8000-000000000002",
  source: "10000000-0000-4000-8000-000000000003", allocation: "10000000-0000-4000-8000-000000000004",
  otherSource: "10000000-0000-4000-8000-000000000005", otherAllocation: "10000000-0000-4000-8000-000000000006",
  entry: "10000000-0000-4000-8000-000000000007", admin: "10000000-0000-4000-8000-000000000008",
  draft: "10000000-0000-4000-8000-000000000009",
};
let writes = [];
let project;
let tables;
const matchesFilters = (row, filters) => filters.every(([key, value]) => row[key] === value);
const admin = { from(table) {
  let filters = [], payload, mode;
  const q = {
    select() { return q; }, eq(key, value) { filters.push([key, value]); return q; },
    maybeSingle() { return Promise.resolve({ data: (tables[table] || []).find((row) => matchesFilters(row, filters)) || null, error: null }); },
    insert(data) { mode = "insert"; payload = data; writes.push({ table, mode, data }); return q; },
    update(data) { mode = "update"; payload = data; writes.push({ table, mode, data }); return q; },
    single() {
      const old = (tables[table] || []).find((row) => matchesFilters(row, filters)) || {};
      return Promise.resolve({ data: { id: ids.entry, ...old, ...payload }, error: null });
    },
    then(resolve, reject) { return Promise.resolve({ data: null, error: null }).then(resolve, reject); },
  };
  return q;
} };
const access = { admin, user: { id: ids.staff }, isAdmin: false };
const reset = ({ monthly = false, name = "General project work", code = "general", template = ["Desktop/Field plan", "Preparation (pre-fieldwork, pre-report set up)"] } = {}) => {
  writes = [];
  const allocation = { id: ids.allocation, project_id: ids.project, budget_source_id: ids.source, allocation_name: name, allocation_code: code, status: "active", staff_visible: true };
  const source = { id: ids.source, project_id: ids.project, approval_status: "approved", ...(monthly ? monthBudgetPeriod("2026-11") : {}), allocations: [allocation] };
  project = { id: ids.project, name: "Test", isAssigned: true, template: { locked: true, category_options: template, column_definitions: [] }, sources: [source] };
  tables = { project_budget_sources: [source], project_budget_allocations: [allocation], projects: [] };
};
const context = {
  ...periods, budgetEntryPeriodError: periods.staffBudgetEntryPeriodError, STANDARD_WORK_CATEGORIES, Response, Date, console,
  validId: (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || "")),
  text: (value, max = 5000) => typeof value === "string" ? value.trim().slice(0, max) : "",
  hours: (value) => Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 24 ? Number(value) : null,
  STATUSES: new Set(["not_commenced", "active", "need_info", "paused_other", "qa_review", "completed"]),
  eligibleProjects: async () => ({ available: true, projects: [project] }),
  refreshTrackerAllocation: async () => {}, trackerResponseCustomData: (data) => data || {},
  summarizeTrackerUnassignedActuals: () => ({}), requireSession: async () => access, requirePortalResource: async () => null,
  jsonError: (error, status = 400) => Response.json({ error }, { status }), serverError: (error) => { throw error; },
};
vm.createContext(context);
const extract = (source, start, end) => source.slice(source.indexOf(start), end ? source.indexOf(end) : undefined).replace(/^export async function/, "async function");
const create = extract(route, "export async function createTrackerEntry(", "export async function POST(request)");
const correction = extract(route, "export async function validateTrackerBudgetCorrection(", "export async function PATCH(request)");
const patch = extract(route, "export async function PATCH(request)");
vm.runInContext(`${create}\n${correction}\n${patch}\nthis.create = createTrackerEntry; this.correct = validateTrackerBudgetCorrection; this.patch = PATCH;`, context);
const input = { projectId: ids.project, sourceId: ids.source, allocationId: ids.allocation, workDate: "2026-11-10", activityInformation: "Work done", hours: 1, status: "active" };
reset();
const frozenTemplate = JSON.stringify(project.template), frozenSources = JSON.stringify(project.sources);
for (const category of expected) {
  writes = [];
  const result = await context.create(access, { ...input, activityCategory: category });
  assert.equal(result.error, undefined, `${category}: ${result.error}`);
  assert.equal(writes.find((item) => item.table === "project_tracker_entries").data.activity_category, category);
  assert.equal(JSON.stringify(project.template), frozenTemplate);
  assert.equal(JSON.stringify(project.sources), frozenSources);
}
writes = [];
assert.match((await context.create(access, { ...input, activityCategory: "Arbitrary" })).error, /standard activity categories/);
assert.equal(writes.length, 0);
assert.match((await context.create(access, { ...input, activityCategory: "Desktop/Field plan" })).error, /standard activity categories.*pending draft/i);
assert.match((await context.create({ ...access, user: { id: ids.admin }, isAdmin: true }, { ...input, activityCategory: "Desktop/Field plan" }, ids.staff)).error, /standard activity categories/);
assert.equal(writes.length, 0, "Neither staff nor on-behalf creation may write legacy template categories");
for (const category of expected) {
  reset({ monthly: true, name: category, code: "CAT" });
  const result = await context.create(access, { ...input, activityCategory: category });
  assert.equal(result.error, undefined, `Monthly ${category}: ${result.error}`);
  assert.equal(writes.find((item) => item.table === "project_tracker_entries").data.activity_category, category);
}
reset({ monthly: true, name: prep.allocation_name, code: prep.allocation_code });
assert.equal((await context.create(access, { ...input, activityCategory: "Preparation" })).entry.category, "Preparation");
writes = [];
assert.match((await context.create(access, { ...input, activityCategory: "Reporting" })).error, /matching the activity category/);
assert.match((await context.create(access, { ...input, workDate: "2026-12-01", activityCategory: "Preparation" })).error, /service period/);
assert.match((await context.create(access, { ...input, allocationId: ids.otherAllocation, activityCategory: "Preparation" })).error, /staff-visible/);
assert.equal(writes.length, 0);
reset({ monthly: true, name: desk.allocation_name, code: desk.allocation_code });
assert.match((await context.create(access, { ...input, activityCategory: "Desktop Research / Assessment" })).error, /matching the activity category/);
assert.match((await context.create(access, { ...input, activityCategory: "WHS/Field plan" })).error, /matching the activity category/);
assert.equal(writes.length, 0);
const current = { id: ids.entry, project_id: ids.project, staff_user_id: ids.staff, budget_source_id: ids.source, budget_allocation_id: ids.allocation, activity_category: "Historical odd category", work_date: input.workDate, activity_information: input.activityInformation, hours: 1, status: "active", custom_data: {} };
tables.project_tracker_entries = [current];
assert.equal((await context.correct(access, current, {}, "2026-11-11", current.activity_category)).allocationId, ids.allocation, "Retain an existing historical mismatched pair without rewriting it.");
assert.match((await context.correct(access, current, {}, "2026-12-01", current.activity_category)).error, /service period/);
assert.match((await context.correct(access, current, {}, input.workDate, "WHS/Field plan")).error, /matching the activity category/);
const patchInput = { id: ids.entry, ...input, activityCategory: current.activity_category };
let response = await context.patch({ json: async () => patchInput });
assert.equal(response.status, 200);
assert.equal(writes.find((item) => item.mode === "update" && item.table === "project_tracker_entries").data.activity_category, current.activity_category);
writes = [];
response = await context.patch({ json: async () => ({ ...patchInput, activityCategory: "Different legacy value" }) });
assert.equal(response.status, 400); assert.equal(writes.length, 0);
// A change of assignment must still be approved, active and staff-visible, and
// the new standard category need not appear in the old locked template.
const newAllocation = { id: ids.otherAllocation, project_id: ids.project, budget_source_id: ids.otherSource, allocation_name: "WHS/Field plan", allocation_code: "whs_field_plan", status: "active", staff_visible: true };
const newSource = { id: ids.otherSource, project_id: ids.project, approval_status: "approved", ...monthBudgetPeriod("2026-12"), allocations: [newAllocation] };
tables.project_budget_sources.push(newSource); tables.project_budget_allocations.push(newAllocation); project.sources.push(newSource);
assert.equal((await context.correct(access, current, { sourceId: ids.otherSource, allocationId: ids.otherAllocation }, "2026-12-01", "WHS/Field plan")).allocationId, ids.otherAllocation);
project.sources = project.sources.filter((item) => item.id !== ids.otherSource);
assert.match((await context.correct(access, current, { sourceId: ids.otherSource, allocationId: ids.otherAllocation }, "2026-12-01", "WHS/Field plan")).error, /approved active staff-visible/);

// Exercise the real draft POST/PATCH functions with isolated query doubles.
reset();
const draftContext = { ...context, validId: context.validId, text: context.text, hours: context.hours, DRAFT_COLUMNS: "id, staff_user_id, activity_category", requireSession: async () => access };
vm.createContext(draftContext);
const draftPost = extract(drafts, "export async function POST(request)", "// Edits an unprocessed row.");
const draftPatch = extract(drafts, "export async function PATCH(request)", "export async function DELETE(request)");
vm.runInContext(`${draftPost}\n${draftPatch}\nthis.post = POST; this.patchDraft = PATCH;`, draftContext);
const draftInput = { ...input, activityCategory: "Desktop/Field plan" };
response = await draftContext.post({ json: async () => draftInput });
assert.equal(response.status, 400); assert.equal(writes.length, 0);
response = await draftContext.post({ json: async () => ({ ...draftInput, activityCategory: "WHS/Field plan" }) });
assert.equal(response.status, 201);
assert.equal(writes[0].data.activity_category, "WHS/Field plan");
writes = [];
tables.staff_timesheet_drafts = [{ id: ids.draft, staff_user_id: ids.staff, processed: false, activity_category: "Desktop/Field plan" }];
response = await draftContext.patchDraft({ json: async () => ({ id: ids.draft, activityCategory: "Desktop/Field plan", activityInformation: "Edited" }) });
assert.equal(response.status, 200); assert.equal(writes[0].data.activity_category, "Desktop/Field plan");
writes = [];
response = await draftContext.patchDraft({ json: async () => ({ id: ids.draft, activityCategory: "Another legacy" }) });
assert.equal(response.status, 400); assert.equal(writes.length, 0);
response = await draftContext.patchDraft({ json: async () => ({ id: ids.draft, activityCategory: "Desktop Research / Assessment" }) });
assert.equal(response.status, 200); assert.equal(writes[0].data.activity_category, "Desktop Research / Assessment");

// Process the actual bulk route with the actual create function. Failed legacy
// rows retain all draft content and remain pending; a separate standard row is
// processed, and the old draft can be fixed and retried without data loss.
reset();
const pendingDrafts = [
  { id: ids.draft, staff_user_id: ids.staff, processed: false, project_id: ids.project, budget_source_id: ids.source, budget_allocation_id: ids.allocation, work_date: input.workDate, activity_category: "Desktop/Field plan", activity_information: "Keep the older work description", hours: 2, status: "active", custom_data: { memo: "Keep me" } },
  { id: ids.otherAllocation, staff_user_id: ids.staff, processed: false, project_id: ids.project, budget_source_id: ids.source, budget_allocation_id: ids.allocation, work_date: input.workDate, activity_category: "Reporting", activity_information: "Valid work", hours: 1, status: "active", custom_data: {} },
];
const processWrites = [];
const processAdmin = { from(table) {
  let payload, matchId;
  const q = {
    select() { return q; }, eq(key, value) { if (key === "id") matchId = value; return q; }, order() { return q; },
    insert(data) { payload = data; processWrites.push({ table, mode: "insert", data }); return q; },
    update(data) { payload = data; return q; },
    single() { return Promise.resolve({ data: { id: ids.entry, ...payload }, error: null }); },
    maybeSingle() { return Promise.resolve({ data: null, error: null }); },
    then(resolve, reject) {
      if (table === "staff_timesheet_drafts" && payload) {
        processWrites.push({ table, mode: "update", id: matchId, data: payload });
        Object.assign(pendingDrafts.find((draft) => draft.id === matchId), payload);
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      }
      return Promise.resolve({ data: table === "staff_timesheet_drafts" ? pendingDrafts.filter((draft) => !draft.processed) : null, error: null }).then(resolve, reject);
    },
  };
  return q;
} };
const processAccess = { ...access, admin: processAdmin };
const processContext = vm.createContext({ ...context, requireSession: async () => processAccess, createTrackerEntry: (...args) => context.create(...args), DRAFT_COLUMNS: "id" });
vm.runInContext(`${extract(process, "export async function POST(request)")}\nthis.runProcess = POST;`, processContext);
response = await processContext.runProcess({});
let processed = await response.json();
assert.equal(processed.processed, 1); assert.equal(processed.failed, 1);
assert.match(processed.failures[0].error, /standard activity categories.*pending draft/i);
assert.equal(pendingDrafts[0].processed, false);
assert.equal(pendingDrafts[0].activity_category, "Desktop/Field plan");
assert.equal(pendingDrafts[0].activity_information, "Keep the older work description");
assert.deepEqual(pendingDrafts[0].custom_data, { memo: "Keep me" });
assert.equal(pendingDrafts[1].processed, true);
assert.equal(processWrites.filter((write) => write.table === "project_tracker_entries").length, 1);
pendingDrafts[0].activity_category = "Reporting";
response = await processContext.runProcess({});
processed = await response.json();
assert.equal(processed.processed, 1); assert.equal(processed.failed, 0);
assert.equal(pendingDrafts[0].processed, true);
assert.equal(pendingDrafts[0].activity_information, "Keep the older work description");
console.log("Standard staff timesheet categories: 12 options, JSX, legacy drafts/corrections, API writes and controlled budget/date/ambiguity guards passed (offline). ");
