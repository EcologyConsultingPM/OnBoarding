import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";
import { STANDARD_WORK_CATEGORIES } from "../lib/projectWorkCategories.js";
import * as periods from "../lib/projectBudgetPeriods.js";

// Offline tests run the shipped route bodies against a projection-aware mock;
// no server, credentials, network, or database writes outside the mock are used.
const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const dataModule = async (path) => import(`data:text/javascript;base64,${Buffer.from(await read(path)).toString("base64")}`);
const helpers = await dataModule("lib/workActivityHours.js");
const scheduling = await dataModule("lib/staffCalendarScheduling.js");
const chargeRatesSource = await read("lib/projectTrackerChargeRates.js");
const toDataUrl = (code) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const allTimesheet = await import(toDataUrl((await read("lib/projectTrackerAllTimesheetTotals.js")).replace('"./projectTrackerChargeRates"', JSON.stringify(toDataUrl(chargeRatesSource)))));
const expected = ["WHS/Field plan", "Desktop Research / Assessment", "Preparation", "Fieldwork & Travel", "Data Management", "Reporting", "GIS/Mapping", "QA Review", "Client Consultation", "General Project Management", "Internal Meeting", "Other"];
assert.deepEqual(STANDARD_WORK_CATEGORIES, expected);

// Reuse the existing activity-hours suite's fixtures and Supabase mock, but run
// independent assertions here. Inject the newly shared category import as its
// import-stripping VM loader cannot resolve imports itself.
const activitySuite = await read("scripts/check_activity_hours_tbc.mjs");
const start = activitySuite.indexOf("const uuid =");
const end = activitySuite.indexOf('await check("input helper:');
assert(start >= 0 && end > start, "Activity mock harness markers must exist");
const bootstrap = activitySuite.slice(start, end).replace("...chargeRates, ...trackerActuals,", "STANDARD_WORK_CATEGORIES, ...chargeRates, ...trackerActuals,");
const harnessContext = vm.createContext({ read, assert, vm, helpers, scheduling, chargeRates: {}, trackerActuals: {}, allTimesheet, STANDARD_WORK_CATEGORIES, Response, Request, URL, Date, console, structuredClone });
const harness = await vm.runInContext(`(async () => { ${bootstrap}\nreturn { fixture, mockDatabase, loadRoutes, request, params, uuid, projectId, activityId, scheduleId, staffId, actorId }; })()`, harnessContext);
const { fixture, mockDatabase, loadRoutes, request, params, uuid, projectId, activityId, scheduleId, staffId } = harness;
const writes = (db) => db.calls.filter((call) => call.kind !== "select");
const json = (r) => r.json();
const baselineTables = ["project_budget_sources", "project_budget_allocations", "project_tracker_entries", "project_activity_history", "project_allocations"];
const protectedTables = (db, before) => {
  for (const name of baselineTables) {
    assert.equal(JSON.stringify(db.tables[name]), JSON.stringify(before[name]), `${name} must not change`);
    assert(!writes(db).some((call) => call.table === name), `${name} must not be written`);
  }
};
const req = (body, method = "POST") => new Request("https://example.test/api/admin/project-tracker-entries?projectId=" + projectId, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
let checks = 0;
const check = async (name, fn) => { await fn(); console.log(`PASS ${name}`); checks++; };

const adminSource = await read("app/api/admin/project-tracker-entries/route.js");
const staffSource = await read("app/api/project-tracker-entries/route.js");
const correctionSource = staffSource.slice(staffSource.indexOf("export async function validateTrackerBudgetCorrection("), staffSource.indexOf("export async function PATCH(request)")).replace(/^export /, "");
function adminRoutes(db, create = async () => ({ entry: { id: uuid(123) } })) {
  const access = { admin: db.admin, isAdmin: true, user: { id: uuid(6) } };
  const ctx = vm.createContext({ ...periods, budgetEntryPeriodError: periods.staffBudgetEntryPeriodError, STANDARD_WORK_CATEGORIES, Response, Request, URL, Date, console,
    requireSession: async () => access, serverError: (error) => { throw error; }, createTrackerEntry: create,
    refreshProjectTrackerAllocation: async () => {}, eligibleProjects: async () => ({ projects: [] }),
    summarizeTrackerUnassignedActuals: () => ({}),
  });
  vm.runInContext(adminSource.replace(/^import[^\n]*\n/gm, "").replace(/^export /gm, "") + `\n${correctionSource}\nthis.handlers = { GET, POST, PATCH };`, ctx);
  return ctx.handlers;
}
function adminFixture(category = "Desktop/Field plan") {
  const rows = fixture();
  rows.project_budget_sources[0].service_period_start = "2026-11-01";
  rows.project_budget_sources[0].service_period_end = "2026-11-30";
  Object.assign(rows.project_budget_allocations[0], { allocation_name: "Reporting", allocation_code: "reporting" });
  rows.project_tracker_entries = [{ id: uuid(13), project_id: projectId, staff_user_id: staffId, budget_source_id: uuid(11), budget_allocation_id: uuid(12), activity_category: category, activity_information: "Original", work_date: "2026-11-15", hours: 2, status: "active", notable_issues: null, custom_data: {} }];
  rows.project_tracker_entry_audit = [];
  return rows;
}
const editBody = (category) => ({ id: uuid(13), workDate: "2026-11-16", activityCategory: category, activityInformation: "Edited", hours: 2, status: "active" });

await check("admin GET exposes the shared list regardless of template or active staff", async () => {
  for (const hasStaff of [true, false]) {
    const rows = adminFixture(); if (!hasStaff) rows.project_allocations = [];
    const db = mockDatabase(rows); const response = await adminRoutes(db).GET(new Request(`https://example.test/api/admin/project-tracker-entries?projectId=${projectId}`));
    assert.equal(response.status, 200); const result = await json(response);
    assert.deepEqual(result.categoryOptions, expected); assert.equal(result.staff.length, hasStaff ? 2 : 0);
    assert(!db.calls.some((call) => call.table === "project_tracker_templates")); assert.equal(writes(db).length, 0);
  }
});
await check("admin missed-entry POST rejects blank and nonstandard before delegation; every standard is passed through", async () => {
  const db = mockDatabase(adminFixture()); let invoked = [];
  const route = adminRoutes(db, async (...args) => { invoked.push(args); return { entry: {} }; });
  for (const category of [undefined, "", "Desktop/Field plan", "Reporting ", "made up"]) {
    const response = await route.POST(req({ staffUserId: staffId, activityCategory: category }));
    assert.equal(response.status, 400); assert.match((await json(response)).error, /standard/i); assert.equal(invoked.length, 0);
  }
  for (const category of expected) {
    const response = await route.POST(req({ staffUserId: staffId, activityCategory: category }));
    assert.equal(response.status, 201); assert.equal(invoked.at(-1)[1].activityCategory, category); assert.equal(invoked.at(-1)[2], staffId);
  }
  assert.equal(writes(db).length, 0);
});
await check("admin correction retains exact legacy category and budget; changes obey category/date/allocation guards", async () => {
  for (const original of ["Desktop/Field plan", "  historical  ", null, ""]) {
    const db = mockDatabase(adminFixture(original)); const route = adminRoutes(db);
    const response = await route.PATCH(req(editBody(original ?? ""), "PATCH"));
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    const saved = db.tables.project_tracker_entries[0]; assert.equal(saved.activity_category, original); assert.equal(saved.budget_source_id, uuid(11)); assert.equal(saved.budget_allocation_id, uuid(12));
    assert.equal(db.tables.project_tracker_entry_audit.length, 1); assert.equal(db.tables.portal_events.length, 1);
  }
  for (const category of ["Other legacy", "", " Reporting ", null, undefined]) {
    const db = mockDatabase(adminFixture()); const r = await adminRoutes(db).PATCH(req(editBody(category), "PATCH"));
    assert.equal(r.status, 400); assert.equal(writes(db).length, 0);
  }
  let db = mockDatabase(adminFixture()); let r = await adminRoutes(db).PATCH(req(editBody("Reporting"), "PATCH"));
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json())); assert.equal(db.tables.project_tracker_entries[0].activity_category, "Reporting");
  assert.equal(db.tables.project_tracker_entries[0].budget_allocation_id, uuid(12));
  db = mockDatabase(adminFixture()); r = await adminRoutes(db).PATCH(req(editBody("Preparation"), "PATCH"));
  assert.equal(r.status, 400); assert.match((await json(r)).error, /matching the activity category/); assert.equal(writes(db).length, 0);
  db = mockDatabase(adminFixture()); r = await adminRoutes(db).PATCH(req({ ...editBody("Desktop/Field plan"), workDate: "2026-12-01" }, "PATCH"));
  assert.equal(r.status, 400); assert.match((await json(r)).error, /service period/); assert.equal(writes(db).length, 0);
});
await check("single activity PATCH preserves exact legacy/null and rejects invalid changed values before writes", async () => {
  for (const original of ["Mapping", "  old label  ", null, ""]) {
    const before = fixture(); before.project_activities[0].task_category = original;
    for (const sent of [undefined, original ?? ""]) {
      const db = mockDatabase(before); const body = sent === undefined ? { title: "Edited" } : { taskCategory: sent };
      const r = await loadRoutes(db).single.PATCH(request(body), params);
      assert.equal(r.status, 200, JSON.stringify(await r.clone().json())); assert.equal(db.tables.project_activities[0].task_category, original); protectedTables(db, before);
    }
  }
  for (const category of ["", null, "Other legacy", "Reporting "]) {
    const db = mockDatabase(fixture()); const r = await loadRoutes(db).single.PATCH(request({ taskCategory: category }), params);
    assert.equal(r.status, 400); assert.equal(writes(db).length, 0);
  }
  for (const category of expected) {
    const before = fixture(), db = mockDatabase(before); const r = await loadRoutes(db).single.PATCH(request({ taskCategory: category }), params);
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json())); assert.equal(db.tables.project_activities[0].task_category, category); protectedTables(db, before);
  }
});
await check("bulk activity validation is whole-batch, retains original legacy/null and requires standard new values", async () => {
  for (const category of [undefined, "", "Another legacy", "Reporting ", null]) {
    const db = mockDatabase(fixture());
    const activities = [{ id: activityId, title: "BAR mapping", loadedUpdatedAt: db.tables.project_activities[0].updated_at }, { title: "Brand new unique activity", taskCategory: category }];
    const r = await loadRoutes(db).collection.PUT(request({ activities }, "PUT"), params);
    assert.equal(r.status, 400, JSON.stringify(await r.clone().json())); assert.equal(writes(db).length, 0, "Later invalid rows cannot cause partial saves");
  }
  for (const original of ["Mapping", "  legacy  ", null, ""]) {
    const before = fixture(); before.project_activities[0].task_category = original; const db = mockDatabase(before);
    const r = await loadRoutes(db).collection.PUT(request({ activities: [{ id: activityId, title: "BAR mapping", loadedUpdatedAt: before.project_activities[0].updated_at, taskCategory: original ?? "" }] }, "PUT"), params);
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json())); assert.equal(db.tables.project_activities[0].task_category, original); protectedTables(db, before);
  }
  for (const category of expected) {
    const before = fixture(), db = mockDatabase(before);
    // Category coverage is independent of generated-row atomicity, covered in
    // check_integration_projects_sql.mjs. Link this new row to a saved schedule.
    const r = await loadRoutes(db).collection.PUT(request({ activities: [{ title: "Brand new unique activity", taskCategory: category, scheduleItemId: scheduleId }] }, "PUT"), params);
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json())); assert.equal(db.tables.project_activities.find((row) => row.title === "Brand new unique activity").task_category, category); protectedTables(db, before);
  }
  const db = mockDatabase(fixture()); const r = await loadRoutes(db).collection.PUT(request({ activities: [{ id: activityId, title: "BAR mapping", loadedUpdatedAt: db.tables.project_activities[0].updated_at, taskCategory: "Unapproved" }] }, "PUT"), params);
  assert.equal(r.status, 400); assert.equal(writes(db).length, 0);
});
await check("capacity materialisation demands a standard category and keeps hours/membership guards", async () => {
  for (const category of [undefined, "", "Legacy", "Reporting ", null]) {
    const before = fixture(); before.project_activities = []; before.project_activity_assignees = []; before.project_schedule_items[0].generated_from_activity_id = null;
    const db = mockDatabase(before); const r = await loadRoutes(db).capacity.POST(request({ action: "assign_schedule_item", scheduleItemId: scheduleId, staffUserId: staffId, taskCategory: category }, "POST"));
    assert.equal(r.status, 400); assert.match((await json(r)).error, /standard work category/i); assert.equal(writes(db).length, 0);
  }
  for (const category of expected) {
    const before = fixture(); before.project_activities = []; before.project_activity_assignees = []; before.project_schedule_items[0].generated_from_activity_id = null;
    const db = mockDatabase(before); const r = await loadRoutes(db).capacity.POST(request({ action: "assign_schedule_item", scheduleItemId: scheduleId, staffUserId: staffId, taskCategory: category }, "POST"));
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json())); assert.equal(db.tables.project_activities[0].task_category, category); protectedTables(db, before);
  }
  for (const extra of [{ budgetHours: -1 }, { budgetHours: 1, allocatedHours: 2 }, { staffUserId: uuid(999) }]) {
    const before = fixture(); before.project_activities = []; before.project_activity_assignees = []; before.project_schedule_items[0].generated_from_activity_id = null;
    const db = mockDatabase(before); const r = await loadRoutes(db).capacity.POST(request({ action: "assign_schedule_item", scheduleItemId: scheduleId, staffUserId: staffId, taskCategory: "Reporting", ...extra }, "POST"));
    assert.equal(r.status, 400); assert.equal(writes(db).length, 0);
  }
});
await check("capacity linked legacy activity is preserved or validates a category change before writes", async () => {
  for (const category of [undefined, "Mapping"]) {
    const before = fixture(), db = mockDatabase(before);
    const body = { action: "assign_schedule_item", scheduleItemId: scheduleId, staffUserId: staffId, ...(category === undefined ? {} : { taskCategory: category }) };
    const r = await loadRoutes(db).capacity.POST(request(body, "POST"));
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json())); assert.equal(db.tables.project_activities[0].task_category, "Mapping"); protectedTables(db, before);
  }
  const db = mockDatabase(fixture()); const r = await loadRoutes(db).capacity.POST(request({ action: "assign_schedule_item", scheduleItemId: scheduleId, staffUserId: staffId, taskCategory: "Different legacy" }, "POST"));
  assert.equal(r.status, 400); assert.equal(writes(db).length, 0);
});

const planner = await read("components/StaffCapacityPlanner.js");
const tracker = await read("components/AdminProjectTracker.js");
const parser = createRequire(import.meta.url)("@babel/parser");
for (const source of [planner, tracker]) parser.parse(source, { sourceType: "module", plugins: ["jsx"] });
await check("admin corrective form exposes original choice plus only standard replacements", () => {
  assert.match(tracker, /originalCategory: entry\.activity_category \?\? ""/);
  assert.match(tracker, /<label>Activity category<select value=\{entryEditor\.activityCategory\}/);
  assert.match(tracker, /<option value=\{entryEditor\.originalCategory\}>/);
  assert.match(tracker, /STANDARD_WORK_CATEGORIES\.map\(\(category\)/);
  assert.match(tracker, /STANDARD_WORK_CATEGORIES\.map\(\(c\)/);
  assert.doesNotMatch(tracker, /<label>Activity category<input/);
  assert.match(planner, /modalInitialRef\.current\?\.taskCategory/);
  assert.match(planner, /STANDARD_WORK_CATEGORIES\.map\(\(category\)/);
  const editFunction = tracker.slice(tracker.indexOf("  const editEntry ="), tracker.indexOf("  const saveEntryEdit ="));
  let state;
  const ctx = vm.createContext({ setEntryEditor: (value) => { state = value; } });
  vm.runInContext(`${editFunction}\nthis.edit = editEntry;`, ctx);
  ctx.edit({ id: "entry", staff_name: "Staff", activity_category: "Desktop/Field plan", work_date: "2026-11-15", hours: 2 });
  assert.equal(state.originalCategory, "Desktop/Field plan"); assert.equal(state.activityCategory, "Desktop/Field plan");
  ctx.edit({ id: "entry", activity_category: null });
  assert.equal(state.originalCategory, ""); assert.equal(state.activityCategory, "");
});
await check("capacity editor requires a standard for new work but can retain original legacy values", async () => {
  const piece = planner.slice(planner.indexOf("  const saveUnassignedAssignment = async"), planner.indexOf("  const openManualTaskModal ="));
  const requests = [], errors = [];
  const initial = { scheduleItemId: scheduleId, activityId: "", projectId, staffUserId: staffId, title: "Schedule", taskCategory: "", budgetHours: "", milestone: false };
  const ctx = vm.createContext({ STANDARD_WORK_CATEGORIES, unassignedModal: { ...initial }, modalInitialRef: { current: { ...initial } },
    endpoint: "/api/admin/staff-capacity", session: { access_token: "test" },
    setModalBusy: () => {}, setModalError: (value) => errors.push(value), setUnassignedModal: () => {}, load: async () => {},
    fetch: async (url, options) => { requests.push({ url, body: JSON.parse(options.body) }); return Response.json({}); },
  });
  vm.runInContext(`${piece}\nthis.save = saveUnassignedAssignment;`, ctx);
  await ctx.save(); assert.equal(requests.length, 0); assert.match(errors.at(-1), /standard work category/i);
  ctx.unassignedModal.taskCategory = "Reporting"; await ctx.save(); assert.equal(requests[0].body.taskCategory, "Reporting");
  ctx.unassignedModal = { ...initial, scheduleItemId: "", activityId, taskCategory: "Mapping" };
  ctx.modalInitialRef.current = { ...ctx.unassignedModal };
  await ctx.save(); assert.equal(requests.at(-1).body.taskCategory, "Mapping");
  ctx.unassignedModal.taskCategory = ""; await ctx.save(); assert.equal(requests.length, 2); assert.match(errors.at(-1), /standard work category/i);
});
await check("calendar drag blocks missing category, retains legacy without sending it, and allows an explicit standard", async () => {
  const piece = planner.slice(planner.indexOf("  const dropActivity = async"), planner.indexOf("  // --- Staff: request unassigned work"));
  let requests = [], errors = [], dragged = [], reloads = 0;
  const ctx = vm.createContext({ STANDARD_WORK_CATEGORIES, mode: "admin", data: { canEdit: true }, DAY: 86400000, Date, String, Math,
    isNonWorkingDay: scheduling.isNonWorkingDay, shiftDate: (value, days) => new Date(new Date(`${value}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10),
    endpoint: "/api/admin/staff-capacity", session: { access_token: "test" }, setDraggedActivity: (v) => dragged.push(v), setError: (v) => errors.push(v), setModalError: () => {},
    fetch: async (url, options) => { requests.push({ url, body: JSON.parse(options.body) }); return Response.json({}); }, load: async () => { reloads++; },
  });
  vm.runInContext(`${piece}\nthis.drop = dropActivity;`, ctx);
  const event = { id: `schedule-${scheduleId}`, type: "schedule", projectId, title: "Schedule", startDate: "2026-11-16", endDate: "2026-11-16" };
  await ctx.drop(event, staffId, "2026-11-16"); assert.equal(requests.length, 0); assert.match(errors.at(-1), /choose a work category/i);
  await ctx.drop({ ...event, id: `activity-${activityId}`, type: "activity", taskCategory: "" }, staffId, "2026-11-16"); assert.equal(requests.length, 0);
  await ctx.drop({ ...event, id: `activity-${activityId}`, type: "activity", taskCategory: "Mapping" }, staffId, "2026-11-16");
  assert.equal(requests.length, 1); assert.equal(requests[0].body.taskCategory, undefined, "Existing legacy category is not rewritten on drag");
  await ctx.drop({ ...event, taskCategory: "Reporting" }, staffId, "2026-11-16");
  assert.equal(requests.length, 2); assert.equal(requests[1].body.taskCategory, "Reporting"); assert.equal(reloads, 2);
});
console.log(`Standard category admin paths: ${checks} groups passed offline.`);
