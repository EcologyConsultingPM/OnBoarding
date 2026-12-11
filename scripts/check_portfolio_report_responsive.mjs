import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire, Module } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Offline only: render the real report with fixture data and check the CSS
// cascade at representative viewport widths; no browser or live data is used.
const root = fileURLToPath(new URL("..", import.meta.url));
const componentPath = join(root, "components/ProjectHealthReport.js");
const source = await readFile(componentPath, "utf8");
const css = await readFile(join(root, "app/globals.css"), "utf8");
const scopedCss = (await readFile(join(root, "components/ProjectHealthReport.module.css"), "utf8")).replace(/:global\(([^)]+)\)/g, "$1").replace(/\.root\.phr/g, ".phr").replace(/\.root/g, ".phr");
const require = createRequire(import.meta.url);
const React = require("react");
const postcss = require("postcss");
const { transformSync } = require("next/dist/build/swc");

const reportStyles = css.slice(css.indexOf("/* Project Health Report / Portfolio tracker overview:"));
assert(reportStyles.startsWith("/* Project Health Report / Portfolio tracker overview:"), "The scoped portfolio responsive rules are present");
const sheet = postcss.parse(`${reportStyles}\n${scopedCss}`);
function declaration(selector, property, viewport, container = viewport) {
  let result;
  sheet.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    let node = rule.parent;
    while (node && node.type !== "root") {
      if (node.type === "atrule" && (node.name === "media" || node.name === "container")) {
        const size = node.name === "container" ? container : viewport;
        const max = node.params.match(/max-width:\s*(\d+)px/);
        const min = node.params.match(/min-width:\s*(\d+)px/);
        if ((max && size > Number(max[1])) || (min && size < Number(min[1]))) return;
      }
      node = node.parent;
    }
    rule.walkDecls(property, (decl) => { result = decl.value; });
  });
  return result;
}
for (const width of [320, 375, 768, 1024, 1440]) {
  assert.equal(declaration(".phr .phr-table-wrap", "overflow-x", width), "auto", `${width}px: wide tables stay in a local scroll region`);
  assert.equal(declaration(".phr .phr-table-card", "min-width", width), "0", `${width}px: table card can shrink`);
  assert.match(declaration(".phr", "font-family", width), /Quicksand/, `${width}px: report uses corporate typography`);
  assert.match(declaration(".phr .phr-table-title h2", "font-family", width), /Quicksand/, `${width}px: headings use corporate typography`);
  assert.equal(declaration(".phr", "color", width), "#233b2d", `${width}px: workspace text is dark, not inherited pale text`);
  assert.equal(declaration(".phr", "background", width), "#f4f4ee", `${width}px: report owns its light surface`);
  assert.equal(declaration(".phr .phr-controls-fields select", "min-height", width), "44px", `${width}px: filter controls are touch-sized`);
  assert.equal(declaration(".phr .phr-table .phr-actions button", "min-height", width), "44px", `${width}px: project actions are touch-sized`);
  assert.equal(declaration(".phr .phr-summary.extended", "margin", width), "0", `${width}px: metric margins do not compound report gaps`);
  if (width <= 660) {
    assert.equal(declaration(".phr .phr-table tbody td", "display", width), "block", `${width}px: data cells stack`);
    assert.equal(declaration(".phr .phr-table tbody td::before", "content", width), "attr(data-label)", `${width}px: stacked cells retain visible labels`);
    assert.equal(declaration(".phr .phr-table .phr-actions button", "min-height", width), "44px", `${width}px: phone actions are touch-sized`);
  } else {
    assert.equal(declaration(".phr .phr-table tbody td", "display", width), undefined, `${width}px: desktop/tablet retains the table layout`);
  }
}
assert.match(declaration(".phr .phr-summary.extended", "grid-template-columns", 320), /repeat\(2/, "Phones use two metric columns to reduce scrolling");
assert.match(declaration(".phr .phr-summary.extended", "grid-template-columns", 1440, 260), /^minmax/, "Very narrow containers use one metric column");
assert.match(declaration(".phr .phr-summary.extended", "grid-template-columns", 1440), /repeat\(4/, "Desktop uses a balanced four-column metric grid");
assert.match(declaration(".phr .phr-controls-fields", "grid-template-columns", 768), /repeat\(2/, "Tablet filters use two columns");
assert.match(declaration(".phr .phr-controls-fields", "grid-template-columns", 1440), /repeat\(3/, "Desktop filters use three columns");
assert.match(css, /\.phr-table\s*\{[^}]*min-width:\s*1020px/s, "Desktop table retains enough space for its columns");
assert.match(declaration(".phr", "container", 1440), /portfolio-report\s*\/\s*inline-size/, "The report measures its own available width");
assert.match(css, /\.ec-display-tablet[\s\S]*?max-width:\s*860px\s*!important/, "The portal retains its tablet display constraint");
assert.match(css, /\.ec-display-mobile[\s\S]*?max-width:\s*460px\s*!important/, "The portal retains its mobile display constraint");
assert.equal(declaration(".phr .phr-table tbody td", "display", 1440, 400), "block", "Manual mobile width stacks rows on a wide browser");
assert.equal(declaration(".phr .phr-table tbody td::before", "content", 1440, 400), "attr(data-label)", "Manual mobile width shows field labels");
assert.match(declaration(".phr .phr-grid", "grid-template-columns", 1440, 820), /minmax\(0, 1fr\)/, "Manual tablet width stacks the main and side regions");
assert.match(declaration(".phr .phr-controls-fields", "grid-template-columns", 1440, 820), /repeat\(2/, "Manual tablet width adapts the filter controls");
assert.equal(declaration(".phr .phr-table-wrap", "overflow-x", 1440, 820), "auto", "Manual tablet width retains local table scrolling");

assert.equal(declaration(".phr .phr-notice", "margin", 1440), "0", "Grouped financial notices do not accumulate paragraph margins");
assert.equal(declaration(".phr .phr-work-note", "color", 1440), "#405847", "Work explanation stays readable on the white table card");
assert.match(css, /\.aps-stage-nav\s*\{[^}]*repeat\(auto-fit, minmax\(145px, 1fr\)\)/s, "Desktop stage grid accommodates all seven labels");
assert.match(css, /\.aps-stage-tab strong\s*\{[^}]*line-height:\s*1\.4;[^}]*overflow-wrap:\s*anywhere;[^}]*white-space:\s*normal/s, "Stage labels wrap rather than disappear in ellipses");

const projects = [
  { id: "p1", name: "Beta Project", clientName: "Client A", health: "Watch", taskCompletion: 60, teamCount: 2, trackerVisible: true, financials: { chargeOutSpend: 1250, remainingBudget: -30, estimatedProfit: 200, remainingHours: 4 }, activitySummary: {} },
  { id: "p2", name: "Alpha Project", clientName: "Client B", health: "On Track", taskCompletion: 25, teamCount: 1, trackerVisible: false, financials: { chargeOutSpend: 300, remainingBudget: 500, estimatedProfit: 100, remainingHours: 3 }, activitySummary: {} },
];
let index = 0;
const state = [projects, true, "", false, { client: "", health: "", sort: "risk_first" }];
const fakeReact = { ...React, useState(initial) { const slot = index++; if (!(slot in state)) state[slot] = typeof initial === "function" ? initial() : initial; return [state[slot], (next) => { state[slot] = typeof next === "function" ? next(state[slot]) : next; }]; }, useEffect: () => {}, useMemo: (fn) => fn(), useCallback: (fn) => fn, useRef: value => ({ current: value }) };
const mod = new Module(componentPath);
mod.filename = componentPath;
mod.paths = Module._nodeModulePaths(dirname(componentPath));
const originalRequire = mod.require.bind(mod);
mod.require = (name) => {
  if (name === "react") return fakeReact;
  if (name === "../lib/AuthProvider") return { useAuth: () => ({ session: { access_token: "fixture" } }) };
  if (name === "../lib/projectSourceSignals") return { PROJECT_SOURCES_CHANGED: "ec:project-sources-changed" };
  if (name.endsWith(".module.css")) return { __esModule: true, default: { root: "staff-portfolio" } };
  if (name === "./ProjectTrackerExport") return { __esModule: true, default: () => null };
  if (name === "./ProjectTrackerMiniOverview") return { usePortfolioWork: () => ({ projects: [], loading: false, error: "", reload() {} }), PortfolioActivityList: () => null };
  return originalRequire(name);
};
const compiled = transformSync(source, { jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } });
mod._compile(compiled.code, componentPath);
const opened = [], managed = [];
const props = { view: "portfolio", onOpenProjectTracker: (id) => opened.push(id), onManageProject: (id) => managed.push(id) };
function render() { index = 0; return mod.exports.default(props); }
function find(node, predicate, found = []) {
  if (Array.isArray(node)) { node.forEach((part) => find(part, predicate, found)); return found; }
  if (!React.isValidElement(node)) return found;
  if (predicate(node)) found.push(node);
  find(node.props.children, predicate, found);
  return found;
}
let tree = render();
assert.equal(find(tree, (node) => node.props.className === "phr-notes").length, 1, "Financial scope and warnings share a compact group");
assert.equal(find(tree, (node) => node.props.className === "phr-work-note").length, 1, "Work explanation uses a scoped readability class");
assert.equal(find(tree, (node) => node.props.className === "phr-refresh").length, 1, "Refresh uses its reusable touch-sized action class");
const table = find(tree, (node) => node.type === "table")[0];
assert(table, "The real portfolio table remains present");
assert.equal(table.props.role, "table");
assert.equal(find(table, (node) => node.type === "th" && node.props.scope === "col").length, 11, "All original columns and the two work columns remain");
const cells = find(table, (node) => node.type === "td");
assert.equal(cells.length, 22, "Every fixture project has eleven responsive columns");
assert.equal(cells.filter((cell) => cell.props["data-label"] === "Current work").length, 2);
assert.equal(cells.filter((cell) => cell.props["data-label"] === "Next two activities").length, 2);
assert(cells.every((cell) => cell.props["data-label"] && cell.props.role === "cell"), "Every responsive cell retains an explicit label and table role");
const region = find(tree, (node) => node.props.className === "phr-table-wrap")[0];
assert.equal(region.props.tabIndex, 0, "Scrollable region is keyboard reachable");
assert.equal(region.props.role, "region");
assert.match(region.props["aria-label"], /scroll horizontally/i);
let buttons = find(table, (node) => node.type === "button");
buttons[0].props.onClick(); buttons[1].props.onClick();
assert.deepEqual(opened, ["p1"], "Review tracker preserves the project callback");
assert.deepEqual(managed, ["p1"], "Edit project preserves the project callback");
let selects = find(tree, (node) => node.type === "select");
selects[0].props.onChange({ target: { value: "Client B" } });
tree = render();
assert.equal(find(tree, (node) => node.type === "td").length, 11, "Client filtering still restricts the displayed rows");
buttons = find(tree, (node) => node.type === "button" && node.props.className === "phr-clear-controls");
buttons[0].props.onClick();
tree = render();
assert.equal(find(tree, (node) => node.type === "td").length, 22, "Clear restores the portfolio rows");
selects = find(tree, (node) => node.type === "select");
selects[2].props.onChange({ target: { value: "client" } });
tree = render();
assert.equal(find(tree, (node) => node.type === "td" && node.props["data-label"] === "Client")[0].props.children, "Client A", "Sort control still orders the portfolio");
const portfolioExport = find(tree, (node) => node.props?.portfolioView === true);
assert.equal(portfolioExport.length, 1, "Portfolio exports use the visibility-checked source");
props.view = "health";
tree = render();
assert.equal(find(tree, (node) => node.props.className === "phr-loading").length, 1, "Changing report audience/view hides the previous snapshot before effects");
state[7] = ":false"; // Simulate the health source effect's new view scope.
tree = render();
assert.equal(find(tree, (node) => node.type === "table").length, 0, "Health report no longer duplicates the separately controlled portfolio table");
assert.equal(find(tree, (node) => node.type === "aside" && node.props.className === "phr-side").length, 1, "Health report retains its health actions and drivers");
assert.match(source, /portfolio \? "\/api\/admin\/project-tracker\?view=portfolio"/, "Portfolio data requests are independently visibility checked");
console.log("Portfolio report responsive PASS: offline 320/375/768/1024/1440px and constrained manual-display CSS contracts, explicit light surfaces, compact notices, 44px controls, wrapping stage labels, portal typography, distinct Health and Portfolio views, table semantics, filters, reset, sort, and project callbacks.");
