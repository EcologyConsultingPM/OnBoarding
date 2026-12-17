"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Clock, ClipboardCheck, FileText, X, CheckCircle2, AlertCircle, RefreshCw } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import { whsFormDisplayTitle } from "../lib/formSchemas";
import { signalWhsRecordsChanged, WHS_RECORDS_CHANGED, WHS_FORM_LABELS } from "../lib/whsMonitoringStatus.mjs";
import PreMobilisationBiologicalRecord from "./PreMobilisationBiologicalRecord";
import GeneralEcologicalSwmsRecord from "./GeneralEcologicalSwmsRecord";
import CompletedWhsPrintButton from "./CompletedWhsPrintButton";
import styles from "./WhsAuditFixes.module.css";

const TYPE_LABEL = { ...WHS_FORM_LABELS, first_aid_check: "First Aid Kit Checks — signed records" };

// Default compliance checks offered when auditing a submission.
const DEFAULT_CHECKS = [
  "Form completed in full",
  "Hazards & controls adequate",
  "Submitted within required timeframe",
  "Correct classification (incident/near miss)",
  "Corrective actions identified where needed",
];

/* ---------------------------------------------------------------
   Submitted-form viewer for the audit modal. `details` is an
   arbitrary jsonb blob whose shape differs per form_type (some
   forms are flat key/value, others — like the Daily Risk Assessment
   — nest checklist rows and dynamic tables), so this renders
   generically off the runtime shape of each value rather than
   assuming a specific form's schema.
----------------------------------------------------------------- */
function humanizeKey(key) {
  return String(key)
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}
function isSignatureValue(value) {
  return typeof value === "string" && value.startsWith("data:image");
}
function isBlank(value) {
  if (value == null || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function DetailValue({ value }) {
  if (isBlank(value)) return <span className="wcd-detail-empty">—</span>;
  if (isSignatureValue(value)) return <img src={value} alt="Signature" className="wcd-detail-sig" />;
  if (typeof value === "boolean") return <span>{value ? "Yes" : "No"}</span>;

  if (Array.isArray(value)) {
    const first = value[0];
    // Checklist rows (e.g. hazard walk-through, toolbox talk lines): { check, answer, comment }
    if (first && typeof first === "object" && "check" in first) {
      const answered = value.filter((row) => row.answer || row.comment);
      if (!answered.length) return <span className="wcd-detail-empty">Nothing ticked</span>;
      return (
        <div className="wcd-detail-checklist">
          {answered.map((row, i) => (
            <div key={i} className={`wcd-detail-check-row ${row.answer || ""}`}>
              <span className="wcd-detail-check-text">{row.ref ? `${row.ref} — ` : ""}{row.check}</span>
              <span className={`wcd-detail-check-badge ${row.answer || ""}`}>{row.answer ? row.answer.toUpperCase() : "—"}</span>
              {row.comment ? <span className="wcd-detail-check-comment">{row.comment}</span> : null}
            </div>
          ))}
        </div>
      );
    }
    // Dynamic table rows (crew sign-on, task steps, residual risk, etc.)
    if (first && typeof first === "object") {
      const cols = Object.keys(first);
      const rows = value.filter((row) => Object.values(row).some((v) => !isBlank(v)));
      if (!rows.length) return <span className="wcd-detail-empty">—</span>;
      return (
        <div className="wcd-detail-tbl-wrap">
          <table className="wcd-detail-tbl">
            <thead><tr>{cols.map((c) => <th key={c}>{humanizeKey(c)}</th>)}</tr></thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {cols.map((c) => (
                    <td key={c}>
                      {isSignatureValue(row[c])
                        ? <img src={row[c]} alt="Signature" className="wcd-detail-sig-sm" />
                        : (isBlank(row[c]) ? "—" : String(row[c]))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    // Array of plain values
    return <span>{value.join(", ")}</span>;
  }

  if (typeof value === "object") {
    // Boolean-map objects (e.g. PPE selections): show only what's checked
    const checked = Object.entries(value).filter(([, v]) => v);
    if (!checked.length) return <span className="wcd-detail-empty">None selected</span>;
    return <span>{checked.map(([k]) => humanizeKey(k)).join(", ")}</span>;
  }

  return <span>{String(value)}</span>;
}

function SubmittedFormViewer({ details }) {
  const [open, setOpen] = useState(false);
  if (!details || typeof details !== "object") {
    return <p className="wcd-detail-empty">No submitted details recorded for this entry.</p>;
  }
  const entries = Object.entries(details).filter(([, value]) => !isBlank(value));
  return (
    <div className="wcd-detail-section">
      <button type="button" className="wcd-detail-toggle" onClick={() => setOpen((o) => !o)}>
        <FileText size={14} /> {open ? "Hide" : "View"} submitted form ({entries.length} field{entries.length === 1 ? "" : "s"} recorded)
      </button>
      {open ? (
        entries.length ? (
          <div className="wcd-detail-grid">
            {entries.map(([key, value]) => (
              <div key={key} className="wcd-detail-row">
                <span className="wcd-detail-label">{humanizeKey(key)}</span>
                <div className="wcd-detail-value"><DetailValue value={value} /></div>
              </div>
            ))}
          </div>
        ) : (
          <p className="wcd-detail-empty">No details were recorded on this submission.</p>
        )
      ) : null}
    </div>
  );
}

export default function WhsComplianceDashboard() {
  const { session } = useAuth();
  const [data, setData] = useState(null);
  const [records, setRecords] = useState([]);
  const [error, setError] = useState("");
  const [auditing, setAuditing] = useState(null);
  const [audit, setAudit] = useState({ outcome: "pass", checks: [], findings: "", corrective_action: "", corrective_due: "" });
  const [savingAudit, setSavingAudit] = useState(false);
  const [busyRecordId, setBusyRecordId] = useState("");
  const [preparingAuditId, setPreparingAuditId] = useState("");
  const [loading, setLoading] = useState(false);
  const [viewFilter, setViewFilter] = useState("active");
  const [typeFilter, setTypeFilter] = useState("all");
  const loadingRef = useRef(false);
  const requestSequence = useRef(0);

  const authFetch = useCallback((method, url, body) => fetch(url, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
    cache: "no-store", body: body ? JSON.stringify(body) : undefined,
  }), [session?.access_token]);

  const load = useCallback(async (reset = false) => {
    if (!session?.access_token) return;
    if (reset === true) {
      requestSequence.current += 1;
      loadingRef.current = false;
      setData(null);
      setRecords([]);
    }
    if (loadingRef.current) return;
    const sequence = ++requestSequence.current;
    loadingRef.current = true;
    setLoading(true);
    setError("");
    try {
      const response = await authFetch("GET", "/api/whs-submissions");
      const payload = await response.json();
      if (sequence !== requestSequence.current) return;
      if (!response.ok) throw new Error(payload.error || "Could not load the submitted forms register.");
      setData(payload);
      setRecords([...(payload.forms || []), ...(payload.firstAid || [])]);
    } catch (failure) {
      if (sequence === requestSequence.current) {
        setData(null);
        setRecords([]);
        setAuditing(null);
        setError(failure.message || "Could not load the submitted forms register.");
      }
    } finally {
      if (sequence === requestSequence.current) { loadingRef.current = false; setLoading(false); }
    }
  }, [authFetch, session?.access_token]);

  useEffect(() => {
    if (session?.access_token) load(true);
    return () => { requestSequence.current += 1; loadingRef.current = false; };
  }, [session?.access_token, session?.user?.id, load]);
  useEffect(() => {
    if (!session?.access_token || !window?.addEventListener || typeof document === "undefined" || !document.addEventListener) return;
    const refresh = () => load();
    const refreshVisible = () => { if (document.visibilityState === "visible") load(); };
    window.addEventListener(WHS_RECORDS_CHANGED, refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.removeEventListener(WHS_RECORDS_CHANGED, refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [load, session?.access_token]);

  const refreshAfterChange = useCallback(async () => {
    setAuditing(null);
    await load(true);
    signalWhsRecordsChanged();
  }, [load]);

  const openAudit = async (record) => {
    if (preparingAuditId || record.kind !== "form" || record.currentAudit) return;
    setPreparingAuditId(record.id);
    setError("");
    try {
      const response = await authFetch("GET", `/api/whs-monitor/record?kind=form&id=${encodeURIComponent(record.id)}`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The saved form could not be loaded for review.");
      if (!body.record?.details || body.record.id !== record.id || body.record.form_type !== record.form_type
        || body.record.details.id !== record.id || body.record.details.status === "archived") {
        throw new Error("The saved form changed or is unavailable. Refresh the register before reviewing it.");
      }
      setAuditing({ ...record, details: body.record.details });
      setAudit({ outcome: "pass", checks: DEFAULT_CHECKS.map((label) => ({ label, status: "pass" })), findings: "", corrective_action: "", corrective_due: "" });
    } catch (failure) { setError(failure.message); }
    finally { setPreparingAuditId(""); }
  };
  const setCheck = (i, status) => setAudit((current) => ({ ...current, checks: current.checks.map((check, j) => j === i ? { ...check, status } : check) }));

  const submitAudit = async () => {
    if (savingAudit || !auditing) return;
    setSavingAudit(true);
    try {
      const response = await authFetch("POST", "/api/whs-audits", { form_id: auditing.id, ...audit });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await refreshAfterChange();
      if (result.warning) setError(result.warning);
    } catch (failure) { setError(failure.message); }
    finally { setSavingAudit(false); }
  };

  const closeAction = async (auditId) => {
    if (busyRecordId) return;
    setBusyRecordId(auditId);
    try {
      const response = await authFetch("PATCH", "/api/whs-audits", { audit_id: auditId, corrective_status: "closed" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await refreshAfterChange();
      if (result.warning) setError(result.warning);
    } catch (failure) { setError(failure.message); }
    finally { setBusyRecordId(""); }
  };

  const reconcileAudit = async (auditId) => {
    if (busyRecordId) return;
    setBusyRecordId(auditId);
    try {
      const response = await authFetch("PATCH", "/api/whs-audits", { audit_id: auditId, action: "reconcile" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not reconcile the saved audit.");
      await refreshAfterChange();
      if (result.warning) setError(result.warning);
    } catch (failure) { setError(failure.message); }
    finally { setBusyRecordId(""); }
  };

  if (error && !data) return <div className={`wcd ${styles.root} ${styles.darkTheme}`}><p className="wcd-error" role="alert"><AlertCircle size={15} /> {error}</p><button type="button" className={styles.retry} disabled={loading} onClick={() => load()}><RefreshCw size={14} /> Retry register</button></div>;
  if (!data) return <div className={`wcd ${styles.root} ${styles.darkTheme}`}><p className="wcd-loading" role="status">Loading Submitted forms register…</p></div>;

  const summary = data.summary;
  const visible = records.filter((record) => {
    const matchesType = typeFilter === "all" || record.form_type === typeFilter;
    const matchesView = viewFilter === "active" ? record.active
      : viewFilter === "awaiting" ? record.lifecycle === "awaiting_review"
      : viewFilter === "corrective" ? record.lifecycle === "corrective_open" || record.lifecycle === "first_aid_action"
      : record.lifecycle === "completed" || record.lifecycle === "archived";
    return matchesType && matchesView;
  }).sort((a, b) => new Date(b.created_at || b.form_date || 0).getTime() - new Date(a.created_at || a.form_date || 0).getTime());
  const counts = [
    { id: "active", label: "Active records", count: summary.activeForms + data.firstAid.length },
    { id: "awaiting", label: "Awaiting review", count: summary.awaitingReview },
    { id: "corrective", label: "Corrective actions", count: summary.correctiveOpen + summary.firstAidActions },
    { id: "completed", label: "Completed / archived", count: summary.completed + summary.archived },
  ];
  const today = new Date().toLocaleDateString("en-CA");

  return (
    <div className={`wcd ${styles.root} ${styles.darkTheme}`}>
      <style>{WCD_DETAIL_CSS}</style>
      <section className="wcd-panel">
        <header className={styles.registerHero}>
          <span className={styles.registerEyebrow}><FileText size={15} /> Safety &amp; governance · Admin</span>
          <h2><FileText size={17} /> Submitted forms register</h2>
          <p>All saved WHS forms and First Aid checks are in this register. Awaiting review &amp; approval is reviewed here; a completed audit locks the form, closes its corrective actions and removes it from the active view. Archived records are retained in history.</p>
        </header>
        <p className={styles.registerNotice}>Print / Save PDF opens the selected saved record only, without recording an audit. Choose Save as PDF in the print dialog. Treat printed and saved copies as confidential; use A4 landscape for the controlled SWMS page</p>
        {error ? <p className="wcd-error" role="alert"><AlertCircle size={15} /> {error}</p> : null}
        {data.partial ? <p className={styles.notice} role="status">Partial dataset: {data.partialSources.join(", ")}. Active counts cover loaded records only; older records may be omitted.</p> : null}
        {data.missingAuthors ? <p className={styles.notice} role="status">Some historical author names could not be loaded. The saved forms remain available; refresh before contacting the submitter.</p> : null}

        <div className={styles.registerCounts} aria-label="Register summary">
          {counts.map((item) => <button key={item.id} type="button" className={`${styles.registerCount} ${viewFilter === item.id ? styles.registerCountActive : ""}`}
            aria-pressed={viewFilter === item.id} onClick={() => setViewFilter(item.id)}><strong>{item.count}</strong><span>{item.label}</span></button>)}
        </div>
        <p className={styles.registerCountNote}>{summary.savedForms} saved WHS forms · {summary.savedFirstAid} First Aid checks. {summary.correctiveOpen} form corrective action{summary.correctiveOpen === 1 ? "" : "s"} and {summary.firstAidActions} First Aid check{summary.firstAidActions === 1 ? "" : "s"} flagged for action. A clear First Aid check is recorded, not an admin approval.</p>
        {summary.needsReconciliation ? <p className={styles.registerWarning} role="status">{summary.needsReconciliation} record{summary.needsReconciliation === 1 ? "" : "s"} need audit reconciliation. These remain in the active view; no manual review shortcut is accepted.</p> : null}

        <div className={styles.registerToolbar}>
          <label className={styles.registerField}><span>View</span><select aria-label="Register view" value={viewFilter} onChange={(event) => setViewFilter(event.target.value)}>
            <option value="active">Active records</option><option value="awaiting">Awaiting review &amp; approval</option><option value="corrective">Corrective actions</option><option value="completed">Completed &amp; archived</option>
          </select></label>
          <label className={styles.registerField}><span>Form type</span><select aria-label="Filter by form type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
            <option value="all">All forms</option>{Object.entries(TYPE_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <span className={styles.registerShown} aria-live="polite">{visible.length} of {records.length} loaded records shown</span>
          <button type="button" className={styles.registerRefresh} disabled={loading} onClick={() => load()}><RefreshCw size={14} /> {loading ? "Refreshing…" : "Refresh register"}</button>
        </div>

        <div className="wcd-register" aria-busy={loading}>
          {visible.length ? visible.map((record) => {
            const currentAudit = record.currentAudit;
            const hasActions = record.lifecycle === "corrective_open" || record.lifecycle === "first_aid_action";
            const needsReconcile = record.lifecycle === "projection_required";
            const overdue = hasActions && currentAudit?.corrective_due && String(currentAudit.corrective_due).slice(0, 10) < today;
            const recordUrl = `/api/whs-monitor/record?kind=${record.recordKind}&id=${encodeURIComponent(record.id)}`;
            const statusClass = hasActions ? "open" : record.lifecycle === "archived" ? "archived" : ["completed", "first_aid_recorded"].includes(record.lifecycle) ? "reviewed" : "submitted";
            return (
              <article key={`${record.kind}:${record.id}`} className={`wcd-reg-row ${styles.registerRow} ${hasActions ? styles.registerRowAction : ""}`}>
                <div className="wcd-reg-main">
                  <div className="wcd-reg-title">{record.kind === "form" ? whsFormDisplayTitle(record.form_type, record.title) : record.title}{record.notifiable_flag ? <span className="wcd-notif">Notifiable?</span> : null}</div>
                  <div className="wcd-reg-meta">{TYPE_LABEL[record.form_type] || record.form_type} · {record.author}{record.site ? ` · ${record.site}` : ""} · {record.form_date ? String(record.form_date) : new Date(record.created_at).toLocaleDateString("en-AU")}</div>
                  {currentAudit ? <div className="wcd-reg-meta"><strong>Audit recorded:</strong> {currentAudit.outcome === "fail" ? "Failed" : currentAudit.outcome === "pass_with_actions" ? "Passed with corrective actions" : "Passed"} · {currentAudit.audited_at ? new Date(currentAudit.audited_at).toLocaleDateString("en-AU") : "Date not recorded"}</div> : null}
                  {currentAudit?.corrective_action ? <div className={styles.registerActionNote}><strong>Corrective action:</strong> {currentAudit.corrective_action}{currentAudit.corrective_status === "open" && currentAudit.corrective_due ? <span> · Due {String(currentAudit.corrective_due).slice(0, 10).split("-").reverse().join("/")}{overdue ? " · OVERDUE" : ""}</span> : null}</div> : null}
                  {record.kind === "first_aid" ? <div className="wcd-reg-meta">Saved check only. A clear check does not imply review or approval.{record.next_check_due ? ` Next check due ${record.next_check_due}.` : ""}</div> : null}
                  {record.lifecycle === "audit_required" && !currentAudit ? <div className={styles.registerWarning}>The form status is not backed by a saved audit. Reconcile the form status; do not mark it reviewed manually.</div> : null}
                  {record.lifecycle === "audit_required" && currentAudit ? <div className={styles.registerWarning}>The saved audit has an unsupported outcome. Retain the audit history and investigate before treating this record as complete.</div> : null}
                  {needsReconcile ? <div className={styles.registerWarning}>The saved audit is recorded, but the form history needs reconciliation. Do not record another audit decision.</div> : null}
                </div>
                <div className={styles.registerActions}>
                  <span className={`wcd-reg-status ${statusClass}`} title={record.kind === "form" ? "Form status and lifecycle are verified against saved audit evidence." : "First Aid checks are recorded; no admin review is implied."}>{record.lifecycleLabel}</span>
                  <CompletedWhsPrintButton token={session?.access_token} recordUrl={recordUrl} />
                  {record.kind === "form" ? <>
                    <button type="button" className="wcd-audit-btn" disabled={Boolean(currentAudit) || Boolean(preparingAuditId)} title={currentAudit ? "A saved audit already exists. Complete or reconcile it in history; do not record another decision." : "Open the exact saved form for an audit"} onClick={() => openAudit(record)}><ClipboardCheck size={13} /> {preparingAuditId === record.id ? "Opening…" : currentAudit ? "Audited" : "Review / Audit"}</button>
                    {needsReconcile ? <button type="button" className="wcd-audit-btn" disabled={Boolean(busyRecordId)} title="Synchronise form history from the saved audit without another decision or notification." onClick={() => reconcileAudit(currentAudit.id)}>{busyRecordId === currentAudit.id ? "Reconciling…" : "Reconcile saved audit"}</button> : null}
                    {currentAudit?.corrective_status === "open" ? <button type="button" className="wcd-close-btn" disabled={Boolean(busyRecordId)} title="Close only the recorded corrective action. The saved audit decision is retained." onClick={() => closeAction(currentAudit.id)}><Clock size={12} /> {busyRecordId === currentAudit.id ? "Closing…" : "Close corrective action"}</button> : null}
                  </> : null}
                </div>
              </article>
            );
          }) : <p className="wcd-empty" role="status">{viewFilter === "active" ? "No active records in this view. Awaiting review & approval records will appear here. Completed and archived records are retained under Completed & archived." : "No saved records match these filters."}</p>}
        </div>
      </section>

      {auditing ? (
        <div className="wcd-modal-bg" onClick={() => { if (!savingAudit) setAuditing(null); }}>
          <div className="wcd-modal" role="dialog" aria-modal="true" aria-labelledby="whs-audit-title" onClick={(event) => event.stopPropagation()}>
            <div className="wcd-modal-head"><div><div className="wcd-modal-eyebrow">Compliance audit</div><h2 id="whs-audit-title">{whsFormDisplayTitle(auditing.form_type, auditing.title)}</h2></div><button type="button" aria-label="Close audit without saving" disabled={savingAudit} onClick={() => setAuditing(null)}><X size={18} /></button></div>
            <SubmittedFormViewer details={auditing.details} />
            {auditing.form_type === "pre_mobilisation" ? <PreMobilisationBiologicalRecord details={auditing.details} /> : null}
            {auditing.form_type === "ecological_field_swms" ? <GeneralEcologicalSwmsRecord details={auditing.details} /> : null}
            <label className="wcd-f"><span>Audit outcome</span><select disabled={savingAudit} value={audit.outcome} onChange={(event) => setAudit({ ...audit, outcome: event.target.value })}><option value="pass">Pass</option><option value="pass_with_actions">Pass with corrective actions</option><option value="fail">Fail</option></select></label>
            <div className="wcd-checks"><span className="wcd-checks-lbl">Compliance checks</span>{audit.checks.map((check, i) => <div key={check.label} className="wcd-check-row"><span>{check.label}</span><div className="wcd-check-btns">{["pass", "fail", "na"].map((status) => <button type="button" key={status} disabled={savingAudit} aria-pressed={check.status === status} className={`wcd-check-btn ${check.status === status ? "sel " + status : ""}`} onClick={() => setCheck(i, status)}>{status === "na" ? "N/A" : status}</button>)}</div></div>)}</div>
            <label className="wcd-f"><span>Audit reasoning {audit.outcome !== "pass" ? "(required)" : ""}</span><textarea disabled={savingAudit} rows={2} value={audit.findings} onChange={(event) => setAudit({ ...audit, findings: event.target.value })} placeholder={audit.outcome !== "pass" ? "Explain why the submission failed or why the corrective action is required." : "Optional notes supporting the passed audit."} /></label>
            {audit.outcome !== "pass" ? <><p className="wcd-audit-notice">The submitter will receive a staff notification containing this reasoning, the required corrective action and its due date.</p><label className="wcd-f"><span>Corrective action (required)</span><textarea disabled={savingAudit} rows={2} value={audit.corrective_action} onChange={(event) => setAudit({ ...audit, corrective_action: event.target.value })} placeholder="State the practical correction the submitter must complete." /></label><label className="wcd-f"><span>Corrective action due (required)</span><input disabled={savingAudit} type="date" value={audit.corrective_due} onChange={(event) => setAudit({ ...audit, corrective_due: event.target.value })} /></label></> : null}
            <div className="wcd-modal-actions"><button type="button" className="wcd-record" disabled={savingAudit} onClick={submitAudit}><CheckCircle2 size={15} /> {savingAudit ? "Recording audit…" : "Record audit & complete review"}</button><button type="button" className="wcd-cancel" disabled={savingAudit} onClick={() => setAuditing(null)}>Cancel</button></div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* Scoped styles for the submitted-form viewer only — kept local rather than
   added to app/globals.css, which multiple sessions have been editing this
   week; the rest of this component's .wcd-* classes already exist there. */
const WCD_DETAIL_CSS = `
.wcd-detail-section { margin: -4px 0 16px; }
.wcd-detail-toggle { display: inline-flex; align-items: center; gap: 7px; background: #eef6ea; border: 1px solid #b9d5a6; color: #2c6a34; border-radius: 8px; padding: 8px 14px; font-size: 12.5px; font-weight: 700; cursor: pointer; font-family: inherit; margin-bottom: 12px; }
.wcd-detail-toggle:hover { background: #e3edd6; }
.wcd-detail-grid { display: flex; flex-direction: column; gap: 10px; max-height: 360px; overflow-y: auto; border: 1px solid #eef0e9; border-radius: 10px; padding: 12px 14px; background: #fafaf5; margin-bottom: 4px; }
.wcd-detail-row { display: flex; flex-direction: column; gap: 3px; padding-bottom: 9px; border-bottom: 1px solid #f0ece2; }
.wcd-detail-row:last-child { border-bottom: none; padding-bottom: 0; }
.wcd-detail-label { font-family: 'IBM Plex Mono', monospace; font-size: 9.5px; font-weight: 500; letter-spacing: .06em; text-transform: uppercase; color: #5c6b52; }
.wcd-detail-value { font-size: 13px; color: #23301f; line-height: 1.5; }
.wcd-detail-empty { color: #6b7280; font-style: italic; font-size: 12.5px; }
.wcd-detail-sig { max-width: 220px; max-height: 90px; border: 1px solid #e3e6d8; border-radius: 6px; background: #fff; }
.wcd-detail-sig-sm { max-width: 90px; max-height: 40px; border: 1px solid #e3e6d8; border-radius: 4px; background: #fff; }
.wcd-detail-checklist { display: flex; flex-direction: column; gap: 6px; }
.wcd-detail-check-row { display: flex; align-items: flex-start; gap: 9px; font-size: 12.5px; }
.wcd-detail-check-text { flex: 1; color: #3a4740; }
.wcd-detail-check-badge { font-family: 'IBM Plex Mono', monospace; font-size: 11px; font-weight: 700; letter-spacing: .04em; padding: 2px 7px; border-radius: 5px; background: #eef0e9; color: #6b755f; flex-shrink: 0; }
.wcd-detail-check-badge.yes { background: #e5f1dd; color: #2c6a34; }
.wcd-detail-check-badge.no { background: #fbecea; color: #a5342a; }
.wcd-detail-check-badge.na { background: #eef0e9; color: #5c6b52; }
.wcd-detail-check-comment { flex-basis: 100%; font-size: 11.5px; color: #7a877d; font-style: italic; padding-left: 4px; }
.wcd-detail-tbl-wrap { overflow-x: auto; }
.wcd-detail-tbl { width: 100%; border-collapse: collapse; font-size: 11.5px; }
.wcd-detail-tbl th { text-align: left; font-family: 'IBM Plex Mono', monospace; font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: .04em; color: #5c6b52; padding: 5px 7px; border-bottom: 1px solid #e3e6d8; white-space: nowrap; }
.wcd-reg-row { flex-wrap: wrap; }
.wcd-reg-main { min-width: min(100%, 240px); }
.wcd-detail-tbl td { padding: 5px 7px; border-bottom: 1px solid #f0ece2; color: #3a4740; }
`;
