import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { createQAWorkspace, applyQAAction, taskDefinitions, gateBlockers, currentGateApproval, summariseQA } from '../lib/qa/engine.mjs';
import { qaConfigurationSummary, qaWorkspaceStateUpdate, qaCurrentActions } from '../lib/qa/configuration.mjs';
const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const dataURL = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const server = await import(dataURL((await read('lib/qa/server.js')).replace("'./engine.mjs'", JSON.stringify(new URL('lib/qa/engine.mjs', root).href)).replace("'./configuration.mjs'", JSON.stringify(new URL('lib/qa/configuration.mjs', root).href))));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [OWNER, REVIEWER, APPROVER, AUTHORITY] = [1, 2, 3, 4].map(id), PROJECT = id(100);
const now = new Date().toISOString(), team = [OWNER, REVIEWER, APPROVER, AUTHORITY];
const actor = user => ({ id: user, isAdmin: user === AUTHORITY, activeUserIds: team, projectMemberIds: team });
let w = createQAWorkspace(PROJECT);
const act = (action, user = OWNER) => { w = applyQAAction(w, action, actor(user), now).newState; };
act({ type: 'set_governance', projectManagerId: OWNER, seniorEcologistId: REVIEWER, delegatingAuthorityIds: [AUTHORITY] }, AUTHORITY);
act({ type: 'assign_gate', gateId: 'G0', gateVersion: w.gates.G0.version, ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER });
act({ type: 'grant_delegation', delegateId: APPROVER, scopes: ['gate:G0', 'gate:G1'], effectiveFrom: '2026-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', competenceEvidence: 'Synthetic verified expertise', reason: 'Synthetic exact scope' }, AUTHORITY);
const dId = Object.keys(w.delegations)[0];
act({ type: 'accept_delegation', delegationId: dId, declaration: 'Personally accepted' }, APPROVER);
for (const def of taskDefinitions.filter(t => t.stageId === '00')) w.tasks[def.id].status = 'closed';
act({ type: 'submit_gate', gateId: 'G0', gateVersion: w.gates.G0.version, acceptanceConfirmed: true, declaration: 'Personally submitted', evidence: [{ title: 'Reconciliation', url: 'https://example.org/controlled', documentVersion: '1', type: 'QA' }] });
act({ type: 'review_gate', gateId: 'G0', gateVersion: w.gates.G0.version, decision: 'accepted', findings: 'Independently reconciled' }, REVIEWER);
act({ type: 'approve_gate', gateId: 'G0', gateVersion: w.gates.G0.version, declaration: 'Personally approved exact version' }, APPROVER);
const approved = structuredClone(w);
assert(currentGateApproval(approved, 'G0', now, actor(OWNER)));
assert.deepEqual(gateBlockers(approved, 'G0', now, null, actor(OWNER)), []);
const retained = JSON.stringify(approved.gates.G0);
act({ type: 'revoke_delegation', delegationId: dId, reason: 'Authority withdrawn' }, AUTHORITY);
assert(!currentGateApproval(w, 'G0', now, actor(OWNER)));
assert(gateBlockers(w, 'G0', now, null, actor(OWNER)).some(b => b.includes('authority')));
assert.equal(JSON.stringify(w.gates.G0), retained, 'Revocation retains historical gate approval, evidence, actor and snapshots.');
const corruptions = {
  expired: state => { state.delegations[dId].expiresAt = now; },
  missing: state => { delete state.delegations[dId]; },
  unaccepted: state => { state.delegations[dId].acceptedAt = null; },
  future: state => { state.delegations[dId].effectiveFrom = '2098-01-01T00:00:00Z'; },
  'wrong-project': state => { state.delegations[dId].projectId = id(999); },
  'wrong-scope': state => { state.delegations[dId].scopes = ['stage:00']; },
  'wrong-id': state => { state.delegations[dId].id = 'other'; },
  'wrong-actor': state => { state.gates.G0.approval.actorId = OWNER; },
  'stale-version': state => { state.gates.G0.approval.version -= 1; },
  'role-conflict': state => { state.gates.G0.reviewerId = OWNER; },
};
for (const [label, corrupt] of Object.entries(corruptions)) {
  const state = structuredClone(approved); corrupt(state);
  assert(!currentGateApproval(state, 'G0', now, actor(OWNER)), label);
  assert(gateBlockers(state, 'G0', now, null, actor(OWNER)).length, label);
}
const removed = { ...actor(OWNER), projectMemberIds: team.filter(user => user !== APPROVER) };
assert(!currentGateApproval(approved, 'G0', now, removed));
assert(gateBlockers(approved, 'G1', now, null, removed).some(b => b.includes('G0')));
console.log('PASS QA-INT-01: real three-person gate workflow; exact recorded authority; revoked/expired/missing/wrong-scope/project/identity and prior removed signatory block without rewriting history.');

let saved = approved, writes = 0;
const project = { id: PROJECT, name: 'Synthetic project', status: 'active', project_lead_user_id: OWNER, overseeing_senior_ecologist_user_id: REVIEWER };
const q = table => {
  let limit;
  const query = { select() { return query; }, eq() { return query; }, is() { return query; }, in() { return query; }, order() { return query; }, limit(n) { limit = n; return query; }, range() { limit = 200; return query; }, maybeSingle() { return query; }, then(resolve, reject) {
    assert(limit != null, `Bounded ${table} read`);
    const data = table === 'projects' ? project : table === 'project_qa_workspaces' ? saved && { project_id: PROJECT, version: saved.version, workspace: saved } : table === 'project_allocations' ? team.map((staff_user_id, n) => ({ id: id(200+n), staff_user_id })) : [];
    return Promise.resolve({ data, error: null }).then(resolve, reject);
  } }; return query;
};
const access = { user: { id: OWNER }, isAdmin: true, admin: { from: q, auth: { admin: { listUsers: async () => ({ data: { users: team.map(user => ({ id: user, email: `${user}@ecologyconsulting.au`, user_metadata: {} })) } }) } }, rpc: async () => { writes++; return { error: { message: 'Unsupported audited action' } }; } } };
assert.equal(await server.guardQAGate(access, PROJECT, 'G0'), null);
saved = w; assert.equal((await server.guardQAGate(access, PROJECT, 'G0')).status, 409);
saved = null; assert.equal(await server.guardQAGate(access, PROJECT, 'G0'), null);
saved = { ...approved, projectId: id(999) }; assert.equal((await server.guardQAGate(access, PROJECT, 'G0')).status, 409);
saved = approved;
const context = { project, staff: team.map(user => ({ id: user, name: user })), actor: actor(OWNER), now };
const summary = server.qaSummary(approved, context, true);
assert(qaConfigurationSummary(approved, summary).g0Approved);
assert(!qaConfigurationSummary(approved).g0Approved);
assert(qaConfigurationSummary(approved).recordedG0Approval);
assert(!qaConfigurationSummary(approved, server.qaSummary(approved, context, false)).g0Approved);
assert(!qaConfigurationSummary(approved, server.qaSummary(approved, { ...context, actor: removed })).g0Approved);
const identity = { projectId: PROJECT };
const current = qaWorkspaceStateUpdate(null, { projectId: PROJECT, workspace: approved, summary }, identity);
assert.equal(current.summary, summary);
assert.equal(qaWorkspaceStateUpdate(current, { projectId: PROJECT, workspace: { ...approved, version: approved.version - 1 }, summary }, identity), current);
assert.equal(qaWorkspaceStateUpdate(current, { projectId: PROJECT, workspace: null }, identity).summary, null);
console.log('PASS QA-INT-02: exact-version server assessment required, historical fact separate, changed source/removed signer fail closed, summary follows guarded version floor.');

const record = (id, status, dueDate = null) => ({ id, status, version: 3, ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, submission: { version: 3 }, review: { version: 3, decision: 'accepted' }, definition: { id, title: id }, deliverableIds: [], comments: [], dueDate });
const queueState = structuredClone(approved);
queueState.tasks['00.07.08'] = record('00.07.08', 'submitted');
queueState.gates.G0 = record('G0', 'submitted');
queueState.plans.survey = { ...record('survey', 'awaiting_approval'), requirements: [] };
queueState.deliverableQA = { status: 'authorised', version: 1, triggerDecisions: {}, components: { C: { ...record('C', 'submitted'), definition: { title: 'Current undated component' } }, R: { ...record('R', 'submitted'), restricted: true }, S: { ...record('S', 'submitted'), submission: { version: 2 } } }, outputs: { O: { ...record('O', 'submitted', '2026-12-18'), title: 'Current dated output' }, A: record('A', 'awaiting_approval') } };
const rows = qaCurrentActions(queueState, actor(OWNER));
assert.deepEqual(rows.filter(row => row.phase === 'review').map(row => `${row.kind}:${row.id}`).sort(), ['component:C', 'gate:G0', 'output:O']);
assert.equal(rows.filter(row => row.phase === 'review').every(row => row.actorId === REVIEWER && row.version === 3), true);
assert(rows.some(row => row.kind === 'output' && row.id === 'A' && row.actorId === APPROVER));
assert.equal(summariseQA(queueState, now).pendingReviews, 3);
assert.equal(qaCurrentActions(queueState, { ...actor(OWNER), projectMemberIds: [OWNER] }).length, 0);
assert.equal(qaCurrentActions({ ...queueState, release: { status: 'archived' } }).length, 0);
queueState.deliverableQA.status = 'draft';
assert(qaCurrentActions(queueState).some(row => row.kind === 'qa-plan' && row.actorId === OWNER && row.phase === 'completion'));
queueState.deliverableQA.status = 'submitted'; queueState.deliverableQA.submission = { version: 1 };
assert(qaCurrentActions(queueState).some(row => row.kind === 'qa-plan' && row.actorId === REVIEWER && row.phase === 'approval'));
console.log('PASS QA-INT-03: dated/undated component-output, controlled plan-gate and named PM/SE actions retain kinds/IDs/versions/current responsible actor, no mirrors/restricted/stale/archived mutation queue.');

// Actual commit helper recognises the old-RPC deliverable activation dependency.
saved = createQAWorkspace(PROJECT); saved.governance = approved.governance;
await assert.rejects(server.qaCommitAction(access, context, 'admin', { expectedVersion: 0, action: { type: 'generate_deliverable_qa', mappings: [] } }), error => error.code === 'QA_INVALID_INPUT');
const originalFrom = access.admin.from;
access.admin.from = table => table === 'project_deliverables' ? { select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; }, range() { return this; }, then(resolve) { return Promise.resolve({ data: [{ id: id(301), deliverable_type: 'MEMO', title: 'Synthetic output' }], error: null }).then(resolve); } } : originalFrom(table);
await assert.rejects(server.qaCommitAction(access, context, 'admin', { expectedVersion: 0, action: { type: 'generate_deliverable_qa', mappings: [{ id: id(301), type: 'MEMO' }], reason: 'Synthetic plan' } }), error => error.code === 'QA_DELIVERABLE_SCHEMA_REQUIRED' && error.status === 503);
assert.equal(writes, 1);
console.log('PASS PQA-008 retained: actual helper maps old-RPC failure to specific 503, no automatic retry or live service.');

// Fresh in-memory PostgreSQL only; migrations are executed here, never activated.
const db = new PGlite();
try {
  const scaffold = (await read('scripts/check_project_qa_operations.mjs')).match(/await db\.exec\(`([\s\S]*?)`\);/)[1];
  await db.exec(scaffold);
  await db.exec('alter table project_allocations add column id uuid default gen_random_uuid(); create table project_deliverables(id uuid primary key,project_id uuid,deliverable_type text,title text,due_date date,is_active boolean default true);');
  for (const file of ['2026-12-10-project-qa.sql', '2026-12-10-project-qa-operations.sql', '2026-12-10-deliverable-qa.sql', '2026-12-11-integration-qa-current-gates.sql']) await db.exec(await read(`sql/${file}`));
  for (const user of team) await db.query('insert into auth.users(id,email) values($1,$2)', [user, `${user}@ecologyconsulting.au`]);
  await db.query("insert into projects(id,name,status,project_lead_user_id,overseeing_senior_ecologist_user_id,activities_approval_status) values($1,'Offline current-gate fixture','planning',$2,$3,'draft')", [PROJECT, OWNER, REVIEWER]);
  await db.query("update projects set status='active' where id=$1", [PROJECT]);
  for (const user of team) await db.query('insert into project_allocations(project_id,staff_user_id,active) values($1,$2,true)', [PROJECT, user]);
  await db.query('insert into project_qa_workspaces(project_id,version,workspace,updated_by) values($1,$2,$3,$4)', [PROJECT, approved.version, JSON.stringify(approved), OWNER]);
  const persist = state => db.query('update project_qa_workspaces set workspace=$1 where project_id=$2', [JSON.stringify(state), PROJECT]);
  const requireGate = gate => db.query('select public.project_qa_require_gate($1,$2) as workspace limit 1', [PROJECT, gate]);
  await requireGate('G0');
  for (const [label, corrupt] of Object.entries(corruptions)) {
    const state = structuredClone(approved); corrupt(state); await persist(state);
    await assert.rejects(requireGate('G0'), /QA_GATE_BLOCKED/, label);
    await assert.rejects(db.query("update projects set activities_approval_status='approved' where id=$1", [PROJECT]), /QA_GATE_BLOCKED/);
    assert.equal((await db.query('select activities_approval_status from projects where id=$1 limit 1', [PROJECT])).rows[0].activities_approval_status, 'draft');
  }
  const prior = structuredClone(approved);
  prior.gates.G1 = { ...structuredClone(prior.gates.G0), id: 'G1' };
  await persist(prior); await requireGate('G1');
  await db.query('update projects set overseeing_senior_ecologist_user_id=$1 where id=$2', [AUTHORITY, PROJECT]);
  await db.query('update project_allocations set active=false where project_id=$1 and staff_user_id=$2', [PROJECT, REVIEWER]);
  await assert.rejects(requireGate('G1'), /QA_GATE_BLOCKED/);
  assert.equal((await db.query('select workspace from project_qa_workspaces where project_id=$1 limit 1', [PROJECT])).rows[0].workspace.gates.G0.status, 'approved');
  await db.exec('set role authenticated'); await assert.rejects(requireGate('G0'), /permission denied/);
  console.log('PASS offline SQL: current/prior exact recorded gate authority, membership removal, source-trigger rollback, legacy pre-workspace exception and service-only permissions. SQL remains UNAPPLIED.');
} finally { await db.close(); }
console.log('QA integration domain/handler/SQL checks complete. No network, credentials or live database writes.');
