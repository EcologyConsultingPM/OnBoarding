import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { budgetPeriodPatch } from "../../../../lib/projectBudgetPeriods";
import { trackerAllocationsWithDerivedInternalCosts, loadTrackerEntryPages } from "../../../../lib/projectTrackerUnassignedActuals";
import { summarizeTrackerFinancialEntries, uniqueTrackerEntries, loadCurrentTrackerRoleRates } from "../../../../lib/projectTrackerAllTimesheetTotals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROJECT_COLUMNS = "id, name, client_name, description, start_date, end_date, budget_hours, budget_dollars, default_hourly_rate, status, updated_at, manual_health_status, manual_health_note, manual_health_set_by, manual_health_set_at";
const SOURCE_COLUMNS = "id, project_id, source_code, source_name, source_type, approved_value, approved_hours, approval_status, variation_reason, effective_date, service_period_start, service_period_end, created_at, updated_at";
const ALLOCATION_COLUMNS = "id, project_id, budget_source_id, allocation_code, allocation_name, allocation_value, allocation_hours, hours_consumed, charge_out_spend, internal_cost, threshold_percent, status, staff_visible, created_at, updated_at";

function jsonError(error, status = 400) {
  return Response.json({ error }, { status });
}

function privatePortfolioResponse(response) {
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.append("Vary", "Authorization");
  return response;
}

function tableUnavailable(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  return code === "42P01" || code === "42703" || code === "PGRST205" || message.includes("does not exist") || message.includes("schema cache");
}

// Multi-assignee support is additive. An unavailable join table must preserve
// the scalar staff_user_id projection used by existing tracker consumers.
function assignmentTableUnavailable(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  return code === "42P01" || code === "42703" || code === "PGRST204" || code === "PGRST205" || message.includes("project_activity_assignees") || message.includes("schema cache") || message.includes("does not exist");
}

function assignmentsByActivity(rows) {
  const result = new Map();
  for (const row of rows || []) {
    if (!result.has(row.activity_id)) result.set(row.activity_id, []);
    result.get(row.activity_id).push(row);
  }
  return result;
}

function number(value) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function roundCurrency(value) {
  // Small floating-point residues from quarter-hour records must not leak into
  // a user-facing AUD balance or create a one-cent disagreement between cards.
  return Math.round((number(value) + Number.EPSILON) * 100) / 100;
}

function optionalNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : null;
}

function budgetNumber(value) {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && !value.trim())) return null;
  return optionalNumber(value);
}

function validId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

async function requireAdmin(request) {
  const access = await requireSession(request);
  if (access.error) return { error: access.error };
  if (!access.isAdmin) return { error: jsonError("Administrator access is required.", 403) };
  return { access };
}

function sourceStatus(source) {
  return String(source.approval_status || "draft").toLowerCase();
}

function healthForAllocation(allocation) {
  const budget = number(allocation.allocation_value);
  const spent = number(allocation.charge_out_spend);
  const hours = number(allocation.allocation_hours);
  const consumed = number(allocation.hours_consumed);
  const threshold = number(allocation.threshold_percent) || 80;
  const valueRatio = budget > 0 ? (spent / budget) * 100 : 0;
  const hourRatio = hours > 0 ? (consumed / hours) * 100 : 0;
  const ratio = Math.max(valueRatio, hourRatio);
  // "At risk" means 10% or less of budget/hours remaining (90%+ consumed) —
  // previously this only triggered once the budget was already fully or
  // over-consumed (100%+), which is a warning that arrives too late to act
  // on. "Watch" keeps the existing configurable threshold (defaulting 80%).
  if (ratio >= 90) return "at_risk";
  if (ratio >= threshold) return "watch";
  return "on_track";
}

function buildProjectTracker(project, sources, allocations, activities, trackerEntries, teamCount, settings, staffNames, activityAssignees, assignmentTableReady, legacyRateByStaff = new Map(), currentRatesByRole = new Map(), sourceTableReady = true, allocationTableReady = true) {
  const projectSources = sources.filter((source) => source.project_id === project.id);
  // Paging or a repeated in-memory row must not charge one database entry twice.
  const projectEntries = uniqueTrackerEntries(trackerEntries.filter((entry) => entry.project_id === project.id));
  const projectAllocations = trackerAllocationsWithDerivedInternalCosts(allocations.filter((allocation) => allocation.project_id === project.id), projectEntries);
  const original = projectSources.filter((source) => source.source_type === "original");
  // Funding includes only approved original and variation sources, not old
  // cached project budgets or closed baselines. Actuals have a different rule:
  // every project timesheet entry consumes the overall funding once.
  const approvedOriginal = original.filter((source) => sourceStatus(source) === "approved");
  const variations = projectSources.filter((source) => source.source_type === "variation" && sourceStatus(source) === "approved");
  const approvedSourceIds = new Set([...approvedOriginal, ...variations].map((source) => source.id));
  const liveAllocations = projectAllocations.filter((allocation) => allocation.status === "active" && approvedSourceIds.has(allocation.budget_source_id));
  // A variation can be the sole current accepted scope. Never add the project
  // register's cached budget to it, even when the original source is closed.
  // A missing table is not evidence of a source-free legacy project.
  const legacyBudget = sourceTableReady && !projectSources.length;
  const sumApproved = (rows, column) => {
    const values = rows.map((source) => budgetNumber(source[column]));
    return values.some((value) => value === null) ? null : values.reduce((sum, value) => sum + value, 0);
  };
  const originalBudget = !sourceTableReady ? null : legacyBudget ? budgetNumber(project.budget_dollars) : sumApproved(approvedOriginal, "approved_value");
  const variationBudget = !sourceTableReady ? null : sumApproved(variations, "approved_value");
  const overallBudget = originalBudget === null || variationBudget === null ? null : roundCurrency(originalBudget + variationBudget);
  const budgetHours = !sourceTableReady ? null : legacyBudget ? budgetNumber(project.budget_hours) : sumApproved([...approvedOriginal, ...variations], "approved_hours");
  const budgetBasis = !sourceTableReady ? "unavailable" : legacyBudget ? "legacy_unverified" : overallBudget === null || budgetHours === null ? "approved_sources_incomplete" : "approved_sources";
  const budgetVerified = budgetBasis === "approved_sources";
  const unassignedEntries = projectEntries.filter((entry) => entry.budget_source_id === null && entry.budget_allocation_id === null && entry.custom_data?.budget_assignment === "unassigned");
  const unassignedTotals = summarizeTrackerFinancialEntries(unassignedEntries, currentRatesByRole);
  // Preserve the established unassigned shape; additional completeness is
  // available in the full project totals and in the dedicated fields below.
  const unassigned = { count: unassignedTotals.count, hours: unassignedTotals.hours, chargeOutSpend: unassignedTotals.chargeOutSpend, internalCost: unassignedTotals.internalCost };
  const timesheetActuals = summarizeTrackerFinancialEntries(projectEntries, currentRatesByRole);
  const chargeOutSpend = timesheetActuals.chargeOutSpend;
  const internalCost = timesheetActuals.internalCost;
  // Budget position is charge-out expenditure; profit instead uses internal
  // delivery cost. Never substitute one measure for the other.
  const estimatedProfit = overallBudget === null ? null : roundCurrency(overallBudget - internalCost);
  const usedHours = timesheetActuals.hours;
  // Historical is a subset of the all-entry project total, not an additional
  // amount to add to it. Orphaned references are included as historical work.
  const liveAllocationIds = new Set(liveAllocations.map((allocation) => allocation.id));
  const historicalEntries = projectEntries.filter((entry) => entry.budget_allocation_id
    ? !liveAllocationIds.has(entry.budget_allocation_id)
    : Boolean(entry.budget_source_id && !approvedSourceIds.has(entry.budget_source_id)));
  const historicalActuals = sourceTableReady && allocationTableReady ? summarizeTrackerFinancialEntries(historicalEntries, currentRatesByRole) : null;
  const historicalUsedHours = historicalActuals?.hours ?? null;
  const historicalChargeOutSpend = historicalActuals?.chargeOutSpend ?? null;
  const historicalInternalCost = historicalActuals?.internalCost ?? null;
  const lifetimeUsedHours = usedHours;
  const lifetimeChargeOutSpend = chargeOutSpend;
  const lifetimeInternalCost = internalCost;
  const internalCostBasis = "All recorded entries: trusted internal snapshots or fixed 81/75/70 AUD/h and 0.90 AUD/km. Unattributed allocation totals are shown separately, not added to project actuals or profit.";
  const legacyUnattributedAllocationIds = projectAllocations.filter((allocation) => allocation.internal_cost_basis === "legacy_stored_unattributed").map((allocation) => allocation.id);
  const unattributedAllocations = projectAllocations.filter((allocation) => allocation.internal_cost_basis === "legacy_stored_unattributed");
  const unattributedAllocationActuals = {
    allocationIds: legacyUnattributedAllocationIds,
    hours: unattributedAllocations.reduce((sum, allocation) => sum + number(allocation.hours_consumed), 0),
    chargeOutSpend: roundCurrency(unattributedAllocations.reduce((sum, allocation) => sum + number(allocation.charge_out_spend), 0)),
    internalCost: roundCurrency(unattributedAllocations.reduce((sum, allocation) => sum + number(allocation.internal_cost), 0)),
    includedInProjectTotals: false,
    basis: "Stored allocation totals without matching entries may be manual or stale; they cannot safely be identified as separate non-timesheet actuals.",
  };
  const relevantActivities = activities.filter((activity) => activity.project_id === project.id);
  const completedActivities = relevantActivities.filter((activity) => activity.status === "completed").length;
  const taskCompletion = relevantActivities.length ? Math.round((relevantActivities.reduce((sum, activity) => sum + Math.max(0, Math.min(100, number(activity.progress_percent))), 0) / relevantActivities.length) * 100) / 100 : 0;
  const pausedActivities = relevantActivities.filter((activity) => ["need_info", "paused_other"].includes(activity.status)).length;
  const today = new Date().toISOString().slice(0, 10);
  const overdueActivities = relevantActivities.filter((activity) => activity.due_date && activity.due_date < today && activity.status !== "completed").length;
  const completionDurations = relevantActivities
    .filter((activity) => activity.assigned_at && activity.completed_at)
    .map((activity) => Math.max(0, (new Date(activity.completed_at).getTime() - new Date(activity.assigned_at).getTime()) / 86400000));
  const averageDeliveryDays = completionDurations.length ? Math.round((completionDurations.reduce((sum, days) => sum + days, 0) / completionDurations.length) * 10) / 10 : null;
  const utilisationPercent = budgetHours > 0 ? Math.round((usedHours / budgetHours) * 1000) / 10 : null;
  // Earned-value forecast: project total hours needed at completion based on
  // actual work progress (taskCompletion), not on how much of the budget has
  // been spent — those are different signals. A project at 50% of budget
  // hours but only 30% of activities complete is heading for an overrun,
  // and forecasting from hours-consumed alone would hide that. Guarded at
  // 5% minimum progress since a forecast from near-zero completion is not
  // meaningful (dividing by an almost-zero percentage produces a huge,
  // misleading number rather than a useful early signal).
  const forecastHours = usedHours > 0 && taskCompletion > 5 ? Math.round((usedHours / (taskCompletion / 100)) * 10) / 10 : null;
  const hoursVariance = forecastHours !== null && budgetHours > 0 ? Math.round((forecastHours - budgetHours) * 10) / 10 : null;
  const profitabilityPercent = overallBudget > 0 ? Math.round((estimatedProfit / overallBudget) * 1000) / 10 : null;
  const atRiskAllocations = liveAllocations.filter((allocation) => healthForAllocation(allocation) === "at_risk").length;
  const watchAllocations = liveAllocations.filter((allocation) => healthForAllocation(allocation) === "watch").length;
  // 90% consumed = "10% remaining", matching atRiskAllocations' own threshold
  // above — previously this only fired once fully over-budget (100%+).
  const budgetNearlyGone = overallBudget !== null && (overallBudget > 0 ? timesheetActuals.chargeOutSpendKnown >= overallBudget * 0.9 : timesheetActuals.chargeOutSpendKnown > 0);
  const hoursNearlyGone = budgetHours !== null && (budgetHours > 0 ? usedHours >= budgetHours * 0.9 : usedHours > 0);
  const healthReasons = [];
  if (atRiskAllocations) healthReasons.push(`${atRiskAllocations} budget allocation${atRiskAllocations === 1 ? "" : "s"} at 90%+ of its limit`);
  if (pausedActivities) healthReasons.push(`${pausedActivities} activit${pausedActivities === 1 ? "y" : "ies"} paused or needing information`);
  if (overdueActivities) healthReasons.push(`${overdueActivities} activit${overdueActivities === 1 ? "y" : "ies"} overdue`);
  if (budgetNearlyGone) {
    const label = timesheetActuals.chargeOutSpendComplete ? "Charge-out spend" : "Known charge-out subtotal (incomplete)";
    healthReasons.push(overallBudget > 0 ? `${label} at ${Math.round((timesheetActuals.chargeOutSpendKnown / overallBudget) * 100)}% of the overall budget` : `${label} exceeds the zero overall budget`);
  }
  if (hoursNearlyGone) healthReasons.push(budgetHours > 0 ? `Hours consumed at ${Math.round((usedHours / budgetHours) * 100)}% of budgeted hours` : "Hours consumed exceed zero budgeted hours");
  if (!timesheetActuals.chargeOutSpendComplete) healthReasons.push("Charge-out spend and remaining budget are unavailable: review invalid recorded rates and confirm missing project role rates.");
  if (overallBudget === null || budgetHours === null) healthReasons.push("Approved budget or budgeted hours are unavailable.");
  if (legacyBudget) healthReasons.push("Legacy project-register budget is unverified; no budget sources are recorded.");
  if (!allocationTableReady) healthReasons.push("Budget allocations are unavailable.");
  if (!healthReasons.length && watchAllocations) healthReasons.push(`${watchAllocations} allocation${watchAllocations === 1 ? "" : "s"} approaching its threshold`);
  if (!healthReasons.length && utilisationPercent !== null && utilisationPercent >= 80) healthReasons.push(`Overall hours utilisation at ${utilisationPercent}%`);
  const computedHealth = atRiskAllocations || pausedActivities || overdueActivities || budgetNearlyGone || hoursNearlyGone ? "At Risk" : watchAllocations || !timesheetActuals.chargeOutSpendComplete || overallBudget === null || budgetHours === null || !allocationTableReady || (utilisationPercent !== null && utilisationPercent >= 80) ? "Watch" : "On Track";
  const health = project.manual_health_status || computedHealth;
  const healthOverridden = Boolean(project.manual_health_status && project.manual_health_status !== computedHealth);
  if (healthOverridden) healthReasons.unshift(`Manually set to ${project.manual_health_status} by an admin${project.manual_health_note ? `: ${project.manual_health_note}` : ""} (system would show ${computedHealth})`);

  return {
    id: project.id,
    name: project.name,
    clientName: project.client_name || "Client not recorded",
    description: project.description || "",
    startDate: project.start_date,
    endDate: project.end_date,
    status: project.status,
    teamCount,
    trackerVisible: Boolean(settings?.tracker_visible),
    taskCompletion,
    health,
    healthReasons,
    computedHealth,
    healthOverridden,
    manualHealthStatus: project.manual_health_status || null,
    manualHealthNote: project.manual_health_note || null,
    financials: { originalBudget, variationBudget, overallBudget, budgetBasis, budgetVerified, chargeOutSpend, chargeOutSpendKnown: timesheetActuals.chargeOutSpendKnown, chargeOutSpendComplete: timesheetActuals.chargeOutSpendComplete, timesheetActuals, historicalActuals, unattributedAllocationActuals: allocationTableReady ? unattributedAllocationActuals : null, internalCost, internalCostBasis, legacyUnattributedAllocationIds, estimatedProfit, profitabilityPercent, budgetHours, usedHours, historicalUsedHours, historicalChargeOutSpend, historicalInternalCost, lifetimeUsedHours, lifetimeChargeOutSpend, lifetimeInternalCost, unassigned, utilisationPercent, remainingBudget: overallBudget === null || chargeOutSpend === null ? null : roundCurrency(overallBudget - chargeOutSpend), remainingHours: budgetHours === null ? null : Math.round((budgetHours - usedHours) * 100) / 100, forecastHours, hoursVariance },
    sources: projectSources.map((source) => ({ ...source, allocations: projectAllocations.filter((allocation) => allocation.budget_source_id === source.id).map((allocation) => ({ ...allocation, health: healthForAllocation(allocation) })) })),
    activitySummary: { total: relevantActivities.length, completed: completedActivities, paused: pausedActivities, overdue: overdueActivities, completionPercent: taskCompletion, averageDeliveryDays, atRiskAllocations, watchAllocations },
    entrySummary: {
      unassigned,
      count: projectEntries.length,
      submittedHours: projectEntries.reduce((sum, entry) => sum + number(entry.hours), 0),
      approvedHours: projectEntries.filter((e) => e.status === "completed").reduce((sum, entry) => sum + number(entry.hours), 0),
      awaitingHours: projectEntries.filter((e) => e.status === "active").reduce((sum, entry) => sum + number(entry.hours), 0),
      recent: projectEntries.sort((left, right) => new Date(right.created_at || 0) - new Date(left.created_at || 0)).slice(0, 8),
      all: projectEntries.map((entry) => ({ ...entry, staff_name: staffNames?.get(entry.staff_user_id) || "Unknown" })),
    },
    // Activity Position: what's allocated per activity, how much has actually
    // been recorded against it, and what's left — kept distinct from Budget
    // Allocations (which is money/category-level, not per-activity).
    activityPosition: relevantActivities.filter((a) => (a.title || "").trim()).map((activity) => {
      const actualHours = projectEntries.filter((e) => e.activity_category === activity.task_category).reduce((sum, e) => sum + number(e.hours), 0);
      const allocatedHours = number(activity.budget_hours);
      const assignmentRows = activityAssignees.get(activity.id) || [];
      const assignees = assignmentTableReady
        ? assignmentRows.map((row) => ({
          staffUserId: row.staff_user_id,
          staffName: staffNames?.get(row.staff_user_id) || "Allocated team member",
          allocatedHours: row.allocated_hours ?? null,
          acceptanceStatus: row.acceptance_status || "accepted",
        }))
        : activity.staff_user_id
          ? [{ staffUserId: activity.staff_user_id, staffName: staffNames?.get(activity.staff_user_id) || "Allocated team member", allocatedHours: activity.budget_hours ?? null, acceptanceStatus: activity.acceptance_status || "accepted" }]
          : [];
      const staffUserId = activity.staff_user_id || assignees[0]?.staffUserId || null;
      return {
        id: activity.id,
        title: activity.title,
        category: activity.task_category,
        // The legacy scalar fields remain for override/editor consumers while
        // assignees/staffNames expose the full shared-work team.
        assignedTo: staffUserId ? staffNames?.get(staffUserId) || "Allocated team member" : "Unassigned",
        staffUserId,
        assignees,
        staffNames: assignees.map((assignee) => assignee.staffName),
        allocatedHours,
        actualHours,
        remainingHours: allocatedHours ? Math.round((allocatedHours - actualHours) * 10) / 10 : null,
        status: activity.status,
        progressPercent: number(activity.progress_percent),
      };
    }),
  };
}

// Counts detect truncated responses, unexpectedly small server page limits, and
// changes in row count between pages. A later failure can never become an empty
// result or a legacy fallback. Ordering uses a unique, immutable database key.
async function trackerPages(buildQuery, orderColumn = "id") {
  const rows = [];
  const seen = new Set();
  let expected = null;
  for (;;) {
    const { data, error, count } = await buildQuery().order(orderColumn, { ascending: true }).range(rows.length, rows.length + 999);
    if (error) return { data: null, error, partial: expected !== null };
    if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 || (expected !== null && expected !== count)) {
      return { data: null, error: { message: "Tracker read was incomplete or changed while paging." }, partial: true };
    }
    expected = count;
    if ((!data.length && rows.length < count) || rows.length + data.length > count) {
      return { data: null, error: { message: "Tracker read returned an incomplete page." }, partial: true };
    }
    for (const row of data) {
      const key = row?.[orderColumn];
      if (key == null || seen.has(key)) return { data: null, error: { message: "Tracker read contained missing or duplicate paging keys." }, partial: true };
      seen.add(key);
    }
    rows.push(...data);
    if (rows.length === count) return { data: rows, error: null, partial: false };
  }
}

async function trackerBatches(ids, buildQuery, orderColumn = "id") {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const rows = [];
  for (let start = 0; start < uniqueIds.length; start += 500) {
    const batch = uniqueIds.slice(start, start + 500);
    const result = await trackerPages(() => buildQuery(batch), orderColumn);
    if (result.error) return { ...result, partial: result.partial || start > 0 };
    rows.push(...result.data);
  }
  return { data: rows, error: null, partial: false };
}

function rejectPartialOrUnexpected(result, unavailable = tableUnavailable) {
  if (result.error && (result.partial || !unavailable(result.error))) throw new Error(result.error.message);
}

async function trackerData(access, requestedProjectId = "", portfolioView = false) {
  const admin = access.admin;
  const projectsResult = await trackerPages(() => {
    const query = admin.from("projects").select(PROJECT_COLUMNS, { count: "exact" }).is("deleted_at", null).neq("status", "archived");
    return requestedProjectId ? query.eq("id", requestedProjectId) : query.eq("status", "active");
  });
  if (projectsResult.error) throw new Error(projectsResult.error.message);
  const projects = projectsResult.data;
  const ids = projects.map((project) => project.id);
  if (!ids.length) return { projects: [], financialReady: true };

  let [activitiesResult, allocationsResult, settingsResult, sourcesResult, trackerAllocationsResult, trackerEntriesResult] = await Promise.all([
    trackerBatches(ids, (batch) => admin.from("project_activities").select("id, project_id, status, acceptance_status, progress_percent, due_date, assigned_at, completed_at, is_active, staff_user_id, task_category, title, budget_hours", { count: "exact" }).in("project_id", batch).eq("is_active", true)),
    trackerBatches(ids, (batch) => admin.from("project_allocations").select("id, project_id, staff_user_id, active, hourly_rate", { count: "exact" }).in("project_id", batch)),
    trackerBatches(ids, (batch) => admin.from("project_tracker_settings").select("project_id, tracker_visible", { count: "exact" }).in("project_id", batch), "project_id"),
    trackerBatches(ids, (batch) => admin.from("project_budget_sources").select(SOURCE_COLUMNS, { count: "exact" }).in("project_id", batch)),
    trackerBatches(ids, (batch) => admin.from("project_budget_allocations").select(ALLOCATION_COLUMNS, { count: "exact" }).in("project_id", batch)),
    trackerBatches(ids, (batch) => admin.from("project_tracker_entries").select("id, project_id, staff_user_id, entered_by_admin_id, budget_source_id, budget_allocation_id, work_date, activity_category, activity_information, hours, status, notable_issues, custom_data, created_at", { count: "exact" }).in("project_id", batch)),
  ]);

  if (activitiesResult.error && !activitiesResult.partial && tableUnavailable(activitiesResult.error)) {
    activitiesResult = await trackerBatches(ids, (batch) => admin.from("project_activities").select("id, project_id, status", { count: "exact" }).in("project_id", batch));
  }
  if (activitiesResult.error) throw new Error(activitiesResult.error.message);
  rejectPartialOrUnexpected(allocationsResult);
  rejectPartialOrUnexpected(settingsResult);
  rejectPartialOrUnexpected(sourcesResult);
  rejectPartialOrUnexpected(trackerAllocationsResult);
  // An unavailable entries table is not zero work.
  if (trackerEntriesResult.error) throw new Error(trackerEntriesResult.error.message);
  const sourceTableReady = !sourcesResult.error;
  const allocationTableReady = !trackerAllocationsResult.error;
  const financialReady = sourceTableReady && allocationTableReady;

  // Only rows without a recorded snapshot can use a current project card.
  const needsCurrentRate = trackerEntriesResult.data.some((entry) => Number(entry.hours) > 0 && entry.custom_data?.charge_rate_stamped !== true);
  const projectRates = needsCurrentRate ? await loadCurrentTrackerRoleRates(admin, ids) : new Map();

  let staffNames = new Map();
  let activityAssignmentResult = { data: [], error: null };
  if (!portfolioView) {
    const { data: usersData } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    staffNames = new Map((usersData?.users || []).map((u) => [u.id, u.user_metadata?.full_name || u.user_metadata?.name || u.email]));
    activityAssignmentResult = await trackerBatches(activitiesResult.data.map((activity) => activity.id), (batch) => admin.from("project_activity_assignees")
      .select("id, activity_id, staff_user_id, allocated_hours, acceptance_status", { count: "exact" }).in("activity_id", batch).neq("acceptance_status", "removed"));
    rejectPartialOrUnexpected(activityAssignmentResult, assignmentTableUnavailable);
  }
  const assignmentTableReady = !activityAssignmentResult.error;
  const activityAssignees = assignmentsByActivity((activityAssignmentResult.data || []).filter((row) => row.staff_user_id && row.acceptance_status !== "declined"));

  const teamCounts = new Map();
  (allocationsResult.data || []).filter((row) => row.active !== false).forEach((row) => {
    if (row.staff_user_id) teamCounts.set(row.project_id, (teamCounts.get(row.project_id) || 0) + 1);
  });
  const settingsByProject = new Map((settingsResult.data || []).map((setting) => [setting.project_id, setting]));
  return {
    financialReady,
    projects: projects.map((project) => buildProjectTracker(project, sourcesResult.data || [], trackerAllocationsResult.data || [], activitiesResult.data, trackerEntriesResult.data, teamCounts.get(project.id) || 0, settingsByProject.get(project.id), staffNames, activityAssignees, assignmentTableReady,
      new Map((allocationsResult.data || []).filter((row) => row.project_id === project.id).map((row) => [row.staff_user_id, row.hourly_rate])), projectRates.get(project.id) || new Map(), sourceTableReady, allocationTableReady)),
  };
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const portfolioView = searchParams.get("view") === "portfolio";
  try {
    const auth = await requireAdmin(request);
    if (auth.error) return portfolioView ? privatePortfolioResponse(auth.error) : auth.error;
    const denied = await requirePortalResource(auth.access, portfolioView ? "admin.projects.portfolio" : "admin.projects.tracker");
    if (denied) return portfolioView ? privatePortfolioResponse(denied) : denied;
    const projectId = String(searchParams.get("projectId") || "").trim();
    if (projectId && !validId(projectId)) return portfolioView ? privatePortfolioResponse(jsonError("A valid project is required.")) : jsonError("A valid project is required.");
    const data = await trackerData(auth.access, projectId, portfolioView);
    if (projectId && !data.projects.length) return portfolioView ? privatePortfolioResponse(jsonError("Active project not found.", 404)) : jsonError("Active project not found.", 404);
    if (portfolioView) {
      // Exports need financial, allocation and activity summaries, not the raw
      // timesheet rows or identifiable per-activity assignment projections.
      data.projects = data.projects.map(({ entrySummary, activityPosition, ...project }) => {
        const { recent, all, ...summary } = entrySummary;
        return { ...project, entrySummary: summary };
      });
    }
    // These notifications ("a colleague logged time on a project you own")
    // had no view anywhere that ever cleared them — viewing the tracker
    // itself is where that information is actually seen, so mark them read
    // here rather than leaving the badge count to grow forever.
    if (!portfolioView) {
      await auth.access.admin.from("portal_events")
        .update({ read_at: new Date().toISOString() })
        .eq("recipient_id", auth.access.user.id)
        .eq("event_type", "project_tracker_entry")
        .is("read_at", null);
    }
    return Response.json(projectId ? { project: data.projects[0], financialReady: data.financialReady } : data, portfolioView ? { headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } } : undefined);
  } catch (error) {
    const response = serverError(error);
    return portfolioView ? privatePortfolioResponse(response) : response;
  }
}

export async function POST(request) {
  try {
    const auth = await requireAdmin(request);
    if (auth.error) return auth.error;
    const denied = await requirePortalResource(auth.access, "admin.projects.tracker");
    if (denied) return denied;
    const body = await request.json();
    const action = String(body.action || "");
    const projectId = String(body.projectId || "");
    if (!validId(projectId)) return jsonError("A valid project is required.");

    const { data: project, error: projectError } = await auth.access.admin.from("projects").select("id, name").eq("id", projectId).maybeSingle();
    if (projectError) return jsonError(projectError.message);
    if (!project) return jsonError("Project not found.", 404);

    if (action === "save_source") {
      const sourceCode = String(body.sourceCode || "").trim().toUpperCase();
      const sourceName = String(body.sourceName || "").trim();
      const sourceType = ["original", "variation", "internal_reallocation"].includes(body.sourceType) ? body.sourceType : "variation";
      const approvalStatus = ["draft", "pending_approval", "approved", "rejected", "closed"].includes(body.approvalStatus) ? body.approvalStatus : "draft";
      const approvedValue = optionalNumber(body.approvedValue);
      const approvedHours = optionalNumber(body.approvedHours);
      if (!sourceCode || !sourceName || approvedValue === null || approvedHours === null) return jsonError("Source code, name, approved value and approved hours are required.");
      if (sourceType === "variation" && !String(body.variationReason || "").trim()) return jsonError("A variation reason is required.");
      let period;
      try { period = budgetPeriodPatch(body); } catch (error) { return jsonError(error.message); }
      if (body.id && !validId(body.id)) return jsonError("A valid budget source is required.");
      let currentSource = null;
      if (body.id) {
        const { data, error } = await auth.access.admin.from("project_budget_sources").select("id, source_type").eq("id", body.id).eq("project_id", projectId).maybeSingle();
        if (error) return jsonError(error.message);
        if (!data) return jsonError("Budget source not found for this project.", 404);
        currentSource = data;
      }
      if (sourceType === "original" && currentSource?.source_type !== "original") {
        let originalQuery = auth.access.admin.from("project_budget_sources").select("id").eq("project_id", projectId).eq("source_type", "original");
        if (body.id) originalQuery = originalQuery.neq("id", body.id);
        const { data: originals, error: originalsError } = await originalQuery.limit(1);
        if (originalsError) return jsonError(originalsError.message);
        if (originals?.length) return jsonError("This project already has an original contract source. Add an explicitly approved variation for another service month, not a duplicate original.", 409);
      }
      if (body.id && period.service_period_start) {
        const { data: outside, error: outsideError } = await auth.access.admin.from("project_tracker_entries")
          .select("id").eq("budget_source_id", body.id).eq("project_id", projectId)
          .or(`work_date.lt.${period.service_period_start},work_date.gt.${period.service_period_end}`).limit(1);
        if (outsideError) return jsonError(outsideError.message);
        if (outside?.length) return jsonError("Cannot change service period: existing tracker entries fall outside the proposed bounds. Their original budget classification is retained.", 409);
      }
      const payload = { ...period, project_id: projectId, source_code: sourceCode, source_name: sourceName, source_type: sourceType, approved_value: approvedValue, approved_hours: approvedHours, approval_status: approvalStatus, variation_reason: String(body.variationReason || "").trim() || null, effective_date: body.effectiveDate || new Date().toISOString().slice(0, 10), updated_by: auth.access.user.id, updated_at: new Date().toISOString() };
      if (body.id && validId(body.id)) {
        const { data, error } = await auth.access.admin.from("project_budget_sources").update(payload).eq("id", body.id).eq("project_id", projectId).select(SOURCE_COLUMNS).single();
        if (error) return jsonError(error.message);
        return Response.json({ source: data });
      }
      const { data, error } = await auth.access.admin.from("project_budget_sources").insert({ ...payload, created_by: auth.access.user.id }).select(SOURCE_COLUMNS).single();
      if (error) return jsonError(error.message);
      return Response.json({ source: data }, { status: 201 });
    }

    if (action === "save_allocation") {
      const sourceId = String(body.sourceId || "");
      const allocationCode = String(body.allocationCode || "").trim().toUpperCase();
      const allocationName = String(body.allocationName || "").trim();
      const allocationValue = optionalNumber(body.allocationValue);
      const allocationHours = optionalNumber(body.allocationHours);
      const hoursConsumed = optionalNumber(body.hoursConsumed);
      const chargeOutSpend = optionalNumber(body.chargeOutSpend);
      if (!validId(sourceId) || !allocationCode || !allocationName || allocationValue === null || allocationHours === null) return jsonError("Source, allocation code, name, value and hours are required.");
      const { data: source, error: sourceError } = await auth.access.admin.from("project_budget_sources").select("id, project_id").eq("id", sourceId).eq("project_id", projectId).maybeSingle();
      if (sourceError) return jsonError(sourceError.message);
      if (!source) return jsonError("Budget source not found for this project.", 404);
      const calculatedSpend = chargeOutSpend || 0;
      // Legacy manual totals have no role attribution: preserve their old basis.
      // When actual person entries exist, browser totals cannot overwrite them.
      const payload = { project_id: projectId, budget_source_id: sourceId, allocation_code: allocationCode, allocation_name: allocationName, allocation_value: allocationValue, allocation_hours: allocationHours, hours_consumed: hoursConsumed || 0, charge_out_spend: calculatedSpend, internal_cost: Math.round(calculatedSpend * 0.6 * 100) / 100, threshold_percent: Math.min(100, Math.max(1, Number(body.thresholdPercent) || 80)), status: ["draft", "active", "closed"].includes(body.status) ? body.status : "draft", staff_visible: body.staffVisible === true, updated_by: auth.access.user.id, updated_at: new Date().toISOString() };
      if (body.id && validId(body.id)) {
        const recorded = await loadTrackerEntryPages(() => auth.access.admin.from("project_tracker_entries")
          .select("id, project_id, staff_user_id, hours, custom_data")
          .eq("project_id", projectId).eq("budget_allocation_id", body.id));
        if (recorded.error) return jsonError(recorded.error.message);
        if (recorded.data.length) {
          // No write-time read/replace of actuals: omit all actual fields so a
          // concurrent timesheet recalculation is not lost. GET derives cost.
          delete payload.hours_consumed;
          delete payload.charge_out_spend;
          delete payload.internal_cost;
        }
        const { data, error } = await auth.access.admin.from("project_budget_allocations").update(payload).eq("id", body.id).eq("project_id", projectId).select(ALLOCATION_COLUMNS).single();
        if (error) return jsonError(error.message);
        return Response.json({ allocation: data, actualsBasis: recorded.data.length ? "recorded_entries_preserved" : "legacy_manual_unattributed", limitation: recorded.data.length ? "Actual totals are controlled by recorded timesheet entries, not manual allocation fields." : "Manual actuals have no staff-role attribution; the legacy stored cost basis is retained." });
      }
      const { data, error } = await auth.access.admin.from("project_budget_allocations").insert({ ...payload, created_by: auth.access.user.id }).select(ALLOCATION_COLUMNS).single();
      if (error) return jsonError(error.message);
      return Response.json({ allocation: data }, { status: 201 });
    }
    if (action === "set_health_override") {
      const status = body.status === null ? null : body.status;
      if (status !== null && !["On Track", "Watch", "At Risk"].includes(status)) return jsonError("Choose On Track, Watch, At Risk, or clear the override.");
      if (status !== null && !String(body.note || "").trim()) return jsonError("A note is required when manually overriding a project's status.");
      const { error } = await auth.access.admin.from("projects").update({
        manual_health_status: status,
        manual_health_note: status === null ? null : String(body.note || "").trim(),
        manual_health_set_by: status === null ? null : auth.access.user.id,
        manual_health_set_at: status === null ? null : new Date().toISOString(),
      }).eq("id", projectId);
      if (error) return jsonError(error.message);
      return Response.json({ ok: true });
    }
    return jsonError("Unknown Project Tracker action.");
  } catch (error) {
    return serverError(error);
  }
}

export async function DELETE(request) {
  try {
    const auth = await requireAdmin(request);
    if (auth.error) return auth.error;
    const denied = await requirePortalResource(auth.access, "admin.projects.tracker");
    if (denied) return denied;
    const { searchParams } = new URL(request.url);
    const action = String(searchParams.get("action") || "");
    const id = String(searchParams.get("id") || "");
    const projectId = String(searchParams.get("projectId") || "");
    if (!validId(id) || !validId(projectId)) return jsonError("A valid project record is required.");
    if (action === "source") {
      const { data: source, error: sourceError } = await auth.access.admin.from("project_budget_sources").select("id, source_type").eq("id", id).eq("project_id", projectId).maybeSingle();
      if (sourceError) return jsonError(sourceError.message);
      if (!source) return jsonError("Budget source not found.", 404);
      if (source.source_type === "original") return jsonError("The original contract source is retained as the project baseline. Close it instead of deleting it.", 409);
      const { error } = await auth.access.admin.from("project_budget_sources").delete().eq("id", id).eq("project_id", projectId);
      if (error) return jsonError(error.message);
      return Response.json({ success: true });
    }
    if (action === "allocation") {
      const { error } = await auth.access.admin.from("project_budget_allocations").delete().eq("id", id).eq("project_id", projectId);
      if (error) return jsonError(error.message);
      return Response.json({ success: true });
    }
    return jsonError("Unknown Project Tracker deletion.");
  } catch (error) {
    return serverError(error);
  }
}
