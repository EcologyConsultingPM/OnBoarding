const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { compile, harness, root, settle } = require('./check_integration_qa_harness.cjs');

async function main() {
  const engine = await import(pathToFileURL(root + '/lib/qa/engine.mjs'));
  const configuration = await import(pathToFileURL(root + '/lib/qa/configuration.mjs'));
  const regulatory = await import(pathToFileURL(root + '/lib/qa/regulatory.mjs'));
  const code = await compile('components/ProjectQADashboard.js', 'ProjectQADashboard');
  const workspace = engine.createQAWorkspace('synthetic-process-project');
  workspace.governance = { projectManagerId: 'synthetic-staff', seniorEcologistId: 'reviewer', delegatingAuthorityIds: [] };
  const body = {
    workspace,
    project: { id: workspace.projectId, name: 'Synthetic process project' },
    staff: [{ id: 'synthetic-staff', name: 'Synthetic responsible person' }, { id: 'reviewer', name: 'Independent reviewer' }],
    audit: [],
    capabilities: { actorId: 'synthetic-staff', supportedActions: engine.ACTION_TYPES, canConfigure: true, canAllocate: true },
    summary: { gates: [] },
    deliverables: [],
    deliverableQALibrary: { services: [], triggers: [] },
  };
  const ui = harness(code, { projectId: workspace.projectId }, { ...configuration, ...regulatory });
  ui.requests[0].respond(body); await settle(); ui.render(); ui.render();

  const nav = () => ui.nodes(n => n.type === 'nav' && n.props?.['aria-label'] === 'Project QA views')[0];
  const child = () => ui.nodes(n => n.type === 'DeliverableQAWorkspace')[0];
  const controls = () => nav().props.children.flat(Infinity).filter(n => n?.type === 'button');
  const labels = ['Overview', 'Deliverable QA', 'Stage explorer', 'Reviews & approvals', 'Fieldwork readiness', 'Evidence & references', 'Issues & changes', 'Audit history', 'QA dates'];

  assert.deepEqual(controls().map(n => ui.textOf(n).trim()), labels);
  assert.equal(ui.nodes(n => n.type === 'select' && n.props?.['aria-label'] === 'More QA tools').length, 0);
  assert(ui.nodes(n => n.props?.['aria-label'] === 'QA summary').length);
  assert(ui.nodes(n => n.props?.['aria-label'] === 'Project approval gates').length);
  assert(ui.textOf(ui.tree).includes('Deliverable QA overview'));
  assert(ui.textOf(ui.tree).includes('Regulatory establishment references'));
  assert(ui.nodes(n => n.props?.['aria-label'] === 'Project governance summary').length);

  const originalChild = child().props.key;
  for (const label of labels.slice(1)) {
    ui.click(label);
    const selected = controls().find(n => ui.textOf(n).trim() === label);
    assert.equal(selected.props['aria-current'], 'page', label + ': active tab');
    assert.equal(child().props.key, originalChild, label + ': retained workspace instance');
  }

  ui.click('Stage explorer');
  assert(ui.textOf(ui.tree).includes('Stage 00'));
  assert(ui.textOf(ui.tree).includes('00.07.01'));

  ui.click('Deliverable QA');
  const deliverableSection = ui.nodes(n => n.type === 'section' && n.props?.hidden === false).find(n => ui.textOf(n).includes('Deliverable QA'));
  assert(deliverableSection, 'Deliverable QA view is visible when selected');

  ui.click('Reviews & approvals');
  assert(ui.nodes(n => n.type === 'select' && n.props?.['aria-label'] === 'Queue type').length);
  ui.click('Overview');
  assert(ui.nodes(n => n.props?.['aria-label'] === 'QA summary').length);

  assert(ui.requests.every(r => !r.init.method || r.init.method === 'GET'), 'Navigation remains read-only');
  assert.equal(Object.keys(workspace.tasks).length, 251);
  assert.equal(ui.storage.length, 0);
  console.log('PASS actual QA component: streamlined nine-tab navigation, retained workspace instance, stage explorer, deliverable view, review queue, governance/summary panels, 251 controls and GET-only navigation.');
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
