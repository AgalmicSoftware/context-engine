import { tr } from '../i18n/translate';
import { withCoordinatorRetry } from '../worker/coordinatorRetry';
import { sessionReadHeaders } from '../worker/workerSessionReadHeaders';

export type RealtimeInterviewTurn = {
  itemId: string;
  text: string;
  role: 'responder' | 'interviewer';
  startMs?: number;
  endMs?: number;
  fragment?: boolean;
};

export type RealtimeInterviewSession = {
  mediaStream: MediaStream;
  pause: () => void;
  resume: () => void;
  stop: () => Promise<{ transcript: string; turns: RealtimeInterviewTurn[] }>;
  getTranscript: () => string;
  appendInstructions?: (content: string) => boolean;
};

export type RealtimeInterviewRecordingState = 'recording' | 'paused' | 'reconnecting' | 'stopped';

/** Trades the browser's SDP offer for OpenAI's answer, saying which API answered. */
export type RealtimeInterviewConnect = (offer: {
  sdp: string;
  instructions: string;
  signal: AbortSignal;
}) => Promise<{ sdp: string; protocol: 'live' | 'realtime' }>;

type StartRealtimeInterviewOptions = {
  /** The session Worker that relays the call; unused when `connect` is given. */
  workerUrl?: string;
  sessionSlug?: string;
  instructions: string;
  /** What the voice is told as the call opens, in place of the interview's own opening. */
  openingInstruction?: string;
  /** Connects some other way than through the session Worker, as /new does before any Worker exists. */
  connect?: RealtimeInterviewConnect;
  /** Sees each data-channel event first and may answer on the channel; true means it handled the event. */
  onEvent?: (event: Record<string, unknown>, send: (message: unknown) => boolean) => boolean | void;
  audioElement: HTMLAudioElement;
  signal?: AbortSignal;
  onStatus?: (status: string) => void;
  onError?: (error: Error) => void;
  onRecordingState?: (state: RealtimeInterviewRecordingState) => void;
  onTranscript?: (transcript: string, turns: RealtimeInterviewTurn[]) => void;
  fetchImpl?: typeof fetch;
  mediaDevices?: Pick<MediaDevices, 'getUserMedia'>;
  createPeerConnection?: () => RTCPeerConnection;
};

const trim = (value: unknown) => String(value == null ? '' : value).trim();
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

// GPT-Live may hand a request off, but nothing here takes one. A silent note tells it to answer itself, and
// an empty spoken part closes the hand-off, which otherwise stays open and stalls the voice. Nothing in it is
// for the voice to say: it has read out words about tasks before.
export const REALTIME_INTERVIEW_HANDOFF_ANSWER: ReadonlyArray<{ type: string; content: string }> = [
  {
    type: 'session.thinking.append',
    // i18n-ignore: instruction sent to the AI
    content: 'Answer it yourself from your instructions and the conversation so far, then go on with the interview.',
  },
  { type: 'session.commentary.append', content: '' },
];

export const REALTIME_INTERVIEW_OPENING_INSTRUCTION =
  // i18n-ignore: instruction sent to the AI
  'Begin immediately with the opening question specified in your session instructions, or one directly relevant session question. No greeting or preamble. Then listen.';

export const readRealtimeResponderTurn = (event: unknown): RealtimeInterviewTurn | null => {
  const record = asRecord(event);
  if (record.type === 'session.input_transcript.delta') {
    if (typeof record.delta !== 'string' || !record.delta) return null;
    return {
      itemId: trim(record.event_id),
      text: record.delta,
      role: 'responder',
      fragment: true,
      startMs: typeof record.start_ms === 'number' ? record.start_ms : undefined,
      endMs: typeof record.end_ms === 'number' ? record.end_ms : undefined,
    };
  }
  if (record.type !== 'conversation.item.input_audio_transcription.completed' || !trim(record.transcript)) return null;
  return { itemId: trim(record.item_id || record.itemId), text: trim(record.transcript), role: 'responder' };
};

const readRealtimeInterviewerTurn = (event: Record<string, unknown>): RealtimeInterviewTurn | null => {
  if (event.type === 'session.output_transcript.delta') {
    const fragment = readRealtimeResponderTurn({ ...event, type: 'session.input_transcript.delta' });
    return fragment ? { ...fragment, role: 'interviewer' } : null;
  }
  if (!['response.output_audio_transcript.done', 'response.audio_transcript.done'].includes(trim(event.type)))
    return null;
  const text = trim(event.transcript);
  if (!text) return null;
  // Both legacy event names can describe the same completed output. Use content
  // identity, not event identity, so replay never duplicates an interviewer question.
  const itemId = trim(event.item_id || event.response_id || event.event_id);
  return {
    itemId: itemId ? `interviewer:${itemId}:${event.output_index ?? 0}:${event.content_index ?? 0}` : '',
    text,
    role: 'interviewer',
  };
};

const orderConversationTurns = (turns: RealtimeInterviewTurn[], slots: Map<string, string | null>) => {
  const orderedIds: string[] = [];
  const placed = new Set<string>();
  const place = (id: string) => {
    if (placed.has(id)) return;
    placed.add(id);
    const previous = slots.get(id);
    if (previous && slots.has(previous)) place(previous);
    const after = previous ? orderedIds.indexOf(previous) : -1;
    if (previous && after === -1) orderedIds.push(id);
    else orderedIds.splice(after + 1, 0, id);
  };
  // Predecessors can arrive later; rebuild slots independently of transcript
  // completion order. Unknown items retain arrival order after known slots.
  slots.forEach((_previous, id) => place(id));
  const positions = new Map(orderedIds.map((id, index) => [id, index]));
  const position = (turn: RealtimeInterviewTurn) => {
    const id = turn.role === 'interviewer' ? turn.itemId.replace(/^interviewer:(.*):[^:]+:[^:]+$/, '$1') : turn.itemId;
    return positions.get(id) ?? Infinity;
  };
  return [...turns].sort((a, b) => position(a) - position(b));
};

/** Live delivers fragments, including punctuation and parts of words. Realtime delivers complete turns. */
export const groupRealtimeInterviewTurns = (turns: RealtimeInterviewTurn[]) => {
  const ordered = turns.some((turn) => turn.fragment)
    ? [...turns].sort((a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity))
    : turns;
  const rows: Array<Pick<RealtimeInterviewTurn, 'itemId' | 'role' | 'text' | 'fragment'>> = [];
  for (const turn of ordered) {
    const previous = rows[rows.length - 1];
    // Preserve exact deltas and speaker boundaries so a short reply retains its question context.
    if (turn.fragment && previous?.fragment && previous.role === turn.role) previous.text += turn.text;
    else rows.push({ itemId: turn.itemId, role: turn.role, text: turn.text, fragment: turn.fragment });
  }
  return rows.map(({ itemId, role, text }) => ({ itemId, role, text: text.trim() })).filter((row) => row.text);
};

export const buildRealtimeInterviewTranscript = (turns: RealtimeInterviewTurn[]): string => {
  return groupRealtimeInterviewTurns(turns)
    .map((row) => `${row.role === 'interviewer' ? 'Interviewer' : 'Responder'}: ${row.text}`)
    .join('\n');
};

const stopTracks = (stream: MediaStream | null) => {
  stream?.getTracks().forEach((track) => {
    track.onended = null;
    track.onmute = null;
    track.onunmute = null;
    try {
      track.enabled = false;
    } catch {}
    try {
      track.stop();
    } catch {}
  });
};

// Marks the messages the interviewer falls silent without, so an error about one still ends the interview.
const NEEDED_EVENT = 'needed-';

// How long a dropped connection may take to come back before the interview ends.
const DROP_GRACE_MS = 15_000;

// Abort every await, including non-cancellable browser promises; late media grants are stopped separately.
const abortable = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise((resolve, reject) => {
    // i18n-ignore: abort reason, not shown
    const abort = () => reject(signal.reason || new DOMException('Interview cancelled.', 'AbortError'));
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
  });

const waitFor = (target: EventTarget, event: string, ready: () => boolean, signal: AbortSignal) => {
  if (ready()) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      target.removeEventListener(event, check);
      signal.removeEventListener('abort', abort);
    };
    const check = () => {
      if (ready()) {
        cleanup();
        resolve();
      }
    };
    const abort = () => {
      cleanup();
      reject(signal.reason);
    };
    target.addEventListener(event, check);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    else check();
  });
};

export const startSessionRealtimeInterview = async ({
  workerUrl = '',
  sessionSlug = '',
  instructions,
  openingInstruction = REALTIME_INTERVIEW_OPENING_INSTRUCTION,
  connect,
  onEvent,
  audioElement,
  signal,
  onStatus = () => {},
  onError = () => {},
  onRecordingState = () => {},
  onTranscript = () => {},
  fetchImpl = fetch,
  mediaDevices = navigator.mediaDevices,
  createPeerConnection = () => new RTCPeerConnection(),
}: StartRealtimeInterviewOptions): Promise<RealtimeInterviewSession> => {
  const baseUrl = trim(workerUrl).replace(/\/+$/, '').replace(/\/ai$/i, '');
  if (!baseUrl && !connect)
    // i18n-ignore: useSessionInterviewRecorder.ts matches it (/worker.*(url|configured)/i)
    throw new Error('Session Worker URL is unavailable. Ask the session owner to configure it.');
  if (!mediaDevices?.getUserMedia)
    throw new Error(tr('Microphone access requires HTTPS or localhost and a supported browser.'));
  const controller = new AbortController();
  let stream: MediaStream | null = null;
  let microphone: MediaStream;
  let peer: RTCPeerConnection | null = null;
  let channel: RTCDataChannel | null = null;
  let stopped = false;
  let ready = false;
  let live = true;
  let started = false;
  let userPaused = false;
  const turns: RealtimeInterviewTurn[] = [];
  const conversationSlots = new Map<string, string | null>();
  const orderedTurns = () => (live ? [...turns] : orderConversationTurns(turns, conversationSlots));
  const sessionEvents = new EventTarget();
  const hasInput = () => microphone.getAudioTracks().some((track) => track.readyState === 'live' && !track.muted);
  // A browser can interrupt a live track while its tab is in the background.
  // Keep the call open and never override a pause the user requested.
  const syncRecording = () => {
    if (stopped) return;
    if (!ready) {
      sessionEvents.dispatchEvent(new Event('inputchange'));
      return;
    }
    const paused = userPaused || !hasInput();
    const connected = peer?.connectionState === 'connected';
    for (const track of microphone.getAudioTracks()) track.enabled = connected && !userPaused;
    audioElement.muted = paused || !connected;
    onStatus(paused ? tr('Paused') : connected ? tr('Listening') : tr('Connecting…'));
    onRecordingState(paused ? 'paused' : connected ? 'recording' : 'reconnecting');
  };
  const remoteStreams = new Set<MediaStream>();
  const timeout = setTimeout(
    () => controller.abort(new Error(tr('Interview connection timed out. Check your connection and try again.'))),
    30_000,
  );
  // i18n-ignore: abort reason, not shown
  const externalAbort = () => controller.abort(new DOMException('Interview cancelled.', 'AbortError'));
  let dropTimer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timeout);
    clearTimeout(dropTimer);
    signal?.removeEventListener('abort', externalAbort);
    stopTracks(stream);
    if (peer) {
      peer.ontrack = null;
      peer.onconnectionstatechange = null;
    }
    if (channel) {
      channel.removeEventListener('message', handleMessage);
      channel.removeEventListener('close', connectionFailed);
      channel.removeEventListener('error', connectionFailed);
      try {
        channel.close();
      } catch {}
    }
    try {
      peer?.close();
    } catch {}
    try {
      audioElement.pause();
    } catch {}
    remoteStreams.forEach(stopTracks);
    audioElement.srcObject = null;
    onRecordingState('stopped');
  };
  const fail = (error: Error) => {
    if (stopped) return;
    controller.abort(error);
    if (ready) onError(error);
  };
  const connectionFailed = () =>
    fail(
      new Error(
        tr('Interview connection lost. Generate drafts from the captured transcript or start a new interview.'),
      ),
    );
  const send = (message: unknown) => {
    if (stopped || channel?.readyState !== 'open') return false;
    try {
      channel.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  };
  const handleMessage = (message: MessageEvent) => {
    if (stopped) return;
    let event: Record<string, unknown>;
    try {
      event = asRecord(JSON.parse(String(message.data || '')));
    } catch {
      return;
    }
    if (onEvent?.(event, send) === true) return;
    if (event.type === 'session.started' || (!live && event.type === 'session.created')) {
      started = true;
      sessionEvents.dispatchEvent(new Event('started'));
    } else if (event.type === 'error' || event.type === 'conversation.item.input_audio_transcription.failed') {
      // Live can reject an optional command or cut off one reply while keeping the call open.
      // A refused opening or hand-off leaves the interviewer silent and must still end it.
      const error = asRecord(event.error);
      if (
        live &&
        ready &&
        event.type === 'error' &&
        error.type === 'invalid_request_error' &&
        !trim(error.client_event_id).startsWith(NEEDED_EVENT)
      )
        return;
      fail(
        new Error(
          tr(
            'The voice service could not continue the interview. Try again; contact the session owner if it persists.',
          ),
        ),
      );
    } else if (event.type === 'session.closed') {
      connectionFailed();
    } else if (event.type === 'session.delegation.created' && live) {
      const id = asRecord(event.delegation).id;
      if (typeof id === 'string') {
        for (const { type, content } of REALTIME_INTERVIEW_HANDOFF_ANSWER) {
          const eventId = `${NEEDED_EVENT}${id}-${type}`;
          if (!send({ type, event_id: eventId, delegation_id: id, content })) return connectionFailed();
        }
      }
    }
    let changed = false;
    if (
      !live &&
      ['conversation.item.created', 'conversation.item.added', 'input_audio_buffer.committed'].includes(
        trim(event.type),
      )
    ) {
      const id = trim(event.item_id || asRecord(event.item).id);
      const previous = trim(event.previous_item_id) || null;
      if (id && (!conversationSlots.has(id) || conversationSlots.get(id) !== previous)) {
        conversationSlots.delete(id);
        conversationSlots.set(id, previous);
        changed = true;
      }
    }
    const turn = readRealtimeInterviewerTurn(event) || readRealtimeResponderTurn(event);
    if (turn) {
      const existing = turn.itemId ? turns.findIndex((entry) => entry.itemId === turn.itemId) : -1;
      if (existing === -1) {
        turns.push({ ...turn, itemId: turn.itemId || `fragment-${turns.length}` });
        changed = true;
      } else if (!turn.fragment && turns[existing].text !== turn.text) {
        turns[existing] = turn;
        changed = true;
      }
    }
    if (changed) {
      const ordered = orderedTurns();
      onTranscript(buildRealtimeInterviewTranscript(ordered), ordered);
    }
  };
  controller.signal.addEventListener('abort', cleanup, { once: true });
  signal?.addEventListener('abort', externalAbort, { once: true });
  if (signal?.aborted) externalAbort();
  const run = <T>(promise: Promise<T>) => abortable(promise, controller.signal);

  try {
    controller.signal.throwIfAborted();
    onStatus(tr('Connecting — allow microphone access'));
    const mediaPromise = mediaDevices.getUserMedia({ audio: true }).then((value) => {
      if (stopped) stopTracks(value);
      else {
        stream = value;
        value.getAudioTracks().forEach((track) => {
          track.enabled = false;
        });
      }
      return value;
    });
    microphone = await run(mediaPromise);
    peer = createPeerConnection();
    const activePeer = peer;
    peer.ontrack = (event) => {
      const remote = event.streams[0] || new MediaStream([event.track]);
      if (stopped) {
        stopTracks(remote);
        return;
      }
      remoteStreams.add(remote);
      audioElement.autoplay = true;
      audioElement.srcObject = remote;
      void audioElement
        .play()
        .catch(() =>
          fail(new Error(tr('Audio playback was blocked. Allow sound for this site and start the interview again.'))),
        );
    };
    peer.onconnectionstatechange = () => {
      const state = activePeer.connectionState;
      if (state === 'failed' || state === 'closed') return connectionFailed();
      // A weak signal often recovers within seconds.
      if (state === 'disconnected' || (ready && state === 'connecting'))
        dropTimer ??= setTimeout(connectionFailed, DROP_GRACE_MS);
      if (state === 'connected') {
        clearTimeout(dropTimer);
        dropTimer = undefined;
      }
      if (ready) syncRecording();
    };
    if (!microphone.getAudioTracks().some((track) => track.readyState === 'live'))
      throw new Error(tr('No active microphone was found. Connect a microphone and try again.'));
    microphone.getAudioTracks().forEach((track) => {
      track.onended = () => fail(new Error(tr('Microphone disconnected. Reconnect it and start a new interview.')));
      track.onmute = syncRecording;
      track.onunmute = syncRecording;
      activePeer.addTrack(track, microphone);
    });
    channel = peer.createDataChannel('oai-events');
    const activeChannel = channel;
    channel.addEventListener('message', handleMessage);
    channel.addEventListener('close', connectionFailed);
    channel.addEventListener('error', connectionFailed);
    const offer = await run(peer.createOffer());
    await run(peer.setLocalDescription(offer));
    await waitFor(
      peer,
      'icegatheringstatechange',
      () => activePeer.iceGatheringState === 'complete',
      controller.signal,
    );
    onStatus(tr('Connecting to the interviewer…'));
    const relayThroughWorker: RealtimeInterviewConnect = async ({ sdp }) => {
      const response = await run(
        withCoordinatorRetry(fetchImpl)(`${baseUrl}/realtime/call?slug=${encodeURIComponent(sessionSlug)}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-session-slug': sessionSlug,
            ...sessionReadHeaders(baseUrl, sessionSlug),
          },
          body: JSON.stringify({ sdp, instructions }),
          signal: controller.signal,
        }),
      );
      const answerSdp = await run(response.text());
      if (!response.ok) {
        let message = tr('Could not connect to the session Worker. Try again or contact the session owner.');
        try {
          const body = JSON.parse(answerSdp);
          if (typeof body.error === 'string') message = body.error;
        } catch {}
        throw new Error(message);
      }
      const protocol = response.headers.get('x-interview-protocol');
      if (protocol !== 'live' && protocol !== 'realtime')
        throw new Error(
          tr('The session Worker needs an Interview update. Ask the session owner to redeploy the current Worker.'),
        );
      return { sdp: answerSdp, protocol };
    };
    const answer = await run(
      (connect || relayThroughWorker)({
        sdp: peer.localDescription?.sdp || offer.sdp || '',
        instructions,
        signal: controller.signal,
      }),
    );
    live = answer.protocol === 'live';
    await run(peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp }));
    await waitFor(channel, 'open', () => activeChannel.readyState === 'open', controller.signal);
    await waitFor(peer, 'connectionstatechange', () => activePeer.connectionState === 'connected', controller.signal);
    await waitFor(sessionEvents, 'started', () => started, controller.signal);
    await waitFor(sessionEvents, 'inputchange', hasInput, controller.signal);
    controller.signal.throwIfAborted();
    microphone.getAudioTracks().forEach((track) => {
      track.enabled = true;
    });
    channel.send(
      JSON.stringify(
        live
          ? {
              type: 'session.instructions.append',
              event_id: `${NEEDED_EVENT}opening`,
              delegation_id: null,
              content: openingInstruction,
            }
          : {
              type: 'response.create',
              response: { output_modalities: ['audio'], instructions: openingInstruction },
            },
      ),
    );
    clearTimeout(timeout);
    ready = true;
    syncRecording();
  } catch (error) {
    controller.abort(error);
    if (error instanceof DOMException && error.name === 'NotAllowedError')
      throw new Error(
        tr('Microphone permission was denied. Allow microphone access in your browser settings, then try again.'),
      );
    if (error instanceof DOMException && ['NotFoundError', 'NotReadableError'].includes(error.name))
      throw new Error(tr('Microphone is unavailable or in use. Check the device and try again.'));
    throw error;
  }

  return {
    mediaStream: microphone,
    pause: () => {
      if (stopped || userPaused) return;
      userPaused = true;
      syncRecording();
    },
    resume: () => {
      if (stopped || !userPaused) return;
      if (
        !stream?.getAudioTracks().some((track) => track.readyState === 'live') ||
        (peer?.connectionState !== 'connected' && dropTimer === undefined) ||
        channel?.readyState !== 'open'
      ) {
        connectionFailed();
        return;
      }
      userPaused = false;
      syncRecording();
    },
    stop: async () => {
      if (!stopped) {
        // Stop means immediate privacy cleanup, not waiting for final usage or late transcript events.
        try {
          if (live && channel?.readyState === 'open') channel.send(JSON.stringify({ type: 'session.close' }));
        } catch {}
        controller.abort();
      }
      const ordered = orderedTurns();
      return { transcript: buildRealtimeInterviewTranscript(ordered), turns: ordered };
    },
    appendInstructions: (content) => {
      if (stopped || userPaused || !hasInput() || channel?.readyState !== 'open' || !content.trim()) return false;
      try {
        channel.send(
          JSON.stringify(
            live
              ? { type: 'session.instructions.append', delegation_id: null, content: content.slice(0, 450) }
              : {
                  type: 'conversation.item.create',
                  item: {
                    type: 'message',
                    role: 'system',
                    content: [{ type: 'input_text', text: content.slice(0, 450) }],
                  },
                },
          ),
        );
        return true;
      } catch {
        return false;
      }
    },
    getTranscript: () => buildRealtimeInterviewTranscript(orderedTurns()),
  };
};
