import library from './deliverable-catalogue.json' with { type: 'json' };

export const DELIVERABLE_QA_ACTIONS = Object.freeze([
  'generate_deliverable_qa', 'submit_deliverable_qa', 'authorise_deliverable_qa',
  'assign_qa_component', 'assign_qa_output', 'add_qa_component_evidence', 'add_qa_output_evidence',
  'submit_qa_component', 'submit_qa_output', 'review_qa_component', 'review_qa_output',
  'approve_qa_component', 'approve_qa_output', 'revise_qa_output',
  'add_qa_comment', 'resolve_qa_comment', 'verify_qa_comment',
]);
export const deliverableQALibrary = library;
const clone = value => structuredClone(value);
const accepted = item => ['approved', 'closed'].includes(item?.status);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sortedDeliverables = rows => rows.map(r => ({ id: r.id, type: r.deliverable_type || r.type || '', title: r.title || '', dueDate: r.due_date || r.dueDate || null })).sort((a, b) => a.id.localeCompare(b.id));
export function deliverableSourceMatches(plan, rows) { return same(plan?.sourceDeliverables, sortedDeliverables(rows)); }
function currentDelegation(state, signing, delegateId, scope, now) {
  const d = state.delegations[signing?.delegation?.id];
  const time = Date.parse(now), start = Date.parse(d?.effectiveFrom), end = Date.parse(d?.expiresAt);
  return Boolean(d && d.projectId === state.projectId && d.delegateId === delegateId &&
    signing?.actorId === delegateId && d.acceptedAt && !d.revokedAt &&
    Number.isFinite(time) && Number.isFinite(start) && Number.isFinite(end) && start <= time && end > time &&
    Array.isArray(d.scopes) && d.scopes.includes(scope));
}
export function currentDeliverableApproval(state, item, scope, now, actor = null) {
  const roles = [item.ownerId, item.reviewerId, item.approverId];
  return accepted(item) && item.approval?.version === item.version &&
    roles.every(Boolean) && new Set(roles).size === 3 &&
    (!actor || roles.every(id => actor.activeUserIds.includes(id) && actor.projectMemberIds.includes(id))) &&
    currentDelegation(state, item.approval, item.approverId, scope, now);
}
export function deliverableQABlockers(state, gateId, now, actor = null) {
  const plan = state.deliverableQA;
  if (!plan) return [];
  const blockers = [];
  if (plan.status !== 'authorised' || plan.authorisation?.version !== plan.version) blockers.push('The current deliverable QA plan needs Senior Ecologist authorisation.');
  if (Object.values(plan.triggerDecisions).some(d => d.decision === 'pending')) blockers.push('Confirm all scope and regulatory trigger decisions.');
  const signing = plan.authorisation;
  if (signing) {
    if (!currentDelegation(state, signing, state.governance.seniorEcologistId, 'qa-plan', now)) blockers.push('Current QA-plan delegation is required.');
    if (signing.actorId !== state.governance.seniorEcologistId || signing.actorId === state.governance.projectManagerId || actor && (!actor.activeUserIds.includes(signing.actorId) || !actor.projectMemberIds.includes(signing.actorId))) blockers.push('The authorising Senior Ecologist must remain a named independent active project member.');
    if (actor && (!actor.activeUserIds.includes(state.governance.projectManagerId) || !actor.projectMemberIds.includes(state.governance.projectManagerId))) blockers.push('The submitting Project Manager must remain an active project member.');
  }
  if (gateId === 'GF') {
    for (const [bucket, prefix] of [['outputs', 'Output'], ['components', 'Component']]) {
      for (const item of Object.values(plan[bucket])) {
        const label = bucket === 'outputs' ? item.title : item.definition.id;
        const scope = `${bucket === 'outputs' ? 'qa-output' : 'qa-component'}:${item.id}`;
        if (!currentDeliverableApproval(state, item, scope, now, actor)) blockers.push(`${prefix} ${label}: current independent approval and exact delegated authority are required.`);
        if (actor && [item.ownerId, item.reviewerId, item.approverId].some(id => !actor.activeUserIds.includes(id) || !actor.projectMemberIds.includes(id))) blockers.push(`${prefix} ${label}: all signatories must remain active project members.`);
      }
    }
  }
  return blockers;
}
export function summariseDeliverableQA(state) {
  const p = state.deliverableQA; if (!p) return null;
  const items = Object.values(p.components), outputs = Object.values(p.outputs);
  return { version: p.version, libraryVersion: p.libraryVersion, status: p.status, totalComponents: items.length, approvedComponents: items.filter(accepted).length, totalOutputs: outputs.length, approvedOutputs: outputs.filter(i => i.status === 'approved' && i.approval?.version === i.version).length, pendingTriggers: Object.values(p.triggerDecisions).filter(d => d.decision === 'pending').length };
}
export function invalidateDeliverableQA(state, now, actorId, reason, h) {
  const p = state.deliverableQA; if (!p) return;
  p.history.push({ kind: 'plan_invalidated', version: p.version, at: now, actorId, reason, authorisation: clone(p.authorisation), submission: clone(p.submission) });
  p.version += 1; p.status = 'draft'; p.authorisation = null; p.submission = null;
  for (const item of [...Object.values(p.components), ...Object.values(p.outputs)]) h.reset(item, now, actorId, reason);
}

// The enclosing engine owns authenticated actors, timestamps, audit and atomic persistence.
export function applyDeliverableQAAction(state, action, actor, now, h, notify) {
  const { fail, text, member, named, allocator, manager, delegation, baseItem, reset, assign, safeEvidence, submit, review, approve, currentEvidence, reopen, invalidatePlans, openComments } = h;
  const current = state.deliverableQA;
  const planExact = () => { if (!current || action.qaPlanVersion !== current.version) fail('QA_STALE_VERSION', 'Reload the current deliverable QA plan before acting.', 409); };
  const requireAuthorised = () => { if (deliverableQABlockers(state, 'G0', now, actor).length) fail('QA_PLAN_NOT_APPROVED', 'The current deliverable QA plan must be authorised before technical acceptance.', 409); };
  const disturb = reason => { invalidatePlans(state, now, actor.id, reason); reopen(state, 0, now, actor.id, reason); };
  const resetOutputs = ids => { for (const out of Object.values(current.outputs)) if (ids.includes(out.id)) reset(out, now, actor.id, 'linked QA component changed'); };
  if (action.type === 'generate_deliverable_qa') {
    allocator(state, actor);
    if (!state.governance.projectManagerId || !state.governance.seniorEcologistId) fail('QA_ROLE_DENIED', 'Configure the Project Manager and Overseeing Senior Ecologist first.', 403);
    const rows = actor.deliverables;
    if (!Array.isArray(rows) || !rows.length || rows.length > 100) fail('QA_INVALID_INPUT', 'Use 1–100 current saved project deliverables.');
    if (!Array.isArray(action.mappings) || action.mappings.length !== rows.length || new Set(action.mappings.map(m => m.id)).size !== rows.length) fail('QA_INVALID_INPUT', 'Map every current saved deliverable exactly once.');
    if (current) text(action.reason, 'QA plan revision reason');
    const mapped = sortedDeliverables(rows).map(row => {
      const mapping = action.mappings.find(m => m.id === row.id), service = library.services.find(s => s.id === mapping?.type);
      if (!service) fail('QA_INVALID_INPUT', 'Select a supported QA service for every saved deliverable.');
      return { ...row, type: service.id, sourceType: row.type, scopeConfirmation: service.requiresScopeConfirmation ? text(action.scopeConfirmations?.[row.id], 'BOSTA Stage 1 scope confirmation') : null };
    });
    const decisions = {};
    for (const trigger of library.triggers) {
      const decision = action.triggerDecisions?.[trigger.id]?.decision || 'pending';
      if (!['pending', 'applicable', 'not_triggered'].includes(decision)) fail('QA_INVALID_INPUT', 'Trigger decisions must be pending, applicable or not_triggered.');
      decisions[trigger.id] = { decision, reason: decision === 'pending' ? '' : text(action.triggerDecisions[trigger.id].reason, 'Trigger decision evidence and reason'), actorId: actor.id, at: now };
    }
    const intrinsic = { BDAR: ['bam','accredited_assessor'], PRE_CLEARING: ['clearing','fieldwork'], CLEARING_SUPERVISION: ['clearing','fieldwork'], POST_CLEARING: ['clearing'], VEGETATION_HABITAT_MAPPING: ['gis'], TARGETED_FLORA: ['targeted_surveys','fieldwork'], TARGETED_FAUNA: ['targeted_surveys','fieldwork'], AQUATIC_RIPARIAN: ['aquatic'], FAUNA_HANDLING: ['animal_ethics','fieldwork'] };
    for (const d of mapped) for (const trigger of intrinsic[d.type] || []) if (decisions[trigger]?.decision === 'not_triggered') fail('QA_TRIGGER_CONFLICT', `The selected ${d.type} service requires explicit applicable ${trigger} scope.`, 409);
    const components = {}, outputs = {};
    const build = (definition, deliverableIds, key) => {
      const prior = current?.components[key];
      const item = prior ? clone(prior) : baseItem(key);
      if (prior) reset(item, now, actor.id, action.reason);
      Object.assign(item, { definition: clone(definition), deliverableIds, priority: item.priority || 'normal' }); components[key] = item;
    };
    for (const def of library.components) {
      const bamFamily = def.sourceLines[0] >= 677 && def.sourceLines[0] <= 716;
      const ids = mapped.filter(d => (def.deliverableTypes.includes('*') || def.deliverableTypes.includes(d.type)) &&
        (!bamFamily || d.type === 'BDAR' || decisions.bam.decision !== 'not_triggered')).map(d => d.id);
      if (!ids.length || def.classification === 'conditional' && def.triggerConditions.length && def.triggerConditions.every(id => decisions[id]?.decision === 'not_triggered')) continue;
      if (def.category === 'deliverable' || def.id.startsWith('B')) for (const id of ids) build(def, [id], `${def.id}@${id}`);
      else build(def, ids, def.id);
    }
    for (const d of mapped) {
      const prior = current?.outputs[d.id], item = prior ? clone(prior) : baseItem(d.id);
      if (prior) reset(item, now, actor.id, action.reason);
      Object.assign(item, { title: d.title, type: d.type, dueDate: d.dueDate, priority: item.priority || 'normal' }); outputs[d.id] = item;
    }
    const history = current ? [...current.history, { kind: 'superseded_plan', at: now, actorId: actor.id, reason: action.reason, snapshot: clone({ ...current, history: [] }) }] : [];
    state.deliverableQA = { libraryVersion: library.version, version: (current?.version || 0) + 1, status: 'draft', sourceDeliverables: sortedDeliverables(rows), deliverables: mapped, triggerDecisions: decisions, components, outputs, history, submission: null, authorisation: null, generatedAt: now, generatedBy: actor.id };
    disturb('deliverable QA plan generated or revised');
    notify([state.governance.projectManagerId, state.governance.seniorEcologistId], 'qa_deliverable_plan_generated', 'Review the generated deliverable QA plan'); return;
  }
  if (action.type === 'submit_deliverable_qa') {
    planExact(); manager(state, actor);
    if (!['draft', 'amendments_required'].includes(current.status)) fail('QA_STATE_CONFLICT', 'Only a draft or returned QA plan can be submitted.', 409);
    if (Object.values(current.triggerDecisions).some(d => d.decision === 'pending')) fail('QA_TRIGGER_PENDING', 'Confirm every scope and regulatory trigger before submitting the QA plan.', 409);
    current.submission = { version: current.version, actorId: actor.id, at: now, declaration: text(action.declaration, 'QA plan scope declaration') }; current.status = 'submitted';
    notify([state.governance.seniorEcologistId], 'qa_deliverable_plan_review', 'Authorise the deliverable QA plan'); return;
  }
  if (action.type === 'authorise_deliverable_qa') {
    planExact(); named(actor, state.governance.seniorEcologistId);
    if (actor.id === state.governance.projectManagerId) fail('QA_ROLE_CONFLICT', 'QA plan authorisation must be independent of the Project Manager.', 403);
    if (current.status !== 'submitted' || current.submission?.version !== current.version) fail('QA_REVIEW_REQUIRED', 'Review the exact current submitted QA plan.', 409);
    if (!['authorised', 'amendments_required'].includes(action.decision)) fail('QA_INVALID_INPUT', 'Choose authorisation or required amendments.');
    const findings = text(action.findings, 'Senior Ecologist review findings');
    if (action.decision === 'authorised') {
      const d = delegation(state, actor, ['qa-plan'], now);
      current.authorisation = { version: current.version, actorId: actor.id, at: now, findings, declaration: text(action.declaration, 'Personal QA plan authorisation'), delegation: clone(d), submission: clone(current.submission) };
    } else current.history.push({ kind: 'amendments_required', version: current.version, at: now, actorId: actor.id, findings, submission: clone(current.submission) });
    current.status = action.decision;
    notify([state.governance.projectManagerId], 'qa_deliverable_plan_decided', 'Deliverable QA plan decision recorded'); return;
  }
  if (!current) fail('QA_INVALID_INPUT', 'Generate the deliverable QA plan first.');
  const isOutput = Boolean(action.outputId);
  if (Boolean(action.componentId) === isOutput) fail('QA_INVALID_INPUT', 'Choose one component or one output.');
  const item = isOutput ? current.outputs[action.outputId] : current.components[action.componentId];
  if (!item || !Number.isSafeInteger(action.itemVersion) || item.version !== action.itemVersion) fail('QA_STALE_VERSION', 'Reload the current component or output version.', 409);
  if (!['add_qa_comment', 'resolve_qa_comment', 'verify_qa_comment'].includes(action.type) && action.type.endsWith('_output') !== isOutput && !action.type.includes('_output_evidence')) {
    if (!(action.type.includes('_component') && !isOutput)) fail('QA_INVALID_INPUT', 'Use the matching component or output action.');
  }
  const scope = isOutput ? `qa-output:${item.id}` : `qa-component:${item.id}`;
  const changed = reason => { if (!isOutput) resetOutputs(item.deliverableIds); disturb(reason); };
  const prerequisites = () => {
    requireAuthorised();
    for (const id of [item.ownerId, item.reviewerId, item.approverId]) member(actor, id);
    const definitions = isOutput ? Object.values(current.components).filter(c => c.deliverableIds.includes(item.id)) : (item.definition.dependencies || []).map(id => current.components[id]).filter(Boolean);
    if (definitions.some(c => !currentDeliverableApproval(state, c, `qa-component:${c.id}`, now, actor))) fail('QA_COMPONENTS_OUTSTANDING', 'Accept all linked QA components before this output or dependent check.', 409);
  };
  switch (action.type) {
    case 'assign_qa_component': case 'assign_qa_output': allocator(state, actor); assign(item, action, actor, now, true); changed('deliverable QA roles changed'); notify([item.ownerId, item.reviewerId, item.approverId], 'qa_deliverable_assigned', 'Deliverable QA work allocated'); break;
    case 'add_qa_component_evidence': case 'add_qa_output_evidence': {
      named(actor, item.ownerId); if (item.evidence.length >= 300) fail('QA_LIMIT', 'The retained evidence limit has been reached.');
      const e = safeEvidence(action.evidence, `${item.id}:e${item.evidence.length + 1}`, actor.id, now);
      if (e.supersedesId && !currentEvidence(item).some(old => old.id === e.supersedesId)) fail('QA_INVALID_INPUT', 'A correction must reference current original evidence.');
      reset(item, now, actor.id, 'material evidence changed'); item.evidence.push(e); changed('deliverable QA evidence changed');
      notify([item.reviewerId, item.approverId], 'qa_deliverable_changed', 'Deliverable evidence changed; acceptance reopened'); break;
    }
    case 'submit_qa_component': case 'submit_qa_output': prerequisites(); submit(item, action, actor, now); if (isOutput) item.submission.componentVersions = Object.fromEntries(Object.values(current.components).filter(c => c.deliverableIds.includes(item.id)).map(c => [c.id, c.version])); changed('deliverable QA submitted'); notify([item.reviewerId], 'qa_deliverable_review', 'Deliverable QA submitted for review'); break;
    case 'review_qa_component': case 'review_qa_output': prerequisites(); review(item, action, actor, now, true); changed('deliverable QA review recorded'); notify([item.status === 'awaiting_approval' ? item.approverId : item.ownerId], 'qa_deliverable_review_decided', 'Deliverable QA review decision recorded'); break;
    case 'approve_qa_component': case 'approve_qa_output': prerequisites(); if (Object.values(state.issues).some(i => i.severity === 'critical' && !i.verifiedAt)) fail('QA_CRITICAL_ISSUE', 'Verify critical issue closure before approval.', 409); approve(state, item, action, actor, now, [scope]); changed('deliverable QA approved'); notify([item.ownerId, state.governance.projectManagerId], 'qa_deliverable_approved', 'Deliverable QA approval recorded'); break;
    case 'revise_qa_output': {
      named(actor, item.ownerId); const reason = text(action.reason, 'Output revision reason');
      reset(item, now, actor.id, reason); const impacted = new Set([item.id]);
      for (const c of Object.values(current.components)) if (c.deliverableIds.includes(item.id)) { reset(c, now, actor.id, reason); c.deliverableIds.forEach(id => impacted.add(id)); }
      resetOutputs([...impacted].filter(id => id !== item.id)); changed(reason);
      if (current.triggerDecisions.revised_outputs?.decision !== 'applicable') invalidateDeliverableQA(state, now, actor.id, 'Revised output requires an applicable revision trigger and fresh QA plan authorisation.', h);
      notify([item.reviewerId, item.approverId], 'qa_output_revised', 'Revised output requires fresh QA acceptance'); break;
    }
    case 'add_qa_comment': {
      named(actor, item.reviewerId); if (item.comments.length >= 300) fail('QA_LIMIT', 'The retained comment limit has been reached.');
      item.comments.push({ id: `${item.id}:c${item.comments.length + 1}`, text: text(action.text, 'Review comment'), blocking: action.blocking !== false, actorId: actor.id, at: now, version: item.version, resolvedAt: null, verifiedAt: null });
      if (action.blocking !== false) { reset(item, now, actor.id, 'blocking comment'); item.status = 'amendments_required'; changed('blocking deliverable comment'); }
      break;
    }
    case 'resolve_qa_comment': case 'verify_qa_comment': {
      const c = item.comments.find(c => c.id === action.commentId); if (!c || c.verifiedAt) fail('QA_STATE_CONFLICT', 'Choose a current unresolved comment.', 409);
      if (action.type === 'resolve_qa_comment') { named(actor, item.ownerId); c.resolution = text(action.resolution, 'Amendment resolution'); c.resolvedBy = actor.id; c.resolvedAt = now; }
      else { named(actor, item.reviewerId); if (!c.resolvedAt || actor.id === item.ownerId) fail('QA_ROLE_CONFLICT', 'Independent verification of the amendment is required.', 403); c.verification = text(action.findings, 'Independent closure findings'); c.verifiedBy = actor.id; c.verifiedAt = now; }
      break;
    }
    default: fail('QA_UNSUPPORTED_ACTION', 'Unsupported deliverable QA action.');
  }
  if (openComments(item) && accepted(item)) fail('QA_COMMENTS_OPEN', 'Blocking comments prevent acceptance.', 409);
}
