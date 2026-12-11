export async function recordAudit(admin, {
  actorId,
  action,
  entityType,
  entityId = null,
  projectId = null,
  resourceKey = null,
  beforeData = null,
  afterData = null,
  reason = null,
}) {
  try {
    const { error } = await admin.from("admin_audit_log").insert({
      actor_id: actorId || null,
      action,
      entity_type: entityType,
      entity_id: entityId || null,
      project_id: projectId || null,
      resource_key: resourceKey || null,
      before_data: beforeData,
      after_data: afterData,
      reason: reason || null,
    });
    if (!error) return { ok: true, recorded: true };
  } catch { /* The governed action may already be saved. */ }
  console.warn("AUDIT_WRITE_FAILED");
  return { ok: false, recorded: false, code: "AUDIT_WRITE_FAILED", warning: "The action was saved, but its audit record could not be saved. Ask an administrator to review the missing audit evidence; do not repeat the saved action." };
}

export function auditFeedback(outcome) {
  return outcome?.ok === false ? { audit: { recorded: false, code: outcome.code }, warning: outcome.warning, warning_code: outcome.code } : { audit: { recorded: outcome?.recorded === true } };
}

export function compactAuditRecord(record, keys = []) {
  if (!record || typeof record !== "object") return null;
  return Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, record[key]]));
}
