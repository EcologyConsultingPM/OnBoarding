const HOUR = 3600000;
export const COVERAGE_KEYS = ["database_roles", "database_schema", "database_data", "storage_objects"];
const timestamp = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return NaN;
  return Date.parse(value);
};

export function backupMetadataErrors(run, now = Date.now()) {
  const errors = [];
  const started = timestamp(run?.started_at);
  const finished = timestamp(run?.finished_at);
  if (!Number.isFinite(started) || !Number.isFinite(finished) || started > finished || finished > now) errors.push("ordered_nonfuture_timestamps");
  if (!Number.isSafeInteger(run?.archive_bytes) || run.archive_bytes <= 0) errors.push("positive_archive_bytes");
  if (typeof run?.archive_sha256 !== "string" || !/^[a-f\d]{64}$/i.test(run.archive_sha256)) errors.push("archive_sha256");
  if (!COVERAGE_KEYS.every((key) => typeof run?.coverage?.[key] === "boolean")) errors.push("explicit_boolean_coverage");
  if (!Number.isInteger(run?.retention_days) || run.retention_days < 1 || run.retention_days > 30) errors.push("explicit_retention_days");
  return errors;
}

export function backupCoverageStatus(run, now = Date.now()) {
  const metadataErrors = backupMetadataErrors(run, now);
  const completed = timestamp(run?.finished_at);
  const started = timestamp(run?.started_at);
  const validRetention = Number.isInteger(run?.retention_days) && run.retention_days >= 1 && run.retention_days <= 30;
  const expiry = validRetention && Number.isFinite(started) ? started + run.retention_days * 24 * HOUR : NaN;
  const succeeded = run?.status === "succeeded";
  const expired = succeeded && Number.isFinite(expiry) && now >= expiry;
  const fresh = succeeded && metadataErrors.length === 0 && now - completed <= 30 * HOUR && now < expiry;
  return {
    database: fresh && ["database_roles", "database_schema", "database_data"].every((key) => run.coverage[key] === true),
    storage: fresh && run.coverage.storage_objects === true,
    fresh, stale: (succeeded && !fresh) || (run?.status === "running" && Number.isFinite(started) && now - started > 30 * HOUR),
    expired, metadata_verified: succeeded && metadataErrors.length === 0,
    metadata_errors: succeeded ? metadataErrors : [],
    note: succeeded && metadataErrors.length ? "Reported success has incomplete or invalid archive metadata; coverage is unverified." : "Metadata is not proof of a retained artifact or successful restoration.",
    expires_at: Number.isFinite(expiry) ? new Date(expiry).toISOString() : null,
  };
}

const tables = ["projects", "portal_events", "regulatory_sources", "regulatory_source_health_alerts", "bionet_watchlists", "learning_assignments", "commercial_margin_snapshots", "psychosocial_support_cases", "admin_audit_log", "project_tracker_templates", "backup_runs", "internal_register_staff", "internal_training_records"];
export const EXPECTED_SERVICES = [
  ...tables.map((table) => ({ key: `database:${table}`, hour: 18, minute: 20, days: null })),
  { key: "supabase-storage", hour: 18, minute: 20, days: null },
  { key: "project-qa-reminders", hour: 18, minute: 20, days: null },
  { key: "job:regulatory-watch", hour: 18, minute: 0, days: [1, 2, 3, 4, 5] },
  { key: "job:bionet-watch", hour: 18, minute: 10, days: [1, 2, 3, 4, 5] },
  { key: "job:legis-brief", hour: 22, minute: 0, days: [0] },
];

// Six-hour reporting grace follows the existing UTC schedules; no schedule is changed.
export function serviceRequiredSince(service, now = Date.now()) {
  const cutoff = now - 6 * HOUR;
  for (let offset = 0; offset < 10; offset++) {
    const day = new Date(cutoff);
    day.setUTCDate(day.getUTCDate() - offset);
    day.setUTCHours(service.hour, service.minute, 0, 0);
    if (day.getTime() <= cutoff && (!service.days || service.days.includes(day.getUTCDay()))) return day.getTime();
  }
  return cutoff - 7 * 24 * HOUR;
}

export function projectServiceHealth(service, latest, lastSuccess, now = Date.now()) {
  const checked = Date.parse(latest?.checked_at || "");
  const details = latest?.details || {};
  let state = "never_run";
  if (latest) {
    if (!Number.isFinite(checked) || checked > now) state = "unverified";
    else if (details.phase === "running") state = now - checked <= 10 * 60000 ? "running" : "stale";
    else if (details.delivery_pending || /DELIVERY|BRIDGE/.test(details.error_code || "")) state = "delivery_failed";
    else if (latest.status === "failed") state = "failed";
    else if (checked < serviceRequiredSince(service, now)) state = "stale";
    else state = latest.status === "healthy" ? "healthy" : "degraded";
  }
  return { service_key: service.key, state, status: state === "healthy" ? "healthy" : ["failed", "delivery_failed"].includes(state) ? "failed" : "degraded", summary: latest?.summary || "No scheduled run has reported yet.", checked_at: latest?.checked_at || null, details, latest_run: latest || null, latest_success: lastSuccess || null };
}

export function monitoringError(code) { const error = new Error(code); error.code = code; return error; }
export function safeMonitoringCode(error, fallback = "MONITORING_OPERATION_FAILED") {
  return /^[A-Z][A-Z_]{3,80}$/.test(error?.code || "") ? error.code : fallback;
}
export async function monitoringRpc(admin, name, args, code) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw monitoringError(["42883", "PGRST202", "42P01", "PGRST205"].includes(error.code) ? "MONITORING_SCHEMA_REQUIRED" : code);
  return data;
}
export async function approvedMonitoringRecipients(admin) {
  const [{ data, error }, { data: emails, error: directoryError }] = await Promise.all([
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }), admin.from("admin_emails").select("email").limit(1000),
  ]);
  if (error || directoryError) throw monitoringError("MONITORING_RECIPIENT_QUERY_FAILED");
  // Fail closed if the first page is full rather than silently omitting recipients.
  if ((data?.users || []).length >= 1000 || (emails || []).length >= 1000) throw monitoringError("MONITORING_RECIPIENT_DIRECTORY_LIMIT");
  const approved = new Set((emails || []).map((row) => String(row.email || "").trim().toLowerCase()));
  return (data?.users || []).filter((user) => approved.has(String(user.email || "").trim().toLowerCase()));
}
export async function deliverMonitoringEvents(admin, recipients, event) {
  if (!recipients.length) return { delivered: 0 };
  const data = await monitoringRpc(admin, "monitoring_deliver_events", { p_events: recipients.map((user) => ({ ...event, recipient_id: user.id })) }, "MONITORING_EVENT_DELIVERY_FAILED");
  return { delivered: Number(data) || 0 };
}
export async function recordMonitoringJob(admin, key, { phase, ok = false, ...details }, checkedAt = new Date().toISOString()) {
  try {
    const { error } = await admin.from("system_health_runs").insert({ service_key: `job:${key}`, status: phase === "running" ? "degraded" : ok ? "healthy" : "failed", summary: phase === "running" ? "Scheduled job started; completion is not yet verified." : ok ? "Scheduled job completed." : "Scheduled job has an operational failure or pending delivery.", checked_at: checkedAt, details: { phase, ...details } });
    return error ? { ok: false, code: "JOB_MONITORING_WRITE_FAILED" } : { ok: true };
  } catch { return { ok: false, code: "JOB_MONITORING_WRITE_FAILED" }; }
}
