import { requireSession, serverError } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";
import { WHS_FORM_LABELS, WHS_FORM_TYPES } from "../../../../lib/whsMonitoringStatus.mjs";
import { INCIDENT_COLUMNS } from "../../incident-reports/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DRAFT_COLUMNS = "id, document_type, title, project_name, site_location, work_activity, team_and_roles, emergency_arrangements, consultation_notes, review_date, status, created_by, reviewed_by, reviewed_at, created_at, updated_at";
const RISK_COLUMNS = "id, draft_id, row_number, row_type, description, people_at_risk, existing_controls, proposed_controls, residual_risk, created_at, updated_at";

// Only one record already accessible to administrators is read at a time.
// No staff-scoped fallback, writes, signed URLs or user-directory reads.
export async function GET(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Administrators only." }, { status: 403 });
    const denied = await requirePortalResource(access, "admin.whs_monitoring");
    if (denied) return denied;
    const url = new URL(request.url);
    const kind = url.searchParams.get("kind");
    const id = url.searchParams.get("id") || "";
    if (!UUID.test(id) || !["first_aid", "incident", "draft", "form"].includes(kind)) return Response.json({ error: "Invalid record request." }, { status: 400 });
    if (kind === "form") {
      const { data, error } = await access.admin.from("whs_forms")
        .select("id, form_type, title, site, form_date, details, status, notifiable_flag, review_note, reviewed_by, reviewed_at, created_at, updated_at")
        .eq("id", id).maybeSingle();
      if (error) return Response.json({ error: "The saved form could not be loaded." }, { status: 500 });
      if (!data || !WHS_FORM_TYPES.includes(data.form_type)) return Response.json({ error: "The saved form is unavailable. Refresh the monitor." }, { status: 404 });
      return Response.json({ record: { id, form_type: data.form_type, title: data.title || WHS_FORM_LABELS[data.form_type], details: data } }, { headers: { "Cache-Control": "private, no-store" } });
    }
    let table, columns, type, title;
    if (kind === "first_aid") {
      // Include historical columns and the stored signature, which the usual
      // summary endpoint deliberately excludes; the table's RLS already allows
      // administrators to read the whole check. Never return idempotency keys.
      table = "first_aid_kit_checks"; columns = "*"; type = "first_aid_check"; title = "First Aid Kit Check";
    } else if (kind === "incident") {
      table = "incident_reports"; columns = INCIDENT_COLUMNS; type = "incident_report"; title = "Incident Report";
    } else {
      table = "whs_drafts"; columns = DRAFT_COLUMNS; type = "whs_draft"; title = "Controlled WHS draft — awaiting review";
    }
    let query = access.admin.from(table).select(columns).eq("id", id);
    // These two sources are only listed as awaiting review, not completed forms.
    if (kind !== "first_aid") query = query.eq("status", "ready_for_review");
    const { data, error } = await query.maybeSingle();
    if (error) return Response.json({ error: "The saved record could not be loaded." }, { status: 500 });
    if (!data) return Response.json({ error: "The record is unavailable or no longer awaiting review. Refresh the monitor." }, { status: 404 });
    const { idempotency_key: ignored, ...safe } = data;
    if (kind === "draft") {
      const rows = await access.admin.from("whs_draft_risk_rows").select(RISK_COLUMNS).eq("draft_id", id).order("row_type", { ascending: true }).order("row_number", { ascending: true });
      if (rows.error) return Response.json({ error: "The draft's risk rows could not be loaded; nothing was printed." }, { status: 500 });
      safe.risk_rows = rows.data || [];
    }
    return Response.json({ record: { id, form_type: type, title: safe.title || title, details: safe } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return serverError(error); }
}
