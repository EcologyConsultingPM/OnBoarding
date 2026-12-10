import { requireSession, serverError } from "../../../lib/serverAuth";
import { requirePortalResource } from "../../../lib/portalVisibility";
import { listDirectoryUsers } from "../../../lib/staffDirectory";
import { emptyStaffProjectAssignmentSummary, loadStaffProjectAssignments, summarizeStaffProjectAssignments } from "../../../lib/staffProjectAssignmentSummary";
import { staffBudgetEntryPeriodError as budgetEntryPeriodError, validBudgetDate } from "../../../lib/projectBudgetPeriods";
import { STANDARD_WORK_CATEGORIES } from "../../../lib/projectWorkCategories";
import { hoursPayload, selectWithHoursFlags } from "../../../lib/workActivityHours";
import { refreshProjectTrackerAllocation } from "../../../lib/projectTrackerAllocationTotals";
import { trackerResponseCustomData } from "../../../lib/projectTrackerChargeRates";
import { loadTrackerEntryPages, summarizeTrackerUnassignedActuals } from "../../../lib/projectTrackerUnassignedActuals";
import { loadCurrentTrackerRoleRates, summarizeTrackerFinancialEntries, uniqueTrackerEntries } from "../../../lib/projectTrackerAllTimesheetTotals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES = new Set(["not_commenced", "active", "need_info", "paused_other", "qa_review", "completed"]);

function jsonError(error, status = 400) { return Response.json({ error }, { status }); }
function unavailable(error) { const code = String(error?.code || ""); const message = String(error?.message || "").toLowerCase(); return code === "42P01" || code === "PGRST205" || message.includes("does not exist") || message.includes("schema cache"); }
// The Work Activities multi-assignee migration is deployed independently from
// this route. A missing table (or an API schema cache that has not caught up)
// must retain the existing single staff_user_id behaviour rather than take the
// tracker offline.
function assignmentTableUnavailable(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  return code === "42P01" || code === "42703" || code === "PGRST204" || code === "PGRST205" || message.includes("project_activity_assignees") || message.includes("schema cache") || message.includes("does not exist");
}
async function activeActivityAssignees(admin, activityIds) {
  const ids = [...new Set((activityIds || []).filter(Boolean))];
  if (!ids.length) return { available: true, rows: [] };
  const result = await selectWithHoursFlags((columns) => admin.from("project_activity_assignees")
    .select(columns).in("activity_id", ids).neq("acceptance_status", "removed"),
  "activity_id, staff_user_id, allocated_hours, allocated_hours_tbc, acceptance_status");
  if (result.error) {
    if (assignmentTableUnavailable(result.error)) return { available: false, rows: [] };
    return { available: false, rows: [], error: result.error };
  }
  return {
    available: true,
    // A declined row is retained for audit, but is no longer an active assignee.
    rows: (result.data || []).filter((row) => row.staff_user_id && row.acceptance_status !== "declined"),
  };
}
function byActivity(rows) {
  const result = new Map();
  for (const row of rows || []) {
    if (!result.has(row.activity_id)) result.set(row.activity_id, []);
    result.get(row.activity_id).push(row);
  }
  return result;
}
function assignmentProjection(activity, assignmentRows, assignmentsAvailable, nameById) {
  const rows = assignmentsAvailable
    ? assignmentRows || []
    : activity.staff_user_id
      ? [{ staff_user_id: activity.staff_user_id, allocated_hours: activity.budget_hours, allocated_hours_tbc: activity.budget_hours_tbc, acceptance_status: activity.acceptance_status || "accepted" }]
      : [];
  const assignees = rows.map((row) => ({
    staffUserId: row.staff_user_id,
    staffName: nameById.get(row.staff_user_id) || "Allocated team member",
    ...hoursPayload(row, "allocated"),
    // When the join table is present this is deliberately the individual
    // assignment state, never the shared parent activity state.
    acceptanceStatus: row.acceptance_status || "accepted",
  }));
  const staffUserId = activity.staff_user_id || assignees[0]?.staffUserId || null;
  return {
    assignees,
    staffNames: [...new Set(assignees.map((row) => row.staffName))],
    staffUserId,
    staffName: staffUserId ? nameById.get(staffUserId) || "Unassigned" : "Unassigned",
  };
}
function validId(value) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || "")); }
function text(value, maximum = 5000) { return typeof value === "string" ? value.trim().slice(0, maximum) : ""; }
function hours(value) { const result = Number(value); return Number.isFinite(result) && result >= 0 && result <= 24 ? result : null; }

// Source totals use the same approved scope as the administrator tracker. The
// legacy project budget is used only when there are no budget source rows at all.
// Unlike a missing value, a genuinely empty approved scope is a known zero.
function trackerBudgetPosition(project, projectSources) {
  const approved = projectSources.filter((source) => source.approval_status === "approved" && ["original", "variation"].includes(source.source_type));
  const amount = (value) => {
    if (value === null || value === undefined || (typeof value === "string" && !value.trim())) return null;
    const result = Number(value);
    return Number.isFinite(result) && result >= 0 ? result : null;
  };
  const sum = (key) => {
    const values = approved.map((source) => amount(source[key]));
    return values.some((value) => value === null) ? null : values.reduce((total, value) => total + value, 0);
  };
  const budget = projectSources.length ? sum("approved_value") : amount(project?.budget_dollars);
  const budgetHours = projectSources.length ? sum("approved_hours") : amount(project?.budget_hours);
  return { budget: budget === null ? null : Math.round((budget + Number.EPSILON) * 100) / 100, budgetHours };
}

// Stable, bounded pages across the portfolio. Never filter timesheet entries by
// source, allocation or workflow status: each database row is work performed.
async function loadTrackerProjectPages(admin, table, columns, projectIds) {
  const ids = [...new Set(projectIds.filter(Boolean))];
  const rows = [];
  for (let offset = 0; offset < ids.length; offset += 500) {
    const result = await loadTrackerEntryPages(() => admin.from(table).select(columns).in("project_id", ids.slice(offset, offset + 500)));
    if (result.error) return result;
    rows.push(...result.data);
  }
  return { data: rows, error: null };
}

async function trackerRatesForEntries(admin, entries) {
  const ids = [...new Set(entries.filter((entry) => Number(entry.hours) > 0 && entry.custom_data?.charge_rate_stamped !== true).map((entry) => entry.project_id).filter(Boolean))];
  return ids.length ? loadCurrentTrackerRoleRates(admin, ids) : new Map();
}

function trackerFinancialPosition(project, sources, entries, rates) {
  const { budget, budgetHours } = trackerBudgetPosition(project, sources);
  const actuals = summarizeTrackerFinancialEntries(entries, rates);
  const actualSpend = actuals.chargeOutSpend;
  return {
    budget, actualSpend,
    remainingBudget: budget === null || actualSpend === null ? null : Math.round((budget - actualSpend + Number.EPSILON) * 100) / 100,
    budgetHours, usedHours: actuals.hours,
    remainingHours: budgetHours === null ? null : Math.round((budgetHours - actuals.hours) * 100) / 100,
  };
}

// `includeOtherActiveProjects` supplies the time-entry picker with active,
// tracker-enabled projects that have a staff-visible allocation. It deliberately
// does not grant the staff member project-board visibility or a work-activity
// assignment; it only lets them record genuine ad-hoc time against a controlled
// allocation when they have worked on a project outside their formal allocation.
export async function eligibleProjects(access, staffUserId = access.user.id, includeOtherActiveProjects = false) {
  const { data: staffAllocations, error: allocationError } = await access.admin
    .from("project_allocations").select("project_id, active, allocated_hours").eq("staff_user_id", staffUserId);
  if (allocationError) throw new Error(allocationError.message);
  const activeStaffAllocations = (staffAllocations || []).filter((row) => row.active !== false);
  const personalAllocationByProject = new Map(activeStaffAllocations.map((row) => [row.project_id, row]));
  const assignedIds = new Set(activeStaffAllocations.map((row) => row.project_id).filter(Boolean));
  const assignmentResult = await loadStaffProjectAssignments(access.admin, staffUserId, [...assignedIds], assignmentTableUnavailable);
  const assignmentSummaryByProject = summarizeStaffProjectAssignments(assignmentResult.rows, assignmentResult.activities, staffUserId);
  if (!assignmentResult.legacy) {
    // Pending assignments are counted for existing members, but ONLY an
    // accepted/actioned assignment may establish new project-board membership.
    const acceptedActivityIds = new Set(assignmentResult.rows
      .filter((row) => ["accepted", "actioned"].includes(row.acceptance_status))
      .map((row) => row.activity_id)
      .filter(Boolean));
    assignmentResult.activities.forEach((activity) => {
      if (acceptedActivityIds.has(activity.id)) assignedIds.add(activity.project_id);
    });
  }
  const ids = [...assignedIds];
  if (!ids.length && !includeOtherActiveProjects) return { available: true, projects: [] };

  let projectsResult;
  if (includeOtherActiveProjects) {
    projectsResult = await access.admin.from("projects").select("id, name, client_name, status, budget_dollars, budget_hours").is("deleted_at", null).eq("status", "active");
  } else {
    projectsResult = await access.admin.from("projects").select("id, name, client_name, status, budget_dollars, budget_hours").in("id", ids).is("deleted_at", null).eq("status", "active");
  }
  if (projectsResult.error) throw new Error(projectsResult.error.message);
  const projectIds = (projectsResult.data || []).map((project) => project.id);
  if (!projectIds.length) return { available: true, projects: [] };

  const [settingsResult, templatesResult, sourcesResult, trackerAllocationsResult] = await Promise.all([
    access.admin.from("project_tracker_settings").select("project_id, tracker_visible").in("project_id", projectIds),
    access.admin.from("project_tracker_templates").select("project_id, template_name, instructions, category_options, column_definitions, guidance_rows, locked").in("project_id", projectIds),
    // Staff receive a single project-level budget position in the Overview.
    // Itemised allocation dollars, rates, delivery costs and profitability stay
    // administrator-only; only the approved total, actual spend and balance are
    // calculated for an allocated project's tracker summary.
    loadTrackerProjectPages(access.admin, "project_budget_sources", "id, project_id, source_code, source_name, source_type, approval_status, approved_value, approved_hours, service_period_start, service_period_end", projectIds),
    loadTrackerProjectPages(access.admin, "project_budget_allocations", "id, project_id, budget_source_id, allocation_code, allocation_name, status, staff_visible, allocation_hours, hours_consumed", projectIds),
  ]);
  if ([settingsResult, templatesResult, sourcesResult, trackerAllocationsResult].some((result) => result.error && unavailable(result.error))) return { available: false, projects: [] };
  const failed = [projectsResult, settingsResult, templatesResult, sourcesResult, trackerAllocationsResult].find((result) => result.error);
  if (failed?.error) throw new Error(failed.error.message);
  const visible = new Set((settingsResult.data || []).filter((setting) => setting.tracker_visible).map((setting) => setting.project_id));
  const templateByProject = new Map((templatesResult.data || []).filter((template) => template.locked).map((template) => [template.project_id, {
    ...template,
    customColumns: Array.isArray(template.column_definitions) ? template.column_definitions : [],
  }]));
  const allSources = sourcesResult.data || [];
  const sources = allSources.filter((source) => source.approval_status === "approved");
  const allocations = (trackerAllocationsResult.data || []).filter((allocation) => allocation.status === "active");
  const allocationBySource = new Map();
  allocations.forEach((allocation) => { if (!allocationBySource.has(allocation.budget_source_id)) allocationBySource.set(allocation.budget_source_id, []); allocationBySource.get(allocation.budget_source_id).push(allocation); });
  const financialIds = projectIds.filter((id) => assignedIds.has(id) && visible.has(id) && templateByProject.has(id));
  const entryResult = await loadTrackerProjectPages(access.admin, "project_tracker_entries", "id, project_id, staff_user_id, hours, custom_data", financialIds);
  if (entryResult.error) throw new Error(entryResult.error.message);
  const projectEntries = uniqueTrackerEntries(entryResult.data || []);
  const ratesByProject = await trackerRatesForEntries(access.admin, projectEntries);
  return {
    available: true,
    projects: (projectsResult.data || [])
      .filter((project) => visible.has(project.id) && templateByProject.has(project.id))
      .map((project) => {
        const projectSources = sources.filter((source) => source.project_id === project.id);
        const isAssigned = assignedIds.has(project.id);
        const projectEntry = {
          id: project.id,
          name: project.name,
          clientName: isAssigned ? project.client_name || "Client not recorded" : "",
          isAssigned,
          template: templateByProject.get(project.id),
          sources: projectSources.map((source) => ({
            id: source.id,
            source_code: source.source_code,
            source_name: source.source_name,
            approval_status: source.approval_status,
            service_period_start: source.service_period_start ?? null,
            service_period_end: source.service_period_end ?? null,
            allocations: (allocationBySource.get(source.id) || []).filter((allocation) => allocation.staff_visible === true).map((allocation) => ({
              id: allocation.id,
              project_id: allocation.project_id,
              budget_source_id: allocation.budget_source_id,
              allocation_code: allocation.allocation_code,
              allocation_name: allocation.allocation_name,
              status: allocation.status,
              staff_visible: allocation.staff_visible,
              allocation_hours: allocation.allocation_hours,
              hours_consumed: allocation.hours_consumed,
            })),
          })),
        };
        if (isAssigned) {
          const personalAllocation = personalAllocationByProject.get(project.id);
          projectEntry.hasActiveAllocation = Boolean(personalAllocation);
          // Project allocations and per-activity planned hours are distinct.
          // Never substitute the sum of activity hours for the caller's budget.
          projectEntry.allocatedHours = personalAllocation?.allocated_hours ?? null;
          projectEntry.assignmentSummary = assignmentSummaryByProject.get(project.id) || emptyStaffProjectAssignmentSummary();
        }
        // The broader ad hoc-entry picker must never disclose the financial
        // position of a project the staff member is not allocated to. It gives
        // only the approved entry categories and staff-visible allocation name.
        if (!includeOtherActiveProjects || isAssigned) {
          projectEntry.financials = trackerFinancialPosition(project, allSources.filter((source) => source.project_id === project.id), projectEntries.filter((entry) => entry.project_id === project.id), ratesByProject.get(project.id) || new Map());
        }
        return projectEntry;
      })
      .filter((project) => (includeOtherActiveProjects ? project.sources.some((source) => source.allocations.length > 0) : project.isAssigned)),
  };
}

export async function refreshTrackerAllocation(access, projectId, allocationId) {
  if (allocationId === null || allocationId === undefined) return;
  return refreshProjectTrackerAllocation(access, projectId, allocationId);
}

async function ownEntries(access) {
  const columns = "id, project_id, budget_source_id, budget_allocation_id, entered_by_admin_id, work_date, activity_category, activity_information, hours, status, notable_issues, custom_data, created_at, updated_at, project:projects!project_tracker_entries_project_id_fkey(name, client_name, status, deleted_at), source:project_budget_sources!project_tracker_entries_budget_source_id_fkey(id, source_code, source_name, approval_status, service_period_start, service_period_end), allocation:project_budget_allocations!project_tracker_entries_budget_allocation_id_fkey(id, allocation_code, allocation_name, staff_visible)";
  const query = (selection) => access.admin.from("project_tracker_entries").select(selection).eq("staff_user_id", access.user.id).order("work_date", { ascending: false }).order("created_at", { ascending: false });
  let result = await loadTrackerEntryPages(() => query(`${columns}, activity_id, activity:project_activities!project_tracker_entries_activity_id_fkey(title)`));
  if (result.error && unavailable(result.error)) {
    result = await loadTrackerEntryPages(() => query(columns));
  }
  if (result.error) { if (unavailable(result.error)) return { available: false, entries: [] }; throw new Error(result.error.message); }
  return { available: true, entries: (result.data || []).map((entry) => {
    const unassigned = entry.budget_source_id === null && entry.budget_allocation_id === null && entry.custom_data?.budget_assignment === "unassigned";
    const allocation = entry.allocation && (entry.allocation.staff_visible === true || access.isAdmin)
      ? { id: entry.allocation.id, allocation_code: entry.allocation.allocation_code, allocation_name: entry.allocation.allocation_name }
      : entry.allocation ? { id: entry.allocation.id, allocation_code: "", allocation_name: "Existing allocation" } : null;
    return { id: entry.id, projectId: entry.project_id, projectName: entry.project?.name || "Unrecorded project", projectClient: entry.project?.client_name || "", sourceId: entry.budget_source_id, allocationId: entry.budget_allocation_id, budgetAssignment: unassigned ? "unassigned" : "allocated", correctionAvailable: !unassigned || Boolean(entry.entered_by_admin_id && entry.project?.status === "active" && !entry.project?.deleted_at), budgetSource: entry.source ? { ...entry.source, allocations: allocation ? [{ ...allocation, budget_source_id: entry.budget_source_id, project_id: entry.project_id }] : [] } : null, allocation: unassigned ? "No budget assignment" : allocation?.allocation_code ? `${allocation.allocation_code} · ${allocation.allocation_name}` : "Unallocated", activityId: entry.activity_id || null, activityTitle: entry.activity?.title || "", workDate: entry.work_date, category: entry.activity_category, information: entry.activity_information, hours: entry.hours, status: entry.status, notableIssues: entry.notable_issues || "", customData: unassigned && !access.isAdmin ? {} : trackerResponseCustomData(entry.custom_data, access.isAdmin), createdAt: entry.created_at, updatedAt: entry.updated_at };
  }) };
}

// Every person allocated to a project needs to see the same picture: the live
  // shared hours position and what their colleagues have already logged.
// `ownEntries` is deliberately self-scoped, so this adds a sibling that is
// scoped to a SINGLE project and gated on the caller being allocated to that
// project (or an admin). It never returns rows for projects the caller is not
// on, so "per assigned project" is enforced server-side rather than by the UI.
async function teamEntries(access, projectId, eligible) {
  const allowed = access.isAdmin || (eligible.projects || []).some((project) => project.id === projectId);
  if (!allowed) return { allowed: false, entries: [], team: [] };

  let result = await loadTrackerEntryPages(() => access.admin
    .from("project_tracker_entries")
    .select("id, project_id, staff_user_id, budget_source_id, budget_allocation_id, custom_data, activity_id, work_date, activity_category, activity_information, hours, status, notable_issues, created_at, updated_at, allocation:project_budget_allocations!project_tracker_entries_budget_allocation_id_fkey(allocation_code, allocation_name, staff_visible), activity:project_activities!project_tracker_entries_activity_id_fkey(title)")
    .eq("project_id", projectId)
    .order("work_date", { ascending: false })
    .order("created_at", { ascending: false }));
  if (result.error && unavailable(result.error)) {
    result = await loadTrackerEntryPages(() => access.admin
      .from("project_tracker_entries")
      .select("id, project_id, staff_user_id, budget_source_id, budget_allocation_id, custom_data, work_date, activity_category, activity_information, hours, status, notable_issues, created_at, updated_at, allocation:project_budget_allocations!project_tracker_entries_budget_allocation_id_fkey(allocation_code, allocation_name, staff_visible)")
      .eq("project_id", projectId)
      .order("work_date", { ascending: false })
      .order("created_at", { ascending: false }));
  }
  if (result.error) {
    if (unavailable(result.error)) return { allowed: true, available: false, entries: [], team: [] };
    throw new Error(result.error.message);
  }

  const rows = uniqueTrackerEntries(result.data || []);
  const unassignedRows = rows.filter((entry) => entry.budget_source_id === null && entry.budget_allocation_id === null && entry.custom_data?.budget_assignment === "unassigned");
  const unassignedHours = unassignedRows.reduce((sum, entry) => sum + Number(entry.hours || 0), 0);

  // Name resolution is best-effort: if the directory lookup fails the board
  // still renders, just with ids replaced by a neutral label rather than
  // failing the whole request.
  let nameById = new Map();
  try {
    const directory = await listDirectoryUsers(access.admin);
    nameById = new Map((directory || []).map((person) => [person.id, person.name || person.email]));
  } catch { nameById = new Map(); }

  const eligibleFinancials = (eligible.projects || []).find((project) => project.id === projectId)?.financials;
  const [allocationsResult, activitiesResult, sourcesResult, ratesByProject, projectResult] = await Promise.all([
    // This staff route never returns itemised allocation dollar values, rates,
    // costs or profitability. Those stay in the administrator tracker.
    access.admin.from("project_budget_allocations").select("id, budget_source_id, allocation_code, allocation_name, allocation_hours, hours_consumed, staff_visible, status").eq("project_id", projectId),
    selectWithHoursFlags((columns) => access.admin.from("project_activities").select(columns).eq("project_id", projectId).eq("is_active", true), "id, title, detail, task_category, staff_user_id, status, acceptance_status, progress_percent, due_date, budget_hours, budget_hours_tbc"),
    loadTrackerProjectPages(access.admin, "project_budget_sources", "id, project_id, source_type, approval_status, approved_value, approved_hours", [projectId]),
    trackerRatesForEntries(access.admin, rows),
    eligibleFinancials ? Promise.resolve({ data: null, error: null }) : access.admin.from("projects").select("id, budget_dollars, budget_hours").eq("id", projectId).maybeSingle(),
  ]);
  if (activitiesResult.error) throw new Error(activitiesResult.error.message);
  if (sourcesResult.error) throw new Error(sourcesResult.error.message);
  if (projectResult.error) throw new Error(projectResult.error.message);
  const assignmentResult = await activeActivityAssignees(access.admin, (activitiesResult.data || []).map((activity) => activity.id));
  if (assignmentResult.error) throw new Error(assignmentResult.error.message);
  const assignmentsByActivity = byActivity(assignmentResult.rows);
  const hoursByStaff = new Map();
  rows.forEach((row) => {
    hoursByStaff.set(row.staff_user_id, (hoursByStaff.get(row.staff_user_id) || 0) + Number(row.hours || 0));
  });

  const projectSources = sourcesResult.data || [];
  const budgetPosition = eligibleFinancials || trackerBudgetPosition(projectResult.data, projectSources);
  const actuals = summarizeTrackerFinancialEntries(rows, ratesByProject.get(projectId) || new Map());
  const budget = budgetPosition.budget;
  const budgetHours = budgetPosition.budgetHours;
  const actualSpend = actuals.chargeOutSpend;
  const approvedSourceIds = new Set(projectSources.filter((source) => source.approval_status === "approved").map((source) => source.id));
  const allActiveAllocations = (allocationsResult.error ? [] : allocationsResult.data || [])
    .filter((allocation) => allocation.status === "active" && (!projectSources.length || approvedSourceIds.has(allocation.budget_source_id)));
  // The allocation table shows only items the Project Manager marked visible.
  const allocations = allActiveAllocations
    .filter((allocation) => allocation.staff_visible === true)
    .map((allocation) => ({
      id: allocation.id,
      code: allocation.allocation_code,
      name: allocation.allocation_name,
      budgetHours: Number(allocation.allocation_hours || 0),
      hoursConsumed: Number(allocation.hours_consumed || 0),
      hoursRemaining: Number(allocation.allocation_hours || 0) - Number(allocation.hours_consumed || 0),
    }));

  const activities = (activitiesResult.data || []).map((activity) => {
    const assignmentRows = assignmentsByActivity.get(activity.id) || [];
    const projection = assignmentProjection(activity, assignmentRows, assignmentResult.available, nameById);
    return {
      id: activity.id,
      title: activity.title,
      detail: activity.detail || "",
      taskCategory: activity.task_category || "",
      // Keep the scalar projection for legacy clients, but expose every person
      // on a shared activity for the new team board.
      ...projection,
      status: activity.status,
      acceptanceStatus: activity.acceptance_status,
      progressPercent: activity.progress_percent,
      dueDate: activity.due_date || null,
      ...hoursPayload(activity),
      isMine: assignmentResult.available
        ? assignmentRows.some((row) => row.staff_user_id === access.user.id)
        : activity.staff_user_id === access.user.id,
    };
  });

  return {
    allowed: true,
    available: true,
    allocations,
    activities,
    totals: {
      budget, actualSpend,
      remainingBudget: budget === null || actualSpend === null ? null : Math.round((budget - actualSpend + Number.EPSILON) * 100) / 100,
      budgetHours,
      hoursConsumed: actuals.hours,
      hoursRemaining: budgetHours === null ? null : Math.round((budgetHours - actuals.hours) * 100) / 100,
      unassignedCount: unassignedRows.length,
      unassignedHours,
      entryCount: rows.length,
      contributorCount: hoursByStaff.size,
    },
    team: [...hoursByStaff.entries()]
      .map(([staffUserId, totalHours]) => ({
        staffUserId,
        staffName: nameById.get(staffUserId) || "Team member",
        totalHours: Math.round(totalHours * 100) / 100,
        isMine: staffUserId === access.user.id,
      }))
      .sort((a, b) => b.totalHours - a.totalHours),
    entries: rows.map((entry) => ({
      id: entry.id,
      projectId: entry.project_id,
      staffUserId: entry.staff_user_id,
      staffName: nameById.get(entry.staff_user_id) || "Team member",
      isMine: entry.staff_user_id === access.user.id,
      allocation: entry.budget_source_id === null && entry.budget_allocation_id === null && entry.custom_data?.budget_assignment === "unassigned" ? "No budget assignment" : entry.allocation?.staff_visible === true ? `${entry.allocation.allocation_code} · ${entry.allocation.allocation_name}` : "Unallocated",
      activityTitle: entry.activity?.title || "",
      workDate: entry.work_date,
      category: entry.activity_category,
      information: entry.activity_information,
      hours: entry.hours,
      status: entry.status,
      notableIssues: entry.notable_issues || "",
      createdAt: entry.created_at,
      updatedAt: entry.updated_at,
    })),
  };
}

export async function GET(request) {
  try {
    const access = await requireSession(request); if (access.error) return access.error;
    const denied = await requirePortalResource(access, "staff.projects.tracker"); if (denied) return denied;
    const [eligible, entryEligible, entries] = await Promise.all([eligibleProjects(access), eligibleProjects(access, access.user.id, true), ownEntries(access)]);

    // ?projectId=<uuid> additionally returns the shared team board for that one
    // project. Omitted => unchanged legacy response, so existing callers and any
    // cached client bundle keep working.
    const requestedProject = String(new URL(request.url).searchParams.get("projectId") || "").trim();
    let board = null;
    if (requestedProject) {
      if (!validId(requestedProject)) return jsonError("A valid project is required.");
      const team = await teamEntries(access, requestedProject, eligible);
      if (!team.allowed) return jsonError("You are not allocated to this project.", 403);
      board = team;
    }

    return Response.json({ ready: eligible.available && entryEligible.available && entries.available, eligibleProjects: eligible.projects, entryProjects: entryEligible.projects, entries: entries.entries, board });
  } catch (error) { return serverError(error); }
}

// Core "create one tracker entry" logic, used by both the single-entry POST
// handler below and the bulk-process route for the daily timesheet staging
// feature. Returns { error, status } on failure or { entry, project,
// allocation } on success — never throws, and never touches the HTTP layer,
// so a bulk caller can process many of these without one failure aborting
// the request or needing try/catch gymnastics around Response objects.
export async function createTrackerEntry(access, input, targetStaffUserId = access.user.id) {
  const isOnBehalf = targetStaffUserId !== access.user.id;
  const allowOtherProject = !isOnBehalf && input?.entryContext === "other_project";
  if (input?.budgetAssignment === "unassigned" || input?.customData?.budget_assignment === "unassigned") return { error: "New unassigned entries are only available through the administrator timesheet importer.", status: 403 };
  const projectId = String(input?.projectId || ""); const sourceId = String(input?.sourceId || ""); const allocationId = String(input?.allocationId || ""); const activityId = String(input?.activityId || "");
  const workDate = text(input?.workDate, 10); const activityCategory = text(input?.activityCategory, 120); const activityInformation = text(input?.activityInformation, 5000); const notableIssues = text(input?.notableIssues, 5000); const amount = hours(input?.hours); const status = String(input?.status || "");
  if (!validId(projectId) || !validId(sourceId) || !validId(allocationId)) return { error: "Choose an eligible project, budget source and allocation.", status: 400 };
  if (!validBudgetDate(workDate) || !activityCategory || !activityInformation || amount === null || !STATUSES.has(status)) return { error: "Work date, activity category, activity information, hours and a valid status are required.", status: 400 };
  if (!STANDARD_WORK_CATEGORIES.includes(activityCategory)) return { error: "Choose one of the standard activity categories. For an older pending draft, edit the category before processing; the draft will remain pending until corrected.", status: 400 };
  if (status !== "not_commenced" && amount <= 0) return { error: "Active, paused and completed entries must record positive hours.", status: 400 };

  const eligibility = await eligibleProjects(access, targetStaffUserId, allowOtherProject);
  if (!eligibility.available) return { error: "Project Tracker entries are awaiting the approved tracker migration.", status: 409 };
  const project = eligibility.projects.find((item) => item.id === projectId);
  if (!project) return { error: isOnBehalf ? "This Project Tracker is not enabled, or this staff member has no active allocation on it, or its template is not locked." : "This Project Tracker is not enabled, allocated to you, or its template is not locked. To log ad hoc work, choose Other active project first.", status: 403 };
  const isOtherProjectEntry = project.isAssigned !== true;
  if (isOtherProjectEntry && !allowOtherProject) return { error: "Choose Other active project before recording time for a project you are not allocated to.", status: 403 };
  if (isOtherProjectEntry && activityId) return { error: "Ad hoc project time cannot be linked to another staff member's assigned activity. Record it as general project work instead.", status: 403 };
  const source = project.sources.find((item) => item.id === sourceId);
  const allocation = source?.allocations.find((item) => item.id === allocationId);
  if (!source || !allocation) return { error: "Choose an active staff-visible budget allocation for this project.", status: 403 };
  const periodError = budgetEntryPeriodError(source, workDate, allocation, activityCategory);
  if (periodError) return { error: periodError, status: 400 };
  const customData = input?.customData && typeof input.customData === "object" && !Array.isArray(input.customData) ? input.customData : {};
  for (const column of project.template.column_definitions || []) { if (column?.required && !text(String(customData[column.key] ?? ""), 5000)) return { error: `${column.label || "A custom field"} is required by the locked tracker template.`, status: 400 }; }

  let linkedActivity = null;
  if (activityId) {
    if (!validId(activityId)) return { error: "Choose a valid assigned activity.", status: 400 };
    const { data: activity, error: activityError } = await access.admin
      .from("project_activities")
      .select("id, title, project_id, staff_user_id, acceptance_status, locked, progress_percent, schedule_item_id")
      .eq("id", activityId)
      .eq("project_id", projectId)
      .eq("is_active", true)
      .maybeSingle();
    if (activityError) return { error: activityError.message, status: 400 };
    if (!activity) return { error: "That assigned activity is not available for this project.", status: 403 };
    const assignmentResult = await activeActivityAssignees(access.admin, [activity.id]);
    if (assignmentResult.error) return { error: assignmentResult.error.message, status: 400 };
    if (assignmentResult.available) {
      const ownAssignment = assignmentResult.rows.find((row) => row.staff_user_id === targetStaffUserId);
      if (!ownAssignment) return { error: "That assigned activity is not available for this project.", status: 403 };
      // A shared activity retains one parent delivery status/progress, while
      // every person must independently accept or action their own assignment
      // before their time can be linked to it.
      if (!["accepted", "actioned"].includes(ownAssignment.acceptance_status)) return { error: "Accept your assignment before recording tracker work against this activity.", status: 409 };
    } else {
      if (activity.staff_user_id !== targetStaffUserId) return { error: "That assigned activity is not available for this project.", status: 403 };
      if (!["accepted", "actioned"].includes(activity.acceptance_status)) return { error: "Accept this activity before recording tracker work against it.", status: 409 };
    }
    if (activity.locked) return { error: "This activity is locked for project-lead review.", status: 409 };
    linkedActivity = activity;
  }

  const now = new Date().toISOString();
  const { data: entry, error: entryError } = await access.admin.from("project_tracker_entries").insert({ project_id: projectId, budget_source_id: sourceId, budget_allocation_id: allocationId, activity_id: linkedActivity?.id || null, staff_user_id: targetStaffUserId, entered_by_admin_id: isOnBehalf ? access.user.id : null, work_date: workDate, activity_category: activityCategory, activity_information: activityInformation, hours: amount, status, notable_issues: notableIssues || null, custom_data: customData, created_at: now, updated_at: now }).select("id, activity_id, work_date, activity_category, activity_information, hours, status, notable_issues, custom_data, created_at").single();
  if (entryError) return { error: entryError.message, status: 400 };

  if (isOtherProjectEntry) {
    const { error: auditError } = await access.admin.from("project_tracker_entry_audit").insert({
      project_id: projectId,
      tracker_entry_id: entry.id,
      action: "ad_hoc_entered",
      reason: "Staff recorded an ad hoc time entry for work completed outside their current project allocation.",
      before_data: {},
      after_data: entry,
      performed_by: access.user.id,
    });
    if (auditError) return { error: `Entry was saved, but its ad hoc time audit record could not be saved: ${auditError.message}`, status: 500 };
  }

    try {
      await refreshTrackerAllocation(access, projectId, allocationId);
    } catch (refreshError) {
      return { error: `Entry was saved, but allocation consumption could not be updated: ${refreshError.message}`, status: 500 };
    }

    if (linkedActivity) {
      const nextProgress = status === "completed" ? 100 : Number(linkedActivity.progress_percent || 0);
      const { error: activityUpdateError } = await access.admin
        .from("project_activities")
        .update({ status, progress_percent: nextProgress, pause_reason: status === "paused_other" ? notableIssues || null : null, started_at: status === "active" ? now : undefined, completed_at: status === "completed" ? now : undefined, updated_at: now })
        .eq("id", linkedActivity.id);
      if (activityUpdateError) return { error: `Tracker entry was saved, but the linked activity could not be updated: ${activityUpdateError.message}`, status: 500 };
      if (linkedActivity.schedule_item_id) {
        const { data: linkedActivities, error: linkedActivitiesError } = await access.admin
          .from("project_activities")
          .select("status, progress_percent")
          .eq("schedule_item_id", linkedActivity.schedule_item_id)
          .eq("is_active", true);
        if (linkedActivitiesError) return { error: `Tracker entry was saved, but Gantt progress could not be calculated: ${linkedActivitiesError.message}`, status: 500 };
        const rows = linkedActivities || [];
        const averageProgress = rows.length ? Math.round((rows.reduce((sum, row) => sum + Number(row.progress_percent || 0), 0) / rows.length) * 100) / 100 : 0;
        const statusSet = new Set(rows.map((row) => row.status));
        const scheduleStatus = statusSet.has("need_info") ? "need_info" : statusSet.has("paused_other") ? "paused_other" : statusSet.has("qa_review") ? "qa_review" : statusSet.has("active") ? "active" : rows.length && [...statusSet].every((value) => value === "completed") ? "completed" : "not_commenced";
        const { error: scheduleError } = await access.admin
          .from("project_schedule_items")
          .update({ progress_percent: averageProgress, status: scheduleStatus, updated_at: now })
          .eq("id", linkedActivity.schedule_item_id);
        if (scheduleError) return { error: `Tracker entry was saved, but Gantt progress could not be updated: ${scheduleError.message}`, status: 500 };
      }
    }

    const { data: owner } = await access.admin.from("projects").select("created_by, name").eq("id", projectId).maybeSingle();
    if (owner?.created_by && owner.created_by !== access.user.id) await access.admin.from("portal_events").insert({ recipient_id: owner.created_by, event_type: "project_tracker_entry", severity: status === "paused_other" ? "action_required" : "information", title: `Project Tracker entry: ${project.name}`, body: `${activityCategory} · ${amount} hours · ${status.replaceAll("_", " ")}${notableIssues ? " · notable issue recorded" : ""}.`, href: "/?workspace=adminprojects", source_table: "project_tracker_entries", source_id: entry.id });
    // On-behalf-of entries change someone's own timesheet without them
    // typing it in — they need to know it happened, not just discover it.
    if (isOnBehalf) await access.admin.from("portal_events").insert({ recipient_id: targetStaffUserId, event_type: "project_tracker_entry_on_behalf", severity: "information", title: `Timesheet entry added on your behalf: ${project.name}`, body: `An admin logged ${activityCategory} · ${amount} hours · ${workDate} for you, marked as a missed entry.`, href: "/staff/project-tracker", source_table: "project_tracker_entries", source_id: entry.id });

  return { entry: { id: entry.id, projectId, projectName: project.name, projectClient: project.clientName, allocation: `${allocation.allocation_code} · ${allocation.allocation_name}`, activityId: entry.activity_id || null, activityTitle: linkedActivity?.title || "", workDate: entry.work_date, category: entry.activity_category, information: entry.activity_information, hours: entry.hours, status: entry.status, notableIssues: entry.notable_issues || "", customData: trackerResponseCustomData(entry.custom_data, access.isAdmin), createdAt: entry.created_at } };
}

export async function POST(request) {
  try {
    const access = await requireSession(request); if (access.error) return access.error;
    const denied = await requirePortalResource(access, "staff.projects.tracker"); if (denied) return denied;
    const body = await request.json();
    const result = await createTrackerEntry(access, body);
    if (result.error) return jsonError(result.error, result.status || 400);
    return Response.json(result, { status: 201 });
  } catch (error) { return serverError(error); }
}

// Staff can correct only their own submitted tracker rows. The original and
// corrected values are retained in the immutable tracker audit table, then the
// allocation position is recalculated so project reporting stays accurate.
export async function validateTrackerBudgetCorrection(access, current, body, workDate, category) {
  const isUnassigned = current.budget_source_id === null && current.budget_allocation_id === null && current.custom_data?.budget_assignment === "unassigned";
  if (isUnassigned) {
    // This exception is for saved administrator imports only, not a new-entry
    // capability or an opt-out for allocated history. Budget refs remain locked.
    if (!current.entered_by_admin_id || current.custom_data?.charge_rate_stamped !== true) return { error: "Only an administrator-imported unassigned entry can retain no budget assignment." };
    try { summarizeTrackerUnassignedActuals([current]); } catch (error) { return { error: error.message }; }
    if ((body.sourceId !== undefined && body.sourceId !== null && body.sourceId !== "") ||
        (body.allocationId !== undefined && body.allocationId !== null && body.allocationId !== "")) return { error: "This imported entry's unassigned budget classification cannot be changed through correction." };
    if (body.budgetAssignment !== undefined && body.budgetAssignment !== "unassigned") return { error: "Keep the imported entry's original unassigned classification." };
    const { data: project, error } = await access.admin.from("projects").select("id, status, deleted_at").eq("id", current.project_id).maybeSingle();
    if (error) return { error: error.message };
    if (!project || project.deleted_at || project.status !== "active") return { error: "This imported entry can only be corrected while its project is active." };
    return { sourceId: null, allocationId: null };
  }
  if (body.budgetAssignment === "unassigned" || body.customData?.budget_assignment === "unassigned") return { error: "An allocated entry cannot opt out of its budget assignment." };
  const sourceId = body.sourceId === undefined ? current.budget_source_id : String(body.sourceId || "");
  const allocationId = body.allocationId === undefined ? current.budget_allocation_id : String(body.allocationId || "");
  if (!validId(sourceId) || !validId(allocationId)) return { error: "Choose the approved budget source and category allocation for the work date." };
  const [sourceResult, allocationResult] = await Promise.all([
    access.admin.from("project_budget_sources").select("id, project_id, approval_status, service_period_start, service_period_end").eq("id", sourceId).eq("project_id", current.project_id).maybeSingle(),
    access.admin.from("project_budget_allocations").select("id, project_id, budget_source_id, allocation_name, allocation_code, status, staff_visible").eq("id", allocationId).eq("project_id", current.project_id).eq("budget_source_id", sourceId).maybeSingle(),
  ]);
  if (sourceResult.error || allocationResult.error) return { error: sourceResult.error?.message || allocationResult.error.message };
  if (!sourceResult.data || !allocationResult.data) return { error: "Budget source and allocation must belong to this entry's project." };
  const reallocated = sourceId !== current.budget_source_id || allocationId !== current.budget_allocation_id;
  // An already-recorded category/allocation pair can be retained for a
  // correction, even if today's naming rules cannot reproduce that pairing.
  // The source's date bounds and all ownership checks still apply.
  const retainHistorical = !reallocated && category === current.activity_category;
  const error = budgetEntryPeriodError(sourceResult.data, workDate, allocationResult.data, category, { retainHistorical });
  if (error) return { error };
  // Closed historical sources remain usable for corrections in their original
  // period. A move is explicit and only to an approved, active visible target.
  if (reallocated) {
    const eligibility = await eligibleProjects(access, current.staff_user_id, !access.isAdmin);
    const project = eligibility.projects.find((item) => item.id === current.project_id);
    const source = project?.sources.find((item) => item.id === sourceId);
    if (!source?.allocations.some((item) => item.id === allocationId)) return { error: "Choose an approved active staff-visible allocation on the enabled, locked project tracker." };
    if (!(project.template.category_options || []).includes(category) && category !== current.activity_category && !STANDARD_WORK_CATEGORIES.includes(category)) return { error: "Choose a standard activity category, or retain this entry's original category." };
  }
  return { sourceId, allocationId };
}

export async function PATCH(request) {
  try {
    const access = await requireSession(request); if (access.error) return access.error;
    const denied = await requirePortalResource(access, "staff.projects.tracker"); if (denied) return denied;
    const body = await request.json();
    const id = String(body?.id || "");
    if (!validId(id)) return jsonError("A valid tracker entry is required.");

    const { data: current, error: currentError } = await access.admin.from("project_tracker_entries")
      .select("id, project_id, budget_source_id, budget_allocation_id, staff_user_id, entered_by_admin_id, activity_id, work_date, activity_category, activity_information, hours, status, notable_issues, custom_data")
      .eq("id", id).maybeSingle();
    if (currentError) return jsonError(currentError.message);
    if (!current || current.staff_user_id !== access.user.id) return jsonError("Your tracker entry was not found.", 404);

    const workDate = text(body?.workDate, 10);
    const activityCategory = text(body?.activityCategory, 120);
    const activityInformation = text(body?.activityInformation, 5000);
    const notableIssues = text(body?.notableIssues, 5000);
    const amount = hours(body?.hours);
    const status = String(body?.status || "");
    const isUnassigned = current.budget_source_id === null && current.budget_allocation_id === null && current.custom_data?.budget_assignment === "unassigned";
    // Staff responses omit trusted pricing. Never replace the database snapshot
    // or import provenance with that stripped browser payload during correction.
    const customData = isUnassigned ? current.custom_data : { ...(current.custom_data || {}), ...trackerResponseCustomData(body?.customData) };
    if (!isUnassigned) {
      if (current.custom_data?.budget_assignment === undefined) delete customData.budget_assignment;
      else customData.budget_assignment = current.custom_data.budget_assignment;
    }
    if (!validBudgetDate(workDate) || !activityCategory || !activityInformation || amount === null || !STATUSES.has(status)) {
      return jsonError("Work date, activity category, activity information, hours and a valid status are required.");
    }
    if (activityCategory !== current.activity_category && !STANDARD_WORK_CATEGORIES.includes(activityCategory)) return jsonError("Choose a standard activity category, or retain this entry's original category.");
    if (status !== "not_commenced" && amount <= 0) return jsonError("Active, paused and completed entries must record positive hours.");

    const budget = await validateTrackerBudgetCorrection(access, current, body, workDate, activityCategory);
    if (budget.error) return jsonError(budget.error);
    const now = new Date().toISOString();
    const { data: entry, error: updateError } = await access.admin.from("project_tracker_entries").update({
      budget_source_id: budget.sourceId,
      budget_allocation_id: budget.allocationId,
      work_date: workDate,
      activity_category: activityCategory,
      activity_information: activityInformation,
      hours: amount,
      status,
      notable_issues: notableIssues || null,
      custom_data: customData,
      updated_at: now,
    }).eq("id", id).select("id, project_id, budget_source_id, budget_allocation_id, activity_id, work_date, activity_category, activity_information, hours, status, notable_issues, custom_data, created_at, updated_at").single();
    if (updateError) return jsonError(updateError.message);

    const { error: auditError } = await access.admin.from("project_tracker_entry_audit").insert({
      project_id: current.project_id,
      tracker_entry_id: id,
      action: "staff_corrected",
      reason: "Staff self-correction recorded through the Staff Portal.",
      before_data: current,
      after_data: entry,
      performed_by: access.user.id,
    });
    if (auditError) return jsonError(`Entry was corrected but its mandatory audit record could not be saved: ${auditError.message}`, 500);

    try {
      await refreshTrackerAllocation(access, current.project_id, current.budget_allocation_id);
      if (budget.allocationId !== current.budget_allocation_id) await refreshTrackerAllocation(access, current.project_id, budget.allocationId);
    } catch (refreshError) {
      return jsonError(`Entry was corrected, but allocation totals could not be refreshed: ${refreshError.message}`, 500);
    }
    if (current.activity_id) {
      await access.admin.from("project_activities").update({
        status,
        progress_percent: status === "completed" ? 100 : undefined,
        pause_reason: status === "paused_other" ? notableIssues || null : null,
        updated_at: now,
      // Delivery status and progress live on the one shared activity. The
      // assignee gate occurred when the original entry was created; do not
      // reintroduce scalar staff_user_id filtering when correcting that entry.
      }).eq("id", current.activity_id);
    }
    const { data: owner } = await access.admin.from("projects").select("created_by, name").eq("id", current.project_id).maybeSingle();
    if (owner?.created_by && owner.created_by !== access.user.id) {
      await access.admin.from("portal_events").insert({
        recipient_id: owner.created_by,
        event_type: "project_tracker_entry_updated",
        severity: status === "paused_other" ? "action_required" : "information",
        title: `Staff corrected a Project Tracker entry: ${owner.name || "Project"}`,
        body: `${activityCategory} · ${amount} hours · ${workDate}. The original and correction are retained in the tracker audit trail.`,
        href: "/?workspace=adminprojects",
        source_table: "project_tracker_entries",
        source_id: id,
      });
    }
    return Response.json({ entry: { id: entry.id, projectId: entry.project_id, sourceId: entry.budget_source_id, allocationId: entry.budget_allocation_id, workDate: entry.work_date, category: entry.activity_category, information: entry.activity_information, hours: entry.hours, status: entry.status, notableIssues: entry.notable_issues || "", customData: isUnassigned && !access.isAdmin ? {} : trackerResponseCustomData(entry.custom_data, access.isAdmin), updatedAt: entry.updated_at } });
  } catch (error) { return serverError(error); }
}
