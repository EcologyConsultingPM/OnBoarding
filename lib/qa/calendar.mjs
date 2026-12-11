import { taskDefinitions } from './engine.mjs';

const definitions = new Map(taskDefinitions.map(task => [task.id, task]));
const FINISHED = new Set(['approved', 'closed', 'na_approved']);

// QA deadlines are reminders, not a second allocation of project hours.
export function qaDeadlineEvents(workspaces, projects, rangeStart, rangeEnd, viewerId = null) {
  const events = [];
  for (const workspace of workspaces) {
    const project = projects.get(workspace.projectId);
    if (!project || project.deleted_at || ['archived', 'complete', 'completed', 'cancelled'].includes(project.status)) continue;
    for (const [kind, records] of [['component', workspace.deliverableQA?.components], ['output', workspace.deliverableQA?.outputs]]) for (const item of Object.values(records || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate || '') || item.dueDate < rangeStart || item.dueDate > rangeEnd || FINISHED.has(item.status)) continue;
      const role = ['submitted','resubmitted'].includes(item.status) ? 'review' : item.status === 'awaiting_approval' ? 'approval' : 'completion';
      const staffUserId = role === 'review' ? item.reviewerId : role === 'approval' ? item.approverId : item.ownerId;
      if (!staffUserId || viewerId && viewerId !== staffUserId || viewerId && item.definition?.id?.startsWith('A1.') && /budget|quotation|proposal|cost/i.test(item.definition?.title || '')) continue;
      events.push({ id: `qa-${workspace.projectId}-${kind}-${item.id}-${role}`, type: 'qa_deadline', startDate: item.dueDate, endDate: item.dueDate, dayPolicy: 'calendar_days', manualWeekend: true, title: `QA ${role}: ${item.title || item.definition?.title || kind}`, staffUserId, projectId: workspace.projectId, projectName: project.name, status: item.status, qaRole: role, detail: 'Open the current deliverable QA record. This reminder does not allocate capacity hours.', href: `/staff/qa?projectId=${encodeURIComponent(workspace.projectId)}&${kind}Id=${encodeURIComponent(item.id)}` });
    }
    for (const task of Object.values(workspace.tasks || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(task.dueDate || '') || task.dueDate < rangeStart || task.dueDate > rangeEnd || FINISHED.has(task.status)) continue;
      const definition = definitions.get(task.id);
      if (!definition) continue;
      const pendingReview = ['submitted', 'resubmitted'].includes(task.status);
      const pendingApproval = ['awaiting_approval', 'na_proposed'].includes(task.status);
      const role = pendingReview ? 'review' : pendingApproval ? 'approval' : 'completion';
      const staffUserId = pendingReview ? task.reviewerId : pendingApproval ? task.approverId : task.ownerId;
      if (!staffUserId || (viewerId && viewerId !== staffUserId)) continue;
      const restricted = definition.sectionId === '00.04';
      if (viewerId && restricted) continue;
      events.push({
        id: `qa-${workspace.projectId}-${task.id}-${role}`,
        type: 'qa_deadline', startDate: task.dueDate, endDate: task.dueDate,
        dayPolicy: 'calendar_days', manualWeekend: true,
        title: `QA ${role}: ${task.id} · ${viewerId && restricted ? 'Restricted establishment control' : definition.title}`,
        staffUserId, projectId: workspace.projectId, projectName: project.name,
        status: task.status, qaTaskId: task.id, qaRole: role,
        detail: 'Open Internal QA for the current task, evidence and personal decision. No extra capacity hours are allocated by this reminder.',
        href: `/staff/qa?projectId=${encodeURIComponent(workspace.projectId)}&taskId=${encodeURIComponent(task.id)}`,
      });
    }
  }
  return events;
}
