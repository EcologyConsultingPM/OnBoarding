import assert from 'node:assert/strict';
import test from 'node:test';
import catalogue from '../lib/qa/catalogue.json' with { type: 'json' };
import { qaStageProcess, qaGatePresentation } from '../lib/qa/process.mjs';
import { createQAWorkspace, taskDefinitions, applyQAAction, currentGateApproval } from '../lib/qa/engine.mjs';
import { qaSummary, qaPublicWorkspace } from '../lib/qa/server.js';

// All fixtures are local objects. No browser, network, database or persistent
// decisions are used. Exercise actual server summaries, not a mock readiness API.
const NOW = '2026-12-12T02:00:00.000Z';
const OWNER = 'owner', REVIEWER = 'reviewer', APPROVER = 'approver';
const actor = id => ({ id, isAdmin: false, projectMemberIds: [OWNER, REVIEWER, APPROVER], activeUserIds: [OWNER, REVIEWER, APPROVER] });
const context = { now: NOW, actor: actor(OWNER) };
const fresh = () => createQAWorkspace('local-process-fixture');
const stageIds = id => taskDefinitions.filter(definition => definition.stageId === id).map(definition => definition.id);
const row = (workspace, id = '01') => qaStageProcess(catalogue.stages, workspace).find(stage => stage.id === id);
const change = (workspace, id, status, extra = {}) => Object.assign(workspace.tasks[id], { status, ...extra });
const all = (workspace, id, status = 'closed') => { for (const taskId of stageIds(id)) change(workspace, taskId, status); return workspace; };
const reviewed = record => ({ submission: { version: record.version }, review: { version: record.version, decision: 'accepted' } });
const customStage = ids => [{ id: 'X', title: 'Local custom stage', sections: [{ id: 'X.1', tasks: ids.map(id => ({ id, title: `Control ${id}` })) }] }];
const custom = tasks => qaStageProcess(customStage(Object.keys(tasks)), { tasks, issues: {} })[0];
const gate = (status = 'assigned', extra = {}) => ({ id: 'G0', version: 3, status, ...extra });
const assessment = (extra = {}) => ({ id: 'G0', version: 3, ready: true, blockers: [], ...extra });
const signed = (extra = {}) => gate('approved', { approvedAt: NOW, approval: { version: 3, at: NOW }, ...extra });
function readyWorkspace() {
  const workspace = all(fresh(), '00');
  workspace.governance.projectManagerId = OWNER;
  workspace.governance.seniorEcologistId = REVIEWER;
  Object.assign(workspace.gates.G0, { status: 'assigned', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER });
  workspace.delegations.d1 = { id: 'd1', projectId: workspace.projectId, delegateId: APPROVER, scopes: ['gate:G0'], effectiveFrom: '2026-01-01T00:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z', acceptedAt: NOW, revokedAt: null };
  return workspace;
}
const serverGate = (workspace, sourceCurrent = true) => qaSummary(workspace, context, sourceCurrent).gates.find(item => item.id === 'G0');
const actGate = (workspace, type, user, extra = {}) => applyQAAction(workspace, { type, gateId: 'G0', gateVersion: workspace.gates.G0.version, ...extra }, actor(user), NOW).newState;
const evidence = { url: 'https://example.org/local-fixture', title: 'Local controlled evidence', documentVersion: '1', type: 'reconciliation' };
function approvedWorkspace() {
  let workspace = readyWorkspace();
  workspace = actGate(workspace, 'submit_gate', OWNER, { evidence: [evidence], acceptanceConfirmed: true, declaration: 'Local completed reconciliation' });
  workspace = actGate(workspace, 'review_gate', REVIEWER, { decision: 'accepted', findings: 'Local independent review' });
  return actGate(workspace, 'approve_gate', APPROVER, { declaration: 'Local exact-version approval' });
}
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('catalogue order and full 251 expected control denominator are preserved', () => {
  const result = qaStageProcess(catalogue.stages, fresh());
  assert.equal(taskDefinitions.length, 251);
  assert.equal(result.length, 11);
  assert.deepEqual(result.map(stage => stage.id), catalogue.stages.map(stage => stage.id));
  assert.equal(result.reduce((total, stage) => total + stage.applicable, 0), 251);
  for (const stage of result) assert.equal(stage.nextTaskId, stageIds(stage.id)[0]);
});
test('all untouched stages are Not started, not blanket future blockers', () => {
  for (const stage of qaStageProcess(catalogue.stages, fresh())) {
    assert.equal(stage.status, 'not_started'); assert.equal(stage.label, 'Not started');
    assert.equal(stage.accepted, 0); assert.equal(stage.pendingReviews, 0); assert.equal(stage.pendingApprovals, 0);
  }
});
test('stage object has exactly the promised presentation contract', () => {
  assert.deepEqual(Object.keys(row(fresh())), ['id', 'title', 'status', 'label', 'accepted', 'applicable', 'naApproved', 'pendingReviews', 'pendingApprovals', 'reason', 'nextTaskId']);
});
test('assigned remains distinct from Not started and In progress', () => {
  const workspace = fresh(); change(workspace, '01.01', 'assigned', { ownerId: OWNER });
  assert.equal(row(workspace).status, 'assigned'); assert.equal(row(workspace).label, 'Assigned');
});
test('mixed started, assigned and untouched controls are In progress', () => {
  const workspace = fresh(); change(workspace, '01.01', 'in_progress'); change(workspace, '01.02', 'assigned');
  assert.equal(row(workspace).status, 'in_progress');
});
test('accepted plus untouched controls are In progress, never Pass', () => {
  const workspace = fresh(); change(workspace, '01.01', 'closed');
  assert.equal(row(workspace).status, 'in_progress'); assert.equal(row(workspace).accepted, 1); assert.equal(row(workspace).nextTaskId, '01.02');
});
test('current submitted and resubmitted controls are Pending review', () => {
  const workspace = fresh();
  for (const [id, status] of [['01.01', 'submitted'], ['01.02', 'resubmitted']]) change(workspace, id, status, { submission: { version: workspace.tasks[id].version } });
  assert.equal(row(workspace).status, 'pending_review'); assert.equal(row(workspace).label, 'Pending review'); assert.equal(row(workspace).pendingReviews, 2);
});
test('stale or absent submissions never enter the current review count', () => {
  const workspace = fresh(); change(workspace, '01.01', 'submitted', { submission: { version: 0 } }); change(workspace, '01.02', 'resubmitted');
  assert.equal(row(workspace).status, 'not_assessed'); assert.equal(row(workspace).pendingReviews, 0);
});
test('current accepted review awaiting a signature is Pending approval', () => {
  const workspace = fresh(); change(workspace, '01.01', 'awaiting_approval', reviewed(workspace.tasks['01.01']));
  assert.equal(row(workspace).status, 'pending_approval'); assert.equal(row(workspace).pendingApprovals, 1); assert.equal(row(workspace).accepted, 0);
});
test('stale review, stale submission and rejected review are not pending approvals', () => {
  for (const extra of [
    { submission: { version: 1 }, review: { version: 0, decision: 'accepted' } },
    { submission: { version: 0 }, review: { version: 1, decision: 'accepted' } },
    { submission: { version: 1 }, review: { version: 1, decision: 'amendments_required' } },
  ]) {
    const workspace = fresh(); change(workspace, '01.01', 'awaiting_approval', extra);
    assert.equal(row(workspace).status, 'not_assessed'); assert.equal(row(workspace).pendingApprovals, 0);
  }
});
test('mixed current review and approval phases retain both exact counts', () => {
  const workspace = fresh(); change(workspace, '01.01', 'submitted', { submission: { version: 1 } }); change(workspace, '01.02', 'awaiting_approval', reviewed(workspace.tasks['01.02']));
  assert.equal(row(workspace).status, 'pending_review'); assert.equal(row(workspace).pendingReviews, 1); assert.equal(row(workspace).pendingApprovals, 1);
});
test('authorised N/A excludes controls from the applicable denominator', () => {
  const workspace = all(fresh(), '01'); change(workspace, '01.01', 'na_approved');
  const result = row(workspace); assert.equal(result.status, 'passed'); assert.equal(result.label, 'Pass'); assert.equal(result.naApproved, 1); assert.equal(result.applicable, stageIds('01').length - 1); assert.equal(result.accepted, result.applicable);
});
test('all saved authorised N/A controls yield N/A, not Pass or 100 percent acceptance', () => {
  const result = row(all(fresh(), '08', 'na_approved'), '08');
  assert.equal(result.status, 'na'); assert.equal(result.label, 'N/A'); assert.equal(result.applicable, 0); assert.equal(result.accepted, 0); assert.equal(result.naApproved, stageIds('08').length); assert.equal(result.nextTaskId, null);
});
test('current N/A proposal remains applicable and Pending approval', () => {
  const workspace = all(fresh(), '01'); change(workspace, '01.01', 'na_proposed', { na: { version: 1, reason: 'Private rationale must not be echoed' } });
  const result = row(workspace); assert.equal(result.status, 'pending_approval'); assert.equal(result.naApproved, 0); assert.equal(result.applicable, stageIds('01').length); assert.equal(result.pendingApprovals, 1); assert.equal(result.nextTaskId, '01.01'); assert.doesNotMatch(result.reason, /Private rationale/);
});
test('stale N/A proposal is outstanding but not a current pending approval', () => {
  const workspace = fresh(); change(workspace, '01.01', 'na_proposed', { na: { version: 0 } });
  assert.equal(row(workspace).status, 'not_assessed'); assert.equal(row(workspace).pendingApprovals, 0); assert.equal(row(workspace).naApproved, 0);
});
test('missing expected control stays in the denominator and prevents Pass', () => {
  const workspace = all(fresh(), '01'); delete workspace.tasks['01.02'];
  const result = row(workspace); assert.equal(result.status, 'not_assessed'); assert.equal(result.applicable, stageIds('01').length); assert.equal(result.accepted, result.applicable - 1); assert.equal(result.nextTaskId, '01.02'); assert.match(result.reason, /Load.*01\.02/);
});
test('missing expected control prevents all-N/A inference', () => {
  const workspace = all(fresh(), '08', 'na_approved'); delete workspace.tasks['08.01'];
  const result = row(workspace, '08'); assert.equal(result.status, 'not_assessed'); assert.equal(result.applicable, 1); assert.equal(result.nextTaskId, '08.01');
});
test('whole-stage exclusions or project type never manufacture authorised N/A', () => {
  const workspace = createQAWorkspace('local', 'NON_BAM'); workspace.excludedStages = ['08']; workspace.stageApplicability = { '08': false };
  assert.equal(row(workspace, '08').status, 'not_started'); assert.equal(row(workspace, '08').naApproved, 0); assert.equal(row(workspace, '08').applicable, stageIds('08').length);
});
test('empty control definitions are Not assessed, not vacuous Pass or N/A', () => {
  const result = qaStageProcess([{ id: 'E', title: 'Empty', sections: [] }], fresh())[0];
  assert.equal(result.status, 'not_assessed'); assert.equal(result.applicable, 0); assert.equal(result.naApproved, 0); assert.equal(result.nextTaskId, null);
});
test('missing workspace, null records and unknown statuses are Not assessed', () => {
  assert.equal(row(undefined).status, 'not_assessed');
  assert.equal(custom({ a: null }).status, 'not_assessed'); assert.equal(custom({ a: { status: 'unknown' } }).status, 'not_assessed');
  assert.deepEqual(qaStageProcess(undefined, fresh()), []);
});
test('restricted accepted controls do not manufacture assurance', () => {
  const workspace = all(fresh(), '01'); change(workspace, '01.01', 'approved', { restricted: true, title: 'Restricted sensitive title', approvedAt: NOW });
  const result = row(workspace); assert.equal(result.status, 'not_assessed'); assert.equal(result.accepted, result.applicable - 1); assert.equal(result.nextTaskId, '01.01'); assert.doesNotMatch(result.reason, /sensitive|approved/);
});
test('restricted N/A controls do not silently exclude a hidden denominator', () => {
  const result = custom({ a: { status: 'na_approved', restricted: true } });
  assert.equal(result.status, 'not_assessed'); assert.equal(result.naApproved, 0); assert.equal(result.applicable, 1);
});
test('restricted pending records do not enter current phase counts', () => {
  const result = custom({ a: { status: 'submitted', version: 1, submission: { version: 1 }, restricted: true } });
  assert.equal(result.status, 'not_assessed'); assert.equal(result.pendingReviews, 0);
});
test('real staff redaction of Stage 00 prevents a false full-stage Pass', () => {
  const workspace = all(fresh(), '00'); const publicWorkspace = qaPublicWorkspace(workspace, 'staff', NOW);
  assert.equal(publicWorkspace.tasks['00.04.01'].restricted, true);
  assert.equal(row(publicWorkspace, '00').status, 'not_assessed'); assert.equal(row(workspace, '00').status, 'passed');
});
test('approved and closed applicable controls yield Pass while gates remain unfinished', () => {
  const workspace = all(fresh(), '01'); change(workspace, '01.01', 'approved');
  const result = row(workspace); assert.equal(result.status, 'passed'); assert.equal(result.accepted, result.applicable); assert.equal(result.nextTaskId, null); assert.equal(workspace.gates.G1.status, 'not_started');
});
test('amendments_required is an explicit actionable blocker', () => {
  const workspace = fresh(); change(workspace, '01.02', 'amendments_required');
  assert.equal(row(workspace).status, 'blocked'); assert.match(row(workspace).reason, /amendments.*01\.02/); assert.equal(row(workspace).nextTaskId, '01.01');
});
test('unverified blocking comments remain blockers even after resolution or version change', () => {
  const workspace = all(fresh(), '01'); change(workspace, '01.02', 'closed', { version: 2, comments: [{ blocking: true, version: 1, resolvedAt: NOW, verifiedAt: null, text: 'Sensitive findings never echoed' }] });
  const result = row(workspace); assert.equal(result.status, 'blocked'); assert.equal(result.accepted, result.applicable - 1); assert.equal(result.nextTaskId, '01.02'); assert.match(result.reason, /independently verify/); assert.doesNotMatch(result.reason, /Sensitive findings/);
});
test('verified blocking comments and nonblocking comments do not block', () => {
  const workspace = all(fresh(), '01'); change(workspace, '01.01', 'closed', { comments: [{ blocking: true, verifiedAt: NOW }, { blocking: false, verifiedAt: null }] });
  assert.equal(row(workspace).status, 'passed');
});
test('restricted explicit amendments block without private findings', () => {
  const result = custom({ a: { status: 'amendments_required', restricted: true, title: 'Secret title' } });
  assert.equal(result.status, 'blocked'); assert.doesNotMatch(result.reason, /Secret/); assert.match(result.reason, /authorised workspace/);
});
test('explicit restricted blocking comments block without exposing their content', () => {
  const result = custom({ a: { status: 'approved', restricted: true, comments: [{ blocking: true, verifiedAt: null, text: 'Private findings' }] } });
  assert.equal(result.status, 'blocked'); assert.equal(result.accepted, 0); assert.doesNotMatch(result.reason, /Private findings/);
});
test('actual active matching major issue blocks only its own stage', () => {
  const workspace = fresh(); workspace.issues.issue = { id: 'private-id', severity: 'major', stageId: '01', title: 'Private issue title', verifiedAt: null };
  const result = qaStageProcess(catalogue.stages, workspace);
  assert.equal(result.filter(stage => stage.status === 'blocked').length, 1); assert.equal(row(workspace).status, 'blocked'); assert.equal(row(workspace, '02').status, 'not_started'); assert.doesNotMatch(row(workspace).reason, /private-id|Private issue/);
});
test('actual global critical issue blocks all stages without blanket gate inference', () => {
  const workspace = fresh(); workspace.issues.issue = { severity: 'critical', stageId: '05', verifiedAt: null };
  assert.equal(qaStageProcess(catalogue.stages, workspace).filter(stage => stage.status === 'blocked').length, 11);
});
test('resolved but unverified major issue remains a blocker', () => {
  const workspace = fresh(); workspace.issues.issue = { severity: 'major', stageId: '01', resolvedAt: NOW, verifiedAt: null };
  assert.equal(row(workspace).status, 'blocked');
});
test('verified major, minor and nonmatching major issues do not block a stage', () => {
  const workspace = fresh(); workspace.issues = { verified: { severity: 'major', stageId: '01', verifiedAt: NOW }, minor: { severity: 'minor', stageId: '01' }, other: { severity: 'major', stageId: '02' } };
  assert.equal(row(workspace).status, 'not_started');
});
test('nextTaskId uses catalogue order, not saved record insertion order', () => {
  const result = qaStageProcess(customStage(['first', 'second', 'third']), { tasks: { third: { status: 'assigned' }, first: { status: 'closed' } } })[0];
  assert.equal(result.nextTaskId, 'second'); assert.equal(result.applicable, 3);
});
test('extra or inherited task records never replace expected saved controls', () => {
  const tasks = Object.create({ first: { status: 'closed' } }); tasks.extra = { status: 'closed' };
  const result = qaStageProcess(customStage(['first']), { tasks })[0];
  assert.equal(result.status, 'not_assessed'); assert.equal(result.accepted, 0); assert.equal(result.applicable, 1);
});
test('stage projection leaves frozen catalogue and saved records untouched', () => {
  const workspace = freeze(fresh()), stages = freeze(structuredClone(catalogue.stages)); const before = JSON.stringify(workspace);
  qaStageProcess(stages, workspace); assert.equal(JSON.stringify(workspace), before);
});

test('gate object has exactly the promised display-only contract', () => {
  assert.deepEqual(Object.keys(qaGatePresentation(gate(), assessment())), ['status', 'label', 'reason', 'currentApproved', 'recordedApproved']);
});
test('ready but unsigned gate is Ready for approval, never Pass', () => {
  const result = qaGatePresentation(gate(), assessment()); assert.equal(result.status, 'ready'); assert.equal(result.label, 'Ready for approval'); assert.equal(result.currentApproved, false); assert.equal(result.recordedApproved, false);
});
test('actual current server summary and engine-approved version yield current Pass', () => {
  const workspace = approvedWorkspace(); const assessed = serverGate(workspace);
  assert.equal(typeof assessed.version, 'number'); assert.equal(assessed.version, workspace.gates.G0.version); assert.equal(assessed.ready, true); assert.deepEqual(assessed.blockers, []); assert.equal(currentGateApproval(workspace, 'G0', NOW, context.actor), true);
  const result = qaGatePresentation(workspace.gates.G0, assessed); assert.equal(result.status, 'approved'); assert.equal(result.label, 'Pass'); assert.equal(result.currentApproved, true); assert.equal(result.recordedApproved, true);
});
test('real controlled mirror versions remain accepted stage-control statuses', () => {
  const workspace = approvedWorkspace(); const mirror = workspace.tasks['00.07.08'];
  assert.notEqual(mirror.approval.version, mirror.version); assert.equal(mirror.status, 'approved'); assert.equal(row(workspace, '00').status, 'passed');
});
test('historical approved gate with actual current blockers stays Blocked', () => {
  const workspace = approvedWorkspace(); workspace.issues.issue = { id: 'local-major', severity: 'major', stageId: '00', verifiedAt: null };
  const assessed = serverGate(workspace), result = qaGatePresentation(workspace.gates.G0, assessed);
  assert.equal(assessed.ready, false); assert.equal(result.status, 'blocked'); assert.equal(result.reason, assessed.blockers[0]); assert.equal(result.currentApproved, false); assert.equal(result.recordedApproved, true);
});
test('server readyfalse uses its actual first blocker, not a generic invented gate reason', () => {
  const result = qaGatePresentation(signed(), assessment({ ready: false, blockers: ['Resolve the current prerequisite.', 'Second blocker.'] }));
  assert.equal(result.status, 'blocked'); assert.equal(result.reason, 'Resolve the current prerequisite.'); assert.equal(result.recordedApproved, true);
});
test('missing gate assessment is Not assessed even with recorded approval', () => {
  const result = qaGatePresentation(signed(), undefined); assert.equal(result.status, 'not_assessed'); assert.equal(result.label, 'Not assessed'); assert.equal(result.currentApproved, false); assert.equal(result.recordedApproved, true);
});
test('ready field absent cannot be replaced with canApprove or a local ready status', () => {
  const result = qaGatePresentation(gate('ready', { canApprove: true }), { id: 'G0', version: 3, canApprove: true });
  assert.equal(result.status, 'not_assessed'); assert.equal(result.currentApproved, false);
});
test('assessment version mismatch is Not assessed and never current approval', () => {
  const result = qaGatePresentation(signed(), assessment({ version: 2 })); assert.equal(result.status, 'not_assessed'); assert.equal(result.currentApproved, false); assert.equal(result.recordedApproved, true); assert.match(result.reason, /current gate version/);
});
test('numeric server version is strict: absent, gateVersion aliases and strings cannot Pass', () => {
  for (const assessed of [{ id: 'G0', ready: true }, { id: 'G0', gateVersion: 3, ready: true }, assessment({ version: '3' })]) assert.equal(qaGatePresentation(signed(), assessed).status, 'not_assessed');
  assert.equal(qaGatePresentation(signed({ version: '3', approval: { version: '3' } }), assessment({ version: '3' })).currentApproved, false);
});
test('assessment for another gate is Not assessed even at the same version', () => {
  assert.equal(qaGatePresentation(signed(), assessment({ id: 'G1' })).status, 'not_assessed');
});
test('approval for an old version cannot make a ready gate Pass', () => {
  const result = qaGatePresentation(signed({ approval: { version: 2, at: NOW } }), assessment()); assert.equal(result.status, 'ready'); assert.equal(result.currentApproved, false); assert.equal(result.recordedApproved, true);
});
test('approvedAt alone retains historical fact but never gives current Pass', () => {
  const result = qaGatePresentation(gate('assigned', { approvedAt: NOW }), assessment()); assert.equal(result.status, 'ready'); assert.equal(result.currentApproved, false); assert.equal(result.recordedApproved, true);
  assert.equal(qaGatePresentation(gate('approved', { approvedAt: NOW }), assessment()).currentApproved, false);
});
test('exact approval object without approved current status cannot give Pass', () => {
  const result = qaGatePresentation(gate('assigned', { approval: { version: 3, at: NOW } }), assessment()); assert.equal(result.status, 'ready'); assert.equal(result.currentApproved, false);
});
test('actual changed deliverable source blocks an otherwise approved gate', () => {
  const workspace = approvedWorkspace(), assessed = serverGate(workspace, false);
  const result = qaGatePresentation(workspace.gates.G0, assessed, false); assert.equal(assessed.ready, false); assert.equal(result.status, 'blocked'); assert.equal(result.currentApproved, false); assert.equal(result.recordedApproved, true); assert.equal(result.reason, assessed.blockers[0]); assert.match(result.reason, /Saved deliverables changed/);
});
test('changed source blocks even with absent or stale optimistic assessment', () => {
  for (const assessed of [undefined, assessment()]) { const result = qaGatePresentation(signed(), assessed, false); assert.equal(result.status, 'blocked'); assert.match(result.reason, /Saved deliverables changed/); assert.equal(result.currentApproved, false); }
});
test('source change preserves an earlier actual server blocker as the first reason', () => {
  const result = qaGatePresentation(signed(), assessment({ ready: false, blockers: ['First real prerequisite.', 'Saved deliverables changed.'] }), false); assert.equal(result.reason, 'First real prerequisite.');
});
test('ready current submitted and resubmitted gate phases are not flattened to Ready', () => {
  for (const status of ['submitted', 'resubmitted']) { const result = qaGatePresentation(gate(status, { submission: { version: 3 } }), assessment()); assert.equal(result.status, status); assert.equal(result.label, 'Pending review'); assert.equal(result.currentApproved, false); }
});
test('ready awaiting_approval gate phase stays Pending approval, not Ready or Pass', () => {
  const result = qaGatePresentation(gate('awaiting_approval', { submission: { version: 3 }, review: { version: 3, decision: 'accepted' } }), assessment()); assert.equal(result.status, 'awaiting_approval'); assert.equal(result.label, 'Pending approval'); assert.equal(result.currentApproved, false);
});
test('stale gate review or submission is Not assessed, not a fabricated ready phase', () => {
  assert.equal(qaGatePresentation(gate('submitted', { submission: { version: 2 } }), assessment()).status, 'not_assessed');
  assert.equal(qaGatePresentation(gate('awaiting_approval', { submission: { version: 3 }, review: { version: 2, decision: 'accepted' } }), assessment()).status, 'not_assessed');
});
test('actual engine gate phases are preserved with actual ready server assessment', () => {
  let workspace = readyWorkspace(); assert.equal(qaGatePresentation(workspace.gates.G0, serverGate(workspace)).status, 'ready');
  workspace = actGate(workspace, 'submit_gate', OWNER, { evidence: [evidence], acceptanceConfirmed: true, declaration: 'Local complete reconciliation' });
  assert.equal(qaGatePresentation(workspace.gates.G0, serverGate(workspace)).status, 'submitted');
  workspace = actGate(workspace, 'review_gate', REVIEWER, { decision: 'accepted', findings: 'Local accepted review' });
  assert.equal(qaGatePresentation(workspace.gates.G0, serverGate(workspace)).status, 'awaiting_approval');
});
test('missing or restricted gate record cannot produce current assurance', () => {
  assert.equal(qaGatePresentation(undefined, assessment()).status, 'not_assessed');
  const result = qaGatePresentation(signed({ restricted: true }), assessment()); assert.equal(result.status, 'not_assessed'); assert.equal(result.currentApproved, false);
});
test('restricted assessment blockers never expose supplied private findings', () => {
  const result = qaGatePresentation(signed({ restricted: true }), assessment({ ready: false, blockers: ['Private findings'] })); assert.equal(result.status, 'blocked'); assert.doesNotMatch(result.reason, /Private findings/);
});
test('explicit gate amendments and unverified blocking comments remain Blocked', () => {
  assert.equal(qaGatePresentation(gate('amendments_required'), assessment()).status, 'blocked');
  assert.equal(qaGatePresentation(gate('assigned', { comments: [{ blocking: true, resolvedAt: NOW, verifiedAt: null }] }), assessment()).status, 'blocked');
});
test('retained exact approval cannot override explicit unverified gate comments', () => {
  const result = qaGatePresentation(signed({ comments: [{ blocking: true, verifiedAt: null }] }), assessment());
  assert.equal(result.status, 'blocked'); assert.equal(result.currentApproved, false); assert.equal(result.recordedApproved, true);
});
test('display helpers cannot mutate frozen gate records or assessments', () => {
  const record = freeze(signed()), assessed = freeze(assessment()); const before = JSON.stringify({ record, assessed });
  qaGatePresentation(record, assessed); assert.equal(JSON.stringify({ record, assessed }), before);
});
