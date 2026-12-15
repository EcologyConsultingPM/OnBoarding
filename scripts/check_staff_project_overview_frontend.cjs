const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const babel = require("next/dist/compiled/babel/core");
const React = require("react");
const render = require("react-dom/server").renderToStaticMarkup;
const base = path.resolve(__dirname, "..");
let stateIndex = 0,
  overrides = {},
  states = [],
  auth = {},
  overview;
const reactMock = {
  ...React,
  useState(initial) {
    const id = stateIndex++;
    const value = Object.hasOwn(overrides, id)
      ? overrides[id]
      : typeof initial === "function"
        ? initial()
        : initial;
    states[id] = value;
    return [value, () => {}];
  },
};
function load(file) {
  const m = new Module(path.join(base, file), module);
  m.filename = path.join(base, file);
  m.paths = Module._nodeModulePaths(path.dirname(m.filename));
  const original = m.require.bind(m);
  m.require = function (spec) {
    if (spec === "react") return reactMock;
    if (spec.startsWith("@babel/runtime/"))
      return original("next/dist/compiled/" + spec);
    if (spec.endsWith("AuthProvider")) return { useAuth: () => auth };
    if (spec.endsWith("projectSourceSignals"))
      return { PROJECT_SOURCES_CHANGED: "ec:project-sources-changed" };
    if (spec.endsWith("WorkspaceNav"))
      return {
        __esModule: true,
        default: () =>
          React.createElement("a", { href: "/?portal=staff" }, "Staff home"),
      };
    if (spec.endsWith(".module.css"))
      return {
        __esModule: true,
        default: new Proxy({}, { get: (_, key) => String(key) }),
      };
    if (spec.endsWith("StaffProjectOverview")) return overview;
    return original(spec);
  };
  const code = babel.transformSync(fs.readFileSync(m.filename, "utf8"), {
    presets: [["next/babel", { "preset-env": { modules: "commonjs" } }]],
    filename: m.filename,
    babelrc: false,
    configFile: false,
  }).code;
  m._compile(code, m.filename);
  return m.exports;
}
function markup(component, props = {}, state = {}) {
  stateIndex = 0;
  overrides = state;
  states = [];
  return render(React.createElement(component, props));
}
function check(value, text) {
  assert.ok(value, text);
  console.log("PASS", text);
}
overview = load("components/StaffProjectOverview.js");
const page = load("app/staff-projects-preview/page.js");
const data = page.default().props.previewData;
check(
  data.projects.length === 3 &&
    data.projects.some((project) => !project.isTeamMember),
  "design preview includes assigned and unassigned active projects",
);
check(
  page.metadata.robots.index === false,
  "synthetic design route is not intended for indexing",
);
const basePreview = markup(overview.default, { previewData: data });
const tabIndex = states.findIndex((value) => value === "overview");
check(
  basePreview.includes(
    "Design preview · illustrative project information · no live data or amendments",
  ),
  "preview is clearly labelled illustrative and read only",
);
check(
  basePreview.includes("Coastal woodland") &&
    basePreview.includes("Wetland monitoring") &&
    basePreview.includes("Restoration feasibility"),
  "all active projects are browseable regardless of team membership",
);
for (const tab of ["overview", "team", "activities", "schedule", "qa"]) {
  const html = markup(
    overview.default,
    { previewData: data },
    { [tabIndex]: tab },
  );
  check(
    !/Save changes|Save activity|Update progress|Add team member|Approve task/.test(
      html,
    ),
    `${tab} contains no mutation controls`,
  );
  check(
    !html.includes("Open my work") && !html.includes("Open my QA workspace"),
    `${tab} synthetic mode never grants live task or signing links`,
  );
  check(
    html.includes('role="tabpanel"') && html.includes('aria-selected="true"'),
    `${tab} renders an identified selected tab panel`,
  );
  if (tab === "team")
    check(
      html.includes("Sam Riley") &&
        html.includes("Overseeing Senior Ecologist"),
      "current team names and roles render separately from timesheet contributors",
    );
  if (tab === "activities")
    check(
      html.includes("Vegetation field survey") &&
        html.includes("Awaiting response") &&
        html.includes("View only"),
      "activities show assignees, individual acceptance, dates, progress and view-only status",
    );
  if (tab === "schedule")
    check(
      html.includes("Field survey window") && html.includes("Milestone"),
      "schedule renders project dates and milestones",
    );
  if (tab === "qa")
    check(
      html.includes("G0") &&
        html.includes("Current approval") &&
        html.includes("Survey planning"),
      "project-specific QA renders gate currency and stage progress",
    );
}
const wetland = data.details["illustrative-wetland"];
const overrun = markup(overview.ProjectBrief, {
  project: wetland,
  visibility: data.visibility,
});
check(
  overrun.includes("-7.5 h") && overrun.includes("-$1,250.00"),
  "negative remaining hours and budgets stay negative",
);
check(
  overview.financialTone(20, 100) === "healthy" &&
    overview.financialTone(10, 100) === "watch" &&
    overview.financialTone(-1, 100) === "over" &&
    overview.financialTone(null, 100) === "unavailable",
  "budget and hours thresholds classify healthy, near-limit, overrun and unavailable values",
);
check(
  overrun.includes('data-financial-tone="over"') &&
    overrun.includes("10% or less remaining") &&
    overrun.includes("Over budget"),
  "financial status colours are labelled in the project overview",
);
const absent = markup(overview.ProjectBrief, {
  project: data.details["illustrative-restoration"],
  visibility: data.visibility,
});
check(
  absent.includes("Unavailable") && absent.includes("not been configured"),
  "missing tracker and unconfigured QA are explicit, not fabricated zero or approvals",
);
check(
  overview.formatOverviewBudget(0) === "$0.00" &&
    overview.formatOverviewHours(0) === "0 h",
  "genuine zero values remain distinguishable from unavailable",
);
check(
  overview.formatOverviewHours(null) === "Unavailable" &&
    overview.formatOverviewBudget(undefined) === "Unavailable",
  "null and missing balances never turn into zero",
);
check(
  overview.formatOverviewDate("2026-12-12").includes("12 Dec 2026"),
  "date-only schedule values keep their calendar date",
);
const hidden = { activities: false, tracker: false, qa: false };
const hiddenProps = { ...data, visibility: hidden };
const hiddenHtml = markup(overview.default, { previewData: hiddenProps });
check(
  !hiddenHtml.includes("Hours remaining") &&
    !hiddenHtml.includes("QA position") &&
    !hiddenHtml.includes("Project QA") &&
    !hiddenHtml.includes("Work activities"),
  "child-hidden tracker, activities and QA are not rendered",
);
const mine = markup(overview.ProjectActivities, {
  project: data.project,
  readOnly: false,
  visibility: data.visibility,
});
check(
  (mine.match(/Open my work/g) || []).length === 1,
  "only an explicitly permitted own accepted activity links to its controlled workspace",
);
check(
  mine.includes("projectId=illustrative-woodland&amp;tab=activities"),
  "own-work deep link selects the project and activities tab",
);
const unassigned = markup(overview.ProjectActivities, {
  project: wetland,
  readOnly: false,
  visibility: data.visibility,
});
check(
  !unassigned.includes("Open my work"),
  "unassigned project browsing supplies no activity action link",
);
const unassignedQA = markup(overview.ProjectQA, {
  project: wetland,
  readOnly: false,
});
check(
  !unassignedQA.includes("Open my QA workspace"),
  "unassigned project browsing supplies no QA signing workspace link",
);
const unavailable = markup(overview.ProjectTeam, {
  project: { ...data.project, availability: { team: "unavailable" } },
});
check(
  unavailable.includes("unavailable") &&
    !unavailable.includes("No current team"),
  "team read failure is not reported as an empty team",
);
auth = {};
check(
  markup(overview.default).includes("Sign in to view") &&
    !markup(overview.default).includes("Coastal woodland"),
  "signed-out mode contains no project or illustrative records",
);
auth = {
  session: { access_token: "isolated-test-token", user: { id: "new-actor" } },
};
const state = {
  0: data.projects,
  1: data.project.id,
  2: data.project,
  3: data.visibility,
  9: false,
  15: "previous-actor",
};
const changedActor = markup(overview.default, {}, state);
check(
  changedActor.includes("authorised project overview") &&
    !changedActor.includes(data.project.name),
  "account switch hides the previous account data before effects run",
);
const hostile = {
  ...data.project,
  name: "<script>alert(1)</script>",
  description: "<img src=x onerror=alert(1)>",
};
const escaped = markup(overview.ProjectBrief, {
  project: hostile,
  visibility: data.visibility,
});
check(
  escaped.includes("&lt;img") && !escaped.includes("<img src=x"),
  "project descriptions render as escaped text",
);
const source = fs.readFileSync(
  path.join(base, "components/StaffProjectOverview.js"),
  "utf8",
);
check(
  !/method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/.test(source),
  "overview requests are read-only GET requests",
);
check(
  source.includes("generation !== detailGeneration.current") &&
    source.includes("controller.abort()") &&
    source.includes("body.project.id !== selectedId"),
  "detail refresh rejects stale or mismatched project responses",
);
check(
  source.includes("project-activities-updated") &&
    source.includes("project-schedule-updated") &&
    source.includes("visibilitychange") &&
    source.includes("60000"),
  "overview refreshes on existing source events, return and visible-page interval",
);
const trackerPage = fs.readFileSync(
  path.join(base, "app/staff/project-tracker/page.js"),
  "utf8",
);
check(
  trackerPage.includes("initialProjectId={location.projectId}") &&
    trackerPage.includes("initialTab={location.tab}") &&
    trackerPage.includes("mustChangePassword"),
  "tracker deep link retains real authentication and existing assigned-work component",
);
const entry = load("components/StaffMyProjects.js");
check(
  entry.default().type === overview.default,
  "staff Projects entry uses the broad read-only overview",
);
const trackerSource = fs.readFileSync(
  path.join(base, "components/StaffProjectTracker.js"),
  "utf8",
);
const selectionSource =
  "function selectTrackerProject" +
  trackerSource
    .split("function selectTrackerProject")[1]
    .split("\nfunction projectDeliveryStatus")[0];
const selectTrackerProject = require("node:vm").runInNewContext(
  selectionSource + "; selectTrackerProject;",
);
const otherProject = { id: "other", isAssigned: true };
const requestedProject = { id: "requested", isAssigned: true };
const hiddenEntry = { id: "requested", isAssigned: false };
check(
  selectTrackerProject([otherProject], [otherProject, hiddenEntry], {
    requestedId: "requested",
    savedId: "other",
  }) === null,
  "accepted activity on a hidden/unlocked tracker never opens a saved or first alternative project",
);
check(
  selectTrackerProject([otherProject], [otherProject, hiddenEntry], {
    currentId: "requested",
    requestedId: "requested",
    savedId: "other",
  }) === null,
  "revoked target tracker clears its old selection rather than downgrading into another project",
);
check(
  selectTrackerProject(
    [otherProject, requestedProject],
    [otherProject, requestedProject],
    { requestedId: "requested", savedId: "other" },
  ).id === "requested",
  "available explicit tracker target takes precedence over saved or first fallback",
);
check(
  selectTrackerProject([otherProject], [otherProject], { savedId: "other" })
    .id === "other",
  "ordinary untargeted tracker preserves its saved selection",
);
check(
  selectTrackerProject([otherProject], [otherProject], {
    requestedId: "requested",
    currentId: "other",
  }).id === "other",
  "a deliberate sidebar choice remains possible after an unavailable explicit target",
);
check(
  trackerSource.includes("No other project has been opened automatically.") &&
    trackerSource.includes("historyProjects.length && !initialProjectId"),
  "unavailable target is explained and imported history cannot silently replace it",
);
console.log(
  "Staff project overview frontend checks passed without a browser, credentials or live API.",
);
