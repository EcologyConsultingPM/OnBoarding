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

// Only the existing portfolio view enables this read. The server independently
// checks the portfolio permission; changing accounts or views clears stale data.
export function usePortfolioWork(session, enabled, refreshKey = 0) {
  const token = session?.access_token || "";
  const scope = `${enabled === true}:${token}`;
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState({ scope: "", loading: true, error: "", projects: [], lastLoaded: "" });
  const view = state.scope === scope ? state : { scope, loading: Boolean(enabled && token), error: "", projects: [], lastLoaded: "" };

  useEffect(() => {
    const controller = new AbortController();
    setState({ scope, loading: Boolean(enabled && token), error: "", projects: [], lastLoaded: "" });
    if (enabled && token) {
      (async () => {
        try {
          const response = await fetch("/api/admin/project-tracker-mini-overview?view=portfolio", {
            headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: controller.signal,
          });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || "Could not load project activities.");
          if (!Array.isArray(body.projects)) throw new Error("Project activities could not be verified.");
          if (!controller.signal.aborted) setState({ scope, loading: false, error: "", projects: body.projects, lastLoaded: new Date().toISOString() });
        } catch (error) {
          if (!controller.signal.aborted) setState({ scope, loading: false, error: error.message || "Could not load project activities.", projects: [], lastLoaded: "" });
        }
      })();
    }
    return () => controller.abort();
  }, [scope, token, enabled, reloadKey, refreshKey]);

  return { ...view, reload: () => setReloadKey((value) => value + 1) };
}

function Activity({ activity }) {
  return <span className={styles.activity}><span>{activity.title}</span><span className={styles.status}>{LABELS[activity.status] || "Status unavailable"}</span></span>;
}

// The portfolio's table supplies project rows, filtering, spend and actions.
// Unavailable or partially known activity data must not appear as an empty plan.
export function PortfolioActivityList({ activities, kind, loading, error }) {
  if (loading) return <span>Loading…</span>;
  if (error || activities?.available !== true) return <span className={styles.muted}>Unavailable</span>;
  const incomplete = activities.incomplete === true;
  const items = Array.isArray(activities[kind]) ? activities[kind] : [];
  const missing = incomplete ? "Unavailable — some statuses are unknown" : kind === "current" ? "No current activity" : "No next activity";
  return <>
    {kind === "current" ? (
      items.length ? <ul className={styles.activities}>{items.map((item) => <li key={item.id}><Activity activity={item} /></li>)}</ul> : <span className={styles.muted}>{missing}</span>
    ) : (
      <ol className={styles.nextList}>{[0, 1].map((index) => <li key={index}>{items[index] ? <Activity activity={items[index]} /> : <span className={styles.muted}>{missing}</span>}</li>)}</ol>
    )}
    {items.length > 0 && incomplete ? <small>Some activity statuses are unknown; the list may be incomplete.</small> : null}
  </>;
}
