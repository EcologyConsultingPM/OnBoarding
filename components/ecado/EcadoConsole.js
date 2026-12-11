"use client";

import { useCallback, useMemo, useState } from "react";
import { useAuth } from "../../lib/AuthProvider";

const COMMANDS = [
  { kind: "daily", label: "What requires attention today?", hint: "Current facts and daily priorities" },
  { kind: "weekly", label: "Weekly executive brief", hint: "Portfolio, deadlines, budgets and spend" },
  { kind: "program", label: "Review all active projects", hint: "Current program and project position" },
  { kind: "project", label: "Review a project", hint: "Exact current project ID or full name" },
  { kind: "capacity", label: "Review staff capacity", hint: "Project workload, leave and training" },
  { kind: "compliance", label: "Review compliance status", hint: "WHS, corrective actions and certifications" },
];
const LABEL = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };

function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => part.startsWith("**") && part.endsWith("**")
    ? <strong key={index}>{part.slice(2, -2)}</strong> : part.startsWith("`") && part.endsWith("`")
      ? <code key={index}>{part.slice(1, -1)}</code> : <span key={index}>{part}</span>);
}

export function Markdown({ source }) {
  const lines = String(source || "").split("\n");
  const blocks = [];
  const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    if (line.startsWith("|") && /^\|[\s:|-]+\|$/.test(lines[index + 1]?.trim() || "")) {
      const headings = cells(line);
      const records = [];
      index += 2;
      while (index < lines.length && lines[index].startsWith("|")) records.push(cells(lines[index++]));
      index -= 1;
      blocks.push(<div className="ec-table-wrap" tabIndex={0} aria-label="Briefing table, scroll horizontally if needed" key={`table-${index}`}><table><thead><tr>{headings.map((heading, column) => <th key={column} scope="col">{inline(heading)}</th>)}</tr></thead><tbody>{records.map((record, row) => <tr key={row}>{record.map((cell, column) => <td key={column}>{inline(cell)}</td>)}</tr>)}</tbody></table></div>);
    } else if (line.startsWith("### ")) blocks.push(<h3 key={index}>{line.slice(4)}</h3>);
    else if (line.startsWith("## ")) blocks.push(<h2 key={index}>{line.slice(3)}</h2>);
    else if (line.startsWith("# ")) blocks.push(<h1 key={index}>{line.slice(2)}</h1>);
    else if (line === "---") blocks.push(<hr key={index} />);
    else blocks.push(<p key={index} className={line.startsWith("- ") || /^\d+\./.test(line) ? "ec-indent" : undefined}>{inline(line)}</p>);
  }
  return <>{blocks}</>;
}

export default function EcadoConsole({ initialEscalations }) {
  const { session } = useAuth();
  const [escalations, setEscalations] = useState(initialEscalations || []);
  const [brief, setBrief] = useState(null);
  const [loading, setLoading] = useState(null);
  const [error, setError] = useState(null);
  const [registerWarning, setRegisterWarning] = useState(null);
  const [closureWarning, setClosureWarning] = useState(null);
  const [projectRef, setProjectRef] = useState("");
  const [openEvidence, setOpenEvidence] = useState("");
  const [closing, setClosing] = useState(null);
  const [closingBusy, setClosingBusy] = useState(false);
  const [reason, setReason] = useState("");
  const headers = useCallback(() => ({ "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` }), [session?.access_token]);

  const run = useCallback(async (kind, refreshOnly = false) => {
    if (kind === "project" && !projectRef.trim()) { setError("Enter an exact current project ID or full name first."); return; }
    setLoading(refreshOnly ? "refresh" : kind);
    setError(null);
    try {
      const response = await fetch("/api/ecado/brief", {
        method: "POST", headers: headers(),
        // Explicit click only: deterministic refresh; no email or background job.
        body: JSON.stringify({ kind, projectRef: projectRef.trim() || undefined, narrate: refreshOnly ? false : undefined }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Brief generation failed.");
      setBrief(data);
      try {
        const registerResponse = await fetch("/api/ecado/escalations/close", { headers: headers(), cache: "no-store" });
        const register = await registerResponse.json();
        if (!registerResponse.ok || !Array.isArray(register.escalations)) throw new Error("Register read failed");
        setEscalations(register.escalations);
        setRegisterWarning(null);
      } catch { setRegisterWarning("The escalation register could not be refreshed. The list below is the last successfully read list, not a current assurance."); }
    } catch (failure) { setError(failure.message || "Brief generation failed."); }
    finally { setLoading(null); }
  }, [projectRef, headers]);

  const submitClosure = useCallback(async () => {
    if (!closing || closingBusy) return;
    if (reason.trim().length < 10) { setError("A closure reason of at least 10 characters is required. Record why, not just that."); return; }
    setClosingBusy(true);
    try {
      const response = await fetch("/api/ecado/escalations/close", { method: "POST", headers: headers(), body: JSON.stringify({ id: closing.id, reason: reason.trim() }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Closure failed.");
      setEscalations((previous) => previous.filter((row) => row.id !== closing.id));
      setClosureWarning(data.warning ? `Escalation closed. ${data.warning}` : null);
      setClosing(null); setReason(""); setError(null);
    } catch (failure) { setError(failure.message || "Closure failed."); }
    finally { setClosingBusy(false); }
  }, [closing, closingBusy, reason, headers]);
  const openCritical = useMemo(() => escalations.filter((row) => row.rating === "critical").length, [escalations]);

  return (
    <div className="ec-console">
      <style>{`
        .ec-console { display:flex; flex-direction:column; gap:26px; font-family:"Ecado Quicksand","Quicksand",sans-serif; font-size:14px; line-height:1.6; color:#23382b; }
        .ec-console *, .ec-console *::before, .ec-console *::after { box-sizing:border-box; }
        .ec-section-title { margin:0 0 12px; font-size:18px; font-weight:700; color:#173920; }
        .ec-refresh { border:1px solid #cdd8c6; border-radius:8px; background:#f7f9f3; padding:16px; display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:16px; }
        .ec-refresh strong, .ec-command strong { display:block; color:#173920; font-size:15px; font-weight:700; }
        .ec-refresh span, .ec-command span { display:block; margin-top:4px; font-size:14px; color:#4c5d52; }
        .ec-console button, .ec-console input, .ec-console textarea { font:inherit; }
        .ec-console button { cursor:pointer; }
        .ec-console button:disabled { cursor:not-allowed; opacity:.7; }
        .ec-console button:focus-visible, .ec-console input:focus-visible, .ec-console textarea:focus-visible, .ec-table-wrap:focus-visible { outline:2px solid #1f5a34; outline-offset:3px; }
        .ec-refresh button, .ec-btn-primary { flex-shrink:0; border:0; border-radius:6px; padding:10px 15px; background:#1f5a34; color:#fffdf8; font-weight:700; }
        .ec-refresh button:hover, .ec-btn-primary:hover { background:#173920; }
        .ec-commands { display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:10px; }
        .ec-command { border:1px solid #cdd8c6; background:#fffdf8; border-radius:8px; padding:16px; text-align:left; }
        .ec-command:hover { border-color:#1f5a34; background:#f7f9f3; }
        .ec-project-label { display:block; margin-top:18px; font-size:14px; font-weight:700; color:#173920; }
        .ec-project-input, .ec-modal textarea { width:100%; border:1px solid #8a9d8e; border-radius:6px; padding:10px 12px; background:#fffdf8; color:#23382b; margin-top:6px; }
        .ec-project-input::placeholder, .ec-modal textarea::placeholder { color:#526456; opacity:1; }
        .ec-error, .ec-warning { border:1px solid #d0aaa2; background:#fbecea; border-radius:8px; padding:12px 16px; color:#8c3028; font-size:14px; }
        .ec-warning p { margin:6px 0; }
        .ec-source-summary { border:1px solid #cdd8c6; border-radius:8px; background:#fffdf8; overflow:hidden; margin-bottom:16px; }
        .ec-source-summary-head { padding:12px 16px; display:flex; flex-wrap:wrap; justify-content:space-between; gap:12px; border-bottom:1px solid #cdd8c6; color:#4c5d52; }
        .ec-source-summary-head strong { color:#173920; }
        .ec-source-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); }
        .ec-source { padding:12px 16px; border-right:1px solid #e3e6d8; border-bottom:1px solid #e3e6d8; overflow-wrap:anywhere; }
        .ec-source strong { display:block; color:#173920; text-transform:capitalize; }
        .ec-source code { display:block; margin-top:4px; font-size:14px; color:#4c5d52; overflow-wrap:anywhere; }
        .ec-source span { display:block; margin-top:5px; font-size:14px; color:#4c5d52; }
        .ec-source .ec-source-state { font-weight:700; }
        .ec-source.current .ec-source-state { color:#24532e; }
        .ec-source.stale .ec-source-state, .ec-source.attention .ec-source-state { color:#8c3028; }
        .ec-escalation { border:1px solid #cdd8c6; background:#fffdf8; border-radius:8px; padding:16px; margin-bottom:12px; display:flex; justify-content:space-between; gap:16px; align-items:flex-start; }
        .ec-escalation-body { min-width:0; }
        .ec-escalation strong { color:#173920; }
        .ec-escalation p { margin:6px 0 0; font-size:14px; color:#4c5d52; }
        .ec-close-btn, .ec-copy-btn, .ec-evidence-toggle, .ec-btn-secondary { flex-shrink:0; border:1px solid #8a9d8e; background:#fffdf8; border-radius:6px; padding:8px 12px; color:#24532e; font-weight:600; }
        .ec-evidence-toggle { margin-top:12px; }
        .ec-evidence { margin-top:12px; padding:16px; border:1px solid #cdd8c6; border-left:3px solid #1f5a34; background:#f7f9f3; }
        .ec-evidence dl { margin:0; display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:12px 18px; }
        .ec-evidence dt { color:#4c5d52; font-weight:700; font-size:14px; }
        .ec-evidence dd { margin:3px 0 0; color:#23382b; font-size:14px; overflow-wrap:anywhere; }
        .ec-evidence code { font-size:14px; overflow-wrap:anywhere; }
        .ec-evidence-block strong { display:block; margin-top:12px; }
        .ec-evidence-values ul { margin:8px 0 0; padding-left:20px; }
        .ec-evidence-values li { font-size:14px; overflow-wrap:anywhere; }
        .ec-evidence-note { color:#4c5d52; font-size:14px; }
        .ec-empty { color:#4c5d52; font-size:14px; }
        .ec-modal-bg { position:fixed; inset:0; z-index:200; background:rgba(18,33,26,.52); display:flex; align-items:center; justify-content:center; padding:16px; }
        .ec-modal { width:100%; max-width:500px; max-height:90vh; overflow:auto; background:#fffdf8; border-radius:10px; padding:24px; }
        .ec-modal h3 { margin:0 0 8px; color:#173920; font-size:22px; font-weight:700; }
        .ec-modal p { color:#4c5d52; font-size:14px; }
        .ec-modal-actions { display:flex; justify-content:flex-end; gap:12px; margin-top:18px; }
        .ec-brief-head { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-bottom:16px; color:#4c5d52; font-size:14px; }
        .ec-brief-head .ec-copy-btn { margin-left:auto; }
        .ec-brief-article { border:1px solid #cdd8c6; background:#fffdf8; border-radius:8px; padding:24px; font-size:14px; line-height:1.7; color:#23382b; overflow-wrap:anywhere; }
        .ec-brief-article h1, .ec-brief-article h2, .ec-brief-article h3 { font-family:"Ecado Quicksand","Quicksand",sans-serif; font-weight:700; color:#173920; line-height:1.35; }
        .ec-brief-article h1 { font-size:26px; margin:0 0 20px; }
        .ec-brief-article h2 { font-size:22px; margin:28px 0 14px; }
        .ec-brief-article h3 { font-size:18px; margin:24px 0 12px; }
        .ec-indent { margin-left:16px; }
        .ec-table-wrap { width:100%; overflow-x:auto; margin:16px 0; }
        .ec-table-wrap table { border-collapse:collapse; width:100%; min-width:560px; font-size:14px; }
        .ec-table-wrap th { text-align:left; background:#f0f4eb; color:#173920; font-weight:700; }
        .ec-table-wrap th, .ec-table-wrap td { padding:10px 12px; border:1px solid #cdd8c6; vertical-align:top; }
        .ec-console code { font-family:"IBM Plex Mono",monospace; }
        @media(max-width:620px) { .ec-refresh { align-items:stretch; flex-direction:column; } .ec-refresh button { width:100%; } .ec-escalation { flex-direction:column; } .ec-source { border-right:0; } .ec-brief-article { padding:16px; } .ec-brief-article h1 { font-size:23px; } }
      `}</style>
      <section>
        <h2 className="ec-section-title">On-request briefings</h2>
        <div className="ec-refresh"><div><strong>Live data collation</strong><span>Read current portfolio, deadlines, budgets, recorded spend, staff leave/training and capacity, plus WHS and quote records. Training service requests only. Training register not yet connected; completion and competence coverage is unavailable. This does not change source records. Nothing runs until you request it.</span></div><button type="button" onClick={() => run("program", true)} disabled={loading !== null}>{loading === "refresh" ? "Collating…" : "Refresh & collate data"}</button></div>
        {brief?.sources?.length ? <div className="ec-source-summary" aria-live="polite"><div className="ec-source-summary-head"><strong>Latest source check</strong><span>{new Date(brief.generatedAt).toLocaleString("en-AU")}</span></div><div className="ec-source-grid">{brief.sources.map((source) => <div key={source.feed} className={`ec-source ${source.state.replace("_", "-")}`}><strong>{source.feed.replace(/([A-Z])/g, " $1")}</strong><code>{source.table}</code><span className="ec-source-state">{source.state === "no_records" ? "Read successfully · no records" : source.state}</span><span>{source.rowCount} record{source.rowCount === 1 ? "" : "s"}{source.dataCurrentTo ? ` · latest recorded update ${new Date(source.dataCurrentTo).toLocaleString("en-AU")}` : " · update time unknown"}</span>{source.state === "attention" || source.state === "stale" ? <span>{source.detail}</span> : null}</div>)}</div></div> : null}
        <div className="ec-commands">{COMMANDS.map((command) => <button key={command.kind} type="button" className="ec-command" onClick={() => run(command.kind)} disabled={loading !== null}><strong>{loading === command.kind ? "Working…" : command.label}</strong><span>{command.hint}</span></button>)}</div>
        <label className="ec-project-label" htmlFor="ecado-project">Current project ID or exact full name</label><input id="ecado-project" className="ec-project-input" value={projectRef} onChange={(event) => setProjectRef(event.target.value)} placeholder="Required only for a project review" maxLength={280} />
      </section>
      {error ? <div className="ec-error" role="alert">{error}</div> : null}
      {brief?.persistenceWarnings?.length ? <aside className="ec-warning" role="status"><strong>Persistence warning — generated does not mean saved</strong>{brief.persistenceWarnings.map((warning, index) => <p key={index}>{warning.message}</p>)}</aside> : null}
      {registerWarning ? <p className="ec-warning" role="status">{registerWarning}</p> : null}
      {closureWarning ? <p className="ec-warning" role="status">{closureWarning}</p> : null}
      <section><h2 className="ec-section-title">Open escalations ({escalations.length}{openCritical ? ` · ${openCritical} critical` : ""})</h2>
        {escalations.length === 0 ? <p className="ec-empty">No open escalations in the last successfully read register.</p> : escalations.map((row) => <div key={row.id} className="ec-escalation"><div className="ec-escalation-body"><strong>{LABEL[row.rating] || "Unrated"}: {row.title}</strong><p>{row.what_happened}</p><p>Opened {new Date(row.opened_at).toLocaleDateString("en-AU")} · {row.owner || "Unassigned"}</p>
          <button type="button" className="ec-evidence-toggle" aria-expanded={openEvidence === row.id} onClick={() => setOpenEvidence(openEvidence === row.id ? "" : row.id)}>{openEvidence === row.id ? "Hide evidence" : "Why Ecado flagged this"}</button>
          {openEvidence === row.id ? <div className="ec-evidence"><dl><div><dt>Rule</dt><dd><code>{row.rule_id}</code></dd></div><div><dt>Source record</dt><dd>{row.source_ref || `${row.source_type} ${row.source_id}`}</dd></div><div><dt>Severity</dt><dd>{row.rating}{row.peak_rating && row.peak_rating !== row.rating ? ` (peaked at ${row.peak_rating})` : ""}</dd></div><div><dt>Escalation level</dt><dd>{row.level} of 4</dd></div><div><dt>First seen</dt><dd>{new Date(row.opened_at).toLocaleString("en-AU")}</dd></div><div><dt>Owner</dt><dd>{row.owner || "Unassigned"}</dd></div></dl>{row.why_it_matters ? <p className="ec-evidence-block"><strong>Why it matters</strong>{row.why_it_matters}</p> : null}{row.what_next ? <p className="ec-evidence-block"><strong>What next</strong>{row.what_next}</p> : null}{row.detail && Object.keys(row.detail).length ? <div className="ec-evidence-values"><strong>Values read</strong><ul>{Object.entries(row.detail).map(([key, value]) => <li key={key}>{key.replace(/_/g, " ")}: <code>{value == null ? "Unknown" : String(value)}</code></li>)}</ul></div> : null}<p className="ec-evidence-note">Determined by rule <code>{row.rule_id}</code>, not the language model. Ecado does not approve, assign or change operational records.</p></div> : null}</div><button type="button" className="ec-close-btn" onClick={() => { setClosing(row); setReason(""); }}>Close escalation</button></div>)}
      </section>
      {closing ? <div className="ec-modal-bg"><div className="ec-modal" role="dialog" aria-modal="true" aria-labelledby="ecado-closure-heading"><h3 id="ecado-closure-heading">Close escalation</h3><p>{closing.title}</p><p>Record what was actually done. This human closure is attributed to you and retained with the Ecado record.</p><label htmlFor="ecado-closure-reason">Closure reason</label><textarea id="ecado-closure-reason" rows={4} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Record the action, verification and supporting evidence." /><div className="ec-modal-actions"><button type="button" className="ec-btn-secondary" disabled={closingBusy} onClick={() => setClosing(null)}>Cancel</button><button type="button" className="ec-btn-primary" onClick={submitClosure} disabled={closingBusy || reason.trim().length < 10}>{closingBusy ? "Saving closure…" : "Close with reason"}</button></div></div></div> : null}
      {brief ? <section><div className="ec-brief-head"><h2 className="ec-section-title" style={{ margin: 0 }}>Requested brief</h2>{["critical", "high", "medium", "low"].map((rating) => <span key={rating}>{LABEL[rating]}: {brief.counts?.[rating] ?? 0}</span>)}<span>{brief.narrated ? "With advisory narration" : "Deterministic facts and findings"}</span><span>{brief.briefSaved ? "Brief saved" : "Brief not saved"} · {brief.auditSaved ? "Audit saved" : "Audit not saved"}</span><button type="button" className="ec-copy-btn" onClick={() => navigator.clipboard.writeText(brief.markdown).catch(() => setError("Could not copy the brief. Select and copy its text instead."))}>Copy markdown</button></div><article className="ec-brief-article"><Markdown source={brief.markdown} /></article></section> : null}
    </div>
  );
}
