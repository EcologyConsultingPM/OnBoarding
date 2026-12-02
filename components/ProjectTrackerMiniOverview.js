"use client";

import { useEffect, useState } from "react";
import styles from "./ProjectTrackerMiniOverview.module.css";

const LABELS = {
  active: "Active",
  need_info: "Information required",
  paused_other: "Paused",
  qa_review: "QA review",
  not_commenced: "Not commenced",
};
const money = (amount) => amount === null || amount === undefined || !Number.isFinite(amount)
  ? "Unavailable" : new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(amount);

function Activity({ activity }) {
  return <span className={styles.activity}><span>{activity.title}</span><span className={styles.status}>{LABELS[activity.status] || "Status unavailable"}</span></span>;
}

// Mount only in the administrator Project Tracker. The endpoint independently
// enforces administrator access. refreshKey can be incremented after edits or
// imports; onOpenProject(id) is optional and lets the parent select a project.
export default function ProjectTrackerMiniOverview({ session, isAdmin = false, refreshKey = 0, onOpenProject }) {
  const token = session?.access_token || "";
  const scope = `${isAdmin === true}:${token}`;
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState({ scope: "", loading: true, error: "", projects: [] });
  const view = state.scope === scope ? state : { scope, loading: true, error: "", projects: [] };

  useEffect(() => {
    const controller = new AbortController();
    setState({ scope, loading: Boolean(isAdmin === true && token), error: "", projects: [] });
    if (isAdmin === true && token) {
      (async () => {
        try {
          const response = await fetch("/api/admin/project-tracker-mini-overview", {
            headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: controller.signal,
          });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || "Could not load the project overview.");
          if (!Array.isArray(body.projects)) throw new Error("The project overview could not be verified.");
          if (!controller.signal.aborted) setState({ scope, loading: false, error: "", projects: body.projects });
        } catch (error) {
          if (!controller.signal.aborted) setState({ scope, loading: false, error: error.message || "Could not load the project overview.", projects: [] });
        }
      })();
    }
    return () => controller.abort();
  }, [scope, token, isAdmin, refreshKey, reloadKey]);

  if (isAdmin !== true) return <section className={styles.overview} aria-label="Project mini overview"><p>Administrator access is required.</p></section>;
  if (!token) return <section className={styles.overview} aria-label="Project mini overview"><p>Sign in to view the project overview.</p></section>;

  return (
    <section className={styles.overview} aria-labelledby="mini-overview-heading">
      <header className={styles.header}>
        <div><span className={styles.eyebrow}>Project Tracker</span><h2 id="mini-overview-heading">Project mini overview</h2><p>Active projects at a glance, using the saved work plan and current funded quote-rate spend.</p></div>
        <button type="button" onClick={() => setReloadKey((value) => value + 1)} disabled={view.loading}>Refresh</button>
      </header>
      <p className={styles.explainer}>Current includes active, paused, information-required and QA-review activities. Next shows the first two not-commenced activities in work-plan order, whether or not work is current; it is not a forecast. Ties use creation time and ID; unordered activities come last.</p>
      <p className={styles.explainer}>Spend includes active allocations on approved original or variation sources and explicitly unassigned actuals; closed and non-current allocations are excluded. Projects without source records use the tracker’s legacy entry basis.</p>
      {view.loading ? <p role="status">Loading project overview…</p> : view.error ? <div className={styles.error} role="alert">{view.error} <button type="button" onClick={() => setReloadKey((value) => value + 1)}>Try again</button></div> : !view.projects.length ? <p className={styles.empty}>No active projects are available.</p> : (
        <div className={styles.scroll} tabIndex={0} aria-label="Project overview table; scroll horizontally if needed">
          <table>
            <caption>Active project work and current spend</caption>
            <thead><tr><th scope="col">Project</th><th scope="col">Current work</th><th scope="col">Next two activities</th><th scope="col">Current spend</th></tr></thead>
            <tbody>{view.projects.map((project) => {
              const activity = project.activities;
              const available = activity?.available === true;
              const incomplete = activity?.incomplete === true;
              const current = Array.isArray(activity?.current) ? activity.current : [];
              const next = Array.isArray(activity?.next) ? activity.next : [];
              const missing = !available ? "Unavailable" : incomplete ? "Unavailable — some statuses are unknown" : null;
              return <tr key={project.id}>
                <th scope="row">{onOpenProject ? <button className={styles.projectLink} type="button" onClick={() => onOpenProject(project.id)}>{project.name}</button> : <strong>{project.name}</strong>}{project.clientName ? <small>{project.clientName}</small> : null}</th>
                <td>{current.length ? <ul className={styles.activities}>{current.map((item) => <li key={item.id}><Activity activity={item} /></li>)}</ul> : <span className={styles.muted}>{missing || "No current activity"}</span>}{current.length > 0 && incomplete ? <small>Some activity statuses are unknown; the list may be incomplete.</small> : null}</td>
                <td><ol className={styles.nextList}>{[0, 1].map((index) => <li key={index}>{next[index] ? <Activity activity={next[index]} /> : <span className={styles.muted}>{missing || "No next activity"}</span>}</li>)}</ol>{next.length > 0 && incomplete ? <small>Some activity statuses are unknown; the list may be incomplete.</small> : null}</td>
                <td className={styles.spend}>{money(project.currentSpend)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
