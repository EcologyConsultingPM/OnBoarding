"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardList, Plus, Printer, RefreshCw, Save } from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import { useUnsavedGuard } from "../lib/useUnsavedGuard";
import { STAFF_INDUCTION_TEMPLATE } from "../lib/staffInductionTemplate.mjs";
import { buildStaffInductionHtml } from "../lib/staffInductionPrint.mjs";
import { GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL } from "../lib/generalEcologicalSwmsTemplate";
import styles from "./AdminStaffInduction.module.css";

const ENDPOINT = "/api/admin/induction-checklists";
const PAGE_SIZE = 50;
const EMPTY_CREATE = { employee_name: "", position: "", commencement_date: "", staff_user_id: "" };
const ITEMS = STAFF_INDUCTION_TEMPLATE.phases.flatMap((phase) =>
  phase.sections.flatMap((section) => section.items)
);

function editableRecord(record) {
  const answers = {};
  for (const item of ITEMS) {
    const answer = record?.answers?.[item.id] || {};
    answers[item.id] = {
      done: answer.done === true,
      date: typeof answer.date === "string" ? answer.date : null,
      notes: typeof answer.notes === "string" ? answer.notes : "",
      link: typeof answer.link === "string" ? answer.link : "",
    };
  }
  return {
    employee_name: record?.employee_name || "",
    position: record?.position || "",
    commencement_date: record?.commencement_date || "",
    answers,
  };
}

function countItems(items, answers) {
  return items.reduce((count, item) => count + (answers?.[item.id]?.done === true ? 1 : 0), 0);
}

function httpsLink(value) {
  if (!value) return true;
  if (value.length > 2048 || /[\s\u0000-\u001f\u007f]/u.test(value) || !/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}

function validDate(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}

function validEmployeeDetails(details) {
  return details.employee_name.trim() && [...details.employee_name].length <= 160 && [...details.position].length <= 160 &&
    !/[\u0000-\u001f\u007f]/.test(details.employee_name + details.position) && validDate(details.commencement_date);
}

function safeError(status, fallback) {
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "Administrator access is required to use this checklist.";
  if (status === 404) return "This checklist could not be found. Refresh the list and try again.";
  if (status === 400 || status === 422) return "Please check the details you entered and try again.";
  return fallback;
}

async function requestJson(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(safeError(response.status, "The request could not be completed. Please try again."));
    error.status = response.status;
    error.code = body.code;
    throw error;
  }
  return body;
}

function validRecord(record) {
  return record && typeof record.id === "string" && record.version != null;
}

function formatDate(value) {
  if (!value) return "Not set";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "Not set";
}

export default function AdminStaffInduction({ onDirtyChange }) {
  const { session, loading: authLoading } = useAuth();
  const token = session?.access_token;
  const [records, setRecords] = useState([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [staff, setStaff] = useState([]);
  const [staffError, setStaffError] = useState("");
  const [mode, setMode] = useState("empty");
  const [createForm, setCreateForm] = useState(EMPTY_CREATE);
  const [savedRecord, setSavedRecord] = useState(null);
  const [draft, setDraft] = useState(null);
  const [baseline, setBaseline] = useState("");
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [printError, setPrintError] = useState("");
  const listRequest = useRef(0);
  const recordRequest = useRef(0);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;

  const dirty = mode === "create"
    ? Object.values(createForm).some((value) => Boolean(value))
    : mode === "edit" && draft != null && JSON.stringify(draft) !== baseline;
  useUnsavedGuard(dirty);
  useEffect(() => { onDirtyChangeRef.current?.(Boolean(dirty)); }, [dirty, onDirtyChange]);
  useEffect(() => () => { recordRequest.current += 1; onDirtyChangeRef.current?.(false); }, []);
  const busy = saving || loadingRecord;
  const totalDone = useMemo(() => countItems(ITEMS, draft?.answers), [draft]);

  const loadRecords = useCallback(async (nextOffset = 0) => {
    if (!token) return;
    const request = ++listRequest.current;
    setListLoading(true);
    setListError("");
    try {
      const data = await requestJson(`${ENDPOINT}?limit=${PAGE_SIZE}&offset=${nextOffset}`, token);
      if (request !== listRequest.current) return;
      if (!Array.isArray(data.records)) throw new Error("Invalid list response");
      setRecords((previous) => nextOffset === 0 ? data.records : [...previous, ...data.records.filter((record) => !previous.some((item) => item.id === record.id))]);
      setOffset(nextOffset + data.records.length);
      setHasMore(Boolean(data.hasMore));
    } catch (failure) {
      if (request === listRequest.current) setListError(failure.status ? failure.message : "Could not load checklists. Check your connection and try again.");
    } finally {
      if (request === listRequest.current) setListLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) {
      listRequest.current += 1;
      recordRequest.current += 1;
      setRecords([]);
      setStaff([]);
      setListLoading(false);
      setLoadingRecord(false);
      setSaving(false);
      setMode("empty");
      setSavedRecord(null);
      setDraft(null);
      setCreateForm(EMPTY_CREATE);
      return undefined;
    }
    loadRecords(0);
    let cancelled = false;
    setStaffError("");
    requestJson("/api/admin/staff?directoryOnly=true", token)
      .then((data) => {
        if (cancelled) return;
        if (!Array.isArray(data.staff)) throw new Error("Invalid staff response");
        setStaff(data.staff);
      })
      .catch(() => {
        if (!cancelled) { setStaff([]); setStaffError("Staff accounts could not be loaded. You can still create a checklist using a name only."); }
      });
    return () => { cancelled = true; listRequest.current += 1; };
  }, [token, loadRecords]);

  const discardConfirmed = () => !dirty || window.confirm("You have unsaved changes. Discard them and continue?");

  const startCreate = () => {
    if (busy || mode === "create") return;
    if (!discardConfirmed()) return;
    setCreateForm(EMPTY_CREATE);
    setSavedRecord(null);
    setDraft(null);
    setConflict(false);
    setError("");
    setNotice("");
    setMode("create");
  };

  const openRecord = async (id, forceReload = false) => {
    if (!token || busy || (!forceReload && mode === "edit" && savedRecord?.id === id)) return;
    if (!discardConfirmed()) return;
    const request = ++recordRequest.current;
    setLoadingRecord(true);
    setError("");
    setNotice("");
    try {
      const data = await requestJson(`${ENDPOINT}?id=${encodeURIComponent(id)}`, token);
      if (request !== recordRequest.current) return;
      if (!validRecord(data.record)) throw new Error("Invalid record response");
      const next = editableRecord(data.record);
      setSavedRecord(data.record);
      setDraft(next);
      setBaseline(JSON.stringify(next));
      setCreateForm(EMPTY_CREATE);
      setConflict(false);
      setMode("edit");
      if (forceReload) setNotice("Latest saved checklist loaded.");
    } catch (failure) {
      if (request === recordRequest.current) setError(failure.status ? failure.message : "Could not load the checklist. Your current changes have been kept.");
    } finally {
      if (request === recordRequest.current) setLoadingRecord(false);
    }
  };

  const createRecord = async (event) => {
    event.preventDefault();
    if (!token || busy) return;
    if (!createForm.employee_name.trim()) { setError("Enter the employee name before creating the checklist."); return; }
    if (!validEmployeeDetails(createForm)) { setError("Check that the name and position contain no control characters and the commencement date is valid."); return; }
    const request = ++recordRequest.current;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await requestJson(ENDPOINT, token, {
        method: "POST",
        body: JSON.stringify({
          action: "create",
          employee_name: createForm.employee_name.trim(),
          position: createForm.position.trim(),
          commencement_date: createForm.commencement_date || null,
          staff_user_id: createForm.staff_user_id || null,
        }),
      });
      if (request !== recordRequest.current) return;
      if (!validRecord(data.record)) throw new Error("Invalid record response");
      const next = editableRecord(data.record);
      setSavedRecord(data.record);
      setDraft(next);
      setBaseline(JSON.stringify(next));
      setCreateForm(EMPTY_CREATE);
      setMode("edit");
      setConflict(false);
      setNotice("Checklist created. Record your checks and save your changes.");
      loadRecords(0);
    } catch (failure) {
      if (request === recordRequest.current) setError(failure.status ? failure.message : "Could not confirm that the checklist was created. Refresh the list before trying again to avoid a duplicate.");
    } finally { if (request === recordRequest.current) setSaving(false); }
  };

  const saveRecord = async (event) => {
    event.preventDefault();
    if (!token || !draft || !savedRecord || busy || conflict || !dirty) return;
    if (!draft.employee_name.trim()) { setError("Enter the employee name before saving."); return; }
    if (!validEmployeeDetails(draft)) { setError("Check that the name and position contain no control characters and the commencement date is valid."); return; }
    const badDate = ITEMS.find((item) => !validDate(draft.answers[item.id].date));
    if (badDate) { setError(`Enter a valid date or leave it blank for “${badDate.title}”.`); return; }
    const badNotes = ITEMS.find((item) => [...draft.answers[item.id].notes].length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(draft.answers[item.id].notes));
    if (badNotes) { setError(`Check the notes for “${badNotes.title}”: use no more than 2,000 characters and no control characters.`); return; }
    const badLink = ITEMS.find((item) => !httpsLink(draft.answers[item.id].link));
    if (badLink) { setError(`Use a full https:// link without spaces or credentials, or leave the link blank for “${badLink.title}”.`); return; }
    if (new TextEncoder().encode(JSON.stringify(draft.answers)).length > 100 * 1024) { setError("The checklist notes and links are too large to save. Please shorten them and try again."); return; }
    const request = ++recordRequest.current;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await requestJson(ENDPOINT, token, {
        method: "POST",
        body: JSON.stringify({
          action: "save", id: savedRecord.id, version: savedRecord.version,
          employee_name: draft.employee_name.trim(), position: draft.position.trim(),
          commencement_date: draft.commencement_date || null, answers: draft.answers,
        }),
      });
      if (request !== recordRequest.current) return;
      if (!validRecord(data.record)) throw new Error("Invalid record response");
      const next = editableRecord(data.record);
      setSavedRecord(data.record);
      setDraft(next);
      setBaseline(JSON.stringify(next));
      setNotice("Checklist saved.");
      loadRecords(0);
    } catch (failure) {
      if (request !== recordRequest.current) return;
      if (failure.status === 409) {
        setConflict(true);
        setError(failure.code === "TEMPLATE_VERSION_MISMATCH"
          ? "This checklist uses a different template version and cannot be saved here. Your edits have not been saved; contact an administrator."
          : "This checklist changed since you opened it. Your edits have not been saved. Copy any changes you need, then reload the latest saved record before editing again.");
      } else {
        setError(failure.status ? failure.message : "Could not confirm that your changes were saved. Your edits are still shown; reload the latest record before retrying if the connection was interrupted.");
      }
    } finally { if (request === recordRequest.current) setSaving(false); }
  };

  const updateAnswer = (id, field, value) => {
    setDraft((current) => ({ ...current, answers: { ...current.answers, [id]: { ...current.answers[id], [field]: value } } }));
    setNotice("");
  };

  const printChecklist = (record) => {
    setPrintError("");
    const popup = window.open("", "_blank");
    if (!popup) { setPrintError("Allow pop-ups to print or save the checklist as PDF."); return; }
    popup.opener = null;
    try {
      const logoUrl = GENERAL_ECOLOGICAL_SWMS_LOGO_DATA_URL;
      popup.document.open();
      popup.document.write(buildStaffInductionHtml(STAFF_INDUCTION_TEMPLATE, record, logoUrl));
      popup.document.close();
      const printButton = popup.document.getElementById("print-button");
      if (!printButton) throw new Error("Print control missing");
      printButton.addEventListener("click", () => popup.print());
      popup.focus();
    } catch {
      popup.close();
      setPrintError("Could not open the print preview. Please try again.");
    }
  };

  return (
    <section className={styles.root} aria-label="Admin staff induction checklist">
      <header className={styles.hero}>
        <div>
          <p className={styles.eyebrow}><ClipboardList size={15} aria-hidden="true" /> People &amp; culture · administration</p>
          <h2>Staff induction checklist</h2>
          <p>Keep an administrative record of induction checks, from before day one through the first 90 days.</p>
        </div>
        <div className={styles.heroActions}>
          <button type="button" onClick={() => printChecklist(null)}><Printer size={16} aria-hidden="true" /> Print blank</button>
          <button type="button" className={styles.primary} onClick={startCreate} disabled={!token || busy || mode === "create"}><Plus size={16} aria-hidden="true" /> New checklist</button>
        </div>
      </header>
      <div className={styles.explainer}>
        <strong>Separate admin record</strong>
        <span>This checklist is separate from the staff member’s My Onboarding progress. A tick records an administrative check only; it is not an outcome, approval or signature.</span>
      </div>
      {printError && <p className={styles.error} role="alert">{printError}</p>}
      {!token && <p className={styles.state} role="status">{authLoading ? "Checking your session…" : "Sign in with an administrator account to manage checklists."}</p>}
      {token && <div className={styles.workspace}>
        <aside className={styles.sidebar} aria-label="Checklist records">
          <div className={styles.listHeading}>
            <div><h3>Checklists</h3><p>Open a saved record to continue.</p></div>
            <button type="button" className={styles.iconButton} onClick={() => loadRecords(0)} disabled={listLoading} aria-label="Refresh checklist list" title="Refresh checklist list"><RefreshCw size={16} aria-hidden="true" /></button>
          </div>
          {listError && <p className={styles.error} role="alert">{listError}</p>}
          {listLoading && records.length === 0 && <p className={styles.state} role="status">Loading checklists…</p>}
          {!listLoading && !listError && records.length === 0 && <p className={styles.state}>No checklists yet. Create one to get started.</p>}
          {records.length > 0 && <ul className={styles.records}>
            {records.map((record) => <li key={record.id}>
              <button type="button" className={mode === "edit" && savedRecord?.id === record.id ? styles.selectedRecord : ""} onClick={() => openRecord(record.id)} disabled={busy} aria-current={mode === "edit" && savedRecord?.id === record.id ? "true" : undefined}>
                <strong>{record.employee_name || "Unnamed employee"}</strong>
                <span>{record.position || "Position not set"}</span>
                <small>Commencement: {formatDate(record.commencement_date)}</small>
              </button>
            </li>)}
          </ul>}
          {hasMore && <button type="button" className={styles.loadMore} onClick={() => loadRecords(offset)} disabled={listLoading}>{listLoading ? "Loading…" : "Load more"}</button>}
        </aside>
        <div className={styles.content}>
          {staffError && <p className={styles.error} role="alert">{staffError}</p>}
          {error && <div className={styles.error} role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{error}</span></div>}
          {notice && <p className={styles.notice} role="status"><CheckCircle2 size={16} aria-hidden="true" /> {notice}</p>}
          {loadingRecord && <p className={styles.state} role="status">Loading checklist…</p>}
          {mode === "empty" && !loadingRecord && <div className={styles.empty}><ClipboardList size={30} aria-hidden="true" /><h3>Select or create a checklist</h3><p>Choose a saved record from the list, or start a new checklist for an employee who may not yet have a staff account.</p></div>}
          {mode === "create" && <form onSubmit={createRecord} noValidate>
            <div className={styles.editorHeading}><div><p className={styles.kicker}>New record</p><h3>Create a checklist</h3><p>Enter the employee’s details. A staff account is optional.</p></div><span className={dirty ? styles.unsaved : styles.saved}>{dirty ? "Unsaved details" : "New checklist"}</span></div>
            <fieldset className={styles.createPanel} disabled={busy}>
              <div className={styles.detailsGrid}>
                <label>Employee name <span className={styles.required}>(required)</span><input required maxLength={160} value={createForm.employee_name} onChange={(e) => setCreateForm({ ...createForm, employee_name: e.target.value })} autoComplete="off" /></label>
                <label>Position <span className={styles.optional}>(optional)</span><input maxLength={160} value={createForm.position} onChange={(e) => setCreateForm({ ...createForm, position: e.target.value })} /></label>
                <label>Commencement date <span className={styles.optional}>(optional)</span><input type="date" value={createForm.commencement_date} onChange={(e) => setCreateForm({ ...createForm, commencement_date: e.target.value })} /></label>
                <label>Link a staff account <span className={styles.optional}>(optional)</span><select value={createForm.staff_user_id} onChange={(e) => setCreateForm({ ...createForm, staff_user_id: e.target.value })}><option value="">No account linked</option>{staff.map((person) => <option key={person.id} value={person.id}>{person.name || person.email}{person.email && person.name && person.name !== person.email ? ` (${person.email})` : ""}{person.active === false ? " · inactive" : ""}</option>)}</select></label>
              </div>
              <p className={styles.hint}>The employee name is entered separately. Linking an account does not change My Onboarding progress.</p>
              <div className={styles.formActions}><button type="submit" className={styles.primary}>{saving ? "Creating…" : "Create checklist"}</button></div>
            </fieldset>
          </form>}
          {mode === "edit" && draft && savedRecord && <form onSubmit={saveRecord} noValidate>
            <div className={styles.editorHeading}>
              <div><p className={styles.kicker}>Admin checklist</p><h3>{draft.employee_name || "Employee checklist"}</h3><p>Make changes below, then save them explicitly.</p></div>
              <span className={dirty ? styles.unsaved : styles.saved} role="status">{dirty ? "Unsaved changes" : "All changes saved"}</span>
            </div>
            {conflict && <div className={styles.conflict}><strong>Newer version available</strong><p>Reloading replaces your unsaved edits with the latest saved record.</p><button type="button" disabled={busy} onClick={() => openRecord(savedRecord.id, true)}><RefreshCw size={15} aria-hidden="true" /> Reload latest record</button></div>}
            <fieldset className={styles.editorFields} disabled={busy}>
              <div className={styles.employeePanel}>
                <div className={styles.sectionHeading}><div><h4>Employee details</h4><p>These details identify this admin record.</p></div></div>
                <div className={styles.detailsGrid}>
                  <label>Employee name <span className={styles.required}>(required)</span><input required maxLength={160} value={draft.employee_name} onChange={(e) => { setDraft({ ...draft, employee_name: e.target.value }); setNotice(""); }} /></label>
                  <label>Position <span className={styles.optional}>(optional)</span><input maxLength={160} value={draft.position} onChange={(e) => { setDraft({ ...draft, position: e.target.value }); setNotice(""); }} /></label>
                  <label>Commencement date <span className={styles.optional}>(optional)</span><input type="date" value={draft.commencement_date} onChange={(e) => { setDraft({ ...draft, commencement_date: e.target.value }); setNotice(""); }} /></label>
                </div>
                <p className={styles.hint}>{savedRecord.staff_user_id ? `Linked staff account: ${staff.find((person) => person.id === savedRecord.staff_user_id)?.name || "linked account"}.` : "No staff account linked."} Account linking is set when the checklist is created.</p>
              </div>
              <div className={styles.progressPanel}>
                <div><p className={styles.kicker}>Checklist progress</p><strong>{totalDone} of {ITEMS.length} checks recorded</strong></div>
                <progress value={totalDone} max={ITEMS.length} aria-label={`Overall checks recorded: ${totalDone} of ${ITEMS.length}`} />
              </div>
              <div className={styles.phases}>
                {STAFF_INDUCTION_TEMPLATE.phases.map((phase, index) => {
                  const phaseItems = phase.sections.flatMap((section) => section.items);
                  const phaseDone = countItems(phaseItems, draft.answers);
                  return <details key={phase.id} className={styles.phase} open={index === 0}>
                    <summary><span className={styles.phaseNumber}>{String(index + 1).padStart(2, "0")}</span><span className={styles.phaseTitle}><strong>{phase.title}</strong>{phase.subtitle && <small>{phase.subtitle}</small>}</span><span className={styles.count}>{phaseDone} / {phaseItems.length} checked</span></summary>
                    <div className={styles.phaseBody}>
                      {phase.sections.map((section) => <section className={styles.taskSection} key={section.id}>
                        <div className={styles.sectionHeading}><h4>{section.title}</h4><span>{countItems(section.items, draft.answers)} / {section.items.length} checked</span></div>
                        {section.items.map((item) => {
                          const answer = draft.answers[item.id];
                          const context = `${item.title}, ${section.title}, ${phase.title}`;
                          return <div className={styles.task} key={item.id}>
                            <label className={styles.checkLabel}><input type="checkbox" aria-label={`Record check for ${context}`} checked={answer.done} onChange={(e) => updateAnswer(item.id, "done", e.target.checked)} /><span>{item.title}</span></label>
                            <div className={styles.taskFields}>
                              <label>Date <span className={styles.optional}>(optional)</span><input type="date" aria-label={`Date for ${context}`} value={answer.date || ""} onChange={(e) => updateAnswer(item.id, "date", e.target.value || null)} /></label>
                              <label>Notes <span className={styles.optional}>(optional)</span><textarea aria-label={`Notes for ${context}`} rows={2} maxLength={2000} value={answer.notes} onChange={(e) => updateAnswer(item.id, "notes", e.target.value)} /></label>
                              <label>HTTPS link <span className={styles.optional}>(optional)</span><input type="url" maxLength={2048} aria-label={`HTTPS link for ${context}`} placeholder="https://" value={answer.link} onChange={(e) => updateAnswer(item.id, "link", e.target.value)} /></label>
                            </div>
                          </div>;
                        })}
                      </section>)}
                    </div>
                  </details>;
                })}
              </div>
            </fieldset>
            <div className={styles.saveBar}>
              <div><strong>{dirty ? "You have unsaved changes" : "Saved record"}</strong><p>{conflict ? "Reload the latest version before saving." : dirty ? "Save before printing this record or switching to another." : "Print uses the last saved version."}</p></div>
              <div className={styles.formActions}>
                <button type="button" onClick={() => printChecklist(savedRecord)} disabled={busy || dirty || conflict}><Printer size={16} aria-hidden="true" /> Print saved</button>
                <button type="submit" className={styles.primary} disabled={busy || !dirty || conflict}><Save size={16} aria-hidden="true" /> {saving ? "Saving…" : "Save changes"}</button>
              </div>
            </div>
          </form>}
        </div>
      </div>}
    </section>
  );
}
