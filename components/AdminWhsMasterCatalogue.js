"use client";

import { useEffect, useState } from "react";
import { useAuth } from "../lib/AuthProvider";
import BlankWhsFormPrint from "./BlankWhsFormPrint";
import styles from "./AdminWhsMasterCatalogue.module.css";

export default function AdminWhsMasterCatalogue() {
  const { session } = useAuth();
  const [templates, setTemplates] = useState([]);
  const [state, setState] = useState("loading");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const token = session?.access_token;

  useEffect(() => {
    const controller = new AbortController();
    setTemplates([]);
    setError("");
    if (!token) {
      setState(session === undefined ? "loading" : "signed-out");
      return () => controller.abort();
    }
    setState("loading");
    (async () => {
      try {
        const response = await fetch("/api/admin/whs-master-catalogue", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "The catalogue could not be loaded.");
        if (!Array.isArray(data.templates)) throw new Error("The catalogue response was invalid.");
        if (!controller.signal.aborted) {
          setTemplates(data.templates);
          setState("ready");
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message || "The catalogue could not be loaded.");
          setState("error");
        }
      }
    })();
    return () => controller.abort();
  }, [token, session === undefined, retry]);

  return (
    <section className={styles.catalogue} aria-labelledby="whs-master-title">
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>WHS &amp; EC FORMS</span>
          <h2 id="whs-master-title">Blank form master catalogue</h2>
          <p>Find and print a fresh blank of each form currently offered in the staff forms hub. The staff induction checklist remains below.</p>
        </div>
      </div>
      <div className={styles.notice}>
        <strong>Read-only catalogue — editing and publishing are not available.</strong>
        <p>These blanks are generated from the current application code, not from an editable document library. Approval and revision history have not been verified here, even where a blank contains its own approval wording. A printed copy is uncontrolled and is not a submission.</p>
        <p>Changing a PDF or card label would not change the online form. Form changes require a reviewed application release; existing submissions are not modified by this catalogue.</p>
      </div>
      {state === "loading" && <p role="status">Loading blank form catalogue…</p>}
      {state === "signed-out" && <p role="alert">Sign in as an administrator to load the catalogue.</p>}
      {state === "error" && <div role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Try again</button></div>}
      {state === "ready" && (
        <details open>
          <summary className={styles.summary}>Current staff form blanks ({templates.length})</summary>
          <p className={styles.caption}>Code and revision are labels from the staff form cards, not evidence of approval. Blank copies use the existing staff print renderer.</p>
          {templates.length === 0 ? <p>No WHS forms are present in the current application catalogue.</p> : (
            <div className={styles.grid}>
              {templates.map(template => (
                <article className={styles.card} key={template.key}>
                  <div className={styles.group}>{template.group}</div>
                  <h3>{template.label}</h3>
                  <p className={styles.meta}>{[template.cardCode, template.cardRevision].filter(Boolean).join(" · ") || "No staff card code or revision"}</p>
                  <p className={styles.kind}>{template.implementation}</p>
                  {template.note && <p>{template.note}</p>}
                  <details className={styles.sources}>
                    <summary>Application source mapping</summary>
                    {template.sources.length ? <ul>{template.sources.map(source => <li key={source}><code>{source}</code></li>)}</ul> : <p>No verified source mapping.</p>}
                    <p>Blank output: <code>components/BlankWhsFormPrint.js</code></p>
                  </details>
                  {template.printable ? <BlankWhsFormPrint formKey={template.key} /> : <p className={styles.unavailable}>Blank print unavailable until this form is mapped and tested.</p>}
                </article>
              ))}
            </div>
          )}
        </details>
      )}
    </section>
  );
}
