// Parent reads and dashboard reports share the version floor and server assessment.
export function qaWorkspaceStateUpdate(current, next, identity) {
  if (next && next.projectId !== identity.projectId) return current;
  const workspace = next?.workspace;
  if (workspace && workspace.projectId !== identity.projectId) return current;
  const previous = current?.identity === identity ? current : null;
  const version = previous?.version ?? -1;
  if (!workspace) return { identity, projectId: identity.projectId, workspace: null, summary: null, version };
  const incomingVersion = Number(workspace.version);
  if (!Number.isFinite(incomingVersion) || incomingVersion < 0 || incomingVersion < version) return current;
  return { identity, projectId: identity.projectId, workspace, summary: next.summary || null, version: incomingVersion };
}

// Historical approval is a fact, not current source/authority readiness. The server
// summary must travel with this exact workspace, never be recreated on the client.
export function qaConfigurationSummary(workspace, summary = null) {
  const tasks = records(workspace?.tasks);
  const applicable = tasks.filter(task => task.status !== 'na_approved');
  const allocated = applicable.filter(task => task.ownerId && task.reviewerId && task.approverId && new Set([task.ownerId, task.reviewerId, task.approverId]).size === 3);
  const governance = workspace?.governance || {};
  const gate = workspace?.gates?.G0;
  const assessed = records(summary?.gates).find(item => item.id === 'G0');
  const recordedG0Approval = gate?.status === 'approved';
  return {
    configured: Number(workspace?.version) > 0 && Boolean(governance.projectManagerId && governance.seniorEcologistId),
    applicable: applicable.length, allocated: allocated.length,
    undated: applicable.filter(task => !task.dueDate).length,
    naApproved: tasks.length - applicable.length,
    naPending: tasks.filter(task => task.status === 'na_proposed').length,
    recordedG0Approval,
    g0Approved: recordedG0Approval && gate.approval?.version === gate.version && assessed?.version === gate.version && assessed?.ready === true && summary?.deliverableSourceCurrent !== false,
  };
}
const records = value => Array.isArray(value) ? value : Object.values(value || {});
const mirrors = new Set(['00.07.08', '02.5.10', '02.8.AC10', '10.09', '10.11', '10.12']);

// Navigation-only projection: no authority is granted by appearing in a queue.
// Consumers pass the already permission-redacted workspace for sensitive titles.
export function qaCurrentActions(workspace, actor = null) {
  if (!workspace || workspace.release?.status === 'archived') return [];
  const rows = [];
  const add = (kind, item, key) => {
    if (!item || item.restricted) return;
    const id = item.id || key;
    let phase, actorId;
    if (['submitted', 'resubmitted'].includes(item.status) && item.submission?.version === item.version) { phase = 'review'; actorId = item.reviewerId; }
    else if (item.status === 'awaiting_approval' && item.submission?.version === item.version && item.review?.version === item.version && item.review.decision === 'accepted') { phase = 'approval'; actorId = item.approverId; }
    else if (item.status === 'na_proposed' && item.na?.version === item.version) { phase = 'approval'; actorId = item.approverId; }
    else if (['assigned', 'in_progress', 'amendments_required'].includes(item.status)) { phase = 'completion'; actorId = item.ownerId; }
    if (!actorId || !phase) return;
    if (actor && (!actor.activeUserIds.includes(actorId) || !actor.projectMemberIds.includes(actorId))) return;
    rows.push({ kind, id, version: item.version, actorId, phase, status: item.status, dueDate: item.dueDate || null, title: item.title || item.definition?.title || `${kind === 'gate' ? 'Gate' : 'QA'} ${id}` });
  };
  for (const [id, item] of Object.entries(workspace.tasks || {})) if (!mirrors.has(id)) add('task', item, id);
  for (const kind of ['gate', 'plan']) for (const [id, item] of Object.entries(workspace[kind === 'gate' ? 'gates' : 'plans'] || {})) add(kind, item, id);
  const qa = workspace.deliverableQA;
  if (qa) {
    const actorId = ['draft', 'amendments_required'].includes(qa.status) ? workspace.governance?.projectManagerId : qa.status === 'submitted' && qa.submission?.version === qa.version ? workspace.governance?.seniorEcologistId : null;
    if (actorId && (!actor || actor.activeUserIds.includes(actorId) && actor.projectMemberIds.includes(actorId))) rows.push({ kind: 'qa-plan', id: workspace.projectId, version: qa.version, actorId, phase: qa.status === 'submitted' ? 'approval' : 'completion', status: qa.status, dueDate: null, title: 'Generated deliverable QA plan' });
    if (qa.status === 'authorised') for (const kind of ['component', 'output']) for (const [id, item] of Object.entries(qa[kind === 'component' ? 'components' : 'outputs'] || {})) add(kind, item, id);
  }
  return rows;
}
