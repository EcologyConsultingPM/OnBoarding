"use client";

import { useMemo, useRef, useState } from "react";
import { FileUp, Loader2 } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import { supabase } from "../lib/supabaseClient";
import {
  REVIEW_LIMITS, matchReviewFiles, parseReviewManifest, reviewFileContentType, stageReviewBatch,
} from "../lib/governanceReviewBulk.mjs";

export default function GovernanceReviewBulkImport({ onComplete = () => {} }) {
  const { session } = useAuth();
  const [manifestName, setManifestName] = useState("");
  const [manifest, setManifest] = useState({ entries: [], errors: [] });
  const [files, setFiles] = useState([]);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState({});
  const readSequence = useRef(0);
  const running = useRef(false);
  const matching = useMemo(() => matchReviewFiles(manifest.entries, files), [manifest.entries, files]);
  const canStage = Boolean(session?.access_token && manifestName && !reading && !busy && !manifest.errors.length && !matching.errors.length);

  const chooseManifest = async (event) => {
    const selected = event.target.files?.[0];
    const sequence = ++readSequence.current;
    setManifestName(selected?.name || "");
    setResults({});
    setManifest({ entries: [], errors: [] });
    if (!selected) {
      setReading(false);
      return;
    }
    if (selected.size > REVIEW_LIMITS.manifestBytes) {
      setManifest({ entries: [], errors: ["The manifest must be no larger than 1 MiB."] });
      setReading(false);
      return;
    }
    setReading(true);
    try {
      const text = await selected.text();
      if (sequence === readSequence.current) setManifest(parseReviewManifest(text));
    } catch {
      if (sequence === readSequence.current) setManifest({ entries: [], errors: ["The manifest could not be read."] });
    } finally {
      if (sequence === readSequence.current) setReading(false);
    }
  };

  const chooseFiles = (event) => {
    setFiles(Array.from(event.target.files || []));
    setResults({});
  };

  const stage = async () => {
    // The ref closes the interval before React re-renders a disabled button.
    if (!canStage || running.current) return;
    running.current = true;
    setBusy(true);
    setResults({});
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` };
    const request = async (url, options) => {
      const response = await fetch(url, options);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The governance request failed.");
      return data;
    };
    try {
      await stageReviewBatch({
        rows: matching.rows,
        lookupExisting: async (title) => {
          const data = await request(`/api/internal-governance?exact_title=${encodeURIComponent(title)}`, { method: "GET", headers, cache: "no-store" });
          if (data.isAdmin !== true || !Array.isArray(data.documents) || data.documents.some((document) => !document || typeof document.id !== "string" || typeof document.title !== "string")) {
            throw new Error("The register did not return a valid administrator title check.");
          }
          return data.documents;
        },
        createDraft: async (row) => {
          const data = await request("/api/internal-governance", {
            method: "POST", headers,
            body: JSON.stringify({ action: "create", doc_type: "procedure", title: row.title, category: row.category, version: "review", body: row.body, document_link: "", requires_ack: false, requires_training: false }),
          });
          return data.document;
        },
        uploadFile: async (row, document) => {
          const safeName = row.filename.replace(/[^a-zA-Z0-9._-]/g, "-");
          const path = `procedures/${document.id}/vreview/${Date.now()}-${safeName}`;
          const { error } = await supabase.storage.from("governance-documents").upload(path, row.file, { upsert: false, contentType: reviewFileContentType(row.filename) });
          if (error) throw error;
          return path;
        },
        linkFile: async (row, document, path) => {
          await request("/api/internal-governance", {
            method: "PATCH", headers,
            body: JSON.stringify({ id: document.id, action: "edit_draft", storage_path: path, requires_ack: false, requires_training: false, change_note: `Review copy uploaded from manifest intake: ${row.filename}` }),
          });
        },
        onResult: (result) => setResults((current) => ({ ...current, [result.filename]: result })),
      });
      await onComplete();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return <section className="governance-review-bulk" aria-label="Stage separate procedure review copies">
    <style>{`
      .governance-review-bulk { border-top: 1px solid rgba(255,255,255,.18); margin-top: 20px; padding-top: 18px; color: #eaf1e8; }
      .governance-review-bulk h3 { margin: 0 0 8px; font-size: 17px; }
      .governance-review-bulk p { line-height: 1.5; }
      .governance-review-inputs { display: flex; flex-wrap: wrap; gap: 12px 24px; margin: 14px 0; }
      .governance-review-inputs label { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: 13px; font-weight: 700; }
      .governance-review-inputs input { max-width: 100%; font-weight: normal; }
      .governance-review-errors { color: #ffd0c3; padding-left: 20px; overflow-wrap: anywhere; }
      .governance-review-list { display: grid; gap: 10px; margin: 12px 0; }
      .governance-review-card { border: 1px solid rgba(255,255,255,.18); border-radius: 8px; background: rgba(255,255,255,.06); padding: 12px; min-width: 0; overflow-wrap: anywhere; }
      .governance-review-card h4 { margin: 0 0 8px; font-size: 14px; }
      .governance-review-card dl { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 5px 12px; margin: 0; font-size: 13px; }
      .governance-review-card dt { font-weight: 700; }
      .governance-review-card dd { margin: 0; }
      .governance-review-body { white-space: pre-wrap; }
      .governance-review-result { margin: 10px 0 0; font-size: 13px; }
      .governance-review-result.success { color: #a9efc0; }
      .governance-review-result.error { color: #ffd0c3; }
      .governance-review-result.skipped { color: #ffe3a6; }
    `}</style>
    <h3>Stage separate procedure review copies</h3>
    <p>Optional separate intake: choose a JSON array with <code>title</code>, <code>category</code>, <code>body</code>, and exact base <code>filename</code> for each entry, then select all matching local PDF/DOCX files. Each record is a Procedure, version <strong>review</strong>, with no acknowledgement or training required. Only drafts are created; no publication or notification occurs.</p>
    <p>Limits: 1 MiB manifest, 50 files, 25 MiB per file and 250 MiB total. Names are case-sensitive. Existing exact titles are skipped, including incomplete drafts; inspect them rather than automatically retrying. Do not run concurrent imports of the same titles.</p>
    <div className="governance-review-inputs">
      <label><span>JSON metadata manifest</span><input type="file" accept=".json,application/json" disabled={busy} onChange={chooseManifest} /></label>
      <label><span>Local PDF/DOCX files</span><input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple disabled={busy} onChange={chooseFiles} /></label>
    </div>
    {reading ? <p role="status">Reading manifest…</p> : null}
    {manifest.errors.length ? <ul className="governance-review-errors" role="alert">{manifest.errors.map((error, index) => <li key={index}>{error}</li>)}</ul> : null}
    {(manifestName || files.length) && matching.errors.length ? <ul className="governance-review-errors">{matching.errors.map((error, index) => <li key={index}>{error}</li>)}</ul> : null}
    {manifest.entries.length ? <div className="governance-review-list" aria-label="Review-copy preview">
      {matching.rows.map((row, index) => <article className="governance-review-card" key={`${row.filename || "entry"}-${index}`}>
        <h4>{row.title || `Entry ${index + 1}: invalid title`}</h4>
        <dl>
          <dt>Category</dt><dd>{row.category || "Missing"}</dd>
          <dt>Document type</dt><dd>Procedure (Procedures &amp; methods)</dd>
          <dt>Version</dt><dd>review</dd>
          <dt>Manifest filename</dt><dd>{row.filename || "Missing"}</dd>
          <dt>Selected file</dt><dd>{row.file ? `${row.file.name} (${row.file.size.toLocaleString()} bytes)` : "No exact match selected"}</dd>
          <dt>Body</dt><dd className="governance-review-body">{row.body || "Missing"}</dd>
        </dl>
        {results[row.filename] ? <p className={`governance-review-result ${results[row.filename].status}`} role="status"><strong>{results[row.filename].status === "success" ? "Success" : results[row.filename].status === "skipped" ? "Skipped" : "Error"}:</strong> {results[row.filename].message}</p> : null}
      </article>)}
    </div> : null}
    <button type="button" className="governance-primary" disabled={!canStage} onClick={stage}>{busy ? <Loader2 className="spin" size={15} /> : <FileUp size={15} />}{busy ? "Staging review copies…" : `Stage ${matching.rows.length || ""} review cop${matching.rows.length === 1 ? "y" : "ies"}`}</button>
    {!session?.access_token ? <p>Sign in as an administrator to stage review copies.</p> : null}
  </section>;
}
