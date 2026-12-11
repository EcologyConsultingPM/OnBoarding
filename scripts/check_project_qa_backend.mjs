import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createQAWorkspace } from '../lib/qa/engine.mjs';

const root = new URL('../', import.meta.url), read = file => readFile(new URL(file, root), 'utf8');
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const engineUrl = pathToFileURL(new URL('../lib/qa/engine.mjs', import.meta.url).pathname).href;
const helperSource = (await read('lib/qa/server.js')).replace("'./engine.mjs'", JSON.stringify(engineUrl)).replace("'./configuration.mjs'", JSON.stringify(new URL('../lib/qa/configuration.mjs', import.meta.url).href));
const helperUrl = url(helperSource);
const helpers = await import(helperUrl);
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const [OWNER, REVIEWER, APPROVER, ADMIN, OUTSIDER] = [1, 2, 3, 4, 5].map(id), PROJECT = id(100);
const users = [OWNER, REVIEWER, APPROVER, ADMIN, OUTSIDER].map((user, index) => ({ id: user, email: `staff${index}@ecologyconsulting.au`, user_metadata: { full_name: `Test staff ${index}` } }));
let currentUser = OWNER, isAdmin = false, member = true, directoryActive = true, schemaPresent = true, portalAllowed = true, saved = null, rpcCount = 0;
let permissionCalls = [], queries = [];
const project = () => ({ id: PROJECT, name: 'Synthetic authorised project', client_name: 'Client', status: 'active', project_lead_user_id: member ? OWNER : OUTSIDER, overseeing_senior_ecologist_user_id: REVIEWER, deleted_at: null });
function query(table) {
  const filters = []; let single = false, limit = null, range = null;
  const q = {
    select(columns) { q.columns = columns; return q; }, eq(k, v) { filters.push(['eq', k, v]); return q; }, is(k, v) { filters.push(['is', k, v]); return q; }, in(k, v) { filters.push(['in', k, v]); return q; }, order() { return q; }, limit(n) { limit = n; return q; }, range(a, b) { range = [a, b]; return q; }, maybeSingle() { single = true; return q; },
    then(resolve, reject) {
      queries.push({ table, columns: q.columns, filters, limit, range });
      let data = [], error = null;
      if (table === 'projects') data = single ? project() : [project()];
      if (table === 'project_allocations') data = member ? [OWNER, REVIEWER, APPROVER].map((user, index) => ({ id: id(index + 20), project_id: PROJECT, staff_user_id: user, role_on_project: 'Team' })) : [];
      if (table === 'project_qa_workspaces') {
        if (!schemaPresent) error = { code: '42P01', message: 'QA table missing' };
        data = saved && !filters.some(([op, key, value]) => key === 'project_id' && value !== PROJECT) ? { project_id: PROJECT, version: saved.version, workspace: saved } : null;
      }
      if (table === 'project_qa_audit') { if (!schemaPresent) error = { code: '42P01' }; data = []; }
      return Promise.resolve({ data, error }).then(resolve, reject);
    },
  }; return q;
}
const access = { get user() { return { id: currentUser, email: users.find(u => u.id === currentUser).email }; }, get isAdmin() { return isAdmin; }, admin: { from: query, auth: { admin: { async listUsers({ page }) { return { data: { users: page === 1 ? users.map(u => ({ ...u, user_metadata: { ...u.user_metadata, staff_directory_active: u.id !== currentUser || directoryActive } })) : [] } }; } } }, async rpc(name, params) { rpcCount += 1; assert.equal(name, 'project_qa_commit'); saved = params.p_workspace; return { data: { workspace: saved, auditEvent: { id: id(200), version: saved.version, action: params.p_audit.action, created_at: new Date().toISOString() } } }; } } };
globalThis.__qaBackendTest = { access, permission: (scopedAccess, resource) => { permissionCalls.push({ isAdmin: scopedAccess.isAdmin, resource }); return portalAllowed ? null : Response.json({ error: 'Portal denied' }, { status: 403 }); } };
let source = await read('app/api/project-qa/route.js');
source = source.replace(/import \{ requireSession \} from '[^']+';/, 'const requireSession = async () => globalThis.__qaBackendTest.access;')
  .replace(/import \{ requirePortalResource \} from '[^']+';/, 'const requirePortalResource = async (access, resource) => globalThis.__qaBackendTest.permission(access, resource);')
  .replace("'../../../lib/qa/engine.mjs'", JSON.stringify(engineUrl))
  .replace("'../../../lib/qa/server'", JSON.stringify(helperUrl));
const api = await import(url(source));
const get = (query = `projectId=${PROJECT}`) => new Request(`https://local.test/api/project-qa?${query}`, { headers: { authorization: 'Bearer local-test-session' } });
const post = (body, query = '') => new Request(`https://local.test/api/project-qa?${query}`, { method: 'POST', headers: { authorization: 'Bearer local-test-session' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
let unauthenticated = await api.GET(new Request('https://local.test/api/project-qa')); assert.equal(unauthenticated.status, 401); assert.equal((await unauthenticated.json()).code, 'QA_UNAUTHENTICATED'); assert.equal(unauthenticated.headers.get('Cache-Control'), 'private, no-store, max-age=0');
let response = await api.GET(get()); assert.equal(response.headers.get('Vary'), 'Authorization'); assert.equal(response.status, 200);
let payload = await response.json(); assert.equal(payload.workspace.version, 0); assert.equal(payload.workspace.projectId, PROJECT); assert.equal(rpcCount, 0, 'GET must never initialize persistence.'); assert.equal(payload.capabilities.audience, 'staff');
assert.ok(queries.every(q => q.limit !== null || q.range !== null), 'Every database query is explicitly bounded.');
portalAllowed = false; assert.equal((await api.GET(get())).status, 403); portalAllowed = true;
directoryActive = false; assert.equal((await api.GET(get())).status, 403); directoryActive = true;
member = false; assert.equal((await api.GET(get())).status, 403); member = true;
schemaPresent = false; response = await api.GET(get()); assert.equal(response.status, 503); assert.equal((await response.json()).code, 'QA_SCHEMA_REQUIRED'); schemaPresent = true;
assert.equal((await api.POST(post('{'))).status, 400);
assert.equal((await api.POST(post({ projectId: 'invalid', expectedVersion: 0, action: {} }))).status, 400);
assert.equal((await api.POST(post({ projectId: PROJECT, expectedVersion: 0, actorId: ADMIN, action: { type: 'raise_issue' } }))).status, 400);
assert.equal((await api.POST(post({ projectId: PROJECT, expectedVersion: 2, action: { type: 'raise_issue' } }))).status, 409);
saved = createQAWorkspace(PROJECT); saved.governance = { projectManagerId: REVIEWER, seniorEcologistId: OWNER, assessorId: APPROVER, delegatingAuthorityIds: [] };
saved.plans.survey = { id: 'survey', status: 'approved', version: 2, requirementsVersion: 4, requirements: [
  { userId: REVIEWER, activityId: 'flora', readiness: { planVersion: 2, competenceExpiresAt: '2099-12-31T00:00:00.000Z', competenceEvidence: 'PRIVATE_COMPETENCE_RECORD', whs: true, access: true, equipment: true, emergency: true } },
  { userId: REVIEWER, activityId: 'fauna', readiness: { planVersion: 2, competenceExpiresAt: '2000-01-01T00:00:00.000Z', competenceEvidence: 'PRIVATE_EXPIRED_RECORD', whs: true, access: true, equipment: true, emergency: true } },
  { userId: REVIEWER, activityId: 'bat', readiness: null },
] };
saved.tasks['00.04.03'].evidence = [{ id: 'private', url: 'https://example.org/PRIVATE_FINANCE', title: 'PRIVATE_FINANCE', documentVersion: '1', classification: 'restricted' }];
saved.tasks['00.04.03'].comments = [{ text: 'PRIVATE_FINANCE' }]; saved.gates.G0.snapshots.push({ evidence: [{ id: 'private-gate', url: 'https://example.org/PRIVATE_FINANCE', title: 'PRIVATE_FINANCE', documentVersion: '1', classification: 'restricted' }] });
response = await api.GET(get()); payload = await response.json(); assert.ok(!JSON.stringify(payload).includes('PRIVATE_FINANCE'));
assert.equal(payload.capabilities.canAllocate, false, 'Legacy project lead is not the QA allocator when governance names another Project Manager.');
const staffReadiness = payload.workspace.plans.survey.requirements;
assert.deepEqual(staffReadiness.map(r => r.readinessStatus.competenceStatus), ['current', 'expired', 'outstanding']);
assert.equal(staffReadiness[0].readinessStatus.currentPlanVersion, 2); assert.equal(staffReadiness[0].readinessStatus.readinessPlanVersion, 2);
assert.equal(staffReadiness[0].readinessStatus.requirementsVersion, 4); assert.deepEqual(staffReadiness[0].readinessStatus.flags, { whs: true, access: true, equipment: true, emergency: true });
assert.equal(staffReadiness[2].readinessStatus.outstanding, true);
assert.ok(!JSON.stringify(payload).includes('PRIVATE_COMPETENCE_RECORD')); assert.ok(!JSON.stringify(payload).includes('PRIVATE_EXPIRED_RECORD')); assert.ok(!JSON.stringify(payload).includes('2099-12-31T00:00:00.000Z'));
assert.ok(payload.staff.every(person => !person.email && !person.phone));
assert.equal(payload.workspace.gates.G0.restricted, undefined, 'Internal G0 reconciliation remains visible.');
saved.gates.G0.submission = { evidence: [{ classification: 'restricted' }] };
assert.equal((await api.POST(post({ projectId: PROJECT, expectedVersion: 0, action: { type: 'review_gate', gateId: 'G0', gateVersion: saved.gates.G0.version, decision: 'accepted', findings: 'Attempt inaccessible signoff' } }))).status, 403); saved.gates.G0.submission = null;
isAdmin = true;
response = await api.GET(get(`projectId=${PROJECT}&audience=staff`)); payload = await response.json(); assert.equal(payload.capabilities.audience, 'staff'); assert.ok(!JSON.stringify(payload).includes('PRIVATE_FINANCE')); assert.equal(permissionCalls.at(-1).isAdmin, false); assert.equal(permissionCalls.at(-1).resource, 'staff.qa');
response = await api.GET(get()); payload = await response.json(); assert.equal(payload.capabilities.audience, 'admin'); assert.ok(JSON.stringify(payload).includes('PRIVATE_FINANCE')); assert.equal(permissionCalls.at(-1).resource, 'admin.projects.qa');
currentUser = ADMIN;
assert.equal((await api.GET(get(`projectId=${PROJECT}&audience=staff`))).status, 403, 'Admin staff audience cannot view unrelated projects.');
assert.equal((await api.POST(post({ projectId: PROJECT, expectedVersion: saved.version, audience: 'staff', action: { type: 'set_governance', projectManagerId: OWNER, seniorEcologistId: REVIEWER } }))).status, 403);
currentUser = REVIEWER; response = await api.GET(get()); payload = await response.json(); assert.equal(payload.capabilities.canAllocate, true, 'Governance Project Manager receives allocation capability.');
currentUser = OWNER; isAdmin = false;
response = await api.POST(post({ projectId: PROJECT, expectedVersion: saved.version, action: { type: 'raise_issue', issueId: 'local', title: 'Synthetic observation', severity: 'minor', stageId: '01' } })); assert.equal(response.status, 200); payload = await response.json(); assert.equal(payload.workspace.version, 1); assert.equal(payload.capabilities.canAllocate, false); assert.equal(rpcCount, 1); assert.equal(payload.auditEvent.version, 1);
response = await api.POST(post({ projectId: PROJECT, expectedVersion: 0, action: { type: 'raise_issue' } })); assert.equal(response.status, 409); assert.equal(rpcCount, 1);
assert.equal(await helpers.guardQAGate(access, PROJECT, 'G0') instanceof Response, true); saved = null; assert.equal(await helpers.guardQAGate(access, PROJECT, 'G0'), null); schemaPresent = false; assert.equal(await helpers.guardQAGate(access, PROJECT, 'G0'), null);
assert.equal((await api.GET(get('limit=51'))).status, 400);
schemaPresent = true; currentUser = ADMIN; isAdmin = true;
response = await api.POST(post({ projectId: PROJECT, expectedVersion: 0, action: { type: 'set_governance', projectType: 'NON_BAM', projectManagerId: OWNER, seniorEcologistId: REVIEWER, assessorId: APPROVER, delegatingAuthorityIds: [] } }));
assert.equal(response.status, 200); payload = await response.json(); assert.equal(payload.workspace.projectType, 'NON_BAM', 'Initial NON_BAM configuration succeeds through the actual API path when no workspace exists.'); assert.equal(rpcCount, 2);
response = await api.POST(post({ projectId: PROJECT, expectedVersion: 1, action: { type: 'set_governance', projectType: 'BDAR', projectManagerId: OWNER, seniorEcologistId: REVIEWER } }));
assert.equal(response.status, 409, 'Project type cannot be changed after the initial workspace commit.'); assert.equal(saved.projectType, 'NON_BAM'); assert.equal(rpcCount, 2);
delete globalThis.__qaBackendTest;
console.log('Project QA backend real-route tests passed: verified actor context; bounded queries; read-only GET; missing schema 503; portal denial; active directory/project scope; staff-mode administrator isolation; privacy-safe readiness; authoritative governance allocation; financial evidence/audit redaction; API-backed initial NON_BAM configuration and post-save template immutability; no identity injection; CAS; service RPC receipt; legacy preactivation gate guard.');
