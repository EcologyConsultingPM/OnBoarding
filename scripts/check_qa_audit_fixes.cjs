// Focused offline portal-audit regressions. Synthetic records and stubs only.
// No browser, credentials, live API/database, file mutation, full test or build.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');
const React = require('react');
const render = require('react-dom/server').renderToStaticMarkup;
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const dataUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [OWNER, REVIEWER, APPROVER, ADMIN, OUTSIDER, FIELD] = [1, 2, 3, 4, 5, 6].map(id);
const PROJECT = id(100), ACTIVITY = id(200), DELIVERABLE = id(300);
const NOW = '2026-12-10T06:00:00.000Z';
const EXPIRY = '2099-12-31T00:00:00.000Z';
let checks = 0;
function check(condition, message) { assert.ok(condition, message); checks++; console.log('PASS', message); }
let hookIndex = 0, hookOverrides = {}, hookUpdates = [], hookStates = [], effects = [], refs = [];
const reactMock = { ...React,
  useState(initial) { const index = hookIndex++; const value = Object.hasOwn(hookOverrides, index) ? hookOverrides[index] : typeof initial === 'function' ? initial() : initial; hookStates[index] = value; return [value, update => hookUpdates.push({ index, update })]; },
  useRef(initial) { const ref = { current: initial }; refs.push(ref); return ref; },
  useEffect(effect) { effects.push(effect); },
  useCallback(fn) { return fn; }, useMemo(fn) { return fn(); }
};
function resetHooks(overrides = {}) { hookIndex = 0; hookOverrides = overrides; hookUpdates = []; hookStates = []; effects = []; refs = []; }
function compile(file, overrides = {}, suffix = '') {
  const filename = path.join(root, file), m = new Module(filename, module);
  m.filename = filename; m.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = m.require.bind(m);
  m.require = spec => {
    if (Object.hasOwn(overrides, spec)) return overrides[spec];
    if (spec.startsWith('@babel/runtime/')) return original('next/dist/compiled/' + spec);
    if (spec.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
    return original(spec);
  };
  m._compile(babel.transformSync(read(file) + suffix, { presets: [['next/babel', { 'preset-env': { modules: 'commonjs' } }]], filename, babelrc: false, configFile: false }).code, filename);
  return m.exports;
}
function findElement(node, predicate) {
  if (!node) return null;
  if (Array.isArray(node)) { for (const child of node) { const found = findElement(child, predicate); if (found) return found; } return null; }
  if (predicate(node)) return node;
  return typeof node === 'object' ? findElement(node.props?.children, predicate) : null;
}
function database(tables, errors = {}) {
  const queries = [];
  const admin = { from(table) {
    const filters = []; let columns, range, limit, single = false;
    const q = {
      select(value) { columns = value; return q; },
      eq(key, value) { filters.push(['eq', key, value]); return q; },
      neq(key, value) { filters.push(['neq', key, value]); return q; },
      is(key, value) { filters.push(['is', key, value]); return q; },
      in(key, value) { filters.push(['in', key, value]); return q; },
      order() { return q; }, limit(value) { limit = value; return q; },
      range(start, end) { range = [start, end]; return q; }, maybeSingle() { single = true; return q; },
      then(resolve, reject) {
        queries.push({ table, columns, filters, limit, range });
        let rows = (tables[table] || []).filter(row => filters.every(([op, key, value]) => op === 'in' ? value.includes(row[key]) : op === 'neq' ? row[key] !== value : op === 'is' && value === null ? row[key] == null : row[key] === value));
        if (range) rows = rows.slice(range[0], range[1] + 1); else if (limit != null) rows = rows.slice(0, limit);
        return Promise.resolve({ data: single ? rows[0] || null : rows, error: errors[table] || null }).then(resolve, reject);
      }
    }; return q;
  }, rpc() { throw new Error('Unexpected persistence call in an offline GET regression.'); } };
  return { admin, queries };
}
async function main() {
  const engineURL = pathToFileURL(path.join(root, 'lib/qa/engine.mjs')).href;
  const engine = await import(engineURL);
  const server = await import(dataUrl(read('lib/qa/server.js').replace("'./engine.mjs'", JSON.stringify(engineURL)).replace("'./configuration.mjs'", JSON.stringify(pathToFileURL(path.join(root, 'lib/qa/configuration.mjs')).href))));
  const team = [OWNER, REVIEWER, APPROVER, ADMIN, FIELD];
  const actor = who => ({ id: who, isAdmin: who === ADMIN, projectMemberIds: team, activeUserIds: team });
  let privateState = engine.createQAWorkspace(PROJECT);
  privateState.governance = { projectManagerId: OWNER, seniorEcologistId: REVIEWER, assessorId: APPROVER, delegatingAuthorityIds: [ADMIN] };
  const change = (state, action, who = OWNER) => engine.applyQAAction(state, action, actor(who), NOW).newState;
  privateState = change(privateState, { type: 'create_plan', planId: 'survey', title: 'Synthetic field event', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, evidence: [{ title: 'Test-only plan reference', url: 'https://example.org/synthetic-plan', documentVersion: '1', type: 'document' }] });
  privateState = change(privateState, { type: 'set_plan_requirements', planId: 'survey', planVersion: privateState.plans.survey.version, requirements: [{ userId: FIELD, activityId: 'flora' }], reason: 'Synthetic personnel allocation' });
  const verify = declaration => ({ type: 'verify_readiness', planId: 'survey', planVersion: privateState.plans.survey.version, userId: FIELD, activityId: 'flora', competenceExpiresAt: EXPIRY, competenceEvidence: `PRIVATE_EVIDENCE_${declaration}`, declaration, whs: true, access: true, equipment: true, emergency: true });
  privateState = change(privateState, verify('PRIVATE_REPLACED_DECLARATION'), REVIEWER);
  privateState = change(privateState, verify('PRIVATE_CURRENT_DECLARATION'), REVIEWER);
  const current = structuredClone(privateState.plans.survey.requirements);
  current[0].privateFutureField = 'PRIVATE_UNKNOWN_REQUIREMENT_FIELD';
  privateState.plans.survey.requirements = current;
  privateState.plans.survey.requirementsHistory.push({ at: NOW, actorId: OWNER, requirements: structuredClone(current) });
  privateState.plans.survey.invalidationHistory = [{ at: NOW, actorId: OWNER, priorVersion: privateState.plans.survey.version, requirements: structuredClone(current) }];
  privateState.gates.G1.releases.push({ planId: 'survey', planVersion: privateState.plans.survey.version, gateVersion: 1, at: NOW, readiness: structuredClone(current), acknowledgements: [] });
  privateState.gates.G1.snapshots.push({ releases: structuredClone(privateState.gates.G1.releases) });
  privateState.release.history.push({ kind: 'release_reopened', snapshot: { requirements: structuredClone(current), planVersion: privateState.plans.survey.version } });
  const beforePrivate = JSON.stringify(privateState);
  const publicState = server.qaPublicWorkspace(privateState, 'staff', NOW), publicJSON = JSON.stringify(publicState);
  check(!publicJSON.includes('PRIVATE_') && !publicJSON.includes(EXPIRY), 'integration-6: current, replaced, historical, invalidated and G1/release snapshot privacy markers are withheld');
  const req = publicState.plans.survey.requirements[0];
  assert.deepEqual(Object.keys(req).sort(), ['activityId', 'readinessStatus', 'userId']);
  check(req.readinessStatus.current && req.readinessStatus.currentPlanVersion === privateState.plans.survey.version && req.readinessStatus.requirementsVersion === privateState.plans.survey.requirementsVersion, 'integration-6: current status, person/activity identity and exact requirement versions survive the allowlist');
  check(publicState.gates.G1.releases[0].readiness[0].readinessStatus.current && publicState.plans.survey.invalidationHistory[0].requirements[0].readinessStatus.current, 'integration-6: historic releases retain safe computed status without raw readiness/history');
  check(!Object.hasOwn(req, 'readiness') && !Object.hasOwn(req, 'readinessHistory') && server.qaPublicWorkspace(privateState, 'admin', NOW) === privateState && beforePrivate === JSON.stringify(privateState), 'integration-6: admin originals and supplied state remain unchanged');
  const expiryState = structuredClone(privateState);
  expiryState.plans.survey.requirements[0].readiness.competenceExpiresAt = NOW;
  check(server.qaPublicWorkspace(expiryState, 'staff', NOW).plans.survey.requirements[0].readinessStatus.expired, 'integration-6: expiry-boundary readiness remains expired, not current');
  expiryState.plans.survey.requirements[0].readiness.planVersion -= 1;
  check(server.qaPublicWorkspace(expiryState, 'staff', NOW).plans.survey.requirements[0].readinessStatus.outstanding, 'integration-6: stale plan readiness remains outstanding');

  const project = { id: PROJECT, name: 'Synthetic project', client_name: 'Synthetic client', client_contact: 'Saved external contact', sharepoint_link: 'https://example.sharepoint.com/sites/synthetic', sharepoint_label: 'Controlled project folder', status: 'active', deleted_at: null, project_lead_user_id: OWNER, overseeing_senior_ecologist_user_id: REVIEWER };
  const savedDeliverable = { id: DELIVERABLE, project_id: PROJECT, deliverable_type: 'MEMO', title: 'Saved memorandum', due_date: '2026-12-18', is_active: true };
  const sourceState = engine.createQAWorkspace(PROJECT, 'NON_BAM');
  sourceState.governance = { ...privateState.governance };
  for (const definition of engine.taskDefinitions.filter(item => item.stageId === '00')) Object.assign(sourceState.tasks[definition.id], { status: 'closed', ownerId: OWNER, reviewerId: REVIEWER });
  Object.assign(sourceState.gates.G0, { status: 'approved', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, approvedAt: NOW, approval: { version: sourceState.gates.G0.version, actorId: APPROVER, at: NOW } });
  const gateDelegation = { id: 'test-gate-delegation', projectId: PROJECT, delegateId: APPROVER, scopes: ['gate:G0'], acceptedAt: NOW, effectiveFrom: '2026-01-01T00:00:00Z', expiresAt: EXPIRY, revokedAt: null };
  sourceState.delegations[gateDelegation.id] = gateDelegation; sourceState.gates.G0.approval.delegation = gateDelegation;
  const delegation = { id: 'test-plan-delegation', projectId: PROJECT, delegateId: REVIEWER, scopes: ['qa-plan'], acceptedAt: NOW, effectiveFrom: '2026-01-01T00:00:00Z', expiresAt: EXPIRY, revokedAt: null };
  sourceState.delegations[delegation.id] = delegation;
  sourceState.deliverableQA = { version: 1, status: 'authorised', triggerDecisions: {}, components: {}, outputs: {}, deliverables: [], history: [], sourceDeliverables: [{ id: DELIVERABLE, type: 'MEMO', title: savedDeliverable.title, dueDate: savedDeliverable.due_date }], authorisation: { version: 1, actorId: REVIEWER, at: NOW, delegation } };
  const context = { project, staff: team.map(id => ({ id, name: `Synthetic ${id}` })), actor: actor(OWNER), now: NOW };
  check(server.qaSummary(sourceState, context, true).gates.find(gate => gate.id === 'G0').ready, 'integration-8: retained authorised plan with current source has otherwise-ready G0');
  const tables = { projects: [project], project_allocations: team.map((staff_user_id, index) => ({ id: id(400 + index), project_id: PROJECT, staff_user_id, role_on_project: 'Team', active: true })), project_activities: [], project_activity_assignees: [], project_qa_workspaces: [{ project_id: PROJECT, version: sourceState.version, workspace: sourceState }], project_qa_audit: [], project_deliverables: [savedDeliverable] };
  const db = database(tables), access = { user: { id: OWNER }, isAdmin: true, admin: db.admin };
  let response = await server.qaProjectResponse(access, context, 'staff', sourceState);
  check(response.deliverableSourceCurrent && response.summary.gates.find(gate => gate.id === 'G0').ready, 'integration-8: selected current-source response remains gate-ready');
  tables.project_deliverables = [{ ...savedDeliverable, title: 'Changed saved memorandum' }];
  response = await server.qaProjectResponse(access, context, 'staff', sourceState);
  check(response.deliverableSourceCurrent === false && response.summary.gates.every(gate => !gate.ready && gate.blockers.some(reason => /Saved deliverables changed/.test(reason))), 'integration-8: selected changed-source response blocks every current gate readiness summary');
  check(response.workspace.gates.G0.status === 'approved' && response.summary.gates.find(gate => gate.id === 'G0').status === 'approved', 'integration-8: historical recorded approval status is preserved');
  const portfolio = await server.qaPortfolio(access, 'admin', context.staff, NOW);
  check(portfolio.projects[0].deliverableSourceCurrent === false && portfolio.projects[0].summary.gates.every(gate => !gate.ready), 'integration-8: portfolio reads saved source and reports the same blocked gate readiness');
  check(['client_contact', 'sharepoint_link', 'sharepoint_label'].every(field => server.QA_PROJECT_COLUMNS.split(',').includes(field)), 'PQA-006: protected project projection selects actual saved contact and folder fields');
  check(db.queries.every(query => query.limit != null || query.range), 'integration-8: source-summary reads stay explicitly bounded');

  const privacyDB = database({ ...tables, project_qa_workspaces: [{ project_id: PROJECT, version: privateState.version, workspace: privateState }] });
  privacyDB.admin.auth = { admin: { listUsers: async () => ({ data: { users: team.map(person => ({ id: person, email: `${person}@ecologyconsulting.au`, user_metadata: { full_name: `Synthetic staff ${person}` } })) } }) } };
  const privacyAccess = { user: { id: OWNER }, isAdmin: true, admin: privacyDB.admin };
  const protectedQA = compile('app/api/project-qa/route.js', {
    '../../../lib/serverAuth': { requireSession: async () => privacyAccess },
    '../../../lib/portalVisibility': { requirePortalResource: async (scoped, resource) => { assert.equal(scoped.isAdmin, false); assert.equal(resource, 'staff.qa'); return null; } },
    '../../../lib/qa/engine.mjs': engine, '../../../lib/qa/server': server
  });
  const privacyResponse = await protectedQA.GET(new Request(`https://offline.test/api/project-qa?projectId=${PROJECT}&audience=staff`, { headers: { authorization: 'Bearer synthetic-offline-only' } }));
  const privacyPayload = await privacyResponse.json();
  check(privacyResponse.status === 200 && !JSON.stringify(privacyPayload).includes('PRIVATE_') && privacyResponse.headers.get('Cache-Control').includes('no-store'), 'integration-6: actual protected GET with staff-mode administrator withholds every retained personnel marker');
  // A small projection isolates privacy from the separately owned full-model PDF size regression.
  // All retained readiness/history/release locations are kept; unrelated legacy tasks are omitted only in this test fixture.
  const privacyPDFSnapshot = structuredClone(privacyPayload);
  privacyPDFSnapshot.workspace.tasks = {};
  privacyPDFSnapshot.workspace.gates = { G1: privacyPDFSnapshot.workspace.gates.G1 };
  const pdf = compile('lib/qa/pdf.js', { './engine.mjs': engine });
  const privacyPDF = await pdf.buildProjectQAPdf(privacyPDFSnapshot, { generatedAt: NOW });
  const pdfText = require('node:child_process').execFileSync('pdftotext', ['-layout', '-', '-'], { input: Buffer.from(privacyPDF), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  check(!pdfText.includes('PRIVATE_') && !pdfText.includes(EXPIRY), 'integration-6: compact real staff PDF with current/history/invalidation/G1 snapshots excludes private markers');
  check(/competence\s+status\s*:\s*current/i.test(pdfText), 'integration-6: compact staff PDF keeps safe current competence status');

  let routeAccess;
  const route = compile('app/api/projects/[projectId]/deliverables/route.js', {
    '../../../../../lib/serverAuth': { requireSession: async () => routeAccess, serverError: () => Response.json({ error: 'Safe synthetic server failure' }, { status: 500 }) },
    '../../../../../lib/ecologicalWbs': { activityDetail() {}, activityHours() {}, wbsForDeliverable() {} },
    '../../../../../lib/projectWorkCategories': { STANDARD_WORK_CATEGORIES: [] }
  });
  async function readDeliverables({ isAdmin = false, audience = '', allocations = [], assignments = [], activities = [], status = 'active', deleted = false, assignmentError = null, user = OWNER } = {}) {
    const fixture = database({ projects: [{ ...project, status, deleted_at: deleted ? NOW : null }], project_allocations: allocations, project_activity_assignees: assignments, project_activities: activities, project_deliverables: [savedDeliverable] }, assignmentError ? { project_activity_assignees: assignmentError } : {});
    routeAccess = { user: { id: user }, isAdmin, admin: fixture.admin };
    const result = await route.GET(new Request(`https://offline.test/api/projects/${PROJECT}/deliverables${audience ? '?audience=' + audience : ''}`), { params: { projectId: PROJECT } });
    const queriedDeliverables = fixture.queries.some(query => query.table === 'project_deliverables');
    if (result.status !== 200) check(!queriedDeliverables, 'PQA-001: denied project access never reaches deliverable selection');
    return result;
  }
  check((await readDeliverables()).status === 403, 'PQA-001: unallocated authenticated account is denied');
  const accepted = { id: id(450), activity_id: ACTIVITY, staff_user_id: OWNER, acceptance_status: 'accepted', removed_at: null };
  const activeActivity = { id: ACTIVITY, project_id: PROJECT, is_active: true, staff_user_id: OUTSIDER, acceptance_status: 'awaiting_response' };
  check((await readDeliverables({ assignments: [accepted], activities: [activeActivity] })).status === 200, 'PQA-001: accepted assignee can read active-project deliverables');
  for (const assignment of [{ ...accepted, acceptance_status: 'awaiting_response' }, { ...accepted, removed_at: NOW }]) check((await readDeliverables({ assignments: [assignment], activities: [activeActivity] })).status === 403, 'PQA-001: pending or removed assignee is denied');
  check((await readDeliverables({ activities: [{ ...activeActivity, staff_user_id: OWNER, acceptance_status: 'accepted' }] })).status === 403, 'PQA-001: live join table prevents scalar-parent acceptance bypass');
  check((await readDeliverables({ activities: [{ ...activeActivity, staff_user_id: OWNER, acceptance_status: 'accepted' }], assignmentError: { code: '42P01' } })).status === 200, 'PQA-001: pre-migration scalar accepted assignment fallback remains supported');
  check((await readDeliverables({ assignments: [accepted], activities: [{ ...activeActivity, project_id: id(101) }] })).status === 403, 'PQA-001: accepted assignment to another project is denied');
  check((await readDeliverables({ isAdmin: true, audience: 'staff', user: ADMIN })).status === 403, 'PQA-001: administrator using staff audience cannot bypass accepted membership');
  check((await readDeliverables({ isAdmin: true, audience: 'staff', assignments: [{ ...accepted, staff_user_id: ADMIN }], activities: [activeActivity], user: ADMIN })).status === 200, 'PQA-001: accepted staff-mode administrator remains authorised');
  check((await readDeliverables({ isAdmin: true, user: ADMIN })).status === 200, 'PQA-001: authorised administrator audience remains supported');
  check((await readDeliverables({ isAdmin: true, deleted: true })).status === 404 && (await readDeliverables({ status: 'planning', assignments: [accepted], activities: [activeActivity] })).status === 404, 'PQA-001: deleted projects and non-active staff projects are excluded');
  check((await readDeliverables({ allocations: [{ id: id(460), project_id: PROJECT, staff_user_id: OWNER, active: true }] })).status === 200, 'PQA-001: active project allocation remains authorised');

  const ui = compile('components/DeliverableQAWorkspace.js');
  const uiUnit = compile('components/DeliverableQAWorkspace.js', { react: reactMock });
  const comment = { id: 'COMMENT-1', text: 'Synthetic review comment', blocking: true, version: 2, actorId: REVIEWER, at: NOW, resolvedAt: null, verifiedAt: null };
  const item = { id: 'COMPONENT-1', version: 3, status: 'amendments_required', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, dueDate: '2026-12-18', evidence: [], comments: [comment], history: [], snapshots: [], definition: { id: 'B.test', title: 'Synthetic technical check' }, deliverableIds: [DELIVERABLE] };
  const uiState = { projectId: PROJECT, governance: {}, release: { status: 'draft' }, delegations: {}, deliverableQA: { version: 1, status: 'authorised', deliverables: [], triggerDecisions: {}, components: { 'COMPONENT-1': item }, outputs: {} } };
  const actions = ['add_qa_comment', 'resolve_qa_comment', 'verify_qa_comment'];
  const capabilities = who => ({ actorId: who, supportedActions: actions });
  const permissions = (who, selectedComment = comment, extra = {}) => ui.qaCommentPermissions({ workspace: uiState, record: item, comment: selectedComment, userId: who, capabilities: capabilities(who), ...extra });
  check(permissions(REVIEWER).add && !permissions(OWNER).add && !permissions(ADMIN).add, 'PQA-004: only named independent reviewer can add comments');
  check(permissions(OWNER).resolve && !permissions(REVIEWER).resolve && !permissions(ADMIN).resolve, 'PQA-004: only named owner can resolve retained open comments');
  const resolved = { ...comment, resolvedAt: NOW, resolution: 'Synthetic owner amendment' };
  check(permissions(REVIEWER, resolved).verify && !permissions(OWNER, resolved).verify && !permissions(ADMIN, resolved).verify && !permissions(REVIEWER).verify, 'PQA-004: verification requires independent reviewer and prior owner resolution');
  for (const extra of [{ readOnly: true }, { capabilities: capabilities(OUTSIDER) }, { capabilities: { actorId: REVIEWER, supportedActions: [] } }, { record: { ...item, restricted: true } }, { workspace: { ...uiState, release: { status: 'archived' } } }]) check(!permissions(REVIEWER, resolved, extra).add && !permissions(REVIEWER, resolved, extra).verify, 'PQA-004: read-only, identity, capability, restriction and archive boundaries fail closed');
  check(!permissions(REVIEWER, { ...resolved, verifiedAt: NOW }).verify, 'PQA-004: verified comment cannot be closed a second time');
  for (const kind of ['component', 'output']) for (const mode of ['add', 'resolve', 'verify']) {
    resetHooks({ 0: { text: 'Added comment', blocking: false, resolution: 'Owner amendment', findings: 'Independent closure findings' } });
    let payload;
    const form = uiUnit.QACommentActionForm({ mode, kind, record: { ...item, comments: [resolved] }, comment: mode === 'add' ? null : resolved, onSubmit: async value => { payload = value; return true; } });
    await form.props.onSubmit({ preventDefault() {} });
    check(payload?.type === `${mode}_qa_comment` && payload.itemVersion === item.version && payload[`${kind}Id`] === item.id && !Object.hasOwn(payload, `${kind === 'component' ? 'output' : 'component'}Id`), `PQA-004: ${kind} ${mode} emits exact item target/version`);
    check(mode === 'add' ? payload.blocking === false && !Object.hasOwn(payload, 'commentId') : payload.commentId === resolved.id, `PQA-004: ${kind} ${mode} carries exact comment identity or blocking choice`);
  }
  resetHooks({ 0: { findings: 'Premature verification' } }); let premature = 0;
  await uiUnit.QACommentActionForm({ mode: 'verify', kind: 'component', record: item, comment, onSubmit: async () => premature++ }).props.onSubmit({ preventDefault() {} });
  check(premature === 0, 'PQA-004: verification form rejects missing owner resolution before callback');
  const displayState = structuredClone(uiState);
  displayState.deliverableQA.components['COMPONENT-1'].comments = [{ ...resolved, verifiedAt: NOW, verification: 'CURRENT_VERIFICATION_DISPLAY', findings: 'LEGACY_FINDINGS_NOT_PREFERRED' }];
  const uiProps = { workspace: displayState, userId: REVIEWER, capabilities: capabilities(REVIEWER), onAction: async () => true };
  let html = render(React.createElement(ui.default, uiProps));
  check(html.includes('Verification: CURRENT_VERIFICATION_DISPLAY') && !html.includes('Verification: LEGACY_FINDINGS_NOT_PREFERRED') && html.includes('Add review comment'), 'PQA-004: actual SSR prefers stored verification and exposes reviewer add form');
  displayState.deliverableQA.components['COMPONENT-1'].comments[0].verification = null;
  check(render(React.createElement(ui.default, { ...uiProps, readOnly: true })).includes('Verification: LEGACY_FINDINGS_NOT_PREFERRED'), 'PQA-004: legacy findings display fallback is retained');
  check(!render(React.createElement(ui.default, { ...uiProps, readOnly: true })).includes('<form'), 'PQA-004: read-only workspace has no comment mutation forms');

  const dashboard = compile('components/ProjectQADashboard.js', { react: reactMock, '../lib/AuthProvider': { useAuth: () => ({ session: { user: { id: OWNER }, access_token: 'synthetic-never-sent' } }) }, './DeliverableQAWorkspace': ui });
  const dateState = structuredClone(uiState);
  dateState.deliverableQA.components = Object.fromEntries(['assigned', 'submitted', 'awaiting_approval'].map((status, index) => [`C-${index}`, { ...item, id: `C-${index}`, status }]));
  dateState.deliverableQA.components.restricted = { ...item, id: 'C-RESTRICTED', definition: { id: 'A1.test', title: 'PRIVATE_BUDGET_TITLE' }, restricted: true };
  dateState.deliverableQA.outputs = { [DELIVERABLE]: { ...item, id: DELIVERABLE, title: 'Synthetic output date', status: 'resubmitted' } };
  const dateEvents = dashboard.deliverableQADates(dateState, who => `PERSON:${who}`, true);
  assert.deepEqual(dateEvents.slice(0, 3).map(event => event.personId), [OWNER, REVIEWER, APPROVER]);
  check(dateEvents.length === 5 && dateEvents[4].personId === REVIEWER && !JSON.stringify(dateEvents).includes('PRIVATE_BUDGET_TITLE'), 'PQA-005: component/output dates show current completion/review/approval responsibility and safe commercial metadata');
  check(!dateEvents.some(event => Object.keys(event).some(key => /hours|capacity|allocation/i.test(key))), 'PQA-005: dates add no capacity or allocation hours');
  assert.deepEqual(dashboard.qaDateFocusTarget(dateEvents[0], dateState), { kind: 'component', id: 'C-0' });
  assert.deepEqual(dashboard.qaDateFocusTarget(dateEvents[4], dateState), { kind: 'output', id: DELIVERABLE });
  check(dashboard.qaDateFocusTarget({ componentId: 'unknown' }, dateState) === null && dashboard.qaDateFocusTarget({ outputId: 'constructor' }, dateState) === null, 'PQA-005: exact date focus targets reject missing and inherited record identities');
  resetHooks();
  const preview = { readOnly: true, initialWorkspace: { ...engine.createQAWorkspace(PROJECT), deliverableQA: dateState.deliverableQA }, initialProject: project };
  dashboard.default(preview);
  const tabHook = hookStates.indexOf('dashboard');
  resetHooks({ [tabHook]: 'dates' });
  const tree = dashboard.default(preview);
  const dateButton = findElement(tree, node => node.type === 'button' && node.props.children === 'Synthetic output date');
  check(Boolean(dateButton), 'PQA-005: actual dashboard dates tab renders output deadline button');
  dateButton.props.onClick();
  const focusUpdate = hookUpdates.find(entry => typeof entry.update === 'function' && entry.update(null)?.kind === 'output');
  check(focusUpdate?.update(null).id === DELIVERABLE && !hookUpdates.some(entry => entry.update?.kind === 'event'), 'PQA-005: date click requests output focus instead of generic event drawer');
  resetHooks();
  html = render(React.createElement(dashboard.default, preview));
  check(html.includes('Saved external contact') && html.includes('href="https://example.sharepoint.com/sites/synthetic"') && html.includes('Controlled project folder'), 'PQA-006: actual dashboard SSR displays saved client_contact, sharepoint_link and sharepoint_label');
  resetHooks();
  html = render(React.createElement(dashboard.default, { ...preview, initialProject: { ...project, sharepoint_link: 'https://user:password@example.org/private' } }));
  check(!html.includes('href="https://user:password@'), 'PQA-006: credential-bearing folder URL is not clickable');
  resetHooks({ 1: response, 5: false });
  html = render(React.createElement(dashboard.default, { projectId: PROJECT }));
  check(html.includes('Recorded approval') && html.includes('not currently ready') && html.includes('Saved deliverables changed'), 'integration-8: actual dashboard preserves recorded approval while showing blocked current readiness');

  resetHooks();
  let focused = 0, scrolled = 0; const detail = { open: false };
  const targetElement = { getAttribute: key => key === 'data-qa-kind' ? 'output' : DELIVERABLE, querySelector: () => detail, focus: () => focused++, scrollIntoView: () => scrolled++ };
  const focusState = { ...uiState, deliverableQA: { ...uiState.deliverableQA, outputs: { [DELIVERABLE]: { ...item, id: DELIVERABLE } } } };
  uiUnit.default({ workspace: focusState, readOnly: true, focusTarget: { kind: 'output', id: DELIVERABLE, requestKey: 1 } });
  refs.find(ref => ref.current === null).current = { querySelectorAll: () => [targetElement] };
  global.window = { location: { search: '' } };
  effects[0](); delete global.window;
  check(focused === 1 && scrolled === 1 && detail.open, 'PQA-005: workspace focus effect opens, focuses and scrolls to exact output without browser or navigation writes');

  const migrationState = engine.createQAWorkspace(PROJECT);
  migrationState.governance = { ...privateState.governance };
  const migrationDB = database({ project_qa_workspaces: [{ project_id: PROJECT, version: migrationState.version, workspace: migrationState }], project_qa_audit: [], project_deliverables: [savedDeliverable] });
  migrationDB.admin.rpc = async () => ({ error: { code: 'P0001', message: 'QA_STATE_CONFLICT: Unsupported audited action.' } });
  await assert.rejects(server.qaCommitAction({ user: { id: ADMIN }, admin: migrationDB.admin }, { ...context, actor: actor(ADMIN) }, 'admin', { expectedVersion: migrationState.version, action: { type: 'generate_deliverable_qa', mappings: [{ id: DELIVERABLE, type: 'MEMO' }], triggerDecisions: {}, reason: 'Synthetic migration regression' } }), error => error.code === 'QA_DELIVERABLE_SCHEMA_REQUIRED' && error.status === 503);
  check(true, 'PQA-008: recognised older-RPC action rejection reports reviewed deliverable migration required');
  require('postcss').parse(read('components/DeliverableQAWorkspace.module.css'));
  check(read('components/DeliverableQAWorkspace.module.css').includes('.commentContext') && ['--qa-surface', '--qa-text', '--qa-green', '--qa-blue', '--qa-earth', 'Quicksand'].every(token => read('components/DeliverableQAWorkspace.module.css').includes(token)), 'PQA-004: comment context CSS parses and retains corporate Quicksand and paired dark/green/blue/earth tokens');
  console.log(`All ${checks} focused QA audit checks passed. Pure in-memory engine, stubbed reads, compiled SSR/callbacks and simulated focus only; no browser, credentials or live writes.`);
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
