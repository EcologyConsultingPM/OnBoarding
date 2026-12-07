import { requireSession, serverError } from "../../../lib/serverAuth";
import { requirePortalResource } from "../../../lib/portalVisibility";
import { trackerAllocationsWithDerivedInternalCosts } from "../../../lib/projectTrackerUnassignedActuals";
import { summarizeTrackerFinancialEntries, uniqueTrackerEntries, loadCurrentTrackerRoleRates } from "../../../lib/projectTrackerAllTimesheetTotals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function tableUnavailable(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  return code === "42P01" || code === "42703" || code === "PGRST205" || message.includes("does not exist") || message.includes("schema cache");
}
function number(value) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}
function optionalNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : null;
}
function roundCurrency(value) {
  return Math.round((number(value) + Number.EPSILON) * 100) / 100;
}
function privateResponse(response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  const vary = headers.get("Vary");
  if (!vary?.split(",").some((value) => value.trim().toLowerCase() === "authorization")) headers.set("Vary", vary ? `${vary}, Authorization` : "Authorization");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
const group = (rows) => {
  const map = new Map();
  for (const row of rows || []) {
    if (!map.has(row.project_id)) map.set(row.project_id, []);
    map.get(row.project_id).push(row);
  }
  return map;
};

// Every table is paged in stable ID order, not just timesheets: a truncated
// source list would silently change approved funding and historical labels.
async function pages(query) {
  const rows = [];
  const seen = new Set();
  let expected = null;
  for (;;) {
    const { data, error, count } = await query().order("id", { ascending: true }).range(rows.length, rows.length + 999);
    if (error) return { data: null, error, partial: expected !== null };
    if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 || (expected !== null && count !== expected) ||
      (!data.length && rows.length < count) || rows.length + data.length > count) {
      return { data: null, error: { message: "Report read was incomplete or changed while paging." }, partial: true };
    }
    expected = count;
    for (const row of data) {
      if (row.id == null || seen.has(row.id)) return { data: null, error: { message: "Report read contained missing or duplicate paging keys." }, partial: true };
      seen.add(row.id);
    }
    rows.push(...data);
    if (rows.length === count) return { data: rows, error: null, partial: false };
  }
}

// Read-only report. Project actuals are all unique stored entries, not cached
// allocation totals. Historical work is a subset of those all-entry actuals.
async function report(request) {
  const access = await requireSession(request);
  if (access.error) return access.error;
  if (!access.isAdmin) return Response.json({ error: "Administrators only." }, { status: 403 });
  const denied = await requirePortalResource(access, "admin.projects.tracker");
  if (denied) return denied;
  const [projectsResult, activitiesResult, allocationsResult, entriesResult, sourcesResult, budgetAllocationsResult] = await Promise.all([
    pages(() => access.admin.from("projects").select("id, name, client_name, status, budget_hours, budget_dollars", { count: "exact" }).is("deleted_at", null).neq("status", "archived")),
    pages(() => access.admin.from("project_activities").select("id, project_id, status, budget_hours", { count: "exact" })),
    pages(() => access.admin.from("project_allocations").select("id, project_id, staff_user_id, allocated_hours, hourly_rate, active", { count: "exact" })),
    pages(() => access.admin.from("project_tracker_entries").select("id, project_id, staff_user_id, budget_source_id, budget_allocation_id, hours, custom_data", { count: "exact" })),
    pages(() => access.admin.from("project_budget_sources").select("id, project_id, source_type, approval_status, approved_value, approved_hours", { count: "exact" })),
    pages(() => access.admin.from("project_budget_allocations").select("id, project_id, budget_source_id, status, hours_consumed, charge_out_spend, internal_cost", { count: "exact" })),
  ]);
  for (const result of [projectsResult, activitiesResult, allocationsResult, entriesResult]) if (result.error) throw new Error(result.error.message);
  if (sourcesResult.error && (sourcesResult.partial || !tableUnavailable(sourcesResult.error))) throw new Error(sourcesResult.error.message);
  if (budgetAllocationsResult.error && (budgetAllocationsResult.partial || !tableUnavailable(budgetAllocationsResult.error))) throw new Error(budgetAllocationsResult.error.message);
  const projects = projectsResult.data || [];
  const fundingReady = !sourcesResult.error;
  const sources = sourcesResult.error ? [] : (sourcesResult.data || []);
  if (budgetAllocationsResult.error && sources.some((source) => projects.some((project) => project.id === source.project_id))) throw new Error(budgetAllocationsResult.error.message);
  const activitiesByProject = group(activitiesResult.data);
  const allocByProject = group(allocationsResult.data);
  const entries = entriesResult.data || [];
  const entriesByProject = group(entries);
  const sourcesByProject = group(sources);
  const budgetAllocationsByProject = group(budgetAllocationsResult.data);
  const projectIds = new Set(projects.map((project) => project.id));
  const rateProjectIds = entries.filter((entry) => projectIds.has(entry.project_id) && Number(entry.hours) > 0 && entry.custom_data?.charge_rate_stamped !== true).map((entry) => entry.project_id);
  const ratesByProject = await loadCurrentTrackerRoleRates(access.admin, rateProjectIds);

  const rows = projects.map((p) => {
    const acts = activitiesByProject.get(p.id) || [];
    const total = acts.length;
    const completed = acts.filter((a) => a.status === "completed").length;
    const taskCompletion = total ? Math.round((completed / total) * 100) : 0;
    const alloc = allocByProject.get(p.id) || [];
    const projectSources = sourcesByProject.get(p.id) || [];
    const isApproved = (source) => String(source.approval_status || "draft").toLowerCase() === "approved";
    const approvedOriginal = projectSources.filter((source) => source.source_type === "original" && isApproved(source));
    const approvedVariations = projectSources.filter((source) => source.source_type === "variation" && isApproved(source));
    const approvedSources = [...approvedOriginal, ...approvedVariations];
    const approvedSourceIds = new Set(approvedSources.map((source) => source.id));
    const legacyBudget = fundingReady && !projectSources.length;
    const sumApproved = (items, column) => {
      const values = items.map((source) => optionalNumber(source[column]));
      return values.some((value) => value === null) ? null : values.reduce((sum, value) => sum + value, 0);
    };
    const originalBudget = !fundingReady ? null : legacyBudget ? optionalNumber(p.budget_dollars) : sumApproved(approvedOriginal, "approved_value");
    const variationBudget = !fundingReady ? null : sumApproved(approvedVariations, "approved_value");
    const budgetDollars = originalBudget === null || variationBudget === null ? null : roundCurrency(originalBudget + variationBudget);
    const budgetHours = !fundingReady ? null : legacyBudget ? optionalNumber(p.budget_hours) : sumApproved(approvedSources, "approved_hours");
    const projectEntries = uniqueTrackerEntries(entriesByProject.get(p.id) || []);
    const rates = ratesByProject.get(p.id) || new Map();
    const timesheetActuals = summarizeTrackerFinancialEntries(projectEntries, rates);
    const unassignedTotals = summarizeTrackerFinancialEntries(projectEntries.filter((entry) => entry.budget_source_id === null && entry.budget_allocation_id === null && entry.custom_data?.budget_assignment === "unassigned"), rates);
    const unassigned = { count: unassignedTotals.count, hours: unassignedTotals.hours, chargeOutSpend: unassignedTotals.chargeOutSpend, internalCost: unassignedTotals.internalCost };
    const projectBudgetAllocations = trackerAllocationsWithDerivedInternalCosts(budgetAllocationsByProject.get(p.id) || [], projectEntries);
    const liveAllocationIds = new Set(projectBudgetAllocations.filter((allocation) => allocation.status === "active" && approvedSourceIds.has(allocation.budget_source_id)).map((allocation) => allocation.id));
    const historicalEntries = projectEntries.filter((entry) => entry.budget_allocation_id
      ? !liveAllocationIds.has(entry.budget_allocation_id)
      : Boolean(entry.budget_source_id && !approvedSourceIds.has(entry.budget_source_id)));
    const historicalActuals = fundingReady && !budgetAllocationsResult.error ? summarizeTrackerFinancialEntries(historicalEntries, rates) : null;
    const usedHours = timesheetActuals.hours;
    const currentSpend = timesheetActuals.chargeOutSpend;
    const deliveryCost = timesheetActuals.internalCost;
    const historicalUsedHours = historicalActuals?.hours ?? null;
    const historicalChargeOutSpend = historicalActuals?.chargeOutSpend ?? null;
    const historicalInternalCost = historicalActuals?.internalCost ?? null;
    const lifetimeUsedHours = usedHours;
    const lifetimeChargeOutSpend = currentSpend;
    const lifetimeInternalCost = deliveryCost;
    const remainingHours = budgetHours === null ? null : Math.round((budgetHours - usedHours) * 100) / 100;
    const remainingBudget = currentSpend === null || budgetDollars === null ? null : roundCurrency(budgetDollars - currentSpend);
    const estimatedProfit = budgetDollars === null ? null : roundCurrency(budgetDollars - deliveryCost);
    const hasPaused = acts.some((a) => a.status === "paused_other" || a.status === "need_info");
    // A known priced subtotal is a lower bound even when other entries need rates.
    const knownSpend = currentSpend === null ? timesheetActuals.chargeOutSpendKnown : currentSpend;
    const hoursRisk = budgetHours !== null && (budgetHours > 0 ? usedHours >= budgetHours * 0.9 : usedHours > 0);
    const budgetRisk = budgetDollars !== null && (budgetDollars > 0 ? knownSpend >= budgetDollars * 0.9 : knownSpend > 0);
    const health = hoursRisk || budgetRisk || hasPaused
      ? "At Risk" : !timesheetActuals.chargeOutSpendComplete || budgetDollars === null || budgetHours === null ? "Watch" : "On Track";
    return {
      id: p.id, client: p.client_name || "—", project: p.name,
      taskCompletion, activities: total, teamSize: alloc.length,
      budgetDollars, usedHours, currentSpend, deliveryCost, estimatedProfit, remainingHours,
      chargeOutSpendKnown: timesheetActuals.chargeOutSpendKnown, chargeOutSpendComplete: timesheetActuals.chargeOutSpendComplete, timesheetActuals,
      historicalUsedHours, historicalChargeOutSpend, historicalInternalCost, lifetimeUsedHours, lifetimeChargeOutSpend, lifetimeInternalCost,
      budgetHours, remainingBudget, health, unassigned, fundingReady, legacyBudgetUnverified: legacyBudget,
      internalCostBasis: "recorded_entries_fixed_role_and_mileage; unattributed_allocation_caches_excluded",
      legacyUnattributedAllocationIds: projectBudgetAllocations.filter((allocation) => allocation.internal_cost_basis === "legacy_stored_unattributed").map((allocation) => allocation.id),
    };
  });
  const active = rows.length;
  const atRisk = rows.filter((r) => r.health === "At Risk").length;
  const onTrack = rows.filter((r) => r.health === "On Track").length;
  const watch = rows.filter((r) => r.health === "Watch").length;
  const avgCompletion = active ? Math.round(rows.reduce((s, r) => s + r.taskCompletion, 0) / active) : 0;
  return Response.json({ summary: { active, onTrack, atRisk, watch, avgCompletion }, rows,
    costBasisPercent: null,
    costBasis: { currency: "AUD", hourly: { "Senior Ecologist": 81, Ecologist: 75, "Project Manager": 70 }, mileagePerKilometre: 0.90,
      legacyManual: "Stored unattributed allocation totals are not added to recorded entry actuals." },
  });
}

export async function GET(request) {
  try { return privateResponse(await report(request)); }
  catch (error) { return privateResponse(serverError(error)); }
}
