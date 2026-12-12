const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { compile, harness, check, read, root, requireApp, settle } = require('./check_integration_qa_harness.cjs');
async function main() {
  const configuration = await import(pathToFileURL(root + '/lib/qa/configuration.mjs'));
  const engine = await import(pathToFileURL(root + '/lib/qa/engine.mjs'));
  const regulatory = await import(pathToFileURL(root + '/lib/qa/regulatory.mjs'));
  const staffId = 'synthetic-staff';
  const workspace = engine.createQAWorkspace('synthetic-project');
  workspace.governance = { projectManagerId: staffId, seniorEcologistId: 'senior', delegatingAuthorityIds: [] };
  const qaBody = { workspace, project: { id: workspace.projectId, name: 'Synthetic current project' }, staff: [{ id: staffId, name: 'Synthetic named person' }, { id: 'reviewer', name: 'Independent reviewer' }], audit: [], capabilities: { actorId: staffId, supportedActions: engine.ACTION_TYPES, canConfigure: true, canAllocate: true }, deliverables: [], deliverableQALibrary: { version: 1, services: [{ id: 'MEMO' }], triggers: [] }, summary: { gates: [] } };
  const extra = { ...configuration, ...regulatory };
  const code = await compile('components/ProjectQADashboard.js', 'ProjectQADashboard');
  const ui = harness(code, { projectId: workspace.projectId }, extra);
  ui.requests[0].respond(qaBody); await settle(); ui.render(); ui.render();
  const child = () => ui.nodes(n => n.type === 'DeliverableQAWorkspace')[0];
  assert(child());
  const originalKey = child().props.key;
  const labels = ui.nodes(n => n.props?.['aria-label']).map(n => n.props['aria-label']);
  assert(labels.indexOf('Project QA views') < labels.indexOf('Project governance summary'));
  assert.equal(child().props.active, false);
  ui.click('Deliverable QA'); assert.equal(child().props.active, true);
  child().props.onDirtyChange(true); ui.render();
  ui.window.dispatchEvent({ type: 'ec:project-sources-changed', detail: { projectId: workspace.projectId } }); ui.render();
  assert(child()); assert.equal(child().props.key, originalKey);
  assert.equal(ui.requests.length, 1, 'Dirty child defers background replacement, not just display.');
  assert(ui.textOf(ui.tree).includes('server refresh is pending'));
  ui.click('Overview'); assert(child()); assert.equal(child().props.active, false); assert.equal(child().props.key, originalKey);
  ui.click('Deliverable QA'); assert.equal(child().props.key, originalKey);
  ui.setToken('synthetic-token-B'); ui.render(); ui.render();
  assert.equal(ui.requests.length, 2); assert.equal(ui.requests[1].init.headers.Authorization, 'Bearer synthetic-token-B');
  assert.equal(child().props.canManage, true, 'Dirty generation form eligibility does not disappear during token reconciliation.'); assert.equal(child().props.busy, true);
  const fresh = { ...qaBody, workspace: { ...workspace, version: 9 } };
  ui.requests[1].respond(fresh); await settle(); ui.render();
  assert.equal(child().props.workspace.version, 0); assert.equal(child().props.key, originalKey);
  assert.equal(await child().props.onAction({ type: 'raise_issue' }), false, 'Pending reconciliation does not submit the stale draft.');
  ui.click('Discard local drafts and refresh');
  assert.equal(ui.requests.length, 3); ui.requests[2].respond(fresh); await settle(); ui.render();
  assert.equal(child().props.workspace.version, 9); assert.notEqual(child().props.key, originalKey);
  check('SYNC-02', 'actual dirty child stays mounted across overview/detail, source invalidation and token rotation; newer version deferred, stale signing blocked, explicit discard reconciles');

  ui.click('Governance'); ui.click('Edit governance');
  const actionNode = () => ui.nodes(n => typeof n.type === 'function' && n.type.name === 'QAActionForm')[0];
  assert(actionNode()); const actionKey = actionNode().props.key;
  ui.setToken('synthetic-token-C'); ui.render(); ui.render(); assert(actionNode());
  assert.equal(actionNode().props.key, actionKey);
  assert.equal(ui.requests.at(-1).init.headers.Authorization, 'Bearer synthetic-token-C');
  ui.requests.at(-1).respond({ ...fresh, capabilities: {} }); await settle(); ui.render();
  assert(actionNode()); assert.equal(actionNode().props.key, actionKey); assert.equal(actionNode().props.isAdmin, false);
  const staleRequestCount = ui.requests.length;
  ui.setUser('other-user'); ui.render(); ui.render(); assert(!actionNode()); assert(!child());
  assert(ui.requests.length > staleRequestCount);
  ui.setUser(null); ui.render(); ui.render(); assert(!actionNode()); assert(!child());
  ui.requests.at(-1).respond(fresh); await settle(); ui.render(); assert(!child());
  check('SYNC-03', 'same user token update retains drawer/key and revalidates permissions; true identity/sign-out clears private tree and rejects in-flight prior identity response');

  const navigation = harness(code, { projectId: workspace.projectId }, extra);
  const pending = { id: 'C-queue', version: 2, status: 'submitted', ownerId: 'owner', reviewerId: staffId, approverId: 'approver', submission: { version: 2 }, review: null, definition: { title: 'Undated component review' } };
  const queueWorkspace = { ...workspace, deliverableQA: { status: 'authorised', version: 1, components: { 'C-queue': pending }, outputs: { 'O-queue': { ...pending, id: 'O-queue', title: 'Dated output review', dueDate: '2026-12-18' } }, triggerDecisions: {}, history: [] } };
  navigation.requests[0].respond({ ...qaBody, workspace: queueWorkspace }); await settle(); navigation.render(); navigation.render();
  navigation.click('Reviews & approvals');
  assert(navigation.textOf(navigation.tree).includes('Undated component review'));
  assert(navigation.textOf(navigation.tree).includes('Dated output review'));
  const componentRow = navigation.nodes(n => n.type === 'button' && typeof n.props?.onClick === 'function' && navigation.textOf(n).includes('C-queue') && navigation.textOf(n).includes('Undated component review'))[0];
  assert(componentRow); componentRow.props.onClick(); navigation.render();
  const focused = navigation.nodes(n => n.type === 'DeliverableQAWorkspace')[0];
  assert.equal(focused.props.active, true); assert.equal(focused.props.focusTarget.kind, 'component'); assert.equal(focused.props.focusTarget.id, 'C-queue');
  navigation.click('Stages & checks');
  for (const taskId of ['00.01.01', '08.01', '10.07']) {
    const search = navigation.nodes(n => n.type === 'input' && n.props.placeholder === 'Search requirements, IDs or people')[0];
    assert(search); search.props.onChange({ target: { value: taskId } }); navigation.render();
    assert(navigation.textOf(navigation.tree).includes(`${taskId} · Stage ${taskId.split('.')[0]}`));
    assert(navigation.nodes(n => n.props?.role === 'dialog').length);
  }
  assert.equal(Object.keys(queueWorkspace.tasks).length, 251);
  assert(navigation.requests.every(r => !r.init.method || r.init.method === 'GET'));
  check('QA-INT-03/04', 'actual component/output queue links reveal dedicated target; navigation precedes governance; exact Stage00/08/10 IDs open stage/detail, preserving 251 records and GET-only navigation');

  const generationProps = { workspace, deliverables: [{ id: 'D', title: 'Exact BOSTA scope', type: 'BOSTA_STAGE1' }], library: { services: [{ id: 'BOSTA_STAGE1' }], triggers: [{ id: 'ethics', title: 'Ethics' }] }, onSubmit: async () => false };
  const form = harness(await compile('components/DeliverableQAWorkspace.js', 'QAGenerationForm'), generationProps);
  const reasonField = () => form.nodes(n => typeof n.type === 'function' && n.type.name === 'Field' && n.props.label === 'Generation or revision reason')[0];
  reasonField().props.onChange({ target: { value: 'Unsaved personal generation reason' } }); form.render();
  generationProps.busy = true; form.render(); generationProps.busy = false; form.render();
  assert.equal(reasonField().props.value, 'Unsaved personal generation reason');
  let dirty = false;
  const actualChild = harness(await compile('components/DeliverableQAWorkspace.js', 'DeliverableQAWorkspace'), { workspace, onDirtyChange: value => { dirty = value; }, readOnly: true });
  actualChild.tree.props.onInputCapture(); assert(dirty);
  assert.equal(form.storage.length, 0);
  check('SYNC-02', 'actual generation form keeps unsaved reason under busy/background props and actual child input capture signals dirty without storage');

  const formSource = 'components/DeliverableQAWorkspace.js';
  const formCases = [
    ['QAPlanActionForm', { action: 'authorise_deliverable_qa', qa: { version: 2 } }, 'Senior Ecologist findings'],
    ['QAItemActionForm', { mode: 'evidence', kind: 'component', record: { id: 'C', version: 2, evidence: [], comments: [] } }, 'Evidence title'],
    ['QAItemActionForm', { mode: 'review', kind: 'output', record: { id: 'O', version: 2, evidence: [], comments: [] } }, 'Independent review findings'],
    ['QAItemActionForm', { mode: 'submit', kind: 'component', record: { id: 'C', version: 2, evidence: [], comments: [] } }, 'Personal declaration'],
    ['QACommentActionForm', { mode: 'add', kind: 'output', record: { id: 'O', version: 2, comments: [] } }, 'Review comment'],
  ];
  for (const [expose, props, label] of formCases) {
    props.onSubmit = async () => false;
    const editor = harness(await compile(formSource, expose), props);
    const field = () => editor.nodes(n => typeof n.type === 'function' && n.type.name === 'Field' && n.props.label === label)[0];
    assert(field(), label);
    field().props.onChange({ target: { value: `Unsaved ${label}` } }); editor.render();
    props.busy = true; editor.render(); props.busy = false; editor.render();
    assert.equal(field().props.value, `Unsaved ${label}`);
    assert.equal(editor.requests.length, 0); assert.equal(editor.storage.length, 0);
  }
  for (const label of ['Trigger reason: Ethics', 'Exact agreed Stage 1 BOSTA scope for Exact BOSTA scope']) {
    const field = () => form.nodes(n => typeof n.type === 'function' && n.type.name === 'Field' && n.props.label === label)[0];
    assert(field(), label); field().props.onChange({ target: { value: `Unsaved exact ${label}` } }); form.render();
    generationProps.busy = true; form.render(); generationProps.busy = false; form.render();
    assert.equal(field().props.value, `Unsaved exact ${label}`);
  }
  check('SYNC-02', 'real plan, evidence, independent review, personal declaration, comment, trigger finding and exact BOSTA scope forms retain input through background busy transitions');

  const races = harness(code, { projectId: workspace.projectId }, extra);
  races.requests[0].respond(qaBody); await settle(); races.render(); races.render();
  races.window.dispatchEvent({ type: 'ec:project-sources-changed', detail: { projectId: workspace.projectId } }); races.render();
  assert(races.nodes(n => n.type === 'DeliverableQAWorkspace').length);
  races.window.dispatchEvent({ type: 'ec:project-sources-changed', detail: { projectId: workspace.projectId } }); races.render();
  races.requests[2].respond(fresh); await settle(); races.render();
  races.requests[1].respond({ error: 'Synthetic older read failure' }, 500); await settle(); races.render();
  assert.equal(races.nodes(n => n.type === 'DeliverableQAWorkspace')[0].props.workspace.version, 9);
  assert(!races.textOf(races.tree).includes('Synthetic older read failure'));
  races.nodes(n => n.type === 'DeliverableQAWorkspace')[0].props.onDirtyChange(true); races.render();
  races.setToken('synthetic-revalidation-failure'); races.render();
  races.requests.at(-1).respond({ error: 'Synthetic current read failure' }, 500); await settle(); races.render();
  const retainedChild = races.nodes(n => n.type === 'DeliverableQAWorkspace')[0];
  assert(retainedChild && retainedChild.props.busy && retainedChild.props.canManage);
  assert.equal(retainedChild.props.workspace.version, 9);
  check('SYNC-02/03', 'in-flight background GET keeps child mounted, latest response wins over older failure, current refresh error retains dirty forms with signing paused');

  const postcss = requireApp('postcss');
  const luminance = hex => {
    const rgb = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
  };
  const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  for (const file of ['ProjectQADashboard.module.css', 'DeliverableQAWorkspace.module.css']) {
    const css = read('components/' + file), ast = postcss.parse(css), tokens = {};
    ast.walkRules('.root', rule => rule.walkDecls(decl => { if (decl.prop.startsWith('--')) tokens[decl.prop] = decl.value; }));
    const resolve = value => /^var\((--[^)]+)\)$/.test(value) ? resolve(tokens[value.match(/^var\((--[^)]+)\)$/)[1]]) : value;
    const fg = ['--qa-text', '--qa-muted', '--qa-green', '--qa-blue', '--qa-earth', '--qa-red'].map(key => resolve(tokens[key]));
    const bg = ['--qa-surface', '--qa-elevated', '--qa-hover'].map(key => resolve(tokens[key]));
    for (const a of fg) for (const b of bg) assert(contrast(a, b) >= 4.5, `${file}: ${a} on ${b}: ${contrast(a,b)}`);
    for (const [a, b] of [['--qa-green', '--qa-good-bg'], ['--qa-blue', '--qa-blue-bg'], ['--qa-earth', '--qa-amber-bg'], ['--qa-red', '--qa-red-bg']]) assert(contrast(resolve(tokens[a]), resolve(tokens[b])) >= 4.5);
    for (const b of ['#326331', '#2c552d']) assert(contrast(resolve(tokens['--qa-text']), b) >= 4.5);
    ast.walkDecls('color', decl => { const value = resolve(decl.value); if (/^#[0-9a-f]{6}$/i.test(value)) assert(fg.includes(value), `${file}: unexpected text colour ${value}`); });
    assert(css.includes('EC Quicksand'));
  }
  assert(/\.taskId\s*\{[^}]*font-size: 13px/.test(read('components/ProjectQADashboard.module.css')));
  check('QA-INT-05', 'both scoped Quicksand themes parse; all text tokens meet >=4.5 on every resting surface, semantic pairs and primary buttons; essential IDs 13px');
  console.log('All actual-component QA integration checks passed. No browser, MCP, credentials, live API/DB or application build.');
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
