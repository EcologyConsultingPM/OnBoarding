import { trackerChargeRole, trackerEntryChargeTotal } from "./projectTrackerChargeRates";
import { summarizeTrackerUnassignedActuals } from "./projectTrackerUnassignedActuals";

const CURRENT = new Set(["active", "need_info", "paused_other", "qa_review"]);
const KNOWN = new Set([...CURRENT, "not_commenced", "completed"]);
const SOURCE_STATUSES = new Set(["draft", "pending_approval", "approved", "rejected", "closed"]);
const ALLOCATION_STATUSES = new Set(["draft", "active", "closed"]);

function finiteNumber(value) {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && !value.trim())) return null;
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : null;
}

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

// Mirrors buildProjectTracker's chargeOutSpend: active allocations on approved
// original/variation sources + explicitly unassigned actuals, or legacy entry
// charges when there are no source rows. Never return the internal-cost result.
// Stricter than the tracker when a needed input is absent: return null rather
// than manufacture a zero. Historical/non-current allocations are excluded.
export function overviewCurrentSpend(project, sources, allocations, entries, staffAllocations, availability) {
  if (!availability.sources || !availability.allocations || !availability.entries) return null;
  try {
    const sourceRows = sources.filter((row) => row.project_id === project.id);
    const allocationRows = allocations.filter((row) => row.project_id === project.id);
    const entryRows = entries.filter((row) => row.project_id === project.id);
    if (sourceRows.some((row) => !SOURCE_STATUSES.has(row.approval_status) || !["original", "variation", "internal_reallocation"].includes(row.source_type))) return null;
    if (allocationRows.some((row) => !ALLOCATION_STATUSES.has(row.status))) return null;
    const sourceIds = new Set(sourceRows.map((row) => row.id));
    if (allocationRows.some((row) => !sourceIds.has(row.budget_source_id))) return null;
    // The tracker validates explicit unassigned snapshots even on legacy projects.
    const unassignedSpend = summarizeTrackerUnassignedActuals(entryRows).chargeOutSpend;
    let spend;
    if (!sourceRows.length) {
      const needsFallback = entryRows.some((entry) => {
        const meta = entry.custom_data || {};
        return Number(entry.hours) > 0 && !(meta.charge_rate_stamped === true && meta.charge_role === trackerChargeRole(entry.staff_user_id));
      });
      if (needsFallback && !availability.staffAllocations) return null;
      const byStaff = new Map();
      for (const row of staffAllocations.filter((item) => item.project_id === project.id)) {
        if (needsFallback && byStaff.has(row.staff_user_id)) return null;
        byStaff.set(row.staff_user_id, row.hourly_rate);
      }
      spend = entryRows.reduce((total, entry) => {
        const staffRate = finiteNumber(byStaff.get(entry.staff_user_id));
        const defaultRate = finiteNumber(project.default_hourly_rate);
        const fallbackRate = staffRate || defaultRate || 0;
        const meta = entry.custom_data || {};
        const trusted = meta.charge_rate_stamped === true && meta.charge_role === trackerChargeRole(entry.staff_user_id);
        if (!trusted && Number(entry.hours) > 0 && !fallbackRate) throw new Error("Legacy charge rate unavailable");
        return total + trackerEntryChargeTotal(entry, null, fallbackRate);
      }, 0);
    } else {
      const approved = new Set(sourceRows.filter((row) => row.approval_status === "approved" && ["original", "variation"].includes(row.source_type)).map((row) => row.id));
      spend = allocationRows.filter((row) => row.status === "active" && approved.has(row.budget_source_id)).reduce((total, row) => {
        const value = finiteNumber(row.charge_out_spend);
        if (value === null) throw new Error("Allocation spend unavailable");
        return total + value;
      }, unassignedSpend);
    }
    return Number.isFinite(spend) ? Math.round((spend + Number.EPSILON) * 100) / 100 : null;
  } catch {
    return null;
  }
}

export function buildProjectMiniOverview({ projects, activities, sources, allocations, entries, staffAllocations, availability }) {
  return projects.map((project) => ({
    id: project.id,
    name: String(project.name || "").trim() || "Untitled project",
    clientName: String(project.client_name || "").trim() || null,
    activities: summarizeOverviewActivities(activities.filter((row) => row.project_id === project.id), availability.activities),
    currentSpend: overviewCurrentSpend(project, sources, allocations, entries, staffAllocations, availability),
  })).sort((a, b) => a.name.localeCompare(b.name, "en-AU", { sensitivity: "base" }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
