import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { auditFeedback, compactAuditRecord, recordAudit } from "../../../../lib/auditLog";
import { sendPortalEmail } from "../../../../lib/transactionalEmail";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COLUMNS = "id, request_type, title, details, status, decision_status, admin_note, return_reason, reviewed_by, reviewed_at, created_by, project_id, assigned_to, priority, due_date, estimated_hours, attachments, locked, archived_at, submission_key, seen_by_staff, created_at, updated_at";
const ADMIN_ACTIONS = new Set(["approve", "decline", "close"]);
const text = (value, maximum = 3000) => {
  const clean = String(value || "").trim();
  return clean ? clean.slice(0, maximum) : null;
};

async function notifyUser(admin, request, recipientId, eventType, severity, title, body, emailRequest) {
  if (!recipientId) return "The decision was saved, but no notification recipient was available.";
  const failures = [];
  try {
    const { error } = await admin.from("portal_events").insert({ recipient_id: recipientId, event_type: eventType, severity, title, body, href: "/staff/service-requests", source_table: "service_requests", source_id: request.id });
    if (error) throw error;
  } catch (error) {
    failures.push("the portal notification could not be created");
    console.error("Service request portal notification failed", error);
  }
  try {
    const { data, error } = await admin.auth.admin.getUserById(recipientId);
    if (error) throw error;
    const email = data?.user?.email;
    const result = email ? await sendPortalEmail({ request: emailRequest, to: email, subject: title, heading: title, body, ctaLabel: "Open Service Requests", ctaPath: "/staff/service-requests" }) : null;
    if (!result?.sent) failures.push("email was not sent");
  } catch (error) {
    failures.push("email could not be sent");
    console.error("Service request email failed", error);
  }
  return failures.length ? `The decision was saved, but ${failures.join(" and ")}. Check the request in the portal.` : null;
}

export async function PATCH(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    const personalScope = new URL(request.url).searchParams.get("scope") === "mine";
    const personalAction = personalScope || !access.isAdmin;
    const denied = await requirePortalResource(access, personalAction ? "staff.service_requests" : "admin.service_requests");
    if (denied) return denied;

    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Provide a request action object." }, { status: 400 });
    const action = String(body.action || "").trim();
    const now = new Date().toISOString();
    const { data: existing, error: loadError } = await access.admin.from("service_requests").select(COLUMNS).eq("id", params.requestId).single();
    if (loadError || !existing) return Response.json({ error: "Request not found." }, { status: 404 });
    if (personalAction && existing.created_by !== access.user.id) return Response.json({ error: "You can only update your own request." }, { status: 403 });
    if (existing.locked) return Response.json({ error: "This request is locked and retained as a closed record." }, { status: 409 });
    if (existing.archived_at) return Response.json({ error: "This request is archived and retained as a historical record." }, { status: 409 });
    if (existing.details?.whs_form_id) return Response.json({ error: "This is a linked WHS review item. Review its source form in the WHS workspace; ordinary request decisions are not permitted." }, { status: 409 });
    if (!Object.hasOwn(body, "loadedUpdatedAt") || body.loadedUpdatedAt !== (existing.updated_at ?? null)) {
      return Response.json({ error: "This request has changed. Refresh it before choosing an action." }, { status: 409 });
    }
    const commit = (values) => {
      let query = access.admin.from("service_requests").update(values).eq("id", existing.id).eq("status", existing.status);
      // Include legacy nullable state rather than weakening the predicate to ID only.
      for (const key of ["locked", "updated_at", "archived_at"]) query = existing[key] == null ? query.is(key, null) : query.eq(key, existing[key]);
      return query.select(COLUMNS).maybeSingle();
    };

    if (personalAction) {
      if (existing.created_by !== access.user.id) return Response.json({ error: "You can only update your own request." }, { status: 403 });
      if (action === "cancel" && existing.status === "submitted") {
        const { data, error } = await commit({ status: "cancelled", updated_at: now });
        if (error) return Response.json({ error: error.message }, { status: 400 });
        if (!data) return Response.json({ error: "This request changed while you were withdrawing it. Refresh to see the saved decision." }, { status: 409 });
        const auditOutcome = await recordAudit(access.admin, { actorId: access.user.id, action: "cancelled", entityType: "service_request", entityId: data.id, projectId: data.project_id, resourceKey: "staff.service_requests", beforeData: compactAuditRecord(existing, ["status"]), afterData: compactAuditRecord(data, ["status"]) });
        return Response.json({ request: data, ...auditFeedback(auditOutcome) });
      }
      return Response.json({ error: "This request cannot be changed at its current status." }, { status: 409 });
    }

    if (!ADMIN_ACTIONS.has(action)) return Response.json({ error: "Choose approve, deny, or close and lock." }, { status: 400 });
    if (["closed", "archived", "cancelled"].includes(existing.status)) return Response.json({ error: "This request is already closed or otherwise final." }, { status: 409 });

    const note = text(body.note ?? body.admin_note, 3000);
    const values = { updated_at: now };
    let event = null;

    if (action === "approve") {
      values.status = "approved";
      values.decision_status = "approved";
      values.admin_note = note;
      values.reviewed_by = access.user.id;
      values.reviewed_at = now;
      event = [existing.created_by, "service_request_approved", "information", `Service request approved: ${existing.title}`, note || "Your request has been approved."];
    }
    if (action === "decline") {
      values.status = "declined";
      values.decision_status = "declined";
      values.admin_note = note;
      values.reviewed_by = access.user.id;
      values.reviewed_at = now;
      event = [existing.created_by, "service_request_declined", "action_required", `Service request denied: ${existing.title}`, note || "Your request has been denied."];
    }
    if (action === "close") {
      values.status = "closed";
      values.locked = true;
      values.admin_note = note || existing.admin_note;
      event = [existing.created_by, "service_request_closed", "information", `Service request closed and locked: ${existing.title}`, note || "Your request has been closed and locked."];
    }
    const { data, error } = await commit(values);
    if (error) return Response.json({ error: error.message }, { status: 400 });
    if (!data) return Response.json({ error: "This request changed while you were reviewing it. Refresh to see the saved decision." }, { status: 409 });

    const auditOutcome = await recordAudit(access.admin, {
      actorId: access.user.id,
      action,
      entityType: "service_request",
      entityId: data.id,
      projectId: data.project_id,
      resourceKey: "admin.service_requests",
      beforeData: compactAuditRecord(existing, ["status", "decision_status", "admin_note", "reviewed_by", "reviewed_at", "locked"]),
      afterData: compactAuditRecord(data, ["status", "decision_status", "admin_note", "reviewed_by", "reviewed_at", "locked"]),
      reason: note,
    });
    const notificationWarning = event ? await notifyUser(access.admin, data, ...event, request) : null;
    return Response.json({ request: data, ...auditFeedback(auditOutcome), ...(notificationWarning ? { notificationWarning } : {}) });
  } catch (error) {
    return serverError(error);
  }
}
