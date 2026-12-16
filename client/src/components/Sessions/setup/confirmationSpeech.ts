// A confirmation must be fresh user audio in this call. Model output never counts.
const normal = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[.,!?。]+$/u, '')
    .replace(/\s+/g, ' ');
export function confirmationSpeech(waiting: () => boolean) {
  let heard = '';
  let newReply = false;
  const received = new Set<string>();
  let utterance = '';
  const observe = (event: Record<string, unknown>) => {
    // Live delivers fragments. Realtime can finish transcribing an old turn after
    // an action was prepared, so bind its words to a new audio commit.
    // A clarification can leave the proposal pending. Only the next human
    // turn answers the assistant. Ignore duplicate input event IDs throughout.
    if (event.type === 'session.output_transcript.delta' && event.delta) newReply = true;
    if (event.type === 'session.input_transcript.delta' && typeof event.delta === 'string') {
      const id = event.event_id;
      if (typeof id !== 'string' || !id || received.has(id)) return;
      received.add(id);
      if (waiting()) {
        if (newReply) heard = '';
        newReply = false;
        heard += event.delta;
      }
    }
    const id = event.item_id;
    if (typeof id !== 'string' || !id) return;
    if (event.type === 'input_audio_buffer.committed' && !received.has(id)) {
      received.add(id);
      utterance = waiting() ? id : '';
      heard = '';
    } else if (event.type === 'conversation.item.input_audio_transcription.completed' && id === utterance) {
      utterance = '';
      heard = String(event.transcript || '');
    }
  };

  const reset = () => {
    utterance = '';
    heard = '';
  };
  return { observe, reset, matches: (words: string) => normal(heard) === normal(words) };
}
