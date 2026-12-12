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
  const body = { workspace, project: { id: workspace.projectId, name: 'Synthetic process project' }, staff: [{ id: 'synthetic-staff', name: 'Synthetic responsible person' }, { id: 'reviewer', name: 'Independent reviewer' }], audit: [], capabilities: { actorId: 'synthetic-staff', supportedActions: engine.ACTION_TYPES, canConfigure: true, canAllocate: true }, summary: { gates: [] }, deliverables: [], deliverableQALibrary: { services: [], triggers: [] } };
  const ui = harness(code, { projectId: workspace.projectId }, { ...configuration, ...regulatory });
  ui.requests[0].respond(body); await settle(); ui.render(); ui.render();
  const overview = () => ui.nodes(n => n.props?.['aria-label'] === 'QA overview')[0];
  const nav = () => ui.nodes(n => n.type === 'nav' && n.props?.['aria-label'] === 'Project QA views')[0];
  const child = () => ui.nodes(n => n.type === 'DeliverableQAWorkspace')[0];
  const more = () => ui.nodes(n => n.type === 'select' && n.props?.['aria-label'] === 'More QA tools')[0];
  const controls = () => nav().props.children.flat(Infinity).filter(n => n?.type === 'button');
  assert.deepEqual(controls().map(n => ui.textOf(n).trim()), ['Overview', 'Stages & checks', 'Deliverable QA', 'Reviews & approvals']);
  assert.equal(overview().props.hidden, false);
  assert.equal(ui.nodes(n => n.type === 'button' && n.props?.['data-qa-stage']).length, 11);
  assert(more());
  const options = more().props.children.flat(Infinity).filter(n => n?.type === 'option');
  assert.equal(options.length, 6);
  assert(ui.textOf(overview()).includes('Next required action'));
  assert(ui.textOf(overview()).includes('Step 5'));
  assert(ui.textOf(overview()).includes('Step 6'));
  assert(ui.textOf(overview()).includes('Step 7'));
  assert(ui.textOf(overview()).includes('Not started'));
  assert(!ui.textOf(overview()).includes('Stage 00 to 10 process Pass'));
  const originalChild = child().props.key;
  for (const label of ['Stages & checks', 'Deliverable QA', 'Reviews & approvals']) {
    ui.click(label);
    assert.equal(overview().props.hidden, true, label + ': overview hidden');
    assert.equal(child().props.key, originalChild, 'Retained draft instance');
  }
  for (const value of ['fieldwork', 'evidence', 'issues', 'audit', 'dates']) {
    more().props.onChange({ target: { value } }); ui.render();
    assert.equal(more().props.value, value);
    assert.equal(overview().props.hidden, true);
    assert.equal(child().props.key, originalChild);
  }
  ui.click('Overview');
  assert.equal(overview().props.hidden, false);
  assert.equal(more().props.value, '');
  const stage8 = ui.nodes(n => n.type === 'button' && n.props?.['data-qa-stage'] === '08')[0];
  stage8.props.onClick(); ui.render();
  assert.equal(overview().props.hidden, true);
  const stageHeading = ui.nodes(n => n.props?.className === 'sectionHeading')[0];
  assert(ui.textOf(stageHeading).includes('BAM-C'));
  ui.click('Overview'); ui.click('Open next requirement');
  assert(ui.nodes(n => n.props?.role === 'dialog').length);
  assert(ui.textOf(ui.tree).includes('00.01.01'));
  assert(ui.requests.every(r => !r.init.method || r.init.method === 'GET'), 'Navigation remains read-only');
  assert.equal(Object.keys(workspace.tasks).length, 251);
  assert.equal(ui.storage.length, 0);

  const missing = harness(code, { projectId: workspace.projectId }, { ...configuration, ...regulatory });
  missing.requests[0].respond({ ...body, workspace: { ...workspace, governance: {} } }); await settle(); missing.render(); missing.render();
  assert(missing.textOf(missing.tree).includes('Confirm project governance and QA allocations'));
  missing.click('Open next requirement');
  assert(missing.nodes(n => n.props?.role === 'dialog').length);
  assert(missing.textOf(missing.tree).includes('Governance & delegated authority'));
  assert(missing.requests.every(r => !r.init.method || r.init.method === 'GET'));
  for (const status of ['amendments_required', 'assigned']) {
    const blockedWorkspace = { ...workspace, tasks: { ...workspace.tasks,
      '00.01.01': { ...workspace.tasks['00.01.01'], status: 'assigned', ownerId: 'synthetic-staff' },
      '00.01.02': { ...workspace.tasks['00.01.02'], status, ownerId: 'synthetic-staff', comments: status === 'assigned' ? [{ id: 'comment', blocking: true, text: 'Actual blocking review comment' }] : [] },
    } };
    const blocked = harness(code, { projectId: workspace.projectId }, { ...configuration, ...regulatory });
    blocked.requests[0].respond({ ...body, workspace: blockedWorkspace }); await settle(); blocked.render(); blocked.render();
    const next = blocked.nodes(n => n.props?.['aria-label'] === 'Next required action')[0];
    assert(blocked.textOf(next).includes(status === 'assigned' ? 'Resolve blocking review comments' : 'Amend current work'));
    assert(blocked.textOf(next).includes('00.01.02'));
    blocked.click('Open next requirement');
    const drawer = blocked.nodes(n => n.props?.role === 'dialog')[0];
    assert(blocked.textOf(drawer).includes('00.01.02'));
    assert(blocked.requests.every(r => !r.init.method || r.init.method === 'GET'));
  }
  const issueWorkspace = { ...workspace, issues: [{ id: 'blocking-issue', title: 'Actual unresolved major issue', severity: 'major', stageId: '00', status: 'resolved', resolvedAt: '2026-12-11T00:00:00Z' }] };
  const issue = harness(code, { projectId: workspace.projectId }, { ...configuration, ...regulatory });
  issue.requests[0].respond({ ...body, workspace: issueWorkspace }); await settle(); issue.render(); issue.render();
  assert(issue.textOf(issue.nodes(n => n.props?.['aria-label'] === 'Next required action')[0]).includes('Independently verify issue closure'));
  issue.click('Open next requirement');
  assert.equal(issue.nodes(n => n.props?.['aria-label'] === 'More QA tools')[0].props.value, 'issues');
  assert(issue.requests.every(r => !r.init.method || r.init.method === 'GET'));
  console.log('PASS actual QA component: four primary views, five More tools, overview panels hidden in detail views, 11 stage outcomes, setup/stage distinction, next task/governance routing, retained drafts, 251 controls and GET-only navigation.');
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
