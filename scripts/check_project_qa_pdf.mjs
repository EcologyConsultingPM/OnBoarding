import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PDFDocument, PageSizes } from 'pdf-lib';
import * as engine from '../lib/qa/engine.mjs';

// Match the repository's Babel/Module route harness. Only auth, permissions and
// database boundaries are mocked; protected GET, projections and PDF are real.
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const babel = require('next/dist/compiled/babel/core');
function load(file, mocks = {}) {
  const filename = path.join(root, file), m = new Module(filename);
  m.filename = filename; m.paths = Module._nodeModulePaths(path.dirname(filename));
  const old = m.require.bind(m);
  m.require = spec => {
    if (Object.hasOwn(mocks, spec)) return mocks[spec];
    if (spec.startsWith('@babel/runtime/')) return old(`next/dist/compiled/${spec}`);
    return old(spec);
  };
  const code = babel.transformSync(readFileSync(filename, 'utf8'), { presets: [['next/babel', { 'preset-env': { modules: 'commonjs' } }]], filename, babelrc: false, configFile: false }).code;
  m._compile(code, filename); return m.exports;
}
const engineUrl = pathToFileURL(path.join(root, 'lib/qa/engine.mjs')).href;
const helperSource = (await readFile(path.join(root, 'lib/qa/server.js'), 'utf8')).replace("'./engine.mjs'", JSON.stringify(engineUrl)).replace("'./configuration.mjs'", JSON.stringify(pathToFileURL(path.join(root, 'lib/qa/configuration.mjs')).href));
const helpers = await import(`data:text/javascript;base64,${Buffer.from(helperSource).toString('base64')}`);
const pdfLib = load('lib/qa/pdf.js', { './engine.mjs': engine });
const { buildProjectQAPdf, MAX_QA_PDF_PAGES } = pdfLib;
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const [OWNER, REVIEWER, APPROVER, OUTSIDER] = [1, 2, 3, 4].map(id), PROJECT = id(100), OTHER_PROJECT = id(101);
const generatedAt = '2026-12-10T06:30:00.000Z';
const staff = [{ id: OWNER, name: 'Morgan Rivers' }, { id: REVIEWER, name: 'Alex Green' }, { id: APPROVER, name: 'Taylor Forest' }];
const project = { id: PROJECT, name: 'Synthetic coastal QA', client_name: 'Synthetic client', status: 'active', project_lead_user_id: OWNER, overseeing_senior_ecologist_user_id: REVIEWER, deleted_at: null };
const item = (recordId, changes = {}) => ({ id: recordId, version: 7, status: 'blocked', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, dueDate: '2026-12-11', completedAt: null, reviewedAt: null, approvedAt: null, evidence: [], comments: [], history: [], snapshots: [], submission: null, review: null, approval: null, ...changes });
const evidence = { id: 'EV-EXACT-04', title: 'Controlled survey record', documentVersion: 'DOC-4.2', type: 'Survey', url: `https://evidence.example.test/${'long-path-segment/'.repeat(35)}final-reference`, classification: 'internal', authorId: OWNER, addedAt: generatedAt };
const comment = { id: 'COMMENT-EXACT-3', version: 7, actorId: REVIEWER, at: generatedAt, blocking: true, text: `${'Complete retained review comment. '.repeat(90)}LAST-COMMENT-TOKEN`, resolution: 'Amendments remain outstanding.', resolvedAt: null, verifiedAt: null };
const snapshot = {
  project, staff, capabilities: { audience: 'staff' }, audit: [{ id: 'AUDIT-001', project_id: PROJECT, version: 12, actor_id: OWNER, action: 'add_comment', entity_id: '01.01', created_at: generatedAt }],
  summary: { totalTasks: 4, applicableTasks: 4, acceptedTasks: 1, completionPercent: 25, pendingReviews: 1, pendingApprovals: 1, overdueTasks: 0, releaseStatus: 'draft', stages: [{ id: '01', title: 'Synthetic stage', total: 4, applicable: 4, accepted: 1, naApproved: 0 }], gates: [{ id: 'G0', title: 'Commencement authorisation', ready: false, blockers: [`Current competence and readiness: ${OWNER}/flora`] }] },
  workspace: {
    ...engine.createQAWorkspace(PROJECT), version: 12,
    governance: { projectManagerId: OWNER, seniorEcologistId: REVIEWER, assessorId: APPROVER, delegatingAuthorityIds: [APPROVER] },
    gates: { G0: item('G0') }, tasks: {
      '01.01': item('01.01', { title: 'Draft and blocked record', stageId: '01', evidence: [evidence], comments: [comment], submission: { version: 7, actorId: OWNER, at: generatedAt, evidence: [evidence], declaration: 'Exact submitted declaration' }, review: { version: 6, evidenceIds: [evidence.id], actorId: REVIEWER, decision: 'amendments_required', findings: 'Prior review retained exactly' }, approval: { version: 5, actorId: APPROVER, evidence: [{ ...evidence, documentVersion: 'DOC-3.1' }] }, snapshots: [{ version: 5, evidence: [{ ...evidence, documentVersion: 'DOC-2.8' }] }] }),
      '01.02': item('01.02', { title: 'Unassigned draft', stageId: '01', status: 'draft', ownerId: null, reviewerId: id(999), approverId: null }),
      '00.04.03': item('00.04.03', { evidence: [{ ...evidence, title: 'SECRET_COMMERCIAL', url: 'https://example.test/SECRET_COMMERCIAL' }], comments: [{ text: 'SECRET_COMMERCIAL' }] }),
      'future-record': item('future-record', { title: 'FINAL-TASK-RECORD', stageId: 'future', status: 'not_started' }),
    },
    deliverableQA: {
      version: 3, status: 'draft', libraryVersion: 'LIBRARY-2026.12.1', deliverables: [{ id: 'deliverable-1', title: 'Synthetic report', version: 2, status: 'draft' }], triggerDecisions: [{ id: 'trigger-1', version: 2, decision: 'pending', rationale: 'Retained trigger rationale' }],
      components: { C1: item('C1', { title: 'DYNAMIC-COMPONENT', definition: { title: 'Exact component definition', version: 'DEF-8' }, evidence: [evidence], comments: [comment] }), C2: item('C2', { title: 'SECRET_RESTRICTED_COMPONENT', classification: 'restricted', evidence: [{ title: 'SECRET_RESTRICTED_COMPONENT' }] }) },
      outputs: { O1: item('O1', { title: 'DYNAMIC-OUTPUT', definition: { title: 'Exact output definition', version: 'DEF-9' }, submission: { version: 7, evidence: [evidence] }, review: { version: 6, evidenceIds: [evidence.id] }, approval: { version: 5, evidence: [evidence] } }) },
    },
  },
};
snapshot.deliverableSourceCurrent = false;
snapshot.deliverables = [{ id: id(700), name: 'CURRENT-SAVED-DELIVERABLE', type: 'BDAR', status: 'draft' }];
snapshot.workspace.tasks['01.01'].evidence.push({ ...evidence, id: id(701), documentVersion: 'UUID-DOC-2', url: `https://evidence.example.test/${id(702)}` });
snapshot.workspace.deliverableQA.components.A1COMM = item('A1COMM', { definition: { id: 'A1.3', title: 'Budget SECRET_DYNAMIC_COMMERCIAL' }, comments: [{ text: 'SECRET_DYNAMIC_COMMERCIAL' }] });
function text(bytes) { return execFileSync('pdftotext', ['-layout', '-', '-'], { input: Buffer.from(bytes), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }); }
async function checkPdf(bytes) {
  assert.ok(bytes instanceof Uint8Array); assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
  const document = await PDFDocument.load(bytes);
  assert.ok(document.getPageCount() > 1 && document.getPageCount() <= MAX_QA_PDF_PAGES);
  for (const page of document.getPages()) {
    const { width, height } = page.getSize(); assert.ok(width > height, 'Every page is landscape.');
    assert.ok(Math.abs(width - PageSizes.A4[1]) < 0.01 && Math.abs(height - PageSizes.A4[0]) < 0.01, 'Every page is A4.');
  }
  const objects = document.context.enumerateIndirectObjects().map(([, object]) => object.contents && object.dict ? object.dict.toString() : object.toString()).join('\n');
  assert.match(objects, /Quicksand/, 'Corporate Quicksand is embedded.');
  assert.match(objects, /FontFile2/, 'The TrueType font program is embedded.');
  assert.match(objects, /\/Subtype \/Image/, 'Corporate logo is embedded.');
  const content = text(bytes);
  for (let index = 1; index <= document.getPageCount(); index += 1) assert.ok(content.includes(`Page ${index} of ${document.getPageCount()}`), 'Every page has a numbered footer.');
  assert.equal((content.match(/PROJECT QUALITY ASSURANCE/g) || []).length, document.getPageCount(), 'Every page has the branded repeated header.');
  return { document, content };
}
const original = JSON.stringify(snapshot);
const bytes = await buildProjectQAPdf(snapshot, { generatedAt });
const { document, content } = await checkPdf(bytes);
assert.equal(JSON.stringify(snapshot), original, 'Generator does not mutate the authorised snapshot.');
for (const required of ['Current status snapshot', 'not an approval or release', 'LIBRARY-2026.12.1', 'DEF-8', 'DEF-9', 'DYNAMIC-COMPONENT', 'DYNAMIC-OUTPUT', 'DOC-4.2', 'DOC-3.1', 'DOC-2.8', 'EV-EXACT-04', 'LAST-COMMENT-TOKEN', 'final-reference', 'FINAL-TASK-RECORD', 'Morgan Rivers', 'Alex Green', 'Taylor Forest', 'Unassigned', 'Allocated person', 'AUDIT-001', '2026-12-10T06:30:00.000Z', 'Prior review retained exactly']) assert.ok(content.includes(required), `Complete export retains ${required}.`);
for (const secret of ['SECRET_COMMERCIAL', 'SECRET_RESTRICTED_COMPONENT', 'SECRET_DYNAMIC_COMMERCIAL', OWNER, REVIEWER, APPROVER, id(999)]) assert.ok(!content.includes(secret), `No commercial/restricted detail or personnel UUID ${secret}.`);
assert.ok(content.includes(PROJECT), 'The project record reference remains traceable.');
for (const reference of [id(700), id(701), `https://evidence.example.test/${id(702)}`, 'CURRENT-SAVED-DELIVERABLE']) assert.ok(content.includes(reference), `Non-person record reference ${reference} remains exact.`);
assert.ok(content.includes('does not match the current saved deliverables'), 'Changed source is explicitly identified without blocking a draft snapshot.');
const preview = structuredClone(snapshot); preview.source = 'preview'; preview.workspace.tasks = {}; preview.workspace.gates = {}; preview.workspace.deliverableQA = null;
assert.match(text(await buildProjectQAPdf(preview, { generatedAt })), /SOURCE PREVIEW/);
const draft = structuredClone(preview); delete draft.source; draft.workspace.version = 0;
assert.match(text(await buildProjectQAPdf(draft, { generatedAt })), /UNSAVED WORKSPACE/);
const unicode = structuredClone(preview); unicode.workspace.customNote = 'Unsupported character: \u{1F33F}';
assert.ok(text(await buildProjectQAPdf(unicode, { generatedAt })).includes('[U+1F33F]'), 'Unsupported glyphs are preserved explicitly, not silently lost.');
await assert.rejects(() => buildProjectQAPdf({ ...snapshot, project: { ...project, id: OTHER_PROJECT } }), error => error.code === 'QA_PDF_INVALID_SNAPSHOT');
await assert.rejects(() => buildProjectQAPdf(snapshot, { generatedAt: 'bad-date' }), error => error.status === 400);
const oversized = structuredClone(preview); oversized.workspace.large = 'x'.repeat(8000001);
await assert.rejects(() => buildProjectQAPdf(oversized), error => error.code === 'QA_PDF_LIMIT' && error.status === 413);
// Full retained lists exceeding page/line limits must fail, never silently trim.
const tooManyPages = structuredClone(preview); tooManyPages.workspace.tasks = {};
for (let index = 0; index < 3400; index += 1) tooManyPages.workspace.tasks[`LONG-${index}`] = item(`LONG-${index}`, { title: 'Bounded record', stageId: '01' });
await assert.rejects(() => buildProjectQAPdf(tooManyPages), error => error.code === 'QA_PDF_LIMIT');

// Exercise the ordinary supported integration, not a hand-built small model.
// All mutations below are pure engine transitions over local in-memory states.
const engineRows = [{ id: id(800), deliverable_type: 'BDAR', title: 'Engine-generated all-trigger BDAR', due_date: '2026-12-20' }];
const engineActor = (user = OWNER, isAdmin = false) => ({ id: user, isAdmin, projectMemberIds: [OWNER, REVIEWER, APPROVER, OUTSIDER], activeUserIds: [OWNER, REVIEWER, APPROVER, OUTSIDER], deliverables: engineRows });
let generated = engine.createQAWorkspace(PROJECT);
const transition = (action, user = OWNER, admin = false) => {
  const before = JSON.stringify(generated);
  const result = engine.applyQAAction(generated, action, engineActor(user, admin), generatedAt);
  assert.equal(JSON.stringify(generated), before, 'The actual engine transition remains immutable.');
  generated = result.newState;
};
const allTriggers = Object.fromEntries(engine.deliverableQALibrary.triggers.map(trigger => [trigger.id, { decision: 'applicable', reason: `Confirmed ${trigger.id} applicability for the local BDAR export regression.` }]));
const generateAction = reason => ({ type: 'generate_deliverable_qa', mappings: [{ id: engineRows[0].id, type: 'BDAR' }], triggerDecisions: allTriggers, ...(reason ? { reason } : {}) });
transition({ type: 'set_governance', projectManagerId: OWNER, seniorEcologistId: REVIEWER, delegatingAuthorityIds: [OUTSIDER] }, OUTSIDER, true);
transition(generateAction());
assert.equal(Object.keys(generated.tasks).length, 251, 'The actual BDAR retains all legacy tasks.');
assert.equal(Object.keys(generated.deliverableQA.components).length, 289, 'The actual all-trigger single-output BDAR selects 289 components.');
assert.equal(Object.keys(generated.deliverableQA.outputs).length, 1);
const engineSnapshot = () => ({ project: { ...project, name: 'Engine-generated BDAR regression' }, staff: [...staff, { id: OUTSIDER, name: 'Casey Wood' }], capabilities: { audience: 'admin' }, workspace: structuredClone(generated), summary: engine.summariseQA(generated, generatedAt), deliverables: engineRows, deliverableSourceCurrent: true, audit: [] });
const engineResults = [];
async function checkGenerated(label, required = []) {
  const data = engineSnapshot(), before = JSON.stringify(data);
  const output = await buildProjectQAPdf(data, { generatedAt });
  const checked = await checkPdf(output);
  assert.equal(JSON.stringify(data), before, `${label} export never mutates the snapshot.`);
  assert.ok(checked.document.getPageCount() < MAX_QA_PDF_PAGES, `${label} fits below the existing complete-page limit.`);
  assert.ok(output.length < 20 * 1024 * 1024, `${label} fits below the existing output-size limit.`);
  for (const [key] of Object.entries(data.workspace.tasks)) assert.ok(checked.content.includes(key), `${label} retains legacy task ${key}.`);
  // pdftotext may wrap exact component keys containing UUIDs. Compare without
  // layout whitespace so line wrapping cannot masquerade as missing data.
  const compactText = checked.content.replace(/\s+/g, '');
  for (const [key, component] of Object.entries(data.workspace.deliverableQA.components)) {
    assert.ok(compactText.includes(key.replace(/\s+/g, '')), `${label} retains exact component ${key}.`);
    if (!component.definition.id.startsWith('A1.') || !/budget|quotation|proposal|cost/i.test(component.definition.title)) {
      assert.ok(compactText.includes(component.definition.acceptanceCriteria.replace(/\s+/g, '')), `${label} retains the exact acceptance criterion for ${key}.`);
    }
  }
  for (const token of required) assert.ok(compactText.includes(token.replace(/\s+/g, '')), `${label} retains ${token}.`);
  assert.ok(checked.content.includes('Exact retained definition dictionary'));
  engineResults.push(`${label}: ${checked.document.getPageCount()} pages, ${output.length} bytes`);
  console.log(engineResults.at(-1));
  return { output, ...checked };
}
const generatedDraft = await checkGenerated('Actual generated draft', ['Engine-generated all-trigger BDAR', 'Confirmed bam applicability']);
const sampleArgument = process.argv.find(argument => argument.startsWith('--sample-pdf='));
if (sampleArgument) {
  const samplePath = sampleArgument.slice('--sample-pdf='.length);
  assert.ok(path.isAbsolute(samplePath) && samplePath.startsWith('/home/ubuntu/qa-work/'), 'Regression samples stay outside the repository under qa-work.');
  mkdirSync(path.dirname(samplePath), { recursive: true }); writeFileSync(samplePath, generatedDraft.output);
  console.log(`Actual generated draft sample for parent visual inspection: ${samplePath}`);
}
transition({ type: 'grant_delegation', delegateId: REVIEWER, scopes: ['qa-plan'], effectiveFrom: '2026-12-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z', competenceEvidence: 'Local QA-plan competence record', reason: 'Named BDAR technical oversight' }, OUTSIDER);
const qaPlanDelegation = Object.values(generated.delegations).find(delegation => delegation.delegateId === REVIEWER);
transition({ type: 'accept_delegation', delegationId: qaPlanDelegation.id, declaration: 'Engine QA-plan authority acceptance' }, REVIEWER);
transition({ type: 'submit_deliverable_qa', qaPlanVersion: generated.deliverableQA.version, declaration: 'ENGINE-PLAN-SUBMISSION: all triggers and exact output checked' });
transition({ type: 'authorise_deliverable_qa', qaPlanVersion: generated.deliverableQA.version, decision: 'authorised', findings: 'ENGINE-PLAN-FINDINGS: exact current scope checked', declaration: 'ENGINE-PLAN-AUTHORISATION: independent personal authority' }, REVIEWER);
const selectedComponentId = Object.values(generated.deliverableQA.components).find(component => component.definition.category !== 'deliverable' && !component.definition.dependencies.length && !component.definition.id.startsWith('A1.')).id;
const componentAction = (type, fields = {}, user = OWNER) => transition({ type, componentId: selectedComponentId, itemVersion: generated.deliverableQA.components[selectedComponentId].version, ...fields }, user);
componentAction('assign_qa_component', { ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, dueDate: '2026-12-20' });
componentAction('add_qa_component_evidence', { evidence: { url: 'https://evidence.example.test/ENGINE-COMPONENT-EVIDENCE', title: 'ENGINE-COMPONENT-EVIDENCE', documentVersion: 'ENGINE-DOC-1.2', type: 'QA evidence' } });
componentAction('submit_qa_component', { evidenceIds: generated.deliverableQA.components[selectedComponentId].evidence.map(entry => entry.id), acceptanceConfirmed: true, declaration: 'ENGINE-COMPONENT-SUBMISSION' });
componentAction('review_qa_component', { decision: 'accepted', findings: 'ENGINE-COMPONENT-REVIEW: independent exact criterion acceptance' }, REVIEWER);
transition({ type: 'grant_delegation', delegateId: APPROVER, scopes: [`qa-component:${selectedComponentId}`], effectiveFrom: '2026-12-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z', competenceEvidence: 'Local component competence record', reason: 'Exact BDAR component scope' }, OUTSIDER);
const componentDelegation = Object.values(generated.delegations).find(delegation => delegation.delegateId === APPROVER);
transition({ type: 'accept_delegation', delegationId: componentDelegation.id, declaration: 'ENGINE-COMPONENT-DELEGATION-ACCEPTANCE' }, APPROVER);
componentAction('approve_qa_component', { declaration: 'ENGINE-COMPONENT-APPROVAL: exact evidence accepted' }, APPROVER);
assert.equal(generated.deliverableQA.status, 'authorised');
assert.equal(generated.deliverableQA.components[selectedComponentId].status, 'approved');
const retainedTokens = ['ENGINE-PLAN-SUBMISSION', 'ENGINE-PLAN-FINDINGS', 'ENGINE-PLAN-AUTHORISATION', 'ENGINE-COMPONENT-EVIDENCE', 'ENGINE-DOC-1.2', 'ENGINE-COMPONENT-SUBMISSION', 'ENGINE-COMPONENT-REVIEW', 'ENGINE-COMPONENT-APPROVAL', qaPlanDelegation.id, componentDelegation.id];
await checkGenerated('Actual authorised model', retainedTokens);
const outputId = engineRows[0].id;
const outputAction = (type, fields = {}) => transition({ type, outputId, itemVersion: generated.deliverableQA.outputs[outputId].version, ...fields });
outputAction('assign_qa_output', { ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER });
outputAction('add_qa_output_evidence', { evidence: { url: 'https://evidence.example.test/ENGINE-OUTPUT-EVIDENCE', title: 'ENGINE-OUTPUT-EVIDENCE', documentVersion: 'ENGINE-OUTPUT-2.4', type: 'Report' } });
outputAction('revise_qa_output', { reason: 'ENGINE-OUTPUT-REVISION: controlled material change' });
transition(generateAction('ENGINE-PLAN-REVISION: reasoned scope revision with retained evidence and acceptance'));
assert.equal(generated.deliverableQA.status, 'draft');
assert.ok(generated.deliverableQA.history.some(entry => entry.snapshot?.authorisation));
const revised = await checkGenerated('Actual retained-revision model', [...retainedTokens, 'ENGINE-OUTPUT-EVIDENCE', 'ENGINE-OUTPUT-2.4', 'ENGINE-OUTPUT-REVISION', 'ENGINE-PLAN-REVISION', 'superseded_plan']);
// The current and superseded definitions are identical: each complete entry
// appears once, while both model versions keep their own reference and records.
const uniqueDefinitionId = generated.deliverableQA.components[selectedComponentId].definition.id;
assert.equal((revised.content.match(new RegExp(`D\\d{3} — ${uniqueDefinitionId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g')) || []).length, 1, 'An identical definition is printed once across retained revisions.');

let member = true, portalAllowed = true, isAdmin = false, currentUser = OWNER, schemaPresent = true, sessionError = false;
let permissionCalls = [], queryCalls = [], writes = 0, sessionCalls = 0, delegatedRequests = [];
let saved = engine.createQAWorkspace(PROJECT); saved.version = 12; saved.governance = snapshot.workspace.governance;
const privateReadinessTokens = ['PRIVATE_READINESS_REPLACED', 'PRIVATE_READINESS_CURRENT', 'PRIVATE_READINESS_REALLOCATED', 'PRIVATE_READINESS_INVALIDATED', 'PRIVATE_READINESS_RELEASE'];
const readinessRun = (action, user = OWNER) => { saved = engine.applyQAAction(saved, action, engineActor(user), generatedAt).newState; };
readinessRun({ type: 'create_plan', planId: 'staff-privacy-event', title: 'Staff private readiness regression event', ownerId: OWNER, reviewerId: REVIEWER, approverId: APPROVER, evidence: [{ url: 'https://evidence.example.test/SAFE-EVENT-PLAN', title: 'SAFE-EVENT-PLAN', documentVersion: '1', type: 'Field plan' }] });
const readinessAction = marker => ({ type: 'verify_readiness', planId: 'staff-privacy-event', planVersion: saved.plans['staff-privacy-event'].version, userId: OWNER, activityId: 'flora', competenceExpiresAt: '2027-01-01T00:00:00Z', competenceEvidence: `PRIVATE_COMPETENCE_${marker}`, declaration: marker, whs: true, access: true, equipment: true, emergency: true });
const allocateReadiness = () => readinessRun({ type: 'set_plan_requirements', planId: 'staff-privacy-event', planVersion: saved.plans['staff-privacy-event'].version, requirements: [{ userId: OWNER, activityId: 'flora' }], reason: 'Local staff PDF privacy fixture allocation' });
allocateReadiness();
readinessRun(readinessAction(privateReadinessTokens[0]), REVIEWER);
readinessRun(readinessAction(privateReadinessTokens[2]), REVIEWER);
allocateReadiness();
readinessRun(readinessAction(privateReadinessTokens[3]), REVIEWER);
const releasedRequirements = structuredClone(saved.plans['staff-privacy-event'].requirements);
releasedRequirements[0].readiness.declaration = privateReadinessTokens[4];
saved.gates.G1.releases.push({ planId: 'staff-privacy-event', planVersion: saved.plans['staff-privacy-event'].version, readiness: releasedRequirements });
// Regeneration takes the real invalidation path, retaining the old private
// readiness under invalidationHistory before a fresh verification is made.
readinessRun(generateAction());
readinessRun(readinessAction(privateReadinessTokens[1]), REVIEWER);
assert.equal(saved.plans['staff-privacy-event'].requirements[0].readiness.declaration, privateReadinessTokens[1]);
assert.ok(saved.plans['staff-privacy-event'].requirementsHistory.length);
assert.ok(saved.plans['staff-privacy-event'].invalidationHistory.length);
const staffPrivacyProjection = helpers.qaPublicWorkspace(saved, 'staff', generatedAt);
const adminPrivacyProjection = helpers.qaPublicWorkspace(saved, 'admin', generatedAt);
for (const marker of privateReadinessTokens) {
  assert.ok(!JSON.stringify(staffPrivacyProjection).includes(marker), `Staff GET projection withholds ${marker}.`);
  assert.ok(JSON.stringify(adminPrivacyProjection).includes(marker), `Administrator keeps the exact retained private readiness record ${marker}.`);
}
saved.tasks['00.04.03'].evidence = [{ ...evidence, title: 'STAFF_PRIVATE_COMMERCIAL', classification: 'restricted' }];
saved.tasks['00.04.03'].comments = [{ text: 'STAFF_PRIVATE_COMMERCIAL' }];
saved.gates.G0.snapshots = [{ version: 1, evidence: [{ ...evidence, title: 'STAFF_PRIVATE_GATE', url: 'https://example.test/STAFF_PRIVATE_GATE', classification: 'restricted' }] }];
saved.tasks[Object.keys(saved.tasks).at(-1)].comments = [{ id: 'last-comment', text: 'FULL-CATALOGUE-LAST-RECORD', version: 1 }];
function query(table) {
  const filters = []; let single = false, limit = null, range = null;
  const q = {
    select(columns) { q.columns = columns; return q; }, eq(key, value) { filters.push([key, value]); return q; }, is(key, value) { filters.push([key, value]); return q; }, in() { return q; }, order() { return q; }, limit(value) { limit = value; return q; }, range(a, b) { range = [a, b]; return q; }, maybeSingle() { single = true; return q; },
    then(resolve, reject) {
      queryCalls.push({ table, limit, range, filters }); let data = [], error = null;
      if (table === 'projects') data = single ? { ...project, project_lead_user_id: member ? OWNER : OUTSIDER } : [project];
      if (table === 'project_allocations') data = member ? staff.map((person, index) => ({ id: id(20 + index), staff_user_id: person.id, role_on_project: 'Team' })) : [];
      if (table === 'project_qa_workspaces') { if (!schemaPresent) error = { code: '42P01' }; data = { project_id: PROJECT, version: saved.version, workspace: saved }; }
      if (table === 'project_qa_audit') data = [{ id: 'safe-audit', project_id: PROJECT, version: 12, actor_id: OWNER, action: 'add_evidence', entity_id: '00.04.03', created_at: generatedAt }];
      return Promise.resolve({ data, error }).then(resolve, reject);
    },
  }; return q;
}
const access = { get user() { return { id: currentUser }; }, get isAdmin() { return isAdmin; }, admin: { from: query, auth: { admin: { async listUsers({ page }) { return { data: { users: page === 1 ? staff.map(person => ({ id: person.id, email: `${person.id}@ecologyconsulting.au`, user_metadata: { full_name: person.name } })) : [] } }; } } }, async rpc() { writes += 1; throw new Error('No writes permitted in PDF checks.'); } } };
const protectedApi = load('app/api/project-qa/route.js', {
  '../../../lib/serverAuth': { requireSession: async () => { sessionCalls += 1; return sessionError ? { error: Response.json({ error: 'Synthetic invalid session' }, { status: 401 }) } : access; } },
  '../../../lib/portalVisibility': { requirePortalResource: async (scoped, resource) => { permissionCalls.push({ isAdmin: scoped.isAdmin, resource }); return portalAllowed ? null : Response.json({ error: 'Synthetic portal denial' }, { status: 403 }); } },
  '../../../lib/qa/engine.mjs': engine, '../../../lib/qa/server': helpers,
});
const api = load('app/api/project-qa/pdf/route.js', {
  '../route': { GET: request => { delegatedRequests.push(request); return protectedApi.GET(request); } },
  '../../../../lib/qa/pdf': pdfLib,
});
const request = (search = `projectId=${PROJECT}`, headers = { authorization: 'Bearer synthetic-session', 'x-test-preserved': 'original-header' }) => new Request(`https://local.test/api/project-qa/pdf?${search}`, { headers });
function privacy(response) { assert.equal(response.headers.get('Cache-Control'), 'private, no-store, max-age=0'); assert.ok(response.headers.get('Vary').includes('Authorization')); }
let response = await api.GET(request(`projectId=${PROJECT}`, {})); assert.equal(response.status, 401); privacy(response); assert.equal(sessionCalls, 0, 'Existing GET alone handles missing Bearer.');
response = await api.GET(request('')); assert.equal(response.status, 400); privacy(response); assert.equal((await response.json()).code, 'QA_PROJECT_REQUIRED');
response = await api.GET(request(`projectId=${PROJECT}&projectId=${OTHER_PROJECT}`)); assert.equal(response.status, 400); privacy(response);
response = await api.GET(request('projectId=invalid')); assert.equal(response.status, 400); privacy(response);
sessionError = true; response = await api.GET(request()); assert.equal(response.status, 401); privacy(response); sessionError = false;
portalAllowed = false; response = await api.GET(request()); assert.equal(response.status, 403); privacy(response); portalAllowed = true;
member = false; currentUser = OWNER; response = await api.GET(request()); assert.equal(response.status, 403); privacy(response); member = true;
schemaPresent = false; response = await api.GET(request()); assert.equal(response.status, 503); privacy(response); schemaPresent = true;
isAdmin = true; response = await api.GET(request(`projectId=${PROJECT}&audience=staff&offset=0&limit=50`)); assert.equal(response.status, 200); privacy(response);
assert.equal(response.headers.get('Content-Type'), 'application/pdf'); assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
assert.match(response.headers.get('Content-Disposition'), /^attachment; filename="[A-Za-z0-9_-]+\.pdf"$/);
const routeBytes = new Uint8Array(await response.arrayBuffer()); assert.equal(Number(response.headers.get('Content-Length')), routeBytes.length);
const routeContent = text(routeBytes); assert.ok(!routeContent.includes('STAFF_PRIVATE_COMMERCIAL')); assert.ok(!routeContent.includes('STAFF_PRIVATE_GATE')); assert.ok(routeContent.includes('FULL-CATALOGUE-LAST-RECORD'));
for (const marker of privateReadinessTokens) assert.ok(!routeContent.includes(marker), `Protected staff PDF withholds ${marker} at every retained location.`);
assert.ok(!routeContent.includes('PRIVATE_COMPETENCE_'), 'Protected staff PDF excludes private competence payloads.');
assert.match(routeContent, /Competence Status:\s*current/, 'Protected staff PDF retains safe computed readiness status.');
const routeDocument = await PDFDocument.load(routeBytes); assert.ok(routeDocument.getPages().every(page => page.getWidth() > page.getHeight()));
assert.deepEqual(permissionCalls.at(-1), { isAdmin: false, resource: 'staff.qa' }, 'Administrator staff mode keeps the exact staff resource boundary.');
assert.equal(delegatedRequests.at(-1).headers.get('authorization'), 'Bearer synthetic-session'); assert.equal(delegatedRequests.at(-1).headers.get('x-test-preserved'), 'original-header');
assert.equal(new URL(delegatedRequests.at(-1).url).pathname, '/api/project-qa'); assert.equal(new URL(delegatedRequests.at(-1).url).searchParams.get('audience'), 'staff'); assert.ok(!new URL(delegatedRequests.at(-1).url).searchParams.has('limit'));
assert.ok(queryCalls.every(call => call.limit !== null || call.range !== null), 'Real protected GET keeps bounded queries.'); assert.equal(writes, 0);
const mismatchApi = load('app/api/project-qa/pdf/route.js', { '../route': { GET: async () => Response.json({ ...snapshot, project: { ...project, id: OTHER_PROJECT } }) }, '../../../../lib/qa/pdf': pdfLib });
response = await mismatchApi.GET(request()); assert.equal(response.status, 409); privacy(response);
const brokenApi = load('app/api/project-qa/pdf/route.js', { '../route': { GET: async () => { throw new Error('INTERNAL_SECRET'); } }, '../../../../lib/qa/pdf': pdfLib });
response = await brokenApi.GET(request()); assert.equal(response.status, 500); privacy(response); assert.ok(!(await response.text()).includes('INTERNAL_SECRET'));
const overLimitApi = load('app/api/project-qa/pdf/route.js', { '../route': { GET: async () => new Response('{}', { headers: { 'Content-Length': String(pdfLib.MAX_QA_PDF_RESPONSE_BYTES + 1) } }) }, '../../../../lib/qa/pdf': pdfLib });
response = await overLimitApi.GET(request()); assert.equal(response.status, 413); privacy(response);
// Hostile names cannot inject headers or escape the ASCII filename. Use a tiny
// synthetic builder here; the normal route above has already used the real PDF.
const nameApi = load('app/api/project-qa/pdf/route.js', { '../route': { GET: async () => Response.json({ ...snapshot, project: { ...project, name: 'Écology "\r\nInjected: /../../' } }) }, '../../../../lib/qa/pdf': { ...pdfLib, buildProjectQAPdf: async () => bytes } });
response = await nameApi.GET(request()); assert.equal(response.status, 200); assert.match(response.headers.get('Content-Disposition'), /^attachment; filename="[A-Za-z0-9_-]+\.pdf"$/);

// Optional visual QA uses only ephemeral synthetic files, never a sample PDF in
// the repository. The temp directory is removed unless --keep-render is supplied.
if (process.argv.includes('--render') || process.argv.includes('--keep-render')) {
  const temporary = mkdtempSync(path.join(os.tmpdir(), 'ecology-qa-pdf-'));
  writeFileSync(path.join(temporary, 'synthetic.pdf'), bytes);
  execFileSync('pdftoppm', ['-f', '1', '-singlefile', '-scale-to', '1400', '-png', path.join(temporary, 'synthetic.pdf'), path.join(temporary, 'first-page')]);
  console.log(`Synthetic visual check: ${path.join(temporary, 'first-page.png')}`);
  if (!process.argv.includes('--keep-render')) rmSync(temporary, { recursive: true, force: true });
}
console.log(`Actual engine-generated BDAR checks passed (251 tasks, 289 components, one output): ${engineResults.join('; ')}. Current and historical acceptance criteria, output IDs, authorisation, exact evidence/review/approval versions and revision reasons retained; identical definitions printed once.`);
console.log(`Project QA PDF checks passed: ${document.getPageCount()}-page synthetic snapshot and ${routeDocument.getPageCount()}-page full-catalogue protected staff export; real pdf-lib landscape A4 loading, embedded Quicksand/logo, repeated header/footers, complete wrapped evidence/comments/versions/deliverable QA, explicit limits, preview/draft labels, nonmutating generation, 401/project-required/403/schema/mismatch errors, protected GET reuse, staff scope/redaction, ASCII attachment headers and private no-store. No live calls or database writes.`);
