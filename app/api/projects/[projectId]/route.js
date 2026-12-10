import { guardQAArchive, saveQASchedule } from "../../../../lib/qa/operationsServer";
import { guardQAGate } from "../../../../lib/qa/server";
import { requireSession, serverError } from "../../../../lib/serverAuth";
import { monthlyBudgetBaselineForSources, monthlyBudgetInputError, projectOperationsBudgetSync } from "../../../../lib/projectSetupBudgetBasis";
import { validBudgetDate } from "../../../../lib/projectBudgetPeriods";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROJECT_COLUMNS =
  "id, name, client_name, client_contact, sharepoint_link, sharepoint_label, description, scope_of_works, project_lead_user_id, overseeing_senior_ecologist_user_id, start_date, end_date, budget_hours, budget_dollars, default_hourly_rate, status, created_at, updated_at";

function opt(value) {
  const t = typeof value === "string" ? value.trim() : "";
  return t || null;
}
function num(value) {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function budgetSchemaUnavailable(error) {
  return error && ["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code);
}

async function approvedProjectSources(admin, projectId) {
  return admin.from("project_budget_sources")
    .select("id, source_type, approval_status, approved_value, approved_hours, service_period_start, service_period_end")
    .eq("project_id", projectId)
    .eq("approval_status", "approved")
    .in("source_type", ["original", "variation"]);
}

async function allProjectBudgetSources(admin, projectId) {
  return admin.from("project_budget_sources")
    .select("id, source_type, approval_status, approved_value, approved_hours, service_period_start, service_period_end")
    .eq("project_id", projectId);
}

// Preflight all project fields before the monthly RPC commits its transaction.
// Omitted fields are left alone; an explicit blank still clears optional text.
function projectBodyError(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Provide a project details object.";
  for (const key of ["name", "clientName", "clientContact", "sharepointLink", "sharepointLabel", "description", "scopeOfWorks", "projectLeadUserId", "overseeingSeniorEcologistUserId", "startDate", "endDate", "status", "action"]) {
    if (body[key] != null && typeof body[key] !== "string") return `${key} must be text.`;
  }
  for (const key of ["projectLeadUserId", "overseeingSeniorEcologistUserId"]) {
    if (opt(body[key]) && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(opt(body[key]))) return `${key} must be a valid user ID.`;
  }
  if (opt(body.status) && !["planning", "active", "on_hold", "complete", "archived"].includes(opt(body.status))) return "Provide a valid project status.";
  if (body.budgetBasis === "monthly") {
    for (const key of ["startDate", "endDate"]) {
      if (opt(body[key]) && !validBudgetDate(opt(body[key]))) return `${key} must be a valid date.`;
    }
    if (body.defaultHourlyRate != null && body.defaultHourlyRate !== "" && (typeof body.defaultHourlyRate !== "string" && typeof body.defaultHourlyRate !== "number" || num(body.defaultHourlyRate) === null || num(body.defaultHourlyRate) < 0)) return "Default hourly rate must be a finite, non-negative number.";
  }
  return "";
}

// The join table arrives with the multi-assignee migration. Keep the scalar
// staff_user_id route intact while that migration or its PostgREST cache is not
// available, rather than blocking staff access to existing projects.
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

async function projectAccess(access, projectId, staffWorkspace = false) {
  let projectQuery = access.admin
    .from("projects")
    .select("id, created_by, name, status, budget_hours, budget_dollars")
    .eq("id", projectId);
  if (!access.isAdmin || staffWorkspace) {
    projectQuery = projectQuery.eq("status", "active").is("deleted_at", null);
  }
  const { data: project, error } = await projectQuery.maybeSingle();
  if (error || !project) return { response: Response.json({ error: "Project not found." }, { status: 404 }) };
  if (!access.isAdmin || staffWorkspace) {
    const [allocationResult, activityResult, assignmentResult] = await Promise.all([
      access.admin
        .from("project_allocations")
        .select("id")
        .eq("project_id", projectId)
        .eq("staff_user_id", access.user.id)
        .neq("active", false)
        .limit(1),
      access.admin
        .from("project_activities")
        .select("id")
        .eq("project_id", projectId)
        .eq("staff_user_id", access.user.id)
        .eq("is_active", true)
        .in("acceptance_status", ["accepted", "actioned"])
        .limit(1),
      access.admin
        .from("project_activity_assignees")
        .select("activity_id")
        .eq("staff_user_id", access.user.id)
        .neq("acceptance_status", "removed")
        .in("acceptance_status", ["accepted", "actioned"]),
    ]);
    if (allocationResult.error) return { response: Response.json({ error: allocationResult.error.message }, { status: 400 }) };
    let activityRows = activityResult.data || [];
    if (activityResult.error) {
      const migrationPending = activityResult.error?.code === "42703" || /is_active/i.test(String(activityResult.error?.message || ""));
      if (!migrationPending) return { response: Response.json({ error: activityResult.error.message }, { status: 400 }) };
      const fallback = await access.admin.from("project_activities").select("id").eq("project_id", projectId).eq("staff_user_id", access.user.id).limit(1);
      if (fallback.error) return { response: Response.json({ error: fallback.error.message }, { status: 400 }) };
      activityRows = fallback.data || [];
    }
    if (assignmentResult.error && !assignmentTableUnavailable(assignmentResult.error)) return { response: Response.json({ error: assignmentResult.error.message }, { status: 400 }) };
    let assignedActivityRows = [];
    if (!assignmentResult.error && (assignmentResult.data || []).length) {
      const { data, error: assignmentActivityError } = await access.admin.from("project_activities")
        .select("id")
        .eq("project_id", projectId)
        .in("id", (assignmentResult.data || []).map((row) => row.activity_id))
        .eq("is_active", true)
        .limit(1);
      if (assignmentActivityError) return { response: Response.json({ error: assignmentActivityError.message }, { status: 400 }) };
      assignedActivityRows = data || [];
    }
    // If the join table is live, an individual acceptance/action controls
    // visibility. The parent activity acceptance is a legacy fallback only.
    const activityMembership = assignmentResult.error ? activityRows : assignedActivityRows;
    if (!(allocationResult.data || []).length && !activityMembership.length) {
      return { response: Response.json({ error: "You are not allocated to this project." }, { status: 403 }) };
    }
  }
  return { project };
}

// A dependency table that does not exist yet must not block a purge.
function unavailableTable(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  return code === "42P01" || code === "PGRST205" || message.includes("does not exist");
}

export async function GET(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    const staffWorkspace = new URL(request.url).searchParams.get("audience") === "staff";
    const authorisation = await projectAccess(access, params.projectId, staffWorkspace);
    if (authorisation.response) return authorisation.response;

    const projectQuery = access.admin.from("projects").select(PROJECT_COLUMNS).eq("id", params.projectId).single();
    const allocationQuery = access.admin.from("project_allocations").select("id, staff_user_id, role_on_project, allocated_hours, hourly_rate").eq("project_id", params.projectId);
    let scheduleQuery = access.admin
      .from("project_schedule_items")
      .select("id, sort_order, title, detail, start_date, end_date, milestone, progress_percent, status, locked, is_active")
      .eq("project_id", params.projectId)
      .eq("is_active", true)
      .order("sort_order", { ascending: true });
    let [{ data: project }, scheduleResult, { data: allocations }, activitiesResult] = await Promise.all([
      projectQuery,
      scheduleQuery,
      allocationQuery,
      access.admin
        .from("project_activities")
        .select("id, schedule_item_id, staff_user_id, title, status, progress_percent, acceptance_status, is_active")
        .eq("project_id", params.projectId)
        .eq("is_active", true),
    ]);
    if (scheduleResult.error && (scheduleResult.error?.code === "42703" || /is_active|progress_percent/i.test(String(scheduleResult.error?.message || "")))) {
      scheduleResult = await access.admin
        .from("project_schedule_items")
        .select("id, sort_order, title, detail, start_date, end_date, milestone")
        .eq("project_id", params.projectId)
        .order("sort_order", { ascending: true });
    }
    if (scheduleResult.error) return Response.json({ error: scheduleResult.error.message }, { status: 400 });
    // The project query's error was discarded, so a missing or deleted project
    // returned HTTP 200 with project: null rather than a 404 — the caller had
    // no way to distinguish "gone" from "empty".
    if (!project) return Response.json({ error: "Project not found." }, { status: 404 });
    const schedule = scheduleResult.data || [];
    const administratorAudience = access.isAdmin && !staffWorkspace;
    let monthlyBudgetBaseline = null;
    if (administratorAudience) {
      const sources = await approvedProjectSources(access.admin, params.projectId);
      if (sources.error && !budgetSchemaUnavailable(sources.error)) return Response.json({ error: sources.error.message }, { status: 400 });
      if (!sources.error) monthlyBudgetBaseline = monthlyBudgetBaselineForSources(sources.data || []);
    }
    const assignmentResult = await access.admin.from("project_activity_assignees")
      .select("activity_id, staff_user_id, allocated_hours, acceptance_status")
      .in("activity_id", (activitiesResult?.data || []).map((activity) => activity.id))
      .neq("acceptance_status", "removed");
    if (assignmentResult.error && !assignmentTableUnavailable(assignmentResult.error)) return Response.json({ error: assignmentResult.error.message }, { status: 400 });
    const assignmentTableReady = !assignmentResult.error;
    const activityAssignees = assignmentsByActivity(
      (assignmentResult.data || []).filter((row) => row.staff_user_id && row.acceptance_status !== "declined"),
    );

    // Attach staff emails to allocations and linked schedule activities so project
    // team members can see who owns each delivery line without receiving data for
    // any project outside their server-checked project team.
    let allocationsWithEmail = allocations || [];
    const activityRows = activitiesResult?.error ? [] : (activitiesResult?.data || []);
    const staffIds = [...new Set([
      ...allocationsWithEmail.map((row) => row.staff_user_id),
      ...activityRows.map((row) => row.staff_user_id),
      ...(assignmentResult.data || []).map((row) => row.staff_user_id),
    ].filter(Boolean))];
    const { data: users } = staffIds.length ? await access.admin.auth.admin.listUsers() : { data: { users: [] } };
    const emailById = new Map((users?.users || []).map((user) => [user.id, user.email]));
    allocationsWithEmail = allocationsWithEmail.map((allocation) => ({ ...allocation, email: emailById.get(allocation.staff_user_id) || null }));
    const scheduleWithAssignments = (schedule || []).map((item) => {
      const linkedActivities = activityRows.filter((activity) => activity.schedule_item_id === item.id);
      const assignedStaff = linkedActivities.flatMap((activity) => {
        const rows = activityAssignees.get(activity.id) || [];
        const assignees = assignmentTableReady
          ? rows
          : activity.staff_user_id
            ? [{ staff_user_id: activity.staff_user_id, allocated_hours: null, acceptance_status: activity.acceptance_status || "accepted" }]
            : [];
        return assignees.map((assignee) => ({
          id: assignee.staff_user_id,
          email: emailById.get(assignee.staff_user_id) || "Allocated team member",
          activityId: activity.id,
          title: activity.title,
          status: activity.status || "not_commenced",
          progressPercent: Number(activity.progress_percent || 0),
          acceptanceStatus: assignee.acceptance_status || "accepted",
          allocatedHours: assignee.allocated_hours ?? null,
        }));
      });
      const liveStatuses = linkedActivities.map((activity) => activity.status).filter(Boolean);
      const averageProgress = linkedActivities.length ? Math.round(linkedActivities.reduce((sum, activity) => sum + Number(activity.progress_percent || 0), 0) / linkedActivities.length) : Number(item.progress_percent || 0);
      return {
        ...item,
        assigned_staff: assignedStaff,
        // Explicit aggregate aliases let newer consumers avoid inferring a
        // person from the first legacy projection in a schedule activity.
        assignees: assignedStaff,
        staffNames: [...new Set(assignedStaff.map((staff) => staff.email))],
        progress_percent: averageProgress,
        status: liveStatuses.includes("completed") && linkedActivities.every((activity) => activity.status === "completed") ? "completed" : (liveStatuses.find((status) => status !== "not_commenced") || item.status || "not_commenced"),
      };
    });

    return Response.json({ project, schedule: scheduleWithAssignments, allocations: allocationsWithEmail, ...(administratorAudience ? { monthlyBudgetBaseline } : {}) });
  } catch (error) {
    return serverError(error);
  }
}

export async function PATCH(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Only administrators can edit projects." }, { status: 403 });
    const authorisation = await projectAccess(access, params.projectId);
    if (authorisation.response) return authorisation.response;

    const body = await request.json();
    const bodyError = projectBodyError(body);
    if (bodyError) return Response.json({ error: bodyError }, { status: 400 });
    if (["active", "complete", "archived"].includes(body.status)) {
      const blocked = body.status === "archived" ? await guardQAArchive(access, params.projectId) : await guardQAGate(access, params.projectId, body.status === "active" ? "G0" : "GF");
      if (blocked) return blocked;
    }
    const explicitMonthly = body.budgetBasis === "monthly";
    const hasMonthlyInput = Object.hasOwn(body, "monthlyBudgetValue") || Object.hasOwn(body, "monthlyBudgetHours");
    if (hasMonthlyInput && !explicitMonthly || body.budgetBasis != null && !explicitMonthly) {
      return Response.json({ error: "Monthly budget edits require budgetBasis: 'monthly' and both monthly amounts." }, { status: 400 });
    }
    if (explicitMonthly) {
      const inputError = monthlyBudgetInputError(body.monthlyBudgetValue, body.monthlyBudgetHours);
      if (inputError) return Response.json({ error: inputError }, { status: 400 });
    }
    // Legacy/generic saves retain the approved aggregate guard. They must never
    // turn a stale budgetDollars/budgetHours input into a broadcast monthly edit.
    const { data: approvedSources, error: budgetError } = await approvedProjectSources(access.admin, params.projectId);
    const schemaUnavailable = budgetSchemaUnavailable(budgetError);
    if (budgetError && !schemaUnavailable) return Response.json({ error: budgetError.message }, { status: 400 });
    if (explicitMonthly && schemaUnavailable) return Response.json({ error: "Monthly budget editing is awaiting its approved database migration. No project details were saved." }, { status: 409 });
    let monthlyBudgetBaseline = budgetError ? null : monthlyBudgetBaselineForSources(approvedSources || []);
    const monthlyBudgetControlled = !budgetError && (approvedSources || []).some((source) => source.service_period_start && source.service_period_end);
    let budgetDollars = monthlyBudgetControlled
      ? (approvedSources || []).reduce((sum, source) => sum + Math.round(Number(source.approved_value || 0) * 100), 0) / 100
      : num(body.budgetDollars);
    let budgetHours = monthlyBudgetControlled
      ? (approvedSources || []).reduce((sum, source) => sum + Math.round(Number(source.approved_hours || 0) * 100), 0) / 100
      : num(body.budgetHours);
    if (explicitMonthly) {
      if (!monthlyBudgetBaseline?.uniform) return Response.json({ error: "A uniform approved monthly baseline is required. Resolve differing monthly budgets in the administrator per-source budget editor first." }, { status: 409 });
      const { data: baseline, error: rpcError } = await access.admin.rpc("ec_set_monthly_project_budget", {
        p_project_id: params.projectId,
        p_actor_id: access.user.id,
        p_monthly_value: Number(body.monthlyBudgetValue),
        p_monthly_hours: Number(body.monthlyBudgetHours),
      });
      if (rpcError) {
        const migrationPending = ["42883", "PGRST202", "PGRST204", "PGRST205"].includes(rpcError.code) || /schema cache|does not exist/i.test(rpcError.message || "");
        return Response.json({ error: migrationPending ? "Monthly budget editing is awaiting its approved database migration. No project details were saved." : rpcError.message }, { status: migrationPending ? 409 : 400 });
      }
      if (!baseline || monthlyBudgetInputError(baseline.monthlyValue, baseline.monthlyHours) || !Number.isInteger(baseline.monthCount) || baseline.monthCount < 1 || typeof baseline.changed !== "boolean" || [baseline.aggregateValue, baseline.aggregateHours].some((value) => value == null || !Number.isFinite(Number(value)) || Number(value) < 0)) {
        return Response.json({ error: "Monthly budget response could not be verified. Reload the project before retrying; no further project details were saved." }, { status: 502 });
      }
      monthlyBudgetBaseline = { ...baseline, monthlyValue: Number(baseline.monthlyValue), monthlyHours: Number(baseline.monthlyHours), aggregateValue: Number(baseline.aggregateValue), aggregateHours: Number(baseline.aggregateHours), uniform: true };
      budgetDollars = monthlyBudgetBaseline.aggregateValue;
      budgetHours = monthlyBudgetBaseline.aggregateHours;
    }
    let sourceBudgetSync = { sourceId: "", patch: {}, synchronized: false, error: "" };
    if (!explicitMonthly && !monthlyBudgetControlled && !schemaUnavailable && (Object.hasOwn(body, "budgetHours") || Object.hasOwn(body, "budgetDollars"))) {
      const { data: allSources, error: allSourcesError } = await allProjectBudgetSources(access.admin, params.projectId);
      if (allSourcesError && !budgetSchemaUnavailable(allSourcesError)) return Response.json({ error: allSourcesError.message }, { status: 400 });
      if (!allSourcesError) {
        const centsOrNull = (value) => {
          if (value === null || value === undefined || String(value).trim() === "") return null;
          const parsed = num(value);
          return parsed === null ? Number.NaN : Math.round(parsed * 100);
        };
        const masterBudgetChanged = [
          ["budgetHours", "budget_hours"],
          ["budgetDollars", "budget_dollars"],
        ].some(([bodyKey, projectKey]) => Object.hasOwn(body, bodyKey) && centsOrNull(body[bodyKey]) !== centsOrNull(authorisation.project?.[projectKey]));
        const budgetSyncInput = { ...body };
        for (const [bodyKey, projectKey] of [["budgetHours", "budget_hours"], ["budgetDollars", "budget_dollars"]]) {
          const value = body[bodyKey];
          const blank = value === null || value === undefined || String(value).trim() === "";
          if (Object.hasOwn(body, bodyKey) && blank && centsOrNull(value) === centsOrNull(authorisation.project?.[projectKey])) delete budgetSyncInput[bodyKey];
        }
        sourceBudgetSync = projectOperationsBudgetSync({
          approvedSources: approvedSources || [],
          allSources: allSources || [],
          body: budgetSyncInput,
          monthlyBudgetControlled,
          masterBudgetChanged,
        });
        if (sourceBudgetSync.error) return Response.json({ error: sourceBudgetSync.error }, { status: sourceBudgetSync.status || 400 });
      }
    }
    const optionalText = (key) => Object.hasOwn(body, key) ? opt(body[key]) : undefined;
    const projectPatch = Object.fromEntries(Object.entries({
        name: opt(body.name) ?? undefined,
        client_name: optionalText("clientName"),
        client_contact: optionalText("clientContact"),
        sharepoint_link: optionalText("sharepointLink"),
        sharepoint_label: optionalText("sharepointLabel"),
        description: optionalText("description"),
        scope_of_works: optionalText("scopeOfWorks"),
        project_lead_user_id: optionalText("projectLeadUserId"),
        overseeing_senior_ecologist_user_id: optionalText("overseeingSeniorEcologistUserId"),
        start_date: optionalText("startDate"),
        end_date: optionalText("endDate"),
        budget_hours: monthlyBudgetControlled || Object.hasOwn(body, "budgetHours") ? budgetHours : undefined,
        budget_dollars: monthlyBudgetControlled || Object.hasOwn(body, "budgetDollars") ? budgetDollars : undefined,
        default_hourly_rate: Object.hasOwn(body, "defaultHourlyRate") ? num(body.defaultHourlyRate) : undefined,
        status: opt(body.status) || undefined,
        // Restoring from the recycle bin. Explicit action rather than an
        // arbitrary field write, so it can never happen by accident.
        ...(body.action === "restore" ? { deleted_at: null, deleted_by: null } : {}),
      }).filter(([, value]) => value !== undefined));
    // Even a same-value original-source save must recheck its snapshot under
    // lock. Never fall back to separate writes if this RPC is unavailable.
    if (sourceBudgetSync.synchronized) {
      const { data: saved, error: rpcError } = await access.admin.rpc("ec_save_project_original_budget", {
        p_project_id: params.projectId,
        p_actor_id: access.user.id,
        p_source_id: sourceBudgetSync.sourceId,
        p_expected_source: sourceBudgetSync.expectedSource,
        p_patch: projectPatch,
        p_source_patch: sourceBudgetSync.patch,
      });
      if (rpcError) {
        const migrationPending = ["42883", "PGRST202", "PGRST204", "PGRST205"].includes(rpcError.code) || /schema cache|does not exist/i.test(rpcError.message || "");
        const conflict = ["40001", "P0002"].includes(rpcError.code);
        return Response.json({ error: migrationPending ? "Original budget synchronisation is awaiting its approved database migration. No project details were saved." : rpcError.message }, { status: migrationPending || conflict ? 409 : rpcError.code === "42501" ? 403 : 400 });
      }
      if (!saved?.project || saved.project.id !== params.projectId || saved.sourceBudgetSynchronized !== true) {
        return Response.json({ error: "Original budget save response could not be verified. Reload the project before retrying; no separate project details were saved." }, { status: 502 });
      }
      return Response.json({ project: saved.project, monthlyBudgetControlled, monthlyBudgetBaseline, sourceBudgetSynchronized: true });
    }
    const { data, error } = await access.admin
      .from("projects")
      .update(projectPatch)
      .eq("id", params.projectId)
      .select(PROJECT_COLUMNS)
      .single();

    if (error) return Response.json({ error: explicitMonthly ? `Monthly baseline saved, but project details were not saved. Reload before retrying. ${error.message}` : error.message }, { status: 400 });
    return Response.json({ project: data, monthlyBudgetControlled, monthlyBudgetBaseline, sourceBudgetSynchronized: sourceBudgetSync.synchronized });
  } catch (error) {
    return serverError(error);
  }
}

// Replace the whole schedule for a project (admin only), renumbered in order.
// A project can be removed only while it has no delivery, allocation or audit
// records. This preserves timesheet/tracker history and avoids broad cascade
// deletion from a portfolio-management control.
// DELETE — soft delete by default, permanent purge on request.
//
// Previously this refused outright for any project with a delivery record,
// which was correct (a hard delete cascades away activities, tracker history
// and WHS-relevant records) but left no way to remove a project from the list.
// Archiving is a status, not a removal.
//
//   DELETE /api/projects/:id             -> soft delete, always succeeds, restorable
//   DELETE /api/projects/:id?purge=true  -> permanent, only when nothing depends on it
export async function DELETE(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Only administrators can delete projects." }, { status: 403 });
    const authorisation = await projectAccess(access, params.projectId);
    if (authorisation.response) return authorisation.response;

    const purge = new URL(request.url).searchParams.get("purge") === "true";
    const now = new Date().toISOString();

    if (!purge) {
      // Soft delete: hide it everywhere, keep every dependent record intact.
      const { error } = await access.admin
        .from("projects")
        .update({ deleted_at: now, deleted_by: access.user.id, updated_at: now })
        .eq("id", params.projectId);
      if (error) return Response.json({ error: error.message }, { status: 400 });

      // Staff should not keep clickable cards for a project they can no longer
      // open. Dismissed rather than deleted, so the trail survives a restore.
      await access.admin
        .from("portal_events")
        .update({ dismissed_at: now })
        .eq("source_table", "project_tracker_settings")
        .eq("source_id", params.projectId)
        .is("dismissed_at", null);

      // Remove activity-assignment and tracker-entry cards for this project
      // from every active inbox while preserving their underlying audit rows.
      const [{ data: activityRows }, { data: entryRows }] = await Promise.all([
        access.admin.from("project_activities").select("id").eq("project_id", params.projectId),
        access.admin.from("project_tracker_entries").select("id").eq("project_id", params.projectId),
      ]);
      const activityIds = (activityRows || []).map((row) => row.id);
      const entryIds = (entryRows || []).map((row) => row.id);
      if (activityIds.length) {
        await access.admin.from("portal_events").update({ dismissed_at: now })
          .eq("source_table", "project_activities").in("source_id", activityIds).is("dismissed_at", null);
      }
      if (entryIds.length) {
        await access.admin.from("portal_events").update({ dismissed_at: now })
          .eq("source_table", "project_tracker_entries").in("source_id", entryIds).is("dismissed_at", null);
      }
      await access.admin.from("project_tracker_settings")
        .update({ tracker_visible: false, updated_by: access.user.id, updated_at: now })
        .eq("project_id", params.projectId);

      return Response.json({ success: true, deleted: "soft", restorable: true });
    }

    // Permanent deletion. The dependency guard stays exactly as it was: a
    // project carrying delivery or WHS history is never destroyed.
    const checks = await Promise.all([
      access.admin.from("project_allocations").select("id").eq("project_id", params.projectId).limit(1),
      access.admin.from("project_activities").select("id").eq("project_id", params.projectId).limit(1),
      access.admin.from("project_schedule_items").select("id").eq("project_id", params.projectId).limit(1),
      access.admin.from("project_activity_history").select("id").eq("project_id", params.projectId).limit(1),
      access.admin.from("project_tracker_entries").select("id").eq("project_id", params.projectId).limit(1),
    ]);
    const checkError = checks.find((result) => result.error && !unavailableTable(result.error))?.error;
    if (checkError) return Response.json({ error: checkError.message }, { status: 400 });
    if (checks.some((result) => (result.data || []).length > 0)) {
      return Response.json({
        error: "This project has allocations, activities, schedule items or tracker history, so it cannot be permanently deleted. It stays in the recycle bin, where its delivery record is retained.",
        dependencies: true,
      }, { status: 409 });
    }

    // portal_events.source_id is polymorphic, so there is no foreign key to
    // cascade from. Without this, deleting a project leaves staff holding
    // "Project Tracker access available" cards that link to nothing.
    const { error: eventError } = await access.admin
      .from("portal_events")
      .delete()
      .eq("source_table", "project_tracker_settings")
      .eq("source_id", params.projectId);
    if (eventError) return Response.json({ error: eventError.message }, { status: 400 });

    const { error } = await access.admin.from("projects").delete().eq("id", params.projectId);
    if (error) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ success: true, deleted: "permanent" });
  } catch (error) {
    return serverError(error);
  }
}

export async function PUT(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Only administrators can edit the schedule." }, { status: 403 });
    const authorisation = await projectAccess(access, params.projectId);
    if (authorisation.response) return authorisation.response;

    const body = await request.json();
    if (!Array.isArray(body.schedule) || body.schedule.length > 200) {
      return Response.json({ error: "Provide no more than 200 schedule items." }, { status: 400 });
    }
    const incoming = body.schedule
      .filter((row) => row && typeof row.title === "string" && row.title.trim())
      .map((row, index) => ({ ...row, title: row.title.trim(), sortOrder: index + 1 }));
    const qaScheduleResponse = await saveQASchedule(access, params.projectId, incoming);
    if (qaScheduleResponse) return qaScheduleResponse;
    const now = new Date().toISOString();

    const existingResult = await access.admin
      .from("project_schedule_items")
      .select("id, locked, is_active")
      .eq("project_id", params.projectId)
      .eq("is_active", true);
    if (existingResult.error) {
      const migrationNeeded = existingResult.error?.code === "42703" || /is_active|locked/i.test(String(existingResult.error?.message || ""));
      if (migrationNeeded) return Response.json({ error: "The connected Gantt workflow is awaiting its approved database migration." }, { status: 409 });
      return Response.json({ error: existingResult.error.message }, { status: 400 });
    }
    const existingById = new Map((existingResult.data || []).map((row) => [row.id, row]));
    const validId = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
    const incomingIds = new Set(incoming.map((row) => row.id).filter(validId));
    const retiring = [...existingById.keys()].filter((id) => !incomingIds.has(id));

    if (retiring.length) {
      const { data: linkedActivities, error: linkedError } = await access.admin
        .from("project_activities")
        .select("id, title")
        .in("schedule_item_id", retiring)
        .eq("is_active", true)
        .limit(20);
      if (linkedError) return Response.json({ error: linkedError.message }, { status: 400 });
      if ((linkedActivities || []).length) {
        return Response.json({ error: `A Gantt row linked to an active work activity cannot be removed. Retire or re-link the activity first: ${linkedActivities.map((activity) => activity.title).join(", ")}.` }, { status: 409 });
      }
      const { error } = await access.admin
        .from("project_schedule_items")
        .update({ is_active: false, updated_at: now })
        .in("id", retiring);
      if (error) return Response.json({ error: error.message }, { status: 400 });
    }

    const saved = [];
    let linkedActivityUpdates = 0;
    for (const item of incoming) {
      const existing = validId(item.id) ? existingById.get(item.id) : null;
      const row = {
        project_id: params.projectId,
        sort_order: item.sortOrder,
        title: item.title,
        detail: opt(item.detail),
        start_date: opt(item.startDate),
        end_date: opt(item.endDate),
        milestone: !!item.milestone,
        progress_percent: Number.isFinite(Number(item.progressPercent)) ? Math.max(0, Math.min(100, Number(item.progressPercent))) : Number(existing?.progress_percent || 0),
        status: ["not_commenced", "active", "need_info", "paused_other", "qa_review", "completed"].includes(item.status) ? item.status : (existing?.status || "not_commenced"),
        locked: item.locked === true,
        is_active: true,
        updated_at: now,
      };
      let savedItem;
      if (existing) {
        if (existing.locked && item.locked !== false) {
          row.locked = true;
        }
        const { data, error } = await access.admin.from("project_schedule_items").update(row).eq("id", existing.id).select("id, sort_order, title, detail, start_date, end_date, milestone, progress_percent, status, locked, is_active").single();
        if (error) return Response.json({ error: error.message }, { status: 400 });
        savedItem = data;
      } else {
        const { data, error } = await access.admin.from("project_schedule_items").insert(row).select("id, sort_order, title, detail, start_date, end_date, milestone, progress_percent, status, locked, is_active").single();
        if (error) return Response.json({ error: error.message }, { status: 400 });
        savedItem = data;
      }
      saved.push(savedItem);

      // The Schedule stage is the administrative source of truth for a linked
      // delivery line's status, completion percentage and staff-update lock.
      // Keeping these values in sync means Work Activities is for defining
      // assigned work, while Schedule is the single place an administrator
      // records project delivery progress.
      const { data: linkedActivities, error: linkedActivitiesError } = await access.admin
        .from("project_activities")
        .select("id, project_id, staff_user_id, status, progress_percent, start_date, due_date, locked, started_at, completed_at")
        .eq("schedule_item_id", savedItem.id)
        .eq("is_active", true);
      if (linkedActivitiesError) return Response.json({ error: linkedActivitiesError.message }, { status: 400 });
      for (const activity of linkedActivities || []) {
        const activityStatus = savedItem.status;
        const activityProgress = activityStatus === "completed" ? 100 : savedItem.progress_percent;
        // Staff Capacity intentionally renders project_activities rather than
        // the Gantt row, because it needs the assigned staff member and planned
        // hours. Schedule is the admin source of truth, so its new dates must
        // travel with its status/progress update or staff keep seeing the old
        // calendar span after the Schedule stage is saved.
        const activityStartDate = opt(savedItem.start_date) || opt(savedItem.end_date);
        const activityDueDate = opt(savedItem.end_date) || opt(savedItem.start_date);
        const activityUpdate = {
          status: activityStatus,
          progress_percent: activityProgress,
          start_date: activityStartDate,
          due_date: activityDueDate,
          locked: savedItem.locked === true,
          pause_reason: activityStatus === "paused_other" ? "Updated from the project Schedule." : null,
          ...(activityStatus === "active" && !activity.started_at ? { started_at: now } : {}),
          ...(activityStatus === "completed" && !activity.completed_at ? { completed_at: now } : {}),
          updated_at: now,
        };
        const statusOrProgressChanged = activity.status !== activityStatus
          || Number(activity.progress_percent || 0) !== Number(activityProgress || 0);
        const datesChanged = activity.start_date !== activityStartDate
          || activity.due_date !== activityDueDate;
        const changed = statusOrProgressChanged
          || datesChanged
          || Boolean(activity.locked) !== Boolean(savedItem.locked);
        const { error: activityUpdateError } = await access.admin
          .from("project_activities")
          .update(activityUpdate)
          .eq("id", activity.id);
        if (activityUpdateError) return Response.json({ error: activityUpdateError.message }, { status: 400 });
        if ((statusOrProgressChanged || datesChanged) && activity.staff_user_id) {
          const dateNote = datesChanged
            ? ` Dates synchronised to ${activityStartDate || "no start date"} – ${activityDueDate || "no due date"}.`
            : "";
          const { error: historyError } = await access.admin.from("project_activity_history").insert({
            activity_id: activity.id,
            project_id: activity.project_id,
            staff_user_id: activity.staff_user_id,
            previous_status: activity.status,
            new_status: activityStatus,
            note: `Status and completion updated from the project Schedule (${Number(activityProgress || 0)}%).${dateNote}`,
            changed_by: access.user.id,
            changed_at: now,
          });
          if (historyError) return Response.json({ error: `Schedule saved, but linked activity history could not be recorded: ${historyError.message}` }, { status: 500 });
        }
        if (changed) linkedActivityUpdates += 1;
      }
    }

    return Response.json({ success: true, count: saved.length, schedule: saved, linkedActivityUpdates });
  } catch (error) {
    return serverError(error);
  }
}
