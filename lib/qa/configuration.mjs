// Both parent reads and dashboard reports use the same version floor. Clearing
// loading/error data must not let an older in-flight read restore that data.
export function qaWorkspaceStateUpdate(current, next, identity) {
  if (next && next.projectId !== identity.projectId) return current;
  const workspace = next?.workspace;
  if (workspace && workspace.projectId !== identity.projectId) return current;
  const previous = current?.identity === identity ? current : null;
  const version = previous?.version ?? -1;
  if (!workspace) return { identity, projectId: identity.projectId, workspace: null, version };
  const incomingVersion = Number(workspace.version);
  if (!Number.isFinite(incomingVersion) || incomingVersion < 0 || incomingVersion < version) return current;
  return { identity, projectId: identity.projectId, workspace, version: incomingVersion };
}

// Configuration readiness is separate from G0 approval and task completion.
export function qaConfigurationSummary(workspace) {
  const records = (value) => Array.isArray(value) ? value : Object.values(value || {});
  const tasks = records(workspace?.tasks);
  const applicable = tasks.filter((task) => task.status !== "na_approved");
  const allocated = applicable.filter((task) => task.ownerId && task.reviewerId && task.approverId && new Set([task.ownerId, task.reviewerId, task.approverId]).size === 3);
  const governance = workspace?.governance || {};
  return {
    configured: Number(workspace?.version) > 0 && Boolean(governance.projectManagerId && governance.seniorEcologistId),
    applicable: applicable.length,
    allocated: allocated.length,
    undated: applicable.filter((task) => !task.dueDate).length,
    naApproved: tasks.length - applicable.length,
    naPending: tasks.filter((task) => task.status === "na_proposed").length,
    g0Approved: workspace?.gates?.G0?.status === "approved",
  };
}
