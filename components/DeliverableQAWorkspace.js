"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./DeliverableQAWorkspace.module.css";

const list = value => Array.isArray(value) ? value : value && typeof value === "object" ? Object.values(value) : [];
const labels = { draft: "Draft", not_started: "Not started", assigned: "Assigned", in_progress: "In progress", submitted: "Submitted", resubmitted: "Resubmitted", amendments_required: "Amendments required", awaiting_approval: "Awaiting approval", approved: "Approved", closed: "Closed", authorised: "Authorised", accepted: "Accepted", pending: "Pending", applicable: "Applicable", not_triggered: "Not triggered" };
const display = value => labels[value] || String(value || "Not recorded").replaceAll("_", " ");
const text = value => typeof value === "string" ? value : value == null ? "" : JSON.stringify(value);
const personName = (staff, id) => {
  const person = list(staff).find(item => item.id === id || item.user_id === id);
  return person?.name || person?.display_name || (id ? "Allocated person" : "Unassigned");
};
const date = value => {
  if (!value || !Number.isFinite(Date.parse(value))) return "Not recorded";
  return new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Sydney" }).format(new Date(value));
};
const isBosta = type => /BOSTA/i.test(type || "");
const versionMatches = (record, version) => record?.version === version;
const blockingComments = record => list(record?.comments).some(comment => comment.blocking && !comment.verifiedAt);
const supported = (capabilities, type) => list(capabilities?.supportedActions).includes(type);
const safeUrl = value => {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) || /(?:token|secret|password|signature|x-amz-credential|x-amz-signature|access_token)=/i.test(url.search)) return null;
    return url.href;
  } catch { return null; }
};

export function currentQAEvidence(record) {
  const evidence = list(record?.evidence);
  const superseded = new Set(evidence.map(item => item.supersedesId).filter(Boolean));
  return evidence.filter(item => item.id && !superseded.has(item.id));
}

export function hasAcceptedQADelegation(workspace, userId, scope, now = Date.now()) {
  return Boolean(userId) && list(workspace?.delegations).some(item => item.delegateId === userId && item.acceptedAt && !item.revokedAt && item.status !== "revoked" && Date.parse(item.effectiveFrom) <= now && Date.parse(item.expiresAt) > now && list(item.scopes).includes(scope));
}

export function qaReminderTarget(search, workspace) {
  const params = new URLSearchParams(search || "");
  const componentId = params.get("componentId");
  const outputId = params.get("outputId");
  if (componentId && list(workspace?.deliverableQA?.components).some(item => item.id === componentId)) return { kind: "component", id: componentId };
  if (outputId && (Object.hasOwn(workspace?.deliverableQA?.outputs || {}, outputId) || list(workspace?.deliverableQA?.outputs).some(item => item.id === outputId))) return { kind: "output", id: outputId };
  return null;
}

export function qaCommentPermissions({ workspace, record, comment = null, userId, capabilities = {}, readOnly = false }) {
  const actor = !readOnly && Boolean(userId) && capabilities.actorId === userId && workspace?.release?.status !== "archived" && !record?.restricted;
  const reviewer = actor && userId === record?.reviewerId && userId !== record?.ownerId;
  const currentComment = comment && list(record?.comments).some(item => item.id === comment.id) && !comment.verifiedAt;
  return {
    add: reviewer && supported(capabilities, "add_qa_comment"),
    resolve: actor && userId === record?.ownerId && currentComment && !comment.resolvedAt && supported(capabilities, "resolve_qa_comment"),
    verify: reviewer && currentComment && Boolean(comment.resolvedAt) && supported(capabilities, "verify_qa_comment")
  };
}

export function qaItemPermissions({ workspace, record, kind, userId, capabilities = {}, readOnly = false, canManage = false }) {
  const actor = !readOnly && Boolean(userId) && capabilities.actorId === userId && workspace?.release?.status !== "archived" && !record?.restricted;
  const independent = Boolean(record?.ownerId && record?.reviewerId && record.ownerId !== record.reviewerId && (!record.approverId || ![record.ownerId, record.reviewerId].includes(record.approverId)));
  const owner = actor && record?.ownerId === userId;
  const live = workspace?.deliverableQA?.status === "authorised";
  const action = prefix => supported(capabilities, `${prefix}_qa_${kind}`);
  const scope = `qa-${kind}:${record?.id}`;
  return {
    assign: actor && canManage && action("assign"),
    addEvidence: owner && supported(capabilities, `add_qa_${kind}_evidence`),
    submit: owner && live && independent && ["assigned", "in_progress", "amendments_required"].includes(record.status) && action("submit"),
    review: actor && live && independent && userId === record?.reviewerId && ["submitted", "resubmitted"].includes(record.status) && versionMatches(record.submission, record.version) && action("review"),
    approve: actor && live && independent && userId === record?.approverId && ![record.ownerId, record.reviewerId].includes(userId) && record.status === "awaiting_approval" && versionMatches(record.submission, record.version) && versionMatches(record.review, record.version) && record.review.decision === "accepted" && !blockingComments(record) && hasAcceptedQADelegation(workspace, userId, scope) && action("approve"),
    revise: owner && kind === "output" && action("revise"),
    scope
  };
}

export function buildGenerationPayload(deliverables, library, values) {
  if (!Array.isArray(library?.services) || !library.services.length || !Array.isArray(library?.triggers)) throw new Error("Load the service and trigger library before generating a QA plan.");
  if (!deliverables.length) throw new Error("Save at least one project deliverable before generating a QA plan.");
  const ids = new Set();
  const mappings = deliverables.map(item => {
    const type = values.mappings?.[item.id];
    if (!item.id || ids.has(item.id)) throw new Error("Saved deliverables need unique IDs. Reload the project deliverables.");
    ids.add(item.id);
    if (!library.services.some(service => service.id === type)) throw new Error("Select a supported service for every saved deliverable.");
    return { id: item.id, type };
  });
  const triggerDecisions = {};
  for (const trigger of library.triggers) {
    const entry = values.triggerDecisions?.[trigger.id] || { decision: "pending", reason: "" };
    if (!["pending", "applicable", "not_triggered"].includes(entry.decision)) throw new Error("Choose a supported decision for each trigger.");
    if (entry.decision !== "pending" && !entry.reason?.trim()) throw new Error("A reason is required for every applicable or not-triggered finding.");
    triggerDecisions[trigger.id] = { decision: entry.decision, reason: entry.reason || "" };
  }
  const scopeConfirmations = {};
  for (const mapping of mappings.filter(item => isBosta(item.type))) {
    const scope = values.scopeConfirmations?.[mapping.id];
    if (!scope?.trim()) throw new Error("Enter the exact agreed Stage 1 BOSTA scope for each BOSTA deliverable.");
    // Preserve the exact project-specific scope; never infer an acronym expansion.
    scopeConfirmations[mapping.id] = scope;
  }
  if (!values.reason?.trim()) throw new Error("Record the generation or revision reason.");
  return { type: "generate_deliverable_qa", mappings, triggerDecisions, scopeConfirmations, reason: values.reason.trim() };
}

function Status({ value }) {
  const tone = ["approved", "closed", "authorised", "accepted"].includes(value) ? styles.good : value === "amendments_required" ? styles.warning : ["awaiting_approval", "pending"].includes(value) ? styles.pending : ["submitted", "resubmitted"].includes(value) ? styles.active : "";
  return <span className={`${styles.status} ${tone}`}>{display(value)}</span>;
}
function Field({ label, multiline = false, options, ...props }) {
  return <label className={styles.field}><span>{label}{props.required ? " *" : ""}</span>{options ? <select {...props}>{options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}</select> : multiline ? <textarea maxLength={4000} {...props} /> : <input maxLength={2000} {...props} />}</label>;
}
function FormShell({ title, busy, error, onSubmit, children, button = "Confirm and save", disabled = false }) {
  return <details className={styles.actionDetails}><summary>{title}</summary><form onSubmit={onSubmit} className={styles.form}><fieldset disabled={busy}><legend className={styles.srOnly}>{title}</legend>{children}{error && <p className={styles.error} role="alert">{error}</p>}<button className={styles.primary} type="submit" disabled={disabled || busy}>{busy ? "Saving…" : button}</button></fieldset></form></details>;
}
function Confirmation({ confirmed, setConfirmed }) {
  return <label className={styles.check}><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>I am making this declaration personally using my authenticated account for the exact current version.</span></label>;
}
function Requirements({ title, values }) {
  const rows = typeof values === "string" ? [values] : list(values);
  return <div className={styles.requirements}><h4>{title}</h4>{rows.length ? <ul>{rows.map((item, index) => <li key={index}>{text(item)}</li>)}</ul> : <p className={styles.note}>Not recorded in this definition.</p>}</div>;
}
function RetainedRecord({ title, record, staff }) {
  if (!record) return null;
  return <details className={styles.retained}><summary>{title}{record.version != null ? ` · v${record.version}` : ""}</summary><div className={styles.recordBody}><p>{personName(staff, record.actorId || record.authorId)} · {date(record.at || record.createdAt)}</p>{record.decision && <p>Decision: {display(record.decision)}</p>}{record.findings && <p>{record.findings}</p>}{record.declaration && <p>Declaration: {record.declaration}</p>}<pre>{JSON.stringify(record, null, 2)}</pre></div></details>;
}
function History({ record, staff }) {
  return <details className={styles.retained}><summary>Versioned comments, history and snapshots</summary><div className={styles.recordBody}><h4>Review comments</h4>{list(record.comments).length ? list(record.comments).map((comment, index) => <div className={styles.auditRow} key={comment.id || index}><p>{comment.text || comment.message}</p><p className={styles.note}>{personName(staff, comment.authorId || comment.actorId)} · {date(comment.at || comment.createdAt)} · {comment.version != null ? `v${comment.version} · ` : ""}{comment.verifiedAt ? "Verified closed" : comment.resolvedAt ? "Resolved — verification pending" : comment.blocking ? "Blocking comment" : "Open comment"}</p>{comment.resolution && <p>Resolution: {comment.resolution}</p>}{(comment.verification || comment.findings) && <p>Verification: {comment.verification || comment.findings}</p>}</div>) : <p className={styles.note}>No review comments retained.</p>}<h4>History</h4>{list(record.history).length ? list(record.history).map((item, index) => <RetainedRecord key={item.id || index} title={display(item.kind || item.type || item.action)} record={item} staff={staff} />) : <p className={styles.note}>No history retained.</p>}<h4>Snapshots</h4>{list(record.snapshots).length ? list(record.snapshots).map((item, index) => <RetainedRecord key={item.id || index} title="Retained snapshot" record={item} staff={staff} />) : <p className={styles.note}>No snapshots retained.</p>}</div></details>;
}
function Evidence({ record, staff }) {
  const current = new Set(currentQAEvidence(record).map(item => item.id));
  return <details className={styles.retained}><summary>Versioned evidence · {current.size} current / {list(record.evidence).length} retained</summary><div className={styles.recordBody}>{list(record.evidence).length ? list(record.evidence).map((item, index) => {
    const href = item.restricted ? null : safeUrl(item.url);
    return <div className={styles.auditRow} key={item.id || index}><div className={styles.heading}><h4>{item.restricted ? "Restricted evidence reference" : href ? <a href={href} target="_blank" rel="noopener noreferrer">{item.title || "Evidence reference"}</a> : item.title || "Evidence reference"}</h4><span className={styles.status}>{current.has(item.id) ? "Current" : "Superseded — retained"}</span></div><p className={styles.note}>Evidence ID: {item.id || "Not recorded"}</p>{item.restricted ? <p>Document metadata is restricted.</p> : <><p>Document version: {item.documentVersion || "Not recorded"} · {item.type || "QA evidence"} · {item.classification || "internal"}</p><p>{personName(staff, item.authorId || item.actorId || item.addedBy)} · {date(item.addedAt || item.at || item.createdAt)}</p>{item.supersedesId && <p>Supersedes: {item.supersedesId}. The original remains retained.</p>}{item.reason && <p>Correction reason: {item.reason}</p>}</>}</div>;
  }) : <p className={styles.note}>No evidence retained. Add a stable controlled document reference before submission.</p>}</div></details>;
}

export function QAGenerationForm({ workspace, deliverables = [], library, busy = false, onSubmit }) {
  const qa = workspace?.deliverableQA;
  const [values, setValues] = useState(() => ({
    mappings: Object.fromEntries(deliverables.map(item => [item.id, list(qa?.deliverables).find(saved => saved.id === item.id)?.type || (list(library?.services).some(service => service.id === (item.deliverable_type || item.type)) ? item.deliverable_type || item.type : "")])),
    triggerDecisions: Object.fromEntries(list(library?.triggers).map(trigger => [trigger.id, { decision: qa?.triggerDecisions?.[trigger.id]?.decision || "pending", reason: qa?.triggerDecisions?.[trigger.id]?.reason || "" }])),
    scopeConfirmations: Object.fromEntries(list(qa?.deliverables).filter(item => item.scopeConfirmation).map(item => [item.id, item.scopeConfirmation])), reason: ""
  }));
  const [error, setError] = useState("");
  const metadataReady = Array.isArray(library?.services) && library.services.length > 0 && Array.isArray(library?.triggers);
  const updateTrigger = (id, key, value) => setValues(previous => ({ ...previous, triggerDecisions: { ...previous.triggerDecisions, [id]: { ...previous.triggerDecisions[id], [key]: value } } }));
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setError("");
    try { await onSubmit(buildGenerationPayload(deliverables, library, values)); } catch (err) { setError(err.message || "Check the generation fields."); }
  };
  return <FormShell title={qa ? "Revise deliverable mapping and triggers" : "Map deliverables and generate QA plan"} busy={busy} error={error} onSubmit={submit} button={qa ? "Generate reviewed plan revision" : "Generate draft QA plan"} disabled={!metadataReady || !deliverables.length}>
    <p className={styles.note}>Only saved project deliverables are mapped. Generating a revision retains earlier histories on the server and returns the plan for fresh review and authorisation.</p>
    {!metadataReady && <p className={styles.notice}>Service and trigger library metadata is unavailable. Reload the workspace before generating a plan.</p>}
    {!deliverables.length && <p className={styles.notice}>Save project deliverables before generating the QA plan.</p>}
    <div className={styles.stack}>{deliverables.map((item, index) => <div className={styles.mapping} key={item.id || index}><h4>{item.title || item.name || "Untitled deliverable"}</h4><p className={styles.note}>Saved ID: {item.id} · Due {date(item.dueDate || item.due_date)}</p><Field label={`QA service for ${item.title || item.name || item.id}`} required value={values.mappings[item.id] || ""} onChange={event => setValues(previous => ({ ...previous, mappings: { ...previous.mappings, [item.id]: event.target.value } }))} options={[{ value: "", label: "Select QA service" }, ...list(library?.services).map(service => ({ value: service.id, label: service.title || service.id }))]} />{isBosta(values.mappings[item.id]) && <><Field label={`Exact agreed Stage 1 BOSTA scope for ${item.title || item.id}`} multiline required value={values.scopeConfirmations[item.id] || ""} onChange={event => setValues(previous => ({ ...previous, scopeConfirmations: { ...previous.scopeConfirmations, [item.id]: event.target.value } }))} /><p className={styles.note}>Retain the term BOSTA. Enter the exact project-specific service scope; do not infer or expand the acronym.</p></>}</div>)}</div>
    <h4>Explicit scope triggers</h4><p className={styles.note}>An unselected service does not waive a trigger. Pending triggers prevent plan submission. Applicable and not-triggered findings need a reason.</p>
    {list(library?.triggers).map(trigger => <div className={styles.mapping} key={trigger.id}><Field label={`Trigger decision: ${trigger.title || trigger.id}`} required value={values.triggerDecisions[trigger.id]?.decision || "pending"} onChange={event => updateTrigger(trigger.id, "decision", event.target.value)} options={[{ value: "pending", label: "Pending — scope finding required" }, { value: "applicable", label: "Applicable" }, { value: "not_triggered", label: "Not triggered — reason required" }]} /><Field label={`Trigger reason: ${trigger.title || trigger.id}`} multiline required={values.triggerDecisions[trigger.id]?.decision !== "pending"} value={values.triggerDecisions[trigger.id]?.reason || ""} onChange={event => updateTrigger(trigger.id, "reason", event.target.value)} /></div>)}
    <Field label="Generation or revision reason" multiline required value={values.reason} onChange={event => setValues(previous => ({ ...previous, reason: event.target.value }))} />
  </FormShell>;
}

export function QAPlanActionForm({ action, qa, busy = false, onSubmit }) {
  const [values, setValues] = useState({ decision: "amendments_required", findings: "", declaration: "" });
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const authorise = action === "authorise_deliverable_qa";
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!confirmed || !values.declaration.trim() || (authorise && !values.findings.trim())) { setError("Complete the findings, declaration and personal confirmation as applicable."); return; }
    await onSubmit({ type: action, qaPlanVersion: qa.version, declaration: values.declaration.trim(), ...(authorise ? { decision: values.decision, findings: values.findings.trim() } : {}) });
  };
  return <FormShell title={authorise ? "Record Senior Ecologist authorisation decision" : "Submit generated QA plan"} onSubmit={submit} busy={busy} error={error} button={authorise ? "Save plan authorisation decision" : "Submit plan for authorisation"}>
    <p className={styles.note}>QA plan v{qa.version}. This decision is separate from G0, fieldwork release and final issue sign-off.</p>
    {authorise && <><Field label="QA plan authorisation decision" required value={values.decision} onChange={event => setValues(previous => ({ ...previous, decision: event.target.value }))} options={[{ value: "amendments_required", label: "Amendments required" }, { value: "authorised", label: "Authorised" }]} /><Field label="Senior Ecologist findings" required multiline value={values.findings} onChange={event => setValues(previous => ({ ...previous, findings: event.target.value }))} /></>}
    <Field label="Personal QA plan declaration" required multiline value={values.declaration} onChange={event => setValues(previous => ({ ...previous, declaration: event.target.value }))} />
    <Confirmation confirmed={confirmed} setConfirmed={setConfirmed} />
  </FormShell>;
}

export function QAItemActionForm({ mode, kind, record, staff = [], busy = false, onSubmit }) {
  const [values, setValues] = useState({ ownerId: record.ownerId || "", reviewerId: record.reviewerId || "", approverId: record.approverId || "", dueDate: record.dueDate?.slice(0, 10) || "", reason: "", title: "", url: "", documentVersion: "", supersedesId: "", decision: "amendments_required", findings: "", declaration: "" });
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const f = (key, label, extra = {}) => <Field label={label} value={values[key]} onChange={event => setValues(previous => ({ ...previous, [key]: event.target.value }))} {...extra} />;
  const current = currentQAEvidence(record);
  const title = { assign: "Edit named allocation", evidence: "Add versioned evidence", submit: "Submit current version for review", review: "Record independent review", approve: "Approve current version", revise: "Revise accepted output" }[mode];
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setError("");
    let payload = { type: mode === "evidence" ? `add_qa_${kind}_evidence` : `${mode}_qa_${kind}`, [kind === "component" ? "componentId" : "outputId"]: record.id, itemVersion: record.version };
    try {
      if (mode === "assign") {
        if (!values.ownerId || !values.reviewerId || !values.approverId || new Set([values.ownerId, values.reviewerId, values.approverId]).size !== 3) throw new Error("Choose three different named people for owner, reviewer and approver.");
        if (!values.reason.trim()) throw new Error("Record the allocation reason.");
        payload = { ...payload, ownerId: values.ownerId, reviewerId: values.reviewerId, approverId: values.approverId, dueDate: values.dueDate || null, reason: values.reason.trim() };
      } else if (mode === "evidence") {
        if (!values.title.trim() || !values.documentVersion.trim() || !safeUrl(values.url)) throw new Error("Provide an evidence title, document version and stable HTTPS link without credentials or signed tokens.");
        if (values.supersedesId && (!current.some(item => item.id === values.supersedesId) || !values.reason.trim())) throw new Error("Select a current evidence record and provide the correction reason.");
        payload.evidence = { title: values.title.trim(), url: values.url.trim(), documentVersion: values.documentVersion.trim(), type: "QA evidence", classification: "internal", ...(values.supersedesId ? { supersedesId: values.supersedesId, reason: values.reason.trim() } : {}) };
      } else if (mode === "submit" || mode === "approve") {
        if (!confirmed || !values.declaration.trim()) throw new Error("Provide your personal declaration and confirm the current version.");
        if (mode === "submit" && !current.length) throw new Error("Add current controlled evidence before submitting.");
        payload.declaration = values.declaration.trim();
        if (mode === "submit") { payload.evidenceIds = current.map(item => item.id); payload.acceptanceConfirmed = true; }
      } else if (mode === "review") {
        if (!values.findings.trim()) throw new Error("Record your independent review findings.");
        if (values.decision === "accepted" && blockingComments(record)) throw new Error("Blocking comments require verified close-out before an accepted review.");
        payload = { ...payload, decision: values.decision, findings: values.findings.trim() };
      } else if (mode === "revise") {
        if (!values.reason.trim()) throw new Error("Record the material output revision reason.");
        payload.reason = values.reason.trim();
      } else throw new Error("This QA action is not supported.");
      if (await onSubmit(payload) === true && mode === "evidence") setValues(previous => ({ ...previous, title: "", url: "", documentVersion: "", supersedesId: "", reason: "" }));
    } catch (err) { setError(err.message || "Check the action fields."); }
  };
  const people = [{ value: "", label: "Select named person" }, ...list(staff).filter(person => person.id || person.user_id).map(person => ({ value: person.user_id || person.id, label: person.name || person.display_name || "Named staff member" }))];
  for (const id of [record.ownerId, record.reviewerId, record.approverId].filter(Boolean)) if (!people.some(person => person.value === id)) people.push({ value: id, label: "Current allocated person — confirm active membership" });
  return <FormShell title={title} busy={busy} error={error} onSubmit={submit}>
    <p className={styles.note}>{kind === "output" ? "Output" : "Component"} {record.id} · current v{record.version}. The server rechecks role, state and exact version.</p>
    {mode === "assign" && <><div className={styles.formGrid}>{f("ownerId", "Named owner", { required: true, options: people })}{f("reviewerId", "Independent reviewer", { required: true, options: people })}{f("approverId", "Independent approver", { required: true, options: people })}{f("dueDate", "QA due date", { type: "date" })}</div>{f("reason", "Allocation or reassignment reason", { multiline: true, required: true })}</>}
    {mode === "evidence" && <><p className={styles.notice}>Adding or correcting evidence is a material change. Current acceptance and impacted checks reopen; the original evidence remains retained.</p>{f("title", "Evidence title", { required: true })}{f("url", "Stable controlled evidence HTTPS link", { type: "url", required: true })}{f("documentVersion", "Controlled document version", { required: true })}<p className={styles.note}>Evidence type: QA evidence · classification: internal. Keep document access controlled; do not paste access tokens.</p>{f("supersedesId", "Supersedes current evidence (optional)", { options: [{ value: "", label: "New evidence — no superseded record" }, ...current.map(item => ({ value: item.id, label: `${item.title || item.id} · document v${item.documentVersion || "not recorded"} · ${item.id}` }))] })}{values.supersedesId && f("reason", "Evidence correction reason", { multiline: true, required: true })}</>}
    {mode === "review" && <>{f("decision", "Independent review decision", { required: true, options: [{ value: "amendments_required", label: "Amendments required" }, { value: "accepted", label: "Accepted", disabled: blockingComments(record) }] })}{f("findings", "Independent review findings", { multiline: true, required: true })}{blockingComments(record) && <p className={styles.notice}>Blocking comments require owner resolution and independent reviewer verification before acceptance. Use the comment close-out controls for your named role.</p>}</>}
    {(mode === "submit" || mode === "approve") && <>{mode === "submit" && <><p className={styles.notice}>Confirm all acceptance criteria are met and the complete current evidence set supports this version.</p><Requirements title="Acceptance criteria" values={record.definition?.acceptanceCriteria || record.acceptanceCriteria} /><p className={styles.note}>Exact current evidence IDs: {current.map(item => item.id).join(", ") || "None — submission requires evidence"}.</p></>}{f("declaration", "Personal declaration", { required: true, multiline: true })}<Confirmation confirmed={confirmed} setConfirmed={setConfirmed} /></>}
    {mode === "revise" && <><p className={styles.notice}>Material revision retains the accepted version and its history. Impacted checks and this output require fresh review and approval.</p>{f("reason", "Material output revision reason", { multiline: true, required: true })}</>}
  </FormShell>;
}

export function QACommentActionForm({ mode, kind, record, comment = null, busy = false, onSubmit }) {
  const [values, setValues] = useState({ text: "", blocking: true, resolution: "", findings: "" });
  const [error, setError] = useState("");
  const key = mode === "add" ? "text" : mode === "resolve" ? "resolution" : "findings";
  const title = mode === "add" ? "Add review comment" : `${mode === "resolve" ? "Resolve review comment" : "Verify comment close-out"} · ${comment?.id || "Not selected"}`;
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setError("");
    try {
      if (!["add", "resolve", "verify"].includes(mode) || !values[key]?.trim()) throw new Error("Record the comment, resolution or independent findings for this action.");
      if (mode !== "add" && (!comment?.id || comment.verifiedAt || !list(record.comments).some(item => item.id === comment.id))) throw new Error("Choose a retained comment that has not been verified closed.");
      if (mode === "verify" && !comment.resolvedAt) throw new Error("The named owner must record a resolution before independent verification.");
      const payload = { type: `${mode}_qa_comment`, [kind === "component" ? "componentId" : "outputId"]: record.id, itemVersion: record.version, [key]: values[key].trim(), ...(mode === "add" ? { blocking: values.blocking === true } : { commentId: comment.id }) };
      if (await onSubmit(payload) === true) setValues(previous => ({ ...previous, [key]: "" }));
    } catch (err) { setError(err.message || "Check the comment fields."); }
  };
  return <FormShell title={title} busy={busy} error={error} onSubmit={submit} button={mode === "add" ? "Save review comment" : mode === "resolve" ? "Save owner resolution" : "Save independent verification"}>
    <p className={styles.note}>{kind === "component" ? "Component" : "Output"} {record.id} · current v{record.version}. The server rechecks the authenticated named role and exact item version.</p>
    {comment && <p className={styles.commentContext}>{comment.text || comment.message}</p>}
    <Field label={mode === "add" ? "Review comment" : mode === "resolve" ? "Owner amendment resolution" : "Independent closure findings"} multiline required value={values[key]} onChange={event => setValues(previous => ({ ...previous, [key]: event.target.value }))} />
    {mode === "add" && <><label className={styles.check}><input type="checkbox" checked={values.blocking} onChange={event => setValues(previous => ({ ...previous, blocking: event.target.checked }))} /><span>Blocking comment — verified close-out is required before acceptance.</span></label><p className={styles.notice}>A blocking comment reopens the item and impacted acceptance checks. Earlier decisions remain retained.</p></>}
    {mode === "resolve" && <p className={styles.note}>Resolution records your amendment; it does not verify or approve the item.</p>}
    {mode === "verify" && <p className={styles.note}>Verify the retained owner resolution independently. This closes the comment, not the item’s review or approval.</p>}
  </FormShell>;
}

function QAItem({ record, kind, workspace, staff, capabilities, userId, readOnly, canManage, busy, onSubmit }) {
  const permission = qaItemPermissions({ workspace, record, kind, userId, capabilities, readOnly, canManage });
  const commentPermission = comment => qaCommentPermissions({ workspace, record, comment, userId, capabilities, readOnly });
  const commentModes = list(record.comments).flatMap(comment => [commentPermission(comment).resolve && { mode: "resolve", comment }, commentPermission(comment).verify && { mode: "verify", comment }].filter(Boolean));
  const definition = record.definition;
  const evidence = currentQAEvidence(record);
  const modes = [permission.assign && "assign", permission.addEvidence && "evidence", permission.submit && "submit", permission.review && "review", permission.approve && "approve", permission.revise && "revise"].filter(Boolean);
  return <article className={styles.item} data-qa-kind={kind} data-qa-id={record.id} tabIndex={-1}>
    <div className={styles.heading}><div><p className={styles.eyebrow}>{kind === "output" ? "Independent output acceptance" : definition?.category || "Shared QA component"}</p><h4>{record.title || definition?.title || record.id}</h4><p className={styles.note}>{record.id} · v{record.version ?? "Not recorded"}{kind === "output" && record.type ? ` · ${record.type}` : ""}</p></div><Status value={record.status} /></div>
    <dl className={styles.meta}><div><dt>Owner</dt><dd>{personName(staff, record.ownerId)}</dd></div><div><dt>Reviewer</dt><dd>{personName(staff, record.reviewerId)}</dd></div><div><dt>Approver</dt><dd>{personName(staff, record.approverId)}</dd></div><div><dt>Due date</dt><dd>{date(record.dueDate)}</dd></div></dl>
    {kind === "component" && <p className={styles.note}>Linked deliverables: {list(record.deliverableIds).map(id => list(workspace.deliverableQA?.deliverables).find(item => item.id === id)?.title || id).join("; ") || "No links recorded"}. Shared component acceptance does not approve these outputs.</p>}
    {kind === "output" && <p className={styles.notice}>This output has its own review and approval. Authorised project controls do not approve this deliverable.</p>}
    {definition && <details className={styles.retained}><summary>Definition, acceptance criteria and source</summary><div className={styles.recordBody}><p>Definition ID: {definition.id || record.id} · Definition revision: {definition.revision ?? "Not recorded"} · Classification: {definition.classification || "Not recorded"}</p><p>Source lines: {Array.isArray(definition.sourceLines) ? definition.sourceLines.map(text).join(", ") : text(definition.sourceLines) || "Not recorded"}</p><Requirements title="Acceptance criteria" values={definition.acceptanceCriteria} /><Requirements title="Evidence requirements" values={definition.evidenceRequirements} /><Requirements title="Trigger conditions" values={definition.triggerConditions} /></div></details>}
    <Evidence record={record} staff={staff} />
    <RetainedRecord title="Current submission" record={record.submission} staff={staff} /><RetainedRecord title="Current independent review" record={record.review} staff={staff} /><RetainedRecord title="Current approval" record={record.approval} staff={staff} />
    <History record={record} staff={staff} />
    {!readOnly && <div className={styles.itemActions}>{modes.map(mode => <QAItemActionForm key={`${mode}:${record.id}:${record.version}`} mode={mode} kind={kind} record={record} staff={staff} busy={busy} onSubmit={onSubmit} />)}{commentPermission().add && <QACommentActionForm key={`add:${record.id}:${record.version}`} mode="add" kind={kind} record={record} busy={busy} onSubmit={onSubmit} />}{commentModes.map(({ mode, comment }) => <QACommentActionForm key={`${mode}:${record.id}:${record.version}:${comment.id}:${comment.resolvedAt || "open"}`} mode={mode} kind={kind} record={record} comment={comment} busy={busy} onSubmit={onSubmit} />)}{permission.submit && !evidence.length && <p className={styles.note}>Submission requires the exact current evidence set.</p>}{userId === record.approverId && <p className={styles.note}>Approval requires your personally accepted, current delegation for <code>{permission.scope}</code>, independent allocation and an accepted review of this exact version. No delegation is granted here.</p>}{!modes.length && !commentPermission().add && !commentModes.length && <p className={styles.note}>No workflow action is available for your current named role, permissions and this record state.</p>}</div>}
  </article>;
}

export default function DeliverableQAWorkspace({ workspace, deliverables = [], library, staff = [], capabilities = {}, userId, readOnly = false, canManage = false, onAction, busy = false, focusTarget = null, onDirtyChange = null, active = true }) {
  const qa = workspace?.deliverableQA;
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const operation = useRef(false);
  const rootRef = useRef(null);
  const openedReminder = useRef("");
  useEffect(() => {
    if (!active || typeof window === "undefined" || !rootRef.current) return;
    const target = qaReminderTarget(focusTarget ? new URLSearchParams({ [`${focusTarget.kind}Id`]: focusTarget.id }).toString() : window.location.search, workspace);
    if (!target) return;
    const key = `${workspace?.projectId}:${target.kind}:${target.id}:${focusTarget?.requestKey || "reminder"}`;
    if (openedReminder.current === key) return;
    // Compare attributes rather than interpolating an ID into a CSS selector.
    const element = [...rootRef.current.querySelectorAll("[data-qa-kind][data-qa-id]")].find(item => item.getAttribute("data-qa-kind") === target.kind && item.getAttribute("data-qa-id") === target.id);
    if (!element) return;
    openedReminder.current = key;
    const detail = element.querySelector("details");
    if (detail) detail.open = true;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [workspace, focusTarget, active]);
  const locked = busy || saving;
  const actor = !readOnly && Boolean(userId) && capabilities.actorId === userId && workspace?.release?.status !== "archived";
  const can = type => actor && typeof onAction === "function" && supported(capabilities, type);
  const invoke = async action => {
    if (locked || operation.current || !can(action.type)) return false;
    operation.current = true;
    setSaving(true);
    setMessage("");
    try {
      const saved = await onAction(action);
      setMessage(saved === true ? "QA action saved. Current records and history have been refreshed by the dashboard." : "Action was not saved. Check the dashboard message and reload if a version conflict is reported.");
      return saved === true;
    } catch (err) {
      setMessage(err?.message || "Action was not saved. Check the dashboard and try again.");
      return false;
    } finally { operation.current = false; setSaving(false); }
  };
  const components = list(qa?.components);
  const outputs = Object.entries(qa?.outputs || {}).map(([id, output]) => ({ ...output, id: output.id || id }));
  const triggerIds = [...new Set([...list(library?.triggers).map(item => item.id), ...Object.keys(qa?.triggerDecisions || {})])];
  const unresolved = triggerIds.filter(id => !["applicable", "not_triggered"].includes(qa?.triggerDecisions?.[id]?.decision) || !qa?.triggerDecisions?.[id]?.reason?.trim());
  const canGenerate = canManage && can("generate_deliverable_qa");
  const canSubmit = qa && can("submit_deliverable_qa") && userId === workspace?.governance?.projectManagerId && (!qa.ownerId || qa.ownerId === userId) && ["draft", "amendments_required"].includes(qa.status);
  const senior = can("authorise_deliverable_qa") && userId === workspace?.governance?.seniorEcologistId && userId !== workspace?.governance?.projectManagerId;
  const canAuthorise = qa && senior && qa.status === "submitted" && versionMatches(qa.submission, qa.version) && hasAcceptedQADelegation(workspace, userId, "qa-plan");
  const mappingKey = `${workspace?.projectId || "project"}:${qa?.version || 0}:${library?.version || "no-library"}:${JSON.stringify(deliverables.map(item => [item.id, item.title || item.name, item.deliverable_type || item.type]))}`;
  return <section ref={rootRef} className={styles.root} aria-label="Deliverable-driven QA workspace" aria-busy={locked} onInputCapture={() => onDirtyChange?.(true)} onChangeCapture={() => onDirtyChange?.(true)}>
    <header className={styles.header}><div className={styles.heading}><div><p className={styles.eyebrow}>Deliverable-driven quality assurance</p><h2>Deliverable QA workspace</h2><p className={styles.note}>Map saved outputs, confirm scope triggers and retain independent acceptance for every deliverable.</p></div>{qa ? <Status value={qa.status} /> : <span className={styles.status}>Not generated</span>}</div><p className={styles.notice}>Senior Ecologist authorisation confirms the generated QA plan. It is not a gate sign-off, fieldwork release or final issue approval.</p>{readOnly && <p className={styles.note}>Read-only workspace. No project records can be changed here.</p>}</header>
    <div className={styles.body}>
      {message && <p className={styles.notice} role="status" aria-live="polite">{message}</p>}
      <dl className={styles.summary}><div><dt>QA plan version</dt><dd>{qa?.version ?? "Not generated"}</dd></div><div><dt>Retained library version</dt><dd>{qa?.libraryVersion ?? "Not recorded"}</dd></div><div><dt>Current API library</dt><dd>{library?.version ?? "Metadata unavailable"}</dd></div><div><dt>Output acceptance</dt><dd>{outputs.filter(item => ["approved", "closed"].includes(item.status) && versionMatches(item.approval, item.version)).length} / {outputs.length} approved</dd></div></dl>
      <section className={styles.panel}><h3>Saved deliverables and QA mapping</h3>{deliverables.length ? <div className={styles.tableWrap} role="region" aria-label="Saved deliverable mappings" tabIndex={0}><table className={styles.table}><thead><tr><th scope="col">Saved deliverable</th><th scope="col">Mapped QA service</th><th scope="col">Due date</th><th scope="col">Output acceptance</th></tr></thead><tbody>{deliverables.map((item, index) => {
        const saved = list(qa?.deliverables).find(entry => entry.id === item.id);
        const output = qa?.outputs?.[item.id] || outputs.find(entry => entry.id === item.id);
        return <tr key={item.id || index}><td><strong>{item.title || item.name || "Untitled deliverable"}</strong><small>{item.id}</small></td><td>{list(library?.services).find(service => service.id === saved?.type)?.title || saved?.type || "Not mapped"}{saved?.scopeConfirmation && <small>Confirmed BOSTA scope: {saved.scopeConfirmation}</small>}</td><td>{date(item.dueDate || item.due_date || saved?.dueDate)}</td><td>{output ? <Status value={output.status} /> : "No output QA record"}</td></tr>;
      })}</tbody></table></div> : <p className={styles.empty}>No saved project deliverables are available.</p>}
      {canGenerate && <QAGenerationForm key={mappingKey} workspace={workspace} deliverables={deliverables} library={library} busy={locked} onSubmit={invoke} />}
      {qa && list(qa.deliverables).some(saved => !deliverables.some(item => item.id === saved.id)) && <p className={styles.notice}>The retained plan includes deliverables no longer in the saved list. Regenerate and review the mapping before relying on this plan.</p>}
      </section>
      <details className={styles.panel}><summary>Retained scope trigger decisions</summary><div className={styles.heading}><h3>Retained scope trigger decisions</h3><span className={styles.status}>{unresolved.length} unresolved</span></div><p className={styles.note}>Pending triggers prevent plan submission. Not-triggered findings require reasons; service selection never silently waives regulatory requirements.</p>{triggerIds.length ? <div className={styles.triggerGrid}>{triggerIds.map(id => {
        const decision = qa?.triggerDecisions?.[id];
        return <article className={styles.trigger} key={id}><div className={styles.heading}><h4>{list(library?.triggers).find(item => item.id === id)?.title || id}</h4><Status value={decision?.decision || "pending"} /></div><p>{decision?.reason || (decision?.decision === "not_triggered" ? "Required reason not recorded" : "No reason recorded")}</p><p className={styles.note}>{decision?.actorId ? personName(staff, decision.actorId) : "Decision-maker not recorded"} · {date(decision?.at)}</p></article>;
      })}</div> : <p className={styles.empty}>No retained trigger decisions. {library ? "Generate a draft to retain scope findings." : "Library metadata is unavailable; saved QA records remain readable."}</p>}</details>
      {qa ? <><section className={styles.panel}><h3>Generated plan submission and authorisation</h3><p className={styles.note}>Named Project Manager / plan owner: {personName(staff, workspace?.governance?.projectManagerId)}. Named Overseeing Senior Ecologist: {personName(staff, workspace?.governance?.seniorEcologistId)}.</p>{canSubmit && (unresolved.length ? <p className={styles.notice}>Plan submission is blocked by {unresolved.length} pending or incomplete trigger finding{unresolved.length === 1 ? "" : "s"}. Revise the mapping and retain complete decisions first.</p> : <QAPlanActionForm key={`submit:${qa.version}`} action="submit_deliverable_qa" qa={qa} busy={locked} onSubmit={invoke} />)}{canAuthorise && <QAPlanActionForm key={`authorise:${qa.version}`} action="authorise_deliverable_qa" qa={qa} busy={locked} onSubmit={invoke} />}{senior && <p className={styles.note}>Only the named Senior Ecologist can authorise a submitted current plan, with a personally accepted current delegation for <code>qa-plan</code>. No delegation is granted here.</p>}<RetainedRecord title="QA plan submission" record={qa.submission} staff={staff} /><RetainedRecord title="QA plan authorisation" record={qa.authorisation} staff={staff} /><History record={qa} staff={staff} /></section>
      <section className={styles.section}><div className={styles.heading}><h3>Shared and technical QA components</h3><span className={styles.status}>{components.length} components</span></div><p className={styles.note}>Linked components keep a single versioned completion record. Each linked output retains its separate acceptance.</p><div className={styles.stack}>{components.length ? components.map((record, index) => <QAItem key={`${workspace?.projectId}:component:${record.id || index}`} record={record} kind="component" workspace={workspace} staff={staff} capabilities={typeof onAction === "function" ? capabilities : {}} userId={userId} readOnly={readOnly} canManage={canManage} busy={locked} onSubmit={invoke} />) : <p className={styles.empty}>No generated components retained.</p>}</div></section>
      <section className={styles.section}><div className={styles.heading}><h3>Independent deliverable output acceptance</h3><span className={styles.status}>{outputs.length} outputs</span></div><div className={styles.stack}>{outputs.length ? outputs.map(record => <QAItem key={`${workspace?.projectId}:output:${record.id}`} record={record} kind="output" workspace={workspace} staff={staff} capabilities={typeof onAction === "function" ? capabilities : {}} userId={userId} readOnly={readOnly} canManage={canManage} busy={locked} onSubmit={invoke} />) : <p className={styles.empty}>No output QA records retained.</p>}</div></section></> : <p className={styles.empty}>A deliverable QA plan has not been generated. Saved deliverables and explicit scope findings are required before submission.</p>}
      <p className={styles.footer}>Required accepted delegation scopes: <code>qa-plan</code>, <code>qa-component:&lt;componentId&gt;</code> and <code>qa-output:&lt;deliverableId&gt;</code>. Request the required scope through the existing authorised process. This workspace has no granting controls. All actions remain subject to server authority and current-version checks.</p>
    </div>
  </section>;
}
