import { loadQADeadlineEvents } from "../../../../lib/qa/calendarServer";
import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { listDirectoryUsers } from "../../../../lib/staffDirectory";
import { auditFeedback, compactAuditRecord, recordAudit } from "../../../../lib/auditLog";
import { resolveHoursInput, confirmedHours, selectWithHoursFlags } from "../../../../lib/workActivityHours";
import { calendarDayPolicy, scheduledDaysInRange } from "../../../../lib/staffCalendarScheduling";
import { PATCH as patchWorkActivity } from "../../projects/[projectId]/activities/[activityId]/route";
import { STANDARD_WORK_CATEGORIES } from "../../../../lib/projectWorkCategories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAY = 24 * 60 * 60 * 1000;
const LEAVE_TYPES = {
  annual_leave: "Annual leave",
  personal_carers_leave: "Personal / carer’s leave",
  long_service_leave: "Long service leave",
  parental_leave: "Parental leave",
  unpaid_leave: "Unpaid leave",
  other_leave: "Other leave",
};

function dateOnly(value) {
  const text = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function validId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function asDate(value) {
  const normalised = dateOnly(value);
  if (!normalised) return null;
  const parsed = new Date(`${normalised}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function addDays(value, days) {
  const next = asDate(value) || new Date();
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function validRange(start, end) {
  const from = asDate(start);
  const to = asDate(end);
  return from && to && from <= to && to.getTime() - from.getTime() <= 366 * DAY;
}

function intersects(start, end, rangeStart, rangeEnd) {
  const from = asDate(start);
  const to = asDate(end || start);
  const min = asDate(rangeStart);
  const max = asDate(rangeEnd);
  return Boolean(from && to && min && max && from <= max && to >= min);
}

function workingDaysInRange(start, end, rangeStart, rangeEnd) {
  const from = new Date(Math.max(asDate(start)?.getTime() || Infinity, asDate(rangeStart)?.getTime() || -Infinity));
  const to = new Date(Math.min(asDate(end || start)?.getTime() || -Infinity, asDate(rangeEnd)?.getTime() || Infinity));
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return 0;
  let days = 0;
  for (let cursor = from; cursor <= to; cursor = new Date(cursor.getTime() + DAY)) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
}

function unavailableWorkdays(records, rangeStart, rangeEnd) {
  const days = new Set();
  for (const record of records) {
    const start = asDate(record.startDate);
    const end = asDate(record.endDate);
    if (!start || !end) continue;
    const from = Math.max(start.getTime(), asDate(rangeStart).getTime());
    const to = Math.min(end.getTime(), asDate(rangeEnd).getTime());
    for (let time = from; time <= to; time += DAY) {
      const day = new Date(time);
      if (![0, 6].includes(day.getUTCDay())) days.add(day.toISOString().slice(0, 10));
    }
  }
  return days;
}

function approvedAbsence(record) {
  return record.status === "approved" || (record.status === "closed" && record.decision_status === "approved");
}

function liveSource(record) {
  return record && record.is_active !== false && record.active !== false
    && !record.deleted_at && !record.removed_at && !record.retired_at
    && !["archived", "deleted", "removed", "inactive", "withdrawn", "cancelled"].includes(String(record.status || "").toLowerCase());
}

function liveAssignment(record) {
  return liveSource(record)
    && !["removed", "declined", "inactive", "withdrawn"].includes(String(record.acceptance_status || "").toLowerCase());
}

// An activity's real working span: start_date if set, else it collapses to
// a single day on due_date. Activities with neither date can't be placed in
// any period and are excluded from period-based capacity (previously they
// wrongly counted their full budget in every single period forever).
function activitySpan(activity) {
  const due = dateOnly(activity.due_date);
  const start = dateOnly(activity.start_date) || due;
  if (!start && !due) return null;
  const effectiveStart = start || due;
  const effectiveEnd = due || start;
  return effectiveStart <= effectiveEnd
    ? { start: effectiveStart, end: effectiveEnd }
    : { start: effectiveEnd, end: effectiveStart };
}

// Task Briefs can now be planned before acceptance. Start and due dates give
// them the same calendar span and capacity proration as project activities.
function taskSpan(task) {
  const due = dateOnly(task.due_date);
  // An administrator may allocate non-project work before the assignee accepts
  // it. Its planned start date must be visible immediately in the workload
  // calendar rather than appearing only after acceptance.
  const start = dateOnly(task.start_date) || dateOnly(task.accepted_at) || due;
  if (!start && !due) return null;
  const effectiveStart = start || due;
  const effectiveEnd = due || start;
  return effectiveStart <= effectiveEnd
    ? { start: effectiveStart, end: effectiveEnd }
    : { start: effectiveEnd, end: effectiveStart };
}

function number(value) {
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : 0;
}

function capacityStatus(percent, onLeave) {
  if (onLeave) return "on_leave";
  if (percent > 100) return "over_capacity";
  if (percent >= 96) return "full";
  if (percent >= 81) return "near_capacity";
  return "available";
}

function unavailable(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  return code === "42P01" || code === "42703" || code === "PGRST205" || message.includes("does not exist") || message.includes("schema cache");
}

// The multi-assignee table is additive. Capacity must remain useful while a
// tenant is waiting for its migration/schema cache, so callers fall back to
// the parent activity's legacy scalar staff_user_id in that case.
function assignmentTableUnavailable(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  return code === "42P01" || code === "42703" || code === "PGRST204" || code === "PGRST205" || message.includes("project_activity_assignees") || message.includes("schema cache") || message.includes("does not exist");
}

function assignmentCapacityHours(activity, assignment, siblingAssignments) {
  if (assignment?.allocated_hours_tbc === true) return null;
  const allocated = confirmedHours(assignment?.allocated_hours);
  if (allocated != null) return allocated;
  if (activity.budget_hours_tbc === true || confirmedHours(activity.budget_hours) == null) return null;
  const count = Math.max(1, (siblingAssignments || []).length);
  const parentBudget = number(activity.budget_hours);
  if (count === 1) return parentBudget;
  // Old/backfilled multi-assignee rows may not yet have split allocations.
  // An equal split is deliberately conservative: it never shows every person
  // the full parent activity budget (which would inflate total capacity).
  return parentBudget / count;
}

function activityAssignmentRowsById(rows) {
  const result = new Map();
  for (const row of rows || []) {
    if (!result.has(row.activity_id)) result.set(row.activity_id, []);
    result.get(row.activity_id).push(row);
  }
  return result;
}

export async function capacityData(access, rangeStart, rangeEnd) {
  const [directory, profilesResult, activitiesResult, leavesResult, trainingResult, scheduleResult, projectsResult, tasksResult, reviewsResult] = await Promise.all([
    listDirectoryUsers(access.admin, { activeOnly: true }),
    access.admin.from("staff_capacity_profiles").select("user_id, weekly_capacity_hours, notes, updated_at"),
    selectWithHoursFlags((columns) => access.admin.from("project_activities").select(columns).eq("is_active", true), "id, project_id, staff_user_id, task_category, title, detail, budget_hours, budget_hours_tbc, due_date, start_date, milestone, status, acceptance_status, progress_percent, schedule_item_id, is_active, updated_at"),
    access.admin.from("service_requests").select("id, created_by, details, title, reviewed_at, status, decision_status").eq("request_type", "leave").in("status", ["approved", "closed"]),
    // Approved training is time a person is unavailable for project work, just
    // as leave is. It was being approved and then vanishing from the capacity
    // picture entirely, so someone could be booked onto fieldwork on a day
    // their course had already been signed off.
    access.admin.from("service_requests").select("id, created_by, details, title, reviewed_at, status, decision_status").eq("request_type", "training").in("status", ["approved", "closed"]),
    access.admin.from("project_schedule_items").select("id, project_id, title, detail, start_date, end_date, milestone, progress_percent, status, generated_from_activity_id, is_active, updated_at").eq("is_active", true),
    access.admin.from("projects").select("id, name, client_name, status, deleted_at, project_lead_user_id, overseeing_senior_ecologist_user_id").is("deleted_at", null).neq("status", "archived"),
    access.admin.from("remote_tasks").select("id, assigned_to, project, task, due_date, start_date, budget_hours, deliverable, resources, notes, status, accepted_at, completed_at, declined_at, withdrawn_at").is("completed_at", null).is("declined_at", null).is("withdrawn_at", null),
    // Assigned policy and procedure reviews are real committed work with a due
    // date, so they belong in the workload picture alongside activities and
    // task briefs. Tolerates the columns being absent until
    // sql/2026-09-11-policy-review-assignment.sql has been applied.
    access.admin.from("policy_documents").select("id, title, doc_type, version, next_review_date, review_assigned_to, review_completed_at").not("review_assigned_to", "is", null).is("review_completed_at", null),
  ]);

  const failures = [profilesResult, activitiesResult, scheduleResult].find((result) => result.error);
  if (failures?.error) {
    if (unavailable(failures.error)) return { ready: false, message: "The Staff Capacity Planner is awaiting its approved database migration." };
    throw new Error(failures.error.message);
  }
  if (leavesResult.error) throw new Error(leavesResult.error.message);
  if (trainingResult.error) throw new Error(trainingResult.error.message);
  if (projectsResult.error) throw new Error(projectsResult.error.message);

  const projectById = new Map((projectsResult.data || []).filter(liveSource).map((project) => [project.id, project]));
  const profileByUser = new Map((profilesResult.data || []).map((profile) => [profile.user_id, profile]));
  // Read reciprocal links, including retired sources, independently of the
  // active-detail query. Old manual schedules may lack generated provenance;
  // retirement of an activity may also precede retirement of its schedule.
  // Neither case makes the linked schedule new standalone work. This is a
  // read-only reconciliation, never a source-title/date/hours repair.
  const liveSchedules = (scheduleResult.data || []).filter((item) => liveSource(item) && projectById.has(item.project_id));
  const scheduleIds = [...new Set([
    ...liveSchedules.map((item) => item.id),
    ...(activitiesResult.data || []).map((activity) => activity.schedule_item_id).filter(Boolean),
  ])];
  const sourceLinksResult = scheduleIds.length
    ? await access.admin.from("project_activities").select("id, project_id, schedule_item_id, is_active, status, updated_at").in("schedule_item_id", scheduleIds)
    : { data: [], error: null };
  if (sourceLinksResult.error) throw new Error(sourceLinksResult.error.message);
  const sourceLinksByActivity = new Map((sourceLinksResult.data || []).map((activity) => [activity.id, activity]));
  const reciprocalScheduleIds = new Set((sourceLinksResult.data || []).map((activity) => activity.schedule_item_id).filter(Boolean));
  // Keep every live activity, including truly unassigned ones. If the later
  // referential read observes a retirement, do not emit a stale active snapshot
  // fetched earlier while the asynchronous delete was still in progress.
  const activeActivities = (activitiesResult.data || []).filter((activity) =>
    liveSource(activity) && projectById.has(activity.project_id)
      && (!sourceLinksByActivity.has(activity.id) || liveSource(sourceLinksByActivity.get(activity.id))),
  );
  for (const activity of activeActivities) if (activity.schedule_item_id) reciprocalScheduleIds.add(activity.schedule_item_id);
  const assignmentResult = await selectWithHoursFlags((columns) => access.admin.from("project_activity_assignees")
    .select(columns).in("activity_id", activeActivities.map((activity) => activity.id)).neq("acceptance_status", "removed"),
  "activity_id, staff_user_id, allocated_hours, allocated_hours_tbc, acceptance_status, removed_at, updated_at");
  if (assignmentResult.error && !assignmentTableUnavailable(assignmentResult.error)) throw new Error(assignmentResult.error.message);
  const assignmentTableReady = !assignmentResult.error;
  const assignmentsByActivity = activityAssignmentRowsById(
    (assignmentResult.data || []).filter((row) => row.staff_user_id && liveAssignment(row)),
  );
  // Capacity is a forward planning tool, so every saved, active assignment
  // shown in the workload calendar must consume capacity immediately. Waiting
  // for a worker acknowledgement hid 45 planned activities from the planner
  // even though the administrator had already allocated their dates/hours.
  // acceptance_status remains in the event payload for visual context only.
  // Flatten only for capacity. Parent activity records remain the one source
  // of shared delivery status/progress and are never budgeted once per person
  // in tracker or health calculations.
  const capacityActivities = activeActivities.flatMap((activity) => {
    const assignmentRows = assignmentsByActivity.get(activity.id) || [];
    if (assignmentTableReady) {
      return assignmentRows.map((assignment) => ({
        ...activity,
        staff_user_id: assignment.staff_user_id,
        assignment_acceptance_status: assignment.acceptance_status,
        assignment_hours_tbc: assignmentCapacityHours(activity, assignment, assignmentRows) == null,
        assignment_allocated_hours: assignmentCapacityHours(activity, assignment, assignmentRows),
        assignment_count: assignmentRows.length,
      }));
    }
    return activity.staff_user_id && liveAssignment(activity) ? [{
      ...activity,
      assignment_acceptance_status: activity.acceptance_status,
      assignment_allocated_hours: activity.budget_hours_tbc ? null : confirmedHours(activity.budget_hours),
      assignment_hours_tbc: activity.budget_hours_tbc === true || confirmedHours(activity.budget_hours) == null,
      assignment_count: 1,
    }] : [];
  });
  const calendarActivities = activeActivities.flatMap((activity) => {
    const assignmentRows = assignmentsByActivity.get(activity.id) || [];
    if (assignmentTableReady) {
      // An available relation is authoritative. Preserve a row with no person
      // only so newly-unassigned work stays visible in the shared planner row.
      return assignmentRows.length
        ? capacityActivities.filter((row) => row.id === activity.id)
        : [{
          ...activity,
          staff_user_id: null,
          assignment_acceptance_status: null,
          assignment_allocated_hours: activity.budget_hours_tbc || activity.budget_hours == null ? null : 0,
          assignment_hours_tbc: activity.budget_hours_tbc === true || activity.budget_hours == null,
          assignment_count: 0,
        }];
      }
    return [{
      ...activity,
      staff_user_id: liveAssignment(activity) ? activity.staff_user_id : null,
      assignment_acceptance_status: activity.acceptance_status,
      assignment_allocated_hours: activity.budget_hours_tbc || confirmedHours(activity.budget_hours) == null ? null : activity.staff_user_id && liveAssignment(activity) ? number(activity.budget_hours) : 0,
      assignment_hours_tbc: activity.budget_hours_tbc === true || confirmedHours(activity.budget_hours) == null,
      assignment_count: activity.staff_user_id && liveAssignment(activity) ? 1 : 0,
    }];
  });
  const activities = capacityActivities.filter((activity) => activity.staff_user_id && projectById.has(activity.project_id));
  const tasks = (tasksResult.error ? [] : (tasksResult.data || [])).filter((task) => task.assigned_to && liveSource(task) && !task.completed_at && !task.declined_at && !task.withdrawn_at && task.status !== "declined" && task.status !== "completed");
  const leaves = (leavesResult.data || []).filter(approvedAbsence).map((record) => ({
    ...record,
    startDate: dateOnly(record.details?.start_date),
    endDate: dateOnly(record.details?.end_date || record.details?.start_date),
  })).filter((record) => record.startDate && record.endDate && intersects(record.startDate, record.endDate, rangeStart, rangeEnd));
  // Training requests carry a preferred date rather than a range. Where an end
  // date or duration is recorded it is honoured; otherwise the course is
  // treated as a single day.
  const training = (trainingResult?.data || []).filter(approvedAbsence).map((record) => {
    const start = dateOnly(record.details?.preferred_date || record.details?.start_date);
    const end = dateOnly(record.details?.end_date) || start;
    return { ...record, startDate: start, endDate: end };
  }).filter((record) => record.startDate && record.endDate && intersects(record.startDate, record.endDate, rangeStart, rangeEnd));

  // Degrades silently if the review-assignment migration has not run yet: an
  // absent column yields an error here, not a crash, and reviews simply do not
  // appear in the calendar.
  const reviews = (reviewsResult?.error ? [] : reviewsResult?.data || [])
    .filter((doc) => doc.next_review_date && intersects(doc.next_review_date, doc.next_review_date, rangeStart, rangeEnd));

  const today = new Date().toISOString().slice(0, 10);
  const rangeDays = Math.max(1, Math.ceil(((asDate(rangeEnd)?.getTime() || 0) - (asDate(rangeStart)?.getTime() || 0) + DAY) / DAY));
  const rangeWeeks = Math.max(1, rangeDays / 7);

  const people = directory.map((person) => {
    const profile = profileByUser.get(person.id);
    const weeklyCapacityHours = confirmedHours(profile?.weekly_capacity_hours) ?? 38;
    const staffActivities = activities.filter((activity) => activity.staff_user_id === person.id);
    // Each activity's budgeted hours are prorated across the scheduled days of
    // its real span (start_date → due_date) and only the portion that falls
    // inside the period being viewed is counted — a multi-week task no
    // longer dumps its entire budget onto whichever week contains its due
    // date, and a task with no dates at all contributes nothing until it is
    // scheduled.
    const allocatedHours = staffActivities.reduce((sum, activity) => {
      const span = activitySpan(activity);
      if (activity.assignment_hours_tbc || !span || !intersects(span.start, span.end, rangeStart, rangeEnd)) return sum;
      const totalDays = scheduledDaysInRange(span.start, span.end, span.start, span.end) || 1;
      const overlapDays = scheduledDaysInRange(span.start, span.end, rangeStart, rangeEnd);
      return sum + number(activity.assignment_allocated_hours) * (overlapDays / totalDays);
    }, 0);
    const staffTasks = tasks.filter((task) => task.assigned_to === person.id);
    // Accepted Task Briefs consume capacity exactly like project activities —
    // same proration, same span logic — with explicit weekend-only dates
    // permitted for this manual-work route, never for project source items.
    const taskHours = staffTasks.reduce((sum, task) => {
      const span = taskSpan(task);
      if (!span || !intersects(span.start, span.end, rangeStart, rangeEnd)) return sum;
      const totalDays = scheduledDaysInRange(span.start, span.end, span.start, span.end, true) || 1;
      const overlapDays = scheduledDaysInRange(span.start, span.end, rangeStart, rangeEnd, true);
      return sum + (confirmedHours(task.budget_hours) ?? 0) * (overlapDays / totalDays);
    }, 0);
    const combinedAllocatedHours = allocatedHours + taskHours;
    const unknownAllocationCount = staffActivities.filter((activity) => {
      const span = activitySpan(activity);
      return activity.assignment_hours_tbc && (!span || scheduledDaysInRange(span.start, span.end, rangeStart, rangeEnd) > 0);
    }).length + staffTasks.filter((task) => {
      const span = taskSpan(task);
      return confirmedHours(task.budget_hours) == null && (!span || scheduledDaysInRange(span.start, span.end, rangeStart, rangeEnd, true) > 0);
    }).length;
    const personLeaves = leaves.filter((leave) => leave.created_by === person.id);
    const personTraining = training.filter((course) => course.created_by === person.id);
    const leaveWorkdays = unavailableWorkdays(personLeaves, rangeStart, rangeEnd);
    const trainingWorkdays = unavailableWorkdays(personTraining, rangeStart, rangeEnd);
    const unavailableDays = new Set([...leaveWorkdays, ...trainingWorkdays]).size;
    const leaveDays = leaveWorkdays.size;
    const leaveHours = leaveDays * (weeklyCapacityHours / 5);
    const trainingHours = trainingWorkdays.size * (weeklyCapacityHours / 5);
    const unavailableHours = unavailableDays * (weeklyCapacityHours / 5);
    const totalCapacityHours = Math.round(weeklyCapacityHours * rangeWeeks * 100) / 100;
    const capacityPercent = totalCapacityHours > 0 ? Math.round(((combinedAllocatedHours + unavailableHours) / totalCapacityHours) * 100) : null;
    const activeProjectIds = [...new Set(staffActivities.map((activity) => activity.project_id).filter(Boolean))];
    const upcomingActivities = staffActivities.filter((activity) => activity.due_date && activity.due_date >= today && activity.due_date <= rangeEnd && activity.status !== "completed");
    const upcomingTasks = staffTasks.filter((task) => task.due_date && task.due_date >= today && task.due_date <= rangeEnd);
    const onLeave = personLeaves.some((leave) => intersects(leave.startDate, leave.endDate, today, today));
    return {
      ...person,
      weeklyCapacityHours,
      unknownAllocationCount,
      capacityIncomplete: unknownAllocationCount > 0,
      capacityPercent,
      allocatedHours: Math.round(combinedAllocatedHours * 100) / 100,
      leaveDays,
      leaveHours: Math.round(leaveHours * 100) / 100,
      trainingDays: trainingWorkdays.size,
      trainingHours: Math.round(trainingHours * 100) / 100,
      unavailableDays,
      unavailableHours: Math.round(unavailableHours * 100) / 100,
      availableHours: Math.round(Math.max(0, totalCapacityHours - combinedAllocatedHours - unavailableHours) * 100) / 100,
      activeProjectCount: activeProjectIds.length,
      upcomingDueCount: upcomingActivities.length + upcomingTasks.length,
      status: onLeave ? "on_leave" : totalCapacityHours === 0 ? (combinedAllocatedHours > 0 ? "over_capacity" : "full") : capacityStatus(capacityPercent, false),
      onLeave,
      notes: profile?.notes || "",
      projects: activeProjectIds.map((id) => projectById.get(id)).filter(Boolean).map((project) => ({ id: project.id, name: project.name, clientName: project.client_name || "" })),
      upcomingActivities: upcomingActivities.map((activity) => ({ id: activity.id, title: activity.title, dueDate: activity.due_date, projectName: projectById.get(activity.project_id)?.name || "Project", taskCategory: activity.task_category || "" })),
      upcomingTasks: upcomingTasks.map((task) => ({ id: task.id, title: task.task, dueDate: task.due_date, projectName: task.project || "Task Brief" })),
      leave: personLeaves.map((leave) => ({ id: leave.id, title: leave.title, startDate: leave.startDate, endDate: leave.endDate })),
      training: training.filter((course) => course.created_by === person.id).map((course) => ({ id: course.id, title: course.details?.course || course.title || "Training", startDate: course.startDate, endDate: course.endDate })),
    };
  });

  const calendarEvents = [
    ...calendarActivities.filter((activity) => {
      const span = activitySpan(activity);
      return span && intersects(span.start, span.end, rangeStart, rangeEnd);
    }).map((activity) => {
      const span = activitySpan(activity);
      return {
        // The staff row is the event's identity in the planner. Keep this
        // activity ID shape for its existing drag/edit endpoint contract.
        id: `activity-${activity.id}`,
        type: String(activity.task_category || "").trim().toLowerCase() === "fieldwork & travel" ? "field_survey" : "activity",
        startDate: span.start,
        endDate: span.end,
        dayPolicy: calendarDayPolicy(span.start, span.end),
        title: activity.title,
        staffUserId: activity.staff_user_id,
        projectId: activity.project_id,
        projectName: projectById.get(activity.project_id)?.name || "Project",
        status: activity.status,
        taskCategory: activity.task_category || "",
        detail: activity.detail || "",
        // This is the assignee's capacity allocation, never the parent budget
        // repeated for every member of a shared activity.
        budgetHours: activity.assignment_hours_tbc ? null : number(activity.assignment_allocated_hours),
        hoursTbc: activity.assignment_hours_tbc === true,
        activityBudgetHours: activity.budget_hours_tbc ? null : confirmedHours(activity.budget_hours),
        activityBudgetHoursTbc: activity.budget_hours_tbc === true || confirmedHours(activity.budget_hours) == null,
        milestone: activity.milestone === true,
        acceptanceStatus: activity.assignment_acceptance_status || "accepted",
      };
    }),
    ...leaves.map((leave) => ({ id: `leave-${leave.id}`, type: "leave", startDate: leave.startDate, endDate: leave.endDate, title: leave.title, staffUserId: leave.created_by })),
    ...reviews.map((doc) => ({
      id: `review-${doc.id}`,
      type: "document_review",
      startDate: doc.next_review_date,
      endDate: doc.next_review_date,
      title: `${doc.doc_type === "procedure" ? "Procedure" : "Policy"} review: ${doc.title}`,
      staffUserId: doc.review_assigned_to,
    })),
    ...training.map((course) => ({
      id: `training-${course.id}`,
      type: "training",
      startDate: course.startDate,
      endDate: course.endDate,
      title: course.details?.course || course.title || "Training",
      staffUserId: course.created_by,
    })),
    ...tasks.filter((task) => {
      const span = taskSpan(task);
      return span && intersects(span.start, span.end, rangeStart, rangeEnd);
    }).map((task) => {
      const span = taskSpan(task);
      const dayPolicy = calendarDayPolicy(span.start, span.end, true);
      return {
        id: `task-${task.id}`,
        type: "task_brief",
        startDate: span.start,
        endDate: span.end,
        dayPolicy,
        ...(dayPolicy === "calendar_days" ? { manualWeekend: true } : {}),
        title: task.task,
        staffUserId: task.assigned_to,
        projectName: task.project || "Task Brief",
        detail: task.notes || task.deliverable || task.resources || "",
        budgetHours: confirmedHours(task.budget_hours),
        hoursTbc: confirmedHours(task.budget_hours) == null,
        status: task.status,
      };
    }),
    // Activity-created Gantt rows are already displayed as their interactive
    // source activity above. Keep only manual schedule phases here so the
    // capacity calendar does not present the same work twice.
    ...liveSchedules.filter((item) => !item.generated_from_activity_id && !reciprocalScheduleIds.has(item.id) && intersects(item.start_date || item.end_date, item.end_date || item.start_date, rangeStart, rangeEnd)).map((item) => ({
      id: `schedule-${item.id}`,
      type: item.milestone ? "milestone" : "schedule",
      startDate: item.start_date || item.end_date,
      endDate: item.end_date || item.start_date,
      dayPolicy: calendarDayPolicy(item.start_date, item.end_date),
      title: item.title,
      detail: item.detail || "",
      projectId: item.project_id,
      projectName: projectById.get(item.project_id)?.name || "Project",
      milestone: item.milestone === true,
      progressPercent: number(item.progress_percent),
      status: item.status,
    })),
  ];

  const qaCalendar = await loadQADeadlineEvents(access, projectById, rangeStart, rangeEnd, calendarActivities);
  return { ready: true, rangeStart, rangeEnd, people, calendarEvents: [...calendarEvents, ...qaCalendar.events], qaCalendarReady: qaCalendar.ready, qaCalendarCode: qaCalendar.code || null };
}

export async function GET(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    const denied = await requirePortalResource(access, "admin.staff_capacity");
    if (denied) return denied;
    const { searchParams } = new URL(request.url);
    const requestedStart = dateOnly(searchParams.get("start"));
    const requestedEnd = dateOnly(searchParams.get("end"));
    const rangeStart = requestedStart || new Date().toISOString().slice(0, 10);
    const rangeEnd = requestedEnd || addDays(rangeStart, 27);
    if (!validRange(rangeStart, rangeEnd)) return Response.json({ error: "Choose a valid period of up to 12 months." }, { status: 400 });
    const data = await capacityData(access, rangeStart, rangeEnd);
    // Opening this route already requires the Staff Capacity Planner admin
    // domain. All authenticated administrators can allocate project work from
    // its calendar; a stale optional visibility override must not make the
    // planner appear editable while blocking all assignment actions.
    return Response.json({ ...data, canEdit: access.isAdmin === true });
  } catch (error) {
    return serverError(error);
  }
}

export async function POST(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Administrators only." }, { status: 403 });
    const denied = await requirePortalResource(access, "admin.staff_capacity");
    if (denied) return denied;
    const body = await request.json();

    // An administrator may record already-approved leave directly in the
    // resourcing calendar. Persist this as the staff member's leave service
    // request (rather than a planner-only record) so it immediately reduces
    // capacity, remains visible in Service Requests, and is fully auditable.
    if (body?.action === "create_approved_leave") {
      const staffUserId = String(body.staffUserId || "");
      const leaveType = String(body.leaveType || "");
      const startDate = dateOnly(body.startDate);
      const endDate = dateOnly(body.endDate);
      const note = typeof body.note === "string" ? body.note.trim().slice(0, 3000) : "";
      if (!validId(staffUserId)) return Response.json({ error: "Choose a valid staff member." }, { status: 400 });
      if (!LEAVE_TYPES[leaveType]) return Response.json({ error: "Choose a valid leave type." }, { status: 400 });
      if (!startDate || !endDate || startDate > endDate) return Response.json({ error: "Choose a valid leave start and end date." }, { status: 400 });
      const directory = await listDirectoryUsers(access.admin, { activeOnly: true });
      const staffMember = directory.find((person) => person.id === staffUserId);
      if (!staffMember) return Response.json({ error: "Choose an available staff member from the Staff List." }, { status: 400 });

      const now = new Date().toISOString();
      const title = `${LEAVE_TYPES[leaveType]} · ${startDate}${startDate === endDate ? "" : ` to ${endDate}`}`;
      const details = {
        leave_type: leaveType,
        start_date: startDate,
        end_date: endDate,
        administrator_created: true,
        administrator_note: note || null,
      };
      const { data: leave, error: leaveError } = await access.admin
        .from("service_requests")
        .insert({
          created_by: staffUserId,
          request_type: "leave",
          title,
          details,
          status: "approved",
          decision_status: "approved",
          admin_note: note || "Approved and recorded directly in the Workload calendar.",
          reviewed_by: access.user.id,
          reviewed_at: now,
          priority: "normal",
          due_date: endDate,
          attachments: [],
          updated_at: now,
        })
        .select("id, request_type, title, details, status, decision_status, created_by, reviewed_by, reviewed_at, due_date, created_at, updated_at")
        .single();
      if (leaveError) return Response.json({ error: leaveError.message }, { status: 400 });

      const auditOutcome = await recordAudit(access.admin, {
        actorId: access.user.id,
        action: "approved_leave_created_from_calendar",
        entityType: "service_request",
        entityId: leave.id,
        resourceKey: "admin.staff_capacity",
        afterData: compactAuditRecord(leave, ["request_type", "title", "status", "decision_status", "created_by", "reviewed_by", "due_date"]),
        reason: note || null,
      });
      const { error: eventError } = await access.admin.from("portal_events").insert({
        recipient_id: staffUserId,
        event_type: "service_request_approved",
        severity: "information",
        title: `Approved leave recorded: ${LEAVE_TYPES[leaveType]}`,
        body: `${startDate}${startDate === endDate ? "" : ` to ${endDate}`}${note ? ` · ${note}` : ""}`,
        href: "/staff/service-requests",
        source_table: "service_requests",
        source_id: leave.id,
      });
      return Response.json({ leave, event_warning: eventError?.message || null, ...auditFeedback(auditOutcome) }, { status: 201 });
    }

    // A project-wide Gantt row has no assignee until an administrator places it
    // in a staff row. Materialise one linked activity, preserving the original
    // schedule item, so future drags and edits update one source of truth.
    if (body?.action === "assign_schedule_item") {
      const scheduleItemId = String(body.scheduleItemId || "");
      const staffUserId = String(body.staffUserId || "");
      if (!validId(scheduleItemId) || !validId(staffUserId)) return Response.json({ error: "Choose a schedule item and staff member." }, { status: 400 });
      const directory = await listDirectoryUsers(access.admin, { activeOnly: true });
      if (!directory.some((person) => person.id === staffUserId)) return Response.json({ error: "Choose an available staff member from the Staff List." }, { status: 400 });

      const { data: item, error: itemError } = await access.admin
        .from("project_schedule_items")
        .select("id, project_id, title, detail, start_date, end_date, milestone, status, progress_percent, generated_from_activity_id, is_active")
        .eq("id", scheduleItemId)
        .eq("is_active", true)
        .maybeSingle();
      if (itemError) return Response.json({ error: itemError.message }, { status: 400 });
      if (!liveSource(item)) return Response.json({ error: "Schedule item not found." }, { status: 404 });

      const { data: project, error: projectError } = await access.admin
        .from("projects")
        .select("id, name, status, deleted_at")
        .eq("id", item.project_id)
        .is("deleted_at", null)
        .eq("status", "active")
        .maybeSingle();
      if (projectError) return Response.json({ error: projectError.message }, { status: 400 });
      if (!liveSource(project) || project.status !== "active") return Response.json({ error: "Only an active project can be allocated from the workload calendar." }, { status: 409 });

      const startDate = dateOnly(body.startDate) || dateOnly(item.start_date) || dateOnly(item.end_date);
      const dueDate = dateOnly(body.dueDate) || dateOnly(item.end_date) || startDate;
      if (!startDate || !dueDate) return Response.json({ error: "Give the scheduled work a valid start and due date." }, { status: 400 });
      const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 500) : item.title;
      const detail = typeof body.detail === "string" ? body.detail.trim().slice(0, 5000) || null : item.detail;
      // Reuse the fast edit endpoint for linked activities: scalar reassignment
      // retains its existing replacement policy and per-recipient history diff.
      const edit = { staffUserId, title, detail, startDate, dueDate };
      for (const key of ["budgetHours", "budgetHoursTbc", "budget_hours", "budget_hours_tbc", "allocatedHours", "allocatedHoursTbc", "allocated_hours", "allocated_hours_tbc", "milestone", "taskCategory"]) {
        if (Object.hasOwn(body, key)) edit[key] = body[key];
      }
      let activityId = item.generated_from_activity_id;
      if (activityId) {
        // A stale planner response must not turn a retired/missing generated
        // source into a newly materialised activity. Refresh instead.
        const { data: existing, error: existingError } = await access.admin.from("project_activities")
          .select("id, project_id, is_active, status, updated_at").eq("id", activityId).eq("project_id", project.id).maybeSingle();
        if (existingError) return Response.json({ error: existingError.message }, { status: 400 });
        if (!liveSource(existing) || existing.project_id !== project.id) return Response.json({ error: "The source activity is no longer available. Refresh the workload calendar." }, { status: 409 });
      } else {
        const { data: linked, error: linkedError } = await access.admin.from("project_activities")
          .select("id, project_id, schedule_item_id, is_active, status, updated_at").eq("schedule_item_id", item.id).eq("project_id", project.id);
        if (linkedError) return Response.json({ error: linkedError.message }, { status: 400 });
        if (linked?.length) {
          if (linked.length !== 1 || !liveSource(linked[0])) return Response.json({ error: "This schedule has existing or retired source activities. Refresh and edit the source activity instead." }, { status: 409 });
          activityId = linked[0].id;
        }
      }
      if (!activityId) {
        if (!STANDARD_WORK_CATEGORIES.includes(body.taskCategory)) return Response.json({ error: "Choose a standard work category in the calendar editor before assigning this schedule item." }, { status: 400 });
        // Validate membership before materialising a new row, not after it.
        let allocation = await access.admin.from("project_allocations").select("staff_user_id").eq("project_id", project.id).eq("staff_user_id", staffUserId).neq("active", false).limit(1);
        if (allocation.error && /active/i.test(String(allocation.error.message || ""))) allocation = await access.admin.from("project_allocations").select("staff_user_id").eq("project_id", project.id).eq("staff_user_id", staffUserId).limit(1);
        if (allocation.error) return Response.json({ error: allocation.error.message }, { status: 400 });
        if (!allocation.data?.length) return Response.json({ error: "Activity assignees must be active staff allocated to this project." }, { status: 400 });
        const budget = resolveHoursInput(body);
        if (budget.error) return Response.json({ error: budget.error }, { status: 400 });
        const allocationHours = resolveHoursInput(body, { allocatedHours: budget.value, allocatedHoursTbc: budget.tbc }, "allocated");
        if (allocationHours.error) return Response.json({ error: allocationHours.error }, { status: 400 });
        if (!budget.tbc && !allocationHours.tbc && allocationHours.value > budget.value) return Response.json({ error: "Total allocated staff hours cannot exceed this activity's budget hours." }, { status: 400 });
        const now = new Date().toISOString();
        const { data: activity, error: activityError } = await access.admin.from("project_activities")
          .insert({ project_id: project.id, created_by: access.user.id, staff_user_id: null, title, detail, task_category: body.taskCategory, budget_hours: budget.value, budget_hours_tbc: budget.tbc, start_date: startDate, due_date: dueDate, milestone: body.milestone === true || item.milestone === true, status: item.status || "not_commenced", progress_percent: number(item.progress_percent), schedule_item_id: item.id, acceptance_status: "accepted", sort_order: 0, is_active: true, updated_at: now })
          .select("id").single();
        if (activityError) return Response.json({ error: activityError.message }, { status: 400 });
        activityId = activity.id;
        const { error: scheduleError } = await access.admin.from("project_schedule_items")
          .update({ generated_from_activity_id: activityId, updated_at: now }).eq("id", item.id);
        if (scheduleError) return Response.json({ error: scheduleError.message }, { status: 400 });
      }
      const response = await patchWorkActivity(new Request(request.url, { method: "PATCH", headers: request.headers, body: JSON.stringify(edit) }), { params: { projectId: project.id, activityId } });
      if (!response.ok) return response;
      const result = await response.json();
      return Response.json({ ...result, event_warning: result.notify_warning || null });
    }
    const userId = String(body?.userId || "");
    const weeklyCapacityHours = Number(body?.weeklyCapacityHours);
    const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 2000) : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) return Response.json({ error: "Choose a valid staff member." }, { status: 400 });
    if (!Number.isFinite(weeklyCapacityHours) || weeklyCapacityHours < 0 || weeklyCapacityHours > 168) return Response.json({ error: "Weekly capacity must be between 0 and 168 hours." }, { status: 400 });
    const directory = await listDirectoryUsers(access.admin, { activeOnly: true });
    if (!directory.some((person) => person.id === userId)) return Response.json({ error: "Choose an available staff member from the Staff List." }, { status: 400 });
    const now = new Date().toISOString();
    const { data, error } = await access.admin.from("staff_capacity_profiles").upsert({ user_id: userId, weekly_capacity_hours: weeklyCapacityHours, notes: notes || null, updated_by: access.user.id, updated_at: now }, { onConflict: "user_id" }).select("user_id, weekly_capacity_hours, notes, updated_at").single();
    if (error) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ profile: data });
  } catch (error) {
    return serverError(error);
  }
}
