import catalogue from './catalogue.json' with { type: 'json' };
import { DELIVERABLE_QA_ACTIONS, applyDeliverableQAAction, deliverableQABlockers, summariseDeliverableQA, invalidateDeliverableQA } from './deliverables.mjs';
import { qaCurrentActions } from './configuration.mjs';

export const TEMPLATE_VERSION = 'EC-QA-2026-12-10.1';
const CRITICAL = new Set(['00.07.08', '02.5.10', '02.8.AC10', '05.11', '06.14', '07.08', '07.10', '08.12', '09.12', '09.15', '10.08', '10.09']);
const CONTROLLED = new Set(['00.07.08', '02.5.10', '02.8.AC10', '10.09', '10.11', '10.12']);
export const taskDefinitions = Object.freeze(catalogue.stages.flatMap(stage => stage.sections.flatMap(section => section.tasks.map(task => Object.freeze({ ...task, stageId: stage.id, sectionId: section.id, requiresReview: true, requiresApproval: CRITICAL.has(task.id) })))));
const definitions = Object.fromEntries(taskDefinitions.map(task => [task.id, task]));
export const GATES = Object.freeze([
  { id: 'G0', title: 'Commencement authorisation', stages: ['00'], prior: [], taskId: '00.07.08' },
  { id: 'G1', title: 'Fieldwork release', stages: ['01', '02'], prior: ['G0'], taskId: '02.8.AC10' },
  { id: 'G2', title: 'Validated field and specialist data', stages: ['03', '04', '05', '06'], prior: ['G0', 'G1'] },
  { id: 'G3', title: 'GIS and BAM-C assessment acceptance', stages: ['07', '08'], prior: ['G0', 'G1', 'G2'] },
  { id: 'G4', title: 'Independent draft report acceptance', stages: ['09'], prior: ['G0', 'G1', 'G2', 'G3'] },
  { id: 'GF', title: 'Final technical release', stages: ['10'], prior: ['G0', 'G1', 'G2', 'G3', 'G4'], taskId: '10.09' },
].map(gate => Object.freeze(gate)));
const gateDefs = Object.fromEntries(GATES.map(g => [g.id, g]));
const clone = value => structuredClone(value);
const accepted = item => ['approved', 'closed', 'na_approved'].includes(item?.status);
const openComments = item => item.comments.some(c => c.blocking && !c.verifiedAt);
const stamp = now => { const date = new Date(now); if (!Number.isFinite(date.getTime())) fail('QA_INVALID_INPUT', 'A valid server timestamp is required.'); return date.toISOString(); };
export class QAError extends Error {
  constructor(code, message, status = 400, details = {}) { super(message); this.name = 'QAError'; this.code = code; this.status = status; this.details = details; }
}
function fail(code, message, status = 400, details = {}) { throw new QAError(code, message, status, details); }
function text(value, label, max = 4000) { if (typeof value !== 'string' || !value.trim() || value.length > max) fail('QA_INVALID_INPUT', `${label} is required (maximum ${max} characters).`); return value.trim(); }
function member(actor, id) { if (!id || !actor.projectMemberIds.includes(id) || !actor.activeUserIds.includes(id)) fail('QA_NOT_ACTIVE_TEAM', 'Use a currently active named project team member.', 403); return id; }
function named(actor, id) { member(actor, actor.id); if (actor.id !== id) fail('QA_ROLE_DENIED', 'Only the allocated named person can record this action.', 403); }
function manager(state, actor) { named(actor, state.governance.projectManagerId); }
function allocator(state, actor) { if (!actor.isAdmin && actor.id !== state.governance.projectManagerId) fail('QA_ROLE_DENIED', 'Project Manager or administrator allocation permission is required.', 403); }
function exact(item, value, label) { if (!Number.isSafeInteger(value) || value !== item.version) fail('QA_STALE_VERSION', `Reload the current ${label} version before acting.`, 409, { currentVersion: item.version }); }
function independent(item, approval = true) { if (!item.ownerId || !item.reviewerId || item.ownerId === item.reviewerId || (approval && (!item.approverId || new Set([item.ownerId, item.reviewerId, item.approverId]).size !== 3))) fail('QA_ROLE_CONFLICT', approval ? 'Owner, reviewer and approver must be three different named people.' : 'Owner and reviewer must be different named people.', 403); }
function delegation(state, actor, scopes, now) {
  const current = Object.values(state.delegations).find(d => d.delegateId === actor.id && d.acceptedAt && !d.revokedAt && Date.parse(d.effectiveFrom) <= Date.parse(now) && Date.parse(d.expiresAt) > Date.parse(now) && d.scopes.some(scope => scopes.includes(scope)));
  if (!current) fail('QA_DELEGATION_REQUIRED', 'A personally accepted, current, in-scope delegation is required.', 403);
  member(actor, actor.id); return current;
}
function baseItem(id) { return { id, status: 'not_started', ownerId: null, reviewerId: null, approverId: null, dueDate: null, setupNote: null, version: 1, evidence: [], comments: [], completedAt: null, reviewedAt: null, approvedAt: null, submission: null, review: null, approval: null, history: [], snapshots: [] }; }
export function createQAWorkspace(projectId, projectType = 'BDAR') {
  if (typeof projectId !== 'string' || !projectId) fail('QA_INVALID_INPUT', 'Project ID is required.');
  if (!['BDAR', 'NON_BAM'].includes(projectType)) fail('QA_INVALID_INPUT', 'Project type must be BDAR or NON_BAM.');
  return { projectId, projectType, templateVersion: TEMPLATE_VERSION, version: 0, qaApplicability: { status: 'applicable', history: [] }, governance: { projectManagerId: null, seniorEcologistId: null, assessorId: null, delegatingAuthorityIds: [] }, delegations: {}, plans: {}, acknowledgements: [], issues: {}, gates: Object.fromEntries(GATES.map(g => [g.id, { ...baseItem(g.id), releases: [] }])), tasks: Object.fromEntries(taskDefinitions.map(t => [t.id, baseItem(t.id)])), release: { status: 'draft', certification: null, submissions: [], archives: [], history: [] } };
}
function history(item, kind, now, actorId) { item.history.push({ kind, at: now, actorId, version: item.version, status: item.status, submission: clone(item.submission), review: clone(item.review), approval: clone(item.approval) }); }
function reset(item, now, actorId, reason) {
  history(item, `reopened: ${reason}`, now, actorId); item.version += 1; item.status = item.ownerId ? 'in_progress' : 'not_started'; item.submission = null; item.review = null; item.approval = null; item.completedAt = null; item.reviewedAt = null; item.approvedAt = null;
  if (item.na) { item.naHistory = [...(item.naHistory || []), clone(item.na)]; item.na = null; }
}
function reopen(state, from, now, actorId, reason) {
  for (const g of GATES.slice(from)) { reset(state.gates[g.id], now, actorId, reason); if (g.taskId) reset(state.tasks[g.taskId], now, actorId, reason); }
  if (state.release.certification) { state.release.history.push({ kind: 'certification_invalidated', at: now, record: clone(state.release.certification), reason }); state.release.certification = null; }
  if (state.release.status !== 'draft') state.release.history.push({ kind: 'release_reopened', at: now, status: state.release.status, reason });
  state.release.status = 'draft';
}
function invalidateDownstreamTasks(state, minStage, now, actorId, reason) {
  for (const def of taskDefinitions) if (Number(def.stageId) >= minStage && !CONTROLLED.has(def.id) && (accepted(state.tasks[def.id]) || ['submitted', 'resubmitted', 'awaiting_approval'].includes(state.tasks[def.id].status))) reset(state.tasks[def.id], now, actorId, reason);
}
function invalidatePlans(state, now, actorId, reason) {
  let invalidated = false;
  for (const plan of Object.values(state.plans)) {
    plan.invalidationHistory = [...(plan.invalidationHistory || []), { at: now, actorId, reason, priorVersion: plan.version, approval: clone(plan.approval), requirements: clone(plan.requirements) }];
    for (const requirement of plan.requirements || []) {
      if (requirement.readiness) requirement.readinessHistory = [...(requirement.readinessHistory || []), { ...clone(requirement.readiness), invalidatedAt: now, invalidatedBy: actorId, invalidationReason: reason }];
      requirement.readiness = null;
    }
    reset(plan, now, actorId, reason); invalidated = true;
  }
  const mirror = state.tasks['02.5.10'];
  if (invalidated && mirror && (accepted(mirror) || ['submitted', 'resubmitted', 'awaiting_approval'].includes(mirror.status))) reset(mirror, now, actorId, reason);
}
function planPrerequisite(def) {
  return def.stageId === '00' || def.stageId === '01' || (def.stageId === '02' && ['02.1', '02.2', '02.3', '02.4', '02.5'].includes(def.sectionId) && !CONTROLLED.has(def.id));
}
function stageGate(stageId) { return stageId === '00' ? 0 : ['01', '02'].includes(stageId) ? 1 : ['03', '04', '05', '06'].includes(stageId) ? 2 : ['07', '08'].includes(stageId) ? 3 : stageId === '09' ? 4 : 5; }
function naAllowed(state, def) {
  if (CONTROLLED.has(def.id) || ['09.11', '09.12', '09.13', '09.14', '09.15'].includes(def.id)) return false;
  if (state.projectType === 'BDAR' && (['00.03.03', '10.07', '10.08'].includes(def.id) || (def.stageId === '08' && def.id !== '08.11'))) return false;
  return def.applicability === 'conditional' || (state.projectType === 'NON_BAM' && def.stageId === '08');
}
function safeEvidence(value, id, actorId, now, restricted = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('QA_INVALID_INPUT', 'Controlled evidence metadata is required.');
  let url; try { url = new URL(value.url); } catch { fail('QA_INVALID_INPUT', 'Evidence needs a valid HTTPS link.'); }
  if (url.protocol !== 'https:' || url.username || url.password || ['localhost', '127.0.0.1', '::1'].includes(url.hostname) || /(?:token|secret|password|signature|x-amz-credential|x-amz-signature|access_token)=/i.test(url.search)) fail('QA_INVALID_INPUT', 'Use a stable HTTPS evidence link without embedded credentials or signed access tokens.');
  const classification = restricted ? 'restricted' : value.classification || 'internal';
  if (!['internal', 'restricted'].includes(classification)) fail('QA_INVALID_INPUT', 'Evidence classification must be internal or restricted.');
  return { id, url: text(value.url, 'Evidence link', 2000), title: text(value.title, 'Evidence title', 300), documentVersion: text(value.documentVersion, 'Controlled document version', 100), type: text(value.type, 'Evidence type', 150), classification, authorId: actorId, addedAt: now, supersedesId: value.supersedesId || null, reason: value.supersedesId ? text(value.reason, 'Correction reason') : null };
}
function currentEvidence(item) { const superseded = new Set(item.evidence.map(e => e.supersedesId).filter(Boolean)); return item.evidence.filter(e => !superseded.has(e.id)); }
function submit(item, action, actor, now) {
  named(actor, item.ownerId); independent(item, !!item.approverId); for (const id of [item.ownerId, item.reviewerId, item.approverId].filter(Boolean)) member(actor, id);
  if (!['assigned', 'in_progress', 'amendments_required'].includes(item.status)) fail('QA_STATE_CONFLICT', 'Work must be assigned/in progress or returned for amendments before submission.', 409);
  const evidence = currentEvidence(item);
  if (!evidence.length || !Array.isArray(action.evidenceIds) || action.evidenceIds.length !== evidence.length || new Set(action.evidenceIds).size !== evidence.length || evidence.some(e => !action.evidenceIds.includes(e.id))) fail('QA_EVIDENCE_MISSING', 'Submit the exact complete current controlled evidence set.');
  if (action.acceptanceConfirmed !== true) fail('QA_ACCEPTANCE_REQUIRED', 'Confirm the catalogue acceptance criteria before submitting.');
  history(item, 'submitted', now, actor.id); item.submission = { version: item.version, evidence: clone(evidence), declaration: text(action.declaration, 'Completed work declaration'), acceptanceConfirmed: true, actorId: actor.id, at: now }; item.completedAt = now; item.review = null; item.reviewedAt = null; item.status = item.history.some(h => h.kind === 'review:amendments_required') ? 'resubmitted' : 'submitted';
}
function review(item, action, actor, now, requiresApproval) {
  named(actor, item.reviewerId); independent(item, requiresApproval); for (const id of [item.ownerId, item.reviewerId, item.approverId].filter(Boolean)) member(actor, id);
  if (!['submitted', 'resubmitted'].includes(item.status) || item.submission?.version !== item.version) fail('QA_REVIEW_REQUIRED', 'The allocated reviewer must review the exact submitted current version.', 409);
  if (!['accepted', 'amendments_required'].includes(action.decision)) fail('QA_INVALID_INPUT', 'Review decision must be accepted or amendments_required.');
  const findings = text(action.findings, 'Review findings');
  if (action.comments !== undefined && (!Array.isArray(action.comments) || action.comments.length > 30)) fail('QA_INVALID_INPUT', 'Provide at most 30 review comments.');
  for (const comment of action.comments || []) item.comments.push({ id: `${item.id}:c${item.comments.length + 1}`, text: text(comment.text, 'Comment'), blocking: comment.blocking !== false, actorId: actor.id, at: now, version: item.version, resolution: null, resolvedAt: null, verifiedAt: null });
  if (action.decision === 'accepted' && openComments(item)) fail('QA_COMMENTS_OPEN', 'Resolve and independently verify all blocking comments before accepting review.', 409);
  item.review = { version: item.version, evidenceIds: item.submission.evidence.map(e => e.id), decision: action.decision, findings, actorId: actor.id, at: now }; item.reviewedAt = now; history(item, `review:${action.decision}`, now, actor.id);
  if (action.decision === 'amendments_required') item.status = 'amendments_required'; else if (requiresApproval) item.status = 'awaiting_approval'; else { item.status = 'closed'; item.closedAt = now; item.snapshots.push({ version: item.version, status: item.status, at: now, submission: clone(item.submission), review: clone(item.review) }); }
}
function approve(state, item, action, actor, now, scopes) {
  named(actor, item.approverId); independent(item, true); for (const id of [item.ownerId, item.reviewerId, item.approverId]) member(actor, id);
  if (item.status !== 'awaiting_approval' || item.review?.version !== item.version || item.review?.decision !== 'accepted' || item.submission?.version !== item.version) fail('QA_REVIEW_REQUIRED', 'Approval requires an accepted review of this exact current version.', 409);
  if (openComments(item)) fail('QA_COMMENTS_OPEN', 'Blocking comments must be independently verified closed.', 409);
  const d = delegation(state, actor, scopes, now);
  item.approval = { version: item.version, actorId: actor.id, at: now, declaration: text(action.declaration, 'Personal approval declaration'), delegation: clone(d), evidence: clone(item.submission.evidence), review: clone(item.review) }; item.approvedAt = now; item.status = 'approved'; item.snapshots.push(clone(item.approval)); history(item, 'approved', now, actor.id);
}
function assign(item, action, actor, now, needsApproval) {
  const roles = { ownerId: member(actor, action.ownerId), reviewerId: member(actor, action.reviewerId), approverId: action.approverId ? member(actor, action.approverId) : null };
  if (needsApproval && !roles.approverId) fail('QA_ROLE_CONFLICT', 'This critical control requires a named approver.', 403);
  independent(roles, needsApproval || !!roles.approverId);
  if (item.ownerId) text(action.reason, 'Reassignment reason');
  if (action.dueDate != null && (!/^(?:[1-9]\d{3})-\d{2}-\d{2}$/.test(action.dueDate) || !Number.isFinite(Date.parse(action.dueDate)) || new Date(action.dueDate).toISOString().slice(0, 10) !== action.dueDate)) fail('QA_INVALID_INPUT', 'Due date must be a valid YYYY-MM-DD date.');
  reset(item, now, actor.id, action.reason || 'initial allocation'); Object.assign(item, roles, { status: 'assigned', dueDate: action.dueDate || null, assignedAt: now });
}
function planReadiness(state, plan, now, actor) {
  const blockers = [];
  if (!plan || !accepted(plan) || plan.approval?.version !== plan.version) return ['Plan technical approval for the current version is required.'];
  if (!plan.requirements.length) blockers.push('Allocate at least one person/activity requirement for the field event.');
  for (const requirement of plan.requirements) {
    const key = `${requirement.userId}/${requirement.activityId}`;
    if (actor && (!actor.activeUserIds.includes(requirement.userId) || !actor.projectMemberIds.includes(requirement.userId))) blockers.push(`Current active project membership: ${key}`);
    const r = requirement.readiness;
    if (!r || r.planVersion !== plan.version || Date.parse(r.competenceExpiresAt) <= Date.parse(now) || !['whs', 'access', 'equipment', 'emergency'].every(k => r[k] === true)) blockers.push(`Current competence and readiness: ${key}`);
    if (!state.acknowledgements.some(a => a.planId === plan.id && a.planVersion === plan.version && a.userId === requirement.userId && a.activityId === requirement.activityId && a.requirementsVersion === (plan.requirementsVersion || 1))) blockers.push(`Current personal acknowledgement: ${key}`);
  }
  return blockers;
}
export function currentGateApproval(state, gateId, now, actor = null) {
  const gate = state.gates?.[gateId], signing = gate?.approval;
  const roles = [gate?.ownerId, gate?.reviewerId, gate?.approverId];
  const d = state.delegations?.[signing?.delegation?.id];
  const time = Date.parse(now), start = Date.parse(d?.effectiveFrom), end = Date.parse(d?.expiresAt);
  return Boolean(gate?.status === 'approved' && signing?.version === gate.version && signing.actorId === gate.approverId &&
    roles.every(Boolean) && new Set(roles).size === 3 &&
    (!actor || roles.every(id => actor.activeUserIds.includes(id) && actor.projectMemberIds.includes(id))) &&
    d && d.id === signing.delegation.id && d.projectId === state.projectId && d.delegateId === signing.actorId &&
    d.acceptedAt && !d.revokedAt && Number.isFinite(time) && Number.isFinite(start) && Number.isFinite(end) && start <= time && end > time &&
    Array.isArray(d.scopes) && d.scopes.includes(`gate:${gateId}`));
}
export function gateBlockers(state, gateId, now, planId = null, actor = null) {
  const def = gateDefs[gateId]; if (!def) fail('QA_INVALID_INPUT', 'Unknown gate.');
  const blockers = deliverableQABlockers(state, gateId, now, actor);
  if (state.gates[gateId]?.status === 'approved' && !currentGateApproval(state, gateId, now, actor)) blockers.push(`${gateId} current recorded approval authority and active independent signatories are required.`);
  for (const prior of def.prior) if (!currentGateApproval(state, prior, now, actor)) blockers.push(`${prior} current recorded approval authority and active independent signatories are required.`);
  if (def.prior.includes('G1') && state.gates.G1.submission?.planId) blockers.push(...planReadiness(state, state.plans[state.gates.G1.submission.planId], now, actor));
  for (const task of Object.values(state.tasks).filter(t => def.stages.includes((definitions[t.id] || t.definition || t).stageId) && !t.removedAt && !CONTROLLED.has(t.id))) if (!accepted(task)) blockers.push(`Task ${task.id}: ${task.status}`);
  for (const issue of Object.values(state.issues)) if (!issue.verifiedAt && (issue.severity === 'critical' || (issue.severity === 'major' && stageGate(issue.stageId) <= GATES.findIndex(g => g.id === gateId)))) blockers.push(`Unverified ${issue.severity} issue ${issue.id}`);
  if (gateId === 'G0' && (!state.governance.projectManagerId || !state.governance.seniorEcologistId)) blockers.push('Named Project Manager and Overseeing Senior Ecologist are required.');
  if (gateId === 'G1') blockers.push(...planReadiness(state, state.plans[planId || state.gates.G1.submission?.planId], now, actor));
  if (gateId === 'GF' && !state.release.certification) blockers.push('Assessor certification or independently approved non-BAM certification N/A is required.');
  if (actor) for (const id of [state.gates[gateId].ownerId, state.gates[gateId].reviewerId, state.gates[gateId].approverId]) if (id && (!actor.activeUserIds.includes(id) || !actor.projectMemberIds.includes(id))) blockers.push('All gate signatories must remain active project team members.');
  return [...new Set(blockers)];
}
function mustGateReady(state, gateId, now, planId, actor) { const blockers = gateBlockers(state, gateId, now, planId, actor); if (blockers.length) fail('QA_GATE_BLOCKED', `${gateId} prerequisites are not accepted.`, 409, { blockers }); }
function mirror(state, taskId, item, now) {
  const task = state.tasks[taskId]; history(task, 'controlled decision', now, item.approval?.actorId || item.ownerId); task.version += 1;
  Object.assign(task, { status: item.status, ownerId: item.ownerId, reviewerId: item.reviewerId, approverId: item.approverId, completedAt: item.completedAt || now, reviewedAt: item.reviewedAt || now, approvedAt: item.approvedAt || now, submission: clone(item.submission), review: clone(item.review), approval: clone(item.approval) }); task.snapshots.push({ version: task.version, at: now, controllingId: item.id, record: clone(item.approval || item.submission) });
}
export function summariseQA(state, now = new Date().toISOString()) {
  now = stamp(now); const actions = qaCurrentActions(state), tasks = Object.values(state.tasks).filter(t => !t.removedAt), naApprovedTasks = tasks.filter(t => t.status === 'na_approved').length, applicableTasks = tasks.length - naApprovedTasks, done = tasks.filter(t => accepted(t) && t.status !== 'na_approved');
  const definition = task => definitions[task.id] || task.definition || task;
  return { qaApplicabilityStatus: state.qaApplicability?.status || 'applicable', qaApplicabilityReviewPending: state.qaApplicability?.review?.status === 'pending', totalTasks: tasks.length, applicableTasks, naApprovedTasks, acceptedTasks: done.length, completionPercent: Math.round(done.length / Math.max(1, applicableTasks) * 100), mandatoryOutstanding: tasks.filter(t => definition(t).applicability === 'mandatory' && !accepted(t)).length, overdueTasks: tasks.filter(t => t.dueDate && t.dueDate < now.slice(0, 10) && !accepted(t)).length, pendingReviews: actions.filter(item => item.phase === 'review').length, pendingApprovals: actions.filter(item => item.phase === 'approval').length, blockingIssues: Object.values(state.issues).filter(i => !i.verifiedAt && ['critical', 'major'].includes(i.severity)).length, outstandingAcknowledgements: Object.values(state.plans).reduce((count, p) => count + p.requirements.filter(r => !state.acknowledgements.some(a => a.planId === p.id && a.planVersion === p.version && a.userId === r.userId && a.activityId === r.activityId && a.requirementsVersion === (p.requirementsVersion || 1))).length, 0), stages: catalogue.stages.map(s => { const stageTasks = tasks.filter(t => t.stageId === s.id), stageNAs = stageTasks.filter(t => t.status === 'na_approved').length; return { id: s.id, title: s.title, total: stageTasks.length, applicable: stageTasks.length - stageNAs, naApproved: stageNAs, accepted: stageTasks.filter(t => accepted(t) && t.status !== 'na_approved').length }; }), gates: GATES.map(g => { const blockers = gateBlockers(state, g.id, now); return { id: g.id, title: g.title, status: state.gates[g.id].status, ready: blockers.length === 0, blockers, version: state.gates[g.id].version, approvedAt: state.gates[g.id].approvedAt }; }), releaseStatus: state.release.status, deliverableQA: summariseDeliverableQA(state) };
}
export const ACTION_TYPES = Object.freeze([...DELIVERABLE_QA_ACTIONS, 'set_governance', 'add_control', 'remove_controls', 'update_setup', 'request_qa_applicability', 'review_qa_applicability', 'assign_task', 'assign_gate', 'grant_delegation', 'accept_delegation', 'revoke_delegation', 'start_task', 'add_evidence', 'submit_task', 'review_task', 'approve_task', 'close_task', 'propose_na', 'approve_na', 'add_comment', 'resolve_comment', 'verify_comment', 'create_plan', 'revise_plan', 'submit_plan', 'review_plan', 'approve_plan', 'set_plan_requirements', 'verify_readiness', 'acknowledge_plan', 'submit_gate', 'review_gate', 'approve_gate', 'raise_issue', 'resolve_issue', 'verify_issue', 'reopen_issue', 'certify_release', 'submit_release', 'archive_release']);
export function applyQAAction(original, action, actor, now = new Date().toISOString()) {
  now = stamp(now);
  if (!actor || !Array.isArray(actor.projectMemberIds) || !Array.isArray(actor.activeUserIds) || !actor.activeUserIds.includes(actor.id)) fail('QA_INACTIVE_ACTOR', 'An active verified actor is required.', 403);
  if (!actor.isAdmin) member(actor, actor.id);
  if (!action || typeof action !== 'object' || Array.isArray(action) || !ACTION_TYPES.includes(action.type)) fail('QA_UNSUPPORTED_ACTION', 'This QA action is not supported.');
  if (original.templateVersion !== TEMPLATE_VERSION || Object.keys(original.tasks).length < taskDefinitions.length) fail('QA_TEMPLATE_UNSUPPORTED', 'An assessed template migration is required before editing this workspace.', 409);
  if (original.release.status === 'archived') fail('QA_ARCHIVED', 'Archived records are immutable; a reviewed migration/reopen workflow is required.', 409);
  const state = clone(original), notifications = [];
  const task = action.taskId ? state.tasks[action.taskId] : null, def = action.taskId ? (definitions[action.taskId] || task?.definition || task) : null;
  if (action.taskId && !task) fail('QA_INVALID_INPUT', 'Unknown catalogue task.');
  const gate = action.gateId ? state.gates[action.gateId] : null;
  if (action.gateId && !gate) fail('QA_INVALID_INPUT', 'Unknown gate.');
  const plan = action.planId ? state.plans[action.planId] : null;
  const notify = (ids, type, title) => { for (const id of new Set(ids.filter(Boolean))) if (actor.activeUserIds.includes(id) && actor.projectMemberIds.includes(id)) notifications.push({ recipientId: id, eventType: type, title, body: 'Open the authorised QA workspace to view this action.', href: `/staff/qa?projectId=${state.projectId}`, dedupKey: `${state.projectId}:${original.version + 1}:${id}:${type}` }); };
  const taskChange = reason => reopen(state, stageGate(def.stageId), now, actor.id, reason);
  const taskScopes = () => [task.id, `stage:${def.stageId}`];
  const taskExact = () => { if (!task) fail('QA_INVALID_INPUT', 'Task ID is required.'); exact(task, action.taskVersion, 'task'); };
  const planExact = () => { if (!plan) fail('QA_INVALID_INPUT', 'Existing plan ID is required.'); exact(plan, action.planVersion, 'plan'); };
  const gateExact = () => { if (!gate) fail('QA_INVALID_INPUT', 'Gate ID is required.'); exact(gate, action.gateVersion, 'gate'); };
  const deliverableHelpers = { fail, text, member, named, allocator, manager, delegation, baseItem, reset, assign, safeEvidence, submit, review, approve, currentEvidence, reopen, invalidatePlans, openComments };
  if (DELIVERABLE_QA_ACTIONS.includes(action.type)) applyDeliverableQAAction(state, action, actor, now, deliverableHelpers, notify);
  else switch (action.type) {
    case 'add_control': {
      if (!actor.isAdmin) fail('QA_ROLE_DENIED', 'Only administrators can add QA controls to the assessed setup.', 403);
      allocator(state, actor);
      if (!catalogue.stages.some(s => s.id === action.stageId)) fail('QA_INVALID_INPUT', 'Select one of the 11 project lifecycle stages.');
      if (action.applicability !== 'conditional') fail('QA_INVALID_INPUT', 'Manual controls must be conditional; mandatory controls remain catalogue-governed.');
      if (Object.values(state.tasks).filter(item => item.source_type === 'added_control' && !item.removedAt).length >= 100) fail('QA_LIMIT', 'A maximum of 100 active manual controls is supported.');
      const nextNumber = Object.keys(state.tasks).reduce((max, id) => Math.max(max, /^MC(\d+)$/.test(id) ? Number(id.slice(2)) : 0), 0) + 1;
      const id = `MC${String(nextNumber).padStart(3, '0')}`;
      const added = { ...baseItem(id), title: text(action.title, 'Control title', 300), description: text(action.description, 'Control description', 4000), acceptance_criteria: [text(action.acceptanceCriteria || action.description, 'Acceptance criteria', 4000)], required_evidence: [text(action.requiredEvidence || 'Controlled evidence reference', 'Required evidence', 300)], stageId: action.stageId, sectionId: 'manual', sectionTitle: 'Added QA controls', applicability: 'conditional', source_type: 'added_control', requiresReview: true, requiresApproval: action.requiresApproval === true, definition: { id, title: text(action.title, 'Control title', 300), description: text(action.description, 'Control description', 4000), acceptance_criteria: [text(action.acceptanceCriteria || action.description, 'Acceptance criteria', 4000)], required_evidence: [text(action.requiredEvidence || 'Controlled evidence reference', 'Required evidence', 300)], stageId: action.stageId, sectionId: 'manual', sectionTitle: 'Added QA controls', applicability: 'conditional', requiresReview: true, requiresApproval: action.requiresApproval === true } };
      assign(added, action, actor, now, added.requiresApproval); state.tasks[id] = added; notify([added.ownerId, added.reviewerId, added.approverId], 'qa_control_assigned', 'Manual QA control allocated'); break;
    }
    case 'update_setup': {
      if (!actor.isAdmin) fail('QA_ROLE_DENIED', 'Only administrators can edit the QA plan setup.', 403);
      allocator(state, actor);
      if (!Array.isArray(action.taskIds) || !action.taskIds.length || action.taskIds.length > 100 || new Set(action.taskIds).size !== action.taskIds.length) fail('QA_INVALID_INPUT', 'Select between 1 and 100 distinct setup controls.');
      if (action.status !== undefined && action.status !== 'assigned' && action.status !== 'not_started') fail('QA_INVALID_INPUT', 'Setup status must be assigned or not started.');
      const selected = action.taskIds.map(id => state.tasks[id]);
      if (selected.some(item => !item)) fail('QA_INVALID_INPUT', 'A selected setup control does not exist.');
      if (selected.some(item => CONTROLLED.has(item.id))) fail('QA_CONTROLLED_ACTION', 'Controlled QA requirements are completed by their linked gate, plan or release action.', 403);
      if (selected.some(item => !['not_started', 'assigned'].includes(item.status))) fail('QA_STATE_CONFLICT', 'Only unstarted or assigned controls can be changed in setup. Work already in progress requires the normal reassignment workflow.', 409);
      const changes = ['ownerId', 'reviewerId', 'approverId', 'dueDate', 'setupNote', 'status'].some(key => Object.hasOwn(action, key));
      if (!changes) fail('QA_INVALID_INPUT', 'Choose a responsible person, reviewer, due date, status or note to update.');
      const note = action.setupNote == null ? null : (typeof action.setupNote === 'string' && action.setupNote.length <= 2000 ? action.setupNote.trim() || null : fail('QA_INVALID_INPUT', 'Setup note must be at most 2000 characters.'));
      const patch = { ...(action.ownerId !== undefined ? { ownerId: action.ownerId } : {}), ...(action.reviewerId !== undefined ? { reviewerId: action.reviewerId } : {}), ...(action.approverId !== undefined ? { approverId: action.approverId } : {}), ...(action.dueDate !== undefined ? { dueDate: action.dueDate } : {}), ...(Object.hasOwn(action, 'setupNote') ? { setupNote: note } : {}) };
      // Validate every selected control before mutating any record; stale saves cannot partially update setup.
      const plan = selected.map(item => ({ item, patch: { ...patch, ...(Object.hasOwn(action, 'status') ? { status: action.status } : {}) } }));
      for (const { item, patch: next } of plan) {
        if (next.ownerId !== undefined && !next.ownerId && next.status === 'assigned') fail('QA_ROLE_CONFLICT', 'Select a responsible person for every assigned control.', 403);
        if (next.reviewerId !== undefined && !next.reviewerId && next.status === 'assigned') fail('QA_ROLE_CONFLICT', 'Select an independent reviewer for every assigned control.', 403);
        if (next.ownerId !== undefined || next.reviewerId !== undefined || next.approverId !== undefined) {
          const roleId = key => next[key] !== undefined ? next[key] : item[key];
          const roles = { ownerId: member(actor, roleId('ownerId')), reviewerId: member(actor, roleId('reviewerId')), approverId: roleId('approverId') ? member(actor, roleId('approverId')) : null };
          independent(roles, false);
          if (item.ownerId) text(action.reason, 'Reassignment reason');
        }
        const dueDate = next.dueDate !== undefined ? next.dueDate : item.dueDate;
        if (dueDate != null && (!/^(?:[1-9]\d{3})-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0, 10) !== dueDate)) fail('QA_INVALID_INPUT', 'Due date must be a valid YYYY-MM-DD date.');
        if (next.status === 'assigned' && !dueDate) fail('QA_INVALID_INPUT', 'Select a due date for every assigned control.');
      }
      for (const { item, patch: next } of plan) {
        const changed = Object.keys(next).filter(key => item[key] !== next[key]);
        if (!changed.length) continue;
        const reason = action.reason || 'QA plan setup update';
        if (item.status === 'assigned' && next.status === 'not_started') {
          reset(item, now, actor.id, reason);
          Object.assign(item, { status: 'not_started', ownerId: null, reviewerId: null, approverId: null, dueDate: null });
        } else if (next.status === 'assigned') {
          assign(item, { ...item, ...next, reason }, actor, now, false);
        } else {
          history(item, `setup: ${reason}`, now, actor.id); item.version += 1;
          if (next.ownerId !== undefined) item.ownerId = next.ownerId;
          if (next.reviewerId !== undefined) item.reviewerId = next.reviewerId;
          if (next.approverId !== undefined) item.approverId = next.approverId;
          if (next.dueDate !== undefined) item.dueDate = next.dueDate;
        }
        if (next.setupNote !== undefined) item.setupNote = next.setupNote;
        item.setupUpdatedAt = now;
        item.setupUpdatedBy = actor.id;
        notify([item.ownerId, item.reviewerId, item.approverId], 'qa_setup_updated', 'QA plan setup updated');
      }
      break;
    }
    case 'request_qa_applicability':
    case 'review_qa_applicability': {
      if (!state.qaApplicability) state.qaApplicability = { status: 'applicable', history: [] };
      const applicability = state.qaApplicability;
      const projectManagerId = member(actor, state.governance.projectManagerId), seniorEcologistId = member(actor, state.governance.seniorEcologistId);
      if (projectManagerId === seniorEcologistId) fail('QA_ROLE_CONFLICT', 'The QA plan N/A reviewer must be independent from the project manager.', 403);
      if (action.type === 'request_qa_applicability') {
        if (!actor.isAdmin && actor.id !== projectManagerId) fail('QA_ROLE_DENIED', 'The project manager or administrator must request the QA plan disposition.', 403);
        if (!['not_applicable', 'applicable'].includes(action.requestedStatus)) fail('QA_INVALID_INPUT', 'Choose applicable or not applicable for the whole QA plan.');
        const reason = text(action.reason, 'QA plan applicability reason', 2000);
        applicability.history.push({ ...clone(applicability), at: now, actorId: actor.id });
        applicability.request = { requestedStatus: action.requestedStatus, reason, requestedBy: actor.id, requestedAt: now };
        applicability.review = { status: 'pending', reviewerId: seniorEcologistId, at: now };
        notify([projectManagerId, seniorEcologistId], 'qa_applicability_requested', 'Whole QA plan disposition requires review');
      } else {
        if (actor.id !== seniorEcologistId) fail('QA_ROLE_DENIED', 'The named Overseeing Senior Ecologist must review the QA plan disposition.', 403);
        if (applicability.review?.status !== 'pending' || !applicability.request) fail('QA_STATE_CONFLICT', 'A current QA plan applicability request is required.', 409);
        if (actor.id === applicability.request.requestedBy) fail('QA_ROLE_CONFLICT', 'The reviewer must be independent from the requester.', 403);
        if (!['accepted', 'declined'].includes(action.decision)) fail('QA_INVALID_INPUT', 'Choose accepted or declined for the QA plan disposition.');
        const findings = text(action.findings, 'QA plan applicability review findings', 2000);
        applicability.history.push({ ...clone(applicability), at: now, actorId: actor.id });
        applicability.review = { status: action.decision, reviewerId: actor.id, reviewedAt: now, findings };
        if (action.decision === 'accepted') applicability.status = applicability.request.requestedStatus;
        notify([applicability.request.requestedBy, projectManagerId, seniorEcologistId], 'qa_applicability_reviewed', 'Whole QA plan disposition reviewed');
      }
      break;
    }
    case 'remove_controls': {
      if (!actor.isAdmin) fail('QA_ROLE_DENIED', 'Only administrators can remove QA controls from the assessed setup.', 403);
      allocator(state, actor); text(action.reason, 'Removal reason');
      if (!Array.isArray(action.taskIds) || !action.taskIds.length || action.taskIds.length > 50) fail('QA_INVALID_INPUT', 'Select between 1 and 50 controls to remove.');
      for (const id of [...new Set(action.taskIds)]) {
        const item = state.tasks[id], itemDef = definitions[id] || item?.definition || item;
        if (!item || item.removedAt) fail('QA_INVALID_INPUT', `Unknown or already removed QA control: ${id}.`);
        if (CONTROLLED.has(id) || itemDef.applicability === 'mandatory' || itemDef.requiresApproval && !item.source_type) fail('QA_CONTROLLED_ACTION', `Mandatory or controlled requirement ${id} cannot be removed; use its authorised decision workflow.`);
        if (item.source_type !== 'added_control' && itemDef.applicability !== 'conditional') fail('QA_CONTROLLED_ACTION', `Catalogue requirement ${id} is not eligible for removal.`);
        item.removedAt = now; item.removedBy = actor.id; item.removalReason = action.reason; item.status = 'removed'; item.version += 1; item.history.push({ kind: 'removed_from_setup', at: now, actorId: actor.id, version: item.version, reason: action.reason });
      }
      break;
    }
    case 'set_governance': {
      if (!actor.isAdmin) fail('QA_ROLE_DENIED', 'Only administrators configure project QA governance.', 403);
      if (action.projectType !== undefined) { if (!['BDAR', 'NON_BAM'].includes(action.projectType) || state.version !== 0) fail('QA_TEMPLATE_UNSUPPORTED', 'Project type may be configured only on an unsaved workspace; later changes need an assessed migration.', 409); state.projectType = action.projectType; }
      const governance = { projectManagerId: member(actor, action.projectManagerId), seniorEcologistId: member(actor, action.seniorEcologistId), assessorId: action.assessorId ? member(actor, action.assessorId) : null, delegatingAuthorityIds: (action.delegatingAuthorityIds || []).map(id => member(actor, id)) };
      if (governance.projectManagerId === governance.seniorEcologistId) fail('QA_ROLE_CONFLICT', 'Project Manager and technical oversight must be independently allocated.', 403);
      if (Object.values(state.governance).some(v => Array.isArray(v) ? v.length : v)) text(action.reason, 'Governance change reason');
      state.governanceHistory = [...(state.governanceHistory || []), { at: now, actorId: actor.id, previous: clone(state.governance), reason: action.reason || 'initial configuration' }]; state.governance = governance; invalidatePlans(state, now, actor.id, action.reason || 'governance changed'); invalidateDownstreamTasks(state, 0, now, actor.id, 'governance changed'); reopen(state, 0, now, actor.id, action.reason || 'governance allocated'); break;
    }
    case 'assign_task': taskExact(); allocator(state, actor); if (CONTROLLED.has(task.id)) fail('QA_CONTROLLED_ACTION', 'Allocate and decide the corresponding gate/plan/release instead.'); assign(task, action, actor, now, def.requiresApproval); if (planPrerequisite(def)) invalidatePlans(state, now, actor.id, 'initiation, methodology or technical planning roles changed'); invalidateDownstreamTasks(state, Number(def.stageId) + 1, now, actor.id, 'upstream task roles changed'); taskChange('task roles changed'); notify([task.ownerId, task.reviewerId, task.approverId], 'qa_assigned', 'QA work allocated'); break;
    case 'assign_gate': gateExact(); allocator(state, actor); reopen(state, GATES.findIndex(g => g.id === gate.id), now, actor.id, 'gate roles changed'); assign(gate, action, actor, now, true); notify([gate.ownerId, gate.reviewerId, gate.approverId], 'qa_gate_assigned', 'QA gate allocated'); break;
    case 'grant_delegation': {
      member(actor, actor.id);
      if (!state.governance.delegatingAuthorityIds.includes(actor.id)) fail('QA_ROLE_DENIED', 'Only a named delegating authority may grant signing scope.', 403);
      const delegateId = member(actor, action.delegateId); if (delegateId === actor.id) fail('QA_ROLE_CONFLICT', 'Delegating authority cannot grant itself signing rights.', 403);
      if (!Array.isArray(action.scopes) || !action.scopes.length || action.scopes.length > 40 || action.scopes.some(s => !(definitions[s] || /^stage:(00|01|02|03|04|05|06|07|08|09|10)$/.test(s) || /^gate:(G0|G1|G2|G3|G4|GF)$/.test(s) || /^plan:[A-Za-z0-9_-]{1,100}$/.test(s) || s === 'certification' || s === 'qa-plan' || (s.startsWith('qa-component:') && state.deliverableQA?.components[s.slice(13)]) || (s.startsWith('qa-output:') && state.deliverableQA?.outputs[s.slice(10)])))) fail('QA_INVALID_INPUT', 'Supply explicit valid task, stage, gate, plan or certification scopes.');
      const effectiveFrom = stamp(action.effectiveFrom), expiresAt = stamp(action.expiresAt); if (Date.parse(expiresAt) <= Date.parse(now) || Date.parse(expiresAt) <= Date.parse(effectiveFrom)) fail('QA_DELEGATION_EXPIRED', 'Delegation expiry must follow its effective date and the current server time.');
      const id = `d${state.version + 1}`; state.delegations[id] = { id, projectId: state.projectId, delegateId, scopes: [...new Set(action.scopes)], effectiveFrom, expiresAt, competenceEvidence: text(action.competenceEvidence, 'Delegated competence evidence'), reason: text(action.reason, 'Delegation rationale'), authorityId: actor.id, grantedAt: now, acceptedAt: null, revokedAt: null }; notify([delegateId], 'qa_delegation_acceptance', 'Personally accept QA delegation'); break;
    }
    case 'accept_delegation': {
      const d = state.delegations[action.delegationId]; if (!d) fail('QA_INVALID_INPUT', 'Unknown delegation.'); named(actor, d.delegateId); if (d.acceptedAt || d.revokedAt || Date.parse(d.expiresAt) <= Date.parse(now)) fail('QA_DELEGATION_EXPIRED', 'This delegation is not available for acceptance.', 409); d.acceptedAt = now; d.acceptanceDeclaration = text(action.declaration, 'Personal delegation acceptance'); break;
    }
    case 'revoke_delegation': { const d = state.delegations[action.delegationId]; if (!d) fail('QA_INVALID_INPUT', 'Unknown delegation.'); if (actor.id !== d.authorityId && !state.governance.delegatingAuthorityIds.includes(actor.id)) fail('QA_ROLE_DENIED', 'Only a named delegating authority can revoke.', 403); d.revokedAt = now; d.revokedBy = actor.id; d.revokeReason = text(action.reason, 'Revocation reason'); notify([d.delegateId], 'qa_delegation_revoked', 'QA delegation revoked'); break; }
    case 'start_task': {
      taskExact(); named(actor, task.ownerId); if (task.status !== 'assigned') fail('QA_STATE_CONFLICT', 'Only assigned work may be started.', 409);
      if (def.stageId === '01' && (!currentGateApproval(state, 'G0', now, actor) || gateBlockers(state, 'G0', now, null, actor).length)) fail('QA_GATE_BLOCKED', 'Current G0 acceptance is required before Stage 01 work starts.', 409);
      if (def.stageId === '03') { if (!plan) fail('QA_GATE_BLOCKED', 'Stage 03 work needs its field-event plan and release.', 409); const release = state.gates.G1.releases.find(r => r.planId === plan.id && r.planVersion === plan.version && r.gateVersion === state.gates.G1.version); if (!currentGateApproval(state, 'G1', now, actor) || gateBlockers(state, 'G1', now, plan.id, actor).length || !release || planReadiness(state, plan, now, actor).length) fail('QA_GATE_BLOCKED', 'The exact current field-event plan requires current G1 release and personnel readiness.', 409); task.fieldPlanId = plan.id; task.fieldPlanVersion = plan.version; }
      task.status = 'in_progress'; break;
    }
    case 'add_evidence': {
      taskExact(); named(actor, task.ownerId); if (CONTROLLED.has(task.id)) fail('QA_CONTROLLED_ACTION', 'Use the controlled gate/plan action for this task.');
      if (task.evidence.length >= 300) fail('QA_LIMIT', 'This task reached its controlled evidence limit.');
      const e = safeEvidence(action.evidence, `${task.id}:e${task.evidence.length + 1}`, actor.id, now, def.sectionId === '00.04'); if (e.supersedesId && !currentEvidence(task).some(old => old.id === e.supersedesId)) fail('QA_INVALID_INPUT', 'Corrections must reference an existing current original evidence record.');
      reset(task, now, actor.id, 'material evidence added'); task.evidence.push(e); if (planPrerequisite(def)) invalidatePlans(state, now, actor.id, 'initiation, methodology or technical planning evidence changed'); invalidateDownstreamTasks(state, Number(def.stageId) + 1, now, actor.id, 'upstream evidence changed'); taskChange('material task evidence changed'); notify([task.reviewerId, task.approverId], 'qa_material_change', 'QA evidence changed; acceptance reopened'); break;
    }
    case 'submit_task': {
      taskExact(); if (CONTROLLED.has(task.id)) fail('QA_CONTROLLED_ACTION', 'Use the corresponding controlled gate, plan or release action.');
      if (def.stageId === '01' && (!currentGateApproval(state, 'G0', now, actor) || gateBlockers(state, 'G0', now, null, actor).length)) fail('QA_GATE_BLOCKED', 'G0 must be approved before Stage 01 submission.', 409);
      if (def.stageId === '03') { if (!plan) fail('QA_GATE_BLOCKED', 'Stage 03 work needs its field-event plan and release.', 409); const release = state.gates.G1.releases.find(r => r.planId === plan.id && r.planVersion === plan.version && r.gateVersion === state.gates.G1.version); if (!currentGateApproval(state, 'G1', now, actor) || gateBlockers(state, 'G1', now, plan.id, actor).length || !release || planReadiness(state, plan, now, actor).length) fail('QA_GATE_BLOCKED', 'The exact current field-event plan requires current G1 release and personnel readiness.', 409); task.fieldPlanId = plan.id; task.fieldPlanVersion = plan.version; }
      submit(task, action, actor, now); taskChange('task submitted'); notify([task.reviewerId], 'qa_review_requested', 'QA evidence submitted for review'); break;
    }
    case 'review_task': taskExact(); if (CONTROLLED.has(task.id)) fail('QA_CONTROLLED_ACTION', 'Use the corresponding controlled action.'); review(task, action, actor, now, def.requiresApproval || !!task.approverId); taskChange('task review decision'); notify([task.status === 'awaiting_approval' ? task.approverId : task.ownerId], 'qa_review_decided', 'QA review decision recorded'); break;
    case 'approve_task': taskExact(); if (CONTROLLED.has(task.id)) fail('QA_CONTROLLED_ACTION', 'Use the corresponding controlled action.'); approve(state, task, action, actor, now, taskScopes()); if (Object.values(state.issues).some(i => i.severity === 'critical' && !i.verifiedAt)) fail('QA_CRITICAL_ISSUE', 'Verify closure of critical issues before technical approval.', 409); taskChange('task accepted'); break;
    case 'close_task': taskExact(); named(actor, task.ownerId); if (task.status !== 'approved' || task.approval?.version !== task.version || openComments(task)) fail('QA_REVIEW_REQUIRED', 'Only the current approved record can close.', 409); task.status = 'closed'; task.closedAt = now; break;
    case 'propose_na': taskExact(); named(actor, task.ownerId); if (!naAllowed(state, def)) fail('QA_NA_FORBIDDEN', 'A universal or controlled gate requirement cannot be skipped.'); if (!task.approverId) fail('QA_DELEGATION_REQUIRED', 'Allocate an independent N/A approver before proposing N/A.'); independent(task, true); reset(task, now, actor.id, 'N/A proposed'); task.na = { reason: text(action.reason, 'N/A rationale'), proposedBy: actor.id, proposedAt: now, version: task.version, approvedAt: null }; task.status = 'na_proposed'; taskChange('N/A disposition proposed'); notify([task.approverId], 'qa_na_requested', 'QA N/A decision required'); break;
    case 'approve_na': taskExact(); named(actor, task.approverId); independent(task, true); if (!naAllowed(state, def) || task.status !== 'na_proposed' || task.na?.version !== task.version) fail('QA_NA_FORBIDDEN', 'A current eligible reasoned N/A proposal is required.'); if (openComments(task)) fail('QA_COMMENTS_OPEN', 'Blocking comments prevent N/A approval.', 409); task.na.approvedBy = actor.id; task.na.approvedAt = now; task.na.declaration = text(action.declaration, 'Personal N/A decision'); task.na.delegation = clone(delegation(state, actor, taskScopes(), now)); task.status = 'na_approved'; task.approvedAt = now; task.snapshots.push(clone(task.na)); taskChange('N/A accepted'); break;
    case 'add_comment': case 'resolve_comment': case 'verify_comment': {
      const target = task || plan || gate; if (!target) fail('QA_INVALID_INPUT', 'A task, plan or gate comment target is required.'); if (task) taskExact(); else if (plan) planExact(); else gateExact(); const comment = target.comments.find(c => c.id === action.commentId);
      const changedComments = () => { if (task) taskChange('blocking comment opened'); else if (plan) reopen(state, 1, now, actor.id, 'blocking plan comment opened'); else reopen(state, GATES.findIndex(g => g.id === gate.id) + 1, now, actor.id, 'blocking gate comment opened'); };
      if (action.type === 'add_comment') { named(actor, target.reviewerId); if (target.comments.length >= 300) fail('QA_LIMIT', 'Task comment limit reached.'); target.comments.push({ id: `${target.id}:c${target.comments.length + 1}`, text: text(action.text, 'Review comment'), blocking: action.blocking !== false, actorId: actor.id, at: now, version: target.version, resolvedAt: null, verifiedAt: null }); if (action.blocking !== false) { reset(target, now, actor.id, 'blocking comment'); target.status = 'amendments_required'; changedComments(); } }
      else { if (!comment) fail('QA_INVALID_INPUT', 'Unknown review comment.'); if (action.type === 'resolve_comment') { named(actor, target.ownerId); if (comment.verifiedAt) fail('QA_STATE_CONFLICT', 'A verified historical comment is immutable.', 409); comment.resolution = text(action.resolution, 'Amendment resolution'); comment.resolvedBy = actor.id; comment.resolvedAt = now; } else { named(actor, target.reviewerId); independent(target, false); if (!comment.resolvedAt || comment.verifiedAt) fail('QA_STATE_CONFLICT', 'An unverified resolved comment is required.', 409); comment.verification = text(action.findings, 'Independent closure findings'); comment.verifiedBy = actor.id; comment.verifiedAt = now; } } break;
    }
    case 'create_plan': {
      allocator(state, actor); if (!/^[A-Za-z0-9_-]{1,100}$/.test(action.planId || '') || plan || Object.keys(state.plans).length >= 100) fail('QA_INVALID_INPUT', 'Choose a unique controlled plan ID (letters, numbers, underscore or hyphen).');
      const p = { ...baseItem(action.planId), title: text(action.title, 'Plan title', 300), requirements: [] }; assign(p, action, actor, now, true);
      if (!Array.isArray(action.evidence) || !action.evidence.length || action.evidence.length > 30) fail('QA_EVIDENCE_MISSING', 'A controlled plan needs 1–30 evidence records.'); p.evidence = action.evidence.map((e, i) => safeEvidence(e, `${p.id}:e${i + 1}`, actor.id, now)); state.plans[p.id] = p; reopen(state, 1, now, actor.id, 'field event plan created'); notify([p.ownerId, p.reviewerId, p.approverId], 'qa_plan_assigned', 'Controlled plan allocated'); break;
    }
    case 'revise_plan': planExact(); named(actor, plan.ownerId); text(action.reason, 'Material plan revision reason'); if (!Array.isArray(action.evidence) || !action.evidence.length || action.evidence.length > 30) fail('QA_EVIDENCE_MISSING', 'Provide controlled revised plan evidence.'); { const additions = action.evidence.map((e, i) => safeEvidence(e, `${plan.id}:e${plan.evidence.length + i + 1}`, actor.id, now)); for (const e of additions) if (e.supersedesId && !currentEvidence(plan).some(old => old.id === e.supersedesId)) fail('QA_INVALID_INPUT', 'Revised evidence must reference an existing current original.'); reset(plan, now, actor.id, action.reason); plan.evidence.push(...additions); invalidateDownstreamTasks(state, 3, now, actor.id, action.reason); for (const d of taskDefinitions.filter(d => d.stageId === '02' && ['02.6', '02.7', '02.8'].includes(d.sectionId) && !CONTROLLED.has(d.id))) if (accepted(state.tasks[d.id])) reset(state.tasks[d.id], now, actor.id, action.reason); plan.requirements.forEach(r => { r.readiness = null; }); reset(state.tasks['02.5.10'], now, actor.id, action.reason); reopen(state, 1, now, actor.id, action.reason); notify(plan.requirements.map(r => r.userId), 'qa_plan_reissued', 'Material plan revision requires fresh acknowledgement'); } break;
    case 'submit_plan': planExact(); if (!accepted(state.gates.G0)) fail('QA_GATE_BLOCKED', 'G0 is required before technical plan submission.', 409); submit(plan, action, actor, now); notify([plan.reviewerId], 'qa_plan_review', 'Controlled plan submitted'); break;
    case 'review_plan': planExact(); review(plan, action, actor, now, true); notify([plan.status === 'awaiting_approval' ? plan.approverId : plan.ownerId], 'qa_plan_review_decided', 'Plan review decision recorded'); break;
    case 'approve_plan': {
      planExact(); if (!accepted(state.gates.G0)) fail('QA_GATE_BLOCKED', 'Current G0 acceptance is required.', 409);
      const missing = taskDefinitions.filter(d => d.stageId === '01' || (d.stageId === '02' && ['02.1', '02.2', '02.3', '02.4', '02.5'].includes(d.sectionId) && d.id !== '02.5.10')).filter(d => !accepted(state.tasks[d.id]));
      if (missing.length) fail('QA_PLAN_BLOCKED', 'Initiation, methodology and technical planning controls must be accepted before plan approval.', 409, { taskIds: missing.map(d => d.id) });
      approve(state, plan, action, actor, now, [`plan:${plan.id}`, 'stage:02']); mirror(state, '02.5.10', plan, now); reopen(state, 1, now, actor.id, 'current plan technically accepted'); notify(plan.requirements.map(r => r.userId), 'qa_plan_acknowledgement', 'Approved plan ready for personal acknowledgement'); break;
    }
    case 'set_plan_requirements': {
      planExact(); allocator(state, actor); if (!Array.isArray(action.requirements) || !action.requirements.length || action.requirements.length > 200) fail('QA_INVALID_INPUT', 'Allocate 1–200 person/activity requirements.'); text(action.reason, 'Readiness allocation reason');
      const requirements = action.requirements.map(r => ({ userId: member(actor, r.userId), activityId: text(r.activityId, 'Activity ID', 100), readiness: null })); if (new Set(requirements.map(r => `${r.userId}/${r.activityId}`)).size !== requirements.length) fail('QA_INVALID_INPUT', 'Person/activity requirements must be unique.');
      plan.requirementsHistory = [...(plan.requirementsHistory || []), { at: now, actorId: actor.id, requirements: clone(plan.requirements) }]; plan.requirements = requirements; plan.requirementsVersion = (plan.requirementsVersion || 1) + 1; invalidateDownstreamTasks(state, 3, now, actor.id, 'field personnel/activity changed'); reopen(state, 1, now, actor.id, 'field personnel/activity changed'); notify(requirements.map(r => r.userId), 'qa_readiness_required', 'Field event readiness allocated'); break;
    }
    case 'verify_readiness': {
      planExact(); if (actor.id !== state.governance.seniorEcologistId && actor.id !== plan.reviewerId) fail('QA_ROLE_DENIED', 'Named technical oversight/reviewer verification is required.', 403); member(actor, actor.id); member(actor, action.userId); if (actor.id === action.userId) fail('QA_ROLE_CONFLICT', 'You cannot verify your own competence/readiness.', 403);
      const r = plan.requirements.find(r => r.userId === action.userId && r.activityId === action.activityId); if (!r) fail('QA_INVALID_INPUT', 'The person/activity is not allocated to this field event.');
      const competenceExpiresAt = stamp(action.competenceExpiresAt); if (Date.parse(competenceExpiresAt) <= Date.parse(now) || !['whs', 'access', 'equipment', 'emergency'].every(k => action[k] === true)) fail('QA_READINESS_REQUIRED', 'Current competence and all WHS/access/equipment/emergency checks are required.');
      r.readinessHistory = [...(r.readinessHistory || []), ...(r.readiness ? [clone(r.readiness)] : [])]; r.readiness = { planVersion: plan.version, competenceExpiresAt, competenceEvidence: text(action.competenceEvidence, 'Verified competency evidence'), declaration: text(action.declaration, 'Readiness verification'), whs: true, access: true, equipment: true, emergency: true, actorId: actor.id, at: now }; reopen(state, 1, now, actor.id, 'readiness verification changed'); break;
    }
    case 'acknowledge_plan': {
      planExact(); named(actor, actor.id); if (!accepted(plan) || plan.approval?.version !== plan.version) fail('QA_PLAN_NOT_APPROVED', 'Acknowledge only the current technically approved plan.', 409);
      if (!plan.requirements.some(r => r.userId === actor.id && r.activityId === action.activityId)) fail('QA_ROLE_DENIED', 'You may acknowledge only your own assigned activity.', 403);
      if (state.acknowledgements.some(a => a.planId === plan.id && a.planVersion === plan.version && a.userId === actor.id && a.activityId === action.activityId && a.requirementsVersion === (plan.requirementsVersion || 1))) fail('QA_DUPLICATE', 'This exact personal plan/activity acknowledgement is already recorded.', 409);
      state.acknowledgements.push({ id: `ack${state.version + 1}`, userId: actor.id, planId: plan.id, planVersion: plan.version, activityId: action.activityId, requirementsVersion: plan.requirementsVersion || 1, declaration: text(action.declaration, 'Personal methodology acknowledgement'), issuedAt: plan.approvedAt, acknowledgedAt: now }); break;
    }
    case 'submit_gate': gateExact(); mustGateReady(state, gate.id, now, action.planId, actor); if (!Array.isArray(action.evidence) || !action.evidence.length || action.evidence.length > 30) fail('QA_EVIDENCE_MISSING', 'A gate needs a controlled evidence reconciliation package.'); gate.evidence.push(...action.evidence.map((e, i) => safeEvidence(e, `${gate.id}:v${gate.version}:e${gate.evidence.length + i + 1}`, actor.id, now))); submit(gate, { ...action, evidenceIds: gate.evidence.map(e => e.id) }, actor, now); gate.submission.planId = action.planId || null; gate.submission.planVersion = action.planId ? plan.version : null; gate.submission.taskVersions = Object.fromEntries(taskDefinitions.filter(d => gateDefs[gate.id].stages.includes(d.stageId) && !CONTROLLED.has(d.id)).map(d => [d.id, state.tasks[d.id].version])); notify([gate.reviewerId], 'qa_gate_review', 'QA gate submitted for independent review'); break;
    case 'review_gate': gateExact(); mustGateReady(state, gate.id, now, gate.submission?.planId, actor); review(gate, action, actor, now, true); notify([gate.status === 'awaiting_approval' ? gate.approverId : gate.ownerId], 'qa_gate_review_decided', 'QA gate review recorded'); break;
    case 'approve_gate': {
      gateExact(); mustGateReady(state, gate.id, now, gate.submission?.planId, actor); approve(state, gate, action, actor, now, [`gate:${gate.id}`]);
      if (gate.id === 'G1') gate.releases.push({ planId: gate.submission.planId, planVersion: gate.submission.planVersion, gateVersion: gate.version, at: now, approval: clone(gate.approval), readiness: clone(state.plans[gate.submission.planId].requirements), acknowledgements: clone(state.acknowledgements.filter(a => a.planId === gate.submission.planId && a.planVersion === gate.submission.planVersion)) });
      if (gateDefs[gate.id].taskId) mirror(state, gateDefs[gate.id].taskId, gate, now);
      if (gate.id === 'GF') state.release.status = 'approved_for_issue'; notify([state.governance.projectManagerId, state.governance.seniorEcologistId, gate.ownerId], 'qa_gate_approved', `${gate.id} approval recorded`); break;
    }
    case 'raise_issue': {
      member(actor, actor.id); const id = action.issueId || `issue${state.version + 1}`; if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || state.issues[id] || !['minor', 'major', 'critical'].includes(action.severity) || !/^\d{2}$/.test(action.stageId) || !catalogue.stages.some(s => s.id === action.stageId)) fail('QA_INVALID_INPUT', 'Use a unique issue ID, valid stage and minor/major/critical severity.');
      state.issues[id] = { id, title: text(action.title, 'Issue title', 300), severity: action.severity, stageId: action.stageId, raisedBy: actor.id, raisedAt: now, resolution: null, resolvedAt: null, verifiedAt: null, history: [] }; if (action.severity !== 'minor') reopen(state, action.severity === 'critical' ? 0 : stageGate(action.stageId), now, actor.id, 'blocking issue raised'); notify([state.governance.projectManagerId, state.governance.seniorEcologistId], 'qa_issue_raised', 'QA issue requires action'); break;
    }
    case 'resolve_issue': case 'verify_issue': case 'reopen_issue': {
      const i = state.issues[action.issueId]; if (!i) fail('QA_INVALID_INPUT', 'Unknown issue.'); member(actor, actor.id); i.history.push({ at: now, actorId: actor.id, action: action.type, previous: { resolution: i.resolution, resolvedAt: i.resolvedAt, verifiedAt: i.verifiedAt } });
      if (action.type === 'resolve_issue') { if (i.verifiedAt) fail('QA_STATE_CONFLICT', 'Reopen a verified issue before changing its resolution.', 409); if (![i.raisedBy, state.governance.projectManagerId].includes(actor.id)) fail('QA_ROLE_DENIED', 'Issue reporter or Project Manager must resolve.', 403); i.resolution = text(action.resolution, 'Issue corrective action'); i.resolvedBy = actor.id; i.resolvedAt = now; }
      else if (action.type === 'verify_issue') { if (actor.id !== state.governance.seniorEcologistId || actor.id === i.resolvedBy || !i.resolvedAt || i.verifiedAt) fail('QA_ROLE_CONFLICT', 'Independent named senior verification of a resolved issue is required.', 403); i.verification = text(action.findings, 'Independent issue verification'); i.verifiedBy = actor.id; i.verifiedAt = now; }
      else { if (![i.raisedBy, state.governance.projectManagerId, state.governance.seniorEcologistId].includes(actor.id)) fail('QA_ROLE_DENIED', 'Issue owner/manager/technical oversight may reopen.', 403); text(action.reason, 'Issue reopen reason'); i.resolvedAt = null; i.verifiedAt = null; i.reopenedAt = now; if (i.severity !== 'minor') reopen(state, i.severity === 'critical' ? 0 : stageGate(i.stageId), now, actor.id, action.reason); } break;
    }
    case 'certify_release': {
      if (!accepted(state.gates.G4)) fail('QA_GATE_BLOCKED', 'G4 must be accepted before certification.', 409); if (state.release.certification) fail('QA_DUPLICATE', 'Current certification is already retained.', 409);
      const scopes = action.decision === 'na' ? ['gate:GF'] : ['certification'];
      if (action.decision === 'na') { if (state.projectType !== 'NON_BAM') fail('QA_NA_FORBIDDEN', 'BDAR certification cannot be N/A.'); named(actor, state.gates.GF.approverId); independent(state.gates.GF, true); text(action.reason, 'Non-BAM certification N/A rationale'); }
      else { named(actor, state.governance.assessorId); if ([state.gates.GF.ownerId, state.gates.GF.reviewerId].includes(actor.id)) fail('QA_ROLE_CONFLICT', 'The certifier must be independent of the final preparer and reviewer.', 403); for (const id of ['10.07', '10.08']) if (!accepted(state.tasks[id]) || state.tasks[id].status === 'na_approved') fail('QA_CERTIFICATION_REQUIRED', 'Current assessor accreditation and independent assessor review must be accepted.', 409); }
      const evidence = safeEvidence(action.evidence, `cert${state.version + 1}`, actor.id, now); state.release.certification = { actorId: actor.id, at: now, decision: action.decision === 'na' ? 'na' : 'certified', reason: action.reason || null, evidence, declaration: text(action.declaration, 'Personal certification decision'), delegation: clone(delegation(state, actor, scopes, now)), finalTaskVersions: Object.fromEntries(taskDefinitions.filter(d => d.stageId === '10').map(d => [d.id, state.tasks[d.id].version])) }; state.release.status = action.decision === 'na' ? 'draft' : 'certified'; break;
    }
    case 'submit_release': case 'archive_release': {
      manager(state, actor); if (!accepted(state.gates.GF) || gateBlockers(state, 'GF', now, null, actor).length) fail('QA_GATE_BLOCKED', 'Current final release is required before submission/archive.', 409);
      if (action.type === 'submit_release' && state.release.submissions.length && state.release.status === 'submitted') fail('QA_DUPLICATE', 'The current release is already submitted.', 409);
      if (action.type === 'archive_release' && state.release.status !== 'submitted') fail('QA_SUBMISSION_REQUIRED', 'Record the real final submission receipt before archiving.', 409);
      const record = { at: now, actorId: actor.id, finalGateVersion: state.gates.GF.version, evidence: safeEvidence(action.evidence, `release${state.version + 1}`, actor.id, now), declaration: text(action.declaration, 'Submission/archive declaration') };
      if (action.type === 'submit_release') { state.release.submissions.push(record); state.release.status = 'submitted'; mirror(state, '10.11', { ...state.gates.GF, id: 'submit_release', status: 'closed', submission: record }, now); } else { state.release.archives.push(record); state.release.status = 'archived'; mirror(state, '10.12', { ...state.gates.GF, id: 'archive_release', status: 'closed', submission: record }, now); } break;
    }
    default: fail('QA_UNSUPPORTED_ACTION', 'Unsupported QA action.');
  }
  if (action.type === 'set_governance') invalidateDeliverableQA(state, now, actor.id, action.reason || 'governance changed', deliverableHelpers);
  state.version = original.version + 1;
  if (JSON.stringify(state).length > 8000000) fail('QA_LIMIT', 'The workspace reached its retained-record size limit; an assessed archival migration is required.');
  const audit = { projectId: state.projectId, actorId: actor.id, action: action.type, entityId: action.componentId || action.outputId || (DELIVERABLE_QA_ACTIONS.includes(action.type) ? 'deliverableQA' : null) || action.taskId || action.gateId || action.planId || action.issueId || action.delegationId || state.projectId, version: state.version, at: now, before: clone(original), after: clone(state) };
  return { actions: [{ type: action.type, entityId: audit.entityId, version: state.version }], newState: state, audit, notifications: notifications.slice(0, 200) };
}

export { deliverableQALibrary, deliverableSourceMatches } from './deliverables.mjs';
