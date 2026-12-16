const fs = require('fs');
const path = require('path');
const Module = require('module');
const babel = require('next/dist/compiled/babel/core');
const React = require('react');
const render = require('react-dom/server').renderToStaticMarkup;
const base = path.resolve(__dirname, '..');
let overrides = {}, index = 0, states = [], auth = {};
const reactMock = { ...React, useState(initial) { const i = index++; const value = Object.hasOwn(overrides, i) ? overrides[i] : typeof initial === 'function' ? initial() : initial; states[i] = value; return [value, () => {}]; } };
let dashboard;
function load(file, extra = '') {
  const m = new Module(path.join(base, file), module);
  m.filename = path.join(base, file); m.paths = Module._nodeModulePaths(path.dirname(m.filename));
  const old = m.require.bind(m);
  m.require = function(spec) {
    if (spec === 'react') return reactMock;
    if (spec.startsWith('@babel/runtime/')) return old('next/dist/compiled/' + spec);
    if (spec.endsWith('AuthProvider')) return { useAuth: () => auth };
    if (spec.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
    if (spec.endsWith('ProjectQADashboard')) return dashboard;
    if (spec.endsWith('DeliverableQAWorkspace')) return load('components/DeliverableQAWorkspace.js');
    return old(spec);
  };
  const code = babel.transformSync(fs.readFileSync(m.filename, 'utf8') + extra, { presets: [['next/babel', { 'preset-env': { modules: 'commonjs' } }]], filename: m.filename, babelrc: false, configFile: false }).code;
  m._compile(code, m.filename); return m.exports;
}
function check(condition, message) { if (!condition) throw new Error(message); console.log('PASS', message); }
async function main() {
  dashboard = load('components/ProjectQADashboard.js', '\nexport { QAActionForm, commentAction, releaseLifecycle, acceptedSummary, dueDateISO, displayDueDate, QASetupTaskRow, QASetupBulkForm };');
  const page = load('app/qa-preview/page.js');
  const previewProps = page.default().props.children.find(child => child?.type === dashboard.default).props;
  check(Object.keys(previewProps.initialWorkspace.tasks).length === 251, 'preview retains exactly 251 source task IDs');
  index = 0; overrides = {}; render(React.createElement(dashboard.default, previewProps));
  const tabIndex = states.findIndex(value => value === 'dashboard');
  check(tabIndex >= 0, 'locate tab hook for local rendering tests');
  const stageIndex = states.findIndex(value => value === (previewProps.initialWorkspace.previewStageId || '00'));
  check(stageIndex >= 0, 'locate stage hook for regulatory establishment rendering');
  check(dashboard.dueDateISO('20/01/2027') === '2027-01-20' && dashboard.displayDueDate('2027-01-20') === '20/01/2027', 'setup dates round-trip dd/mm/yyyy and canonical ISO');
  for (const invalid of ['30/02/2027', '31/04/2027', '01/01/0000', 'not-a-date']) check(dashboard.dueDateISO(invalid) === null, 'setup rejects invalid date ' + invalid);
  const setupTask = Object.values(previewProps.initialWorkspace.tasks).find(item => item.status === 'not_started' && !['00.07.08', '02.5.10', '02.8.AC10', '10.09', '10.11', '10.12'].includes(item.id));
  check(Boolean(setupTask), 'setup regression fixture has an eligible catalogue control');
  const draft = { ownerId: 'alpha', reviewerId: 'beta', dueDate: '20/01/2027', setupNote: 'Delivery sequence agreed', status: 'assigned' };
  const rowSave = dashboard.setupRowPatch(setupTask, draft, { isAdmin: true });
  check(rowSave.error === '' && rowSave.payload.type === 'update_setup' && rowSave.payload.taskIds.length === 1 && rowSave.payload.taskIds[0] === setupTask.id && rowSave.payload.dueDate === '2027-01-20' && rowSave.payload.ownerId === 'alpha' && rowSave.payload.reviewerId === 'beta' && rowSave.payload.status === 'assigned', 'single-row setup payload contains exact control, staff and ISO date');
  const noteDraft = { ...draft, setupNote: 'Note-only change' };
  const noteSave = dashboard.setupRowPatch({ ...setupTask, ...draft, dueDate: '2027-01-20' }, noteDraft, { isAdmin: true });
  check(noteSave.payload && Object.keys(noteSave.payload).filter(key => ['ownerId', 'reviewerId', 'status', 'dueDate'].includes(key)).length === 0 && noteSave.payload.setupNote === 'Note-only change', 'setup note-only save does not reset staff, status or date');
  check(dashboard.setupRowPatch(setupTask, { ...draft, ownerId: 'alpha', reviewerId: 'alpha' }, { isAdmin: true }).error.includes('must be different'), 'setup blocks same responsible and reviewer');
  check(dashboard.setupRowPatch(setupTask, { ...draft, dueDate: '30/02/2027' }, { isAdmin: true }).error.includes('valid date'), 'setup blocks calendar-invalid date');
  check(dashboard.setupRowPatch(setupTask, { ...draft, reviewerId: '', dueDate: '' }, { isAdmin: true }).error.includes('need a responsible person'), 'setup blocks incomplete allocation');
  for (const options of [{ readOnly: true }, { isAdmin: false }, { isAdmin: true, busy: true }, { isAdmin: true, conflict: true }]) check(dashboard.setupRowPatch(setupTask, draft, options).payload === null, 'setup read-only/busy/permission guards prevent mutation');
  check(dashboard.setupRowPatch({ ...setupTask, id: '00.07.08' }, draft, { isAdmin: true }).payload === null, 'controlled gate control cannot be changed through setup');
  check(dashboard.setupRowPatch({ ...setupTask, status: 'in_progress' }, draft, { isAdmin: true }).payload === null, 'live work cannot be changed through setup');
  check(dashboard.setupRowPatch(setupTask, { ownerId: setupTask.ownerId || '', reviewerId: setupTask.reviewerId || '', dueDate: dashboard.displayDueDate(setupTask.dueDate), setupNote: setupTask.setupNote || '', status: setupTask.status }, { isAdmin: true }).payload === null, 'unchanged setup row does not submit');
  index = 0;
  overrides = { 0: { ...draft }, 1: '', 2: false };
  const setupRow = render(React.createElement(dashboard.QASetupTaskRow, { task: { ...setupTask, status: 'assigned' }, staff: [{ id: 'alpha', name: 'Alpha Ecologist' }, { id: 'beta', name: 'Beta Ecologist' }], today: '2026-12-16', selected: true, selectable: true, removable: true, busy: false, conflict: false, readOnly: false, isAdmin: true, onToggle: () => {}, onSave: () => {}, onInspect: () => {} }));
  check(setupRow.includes('aria-label="Select ' + setupTask.id) && setupRow.includes('Alpha Ecologist') && setupRow.includes('Beta Ecologist'), 'setup row exposes selection and the full allocated staff dropdown');
  check(setupRow.includes(`aria-label="Responsible person for ${setupTask.id}"`) && setupRow.includes(`aria-label="Independent reviewer for ${setupTask.id}"`) && setupRow.includes(`aria-label="Due date for ${setupTask.id}"`) && setupRow.includes('placeholder="dd/mm/yyyy"') && setupRow.includes(`aria-label="Setup note for ${setupTask.id}"`), 'setup row exposes responsible, reviewer, typed date, calendar picker and note');
  check(setupRow.includes('type="date"') && setupRow.includes('value="2027-01-20"') && setupRow.includes('value="20/01/2027"') && setupRow.includes('setupStatusSelect') && setupRow.includes('>Save</button>'), 'setup row has native calendar, dd/mm/yyyy entry, colour status class and Save');
  index = 0; overrides = { 0: { ...draft }, 1: '', 2: false };
  const inertRow = render(React.createElement(dashboard.QASetupTaskRow, { task: { ...setupTask, status: 'in_progress' }, staff: [], busy: false, conflict: false, readOnly: false, isAdmin: true, onToggle: () => {}, onSave: () => {}, onInspect: () => {} }));
  check((inertRow.match(/disabled=""/g) || []).length >= 6 && /<input[^>]*aria-label="Select [^"]+"[^>]*disabled=""/.test(inertRow) && /<button[^>]*disabled=""[^>]*>Save<\/button>/.test(inertRow), 'started or controlled setup work renders read-only without row selection');
  const qaSource = fs.readFileSync(path.join(base, 'components/ProjectQADashboard.js'), 'utf8');
  check(/Select all shown/.test(qaSource) && /Clear selection/.test(qaSource) && /Edit selected/.test(qaSource) && /Remove eligible/.test(qaSource), 'setup offers select all, clear selection and bulk edit/remove actions');
  check(/slice\(0, 100\)/.test(qaSource) && /current.length < 100/.test(qaSource) && /selectedControlIds.length === selectableSetupRows.length/.test(qaSource), 'setup select-all is bounded to the current stage and 100 eligible controls');
  check(/const removableControl =.*task.source_type === "added_control" \|\| task.applicability === "conditional".*!CONTROLLED_TASKS/.test(qaSource), 'bulk removal is restricted to added or conditional non-controlled controls');
  check(/\[[\"']reviews[\"'], [\"']fieldwork[\"'], [\"']evidence[\"'], [\"']issues[\"']\]\.includes\(id\)/.test(qaSource), 'setup section links retain the four requested QA topic headings');
  const setupCss = fs.readFileSync(path.join(base, 'components/ProjectQADashboard.module.css'), 'utf8');
  check(/\.setupRoot \.workspaceGrid\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)[^}]*\}/s.test(setupCss) && /\.setupRoot \.workspaceGrid > aside\s*\{[^}]*display: none/s.test(setupCss) && /\.setupExplorer \.stageRail\s*\{[^}]*display: flex[^}]*overflow-x: auto/s.test(setupCss) && /\.root \.setupTable\s*\{[^}]*min-width: 1550px/s.test(setupCss), 'setup uses full-width landscape table and horizontal lifecycle rail');
  check(/\.setupTableWrap\s*\{[^}]*overflow: auto/s.test(setupCss) && /@media \(max-width: 760px\)[^{}]*\{[^{}]*\{[^}]*\}[^}]*\.root \.setupTable\s*\{[^}]*display: table/s.test(setupCss), 'setup table scrolls horizontally at narrow widths');
  for (const setupMode of [false, true]) {
    index = 0; overrides = { [stageIndex]: '00' };
    const embedded = render(React.createElement(dashboard.default, { ...previewProps, embedded: true, setupMode }));
    check(embedded.includes(`data-qa-context="${setupMode ? 'setup' : 'tracker'}"`) && !embedded.includes('<h1') && embedded.includes(`<h2>${setupMode ? 'QA process setup' : 'Internal QA'}</h2>`), 'embedded ' + (setupMode ? 'setup' : 'tracker') + ': contextual second-level heading');
    check(!/Confirm &amp; save|Submit for review|Edit allocation|Grant delegation/.test(embedded), 'embedded preview does not gain mutation permissions');
    if (setupMode) {
      check(embedded.includes('Distinct named role allocations') && embedded.includes('Without a due date') && embedded.includes('Configuration saved means named governance has been retained') && embedded.includes('Continue does not save an open form or approve G0'), 'setup counts and guidance distinguish configuration from completion and approval');
    }
    check(embedded.includes('Regulatory, accreditation &amp; licensing requirements') && embedded.includes('all seven considerations') && embedded.includes('the assessment itself cannot be N/A'), 'mandatory regulatory establishment group renders without an N/A bypass');
    check(embedded.includes('Associate Investigators') && embedded.includes('Subcontractor coverage') && embedded.includes('Commencement notification') && embedded.includes('Conditions, changes &amp; reporting'), 'detailed animal-ethics evidence is available in setup and Stage 00');
  }
  const qaCss = fs.readFileSync(path.join(base, 'components/ProjectQADashboard.module.css'), 'utf8');
  check(/\.embedded \.body\s*\{[^}]*container-type: inline-size/.test(qaCss) && !/\.root\s*\{[^}]*container-type/.test(qaCss) && /\.overlay\s*\{[^}]*position: fixed/.test(qaCss), 'container responsiveness stays on the body, outside the viewport-fixed overlay');
  const postcss = require('postcss');
  let embeddedIsolation, overlayZ, footerZ;
  postcss.parse(qaCss).walkRules(rule => {
    if (rule.parent.type !== 'root') return;
    if (rule.selector === '.root' || rule.selector === '.embedded') rule.walkDecls('isolation', declaration => { embeddedIsolation = declaration.value; });
    if (rule.selector === '.overlay') rule.walkDecls('z-index', declaration => { overlayZ = Number(declaration.value); });
  });
  postcss.parse(fs.readFileSync(path.join(base, 'app/globals.css'), 'utf8')).walkRules(rule => {
    if (rule.parent.type === 'root' && rule.selector === '.aps-stage-actions') rule.walkDecls('z-index', declaration => { footerZ = Number(declaration.value); });
  });
  check(embeddedIsolation === 'auto' && overlayZ > footerZ, 'embedded overlay escapes article isolation and stacks above the sticky setup footer');
  for (const tab of ['dashboard', 'stages', 'reviews', 'fieldwork', 'evidence', 'issues', 'audit', 'dates']) {
    index = 0; overrides = { [tabIndex]: tab };
    const html = render(React.createElement(dashboard.default, previewProps));
    check(html.includes('Design preview · illustrative data · no live project changes'), tab + ': preview banner');
    check(!/Confirm &amp; save|Submit for review|Edit allocation|Raise issue|Create plan|Accept my delegation/.test(html), tab + ': no mutation controls');
    check(html.includes('/ec-qa-logo.png'), tab + ': original brand asset');
    if (tab === 'fieldwork') check(html.includes('vegetation-survey'), 'fieldwork shows person/activity readiness');
    if (tab === 'audit') check(html.includes('Illustrative equipment readiness issue'), 'audit shows retained illustrative event');
  }
  for (const detail of [{ kind: 'task', id: '02.1.01' }, { kind: 'gate', id: 'GF' }, { kind: 'plan', id: 'illustrative-plan' }, { kind: 'governance' }]) {
    index = 0; overrides = { 14: detail };
    const html = render(React.createElement(dashboard.default, previewProps));
    check(html.includes('role="dialog"'), detail.kind + ': keyboard-accessible dialog renders');
    check(!/Confirm &amp; save|Edit allocation|Record certification|Grant delegation/.test(html), detail.kind + ': inert preview drawer');
  }
  const commentsPreviewProps = { ...previewProps, initialWorkspace: structuredClone(previewProps.initialWorkspace) };
  commentsPreviewProps.initialWorkspace.gates.GF.comments = [{ id: 'gate-comment', text: 'Gate blocker retained', blocking: true, authorId: 'reviewer', at: '2026-12-01T00:00:00Z' }];
  const previewPlan = (Array.isArray(commentsPreviewProps.initialWorkspace.plans) ? commentsPreviewProps.initialWorkspace.plans : Object.values(commentsPreviewProps.initialWorkspace.plans)).find(plan => plan.id === 'illustrative-plan');
  previewPlan.comments = [{ id: 'plan-comment', text: 'Plan blocker retained', blocking: true, authorId: 'reviewer', at: '2026-12-01T00:00:00Z' }];
  for (const [kind, id, message] of [['gate', 'GF', 'Gate blocker retained'], ['plan', 'illustrative-plan', 'Plan blocker retained']]) {
    index = 0; overrides = { 14: { kind, id } };
    const html = render(React.createElement(dashboard.default, commentsPreviewProps));
    check(html.includes(message) && html.includes('Blocking comment'), `${kind}: retained blocking review comments render`);
    check(!html.includes('Record resolution') && !html.includes('Verify close-out'), `${kind}: read-only preview comment controls remain inert`);
  }
  const readinessPreviewProps = { ...previewProps, initialWorkspace: structuredClone(previewProps.initialWorkspace) };
  const readinessPlan = (Array.isArray(readinessPreviewProps.initialWorkspace.plans) ? readinessPreviewProps.initialWorkspace.plans : Object.values(readinessPreviewProps.initialWorkspace.plans)).find(plan => plan.id === 'illustrative-plan');
  if (readinessPlan.requirements?.[0]) readinessPlan.requirements[0].readiness = { competenceStatus: 'expired' };
  index = 0; overrides = { [tabIndex]: 'fieldwork' };
  check(render(React.createElement(dashboard.default, readinessPreviewProps)).includes('Competence expired'), 'fieldwork displays the server-computed competence status');
  index = 0; overrides = {}; auth = {};
  const signedOut = render(React.createElement(dashboard.default, {}));
  check(signedOut.includes('Sign-in required') && !signedOut.includes('Coastal woodland'), 'signed-out live mode never exposes illustrative records');
  const commonValues = { url: 'https://example.org/controlled-record', title: 'Local test evidence', documentVersion: '2.0', type: 'document', classification: 'internal', reason: 'Test allocation reason', declaration: 'Test personal declaration', requirements: 'team-member,vegetation-survey', requirementRows: [{ userId: 'team-member', activityId: 'vegetation-survey' }], decision: 'accepted', findings: 'Test independent findings', planId: 'PLAN_TEST' };
  const workspace = { version: 4, governance: {}, plans: { PLAN_TEST: { id: 'PLAN_TEST', version: 2 } } };
  const task = { id: '02.1.01', version: 2, evidence: [{ id: 'e1' }, { id: 'e2', supersedesId: 'e1' }], acceptance_criteria: ['Test criterion'] };
  for (const type of ['start_task', 'add_evidence', 'submit_task', 'submit_gate', 'set_plan_requirements', 'review_task', 'certify_release']) {
    index = 0; overrides = { 0: commonValues, 1: true }; let payload;
    const action = { type, taskId: type.includes('task') || type === 'add_evidence' ? task.id : undefined, taskVersion: 2, task: { ...task, ...(type === 'start_task' ? {stageId:'03'} : {}) }, ...(type === 'submit_gate' ? { gateId: 'G1', gateVersion: 2, gate: task } : {}), ...(type === 'set_plan_requirements' ? { planId: 'PLAN_TEST', planVersion: 2, plan: { requirements: [] } } : {}) };
    const form = dashboard.QAActionForm({ action, workspace, staff: [{ id: 'team-member', name: 'Test person' }], isAdmin: false, busy: false, onSubmit: async value => { payload = value; }, onCancel: () => {} });
    await form.props.onSubmit({ preventDefault() {} });
    check(payload?.type === type, type + ': produces supported action payload');
    if (type === 'start_task') check(payload.planId === 'PLAN_TEST', 'Stage 03 start includes the selected exact released plan');
    if (type === 'add_evidence') check(payload.evidence.url === commonValues.url, 'evidence is nested in action.evidence');
    if (type === 'submit_task') check(payload.evidenceIds.length === 1 && payload.evidenceIds[0] === 'e2', 'submission selects exact nonsuperseded evidence set');
    if (type === 'submit_gate') check(Array.isArray(payload.evidence) && payload.evidence.length === 1 && payload.gateVersion === 2, 'gate submission includes reconciliation evidence and exact gate version');
    if (type === 'set_plan_requirements') check(payload.reason && payload.requirements[0].userId === 'team-member', 'readiness requirements include real selected IDs and reason');
    if (type === 'certify_release') check(payload.evidence && payload.declaration, 'certification includes controlled evidence and personal declaration');
  }
  const governanceValues = { projectManagerId: 'pm', seniorEcologistId: 'senior', assessorId: 'assessor', delegatingAuthorityIds: '', projectType: 'NON_BAM' };
  async function governancePayload(version, isAdmin = true) {
    index = 0; overrides = { 0: governanceValues }; let payload;
    const form = dashboard.QAActionForm({ action: { type: 'set_governance' }, workspace: { version, projectType: 'BDAR', governance: {} }, staff: [], isAdmin, busy: false, onSubmit: async value => { payload = value; }, onCancel: () => {} });
    await form.props.onSubmit({ preventDefault() {} });
    return { payload, html: render(form) };
  }
  const initialGovernance = await governancePayload(0, true);
  check(initialGovernance.payload.projectType === 'NON_BAM', 'initial admin governance action includes selected projectType');
  check(initialGovernance.html.includes('Initial project type (cannot be changed after setup)'), 'initial admin form exposes one-time project type selection');
  const savedGovernance = await governancePayload(1, true);
  check(!Object.hasOwn(savedGovernance.payload, 'projectType') && !savedGovernance.html.includes('Initial project type'), 'saved workspace project type is neither editable nor sent');
  const nonAdminGovernance = await governancePayload(0, false);
  check(!Object.hasOwn(nonAdminGovernance.payload, 'projectType'), 'non-admin governance action cannot send projectType');

  for (const [kind, record] of [['gate', { id: 'G1', version: 7, ownerId: 'owner', reviewerId: 'reviewer' }], ['plan', { id: 'PLAN_T', version: 4, ownerId: 'owner', reviewerId: 'reviewer' }]]) {
    for (const type of ['add_comment', 'resolve_comment', 'verify_comment']) {
      const target = dashboard.commentAction(type, { ...record, kind }, { id: 'comment-1' });
      index = 0; overrides = { 0: { text: 'Retained blocking issue', blocking: true, resolution: 'Corrected and linked evidence', findings: 'Independently checked' } }; let payload;
      const form = dashboard.QAActionForm({ action: target, workspace: { version: 8, projectType: 'BDAR', governance: {} }, staff: [], isAdmin: false, busy: false, onSubmit: async value => { payload = value; }, onCancel: () => {} });
      await form.props.onSubmit({ preventDefault() {} });
      const idKey = kind === 'gate' ? 'gateId' : 'planId';
      const versionKey = kind === 'gate' ? 'gateVersion' : 'planVersion';
      check(payload?.type === type && payload[idKey] === record.id && payload[versionKey] === record.version && payload.commentId === 'comment-1', `${kind} ${type} uses exact comment target version`);
      check(!(kind === 'gate' ? Object.hasOwn(payload, 'planId') : Object.hasOwn(payload, 'gateId')), `${kind} ${type} does not include a wrong record target`);
    }
  }

  const historicRelease = dashboard.releaseLifecycle({ gates: { GF: { version: 2 } }, release: { status: 'approved_for_issue', submissions: [{ finalGateVersion: 1, at: '2026-01-01' }], archives: [{ finalGateVersion: 1, at: '2026-01-02' }] } });
  check(historicRelease.currentSubmission === null && historicRelease.currentArchive === null && historicRelease.canSubmit, 'historical receipt/archive do not block current-GF reissue submission');
  const currentReceipt = dashboard.releaseLifecycle({ gates: { GF: { version: 2 } }, release: { status: 'submitted', submissions: [{ finalGateVersion: 2, at: '2026-02-01' }], archives: [] } });
  check(currentReceipt.currentSubmission?.finalGateVersion === 2 && currentReceipt.canArchive, 'archive is offered only after the current final-gate receipt');
  const currentArchive = dashboard.releaseLifecycle({ gates: { GF: { version: 2 } }, release: { status: 'archived', submissions: [{ finalGateVersion: 2 }], archives: [{ finalGateVersion: 2 }] } });
  check(!currentArchive.canSubmit && !currentArchive.canArchive, 'archived current release offers neither duplicate lifecycle action');

  const progress = dashboard.acceptedSummary({ tasks: { a: { id: 'a', status: 'approved' }, b: { id: 'b', status: 'closed' }, c: { id: 'c', status: 'na_approved' }, d: { id: 'd', status: 'not_started' } }, plans: [], issues: [] }, '2026-12-10');
  check(progress.total === 3 && progress.accepted === 2 && progress.naApproved === 1 && progress.percentage === 67, 'completion uses approved/closed applicable controls and separates approved N/A');
  const onlyNA = dashboard.acceptedSummary({ tasks: { c: { id: 'c', status: 'na_approved' } }, plans: [], issues: [] }, '2026-12-10');
  check(onlyNA.total === 0 && onlyNA.accepted === 0 && onlyNA.naApproved === 1 && onlyNA.percentage === 0, 'zero applicable controls report zero progress and separate N/A count');
  const ackPlan = { id: 'P', version: 3, requirementsVersion: 2, requirements: [{ userId: 'u', activityId: 'survey' }] };
  const ackCount = acks => dashboard.acceptedSummary({ tasks: {}, plans: [ackPlan], acknowledgements: acks, issues: [] }, '2026-12-10').acknowledgements;
  check(ackCount([{ planId: 'P', planVersion: 3, requirementsVersion: 1, userId: 'u', activityId: 'survey' }]) === 1, 'prior requirements issuance does not satisfy current individual acknowledgement');
  check(ackCount([{ planId: 'P', planVersion: 3, requirementsVersion: 2, userId: 'u', activityId: 'survey' }]) === 0, 'current plan/person/activity/requirements-version acknowledgement is matched');

  const staffReadiness = structuredClone(previewProps);
  const staffPlan = Object.values(staffReadiness.initialWorkspace.plans)[0];
  staffPlan.requirements[0].readiness = {planVersion:staffPlan.version};
  staffPlan.requirements[0].readinessStatus = {competenceStatus:'current',current:true,readinessPlanVersion:staffPlan.version,flags:{whs:true,access:true,equipment:true,emergency:true}};
  index=0; overrides={ [tabIndex]:'fieldwork' };
  check(render(React.createElement(dashboard.default,staffReadiness)).includes('Competence current'),'actual privacy-safe server readinessStatus renders without private expiry evidence');
  console.log('All local frontend tests passed. No browser, live API, credentials or server used.');
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
