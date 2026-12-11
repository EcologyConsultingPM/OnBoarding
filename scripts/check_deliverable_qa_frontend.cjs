const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const babel = require('next/dist/compiled/babel/core');
const React = require('react');
const render = require('react-dom/server').renderToStaticMarkup;
const base = path.resolve(__dirname, '..');
let index = 0, overrides = {}, updates = [];
const reactMock = { ...React,
  useState(initial) { const i = index++; return [Object.hasOwn(overrides, i) ? overrides[i] : typeof initial === 'function' ? initial() : initial, value => { updates.push({ index: i, value }); }]; },
  useRef(initial) { return { current: initial }; },
  useEffect() {}
};
function load(mock = false) {
  const filename = path.join(base, 'components/DeliverableQAWorkspace.js');
  const m = new Module(filename, module);
  m.filename = filename; m.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = m.require.bind(m);
  m.require = function(spec) {
    if (mock && spec === 'react') return reactMock;
    if (spec.startsWith('@babel/runtime/')) return original('next/dist/compiled/' + spec);
    if (spec.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
    return original(spec);
  };
  const code = babel.transformSync(fs.readFileSync(filename, 'utf8'), { presets: [['next/babel', { 'preset-env': { modules: 'commonjs' } }]], filename, babelrc: false, configFile: false }).code;
  m._compile(code, filename); return m.exports;
}
function check(condition, message) { assert.ok(condition, message); console.log('PASS', message); }
const actions = ['generate_deliverable_qa', 'submit_deliverable_qa', 'authorise_deliverable_qa', ...['component', 'output'].flatMap(kind => [`assign_qa_${kind}`, `add_qa_${kind}_evidence`, `submit_qa_${kind}`, `review_qa_${kind}`, `approve_qa_${kind}`]), 'revise_qa_output'];
const library = { version: '2026.12-test', services: [{ id: 'FFA', title: 'Flora and Fauna Assessment' }, { id: 'BOSTA_STAGE1', title: 'Stage 1 BOSTA memorandum of advice' }], triggers: [{ id: 'gis', title: 'GIS / spatial outputs' }, { id: 'ethics', title: 'Animal handling / ethics' }] };
const deliverables = [{ id: 'D-1', title: 'Northern site FFA', type: 'FFA', dueDate: '2026-12-18' }, { id: 'D-2', title: 'Stage 1 advice', type: 'BOSTA_STAGE1', dueDate: '2026-12-19' }];
const staff = [{ id: 'owner', name: 'Named owner' }, { id: 'reviewer', name: 'Independent reviewer' }, { id: 'approver', name: 'Delegated approver' }, { id: 'pm', name: 'Project Manager' }, { id: 'senior', name: 'Overseeing Senior Ecologist' }];
const item = { id: 'C-1', version: 3, status: 'assigned', ownerId: 'owner', reviewerId: 'reviewer', approverId: 'approver', dueDate: '2026-12-18', definition: { id: 'core.data', title: 'Shared source data validation', category: 'Technical data', acceptanceCriteria: ['Source data verified against both deliverables.'], evidenceRequirements: ['Versioned source data register'], classification: 'required', triggerConditions: ['gis'], sourceLines: [273, 317], revision: 2 }, deliverableIds: ['D-1', 'D-2'], evidence: [{ id: 'E-1', title: 'Prior data register', documentVersion: '1', url: 'https://example.org/register-v1', type: 'QA evidence', classification: 'internal' }, { id: 'E-2', title: 'Current data register', documentVersion: '2', url: 'https://example.org/register-v2', supersedesId: 'E-1', reason: 'Traceable data correction', type: 'QA evidence', classification: 'internal' }], comments: [{ id: 'CM-1', text: 'Retained reviewer note', blocking: false, version: 2, actorId: 'reviewer', at: '2026-12-01T00:00:00Z' }], history: [{ kind: 'reopened: source revision', version: 2, actorId: 'owner', at: '2026-12-01T00:00:00Z' }], snapshots: [{ version: 2, status: 'approved', declaration: 'Prior approved snapshot retained' }], submission: null, review: null, approval: null };
const workspace = { projectId: 'LOCAL_SSR_ONLY', version: 9, governance: { projectManagerId: 'pm', seniorEcologistId: 'senior' }, release: { status: 'draft' }, delegations: { d: { delegateId: 'approver', acceptedAt: '2026-01-02T00:00:00Z', effectiveFrom: '2026-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', scopes: ['qa-component:C-1', 'qa-output:D-1'] }, se: { delegateId: 'senior', acceptedAt: '2026-01-02T00:00:00Z', effectiveFrom: '2026-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', scopes: ['qa-plan'] } }, deliverableQA: { libraryVersion: '2026.11-test', version: 4, status: 'authorised', deliverables, triggerDecisions: { gis: { decision: 'applicable', reason: 'Mapped output scope', actorId: 'pm', at: '2026-12-01T00:00:00Z' }, ethics: { decision: 'not_triggered', reason: 'No animal handling in agreed scope', actorId: 'pm', at: '2026-12-01T00:00:00Z' } }, components: { shared: item }, outputs: { 'D-1': { ...item, id: 'D-1', title: 'Northern site FFA', type: 'FFA', status: 'approved', definition: undefined, approval: { version: 3, actorId: 'approver', declaration: 'Northern FFA independently approved' } }, 'D-2': { ...item, id: 'D-2', title: 'Stage 1 advice', type: 'BOSTA_STAGE1', definition: undefined } }, submission: { version: 4, actorId: 'pm', declaration: 'Scope and trigger findings personally confirmed' }, authorisation: { version: 4, actorId: 'senior', decision: 'authorised', findings: 'Plan scope checked independently' }, history: [{ kind: 'generated', version: 4 }], snapshots: [] } };
const capabilities = actorId => ({ actorId, supportedActions: actions });
const event = { preventDefault() {} };
function findElement(node, type) {
  if (!node) return null;
  if (Array.isArray(node)) { for (const child of node) { const found = findElement(child, type); if (found) return found; } return null; }
  if (node.type === type) return node;
  return typeof node === 'object' ? findElement(node.props?.children, type) : null;
}
async function main() {
  const real = load();
  const unit = load(true);
  let mutations = 0;
  const props = { workspace, deliverables, library, staff, capabilities: capabilities('owner'), userId: 'owner', canManage: true, onAction: async () => { mutations++; return true; } };
  const before = JSON.stringify(workspace);
  const html = render(React.createElement(real.default, props));
  check(html.includes('Deliverable QA workspace') && html.includes('Independent deliverable output acceptance'), 'actual React SSR renders the compiled component');
  check(html.includes('1 / 2 approved') && html.includes('Shared component acceptance does not approve these outputs'), 'shared acceptance never collapses separate output acceptance');
  check(html.includes('Definition revision: 2') && html.includes('Source lines: 273, 317') && html.includes('Versioned source data register'), 'definition revision, source lines and evidence requirements render');
  check(html.includes('Superseded — retained') && html.includes('Current data register') && html.includes('Traceable data correction'), 'versioned evidence retains superseded originals and reasons');
  check(html.includes('Retained reviewer note') && html.includes('Prior approved snapshot retained') && html.includes('Plan scope checked independently'), 'comments, history, snapshot and authorisation are readable');
  check(html.includes('qa-plan') && html.includes('qa-component:&lt;componentId&gt;') && html.includes('qa-output:&lt;deliverableId&gt;') && !html.includes('Grant delegation'), 'delegation scope help is visible without granting controls');
  check(html.includes('Map') && html.includes('QA service for Northern site FFA') && html.includes('Exact agreed Stage 1 BOSTA scope'), 'saved mapping selectors and exact unexpanded BOSTA scope field render');
  check(html.includes('Trigger decision: GIS / spatial outputs') && html.includes('Trigger reason: Animal handling / ethics') && html.includes('Not triggered'), 'explicit trigger decisions and labelled reasons render');
  check(html.includes('Submit current version for review') && html.includes('Add versioned evidence') && !html.includes('Record independent review'), 'owner gets owner workflow controls only');
  check(mutations === 0 && before === JSON.stringify(workspace), 'SSR performs no action or mutation of supplied records');
  assert.deepEqual(real.qaReminderTarget('?componentId=C-1', workspace), { kind: 'component', id: 'C-1' });
  assert.deepEqual(real.qaReminderTarget('?outputId=D-2', workspace), { kind: 'output', id: 'D-2' });
  check(real.qaReminderTarget('?componentId=not-saved', workspace) === null && real.qaReminderTarget('?outputId=constructor', workspace) === null, 'reminder component/output selection matches saved IDs only');
  const staleApproval = structuredClone(workspace); staleApproval.deliverableQA.outputs['D-1'].approval.version = 2;
  check(render(React.createElement(real.default, { ...props, workspace: staleApproval, readOnly: true })).includes('0 / 2 approved'), 'superseded approval never counts as current output acceptance');
  const scopedPlan = structuredClone(workspace); scopedPlan.deliverableQA.deliverables[1].scopeConfirmation = 'Exact retained Stage 1 advice scope';
  check(render(React.createElement(real.default, { ...props, workspace: scopedPlan, readOnly: true })).includes('Confirmed BOSTA scope: Exact retained Stage 1 advice scope'), 'saved BOSTA scope remains available during read-only review');
  const readonly = render(React.createElement(real.default, { ...props, readOnly: true }));
  check(!/<form/.test(readonly) && !readonly.includes('Edit named allocation') && readonly.includes('Read-only workspace'), 'read-only SSR has retained records but no mutation forms');
  const absent = render(React.createElement(real.default, { ...props, library: undefined, readOnly: true }));
  check(absent.includes('Metadata unavailable') && absent.includes('gis') && absent.includes('Current data register'), 'synthetic SSR tolerates absent API library metadata');
  const metadataMissing = render(React.createElement(real.default, { ...props, library: undefined }));
  check(metadataMissing.includes('Service and trigger library metadata is unavailable') && /disabled=""/.test(metadataMissing), 'generation cannot invent services when library metadata is unavailable');
  const noCapabilities = render(React.createElement(real.default, { ...props, capabilities: {} }));
  check(!/<form/.test(noCapabilities), 'absent actor capability identity fails closed');
  const unsupported = render(React.createElement(real.default, { ...props, capabilities: { actorId: 'owner', supportedActions: [] } }));
  check(!/<form/.test(unsupported), 'supportedActions is authoritative for all mutation controls');
  const wrongActor = render(React.createElement(real.default, { ...props, capabilities: capabilities('another-user') }));
  check(!/<form/.test(wrongActor), 'capability identity mismatch fails closed');
  const noCallback = render(React.createElement(real.default, { ...props, onAction: undefined }));
  check(!/<form/.test(noCallback), 'no callback means no mutation forms');
  const busy = render(React.createElement(real.default, { ...props, busy: true }));
  check(busy.includes('aria-busy="true"') && busy.includes('<fieldset disabled=""'), 'parent busy state disables inline action fieldsets');
  const empty = render(React.createElement(real.default, { workspace: { governance: {} }, readOnly: true }));
  check(empty.includes('has not been generated') && empty.includes('No saved project deliverables'), 'empty SSR is informative and safe');
  const archived = render(React.createElement(real.default, { ...props, workspace: { ...workspace, release: { status: 'archived' } } }));
  check(!/<form/.test(archived), 'archived workspace has no mutation controls');
  const unsafe = structuredClone(workspace); unsafe.deliverableQA.components.shared.evidence[1].url = 'javascript:alert(1)';
  const unsafeHtml = render(React.createElement(real.default, { ...props, workspace: unsafe, readOnly: true }));
  check(!unsafeHtml.includes('href="javascript:') && unsafeHtml.includes('Current data register'), 'unsafe evidence URLs remain non-clickable references');
  const restricted = structuredClone(workspace); restricted.deliverableQA.components.shared.evidence = [{ id: 'private-e', restricted: true, title: 'PRIVATE TITLE', url: 'https://example.org/private', authorId: 'private-user' }];
  const privateHtml = render(React.createElement(real.default, { ...props, workspace: restricted, readOnly: true }));
  check(privateHtml.includes('Restricted evidence reference') && !privateHtml.includes('PRIVATE TITLE') && !privateHtml.includes('href="https://example.org/private"'), 'restricted evidence does not expose document metadata or links');

  for (const [status, actorId, expected] of [['assigned', 'owner', 'submit'], ['submitted', 'reviewer', 'review'], ['awaiting_approval', 'approver', 'approve']]) {
    const record = { ...item, status, submission: { version: 3 }, review: { version: 3, decision: 'accepted' } };
    for (const kind of ['component', 'output']) {
      const target = { ...record, id: kind === 'output' ? 'D-1' : 'C-1' };
      const permissions = real.qaItemPermissions({ workspace, record: target, kind, userId: actorId, capabilities: capabilities(actorId) });
      check(permissions[expected], kind + ': correct actor and state permits ' + expected);
      check(!real.qaItemPermissions({ workspace, record: target, kind, userId: 'pm', capabilities: capabilities('pm'), canManage: true })[expected], kind + ': manager cannot sign for allocated ' + expected + ' actor');
      check(!real.qaItemPermissions({ workspace, record: { ...target, ownerId: actorId, reviewerId: actorId }, kind, userId: actorId, capabilities: capabilities(actorId) })[expected], kind + ': independence is required for ' + expected);
    }
  }
  const awaiting = { ...item, status: 'awaiting_approval', submission: { version: 3 }, review: { version: 3, decision: 'accepted' } };
  const permission = patch => real.qaItemPermissions({ workspace, record: { ...awaiting, ...patch }, kind: 'component', userId: 'approver', capabilities: capabilities('approver') });
  check(!permission({ review: { version: 2, decision: 'accepted' } }).approve && !permission({ submission: { version: 2 } }).approve, 'approval requires exact current submission and accepted review');
  check(!permission({ comments: [{ blocking: true }] }).approve, 'unverified blocking comments prevent approval');
  check(!real.hasAcceptedQADelegation({ delegations: { d: { ...workspace.delegations.d, acceptedAt: null } } }, 'approver', 'qa-component:C-1'), 'unaccepted delegation cannot approve');
  check(!real.hasAcceptedQADelegation({ delegations: { d: { ...workspace.delegations.d, revokedAt: '2026-02-01' } } }, 'approver', 'qa-component:C-1'), 'revoked delegation cannot approve');
  check(!real.hasAcceptedQADelegation({ delegations: { d: { ...workspace.delegations.d, expiresAt: '2020-01-01' } } }, 'approver', 'qa-component:C-1'), 'expired delegation cannot approve');
  check(!real.hasAcceptedQADelegation(workspace, 'approver', 'qa-plan'), 'another scope never implies plan authority');
  const submittedPlan = structuredClone(workspace); submittedPlan.deliverableQA.status = 'submitted';
  const seniorHtml = render(React.createElement(real.default, { ...props, workspace: submittedPlan, userId: 'senior', capabilities: capabilities('senior'), canManage: false }));
  check(seniorHtml.includes('Record Senior Ecologist authorisation decision'), 'only named delegated Senior Ecologist gets plan authorisation form');
  const pmHtml = render(React.createElement(real.default, { ...props, workspace: submittedPlan, userId: 'pm', capabilities: capabilities('pm') }));
  check(!pmHtml.includes('Record Senior Ecologist authorisation decision'), 'management permission is not Senior Ecologist authorisation');
  const noPlanDelegation = structuredClone(submittedPlan); noPlanDelegation.delegations.se.acceptedAt = null;
  check(!render(React.createElement(real.default, { ...props, workspace: noPlanDelegation, userId: 'senior', capabilities: capabilities('senior') })).includes('Record Senior Ecologist authorisation decision'), 'plan decision requires accepted qa-plan delegation');
  const draft = structuredClone(workspace); draft.deliverableQA.status = 'draft';
  const draftProps = { ...props, workspace: draft, userId: 'pm', capabilities: capabilities('pm') };
  check(render(React.createElement(real.default, draftProps)).includes('Submit generated QA plan'), 'named Project Manager submits a generated draft with complete triggers');
  draft.deliverableQA.triggerDecisions.gis.decision = 'pending';
  const pending = render(React.createElement(real.default, draftProps));
  check(pending.includes('Plan submission is blocked') && !pending.includes('Submit generated QA plan'), 'pending retained trigger prevents plan submission');
  draft.deliverableQA.triggerDecisions.gis = { decision: 'not_triggered', reason: '' };
  check(render(React.createElement(real.default, draftProps)).includes('Plan submission is blocked'), 'missing not-triggered reason prevents plan submission');

  const values = { mappings: { 'D-1': 'FFA', 'D-2': 'BOSTA_STAGE1', phantom: 'FFA' }, triggerDecisions: { gis: { decision: 'applicable', reason: 'Shared maps required' }, ethics: { decision: 'not_triggered', reason: 'No fauna handling' }, phantom: { decision: 'applicable' } }, scopeConfirmations: { 'D-2': '  Exact client-agreed Stage 1 scope, without acronym expansion.  ' }, reason: 'Retained scope revision' };
  const generated = real.buildGenerationPayload(deliverables, library, values);
  check(generated.mappings.length === 2 && !generated.mappings.some(item => item.id === 'phantom') && !Object.hasOwn(generated.triggerDecisions, 'phantom'), 'generation maps exact current saved deliverables and library triggers only');
  check(generated.scopeConfirmations['D-2'] === values.scopeConfirmations['D-2'], 'BOSTA confirmation preserves the exact supplied scope text');
  assert.throws(() => real.buildGenerationPayload(deliverables, library, { ...values, scopeConfirmations: {} }), /exact agreed/);
  assert.throws(() => real.buildGenerationPayload(deliverables, library, { ...values, triggerDecisions: { ethics: { decision: 'not_triggered', reason: '' } } }), /reason/);
  assert.throws(() => real.buildGenerationPayload(deliverables, library, { ...values, triggerDecisions: { gis: { decision: 'applicable', reason: '' } } }), /reason/);
  assert.throws(() => real.buildGenerationPayload(deliverables, undefined, values), /library/);
  assert.throws(() => real.buildGenerationPayload(deliverables, library, { ...values, mappings: { 'D-1': 'UNSUPPORTED' } }), /supported service/);
  check(true, 'generation validates BOSTA scope, applicable and not-triggered reasons, library metadata and supported mappings');
  const pendingValues = { ...values, triggerDecisions: { ...values.triggerDecisions, gis: { decision: 'pending', reason: '' } } };
  check(real.buildGenerationPayload(deliverables, library, pendingValues).triggerDecisions.gis.decision === 'pending', 'draft generation may retain pending triggers without implying submission');
  check(real.currentQAEvidence(item).map(record => record.id).join(',') === 'E-2', 'submission evidence set excludes all superseded IDs');
  const common = { ownerId: 'owner', reviewerId: 'reviewer', approverId: 'approver', dueDate: '2026-12-20', reason: 'Traceable revision reason', title: 'Versioned QA evidence', url: 'https://example.org/evidence', documentVersion: '3.0', supersedesId: 'E-2', decision: 'accepted', findings: 'Independent acceptance findings', declaration: 'Personal exact-version declaration' };
  for (const kind of ['component', 'output']) {
    for (const mode of ['assign', 'evidence', 'submit', 'review', 'approve', ...(kind === 'output' ? ['revise'] : [])]) {
      index = 0; overrides = { 0: common, 1: true }; updates = []; let payload;
      const form = unit.QAItemActionForm({ mode, kind, record: item, staff, onSubmit: async value => { payload = value; return true; } });
      await form.props.onSubmit(event);
      const expected = mode === 'evidence' ? `add_qa_${kind}_evidence` : `${mode}_qa_${kind}`;
      check(payload?.type === expected && payload.itemVersion === 3 && payload[kind === 'component' ? 'componentId' : 'outputId'] === item.id, expected + ': exact action target and item version');
      check(!Object.hasOwn(payload, kind === 'component' ? 'outputId' : 'componentId'), expected + ': no wrong target field');
      if (mode === 'submit') check(payload.acceptanceConfirmed === true && payload.evidenceIds.join(',') === 'E-2', kind + ': submits CURRENT exact evidence IDs and personal declaration');
      if (mode === 'evidence') check(payload.evidence.type === 'QA evidence' && payload.evidence.classification === 'internal' && payload.evidence.supersedesId === 'E-2' && payload.evidence.reason, kind + ': nested versioned internal QA evidence with correction reason');
      if (mode === 'review') check(payload.decision === 'accepted' && payload.findings, kind + ': independent findings and supported decision');
    }
  }
  for (const action of ['submit_deliverable_qa', 'authorise_deliverable_qa']) {
    index = 0; overrides = { 0: { decision: 'authorised', findings: 'Scope independently reviewed', declaration: 'Personal declaration' }, 1: true }; let payload;
    const form = unit.QAPlanActionForm({ action, qa: workspace.deliverableQA, onSubmit: async value => { payload = value; return true; } });
    await form.props.onSubmit(event);
    check(payload?.type === action && payload.qaPlanVersion === 4 && payload.declaration, action + ': exact plan version and personal declaration');
    if (action === 'authorise_deliverable_qa') check(payload.decision === 'authorised' && payload.findings, 'SE authorisation includes decision and findings');
    else check(!Object.hasOwn(payload, 'decision'), 'plan submission does not directly select a status');
  }
  index = 0; overrides = { 0: values }; let generationPayload;
  const generationForm = unit.QAGenerationForm({ workspace, deliverables, library, onSubmit: async value => { generationPayload = value; return true; } });
  await generationForm.props.onSubmit(event);
  check(generationPayload?.type === 'generate_deliverable_qa' && generationPayload.reason, 'generation inline form emits the supported complete action payload');
  for (const mode of ['submit', 'approve']) {
    index = 0; overrides = { 0: common, 1: false }; let calls = 0;
    const form = unit.QAItemActionForm({ mode, kind: 'component', record: item, onSubmit: async () => { calls++; } });
    await form.props.onSubmit(event);
    check(calls === 0 && updates.some(update => update.index === 2), mode + ': missing personal confirmation fails before callback');
  }
  index = 0; overrides = { 0: { ...common, url: 'https://example.org/evidence?access_token=private' } }; let unsafeCalls = 0;
  const unsafeForm = unit.QAItemActionForm({ mode: 'evidence', kind: 'component', record: item, onSubmit: async () => { unsafeCalls++; } });
  await unsafeForm.props.onSubmit(event);
  check(unsafeCalls === 0, 'signed-token evidence URLs fail before callback');
  index = 0; overrides = { 0: common, 1: true }; let staleEvidenceCalls = 0;
  const staleEvidenceForm = unit.QAItemActionForm({ mode: 'evidence', kind: 'component', record: { ...item, evidence: [] }, onSubmit: async () => { staleEvidenceCalls++; } });
  await staleEvidenceForm.props.onSubmit(event);
  check(staleEvidenceCalls === 0, 'evidence correction cannot supersede a non-current ID');

  index = 0; overrides = {}; let release; let callbackCalls = 0;
  const root = unit.default({ ...props, onAction: () => { callbackCalls++; return new Promise(resolve => { release = resolve; }); } });
  const generation = findElement(root, unit.QAGenerationForm);
  check(Boolean(generation), 'root exposes the integrated generation form for manager testing');
  const first = generation.props.onSubmit({ type: 'generate_deliverable_qa' });
  const concurrent = await generation.props.onSubmit({ type: 'generate_deliverable_qa' });
  check(callbackCalls === 1 && concurrent === false, 'component serialises actions before parent busy re-render');
  release(true); check(await first === true, 'callback success is retained as Promise<boolean>');
  check(await generation.props.onSubmit({ type: 'unsupported_action' }) === false && callbackCalls === 1, 'root guard rejects unsupported action types');
  index = 0; overrides = {}; const conflictRoot = unit.default({ ...props, onAction: async () => false });
  check(await findElement(conflictRoot, unit.QAGenerationForm).props.onSubmit({ type: 'generate_deliverable_qa' }) === false, 'parent conflict refusal is retained without synthetic success');
  index = 0; overrides = {}; const failedRoot = unit.default({ ...props, onAction: async () => { throw new Error('Local conflict test'); } });
  check(await findElement(failedRoot, unit.QAGenerationForm).props.onSubmit({ type: 'generate_deliverable_qa' }) === false, 'parent callback rejection is caught without bypass or mutation');

  const css = fs.readFileSync(path.join(base, 'components/DeliverableQAWorkspace.module.css'), 'utf8');
  require('postcss').parse(css);
  check(['--qa-surface', '--qa-elevated', '--qa-text', '--qa-green', '--qa-blue', '--qa-earth'].every(token => css.includes(token)) && css.includes('Quicksand'), 'paired dark corporate palette and Quicksand font are retained');
  check(css.includes('overflow-x: auto') && css.includes('@container deliverable-qa') && css.includes('minmax(0, 1fr)') && css.includes('overflow-wrap: anywhere'), 'responsive grid, local table overflow and long-record wrapping are explicit');
  check(css.includes(':focus-visible') && css.includes('min-height: 44px') && css.includes('prefers-reduced-motion'), 'labelled controls have visible focus, readable touch targets and reduced-motion support');
  const source = fs.readFileSync(path.join(base, 'components/DeliverableQAWorkspace.js'), 'utf8');
  check(!/useAuth|AuthProvider|fetch\s*\(|localStorage|sessionStorage|supabase|setSession/.test(source), 'workspace has no session, storage or direct API side effects');
  check(!html.includes('Status selector') && !source.includes('set_status') && !source.includes('grant_delegation'), 'no direct state selector or delegation grant action is introduced');
  check(mutations === 0 && before === JSON.stringify(workspace), 'all SSR checks leave supplied project state unchanged');
  console.log('All deliverable QA frontend checks passed. Actual compiled SSR and local callback tests only; no browser, server, credentials, live API or session mutation.');
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
