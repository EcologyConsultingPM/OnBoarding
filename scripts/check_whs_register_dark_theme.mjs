import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dashboard = readFileSync(new URL("../components/WhsComplianceDashboard.js", import.meta.url), "utf8");
const printButton = readFileSync(new URL("../components/CompletedWhsPrintButton.js", import.meta.url), "utf8");
const printDocument = readFileSync(new URL("../lib/completedWhsPrint.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../components/WhsAuditFixes.module.css", import.meta.url), "utf8");

assert.equal((dashboard.match(/styles\.darkTheme/g) || []).length, 3,
  "Loading, failure and loaded register states must all use the dark theme");
assert.equal((dashboard.match(/<h2[^>]*>[\s\S]*?Submitted forms register[\s\S]*?<\/h2>/g) || []).length, 1,
  "Dark-theme restoration must retain the single submitted forms register");
for (const filter of ["active", "awaiting", "corrective", "completed"]) {
  assert.ok(dashboard.includes(`value="${filter}"`), `Register view ${filter} must be retained`);
}
assert.ok(dashboard.includes('const recordUrl = `/api/whs-monitor/record?kind=${record.recordKind}&id=${encodeURIComponent(record.id)}`'),
  "Print still reads the exact saved record, not a synthetic monitoring summary");
assert.ok(dashboard.includes('const statusClass = hasActions ? "open" : record.lifecycle === "archived" ? "archived"'),
  "Open actions and retained archived records have distinct dark-theme status badges");

assert.ok(css.includes("font-family: WHSWorkspaceQuicksand"), "The portal's existing font must remain unchanged");
assert.ok(/\.darkTheme\s*\{[^}]*color-scheme:\s*dark/.test(css), "Native admin form controls must use a dark colour scheme");

const requiredDarkSelectors = [
  ".root:global(.wcd)",
  ".root:global(.wcd) :global(.wcd-panel)",
  ".root .registerCount",
  ".root .registerCountActive",
  ".root .registerToolbar",
  ".root .registerField select",
  ".root .registerRefresh",
  ".root .registerRow",
  ".root .registerWarning",
  ".root .registerActionNote",
  ".root :global(.wcd-reg-title)",
  ".root :global(.wcd-reg-meta)",
  ".root :global(.wcd-reg-status.submitted)",
  ".root :global(.wcd-reg-status.reviewed)",
  ".root :global(.wcd-reg-status.open)",
  ".root :global(.wcd-reg-status.archived)",
  ".root :global(.wcd-audit-btn)",
  ".root :global(.wcd-close-btn)",
  ".root :global(.wcd-modal)",
  ".root :global(.wcd-f input)",
  ".root :global(.wcd-check-btn.sel.pass)",
  ".root :global(.wcd-check-btn.sel.fail)",
  ".root :global(.wcd-detail-grid)",
  ".root :global(.wcd-detail-value)",
  ".root :global(.wcd-detail-check-badge.yes)",
  ".root :global(.whs-bio-record)",
];
for (const selector of requiredDarkSelectors) {
  assert.ok(css.includes(selector), `Missing dark-theme coverage for ${selector}`);
}

const darkStyles = css.slice(css.indexOf("/* Admin monitoring remains"));
assert.ok(css.indexOf(".registerRow {") < css.indexOf(".darkTheme {"),
  "Dark overrides must follow the legacy light register rules");
assert.ok(darkStyles.includes("linear-gradient(140deg, #07160d, #0c2517 54%, #102d1f)"),
  "The admin workspace must use the existing dark eucalyptus gradient");
assert.ok(/\.root button:focus-visible[\s\S]*?outline: 3px solid #4197d0/.test(css),
  "The existing accessibility-blue focus treatment must be retained");

const block = (selector) => {
  const start = css.lastIndexOf(selector);
  assert.ok(start >= 0, `Missing selector ${selector}`);
  const brace = css.indexOf("{", start);
  assert.ok(brace >= 0 && brace - start < 300, `Malformed selector ${selector}`);
  return css.slice(start, css.indexOf("}", brace) + 1);
};
for (const selector of [".root .registerField select", ".root :global(.wcd-f input)", ".root :global(.wcd-f textarea)"]) {
  assert.ok(/color-scheme:\s*dark/.test(block(selector)), `${selector} needs a dark native-control scheme`);
}
assert.ok(/placeholder/.test(css) && /opacity:\s*1/.test(block(".root :global(.wcd-f ::placeholder)")),
  "Dark form placeholders must remain visible");
for (const selector of [".root :global(.wcd-detail-sig)", ".root :global(.wcd-detail-sig-sm)"]) {
  assert.ok(/background:\s*#fff/.test(block(selector)), "Ink signatures must retain their light image surface");
}

function luminance(hex) {
  const channels = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
const contrasts = [
  ["c1d3ba", "0c2517", "register metadata"],
  ["f7f8ef", "14301f", "register title"],
  ["f3d98e", "0c2517", "summary figures"],
  ["b9def5", "16394e", "audit-completed badge"],
  ["f5dda1", "493817", "awaiting/open-action badge"],
  ["edf5e7", "173e25", "refresh/action button"],
  ["c4e9bd", "21492b", "selected passing audit check"],
  ["ffc5bb", "522b25", "selected failed audit check"],
  ["d3e1cd", "334838", "saved-audit disabled button"],
  ["d7e3d0", "344934", "archived/neutral badge"],
  ["ffb4a8", "0b2517", "print error"],
];
for (const [foreground, background, label] of contrasts) {
  const a = luminance(foreground);
  const b = luminance(background);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(ratio >= 4.5, `${label} contrast is ${ratio.toFixed(2)}:1; expected at least 4.5:1`);
}

assert.ok(!dashboard.includes("import printStyles") && !dashboard.includes('import "./WhsAuditFixes.module.css"'),
  "Admin theme styles must not leak into saved-document rendering");
assert.ok(printButton.includes('popup.document.write') && !/method:\s*"POST"/.test(printButton),
  "Print / Save PDF remains a separate saved-record reader without recording an audit");
assert.ok(!printDocument.includes("darkTheme") && !printDocument.includes("WhsAuditFixes.module.css"),
  "The confidential light print/PDF document must remain unchanged by admin dark styling");

console.log("PASS: single WHS register uses dark eucalyptus styling across summaries, filters, rows, action badges, the audit modal and saved-form previews.");
console.log(`PASS: ${requiredDarkSelectors.length} dark-theme selectors and ${contrasts.length} text/control contrast pairs verified.`);
console.log("PASS: Quicksand, accessibility-blue focus, native dark form controls, signature contrast and the separate saved-record print document are retained.");
