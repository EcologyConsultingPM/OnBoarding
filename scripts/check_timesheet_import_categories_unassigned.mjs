import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as XLSX from "xlsx";
import * as imports from "../lib/projectTimesheetImport.js";
import * as periods from "../lib/projectBudgetPeriods.js";
import * as reconciliation from "../lib/projectTimesheetReconciliation.js";
import { STANDARD_WORK_CATEGORIES } from "../lib/projectWorkCategories.js";
import { formatTrackerDate } from "../lib/projectTrackerDates.mjs";

// All database/auth/rate/RPC behavior below is an in-memory fixture: no live calls.
const root = new URL("..", import.meta.url);
const [apiSource, uiSource] = await Promise.all([
  readFile(new URL("app/api/admin/project-tracker-timesheet-import/route.js", root), "utf8"),
  readFile(new URL("components/AdminTimesheetImporter.js", root), "utf8"),
]);
const stripImports = (source) => source.replace(/^import[\s\S]*?;\s*$/gm, "");
const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const actor = id(1), staff = id(2), projectId = id(3), sourceId = id(4), otherProjectId = id(5);
const targets = ["General Project Management", "Fieldwork & Travel", "GIS/Mapping", "QA Review", "Desktop Research / Assessment", "Internal Meeting", "Other"];
const rules = [
  ["External consultation", targets[0]], ["Travel", targets[1]], ["GIS/Mapping", targets[2]],
  ["Review", targets[3]], ["Desktop / Field plan", targets[4]], ["Internal consultation", targets[5]],
  ["Quotes and tenders", targets[6]],
];
assert.deepEqual(imports.TIMESHEET_IMPORT_CANONICAL_CATEGORIES, targets);
for (const [source, target] of rules) {
  const variants = [source, `  ${source.toUpperCase().replaceAll(" ", "   ")}  `, source.replaceAll("/", " - ").replaceAll(" ", ".")];
  for (const variant of variants) {
    assert.equal(imports.resolveTimesheetImportCategory(variant, [source]), target, `${variant} must beat the configured legacy source category`);
    const configured = target.toUpperCase().replaceAll("&", " / ").replaceAll("/", " - ");
    // Configured names must not replace the exact shared standard labels.
    assert.equal(imports.resolveTimesheetImportCategory(variant, [configured, source]), target);
  }
}
assert.equal(imports.resolveTimesheetImportCategory(" QOUTES --- AND TENDERS ", []), "Other");
assert.equal(imports.resolveTimesheetImportCategory("Not approved", []), "");
assert.equal(imports.timesheetImportCategoryOptions(["qa review"]).filter((value) => imports.normaliseImportText(value) === "qa review").length, 1);

let tables, currentEntries, confirmed, rpcCalls, dataReads;
function reset() {
  currentEntries = [];
  confirmed = true;
  rpcCalls = [];
  dataReads = 0;
  tables = {
    projects: [
      { id: projectId, name: "Creek survey", client_name: "Shire", status: "active", deleted_at: null },
      { id: otherProjectId, name: "Other project", client_name: "Other client", status: "active", deleted_at: null },
    ],
    project_budget_sources: [{ id: sourceId, project_id: projectId, source_type: "original", source_name: "Original", approval_status: "approved" }],
    project_budget_allocations: targets.map((name, index) => ({ id: id(20 + index), project_id: projectId, budget_source_id: sourceId, allocation_name: name, allocation_code: name.toUpperCase().replace(/[^A-Z0-9]+/g, "_"), status: "active", staff_visible: true })),
    project_tracker_templates: [{ project_id: projectId, category_options: [...rules.map(([source]) => source), "general project management"] }],
    quote_draft_projects: [{ project_id: projectId, quote_id: id(6) }, { project_id: otherProjectId, quote_id: id(7) }],
    quote_drafts: [{ transferred_quote_id: id(6), project_number: "EC-1597" }, { transferred_quote_id: id(7), project_number: "1598" }],
  };
}
reset();
class Query {
  constructor(table) { this.table = table; this.filters = []; this.start = 0; this.end = 99999; }
  select() { return this; }
  eq(key, value) { this.filters.push((row) => row[key] === value); return this; }
  is(key, value) { this.filters.push((row) => (row[key] ?? null) === value); return this; }
  in(key, values) { this.filters.push((row) => values.includes(row[key])); return this; }
  gt(key, value) { this.filters.push((row) => Number(row[key]) > value); return this; }
  gte(key, value) { this.filters.push((row) => row[key] >= value); return this; }
  lte(key, value) { this.filters.push((row) => row[key] <= value); return this; }
  order() { return this; }
  range(start, end) { this.start = start; this.end = end; return this; }
  then(resolve) {
    const rows = this.table === "project_tracker_entries" ? currentEntries : tables[this.table] || [];
    return Promise.resolve({ data: rows.filter((row) => this.filters.every((filter) => filter(row))).slice(this.start, this.end + 1), error: null }).then(resolve);
  }
}
const admin = {
  from: (table) => { dataReads++; return new Query(table); },
  auth: { admin: { listUsers: async () => { dataReads++; return { data: { users: [{ id: staff, email: "staff@example.test", user_metadata: { full_name: "Alex Ng" } }] } }; } } },
  rpc: async (name, args) => {
    rpcCalls.push({ name, args });
    return { data: { success: true, importedCount: args.p_entries.length, totalHours: args.p_entries.reduce((sum, entry) => sum + entry.hours, 0), labourCharge: args.p_entries.reduce((sum, entry) => sum + entry.hours * entry.custom_data.import_expected_charge_rate, 0), allocationsRecalculated: args.p_entries.filter((entry) => entry.budget_allocation_id).length }, error: null };
  },
};
const access = { admin, user: { id: actor }, isAdmin: true };
const context = vm.createContext({
  ...imports, ...periods, ...reconciliation, Date, Response, Headers, Request, FormData, File,
  console, XLSX, createHash, randomUUID, Map, Set,
  requireSession: async () => access, requirePortalResource: async () => null,
  serverError: (error) => Response.json({ error: error.message }, { status: 400 }),
  trackerChargeRole: () => "Ecologist",
  loadTrackerChargeRates: async () => confirmed ? new Map(tables.projects.map((project) => [project.id, new Map([["Ecologist", project.id === projectId ? 180 : 240], ["Mileage", 1.25]])])) : new Map(),
});
vm.runInContext(stripImports(apiSource).replace(/export /g, "") + "\nthis.api = {normaliseRow, projectMatches, buildPreview, handleUpload, handleImport, POST};", context);
const row = (patch = {}) => ({ sourceRow: 2, workDate: "2026-11-05", staffName: "Alex Ng", clientName: "Shire", projectName: "Creek survey", projectNumber: "EC-1597", hours: 2, expenses: 25, km: 35, vehicle: "EC01", activityCategory: "Travel", sourceTask: "Travel", comments: "Fieldwork notes", ...patch });
const previewOne = async (input) => (await context.api.buildPreview(admin, [input])).rows[0];
const hasIssue = (row, code) => row.issues.some((issue) => issue.code === code);

for (const [source, target] of rules) {
  const actual = await previewOne(row({ activityCategory: source, sourceTask: source }));
  assert.equal(imports.normaliseImportText(actual.activityCategory), imports.normaliseImportText(target));
  assert.equal(actual.sourceTask, source);
  assert.equal(actual.isImportable, true);
  assert.equal(actual.budgetAssignment, "unassigned");
  assert.equal(actual.budgetSourceId, null);
  assert.equal(actual.budgetAllocationId, null);
  assert(actual.categoryOptions.includes(target) || actual.categoryOptions.includes(target.toLowerCase()));
}
assert.equal((await previewOne(row({ activityCategory: "qoutes and tenders" }))).activityCategory, "Other");
assert.equal((await previewOne(row({ activityCategory: "  external---CONSULTATION  " }))).activityCategory, "General Project Management");
const implicit = await previewOne(row());
assert.equal(implicit.budgetAssignment, "unassigned", "A missing assignment mode cannot auto-select a matching allocation");
assert.equal((await previewOne(implicit)).budgetAssignment, "unassigned");
assert.equal((await context.api.handleImport(access, { rows: [implicit], fileName: "weekly.xls" })).status, 201);
assert.equal(rpcCalls.at(-1).args.p_entries[0].custom_data.budget_assignment, "unassigned");

// Job# takes priority over another real project's exact name and client.
let actual = await previewOne(row({ projectNumber: " ec / 1597 ", projectName: "Other project", clientName: "Other client" }));
assert.equal(actual.projectId, projectId);
assert.equal(actual.chargeRate, 180);
assert(actual.warnings.some((warning) => warning.includes("Client job")));
assert(actual.warnings.some((warning) => warning.includes("client name")));
actual = await previewOne(row({ projectName: "Outdated name" }));
assert.equal(actual.projectId, projectId);
assert(actual.warnings.some((warning) => warning.includes("Job# is primary")));
actual = await previewOne(row({ projectNumber: "9999" }));
assert.equal(actual.projectId, "");
assert(hasIssue(actual, "unmatched_project"));
assert.equal((await previewOne(row({ projectNumber: "---" }))).projectId, "", "A supplied unusable number must not fall back to a name");
tables.quote_drafts[1].project_number = "EC1597";
actual = await previewOne(row());
assert.equal(actual.projectId, "");
assert(hasIssue(actual, "ambiguous_project"));
reset();
actual = await previewOne(row({ projectNumber: "" }));
assert.equal(actual.projectId, projectId, "No-number files retain unique-name matching");
actual = await previewOne(row({ projectId: otherProjectId, projectName: "Old source name", budgetAssignment: "unassigned" }));
assert.equal(actual.projectId, otherProjectId, "Explicit administrator resolution is allowed");
assert(actual.warnings.some((warning) => warning.includes("Source Job# differs")));
assert(actual.warnings.some((warning) => warning.includes("Client job")));
assert(actual.warnings.some((warning) => warning.includes("client name")));
tables.quote_drafts[0].project_number = "1597";
assert.equal((await previewOne(row({ projectNumber: 1597 }))).projectId, projectId, "Numeric spreadsheet Job# cells match their registered number");

// Exercise the real XLS reader and original eleven headers with verbatim Task/Notes.
reset();
const headings = ["Date", "Employee", "Client", "Job#", "Client job", "Hours", "Expenses", "Kms", "Vehicle", "Task", "Notes"];
const sourceTask = "  DESKTOP / Field plan  ", notes = "  Original Notes: access / habitat; retain punctuation.  ";
const workbook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headings, ["5/11/2026", "Alex Ng", "Shire", "EC-1597", "Outdated client job", 2, 25, 35, "EC01", sourceTask, notes]]), "Weekly");
const form = new FormData();
form.append("file", new File([XLSX.write(workbook, { type: "buffer", bookType: "biff8" })], "weekly.xls"));
const uploaded = await (await context.api.handleUpload(new Request("https://example.test/import", { method: "POST", body: form }))).json();
assert.deepEqual(uploaded.headers, headings);
const mapped = imports.mapRawTimesheetRows(uploaded.rawRows, imports.inferTimesheetColumnMap(uploaded.headers));
assert.equal(mapped[0].sourceTask, sourceTask);
assert.equal(mapped[0].comments, notes);
actual = await previewOne({ ...mapped[0], budgetAssignment: "unassigned", budgetSourceId: null, budgetAllocationId: null });
for (let index = 0; index < 3; index += 1) {
  actual = await previewOne(JSON.parse(JSON.stringify(actual)));
  assert.equal(actual.budgetAssignment, "unassigned");
  assert.equal(actual.budgetSourceId, null);
  assert.equal(actual.budgetAllocationId, null);
  assert.equal(actual.sourceTask, sourceTask);
  assert.equal(actual.comments, notes);
  assert.equal(actual.activityCategory, "Desktop Research / Assessment");
}
const unassignedPreview = await context.api.buildPreview(admin, [actual]);
assert.equal(unassignedPreview.summary.unassigned, 1);
assert.equal(unassignedPreview.summary.unassignedReady, 1);
assert.equal(unassignedPreview.summary.unassignedReadyHours, 2);
assert.equal(unassignedPreview.summary.totalHours, 2);
assert.equal(unassignedPreview.summary.totalCharge, 360 + 35 * 1.25, "Labour plus configured job mileage");
assert.equal(unassignedPreview.reconciliation[0].newHours, 2);
assert.equal((await context.api.handleImport(access, { rows: [actual], fileName: "weekly.xls" })).status, 201);
let entry = rpcCalls.at(-1).args.p_entries[0];
assert.equal(rpcCalls.at(-1).name, "ec_import_weekly_timesheets_reviewed");
assert.equal(entry.budget_source_id, null);
assert.equal(entry.budget_allocation_id, null);
assert.equal(entry.custom_data.budget_assignment, "unassigned");
assert.equal(entry.custom_data.import_source_task, sourceTask);
assert.equal(entry.activity_information, notes);
assert.equal(entry.custom_data.import_source_notes, notes, "Original Notes survive any RPC whitespace normalization");
assert.equal(entry.custom_data.import_source_project_number, "EC-1597");
assert.equal(entry.custom_data.import_source_project_name, "Outdated client job");
assert.equal(entry.custom_data.import_source_client, "Shire");
assert.equal(entry.custom_data.expenses, 25);
assert.equal(entry.custom_data.vehicle, "EC01");
assert.equal(entry.custom_data.import_expected_charge_rate, 180);
assert.equal(entry.entered_by_admin_id, actor);

// A missing canonical target is available without changing templates or legacy allocations.
reset();
tables.project_tracker_templates[0].category_options = rules.map(([source]) => source);
tables.project_budget_allocations = [{ id: id(20), project_id: projectId, budget_source_id: sourceId, allocation_name: "Travel", status: "active", staff_visible: true }];
const untouched = JSON.stringify(tables);
actual = await previewOne(row());
assert.equal(actual.activityCategory, "Fieldwork & Travel");
assert.equal(actual.allocationOptions.length, 0, "No allocation is offered or selected by the importer");
assert.equal(actual.budgetAssignment, "unassigned");
assert(actual.isImportable);
assert.deepEqual(Array.from(actual.categoryOptions), STANDARD_WORK_CATEGORIES, "The dropdown contains only exact shared categories");
assert(!actual.categoryOptions.includes("Travel"), "A legacy allocation is not added to the dropdown");
assert.equal(JSON.stringify(tables), untouched, "Importer must not modify project templates or source data");
assert(hasIssue(await previewOne(row({ activityCategory: "Not approved", budgetAssignment: "unassigned" })), "unmatched_category"));

// Any old assignment or stale reference is rejected before import data reads or writes.
reset();
const invalidAssignments = [
  { budgetAssignment: "assigned" },
  { budgetAssignment: "assigned", budgetSourceId: sourceId, budgetAllocationId: id(21) },
  { budgetAssignment: "not-an-assignment" },
  { budgetAllocationId: "invalid-id" }, { budgetSourceId: id(999) },
  { budgetAssignment: "unassigned", budgetSourceId: sourceId },
  { budgetAssignment: "unassigned", budgetAllocationId: id(21) },
];
const request = (action, rows) => new Request("https://example.test/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, rows, selectedOnly: true }) });
for (const patch of invalidAssignments) {
  const badRows = [row(), row({ ...patch, sourceRow: 3, duplicateDecision: "skip" })];
  const beforeReads = dataReads, beforeRpc = rpcCalls.length;
  for (const action of ["preview", "import"]) {
    const response = await context.api.POST(request(action, badRows));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Row 2:.*must be unassigned.*Remove any budget source\/allocation IDs/i);
  }
  assert.equal((await context.api.handleImport(access, { rows: badRows })).status, 400);
  await assert.rejects(context.api.buildPreview(admin, badRows), /must be unassigned/);
  assert.equal(dataReads, beforeReads, "Invalid assignment cannot trigger import data reads");
  assert.equal(rpcCalls.length, beforeRpc, "Invalid assignment cannot call the atomic import RPC");
}
for (const patch of [{}, { budgetAssignment: null, budgetSourceId: null, budgetAllocationId: null }, { budgetAssignment: "", budgetSourceId: "", budgetAllocationId: "  " }, { budgetAssignment: "unassigned" }]) {
  const safe = await previewOne(row(patch));
  assert(safe.isImportable);
  assert.equal(safe.budgetAssignment, "unassigned");
  assert.equal(safe.budgetSourceId, null);
  assert.equal(safe.budgetAllocationId, null);
}
tables.project_budget_sources = [];
tables.project_budget_allocations = [];
assert((await previewOne(row())).isImportable, "An unassigned import does not require budget sources or allocations");

// Confirmed job rates and valid dates remain mandatory for either assignment mode.
reset();
confirmed = false;
for (const assignment of ["", "unassigned"]) {
  actual = await previewOne(row({ budgetAssignment: assignment }));
  assert(hasIssue(actual, "missing_project_rates"));
  assert.equal(actual.isImportable, false);
  const before = rpcCalls.length;
  assert.equal((await context.api.handleImport(access, { rows: [actual] })).status, 409);
  assert.equal(rpcCalls.length, before);
}
confirmed = true;
actual = await previewOne(row({ budgetAssignment: "unassigned" }));
assert.equal((await context.api.handleImport(access, { rows: [{ ...actual, chargeRate: 999 }] })).status, 409);
assert(hasIssue(await previewOne(row({ workDate: "invalid", budgetAssignment: "unassigned" })), "invalid_date"));

// Historical assigned entries still participate in exact duplicate review.
reset();
const asUnassigned = await previewOne(row({ budgetAssignment: "unassigned" }));
const asAssigned = { ...asUnassigned, budgetAssignment: "assigned", budgetSourceId: sourceId, budgetAllocationId: id(21) };
assert.equal(imports.timesheetDuplicateKey(asAssigned), imports.timesheetDuplicateKey(asUnassigned));
assert.equal(reconciliation.timesheetCoreKey(asAssigned), reconciliation.timesheetCoreKey(asUnassigned));
const existing = { id: id(50), project_id: projectId, staff_user_id: staff, work_date: "2026-11-05", activity_category: "Fieldwork & Travel", activity_information: "Fieldwork notes", hours: 2, custom_data: { km: 35, budget_assignment: "assigned" }, budget_source_id: sourceId, budget_allocation_id: id(21), updated_at: "2026-11-06T00:00:00Z" };
for (const existingAssignment of ["assigned", "unassigned"]) {
  currentEntries = [{ ...existing, custom_data: { ...existing.custom_data, budget_assignment: existingAssignment } }];
  for (const input of [asUnassigned, { ...asUnassigned, budgetAssignment: "", budgetSourceId: null, budgetAllocationId: null }]) {
    actual = await previewOne(input);
    assert(hasIssue(actual, "duplicate_existing"));
    assert(actual.isSkipped);
    assert.equal((await context.api.handleImport(access, { rows: [{ ...actual, duplicateDecision: "separate", duplicateReason: "Trying to bypass an exact duplicate" }] })).status, 409);
  }
}
currentEntries = [];
let preview = await context.api.buildPreview(admin, [asUnassigned, { ...asUnassigned, sourceRow: 3 }]);
assert(hasIssue(preview.rows[1], "duplicate_file"));
assert.equal(preview.summary.ready, 1);
// Different hours are distinct; notes and kilometres do not defeat four-field matches.
currentEntries = [{ ...existing, hours: 1, activity_information: "Prior work" }];
const differentHours = await previewOne(asUnassigned);
assert.equal(differentHours.isImportable, true);
assert.equal((await context.api.handleImport(access, { rows: [differentHours], selectedOnly: true })).status, 201);
currentEntries = [{ ...existing, activity_information: "Different notes", custom_data: { km: 99 } }];
actual = await previewOne(asUnassigned);
assert.equal(actual.isSkipped, true);
assert.equal(actual.hasMatchingDuplicate, true);
assert.equal((await context.api.handleImport(access, { rows: [actual], selectedOnly: true })).status, 409);
currentEntries = [];
preview = await context.api.buildPreview(admin, [asUnassigned, { ...asUnassigned, sourceRow: 3, hours: 1, comments: "Separate hours" }]);
assert(preview.rows.every((item) => item.isImportable));

// Execute the real component's event handlers with controlled hook state and the
// real preview/import route, while all DB and auth calls remain fixture-only.
const swc = createRequire(import.meta.url)("next/dist/build/swc");
const compiled = await swc.transform(stripImports(uiSource).replace("export default function", "function") + "\nglobalThis.ui={inputRowPayload,patchImportRow,ensureUnassignedPreview,AdminTimesheetImporter};", { jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "classic" } } }, module: { type: "commonjs" } });
let cursor=0, tree, refreshCount=0; const calls=[]; const icon=()=>null;
reset();
const review=await context.api.buildPreview(admin,[row({sourceRow:2,budgetAssignment:'unassigned'}),row({sourceRow:3,workDate:'2026-11-06',budgetAssignment:'unassigned'}),row({sourceRow:4,workDate:'2026-11-07',budgetAssignment:'unassigned'}),row({sourceRow:5,workDate:'2026-11-08',budgetAssignment:'unassigned',activityCategory:'Old custom task',sourceTask:'Old custom task'})]);
const slots=[{value:uploaded},{value:imports.inferTimesheetColumnMap(headings)},{value:review.rows},{value:review},{value:true},{value:new Set()},{value:[]},{value:'review'},{value:0},{value:''},{value:''},{value:'all'},{value:'date'},{value:null}];
const interaction=vm.createContext({React:{createElement:(type,props,...children)=>({type,props:{...props,children}}),Fragment:Symbol('Fragment')},...imports,Intl,Number,Date,Set,Map,console,AlertTriangle:icon,ArrowDownUp:icon,CheckCircle2:icon,FileSpreadsheet:icon,Loader2:icon,Upload:icon,X:icon,
  formatTrackerDate,
  useMemo:fn=>fn(),useRef:initial=>{const i=cursor++; if(!slots[i]) slots[i]={current:initial}; return slots[i];},useState:initial=>{const i=cursor++; if(!slots[i]) slots[i]={value:typeof initial==='function'?initial():initial}; return [slots[i].value,next=>{slots[i].value=typeof next==='function'?next(slots[i].value):next;}];},
  fetch:async(_url,options)=>{const body=JSON.parse(options.body);calls.push(body); if(body.action==='preview') return Response.json(await context.api.buildPreview(admin,body.rows)); const response=await context.api.handleImport(access,body); if(response.ok){for(const entry of rpcCalls.at(-1).args.p_entries)currentEntries.push({...entry,id:id(100+currentEntries.length),updated_at:'2026-11-10T00:00:00Z'});}return response;}
});
vm.runInContext(compiled.code,interaction);
function render(){cursor=0;tree=interaction.ui.AdminTimesheetImporter({session:{access_token:'fixture'},onImported:async()=>{refreshCount++;}});}
function nodes(type){const out=[];function visit(n){if(Array.isArray(n))return n.forEach(visit);if(!n||typeof n!=='object')return;if(n.type===type)out.push(n);visit(n.props?.children);}visit(tree);return out;}
const settle=async()=>{for(let n=0;n<60;n++){await new Promise(resolve=>setImmediate(resolve));if(!slots[10].value) return;}throw new Error('UI operation did not finish');};
function categoryValues(rowNumber){const select=nodes('select').find(n=>n.props['aria-label']===`Activity category for source row ${rowNumber}`);const values=[];function visit(n){if(Array.isArray(n))return n.forEach(visit);if(!n||typeof n!=='object')return;if(n.type==='option'&&n.props.value)values.push(n.props.value);visit(n.props?.children);}visit(select);return values;}
render(); assert(!nodes('th').some(n=>n.props.children.includes('Budget allocation')),'No allocation column');
assert(!nodes('select').some(n=>String(n.props['aria-label']||'').includes('Budget allocation')),'No allocation selector');
assert(!nodes('select').some(n=>n.props.id==='ati-budget-mode'),'No file-wide allocation mode');
assert.deepEqual(categoryValues(2),STANDARD_WORK_CATEGORIES,'Actual review selector has only the exact standard labels');
assert.deepEqual(categoryValues(5),[...STANDARD_WORK_CATEGORIES,'Old custom task'],'Only the current unknown value is retained so it cannot silently disappear');
assert(hasIssue(slots[3].value.rows[3],'unmatched_category'));
assert.equal(slots[3].value.rows[3].isImportable,false);
let category=nodes('select').find(n=>n.props['aria-label']==='Activity category for source row 2');
category.props.onChange({target:{value:'Desktop Research / Assessment'}});await settle();render();
assert.equal(slots[3].value.rows[0].activityCategory,'Desktop Research / Assessment');
assert.equal(slots[3].value.rows[0].sourceTask,'Travel');
let project=nodes('select').find(n=>n.props['aria-label']==='Project for source row 2');
project.props.onChange({target:{value:otherProjectId}});await settle();render();
assert(slots[3].value.rows.every(r=>r.projectId===otherProjectId),'Explicit project applies to every remaining row');
assert(slots[3].value.rows.every(r=>r.chargeRate===240),'Rates follow explicitly selected project');
assert.equal(slots[3].value.rows[0].activityCategory,'Desktop Research / Assessment','Manual override survives project switch');
assert.deepEqual(categoryValues(2),STANDARD_WORK_CATEGORIES,'Switching project cannot append template or allocation choices');
let checkFile=nodes('button').find(n=>n.props.children.some(x=>typeof x==='string'&&x.includes('Check file')));assert(checkFile);checkFile.props.onClick();await settle();render();
assert.equal(slots[3].value.rows[0].activityCategory,'Desktop Research / Assessment','Manual override survives a repeated preview');
const visibleDates=()=>nodes('input').filter(n=>n.props.type==='date').map(n=>n.props.defaultValue);
assert.deepEqual(visibleDates(),['2026-11-08','2026-11-07','2026-11-06','2026-11-05'],'Review dates sort newest first while native inputs retain ISO values');
let hours=nodes('input').find(n=>n.props['aria-label']==='Hours for source row 2');hours.props.onBlur({target:{value:'2.5'}});await settle();render();assert.equal(slots[3].value.rows[0].hours,2.5);
let rowButton=nodes('button').find(n=>n.props.children.includes('Review completed') && n.props.onClick && !n.props.disabled);assert(rowButton);rowButton.props.onClick();await settle();render();
let imported=calls.filter(x=>x.action==='import');assert.equal(imported.length,1);assert.equal(imported[0].selectedOnly,true);assert.deepEqual(imported[0].rows.map(x=>x.sourceRow),[4]);assert.equal(refreshCount,1);assert.deepEqual(slots[3].value.rows.map(x=>x.sourceRow),[2,3,5]);
assert.equal(imported[0].rows[0].activityCategory,'Fieldwork & Travel','Completion uses the reviewed canonical category');
for(const idNum of [3,2]){let check=nodes('input').find(n=>n.props['aria-label']===`Select source row ${idNum}`);assert(check && !check.props.disabled);check.props.onChange();render();}
let bulk=nodes('button').find(n=>String(n.props.children.join('')).includes('Review completed (2 selected)'));assert(bulk && !bulk.props.disabled);bulk.props.onClick();await settle();render();
imported=calls.filter(x=>x.action==='import');assert.deepEqual(imported[1].rows.map(x=>x.sourceRow),[2,3]);assert.equal(refreshCount,2);assert.deepEqual(slots[3].value.rows.map(x=>x.sourceRow),[5]);assert.equal(slots[6].value.length,3);
assert.equal(imported[1].rows.find(x=>x.sourceRow===2).activityCategory,'Desktop Research / Assessment','Bulk completion retains the manual category override');
category=nodes('select').find(n=>n.props['aria-label']==='Activity category for source row 5');category.props.onChange({target:{value:'Other'}});await settle();render();
assert.deepEqual(categoryValues(5),STANDARD_WORK_CATEGORIES);assert.equal(slots[3].value.rows[0].sourceTask,'Old custom task');assert.equal(slots[3].value.rows[0].activityCategory,'Other');
rowButton=nodes('button').find(n=>n.props.children.includes('Review completed')&&n.props.onClick&&!n.props.disabled);assert(rowButton);rowButton.props.onClick();await settle();render();
imported=calls.filter(x=>x.action==='import');assert.equal(imported.length,3);assert.equal(imported[2].rows[0].activityCategory,'Other');assert.equal(imported[2].rows[0].sourceTask,'Old custom task');assert.equal(refreshCount,3);assert.equal(slots[3].value.rows.length,0);
const patched=interaction.ui.patchImportRow(asAssigned,{projectId:otherProjectId,budgetAssignment:'assigned',budgetAllocationId:id(21),budgetSourceId:sourceId});
assert.equal(patched.budgetAssignment,'unassigned');assert.equal(patched.budgetAllocationId,null);assert.equal(patched.budgetSourceId,null);
const serialized=interaction.ui.inputRowPayload(asAssigned);
assert.equal(serialized.budgetAssignment,'unassigned');assert.equal(serialized.budgetSourceId,null);assert.equal(serialized.budgetAllocationId,null);
assert.throws(()=>interaction.ui.ensureUnassignedPreview({rows:[asAssigned]}),/did not confirm unassigned/);
for(const call of calls) for(const sent of call.rows){assert.equal(sent.budgetAssignment,'unassigned');assert.equal(sent.budgetSourceId,null);assert.equal(sent.budgetAllocationId,null);}
for(const rpc of rpcCalls) for(const saved of rpc.args.p_entries){assert.equal(saved.budget_source_id,null);assert.equal(saved.budget_allocation_id,null);assert.equal(saved.custom_data.budget_assignment,'unassigned');assert.equal(saved.custom_data.import_expected_charge_rate,240);}
assert(uiSource.includes('updateRow("all", { projectId: event.target.value })'));
assert(uiSource.includes('Choosing a project applies it to every row'));assert(uiSource.includes('projectOption?.categoryOptions?.length ? projectOption.categoryOptions : row.categoryOptions'));
assert(apiSource.includes('budget_assignment: row.budgetAssignment'));assert(apiSource.includes('import_source_task: row.sourceTask'));assert(apiSource.includes('rpc("ec_import_weekly_timesheets_reviewed"'));
console.log('Importer policy and interaction checks passed: seven mappings, explicit unassigned imports, job matching, four-field duplicates, project and row edits, rates, single and bulk completion, partial batches and refresh.');
