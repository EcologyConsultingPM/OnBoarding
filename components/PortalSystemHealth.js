"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, DatabaseBackup, HardDrive, RefreshCw, ShieldAlert } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";

function formatDate(value) {
  if (!value) return "Not recorded yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not recorded yet" : date.toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "Manifest pending";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

export default function PortalSystemHealth() {
  const { session } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/system-health", { headers: { Authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`${body?.error || "Could not load system health."}${body?.code ? ` (${body.code})` : ""}`);
      setData(body);
    } catch (requestError) {
      setError(requestError.message || "Could not load system health.");
    } finally {
      setLoading(false);
    }
  }, [session?.access_token]);

  useEffect(() => { load(); }, [load]);

  const latest = data?.latest_backup || null;
  const backups = Array.isArray(data?.backups) ? data.backups : [];
  const issues = Array.isArray(data?.recent_issues) ? data.recent_issues : [];
  const services = Array.isArray(data?.services) ? data.services : [];
  const healthyCount = useMemo(() => services.filter((service) => service.state === "healthy").length, [services]);
  const assuranceComplete = services.length > 0 && healthyCount === services.length && !error;

  return (
    <section className="pm-system" aria-label="Backup and system health">
      <header className="pm-system__hero">
        <div>
          <span className="pm-kicker">Operational assurance</span>
          <h2><Activity size={20} /> Backup & system health</h2>
          <p>Monitor the private daily database archive, scheduled checks and known system issues. This workspace reports operational evidence; it never exposes backup files, database credentials or restore controls.</p>
        </div>
        <button type="button" className="pm-submit pm-submit--compact" onClick={load} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""} /> Refresh status</button>
      </header>

      {error ? <div className="pm-notice error"><ShieldAlert size={16} /><span>{error}</span></div> : null}
      <div className="pm-system__metrics">
        <Metric icon={DatabaseBackup} label="Latest database archive" value={error ? "Status unavailable" : latest?.status === "succeeded" && data?.backup_coverage?.metadata_verified !== true ? "Metadata unverified" : data?.backup_coverage?.expired ? "Coverage expired" : data?.backup_coverage?.stale ? "Archive is stale" : latest?.status === "succeeded" ? "Reported success" : latest?.status === "running" ? "Running" : latest?.status === "failed" ? "Attention required" : "Not reported"} note={data?.backup_coverage?.metadata_errors?.length ? data.backup_coverage.note : latest ? formatDate(latest.finished_at || latest.started_at) : "No private backup run has been reported"} tone={!error && data?.backup_coverage?.database ? "good" : latest?.status === "failed" || error ? "bad" : "warn"} />
        <Metric icon={HardDrive} label="Database coverage" value={!error && data?.backup_coverage?.database ? "Roles, schema & data" : "Not currently verified"} note={latest ? `${formatBytes(latest.archive_bytes)} · ${latest.retention_days ? `${latest.retention_days}-day retention` : "Retention not reported"}` : "Private encrypted archive"} tone={!error && data?.backup_coverage?.database ? "good" : "warn"} />
        <Metric icon={HardDrive} label="Uploaded file coverage" value={!error && data?.backup_coverage?.storage ? "Independently archived" : "Not currently verified"} note="Storage objects and their verified manifest are included in the combined archive" tone={!error && data?.backup_coverage?.storage ? "good" : "warn"} />
        <Metric icon={assuranceComplete ? CheckCircle2 : AlertTriangle} label="Known system issues" value={loading ? "Checking…" : error ? "Status unavailable" : issues.length ? `${issues.length} need attention` : assuranceComplete ? "None currently detected" : "Evidence not verified"} note={`${healthyCount} of ${services.length || "expected"} services have current successful evidence`} tone={loading ? "warn" : assuranceComplete ? "good" : "warn"} />
      </div>

      <div className="pm-system__grid">
        <section className="pm-system__card">
          <div className="pm-system__head"><div><span className="pm-kicker">Archive log</span><h3>Recent private backup runs</h3></div><DatabaseBackup size={18} /></div>
          {loading ? <p className="pm-muted">Loading backup records…</p> : backups.length === 0 ? <p className="pm-muted">No backup run has been reported yet. Once the private daily workflow is configured, its successful and failed status will be shown here.</p> : <div className="pm-system__list">{backups.map((run) => <div className="pm-system__row" key={run.id || run.run_id}><span className={`pm-system__dot ${run.status}`} /><span><strong>{run.status === "succeeded" ? "Database archive completed" : run.status === "failed" ? "Database archive failed" : "Database archive running"}</strong><small>{formatDate(run.finished_at || run.started_at)} · {formatBytes(run.archive_bytes)}</small>{run.error_summary ? <em>{run.error_summary}</em> : null}</span></div>)}</div>}
        </section>
        <section className="pm-system__card">
          <div className="pm-system__head"><div><span className="pm-kicker">System log</span><h3>Latest evidence per expected service</h3></div><Activity size={18} /></div>
          {loading ? <p className="pm-muted">Loading health records…</p> : services.length === 0 ? <p className="pm-muted">No scheduled health check has reported yet. Current service coverage is not verified.</p> : <div className="pm-system__list">{services.map((service) => <div className="pm-system__row" key={service.service_key}><span className={`pm-system__dot ${service.state === "healthy" ? "succeeded" : service.status}`} /><span><strong>{service.service_key} · {service.state.replaceAll("_", " ")}</strong><small>{service.summary} · {formatDate(service.checked_at)}</small>{service.latest_success ? <small>Latest successful evidence: {formatDate(service.latest_success.checked_at)}</small> : null}{service.details?.error_code ? <em>Error code: {service.details.error_code}</em> : null}</span></div>)}</div>}
        </section>
      </div>
      <p className="pm-system__footnote">The existing daily workflow is configured to archive database roles, schemas and data, including Internal Registers, plus uploaded Storage files. Archives are encrypted and retained for one day within the configured size limit. Coverage requires complete valid manifest metadata within retention and freshness limits; it is not proof of retained artifact existence or restoration. Missing, incomplete, expired, failed or stale evidence remains unverified. Service freshness follows existing schedules with a six-hour reporting grace; started jobs require completion evidence.</p>
    </section>
  );
}

function Metric({ icon: Icon, label, value, note, tone }) {
  return <article className={`pm-system__metric ${tone || ""}`}><span className="pm-system__metric-icon"><Icon size={18} /></span><span><small>{label}</small><strong>{value}</strong><em>{note}</em></span></article>;
}
