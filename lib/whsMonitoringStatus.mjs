export const WHS_FORM_TYPES = Object.freeze([
  "daily_risk_assessment", "office_risk_assessment", "injury_incident", "near_miss",
  "site_erp", "journey_plan", "pre_mobilisation", "toolbox_talk", "hazard_report",
  "job_safety_analysis", "first_aid_kit", "ecological_field_swms",
]);

export const WHS_FORM_LABELS = Object.freeze({
  daily_risk_assessment: "Daily Risk Assessment",
  office_risk_assessment: "Office Risk Assessment",
  injury_incident: "Injury / Incident",
  near_miss: "Near Miss",
  site_erp: "Site ERP",
  journey_plan: "Journey Plan",
  pre_mobilisation: "Pre-Mobilisation",
  toolbox_talk: "Toolbox Talk",
  hazard_report: "Hazard Report",
  job_safety_analysis: "Job Safety Analysis",
  first_aid_kit: "First Aid Kit Check",
  ecological_field_swms: "Ecological Field Survey SWMS",
});

export const WHS_RECORDS_CHANGED = "ecology:whs-records-changed";

// These are the actual saved-form statuses, not the legacy draft/approval flags.
// A reviewed form or closed corrective action is not automatically a compliance
// pass; the separate saved-audit outcome remains the compliance decision.
export function whsStatusGroup(status) {
  if (status === "draft") return "draft";
  if (["approved", "reviewed", "actioned", "archived"].includes(status)) return "reviewed";
  return "in_review";
}

export function countWhsStatusGroups(rows = []) {
  const counts = { draft: 0, in_review: 0, reviewed: 0 };
  for (const row of rows) counts[whsStatusGroup(row?.status)] += 1;
  return counts;
}

export function firstAidHasActions(check) {
  return Boolean((check?.restock_register || []).length)
    || Boolean((check?.selected_kits || []).some((kit) => kit?.outcome === 'Failed — kit removed from service'
      || (check?.inventory_revision === 2 && (kit?.items_need_replacing === true || kit?.items_need_replacing === 'true'))));
}

// A form status is a projection of its saved audit, never a substitute for it.
// Archived records remain retained for history, but leave the active register.
export function whsFormLifecycle(form, currentAudit = null) {
  const supportedAudit = Boolean(currentAudit && ['pass', 'pass_with_actions', 'fail'].includes(currentAudit.outcome));
  if (form?.status === 'archived') {
    return { key: 'archived', active: false, auditComplete: supportedAudit, label: supportedAudit ? 'Archived / locked' : 'Archived — audit evidence required' };
  }
  if (currentAudit) {
    if (!supportedAudit) return { key: 'audit_required', active: true, auditComplete: false, label: 'Saved audit requires investigation' };
    if (currentAudit.corrective_status === 'open') return { key: 'corrective_open', active: true, auditComplete: true, label: 'Corrective action open' };
    if (form?.status !== 'reviewed') return { key: 'projection_required', active: true, auditComplete: true, label: 'Reconcile saved audit' };
    return { key: 'completed', active: false, auditComplete: true, label: 'Audit complete / locked' };
  }
  if (form?.status === 'submitted') return { key: 'awaiting_review', active: true, auditComplete: false, label: 'Awaiting review & approval' };
  return { key: 'audit_required', active: true, auditComplete: false, label: 'Audit required — reconcile status' };
}

export function normaliseWhsForm(form, author = "Unknown") {
  return {
    id: form.id,
    kind: WHS_FORM_LABELS[form.form_type] || "WHS form",
    title: form.title || "Submitted WHS form",
    author,
    created_by: form.created_by,
    updated_at: form.updated_at || form.created_at || null,
    recordKind: "form",
    form_type: form.form_type,
    status: whsStatusGroup(form.status),
  };
}

export function signalWhsRecordsChanged(target = globalThis.window) {
  if (target?.dispatchEvent && target?.Event) target.dispatchEvent(new target.Event(WHS_RECORDS_CHANGED));
}
