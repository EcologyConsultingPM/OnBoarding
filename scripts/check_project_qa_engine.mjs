import assert from 'node:assert/strict';
import { createQAWorkspace, applyQAAction, summariseQA, taskDefinitions, GATES, gateBlockers } from '../lib/qa/engine.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const [OWNER, REVIEWER, APPROVER, AUTHORITY, FIELD, OTHER] = [1, 2, 3, 4, 5, 6].map(id), PROJECT = id(100);
const now = '2026-12-10T01:00:00.000Z', expires = '2027-12-10T01:00:00.000Z';
const team = [OWNER, REVIEWER, APPROVER, AUTHORITY, FIELD, OTHER];
const actor = (user, admin = false) => ({ id: user, isAdmin: admin, projectMemberIds: team, activeUserIds: team });
const evidence = (version = '1') => ({ url: `https://example.org/controlled/${version}`, title: 'Controlled test record', documentVersion: version, type: 'verification' });
const declaration = 'I personally checked the controlled evidence and acceptance criteria.';
const work = (state, action, user = OWNER, admin = false, time = now) => applyQAAction(state, action, actor(user, admin), time);
const change = (state, action, user = OWNER, admin = false, time = now) => work(state, action, user, admin, time).newState;
const deny = (fn, code) => assert.throws(fn, error => error.code === code, `Expected ${code}`);
const taskAction = (state, taskId, type, extra = {}) => ({ type, taskId, taskVersion: state.tasks[taskId].version, ...extra });
const gateAction = (state, gateId, type, extra = {}) => ({ type, gateId, gateVersion: state.gates[gateId].version, ...extra });
const planAction = (state, planId, type, extra = {}) => ({ type, planId, planVersion: state.plans[planId].version, ...extra });
function setup(type = 'BDAR') {
  let state = createQAWorkspace(PROJECT, type);
  state = change(state, { type: 'set_governance', projectManagerId: OWNER, seniorEcologistId: REVIEWER, assessorId: APPROVER, delegatingAuthorityIds: [AUTHORITY] }, AUTHORITY, true);
  for (const g of GATES) state.gates[g.id] = { ...state.gates[g.id], ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, status: 'assigned' };
  state = change(state, { type: 'grant_delegation', delegateId: APPROVER, scopes: ['stage:00', 'stage:01', 'stage:02', 'stage:05', 'stage:06', 'stage:07', 'stage:08', 'stage:09', 'stage:10', 'gate:G0', 'gate:G1', 'gate:G2', 'gate:G3', 'gate:G4', 'gate:GF', 'certification', 'plan:survey'], effectiveFrom: now, expiresAt: expires, competenceEvidence: 'Verified technical competence record', reason: 'Synthetic unit-test authority grant' }, AUTHORITY);
  return change(state, { type: 'accept_delegation', delegationId: Object.keys(state.delegations).at(-1), declaration }, APPROVER);
}
function acceptedFixture(state, stages) {
  // Explicitly synthetic accepted fixtures isolate gate predicates; no real sign-offs.
  for (const def of taskDefinitions.filter(d => stages.includes(d.stageId))) {
    const t = state.tasks[def.id]; t.status = 'closed'; t.ownerId = OWNER; t.reviewerId = REVIEWER; t.approverId = def.requiresApproval ? APPROVER : null; t.review = { version: t.version, decision: 'accepted', actorId: REVIEWER }; if (t.approverId) t.approval = { version: t.version, actorId: APPROVER };
  }
  return state;
}
function acceptedGateFixture(state, gates) { for (const g of gates) { state.gates[g].status = 'approved'; state.gates[g].approval = { version: state.gates[g].version, actorId: APPROVER, delegation: structuredClone(Object.values(state.delegations).find(d => d.delegateId === APPROVER)) }; } return state; }

assert.equal(taskDefinitions.length, 251); assert.equal(new Set(taskDefinitions.map(t => t.id)).size, 251); assert.equal(GATES.length, 6);
let state = setup();
const original = structuredClone(state);
deny(() => work(state, { type: 'set_governance', projectManagerId: OWNER, seniorEcologistId: REVIEWER }, OWNER), 'QA_ROLE_DENIED');
deny(() => applyQAAction(state, { type: 'raise_issue' }, { ...actor(OWNER), activeUserIds: [] }, now), 'QA_INACTIVE_ACTOR');
deny(() => applyQAAction(state, { type: 'raise_issue' }, { ...actor(OTHER), projectMemberIds: [OWNER] }, now), 'QA_NOT_ACTIVE_TEAM');
deny(() => work(state, taskAction(state, '00.01.03', 'assign_task', { ownerId: OWNER, reviewerId: OWNER }), OWNER), 'QA_ROLE_CONFLICT');
deny(() => work(state, taskAction(state, '06.14', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER, approverId: OWNER }), AUTHORITY, true), 'QA_ROLE_CONFLICT');
deny(() => work(state, taskAction(state, '00.01.03', 'assign_task', { ownerId: id(999), reviewerId: REVIEWER }), AUTHORITY, true), 'QA_NOT_ACTIVE_TEAM');
state = change(state, taskAction(state, '00.01.03', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER }));
assert.equal(state.tasks['00.01.03'].approverId, null, 'Ordinary controls do not force three people.');
let manual = setup();
const manualResult = work(manual, { type: 'add_control', title: 'Manual field photo register', description: 'Confirm the field photo register is complete and linked to the current survey package.', acceptanceCriteria: 'Every field photo batch is indexed to the current survey package.', requiredEvidence: 'Controlled field photo register', stageId: '03', applicability: 'conditional', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, requiresApproval: true, dueDate: '2026-12-20', reason: 'Project-specific field evidence requirement' }, AUTHORITY, true);
manual = manualResult.newState;
assert.ok(manual.tasks.MC001, 'Manual control receives a stable generated ID.');
assert.equal(manual.tasks.MC001.source_type, 'added_control');
assert.equal(manual.tasks.MC001.dueDate, '2026-12-20');
assert.equal(manual.tasks.MC001.approverId, APPROVER);
assert.equal(manualResult.notifications.length, 3, 'All allocated manual-control roles receive notifications.');
const manualBeforeRemoval = manual.tasks.MC001.version;
manual = change(manual, { type: 'remove_controls', taskIds: ['MC001'], reason: 'The field package already contains an equivalent controlled register.' }, AUTHORITY, true);
assert.equal(manual.tasks.MC001.status, 'removed');
assert.ok(manual.tasks.MC001.removedAt && manual.tasks.MC001.version > manualBeforeRemoval);
assert.equal(manual.tasks.MC001.removalReason, 'The field package already contains an equivalent controlled register.');
deny(() => work(setup(), { type: 'remove_controls', taskIds: ['00.01.03'], reason: 'Attempt to remove mandatory control' }, AUTHORITY, true), 'QA_CONTROLLED_ACTION');
let starts = setup();
starts = change(starts, taskAction(starts, '01.01', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER }));
deny(() => work(starts, taskAction(starts, '01.01', 'start_task')), 'QA_GATE_BLOCKED');
const staleG0 = structuredClone(starts); staleG0.gates.G0.status = 'approved'; staleG0.gates.G0.approval = { version: staleG0.gates.G0.version - 1, actorId: APPROVER };
deny(() => work(staleG0, taskAction(staleG0, '01.01', 'start_task')), 'QA_GATE_BLOCKED');
starts = acceptedFixture(acceptedGateFixture(starts, ['G0']), ['00']);
starts = change(starts, taskAction(starts, '01.01', 'start_task'));
assert.equal(starts.tasks['01.01'].status, 'in_progress', 'Stage 01 can start after current G0 acceptance.');
let provisional = setup();
provisional = change(provisional, taskAction(provisional, '02.1.01', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER }));
provisional = change(provisional, taskAction(provisional, '02.1.01', 'start_task'));
assert.equal(provisional.tasks['02.1.01'].status, 'in_progress', 'Provisional planning in Stage 02 remains permitted before G0.');
deny(() => work(state, taskAction(state, '00.01.03', 'submit_task', { declaration, acceptanceConfirmed: true, evidenceIds: [] })), 'QA_EVIDENCE_MISSING');
const oldVersion = state.tasks['00.01.03'].version;
state = change(state, taskAction(state, '00.01.03', 'add_evidence', { evidence: evidence() }));
deny(() => work(state, { type: 'submit_task', taskId: '00.01.03', taskVersion: oldVersion, declaration, acceptanceConfirmed: true, evidenceIds: [] }), 'QA_STALE_VERSION');
state = change(state, taskAction(state, '00.01.03', 'submit_task', { declaration, acceptanceConfirmed: true, evidenceIds: state.tasks['00.01.03'].evidence.map(e => e.id) }));
deny(() => work(state, taskAction(state, '00.01.03', 'review_task', { decision: 'accepted', findings: declaration }), OWNER, true), 'QA_ROLE_DENIED');
state = change(state, taskAction(state, '00.01.03', 'review_task', { decision: 'amendments_required', findings: 'Correct the supporting register', comments: [{ text: 'Verify numbering', blocking: true }] }), REVIEWER);
const commentId = state.tasks['00.01.03'].comments[0].id, originalEvidenceId = state.tasks['00.01.03'].evidence[0].id;
state = change(state, taskAction(state, '00.01.03', 'resolve_comment', { commentId, resolution: 'Corrected original register with retained provenance' }));
deny(() => work(state, taskAction(state, '00.01.03', 'verify_comment', { commentId, findings: declaration }), OWNER, true), 'QA_ROLE_DENIED');
state = change(state, taskAction(state, '00.01.03', 'verify_comment', { commentId, findings: declaration }), REVIEWER);
state = change(state, taskAction(state, '00.01.03', 'add_evidence', { evidence: { ...evidence('2'), supersedesId: originalEvidenceId, reason: 'Corrected numbering' } }));
state = change(state, taskAction(state, '00.01.03', 'submit_task', { declaration, acceptanceConfirmed: true, evidenceIds: [state.tasks['00.01.03'].evidence[1].id] }));
assert.equal(state.tasks['00.01.03'].status, 'resubmitted');
state = change(state, taskAction(state, '00.01.03', 'review_task', { decision: 'accepted', findings: declaration }), REVIEWER);
assert.equal(state.tasks['00.01.03'].status, 'closed'); assert.equal(state.tasks['00.01.03'].evidence.length, 2); assert.equal(state.tasks['00.01.03'].comments.length, 1); assert.ok(state.tasks['00.01.03'].history.some(h => h.kind === 'review:amendments_required'));
assert.deepEqual(original, setup(), 'The original engine input is immutable.');

let critical = setup();
critical = change(critical, taskAction(critical, '06.14', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER }));
critical = change(critical, taskAction(critical, '06.14', 'add_evidence', { evidence: evidence() }));
critical = change(critical, taskAction(critical, '06.14', 'submit_task', { evidenceIds: critical.tasks['06.14'].evidence.map(e => e.id), acceptanceConfirmed: true, declaration }));
critical = change(critical, taskAction(critical, '06.14', 'review_task', { decision: 'accepted', findings: declaration }), REVIEWER);
deny(() => work(critical, taskAction(critical, '06.14', 'approve_task', { declaration }), OWNER, true), 'QA_ROLE_DENIED');
deny(() => work(critical, taskAction(critical, '06.14', 'approve_task', { declaration }), APPROVER, false, '2028-01-01T00:00:00Z'), 'QA_DELEGATION_REQUIRED');
const dId = Object.keys(critical.delegations)[0];
let revoked = change(critical, { type: 'revoke_delegation', delegationId: dId, reason: 'Authority withdrawn' }, AUTHORITY);
deny(() => work(revoked, taskAction(revoked, '06.14', 'approve_task', { declaration }), APPROVER), 'QA_DELEGATION_REQUIRED');
let notAccepted = structuredClone(critical); notAccepted.delegations[dId].acceptedAt = null;
deny(() => work(notAccepted, taskAction(notAccepted, '06.14', 'approve_task', { declaration }), APPROVER), 'QA_DELEGATION_REQUIRED');
critical = change(critical, taskAction(critical, '06.14', 'approve_task', { declaration }), APPROVER);
assert.equal(critical.tasks['06.14'].approval.evidence[0].documentVersion, '1');
critical = change(critical, taskAction(critical, '06.14', 'add_evidence', { evidence: evidence('2') }));
assert.equal(critical.tasks['06.14'].approvedAt, null); assert.ok(critical.tasks['06.14'].snapshots.length); assert.equal(critical.gates.G2.status, 'in_progress');

let na = setup('NON_BAM');
na = change(na, taskAction(na, '00.01.01', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER }));
deny(() => work(na, taskAction(na, '00.01.01', 'propose_na', { reason: ' ' })), 'QA_INVALID_INPUT');
na = change(na, taskAction(na, '00.01.01', 'propose_na', { reason: 'This project uses an authorised alternative controlled repository' }));
assert.equal(na.tasks['00.01.01'].status, 'na_proposed');
na = change(na, taskAction(na, '00.01.01', 'approve_na', { declaration }), APPROVER);
assert.equal(na.tasks['00.01.01'].status, 'na_approved');
const naSummary = summariseQA(na, now);
assert.equal(naSummary.totalTasks, 251); assert.equal(naSummary.applicableTasks, 250); assert.equal(naSummary.naApprovedTasks, 1); assert.equal(naSummary.acceptedTasks, 0); assert.equal(naSummary.completionPercent, 0);
for (const taskId of ['00.01.03', '07.08', '09.12', '09.15']) { const copy = structuredClone(na); Object.assign(copy.tasks[taskId], { ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER }); deny(() => work(copy, taskAction(copy, taskId, 'propose_na', { reason: 'Try skipping a universal control' })), 'QA_NA_FORBIDDEN'); }
let bdar = setup(); Object.assign(bdar.tasks['08.01'], { ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER }); deny(() => work(bdar, taskAction(bdar, '08.01', 'propose_na', { reason: 'Skip BAM for BDAR' })), 'QA_NA_FORBIDDEN');

let gates = setup();
deny(() => work(gates, gateAction(gates, 'G0', 'submit_gate', { declaration, acceptanceConfirmed: true, evidence: [evidence()] })), 'QA_GATE_BLOCKED');
Object.assign(gates.tasks['01.01'], { ownerId: OWNER, reviewerId: REVIEWER, status: 'in_progress', evidence: [{ ...evidence(), id: 'e1' }] });
deny(() => work(gates, taskAction(gates, '01.01', 'submit_task', { declaration, acceptanceConfirmed: true, evidenceIds: ['e1'] })), 'QA_GATE_BLOCKED');
gates = acceptedFixture(gates, ['00']);
gates = change(gates, gateAction(gates, 'G0', 'submit_gate', { declaration, acceptanceConfirmed: true, evidence: [evidence()] }));
gates = change(gates, gateAction(gates, 'G0', 'review_gate', { decision: 'accepted', findings: declaration }), REVIEWER);
gates = change(gates, gateAction(gates, 'G0', 'approve_gate', { declaration }), APPROVER);
assert.equal(gates.gates.G0.status, 'approved'); assert.equal(gates.tasks['00.07.08'].status, 'approved');

let field = acceptedFixture(acceptedGateFixture(setup(), ['G0']), ['00', '01', '02']);
field = change(field, { type: 'create_plan', planId: 'survey', title: 'Event one plan', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, evidence: [evidence()] });
field = change(field, planAction(field, 'survey', 'set_plan_requirements', { requirements: [{ userId: FIELD, activityId: 'flora' }, { userId: FIELD, activityId: 'fauna' }], reason: 'Survey allocations confirmed' }));
deny(() => work(field, planAction(field, 'survey', 'acknowledge_plan', { activityId: 'flora', declaration }), FIELD), 'QA_PLAN_NOT_APPROVED');
field = change(field, planAction(field, 'survey', 'submit_plan', { declaration, acceptanceConfirmed: true, evidenceIds: field.plans.survey.evidence.map(e => e.id) }));
field = change(field, planAction(field, 'survey', 'review_plan', { decision: 'accepted', findings: declaration }), REVIEWER);
field = change(field, planAction(field, 'survey', 'approve_plan', { declaration }), APPROVER);
field = change(field, planAction(field, 'survey', 'acknowledge_plan', { activityId: 'flora', declaration }), FIELD);
deny(() => work(field, gateAction(field, 'G1', 'submit_gate', { declaration, acceptanceConfirmed: true, evidence: [evidence()], planId: 'survey' })), 'QA_GATE_BLOCKED');
for (const activityId of ['flora', 'fauna']) field = change(field, planAction(field, 'survey', 'verify_readiness', { userId: FIELD, activityId, competenceExpiresAt: expires, competenceEvidence: 'Validated training and competence record', whs: true, access: true, equipment: true, emergency: true, declaration }), REVIEWER);
field = change(field, planAction(field, 'survey', 'acknowledge_plan', { activityId: 'fauna', declaration }), FIELD);
assert.equal(gateBlockers(field, 'G1', now, 'survey', actor(OWNER)).length, 0);
field = change(field, taskAction(field, '03.01', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER }));
deny(() => work(field, { ...taskAction(field, '03.01', 'start_task'), planId: 'survey' }), 'QA_GATE_BLOCKED');
field = change(field, gateAction(field, 'G1', 'submit_gate', { declaration, acceptanceConfirmed: true, evidence: [evidence()], planId: 'survey' }));
field = change(field, gateAction(field, 'G1', 'review_gate', { decision: 'accepted', findings: declaration }), REVIEWER);
field = change(field, gateAction(field, 'G1', 'approve_gate', { declaration }), APPROVER);
assert.equal(field.gates.G1.releases.length, 1);
let staleG1Release = structuredClone(field); staleG1Release.gates.G1.releases[0].gateVersion -= 1;
staleG1Release = change(staleG1Release, taskAction(staleG1Release, '03.02', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER }));
deny(() => work(staleG1Release, { ...taskAction(staleG1Release, '03.02', 'start_task'), planId: 'survey' }), 'QA_GATE_BLOCKED');
field = change(field, { ...taskAction(field, '03.01', 'start_task'), planId: 'survey' });
assert.equal(field.tasks['03.01'].fieldPlanVersion, field.plans.survey.version, 'Stage 03 start binds to the exact released plan version.');
assert.ok(gateBlockers(field, 'G1', '2028-01-01T00:00:00Z', 'survey', actor(OWNER)).some(b => b.includes('competence')));
const roleChanged = change(field, taskAction(field, '01.01', 'assign_task', { ownerId: FIELD, reviewerId: OTHER, reason: 'Initiation control owner changed' }));
assert.ok(roleChanged.plans.survey.version > field.plans.survey.version, 'Changing initiation roles invalidates the impacted approved plan.');
assert.deepEqual(roleChanged.acknowledgements, field.acknowledgements);
const governanceChanged = change(field, { type: 'set_governance', projectManagerId: FIELD, seniorEcologistId: REVIEWER, assessorId: APPROVER, delegatingAuthorityIds: [AUTHORITY], reason: 'Governance responsibility changed' }, AUTHORITY, true);
assert.ok(governanceChanged.plans.survey.version > field.plans.survey.version, 'Material governance changes invalidate approved plans.');
assert.deepEqual(governanceChanged.acknowledgements, field.acknowledgements);
const priorAck = structuredClone(field.acknowledgements), priorPlanVersion = field.plans.survey.version, priorReadiness = structuredClone(field.plans.survey.requirements[0].readiness);
field = change(field, taskAction(field, '01.01', 'add_evidence', { evidence: evidence('changed-initiation') }));
assert.ok(field.plans.survey.version > priorPlanVersion, 'Changing accepted Stage 01 prerequisite evidence invalidates approved plans.');
assert.notEqual(field.plans.survey.status, 'approved'); assert.equal(field.plans.survey.approval, null);
assert.deepEqual(field.acknowledgements, priorAck, 'Old acknowledgements remain retained as history, but no longer match the plan version.');
assert.equal(field.plans.survey.requirements[0].readiness, null);
assert.ok(field.plans.survey.requirements[0].readinessHistory.some(r => r.competenceExpiresAt === priorReadiness.competenceExpiresAt));
assert.ok(field.plans.survey.invalidationHistory.length);
const evidenceInvalidatedPlanVersion = field.plans.survey.version;
field = change(field, planAction(field, 'survey', 'revise_plan', { reason: 'Material methodology change', evidence: [{ ...evidence('2'), supersedesId: field.plans.survey.evidence[0].id, reason: 'Methodology changed' }] }));
assert.ok(field.plans.survey.version > evidenceInvalidatedPlanVersion); assert.deepEqual(field.acknowledgements, priorAck); assert.notEqual(field.gates.G1.status, 'approved'); assert.ok(field.gates.G1.releases.length);
deny(() => work(field, planAction(field, 'survey', 'acknowledge_plan', { activityId: 'flora', declaration }), FIELD), 'QA_PLAN_NOT_APPROVED');

let downstream = acceptedFixture(acceptedGateFixture(setup(), ['G0', 'G1', 'G2']), ['00', '01', '02', '03', '04', '05', '06', '07', '08']);
downstream.tasks['04.01'].status = 'submitted'; assert.ok(gateBlockers(downstream, 'G2', now).some(b => b.includes('04.01'))); downstream.tasks['04.01'].status = 'closed';
downstream.tasks['05.11'].status = 'na_proposed'; assert.ok(gateBlockers(downstream, 'G2', now).some(b => b.includes('05.11'))); downstream.tasks['05.11'].status = 'na_approved';
downstream.tasks['07.08'].status = 'submitted'; assert.ok(gateBlockers(downstream, 'G3', now).some(b => b.includes('07.08'))); downstream.tasks['07.08'].status = 'closed';
downstream.tasks['08.12'].status = 'awaiting_approval'; assert.ok(gateBlockers(downstream, 'G3', now).some(b => b.includes('08.12')));
downstream = change(downstream, { type: 'raise_issue', issueId: 'critical', title: 'Critical data inconsistency', severity: 'critical', stageId: '08' }, FIELD);
assert.ok(GATES.every(g => gateBlockers(downstream, g.id, now).some(b => b.includes('critical'))));
downstream = change(downstream, { type: 'resolve_issue', issueId: 'critical', resolution: 'Corrected retained originals and independently checked' }, FIELD);
deny(() => work(downstream, { type: 'verify_issue', issueId: 'critical', findings: declaration }, FIELD), 'QA_ROLE_CONFLICT');
downstream = change(downstream, { type: 'verify_issue', issueId: 'critical', findings: declaration }, REVIEWER);
assert.ok(!gateBlockers(downstream, 'G3', now).some(b => b.includes('critical issue')));

let final = acceptedFixture(acceptedGateFixture(setup('NON_BAM'), ['G0', 'G1', 'G2', 'G3', 'G4']), ['00', '01', '02', '03', '04', '05', '06', '07', '08', '09', '10']);
final.tasks['10.11'].status = 'not_started'; final.tasks['10.12'].status = 'not_started';
assert.ok(gateBlockers(final, 'GF', now).some(b => b.includes('certification')));
deny(() => work(final, { type: 'submit_release', evidence: evidence(), declaration }), 'QA_GATE_BLOCKED');
final = change(final, { type: 'certify_release', decision: 'na', reason: 'This controlled non-BAM report requires no accredited BAM certification', evidence: evidence(), declaration }, APPROVER);
assert.equal(gateBlockers(final, 'GF', now).length, 0);
final = change(final, gateAction(final, 'GF', 'submit_gate', { evidence: [evidence()], declaration, acceptanceConfirmed: true }));
final = change(final, gateAction(final, 'GF', 'review_gate', { findings: declaration, decision: 'accepted' }), REVIEWER);
final = change(final, gateAction(final, 'GF', 'approve_gate', { declaration }), APPROVER);
assert.equal(final.release.status, 'approved_for_issue');
deny(() => work(final, { type: 'archive_release', evidence: evidence(), declaration }), 'QA_SUBMISSION_REQUIRED');
final = change(final, { type: 'submit_release', evidence: evidence(), declaration }); assert.equal(final.release.status, 'submitted');
final = change(final, { type: 'archive_release', evidence: evidence(), declaration }); assert.equal(final.release.status, 'archived');
deny(() => work(final, { type: 'raise_issue', title: 'Attempt mutation' }), 'QA_ARCHIVED');
const summary = summariseQA(final, now); assert.equal(summary.totalTasks, 251); assert.equal(summary.releaseStatus, 'archived');

const auditResult = work(setup(), taskAction(setup(), '00.01.03', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER }));
assert.deepEqual(auditResult.audit.after, auditResult.newState); assert.equal(auditResult.audit.actorId, OWNER); assert.equal(auditResult.audit.version, auditResult.newState.version); assert.equal(auditResult.notifications.length, 2); assert.equal(new Set(auditResult.notifications.map(n => n.dedupKey)).size, 2);
assert.ok(auditResult.notifications.every(n => n.href === `/staff/qa?projectId=${PROJECT}`));

// Reissued personnel requirements retain historical acknowledgements, but an
// unchanged technical plan/version cannot reuse the old issuance acceptance.
let reissued = acceptedFixture(acceptedGateFixture(setup(), ['G0']), ['00', '01', '02']);
reissued = change(reissued, { type: 'create_plan', planId: 'survey', title: 'Amendment cycle plan', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, evidence: [evidence()] });
reissued = change(reissued, planAction(reissued, 'survey', 'submit_plan', { declaration, acceptanceConfirmed: true, evidenceIds: reissued.plans.survey.evidence.map(e => e.id) }));
reissued = change(reissued, planAction(reissued, 'survey', 'review_plan', { decision: 'amendments_required', findings: 'Clarify survey methodology', comments: [{ text: 'Methodology clarification', blocking: true }] }), REVIEWER);
const planComment = reissued.plans.survey.comments[0].id;
reissued = change(reissued, planAction(reissued, 'survey', 'resolve_comment', { commentId: planComment, resolution: 'Clarification recorded and original retained' }));
reissued = change(reissued, planAction(reissued, 'survey', 'verify_comment', { commentId: planComment, findings: declaration }), REVIEWER);
reissued = change(reissued, planAction(reissued, 'survey', 'submit_plan', { declaration, acceptanceConfirmed: true, evidenceIds: reissued.plans.survey.evidence.map(e => e.id) }));
reissued = change(reissued, planAction(reissued, 'survey', 'review_plan', { decision: 'accepted', findings: declaration }), REVIEWER);
reissued = change(reissued, planAction(reissued, 'survey', 'approve_plan', { declaration }), APPROVER);
for (let iteration = 0; iteration < 2; iteration += 1) {
  reissued = change(reissued, planAction(reissued, 'survey', 'set_plan_requirements', { requirements: [{ userId: FIELD, activityId: 'flora' }], reason: 'Personnel requirements reissued' }));
  assert.ok(gateBlockers(reissued, 'G1', now, 'survey').some(b => b.includes('acknowledgement')));
  reissued = change(reissued, planAction(reissued, 'survey', 'acknowledge_plan', { activityId: 'flora', declaration }), FIELD);
}
assert.equal(reissued.acknowledgements.length, 2); assert.notEqual(reissued.acknowledgements[0].requirementsVersion, reissued.acknowledgements[1].requirementsVersion);
let downstreamMaterial = acceptedFixture(acceptedGateFixture(setup(), ['G0', 'G1', 'G2', 'G3', 'G4']), ['00', '01', '02', '03', '04', '05', '06', '07', '08', '09']);
Object.assign(downstreamMaterial.tasks['04.01'], { ownerId: OWNER, reviewerId: REVIEWER });
downstreamMaterial = change(downstreamMaterial, taskAction(downstreamMaterial, '04.01', 'add_evidence', { evidence: evidence('corrected') }));
assert.notEqual(downstreamMaterial.tasks['07.10'].status, 'closed'); assert.ok(downstreamMaterial.tasks['07.10'].history.length); assert.notEqual(downstreamMaterial.gates.G3.status, 'approved');
console.log('Project QA pure-engine tests passed: 251 definitions; independent roles; evidence; exact reviews; amendments; delegated authority; N/A; G0/G1/G2/G3/G4/GF; plan versions/readiness/ack; critical issues; retained snapshots; final submission/archive; immutable input and audit/notification envelopes.');
