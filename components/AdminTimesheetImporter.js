"use client";

import { useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowDownUp, CheckCircle2, FileSpreadsheet, Loader2, Upload, X } from "lucide-react";
import {
  inferTimesheetColumnMap,
  mapRawTimesheetRows,
  TIMESHEET_IMPORT_FIELDS,
} from "../lib/projectTimesheetImport";

const fieldByKey = new Map(TIMESHEET_IMPORT_FIELDS.map((field) => [field.key, field]));
const mappingRequired = ["workDate", "staffName", "hours", "activityCategory"];
const identityFields = ["projectId", "activityCategory", "staffUserId", "workDate", "hours", "budgetAllocationId", "budgetAssignment"];
const numberFormatter = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 2 });
const chargeFormatter = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" });

function isExactDuplicate(row) {
  return row.issues?.some((item) => /^(duplicate_(existing|file|exact)(?:_|$)|exact_duplicate)/.test(item.code || "")) || false;
}

function hasMatchingDuplicate(row) {
  return Boolean(row.hasMatchingDuplicate || row.matchingDuplicates?.length || row.matchingFileDuplicates?.length || isExactDuplicate(row));
}

function isExcluded(row) {
  return hasMatchingDuplicate(row) || row.isSkipped || row.duplicateDecision === "skip";
}

function rowState(row) {
  if (hasMatchingDuplicate(row)) return "duplicate";
  if (isExcluded(row)) return "excluded";
  return row.isImportable ? "ready" : "review";
}

function rowIsReady(row) {
  return Boolean(row?.isImportable && !isExcluded(row));
}

function formatNumber(value) {
  return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? "—" : numberFormatter.format(Number(value));
}

function formatCharge(value) {
  return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? "—" : chargeFormatter.format(Number(value));
}

function sourceValue(value) {
  return value === null || value === undefined || value === "" ? "Not supplied" : String(value);
}

function formatUpdatedAt(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? date.toLocaleString("en-AU") : "Not supplied";
}

function inputRowPayload(row) {
  const keys = ["sourceRow", "workDate", "staffName", "staffUserId", "clientName", "projectName", "projectNumber", "projectId", "budgetAssignment", "budgetSourceId", "budgetAllocationId", "hours", "expenses", "km", "vehicle", "activityCategory", "sourceTask", "comments", "duplicateDecision", "duplicateReason", "duplicateReviewToken", "chargeRate", "mileageChargeRate"];
  const payload = Object.fromEntries(keys.filter((key) => row[key] !== undefined).map((key) => [key, row[key]]));
  if (payload.budgetAssignment === "unassigned") {
    payload.budgetSourceId = null;
    payload.budgetAllocationId = null;
  }
  return payload;
}

function patchImportRow(row, patch) {
  const next = { ...row, ...patch };
  const identityChanged = ["projectId", "activityCategory", "staffUserId", "workDate"].some((field) => Object.prototype.hasOwnProperty.call(patch, field));
  if (next.budgetAssignment === "unassigned") {
    next.budgetSourceId = null;
    next.budgetAllocationId = null;
  } else if (identityChanged) {
    next.budgetAssignment = "";
    next.budgetSourceId = "";
    next.budgetAllocationId = "";
  } else if (Object.prototype.hasOwnProperty.call(patch, "budgetAllocationId") || Object.prototype.hasOwnProperty.call(patch, "budgetAssignment")) {
    next.budgetSourceId = patch.budgetSourceId || "";
    next.budgetAllocationId = patch.budgetAllocationId || "";
    next.budgetAssignment = next.budgetAllocationId ? "assigned" : "";
  }
  if (identityFields.some((field) => Object.prototype.hasOwnProperty.call(patch, field))) {
    // A changed duplicate identity must be checked again, rather than leaving a
    // formerly matching row permanently skipped. Explicit skips otherwise persist.
    const staySkipped = !hasMatchingDuplicate(row) && (row.isSkipped || row.duplicateDecision === "skip");
    next.duplicateDecision = staySkipped ? "skip" : "";
    next.duplicateReason = "";
    next.duplicateReviewToken = "";
    next.isSkipped = Boolean(staySkipped);
  }
  return next;
}

// The preflight must not silently accept changed identity, allocation or rates.
function reviewedValues(row) {
  return JSON.stringify([row.workDate, row.staffUserId, row.projectId, row.activityCategory, row.hours,
    row.km, row.comments, row.budgetAssignment, row.budgetSourceId, row.budgetAllocationId,
    row.chargeRate, row.mileageChargeRate, row.duplicateDecision, row.duplicateReviewToken]);
}

// Switching to N/A explicitly unassigns all rows; switching back removes that
// classification so the server can revalidate and resolve eligible allocations.
function applyBudgetModeToRows(rows, mode) {
  return rows.map((row) => {
    if (mode === "not_applicable") {
      if (row.budgetAssignment === "unassigned" && row.budgetSourceId == null && row.budgetAllocationId == null) return row;
      return patchImportRow(row, { budgetAssignment: "unassigned", budgetSourceId: null, budgetAllocationId: null });
    }
    return patchImportRow(row, { budgetAssignment: "", budgetSourceId: "", budgetAllocationId: "" });
  });
}

export default function AdminTimesheetImporter({ session, onClose, onImported }) {
  const [fileInfo, setFileInfo] = useState(null);
  const [mapping, setMapping] = useState({});
  const [inputRows, setInputRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [previewValidated, setPreviewValidated] = useState(false);
  const [selectedRows, setSelectedRows] = useState(() => new Set());
  const [completedRows, setCompletedRows] = useState([]);
  const [stage, setStage] = useState("duplicates");
  const [fileInputKey, setFileInputKey] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [filter, setFilter] = useState("all");
  const [sortBy, setSortBy] = useState("date");
  const [done, setDone] = useState(null);
  const [budgetMode, setBudgetMode] = useState("applicable");
  const operationInFlight = useRef(false);

  const headers = useMemo(() => ({ Authorization: `Bearer ${session?.access_token || ""}` }), [session?.access_token]);
  const sourceRows = useMemo(() => mapRawTimesheetRows(fileInfo?.rawRows || [], mapping), [fileInfo, mapping]);
  const sourceByRow = useMemo(() => new Map(sourceRows.map((row) => [row.sourceRow, row])), [sourceRows]);
  const missingMappings = mappingRequired.filter((key) => mapping[key] === "" || mapping[key] === undefined || mapping[key] === null);
  const hasProjectMapping = [mapping.projectName, mapping.projectNumber].some((value) => value !== "" && value !== undefined && value !== null);
  const mappingReady = !missingMappings.length && hasProjectMapping;
  const summary = preview?.summary;
  const duplicateRows = (preview?.rows || []).filter(hasMatchingDuplicate);
  const readyRows = (preview?.rows || []).filter(rowIsReady);
  const unresolvedCount = (preview?.rows || []).filter((row) => !rowIsReady(row) && !isExcluded(row)).length;
  const selectedReadyRows = readyRows.filter((row) => selectedRows.has(row.sourceRow));
  const canImport = previewValidated && selectedReadyRows.length > 0 && !busy;

  const uploadFile = async (file) => {
    if (!file || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy("upload");
    setError("");
    setPreview(null);
    setPreviewValidated(false);
    setSelectedRows(new Set());
    setCompletedRows([]);
    setStage("duplicates");
    setDone(null);
    setBudgetMode("applicable");
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/admin/project-tracker-timesheet-import", { method: "POST", headers, body: form });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not read the timesheet file.");
      setFileInfo(body);
      setMapping(inferTimesheetColumnMap(body.headers || []));
      setInputRows([]);
    } catch (uploadError) {
      setError(uploadError.message || "Could not read the timesheet file.");
    } finally {
      operationInFlight.current = false;
      setBusy("");
    }
  };

  const requestPreview = async (rows) => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy("preview");
    setPreviewValidated(false);
    setError("");
    try {
      const response = await fetch("/api/admin/project-tracker-timesheet-import", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", rows: rows.map(inputRowPayload), fileName: fileInfo?.fileName }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not validate the mapped timesheets.");
      setPreview(body);
      setInputRows(body.rows || rows);
      setSelectedRows((selected) => new Set((body.rows || []).filter((row) => selected.has(row.sourceRow) && rowIsReady(row)).map((row) => row.sourceRow)));
      setPreviewValidated(true);
    } catch (previewError) {
      setError(previewError.message || "Could not validate the mapped timesheets.");
    } finally {
      operationInFlight.current = false;
      setBusy("");
    }
  };

  const makePreview = () => {
    if (!fileInfo || operationInFlight.current) return;
    if (!mappingReady) {
      const missing = missingMappings.map((key) => fieldByKey.get(key)?.label || key);
      if (!hasProjectMapping) missing.push("Project name or project number");
      setError(`Map these fields before previewing: ${[...new Set(missing)].join(", ")}.`);
      return;
    }
    // Rechecking the same mapping must not discard row resolutions or review reasons.
    const originalRows = inputRows.length ? inputRows : sourceRows;
    const rows = budgetMode === "not_applicable" ? applyBudgetModeToRows(originalRows, budgetMode) : originalRows;
    setInputRows(rows);
    requestPreview(rows);
  };

  // `sourceRow` may be a single source row number or "all" (whole-column change).
  const updateRow = (sourceRow, patch) => {
    if (operationInFlight.current) return;
    const current = preview?.rows || inputRows;
    const affects = (row) => sourceRow === "all" || row.sourceRow === sourceRow;
    const next = current.map((row) => affects(row) ? patchImportRow(row, patch) : row);
    setSelectedRows((selected) => new Set([...selected].filter((id) => !current.some((row) => row.sourceRow === id && affects(row)))));
    setInputRows(next);
    setPreview((currentPreview) => currentPreview ? { ...currentPreview, rows: next } : currentPreview);
    requestPreview(next);
  };

  const changeBudgetMode = (mode) => {
    if (operationInFlight.current || mode === budgetMode) return;
    setBudgetMode(mode);
    if (!preview) return;
    const next = applyBudgetModeToRows(preview.rows || [], mode);
    setSelectedRows(new Set());
    setInputRows(next);
    setPreview((currentPreview) => currentPreview ? { ...currentPreview, rows: next } : currentPreview);
    requestPreview(next);
  };

  const excludeMatchingDuplicates = () => {
    if (operationInFlight.current || !preview) return;
    const next = preview.rows.map((row) => hasMatchingDuplicate(row)
      ? { ...row, duplicateDecision: "skip", duplicateReason: "", duplicateReviewToken: "", isSkipped: true }
      : row);
    setSelectedRows((selected) => new Set([...selected].filter((id) => !duplicateRows.some((row) => row.sourceRow === id))));
    setInputRows(next);
    setPreview((current) => current ? { ...current, rows: next } : current);
    requestPreview(next);
  };

  const toggleSelection = (sourceRow) => {
    if (operationInFlight.current) return;
    setSelectedRows((selected) => {
      const next = new Set(selected);
      if (next.has(sourceRow)) next.delete(sourceRow); else next.add(sourceRow);
      return next;
    });
  };

  const importRows = async (sourceRow) => {
    const allRows = preview?.rows || [];
    const rows = sourceRow === undefined ? selectedReadyRows : allRows.filter((row) => row.sourceRow === sourceRow && rowIsReady(row));
    if (!previewValidated || !rows.length || operationInFlight.current) return;
    const submittedIds = new Set(rows.map((row) => row.sourceRow));
    operationInFlight.current = true;
    setBusy("import");
    setError("");
    setPreviewValidated(false);
    let committed = false;
    let remaining = allRows;
    let refreshError = "";
    const post = async (action, payloadRows) => {
      const response = await fetch("/api/admin/project-tracker-timesheet-import", {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ action, rows: payloadRows.map(inputRowPayload), fileName: fileInfo?.fileName, ...(action === "import" ? { selectedOnly: true } : {}) }),
      });
      const body = await response.json().catch(() => ({}));
      return { response, body };
    };
    try {
      // A selected batch has a different file context; check it without changing
      // any reviewed values. The import endpoint and transaction revalidate again.
      const preflight = await post("preview", rows);
      if (!preflight.response.ok) throw new Error(preflight.body.error || "Could not recheck the selected rows.");
      const freshRows = preflight.body.rows || [];
      const freshById = new Map(freshRows.map((row) => [row.sourceRow, row]));
      if (freshRows.length !== rows.length || rows.some((row) => !rowIsReady(freshById.get(row.sourceRow)) || reviewedValues(row) !== reviewedValues(freshById.get(row.sourceRow)))) {
        throw new Error("The selected rows or their duplicate/rate checks changed. Review the refreshed rows before completing them.");
      }
      const result = await post("import", rows);
      if (!result.response.ok) throw new Error(result.body.error || "Could not save the selected entries. Recheck the tracker before retrying.");
      if (result.body.importedCount !== rows.length) throw new Error("The save could not be verified. Reload the tracker and recheck these rows before retrying.");
      committed = true;
      remaining = allRows.filter((row) => !submittedIds.has(row.sourceRow));
      setCompletedRows((current) => [...current, ...rows]);
      setDone(result.body);
      setSelectedRows(new Set());
      setInputRows(remaining);
      setPreview((current) => current ? { ...current, rows: remaining } : current);
      // Refresh the tracker only after a verified commit, even if the remaining
      // preview or callback subsequently fails.
      try { await onImported?.(result.body); } catch {
        refreshError = "Entries were saved, but the tracker could not refresh automatically. Reload the tracker to see the new totals.";
      }
    } catch (importError) {
      setError(importError.message || "Could not save the selected entries. Recheck the tracker before retrying.");
    }
    // Never replace a full review with a selected-only conflict response.
    // Recheck every remaining row against entries committed by this or another admin.
    if (remaining.length) {
      try {
        const refreshed = await post("preview", remaining);
        if (!refreshed.response.ok) throw new Error(refreshed.body.error || "Could not recheck remaining rows.");
        setPreview(refreshed.body);
        setInputRows(refreshed.body.rows || remaining);
        setSelectedRows((selected) => new Set((refreshed.body.rows || []).filter((row) => selected.has(row.sourceRow) && rowIsReady(row)).map((row) => row.sourceRow)));
        setPreviewValidated(true);
      } catch (error) {
        setPreviewValidated(false);
        setError((current) => [current, committed ? "Saved entries are complete, but remaining rows could not be rechecked. Select Preview changes before continuing." : "Recheck the review before retrying.", error.message].filter(Boolean).join(" "));
      }
    } else {
      setPreviewValidated(true);
    }
    if (refreshError) setError((current) => [current, refreshError].filter(Boolean).join(" "));
    operationInFlight.current = false;
    setBusy("");
  };

  const visibleRows = useMemo(() => {
    const rows = [...(preview?.rows || [])].filter((row) => {
      if (filter === "all") return true;
      if (filter === "excluded") return isExcluded(row);
      return rowState(row) === filter;
    });
    const comparators = {
      date: (a, b) => String(a.workDate || "").localeCompare(String(b.workDate || "")) || a.sourceRow - b.sourceRow,
      staff: (a, b) => String(a.staffLabel || a.staffName || "").localeCompare(String(b.staffLabel || b.staffName || "")) || a.sourceRow - b.sourceRow,
      project: (a, b) => String(a.projectLabel || a.projectName || "").localeCompare(String(b.projectLabel || b.projectName || "")) || a.sourceRow - b.sourceRow,
      row: (a, b) => a.sourceRow - b.sourceRow,
    };
    rows.sort(comparators[sortBy] || comparators.date);
    return rows;
  }, [filter, preview?.rows, sortBy]);

  const projectOptions = preview?.projectOptions || [];
  const staffOptions = preview?.staffOptions || [];

  return (
    <section className="ati-panel" aria-label="Bulk timesheet import" aria-busy={Boolean(busy)}>
      <header className="ati-panel__head">
        <div><span className="apt-kicker">Administrator import</span><h4><FileSpreadsheet size={18} /> Weekly timesheet upload</h4><p>Upload, check duplicates, then review and complete individual entries or a selection.</p></div>
        <button type="button" className="ati-close" onClick={onClose} disabled={Boolean(busy)} aria-label="Close timesheet import"><X size={16} /></button>
      </header>
      <div className="ati-safety-notice"><AlertTriangle size={18} /><div><strong>Existing tracker entries are never overwritten.</strong><p>Duplicates match the same project, date, employee, task and hours. Notes and kilometres do not change this match. Correct existing entries in the tracker instead.</p></div></div>
      {error ? <div className="ati-alert" role="alert"><AlertTriangle size={16} /><span>{error}</span></div> : null}
      {done ? <div className="ati-success" role="status"><CheckCircle2 size={18} /><div><strong>Review completed — {done.importedCount} {done.importedCount === 1 ? "entry" : "entries"} saved</strong><span>{formatNumber(done.totalHours || 0)} hours · {formatCharge(done.totalCharge || 0)} charge</span><small>{completedRows.length} entries saved from this file. Check any refresh warning above before continuing.</small></div></div> : null}
      <div className="ati-steps" aria-label="Import steps"><span className={!fileInfo ? "current" : "complete"}>1. Upload file</span><span className={preview && stage === "duplicates" ? "current" : ""}>2. Check duplicates</span><span className={preview && stage === "review" ? "current" : ""}>3. Review &amp; complete</span></div>
      <div className="ati-upload-row">
        <label className="ati-file-button"><Upload size={15} /> {busy === "upload" ? "Reading file…" : fileInfo ? "Choose another file" : "Choose CSV or Excel file"}<input key={fileInputKey} type="file" aria-label="Upload CSV or Excel timesheet" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" disabled={Boolean(busy)} onChange={(event) => uploadFile(event.target.files?.[0])} /></label>
        {fileInfo ? <span className="ati-file-name">{fileInfo.fileName} · {fileInfo.sheetName} · {fileInfo.rawRows?.length || 0} rows</span> : <span className="ati-help">CSV, XLSX or XLS · up to 10 MB and 1,000 data rows</span>}
        {fileInfo ? <button type="button" className="ati-reset" disabled={Boolean(busy)} onClick={() => { setFileInfo(null); setPreview(null); setPreviewValidated(false); setSelectedRows(new Set()); setCompletedRows([]); setStage("duplicates"); setInputRows([]); setDone(null); setError(""); setBudgetMode("applicable"); setFileInputKey((current) => current + 1); }}>Start over</button> : null}
      </div>
      {fileInfo ? <>
        <div className="ati-mapping" aria-label="Map uploaded columns">
          <div className="ati-section-title"><div><strong>Map the source columns</strong><small>Detected headers are preselected. Job# is the primary project match; Client job and Client are verification references. Expenses and vehicle are references only.</small></div><button type="button" className="ati-primary" onClick={makePreview} disabled={Boolean(busy) || !mappingReady || (completedRows.length > 0 && !inputRows.length)}><ArrowDownUp size={14} /> {busy === "preview" ? "Checking rows…" : "Check file"}</button></div>
          <div className="ati-budget-mode"><label htmlFor="ati-budget-mode">Budget allocation for this file</label><select id="ati-budget-mode" value={budgetMode} disabled={Boolean(busy)} onChange={(event) => changeBudgetMode(event.target.value)}><option value="applicable">Applicable</option><option value="not_applicable">N/A</option></select><small>{budgetMode === "not_applicable" ? "N/A hides the budget column; hours and costs still count against the project total." : "Applicable shows the budget column. You can also choose No budget assignment per row."}</small></div>
          <details><summary>Column mapping</summary><div className="ati-map-grid">{TIMESHEET_IMPORT_FIELDS.map((field) => <label key={field.key} className="ati-map-field">{field.label}{field.required ? <b aria-label="required"> *</b> : null}<select value={mapping[field.key] === "" || mapping[field.key] === undefined || mapping[field.key] === null ? "" : String(mapping[field.key])} disabled={Boolean(busy) || completedRows.length > 0} onChange={(event) => { setPreview(null); setPreviewValidated(false); setSelectedRows(new Set()); setInputRows([]); setMapping((current) => ({ ...current, [field.key]: event.target.value === "" ? "" : Number(event.target.value) })); }}><option value="">Not mapped</option>{(fileInfo.headers || []).map((header, index) => <option value={index} key={`${index}-${header}`}>{header}</option>)}</select></label>)}</div></details>
        </div>
        {preview ? <div className="ati-review">
          <div className="ati-summary" aria-label="Import preview summary"><Metric label="Ready" value={readyRows.length} tone="ready" /><Metric label="Duplicates excluded" value={duplicateRows.length} tone="duplicate" /><Metric label="Needs attention" value={unresolvedCount} tone="review" /><Metric label="Saved" value={completedRows.length} /><Metric label="Ready hours" value={`${formatNumber(summary?.totalHours || 0)} h`} /></div>
          {stage === "duplicates" ? <section className="ati-reconciliation" aria-label="Duplicate check"><div className="ati-section-title"><div><strong>Check duplicates</strong><small>Matching tracker entries and repeated file rows are excluded automatically, so they cannot be added twice.</small></div><button type="button" className="ati-primary" disabled={Boolean(busy) || !previewValidated} onClick={() => setStage("review")}>Continue to review</button></div>{duplicateRows.length ? duplicateRows.map((row) => <details className="ati-comparison" key={row.sourceRow}><summary>Row #{row.sourceRow} · {row.staffLabel || row.staffName} · {row.workDate} · {row.activityCategory} · {formatNumber(row.hours)} h — excluded</summary><div className="ati-comparison-body">{row.issues?.map((issue, index) => <p className="ati-issue" key={index}>{issue.message}</p>)}<RowComparison row={row} source={sourceByRow.get(row.sourceRow) || row} sourceByRow={sourceByRow} /></div></details>) : <p>No matching duplicates found. Unmatched or invalid rows still need attention in review.</p>}</section> : <>
            <div className="ati-review-controls"><button type="button" className="ati-reset" disabled={Boolean(busy)} onClick={() => setStage("duplicates")}>Back to duplicate check</button><label>Show<select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All remaining rows</option><option value="ready">Ready</option><option value="review">Needs attention</option><option value="duplicate">Duplicates</option><option value="excluded">Excluded</option></select></label><label>Sort by<select value={sortBy} onChange={(event) => setSortBy(event.target.value)}><option value="date">Date</option><option value="staff">Staff</option><option value="project">Project</option><option value="row">Source row</option></select></label><button type="button" className="ati-primary" onClick={() => importRows()} disabled={!canImport}>{busy === "import" ? "Saving…" : `Review completed (${selectedReadyRows.length} selected)`}</button></div>
            <p className="ati-footnote">Select ready rows to complete them together, or use Review completed on an individual row. Unselected and excluded rows remain available. Project selection applies to every remaining row. A missing confirmed job rate must be resolved in Project Operations.</p>
            <div className="ati-validation-status" role="status" aria-live="polite">{busy ? "Checking or saving — please wait." : !previewValidated ? "Recheck the file before completing rows." : `${readyRows.length} ready · ${unresolvedCount} need attention · ${duplicateRows.length} duplicates excluded`}</div>
            <div className="ati-table-wrap" data-budget-mode={budgetMode} role="region" aria-label="Scrollable timesheet row review" tabIndex={0}><table className="ati-table"><caption className="ati-visually-hidden">Review and complete timesheet entries</caption><thead><tr><th scope="col"><input type="checkbox" aria-label="Select all ready rows" checked={readyRows.length > 0 && selectedReadyRows.length === readyRows.length} disabled={Boolean(busy) || !previewValidated || !readyRows.length} onChange={(event) => setSelectedRows(event.target.checked ? new Set(readyRows.map((row) => row.sourceRow)) : new Set())} /></th><th scope="col">Row / status</th><th scope="col">Date</th><th scope="col">Employee</th><th scope="col">Project<small className="ati-column-note">Choosing a project applies it to every row</small></th><th scope="col">Task / category</th>{budgetMode === "applicable" ? <th scope="col">Budget allocation</th> : null}<th scope="col">Hours</th><th scope="col">Km</th><th scope="col">Notes</th><th scope="col">Charge</th><th scope="col">Action</th></tr></thead><tbody>
              {visibleRows.map((row) => {
                const state = rowState(row), source = sourceByRow.get(row.sourceRow) || row;
                const projectOption = projectOptions.find((project) => project.id === row.projectId);
                const projectCategories = projectOption?.categoryOptions?.length ? projectOption.categoryOptions : row.categoryOptions || [];
                const categories = row.activityCategory && !projectCategories.includes(row.activityCategory) ? [...projectCategories, row.activityCategory] : projectCategories;
                return <tr key={row.sourceRow} className={`ati-row ati-row--${state}`}>
                  <td><input type="checkbox" aria-label={`Select source row ${row.sourceRow}`} checked={selectedRows.has(row.sourceRow)} disabled={Boolean(busy) || !previewValidated || !rowIsReady(row)} onChange={() => toggleSelection(row.sourceRow)} /></td>
                  <td>#{row.sourceRow}<small>{state === "duplicate" ? "Duplicate · excluded" : state === "excluded" ? "Excluded" : state === "ready" ? "Ready" : "Needs attention"}</small>{row.issues?.map((issue, index) => <small className="ati-issue" key={index}>{issue.message}</small>)}</td>
                  <td><input key={`${row.sourceRow}-date-${row.workDate}`} type="date" aria-label={`Work date for source row ${row.sourceRow}`} defaultValue={/^\d{4}-\d{2}-\d{2}$/.test(row.workDate || "") ? row.workDate : ""} disabled={Boolean(busy)} onBlur={(event) => { if (event.target.value !== (row.workDate || "")) updateRow(row.sourceRow, { workDate: event.target.value, budgetAllocationId: "" }); }} /></td>
                  <td><select aria-label={`Staff for source row ${row.sourceRow}`} value={row.staffUserId || ""} disabled={Boolean(busy)} onChange={(event) => updateRow(row.sourceRow, { staffUserId: event.target.value, budgetAllocationId: "" })}><option value="">Choose staff…</option>{staffOptions.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select><small>Source: {sourceValue(source.staffName)}</small></td>
                  <td><select aria-label={`Project for source row ${row.sourceRow}`} value={row.projectId || ""} disabled={Boolean(busy)} onChange={(event) => updateRow("all", { projectId: event.target.value, budgetAllocationId: "" })}><option value="">Choose project…</option>{projectOptions.map((project) => <option key={project.id} value={project.id}>{project.name}{project.projectNumbers?.length ? ` · ${project.projectNumbers.join(", ")}` : ""}</option>)}</select></td>
                  <td><select aria-label={`Activity category for source row ${row.sourceRow}`} value={row.activityCategory || ""} disabled={Boolean(busy) || !categories.length} onChange={(event) => updateRow(row.sourceRow, { activityCategory: event.target.value, budgetAllocationId: "" })}><option value="">Choose category…</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}</select><small>Source: {sourceValue(row.sourceTask || source.activityCategory)}</small></td>
                  {budgetMode === "applicable" ? <td><select aria-label={`Budget allocation for source row ${row.sourceRow}`} value={row.budgetAssignment === "unassigned" ? "unassigned" : (row.allocationOptions || []).some((option) => option.id === row.budgetAllocationId) ? row.budgetAllocationId : ""} disabled={Boolean(busy)} onChange={(event) => updateRow(row.sourceRow, { budgetAssignment: event.target.value === "unassigned" ? "unassigned" : event.target.value ? "assigned" : "", budgetAllocationId: event.target.value === "unassigned" ? null : event.target.value })}><option value="">Choose allocation…</option><option value="unassigned">No budget assignment</option>{(row.allocationOptions || []).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></td> : null}
                  <td><input key={`${row.sourceRow}-hours-${row.hours}`} type="number" min="0.01" max="24" step="0.01" aria-label={`Hours for source row ${row.sourceRow}`} defaultValue={row.hours ?? ""} disabled={Boolean(busy)} onBlur={(event) => { if (String(event.target.value) !== String(row.hours ?? "")) updateRow(row.sourceRow, { hours: event.target.value }); }} /></td>
                  <td><input key={`${row.sourceRow}-km-${row.km}`} type="number" min="0" step="0.01" aria-label={`Kilometres for source row ${row.sourceRow}`} defaultValue={row.km ?? ""} disabled={Boolean(busy)} onBlur={(event) => { if (String(event.target.value) !== String(row.km ?? "")) updateRow(row.sourceRow, { km: event.target.value }); }} /></td>
                  <td><textarea key={`${row.sourceRow}-notes-${row.comments}`} aria-label={`Notes for source row ${row.sourceRow}`} rows={2} defaultValue={row.comments || ""} disabled={Boolean(busy)} onBlur={(event) => { if (event.target.value !== (row.comments || "")) updateRow(row.sourceRow, { comments: event.target.value }); }} /></td>
                  <td>{formatCharge(row.chargeAmount)}<small>{row.chargeRole || "Role unresolved"} · {formatCharge(row.chargeRate)} / h</small></td>
                  <td>{state !== "duplicate" ? <><button type="button" className="ati-apply-review" disabled={Boolean(busy) || !previewValidated || !rowIsReady(row)} onClick={() => importRows(row.sourceRow)}>Review completed</button><button type="button" className="ati-reset" disabled={Boolean(busy)} onClick={() => updateRow(row.sourceRow, { duplicateDecision: row.isSkipped ? "" : "skip", isSkipped: !row.isSkipped })}>{row.isSkipped ? "Include" : "Exclude"}</button></> : <small>Excluded duplicate</small>}</td>
                </tr>;
              })}
              {!visibleRows.length ? <tr><td colSpan={budgetMode === "applicable" ? 12 : 11} className="ati-empty">No remaining rows match this filter.</td></tr> : null}</tbody></table></div>
            <details className="ati-reconciliation"><summary>Weekly hours and charges</summary><Reconciliation summary={summary} groups={preview.reconciliation || []} /></details>
          </>}
        </div> : null}
      </> : null}
    </section>
  );
}

function RowComparison({ row, source, sourceByRow }) {
  const existing = row.possibleDuplicates || [];
  const peers = row.fileOverlaps || [];
  return (
    <details className="ati-comparison">
      <summary>View uploaded source{existing.length ? ` · ${existing.length} existing ${existing.length === 1 ? "entry" : "entries"}` : ""}{peers.length ? ` · ${peers.length} file ${peers.length === 1 ? "peer" : "peers"}` : ""}</summary>
      <div className="ati-comparison-body">
        <div className="ati-comparison-entry ati-comparison-entry--upload"><strong>Uploaded source · row #{row.sourceRow}</strong><EntryDetails date={source.workDate} staff={source.staffName} category={source.sourceTask || source.activityCategory} hours={source.hours} km={source.km} comments={source.comments} /><small>Client: {sourceValue(source.clientName)} · Job#: {sourceValue(source.projectNumber)} · Client job: {sourceValue(source.projectName)}</small><small>Expenses: {sourceValue(source.expenses)} · Vehicle: {sourceValue(source.vehicle)} · Not charged</small>{String(source.workDate ?? "") !== String(row.workDate ?? "") || (source.sourceTask || source.activityCategory) !== row.activityCategory ? <small>Reviewed date: {sourceValue(row.workDate)} · Canonical category: {sourceValue(row.activityCategory)}</small> : null}</div>
        {existing.map((entry, index) => <div className="ati-comparison-entry" key={entry.id || index}><strong>Existing tracker entry</strong><EntryDetails date={entry.workDate} staff={entry.staffLabel} category={entry.activityCategory} hours={entry.hours} km={entry.km} comments={entry.comments} /><small>Source: {entry.enteredByAdmin === true ? "Administrator-entered" : entry.enteredByAdmin === false ? "Staff-entered" : "Entry source not supplied"} · Updated: {formatUpdatedAt(entry.updatedAt)}</small></div>)}
        {peers.map((peer, index) => {
          const peerSource = sourceByRow.get(peer.sourceRow);
          return <div className="ati-comparison-entry" key={`${peer.sourceRow}-${index}`}><strong>Uploaded file peer · row #{peer.sourceRow}</strong><EntryDetails date={peerSource?.workDate || row.workDate} staff={peerSource?.staffName || row.staffLabel || row.staffName} category={peer.activityCategory} hours={peer.hours} km={peer.km} comments={peer.comments} /><small>Source: same uploaded file — review this row separately.</small></div>;
        })}
        {!existing.length && !peers.length ? <small>No overlap details were returned for this row.</small> : null}
      </div>
    </details>
  );
}

function EntryDetails({ date, staff, category, hours, km, comments }) {
  return <><dl className="ati-entry-details"><div><dt>Date</dt><dd>{sourceValue(date)}</dd></div><div><dt>Staff</dt><dd>{sourceValue(staff)}</dd></div><div><dt>Task / category</dt><dd>{sourceValue(category)}</dd></div><div><dt>Hours / km</dt><dd>{sourceValue(hours)} h · {sourceValue(km)} km</dd></div></dl><p className="ati-entry-comment"><b>Comments:</b> {sourceValue(comments)}</p></>;
}

function Reconciliation({ summary, groups = [] }) {
  return (
    <section className="ati-reconciliation" aria-label="Weekly hours reconciliation">
      <div className="ati-section-title"><div><strong>Weekly hours reconciliation</strong><small>Existing tracker hours + new included hours = resulting week hours. Uploaded exclusions do not change existing hours.</small></div><span className="ati-reconciliation-charge"><small>New labour and mileage charges</small><strong>{formatCharge(summary?.totalCharge || 0)}</strong></span></div>
      <div className="ati-reconciliation-wrap" role="region" aria-label="Scrollable weekly hours reconciliation" tabIndex={0}>
        <table className="ati-reconciliation-table">
          <caption className="ati-visually-hidden">Existing, uploaded, new included, excluded and resulting hours grouped by staff, project and week</caption>
          <thead><tr><th scope="col">Staff</th><th scope="col">Project</th><th scope="col">Week starting</th><th scope="col">Existing h</th><th scope="col">Uploaded h</th><th scope="col">New included h</th><th scope="col">Excluded h</th><th scope="col">Resulting h</th></tr></thead>
          <tbody>{groups.map((group, index) => <tr key={`${group.staffLabel}-${group.projectLabel}-${group.weekStart}-${index}`}><th scope="row">{group.staffLabel || "Unresolved staff"}</th><td>{group.projectLabel || "Unresolved project"}</td><td>{group.weekStart || "Unresolved week"}</td><td>{formatNumber(group.existingHours)}</td><td>{formatNumber(group.uploadHours)}</td><td className="ati-reconciliation-new">{formatNumber(group.newHours)}</td><td>{formatNumber(group.excludedHours)}</td><td className="ati-reconciliation-result">{formatNumber(group.resultingHours)}</td></tr>)}{!groups.length ? <tr><td colSpan="8" className="ati-empty">No weekly reconciliation groups are available yet.</td></tr> : null}</tbody>
        </table>
      </div>
      <p className="ati-footnote">Charges include labour and configured mileage. Expenses and vehicle values are reference only.</p>
    </section>
  );
}

function Metric({ label, value, tone = "" }) {
  return <div className={`ati-metric ${tone}`}><small>{label}</small><strong>{value}</strong></div>;
}
