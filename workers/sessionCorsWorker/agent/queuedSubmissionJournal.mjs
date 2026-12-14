// Called inside the session coordinator's serialized submission journal.
// The producer can lose a send acknowledgement. The consumer can arrive first.
// Both see the same generation, but only an acknowledged send is projected as queued.
const pending = 'submit_enqueue_pending';
const waiting = 'submit_queued';
const admitted = record => record?.onChain?.reason === 'submission_in_progress';
const deliverable = record => [pending, waiting].includes(record?.status);
const superseded = { ok: false, reason: 'superseded_by_newer_answer', safeToRetry: true, retryable: false };

// Only the receipt survives a retry. The journal may already have a newer
// upload than the delivery saw before checking its prerequisites.
export function withPreviousUpload(record, existing) {
  const previous = existing?.onChain;
  if (!previous?.storageId || record.onChain?.storageId) return record;
  return { ...record, onChain: { ...record.onChain, storageId: previous.storageId, storageRef: previous.storageRef } };
}

export async function transitionQueuedSubmission({ operation, record, existing, head, save, project, repair }) {
  const replay = () => ({ ok: true, record: existing, replayed: true });
  if (!record.queueGeneration || !Number.isSafeInteger(record.answerRevision) || record.answerRevision < 1 ||
      !head || record.answerRevision > head.revision || (existing && existing.answerRevision !== record.answerRevision)) {
    return { ok: false, reason: 'submit_queue_revision_missing' };
  }
  if (operation === 'queue-reserve') {
    if (existing && !(existing.status === 'direct_submit_failed' && existing.onChain?.safeToRetry &&
        (existing.queueGeneration || '') === record.previousQueueGeneration)) return replay();
    if (head.requestId !== record.requestId) return superseded;
    const next = { ...record, status: pending };
    await save(next);
    return { ok: true, record: next };
  }
  if (!existing) return { ok: false, reason: 'submit_queue_reservation_missing' };
  if (existing.queueGeneration !== record.queueGeneration) return replay();
  if (operation === 'queue-ack') {
    if (existing.status === waiting) await repair(existing);
    if (existing.status !== pending) return replay();
    const next = { ...existing, status: waiting };
    await project(next);
    return { ok: true, record: next };
  }
  const attempt = record.onChain?.submissionAttemptId;
  if (operation === 'queue-admit') {
    if (!deliverable(existing)) return replay();
    if ((head.highestSettledRevision || 0) > record.answerRevision) return superseded;
    if (!attempt || !admitted(record)) return { ok: false, reason: 'submit_queue_attempt_invalid' };
    const next = withPreviousUpload(record, existing);
    await save(next);
    return { ok: true, record: next, previousOutcome: existing.onChain };
  }
  if (operation !== 'queue-finish') return { ok: false, reason: 'submit_queue_operation_invalid' };
  // A stale failure, duplicate or delayed persistence message cannot settle a
  // different attempt or turn an uncertain broadcast into a safe retry.
  if (admitted(existing)) {
    if (!attempt || existing.onChain.submissionAttemptId !== attempt) return replay();
  } else if (!deliverable(existing) || record.onChain?.safeToRetry !== true ||
      (attempt && existing.onChain?.submissionAttemptId === attempt)) return replay();
  const next = withPreviousUpload(record, existing);
  await project(next);
  return { ok: true, record: next };
}
