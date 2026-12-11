import { useCallback, useEffect, useState } from "react";
import { BadgeDollarSign, HeartHandshake, LockKeyhole, RefreshCw, ShieldAlert } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";

async function call(session, method, mode, body) { const response = await fetch(`/api/admin/restricted-workflows?mode=${mode}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` }, body: body ? JSON.stringify({ mode, ...body }) : undefined }); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || "Restricted workflow could not be loaded."); return data; }
export default function AdminRestrictedWorkflows() {
  const { session } = useAuth();
  const [mode, setMode] = useState("margins");
  const [margins, setMargins] = useState([]);
  const [projects, setProjects] = useState([]);
  const [cases, setCases] = useState([]);
  const [form, setForm] = useState({ projectId: "", approvedRevenue: "", reconciledActualCost: "", sourceNote: "" });
  const [error, setError] = useState("");
  const [savedWarning, setSavedWarning] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      setError("");
      if (mode === "margins") { const data = await call(session, "GET", "margins"); setMargins(data.margins || []); setProjects(data.projects || []); }
      else { const data = await call(session, "GET", "psychosocial"); setCases(data.cases || []); }
    } catch (err) { setError(err.message); }
  }, [mode, session?.access_token]);
  useEffect(() => { load(); }, [load]);
  const saveMargin = async () => {
    try {
      setBusy(true);
      const data = await call(session, "POST", "margins", form);
      setSavedWarning(data.warning ? `Margin draft saved. ${data.warning}` : "");
      setForm({ projectId: "", approvedRevenue: "", reconciledActualCost: "", sourceNote: "" });
      await load();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const action = async (id, actionName) => {
    const reason = actionName === "unlock" ? window.prompt("Unlock reason (recorded in audit log):") : "";
    if (actionName === "unlock" && !reason) return;
    try {
      setBusy(true);
      const data = await call(session, "PATCH", mode, { id, action: actionName, reason });
      const label = mode === "margins" ? { review: "Margin reviewed.", approve: "Margin approved and locked.", unlock: "Margin unlocked." } : { triage: "Confidential case triaged.", action: "Confidential case action recorded.", close: "Confidential case closed and locked.", unlock: "Confidential case unlocked." };
      setSavedWarning(data.warning ? `${label[actionName] || "Restricted workflow action saved."} ${data.warning}` : "");
      await load();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <section className="restricted-workflows"><header><div><span><LockKeyhole size={14} /> Restricted workflow controls</span><h2>Confidential & commercial records</h2><p>Available only to designated primary administrators. These records remain separate from projects, staff dashboards and general exports.</p></div><button type="button" onClick={load}><RefreshCw size={14} /> Refresh</button></header><nav><button className={mode === "margins" ? "active" : ""} onClick={() => setMode("margins")}><BadgeDollarSign size={15} /> Commercial margins</button><button className={mode === "psychosocial" ? "active" : ""} onClick={() => setMode("psychosocial")}><HeartHandshake size={15} /> Psychosocial cases</button></nav>{error ? <p className="restricted-workflows__error"><ShieldAlert size={15} /> {error}</p> : null}{savedWarning ? <p className="restricted-workflows__error" role="status"><ShieldAlert size={15} /> {savedWarning}</p> : null}{mode === "margins" ? <><div className="restricted-workflows__form"><select value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">Project…</option>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select><input type="number" min="0" placeholder="Approved revenue" value={form.approvedRevenue} onChange={(e) => setForm({ ...form, approvedRevenue: e.target.value })} /><input type="number" min="0" placeholder="Reconciled actual cost" value={form.reconciledActualCost} onChange={(e) => setForm({ ...form, reconciledActualCost: e.target.value })} /><input placeholder="Source / reconciliation note" value={form.sourceNote} onChange={(e) => setForm({ ...form, sourceNote: e.target.value })} /><button disabled={busy} onClick={saveMargin}>Save draft</button></div><div className="restricted-workflows__list">{margins.map((item) => <article key={item.id}><div><strong>Project {item.project_id.slice(0, 8)}</strong><span>Revenue ${Number(item.approved_revenue || 0).toLocaleString("en-AU")} · Cost ${Number(item.reconciled_actual_cost || 0).toLocaleString("en-AU")} · Margin {item.margin_percent ?? "—"}%</span><small>{item.status}{item.locked ? " · locked" : ""}</small></div><aside>{!item.locked ? <button disabled={busy} onClick={() => action(item.id, "review")}>Review</button> : null}{!item.locked ? <button disabled={busy} onClick={() => action(item.id, "approve")}>Approve & lock</button> : <button disabled={busy} onClick={() => action(item.id, "unlock")}>Unlock</button>}</aside></article>)}{!margins.length ? <p>No margin snapshots yet. Only use reconciled, authorised financial inputs.</p> : null}</div></> : <div className="restricted-workflows__list">{cases.map((item) => <article key={item.id}><div><strong>Confidential case · {item.urgency}</strong><span>{item.confidential_summary}</span><small>{item.status}{item.locked ? " · locked" : ""} · retention review {new Date(item.retention_review_at).toLocaleDateString("en-AU")}</small></div><aside>{!item.locked && item.status === "submitted" ? <button disabled={busy} onClick={() => action(item.id, "triage")}>Triage</button> : null}{!item.locked && item.status === "triaged" ? <button disabled={busy} onClick={() => action(item.id, "action")}>Action</button> : null}{!item.locked && ["triaged", "actioned"].includes(item.status) ? <button disabled={busy} onClick={() => action(item.id, "close")}>Close & lock</button> : null}{item.locked ? <button disabled={busy} onClick={() => action(item.id, "unlock")}>Unlock</button> : null}</aside></article>)}{!cases.length ? <p>No confidential support cases are waiting for review.</p> : null}</div>}</section>;
}
