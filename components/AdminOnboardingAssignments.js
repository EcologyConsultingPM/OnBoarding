"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, RefreshCw, Search, Trash2, UsersRound } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}

// This panel is administrator-only at both UI and API layers. It covers exactly
// the two requested states: unassigned/hidden drafts and staff-visible active
// assignments. Removal deletes the associated assignment content and progress.
export default function AdminOnboardingAssignments({ onToast }) {
  const { session } = useAuth();
  const [modules, setModules] = useState([]);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const actorKey = session?.user?.id || "";
  const actorRef = useRef(actorKey);
  const previousActor = useRef(actorKey);
  const tokenRef = useRef(session?.access_token || "");
  const generation = useRef(0);
  const activeRequest = useRef(null);
  const loaded = useRef(false);
  const mutationInFlight = useRef(false);
  tokenRef.current = session?.access_token || "";
  if (actorRef.current !== actorKey) {
    actorRef.current = actorKey;
    generation.current += 1;
    activeRequest.current?.abort();
  }

  const headers = useCallback(() => ({
    "Content-Type": "application/json",
    Authorization: `Bearer ${tokenRef.current}`,
  }), []);

  const load = useCallback(async () => {
    if (!tokenRef.current || !actorRef.current) { setLoading(false); return; }
    const actor = actorRef.current;
    const requestId = ++generation.current;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const current = () => !controller.signal.aborted && requestId === generation.current && actor === actorRef.current;
    if (!loaded.current) setLoading(true);
    setRefreshing(true);
    setError("");
    try {
      const response = await fetch("/api/admin/onboarding-assignments", { headers: headers(), cache: "no-store", signal: controller.signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load onboarding assignments.");
      if (!current()) return;
      loaded.current = true;
      setModules(body.modules || []);
    } catch (err) {
      if (current()) setError(err.message || "Could not load onboarding assignments.");
    } finally {
      if (current()) { activeRequest.current = null; setLoading(false); setRefreshing(false); }
    }
  }, [headers]);

  useEffect(() => {
    if (previousActor.current !== actorKey) {
      previousActor.current = actorKey;
      loaded.current = false; mutationInFlight.current = false;
      setModules([]); setError(""); setWarning(""); setBusyId(""); setQuery(""); setRefreshing(false);
    }
    void load();
    return () => { generation.current += 1; activeRequest.current?.abort(); };
  }, [actorKey, session?.access_token, load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return modules.filter((module) => {
      if (filter !== "all" && module.state !== filter) return false;
      return !needle || [module.staff_name, module.staff_email, module.title, module.sme]
        .some((value) => String(value || "").toLowerCase().includes(needle));
    });
  }, [filter, modules, query]);

  const remove = async (module) => {
    if (mutationInFlight.current) return;
    const description = module.state === "draft" ? "draft onboarding module" : "active staff onboarding module";
    if (!window.confirm(`Permanently delete this ${description}?\n\n${module.title}\n${module.staff_name}\n\nAssociated topics and staff progress will also be removed. This cannot be undone.`)) return;
    const actor = actorRef.current;
    mutationInFlight.current = true;
    setBusyId(module.id);
    setError("");
    setWarning("");
    try {
      const response = await fetch("/api/admin/onboarding-assignments", {
        method: "DELETE",
        headers: headers(),
        body: JSON.stringify({ module_id: module.id }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not remove onboarding assignment.");
      if (body.ok !== true || !(body.removed_count > 0)) throw new Error("Removal was not confirmed. Refresh the register before trying again.");
      if (actor !== actorRef.current) return;
      generation.current += 1;
      activeRequest.current?.abort();
      activeRequest.current = null;
      setRefreshing(false);
      setModules((current) => current.filter((item) => item.id !== module.id));
      setWarning(body.notificationWarning || (body.notificationSent === false ? "Assignment removed, but its portal notification was not recorded." : ""));
      onToast?.(`Removed ${module.state === "draft" ? "draft" : "active"} onboarding assignment.`);
    } catch (err) {
      if (actor === actorRef.current) setError(err.message || "Could not remove onboarding assignment.");
    } finally {
      if (actor === actorRef.current) { mutationInFlight.current = false; setBusyId(""); }
    }
  };

  if (!session?.access_token || !actorKey) return <p>Sign in to load onboarding assignments.</p>;
  if (previousActor.current !== actorKey) return <p>Loading onboarding assignments…</p>;
  return (
    <section className="admin-onboarding-control" aria-label="Manage staff onboarding assignments">
      <div className="admin-onboarding-control__hero">
        <div>
          <span><UsersRound size={14} /> Portal Management · onboarding controls</span>
          <h2>Manage onboarding assignments</h2>
          <p>Remove hidden drafts or active staff assignments when an onboarding path is no longer required. Removal permanently deletes its assigned modules, topics and recorded progress.</p>
        </div>
        <button type="button" onClick={load} className="admin-onboarding-control__refresh" disabled={refreshing || Boolean(busyId)}>
          <RefreshCw size={14} className={refreshing ? "spin" : ""} /> Refresh
        </button>
      </div>

      <div className="admin-onboarding-control__filters">
        <label className="admin-onboarding-control__search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search staff member or module" /></label>
        <label><span>Status</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All assignments</option><option value="draft">Draft — hidden from staff</option><option value="active">Active — visible to staff</option></select></label>
      </div>

      {error ? <div className="admin-onboarding-control__error" role="alert"><AlertTriangle size={15} /> {error}</div> : null}
      {warning ? <div className="admin-onboarding-control__error" role="status"><AlertTriangle size={15} /> {warning}</div> : null}
      {loading ? <p className="admin-onboarding-control__empty">Loading onboarding assignments…</p> : null}
      {!loading && !error && filtered.length === 0 ? <p className="admin-onboarding-control__empty">No onboarding assignments match the current view.</p> : null}
      {!loading && filtered.length > 0 ? (
        <div className="admin-onboarding-control__list">
          {filtered.map((module) => (
            <article className="admin-onboarding-control__row" key={module.id}>
              <div className="admin-onboarding-control__main">
                <div className="admin-onboarding-control__staff">{module.staff_name} <small>{module.staff_email}</small></div>
                <strong>{module.title}</strong>
                <span>{module.sme ? `SME: ${module.sme} · ` : ""}Last updated {formatDate(module.updated_at || module.created_at)}</span>
              </div>
              <span className={`admin-onboarding-control__state ${module.state}`}>{module.state === "draft" ? "Draft — hidden" : "Active — staff can access"}</span>
              <button type="button" className="admin-onboarding-control__delete" disabled={busyId === module.id} onClick={() => remove(module)}>
                <Trash2 size={14} /> {busyId === module.id ? "Removing…" : "Delete"}
              </button>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}
