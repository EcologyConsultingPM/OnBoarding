import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorised(request) {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && request.headers.get("authorization") === `Bearer ${secret}`;
}

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("System health check server configuration is incomplete.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function databaseCheck(admin, table) {
  const started = Date.now();
  const { error } = await admin.from(table).select(table === "backup_runs" ? "run_id" : "id", { head: true, count: "exact" }).limit(1);
  if (error) throw new Error("HEALTH_TABLE_QUERY_FAILED");
  return { table, latency_ms: Date.now() - started };
}

// Existing daily Vercel Cron: dependency health and bounded private QA reminders.
// No external messages, technical sign-offs or business-record edits are made.
export async function GET(request) {
  if (!authorised(request)) return Response.json({ error: "Unauthorised scheduler." }, { status: 401 });
  const checkedAt = new Date().toISOString();
  const admin = adminClient();
  const checks = [];
  try {
    const tables = ["projects", "portal_events", "regulatory_sources", "regulatory_source_health_alerts", "bionet_watchlists", "learning_assignments", "commercial_margin_snapshots", "psychosocial_support_cases", "admin_audit_log", "project_tracker_templates", "backup_runs", "internal_register_staff", "internal_training_records"];
    for (const table of tables) {
      try {
        const details = await databaseCheck(admin, table);
        checks.push({ service_key: `database:${table}`, status: "healthy", summary: `${table} is reachable.`, details });
      } catch (error) {
        checks.push({ service_key: `database:${table}`, status: "failed", summary: `${table} could not be queried.`, details: { error_code: "HEALTH_TABLE_QUERY_FAILED" } });
      }
    }
    try {
      const { error } = await admin.storage.listBuckets();
      if (error) throw new Error(error.message);
      checks.push({ service_key: "supabase-storage", status: "healthy", summary: "Supabase Storage API is reachable.", details: { archive_coverage: "not independently archived" } });
    } catch (error) {
      checks.push({ service_key: "supabase-storage", status: "failed", summary: "Supabase Storage API could not be queried.", details: { error: String(error.message || error).slice(0, 500), archive_coverage: "not independently archived" } });
    }
    try {
      const { data, error } = await admin.rpc("project_qa_notify_overdue", { p_now: checkedAt });
      if (error) {
        const pending = ["42883", "PGRST202", "42P01", "PGRST205"].includes(error.code);
        checks.push({ service_key: "project-qa-reminders", status: pending ? "not_configured" : "failed", summary: pending ? "QA reminders await the reviewed database migration." : "QA reminders could not be delivered.", details: { error_code: pending ? "QA_SCHEMA_REQUIRED" : "QA_REMINDER_DELIVERY_FAILED" } });
      } else {
        checks.push({ service_key: "project-qa-reminders", status: "healthy", summary: "Private QA overdue reminder delivery completed.", details: { delivered: Number(data) || 0 } });
      }
    } catch {
      checks.push({ service_key: "project-qa-reminders", status: "failed", summary: "QA reminders could not be delivered.", details: { error_code: "QA_REMINDER_DELIVERY_FAILED" } });
    }
    const records = checks.map((check) => ({ ...check, checked_at: checkedAt }));
    const { error } = await admin.from("system_health_runs").insert(records);
    if (error) throw new Error(error.message);
    const failed = checks.filter((check) => check.status === "failed");
    return Response.json({ ok: failed.length === 0, checked_at: checkedAt, checks });
  } catch (error) {
    return Response.json({ error: error.message || "System health check failed.", checked_at: checkedAt }, { status: 500 });
  }
}
