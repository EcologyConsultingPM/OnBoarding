// Display-only projections. Saved control decisions and server-assessed gate
// readiness remain separate; neither helper grants permission or changes records.
const labels = Object.freeze({
  passed: 'Pass', na: 'N/A', not_started: 'Not started', assigned: 'Assigned',
  in_progress: 'In progress', pending_review: 'Pending review',
  pending_approval: 'Pending approval', blocked: 'Blocked', not_assessed: 'Not assessed',
});
const isRecord = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const restricted = record => record?.restricted === true;
const currentVersion = (record, decision) => Number.isSafeInteger(record?.version) &&
  record.version > 0 && decision?.version === record.version;
const openComments = record => Array.isArray(record?.comments) &&
  record.comments.some(comment => comment?.blocking === true && !comment.verifiedAt);
const records = value => Array.isArray(value) ? value : Object.values(value || {});

function controlPhase(record) {
  if (!isRecord(record) || restricted(record)) return 'not_assessed';
  if (record.status === 'amendments_required' || openComments(record)) return 'blocked';
  // The engine resets accepted statuses on material changes. Use those saved
  // statuses, including controlled mirrors whose decision versions differ from
  // the mirror task version; do not reconstruct approval authority here.
  if (['approved', 'closed'].includes(record.status)) return 'passed';
  if (record.status === 'na_approved') return 'na';
  if (['submitted', 'resubmitted'].includes(record.status)) {
    return currentVersion(record, record.submission) ? 'pending_review' : 'not_assessed';
  }
  if (record.status === 'awaiting_approval') {
    return currentVersion(record, record.submission) && currentVersion(record, record.review) &&
      record.review.decision === 'accepted' ? 'pending_approval' : 'not_assessed';
  }
  if (record.status === 'na_proposed') {
    return currentVersion(record, record.na) ? 'pending_approval' : 'not_assessed';
  }
  return ['not_started', 'assigned', 'in_progress'].includes(record.status) ? record.status : 'not_assessed';
}

/**
 * Catalogue-ordered outcomes for all expected stage controls. Only visible,
 * saved na_approved decisions exclude controls from the applicable denominator.
 * Blockers are explicit task facts or unverified matching major/global critical
 * issues, never inferred from incomplete gates or later-stage prerequisites.
 */
export function qaStageProcess(stages, workspace) {
  const tasks = workspace?.tasks || {};
  const issues = records(workspace?.issues);
  return (Array.isArray(stages) ? stages : []).map(stage => {
    const definitions = (Array.isArray(stage.sections) ? stage.sections : [])
      .flatMap(section => Array.isArray(section.tasks) ? section.tasks : []);
    const controls = definitions.map(definition => {
      const record = Object.hasOwn(tasks, definition.id) ? tasks[definition.id] : null;
      return { id: definition.id, record, phase: controlPhase(record) };
    });
    const accepted = controls.filter(control => control.phase === 'passed').length;
    const naApproved = controls.filter(control => control.phase === 'na').length;
    const applicable = definitions.length - naApproved;
    const pendingReviews = controls.filter(control => control.phase === 'pending_review').length;
    const pendingApprovals = controls.filter(control => control.phase === 'pending_approval').length;
    const unfinished = controls.filter(control => !['passed', 'na'].includes(control.phase));
    const nextTaskId = unfinished[0]?.id || null;
    const blockingControl = controls.find(control => control.phase === 'blocked' ||
      (restricted(control.record) && (control.record.status === 'amendments_required' || openComments(control.record))));
    const blockingIssue = issues.find(issue => isRecord(issue) && !issue.verifiedAt &&
      (issue.severity === 'critical' || issue.severity === 'major' && issue.stageId === stage.id));
    let status, reason;
    if (blockingControl) {
      status = 'blocked';
      reason = restricted(blockingControl.record)
        ? 'Open the authorised workspace to resolve required amendments.'
        : openComments(blockingControl.record)
          ? `Resolve and independently verify blocking comments on control ${blockingControl.id}.`
          : `Complete the required amendments on control ${blockingControl.id}.`;
    } else if (blockingIssue) {
      status = 'blocked';
      reason = `Resolve and independently verify the ${blockingIssue.severity} issue${blockingIssue.severity === 'major' ? ' for this stage' : ''}.`;
    } else if (!definitions.length) {
      status = 'not_assessed'; reason = 'No control definitions are available for this stage.';
    } else if (controls.some(control => control.phase === 'not_assessed')) {
      status = 'not_assessed';
      const unknown = controls.find(control => control.phase === 'not_assessed');
      reason = restricted(unknown.record)
        ? 'Open the authorised workspace to assess restricted controls.'
        : !isRecord(unknown.record)
          ? `Load the saved record for control ${unknown.id}.`
          : `Reload the current decision records for control ${unknown.id}.`;
    } else if (applicable > 0 && accepted === applicable) {
      status = 'passed'; reason = 'All applicable controls are accepted; gate approval is separate.';
    } else if (naApproved === definitions.length) {
      status = 'na'; reason = 'Every control has a saved authorised N/A decision.';
    } else if (pendingReviews) {
      status = 'pending_review'; reason = 'The allocated reviewer must review the current submitted controls.';
    } else if (pendingApprovals) {
      status = 'pending_approval'; reason = 'The allocated approver must decide the current controls or N/A proposals.';
    } else if (controls.some(control => control.phase === 'in_progress') || accepted > 0) {
      status = 'in_progress'; reason = 'Complete the next outstanding control and submit its evidence for review.';
    } else if (controls.some(control => control.phase === 'assigned')) {
      status = 'assigned'; reason = 'The allocated owner must start the next outstanding control.';
    } else {
      status = 'not_started'; reason = 'Allocate and start the next outstanding control.';
    }
    return { id: stage.id, title: stage.title, status, label: labels[status], accepted,
      applicable, naApproved, pendingReviews, pendingApprovals, reason, nextTaskId };
  });
}

function firstAssessmentReason(assessment) {
  // The real server emits blockers. Accept reasons only as a display-compatible
  // fallback, without treating them as an alternative readiness assessment.
  for (const values of [assessment?.blockers, assessment?.reasons]) {
    if (Array.isArray(values)) {
      const reason = values.find(value => typeof value === 'string' && value.trim());
      if (reason) return reason.trim();
    }
  }
  return null;
}

/**
 * assessment is the matching summary.gates[] server row: { id, version, ready,
 * blockers, ... }. Versions are strict positive safe integers, not coerced
 * strings. A timestamp alone can retain a historical decision, never a Pass.
 * Gate status 'approved' retains existing consumer compatibility; its label is
 * Pass only with current server readiness and the exact saved approval version.
 */
export function qaGatePresentation(record, assessment, sourceCurrent = true) {
  const recordedApproved = Boolean(record?.status === 'approved' || record?.approvedAt || record?.approval?.at);
  const result = (status, label, reason, currentApproved = false) =>
    ({ status, label, reason, currentApproved, recordedApproved });
  const privateRecord = restricted(record) || restricted(assessment);
  const assessedReason = privateRecord ? null : firstAssessmentReason(assessment);
  if (sourceCurrent === false) {
    return result('blocked', 'Blocked', assessedReason || 'Saved deliverables changed; generate and authorise a revised QA plan.');
  }
  if (assessment?.ready === false) {
    return result('blocked', 'Blocked', privateRecord
      ? 'Open the authorised workspace to resolve gate blockers.'
      : assessedReason || 'Resolve the server-assessed gate blockers.');
  }
  if (!isRecord(record) || privateRecord) {
    return result('not_assessed', 'Not assessed', privateRecord
      ? 'Open the authorised workspace to assess this gate.' : 'Load the saved gate record and current server assessment.');
  }
  if (!isRecord(assessment) || typeof assessment.ready !== 'boolean') {
    return result('not_assessed', 'Not assessed', 'Load the current server gate assessment.');
  }
  // A summary and record must describe the same exact gate revision. The server
  // uses version, not gateVersion, and the caller selects the matching gate row.
  if (!currentVersion(record, assessment) ||
      (assessment.id != null && assessment.id !== record.id)) {
    return result('not_assessed', 'Not assessed', 'Reload the server assessment for the current gate version.');
  }
  if (record.status === 'amendments_required' || openComments(record)) {
    return result('blocked', 'Blocked', openComments(record)
      ? 'Resolve and independently verify the blocking gate comments.' : 'Complete the required gate amendments.');
  }
  if (record.status === 'approved' && currentVersion(record, record.approval)) {
    return result('approved', 'Pass', 'The current gate version has a recorded approval and current server readiness.', true);
  }
  if (['submitted', 'resubmitted'].includes(record.status)) {
    return currentVersion(record, record.submission)
      ? result(record.status, 'Pending review', 'The allocated reviewer must review the current submitted gate package.')
      : result('not_assessed', 'Not assessed', 'Reload the current gate submission before review.');
  }
  if (record.status === 'awaiting_approval') {
    return currentVersion(record, record.submission) && currentVersion(record, record.review) && record.review.decision === 'accepted'
      ? result('awaiting_approval', 'Pending approval', 'The named delegated approver must decide the current reviewed gate version.')
      : result('not_assessed', 'Not assessed', 'Reload the current gate submission and accepted review before approval.');
  }
  return result('ready', 'Ready for approval', 'Prerequisites are ready; a current-version independent gate approval is still required.');
}
