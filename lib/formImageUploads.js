// Coordinate async image preparation without allowing an obsolete result to
// update a cleared, replaced or closed draft. Pending counts are synchronous so
// a submission cannot slip in before React has rendered a disabled button.
export function createFormImageUploadManager(onPendingChange) {
  const pending = new Map();
  let submitting = false;
  const notify = () => onPendingChange(pending.size);

  return {
    async run(key, prepare, apply, onError) {
      if (submitting) return false;
      const token = {};
      pending.set(key, token);
      notify();
      try {
        const image = await prepare();
        if (pending.get(key) !== token) return false;
        apply(image);
        return true;
      } catch (error) {
        if (pending.get(key) === token) onError(error);
        return false;
      } finally {
        if (pending.get(key) === token) {
          pending.delete(key);
          notify();
        }
      }
    },
    cancel(key) {
      if (pending.delete(key)) notify();
    },
    cancelAll(shouldNotify = true) {
      const hadPending = pending.size > 0;
      pending.clear();
      if (hadPending && shouldNotify) notify();
    },
    tryStartSubmission() {
      if (submitting || pending.size) return false;
      submitting = true;
      return true;
    },
    finishSubmission() {
      submitting = false;
    },
  };
}
