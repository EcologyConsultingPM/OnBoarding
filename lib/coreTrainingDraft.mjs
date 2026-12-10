export function coreTrainingDraftKey(ownerId, quizId) {
  return ownerId && quizId ? `ec-core-training-draft:${encodeURIComponent(ownerId)}:${encodeURIComponent(quizId)}` : "";
}

export function readCoreTrainingDraft(storage, ownerId, quizId) {
  const key = coreTrainingDraftKey(ownerId, quizId);
  if (!key) return null;
  try {
    const draft = JSON.parse(storage.getItem(key) || "null");
    return draft?.ownerId === ownerId && draft?.quizId === quizId && draft.answers && typeof draft.answers === "object" && !Array.isArray(draft.answers) ? draft : null;
  } catch { return null; }
}

const timestamp = (value) => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;

export function resumeCoreTrainingAttempt(localDraft, serverDraft, submission) {
  const submittedAt = timestamp(submission?.submittedAt);
  const drafts = [localDraft, serverDraft].filter((draft) => draft && (!submission || timestamp(draft.updatedAt) > submittedAt));
  drafts.sort((left, right) => timestamp(right.updatedAt) - timestamp(left.updatedAt));
  const draft = drafts[0] || null;
  return {
    answers: draft?.answers || submission?.answers || {},
    result: draft ? null : submission || null,
    previousResult: submission || null,
    updatedAt: draft?.updatedAt || null,
  };
}
