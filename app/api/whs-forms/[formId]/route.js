import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { recordAudit } from "../../../../lib/auditLog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const COLUMNS = "id,form_type,title,site,form_date,status,notifiable_flag,review_note,reviewed_at,created_at,updated_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Administrators only." }, { status: 403 });
    const denied = await requirePortalResource(access, "admin.whs_monitoring");
    if (denied) return denied;
    const id = params.formId;
    if (!UUID.test(id)) return Response.json({ error: "Invalid saved form." }, { status: 400 });
    const body = await request.json().catch(() => null);
    if (!body) return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    if (["reviewed", "actioned"].includes(body.action)) {
      return Response.json({ code: "WHS_AUDIT_REQUIRED", error: "Record the audit through the Submitted forms register. A manual status change does not complete the review." }, { status: 409 });
    }
    if (body.action !== "archived") return Response.json({ error: "Record the audit before changing its outcome. Only an audited, closed record can be archived." }, { status: 400 });
    const { data: form, error } = await access.admin.from("whs_forms").select(COLUMNS).eq("id", id).maybeSingle();
    if (error) return Response.json({ error: "The saved form could not be verified. Retry before archiving." }, { status: 503 });
    if (!form) return Response.json({ error: "Saved WHS form not found." }, { status: 404 });
    if (form.status === "archived") return Response.json({ error: "This record is already archived and locked." }, { status: 409 });
    const latestAudit = await access.admin.from("whs_audits").select("id,outcome,corrective_status")
      .eq("form_id", id).order("audited_at", { ascending: false }).limit(1).maybeSingle();
    if (latestAudit.error) return Response.json({ error: "The saved audit could not be verified. Retry before archiving." }, { status: 503 });
    if (!latestAudit.data) return Response.json({ code: "WHS_AUDIT_REQUIRED", error: "Record the audit before archiving. A form status alone is not audit completion." }, { status: 409 });
    if (latestAudit.data.corrective_status === "open") return Response.json({ error: "Close the recorded corrective action before archiving this form." }, { status: 409 });
    if (form.status !== "reviewed") return Response.json({ error: "Reconcile the saved audit so the form shows Audit complete / locked before archiving." }, { status: 409 });
    let query = access.admin.from("whs_forms").update({ status: "archived" })
      .eq("id", id).eq("status", form.status);
    query = form.updated_at == null ? query.is("updated_at", null) : query.eq("updated_at", form.updated_at);
    const { data: archived, error: updateError } = await query.select(COLUMNS).maybeSingle();
    if (updateError) return Response.json({ error: "The form could not be archived. No audit was changed. Retry after refreshing." }, { status: 409 });
    if (!archived) return Response.json({ error: "This form changed during archiving. Refresh before retrying." }, { status: 409 });
    // Archive is removal from the active monitor, not deletion or a new review.
    // Keep the original audit, reviewed_at and review_note intact.
    const auditTrail = await recordAudit(access.admin, {
      actorId: access.user.id,
      action: "archived",
      entityType: "whs_form",
      entityId: id,
      resourceKey: "admin.whs_monitoring.audit",
      beforeData: { status: form.status, updated_at: form.updated_at },
      afterData: { status: "archived", saved_audit_id: latestAudit.data.id },
      reason: "Archived and locked after the saved audit and any corrective action were completed.",
    });
    return Response.json({ form: { ...archived, locked: true }, auditTrail }, {
      headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
    });
  } catch (error) {
    return serverError(error);
  }
}
