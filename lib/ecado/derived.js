import { SOURCES } from "./sources";
import { selectPages, errorGap, validDate, addDays, latestTimestamp } from "./read";
import { confirmedHours, selectWithHoursFlags } from "../workActivityHours";
import { scheduledDaysInRange } from "../staffCalendarScheduling";
import { summarizeTrackerFinancialEntries, loadCurrentTrackerRoleRates } from "../projectTrackerAllTimesheetTotals";

const round = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const live = (row) => row && row.is_active !== false && row.active !== false && !row.deleted_at && !row.removed_at && !["archived", "deleted", "removed", "inactive", "withdrawn", "cancelled", "declined"].includes(String(row.status || row.acceptance_status || "").toLowerCase());
const openWork = (row) => live(row) && !["completed", "complete", "closed", "done"].includes(String(row.status || "").toLowerCase()) && !row.completed_at;

function result(name, rows, issues = [], tablesRead = []) {
  return { feed: name, table: SOURCES[name].table, rows, dataCurrentTo: latestTimestamp(rows), tablesRead,
    ...(issues.length ? { partial: rows.length > 0, gap: { ...issues[0], detail: issues.map((issue) => issue.detail).join(" "), requiredFor: SOURCES[name].requiredFor } } : {}) };
}

/** No health notes, reasons or attachments are needed for capacity oversight. */
export function mapAbsence(record, emailById = new Map()) {
  const details = record.details && typeof record.details === "object" && !Array.isArray(record.details) ? record.details : {};
  const decision = record.decision_status || (["approved", "declined"].includes(record.status) ? record.status : null);
  const cancelled = ["cancelled", "withdrawn", "deleted", "declined"].includes(String(record.status || "").toLowerCase());
  const start = validDate(record.request_type === "training" ? details.preferred_date || details.start_date : details.start_date);
  const end = validDate(details.end_date || start);
  const datesKnown = !!(start && end && start <= end);
  return { id: record.id, staffId: record.created_by, staffEmail: emailById.get(record.created_by) || record.created_by || null,
    type: record.request_type, name: record.request_type === "training" ? details.course || record.title || "Training" : "Leave",
    status: record.status || "unknown", decisionStatus: decision || "unknown", approved: decision === "approved" && !cancelled,
    startDate: start, endDate: end, datesKnown, _updatedAt: record.updated_at || record.reviewed_at || null };
}

export async function readLeaveFeed(supabase, emailById) {
  const records = await selectPages(() => supabase.from("service_requests")
    .select("id, created_by, request_type, title, details, status, decision_status, reviewed_at, updated_at", { count: "exact" }).in("request_type", ["leave", "training"]));
  if (records.error) return result("leave", [], [errorGap(records.error, "service_requests", SOURCES.leave.requiredFor)]);
  const rows = records.data.map((record) => mapAbsence(record, emailById));
  const invalid = rows.filter((row) => row.approved && (!row.datesKnown || !row.staffId));
  const issues = invalid.length ? [{ reason: "missing_fields", detail: `${invalid.length} approved leave/training request(s) lack a valid staff reference or date range; their capacity impact is unknown.`, requiredFor: SOURCES.leave.requiredFor }] : [];
  return result("leave", rows, issues, ["service_requests"]);
}

function activitySpan(activity) {
  const start = validDate(activity.start_date || activity.due_date);
  const end = validDate(activity.due_date || activity.start_date);
  return start && end ? { start: start <= end ? start : end, end: start <= end ? end : start } : null;
}

function absenceDays(rows, start, end) {
  const days = new Set();
  for (const row of rows) {
    if (!row.approved || !row.datesKnown) continue;
    const from = row.startDate > start ? row.startDate : start;
    const to = row.endDate < end ? row.endDate : end;
    for (let cursor = from; cursor <= to; cursor = addDays(cursor, 1)) {
      if (scheduledDaysInRange(cursor, cursor, cursor, cursor)) days.add(cursor);
    }
  }
  return days.size;
}

export async function readCapacityFeed(supabase, thresholds, directory, emailById, leaveFeed, now = new Date()) {
  const [activitiesResult, profilesResult, assignmentsResult, projectsResult] = await Promise.all([
    selectWithHoursFlags((columns) => selectPages(() => supabase.from("project_activities").select(columns, { count: "exact" }).eq("is_active", true)), "id, project_id, staff_user_id, budget_hours, budget_hours_tbc, start_date, due_date, status, acceptance_status, is_active, updated_at"),
    selectPages(() => supabase.from("staff_capacity_profiles").select("user_id, weekly_capacity_hours, updated_at", { count: "exact" }), "user_id"),
    selectWithHoursFlags((columns) => selectPages(() => supabase.from("project_activity_assignees").select(columns, { count: "exact" })), "id, activity_id, staff_user_id, allocated_hours, allocated_hours_tbc, acceptance_status, removed_at, updated_at"),
    selectPages(() => supabase.from("projects").select("id, status, deleted_at", { count: "exact" }).eq("status", "active").is("deleted_at", null)),
  ]);
  const issues = [];
  const tablesRead = [];
  for (const [table, read] of [["project_activities", activitiesResult], ["staff_capacity_profiles", profilesResult], ["project_activity_assignees", assignmentsResult], ["projects", projectsResult]]) {
    if (read.error) issues.push(errorGap(read.error, table, SOURCES.capacity.requiredFor));
    else tablesRead.push(table);
  }
  if (activitiesResult.error || projectsResult.error) return result("capacity", [], issues, tablesRead);
  const absenceUnavailable = !!leaveFeed?.gap && !leaveFeed.partial;
  if (leaveFeed?.gap) issues.push(leaveFeed.gap);
  if (!absenceUnavailable) tablesRead.push("service_requests");
  const projects = new Set(projectsResult.data.map((project) => project.id));
  const activities = activitiesResult.data.filter((activity) => openWork(activity) && projects.has(activity.project_id));
  const profiles = new Map((profilesResult.data || []).map((profile) => [profile.user_id, profile]));
  const assignments = new Map();
  for (const assignment of assignmentsResult.data || []) {
    if (!assignment.staff_user_id || !live(assignment)) continue;
    if (!assignments.has(assignment.activity_id)) assignments.set(assignment.activity_id, []);
    assignments.get(assignment.activity_id).push(assignment);
  }
  const work = activities.flatMap((activity) => {
    const siblings = assignments.get(activity.id) || [];
    if (!assignmentsResult.error) return siblings.map((assignment) => {
      let hours = confirmedHours(assignment.allocated_hours, assignment.allocated_hours_tbc === true);
      if (hours === null && assignment.allocated_hours_tbc !== true) {
        const parent = confirmedHours(activity.budget_hours, activity.budget_hours_tbc === true);
        hours = parent === null ? null : parent / Math.max(1, siblings.length);
      }
      return { ...activity, staffId: assignment.staff_user_id, hours, _updatedAt: assignment.updated_at || activity.updated_at };
    });
    // An unread relation is a disclosed legacy-only lower bound, never a claim
    // that this scalar is the complete team of a multi-assignee activity.
    return activity.staff_user_id && live({ acceptance_status: activity.acceptance_status }) ? [{ ...activity, staffId: activity.staff_user_id, hours: confirmedHours(activity.budget_hours, activity.budget_hours_tbc === true), _updatedAt: activity.updated_at }] : [];
  });
  const absences = leaveFeed?.rows || [];
  const staffIds = new Set([...directory.map((person) => person.id), ...profiles.keys(), ...work.map((item) => item.staffId), ...absences.filter((row) => row.approved).map((row) => row.staffId)].filter(Boolean));
  const today = validDate(now.toISOString());
  const day = new Date(`${today}T00:00:00.000Z`).getUTCDay();
  const monday = addDays(today, -((day + 6) % 7));
  const weeks = [monday, addDays(monday, 7), addDays(monday, 14)];
  const rows = [];
  for (const staffId of staffIds) {
    const profile = profiles.get(staffId);
    const recordedCapacity = confirmedHours(profile?.weekly_capacity_hours);
    const capacity = profilesResult.error ? null : profile && recordedCapacity === null ? null : recordedCapacity ?? 38;
    for (const weekStarting of weeks) {
      const end = addDays(weekStarting, 6);
      const staffWork = work.filter((item) => item.staffId === staffId);
      const periodWork = staffWork.filter((item) => { const span = activitySpan(item); return !span || scheduledDaysInRange(span.start, span.end, weekStarting, end) > 0; });
      const unknownAllocationCount = periodWork.filter((item) => item.hours === null || !activitySpan(item)).length;
      const allocatedHours = periodWork.reduce((sum, item) => {
        const span = activitySpan(item);
        if (!span || item.hours === null) return sum;
        const totalDays = scheduledDaysInRange(span.start, span.end, span.start, span.end) || 1;
        return sum + item.hours * scheduledDaysInRange(span.start, span.end, weekStarting, end) / totalDays;
      }, 0);
      const staffAbsences = absences.filter((row) => row.staffId === staffId && row.approved);
      const unknownAbsenceCount = staffAbsences.filter((row) => !row.datesKnown).length;
      const leaveDays = absenceDays(staffAbsences.filter((row) => row.type === "leave"), weekStarting, end);
      const trainingDays = absenceDays(staffAbsences.filter((row) => row.type === "training"), weekStarting, end);
      const days = absenceDays(staffAbsences, weekStarting, end); // overlapping records counted once
      const absenceHours = absenceUnavailable || unknownAbsenceCount || capacity === null ? null : round(days * capacity / 5);
      const committedHours = absenceHours === null ? null : round(allocatedHours + absenceHours);
      const complete = !assignmentsResult.error && activitiesResult.hoursTbcReady !== false && assignmentsResult.hoursTbcReady !== false && !unknownAllocationCount && !unknownAbsenceCount && absenceHours !== null && capacity !== null;
      rows.push({ staffId, staffEmail: emailById.get(staffId) || staffId, weekStarting,
        allocatedHours: round(allocatedHours), capacityHours: capacity, leaveDays, trainingDays, absenceHours, committedHours,
        availableHours: complete ? round(Math.max(0, capacity - committedHours)) : null,
        unknownAllocationCount, unknownAbsenceCount, complete, projectIds: [...new Set(periodWork.map((item) => item.project_id))],
        capacityBasis: profile ? "Recorded weekly profile" : profilesResult.error ? "Profile unavailable" : "Default 38h week; no tailored profile saved",
        workloadBasis: "Active project work plus approved leave/training; excludes task briefs, policy reviews and non-project work.",
        _updatedAt: latestTimestamp([...periodWork, ...staffAbsences, ...(profile ? [profile] : [])]) });
    }
  }
  if (activitiesResult.hoursTbcReady === false || assignmentsResult.hoursTbcReady === false) issues.push({ reason: "missing_columns", detail: "TBC effort flags are unavailable; known workload is shown but spare capacity cannot be assured.", requiredFor: SOURCES.capacity.requiredFor });
  return result("capacity", rows, issues, [...new Set(tablesRead)]);
}

function sumKnown(rows, key) {
  const values = rows.map((row) => confirmedHours(row[key]));
  return values.some((value) => value === null) ? null : round(values.reduce((sum, value) => sum + value, 0));
}

export async function readFinanceFeed(supabase, projects) {
  const [sourcesResult, entriesResult] = await Promise.all([
    selectPages(() => supabase.from("project_budget_sources").select("id, project_id, source_type, approval_status, approved_value, approved_hours, updated_at", { count: "exact" })),
    selectPages(() => supabase.from("project_tracker_entries").select("id, project_id, staff_user_id, budget_source_id, budget_allocation_id, hours, custom_data, created_at", { count: "exact" })),
  ]);
  const issues = [];
  const tablesRead = [];
  for (const [table, read] of [["project_budget_sources", sourcesResult], ["project_tracker_entries", entriesResult]]) {
    if (read.error) issues.push(errorGap(read.error, table, SOURCES.finances.requiredFor));
    else tablesRead.push(table);
  }
  let rates = new Map();
  try {
    // Probe explicitly so the shared helper's legacy missing-table fallback
    // cannot hide the role's inability to read confirmed project rates.
    const probe = await supabase.from("project_charge_rates").select("project_id").limit(1);
    if (probe.error) throw probe.error;
    rates = await loadCurrentTrackerRoleRates(supabase, projects.map((project) => project.id));
    tablesRead.push("project_charge_rates");
  } catch (error) { issues.push(errorGap(error, "project_charge_rates", SOURCES.finances.requiredFor)); }
  const rows = projects.map((project) => {
    const sources = (sourcesResult.data || []).filter((source) => source.project_id === project.id);
    const approved = sources.filter((source) => source.approval_status === "approved" && ["original", "variation"].includes(source.source_type));
    const hasApproved = approved.length > 0;
    const approvedBudget = sourcesResult.error || !hasApproved ? null : sumKnown(approved, "approved_value");
    const approvedHours = sourcesResult.error || !hasApproved ? null : sumKnown(approved, "approved_hours");
    const entries = (entriesResult.data || []).filter((entry) => entry.project_id === project.id);
    let actuals = null;
    if (!entriesResult.error) {
      try { actuals = summarizeTrackerFinancialEntries(entries, rates.get(project.id) || new Map()); }
      catch (error) { issues.push(errorGap(error, `project_tracker_entries for ${project.id}`, SOURCES.finances.requiredFor)); }
    }
    return { projectId: project.id, approvedBudget, approvedHours, approvedSourceCount: sourcesResult.error ? null : approved.length,
      originalBudget: sourcesResult.error || !hasApproved ? null : sumKnown(approved.filter((source) => source.source_type === "original"), "approved_value"),
      variationBudget: sourcesResult.error || !hasApproved ? null : sumKnown(approved.filter((source) => source.source_type === "variation"), "approved_value"),
      budgetBasis: sourcesResult.error ? "Approved source register unavailable" : !sources.length ? "No approved source baseline; project-register values are unverified" : !hasApproved ? "No approved original or variation source" : "All approved original and variation sources; not a service-month forecast",
      referenceComparable: !sourcesResult.error && hasApproved && approvedBudget !== null && !entriesResult.error && actuals?.chargeOutSpend != null,
      referenceBasis: "Lifetime unique recorded charge-out against currently approved original/variation sources; closed sources excluded. Reference only, not a like-for-like monthly forecast.",
      registerBudget: confirmedHours(project.budgetDollars), registerHours: confirmedHours(project.budgetHours),
      actualHours: actuals?.hours ?? null, chargeOutSpend: actuals?.chargeOutSpend ?? null, knownChargeOutSpend: actuals?.chargeOutSpendKnown ?? null,
      internalCost: actuals?.internalCost ?? null, entryCount: actuals?.count ?? null,
      unpricedLabourCount: actuals?.unpricedLabourCount ?? null, currentRateFallbackCount: actuals?.currentRateFallbackCount ?? null,
      actualsBasis: "All unique recorded project timesheets, including historical and unassigned entries; not invoice/cash spend. Trusted rate snapshots first, then confirmed project role cards. Internal cost uses the shared fixed-role/mileage policy. Cached manual allocation totals excluded.",
      remainingBudget: approvedBudget === null || actuals?.chargeOutSpend == null ? null : round(approvedBudget - actuals.chargeOutSpend),
      _updatedAt: latestTimestamp([...sources, ...entries.map((entry) => ({ _updatedAt: entry.created_at }))]) };
  });
  return result("finances", rows, issues, tablesRead);
}
