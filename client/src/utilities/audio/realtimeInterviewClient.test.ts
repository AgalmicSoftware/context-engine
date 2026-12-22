import {
  buildRealtimeInterviewTranscript,
  groupRealtimeInterviewTurns,
  readRealtimeResponderTurn,
  REALTIME_INTERVIEW_OPENING_INSTRUCTION,
  startSessionRealtimeInterview,
} from './realtimeInterviewClient';
import { holdSignIn, holdSignInAndProof, TEST_READ_PROOF } from '../worker/workerSessionReadHeaders.testUtils';

describe('realtime interview transcript collection', () => {
  it('groups timed Live fragments for display without changing raw events or merging completed turns', () => {
    const turns = [
      { itemId: 'answer', role: 'responder', text: ' Local parks.', fragment: true, startMs: 30 },
      { itemId: 'end', role: 'interviewer', text: '’s the session for?', fragment: true, startMs: 20 },
      { itemId: 'start', role: 'interviewer', text: 'What', fragment: true, startMs: 10 },
      { itemId: 'again', role: 'interviewer', text: 'Who will take part?', fragment: true, startMs: 40 },
    ] as const;
    const rows = groupRealtimeInterviewTurns([...turns]);
    expect(rows.map(({ itemId, text }) => [itemId, text])).toEqual([
      ['start', 'What’s the session for?'],
      ['answer', 'Local parks.'],
      ['again', 'Who will take part?'],
    ]);
    expect(turns[2].text).toBe('What');
    expect(
      groupRealtimeInterviewTurns([
        { itemId: 'a', role: 'responder', text: 'Hi.' },
        { itemId: 'b', role: 'responder', text: 'One more thing.' },
      ]),
    ).toHaveLength(2);
  });

  it('collects only completed responder transcription events', () => {
    expect(
      readRealtimeResponderTurn({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'item-1',
        transcript: 'Reversible decisions matter.',
      }),
    ).toEqual({ itemId: 'item-1', text: 'Reversible decisions matter.', role: 'responder' });
    expect(
      readRealtimeResponderTurn({ type: 'response.output_audio_transcript.done', transcript: 'Assistant' }),
    ).toBeNull();
  });

  it('builds a mapper transcript without assistant utterances', () => {
    expect(
      buildRealtimeInterviewTranscript([
        { itemId: 'one', text: 'First point.', role: 'responder' },
        { itemId: 'two', text: 'Second point.', role: 'responder' },
      ]),
    ).toBe('Responder: First point.\nResponder: Second point.');
  });

  it('starts immediately with the configured topic opening, without a greeting', () => {
    expect(REALTIME_INTERVIEW_OPENING_INSTRUCTION).toContain('opening question specified in your session instructions');
    expect(REALTIME_INTERVIEW_OPENING_INSTRUCTION).toContain('No greeting or preamble');
  });
});

function harness(protocol = 'live') {
  class Channel extends EventTarget {
    readyState = 'open';
    send = jest.fn();
    close = jest.fn(() => {
      this.readyState = 'closed';
    });
    emit = (event: unknown) => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(event) }));
  }
  const channel = new Channel();
  const track = {
    enabled: true,
    readyState: 'live',
    muted: false,
    onended: null as (() => void) | null,
    onmute: null as (() => void) | null,
    onunmute: null as (() => void) | null,
    stop: jest.fn(() => {
      track.readyState = 'ended';
    }),
  };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  class Peer extends EventTarget {
    ontrack: ((event: RTCTrackEvent) => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    connectionState = 'connected';
    iceGatheringState = 'complete';
    localDescription = { type: 'offer', sdp: 'v=0\r\no=offer\r\n' };
    addTrack = jest.fn();
    createDataChannel = jest.fn(() => channel);
    createOffer = jest.fn(async () => this.localDescription);
    setLocalDescription = jest.fn(async () => {});
    setRemoteDescription = jest.fn(async () =>
      channel.emit({ type: protocol === 'live' ? 'session.started' : 'session.created' }),
    );
    close = jest.fn(() => {
      this.connectionState = 'closed';
    });
  }
  const peer = new Peer();
  const audio = document.createElement('audio');
  Object.defineProperty(audio, 'srcObject', { writable: true, value: null });
  jest.spyOn(audio, 'play').mockResolvedValue();
  jest.spyOn(audio, 'pause').mockImplementation(() => {});
  const controller = new AbortController();
  const options = {
    workerUrl: 'https://worker.example/ai',
    sessionSlug: 'demo',
    instructions: 'Ask one question.',
    audioElement: audio,
    signal: controller.signal,
    onStatus: jest.fn(),
    onError: jest.fn(),
    onRecordingState: jest.fn(),
    onTranscript: jest.fn(),
    mediaDevices: { getUserMedia: jest.fn(async () => stream) },
    createPeerConnection: jest.fn(() => peer as unknown as RTCPeerConnection),
    fetchImpl: jest.fn(async () => ({
      ok: true,
      headers: new Headers({ 'x-interview-protocol': protocol }),
      text: async () => 'v=0\r\no=answer\r\n',
    })) as unknown as jest.MockedFunction<typeof fetch>,
  };
  return {
    channel,
    track,
    stream,
    peer,
    audio,
    controller,
    options,
    start: () => startSessionRealtimeInterview(options),
  };
}

const tick = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('interview connection lifecycle', () => {
  it('stops a hand-off when the channel closes during the first send', async () => {
    const h = harness();
    const session = await h.start();
    h.channel.send.mockClear().mockImplementationOnce(() => {
      h.channel.readyState = 'closed';
    });
    h.channel.emit({ type: 'session.delegation.created', delegation: { id: 'closing' } });
    expect(h.channel.send).toHaveBeenCalledTimes(1);
    await session.stop();
  });

  it('adds a system context item to supported legacy Realtime sessions without starting another response', async () => {
    const h = harness('realtime');
    const session = await h.start();
    h.channel.send.mockClear();
    expect(session.appendInstructions?.('A new question is available.')).toBe(true);
    expect(h.channel.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(h.channel.send.mock.calls[0][0])).toEqual({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'system',
        content: [{ type: 'input_text', text: 'A new question is available.' }],
      },
    });
    await session.stop();
  });

  it('answers a hand-off with a silent note and an empty spoken part, so there is nothing to read out', async () => {
    const h = harness();
    const session = await h.start();
    h.channel.send.mockClear();
    h.channel.emit({
      type: 'session.delegation.created',
      delegation: { id: 'del_1', type: 'delegation', target: 'client' },
    });
    const sent = h.channel.send.mock.calls.map(([data]) => JSON.parse(data));
    expect(sent).toEqual([
      {
        type: 'session.thinking.append',
        event_id: 'needed-del_1-session.thinking.append',
        delegation_id: 'del_1',
        content:
          'Answer it yourself from your instructions and the conversation so far, then go on with the interview.',
      },
      {
        type: 'session.commentary.append',
        event_id: 'needed-del_1-session.commentary.append',
        delegation_id: 'del_1',
        content: '',
      },
    ]);
    // The voice read the old answer aloud; nothing it is given now speaks of tasks or collecting responses.
    expect(JSON.stringify(sent)).not.toMatch(/task|collect|responses|drafts/i);
    await session.stop();
  });

  it('answers no hand-off once the channel has closed, or on a Realtime session', async () => {
    const delegation = { type: 'session.delegation.created', delegation: { id: 'del_2', target: 'client' } };
    const live = harness();
    const liveSession = await live.start();
    live.channel.send.mockClear();
    live.channel.readyState = 'closed';
    live.channel.emit(delegation);
    expect(live.channel.send).not.toHaveBeenCalled();
    await liveSession.stop();
    const realtime = harness('realtime');
    const realtimeSession = await realtime.start();
    realtime.channel.send.mockClear();
    realtime.channel.emit(delegation);
    expect(realtime.channel.send).not.toHaveBeenCalled();
    await realtimeSession.stop();
  });

  it('can steer an active Live session without reopening it, and rejects paused or stale updates', async () => {
    const h = harness();
    const session = await h.start();
    expect(session.appendInstructions?.('Consider this new question.')).toBe(true);
    expect(JSON.parse(h.channel.send.mock.calls.at(-1)![0])).toEqual({
      type: 'session.instructions.append',
      delegation_id: null,
      content: 'Consider this new question.',
    });
    session.pause();
    expect(session.appendInstructions?.('Paused update')).toBe(false);
    session.resume();
    await session.stop();
    expect(session.appendInstructions?.('Late update')).toBe(false);
  });

  it('waits for session.started and the peer before enabling capture and sending a Live greeting', async () => {
    const h = harness();
    h.peer.connectionState = 'connecting';
    h.peer.setRemoteDescription.mockImplementation(async () => true);
    const pending = h.start();
    await tick();
    expect(h.track.enabled).toBe(false);
    expect(h.options.onRecordingState).not.toHaveBeenCalledWith('recording');
    h.peer.connectionState = 'connected';
    h.peer.dispatchEvent(new Event('connectionstatechange'));
    await tick();
    expect(h.options.onRecordingState).not.toHaveBeenCalledWith('recording');
    h.channel.emit({ type: 'session.started' });
    const session = await pending;
    expect(h.track.enabled).toBe(true);
    expect(JSON.parse(h.channel.send.mock.calls[0][0])).toEqual({
      type: 'session.instructions.append',
      event_id: 'needed-opening',
      delegation_id: null,
      content: REALTIME_INTERVIEW_OPENING_INSTRUCTION,
    });
    expect(h.options.fetchImpl).toHaveBeenCalledWith(
      'https://worker.example/realtime/call?slug=demo',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    await session.stop();
  });

  it('sends a 0.9.10 Worker no sign-in on the call, which it would answer 404', async () => {
    const release = holdSignIn('https://worker.example', 'demo');
    try {
      const h = harness();
      const session = await h.start();
      const headers = jest.mocked(h.options.fetchImpl as typeof fetch).mock.calls[0][1]?.headers;
      expect(headers).toEqual({ 'content-type': 'application/json', 'x-session-slug': 'demo' });
      await session.stop();
    } finally {
      release();
    }
  });

  it('sends a private session’s sign-in and invite proof with the call', async () => {
    const release = holdSignInAndProof('https://worker.example', 'demo');
    try {
      const h = harness();
      const session = await h.start();
      expect(jest.mocked(h.options.fetchImpl as typeof fetch).mock.calls[0][1]?.headers).toEqual(
        expect.objectContaining({
          'x-session-slug': 'demo',
          'X-CE-Group-Invite': TEST_READ_PROOF,
          Authorization: 'Bearer member-token',
        }),
      );
      await session.stop();
    } finally {
      release();
    }
  });

  it('appends exact Live transcript fragments, deduplicates by event ID, and orders late fragments by time', async () => {
    const h = harness();
    const session = await h.start();
    const first = { type: 'session.input_transcript.delta', event_id: 'a', start_ms: 10, delta: 'I value' };
    h.channel.emit({ type: 'session.output_transcript.delta', event_id: 'assistant', delta: 'What?' });
    h.channel.emit({ type: 'session.input_transcript.delta', event_id: 'b', start_ms: 20, delta: ' choice.' });
    h.channel.emit(first);
    h.channel.emit(first);
    expect(session.getTranscript()).toBe('Responder: I value choice.\nInterviewer: What?');
    await session.stop();
    h.channel.emit({ type: 'session.input_transcript.delta', event_id: 'late', delta: 'Ignored' });
    expect(session.getTranscript()).toBe('Responder: I value choice.\nInterviewer: What?');
  });

  it('preserves the legacy Realtime opening and completed responder events', async () => {
    const h = harness('realtime');
    const session = await h.start();
    expect(JSON.parse(h.channel.send.mock.calls[0][0]).type).toBe('response.create');
    h.channel.emit({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'one',
      transcript: 'Legacy speech.',
    });
    expect(session.getTranscript()).toBe('Responder: Legacy speech.');
    await session.stop();
  });

  it('retains legacy interviewer questions beside short replies and deduplicates completed outputs', async () => {
    const h = harness('realtime');
    const session = await h.start();
    const question = {
      type: 'response.output_audio_transcript.done',
      item_id: 'assistant-one',
      content_index: 0,
      transcript: 'How much support, zero to ten?',
    };
    h.channel.emit(question);
    h.channel.emit({ ...question, event_id: 'retry-event' });
    h.channel.emit({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'user-one',
      transcript: 'Four.',
    });
    h.channel.emit({
      type: 'response.audio_transcript.done',
      item_id: 'assistant-two',
      content_index: 0,
      transcript: 'Parks or transit?',
    });
    h.channel.emit({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'user-two',
      transcript: 'The first.',
    });
    const captured = await session.stop();
    expect(captured.transcript).toBe(
      'Interviewer: How much support, zero to ten?\nResponder: Four.\nInterviewer: Parks or transit?\nResponder: The first.',
    );
    expect(captured.turns.map((turn) => turn.role)).toEqual(['interviewer', 'responder', 'interviewer', 'responder']);
    expect(h.options.onTranscript).toHaveBeenLastCalledWith(captured.transcript, captured.turns);
  });

  it.each([false, true])(
    'cleans up synchronously and idempotently, including stale remote callbacks (paused=%s)',
    async (paused) => {
      const h = harness();
      const session = await h.start();
      const remoteTrack = { enabled: true, stop: jest.fn() };
      const remote = { getTracks: () => [remoteTrack] } as unknown as MediaStream;
      const lateTrack = h.peer.ontrack;
      lateTrack?.({ streams: [remote] } as unknown as RTCTrackEvent);
      session.pause();
      expect(h.track.enabled).toBe(false);
      expect(h.audio.muted).toBe(true);
      session.resume();
      expect(h.track.enabled).toBe(true);
      if (paused) session.pause();
      const ending = session.stop();
      expect(h.track.stop).toHaveBeenCalledTimes(1);
      expect(h.track.enabled).toBe(false);
      expect(h.peer.close).toHaveBeenCalledTimes(1);
      expect(h.channel.close).toHaveBeenCalledTimes(1);
      expect(h.audio.pause).toHaveBeenCalled();
      expect(h.audio.srcObject).toBeNull();
      expect(remoteTrack.stop).toHaveBeenCalledTimes(1);
      lateTrack?.({ streams: [remote] } as unknown as RTCTrackEvent);
      expect(h.audio.srcObject).toBeNull();
      await ending;
      await session.stop();
      session.resume();
      expect(h.track.stop).toHaveBeenCalledTimes(1);
      expect(JSON.parse(h.channel.send.mock.calls.at(-1)![0]).type).toBe('session.close');
    },
  );

  it('stops a late microphone grant after cancellation without creating a peer', async () => {
    const h = harness();
    let grant!: (stream: MediaStream) => void;
    h.options.mediaDevices.getUserMedia.mockImplementation(
      () =>
        new Promise((resolve) => {
          grant = resolve;
        }),
    );
    const pending = h.start();
    h.controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    grant(h.stream);
    await tick();
    expect(h.track.stop).toHaveBeenCalledTimes(1);
    expect(h.options.createPeerConnection).not.toHaveBeenCalled();
  });

  it('aborts the Worker request and rejects late HTTP completion without applying an SDP', async () => {
    const h = harness();
    let finish!: (value: Response) => void;
    h.options.fetchImpl.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = h.start();
    await tick();
    h.controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.track.stop).toHaveBeenCalled();
    finish({ ok: true } as Response);
    await tick();
    expect(h.peer.setRemoteDescription).not.toHaveBeenCalled();
  });

  it.each(['peer', 'addTrack', 'offer'])('cleans the microphone if %s setup throws', async (step) => {
    const h = harness();
    const fail = () => {
      throw new Error('setup failed');
    };
    if (step === 'peer') h.options.createPeerConnection.mockImplementation(fail);
    if (step === 'addTrack') h.peer.addTrack.mockImplementation(fail);
    if (step === 'offer') h.peer.createOffer.mockImplementation(fail);
    await expect(h.start()).rejects.toThrow('setup failed');
    expect(h.track.stop).toHaveBeenCalledTimes(1);
  });

  it('pauses on a temporary browser mute and resumes the same interview when input returns', async () => {
    const h = harness();
    const session = await h.start();
    h.track.muted = true;
    h.track.onmute?.();
    expect(h.options.onRecordingState).toHaveBeenLastCalledWith('paused');
    expect(h.audio.muted).toBe(true);
    expect(h.track.stop).not.toHaveBeenCalled();
    expect(h.channel.close).not.toHaveBeenCalled();
    h.track.muted = false;
    h.track.onunmute?.();
    expect(h.options.onRecordingState).toHaveBeenLastCalledWith('recording');
    expect(h.track.enabled).toBe(true);
    expect(h.audio.muted).toBe(false);
    expect(h.options.onError).not.toHaveBeenCalled();
    await session.stop();
    expect(h.track.onmute).toBeNull();
    expect(h.track.onunmute).toBeNull();
  });

  it('waits for an initially muted live microphone before starting the greeting', async () => {
    const h = harness();
    h.track.muted = true;
    const starting = h.start();
    await tick();
    expect(h.channel.send).not.toHaveBeenCalled();
    expect(h.track.enabled).toBe(false);
    h.track.muted = false;
    h.track.onunmute?.();
    const session = await starting;
    expect(h.options.onRecordingState).toHaveBeenLastCalledWith('recording');
    expect(h.channel.send).toHaveBeenCalledTimes(1);
    await session.stop();
  });

  it('keeps the microphone off on unmute when the user paused', async () => {
    const h = harness();
    const session = await h.start();
    session.pause();
    h.track.muted = true;
    h.track.onmute?.();
    h.track.muted = false;
    h.track.onunmute?.();
    expect(h.options.onRecordingState).toHaveBeenLastCalledWith('paused');
    expect(h.track.enabled).toBe(false);
    expect(h.audio.muted).toBe(true);
    session.resume();
    expect(h.options.onRecordingState).toHaveBeenLastCalledWith('recording');
    await session.stop();
  });

  it.each(['track', 'peer', 'channel', 'closed', 'playback'])(
    'recovers truthfully from a running %s failure',
    async (failure) => {
      const h = harness();
      const session = await h.start();
      if (failure === 'track') h.track.onended?.();
      if (failure === 'peer') {
        h.peer.connectionState = 'failed';
        h.peer.onconnectionstatechange?.();
      }
      if (failure === 'channel') h.channel.dispatchEvent(new Event('close'));
      if (failure === 'closed') h.channel.emit({ type: 'session.closed' });
      if (failure === 'playback') {
        jest.mocked(h.audio.play).mockRejectedValue(new Error('blocked'));
        h.peer.ontrack?.({ streams: [h.stream] } as unknown as RTCTrackEvent);
        await tick();
      }
      expect(h.options.onError).toHaveBeenCalledTimes(1);
      expect(h.track.enabled).toBe(false);
      expect(h.audio.srcObject).toBeNull();
      session.resume();
      expect(h.options.onRecordingState.mock.calls.at(-1)).toEqual(['stopped']);
    },
  );

  it.each([
    ['comes back', false],
    ['stays down', true],
  ])('waits out a dropped connection that %s', async (_name, lost) => {
    jest.useFakeTimers();
    try {
      const h = harness();
      const session = await h.start();
      const drop = (state: string) => {
        h.peer.connectionState = state;
        h.peer.onconnectionstatechange?.();
      };
      drop('disconnected');
      jest.advanceTimersByTime(5000);
      expect(h.options.onError).not.toHaveBeenCalled();
      expect(h.options.onStatus).toHaveBeenLastCalledWith('Connecting…');
      expect(h.options.onRecordingState).toHaveBeenLastCalledWith('reconnecting');
      // Pausing and resuming during the drop must not end the interview either.
      session.pause();
      session.resume();
      expect(h.options.onError).not.toHaveBeenCalled();
      expect(h.options.onStatus).toHaveBeenLastCalledWith('Connecting…');
      // Trying to reconnect is not yet a connection.
      drop('connecting');
      session.pause();
      session.resume();
      expect(h.options.onError).not.toHaveBeenCalled();
      expect(h.track.enabled).toBe(false);
      if (!lost) {
        drop('connected');
        expect(h.options.onStatus).toHaveBeenLastCalledWith('Listening');
      }
      jest.advanceTimersByTime(60_000);
      expect(h.options.onError).toHaveBeenCalledTimes(lost ? 1 : 0);
      expect(h.track.enabled).toBe(!lost);
      await session.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it('respects a pause through reconnection and cancels the pending timeout on Stop', async () => {
    jest.useFakeTimers();
    try {
      const h = harness();
      const session = await h.start();
      h.peer.connectionState = 'disconnected';
      h.peer.onconnectionstatechange?.();
      session.pause();
      h.peer.connectionState = 'connected';
      h.peer.onconnectionstatechange?.();
      expect(h.track.enabled).toBe(false);
      expect(h.options.onRecordingState).toHaveBeenLastCalledWith('paused');
      h.peer.connectionState = 'disconnected';
      h.peer.onconnectionstatechange?.();
      await session.stop();
      jest.advanceTimersByTime(30_000);
      expect(h.options.onError).not.toHaveBeenCalled();
      expect(h.options.onRecordingState).toHaveBeenLastCalledWith('stopped');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a Live interview going after an error event, and ends it when the session closes', async () => {
    const h = harness();
    const session = await h.start();
    h.channel.emit({ type: 'error', error: { type: 'invalid_request_error', code: null, message: 'cut off' } });
    h.channel.emit({ type: 'session.output_transcript.delta', event_id: 'e1', delta: 'Go on.', start_ms: 1 });
    expect(h.options.onError).not.toHaveBeenCalled();
    expect(h.track.enabled).toBe(true);
    expect(session.getTranscript()).toBe('Interviewer: Go on.');
    h.channel.emit({ type: 'session.closed' });
    expect(h.options.onError).toHaveBeenCalledTimes(1);
    expect(h.track.enabled).toBe(false);
  });

  it.each(['the opening', 'a hand-off answer'])(
    'ends a Live interview whose interviewer would stay silent because %s was refused',
    async (refused) => {
      const h = harness();
      await h.start();
      if (refused !== 'the opening')
        h.channel.emit({ type: 'session.delegation.created', delegation: { id: 'del_1' } });
      const sent = JSON.parse(h.channel.send.mock.calls.at(-1)![0]);
      h.channel.emit({
        type: 'error',
        error: { type: 'invalid_request_error', code: 'refused', client_event_id: sent.event_id },
      });
      expect(sent.event_id).toBeTruthy();
      expect(h.options.onError).toHaveBeenCalledTimes(1);
      expect(h.track.enabled).toBe(false);
    },
  );

  it('reports a Live service failure even if no session.closed event follows', async () => {
    const h = harness();
    await h.start();
    h.channel.emit({ type: 'error', error: { type: 'server_error', message: 'service failure' } });
    expect(h.options.onError).toHaveBeenCalledTimes(1);
    expect(h.track.enabled).toBe(false);
  });

  it('stops if the hand-off cannot be sent, and gives each command its own ID', async () => {
    const h = harness();
    await h.start();
    h.channel.emit({ type: 'session.delegation.created', delegation: { id: 'del_2' } });
    const ids = h.channel.send.mock.calls.map(([message]) => JSON.parse(message).event_id);
    expect(new Set(ids).size).toBe(3);
    h.channel.send.mockImplementationOnce(() => {
      throw new Error('unavailable');
    });
    h.channel.emit({ type: 'session.delegation.created', delegation: { id: 'del_3' } });
    expect(h.options.onError).toHaveBeenCalledTimes(1);
  });

  it('still ends an older Realtime interview on an error event', async () => {
    const h = harness('realtime');
    await h.start();
    h.channel.emit({ type: 'error', error: { message: 'service error' } });
    expect(h.options.onError).toHaveBeenCalledTimes(1);
  });

  it('does not report resumed recording when the microphone has ended', async () => {
    const h = harness();
    const session = await h.start();
    session.pause();
    h.track.readyState = 'ended';
    session.resume();
    expect(h.options.onRecordingState.mock.calls.at(-1)).toEqual(['stopped']);
    expect(h.track.enabled).toBe(false);
  });

  it('times out startup, removes listeners, and can start fresh', async () => {
    jest.useFakeTimers();
    try {
      const h = harness();
      h.peer.iceGatheringState = 'gathering';
      const pending = h.start();
      const rejection = expect(pending).rejects.toThrow('timed out');
      await tick();
      jest.advanceTimersByTime(30_000);
      await rejection;
      expect(h.track.stop).toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
      const fresh = harness();
      const session = await fresh.start();
      await session.stop();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('interview startup recovery', () => {
  it.each(['NotAllowedError', 'NotFoundError', 'NotReadableError'])('explains microphone %s failures', async (name) => {
    const h = harness();
    h.options.mediaDevices.getUserMedia.mockRejectedValue(new DOMException('Device failure', name));
    await expect(h.start()).rejects.toThrow(/microphone|Microphone/);
    expect(h.options.createPeerConnection).not.toHaveBeenCalled();
  });

  it('requires a Worker that declares its actual Interview protocol', async () => {
    const h = harness();
    h.options.fetchImpl.mockResolvedValue({
      ok: true,
      headers: new Headers(),
      text: async () => 'v=0\r\n',
    } as Response);
    await expect(h.start()).rejects.toThrow('redeploy');
    expect(h.track.stop).toHaveBeenCalled();
  });

  it.each(['channel', 'session'])('cancels while waiting for %s readiness and rejects late events', async (stage) => {
    const h = harness();
    if (stage === 'channel') h.channel.readyState = 'connecting';
    else h.peer.setRemoteDescription.mockImplementation(async () => true);
    const pending = h.start();
    await tick();
    h.controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    h.channel.readyState = 'open';
    h.channel.dispatchEvent(new Event('open'));
    h.channel.emit({ type: 'session.started' });
    expect(h.options.onRecordingState).not.toHaveBeenCalledWith('recording');
    expect(h.channel.send).not.toHaveBeenCalled();
    expect(h.track.stop).toHaveBeenCalledTimes(1);
  });
});

it('retains interviewer context and timestamp order for a short numeric reply, rejecting late text', async () => {
  const h = harness();
  const session = await startSessionRealtimeInterview(h.options);
  h.channel.emit({
    type: 'session.input_transcript.delta',
    event_id: 'answer',
    delta: 'Four.',
    start_ms: 5000,
    end_ms: 5500,
  });
  h.channel.emit({
    type: 'session.output_transcript.delta',
    event_id: 'question',
    delta: 'How much do you trust AI companies to self-regulate?',
    start_ms: 1000,
    end_ms: 3000,
  });
  h.channel.emit({
    type: 'session.output_transcript.delta',
    event_id: 'scale',
    delta: ' From one to ten.',
    start_ms: 3000,
    end_ms: 4000,
  });
  const result = await session.stop();
  expect(result.transcript).toBe(
    'Interviewer: How much do you trust AI companies to self-regulate? From one to ten.\nResponder: Four.',
  );
  expect(result.turns[0]).toMatchObject({ role: 'responder', startMs: 5000, endMs: 5500 });
  h.channel.emit({ type: 'session.output_transcript.delta', event_id: 'late', delta: 'Ignore this', start_ms: 6000 });
  expect(session.getTranscript()).toBe(result.transcript);
});

describe('Realtime conversation ordering', () => {
  const slots = [
    { type: 'conversation.item.created', item: { id: 'q1' }, previous_item_id: null },
    { type: 'input_audio_buffer.committed', item_id: 'a1', previous_item_id: 'q1' },
    { type: 'conversation.item.added', item: { id: 'q2' }, previous_item_id: 'a1' },
    { type: 'input_audio_buffer.committed', item_id: 'a2', previous_item_id: 'q2' },
  ];
  const completions = [
    { type: 'response.output_audio_transcript.done', item_id: 'q1', transcript: 'First question?' },
    { type: 'conversation.item.input_audio_transcription.completed', item_id: 'a1', transcript: 'First answer.' },
    { type: 'response.audio_transcript.done', item_id: 'q2', transcript: 'Second question?' },
    { type: 'conversation.item.input_audio_transcription.completed', item_id: 'a2', transcript: 'Second answer.' },
  ];
  const expected =
    'Interviewer: First question?\nResponder: First answer.\nInterviewer: Second question?\nResponder: Second answer.';

  it('fills conversation slots when the first answer completes after later turns', async () => {
    const h = harness('realtime');
    const session = await h.start();
    slots.forEach(h.channel.emit);
    [0, 2, 3, 1].forEach((index) => h.channel.emit(completions[index]));
    expect(session.getTranscript()).toBe(expected);
    expect(h.options.onTranscript.mock.calls.at(-1)?.[0]).toBe(expected);
    const captured = await session.stop();
    expect(captured.transcript).toBe(expected);
    expect(captured.turns.map((turn) => turn.text)).toEqual(completions.map((event) => event.transcript));
    expect(h.options.onTranscript).toHaveBeenLastCalledWith(expected, captured.turns);
  });

  it('moves unplaced completions from arrival order as their conversation slots arrive', async () => {
    const h = harness('realtime');
    const session = await h.start();
    [2, 3, 0, 1].forEach((index) => h.channel.emit(completions[index]));
    expect(session.getTranscript()).toBe(
      'Interviewer: Second question?\nResponder: Second answer.\nInterviewer: First question?\nResponder: First answer.',
    );
    h.channel.emit(slots[0]);
    expect(session.getTranscript().startsWith('Interviewer: First question?')).toBe(true);
    [3, 2, 1].forEach((index) => h.channel.emit(slots[index]));
    expect(h.options.onTranscript.mock.calls.at(-1)?.[0]).toBe(expected);
    expect((await session.stop()).transcript).toBe(expected);
  });

  it('updates replayed completions and ordering slots without adding turns', async () => {
    const h = harness('realtime');
    const session = await h.start();
    slots.forEach(h.channel.emit);
    completions.forEach(h.channel.emit);
    slots.forEach(h.channel.emit);
    completions.forEach(h.channel.emit);
    h.channel.emit({ ...completions[1], transcript: 'Corrected first answer.' });
    h.channel.emit({
      ...completions[2],
      type: 'response.output_audio_transcript.done',
      transcript: 'Corrected second question?',
    });
    const captured = await session.stop();
    expect(captured.turns).toHaveLength(4);
    expect(captured.turns.map((turn) => turn.text)).toEqual([
      'First question?',
      'Corrected first answer.',
      'Corrected second question?',
      'Second answer.',
    ]);
  });
});

describe('another way to connect', () => {
  it('trades the offer through the given connector instead of a session Worker', async () => {
    const h = harness('realtime');
    const connect = jest.fn(async (_offer: { sdp: string; instructions: string; signal: AbortSignal }) => ({
      sdp: 'v=0\r\no=direct\r\n',
      protocol: 'realtime' as const,
    }));
    const session = await startSessionRealtimeInterview({ ...h.options, workerUrl: '', sessionSlug: '', connect });
    expect(h.options.fetchImpl).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledWith({
      sdp: 'v=0\r\no=offer\r\n',
      instructions: 'Ask one question.',
      signal: expect.any(AbortSignal),
    });
    expect(h.peer.setRemoteDescription.mock.calls).toEqual([[{ type: 'answer', sdp: 'v=0\r\no=direct\r\n' }]]);
    // The connector's protocol decides the opening, as the Worker's header does.
    expect(JSON.parse(h.channel.send.mock.calls.at(-1)![0]).type).toBe('response.create');
    await session.stop();
  });

  it('opens with the caller’s own words where it gives them, on either protocol', async () => {
    const opening = 'Ask what the session is for.';
    const realtime = harness('realtime');
    const connect = jest.fn(async () => ({ sdp: 'v=0\r\no=direct\r\n', protocol: 'realtime' as const }));
    const first = await startSessionRealtimeInterview({
      ...realtime.options,
      workerUrl: '',
      connect,
      openingInstruction: opening,
    });
    expect(JSON.parse(realtime.channel.send.mock.calls.at(-1)![0])).toEqual({
      type: 'response.create',
      response: { output_modalities: ['audio'], instructions: opening },
    });
    await first.stop();
    const live = harness();
    const second = await startSessionRealtimeInterview({ ...live.options, openingInstruction: opening });
    expect(JSON.parse(live.channel.send.mock.calls[0][0])).toEqual({
      type: 'session.instructions.append',
      event_id: 'needed-opening',
      delegation_id: null,
      content: opening,
    });
    await second.stop();
  });

  it('still needs a Worker address when nothing else connects', async () => {
    const h = harness();
    await expect(startSessionRealtimeInterview({ ...h.options, workerUrl: '' })).rejects.toThrow(/Worker URL/);
  });

  it('lets a listener answer events on the channel and take over the ones it handles', async () => {
    const h = harness();
    const onEvent = jest.fn((event: Record<string, unknown>, send: (message: unknown) => boolean) => {
      if (event.type !== 'error') return false;
      send({ type: 'noted', code: (event.error as { code?: string }).code });
      return true;
    });
    const session = await startSessionRealtimeInterview({ ...h.options, onEvent });
    h.channel.send.mockClear();
    h.channel.emit({ type: 'error', error: { code: 'benign' } });
    expect(JSON.parse(h.channel.send.mock.calls[0][0])).toEqual({ type: 'noted', code: 'benign' });
    expect(h.options.onError).not.toHaveBeenCalled();
    // An event it leaves alone keeps its usual handling.
    h.channel.emit({ type: 'session.output_transcript.delta', event_id: 'e1', delta: 'Hello.', start_ms: 1 });
    expect(session.getTranscript()).toBe('Interviewer: Hello.');
    h.channel.emit({ type: 'session.closed' });
    expect(h.options.onError).toHaveBeenCalled();
    await session.stop();
  });
});
