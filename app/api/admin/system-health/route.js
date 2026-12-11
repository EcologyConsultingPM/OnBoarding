import { backupCoverageStatus, EXPECTED_SERVICES, projectServiceHealth } from "../../../../lib/monitoring.mjs";
import { requireSession } from "../../../../lib/serverAuth";
import { requirePortalResource } from "../../../../lib/portalVisibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function coverageStatus(run, now = Date.now()) {
  return backupCoverageStatus(run, now);
}
const reply = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });

export async function GET(request) {
  const access = await requireSession(request);
  if (access.error) return access.error;
  if (!access.isAdmin) return reply({ error: "Administrator access is required.", code: "HEALTH_FORBIDDEN" }, 403);
  try {
    const denied = await requirePortalResource(access, "admin.portal_management");
    if (denied) return denied;
    const [backupsResult, serviceResults] = await Promise.all([
      access.admin.from("backup_runs").select("run_id, status, workflow_name, started_at, finished_at, archive_bytes, archive_sha256, coverage, retention_days, error_summary").order("started_at", { ascending: false }).limit(12),
      Promise.all(EXPECTED_SERVICES.map(async (service) => {
        const columns = "id, service_key, status, summary, details, checked_at";
        const [latest, success] = await Promise.all([
          access.admin.from("system_health_runs").select(columns).eq("service_key", service.key).order("checked_at", { ascending: false }).order("created_at", { ascending: false }).limit(1).maybeSingle(),
          access.admin.from("system_health_runs").select(columns).eq("service_key", service.key).eq("status", "healthy").order("checked_at", { ascending: false }).order("created_at", { ascending: false }).limit(1).maybeSingle(),
        ]);
        if (latest.error || success.error) throw new Error("HEALTH_QUERY_FAILED");
        return projectServiceHealth(service, latest.data, success.data);
      })),
    ]);
    if (backupsResult.error) throw new Error("HEALTH_QUERY_FAILED");
    const backups = backupsResult.data || [];
    const healthRuns = serviceResults.map((service) => service.latest_run).filter(Boolean);
    const latestBackup = backups[0] || null;
    return reply({
      latest_backup: latestBackup,
      backup_coverage: coverageStatus(latestBackup),
      internal_registers_backup_scope: {
        configured: true,
        method: "Existing daily full-schema and full-data database dump",
        tables: ["internal_register_staff", "internal_training_records"],
        note: "Configuration is not proof of a successful retained archive; check the current backup run and coverage above.",
      },
      project_qa_backup_scope: {
        method: "Existing daily full-schema and full-data database dump",
        tables: ["project_qa_workspaces", "project_qa_audit", "project_qa_notifications", "project_qa_overdue_delivery"],
        note: "The retained archive covers QA database records once the reviewed migration is applied. Controlled external evidence links do not back up SharePoint file contents.",
      },
      backups,
      health_runs: healthRuns,
      services: serviceResults,
      recent_issues: serviceResults.filter((service) => service.state !== "healthy"),
      generated_at: new Date().toISOString(),
    });
  } catch {
    return reply({ error: "System health could not be loaded. Please try again.", code: "HEALTH_QUERY_FAILED" }, 500);
  }
}
