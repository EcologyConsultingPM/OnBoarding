#!/usr/bin/env node
"use strict";

// Browser-free regression: actual report/export JSX, fixture-only hooks, full
// PostCSS cascade (specificity, source order, !important, inheritance, media and
// container widths). This checks CSS contracts, not browser geometry or pixels.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Module } = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const postcss = require("postcss");
const { transformSync } = require("next/dist/build/swc");
const root = path.resolve(__dirname, "..");
const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
const scopedCss = fs.readFileSync(path.join(root, "components/ProjectHealthReport.module.css"), "utf8").replace(/:global\(([^)]+)\)/g, "$1").replace(/\.root/g, ".staff-portfolio");
const sheet = postcss.parse(`${css}\n${scopedCss}`);
let assertions = 0;
function check(condition, message) { assertions++; assert(condition, message); }

function load(file, states, imports = {}) {
  const filename = path.join(root, "components", file);
  let cursor = 0;
  const hooks = { ...React, useState(initial) { const i = cursor++; return [i in states ? states[i] : initial, () => {}]; }, useEffect() {}, useMemo(fn) { return fn(); }, useCallback(fn) { return fn; }, useRef: value => ({ current: value }) };
  const mod = new Module(filename);
  mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = (name) => name === "react" ? hooks : name in imports ? imports[name] : name === "../lib/projectSourceSignals" ? { PROJECT_SOURCES_CHANGED: "ec:project-sources-changed" } : name.endsWith("ProjectHealthReport.module.css") ? { __esModule: true, default: { root: "staff-portfolio" } } : original(name);
  const code = transformSync(fs.readFileSync(filename, "utf8"), { filename, jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "automatic" } } }, module: { type: "commonjs" } }).code;
  mod._compile(code, filename);
  const Component = mod.exports.default;
  return { ...mod.exports, default(props) { cursor = 0; return Component(props); } };
}
const auth = { useAuth: () => ({ session: { access_token: "offline-fixture" } }) };
const exporter = load("ProjectTrackerExport.js", [true, "pdf", false, "Offline export error"], { "../lib/AuthProvider": auth });
const workComponents = load("ProjectTrackerMiniOverview.js", [], { "../lib/AuthProvider": auth, "./ProjectTrackerMiniOverview.module.css": { __esModule: true, default: new Proxy({}, { get: (_target, name) => `mini-${String(name)}` }) } });
const project = (id, name, health, financials) => ({ id, name, health, clientName: "Fixture client", teamCount: 1, trackerVisible: true, taskCompletion: 25, activitySummary: {}, financials });
const projects = [
  project("unknown", "Unknown survey", "Watch", { chargeOutSpend: null, chargeOutSpendKnown: 40, chargeOutSpendComplete: false, remainingBudget: 999, estimatedProfit: null, remainingHours: null, timesheetActuals: { unpricedLabourCount: 1, invalidMileageCount: 1 } }),
  project("zero", "Zero survey", "On Track", { chargeOutSpend: 0, remainingBudget: 0, estimatedProfit: 0, remainingHours: 0, overallBudget: 0, utilisationPercent: 0 }),
  project("negative", "Negative survey", "At Risk", { chargeOutSpend: 150, remainingBudget: -50, estimatedProfit: -10, remainingHours: -2, overallBudget: 100, utilisationPercent: 120 }),
];
const work = { projects: projects.map((p) => ({ id: p.id, activities: { available: true, current: [{ id: p.id + "-current", title: "Current field survey", status: "paused_other" }], next: [{ id: p.id + "-next", title: "Next report", status: "not_commenced" }] } })), loading: false, error: "", reload() {} };
function report(states, view = "portfolio") {
  return load("ProjectHealthReport.js", states, { "../lib/AuthProvider": auth, "./ProjectTrackerExport": { __esModule: true, default: exporter.default }, "./ProjectTrackerMiniOverview": { ...workComponents, usePortfolioWork: () => work } }).default({ view });
}
function expand(value, parent = null, result = []) {
  if (Array.isArray(value)) { value.forEach((v) => expand(v, parent, result)); return result; }
  if (!React.isValidElement(value)) return result;
  if (typeof value.type === "function") return expand(value.type(value.props), parent, result);
  if (typeof value.type !== "string") return expand(value.props.children, parent, result);
  const node = { tag: value.type, props: value.props, parent, children: [] };
  if (parent) parent.children.push(node);
  result.push(node); expand(value.props.children, node, result); return result;
}
const tree = report([projects, false, "", false, { client: "", health: "", sort: "risk_first" }]);
const html = renderToStaticMarkup(tree);
const nodes = expand(tree);
const hasClass = (n, name) => (n?.props?.className || "").split(/\s+/).includes(name);
const first = (name) => nodes.find((n) => hasClass(n, name));
for (const phrase of ["Unknown survey", "charge-out spend and remaining budget are unavailable", "Known subtotal (incomplete): $40", "Current field survey", "Next report", "Printable summary", "Offline export error"]) check(html.includes(phrase), `Real SSR preserves ${phrase}`);
for (const [id, values] of [["unknown", ["Unavailable", "Unavailable", "Unavailable"]], ["zero", ["$0", "$0", "$0"]], ["negative", ["$150", "-$50", "-$10"]]]) {
  const row = nodes.find((n) => n.tag === "tr" && n.children.some((c) => c.props["data-label"] === "Project" && renderToStaticMarkup(React.createElement("div", null, c.props.children)).includes(projects.find((p) => p.id === id).name)));
  check(Boolean(row), `${id} project SSR row exists`);
  ["Quote spend", "Remaining budget", "Est. profitability"].forEach((label, i) => check(row.children.find((n) => n.props["data-label"] === label).props.children === values[i], `${id}: ${label} keeps unknown, zero and negative semantics`));
}
check(nodes.filter((n) => n.tag === "td").every((n) => n.props["data-label"]), "All SSR table cells keep responsive labels");
check(first("phr-notes").children.some((n) => hasClass(n, "phr-scope-note")), "Scope note lives in compact notice group");

// Focused selector matcher for the report's class/type descendant and child
// selectors. Stateful hover/focus rules are excluded from resting-state checks.
function simple(token, node) {
  if (!node || /::|:(?:hover|focus|active|disabled|checked|has|is|where)/.test(token)) return false;
  const not = [...token.matchAll(/:not\(([^)]+)\)/g)];
  if (not.some((m) => simple(m[1], node))) return false;
  token = token.replace(/:not\([^)]+\)/g, "");
  if (token.includes(":last-child") && node.parent?.children.at(-1) !== node) return false;
  if (token.includes(":first-child") && node.parent?.children[0] !== node) return false;
  if (token.includes(":nth-child(even)") && ((node.parent?.children.indexOf(node) ?? -1) + 1) % 2 !== 0) return false;
  token = token.replace(/:(?:last-child|first-child|nth-child\(even\))/g, "");
  if (token.includes(":") || token.includes("[")) return false;
  const tag = token.match(/^[\w-]+/);
  if (tag && tag[0] !== node.tag) return false;
  if ([...token.matchAll(/\.([\w-]+)/g)].some((m) => !hasClass(node, m[1]))) return false;
  if ([...token.matchAll(/#([\w-]+)/g)].some((m) => node.props.id !== m[1])) return false;
  return true;
}
function matches(tokens, node, i = tokens.length - 1) {
  if (!simple(tokens[i], node)) return false;
  if (i === 0) return true;
  if (tokens[i - 1] === ">") return matches(tokens, node.parent, i - 2);
  if (["+", "~"].includes(tokens[i - 1])) return false;
  for (let p = node.parent; p; p = p.parent) if (matches(tokens, p, i - 1)) return true;
  return false;
}
const rules = [];
sheet.walkRules((rule) => {
  const conditions = [];
  for (let p = rule.parent; p && p.type !== "root"; p = p.parent) if (p.type === "atrule") conditions.push([p.name, p.params]);
  for (const selector of rule.selectors) {
    if (!/(?:phr|apt)-|\.phr\b|^\*$|^(?:header|button|select|p|h[1-6])\b/.test(selector)) continue;
    const specificity = (selector.match(/#[\w-]+/g) || []).length * 10000 + (selector.match(/\.[\w-]+|:(?!:)[\w-]+/g) || []).length * 100 + (selector.match(/(?:^|\s|>)\s*[a-z][\w-]*/g) || []).length;
    rules.push({ tokens: selector.trim().replace(/\s*>\s*/g, " > ").split(/\s+/), specificity, conditions, declarations: rule.nodes.filter((n) => n.type === "decl") });
  }
});
function styles(viewport, container) {
  const cache = new Map();
  return function get(node) {
    if (!node) return {};
    if (cache.has(node)) return cache.get(node);
    const result = {}, ranks = {};
    for (const rule of rules) {
      if (rule.conditions.some(([name, params]) => {
        if (!["media", "container"].includes(name)) return name === "keyframes";
        const size = name === "container" ? container : viewport;
        const max = params.match(/max-width:\s*(\d+)px/), min = params.match(/min-width:\s*(\d+)px/);
        return (max && size > +max[1]) || (min && size < +min[1]) || /prefers-|print/.test(params);
      }) || !matches(rule.tokens, node)) continue;
      for (const decl of rule.declarations) {
        const property = decl.prop === "background-color" ? "background" : decl.prop;
        const rank = (decl.important ? 1e8 : 0) + rule.specificity;
        if (rank >= (ranks[property] ?? -1)) { result[property] = decl.value; ranks[property] = rank; }
      }
    }
    if (!result.color || result.color === "inherit") result.color = get(node.parent).color;
    if (!result["font-family"] || result["font-family"] === "inherit") result["font-family"] = get(node.parent)["font-family"];
    cache.set(node, result); return result;
  };
}
function rgba(value) {
  if (value.startsWith("#")) { let hex = value.slice(1); if (hex.length === 3) hex = [...hex].map((c) => c + c).join(""); return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1); }
  if (value === "white") return [255, 255, 255, 1];
  const parts = value.match(/[\d.]+/g).map(Number); return [...parts.slice(0, 3), parts[3] ?? 1];
}
function colors(value) { return (value || "").match(/#[\da-f]{3,8}\b|rgba?\([^)]+\)|\bwhite\b/gi)?.map(rgba) || []; }
function blend(fore, back) { return fore.slice(0, 3).map((c, i) => c * fore[3] + back[i] * (1 - fore[3])).concat(1); }
function luminance(color) { return color.slice(0, 3).map((n) => { const c = n / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0); }
function ratio(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
function backgrounds(node, get) {
  if (!node) return [[255, 255, 255, 1]];
  const own = colors(get(node).background);
  const base = own.length && own.every((c) => c[3] === 1) ? [[255, 255, 255, 1]] : backgrounds(node.parent, get);
  return own.length ? own.flatMap((c) => base.map((b) => blend(c, b))) : base;
}
const probes = [first("phr-scope-note"), first("phr-notice"), first("phr-work-note"), first("phr-scroll-hint"), first("phr-sum-label"), first("phr-sum-value"), first("phr-controls-title"), first("phr-clear-controls"), first("phr-refresh"), first("phr-empty"), ...nodes.filter((n) => n.tag === "select" || (n.tag === "td" && ["Quote spend", "Remaining budget", "Est. profitability"].includes(n.props["data-label"])) || hasClass(n, "phr-health") || hasClass(n, "apt-export-error") || (n.tag === "span" && n.parent && hasClass(n.parent.parent || {}, "apt-format-options")))].filter(Boolean);
let minimum = Infinity;
const widths = [[320, 320], [375, 375], [768, 768], [1024, 1024], [1440, 1440], [1440, 400], [1440, 820]];
for (const [viewport, container] of widths) {
  const get = styles(viewport, container);
  check(get(first("phr")).color === "#233b2d", `${viewport}/${container}: explicit root text wins full cascade`);
  check(get(first("phr")).background === "#f4f4ee", `${viewport}/${container}: explicit root surface wins`);
  check(get(first("phr-table-wrap"))["overflow-x"] === "auto", `${viewport}/${container}: scrolling remains local`);
  for (const node of nodes.filter(n => hasClass(n, "phr") || hasClass(n, "phr-sum-value") || ["h1", "h2", "h3", "button", "select"].includes(n.tag) || n.tag === "span" && n.parent && hasClass(n.parent.parent || {}, "apt-format-options"))) check(/Quicksand/.test(get(node)["font-family"] || ""), `${viewport}/${container}: corporate report/export font resolves for ${node.tag}.${node.props.className || ""}: ${get(node)["font-family"]}`);
  for (const node of probes) {
    const foreground = colors(get(node).color)[0];
    check(Boolean(foreground), `CSS resolves foreground for ${node.props.className || node.tag}`);
    const contrast = Math.min(...backgrounds(node, get).map((bg) => ratio(blend(foreground, bg), bg)));
    minimum = Math.min(minimum, contrast);
    check(contrast >= 4.5, `${viewport}/${container}: ${node.props.className || node.tag} contrast ${contrast.toFixed(2)} must be >=4.5`);
  }
  for (const node of nodes.filter((n) => n.tag === "button" || n.tag === "select")) check(parseFloat(get(node)["min-height"]) >= 44, `${viewport}/${container}: ${node.props.className || node.tag} target is >=44px`);
  const selectedLabel = nodes.find((n) => n.tag === "span" && n.parent && hasClass(n.parent, "selected"));
  check(get(selectedLabel).color === "#285032", `${viewport}/${container}: selected export label defeats hero span !important`);
}
// The photographic hero's strongest possible pixel is white. Test the weakest
// scrim endpoint over white separately rather than pretending to inspect pixels.
const scrim = css.slice(css.indexOf("/* Project Health Report / Portfolio tracker overview:")).match(/\.phr \.phr-hero::after\s*\{([^}]+)\}/)[1];
for (const overlay of colors(scrim)) for (const ink of ["#ffffff", "#e1eadc", "#e7c979"]) check(ratio(rgba(ink), blend(overlay, [255, 255, 255, 1])) >= 4.5, "Hero scrim protects text even over a white image pixel");
for (const [state, name] of [ [[[], false, "", true, {}], "phr-loading"], [[[], false, "Offline report error", false, {}], "phr-error"], [[[], true, "", false, { client: "", health: "", sort: "risk_first" }], "phr-empty"] ]) {
  const branch = report(state), rendered = renderToStaticMarkup(branch), list = expand(branch), node = list.find((n) => hasClass(n, name)), get = styles(375, 375);
  check(rendered.includes(name) && Boolean(node), `Actual SSR covers ${name}`);
  const ink = colors(get(node).color)[0]; check(Math.min(...backgrounds(node, get).map((bg) => ratio(ink, bg))) >= 4.5, `${name} contrast is readable`);
}
check(renderToStaticMarkup(report([projects, true, "", false, {}], "health")).includes("Portfolio pressure"), "Real health report remains available");
work.error = "Offline activity error";
check(renderToStaticMarkup(report([projects, true, "", false, {}])).includes("Try again"), "Real activity error SSR retains retry action");
console.log(`Portfolio readability PASS: ${assertions} assertions; full PostCSS resting-state cascade and real report/export/activity SSR; ${widths.length} viewport/container cases; minimum checked contrast ${minimum.toFixed(2)}:1; unknown/zero/negative financials; loading/error/empty and selected export labels; 44px controls. No browser, network, database, or generated files.`);
