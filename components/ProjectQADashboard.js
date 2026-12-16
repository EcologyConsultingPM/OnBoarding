"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, Clock3, ExternalLink, FileCheck2, FileText, FolderOpen, History, Info, ListChecks, LockKeyhole, MessageSquare, Plus, RefreshCw, Search, Settings2, ShieldCheck, ShieldAlert, Users, X } from "lucide-react";
import { PROJECT_SOURCES_CHANGED, signalProjectSourceChange } from "../lib/projectSourceSignals";
import { useAuth } from "../lib/AuthProvider";
import catalogue from "../lib/qa/catalogue.json";
import { qaConfigurationSummary, qaCurrentActions } from "../lib/qa/configuration.mjs";
import { ESTABLISHMENT_REGULATORY_TASK, REGULATORY_CONSIDERATIONS, ANIMAL_ETHICS_EVIDENCE } from "../lib/qa/regulatory.mjs";
import styles from "./ProjectQADashboard.module.css";
import DeliverableQAWorkspace from "./DeliverableQAWorkspace";

const accepted = ["approved", "closed"];
const labels = {
  assigned: "Assigned",
  in_progress: "In progress",
  submitted: "Submitted for review",
  resubmitted: "Resubmitted",
  review_in_progress: "Review in progress",
  amendments_required: "Amendments required",
  awaiting_approval: "Awaiting approval",
  approved: "Approved",
  closed: "Closed",
  na_proposed: "N/A proposed",
  na_approved: "N/A authorised",
  not_started: "Not started",
  active: "Active",
  blocked: "Blocked",
  complete: "Complete",
};

const staffList = value => Array.isArray(value) ? value : value && typeof value === "object" ? Object.values(value) : [];
const statusLabel = value => labels[value] || String(value || "Not recorded").replaceAll("_", " ");
const staffIsAccepted = task => accepted.includes(task?.status);

function SmallStatus({ value }) {
  const tone = ["approved", "closed", "na_approved", "complete"].includes(value)
    ? "green"
    : ["blocked", "amendments_required", "critical", "major"].includes(value)
      ? "red"
      : ["awaiting_approval", "na_proposed", "pending"].includes(value)
        ? "amber"
    : ["assigned", "in_progress", "submitted", "resubmitted", "review_in_progress", "active"].includes(value)
          ? "blue"
          : "";
  return <span className={`${styles.status} ${styles[tone] || ""}`}>{statusLabel(value)}</span>;
}

function Metric({ icon: Icon, value, label, hint, alert }) {
  return <div className={`${styles.staffMetric} ${alert ? styles.staffMetricAlert : ""}`}>
    <Icon size={17} aria-hidden="true" />
    <strong>{value}</strong>
    <span>{label}</span>
    <small>{hint}</small>
  </div>;
}

function StaffQAOverview({
  project,
  workspace,
  tasks,
  summary,
  personalRows,
  events,
  issues,
  today,
  loading,
  procedureBusy,
  onRefresh,
  onDownloadProcedure,
  onOpenAction,
  onOpenDate,
  onOpenGovernance,
  regulatoryRoles,
  onSetTab,
  onSetStage,
  onApplicability,
}) {
  const nextActions = staffList(personalRows).slice(0, 6);
  const nextDates = staffList(events).filter(event => event.date && !staffIsAccepted(event)).slice(0, 4);
  const openIssues = staffList(issues).filter(issue => !issue.verifiedAt);
  const stageRows = catalogue.stages.map(stage => {
    const stageTasks = tasks.filter(task => task.stageId === stage.id);
    const applicable = stageTasks.filter(task => task.status !== "na_approved");
    const complete = applicable.filter(isAccepted).length;
    return { ...stage, total: applicable.length, complete, percent: applicable.length ? Math.round(complete / applicable.length * 100) : 0 };
  });
  const activeStageIndex = stageRows.findIndex(stage => stage.total > stage.complete);
  stageRows.forEach((stage, index) => {
    stage.status = stage.total > 0 && stage.complete === stage.total ? "complete" : activeStageIndex === -1 || index === activeStageIndex ? "active" : "blocked";
  });
  const firstName = project?.name || "Selected project";

  return <div className={styles.staffOverview}>
    <aside className={styles.staffRail} aria-label="Project QA navigation">
      <div className={styles.staffRailBrand}><img src="/ec-qa-logo.png" alt="Ecology Consulting" /><span>Internal QA</span></div>
      <div className={styles.staffRailProject}><span>PROJECT</span><strong>{firstName}</strong><small>{project?.project_number || project?.projectNumber || "Project number not recorded"}</small></div>
      <nav>
        <button type="button" className={styles.staffRailActive}><ClipboardCheck size={16} />Overview</button>
        <button type="button" onClick={() => onSetTab("stages")}><FileCheck2 size={16} />QA stages</button>
        <button type="button" onClick={() => onSetTab("reviews")}><Users size={16} />Reviews & approvals{summary.reviews + summary.approvals > 0 && <b>{summary.reviews + summary.approvals}</b>}</button>
        <button type="button" onClick={() => onSetTab("fieldwork")}><CheckCircle2 size={16} />Fieldwork readiness</button>
        <button type="button" onClick={() => onSetTab("dates")}><CalendarDays size={16} />QA dates</button>
        <button type="button" onClick={() => onSetTab("audit")}><FileText size={16} />Audit history</button>
      </nav>
      <button type="button" className={styles.staffRailLink} onClick={onOpenGovernance}><Users size={15} />Governance & delegations<ArrowRight size={13} /></button>
    </aside>

    <main className={styles.staffMain}>
      <header className={styles.staffHeader}>
        <div><p className={styles.eyebrow}>Staff workspace / Project QA</p><h1>{firstName}</h1><p>Independent review, named authority and retained decisions in one place.</p></div>
        <div className={styles.actions}>{workspace?.qaApplicability?.review?.status === "pending" && <button type="button" className={styles.button} onClick={onApplicability} disabled={loading}><ShieldCheck size={14} />Review QA plan N/A</button>}<button type="button" className={styles.button} onClick={onDownloadProcedure} disabled={procedureBusy}><FileText size={14} />{procedureBusy ? "Downloading…" : "QA procedure"}</button><button type="button" className={styles.button} onClick={onRefresh} disabled={loading}><RefreshCw size={14} />Refresh</button></div>
      </header>
      {workspace?.qaApplicability && workspace.qaApplicability.status !== "applicable" && <p className={styles.notice}>Whole QA plan: not applicable · {workspace.qaApplicability.request?.reason || "Reason retained in the audit history"}. Individual QA records remain retained.</p>}
      {workspace?.qaApplicability?.review?.status === "pending" && <p className={styles.notice}>QA plan disposition awaiting independent review. Existing QA records remain in place.</p>}

      <section className={styles.staffHero} aria-label="Project QA completion">
        <div><span className={styles.eyebrow}>QA completion</span><strong>{summary.percentage}%</strong><p>{summary.accepted} of {summary.total} applicable controls accepted · {summary.naApproved} authorised N/A</p></div>
        <div className={styles.staffProgress}><span style={{ width: `${Math.min(100, Math.max(0, summary.percentage))}%` }} /></div>
        <div className={styles.staffHeroMeta}><span>Workspace v{workspace?.version || "—"}</span><span>Last saved server-side</span></div>
      </section>

      <section className={styles.staffMetrics} aria-label="QA summary">
        <Metric icon={ClipboardCheck} value={summary.mandatory} label="Mandatory outstanding" hint="Acceptance still required" alert={summary.mandatory > 0} />
        <Metric icon={Clock3} value={summary.overdue} label="Overdue tasks" hint={`As at ${today}`} alert={summary.overdue > 0} />
        <Metric icon={FileCheck2} value={summary.reviews} label="Pending reviews" hint="Independent technical review" />
        <Metric icon={ShieldAlert} value={summary.blockers} label="Blocking issues" hint="Major or critical, unverified" alert={summary.blockers > 0} />
      </section>

      <div className={styles.staffContentGrid}>
        <section className={styles.staffPanel}>
          <div className={styles.panelHeading}><div><h2>Your next actions</h2><p>Only current, permission-checked actions for your signed-in identity.</p></div><button type="button" className={styles.linkButton} onClick={() => onSetTab("reviews")}>View all <ArrowRight size={13} /></button></div>
          {nextActions.length ? <div className={styles.staffActionList}>{nextActions.map(item => <button type="button" className={styles.staffAction} key={`${item.kind}:${item.id}:${item.version}`} onClick={() => onOpenAction(item)}><span className={styles.staffActionIcon}><FileCheck2 size={15} /></span><span><strong>{item.title}</strong><small>{item.kind} · {item.id} · {statusLabel(item.phase)}</small></span><span className={styles.staffActionEnd}><SmallStatus value={item.status} /><ArrowRight size={14} /></span></button>)}</div> : <div className={styles.staffEmpty}>No current personal QA actions for your signed-in identity.</div>}
        </section>

        <section className={styles.staffPanel}>
          <div className={styles.panelHeading}><div><h2>Upcoming QA dates</h2><p>Project deadlines and decision dates.</p></div><button type="button" className={styles.linkButton} onClick={() => onSetTab("dates")}>Calendar <ArrowRight size={13} /></button></div>
          {nextDates.length ? <div className={styles.staffDateList}>{nextDates.map(event => <button type="button" className={styles.staffDate} key={event.id} onClick={() => onOpenDate(event)}><span className={styles.staffDateBadge}>{new Date(event.date).getUTCDate()}</span><span><strong>{event.title}</strong><small>{event.type} · {event.person || "Project milestone"}</small></span><span className={styles.staffDateWhen}>{new Intl.DateTimeFormat("en-AU", { month: "short", timeZone: "UTC" }).format(new Date(event.date))}</span></button>)}</div> : <div className={styles.staffEmpty}>No upcoming QA dates have been recorded.</div>}
        </section>
      </div>

      <section className={styles.staffPanel}>
        <div className={styles.panelHeading}><div><h2>Project lifecycle</h2><p>Open a stage to inspect controls, evidence and assigned decision roles.</p></div><button type="button" className={styles.linkButton} onClick={() => onSetTab("stages")}>Stage explorer <ArrowRight size={13} /></button></div>
        <div className={styles.staffStageGrid}>{stageRows.map(stage => <button type="button" className={`${styles.staffStage} ${styles[`staffStage${stage.status[0].toUpperCase()}${stage.status.slice(1)}`]}`} key={stage.id} onClick={() => onSetStage(stage.id)}><span className={styles.staffStageNo}>{stage.id}</span><span><strong>{stage.title}</strong><small>{stage.complete} / {stage.total} applicable accepted</small><span className={styles.staffStageBar}><i style={{ width: `${stage.percent}%` }} /></span></span><span className={styles.staffStageStatus}><SmallStatus value={stage.status} /><ArrowRight size={15} /></span></button>)}</div>
      </section>

      <section className={styles.staffBottomGrid}>
        <section className={styles.staffPanel}><div className={styles.panelHeading}><div><h2>Deliverable QA</h2><p>{staffList(workspace?.deliverableQA?.components).length} components · {staffList(workspace?.deliverableQA?.outputs).length} outputs</p></div><button type="button" className={styles.linkButton} onClick={() => onSetTab("deliverables")}>Open QA <ArrowRight size={13} /></button></div><div className={styles.staffCallout}><CheckCircle2 size={18} /><span><strong>{statusLabel(workspace?.deliverableQA?.status || "not_started")}</strong><small>Shared project checks and separate acceptance for each output.</small></span></div></section>
        <section className={styles.staffPanel}><div className={styles.panelHeading}><div><h2>Issues & changes</h2><p>Resolution and independent verification remain separate events.</p></div><button type="button" className={styles.linkButton} onClick={() => onSetTab("issues")}>View issues <ArrowRight size={13} /></button></div><div className={`${styles.staffCallout} ${openIssues.length ? styles.staffCalloutAlert : ""}`}><ShieldAlert size={18} /><span><strong>{openIssues.length ? `${openIssues.length} issue${openIssues.length === 1 ? "" : "s"} requiring attention` : "No open QA issues"}</strong><small>{openIssues.length ? "Open major issues block affected and downstream gates." : "No unverified issue records are currently blocking the workspace."}</small></span></div></section>
      </section>
      <section className={styles.staffRegulatory} aria-label="Regulatory watch">
        <div><p className={styles.eyebrow}>Regulatory watch</p><h2>Animal Research Authority conditions</h2><p>Only the approved application and current ARA scope may be used. Survey locations, methods, other participants and subcontractors must be notified before work commences where required by the Secretary&apos;s ACEC.</p></div>
        <div className={styles.staffRegulatoryMeta}><span><strong>Principal Investigator</strong>{regulatoryRoles?.principalInvestigator || "Not recorded"}</span><span><strong>Overseeing Senior Ecologists</strong>{regulatoryRoles?.seniorEcologists || "Not recorded"}</span><span><strong>Accredited Assessors</strong>{regulatoryRoles?.assessors || "Not recorded"}</span></div>
        <button type="button" className={styles.linkButton} onClick={() => onSetStage("00")}>Inspect Stage 00 controls <ArrowRight size={13} /></button>
      </section>
    </main>
  </div>;
}

const DEFINITIONS = catalogue.stages.flatMap(stage => stage.sections.flatMap(section => section.tasks.map(task => ({
  ...task,
  stageId: stage.id,
  sectionId: section.id,
  sectionTitle: section.title
}))));
const DEFINITION_MAP = Object.fromEntries(DEFINITIONS.map(task => [task.id, task]));
const GATE_NAMES = {
  G0: "Commencement",
  G1: "Fieldwork release",
  G2: "Data acceptance",
  G3: "Assessment acceptance",
  G4: "Draft report acceptance",
  GF: "Final issue"
};
const GATE_REQUIREMENTS = {
  G0: "Stage 00 establishment, governance and commercial controls",
  G1: "Approved plan, current personal acknowledgements and verified readiness",
  G2: "Complete data handover and accepted specialist outputs",
  G3: "Accepted GIS and applicable BAM-C assessment checks",
  G4: "Independent draft review and verified comment close-out",
  GF: "Prior gates, final evidence reconciliation and certification"
};
const EMPTY_STAFF = [];
const CONTROLLED_TASKS = {
  "00.07.08": "G0",
  "02.5.10": "plan",
  "02.8.AC10": "G1",
  "10.09": "GF",
  "10.11": "GF",
  "10.12": "GF"
};
const currentEvidence = record => {
  const superseded = new Set(list(record?.evidence).map(item => item.supersedesId).filter(Boolean));
  return list(record?.evidence).filter(item => !superseded.has(item.id));
};
const issueStatus = issue => issue.verifiedAt ? "verified" : issue.resolvedAt ? "resolved" : "open";
const ACCEPTED = ["approved", "closed", "na_approved"];
const REVIEW = ["submitted", "resubmitted", "review_in_progress"];
const LABELS = {
  not_started: "Not started",
  assigned: "Assigned",
  in_progress: "In progress",
  submitted: "Submitted for review",
  resubmitted: "Resubmitted",
  review_in_progress: "Review in progress",
  amendments_required: "Amendments required",
  awaiting_approval: "Awaiting approval",
  approved: "Approved",
  closed: "Closed",
  na_proposed: "N/A proposed",
  na_approved: "N/A authorised",
  ready: "Ready for approval",
  blocked: "Blocked",
  pending: "Pending",
  accepted: "Accepted",
  acknowledged: "Acknowledged",
  verified: "Verified",
  open: "Open",
  resolved: "Resolved — verification pending",
  revoked: "Revoked",
  expired: "Expired",
  submitted_release: "Submitted",
  active: "Active",
  blocked: "Blocked",
  complete: "Complete"
};
const TABS = [["dashboard", "Overview", ClipboardCheck], ["deliverables", "Deliverable QA", FileText], ["stages", "Stage explorer", ListChecks], ["reviews", "Reviews & approvals", FileCheck2], ["fieldwork", "Fieldwork readiness", Users], ["evidence", "Evidence & references", FolderOpen], ["issues", "Issues & changes", ShieldAlert], ["audit", "Audit history", History], ["dates", "QA dates", CalendarDays]];
const list = value => Array.isArray(value) ? value : value && typeof value === "object" ? Object.values(value) : [];
const display = value => LABELS[value] || String(value || "Not recorded").replaceAll("_", " ");
const isAccepted = task => ACCEPTED.includes(task?.status);
const isApplicableAccepted = task => ["approved", "closed"].includes(task?.status);
const commentAction = (type, record, comment) => ({
  type,
  commentId: comment.id,
  ...(record.gateId || record.kind === "gate" ? { gateId: record.gateId || record.id, gateVersion: record.version } : record.planId || record.kind === "plan" ? { planId: record.planId || record.id, planVersion: record.version } : { taskId: record.id, taskVersion: record.version }),
  title: type === "resolve_comment" ? "Resolve review comment" : "Verify comment close-out"
});
const releaseLifecycle = workspace => {
  const gateVersion = workspace?.gates?.GF?.version;
  const release = workspace?.release || {};
  const submissions = list(release.submissions);
  const archives = list(release.archives);
  return {
    gateVersion,
    status: release.status || "not_recorded",
    currentSubmission: submissions.find(item => item.finalGateVersion === gateVersion) || null,
    currentArchive: archives.find(item => item.finalGateVersion === gateVersion) || null,
    canSubmit: release.status === "approved_for_issue" && !submissions.some(item => item.finalGateVersion === gateVersion),
    canArchive: release.status === "submitted" && submissions.some(item => item.finalGateVersion === gateVersion) && !archives.some(item => item.finalGateVersion === gateVersion),
    submissions,
    archives
  };
};
const date = (value, time = false) => {
  if (!value || Number.isNaN(new Date(value).getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(time ? {
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short"
    } : {}),
    timeZone: "Australia/Sydney"
  }).format(new Date(value));
};
const safeUrl = value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) && !/(?:token|secret|password|signature|x-amz-credential|x-amz-signature|access_token)=/i.test(url.search) ? url.href : null;
  } catch {
    return null;
  }
};
const text = value => typeof value === "string" ? value : value?.message || value?.reason || value?.title || value?.code || "Prerequisite outstanding";
function tone(status) {
  return ACCEPTED.includes(status) || ["accepted", "acknowledged", "verified"].includes(status) ? "green" : ["blocked", "amendments_required", "critical", "major", "revoked", "expired"].includes(status) ? "red" : ["awaiting_approval", "na_proposed", "ready", "pending", "resolved"].includes(status) ? "amber" : ["in_progress", "submitted", "resubmitted", "assigned", "review_in_progress"].includes(status) ? "blue" : "";
}
function Status({
  value,
  label
}) {
  const colour = tone(value);
  const Icon = colour === "green" ? CheckCircle2 : colour === "red" ? ShieldAlert : colour === "amber" ? Clock3 : colour === "blue" ? FileText : Info;
  return <span className={`${styles.status} ${styles[colour] || ""}`}><Icon size={11} aria-hidden="true" />{label || display(value)}</span>;
}
function Empty({
  title,
  children,
  icon: Icon = ClipboardCheck
}) {
  return <div className={styles.empty}><Icon size={28} aria-hidden="true" /><h3>{title}</h3><p>{children}</p></div>;
}
function Button({
  children,
  icon: Icon,
  primary = false,
  ...props
}) {
  return <button type="button" className={primary ? styles.primary : styles.button} {...props}>{Icon && <Icon size={14} aria-hidden="true" />}{children}</button>;
}
function Field({
  label,
  value,
  onChange,
  type = "text",
  options,
  multiline,
  required = false,
  ...props
}) {
  return <label className={styles.field}><span>{label}{required ? " *" : ""}</span>{options ? <select className={styles.select} value={value ?? ""} onChange={event => onChange(event.target.value)} required={required} {...props}>{options.map(option => <option key={option.value ?? option} value={option.value ?? option}>{option.label ?? option}</option>)}</select> : multiline ? <textarea className={styles.textarea} value={value ?? ""} onChange={event => onChange(event.target.value)} maxLength={5000} required={required} {...props} /> : <input className={styles.input} type={type} value={value ?? ""} onChange={event => onChange(event.target.value)} maxLength={type === "date" || type === "datetime-local" ? undefined : 2000} required={required} {...props} />}</label>;
}
function displayDueDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}
function dueDateISO(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const [, day, month, year] = match;
  if (Number(year) < 1000) return null;
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === `${year}-${month}-${day}` ? `${year}-${month}-${day}` : null;
}
function DateField({ label, value, onChange, disabled = false, required = false }) {
  const calendar = useRef(null);
  const openCalendar = () => {
    try { calendar.current?.showPicker(); } catch { calendar.current?.focus(); }
  };
  return <div className={styles.dateField}><span className={styles.fieldLabel}>{label}{required ? " *" : ""}</span><div className={styles.dateControl}><input className={styles.input} aria-label={label} type="text" inputMode="numeric" placeholder="dd/mm/yyyy" maxLength={10} value={value} required={required} disabled={disabled} onChange={event => onChange(event.target.value.replace(/[^\d/-]/g, ""))} onBlur={() => { const iso = dueDateISO(value); if (iso) onChange(displayDueDate(iso)); }} /><button type="button" className={styles.datePickerButton} disabled={disabled} onClick={openCalendar} aria-label={`Choose ${label.toLowerCase()} from calendar`}><CalendarDays size={15} aria-hidden="true" /></button><input ref={calendar} className={styles.nativeDatePicker} tabIndex={-1} aria-label={`${label} calendar picker`} type="date" value={dueDateISO(value) || ""} disabled={disabled} onChange={event => onChange(displayDueDate(event.target.value))} /></div></div>;
}
export function setupRowPatch(task, draft, { readOnly = false, isAdmin = false, busy = false, conflict = false } = {}) {
  if (readOnly || !isAdmin || busy || conflict) return { error: "This setup row is read-only.", payload: null };
  if (!["not_started", "assigned"].includes(task.status) || CONTROLLED_TASKS[task.id]) return { error: "Only unstarted or assigned, non-controlled controls can be changed in setup.", payload: null };
  const initial = { ownerId: task.ownerId || "", reviewerId: task.reviewerId || "", dueDate: displayDueDate(task.dueDate), setupNote: task.setupNote || "", status: task.status };
  if (JSON.stringify(draft) === JSON.stringify(initial)) return { error: "", payload: null };
  const isoDate = dueDateISO(draft.dueDate);
  if (draft.dueDate && !isoDate) return { error: "Enter a valid date as dd/mm/yyyy.", payload: null };
  const allocationChanged = draft.ownerId !== initial.ownerId || draft.reviewerId !== initial.reviewerId || draft.dueDate !== initial.dueDate || draft.status !== initial.status;
  if (allocationChanged && draft.status === "assigned" && (!draft.ownerId || !draft.reviewerId || !isoDate)) return { error: "Assigned controls need a responsible person, independent reviewer and due date.", payload: null };
  if (draft.ownerId && draft.ownerId === draft.reviewerId) return { error: "Responsible person and reviewer must be different.", payload: null };
  return { error: "", payload: { type: "update_setup", taskIds: [task.id], reason: "QA plan setup changed", ...(allocationChanged ? { status: draft.status, ownerId: draft.ownerId || null, reviewerId: draft.reviewerId || null, dueDate: isoDate } : {}), ...(draft.setupNote !== initial.setupNote ? { setupNote: draft.setupNote.trim() || null } : {}) } };
}
function QASetupTaskRow({ task, staff, today, selected, selectable, busy, conflict, readOnly, isAdmin, onToggle, onSave, onInspect }) {
  const initial = { ownerId: task.ownerId || "", reviewerId: task.reviewerId || "", dueDate: displayDueDate(task.dueDate), setupNote: task.setupNote || "", status: ["not_started", "assigned"].includes(task.status) ? task.status : "" };
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const editable = !readOnly && isAdmin && !busy && !conflict && !CONTROLLED_TASKS[task.id] && ["not_started", "assigned"].includes(task.status);
  const canChangeStatus = editable && ["not_started", "assigned"].includes(task.status);
  const statusOptions = ["not_started", "assigned", ...(canChangeStatus ? [] : [task.status])];
  const personOptions = <><option value="">Unallocated</option>{staff.map(person => <option key={person.id || person.user_id} value={person.id || person.user_id}>{person.name || person.display_name || "Team member"}</option>)}</>;
  const change = key => value => setDraft(current => ({ ...current, [key]: value }));
  const save = async () => {
    setError("");
    const result = setupRowPatch(task, draft, { readOnly, isAdmin, busy, conflict });
    if (result.error) { setError(result.error); return; }
    if (!result.payload) return;
    setSaving(true);
    try { await onSave(result.payload); } catch (err) { setError(err.message || "The setup change could not be saved."); } finally { setSaving(false); }
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const overdueTask = task.dueDate && task.dueDate < today && !isAccepted(task);
  return <tr key={`${task.id}:${task.version}`} className={selected ? styles.setupRowSelected : ""}>
    <td data-label="Select"><label className={styles.check}><input type="checkbox" aria-label={`Select ${task.id} ${task.title}`} checked={selected} disabled={!selectable || busy || conflict} title={!selectable ? "Controlled QA requirements cannot be edited here." : "Select for bulk setup"} onChange={() => onToggle(task.id)} /><span className={styles.srOnly}>Select for bulk setup</span></label></td>
    <td className={styles.setupRequirement}><button type="button" className={styles.taskButton} onClick={() => onInspect(task.id)}><span className={styles.taskId}>{task.id}</span>{task.title}</button><span className={styles.taskNote}>{task.applicability === "mandatory" ? "Mandatory" : "Conditional"}{task.source_type === "added_control" ? " · Added control" : ""}{task.evidence?.length ? ` · ${task.evidence.length} evidence record${task.evidence.length === 1 ? "" : "s"}` : ""}</span></td>
    <td data-label="Responsible"><select className={styles.setupSelect} aria-label={`Responsible person for ${task.id}`} value={draft.ownerId} disabled={!editable} onChange={event => change("ownerId")(event.target.value)}>{personOptions}</select></td>
    <td data-label="Due" className={overdueTask ? styles.overdue : ""}><DateField label={`Due date for ${task.id}`} value={draft.dueDate} disabled={!editable} onChange={change("dueDate")} />{overdueTask && <span className={styles.taskNote}>Overdue</span>}</td>
    <td data-label="Status"><select className={`${styles.setupSelect} ${styles.setupStatusSelect} ${styles[tone(draft.status || task.status)] || ""}`} aria-label={`Status for ${task.id}`} value={draft.status || task.status} disabled={!canChangeStatus} onChange={event => change("status")(event.target.value)}>{statusOptions.map(value => <option key={value} value={value} disabled={!["not_started", "assigned"].includes(value)}>{display(value)}</option>)}</select></td>
    <td data-label="Reviewer"><select className={styles.setupSelect} aria-label={`Independent reviewer for ${task.id}`} value={draft.reviewerId} disabled={!editable} onChange={event => change("reviewerId")(event.target.value)}>{personOptions}</select></td>
    <td data-label="Note"><textarea className={styles.setupNoteInput} aria-label={`Setup note for ${task.id}`} placeholder="Add a setup note…" rows={2} maxLength={2000} value={draft.setupNote} disabled={!editable} onChange={event => change("setupNote")(event.target.value)} /></td>
    <td data-label="Save"><button type="button" className={styles.setupSaveButton} disabled={!editable || !dirty || saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>{error && <p className={styles.setupInlineError} role="alert">{error}</p>}</td>
  </tr>;
}
function QASetupBulkForm({ action, workspace, staff, busy, onSubmit, onCancel }) {
  const records = action.taskIds.map(id => workspace.tasks[id]).filter(Boolean);
  const [status, setStatus] = useState("assigned");
  const [ownerId, setOwnerId] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");
  const [apply, setApply] = useState({ ownerId: true, reviewerId: true, dueDate: true, status: true, setupNote: false });
  const [reason, setReason] = useState("Bulk QA plan setup update");
  const [error, setError] = useState("");
  const assigned = apply.status ? status === "assigned" : records.some(task => task.status === "assigned");
  const toggle = key => setApply(current => ({ ...current, [key]: !current[key] }));
  const submit = event => {
    event.preventDefault(); setError("");
    const iso = dueDateISO(dueDate);
    if (apply.dueDate && dueDate && !iso) { setError("Enter a valid date as dd/mm/yyyy."); return; }
    if (assigned && ((apply.ownerId && !ownerId) || (apply.reviewerId && !reviewerId) || !(apply.dueDate ? iso : records.every(task => task.dueDate)))) { setError("Select a responsible person, independent reviewer and due date for every assigned control."); return; }
    if (apply.ownerId && apply.reviewerId && ownerId && ownerId === reviewerId) { setError("Responsible person and reviewer must be different."); return; }
    const payload = { type: "update_setup", taskIds: action.taskIds, reason, ...Object.fromEntries(Object.entries(apply).filter(([, enabled]) => enabled).map(([key]) => [key, key === "dueDate" ? iso : key === "setupNote" ? note.trim() || null : key === "ownerId" ? ownerId || null : key === "reviewerId" ? reviewerId || null : status])) };
    onSubmit(payload).catch(err => setError(err.message || "The setup changes could not be saved."));
  };
  return <form onSubmit={submit}><div className={styles.notice}>{records.length} selected setup controls. Choose only the fields you want to replace. Controlled and mandatory requirements remain unchanged.</div><div className={styles.setupBulkOptions}>{[["ownerId", "Responsible person"], ["reviewerId", "Independent reviewer"], ["dueDate", "Due date"], ["status", "Status"], ["setupNote", "Note"]].map(([key, label]) => <label className={styles.check} key={key}><input type="checkbox" checked={apply[key]} disabled={busy} onChange={() => toggle(key)} /><span>{label}</span></label>)}</div><div className={styles.formGrid}>{apply.ownerId && <Field label="Responsible person for all selected" value={ownerId} options={[{ value: "", label: "Unallocated" }, ...staff.map(person => ({ value: person.id || person.user_id, label: person.name || person.display_name || "Team member" }))]} disabled={busy} onChange={setOwnerId} />}{apply.reviewerId && <Field label="Reviewer for all selected" value={reviewerId} options={[{ value: "", label: "Unallocated" }, ...staff.map(person => ({ value: person.id || person.user_id, label: person.name || person.display_name || "Team member" }))]} disabled={busy} onChange={setReviewerId} />}{apply.dueDate && <DateField label="Due date for all selected" value={dueDate} disabled={busy} onChange={setDueDate} />}{apply.status && <Field label="Status for all selected" value={status} options={[{ value: "assigned", label: "Assigned" }, { value: "not_started", label: "Not started — clear allocation" }]} disabled={busy} onChange={setStatus} />}{apply.setupNote && <Field label="Note for all selected" value={note} disabled={busy} onChange={setNote} placeholder="Optional — replaces selected notes; leave blank to clear" />}</div><Field label="Setup change reason" value={reason} required disabled={busy} onChange={setReason} /><p className={styles.note}>Saving creates an audit event and notifies the allocated people. If you clear an assigned control, its prior allocation is retained in the audit history.</p>{error && <p className={styles.error} role="alert">{error}</p>}<div className={styles.actions}><button className={styles.primary} type="submit" disabled={busy || !records.length}>{busy ? "Saving…" : "Save selected setup changes"}</button><Button onClick={onCancel} disabled={busy}>Cancel</Button></div></form>;
}
function QASetupApplicabilityForm({ action, workspace, busy, onSubmit, onCancel }) {
  const review = action.type === "review_qa_applicability";
  const [reason, setReason] = useState(action.reason || "");
  const [findings, setFindings] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const request = workspace.qaApplicability?.request;
  const submit = event => {
    event.preventDefault(); setError("");
    if (!confirmed) { setError("Confirm your personal request or review before saving."); return; }
    if (!review && !reason.trim()) { setError("Explain why this whole QA plan is applicable or not applicable."); return; }
    if (review && !findings.trim()) { setError("Record your review findings."); return; }
    const payload = review ? { type: action.type, decision: action.decision, findings } : { type: action.type, requestedStatus: action.requestedStatus, reason };
    onSubmit(payload).catch(err => setError(err.message || "The QA plan disposition could not be saved."));
  };
  return <form onSubmit={submit}>{review ? <><div className={styles.notice}><strong>{request?.requestedStatus === "not_applicable" ? "Not applicable" : "Applicable"} requested</strong><p>Reason: {request?.reason || "Reason not recorded"}</p></div><p className={styles.note}>Review the reason independently as the named Overseeing Senior Ecologist. Individual control decisions and release gates are retained and are not changed by this disposition.</p><Field label="Independent applicability review findings" value={findings} onChange={setFindings} multiline required disabled={busy} /></> : <><div className={styles.notice}>Whole QA plan · {action.requestedStatus === "not_applicable" ? "Not applicable" : "Applicable"}</div><p className={styles.note}>Use whole-plan N/A for a small job where the project QA controls are not relevant. A written reason and independent Senior Ecologist review are required. Existing evidence, allocations and decisions are retained. This does not disable individual QA controls or authorise release.</p><Field label="Reason for this QA plan disposition" value={reason} onChange={setReason} multiline required disabled={busy} maxLength={2000} /></>}<label className={styles.check}><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /><span>I am recording this request or review personally using my authenticated account. Existing QA records are retained; this disposition is not a release approval.</span></label>{error && <p className={styles.error} role="alert">{error}</p>}<div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy || !confirmed}>{busy ? "Saving…" : review ? "Save independent review" : "Request disposition"}</button><Button disabled={busy} onClick={onCancel}>Cancel</Button></div></form>;
}
function RecordLink({
  url,
  children
}) {
  const href = safeUrl(url);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{children} <ExternalLink size={11} aria-hidden="true" /></a> : <span>{children}</span>;
}
function acceptedSummary(workspace, now) {
  const tasks = list(workspace?.tasks);
  const applicable = tasks.filter(task => task.status !== "na_approved");
  const accepted = applicable.filter(isApplicableAccepted).length;
  const naApproved = tasks.filter(task => task.status === "na_approved").length;
  return {
    total: applicable.length,
    accepted,
    naApproved,
    percentage: applicable.length ? Math.round(accepted / applicable.length * 100) : 0,
    mandatory: applicable.filter(task => DEFINITION_MAP[task.id]?.applicability === "mandatory" && !isApplicableAccepted(task)).length,
    overdue: applicable.filter(task => task.dueDate && task.dueDate.slice(0, 10) < now && !isApplicableAccepted(task)).length,
    reviews: qaCurrentActions(workspace).filter(item => item.phase === "review").length,
    approvals: qaCurrentActions(workspace).filter(item => item.phase === "approval").length,
    acknowledgements: list(workspace?.plans).reduce((total, plan) => total + list(plan.requirements).filter(req => !list(workspace?.acknowledgements).some(ack => ack.planId === plan.id && ack.planVersion === plan.version && ack.requirementsVersion === (plan.requirementsVersion || 1) && ack.userId === req.userId && ack.activityId === req.activityId)).length, 0),
    blockers: list(workspace?.issues).filter(issue => ["major", "critical"].includes(issue.severity) && !["verified", "closed"].includes(issue.status)).length
  };
}
function portfolioStageSummary(workspace) {
  if (workspace?.qaApplicability?.status === "not_applicable") return { ...catalogue.stages[0], status: "Not applicable", total: 0, accepted: 0, percentage: 0 };
  const stages = catalogue.stages.map(stage => {
    const tasks = list(workspace?.tasks).filter(task => task.stageId === stage.id);
    const applicable = tasks.filter(task => task.status !== "na_approved");
    const acceptedCount = applicable.filter(isApplicableAccepted).length;
    const status = !tasks.length ? "Not configured" : acceptedCount === applicable.length && applicable.length ? "Complete" : acceptedCount ? "In progress" : "Not started";
    return { ...stage, tasks, total: applicable.length, accepted: acceptedCount, status };
  });
  const current = stages.find(stage => stage.total > stage.accepted) || stages.at(-1) || { id: "—", title: "Not configured", status: "Not configured", total: 0, accepted: 0 };
  return { ...current, percentage: current.total ? Math.round(current.accepted / current.total * 100) : 0 };
}
export function deliverableQADates(workspace, name, staffAudience = false) {
  return ["component", "output"].flatMap(kind => Object.entries(workspace?.deliverableQA?.[kind === "component" ? "components" : "outputs"] || {}).map(([id, item]) => {
    const itemId = item.id || id;
    const role = ["submitted", "resubmitted"].includes(item.status) ? "review" : item.status === "awaiting_approval" ? "approval" : "completion";
    const personId = role === "review" ? item.reviewerId : role === "approval" ? item.approverId : item.ownerId;
    const restricted = item.restricted || staffAudience && item.definition?.id?.startsWith("A1.") && /budget|quotation|proposal|cost/i.test(item.definition?.title || "");
    return { id: `qa:${kind}:${itemId}`, title: restricted ? `Restricted QA ${kind}` : item.title || item.definition?.title || `QA ${kind} ${itemId}`, date: item.dueDate, type: `${kind === "component" ? "Component" : "Output"} ${role} deadline`, status: item.status, person: name(personId), personId, qaRole: role, [`${kind}Id`]: itemId };
  }).filter(event => /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(event.date || "") && Number.isFinite(Date.parse(event.date))));
}
export function qaDateFocusTarget(event, workspace) {
  const kind = event.componentId ? "component" : event.outputId ? "output" : null;
  const id = kind && event[`${kind}Id`];
  const records = kind && workspace?.deliverableQA?.[kind === "component" ? "components" : "outputs"];
  return kind && (Object.hasOwn(records || {}, id) || list(records).some(item => item.id === id)) ? { kind, id } : null;
}
export default function ProjectQADashboard({
  projectId = null,
  onBack = null,
  readOnly = false,
  initialWorkspace = null,
  initialProject = null,
  initialStaff = EMPTY_STAFF,
  staffMode = false,
  embedded = false,
  setupMode = false,
  portfolioMode = false,
  onWorkspaceChange = null
}) {
  const auth = useAuth(true);
  const session = auth.session;
  const userId = session?.user?.id;
  const [selectedProjectId, setSelectedProjectId] = useState(projectId);
  const [data, setData] = useState(() => readOnly ? {
    workspace: initialWorkspace,
    project: initialProject,
    staff: initialStaff,
    audit: initialWorkspace?.audit || [],
    capabilities: {}
  } : null);
  const [procedureBusy, setProcedureBusy] = useState(false);
  const [portfolio, setPortfolio] = useState(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(!readOnly);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState("dashboard");
  const [stageId, setStageId] = useState(readOnly ? initialWorkspace?.previewStageId || "00" : "00");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [roleFilter, setRoleFilter] = useState(staffMode ? "mine" : "all");
  const [queue, setQueue] = useState("all");
  const [detail, setDetail] = useState(null);
  const [action, setAction] = useState(null);
  const [selectedControlIds, setSelectedControlIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [calendarView, setCalendarView] = useState("list");
  const [month, setMonth] = useState(() => readOnly ? "2026-12" : new Date().toISOString().slice(0, 7));
  const [pdfBusy, setPdfBusy] = useState(false);
  const [deliverableFocus, setDeliverableFocus] = useState(null);
  const [childDirty, setChildDirty] = useState(false);
  const [pendingRefresh, setPendingRefresh] = useState(false);
  const [draftEpoch, setDraftEpoch] = useState(0);
  const [revalidating, setRevalidating] = useState(false);
  const pendingPayload = useRef(null);
  const editorState = useRef({});
  const tokenRef = useRef(session?.access_token);
  tokenRef.current = session?.access_token;
  const scope = `${readOnly}:${userId || "signed-out"}:${projectId || "internal-selection"}:${selectedProjectId || "portfolio"}:${staffMode}:${offset}`;
  const identity = useRef(scope);
  const loadedIdentity = useRef(scope);
  const requestId = useRef(0);
  if (identity.current !== scope) { identity.current = scope; requestId.current += 1; }
  editorState.current = { childDirty, action, conflict };
  const operation = useRef(false);
  const actionFocus = useRef(null);
  const drawerRef = useRef(null);
  const closeRef = useRef(null);
  const today = readOnly ? "2026-12-10" : new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Sydney",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
  const scopedData = loadedIdentity.current === scope ? data : null;
  const currentPortfolio = loadedIdentity.current === scope ? portfolio : null;
  const workspace = scopedData?.workspace;
  const project = scopedData?.project || initialProject || {};
  const staff = scopedData?.staff || initialStaff;
  const capabilities = scopedData?.capabilities || {};
  const governance = workspace?.governance || {};
  const name = useCallback(id => staff.find(person => person.id === id || person.user_id === id)?.name || staff.find(person => person.id === id || person.user_id === id)?.display_name || (id ? "Allocated person" : "Unassigned"), [staff]);
  const canManage = !readOnly && Boolean(userId) && capabilities.canAllocate === true && capabilities.actorId === userId && workspace?.release?.status !== "archived" && !revalidating;
  const isAdmin = !readOnly && Boolean(userId) && capabilities.canConfigure === true && capabilities.actorId === userId && workspace?.release?.status !== "archived" && !revalidating;
  const canDelegate = !readOnly && capabilities.actorId === userId && list(governance.delegatingAuthorityIds).includes(userId) && workspace?.release?.status !== "archived" && !revalidating;
  const personalActions = !readOnly && capabilities.actorId === userId && workspace?.release?.status !== "archived" && !revalidating;
  // Keep already-mounted draft forms eligible during credential reconciliation.
  // Refreshed permissions still pause every mutation via pendingRefresh/busy.
  const draftPermissions = useRef({ capabilities, canManage });
  if (!childDirty && !revalidating) draftPermissions.current = { capabilities, canManage };
  const endpoint = useCallback(id => `/api/project-qa?${new URLSearchParams({
    ...(id ? {
      projectId: id
    } : {
      offset: String(offset),
      limit: "25"
    }),
    ...(staffMode ? {
      audience: "staff"
    } : {})
  })}`, [offset, staffMode]);
  const request = useCallback(async (id, body, signal) => {
    if (!tokenRef.current) throw Object.assign(new Error("Sign in to access your authorised project QA records."), {
      code: "SIGN_IN_REQUIRED"
    });
    const response = await fetch(endpoint(id), {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${tokenRef.current}`,
        ...(body ? {
          "Content-Type": "application/json"
        } : {})
      },
      ...(body ? {
        body: JSON.stringify(body)
      } : {}),
      cache: "no-store",
      signal
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(payload.error || "Project QA could not be loaded. Please try again."), {
      code: payload.code,
      status: response.status,
      details: payload.details
    });
    return payload;
  }, [endpoint]);
  const load = useCallback(async (options = {}) => {
    const silent = options?.silent === true;
    if (readOnly || !tokenRef.current) return;
    const id = ++requestId.current;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const payload = await request(selectedProjectId);
      if (id !== requestId.current) return;
      if (selectedProjectId && payload.workspace?.projectId !== selectedProjectId) throw new Error("The QA response belongs to another project.");
      loadedIdentity.current = identity.current;
      const editing = editorState.current;
      if (selectedProjectId && (editing.childDirty || editing.action || editing.conflict)) {
        pendingPayload.current = payload;
        setPendingRefresh(true);
        // Revalidate capabilities without replacing exact-version drafts.
        setData(previous => previous ? { ...previous, capabilities: payload.capabilities } : previous);
      } else if (selectedProjectId) {
        setData(previous => previous?.workspace?.version > payload.workspace?.version ? previous : payload);
        setPendingRefresh(false);
        pendingPayload.current = null;
      } else { setPortfolio(payload); setData(null); }
      if (!editing.action && !editing.conflict) setConflict(false);
    } catch (err) {
      if (id === requestId.current) {
        setError(err);
        if (silent) {
          if (editorState.current.childDirty || editorState.current.action) setPendingRefresh(true);
          setData(previous => previous ? { ...previous, capabilities: {} } : previous);
        }
        if ([401, 403, 404].includes(err.status)) {
          setData(null); setPortfolio(null); setDetail(null); setAction(null);
          setChildDirty(false); setDraftEpoch(previous => previous + 1);
        } else if (!silent) { setData(null); if (!selectedProjectId) setPortfolio(null); }
      }
    } finally {
      if (id === requestId.current) { setLoading(false); setRevalidating(false); }
    }
  }, [readOnly, selectedProjectId, request]);
  useEffect(() => {
    setSelectedProjectId(projectId);
    setDetail(null); setAction(null); setDeliverableFocus(null);
  }, [projectId]);
  useEffect(() => {
    if (readOnly) {
      loadedIdentity.current = identity.current;
      setData({ workspace: initialWorkspace, project: initialProject, staff: initialStaff, audit: initialWorkspace?.audit || [], capabilities: {} });
      return;
    }
    setData(null); setPortfolio(null); setDetail(null); setAction(null);
    setConflict(false); setChildDirty(false); setPendingRefresh(false);
    pendingPayload.current = null;
    setDraftEpoch(previous => previous + 1);
    if (tokenRef.current) load(); else setLoading(false);
    return () => { requestId.current += 1; };
  }, [readOnly, selectedProjectId, userId, staffMode, offset, load, initialWorkspace, initialProject, initialStaff]);
  const priorToken = useRef(session?.access_token);
  useEffect(() => {
    if (priorToken.current === session?.access_token) return;
    priorToken.current = session?.access_token;
    if (readOnly || !session?.access_token || !userId) return;
    setRevalidating(true);
    load({ silent: true });
  }, [readOnly, session?.access_token, userId, load]);
  const refreshDeferred = useRef(false);
  useEffect(() => {
    if (readOnly || !session?.access_token) return;
    const refresh = event => {
      let changedId = event?.detail?.projectId;
      if (event?.type === "storage") {
        if (event.key !== PROJECT_SOURCES_CHANGED) return;
        try {
          changedId = JSON.parse(event.newValue || "{}").projectId;
        } catch {
          return;
        }
      }
      if (selectedProjectId && changedId && changedId !== selectedProjectId) return;
      if (operation.current || action || conflict || childDirty) {
        refreshDeferred.current = true;
        setPendingRefresh(true);
        return;
      }
      load({ silent: true });
    };
    const visible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener(PROJECT_SOURCES_CHANGED, refresh);
    window.addEventListener("storage", refresh);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener(PROJECT_SOURCES_CHANGED, refresh);
      window.removeEventListener("storage", refresh);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [readOnly, session?.access_token, selectedProjectId, action, conflict, childDirty, load]);
  useEffect(() => {
    if ((refreshDeferred.current || pendingPayload.current) && !busy && !action && !conflict && !childDirty) {
      refreshDeferred.current = false;
      pendingPayload.current = null;
      load({ silent: true });
    }
  }, [busy, action, conflict, childDirty, load]);
  const openDetail = target => {
    actionFocus.current = document.activeElement;
    setAction(null);
    setDetail(target);
  };
  const openAction = target => {
    actionFocus.current = document.activeElement;
    setAction(target);
  };
  const closeDrawer = useCallback(() => {
    if (busy) return;
    setDetail(null);
    setAction(null);
    requestAnimationFrame(() => actionFocus.current?.focus?.());
  }, [busy]);
  useEffect(() => {
    if (!detail && !action) return;
    closeRef.current?.focus();
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const keyboard = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDrawer();
      }
      if (event.key === "Tab") {
        const items = [...(drawerRef.current?.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') || [])].filter(el => el.getClientRects().length);
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", keyboard);
    return () => {
      document.body.style.overflow = old;
      document.removeEventListener("keydown", keyboard);
    };
  }, [detail, action, closeDrawer]);
  const mutate = async payload => {
    if (readOnly || !session?.access_token || !workspace || operation.current || conflict || revalidating || pendingRefresh || !list(capabilities.supportedActions).includes(payload.type)) return false;
    operation.current = true;
    setBusy(true);
    setMessage("");
    setError(null);
    const scopeId = requestId.current;
    try {
      const next = await request(workspace.projectId || selectedProjectId, {
        projectId: workspace.projectId || selectedProjectId,
        expectedVersion: workspace.version,
        action: payload
      });
      if (scopeId !== requestId.current) return false;
      setData(next);
      setChildDirty(false); pendingPayload.current = null; setPendingRefresh(false);
      setMessage("Action saved. The workspace and audit record have been updated.");
      setAction(null);
      signalProjectSourceChange(`/api/projects/${workspace.projectId || selectedProjectId}`);
      return true;
    } catch (err) {
      if (scopeId === requestId.current) {
        setError(err);
        if (err.code === "QA_STALE_VERSION" || err.code === "QA_STATE_CONFLICT") setConflict(true);
      }
      return false;
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };
  const downloadProcedure = async () => {
    if (readOnly || !session?.access_token || procedureBusy) return;
    setProcedureBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/project-qa/procedure${staffMode ? "?audience=staff" : ""}`, {
        headers: {
          Authorization: `Bearer ${session.access_token}`
        },
        cache: "no-store"
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "The draft QA procedure could not be downloaded.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "EC_Ecological_Project_QA_Procedure_Draft.docx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("Draft QA procedure downloaded. It remains subject to internal approval.");
    } catch (err) {
      setError(err);
    } finally {
      setProcedureBusy(false);
    }
  };
  const openedQueryTask = useRef("");
  const [pendingTask, setPendingTask] = useState(null);
  // Report only the current permission-checked workspace; navigation never writes.
  useEffect(() => {
    if (onWorkspaceChange) onWorkspaceChange({ projectId: selectedProjectId, workspace: loading || error || pendingRefresh || revalidating ? null : workspace, summary: loading || error || pendingRefresh || revalidating ? null : data?.summary });
  }, [onWorkspaceChange, selectedProjectId, workspace, loading, error, pendingRefresh, revalidating, data?.summary]);
  useEffect(() => {
    if (workspace && pendingTask && (typeof pendingTask === "object" || workspace.tasks?.[pendingTask])) {
      setDetail(typeof pendingTask === "object" ? pendingTask : { kind: "task", id: pendingTask });
      setPendingTask(null);
    }
  }, [workspace, pendingTask]);
  useEffect(() => {
    if (!workspace || readOnly || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("componentId") || params.get("outputId")) setTab("deliverables");
    const taskId = params.get("taskId");
    if (taskId && workspace.tasks?.[taskId] && openedQueryTask.current !== `${workspace.projectId}:${taskId}`) {
      openedQueryTask.current = `${workspace.projectId}:${taskId}`;
      setStageId(DEFINITION_MAP[taskId]?.stageId || "00");
      setDetail({
        kind: "task",
        id: taskId
      });
    }
  }, [workspace, readOnly]);
  const tasks = useMemo(() => Object.values(workspace?.tasks || {}).filter(task => !task.removedAt).map(task => {
    const def = DEFINITION_MAP[task.id] || task.definition || task;
    return { ...def, ...task, definition: def, sectionTitle: def.sectionTitle || (def.sectionId === "manual" ? "Added QA controls" : "QA controls") };
  }), [workspace]);
  const localSummary = acceptedSummary(workspace, today);
  const summary = !readOnly && data?.summary ? (() => {
    const naValue = data.summary.approvedNATasks ?? data.summary.naApprovedTasks;
    const applicable = data.summary.applicableTasks ?? data.summary.totalApplicableTasks ?? (data.summary.totalTasks != null && naValue != null ? Math.max(0, data.summary.totalTasks - naValue) : undefined);
    const explicitAccepted = data.summary.applicableAcceptedTasks ?? data.summary.approvedClosedTasks ?? data.summary.completedApplicableTasks;
    const hasApplicableMetrics = applicable !== undefined || explicitAccepted !== undefined || naValue !== undefined;
    const total = applicable ?? (hasApplicableMetrics ? data.summary.totalTasks ?? localSummary.total : localSummary.total);
    const accepted = explicitAccepted ?? localSummary.accepted;
    const naApproved = naValue ?? localSummary.naApproved;
    return {
      total,
      accepted,
      naApproved,
      percentage: total ? (explicitAccepted !== undefined ? data.summary.completionPercent ?? Math.round(accepted / total * 100) : Math.round(accepted / total * 100)) : 0,
      mandatory: data.summary.mandatoryOutstanding ?? localSummary.mandatory,
      overdue: data.summary.overdueTasks ?? localSummary.overdue,
      reviews: data.summary.pendingReviews ?? localSummary.reviews,
      approvals: data.summary.pendingApprovals ?? localSummary.approvals,
      acknowledgements: data.summary.outstandingAcknowledgements ?? localSummary.acknowledgements,
      blockers: data.summary.blockingIssues ?? localSummary.blockers
    };
  })() : localSummary;
  const mine = task => Boolean(userId) && [task.ownerId, task.reviewerId, task.approverId].includes(userId);
  const overdue = task => Boolean(task.dueDate) && task.dueDate.slice(0, 10) < today && !isAccepted(task);
  const filtered = tasks.filter(task => (!search || `${task.id} ${task.title} ${task.sectionTitle} ${name(task.ownerId)}`.toLowerCase().includes(search.toLowerCase())) && (statusFilter === "all" || statusFilter === "outstanding" && !isAccepted(task) || statusFilter === "overdue" && overdue(task) || statusFilter === task.status) && (roleFilter === "all" || roleFilter === "mine" && mine(task) || roleFilter === "owner" && task.ownerId === userId || roleFilter === "reviewer" && task.reviewerId === userId || roleFilter === "approver" && task.approverId === userId));
  const stage = catalogue.stages.find(item => item.id === stageId) || catalogue.stages[0];
  const selectedTask = detail?.kind === "task" ? tasks.find(task => task.id === detail.id) : null;
  const gateSummary = id => {
    const records = data?.summary?.gates;
    return (Array.isArray(records) ? records.find(gate => gate.id === id || gate.gateId === id) : records?.[id]) || {};
  };
  const gateRecord = id => ({
    id,
    ...(workspace?.gates?.[id] || {}),
    ...gateSummary(id)
  });
  const gateStatus = gate => gate.ready === false ? "blocked" : gate.approvedAt || gate.status === "approved" ? "approved" : gate.ready === true || gate.canApprove === true || gate.status === "ready" ? "ready" : gate.status === "awaiting_approval" ? "awaiting_approval" : "blocked";
  const validDelegation = scope => list(workspace?.delegations).some(delegation => delegation.delegateId === userId && delegation.acceptedAt && !delegation.revokedAt && delegation.status !== "revoked" && new Date(delegation.effectiveFrom).getTime() <= Date.now() && new Date(delegation.expiresAt).getTime() > Date.now() && list(delegation.scopes).some(value => value === scope || value === `stage:${scope.startsWith("plan:") ? "02" : scope.split(".")[0]}`));
  const audit = list(data?.audit).slice().sort((a, b) => String(b.at || b.created_at || b.timestamp).localeCompare(String(a.at || a.created_at || a.timestamp)));
  const events = tasks.filter(task => task.dueDate).map(task => ({
    id: `task:${task.id}`,
    title: task.title,
    date: task.dueDate,
    type: "Task deadline",
    status: task.status,
    person: name(task.ownerId),
    taskId: task.id
  })).concat(list(workspace?.gates).filter(gate => gate.dueDate).map(gate => ({
    id: `gate:${gate.id}`,
    title: `${gate.id} · ${GATE_NAMES[gate.id]}`,
    date: gate.dueDate,
    type: "Gate decision",
    status: gate.status,
    person: name(gate.approverId),
    gateId: gate.id
  })), list(workspace?.plans).filter(plan => plan.surveyDate || plan.dueDate).map(plan => ({
    id: `plan:${plan.id}`,
    title: plan.title,
    date: plan.surveyDate || plan.dueDate,
    type: "Survey / plan deadline",
    status: plan.status,
    person: name(plan.ownerId),
    planId: plan.id
  })), list(workspace?.calendar || workspace?.dates).map((entry, index) => ({
    ...entry,
    id: entry.id || `event:${index}`,
    title: entry.title || entry.name,
    date: entry.date || entry.startAt
  })), deliverableQADates(workspace, name, staffMode || capabilities.audience === "staff")).filter(event => event.date).sort((a, b) => a.date.localeCompare(b.date));
  const openEvent = event => {
    const target = qaDateFocusTarget(event, workspace);
    if (target) {
      setTab("deliverables");
      setDetail(null);
      setAction(null);
      setDeliverableFocus(previous => ({ ...target, requestKey: (previous?.requestKey || 0) + 1 }));
      return;
    }
    openDetail(event.taskId ? {
    kind: "task",
    id: event.taskId
  } : event.gateId ? {
    kind: "gate",
    id: event.gateId
  } : event.planId ? {
    kind: "plan",
    id: event.planId
  } : {
    kind: "event",
    record: event
    });
  };
  const filters = <div className={styles.filters}><label className={styles.search}><span className={styles.srOnly}>Search task ID, requirement or owner</span><Search size={14} aria-hidden="true" /><input className={styles.input} placeholder="Search requirements, IDs or people" value={search} onChange={event => {
    const value = event.target.value; setSearch(value);
    const target = DEFINITION_MAP[value.trim()];
    if (target) { setStageId(target.stageId); setStatusFilter("all"); setRoleFilter("all"); setTab("stages"); openDetail({ kind: "task", id: target.id }); }
  }} /></label><select className={styles.select} aria-label="Filter task status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="outstanding">Outstanding</option><option value="overdue">Overdue</option>{Object.entries(LABELS).filter(([key]) => ["assigned", "in_progress", "submitted", "resubmitted", "amendments_required", "awaiting_approval", "approved", "closed", "na_proposed", "na_approved", "not_started"].includes(key)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>{!readOnly && userId && <select className={styles.select} aria-label="Filter my task role" value={roleFilter} onChange={event => setRoleFilter(event.target.value)}><option value="all">All authorised tasks</option><option value="mine">My allocations</option><option value="owner">I am responsible</option><option value="reviewer">I am reviewer</option><option value="approver">I am approver</option></select>}</div>;
  const removableControl = task => setupMode && isAdmin && (task.source_type === "added_control" || task.applicability === "conditional") && !CONTROLLED_TASKS[task.id];
  const editableSetupControl = task => setupMode && isAdmin && !CONTROLLED_TASKS[task.id] && ["not_started", "assigned"].includes(task.status);
  const toggleControl = id => setSelectedControlIds(current => current.includes(id) ? current.filter(value => value !== id) : current.length < 100 ? [...current, id] : current);
  const selectableSetupRows = filtered.filter(task => task.stageId === stageId && editableSetupControl(task)).slice(0, 100);
  const selectedRemovableIds = selectedControlIds.filter(id => removableControl(tasks.find(task => task.id === id) || {}));
  const qaApplicability = workspace?.qaApplicability || { status: "applicable" };
  const qaApplicabilityPending = qaApplicability.review?.status === "pending";
  useEffect(() => {
    setSelectedControlIds([]);
  }, [stageId, search, statusFilter, roleFilter, projectId, setupMode, workspace?.version]);
  const taskTable = rows => rows.length ? <div className={`${styles.tableWrap} ${setupMode ? styles.setupTableWrap : ""}`}><table className={`${styles.table} ${setupMode ? styles.setupTable : ""}`}><thead><tr>{setupMode && <th scope="col"><label className={styles.check}><input type="checkbox" ref={element => { if (element) element.indeterminate = selectedControlIds.length > 0 && selectedControlIds.length < selectableSetupRows.length; }} aria-label="Select all eligible controls shown in this stage" checked={selectableSetupRows.length > 0 && selectedControlIds.length === selectableSetupRows.length} disabled={!selectableSetupRows.length || busy || conflict} onChange={() => setSelectedControlIds(selectedControlIds.length === selectableSetupRows.length ? [] : selectableSetupRows.map(task => task.id))} /><span className={styles.srOnly}>Select all shown</span></label></th>}{setupMode ? ["Requirement", "Responsible", "Due dd/mm/yyyy", "Status", "Reviewer", "Note", "Save"].map(label => <th key={label} scope="col">{label}</th>) : ["Requirement", "Responsible", "Due", "Status", "Reviewer", "Approver"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(task => setupMode ? <QASetupTaskRow key={`${task.id}:${task.version}`} task={task} staff={staff} today={today} selected={selectedControlIds.includes(task.id)} selectable={editableSetupControl(task)} removable={removableControl(task)} busy={busy} conflict={conflict} readOnly={readOnly} isAdmin={isAdmin} onToggle={toggleControl} onSave={mutate} onInspect={id => openDetail({ kind: "task", id })} /> : <tr key={task.id}><td><button type="button" className={styles.taskButton} onClick={() => openDetail({ kind: "task", id: task.id })}><span className={styles.taskId}>{task.id}</span>{task.title}</button><span className={styles.taskNote}>{task.applicability === "mandatory" ? "Mandatory" : "Conditional"}{task.source_type === "added_control" ? " · Added control" : ""}</span></td><td data-label="Responsible">{name(task.ownerId)}</td><td data-label="Due" className={overdue(task) ? styles.overdue : ""}>{task.dueDate ? date(task.dueDate) : "Not set"}{overdue(task) && <span className={styles.taskNote}>Overdue</span>}</td><td data-label="Status"><Status value={task.status} /></td><td data-label="Reviewer">{name(task.reviewerId)}</td><td data-label="Approver">{task.approverId ? name(task.approverId) : "Not allocated"}</td></tr>)}</tbody></table></div> : <Empty title="No matching requirements">Adjust the search or filters to see this section’s controls.</Empty>;
  const renderAudit = (rows, compact = false) => rows.length ? <div className={styles.timeline}>{rows.map((entry, index) => <div className={styles.timelineItem} key={entry.id || index}><span className={styles.timelineIcon}><History size={15} aria-hidden="true" /></span><div><h3>{display(entry.action || entry.type || entry.actionType)}</h3><p>{entry.description || entry.message || [entry.taskId || entry.entityId || entry.entity_id, entry.actorName || name(entry.actorId || entry.actor_id)].filter(Boolean).join(" · ")}</p><small>{date(entry.at || entry.created_at || entry.timestamp, true)}{entry.version != null ? ` · Workspace v${entry.version}` : ""}</small>{!compact && <>{entry.correlationId && <small>Correlation: <code>{entry.correlationId}</code></small>}{(entry.before || entry.after || entry.previous || entry.next) && <details><summary>Inspect retained change</summary><pre style={{
              whiteSpace: "pre-wrap",
              fontSize: 10
            }}>{JSON.stringify({
                previous: entry.before || entry.previous,
                next: entry.after || entry.next
              }, null, 2)}</pre></details>}</>}</div></div>)}</div> : <Empty title="No audit events recorded" icon={History}>Saved server actions will appear here with the authenticated actor and decision timestamp.</Empty>;
  const renderEvidence = evidence => list(evidence).length ? <div className={styles.stack}>{list(evidence).map((item, index) => <div className={styles.record} key={item.id || index}><div className={styles.recordHeader}><h3><RecordLink url={item.url}>{item.restricted ? "Restricted evidence reference" : item.title || "Evidence reference"}</RecordLink></h3><span className={styles.pill}>{item.classification || "Internal"}</span></div>{item.restricted ? <p>Access to the document, author and version metadata is restricted. The reference remains retained on the server.</p> : <div className={styles.recordMeta}><span>Document version<strong>{item.documentVersion || "Not recorded"}</strong></span><span>Evidence type<strong>{item.type || "Not recorded"}</strong></span><span>Added by<strong>{name(item.authorId || item.addedBy || item.actorId)}</strong></span><span>Retained timestamp<strong>{date(item.createdAt || item.addedAt || item.at, true)}</strong></span></div>}{item.reason && <p>Correction reason: {item.reason}</p>}{item.supersedesId && <p>Supersedes evidence {item.supersedesId}; the original is retained.</p>}</div>)}</div> : <p className={styles.note}>No evidence references retained.</p>;
  const renderReviewComments = (record, kind, canAct = false) => <section className={styles.drawerSection}><h3><MessageSquare size={15} />Review comments</h3>{list(record.comments).map(comment => <div className={styles.record} key={comment.id}><div className={styles.recordHeader}><p>{comment.text}</p><Status value={comment.verifiedAt ? "verified" : comment.resolvedAt ? "resolved" : comment.blocking ? "blocked" : "open"} /></div><p>{name(comment.authorId || comment.actorId)} · {date(comment.createdAt || comment.at, true)}{comment.blocking ? " · Blocking comment" : ""}</p>{comment.resolution && <p>Resolution: {comment.resolution}</p>}{comment.findings && <p>Independent verification: {comment.findings}</p>}{canAct && !comment.verifiedAt && <div className={styles.actions}>{userId === record.ownerId && !comment.resolvedAt && <Button disabled={busy || conflict} onClick={() => openAction(commentAction("resolve_comment", { ...record, kind }, comment))}>Record resolution</Button>}{userId === record.reviewerId && userId !== record.ownerId && comment.resolvedAt && <Button disabled={busy || conflict} onClick={() => openAction(commentAction("verify_comment", { ...record, kind }, comment))}>Verify close-out</Button>}</div>}</div>)}{!list(record.comments).length && <p>No review comments retained.</p>}</section>;
  const taskAction = (type, task, title) => openAction({
    type,
    taskId: task.id,
    taskVersion: task.version,
    title,
    task
  });
  const planAction = (type, plan, title) => openAction({
    type,
    planId: plan.id,
    planVersion: plan.version,
    title,
    plan
  });
  const gateAction = (type, gate, title) => openAction({
    type,
    gateId: gate.id,
    gateVersion: gate.version,
    title,
    gate
  });
  const inspectRegulatoryTask = id => {
    setStageId(DEFINITION_MAP[id]?.stageId || "00");
    setTab("stages");
    openDetail({ kind: "task", id });
  };
  const renderRegulatory = <section className={styles.regulatoryPanel} aria-label="Regulatory, accreditation and licensing requirements">
    <div className={styles.panelHeading}><div><h3>Regulatory, accreditation &amp; licensing requirements</h3><p>Stage 00 · mandatory project establishment consideration</p></div><Status value={workspace?.tasks?.[ESTABLISHMENT_REGULATORY_TASK]?.status || "not_started"} /></div>
    <p className={styles.note}>The mandatory establishment assessment <strong>{ESTABLISHMENT_REGULATORY_TASK}</strong> records all seven considerations below, with evidence and independent review. A reasoned non-applicability finding may be recorded within that assessment; the assessment itself cannot be N/A. Linked technical controls retain their own allocations and authorised N/A decisions.</p>
    <div className={styles.actions}><Button icon={FileCheck2} onClick={() => inspectRegulatoryTask(ESTABLISHMENT_REGULATORY_TASK)}>Inspect establishment assessment</Button></div>
    <div className={styles.regulatoryList}>{REGULATORY_CONSIDERATIONS.map(item => <div className={styles.regulatoryItem} key={item.id}><div><h4>{item.title}</h4><p>{item.evidence}</p></div><div><Status value={workspace?.tasks?.[item.taskId]?.status || "not_started"} /><button type="button" className={styles.linkButton} onClick={() => inspectRegulatoryTask(item.taskId)}>Inspect {item.taskId}<ArrowRight size={13} /></button></div></div>)}</div>
    <details className={styles.ethicsDetails}><summary>Animal ethics evidence · approved scope, personnel and conditions</summary><dl>{ANIMAL_ETHICS_EVIDENCE.map(([label, evidence]) => <div key={label}><dt>{label}</dt><dd>{evidence}</dd></div>)}</dl></details>
    <p className={styles.note}>Relevant fauna fieldwork must not be released until the required approvals, authorised personnel, methods and locations are verified. Changed personnel, methods, locations or procedures need assessment and required approval before implementation. G1 rechecks the linked technical requirements. BAM-C/data/final report controls recheck the relevant assessment and licence obligations; WHS remains a separate required process.</p>
  </section>;
  const renderExplorer = <div className={`${styles.explorer} ${setupMode ? styles.setupExplorer : ""}`}><aside className={styles.stageRail} aria-label="QA stages"><p className={styles.railHeading}>Project lifecycle · 11 stages</p>{catalogue.stages.map(item => {
        const stageTasks = tasks.filter(task => task.stageId === item.id);
        const count = stageTasks.filter(isApplicableAccepted).length;
        const naCount = stageTasks.filter(task => task.status === "na_approved").length;
        return <button type="button" key={item.id} className={`${styles.stageButton} ${item.id === stageId ? styles.stageSelected : ""}`} aria-pressed={item.id === stageId} onClick={() => setStageId(item.id)}><span className={styles.stageNum}>{item.id}</span><span><strong>{item.title}</strong><small>{count} / {stageTasks.length - naCount} applicable · {naCount} N/A</small></span></button>;
      })}</aside><section className={styles.stageContent}><div className={styles.setupWorkspaceHeading}><div><p className={styles.eyebrow}>QA plan · landscape setup</p><h2>Plan your QA stages</h2><p>Choose staff, dates, status and notes directly in the stage table.</p></div></div><nav className={styles.setupSectionLinks} aria-label="QA plan sections">{TABS.filter(([id]) => ["reviews", "fieldwork", "evidence", "issues"].includes(id)).map(([id, label, Icon]) => <button type="button" key={id} onClick={() => setTab(id)}><Icon size={15} /><span>{label}</span><ArrowRight size={13} /></button>)}</nav><div className={styles.sectionHeading}><div><p className={styles.eyebrow}>Stage {stage.id}</p><h2>{stage.title}</h2></div><div className={styles.actions}><span className={styles.pill}>{tasks.filter(task => task.stageId === stage.id).length} controls</span>{setupMode && isAdmin && <Button icon={Plus} onClick={() => openAction({ type: "add_control", title: "Add a manual QA control" })}>Add control</Button>}</div></div>{setupMode && isAdmin && <div className={styles.setupSelectionBar}><div><strong>{selectedControlIds.length} selected</strong><span>{selectableSetupRows.length} eligible controls shown · {stage.title}</span></div><div className={styles.actions}><Button disabled={!selectableSetupRows.length || busy || conflict || selectedControlIds.length === selectableSetupRows.length} onClick={() => setSelectedControlIds(selectableSetupRows.map(task => task.id))}>Select all shown</Button>{selectedControlIds.length > 0 && <><Button disabled={busy || conflict} onClick={() => setSelectedControlIds([])}>Clear selection</Button><Button primary icon={Settings2} disabled={busy || conflict} onClick={() => openAction({ type: "update_setup", taskIds: selectedControlIds, title: `Edit ${selectedControlIds.length} selected setup controls` })}>Edit selected</Button><Button icon={X} disabled={busy || conflict || !selectedRemovableIds.length} onClick={() => openAction({ type: "remove_controls", controlIds: selectedRemovableIds, title: `Remove ${selectedRemovableIds.length} selected controls` })}>Remove eligible ({selectedRemovableIds.length})</Button></>}</div></div>}<p className={styles.objective}>{stage.objective}</p>{stage.id === "00" && !setupMode && renderRegulatory}{stage.id !== "00" && gateStatus(gateRecord("G0")) !== "approved" && <div className={styles.notice}><LockKeyhole size={13} aria-hidden="true" /> G0 has not authorised technical commencement. Permitted planning can be prepared; acceptance remains subject to gate prerequisites.</div>}{filters}{stage.sections.map((section, index) => {
        const rows = filtered.filter(task => task.sectionId === section.id);
        const allRows = tasks.filter(task => task.sectionId === section.id);
        return setupMode ? <section className={styles.setupGroup} key={`${stage.id}:${section.id}`}><h3 className={styles.setupGroupHeading}>{section.title}</h3><span className={styles.count}>{rows.length} controls</span>{taskTable(rows)}</section> : <details className={styles.taskSection} key={`${stage.id}:${section.id}`} open={index === 0 || Boolean(search)}><summary><span className={styles.sectionSummary}><ChevronRight size={14} aria-hidden="true" />{section.title}</span><span className={styles.count}>{allRows.filter(isApplicableAccepted).length}/{allRows.filter(task => task.status !== "na_approved").length} applicable · {allRows.filter(task => task.status === "na_approved").length} N/A · {rows.length} shown</span></summary>{taskTable(rows)}</details>;
      })}{tasks.filter(task => task.stageId === stage.id && task.sectionId === "manual").length > 0 && <details className={styles.taskSection} open><summary><span className={styles.sectionSummary}><ChevronRight size={14} aria-hidden="true" />Added QA controls</span><span className={styles.count}>{tasks.filter(task => task.stageId === stage.id && task.sectionId === "manual").length} added</span></summary>{taskTable(tasks.filter(task => task.stageId === stage.id && task.sectionId === "manual"))}</details>}<p className={styles.note}>Completion, independent review and delegated approval are separate records. N/A remains outstanding until authorised. Mandatory and controlled catalogue requirements cannot be removed from setup.</p></section></div>;
  const actionRows = qaCurrentActions(workspace, readOnly ? null : { projectMemberIds: staff.map(person => person.id || person.user_id), activeUserIds: staff.map(person => person.id || person.user_id) }).map(item => ({ ...item, title: item.kind === "task" ? DEFINITION_MAP[item.id]?.title || item.title : item.title }));
  const matchesCurrentAction = item => {
    const roleMatches = roleFilter === "all" || item.actorId === userId && (roleFilter === "mine" || roleFilter === "owner" && item.phase === "completion" || roleFilter === "reviewer" && item.phase === "review" || roleFilter === "approver" && item.phase === "approval");
    const statusMatches = statusFilter === "all" || statusFilter === item.status || statusFilter === "outstanding" || statusFilter === "overdue" && item.dueDate && item.dueDate.slice(0, 10) < today;
    return roleMatches && statusMatches && (!search || `${item.kind} ${item.id} ${item.title} ${name(item.actorId)}`.toLowerCase().includes(search.toLowerCase()));
  };
  const personalRows = readOnly ? actionRows : personalActions ? actionRows.filter(item => item.actorId === userId) : [];
  const openCurrentAction = item => {
    if (["component", "output"].includes(item.kind)) openEvent({ [`${item.kind}Id`]: item.id });
    else if (item.kind === "qa-plan") { setTab("deliverables"); setDetail(null); setAction(null); }
    else { if (item.kind === "task") setStageId(DEFINITION_MAP[item.id]?.stageId || "00"); openDetail({ kind: item.kind, id: item.id }); }
  };
  const actionTable = rows => rows.length ? <div className={styles.tableWrap}><table className={styles.table}><thead><tr>{["Current entity", "Action", "Responsible now", "Due", "Status"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(item => <tr key={`${item.kind}:${item.id}:${item.version}`}><td><button type="button" className={styles.taskButton} onClick={() => openCurrentAction(item)}><span className={styles.taskId}>{item.kind} · {item.id} · v{item.version}</span>{item.title}</button></td><td data-label="Action">{display(item.phase)}</td><td data-label="Responsible now">{name(item.actorId)}</td><td data-label="Due">{item.dueDate ? date(item.dueDate) : "Not set"}</td><td data-label="Status"><Status value={item.status} /></td></tr>)}</tbody></table></div> : <Empty title="No current actions">No matching current-version decisions for these filters.</Empty>;
  const renderSidebar = <aside className={styles.sidebar}><section className={styles.sideCard}><h3><ClipboardCheck size={16} aria-hidden="true" />{readOnly ? "Illustrative next actions" : "Your next actions"}</h3>{personalRows.slice(0, 6).map(item => <button type="button" key={`${item.kind}:${item.id}`} className={styles.sideItem} onClick={() => openCurrentAction(item)}><strong>{item.title}</strong><small>{item.kind} · {item.id} · v{item.version} · {display(item.phase)}</small></button>)}{!personalRows.length && <p>No current personal actions for your signed-in identity.</p>}<button type="button" className={styles.linkButton} onClick={() => setTab("reviews")}>Review current decisions <ArrowRight size={13} /></button></section><section className={styles.sideCard}><h3><CalendarDays size={16} aria-hidden="true" />Key QA dates</h3>{events.filter(event => !isAccepted(event)).slice(0, 4).map(event => <button type="button" key={event.id} className={styles.sideItem} onClick={() => openEvent(event)}><strong>{date(event.date)}</strong><small>{event.title}</small></button>)}{!events.length && <p>No QA dates have been recorded.</p>}<button type="button" className={styles.linkButton} onClick={() => setTab("dates")}>View QA calendar <ArrowRight size={13} aria-hidden="true" /></button></section><details className={styles.sideCard}><summary>Recent activity</summary>{renderAudit(audit.slice(0, 3), true)}<button type="button" className={styles.linkButton} onClick={() => setTab("audit")}>View audit history</button></details></aside>;
  const renderPlans = <section><div className={styles.panelHeading}><div><h2>Fieldwork readiness</h2><p>Clearance is specific to the approved plan version, person and activity.</p></div>{canManage && <Button icon={Plus} onClick={() => openAction({
        type: "create_plan",
        title: "Create a controlled fieldwork plan"
      })}>Create plan</Button>}</div><div className={styles.notice}>Technical plan acceptance precedes personal acknowledgement. G1 authorises mobilisation only after current acknowledgements and evidenced readiness verification. Applicable licence conditions, animal ethics approvals, authorised personnel, methods and locations must also be verified in the linked technical controls before release.</div><div className={styles.stack}>{list(workspace?.plans).map(plan => <section className={styles.card} key={plan.id}><div className={styles.recordHeader}><div><p className={styles.eyebrow}>{plan.id} · Controlled v{plan.version}</p><h3>{plan.title}</h3><p className={styles.note}>Responsible: {name(plan.ownerId)} · Reviewer: {name(plan.reviewerId)} · Approver: {name(plan.approverId)}</p></div><Status value={plan.status} /></div><Button icon={FileText} onClick={() => openDetail({
          kind: "plan",
          id: plan.id
        })}>Inspect plan & evidence</Button><div className={styles.tableWrap}><table className={styles.table}><thead><tr>{["Person / activity", "Acknowledgement", "Competence", "WHS / access", "Equipment / emergency"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{list(plan.requirements).map((requirement, index) => {
                const ack = list(workspace?.acknowledgements).find(item => item.planId === plan.id && item.planVersion === plan.version && item.requirementsVersion === (plan.requirementsVersion || 1) && item.userId === requirement.userId && item.activityId === requirement.activityId);
                const rawReadiness = requirement.readiness || list(plan.readiness).find(item => item.userId === requirement.userId && item.activityId === requirement.activityId) || {};
                const safeReadiness = requirement.readinessStatus;
                const readiness = safeReadiness ? { ...rawReadiness, planVersion: safeReadiness.readinessPlanVersion, competenceStatus: safeReadiness.competenceStatus, ...Object.fromEntries(Object.entries(safeReadiness.flags).map(([key, flag]) => [key, flag && safeReadiness.current])) } : { ...rawReadiness, competenceStatus: rawReadiness.competenceStatus || (rawReadiness.competenceExpiresAt ? (Date.parse(rawReadiness.competenceExpiresAt) > Date.now() ? "current" : "expired") : "outstanding") };
                return <tr key={`${requirement.userId}:${requirement.activityId}:${index}`}><td><strong>{name(requirement.userId)}</strong><span className={styles.taskNote}>{requirement.activityId}</span>{personalActions && userId === requirement.userId && !ack && plan.status === "approved" && plan.approval?.version === plan.version && <button type="button" className={styles.linkButton} disabled={busy || conflict} onClick={() => openAction({
                      type: "acknowledge_plan",
                      planId: plan.id,
                      planVersion: plan.version,
                      activityId: requirement.activityId,
                      title: "Personally acknowledge this activity",
                      plan
                    })}>Acknowledge current version</button>}</td><td data-label="Acknowledgement"><Status value={ack ? "acknowledged" : "pending"} />{ack && <span className={styles.taskNote}>{date(ack.acknowledgedAt || ack.at, true)}</span>}</td><td data-label="Competence">{readiness.planVersion && readiness.planVersion !== plan.version ? "Superseded — verify current version" : readiness.competenceStatus ? `Competence ${display(readiness.competenceStatus).toLowerCase()}` : "Competence outstanding"}</td><td data-label="WHS / access">{readiness.whs ? "WHS verified" : "WHS outstanding"}<br />{readiness.access ? "Access verified" : "Access outstanding"}</td><td data-label="Equipment / emergency">{readiness.equipment ? "Equipment verified" : "Equipment outstanding"}<br />{readiness.emergency ? "Emergency verified" : "Emergency outstanding"}{personalActions && [governance.seniorEcologistId, plan.reviewerId].includes(userId) && requirement.userId !== userId && <button type="button" className={styles.linkButton} disabled={busy || conflict} onClick={() => openAction({
                      type: "verify_readiness",
                      planId: plan.id,
                      planVersion: plan.version,
                      userId: requirement.userId,
                      activityId: requirement.activityId,
                      title: "Verify activity readiness",
                      plan
                    })}>Verify readiness</button>}</td></tr>;
              })}</tbody></table></div>{!list(plan.requirements).length && <p className={styles.note}>No personnel/activity requirements recorded. No activity clearance is inferred.</p>}</section>)}</div>{!list(workspace?.plans).length && <Empty title="No controlled fieldwork plans">Create a plan, allocate independent reviewers and approvers, and record each required person/activity pair. A blank register is not fieldwork clearance.</Empty>}</section>;
  const renderIssues = <section className={styles.card}><div className={styles.panelHeading}><div><h2>Issues & changes</h2><p>Resolution and independent verification remain separate events.</p></div>{personalActions && <Button icon={Plus} disabled={busy || conflict} onClick={() => openAction({
        type: "raise_issue",
        title: "Raise a QA issue"
      })}>Raise issue</Button>}</div>{list(workspace?.issues).length ? <div className={styles.stack}>{list(workspace.issues).map(issue => <div className={styles.record} key={issue.id}><div className={styles.recordHeader}><div><p className={styles.eyebrow}>{issue.id} · Stage {issue.stageId || "Project-wide"}</p><h3>{issue.title}</h3></div><div className={styles.stack}><Status value={issue.severity} /><Status value={issueStatus(issue)} /></div></div><p>Raised by {name(issue.raisedBy || issue.actorId)} · {date(issue.raisedAt || issue.createdAt || issue.at, true)}</p>{issue.resolution && <p>Resolution: {issue.resolution}</p>}{issue.verification && <p>Verification findings: {issue.verification}</p>}{personalActions && <div className={styles.actions}>{[issue.raisedBy, governance.projectManagerId].includes(userId) && !["resolved", "verified"].includes(issueStatus(issue)) && <Button disabled={busy || conflict} onClick={() => openAction({
            type: "resolve_issue",
            issueId: issue.id,
            title: "Record issue resolution"
          })}>Record resolution</Button>}{issueStatus(issue) === "resolved" && userId === governance.seniorEcologistId && userId !== issue.resolvedBy && <Button disabled={busy || conflict} onClick={() => openAction({
            type: "verify_issue",
            issueId: issue.id,
            title: "Independently verify issue closure"
          })}>Verify closure</Button>}{["resolved", "verified"].includes(issueStatus(issue)) && [issue.raisedBy, governance.projectManagerId, governance.seniorEcologistId].includes(userId) && <Button disabled={busy || conflict} onClick={() => openAction({
            type: "reopen_issue",
            issueId: issue.id,
            title: "Reopen issue with reason"
          })}>Reopen issue</Button>}</div>}</div>)}</div> : <Empty title="No QA issues recorded" icon={ShieldCheck}>Open major issues block affected and downstream gates. Open critical issues block every gate.</Empty>}</section>;
  const renderDates = () => {
    const monthEvents = events.filter(event => event.date.slice(0, 7) === month);
    const [year, monthNumber] = month.split("-").map(Number);
    const first = new Date(year, monthNumber - 1, 1);
    const days = new Date(year, monthNumber, 0).getDate();
    const padding = (first.getDay() + 6) % 7;
    const shift = amount => {
      const next = new Date(year, monthNumber - 1 + amount, 1);
      setMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
    };
    return <section className={styles.card}><div className={styles.panelHeading}><div><h2>QA dates</h2><p>Project-source deadlines and survey dates · Australia/Sydney</p></div><div className={styles.actions}><Button onClick={() => setCalendarView(calendarView === "list" ? "calendar" : "list")} icon={CalendarDays}>{calendarView === "list" ? "Calendar view" : "List view"}</Button></div></div><div className={styles.filters}><button type="button" className={styles.iconButton} aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft size={16} /></button><label className={styles.field}><span className={styles.srOnly}>Calendar month</span><input className={styles.input} type="month" value={month} onChange={event => event.target.value && setMonth(event.target.value)} /></label><button type="button" className={styles.iconButton} aria-label="Next month" onClick={() => shift(1)}><ChevronRight size={16} /></button><span className={styles.note}>{monthEvents.length} recorded dates</span></div>{calendarView === "calendar" ? <div className={styles.calendar}>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => <div className={styles.calendarWeek} key={day}>{day}</div>)}{Array.from({
          length: padding
        }, (_, i) => <div className={styles.calendarDay} key={`pad:${i}`} aria-hidden="true" />)}{Array.from({
          length: days
        }, (_, i) => {
          const day = `${month}-${String(i + 1).padStart(2, "0")}`;
          return <div className={styles.calendarDay} key={day}><span>{i + 1}</span>{monthEvents.filter(event => event.date.slice(0, 10) === day).map(event => <button type="button" className={styles.calendarEvent} key={event.id} title={`${event.title} · ${event.type}`} onClick={() => openEvent(event)}>{event.title}</button>)}</div>;
        })}</div> : monthEvents.length ? monthEvents.map(event => <div className={styles.dateGroup} key={event.id}><div className={styles.dateBadge}><strong>{new Date(event.date).getUTCDate()}</strong>{new Intl.DateTimeFormat("en-AU", {
            month: "short",
            timeZone: "UTC"
          }).format(new Date(event.date))}</div><div><button type="button" className={styles.taskButton} onClick={() => openEvent(event)}>{event.title}</button><p className={styles.note}>{event.type} · {event.person || "Project milestone"} · {date(event.date)}</p><Status value={event.status} /></div></div>) : <Empty title="No QA dates this month" icon={CalendarDays}>Recorded task, gate, plan, component, output and project milestone dates will appear here. Company calendars and private leave details are not inferred.</Empty>}<p className={styles.note}>QA deadlines are reminders and do not allocate extra capacity hours. Company-wide deadlines and availability overlays require authorised source records. No statutory, tax, tender or leave dates are hard-coded.</p></section>;
  };
  const exportPDF = async () => {
    if (!workspace || !session?.access_token || pdfBusy) return;
    setPdfBusy(true); setError(null);
    try {
      const query = new URLSearchParams({ projectId: workspace.projectId, ...(staffMode ? { audience: "staff" } : {}) });
      const response = await fetch(`/api/project-qa/pdf?${query}`, { headers: { Authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
      if (!response.ok) { const result = await response.json(); throw Object.assign(new Error(result.error || "The QA PDF could not be generated."), { code: result.code }); }
      const blob = await response.blob(), url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = "Ecology-Consulting-Project-QA.pdf"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("Landscape PDF downloaded. It records the current saved QA status.");
    } catch (error) { setError(error); } finally { setPdfBusy(false); }
  };
  const renderPortfolio = () => {
    const rows = list(currentPortfolio?.projects).filter(item => !search || `${item.name} ${item.client_name || item.clientName || ""} ${item.project_number || item.projectNumber || ""}`.toLowerCase().includes(search.toLowerCase()));
    return <section className={`${styles.card} ${portfolioMode ? styles.portfolioQaCard : ""}`}><div className={styles.panelHeading}><div><p className={styles.eyebrow}>{portfolioMode ? "Portfolio control · quality assurance" : "Authorised project QA"}</p><h2>{portfolioMode ? "Portfolio QA status overview" : staffMode ? "Your authorised projects" : "Project QA overview"}</h2><p>{portfolioMode ? "All active projects, current QA stage, status and named allocation in one view." : staffMode ? "Project access and personal allocations are checked by the server." : "Select a project to inspect its independent review, authority and release controls."}</p></div></div><div className={styles.filters}><label className={styles.search}><span className={styles.srOnly}>Search authorised projects</span><Search size={14} /><input className={styles.input} placeholder="Search project, number or client" value={search} onChange={event => setSearch(event.target.value)} /></label><label className={styles.field}><span className={styles.srOnly}>Select project</span><select className={styles.select} value="" onChange={event => {
            if (event.target.value) {
              setSelectedProjectId(event.target.value);
              setSearch("");
            }
          }}><option value="">Choose a project…</option>{list(currentPortfolio?.projects).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>{portfolioMode && <div className={styles.portfolioQaLegend}><span><i className={styles.portfolioQaDot} />Current QA stage</span><span><i className={`${styles.portfolioQaDot} ${styles.portfolioQaDotAmber}`} />In progress / review</span><span><i className={`${styles.portfolioQaDot} ${styles.portfolioQaDotRed}`} />Action required</span></div>}<div className={styles.portfolioQaRows} role="table" aria-label="Portfolio QA status"><div className={styles.portfolioQaHeader} role="row"><span role="columnheader">Project</span><span role="columnheader">Current QA stage</span><span role="columnheader">Status</span><span role="columnheader">Allocated staff</span><span role="columnheader">Action</span></div><div className={styles.stack}>{rows.map(item => {
            const s = item.workspace ? acceptedSummary(item.workspace, today) : null;
            const stage = item.workspace ? portfolioStageSummary(item.workspace) : null;
            const allocated = list(currentPortfolio?.staff).filter(person => person.projectId === item.id);
            const stageTone = stage?.status === "Complete" ? "green" : stage?.status === "In progress" ? "amber" : stage?.status === "Not configured" ? "red" : "";
            return <div className={`${styles.portfolioQaRow} ${stageTone ? styles[`portfolioQaRow${stageTone[0].toUpperCase()}${stageTone.slice(1)}`] : ""}`} role="row" key={item.id}><div className={styles.portfolioQaProject} role="cell"><span className={styles.eyebrow}>{item.project_number || item.projectNumber || "Project record"}</span><strong>{item.name}</strong><small>{item.client_name || item.clientName || "Client not recorded"}</small></div><div className={styles.portfolioQaStage} role="cell"><strong>Stage {stage?.id || "—"}</strong><span>{stage?.title || "QA workspace unavailable"}</span><small>{stage ? `${stage.accepted}/${stage.total} accepted · ${stage.percentage}%` : "Refresh to check"}</small></div><div className={styles.portfolioQaStatus} role="cell">{stage ? <Status value={stage.status === "Complete" ? "approved" : stage.status === "In progress" ? "in_progress" : stage.status === "Not configured" ? "blocked" : "not_started"} label={stage.status} /> : <Status value="blocked" label="Unavailable" />}<small>{s ? `${s.overdue} overdue · ${s.reviews + s.approvals} reviews / approvals` : "QA summary unavailable"}</small></div><div className={styles.portfolioQaPeople} role="cell">{allocated.length ? allocated.slice(0, 4).map(person => <span key={`${item.id}:${person.id}`}><Users size={12} />{person.name}{person.role ? ` · ${person.role}` : ""}</span>) : <span className={styles.portfolioQaUnassigned}>No active allocation recorded</span>}{allocated.length > 4 && <small>+{allocated.length - 4} more allocated staff</small>}</div><div className={styles.portfolioQaAction} role="cell"><Button icon={ArrowRight} onClick={() => {
                setSelectedProjectId(item.id);
                setSearch("");
                setStageId("00");
              }}>{portfolioMode ? "Open project QA" : "Open Internal QA"}</Button>{item.deliverableSourceCurrent === false && <small className={styles.portfolioQaWarning}>Saved deliverables changed — revise the authorised QA plan.</small>}</div></div>;
            })}</div></div>{!rows.length && <Empty title="No authorised projects to display">Only projects returned by the permission-checked API are shown. Adjust your search or ask the project manager to confirm your allocation.</Empty>}{!portfolioMode && <div className={styles.actions} style={{
        marginTop: 16
      }}><Button icon={ChevronLeft} disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - 25))}>Previous</Button><span className={styles.note}>Projects {list(currentPortfolio?.projects).length ? offset + 1 : 0}–{offset + list(currentPortfolio?.projects).length}</span><Button icon={ChevronRight} disabled={loading || !(currentPortfolio?.pagination?.hasMore === true)} onClick={() => setOffset(offset + 25)}>Next</Button></div>}</section>;
  };
  const renderTaskDetail = task => <><div className={styles.inline}><Status value={task.status} /><span className={styles.pill}>Evidence/work v{task.version || 0} · {task.applicability}</span></div><section className={styles.drawerSection}><h3>Requirement & acceptance criteria</h3><p>{task.description || task.definition.title}</p><ul className={styles.list}>{task.acceptance_criteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul>{task.source_type === "added_control" && <p>Added control from the detailed fieldwork briefing/release requirements.</p>}{task.requirementResponse && <p>Stage 00 requirement response: <strong>{task.requirementResponse}</strong>. This is separate from workflow acceptance.</p>}</section><section className={styles.drawerSection}><h3><Users size={15} />Named allocation</h3><div className={styles.recordMeta}><span>Responsible<strong>{name(task.ownerId)}</strong></span><span>Independent reviewer<strong>{name(task.reviewerId)}</strong></span><span>Delegated approver<strong>{name(task.approverId)}</strong></span><span>Catalogue default roles<strong>{task.default_owner_role} / {task.default_reviewer_role}</strong></span></div>{canManage && !task.restricted && !CONTROLLED_TASKS[task.id] && <div className={styles.actions}><Button icon={Settings2} disabled={busy || conflict} onClick={() => taskAction("assign_task", task, "Allocate responsible, reviewer and approver")}>Edit allocation & due date</Button></div>}</section><section className={styles.drawerSection}><h3><CalendarDays size={15} />Work & decision dates</h3><div className={styles.recordMeta}>{[["Planned start", task.plannedStart], ["Due", task.dueDate], ["Work completed", task.completedAt], ["Reviewed", task.reviewedAt], ["Approved", task.approvedAt], ["Closed", task.closedAt]].map(([label, value]) => <span key={label}>{label}<strong>{date(value, !["Due", "Planned start"].includes(label))}</strong></span>)}</div><p className={styles.note}>Decision timestamps and identities are captured by the server, not typed into this form.</p></section><section className={styles.drawerSection}><h3><FolderOpen size={15} />Evidence & controlled versions</h3><p>Required evidence:</p><ul className={styles.list}>{task.required_evidence.map((item, index) => <li key={index}>{item}</li>)}</ul>{renderEvidence(task.evidence)}{personalActions && !task.restricted && !CONTROLLED_TASKS[task.id] && userId === task.ownerId && <div className={styles.actions}><Button icon={Plus} disabled={busy || conflict} onClick={() => taskAction("add_evidence", task, "Retain a controlled evidence link")}>{isAccepted(task) ? "Link revised controlled evidence" : "Link controlled evidence"}</Button></div>}{list(task.snapshots).length > 0 && <details><summary>Inspect retained accepted snapshots</summary><pre style={{
          fontSize: 10,
          whiteSpace: "pre-wrap"
        }}>{JSON.stringify(task.snapshots, null, 2)}</pre></details>}</section>{renderReviewComments(task, "task", personalActions && !task.restricted)}{personalActions && !task.restricted && userId === task.reviewerId && !CONTROLLED_TASKS[task.id] && <div className={styles.actions}><Button icon={MessageSquare} disabled={busy || conflict} onClick={() => taskAction("add_comment", task, "Add a QA review comment")}>Add comment</Button></div>}<section className={styles.drawerSection}><h3><ShieldCheck size={15} />Independent workflow actions</h3>{readOnly ? <p>Design preview: decisions and allocations are inspectable only. No project changes can be made.</p> : !personalActions || task.restricted || CONTROLLED_TASKS[task.id] ? <><p>{task.restricted ? "This control’s evidence and decisions are restricted to the authorised administrator workspace." : CONTROLLED_TASKS[task.id] ? "This control is completed by its linked gate, controlled plan or final-release action, not an ordinary task tick." : "Decision controls are unavailable for this workspace."}</p>{CONTROLLED_TASKS[task.id] && <Button onClick={() => {
          if (CONTROLLED_TASKS[task.id] === "plan") {
            setDetail(null);
            setTab("fieldwork");
          } else setDetail({
            kind: "gate",
            id: CONTROLLED_TASKS[task.id]
          });
        }}>Inspect linked release control</Button>}</> : <><p>Each action is rechecked by the server against named allocation, independence, current evidence and delegated authority.</p><div className={styles.actions}>{userId === task.ownerId && !isAccepted(task) && <>{["assigned"].includes(task.status) && <Button disabled={busy || conflict} onClick={() => taskAction("start_task", task, "Start allocated work")}>Start work</Button>}{["assigned", "in_progress", "amendments_required"].includes(task.status) && <Button primary disabled={busy || conflict} onClick={() => taskAction("submit_task", task, "Submit completed work for independent review")}>Submit for review</Button>}{task.applicability === "conditional" && !["09.11", "09.12", "09.13", "09.14", "09.15"].includes(task.id) && !(workspace.projectType === "BDAR" && (["00.03.03", "10.07", "10.08"].includes(task.id) || task.stageId === "08" && task.id !== "08.11")) && ![...REVIEW, "awaiting_approval", "na_proposed"].includes(task.status) && <Button disabled={busy || conflict} onClick={() => taskAction("propose_na", task, "Propose non-applicability")}>Propose N/A</Button>}</>}{userId === task.reviewerId && userId !== task.ownerId && REVIEW.includes(task.status) && <Button primary disabled={busy || conflict} onClick={() => taskAction("review_task", task, "Record your independent technical review")}>Review current version</Button>}{userId === task.approverId && ["awaiting_approval", "na_proposed"].includes(task.status) && <Button primary disabled={busy || conflict || !validDelegation(task.id) || [task.ownerId, task.reviewerId].includes(userId) || (task.status === "awaiting_approval" && task.review?.version !== task.version)} onClick={() => taskAction(task.status === "na_proposed" ? "approve_na" : "approve_task", task, task.status === "na_proposed" ? "Authorise the N/A disposition" : "Make a delegated approval decision")}>{task.status === "na_proposed" ? "Authorise N/A" : "Approve current version"}</Button>}{userId === task.ownerId && task.status === "approved" && <Button disabled={busy || conflict} onClick={() => taskAction("close_task", task, "Close and retain the accepted record")}>Close accepted task</Button>}</div>{userId === task.approverId && !validDelegation(task.id) && <p className={styles.note}>Approval requires your personally accepted, current delegation covering this task or stage.</p>}{!mine(task) && <p className={styles.note}>You are not allocated a decision role on this task.</p>}</>}</section><section className={styles.drawerSection}><h3><History size={15} />Task audit</h3>{renderAudit(audit.filter(entry => entry.taskId === task.id || entry.entityId === task.id || entry.entity_id === task.id), true)}</section></>;
  const renderGateDetail = gate => <><Status value={gateStatus(gate)} /><section className={styles.drawerSection}><h3>Release prerequisites</h3><p>{GATE_REQUIREMENTS[gate.id]}</p><ul className={styles.list}>{list(gate.blockers || gate.reasons).map((reason, index) => <li key={index}>{text(reason)}</li>)}</ul>{!list(gate.blockers || gate.reasons).length && gateStatus(gate) !== "approved" && <p className={styles.note}>{gateStatus(gate) === "ready" ? "Prerequisites satisfied; the named delegated approver must still record a decision." : "A server-verified readiness decision has not been recorded."}</p>}</section><section className={styles.drawerSection}><h3>Independent gate allocation</h3><div className={styles.recordMeta}><span>Responsible<strong>{name(gate.ownerId)}</strong></span><span>Reviewer<strong>{name(gate.reviewerId)}</strong></span><span>Approver<strong>{name(gate.approverId)}</strong></span><span>Due<strong>{date(gate.dueDate)}</strong></span><span>Reviewed<strong>{date(gate.reviewedAt, true)}</strong></span><span>Decision<strong>{date(gate.approvedAt, true)}</strong></span></div>{canManage && <div className={styles.actions}><Button disabled={busy || conflict} onClick={() => gateAction("assign_gate", gate, `Allocate ${gate.id} decision roles`)}>Edit gate allocation</Button></div>}</section><section className={styles.drawerSection}><h3>Retained gate evidence</h3>{renderEvidence(gate.evidence)}</section>{renderReviewComments(gate, "gate", personalActions && !gate.restricted)}{personalActions && !gate.restricted && userId === gate.reviewerId && userId !== gate.ownerId && <div className={styles.actions}><Button icon={MessageSquare} disabled={busy || conflict} onClick={() => gateAction("add_comment", gate, `Add a ${gate.id} review comment`)}>Add comment</Button></div>}{personalActions && !gate.restricted && <section className={styles.drawerSection}><h3>Gate decision</h3><div className={styles.actions}>{userId === gate.ownerId && !["approved", "submitted", "awaiting_approval"].includes(gate.status) && <Button disabled={busy || conflict} onClick={() => gateAction("submit_gate", gate, `Submit ${gate.id} for independent review`)}>Submit gate for review</Button>}{userId === gate.reviewerId && userId !== gate.ownerId && REVIEW.includes(gate.status) && <Button disabled={busy || conflict} onClick={() => gateAction("review_gate", gate, `Review ${gate.id} release prerequisites`)}>Review gate</Button>}{userId === gate.approverId && gate.status !== "approved" && <Button primary disabled={busy || conflict || !validDelegation(`gate:${gate.id}`) || [gate.ownerId, gate.reviewerId].includes(userId) || gate.status !== "awaiting_approval" || gate.review?.version !== gate.version} onClick={() => gateAction("approve_gate", gate, `Approve ${gate.id} release`)}>Approve release</Button>}</div><p className={styles.note}>Readiness does not authorise release. The server rechecks all prerequisites and the exact gate version at decision time.</p></section>}{gate.id === "GF" && (() => { const lifecycle = releaseLifecycle(workspace); const isCurrent = record => record.finalGateVersion === lifecycle.gateVersion; return <section className={styles.drawerSection}><h3>Final report lifecycle</h3><p>Current final gate v{lifecycle.gateVersion ?? "not recorded"} · release state: <Status value={lifecycle.status} /></p><div className={styles.recordMeta}><span>Approved for issue<strong>{date(workspace.release?.approvedAt || gate.approvedAt, true)}</strong></span><span>Current submission receipt<strong>{lifecycle.currentSubmission ? date(lifecycle.currentSubmission.at, true) : "Not recorded for current GF version"}</strong></span><span>Current archive<strong>{lifecycle.currentArchive ? date(lifecycle.currentArchive.at, true) : "Not recorded for current GF version"}</strong></span><span>Certified<strong>{date(workspace.release?.certification?.at, true)}</strong></span></div>{(lifecycle.submissions.length || lifecycle.archives.length) > 0 && <div className={styles.stack}><h4>Submission and archive history</h4>{lifecycle.submissions.map((record, index) => <div className={styles.record} key={`submission:${record.id || index}`}><strong>{isCurrent(record) ? "Current" : "Historical"} submission receipt · GF v{record.finalGateVersion ?? "unknown"}</strong><p>{date(record.at, true)}</p></div>)}{lifecycle.archives.map((record, index) => <div className={styles.record} key={`archive:${record.id || index}`}><strong>{isCurrent(record) ? "Current" : "Historical"} archive · GF v{record.finalGateVersion ?? "unknown"}</strong><p>{date(record.at, true)}</p></div>)}</div>}{personalActions && <div className={styles.actions}>{!workspace.release?.certification && (userId === governance.assessorId || workspace.projectType !== "BDAR" && userId === gate.approverId) && <Button disabled={busy || conflict} onClick={() => openAction({ type: "certify_release", title: "Record certification or authorised non-BAM disposition" })}>Record certification</Button>}{userId === governance.projectManagerId && gate.status === "approved" && lifecycle.canSubmit && <Button disabled={busy || conflict} onClick={() => openAction({ type: "submit_release", title: "Record actual submission receipt" })}>Record submission receipt</Button>}{userId === governance.projectManagerId && gate.status === "approved" && lifecycle.canArchive && <Button disabled={busy || conflict} onClick={() => openAction({ type: "archive_release", title: "Record document archive" })}>Record archive</Button>}</div>}<p className={styles.note}>Internal certification does not imply external authority acceptance. Submission records a receipt; it does not send a report. A historical receipt or archive never satisfies the current final-gate version.</p></section>; })()}</>;
  const renderPlanDetail = plan => <><Status value={plan.status} /><section className={styles.drawerSection}><h3>Controlled plan v{plan.version}</h3><p>{plan.title}</p><div className={styles.recordMeta}><span>Responsible<strong>{name(plan.ownerId)}</strong></span><span>Reviewer<strong>{name(plan.reviewerId)}</strong></span><span>Approver<strong>{name(plan.approverId)}</strong></span><span>Technical approval<strong>{date(plan.approvedAt, true)}</strong></span></div></section><section className={styles.drawerSection}><h3>Plan evidence & references</h3>{renderEvidence(plan.evidence)}{list(plan.references).map((reference, index) => <div className={styles.record} key={reference.id || index}><h3><RecordLink url={reference.url}>{reference.title}</RecordLink></h3><p>{reference.authority} · Version {reference.version || "Not recorded"} · {reference.clause || "Clause not recorded"}</p><p>Effective {date(reference.effectiveDate)} · Accessed {date(reference.accessedAt)} · Reviewer {name(reference.reviewerId)}</p></div>)}</section>{renderReviewComments(plan, "plan", personalActions && !plan.restricted)}{personalActions && !plan.restricted && userId === plan.reviewerId && userId !== plan.ownerId && <div className={styles.actions}><Button icon={MessageSquare} disabled={busy || conflict} onClick={() => planAction("add_comment", plan, "Add a controlled plan review comment")}>Add comment</Button></div>}<section className={styles.drawerSection}><h3>Person/activity acknowledgements</h3>{list(workspace.acknowledgements).filter(ack => ack.planId === plan.id).map((ack, index) => <div className={styles.record} key={ack.id || index}><h3>{name(ack.userId)} · {ack.activityId}</h3><p>Plan v{ack.planVersion} · requirements v{ack.requirementsVersion || 1} · {date(ack.acknowledgedAt || ack.at, true)}</p><p>{ack.declaration}</p>{(ack.planVersion !== plan.version || (ack.requirementsVersion || 1) !== (plan.requirementsVersion || 1)) && <Status value="blocked" label="Superseded — fresh acknowledgement required" />}</div>)}{!list(workspace.acknowledgements).some(ack => ack.planId === plan.id) && <p>No personal acknowledgements retained.</p>}</section>{personalActions && <section className={styles.drawerSection}><h3>Controlled plan workflow</h3><div className={styles.actions}>{canManage && <Button disabled={busy || conflict} onClick={() => planAction("set_plan_requirements", plan, "Set activity-specific personnel requirements")}>Set personnel & activities</Button>}{personalActions && userId === plan.ownerId && <Button disabled={busy || conflict} onClick={() => planAction("revise_plan", plan, "Materially revise controlled plan")}>Revise controlled plan</Button>}{userId === plan.ownerId && ["assigned", "in_progress", "amendments_required"].includes(plan.status) && <Button disabled={busy || conflict} onClick={() => planAction("submit_plan", plan, "Submit controlled plan for review")}>Submit plan for review</Button>}{userId === plan.reviewerId && userId !== plan.ownerId && REVIEW.includes(plan.status) && <Button disabled={busy || conflict} onClick={() => planAction("review_plan", plan, "Review controlled methodology and references")}>Record technical review</Button>}{userId === plan.approverId && plan.status === "awaiting_approval" && <Button primary disabled={busy || conflict || !validDelegation(`plan:${plan.id}`) || [plan.ownerId, plan.reviewerId].includes(userId)} onClick={() => planAction("approve_plan", plan, "Approve the exact controlled plan version")}>Approve plan version</Button>}</div><p className={styles.note}>Material revision retains earlier records, reopens impacted acceptance and requires fresh acknowledgements.</p></section>}</>;
  const renderGovernance = <><section className={styles.drawerSection}><h3>Project governance</h3><div className={styles.recordMeta}><span>Project Manager<strong>{name(governance.projectManagerId)}</strong></span><span>Overseeing Senior Ecologist<strong>{name(governance.seniorEcologistId)}</strong></span><span>Accredited Assessor<strong>{name(governance.assessorId)}</strong></span><span>Delegating authorities<strong>{list(governance.delegatingAuthorityIds).map(name).join(", ") || "Not configured"}</strong></span></div>{isAdmin && <div className={styles.actions}><Button disabled={busy || conflict} onClick={() => openAction({
          type: "set_governance",
          title: "Edit named project governance"
        })}>Edit governance</Button>{canDelegate && <Button disabled={busy || conflict} onClick={() => openAction({
          type: "grant_delegation",
          title: "Grant a scoped, evidenced delegation"
        })}>Grant delegation</Button>}</div>}{canDelegate && !isAdmin && <div className={styles.actions}><Button disabled={busy || conflict} onClick={() => openAction({
          type: "grant_delegation",
          title: "Grant a scoped, evidenced delegation"
        })}>Grant delegation</Button></div>}</section><section className={styles.drawerSection}><h3>Delegations & personal acceptance</h3>{list(workspace?.delegations).map(delegation => <div className={styles.record} key={delegation.id}><div className={styles.recordHeader}><h3>{name(delegation.delegateId)}</h3><Status value={delegation.revokedAt ? "revoked" : new Date(delegation.expiresAt).getTime() <= Date.now() ? "expired" : delegation.acceptedAt ? "accepted" : "pending"} /></div><p>Scope: {list(delegation.scopes).join(", ")}</p><p>Effective {date(delegation.effectiveFrom)} · Expires {date(delegation.expiresAt)}</p><p>Competence evidence: {delegation.competenceEvidence || "Not recorded"}</p><p>Personally accepted: {date(delegation.acceptedAt, true)}</p>{personalActions && !delegation.revokedAt && <div className={styles.actions}>{delegation.delegateId === userId && !delegation.acceptedAt && new Date(delegation.expiresAt).getTime() > Date.now() && <Button disabled={busy || conflict} onClick={() => openAction({
            type: "accept_delegation",
            delegationId: delegation.id,
            title: "Personally accept this delegation"
          })}>Accept my delegation</Button>}{canDelegate && <Button disabled={busy || conflict} onClick={() => openAction({
            type: "revoke_delegation",
            delegationId: delegation.id,
            title: "Revoke delegation with reason"
          })}>Revoke delegation</Button>}</div>}</div>)}{!list(workspace?.delegations).length && <p>No scoped delegations recorded. Admin access alone never grants technical signing authority.</p>}</section></>;
  const setup = qaConfigurationSummary(workspace, data?.summary);
  const Heading = embedded ? "h2" : "h1";
  const renderSetup = <section className={styles.setupPanel} aria-label="QA configuration readiness">
    <div className={styles.panelHeading}><div><h3>Ecology Consulting · QA process setup</h3><p>Configure the Stage 00–10 master pathway for this project before Review &amp; activate.</p></div><span className={styles.pill}>{setup.configured ? "Configuration saved" : "Configuration not saved"}</span></div>
    <ol className={styles.setupSteps}>
      <li><strong>Set named governance</strong><p>Confirm project type, Project Manager, Senior Ecologist and delegating authorities. No person is automatically allocated every task.</p></li>
      <li><strong>Tailor each QA activity</strong><p>Use Stage explorer to allocate responsible, independent review and approval delegates with due dates. Conditional N/A needs a reason and an authorised decision.</p></li>
      <li><strong>Prepare commencement approval</strong><p>Allocate the G0 roles, retain establishment evidence and complete its independent review and delegated approval. Mandatory requirements cannot be excluded.</p></li>
    </ol>
    <div className={styles.setupCounts}><span>Applicable controls<strong>{setup.applicable}</strong></span><span>Distinct named role allocations<strong>{setup.allocated} / {setup.applicable}</strong></span><span>Without a due date<strong>{setup.undated}</strong></span><span>N/A decisions<strong>{setup.naApproved} authorised · {setup.naPending} pending</strong></span></div>
    <p className={styles.note}>Configuration saved means named governance has been retained, not that every activity is allocated or approved. Each form saves its own audited change. Continue does not save an open form or approve G0; project activation still requires the server-checked commencement gate.</p>
    <div className={styles.actions}><Button icon={Users} onClick={() => openDetail({ kind: "governance" })}>Configure governance &amp; delegations</Button><Button icon={ListChecks} onClick={() => setTab("stages")}>Allocate QA activities</Button><Button icon={ShieldCheck} onClick={() => openDetail({ kind: "gate", id: "G0" })}>Configure commencement gate</Button>{isAdmin && !qaApplicabilityPending && <Button icon={ShieldCheck} onClick={() => openAction({ type: "request_qa_applicability", requestedStatus: qaApplicability.status === "not_applicable" ? "applicable" : "not_applicable", title: "Request whole QA plan applicability" })}>{qaApplicability.status === "not_applicable" ? "Request QA plan restoration" : "Request whole QA plan N/A"}</Button>}{qaApplicabilityPending && userId === governance.seniorEcologistId && <Button icon={ShieldCheck} onClick={() => openAction({ type: "review_qa_applicability", decision: "accepted", title: "Review whole QA plan applicability" })}>Review QA plan N/A</Button>}</div>
  </section>;
  const setupStageRows = catalogue.stages.map(item => {
    const stageTasks = tasks.filter(task => task.stageId === item.id);
    const applicable = stageTasks.filter(task => task.status !== "na_approved");
    const acceptedCount = applicable.filter(isApplicableAccepted).length;
    return { ...item, total: applicable.length, accepted: acceptedCount, status: applicable.length && acceptedCount === applicable.length ? "complete" : acceptedCount || item.id === "00" ? "active" : "blocked" };
  });
  const renderSetupSummary = <section className={styles.qaSetupSummary} aria-label="QA plan setup summary">
    <div className={styles.qaSetupSummaryHead}><div><p className={styles.eyebrow}>Step 6 of 7 · QA process setup</p><h2>Set up the QA plan</h2><p>Confirm governance, allocate the staged QA pathway and prepare commencement. Saving setup does not approve release.</p></div><span className={`${styles.status} ${setup.configured ? styles.green : styles.amber}`}>{setup.configured ? "Configuration saved" : "Setup required"}</span></div>
    <div className={styles.setupApplicabilityBar}><div><span className={styles.label}>Whole QA plan disposition</span><strong>{qaApplicability.status === "not_applicable" ? "Not applicable" : "Applicable"}</strong>{qaApplicabilityPending && <p className={styles.note}>Review pending: {qaApplicability.request?.requestedStatus === "not_applicable" ? "N/A" : "restore applicable"} requested. Independent Senior Ecologist review required.</p>}{qaApplicability.status === "not_applicable" && <p className={styles.note}>Reason: {qaApplicability.request?.reason || "Retained in audit history"}. Existing QA records are retained.</p>}</div><Status value={qaApplicabilityPending ? "pending" : qaApplicability.status === "not_applicable" ? "na_approved" : "not_started"} label={qaApplicabilityPending ? "Review pending" : qaApplicability.status === "not_applicable" ? "Whole plan N/A" : "Applicable"} /></div>
    <div className={styles.qaSetupSummaryGrid}><div><span className={styles.label}>Governance</span><strong>{setup.configured ? "Named governance saved" : "Required"}</strong><small>Project Manager, Senior Ecologist and delegates</small></div><div><span className={styles.label}>QA pathway</span><strong>{setup.allocated} / {setup.applicable} allocations</strong><small>{setup.undated} controls still need dates</small></div><div><span className={styles.label}>Commencement gate</span><strong>{qaConfigurationSummary(workspace, data?.summary).g0Approved ? "Approved" : "Blocked"}</strong><small>G0 approval remains separate from setup</small></div></div>
    <p className={styles.note}>Use the Project lifecycle · 11 stages rail below to move between stages. The setup summary stays focused on readiness, allocation and commencement.</p>
    <div className={styles.actions}><Button icon={Users} onClick={() => openDetail({ kind: "governance" })}>Configure governance</Button><Button icon={ListChecks} onClick={() => setTab("stages")}>Allocate stage controls</Button><Button icon={ShieldCheck} onClick={() => openDetail({ kind: "gate", id: "G0" })}>Configure G0 gate</Button></div>
    <details className={styles.qaSetupDetails}><summary>Open detailed QA plan setup</summary><p>Use the detailed controls only when you need to edit allocations, dates, evidence, regulatory checks or independent decisions.</p>{renderSetup}{renderRegulatory}</details>
  </section>;
  const overviewContext = staffMode && !embedded && !setupMode || embedded && !readOnly && !setupMode && tab === "dashboard";
  const renderStaffOverview = workspace && overviewContext && !detail && !action ? <StaffQAOverview project={project} workspace={workspace} tasks={tasks} summary={summary} personalRows={personalRows} events={events} issues={workspace.issues} today={today} loading={loading} procedureBusy={procedureBusy} regulatoryRoles={{ principalInvestigator: name(governance.assessorId), seniorEcologists: [governance.seniorEcologistId, ...(list(governance.delegatingAuthorityIds) || [])].filter(Boolean).map(name).join(", "), assessors: [governance.assessorId].filter(Boolean).map(name).join(", ") }} onRefresh={() => load({ silent: true })} onDownloadProcedure={downloadProcedure} onOpenAction={openCurrentAction} onOpenDate={openEvent} onOpenGovernance={() => openDetail({ kind: "governance" })} onSetTab={setTab} onSetStage={id => { setStageId(id); setTab("stages"); }} onApplicability={personalActions && [governance.seniorEcologistId, governance.overseeing_senior_ecologist_id].filter(Boolean).includes(userId) ? () => openAction({ type: "review_qa_applicability", decision: "accepted", title: "Review whole QA plan applicability" }) : null} /> : null;
  const detailTitle = action?.title || (selectedTask ? selectedTask.title : detail?.kind === "gate" ? `${detail.id} · ${GATE_NAMES[detail.id]}` : detail?.kind === "plan" ? workspace?.plans?.[detail.id]?.title || "Controlled plan" : detail?.kind === "governance" ? "Governance & delegated authority" : detail?.record?.title || "QA record");
  if (renderStaffOverview) return <article className={`${styles.root} ${styles.staffRoot} ${embedded ? styles.embedded : ""}`} data-qa-context="staff-overview" aria-busy={loading || busy}><div className={styles.body}>{error && <div className={styles.error} role="alert"><strong>Action could not be completed</strong><p>{error.message}</p></div>}{(pendingRefresh || childDirty) && <div className={styles.notice} role="status"><p>{pendingRefresh ? "A server refresh is pending. Your exact-version draft is retained; signing is paused until you reconcile." : "Local QA input is retained. Background reconciliation is deferred while you edit."}</p></div>}{message && <p className={styles.success} role="status">{message}</p>}{renderStaffOverview}</div></article>;
  return <article className={`${styles.root} ${embedded ? styles.embedded : ""} ${setupMode ? styles.setupRoot : ""}`} data-qa-context={setupMode ? "setup" : embedded ? "tracker" : "standalone"} aria-busy={loading || busy}>{readOnly && <div className={styles.previewBanner}>Design preview · illustrative data · no live project changes</div>}<header className={styles.header}><div className={styles.topline}><img src="/ec-qa-logo.png" className={styles.logo} alt="Ecology Consulting" /><div className={styles.breadcrumb}><span>{embedded ? setupMode ? "Initiate & plan · Step 6" : "Project Tracker" : "Project Operations"}</span><ChevronRight size={12} /><strong>{staffMode && !workspace ? "My QA tasks" : "Internal QA"}</strong></div></div><div className={styles.headingRow}><div><p className={styles.eyebrow}><ShieldCheck size={14} />Project quality assurance</p><Heading>{setupMode ? "QA process setup" : embedded ? "Internal QA" : workspace ? project.name || "Project Internal QA" : staffMode ? "My QA tasks" : "Project QA overview"}</Heading>{embedded && <p className={styles.embeddedProject}>{project.name || "Selected project"}</p>}<p className={styles.subtitle}>{workspace ? <><span className={styles.projectNumber}>{project.project_number || project.projectNumber || project.number || "Number not recorded"}</span>{project.client_name || project.clientName || project.client || "Client not recorded"} · {workspace.projectType} · Template {workspace.templateVersion}</> : "Independent review. Named authority. A retained record of every decision."}</p></div><div className={styles.actions}>{onBack && <Button icon={ArrowLeft} onClick={onBack}>Back</Button>}{!projectId && selectedProjectId && !readOnly && <Button icon={ArrowLeft} disabled={busy} onClick={() => {
            setSelectedProjectId(null);
            setDetail(null);
            setAction(null);
            setSearch("");
          }}>All projects</Button>}{workspace && <Button icon={Users} onClick={() => openDetail({
            kind: "governance"
          })}>Governance</Button>}{!readOnly && session?.access_token && <Button icon={FileText} disabled={procedureBusy} onClick={downloadProcedure}>{procedureBusy ? "Downloading…" : "QA procedure · draft"}</Button>}{!readOnly && session?.access_token && <Button icon={RefreshCw} disabled={busy || loading} onClick={() => {
            load({ silent: true });
          }}>Refresh</Button>}{workspace && <span className={styles.pill}>{readOnly ? "Read-only preview" : `Server workspace v${workspace.version}`}</span>}</div></div></header><div className={styles.body}>{!readOnly && !session?.access_token ? <section className={styles.card}><Empty title={auth.loading ? "Checking your session…" : "Sign-in required"} icon={LockKeyhole}>{auth.loading ? "The existing portal is checking your authenticated session." : "Sign in through the staff portal to view authorised project QA records. No illustrative records are shown in live mode."}</Empty>{!auth.loading && <div className={styles.actions}><a href="/" className={styles.button}>Return to portal sign-in</a></div>}</section> : <>{error && <div className={styles.error} role="alert"><strong>{error.code === "QA_SCHEMA_REQUIRED" ? "Project QA setup required" : conflict ? "Workspace changed — action not saved" : "Action could not be completed"}</strong><p>{error.code === "QA_SCHEMA_REQUIRED" ? "The QA database schema and atomic save service have not been applied. An authorised administrator must complete the project QA migration before live records can be loaded or saved." : error.message}</p>{error.code && <p>Error code: {error.code}</p>}{list(error.details).length > 0 && <ul className={styles.list}>{list(error.details).map((item, index) => <li key={index}>{text(item)}</li>)}</ul>}{conflict && <p>Your form has been retained. Inspect or copy your input, then close it and refresh the current server version before retrying.</p>}{!workspace && <Button icon={RefreshCw} onClick={load} disabled={loading}>Check again</Button>}</div>}{(pendingRefresh || childDirty) && <div className={styles.notice} role="status"><p>{pendingRefresh ? "A server refresh is pending. Your exact-version draft is retained; signing is paused until you reconcile." : "Local QA input is retained. Background reconciliation is deferred while you edit."}</p><Button disabled={busy} onClick={() => {
  if (!window.confirm("Discard local QA drafts and load the current saved version?")) return;
  setChildDirty(false); setAction(null); setDetail(null); setConflict(false);
  editorState.current = {}; refreshDeferred.current = false; setDraftEpoch(previous => previous + 1);
  pendingPayload.current = null; setPendingRefresh(false); load({ silent: true });
}}>Discard local drafts and refresh</Button></div>}{loading && workspace && <p className={styles.notice} role="status">Refreshing saved QA records; the workspace remains open.</p>}{message && <p className={styles.success} role="status">{message}</p>}{loading && !workspace ? <section className={styles.card}><Empty title="Loading authorised QA records…">Project access, workspace versions and decision capabilities are being checked.</Empty></section> : workspace ? <><nav className={styles.tabs} aria-label="Project QA views">{TABS.map(([id, label, Icon]) => <button type="button" key={id} className={`${styles.tab} ${tab === id ? styles.activeTab : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}><Icon size={14} aria-hidden="true" />{label}</button>)}</nav>{setupMode ? renderSetupSummary : null}{!setupMode && tab === "dashboard" && <details className={styles.supplementary}><summary>Regulatory establishment references</summary>{renderRegulatory}</details>}<details className={styles.supplementary}><summary>Governance and project links</summary><section className={styles.governance} aria-label="Project governance summary"><div><span className={styles.label}>Project Manager</span><strong className={styles.metaValue}>{name(governance.projectManagerId)}</strong><span className={styles.metaSub}>Delivery & accountable allocation</span></div><div><span className={styles.label}>Overseeing Senior Ecologist</span><strong className={styles.metaValue}>{name(governance.seniorEcologistId)}</strong><span className={styles.metaSub}>Technical oversight & competence</span></div><div><span className={styles.label}>Primary external contact</span><strong className={styles.metaValue}>{project.client_contact || "Not recorded"}</strong><span className={styles.metaSub}>Saved project contact</span></div><div><span className={styles.label}>QA template & authority</span><strong className={styles.metaValue}>{workspace.templateVersion}</strong><span className={styles.metaSub}>{list(workspace?.delegations).filter(item => item.acceptedAt && !item.revokedAt).length} accepted delegation records</span></div><div className={styles.integrations}>{[[project.sharepoint_label || "Project folder", project.sharepoint_link, FolderOpen], ["DASH record", project.dash_url || project.dashUrl, FileText], ["Teams channel", project.teams_url || project.teamsUrl, Users], ["Timesheet", project.timesheetUrl, Clock3]].map(([label, url, Icon]) => <span className={styles.integration} key={label}><Icon size={13} aria-hidden="true" />{url ? <RecordLink url={url}>{label} · Link only</RecordLink> : `${label} · Not linked`}</span>)}</div></section></details><section className={styles.summary} aria-label="QA summary">{[["Applicable completion", `${summary.percentage}%`, `${summary.accepted} / ${summary.total} applicable · ${summary.naApproved} N/A authorised`, CheckCircle2, ""], ["Mandatory outstanding", summary.mandatory, "Applicable acceptance required", ListChecks, "statPending"], ["Overdue tasks", summary.overdue, "Sydney project date", Clock3, "statAlert"], ["Pending reviews", summary.reviews, "Independent technical review", FileCheck2, "statActive"], ["Pending approvals", summary.approvals, "Named delegated decisions", ShieldCheck, "statPending"], ["Acknowledgements", summary.acknowledgements, "Current person / plan / activity", Users, "statPending"], ["Blocking issues", summary.blockers, "Major or critical; unverified", ShieldAlert, "statAlert"]].map(([label, value, hint, Icon, className]) => <div className={`${styles.stat} ${value === 0 ? "" : styles[className] || ""}`} key={label}><Icon className={styles.statIcon} size={16} aria-hidden="true" /><strong>{value}</strong><span>{label}</span><small>{hint}</small>{label === "Applicable completion" && <div className={styles.progress}><span style={{
                  width: `${summary.percentage}%`
                }} /></div>}</div>)}</section><div className={styles.panelHeading}><div><h2>Approval gates</h2><p>Approved is a recorded decision. Ready is a prerequisite assessment.</p></div><span className={styles.count}>{Object.keys(GATE_NAMES).filter(id => gateStatus(gateRecord(id)) === "approved").length} / 6 approved</span></div><section className={styles.gates} aria-label="Project approval gates">{Object.entries(GATE_NAMES).map(([id, title]) => {
              const gate = gateRecord(id);
              const status = gateStatus(gate);
              const blockers = list(gate.blockers || gate.reasons);
              return <button type="button" key={id} className={`${styles.gate} ${status === "approved" ? styles.gateGreen : status === "ready" ? styles.gateBlue : styles.gateRed}`} onClick={() => openDetail({
                kind: "gate",
                id
              })} aria-label={`Inspect ${id} ${title}, ${display(status)}`}><span className={styles.gateTop}><span className={styles.gateCode}>{id}</span>{status === "approved" ? <CheckCircle2 size={15} color="#b7e2ad" /> : <LockKeyhole size={14} color="#f1d29c" />}</span><span className={styles.gateTitle}>{title}</span><Status value={status} /><small>{status === "approved" ? date(gate.approvedAt) : blockers.length ? `${blockers.length} blocker${blockers.length === 1 ? "" : "s"} · ${text(blockers[0])}` : "Inspect release prerequisites"}</small>{status !== "approved" && gate.status === "approved" && <small>Recorded approval · {date(gate.approvedAt || gate.approval?.at)} · not currently ready</small>}</button>;
            })}</section><section className={styles.card}><div className={styles.panelHeading}><div><h2>Deliverable QA overview</h2><p>{list(workspace.deliverableQA?.components).length} components · {list(workspace.deliverableQA?.outputs).length} outputs · {display(workspace.deliverableQA?.status || "not_started")}</p></div><Button onClick={() => setTab("deliverables")}>Open Deliverable QA</Button></div></section><section className={styles.card} hidden={tab !== "deliverables"}><div className={styles.panelHeading}><div><h2>Deliverable QA</h2><p>Shared project checks and separate acceptance for each output.</p></div>{!readOnly && <Button onClick={exportPDF} disabled={pdfBusy || busy || !session?.access_token} icon={FileText}>{pdfBusy ? "Generating PDF…" : "Download landscape PDF"}</Button>}</div>{data?.deliverableSourceCurrent === false && <p className={styles.notice} role="alert">Saved deliverables have changed. Generate and authorise a revised QA plan before further acceptance.</p>}<DeliverableQAWorkspace key={`${workspace.projectId}:${userId || "preview"}:${draftEpoch}`} workspace={workspace} deliverables={data?.deliverables || []} library={data?.deliverableQALibrary} staff={staff} capabilities={childDirty ? draftPermissions.current.capabilities : capabilities} userId={userId} readOnly={readOnly} canManage={childDirty ? draftPermissions.current.canManage : canManage} onAction={mutate} busy={busy || conflict || pendingRefresh || revalidating} onDirtyChange={setChildDirty} active={tab === "deliverables"} focusTarget={deliverableFocus} /></section><div>{tab === "dashboard" ? <div className={styles.workspaceGrid}><section className={styles.card}><div className={styles.panelHeading}><h2>Current project actions</h2><Button onClick={() => setTab("stages")}>Explore all 251 controls</Button></div>{actionTable(personalRows.slice(0, 8))}</section>{renderSidebar}</div> : tab === "deliverables" ? null : tab === "stages" ? renderExplorer : tab === "reviews" ? <section className={styles.card}><div className={styles.panelHeading}><div><h2>Review & approval queue</h2><p>Independent technical reviews and delegated acceptance decisions.</p></div><select className={styles.select} aria-label="Queue type" value={queue} onChange={event => setQueue(event.target.value)}><option value="all">Reviews & approvals</option><option value="review">Review queue</option><option value="approval">Approval queue</option></select></div>{filters}{actionTable(actionRows.filter(item => ["review", "approval"].includes(item.phase) && (queue === "all" || queue === item.phase) && matchesCurrentAction(item)))}</section> : tab === "fieldwork" ? renderPlans : tab === "evidence" ? <section className={styles.card}><div className={styles.panelHeading}><div><h2>Evidence & technical references</h2><p>Controlled links, evidence versions and methodology-linked authorities.</p></div></div>{tasks.some(task => task.evidence?.length) ? tasks.filter(task => task.evidence?.length).map(task => <details className={styles.taskSection} key={task.id}><summary><span className={styles.sectionSummary}><ChevronRight size={14} />{task.id} · {task.title}</span><span className={styles.count}>{task.evidence.length} records</span></summary>{renderEvidence(task.evidence)}<button type="button" className={styles.linkButton} onClick={() => openDetail({
                  kind: "task",
                  id: task.id
                })}>Inspect task, decisions & accepted versions <ArrowRight size={13} /></button></details>) : <Empty title="No evidence references retained" icon={FolderOpen}>Allocated people can add controlled HTTPS references from task details. File upload and live document connectors are not configured.</Empty>}{list(workspace.plans).map(plan => <details className={styles.taskSection} key={plan.id}><summary><span className={styles.sectionSummary}><ChevronRight size={14} />{plan.title} · Methodology references</span><span className={styles.count}>v{plan.version}</span></summary>{renderEvidence(plan.evidence)}<button type="button" className={styles.linkButton} onClick={() => openDetail({
                  kind: "plan",
                  id: plan.id
                })}>Inspect reference authority, clause & version <ArrowRight size={13} /></button></details>)}</section> : tab === "issues" ? renderIssues : tab === "audit" ? <section className={styles.card}><div className={styles.panelHeading}><div><h2>Retained audit history</h2><p>Authenticated actors, exact versions and server decision timestamps. The API returns the most recent 50 project events.</p></div></div>{renderAudit(audit)}</section> : renderDates()}</div></> : currentPortfolio ? renderPortfolio() : !error && <section className={styles.card}><Empty title={readOnly ? "Preview workspace not supplied" : "No QA workspace loaded"}>Select an authorised project or refresh the portfolio.</Empty></section>}</>}</div>{(detail || action) && workspace && <div className={styles.overlay} onClick={event => {
      if (event.target === event.currentTarget) closeDrawer();
    }}><section className={styles.drawer} ref={drawerRef} role="dialog" aria-modal="true" aria-labelledby="qa-detail-title"><header className={styles.drawerHeader}><div><p className={styles.eyebrow}>{action ? "Authorised server action" : selectedTask ? `${selectedTask.id} · Stage ${selectedTask.stageId}` : "QA record inspection"}</p><h2 id="qa-detail-title">{detailTitle}</h2></div><button type="button" className={styles.iconButton} ref={closeRef} disabled={busy} onClick={closeDrawer} aria-label="Close QA detail"><X size={18} /></button></header><div className={styles.drawerBody}>{error && <div className={styles.error} role="alert"><strong>{conflict ? "Stale workspace — refresh required" : "Action not saved"}</strong><p>{error.message}</p>{error.code && <p>{error.code}</p>}{list(error.details).map((item, index) => <p key={index}>{text(item)}</p>)}{conflict && <p>Your form is retained. Copy any required input, close this drawer and refresh before retrying.</p>}</div>}{action ? action.type === "update_setup" ? <QASetupBulkForm key={`update_setup:${action.taskIds.join(":")}:${workspace.version}`} action={action} workspace={workspace} staff={staff} busy={busy || conflict || pendingRefresh || revalidating} onSubmit={mutate} onCancel={() => setAction(null)} /> : ["request_qa_applicability", "review_qa_applicability"].includes(action.type) ? <QASetupApplicabilityForm key={`${action.type}:${workspace.version}`} action={action} workspace={workspace} busy={busy || conflict || pendingRefresh || revalidating} onSubmit={mutate} onCancel={() => setAction(null)} /> : <QAActionForm key={`${action.type}:${action.taskId || action.planId || action.gateId || action.issueId || ""}`} action={action} workspace={workspace} staff={staff} isAdmin={isAdmin} busy={busy || conflict || pendingRefresh || revalidating} onSubmit={mutate} onCancel={() => setAction(null)} /> : selectedTask ? renderTaskDetail(selectedTask) : detail?.kind === "gate" ? renderGateDetail(gateRecord(detail.id)) : detail?.kind === "plan" ? renderPlanDetail(list(workspace.plans).find(plan => plan.id === detail.id) || {}) : detail?.kind === "governance" ? renderGovernance : <><p>{detail.record?.type}</p><p>{date(detail.record?.date, true)}</p><p className={styles.note}>Read-only source calendar record.</p></>}</div></section></div>}</article>;
}
function QAActionForm({
  action,
  workspace,
  staff,
  isAdmin,
  busy,
  onSubmit,
  onCancel
}) {
  const record = action.task || action.gate || action.plan || {};
  const [values, setValues] = useState({
    ownerId: record.ownerId || "",
    reviewerId: record.reviewerId || "",
    approverId: record.approverId || "",
    dueDate: record.dueDate?.slice(0, 10) || "",
    projectManagerId: workspace.governance?.projectManagerId || "",
    projectType: workspace.projectType || "BDAR",
    seniorEcologistId: workspace.governance?.seniorEcologistId || "",
    assessorId: workspace.governance?.assessorId || "",
    delegatingAuthorityIds: list(workspace.governance?.delegatingAuthorityIds).join(", "),
    decision: "accepted",
    classification: "internal",
    certificationDecision: workspace.projectType === "NON_BAM" ? "na" : "certified",
    type: "document",
    documentVersion: "1",
    scopes: "",
    effectiveFrom: "",
    expiresAt: "",
    severity: "major",
    stageId: "00",
    controlTitle: "",
    controlDescription: "",
    acceptanceCriteria: "",
    requiredEvidence: "",
    applicability: "conditional",
    requiresApproval: false,
    requirements: list(record.requirements).map(req => `${req.userId},${req.activityId}`).join("\n"),
    requirementRows: list(record.requirements).length ? list(record.requirements).map(req => ({
      userId: req.userId,
      activityId: req.activityId
    })) : [{
      userId: "",
      activityId: ""
    }],
    ...(action.activityId ? {
      activityId: action.activityId
    } : {})
  });
  const [confirmed, setConfirmed] = useState(false);
  const [formError, setFormError] = useState("");
  const set = key => value => setValues(current => ({
    ...current,
    [key]: value
  }));
  const people = [{
    value: "",
    label: "Select a named project person"
  }, ...staff.map(person => ({
    value: person.id || person.user_id,
    label: person.name || person.display_name || "Project team member"
  }))];
  const f = (key, label, props = {}) => <Field label={label} value={values[key] || ""} onChange={set(key)} disabled={busy} {...props} />;
  const evidence = <><div className={styles.formGrid}>{f("url", "Controlled HTTPS evidence URL", {
        type: "url",
        required: true,
        placeholder: "https://…"
      })}{f("title", "Evidence title", {
        required: true
      })}{f("documentVersion", "Exact document version", {
        required: true
      })}{f("type", "Evidence type", {
        required: true
      })}{f("classification", "Access classification", {
        options: ["internal", "restricted"]
      })}{f("supersedesId", "Supersedes evidence ID (if a correction)")}</div>{f("reason", "Correction / material change reason", {
      multiline: true
    })}</>;
  const declaration = <div className={styles.declaration}>{f("declaration", "Your personal declaration", {
      multiline: true,
      required: true,
      placeholder: "Record what you personally completed, reviewed or authorised for this exact version."
    })}<label className={styles.check}><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /><span>I am making this declaration personally using my authenticated account. I understand the named role, independence and current-version requirements.{["submit_task", "submit_plan", "submit_gate"].includes(action.type) && " I confirm the acceptance criteria are met and the exact current controlled evidence set is complete."}</span></label></div>;
  const review = <>{f("decision", "Independent review outcome", {
      options: [{
        value: "accepted",
        label: "Accepted — criteria satisfied"
      }, {
        value: "amendments_required",
        label: "Amendments required"
      }]
    })}{f("findings", "Recorded technical findings", {
      multiline: true,
      required: true
    })}{f("comment", "Additional review comment (optional)", {
      multiline: true
    })}<label className={styles.check}><input type="checkbox" checked={Boolean(values.blocking)} disabled={busy} onChange={event => setValues(current => ({
        ...current,
        blocking: event.target.checked
      }))} /><span>This additional comment blocks acceptance until independently verified closed.</span></label></>;
  const allocation = <><div className={styles.formGrid}>{f("ownerId", "Responsible person", {
        options: people,
        required: true
      })}{f("reviewerId", "Independent reviewer", {
        options: people,
        required: true
      })}{f("approverId", "Delegated approver", {
        options: people
      })}{f("dueDate", "QA due date", {
        type: "date"
      })}</div>{f("reason", "Allocation / reassignment reason", {
      multiline: true,
      required: true
    })}<p className={styles.note}>Critical tasks and every gate require three different named active people. Admin privilege cannot waive independence.</p></>;
  const versionFields = {
    ...(action.taskId ? {
      taskId: action.taskId,
      taskVersion: action.taskVersion
    } : {}),
    ...(action.planId ? {
      planId: action.planId,
      planVersion: action.planVersion
    } : {}),
    ...(action.gateId ? {
      gateId: action.gateId,
      gateVersion: action.gateVersion
    } : {}),
    ...(action.issueId ? {
      issueId: action.issueId
    } : {}),
    ...(action.commentId ? {
      commentId: action.commentId
    } : {}),
    ...(action.delegationId ? {
      delegationId: action.delegationId
    } : {})
  };
  const submit = async event => {
    event.preventDefault();
    setFormError("");
    let payload = {
      type: action.type,
      ...versionFields
    };
    const evidenceRecord = () => ({
      url: values.url,
      title: values.title,
      documentVersion: values.documentVersion,
      type: values.type,
      classification: values.classification,
      ...(values.supersedesId ? {
        supersedesId: values.supersedesId
      } : {}),
      ...(values.reason ? {
        reason: values.reason
      } : {})
    });
    const declared = () => {
      if (!confirmed) throw new Error("Confirm your personal declaration before submitting.");
      return {
        declaration: values.declaration,
        acceptanceConfirmed: true
      };
    };
    try {
      if (["assign_task", "assign_gate"].includes(action.type)) payload = {
        ...payload,
        ownerId: values.ownerId,
        reviewerId: values.reviewerId,
        approverId: values.approverId || null,
        dueDate: values.dueDate || null,
        reason: values.reason
      };else if (action.type === "add_control") payload = {
        ...payload,
        title: values.controlTitle,
        description: values.controlDescription,
        acceptanceCriteria: values.acceptanceCriteria,
        requiredEvidence: values.requiredEvidence,
        stageId: values.stageId,
        applicability: values.applicability,
        requiresApproval: Boolean(values.requiresApproval),
        ownerId: values.ownerId,
        reviewerId: values.reviewerId,
        approverId: values.approverId || null,
        dueDate: values.dueDate || null,
        reason: values.reason
      };else if (action.type === "remove_controls") payload = {
        ...payload,
        taskIds: action.controlIds || [],
        reason: values.reason
      };else if (action.type === "set_governance") payload = {
        ...payload,
        projectManagerId: values.projectManagerId,
        seniorEcologistId: values.seniorEcologistId,
        assessorId: values.assessorId || null,
        ...(isAdmin ? {
          delegatingAuthorityIds: values.delegatingAuthorityIds.split(",").map(item => item.trim()).filter(Boolean),
          ...(workspace.version === 0 ? { projectType: values.projectType } : {})
        } : {}),
        reason: values.reason
      };else if (action.type === "grant_delegation") payload = {
        ...payload,
        delegateId: values.delegateId,
        scopes: values.scopes.split(",").map(item => item.trim()).filter(Boolean),
        effectiveFrom: new Date(values.effectiveFrom).toISOString(),
        expiresAt: new Date(values.expiresAt).toISOString(),
        competenceEvidence: values.competenceEvidence,
        reason: values.reason
      };else if (action.type === "accept_delegation") payload = {
        ...payload,
        ...declared()
      };else if (action.type === "add_evidence") payload = {
        ...payload,
        evidence: evidenceRecord()
      };else if (["submit_task", "submit_gate", "submit_plan"].includes(action.type)) payload = {
        ...payload,
        ...declared(),
        evidenceIds: currentEvidence(record).map(item => item.id),
        ...(action.type === "submit_gate" ? {
          evidence: [evidenceRecord()]
        } : {}),
        ...(values.planId ? {
          planId: values.planId,
          planVersion: workspace.plans?.[values.planId]?.version
        } : {})
      };else if (["review_task", "review_gate", "review_plan"].includes(action.type)) payload = {
        ...payload,
        decision: values.decision,
        findings: values.findings,
        ...(values.comment ? {
          comments: [{
            text: values.comment,
            blocking: Boolean(values.blocking)
          }]
        } : {})
      };else if (["approve_task", "approve_gate", "approve_plan", "approve_na", "close_task"].includes(action.type)) payload = {
        ...payload,
        ...declared(),
        ...(values.planId ? {
          planId: values.planId,
          planVersion: workspace.plans?.[values.planId]?.version
        } : {})
      };else if (["propose_na", "revoke_delegation", "reopen_issue"].includes(action.type)) payload = {
        ...payload,
        reason: values.reason
      };else if (action.type === "add_comment") payload = {
        ...payload,
        text: values.text,
        blocking: Boolean(values.blocking)
      };else if (action.type === "start_task" && action.task?.stageId === "03") payload = { ...payload, planId: values.planId };else if (["resolve_comment", "resolve_issue"].includes(action.type)) payload = {
        ...payload,
        resolution: values.resolution
      };else if (["verify_comment", "verify_issue"].includes(action.type)) payload = {
        ...payload,
        findings: values.findings
      };else if (action.type === "raise_issue") payload = {
        ...payload,
        title: values.title,
        severity: values.severity,
        stageId: values.stageId
      };else if (action.type === "create_plan") payload = {
        ...payload,
        planId: values.planId,
        title: values.planTitle,
        ownerId: values.ownerId,
        reviewerId: values.reviewerId,
        approverId: values.approverId,
        evidence: [evidenceRecord()]
      };else if (action.type === "revise_plan") payload = {
        ...payload,
        reason: values.reason,
        evidence: [evidenceRecord()]
      };else if (action.type === "set_plan_requirements") {
        const requirements = (values.requirementRows || values.requirements.split("\n").map(item => {
          const [userId, activityId] = item.split(",").map(part => part.trim());
          return {
            userId,
            activityId
          };
        })).map(item => {
          const userId = item.userId;
          const activityId = item.activityId?.trim();
          if (!staff.some(person => (person.id || person.user_id) === userId) || !activityId) throw new Error("Select an authorised project person and enter an activity ID for each requirement.");
          return {
            userId,
            activityId
          };
        });
        payload = {
          ...payload,
          requirements,
          reason: values.reason
        };
      } else if (action.type === "verify_readiness") payload = {
        ...payload,
        userId: action.userId,
        activityId: action.activityId,
        competenceExpiresAt: new Date(values.competenceExpiresAt).toISOString(),
        competenceEvidence: values.competenceEvidence,
        whs: Boolean(values.whs),
        access: Boolean(values.access),
        equipment: Boolean(values.equipment),
        emergency: Boolean(values.emergency),
        ...declared()
      };else if (action.type === "acknowledge_plan") payload = {
        ...payload,
        activityId: action.activityId,
        ...declared()
      };else if (action.type === "certify_release") payload = {
        ...payload,
        ...declared(),
        decision: values.certificationDecision || "certified",
        evidence: evidenceRecord(),
        ...(values.certificationDecision === "na" ? {
          reason: values.reason
        } : {})
      };else if (["submit_release", "archive_release"].includes(action.type)) payload = {
        ...payload,
        ...declared(),
        evidence: evidenceRecord()
      };
      await onSubmit(payload);
    } catch (err) {
      setFormError(err.message);
    }
  };
  const addControl = <><div className={styles.formGrid}>{f("controlTitle", "Control title", { required: true })}{f("stageId", "Lifecycle stage", { options: catalogue.stages.map(item => ({ value: item.id, label: `${item.id} · ${item.title}` })) })}{f("ownerId", "Responsible person", { options: people, required: true })}{f("reviewerId", "Independent reviewer", { options: people, required: true })}{f("approverId", "Delegated approver", { options: people })}{f("dueDate", "QA due date", { type: "date" })}</div>{f("controlDescription", "Control description", { multiline: true, required: true })}{f("acceptanceCriteria", "Acceptance criteria", { multiline: true, required: true })}{f("requiredEvidence", "Required evidence reference", { multiline: true, required: true })}<label className={styles.check}><input type="checkbox" checked={Boolean(values.requiresApproval)} disabled={busy} onChange={event => setValues(current => ({ ...current, requiresApproval: event.target.checked }))} /><span>Require delegated approval for this control</span></label>{f("reason", "Reason for adding this control", { multiline: true, required: true })}<p className={styles.note}>Manual controls are conditional and remain subject to the same active-staff, independence, due-date, audit and notification rules as catalogue controls.</p></>;
  const removeControls = <>{<p>Selected controls: <strong>{(action.controlIds || []).join(", ")}</strong></p>}{f("reason", "Reason for removing selected controls", { multiline: true, required: true })}<p className={styles.note}>Removal is retained as an audited setup disposition. Mandatory and controlled gate requirements are never removed.</p></>;
  return <form onSubmit={submit} className={styles.stack}><div className={styles.notice}>Changes are saved only after the server validates your authenticated identity, project authority and current workspace version. Workspace v{workspace.version}{record.version != null ? ` · Record v${record.version}` : ""}.</div>{formError && <p className={styles.error} role="alert">{formError}</p>}{action.type === "add_control" ? addControl : action.type === "remove_controls" ? removeControls : ["assign_task", "assign_gate"].includes(action.type) ? allocation : action.type === "set_governance" ? <><div className={styles.formGrid}>{f("projectManagerId", "Project Manager", {
          options: people,
          required: true
        })}{f("seniorEcologistId", "Overseeing Senior Ecologist", {
          options: people,
          required: true
        })}{f("assessorId", "Accredited Assessor (where required)", {
          options: people
        })}</div>{isAdmin && workspace.version === 0 && <Field label="Initial project type (cannot be changed after setup)" value={values.projectType} options={[{ value: "BDAR", label: "BDAR" }, { value: "NON_BAM", label: "NON_BAM" }]} disabled={busy} onChange={set("projectType")} />}{isAdmin && <section className={styles.record}><h3>Named delegating authorities</h3>{staff.map(person => {
          const id = person.id || person.user_id;
          const selected = values.delegatingAuthorityIds.split(",").map(value => value.trim()).filter(Boolean);
          return <label key={id} className={styles.check}><input type="checkbox" disabled={busy} checked={selected.includes(id)} onChange={event => set("delegatingAuthorityIds")((event.target.checked ? [...selected, id] : selected.filter(value => value !== id)).join(", "))} /><span>{person.name || person.display_name}</span></label>;
        })}<p className={styles.note}>These people may grant scoped signing delegations. They cannot grant authority to themselves.</p></section>}{f("reason", "Reason for governance change", {
        multiline: true,
        required: true
      })}</> : action.type === "grant_delegation" ? <>{f("delegateId", "Named delegate", {
        options: people,
        required: true
      })}{f("scopes", "Exact scopes (comma-separated)", {
        required: true,
        placeholder: "stage:00, gate:G0, plan:PLAN-ID, certification, qa-plan, qa-component:ID, qa-output:ID"
      })}<div className={styles.formGrid}>{f("effectiveFrom", "Effective from (local time)", {
          type: "datetime-local",
          required: true
        })}{f("expiresAt", "Expires at (local time)", {
          type: "datetime-local",
          required: true
        })}</div>{f("competenceEvidence", "Competence evidence reference", {
        multiline: true,
        required: true
      })}{f("reason", "Authority and delegation reason", {
        multiline: true,
        required: true
      })}</> : action.type === "add_evidence" ? evidence : ["review_task", "review_gate", "review_plan"].includes(action.type) ? review : ["start_task", "submit_task", "submit_gate", "submit_plan", "approve_task", "approve_gate", "approve_plan", "approve_na", "close_task", "accept_delegation", "acknowledge_plan"].includes(action.type) ? <>{action.type === "submit_gate" && evidence}{["submit_task", "submit_plan"].includes(action.type) && <><p className={styles.note}>The exact current evidence IDs will be submitted: {currentEvidence(record).map(item => item.id).join(", ") || "No evidence retained — required evidence will be checked by the server."}</p><ul className={styles.list}>{list(record.acceptance_criteria).map((criterion, index) => <li key={index}>{criterion}</li>)}</ul></>}{((action.type === "submit_gate" && action.gateId === "G1") || (["submit_task", "start_task"].includes(action.type) && action.task?.stageId === "03")) && f("planId", "Applicable approved survey plan", {
        options: [{
          value: "",
          label: "Select the exact approved plan"
        }, ...list(workspace.plans).map(plan => ({
          value: plan.id,
          label: `${plan.title} · v${plan.version} · ${display(plan.status)}`
        }))],
        required: true
      })}{action.type === "acknowledge_plan" && <p>Activity: <strong>{action.activityId}</strong> · Plan <strong>{action.planId} v{action.planVersion}</strong>. This acknowledgement is recorded only for your logged-in identity.</p>}{declaration}</> : ["propose_na", "revoke_delegation", "reopen_issue"].includes(action.type) ? f("reason", "Substantive reason (retained in audit)", {
      multiline: true,
      required: true
    }) : action.type === "add_comment" ? <>{f("text", "Review comment", {
        multiline: true,
        required: true
      })}<label className={styles.check}><input type="checkbox" checked={Boolean(values.blocking)} disabled={busy} onChange={event => setValues(current => ({
          ...current,
          blocking: event.target.checked
        }))} /><span>Blocking comment — requires independently verified close-out.</span></label></> : ["resolve_comment", "resolve_issue"].includes(action.type) ? f("resolution", "Resolution and supporting record references", {
      multiline: true,
      required: true
    }) : ["verify_comment", "verify_issue"].includes(action.type) ? f("findings", "Independent verification findings", {
      multiline: true,
      required: true
    }) : action.type === "raise_issue" ? <>{f("title", "QA issue / material change", {
        multiline: true,
        required: true
      })}<div className={styles.formGrid}>{f("severity", "Severity", {
          options: ["minor", "major", "critical"]
        })}{f("stageId", "Affected stage", {
          options: catalogue.stages.map(stage => ({
            value: stage.id,
            label: `${stage.id} · ${stage.title}`
          }))
        })}</div></> : ["create_plan", "revise_plan"].includes(action.type) ? <>{action.type === "create_plan" && f("planId", "Unique controlled plan ID", {
        required: true
      })}{action.type === "create_plan" && f("planTitle", "Plan title", { required: true })}{action.type === "create_plan" && allocation}{evidence}</> : action.type === "set_plan_requirements" ? <><p className={styles.note}>Allocate each named person to an exact survey activity. Saving replaces the current requirements and reopens fieldwork release; existing personal acknowledgement history remains retained.</p>{values.requirementRows.map((row, rowIndex) => <div className={styles.record} key={rowIndex}><div className={styles.formGrid}><Field label={`Person ${rowIndex + 1}`} value={row.userId} options={people} required disabled={busy} onChange={value => setValues(current => ({
            ...current,
            requirementRows: current.requirementRows.map((item, index) => index === rowIndex ? {
              ...item,
              userId: value
            } : item)
          }))} /><Field label={`Activity ID ${rowIndex + 1}`} value={row.activityId} required disabled={busy} placeholder="e.g. vegetation-survey" onChange={value => setValues(current => ({
            ...current,
            requirementRows: current.requirementRows.map((item, index) => index === rowIndex ? {
              ...item,
              activityId: value
            } : item)
          }))} /></div>{values.requirementRows.length > 1 && <button type="button" className={styles.linkButton} disabled={busy} onClick={() => setValues(current => ({
          ...current,
          requirementRows: current.requirementRows.filter((_, index) => index !== rowIndex)
        }))}>Remove this requirement</button>}</div>)}<Button icon={Plus} disabled={busy || values.requirementRows.length >= 200} onClick={() => setValues(current => ({
        ...current,
        requirementRows: [...current.requirementRows, {
          userId: "",
          activityId: ""
        }]
      }))}>Add person / activity</Button>{f("reason", "Reason for personnel/activity allocation", {
        multiline: true,
        required: true
      })}</> : action.type === "verify_readiness" ? <>{f("competenceEvidence", "Verified competence evidence reference", {
        multiline: true,
        required: true
      })}{f("competenceExpiresAt", "Competence expiry (local time)", {
        type: "datetime-local",
        required: true
      })}{[["whs", "Current WHS / SWMS acknowledged"], ["access", "Access and permits verified"], ["equipment", "Equipment and devices verified"], ["emergency", "Emergency and journey arrangements verified"]].map(([key, label]) => <label className={styles.check} key={key}><input type="checkbox" checked={Boolean(values[key])} disabled={busy} onChange={event => setValues(current => ({
          ...current,
          [key]: event.target.checked
        }))} /><span>{label}</span></label>)}{declaration}</> : ["certify_release", "submit_release", "archive_release"].includes(action.type) ? <>{action.type === "certify_release" && f("certificationDecision", "Certification disposition", {
        options: [{
          value: "certified",
          label: "Certified by the allocated assessor"
        }, ...(workspace.projectType !== "BDAR" ? [{
          value: "na",
          label: "Authorised non-BAM N/A disposition"
        }] : [])]
      })}{values.certificationDecision === "na" && f("reason", "Non-BAM certification N/A reason", {
        multiline: true,
        required: true
      })}{evidence}{declaration}</> : <p>Confirm that you are starting your allocated work. This does not complete, review or approve the task.</p>}<div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy}><Check size={14} aria-hidden="true" />{busy ? "Saving / refresh required…" : "Confirm & save server action"}</button><Button onClick={onCancel} disabled={busy}>Cancel</Button></div></form>;
}
