import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const workbook = await read("components/OnboardingWorkbook.js");
const report = await read("components/ProjectHealthReport.js");
const api = await read("app/api/admin/project-tracker/route.js");

assert.match(workbook, /\["setup", "tracker", "portfolio", "health", "closeout", "qa"\]\.includes\(view\)/, "Portfolio deep links and the other views must survive a reload.");
assert.match(workbook, /mode === "adminprojects" \? \([\s\S]*?role="tablist"[\s\S]*?aria-label="Projects and Operations areas"/, "The project tabs must stay in the admin-only workspace.");
assert.match(workbook, /aria-selected=\{projectsSubview === "portfolio"\}[\s\S]*?onClick=\{\(\) => setProjectsSubview\("portfolio"\)\}[\s\S]*?Portfolio tracker overview/, "Portfolio must be an independently selectable project tab.");
assert.match(workbook, /aria-selected=\{projectsSubview === "health"\}[\s\S]*?onClick=\{\(\) => setProjectsSubview\("health"\)\}[\s\S]*?Health report/, "The health report must remain a separate project tab.");
assert.match(workbook, /url\.searchParams\.set\("projectView", projectsSubview\)/, "The chosen project tab must persist in the URL.");
assert.match(workbook, /projectsSubview === "health" \|\| \(projectsSubview === "portfolio" && portfolioVisibility === "visible"\)/, "The health report component must support both views and enforce portfolio visibility.");
assert.match(workbook, /view=\{projectsSubview\}/, "The report must receive the selected view.");
assert.match(workbook, /setProjectTrackerTargetId\(projectId\);\s*setProjectsSubview\("tracker"\)/, "Review tracker must retain its project destination.");
assert.match(workbook, /setProjectSetupTargetId\(projectId\);\s*setProjectsSubview\("setup"\)/, "Edit project must retain its project destination.");
assert.match(report, /portfolio/, "The report must expose a distinct portfolio mode.");
assert.match(api, /if \(!access\.isAdmin\)/, "Portfolio data must retain the existing server-side admin restriction.");
console.log("Portfolio navigation contract passed: independent admin tabs, deep links and existing project actions.");
