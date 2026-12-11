/** Network-disabled regression of actual Ecado modules and UI; no live services or build. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire, Module } from "node:module";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "ecado-stored-analysis-"));
const require = createRequire(import.meta.url);
const copied = new Set();
let passed = 0, networkCalls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { networkCalls += 1; throw new Error("Network forbidden in stored-analysis tests"); };
const check = (name, run) => { run(); passed += 1; console.log(`PASS ${name}`); };
function mirror(relative) {
  if (copied.has(relative)) return;
  copied.add(relative);
  const output = path.join(temporary, relative.replace(/\.(js|mjs)$/, ".mjs"));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const stubs = {
    "lib/ecado/supabase-server.js": "export const readerClient=()=>{throw new Error('Live database forbidden')};\n",
    "lib/staffDirectory.js": "export const listDirectoryUsers=async()=>[];export const directoryById=()=>new Map();\n",
  };
  if (stubs[relative]) { fs.writeFileSync(output, stubs[relative]); return; }
  const rewrite = (specifier) => {
    if (!specifier.startsWith(".")) return specifier;
    let dependency = path.posix.normalize(path.posix.join(path.posix.dirname(relative), specifier));
    if (!/\.(js|mjs)$/.test(dependency)) dependency += fs.existsSync(path.join(root, `${dependency}.js`)) ? ".js" : ".mjs";
    mirror(dependency);
    return path.posix.relative(path.posix.dirname(relative), dependency).replace(/\.(js|mjs)$/, ".mjs").replace(/^(?!\.)/, "./");
  };
  const content = fs.readFileSync(path.join(root, relative), "utf8")
    .replace(/(from\s+["'])([^"']+)(["'])/g, (_, a, specifier, b) => a + rewrite(specifier) + b)
    .replace(/(import\(\s*["'])([^"']+)(["']\s*\))/g, (_, a, specifier, b) => a + rewrite(specifier) + b);
  fs.writeFileSync(output, content);
}
const NOW = new Date("2026-12-11T00:00:00.000Z");
const project = { id: "p1", name: "Current project", status: "active" };
const finance = { projectId: "p1", approvedBudget: 1000, chargeOutSpend: 1200, approvedSourceCount: 1, unpricedLabourCount: 0, actualHours: 6, remainingBudget: -200 };
function snapshot(feeds = {}) {
  return { generatedAt: NOW.toISOString(), feeds: Object.fromEntries(Object.entries(feeds).map(([feed, rows]) => [feed, { feed, table: `test_${feed}`, rows }])), gaps: [], dataCurrentTo: {} };
}
try {
  for (const file of ["lib/ecado/classify.js", "lib/ecado/render.js", "lib/ecado/derived.js"]) mirror(file);
  const load = (relative) => import(pathToFileURL(path.join(temporary, relative.replace(/\.js$/, ".mjs"))).href);
  const { classify, assessStoredFinances, filterToProject } = await load("lib/ecado/classify.js");
  const { render } = await load("lib/ecado/render.js");
  const { DEFAULT_THRESHOLDS: T } = await load("lib/ecado/thresholds.js");
  const { readFinanceFeed } = await load("lib/ecado/derived.js");
  const run = (snap) => classify(snap, T, NOW);
  const exposure = (snap) => run(snap).filter((f) => f.ruleId === "budget.recorded_exposure");
  const snap = snapshot({ projects: [project], finances: [finance] });
  const findings = run(snap);
  check("1200 recorded charge-out versus1000 approved baseline becomes a high finding", () => { assert.equal(exposure(snap).length, 1); assert.equal(exposure(snap)[0].rating, "high"); assert.equal(exposure(snap)[0].detail.referenceExposure, 200); });
  check("reference finding is project-linked and fingerprint stable", () => { assert.equal(filterToProject(findings, snap, "p1").length, 1); assert.equal(exposure(snap)[0].fingerprint, exposure(snap)[0].fingerprint); });
  check("finding labels lifetime and closed funding; no forecast or profit assertion", () => { const f = exposure(snap)[0]; assert.match(f.whatHappened, /lifetime recorded/); assert.match(f.whatHappened, /Closed funding is excluded/); assert.match(f.whyItMatters, /not a forecast/); assert.doesNotMatch(f.title, /Forecast|profit|cash|invoice|current-month overrun/i); });
  for (const kind of ["daily", "weekly", "program", "project"]) check(`${kind} renders exposure and a required decision without false commercial clearance`, () => { const text = render(kind, findings, snap, [], "p1", NOW); assert.match(text, /Recorded charge-out reference exposure/); assert.match(text, /PM to reconcile/); assert.doesNotMatch(text, /No commercial exceptions detected/); assert.match(text, /reference comparison|reference exposure/); });
  for (const [name, row, expected] of [
    ["missing baseline", { ...finance, approvedBudget: null }, /baseline unknown/],
    ["zero baseline", { ...finance, approvedBudget: 0 }, /zero or invalid approved baseline/],
    ["noncomparable monthly basis", { ...finance, budgetBasis: "Monthly funding" }, /noncomparable reference basis/],
    ["explicitly noncomparable basis", { ...finance, referenceComparable: false }, /noncomparable reference basis/],
    ["unknown pricing", { ...finance, chargeOutSpend: null, knownChargeOutSpend: 1200, unpricedLabourCount: 1 }, /pricing incomplete/],
    ["unknown pricing cannot be contradicted by a cached total", { ...finance, unpricedLabourCount: 1 }, /pricing incomplete/],
  ]) {
    const testSnap = snapshot({ projects: [project], finances: [row] });
    check(`${name} produces no fabricated exposure and visible unassessed coverage`, () => { assert.equal(exposure(testSnap).length, 0); const assessment = assessStoredFinances(testSnap); assert.equal(assessment.unassessed.length, 1); assert.match(assessment.unassessed[0].reason, expected); for (const kind of ["daily", "program", "project"]) { const text = render(kind, [], testSnap, [], "p1", NOW); assert.match(text, /commercial reference exposure not assessed/i); assert.doesNotMatch(text, /No commercial exceptions detected/); } });
  }
  check("missing finance feed does not assure commercial clearance", () => { const missing = snapshot({ projects: [project] }); assert.equal(exposure(missing).length, 0); assert.match(render("program", [], missing, [], null, NOW), /stored finance coverage unavailable/); });
  check("fully assessed under-baseline spend still discloses reference-only limits", () => { const under = snapshot({ projects: [project], finances: [{ ...finance, chargeOutSpend: 800 }] }); assert.equal(exposure(under).length, 0); assert.equal(assessStoredFinances(under).assessed.length, 1); assert.match(render("program", [], under, [], null, NOW), /1 current project\(s\) assessed/); });
  check("partial finance feed retains known reference analysis", () => { const partial = structuredClone(snap); partial.feeds.finances.partial = true; partial.feeds.finances.gap = { reason: "permission_denied", detail: "Rate card probe unavailable", requiredFor: ["pricing"] }; partial.gaps.push(partial.feeds.finances.gap); assert.equal(exposure(partial).length, 1); });
  const activity = (id, projectId) => ({ id, projectId, name: id, status: "not_commenced", surveyWindowEnd: "2026-12-01", deadlineKind: "activity" });
  const deliverable = (id, projectId) => ({ id, projectId, name: id, status: "not_commenced", dueDate: "2026-12-01" });
  const deadlines = snapshot({ projects: [project, { id: "inactive", status: "archived" }, { id: "deleted", status: "active", _raw: { deleted_at: NOW.toISOString() } }], activities: [activity("current-a", "p1"), activity("excluded-a", "excluded"), activity("inactive-a", "inactive"), activity("deleted-a", "deleted")], deliverables: [deliverable("current-d", "p1"), deliverable("excluded-d", "excluded"), deliverable("inactive-d", "inactive"), deliverable("deleted-d", "deleted")] });
  check("deadline findings require active nondeleted available parent membership", () => { assert.deepEqual(run(deadlines).map((f) => f.sourceId).sort(), ["current-a", "current-d"]); });
  check("deadline factual table and classifier agree on excluded parents", () => { const text = render("program", run(deadlines), deadlines, [], null, NOW); assert(!text.includes("excluded-a")); assert(!text.includes("inactive-d")); assert(!text.includes("deleted-a")); assert(text.includes("current-a")); });
  check("available empty project register cannot emit orphan deadline findings", () => { const empty = structuredClone(deadlines); empty.feeds.projects.rows = []; assert.equal(run(empty).length, 0); });
  check("unavailable project register preserves its gap and suppresses child findings", () => { const missing = structuredClone(deadlines); const gap = { reason: "permission_denied", detail: "Current project register unavailable", requiredFor: ["current project scope"] }; missing.feeds.projects.rows = []; missing.feeds.projects.gap = gap; missing.gaps = [gap]; const fs = run(missing); assert.equal(fs.length, 1); assert.equal(fs[0].sourceType, "data_feed"); assert.equal(fs[0].sourceId, "projects"); assert.match(render("program", fs, missing, [], null, NOW), /Current project register unavailable/); });
  check("synthetic activity fixtures with explicit active parent remain compatible", () => { const legacy = snapshot({ projects: [project], activities: [activity("legacy-a", "p1")] }); assert.equal(run(legacy)[0].ruleId, "survey.window_missed"); });
  check("omitted parent feed cannot emit orphan deadline findings", () => { const omitted = snapshot({ activities: [activity("orphan-a", "p1")], deliverables: [deliverable("orphan-d", "p1")] }); assert.equal(run(omitted).length, 0); });
  check("legacy explicit project forecast facts still evaluate", () => { const legacy = snapshot({ projects: [{ ...project, contractValue: 1000, costToDate: 1200, percentComplete: 50 }] }); assert(run(legacy).some((f) => f.ruleId === "budget.overrun")); });
  // Real derived reader with an in-memory SELECT boundary; shared tracker helper is not replaced.
  const tables = {
    project_budget_sources: [
      { id: "original", project_id: "p1", source_type: "original", approval_status: "approved", approved_value: 800, approved_hours: 4 },
      { id: "variation", project_id: "p1", source_type: "variation", approval_status: "approved", approved_value: 200, approved_hours: 1 },
      { id: "closed", project_id: "p1", source_type: "original", approval_status: "closed", approved_value: 9000, approved_hours: 45 },
    ],
    project_tracker_entries: [{ id: "historical", project_id: "p1", hours: 6, custom_data: { charge_rate_stamped: true, charge_role: "Ecologist", charge_rate_snapshot: 200, budget_assignment: "unassigned" }, created_at: "2025-01-01" }],
    project_charge_rates: [],
  };
  class Query {
    constructor(table) { this.table = table; this.filters = []; }
    select() { return this; } order() { return this; }
    range(start, end) { this.start = start; this.end = end; return this; }
    limit(limit) { this.maximum = limit; return this; }
    in(key, values) { this.filters.push((row) => values.includes(row[key])); return this; }
    then(resolve, reject) { let rows = tables[this.table].filter((row) => this.filters.every((f) => f(row))); const count = rows.length; if (this.start != null) rows = rows.slice(this.start, this.end + 1); if (this.maximum != null) rows = rows.slice(0, this.maximum); return Promise.resolve({ data: rows, count, error: null }).then(resolve, reject); }
  }
  const derived = await readFinanceFeed({ from: (table) => new Query(table) }, [project]);
  const actual = snapshot({ projects: [project], finances: derived.rows });
  check("real derived reader excludes closed funding but includes historical unassigned actuals", () => { const row = derived.rows[0]; assert.equal(row.approvedBudget, 1000); assert.equal(row.approvedSourceCount, 2); assert.equal(row.chargeOutSpend, 1200); assert.equal(row.remainingBudget, -200); assert.match(row.referenceBasis, /closed sources excluded/); assert.equal(exposure(actual).length, 1); });
  for (const kind of ["daily", "program", "project", "capacity", "compliance"]) check(`${kind} brief visibly states requests-only training coverage`, () => { const text = render(kind, [], actual, [], "p1", NOW); assert.match(text, /Training service requests only/); assert.match(text, /Training register not yet connected/); assert.match(text, /completion, qualification and competence coverage is unavailable/); });
  const swc = require("next/dist/build/swc");
  const componentCode = swc.transformSync(fs.readFileSync(path.join(root, "components/ecado/EcadoConsole.js"), "utf8"), { filename: "EcadoConsole.js", jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } }).code;
  const componentModule = new Module(path.join(root, "components/ecado/__stored_analysis__.cjs"));
  componentModule.filename = path.join(root, "components/ecado/__stored_analysis__.cjs");
  componentModule.paths = Module._nodeModulePaths(root);
  componentModule.require = (specifier) => specifier.includes("AuthProvider") ? { useAuth: () => ({ session: {} }) } : require(specifier);
  componentModule._compile(componentCode, componentModule.filename);
  const React = require("react"), { renderToStaticMarkup } = require("react-dom/server");
  check("actual console visibly discloses requests-only training before any briefing", () => { const html = renderToStaticMarkup(React.createElement(componentModule.exports.default, { initialEscalations: [] })); assert.match(html, /Training service requests only/); assert.match(html, /Training register not yet connected/); assert.match(html, /completion and competence coverage is unavailable/); });
  check("actual Markdown UI renders the recorded financial finding and coverage", () => { const html = renderToStaticMarkup(React.createElement(componentModule.exports.Markdown, { source: render("program", findings, snap, [], null, NOW) })); assert.match(html, /Recorded charge-out reference exposure/); assert.match(html, /Training register not yet connected/); assert(html.includes("<table>")); });
  check("no test invokes network", () => assert.equal(networkCalls, 0));
  console.log(`\nEcado stored analysis: ${passed} checks passed; actual classifier/render/derived/UI, network disabled.`);
} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(temporary, { recursive: true, force: true });
}
