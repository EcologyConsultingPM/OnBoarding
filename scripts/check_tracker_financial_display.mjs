import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

// Offline only: compile actual JSX, render with mocked hooks/API, and inspect
// real export files. No credentials, database, network or application writes.
const require = createRequire(import.meta.url);
const swc = require("next/dist/build/swc");
const XLSX = require("xlsx");
const docx = require("docx");
const pdfLib = require("pdf-lib");
const JSZip = require("jszip");
const root = new URL("../", import.meta.url);
async function compile(file, globals) {
  const source = await readFile(new URL(file, root), "utf8");
  const compiled = await swc.transform(source, { filename: file, jsc: { parser: { syntax: "ecmascript", jsx: true }, target: "es2022", transform: { react: { runtime: "classic", pragma: "createElement" } } }, module: { type: "es6" } });
  return compiled.code.replace(/^import[^\n]*\n/gm, "").replace(/^export default /gm, "").replace(/^export /gm, "") + `\nglobalThis.exposed = { ${globals.join(", ")} };`;
}
const downloads = [];
// pdf-lib validates arrays with host-realm instanceof; normalize the JSX VM's page size.
const PDFDocument = { async create() { const pdf = await pdfLib.PDFDocument.create(); const addPage = pdf.addPage.bind(pdf); pdf.addPage = (size) => addPage(Array.from(size)); return pdf; } };
const exportContext = vm.createContext({ Intl, Blob, console, URL: { createObjectURL(blob) { downloads.push(blob); return "blob:offline"; }, revokeObjectURL() {} }, document: { body: { appendChild() {} }, createElement() { return { click() {}, remove() {} }; } }, setTimeout() {}, ...docx, ...pdfLib, PDFDocument, XLSX });
vm.runInContext(await compile("components/ProjectTrackerExport.js", ["financialNumber", "money", "financialSpend", "financialRemaining", "financialNotes", "financialScopeNote", "overviewRows", "flattenAllocations", "createExcel", "createWord", "createPdf"]), exportContext);
const helpers = exportContext.exposed;
assert.equal(helpers.money(null), "Unavailable");
assert.equal(helpers.money(undefined), "Unavailable");
assert.equal(helpers.money(""), "Unavailable");
assert.equal(helpers.money(0), "$0");
assert.equal(helpers.money(-200), "-$200");
assert.equal(helpers.money(0.49), "$0.49");
assert.equal(helpers.money(-0.01), "-$0.01");
assert.equal(helpers.money([]), "Unavailable");
assert.equal(helpers.financialSpend({ chargeOutSpend: 123, chargeOutSpendComplete: false }), null, "Incomplete flag overrides an inconsistent number.");
assert.equal(helpers.financialRemaining({ chargeOutSpend: null, remainingBudget: 1000 }), null, "Never show a stale balance when spend is unavailable.");

const makeProject = (id, name, changes = {}) => ({
  id, name, clientName: "Offline client", status: "Active", health: "Watch", healthReasons: [], teamCount: 1, trackerVisible: true, taskCompletion: 25, description: "", sources: [{ id: "source", source_name: "Accepted", source_code: "ORG", source_type: "original", approval_status: "approved", allocations: [{ id: "allocation", allocation_name: "Survey", allocation_code: "SVY", allocation_value: 1000, charge_out_spend: 999, internal_cost: 55, allocation_hours: 10, hours_consumed: 4, threshold_percent: 80, health: "watch" }] }], activitySummary: { paused: 0, overdue: 0, atRiskAllocations: 0, watchAllocations: 0 }, entrySummary: { count: 3, submittedHours: 12, approvedHours: 10, awaitingHours: 2, all: [] }, activityPosition: [],
  financials: { originalBudget: 1000, variationBudget: 0, overallBudget: 1000, chargeOutSpend: null, chargeOutSpendKnown: 350, chargeOutSpendComplete: false, remainingBudget: null, internalCost: 800, estimatedProfit: 200, budgetHours: 10, usedHours: 12, remainingHours: -2, utilisationPercent: 120, historicalUsedHours: 4, historicalChargeOutSpend: null, historicalActuals: { count: 1 }, timesheetActuals: { unpricedLabourCount: 2, invalidMileageCount: 1, currentRateFallbackCount: 1, currentRateFallbackHours: 3 }, unassigned: { count: 1, hours: 2, chargeOutSpend: null, internalCost: 150 } },
  ...changes,
});
const incomplete = makeProject("a", "Inland survey");
const complete = makeProject("b", "Coastal survey", { health: "On Track", financials: { ...incomplete.financials, chargeOutSpend: 1200, chargeOutSpendKnown: 1200, chargeOutSpendComplete: true, remainingBudget: -200, historicalChargeOutSpend: 500, timesheetActuals: { unpricedLabourCount: 0, invalidMileageCount: 0, currentRateFallbackCount: 0 }, unassigned: { count: 0, hours: 0, chargeOutSpend: 0, internalCost: 0 } } });
const empty = makeProject("c", "Empty survey", { sources: [], entrySummary: { count: 0, submittedHours: 0, approvedHours: 0, awaitingHours: 0, all: [] }, financials: { ...complete.financials, chargeOutSpend: 0, chargeOutSpendKnown: 0, remainingBudget: 1000, internalCost: 0, estimatedProfit: 1000, usedHours: 0, remainingHours: 10, utilisationPercent: 0, historicalActuals: { count: 0 }, historicalUsedHours: 0, historicalChargeOutSpend: 0 } });
assert.match(helpers.financialNotes(incomplete)[0], /Inland survey:.*2 unpriced labour entries; 1 entry has invalid recorded mileage rates/);
assert.match(helpers.financialNotes(incomplete)[0], /Confirm Charge-out Rates in Project Operations/);
assert.match(helpers.financialNotes(incomplete)[0], /Known subtotal \(incomplete\): \$350/);
assert.match(helpers.financialNotes(incomplete)[1], /current confirmed project role rate.*3 hours.*not historical rate snapshots/);
assert.equal(helpers.financialNotes(complete).length, 0);
assert.equal(helpers.financialNotes(empty).length, 0);
const unknown = makeProject("unknown", "Unknown survey", { financials: { chargeOutSpend: null } });
assert.match(helpers.financialNotes(unknown)[0], /Unpriced labour count unavailable; invalid mileage count unavailable/);
const unverified = makeProject("legacy", "Legacy survey", { financials: { ...complete.financials, budgetBasis: "legacy_unverified" } });
const unavailableBudget = makeProject("unavailable", "Unavailable survey", { financials: { ...complete.financials, budgetBasis: "unavailable", overallBudget: null, remainingBudget: null } });
const incompleteBudget = makeProject("partial", "Partial survey", { financials: { ...complete.financials, budgetBasis: "approved_sources_incomplete", overallBudget: null, remainingBudget: null } });
assert.match(helpers.financialNotes(unverified).join(" "), /project-register budget is unverified/);
assert.match(helpers.financialNotes(unavailableBudget).join(" "), /approved budget or hours are unavailable or incomplete/);
assert.match(helpers.financialNotes(incompleteBudget).join(" "), /approved budget or hours are unavailable or incomplete/);
assert.match(helpers.overviewRows([unverified])[0]["Financial Notes"], /budget is unverified/);
for (const component of ["components/AdminProjectTracker.js", "components/ProjectHealthReport.js"]) {
  const context = vm.createContext({ Intl });
  vm.runInContext(await compile(component, ["financialNumber", "money", "financialSpend", "financialRemaining", "financialNotes", "financialScopeNote"]), context);
  const actual = context.exposed;
  for (const project of [incomplete, complete, empty, unknown, unverified, unavailableBudget, incompleteBudget]) {
    assert.equal(JSON.stringify(actual.financialNotes(project)), JSON.stringify(helpers.financialNotes(project)), `${component} warning parity`);
    assert.equal(actual.financialSpend(project.financials), helpers.financialSpend(project.financials));
    assert.equal(actual.financialRemaining(project.financials), helpers.financialRemaining(project.financials));
  }
  for (const amount of [null, "", 0, 0.49, -0.01, -200]) assert.equal(actual.money(amount), helpers.money(amount), `${component} money parity`);
  assert.equal(actual.financialScopeNote, helpers.financialScopeNote);
}
const [incompleteRow, completeRow, emptyRow] = helpers.overviewRows([incomplete, complete, empty]);
assert.equal(incompleteRow["Charge-out Spend (AUD)"], "Unavailable");
assert.equal(incompleteRow["Remaining Budget (AUD)"], "Unavailable");
assert.equal(incompleteRow["Known Charge-out Subtotal (incomplete) (AUD)"], 350);
assert.equal(incompleteRow["Recorded Hours"], 12);
assert.equal(completeRow["Remaining Budget (AUD)"], -200);
assert.equal(emptyRow["Charge-out Spend (AUD)"], 0);
assert.equal(helpers.flattenAllocations(incomplete)[0]["Cached Charge-out Spend (AUD)"], 999);
const nullAllocation = structuredClone(incomplete); nullAllocation.sources[0].allocations[0].charge_out_spend = null;
assert.equal(helpers.flattenAllocations(nullAllocation)[0]["Cached Charge-out Spend (AUD)"], "Unavailable");

const iconNames = "ArrowLeft BarChart3 CheckCircle2 ClipboardList FileSpreadsheet FolderCog Loader2 Pencil Plus Trash2 UsersRound ShieldAlert ChevronDown ChevronUp AlertCircle AlertTriangle ChevronRight ListFilter WalletCards".split(" ");
const icons = Object.fromEntries(iconNames.map((name) => [name, `icon-${name}`]));
const settle = () => new Promise((resolve) => setImmediate(resolve));
function harness(code, props = {}) {
  let cursor = 0, effects = [], tree, currentProps = props;
  const slots = [], requests = [];
  const window = { localStorage: { getItem() { return ""; }, setItem() {}, removeItem() {} }, addEventListener() {}, removeEventListener() {}, setInterval() { return 1; }, clearInterval() {}, setTimeout() { return 2; }, clearTimeout() {} };
  const context = vm.createContext({ ...helpers, ...icons, console, Intl, AbortController, window, setInterval() { return 1; }, clearInterval() {}, setTimeout() { return 2; }, clearTimeout() {}, document: { visibilityState: "visible", hidden: false, addEventListener() {}, removeEventListener() {} }, React: { Fragment: "fragment" }, styles: new Proxy({}, { get: (_target, key) => key }), PROJECT_SOURCES_CHANGED: "changed", STANDARD_WORK_CATEGORIES: [], budgetPeriodLabel: () => "", monthBudgetPeriod: () => ({}), serviceMonthForSource: () => "", ProjectTrackerExport: "export", AdminTimesheetImporter: "importer", ProjectRoleCostOverview: "role-cost", useAuth: () => ({ session: { access_token: "fixture", user: { id: "synthetic-admin" } }, isAdmin: true }), createElement: (type, attributes, ...children) => ({ type, props: { ...(attributes || {}), children } }), useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { value: typeof initial === "function" ? initial() : initial }; return [slots[index].value, (next) => { slots[index].value = typeof next === "function" ? next(slots[index].value) : next; }]; }, useRef(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { value: { current: initial } }; return slots[index].value; }, useCallback(fn, deps) { const index = cursor++; const previous = slots[index]; if (!previous || deps.some((value, i) => value !== previous.deps[i])) slots[index] = { deps, value: fn }; return slots[index].value; }, useMemo(fn) { return fn(); }, useEffect(callback, deps) { const index = cursor++; const previous = slots[index]; if (!previous || !deps || deps.some((value, i) => value !== previous.deps[i])) effects.push(() => { previous?.cleanup?.(); slots[index] = { deps, cleanup: callback() }; }); }, fetch(url, init) { return new Promise((resolve) => requests.push({ url, init, respond: (body) => resolve(Response.json(body)) })); } });
  vm.runInContext(code, context);
  const render = () => { cursor = 0; tree = context.exposed.Component(currentProps); const pending = effects; effects = []; pending.forEach((fn) => fn()); return tree; };
  const expanded = (node) => {
    if (Array.isArray(node)) return node.map(expanded);
    if (!node || typeof node !== "object") return node;
    if (typeof node.type === "function") return expanded(node.type(node.props));
    return { ...node, props: { ...node.props, children: expanded(node.props.children) } };
  };
  const nodes = (predicate) => { const found = []; const walk = (node) => { if (Array.isArray(node)) return node.forEach(walk); if (!node || typeof node !== "object") return; if (predicate(node)) found.push(node); walk(node.props.children); }; walk(expanded(tree)); return found; };
  const textOf = (node) => Array.isArray(node) ? node.map(textOf).join(" ") : node && typeof node === "object" ? textOf(node.props.children) : typeof node === "string" || typeof node === "number" ? String(node) : "";
  const text = () => textOf(expanded(tree)).replace(/\s+/g, " ").trim();
  render();
  return { render, nodes, text, textOf, requests };
}
const trackerCode = await compile("components/AdminProjectTracker.js", ["AdminProjectTracker: AdminProjectTracker"]);
const reportCode = await compile("components/ProjectHealthReport.js", ["ProjectHealthReport: ProjectHealthReport"]);
const workCode = await compile("components/ProjectTrackerMiniOverview.js", ["usePortfolioWork", "PortfolioActivityList"]);
// The exposed key is normalized to Component for the shared harness.
const trackerHarnessCode = trackerCode.replace("{ AdminProjectTracker: AdminProjectTracker }", "{ Component: AdminProjectTracker }");
const reportHarnessCode = workCode + "\n" + reportCode.replace("{ ProjectHealthReport: ProjectHealthReport }", "{ Component: ProjectHealthReport }");
async function loadUI(code, projects, props) {
  const ui = harness(code, props);
  const work = ui.requests.find((request) => request.url.includes("mini-overview"));
  assert.equal(ui.requests.length, props?.view === "portfolio" ? 2 : 1);
  if (work) {
    assert.equal(work.url, "/api/admin/project-tracker-mini-overview?view=portfolio");
    work.respond({ projects: projects.map((project) => ({ id: project.id, activities: { available: true, incomplete: false, current: [{ id: `${project.id}-current`, title: `${project.name} fieldwork`, status: "paused_other" }], next: [{ id: `${project.id}-next`, title: `${project.name} report`, status: "not_commenced" }] } })) });
  }
  ui.requests.find((request) => !request.url.includes("mini-overview")).respond({ projects, financialReady: true });
  await settle(); ui.render();
  return ui;
}
function clickByText(ui, label) { const button = ui.nodes((node) => node.type === "button" && (ui.textOf(node).replace(/\s+/g, " ").trim().includes(label) || node.props["aria-label"] === label))[0]; assert(button, `Missing button ${label}`); button.props.onClick(); ui.render(); }
let ui = await loadUI(trackerHarnessCode, [incomplete]);
let rendered = ui.text();
for (const phrase of ["Budget remaining Unavailable", "Hours remaining -2 hrs", "Inland survey: charge-out spend and remaining budget are unavailable", "2 unpriced labour entries", "invalid recorded mileage rates", "Confirm Charge-out Rates in Project Operations", "Known subtotal (incomplete): $350", "current confirmed project role rate", "Historical work included", "subset of project actuals", "reconciliation-only", "Budget — Unavailable used", "Unavailable remaining"]) assert(rendered.includes(phrase), `Tracker missing: ${phrase}`);
assert(!rendered.includes("Excluded from current accepted-scope"));
const budgetLine = ui.nodes((node) => node.type === "span" && ui.textOf(node).includes("Budget —"))[0];
assert.equal(ui.textOf(budgetLine), "Budget —  Unavailable  used");
const overviewBudget = ui.nodes((node) => node.type === "div" && node.props.style?.marginBottom === 12 && ui.textOf(node).includes("Budget —"))[0];
assert(overviewBudget && !JSON.stringify(overviewBudget).includes('"height":10'), "No overview budget bar when spend is missing.");
clickByText(ui, "Expand quick stats");
const quickBudget = ui.nodes((node) => node.type === "div" && ui.textOf(node).includes("Budget Unavailable") && node.props.style?.marginBottom === 8)[0];
assert(quickBudget && !JSON.stringify(quickBudget).includes('"height":6'), "No quick budget bar when spend is missing.");
clickByText(ui, "Budget & variations"); clickByText(ui, "Financial details");
rendered = ui.text();
assert(rendered.includes("Quote-rate spend Unavailable"));
assert(rendered.includes("No budget assignment: 1 entries · 2 hrs · Unavailable charge-out spend"));
assert(rendered.includes("Cached spend"));
assert(rendered.includes("cached reconciliation figures"));
assert(rendered.includes("Cached consumed"));
assert(!rendered.includes("Excluded from current accepted-scope"));
ui = await loadUI(trackerHarnessCode, [complete]);
assert(ui.text().includes("Budget remaining -$200"));
assert(ui.text().includes("Budget — $1,200 used"));
assert(ui.text().includes("-$200 remaining"));
assert(!ui.text().includes("Known subtotal (incomplete)"));
ui = await loadUI(trackerHarnessCode, [empty]);
assert(ui.text().includes("Budget remaining $1,000"));
assert(ui.text().includes("Budget — $0 used"));
assert(!ui.text().includes("unpriced labour"));
ui = await loadUI(reportHarnessCode, [incomplete, complete], { view: "portfolio" });
rendered = ui.text();
assert(rendered.includes("Inland survey: charge-out spend and remaining budget are unavailable"));
assert(rendered.includes("Known subtotal (incomplete): $350"));
assert(rendered.includes("Current work") && rendered.includes("Next two activities"));
assert(rendered.includes("Inland survey fieldwork") && rendered.includes("Inland survey report") && rendered.includes("Paused"));
assert(!rendered.includes("Mini project overview"));
clickByText(ui, "Refresh portfolio");
const refreshedWork = ui.requests.slice(2).find(request => request.url.includes("mini-overview"));
const refreshedFinancials = ui.requests.slice(2).find(request => !request.url.includes("mini-overview"));
assert.equal(refreshedWork.url, "/api/admin/project-tracker-mini-overview?view=portfolio");
assert(refreshedFinancials, "Refresh must also fetch authoritative financial balances");
refreshedWork.respond({ projects: [] });
refreshedFinancials.respond({ projects: [incomplete, complete], financialReady: true });
await settle(); ui.render();
const cells = ui.nodes((node) => node.type === "td" && node.props["data-label"] === "Quote spend");
assert.equal(ui.textOf(cells[0]), "Unavailable"); assert.equal(ui.textOf(cells[1]), "$1,200");
const balanceCells = ui.nodes((node) => node.type === "td" && node.props["data-label"] === "Remaining budget");
assert.equal(ui.textOf(balanceCells[0]), "Unavailable"); assert.equal(ui.textOf(balanceCells[1]), "-$200"); assert.equal(balanceCells[1].props.className, "phr-negative");
const sort = ui.nodes((node) => node.type === "select" && node.props.value === "risk_first")[0]; sort.props.onChange({ target: { value: "spend_desc" } }); ui.render();
const sorted = ui.nodes((node) => node.type === "td" && node.props["data-label"] === "Project"); assert(ui.textOf(sorted[0]).includes("Coastal survey"));
ui = await loadUI(reportHarnessCode, [incomplete, complete], { view: "health" });
const budgetDriver = ui.nodes((node) => node.props.className === "phr-driver gold")[0]; assert(ui.textOf(budgetDriver).includes("Budget burn Unavailable")); assert(!JSON.stringify(budgetDriver).includes('"type":"i"'), "No budget-burn bar for incomplete portfolio.");
assert(ui.text().includes("Inland survey: charge-out spend and remaining budget are unavailable"));
ui = await loadUI(reportHarnessCode, [complete], { view: "health" });
const availableDriver = ui.nodes((node) => node.props.className === "phr-driver gold")[0]; assert(ui.textOf(availableDriver).includes("120%")); assert(JSON.stringify(availableDriver).includes('"type":"i"'));
ui = await loadUI(reportHarnessCode, [], { view: "health" }); assert(ui.text().includes("Average est. profit Unavailable"));

const temp = await mkdtemp(path.join(os.tmpdir(), "tracker-display-test-"));
try {
  await helpers.createExcel([incomplete, complete, empty], "offline");
  const workbook = XLSX.read(Buffer.from(await downloads.pop().arrayBuffer()), { type: "buffer" });
  const exported = XLSX.utils.sheet_to_json(workbook.Sheets["Portfolio health"]);
  assert.equal(exported[0]["Charge-out Spend (AUD)"], "Unavailable");
  assert.equal(exported[0]["Remaining Budget (AUD)"], "Unavailable");
  assert.equal(exported[0]["Known Charge-out Subtotal (incomplete) (AUD)"], 350);
  assert.match(exported[0]["Financial Notes"], /Confirm Charge-out Rates in Project Operations/);
  assert.equal(exported[1]["Remaining Budget (AUD)"], -200);
  assert.equal(exported[2]["Charge-out Spend (AUD)"], 0);
  const allocationRows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[1]]);
  assert.equal(allocationRows[0]["Cached Charge-out Spend (AUD)"], 999);
  await helpers.createWord([incomplete, complete], "offline");
  const zip = await JSZip.loadAsync(Buffer.from(await downloads.pop().arrayBuffer()));
  const xml = await zip.file("word/document.xml").async("string");
  for (const phrase of ["Charge-out spend Unavailable", "Remaining budget Unavailable", "Known subtotal (incomplete): $350", "Confirm Charge-out Rates in Project Operations", "current confirmed project role rate", "Cached spend", "Recorded hours 12", "-$200"]) assert(xml.includes(phrase), `Word missing ${phrase}`);
  await helpers.createPdf([incomplete, complete], "offline");
  const pdfPath = path.join(temp, "offline.pdf"); await writeFile(pdfPath, Buffer.from(await downloads.pop().arrayBuffer()));
  const extracted = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8" }); assert.equal(extracted.status, 0, extracted.stderr);
  const pdfText = extracted.stdout.replace(/\s+/g, " ");
  for (const phrase of ["Spend Unavailable", "Remaining Unavailable", "Known subtotal (incomplete): $350", "Confirm Charge-out Rates in Project Operations", "current confirmed project role rate", "cached spend", "Recorded hours 12", "-$200"]) assert(pdfText.includes(phrase), `PDF missing ${phrase}`);
} finally { await rm(temp, { recursive: true, force: true }); }
console.log("Tracker financial display PASS: actual mocked tracker and health JSX; incomplete labour/mileage, known subtotal, fallback, historical scope and cached allocation labels; complete, negative and no-entry cases; budget bars and null-safe sorting; real XLSX, DOCX and PDF content. Offline; no live actions.");
