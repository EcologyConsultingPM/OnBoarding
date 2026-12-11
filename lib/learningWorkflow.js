// Learning content and assignment evidence are separate governed records.
export function isStaffAssignable(node) {
  return Boolean(node && node.node_type === "item" && node.content_type === "learning_module"
    && node.visibility === "staff" && node.approval_status === "approved"
    && node.locked === false && !node.archived_at);
}

export function learningContentAvailability(node) {
  if (!node || node.visibility !== "staff" || node.approval_status !== "approved" || node.archived_at) {
    return { contentAvailable: false, contentWarning: "The assigned content is unavailable or has been withdrawn. Your evidence is retained; contact your learning administrator before continuing." };
  }
  return { contentAvailable: true, contentWarning: null };
}

export function hasLearningVersion(body, current) {
  // Legacy rows without a timestamp still receive an explicit null CAS predicate.
  return (body?.loadedUpdatedAt ?? null) === (current.updated_at ?? null);
}

export function guardLearningWrite(query, current, statusField) {
  for (const field of [statusField, "locked", "archived_at", "updated_at"]) {
    query = current[field] == null ? query.is(field, null) : query.eq(field, current[field]);
  }
  return query;
}

export function restoredAssignmentStatus(current) {
  // Restore never starts a new attempt or clears evidence. Retain the lock until
  // an administrator deliberately unlocks the restored record with a reason.
  if (current.verified_at && current.competency_scope) return "competency_verified";
  if (current.remediation_note && current.assessed_at) return "returned";
  if (current.assessed_at || current.assessment_note) return "assessed";
  if (current.submitted_at || current.submission_note) return "submitted";
  if (current.started_at) return "started";
  return "assigned";
}

export function nextLearningTimestamp(current, now = Date.now()) {
  const previous = Date.parse(current.updated_at || "");
  return new Date(Number.isFinite(previous) ? Math.max(now, previous + 1) : now).toISOString();
}
