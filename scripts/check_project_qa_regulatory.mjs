import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  TEMPLATE_VERSION, createQAWorkspace, applyQAAction, taskDefinitions,
  gateBlockers, GATES,
} from '../lib/qa/engine.mjs';

// Targeted restoration checks only. Every actor, approval, evidence link and
// prerequisite below is synthetic and exists in memory. No server/DB calls or
// filesystem writes occur. Metadata checks verify the required domain content;
// the unchanged engine enforces workflow, not the semantics of document text.
const catalogue = JSON.parse(readFileSync(new URL('../lib/qa/catalogue.json', import.meta.url), 'utf8'));
const enhancedIds = [
  '00.03.03', '00.07.01', '01.03', '01.04', '01.13',
  '02.2.01', '02.2.05', '02.2.06', '02.2.07', '02.2.08',
  '02.7.02', '02.7.06', '08.04', '09.06', '10.05', '10.07', '10.08',
];
const enhanced = new Set(enhancedIds);
const definitions = Object.fromEntries(taskDefinitions.map(task => [task.id, task]));
const sha256 = value => createHash('sha256').update(value).digest('hex');
const protectedCatalogue = structuredClone(catalogue);
for (const stage of protectedCatalogue.stages) {
  for (const section of stage.sections) {
    for (const task of section.tasks) {
      if (enhanced.has(task.id)) {
        delete task.title;
        delete task.required_evidence;
        delete task.acceptance_criteria;
      }
    }
  }
}
// Fingerprint captured from the clean recovery baseline before editing. This
// protects all 251 ordered IDs, stage/section IDs and metadata, applicability,
// task source fields, role defaults, and the full 234 unrelated tasks.
assert.equal(sha256(JSON.stringify(protectedCatalogue)),
  '9f6069102406a9ca312f1121565a61ef4ddb389638446aa1ca67a627e570064e',
  'Only the permitted text fields of the 17 existing controls may change.');
// The authorised next phase extends the engine; catalogue metadata and legacy workflow regressions remain pinned.
assert.equal(TEMPLATE_VERSION, 'EC-QA-2026-12-10.1');
assert.equal(taskDefinitions.length, 251);
assert.equal(new Set(taskDefinitions.map(task => task.id)).size, 251);
assert.equal(enhancedIds.filter(id => definitions[id]).length, 17);
assert.deepEqual(GATES.find(gate => gate.id === 'G0').stages, ['00']);
assert.deepEqual(GATES.find(gate => gate.id === 'G1').stages, ['01', '02']);
assert.equal(definitions['00.07.01'].applicability, 'mandatory');

const contents = id => [
  definitions[id].title, ...definitions[id].required_evidence,
  ...definitions[id].acceptance_criteria,
].join('\n');
const contains = (id, patterns) => {
  for (const pattern of patterns) assert.match(contents(id), pattern, `${id}: ${pattern}`);
};
contains('00.07.01', [
  /all seven regulatory domains/i, /BAM assessor accreditation/i,
  /codes of practice/i, /BAM methodology/i, /scientific licen/i,
  /scope, currency, actual conditions and authorised personnel/i,
  /BAM-C data, record-keeping and report submission requirements only where applicable/i,
  /animal ethics/i, /ACEC/i, /ARA/i, /survey licences and permits/i,
  /current technical guidelines and standards/i, /specialist requirements/i,
  /competency, authorised scope/i, /not-applicable finding requires a project-specific reason within the assessment and independent review/i,
  /this mandatory task itself cannot be N\/A/i, /actual licence and approval documents/i,
  /N\/A finding or decision cannot remove/i,
]);
const requiredContent = {
  '00.03.03': [/accreditation currency and scope/i, /codes of practice/i],
  '01.03': [/seven-domain establishment assessment/i, /actual licence/i, /no N\/A decision overrides/i],
  '01.04': [/methodology version|methodology, relevant provisions/i, /codes of practice/i, /reasoned methodology finding/i],
  '01.13': [/seven-domain establishment assessment/i, /annual\/final reporting/i, /fieldwork release/i],
  '02.2.01': [/current applicable methodology version/i, /codes of practice/i, /mandatory assessment/i],
  '02.2.05': [/actual licence/i, /scope, currency and personnel coverage/i, /BAM-C/i, /only where required by the applicable conditions/i, /not.*universal/i],
  '02.2.06': [
    /actual ACEC-approved application and current ARA/i,
    /approval and ARA scope/i, /survey techniques, methods, procedures, locations and activity dates/i,
    /Principal Investigator \(PI\)/i, /Associate Investigators \(AIs\)/i, /Other Participants/i,
    /additional AI.*approved ARA modification before undertaking relevant activity/i,
    /other personnel, method, location or procedure changes/i, /required approval before implementation/i,
    /project's ARA or hold their own appropriate ARA covering the survey techniques/i,
    /training, experience and competency/i, /required supervision/i,
    /required project commencement notifications/i, /submission evidence/i,
    /actual approval conditions/i, /animal welfare/i, /approved changes/i,
    /annual\/final reports and annual animal-use data/i,
    /Do not release relevant fauna fieldwork until/i, /Do not fabricate conditions/i,
  ],
  '02.2.07': [/actual project approvals/i, /survey permits/i, /source clauses/i, /Do not invent approval conditions/i],
  '02.2.08': [/current applicable survey guidelines/i, /codes of practice/i, /version applicable/i],
  '02.7.02': [/external specialists/i, /scope and deliverables/i, /required supervision/i, /approved ARA modifications/i],
  '02.7.06': [/competency, authorised scope/i, /project's ARA or their own appropriate ARA/i, /covering the engaged survey techniques/i],
  '08.04': [/case\/version/i, /scientific licence conditions/i, /specific requirements/i, /not.*universal/i],
  '09.06': [/Independently reconcile/i, /actual sources/i, /without assuming every project/i],
  '10.05': [/actual licence/i, /submission evidence/i, /owners and deadlines/i, /presumed universal/i],
  '10.07': [/accreditation currency and authorised scope/i, /codes of practice/i, /final review and certification/i],
  '10.08': [/BAM methodology/i, /codes of practice/i, /actual licence and approval conditions/i, /without inventing conditions/i],
};
for (const [id, patterns] of Object.entries(requiredContent)) contains(id, patterns);
console.log('PASS catalogue: 251 ordered tasks; protected identity/source/applicability/roles; 17 enhanced controls; seven mandatory assessment domains; unchanged engine/template.');

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const [OWNER, REVIEWER, APPROVER, AUTHORITY, FIELD] = [1, 2, 3, 4, 5].map(id);
const team = [OWNER, REVIEWER, APPROVER, AUTHORITY, FIELD];
const now = '2026-12-10T01:00:00.000Z';
const expiry = '2027-12-10T01:00:00.000Z';
const actor = (user, isAdmin = false) => ({ id: user, isAdmin, projectMemberIds: team, activeUserIds: team });
const declaration = 'Synthetic test declaration: I checked the controlled evidence and applicable criteria.';
const evidence = title => ({ url: 'https://example.org/synthetic-regulatory-check', title, documentVersion: 'synthetic-1', type: 'synthetic verification' });
const act = (state, action, user = OWNER, time = now, admin = false) =>
  applyQAAction(state, action, actor(user, admin), time);
const change = (...args) => act(...args).newState;
const taskAction = (state, taskId, type, extra = {}) => ({ type, taskId, taskVersion: state.tasks[taskId].version, ...extra });
const gateAction = (state, gateId, type, extra = {}) => ({ type, gateId, gateVersion: state.gates[gateId].version, ...extra });
const planAction = (state, type, extra = {}) => ({ type, planId: 'survey', planVersion: state.plans.survey.version, ...extra });
let denials = 0;
function deny(fn, code) {
  assert.throws(fn, error => error.code === code, `Expected ${code}`);
  denials += 1;
}
function setup(projectType = 'BDAR') {
  let state = createQAWorkspace(id(100), projectType);
  assert.equal(Object.keys(state.tasks).length, 251);
  assert.equal(state.templateVersion, TEMPLATE_VERSION);
  state = change(state, {
    type: 'set_governance', projectManagerId: OWNER, seniorEcologistId: REVIEWER,
    assessorId: APPROVER, delegatingAuthorityIds: [AUTHORITY],
  }, AUTHORITY, now, true);
  // Synthetic gate role prerequisites, not actual allocations/sign-offs.
  for (const gate of GATES) Object.assign(state.gates[gate.id], {
    ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, status: 'assigned',
  });
  state = change(state, {
    type: 'grant_delegation', delegateId: APPROVER,
    scopes: ['stage:00', 'stage:02', 'gate:G0', 'gate:G1', 'plan:survey'],
    effectiveFrom: now, expiresAt: expiry,
    competenceEvidence: 'Synthetic competence prerequisite', reason: 'Synthetic test-only delegation',
  }, AUTHORITY);
  return change(state, { type: 'accept_delegation', delegationId: Object.keys(state.delegations).at(-1), declaration }, APPROVER);
}
function acceptedTasksFixture(state, stages) {
  // Explicit in-memory accepted prerequisite fixtures isolate gate predicates.
  for (const def of taskDefinitions.filter(task => stages.includes(task.stageId))) {
    Object.assign(state.tasks[def.id], { status: 'closed', ownerId: OWNER, reviewerId: REVIEWER });
  }
  return state;
}
const gateEvidence = { declaration, acceptanceConfirmed: true, evidence: [evidence('Synthetic gate prerequisite package')] };

for (const type of ['BDAR', 'NON_BAM']) {
  let state = setup(type);
  state = change(state, taskAction(state, '00.07.01', 'assign_task', {
    ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER,
  }));
  deny(() => act(state, taskAction(state, '00.07.01', 'propose_na', { reason: 'Synthetic claim that all seven domains are not applicable' })), 'QA_NA_FORBIDDEN');
  const forged = structuredClone(state);
  forged.tasks['00.07.01'].status = 'na_proposed';
  forged.tasks['00.07.01'].na = { version: forged.tasks['00.07.01'].version, reason: 'Synthetic forged N/A proposal' };
  deny(() => act(forged, taskAction(forged, '00.07.01', 'approve_na', { declaration }), APPROVER), 'QA_NA_FORBIDDEN');
}
let assessment = setup();
assessment = change(assessment, taskAction(assessment, '00.07.01', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER }));
deny(() => act(assessment, taskAction(assessment, '00.07.01', 'submit_task', {
  evidenceIds: [], acceptanceConfirmed: true, declaration,
})), 'QA_EVIDENCE_MISSING');
assessment = change(assessment, taskAction(assessment, '00.07.01', 'add_evidence', {
  evidence: evidence('Synthetic seven-domain assessment including reasoned domain-level N/A findings'),
}));
const evidenceIds = assessment.tasks['00.07.01'].evidence.map(item => item.id);
deny(() => act(assessment, taskAction(assessment, '00.07.01', 'submit_task', {
  evidenceIds, acceptanceConfirmed: false, declaration,
})), 'QA_ACCEPTANCE_REQUIRED');
assessment = change(assessment, taskAction(assessment, '00.07.01', 'submit_task', { evidenceIds, acceptanceConfirmed: true, declaration }));
assert.equal(assessment.tasks['00.07.01'].status, 'submitted');
assert.ok(gateBlockers(assessment, 'G0', now).some(blocker => blocker.startsWith('Task 00.07.01:')));
deny(() => act(assessment, taskAction(assessment, '00.07.01', 'review_task', { decision: 'accepted', findings: declaration }), OWNER), 'QA_ROLE_DENIED');
assessment = change(assessment, taskAction(assessment, '00.07.01', 'review_task', { decision: 'accepted', findings: declaration }), REVIEWER);
assert.equal(assessment.tasks['00.07.01'].status, 'closed');
assert.ok(!gateBlockers(assessment, 'G0', now).some(blocker => blocker.startsWith('Task 00.07.01:')));

const outstandingStatuses = ['not_started', 'assigned', 'in_progress', 'submitted', 'resubmitted', 'amendments_required', 'awaiting_approval', 'na_proposed'];
const commencement = acceptedTasksFixture(setup(), ['00']);
assert.deepEqual(gateBlockers(commencement, 'G0', now), []);
for (const status of outstandingStatuses) {
  const blocked = structuredClone(commencement);
  blocked.tasks['00.07.01'].status = status;
  assert.deepEqual(gateBlockers(blocked, 'G0', now), [`Task 00.07.01: ${status}`]);
  deny(() => act(blocked, gateAction(blocked, 'G0', 'submit_gate', gateEvidence)), 'QA_GATE_BLOCKED');
}
console.log('PASS G0: mandatory 00.07.01 cannot be proposed/approved N/A in BDAR or NON_BAM; evidence and independent review required; all 8 outstanding statuses block commencement.');

let field = acceptedTasksFixture(setup(), ['00', '01', '02']);
field.gates.G0.status = 'approved';
field.gates.G0.approval = { version: field.gates.G0.version, actorId: APPROVER, delegation: structuredClone(Object.values(field.delegations).find(item => item.delegateId === APPROVER)) };
field = change(field, {
  type: 'create_plan', planId: 'survey', title: 'Synthetic fauna event',
  ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER,
  evidence: [evidence('Synthetic approved plan prerequisite')],
});
field = change(field, planAction(field, 'set_plan_requirements', {
  requirements: [{ userId: FIELD, activityId: 'fauna' }], reason: 'Synthetic personnel allocation',
}));
field = change(field, planAction(field, 'submit_plan', {
  declaration, acceptanceConfirmed: true, evidenceIds: field.plans.survey.evidence.map(item => item.id),
}));
field = change(field, planAction(field, 'review_plan', { decision: 'accepted', findings: declaration }), REVIEWER);
const unapprovedEthics = structuredClone(field);
unapprovedEthics.tasks['02.2.06'].status = 'submitted';
deny(() => act(unapprovedEthics, planAction(unapprovedEthics, 'approve_plan', { declaration }), APPROVER), 'QA_PLAN_BLOCKED');
field = change(field, planAction(field, 'approve_plan', { declaration }), APPROVER);
field = change(field, planAction(field, 'verify_readiness', {
  userId: FIELD, activityId: 'fauna', competenceExpiresAt: expiry,
  competenceEvidence: 'Synthetic verified competence', whs: true, access: true,
  equipment: true, emergency: true, declaration,
}), REVIEWER);
field = change(field, planAction(field, 'acknowledge_plan', { activityId: 'fauna', declaration }), FIELD);
assert.deepEqual(gateBlockers(field, 'G1', now, 'survey', actor(OWNER)), []);
for (const status of outstandingStatuses) {
  const blocked = structuredClone(field);
  blocked.tasks['02.2.06'].status = status;
  assert.deepEqual(gateBlockers(blocked, 'G1', now, 'survey', actor(OWNER)), [`Task 02.2.06: ${status}`]);
  deny(() => act(blocked, gateAction(blocked, 'G1', 'submit_gate', { ...gateEvidence, planId: 'survey' })), 'QA_GATE_BLOCKED');
}
const released = change(field, gateAction(field, 'G1', 'submit_gate', { ...gateEvidence, planId: 'survey' }));
assert.equal(released.gates.G1.status, 'submitted');
assert.equal(field.gates.G1.status, 'in_progress', 'Successful actions do not mutate the original fixture.');
console.log('PASS G1: outstanding animal ethics blocks technical plan approval and all 8 outstanding statuses block fieldwork release with otherwise-current G0, plan, readiness and acknowledgement.');

let na = setup('NON_BAM');
na = change(na, taskAction(na, '02.2.06', 'assign_task', { ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER }));
deny(() => act(na, taskAction(na, '02.2.06', 'propose_na', { reason: ' ' })), 'QA_INVALID_INPUT');
na = change(na, taskAction(na, '02.2.06', 'propose_na', { reason: 'Synthetic project scope involves no care or use of animals for scientific purposes; independent applicability assessment retained.' }));
assert.equal(na.tasks['02.2.06'].status, 'na_proposed');
deny(() => act(na, taskAction(na, '02.2.06', 'approve_na', { declaration }), OWNER), 'QA_ROLE_DENIED');
const selfApproval = structuredClone(na);
selfApproval.tasks['02.2.06'].approverId = OWNER;
deny(() => act(selfApproval, taskAction(selfApproval, '02.2.06', 'approve_na', { declaration })), 'QA_ROLE_CONFLICT');
deny(() => act(na, taskAction(na, '02.2.06', 'approve_na', { declaration: ' ' }), APPROVER), 'QA_INVALID_INPUT');
const delegationId = Object.keys(na.delegations).at(-1);
for (const mutate of [
  delegation => { delegation.acceptedAt = null; },
  delegation => { delegation.revokedAt = now; },
  delegation => { delegation.effectiveFrom = '2026-12-11T01:00:00.000Z'; },
  delegation => { delegation.expiresAt = now; },
  delegation => { delegation.scopes = ['stage:00']; },
]) {
  const blocked = structuredClone(na);
  mutate(blocked.delegations[delegationId]);
  deny(() => act(blocked, taskAction(blocked, '02.2.06', 'approve_na', { declaration }), APPROVER), 'QA_DELEGATION_REQUIRED');
}
const stale = taskAction(na, '02.2.06', 'approve_na', { declaration });
stale.taskVersion -= 1;
deny(() => act(na, stale, APPROVER), 'QA_STALE_VERSION');
const nonMember = { ...actor(APPROVER), projectMemberIds: [OWNER, REVIEWER, AUTHORITY, FIELD] };
deny(() => applyQAAction(na, taskAction(na, '02.2.06', 'approve_na', { declaration }), nonMember, now), 'QA_NOT_ACTIVE_TEAM');
const beforeNA = structuredClone(na);
na = change(na, taskAction(na, '02.2.06', 'approve_na', { declaration }), APPROVER);
assert.equal(na.tasks['02.2.06'].status, 'na_approved');
assert.equal(na.tasks['02.2.06'].na.approvedBy, APPROVER);
assert.equal(na.tasks['02.2.06'].na.delegation.id, delegationId);
assert.equal(beforeNA.tasks['02.2.06'].status, 'na_proposed');
const applicableNA = structuredClone(field);
applicableNA.tasks['02.2.06'] = structuredClone(na.tasks['02.2.06']);
assert.deepEqual(gateBlockers(applicableNA, 'G1', now, 'survey', actor(OWNER)), [], 'An independently approved reasoned ethics N/A can satisfy its conditional control.');
console.log('PASS conditional N/A: reason, personal independent decision, current accepted/unrevoked/in-scope delegation, exact version and active membership remain required; authorised ethics N/A is accepted.');
console.log(`Project QA regulatory recovery checks passed: 251 unchanged tasks, 17 enhanced controls, ${denials} expected workflow denials; synthetic in-memory prerequisites only; no real writes.`);
