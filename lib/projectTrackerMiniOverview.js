import { summarizeTrackerFinancialEntries } from "./projectTrackerAllTimesheetTotals";

const CURRENT = new Set(["active", "need_info", "paused_other", "qa_review"]);
const KNOWN = new Set([...CURRENT, "not_commenced", "completed"]);

function sortNumber(value) {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && !value.trim())) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

// Work-plan order is authoritative. Rows without an order go last; creation
// time and ID are deterministic tie-breakers, not predictions of due dates.
function compareActivities(a, b) {
  const left = sortNumber(a.sort_order);
  const right = sortNumber(b.sort_order);
  if (left !== right) return left === null ? 1 : right === null ? -1 : left - right;
  const ac = a.created_at || "\uffff";
  const bc = b.created_at || "\uffff";
  if (ac !== bc) return ac < bc ? -1 : 1;
  const ai = String(a.id || "");
  const bi = String(b.id || "");
  return ai < bi ? -1 : ai > bi ? 1 : 0;
}

function publicActivity(row) {
  return { id: row.id, title: String(row.title || "").trim() || "Untitled activity", status: row.status };
}

export function summarizeOverviewActivities(rows, available = true) {
  if (!available) return { available: false, incomplete: false, current: [], next: [] };
  const sorted = [...rows].sort(compareActivities);
  return {
    available: true,
    incomplete: sorted.some((row) => !KNOWN.has(row.status)),
    current: sorted.filter((row) => CURRENT.has(row.status)).map(publicActivity),
    next: sorted.filter((row) => row.status === "not_commenced").slice(0, 2).map(publicActivity),
  };
}

// Exactly the same all-entry basis as the main tracker; allocations are caches,
// not additional work. An incomplete read or rate is never displayed as zero.
export function overviewCurrentSpend(project, entries, currentRatesByRole = new Map(), entriesAvailable = true) {
  if (!entriesAvailable) return null;
  try {
    const entryRows = entries.filter((row) => row.project_id === project.id);
    return summarizeTrackerFinancialEntries(entryRows, currentRatesByRole).chargeOutSpend;
  } catch {
    return null;
  }
}

export function buildProjectMiniOverview({ projects, activities, entries, ratesByProject = new Map(), availability }) {
  return projects.map((project) => ({
    id: project.id,
    name: String(project.name || "").trim() || "Untitled project",
    clientName: String(project.client_name || "").trim() || null,
    activities: summarizeOverviewActivities(activities.filter((row) => row.project_id === project.id), availability.activities),
    currentSpend: overviewCurrentSpend(project, entries, ratesByProject.get(project.id) || new Map(), availability.entries),
  })).sort((a, b) => a.name.localeCompare(b.name, "en-AU", { sensitivity: "base" }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
