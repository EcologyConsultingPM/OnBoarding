// Navigation context only. Project visibility and personal action authority are
// always resolved again by the receiving authenticated APIs.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABS = new Set(["overview", "team", "activities", "schedule", "qa"]);
const KEYS = new Set(["projectId", "tab", "search", "offset"]);

export function parseStaffProjectLocation(search = "") {
  const params = new URLSearchParams(search);
  const single = key => params.getAll(key).length <= 1 ? params.get(key) : null;
  const projectId = single("projectId") || "";
  const rawSearch = single("search") || "";
  const rawOffset = single("offset") || "0";
  return {
    projectId: UUID.test(projectId) ? projectId : "",
    tab: TABS.has(single("tab")) ? single("tab") : "overview",
    search: rawSearch.length <= 120 && !/[\u0000-\u001f\u007f*]/.test(rawSearch) ? rawSearch.trim() : "",
    offset: /^(0|[1-9]\d*)$/.test(rawOffset) && Number(rawOffset) <= 100000 && Number(rawOffset) % 25 === 0 ? Number(rawOffset) : 0,
  };
}

export function staffProjectReturnHref(location = {}) {
  const params = new URLSearchParams({ projectId: location.projectId || "", tab: location.tab || "overview", search: location.search || "", offset: String(location.offset || 0) });
  const safe = parseStaffProjectLocation(params);
  if (!safe.projectId) return null;
  const result = new URLSearchParams({ projectId: safe.projectId, tab: safe.tab });
  if (safe.search) result.set("search", safe.search);
  if (safe.offset) result.set("offset", String(safe.offset));
  return `/staff/projects?${result}`;
}

export function allowlistedStaffProjectReturn(value) {
  // Reject absolute/protocol-relative URLs, fragments, path normalisation,
  // repeated/unknown parameters and invalid targets instead of redirecting.
  if (typeof value !== "string" || value.length > 2048 || !value.startsWith("/staff/projects?") || /[\u0000-\u001f\u007f\\#]/.test(value)) return null;
  const params = new URLSearchParams(value.slice("/staff/projects?".length));
  if ([...params.keys()].some(key => !KEYS.has(key) || params.getAll(key).length !== 1)) return null;
  const safe = parseStaffProjectLocation(params);
  if (!safe.projectId || params.has("tab") && !TABS.has(params.get("tab")) || params.has("offset") && String(safe.offset) !== params.get("offset") || params.has("search") && safe.search !== params.get("search")) return null;
  return staffProjectReturnHref(safe);
}

export function staffProjectParentFromLocation(href) {
  try {
    const current = new URL(href);
    if (!["/staff/project-tracker", "/staff/qa"].includes(current.pathname) || current.searchParams.getAll("returnTo").length !== 1) return null;
    return allowlistedStaffProjectReturn(current.searchParams.get("returnTo"));
  } catch { return null; }
}

export function staffProjectWorkHref(path, projectId, returnHref) {
  const params = new URLSearchParams({ projectId });
  if (path === "/staff/project-tracker") params.set("tab", "activities");
  const parent = allowlistedStaffProjectReturn(returnHref || "") || staffProjectReturnHref({ projectId });
  if (parent) params.set("returnTo", parent);
  return `${path}?${params}`;
}
