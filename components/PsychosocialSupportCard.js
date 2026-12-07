import { useCallback, useEffect, useState } from "react";
import { HeartHandshake, LockKeyhole, Send } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import {
  PSYCHOSOCIAL_CONTACT_PROMPT,
  PSYCHOSOCIAL_EMERGENCY_NOTICE,
  PSYCHOSOCIAL_PRIVACY_NOTICE,
  PSYCHOSOCIAL_SUMMARY_PROMPT,
  PSYCHOSOCIAL_URGENCY_OPTIONS,
} from "../lib/psychosocialSupportFields";
import BlankWhsFormPrint from "./BlankWhsFormPrint";

export default function PsychosocialSupportCard() {
  const { session } = useAuth();
  const [cases, setCases] = useState([]);
  const [summary, setSummary] = useState("");
  const [urgency, setUrgency] = useState("standard");
  const [preferredContact, setPreferredContact] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      const response = await fetch("/api/psychosocial-support", { headers: { Authorization: `Bearer ${session.access_token}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not load confidential support requests.");
      setCases(data.cases || []);
    } catch (err) { setError(err.message); }
  }, [session?.access_token]);
  useEffect(() => { load(); }, [load]);
  const submit = async () => {
    if (!summary.trim()) { setError("Describe the support or review requested."); return; }
    try {
      setSaving(true); setError("");
      const response = await fetch("/api/psychosocial-support", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ summary, urgency, preferredContact }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not submit the confidential support request.");
      setSummary(""); setPreferredContact(""); await load();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  };
  return <section className="psy-support">
    <header><div><span><LockKeyhole size={13} /> Confidential support</span><h2><HeartHandshake size={18} /> Psychosocial support request</h2><p>{PSYCHOSOCIAL_PRIVACY_NOTICE}</p></div></header>
    <p className="psy-support__notice">{PSYCHOSOCIAL_EMERGENCY_NOTICE}</p>
    <BlankWhsFormPrint formKey="psychosocial_support_request" />
    {error ? <p className="psy-support__error">{error}</p> : null}
    <div className="psy-support__form">
      <select aria-label="Urgency" value={urgency} onChange={(event) => setUrgency(event.target.value)}>{PSYCHOSOCIAL_URGENCY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      <input placeholder={PSYCHOSOCIAL_CONTACT_PROMPT} value={preferredContact} onChange={(event) => setPreferredContact(event.target.value)} />
      <textarea placeholder={PSYCHOSOCIAL_SUMMARY_PROMPT} value={summary} onChange={(event) => setSummary(event.target.value)} />
      <button disabled={saving} onClick={submit}><Send size={14} /> {saving ? "Sending…" : "Submit confidential request"}</button>
    </div>
    {cases.length ? <div className="psy-support__history"><strong>Your confidential requests</strong>{cases.map((item) => <p key={item.id}>{new Date(item.created_at).toLocaleDateString("en-AU")} · <b>{String(item.status).replaceAll("_", " ")}</b> · {item.urgency}</p>)}</div> : null}
  </section>;
}
