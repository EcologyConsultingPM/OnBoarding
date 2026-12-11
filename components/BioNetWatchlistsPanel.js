import { useCallback, useEffect, useState } from "react";
import { Archive, BellRing, CheckCircle2, Link2, Lock, Plus, RotateCcw, Unlock } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";

export default function BioNetWatchlistsPanel({ onBack }) {
  const { session } = useAuth();
  const [watchlists, setWatchlists] = useState([]);
  const [events, setEvents] = useState([]);
  const [form, setForm] = useState({ scientificName: "", commonName: "", profileUrl: "", note: "" });
  const [assessmentNotes, setAssessmentNotes] = useState({});
  const [decisions, setDecisions] = useState({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const call = useCallback(async (method, body) => {
    const response = await fetch("/api/bionet-watchlists", { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` }, body: body ? JSON.stringify(body) : undefined });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "BioNet Watch could not be updated.");
    if (method !== "GET" && data.warning) setNotice(`${data.warning} (${data.warning_code})`);
    return data;
  }, [session?.access_token]);

  const load = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    try {
      setError("");
      const data = await call("GET");
      setWatchlists(data.watchlists || []); setEvents(data.events || []);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [call, session?.access_token]);
  useEffect(() => { load(); }, [load]);

  const add = async () => {
    try {
      setBusy(true); setNotice(""); setError("");
      const result = await call("POST", form);
      setForm({ scientificName: "", commonName: "", profileUrl: "", note: "" });
      setNotice(result.warning ? `${result.warning} (${result.warning_code})` : "Species added to the watchlist."); await load();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const act = async (item, action) => {
    const reason = action === "unlock" ? window.prompt("Unlock reason (recorded in the audit log):") : "";
    if (action === "unlock" && !reason) return;
    try {
      setBusy(true); setNotice(""); setError("");
      await call("PATCH", { id: item.id, action, reason }); await load();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const assess = async (event) => {
    const status = decisions[event.id] || "reviewed";
    const note = (assessmentNotes[event.id] || "").trim();
    if (!note) { setError("Record an assessment note explaining your BioNet review decision."); return; }
    try {
      setBusy(true); setNotice(""); setError("");
      const result = await call("PATCH", { eventId: event.id, status, note });
      setAssessmentNotes((current) => ({ ...current, [event.id]: "" }));
      setNotice(result.warning ? `${result.warning} (${result.warning_code})` : "BioNet change assessment recorded. Species requirements have not been changed automatically.");
      await load();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const pending = events.filter((event) => event.assessment_status === "detected");
  const disabled = busy || loading;
  return <section className="bionet-watch">
    <header><div><span>NSW BioNet · controlled source monitoring</span><h2><BellRing size={19} /> Curated species watchlists</h2><p>Monitor only authoritative, administrator-selected species profiles. Changes create a review item; they never amend species requirements automatically.</p></div><button type="button" onClick={load} disabled={disabled}><RotateCcw size={14} /> {loading ? "Refreshing…" : "Refresh"}</button><button type="button" onClick={onBack}>Back to profiles</button></header>
    {error ? <p className="bionet-watch__error" role="alert">{error}</p> : null}
    {notice ? <p role="status" aria-live="polite">{notice}</p> : null}
    <div className="bionet-watch__add"><label>Scientific name *<input value={form.scientificName} onChange={(e) => setForm({ ...form, scientificName: e.target.value })} /></label><label>Common name<input value={form.commonName} onChange={(e) => setForm({ ...form, commonName: e.target.value })} /></label><label>Official BioNet profile URL *<input type="url" value={form.profileUrl} onChange={(e) => setForm({ ...form, profileUrl: e.target.value })} /></label><label>Review note (optional)<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label><button type="button" disabled={disabled} onClick={add}><Plus size={14} /> Add to watchlist</button></div>
    {loading ? <p role="status">Loading BioNet watchlists and review events…</p> : null}
    <div className="bionet-watch__list">{watchlists.map((item) => <article key={item.id}><div><strong>{item.scientific_name}</strong>{item.common_name ? <span>{item.common_name}</span> : null}<small>Last successful check: {item.last_successful_check_at ? new Date(item.last_successful_check_at).toLocaleString("en-AU") : "not yet scanned"}{item.locked ? " · locked" : ""}{!item.active ? " · archived" : ""}</small>{item.profile_url ? <a href={item.profile_url} target="_blank" rel="noreferrer"><Link2 size={12} /> Official source</a> : null}</div><aside>{item.locked ? <button type="button" disabled={disabled} onClick={() => act(item, "unlock")} title="Unlock"><Unlock size={14} /></button> : <button type="button" disabled={disabled} onClick={() => act(item, "lock")} title="Lock"><Lock size={14} /></button>}<button type="button" disabled={disabled} onClick={() => act(item, item.active ? "archive" : "restore")} title={item.active ? "Archive" : "Restore"}><Archive size={14} /></button></aside></article>)}{!loading && !error && !watchlists.length ? <p>No individual BioNet profiles are on the watchlist yet.</p> : null}</div>
    <section className="bionet-watch__events"><h3><CheckCircle2 size={16} /> Detected changes awaiting review</h3>{pending.map((event) => <article key={event.id}><p>Detected {new Date(event.detected_at).toLocaleString("en-AU")} · {event.change_summary}</p>{event.source_url ? <a href={event.source_url} target="_blank" rel="noreferrer"><Link2 size={12} /> Review official source</a> : null}<label>Assessment note<textarea rows={3} value={assessmentNotes[event.id] || ""} onChange={(e) => setAssessmentNotes((current) => ({ ...current, [event.id]: e.target.value }))} disabled={disabled} /></label><label>Review decision<select value={decisions[event.id] || "reviewed"} onChange={(e) => setDecisions((current) => ({ ...current, [event.id]: e.target.value }))} disabled={disabled}><option value="reviewed">Reviewed</option><option value="actioned">Actioned</option><option value="ignored">Ignored</option></select></label><button type="button" onClick={() => assess(event)} disabled={disabled}>Record assessment</button></article>)}{!loading && !error && !pending.length ? <p>No BioNet profile changes are awaiting assessment.</p> : null}</section>
  </section>;
}
