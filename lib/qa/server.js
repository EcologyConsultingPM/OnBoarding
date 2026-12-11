import { createQAWorkspace, summariseQA, applyQAAction, gateBlockers, currentGateApproval, QAError, ACTION_TYPES, taskDefinitions, deliverableQALibrary, deliverableSourceMatches } from './engine.mjs';
import { qaCurrentActions } from './configuration.mjs';

export const QA_STATE_TABLE = 'project_qa_workspaces';
export const QA_STATE_COLUMN = 'workspace';
export const QA_AUDIT_TABLE = 'project_qa_audit';
export const QA_RPC = 'project_qa_commit';
export const QA_PROJECT_COLUMNS = 'id,name,client_name,client_contact,sharepoint_link,sharepoint_label,project_lead_user_id,overseeing_senior_ecologist_user_id,status,deleted_at';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 200;
export function validQAId(value) { if (typeof value !== 'string' || !UUID.test(value)) throw new QAError('QA_INVALID_INPUT', 'A valid project UUID is required.'); return value; }
export function qaAudience(access, request, body = null) { return !access.isAdmin || new URL(request.url).searchParams.get('audience') === 'staff' || body?.audience === 'staff' ? 'staff' : 'admin'; }
export function qaSchemaMissing(error) { return ['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error?.code); }
export function qaErrorResponse(error) {
  let known = error;
  if (!(known instanceof QAError)) {
    if (qaSchemaMissing(error)) known = new QAError('QA_SCHEMA_REQUIRED', 'The reviewed Project QA migration must be installed before this module can be used.', 503);
    else { const match = String(error?.message || '').match(/(QA_[A-Z_]+):\s*(.*)/); if (match) known = new QAError(match[1], match[2], ['QA_FORBIDDEN', 'QA_NOT_ACTIVE_TEAM', 'QA_INACTIVE_ACTOR'].includes(match[1]) ? 403 : ['QA_STALE_VERSION', 'QA_STATE_CONFLICT'].includes(match[1]) ? 409 : 400); }
  }
  return known instanceof QAError ? Response.json({ error: known.message, code: known.code, ...(Object.keys(known.details).length ? { details: known.details } : {}) }, { status: known.status }) : null;
}
async function pages(makeQuery) {
  const rows = [];
  for (let page = 0; page < 50; page += 1) {
    const { data, error } = await makeQuery().limit(PAGE).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw error; rows.push(...(data || [])); if ((data || []).length < PAGE) return rows;
  }
  throw new QAError('QA_LIMIT', 'This query exceeded its bounded directory/project size. Narrow the project scope.', 503);
}
export async function qaDirectory(admin, now) {
  const result = [];
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PAGE }); if (error) throw error;
    const users = data?.users || [];
    for (const user of users) {
      if (user.deleted_at || user.user_metadata?.staff_directory_active === false || (user.banned_until && Date.parse(user.banned_until) > Date.parse(now)) || !String(user.email || '').toLowerCase().endsWith('@ecologyconsulting.au')) continue;
      const meta = user.user_metadata || {};
      result.push({ id: user.id, name: String(meta.full_name || meta.name || [meta.first_name || meta.firstName, meta.last_name || meta.lastName].filter(Boolean).join(' ') || user.email || user.id).slice(0, 300) });
    }
    if (users.length < PAGE) return result;
  }
  throw new QAError('QA_LIMIT', 'The active staff directory exceeded the bounded supported size.', 503);
}
export async function qaTeam(admin, project, directory) {
  const [allocations, activities] = await Promise.all([
    pages(() => admin.from('project_allocations').select('id,staff_user_id,role_on_project').eq('project_id', project.id).eq('active', true).order('id')),
    pages(() => admin.from('project_activities').select('id,staff_user_id,acceptance_status').eq('project_id', project.id).eq('is_active', true).order('id')),
  ]);
  const roles = new Map(); const add = (id, role) => { if (id && !roles.has(id)) roles.set(id, role || 'Project team'); };
  add(project.project_lead_user_id, 'Project Manager'); add(project.overseeing_senior_ecologist_user_id, 'Overseeing Senior Ecologist'); allocations.forEach(r => add(r.staff_user_id, r.role_on_project));
  for (let offset = 0; offset < activities.length; offset += 100) {
    const batch = activities.slice(offset, offset + 100);
    const assignments = await pages(() => admin.from('project_activity_assignees').select('id,activity_id,staff_user_id,role,acceptance_status,removed_at').in('activity_id', batch.map(r => r.id)).order('id'));
    const withAssignments = new Set(assignments.map(r => r.activity_id));
    for (const row of assignments) if (!row.removed_at && ['accepted', 'actioned'].includes(row.acceptance_status)) add(row.staff_user_id, row.role);
    for (const row of batch) if (!withAssignments.has(row.id) && ['accepted', 'actioned'].includes(row.acceptance_status)) add(row.staff_user_id, 'Project activity team');
  }
  return directory.filter(person => roles.has(person.id)).map(person => ({ id: person.id, name: person.name, role: roles.get(person.id), projectId: project.id }));
}
export async function qaProjectContext(access, projectId, audience, directory, now) {
  validQAId(projectId);
  const { data: project, error } = await access.admin.from('projects').select(QA_PROJECT_COLUMNS).eq('id', projectId).is('deleted_at', null).limit(1).maybeSingle();
  if (error) throw error; if (!project || (audience === 'staff' && project.status !== 'active')) throw new QAError('QA_NOT_FOUND', 'Project not found in the authorised QA scope.', 404);
  if (!directory.some(person => person.id === access.user.id)) throw new QAError('QA_INACTIVE_ACTOR', 'An active internal staff-directory account is required.', 403);
  const staff = await qaTeam(access.admin, project, directory), projectMemberIds = staff.map(p => p.id);
  if (audience === 'staff' && !projectMemberIds.includes(access.user.id)) throw new QAError('QA_FORBIDDEN', 'You are not an active allocated member of this project.', 403);
  return { project, staff, actor: { id: access.user.id, isAdmin: audience === 'admin' && !!access.isAdmin, projectMemberIds, activeUserIds: directory.map(p => p.id) }, now };
}
export async function qaReadDeliverables(admin, projectId) {
  return pages(() => admin.from('project_deliverables').select('id,deliverable_type,title,due_date').eq('project_id', projectId).eq('is_active', true).order('id'));
}
export async function qaReadWorkspace(admin, projectId) {
  const { data, error } = await admin.from(QA_STATE_TABLE).select('project_id,version,workspace,updated_at').eq('project_id', projectId).limit(1).maybeSingle();
  if (error) throw error;
  if (data && (data.workspace?.projectId !== projectId || data.workspace.version !== data.version)) throw new QAError('QA_STATE_CONFLICT', 'QA workspace identity/version mismatch requires administrative investigation.', 409);
  return data?.workspace || createQAWorkspace(projectId);
}
export async function qaReadAudit(admin, projectId) {
  const { data, error } = await admin.from(QA_AUDIT_TABLE).select('id,project_id,version,actor_id,action,entity_id,created_at').eq('project_id', projectId).order('version', { ascending: false }).limit(50);
  if (error) throw error; return data || [];
}
const commercialIds = new Set(taskDefinitions.filter(d => d.sectionId === '00.04').map(d => d.id));
function redactItem(item, restricted = false) {
  if (restricted) return { id: item.id, status: item.status, ownerId: item.ownerId, reviewerId: item.reviewerId, approverId: item.approverId, dueDate: item.dueDate, version: item.version, completedAt: item.completedAt, reviewedAt: item.reviewedAt, approvedAt: item.approvedAt, evidence: [], comments: [], history: [], snapshots: [], restricted: true };
  const result = structuredClone(item);
  const safeEvidence = e => e.classification === 'restricted' ? { id: e.id, classification: 'restricted', restricted: true } : e;
  const scrub = value => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(scrub);
    if (value.classification === 'restricted') return safeEvidence(value);
    // Delegation competence evidence and findings may include private personnel metadata.
    const out = {}; for (const [key, child] of Object.entries(value)) if (!['competenceEvidence', 'competenceExpiresAt'].includes(key)) out[key] = scrub(child); return out;
  };
  return scrub(result);
}
function staffReadinessRequirement(requirement, planVersion, requirementsVersion, now) {
  const readiness = requirement?.readiness;
  const flags = Object.fromEntries(['whs', 'access', 'equipment', 'emergency'].map(key => [key, readiness?.[key] === true]));
  const sameVersion = readiness?.planVersion === planVersion;
  const expiry = Date.parse(readiness?.competenceExpiresAt || '');
  const expired = sameVersion && Number.isFinite(expiry) && expiry <= Date.parse(now);
  const current = sameVersion && Number.isFinite(expiry) && expiry > Date.parse(now) && Object.values(flags).every(Boolean);
  // Never spread a personnel requirement: private fields may be retained in any revision.
  return { userId: requirement?.userId, activityId: requirement?.activityId, readinessStatus: { competenceStatus: current ? 'current' : expired ? 'expired' : 'outstanding', currentPlanVersion: planVersion ?? null, readinessPlanVersion: readiness?.planVersion ?? null, requirementsVersion, current, expired, outstanding: !current && !expired, flags } };
}
function staffReadinessSnapshot(value, now, planVersion = null, requirementsVersion = 1) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => staffReadinessSnapshot(item, now, planVersion, requirementsVersion));
  const version = value.planVersion ?? value.priorVersion ?? (Array.isArray(value.requirements) ? value.version : null) ?? planVersion;
  const reqVersion = value.requirementsVersion ?? requirementsVersion;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (['readinessHistory', 'competenceEvidence', 'competenceExpiresAt'].includes(key)) continue;
    if (key === 'requirements' || key === 'readiness' && Array.isArray(child)) {
      out[key] = (Array.isArray(child) ? child : []).map(requirement => staffReadinessRequirement(requirement, version, reqVersion, now));
    } else if (key !== 'readiness') out[key] = staffReadinessSnapshot(child, now, version, reqVersion);
  }
  return out;
}
export function qaPublicWorkspace(workspace, audience, now = new Date().toISOString()) {
  if (audience === 'admin') return workspace;
  // Project readiness once, before the evidence scrub removes the expiry used to compute status.
  // This covers current/historical requirements, invalidations and G1 release snapshots.
  const result = staffReadinessSnapshot(workspace, now);
  result.tasks = Object.fromEntries(Object.entries(result.tasks).map(([id, task]) => [id, redactItem(task, commercialIds.has(id))]));
  result.gates = Object.fromEntries(Object.entries(result.gates).map(([id, gate]) => [id, redactItem(gate)]));
  // Staff readiness contract: requirements[].readinessStatus is
  // { competenceStatus: 'current'|'expired'|'outstanding', currentPlanVersion: number,
  //   readinessPlanVersion: number|null, requirementsVersion: number,
  //   current: boolean, expired: boolean, outstanding: boolean,
  //   flags: { whs: boolean, access: boolean, equipment: boolean, emergency: boolean } }.
  // This server-computed projection never exposes competence evidence or expiry dates.
  result.plans = Object.fromEntries(Object.entries(result.plans).map(([id, plan]) => [id, redactItem(plan)]));
  result.delegations = Object.fromEntries(Object.entries(workspace.delegations).map(([id, d]) => [id, { id, projectId: d.projectId, delegateId: d.delegateId, scopes: d.scopes, effectiveFrom: d.effectiveFrom, expiresAt: d.expiresAt, acceptedAt: d.acceptedAt, revokedAt: d.revokedAt }]));
  result.issues = Object.fromEntries(Object.entries(result.issues).map(([id, issue]) => [id, issue.stageId === '00' || issue.classification === 'restricted' ? { id, severity: issue.severity, stageId: issue.stageId, raisedAt: issue.raisedAt, resolvedAt: issue.resolvedAt, verifiedAt: issue.verifiedAt, restricted: true } : issue]));
  if (workspace.deliverableQA) {
    result.deliverableQA = redactItem(result.deliverableQA);
    const scrubPlan = p => {
      p.components = Object.fromEntries(Object.entries(p.components || {}).map(([id, item]) => [id, redactItem(item, item.definition?.id?.startsWith('A1.') && /budget|quotation|proposal|cost/i.test(item.definition?.title || ''))]));
      p.outputs = Object.fromEntries(Object.entries(p.outputs || {}).map(([id, item]) => [id, redactItem(item)]));
      for (const record of p.history || []) if (record.snapshot) scrubPlan(record.snapshot);
    };
    scrubPlan(result.deliverableQA);
  }
  result.governanceHistory = undefined; result.release = redactItem(result.release);
  return result;
}
export function qaCapabilities(context, audience, workspace) { return { audience, canConfigure: context.actor.isAdmin, canAllocate: context.actor.isAdmin || context.actor.id === workspace?.governance?.projectManagerId, actorId: context.actor.id, supportedActions: ACTION_TYPES, evidenceMode: 'controlled_links', uploadsSupported: false, schemaRequired: true, canAdminOverrideApproval: false }; }
export function qaSummary(workspace, context, sourceCurrent = true) {
  const summary = summariseQA(workspace, context.now);
  const actions = qaCurrentActions(workspace, context.actor);
  summary.pendingReviews = actions.filter(item => item.phase === 'review').length;
  summary.pendingApprovals = actions.filter(item => item.phase === 'approval').length;
  summary.deliverableSourceCurrent = sourceCurrent;
  summary.gates = summary.gates.map(g => {
    const blockers = gateBlockers(workspace, g.id, context.now, null, context.actor);
    if (sourceCurrent === false) blockers.push('Saved deliverables changed; generate and authorise a revised QA plan.');
    return { ...g, ready: blockers.length === 0, blockers };
  });
  return summary;
}
export async function qaProjectResponse(access, context, audience, workspace = null) {
  workspace ||= await qaReadWorkspace(access.admin, context.project.id);
  const audit = await qaReadAudit(access.admin, context.project.id);
  const deliverables = await qaReadDeliverables(access.admin, context.project.id);
  const sourceCurrent = !workspace.deliverableQA || deliverableSourceMatches(workspace.deliverableQA, deliverables);
  // Audit API is metadata-only. Full before/after snapshots remain service-only.
  const publicAudit = audience === 'admin' ? audit : audit.map(row => ({ ...row, entity_id: commercialIds.has(row.entity_id) ? 'restricted' : row.entity_id }));
  return { deliverables, deliverableQALibrary, deliverableSourceCurrent: sourceCurrent, workspace: qaPublicWorkspace(workspace, audience, context.now), summary: qaSummary(workspace, context, sourceCurrent), project: context.project, staff: context.staff, capabilities: qaCapabilities(context, audience, workspace), audit: publicAudit };
}
export async function qaPortfolio(access, audience, directory, now, offset = 0, limit = 25) {
  if (!directory.some(p => p.id === access.user.id)) throw new QAError('QA_INACTIVE_ACTOR', 'An active internal staff-directory account is required.', 403);
  let ids = null;
  if (audience === 'staff') {
    const [allocations, leads, seniors, direct, assignments] = await Promise.all([
      pages(() => access.admin.from('project_allocations').select('id,project_id').eq('staff_user_id', access.user.id).eq('active', true).order('id')),
      pages(() => access.admin.from('projects').select('id').eq('project_lead_user_id', access.user.id).eq('status', 'active').is('deleted_at', null).order('id')),
      pages(() => access.admin.from('projects').select('id').eq('overseeing_senior_ecologist_user_id', access.user.id).eq('status', 'active').is('deleted_at', null).order('id')),
      pages(() => access.admin.from('project_activities').select('id,project_id').eq('staff_user_id', access.user.id).eq('is_active', true).in('acceptance_status', ['accepted', 'actioned']).order('id')),
      pages(() => access.admin.from('project_activity_assignees').select('id,activity_id').eq('staff_user_id', access.user.id).in('acceptance_status', ['accepted', 'actioned']).is('removed_at', null).order('id')),
    ]);
    const activityIds = [...new Set([...assignments.map(a => a.activity_id), ...direct.map(a => a.id)])], joined = [];
    for (let index = 0; index < activityIds.length; index += 100) joined.push(...await pages(() => access.admin.from('project_activities').select('id,project_id').in('id', activityIds.slice(index, index + 100)).eq('is_active', true).order('id')));
    ids = [...new Set([...allocations.map(a => a.project_id), ...leads.map(a => a.id), ...seniors.map(a => a.id), ...joined.map(a => a.project_id)])];
    if (!ids.length) { await qaReadWorkspace(access.admin, '00000000-0000-0000-0000-000000000000'); return { projects: [], staff: [], capabilities: { audience, canConfigure: false, actorId: access.user.id, supportedActions: ACTION_TYPES, evidenceMode: 'controlled_links', uploadsSupported: false }, pagination: { offset, limit, hasMore: false } }; }
  }
  let query = access.admin.from('projects').select(QA_PROJECT_COLUMNS).is('deleted_at', null).order('id').limit(limit + 1).range(offset, offset + limit);
  if (audience === 'staff') query = query.eq('status', 'active').in('id', ids);
  const { data, error } = await query; if (error) throw error;
  // Probe schema even when the project page is empty, never write from GET.
  if (!data?.length) await qaReadWorkspace(access.admin, '00000000-0000-0000-0000-000000000000');
  const projects = [], staffByProject = [], capabilities = { audience, actorId: access.user.id, canConfigure: audience === 'admin', supportedActions: ACTION_TYPES, evidenceMode: 'controlled_links', uploadsSupported: false };
  for (const project of (data || []).slice(0, limit)) {
    const context = await qaProjectContext(access, project.id, audience, directory, now);
    const workspace = await qaReadWorkspace(access.admin, project.id);
    const sourceCurrent = !workspace.deliverableQA || deliverableSourceMatches(workspace.deliverableQA, await qaReadDeliverables(access.admin, project.id));
    projects.push({ id: project.id, name: project.name, deliverableSourceCurrent: sourceCurrent, workspace: qaPublicWorkspace(workspace, audience, context.now), summary: qaSummary(workspace, context, sourceCurrent) }); staffByProject.push(...context.staff);
  }
  return { projects, staff: staffByProject, capabilities, pagination: { offset, limit, hasMore: (data || []).length > limit } };
}
export async function qaCommitAction(access, context, audience, body) {
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0 || body.expectedVersion > 2147483646) throw new QAError('QA_STALE_VERSION', 'Supply the current integer expectedVersion (0 for an unsaved workspace).', 409);
  if (!body.action || typeof body.action !== 'object' || Array.isArray(body.action) || body.actor || body.actorId || body.userId || body.workspace) throw new QAError('QA_INVALID_INPUT', 'Supply one action, never an actor identity or replacement workspace.');
  const workspace = await qaReadWorkspace(access.admin, context.project.id);
  if (workspace.version !== body.expectedVersion) throw new QAError('QA_STALE_VERSION', 'Reload the current QA workspace before acting.', 409, { currentVersion: workspace.version });
  if (audience === 'staff' && body.action.taskId && commercialIds.has(body.action.taskId)) throw new QAError('QA_FORBIDDEN', 'Commercial QA controls require the administrator workspace.', 403);
  const target = body.action.taskId ? workspace.tasks[body.action.taskId] : body.action.gateId ? workspace.gates[body.action.gateId] : body.action.planId ? workspace.plans[body.action.planId] : null;
  if (audience === 'staff' && ['review_task', 'approve_task', 'review_plan', 'approve_plan', 'review_gate', 'approve_gate'].includes(body.action.type) && target?.submission?.evidence?.some(e => e.classification === 'restricted')) throw new QAError('QA_RESTRICTED_EVIDENCE', 'This exact review package contains restricted evidence. An authorised administrator must open the administrator workspace; no signing override is available.', 403);
  const deliverables = await qaReadDeliverables(access.admin, context.project.id);
  context.actor.deliverables = deliverables;
  if (workspace.deliverableQA && body.action.type !== 'generate_deliverable_qa' && !deliverableSourceMatches(workspace.deliverableQA, deliverables)) throw new QAError('QA_DELIVERABLES_CHANGED', 'Saved deliverables have changed. Generate and authorise a revised QA plan before continuing.', 409);
  const qaTarget = body.action.componentId ? workspace.deliverableQA?.components[body.action.componentId] : body.action.outputId ? workspace.deliverableQA?.outputs[body.action.outputId] : null;
  if (audience === 'staff' && qaTarget && ((qaTarget.definition?.id?.startsWith('A1.') && /budget|quotation|proposal|cost/i.test(qaTarget.definition?.title || '')) || ['review_qa_component','approve_qa_component','review_qa_output','approve_qa_output'].includes(body.action.type) && qaTarget.submission?.evidence?.some(e => e.classification === 'restricted'))) throw new QAError('QA_RESTRICTED_EVIDENCE', 'Open the authorised administrator workspace for this restricted QA package.', 403);
  const previousAudit = await qaReadAudit(access.admin, context.project.id);
  const result = applyQAAction(workspace, body.action, context.actor, context.now);
  const { data, error } = await access.admin.rpc(QA_RPC, { p_project_id: context.project.id, p_expected_version: body.expectedVersion, p_actor_id: access.user.id, p_actor_is_admin: context.actor.isAdmin, p_workspace: result.newState, p_audit: result.audit, p_notifications: result.notifications });
  if (error && /^(?:generate|submit|authorise)_deliverable_qa$|_qa_(?:component|output)|_qa_comment$/.test(body.action.type) && /unsupported audited action/i.test(error.message || '')) throw new QAError('QA_DELIVERABLE_SCHEMA_REQUIRED', 'The reviewed deliverable QA migration must be installed before deliverable actions can be saved.', 503);
  if (error) throw error;
  if (!data?.workspace || data.workspace.version !== result.newState.version) throw new QAError('QA_STATE_CONFLICT', 'The QA transaction returned an invalid persistence receipt.', 409);
  const currentAudit = { id: data.auditEvent?.id, project_id: context.project.id, version: data.workspace.version, actor_id: access.user.id, action: body.action.type, entity_id: result.audit.entityId, created_at: data.auditEvent?.created_at };
  const audit = [currentAudit, ...previousAudit].slice(0, 50).map(row => audience === 'staff' && commercialIds.has(row.entity_id) ? { ...row, entity_id: 'restricted' } : row);
  const response = { deliverables, deliverableQALibrary, deliverableSourceCurrent: true, workspace: qaPublicWorkspace(data.workspace, audience, context.now), summary: qaSummary(data.workspace, context), project: context.project, staff: context.staff, capabilities: qaCapabilities(context, audience, data.workspace), audit };
  return { ...response, actions: result.actions, notifications: result.notifications.map(n => ({ recipientId: n.recipientId, eventType: n.eventType, dedupKey: n.dedupKey })), auditEvent: data.auditEvent ? { id: data.auditEvent.id, version: data.auditEvent.version, action: data.auditEvent.action, created_at: data.auditEvent.created_at } : null };
}
export async function guardQAGate(access, projectId, gateId) {
  try {
    validQAId(projectId);
    // Legacy callers retain existing behavior until schema activation.
    const { data, error } = await access.admin.from(QA_STATE_TABLE).select('project_id,version,workspace').eq('project_id', projectId).limit(1).maybeSingle();
    if (error) { if (qaSchemaMissing(error)) return null; throw error; } if (!data) return null;
    const now = new Date().toISOString(), directory = await qaDirectory(access.admin, now), context = await qaProjectContext(access, projectId, access.isAdmin ? 'admin' : 'staff', directory, now);
    const workspace = data.workspace, gate = workspace?.gates?.[gateId];
    if (workspace?.projectId !== projectId || workspace.version !== data.version) throw new QAError('QA_STATE_CONFLICT', 'QA workspace identity/version mismatch requires administrative investigation.', 409);
    const blockers = gateBlockers(workspace, gateId, now, null, context.actor);
    if (workspace.deliverableQA && !deliverableSourceMatches(workspace.deliverableQA, await qaReadDeliverables(access.admin, projectId))) blockers.push('Saved deliverables changed; authorise a revised QA plan.');
    if (!gate || !currentGateApproval(workspace, gateId, now, context.actor) || blockers.length) return Response.json({ error: `Current ${gateId} QA approval is required before this transition.`, code: 'QA_GATE_REQUIRED', details: { gateId, blockers } }, { status: 409 });
    return null;
  } catch (error) { return qaErrorResponse(error) || Response.json({ error: 'QA gate verification failed safely.', code: 'QA_GATE_CHECK_FAILED' }, { status: 503 }); }
}
