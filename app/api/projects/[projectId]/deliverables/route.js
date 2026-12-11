import { requireSession, serverError } from "../../../../../lib/serverAuth";
import { activityDetail, activityHours, wbsForDeliverable } from "../../../../../lib/ecologicalWbs";
import { STANDARD_WORK_CATEGORIES } from "../../../../../lib/projectWorkCategories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(error, status = 400) {
  return Response.json({ error }, { status });
}
function validId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function assignmentTableUnavailable(error) {
  return ["42P01", "42703", "PGRST204", "PGRST205"].includes(error?.code);
}

// Match the project detail read boundary, not authentication alone. A live
// multi-assignee table makes individual acceptance authoritative; the scalar
// activity assignment remains a fallback only before that table is installed.
async function deliverablesProjectRead(access, projectId, staffWorkspace) {
  let query = access.admin.from("projects").select("id, status").eq("id", projectId).is("deleted_at", null).limit(1);
  if (!access.isAdmin || staffWorkspace) query = query.eq("status", "active");
  const { data: project, error } = await query.maybeSingle();
  if (error) throw error;
  if (!project) return jsonError("Project not found.", 404);
  if (access.isAdmin && !staffWorkspace) return null;

  const { data: allocations, error: allocationError } = await access.admin.from("project_allocations")
    .select("id").eq("project_id", projectId).eq("staff_user_id", access.user.id).neq("active", false).limit(1);
  if (allocationError) throw allocationError;
  if (allocations?.length) return null;

  for (let page = 0; page < 50; page += 1) {
    const { data: assignments, error: assignmentError } = await access.admin.from("project_activity_assignees")
      .select("id, activity_id").eq("staff_user_id", access.user.id).in("acceptance_status", ["accepted", "actioned"])
      .is("removed_at", null).order("id").limit(200).range(page * 200, page * 200 + 199);
    if (assignmentError) {
      if (!assignmentTableUnavailable(assignmentError)) throw assignmentError;
      const { data: activities, error: activityError } = await access.admin.from("project_activities")
        .select("id").eq("project_id", projectId).eq("staff_user_id", access.user.id)
        .eq("is_active", true).in("acceptance_status", ["accepted", "actioned"]).limit(1);
      if (activityError) throw activityError;
      return activities?.length ? null : jsonError("You are not allocated to this project.", 403);
    }
    for (let offset = 0; offset < (assignments || []).length; offset += 100) {
      const { data: activities, error: activityError } = await access.admin.from("project_activities")
        .select("id").eq("project_id", projectId).in("id", assignments.slice(offset, offset + 100).map(row => row.activity_id))
        .eq("is_active", true).limit(1);
      if (activityError) throw activityError;
      if (activities?.length) return null;
    }
    if ((assignments || []).length < 200) return jsonError("You are not allocated to this project.", 403);
  }
  return jsonError("Project access could not be verified within the supported directory size.", 503);
}

export async function GET(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!validId(params.projectId)) return jsonError("A valid project id is required.");
    const authorisation = await deliverablesProjectRead(access, params.projectId, new URL(request.url).searchParams.get("audience") === "staff");
    if (authorisation) return authorisation;

    const { data, error } = await access.admin
      .from("project_deliverables")
      .select("id, project_id, deliverable_type, title, due_date, status, sort_order, created_at")
      .eq("project_id", params.projectId)
      .eq("is_active", true)
      .order("sort_order", { ascending: true });
    if (error) return jsonError(error.message);

    return Response.json({ deliverables: data || [] });
  } catch (error) {
    return serverError(error);
  }
}

export async function POST(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return jsonError("Only administrators can manage deliverables.", 403);
    if (!validId(params.projectId)) return jsonError("A valid project id is required.");

    const body = await request.json();
    const now = new Date().toISOString();

    // Quick Add: create the deliverable AND its full standard activity
    // checklist from a template in one action — this is the actual feature
    // request. Each generated activity is pre-filled with the template's
    // category and title, tagged to the new deliverable, and left
    // unassigned/unscheduled — the PM's remaining job is exactly the four
    // things the spec called out: staff, budget, start date, end date.
    if (body?.templateId) {
      if (!validId(body.templateId)) return jsonError("A valid template id is required.");
      const { data: template, error: templateError } = await access.admin
        .from("deliverable_templates")
        .select("id, code, name, standard_activities")
        .eq("id", body.templateId)
        .maybeSingle();
      if (templateError) return jsonError(templateError.message);
      if (!template) return jsonError("Template not found.", 404);

      // Validate the entire effective WBS before creating the deliverable. In
      // particular, custom/legacy database templates may contain old or blank
      // categories; do not alter old records or create a partial checklist.
      const standardActivities = wbsForDeliverable(
        template.code,
        Array.isArray(template.standard_activities) ? template.standard_activities : [],
      );
      const invalidActivities = standardActivities.map((activity, index) => ({ activity, index }))
        .filter(({ activity }) => !STANDARD_WORK_CATEGORIES.includes(activity?.category));
      if (invalidActivities.length) {
        const positions = invalidActivities.map(({ index }) => index + 1).join(", ");
        return jsonError(`Quick Add cannot create activities: template activity ${invalidActivities.length === 1 ? "row" : "rows"} ${positions} ${invalidActivities.length === 1 ? "has" : "have"} a blank or nonstandard category. Update the template to use standard work categories, then retry.`);
      }

      const title = String(body.title || template.name).trim();
      const requestId = body.resumeDeliverableId || body.requestId;
      if (requestId && !validId(requestId)) return jsonError("A valid Quick Add request/output id is required.");
      let deliverable = null;
      if (requestId) {
        const existing = await access.admin.from("project_deliverables")
          .select("id, project_id, deliverable_type, title, due_date, status, is_active")
          .eq("id", requestId).eq("project_id", params.projectId).maybeSingle();
        if (existing.error) return jsonError(existing.error.message);
        deliverable = existing.data;
        if (deliverable && (deliverable.is_active === false || deliverable.deliverable_type !== template.code || deliverable.title !== title)) return jsonError("This Quick Add identity belongs to a different or retired output. Reload before continuing.", 409);
        if (!deliverable && body.resumeDeliverableId) return jsonError("The saved output to resume was not found in this project.", 404);
      }
      if (!deliverable) {
        const { data, error: deliverableError } = await access.admin
        .from("project_deliverables")
        .insert({
          ...(requestId ? { id: requestId } : {}),
          project_id: params.projectId,
          deliverable_type: template.code,
          title,
          due_date: body.dueDate || null,
          created_by: access.user.id,
          created_at: now,
          updated_at: now,
        })
        .select("id, project_id, deliverable_type, title, due_date, status")
        .single();
        if (deliverableError) return jsonError(deliverableError.code === "23505" ? "This Quick Add request is already being saved. Retry the same request id to resume it." : deliverableError.message, deliverableError.code === "23505" ? 409 : 400);
        deliverable = data;
      } else {
        // A bulk activity insert is atomic. Never replay a complete checklist or
        // guess how a manually edited/partial checklist should be regenerated.
        const existing = await access.admin.from("project_activities")
          .select("id, title, task_category, deliverable_id").eq("project_id", params.projectId).eq("deliverable_id", deliverable.id);
        if (existing.error) return Response.json({ error: existing.error.message, saved: true, partial: true, deliverable, resumeDeliverableId: deliverable.id }, { status: 500 });
        if (existing.data?.length) {
          const complete = existing.data.length === standardActivities.length && standardActivities.every((activity) => existing.data.some((row) => row.title === (activity.title || activity.category || "Activity") && row.task_category === activity.category));
          if (!complete) return Response.json({ error: "This saved output already has an edited or partial checklist. Review its activities rather than replaying Quick Add.", saved: true, deliverable, resumeDeliverableId: deliverable.id }, { status: 409 });
          return Response.json({ deliverable, activities: existing.data, templateUsed: template.name, resumed: true }, { status: 200 });
        }
      }

      // The database template remains the fallback for custom or future service
      // types.  The controlled ecological WBS adds activity detail and default
      // hours for the core deliverables, while still leaving every generated row
      // editable and removable by the project manager.
      const activityRows = standardActivities.map((activity, index) => ({
        project_id: params.projectId,
        deliverable_id: deliverable.id,
        title: activity.title || activity.category || "Activity",
        task_category: activity.category || null,
        detail: activityDetail(activity),
        budget_hours: activityHours(activity),
        status: "not_commenced",
        acceptance_status: "awaiting_response",
        sort_order: index,
        is_active: true,
        created_by: access.user.id,
        created_at: now,
        updated_at: now,
      }));

      let createdActivities = [];
      if (activityRows.length) {
        const { data: inserted, error: activitiesError } = await access.admin
          .from("project_activities")
          .insert(activityRows)
          .select("id, title, task_category, deliverable_id");
        if (activitiesError) return Response.json({ error: `Output saved, but its activities could not be generated. Retry generation for this saved output: ${activitiesError.message}`, saved: true, partial: true, deliverable, resumeDeliverableId: deliverable.id }, { status: 500 });
        createdActivities = inserted || [];
      }

      return Response.json({ deliverable, activities: createdActivities, templateUsed: template.name }, { status: 201 });
    }

    // Plain manual deliverable, no template.
    const title = String(body?.title || "").trim();
    if (!title) return jsonError("A title is required.");
    const { data, error } = await access.admin
      .from("project_deliverables")
      .insert({
        project_id: params.projectId,
        deliverable_type: body?.deliverableType || null,
        title,
        due_date: body?.dueDate || null,
        created_by: access.user.id,
        created_at: now,
        updated_at: now,
      })
      .select("id, project_id, deliverable_type, title, due_date, status")
      .single();
    if (error) return jsonError(error.message);

    return Response.json({ deliverable: data }, { status: 201 });
  } catch (error) {
    return serverError(error);
  }
}
