import { requireSession, serverError } from "../../../lib/serverAuth";
import { requirePortalResource } from "../../../lib/portalVisibility";
import { firstAidHasActions, whsFormLifecycle, WHS_FORM_TYPES } from "../../../lib/whsMonitoringStatus.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const FORM_COLUMNS = "id,form_type,title,site,form_date,status,notifiable_flag,review_note,reviewed_at,created_by,created_at,updated_at";
const AUDIT_COLUMNS = "id,form_id,outcome,findings,corrective_action,corrective_due,corrective_status,audited_at,created_at";
const FIRST_AID_COLUMNS = "id,checked_by,checked_by_name,check_date,next_check_due,selected_kits,restock_register,inventory_revision,created_at";

async function loadAll(admin, table, columns, count = false) {
  const rows = [];
  let total = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const start = page * PAGE_SIZE;
    let query = admin.from(table).select(columns, count ? { count: "exact" } : undefined)
      .order(table === "whs_audits" ? "audited_at" : "created_at", { ascending: false });
    if (table === "whs_audits") query = query.order("id", { ascending: false });
    query = query.range(start, start + PAGE_SIZE - 1);
    const { data, error, count: exactCount } = await query;
    if (error) throw new Error("WHS_REGISTER_READ_FAILED");
    if (exactCount != null) total = exactCount;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE || (total != null && rows.length >= total)) break;
  }
  return { rows, total, partial: total != null ? total > rows.length : rows.length >= MAX_PAGES * PAGE_SIZE };
}

async function loadDirectory(admin) {
  const directory = new Map();
  let partial = false;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return { directory, partial: true };
    for (const user of data?.users || []) directory.set(user.id, user.email || "Unknown");
    if ((data?.users || []).length < 200) break;
    if (page === MAX_PAGES) partial = true;
  }
  return { directory, partial };
}

export async function GET(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    if (!access.isAdmin) return Response.json({ error: "Administrators only." }, { status: 403 });
    const denied = await requirePortalResource(access, "admin.whs_monitoring");
    if (denied) return denied;
    // Bound the source reads, including audit history. List only metadata:
    // confidential form details and signatures load from the exact saved-record
    // reader only when the selected audit is opened.
    const [formSource, auditSource, firstAidSource, users] = await Promise.all([
      loadAll(access.admin, "whs_forms", FORM_COLUMNS, true),
      loadAll(access.admin, "whs_audits", AUDIT_COLUMNS, true),
      loadAll(access.admin, "first_aid_kit_checks", FIRST_AID_COLUMNS, true),
      loadDirectory(access.admin),
    ]);
    const auditByForm = new Map();
    for (const audit of auditSource.rows) {
      if (!auditByForm.has(audit.form_id)) auditByForm.set(audit.form_id, audit);
    }
    const forms = formSource.rows.filter((form) => WHS_FORM_TYPES.includes(form.form_type)).map((form) => {
      const currentAudit = auditByForm.get(form.id) || null;
      const lifecycle = whsFormLifecycle(form, currentAudit);
      return {
        id: form.id,
        kind: "form",
        recordKind: "form",
        form_type: form.form_type,
        title: form.title || "Submitted WHS form",
        author: users.directory.get(form.created_by) || "Unknown",
        site: form.site || null,
        form_date: form.form_date,
        created_at: form.created_at,
        updated_at: form.updated_at,
        status: form.status,
        notifiable_flag: form.notifiable_flag === true,
        review_note: form.review_note || null,
        reviewed_at: form.reviewed_at || null,
        lifecycle: lifecycle.key,
        lifecycleLabel: lifecycle.label,
        active: lifecycle.active,
        auditComplete: lifecycle.auditComplete,
        currentAudit: currentAudit ? {
          id: currentAudit.id,
          outcome: currentAudit.outcome,
          findings: currentAudit.findings || "",
          corrective_action: currentAudit.corrective_action || "",
          corrective_due: currentAudit.corrective_due,
          corrective_status: currentAudit.corrective_status,
          audited_at: currentAudit.audited_at || currentAudit.created_at,
        } : null,
      };
    });
    const firstAid = firstAidSource.rows.map((check) => ({
      id: check.id,
      kind: "first_aid",
      recordKind: "first_aid",
      form_type: "first_aid_check",
      title: "First Aid Kit Check",
      author: check.checked_by_name || users.directory.get(check.checked_by) || "Unknown",
      site: (check.selected_kits || []).map((kit) => `Kit ${kit.kit_number || kit.kit}`).join(" · ") || null,
      form_date: check.check_date,
      next_check_due: check.next_check_due,
      created_at: check.created_at,
      updated_at: check.created_at,
      status: "recorded",
      lifecycle: firstAidHasActions(check) ? "first_aid_action" : "first_aid_recorded",
      lifecycleLabel: firstAidHasActions(check) ? "Action required — restock / replace" : "Recorded — no action flagged",
      active: true,
      auditComplete: false,
      currentAudit: null,
    }));
    const partialSources = [
      ...(formSource.partial ? ["Submitted forms"] : []),
      ...(auditSource.partial ? ["WHS audits"] : []),
      ...(firstAidSource.partial ? ["First Aid checks"] : []),
    ];
    const count = (key) => forms.filter((form) => form.lifecycle === key).length;
    const summary = {
      savedForms: formSource.total ?? forms.length,
      activeForms: forms.filter((form) => form.active).length,
      awaitingReview: count("awaiting_review"),
      correctiveOpen: count("corrective_open"),
      completed: count("completed"),
      archived: count("archived"),
      needsReconciliation: count("projection_required") + count("audit_required"),
      savedFirstAid: firstAidSource.total ?? firstAid.length,
      firstAidActions: firstAid.filter((check) => check.lifecycle === "first_aid_action").length,
    };
    return Response.json({ forms, firstAid, summary, partial: partialSources.length > 0, partialSources,
      missingAuthors: users.partial, recordLimit: PAGE_SIZE }, {
      headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
    });
  } catch (error) {
    if (String(error?.message || "") === "WHS_REGISTER_READ_FAILED") return Response.json({ error: "Could not load the saved WHS register. Please retry." }, { status: 503 });
    return serverError(error);
  }
}
