import { answerToolCalls, connectToOpenAi, type DirectVoiceTool } from './openAiDirectVoice';

const KEY = 'sk-test-voice';
const OFFER = 'v=0\r\no=offer\r\n';
const ANSWER = 'v=0\r\no=answer\r\n';
const TOOLS: DirectVoiceTool[] = [
  { name: 'read_draft', description: 'Reads the draft.', parameters: { type: 'object', properties: {} } },
];
const DELEGATE = { model: 'gpt-6.1-terra', instructions: 'Edit the draft.', reasoning: { effort: 'low' } };
const reply = (status: number, body: unknown) =>
  ({
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }) as unknown as Response;
const sentBody = (fetchImpl: { mock: { calls: unknown[][] } }, call = 0) =>
  JSON.parse(String((fetchImpl.mock.calls[call][1] as RequestInit).body));

describe('connecting a voice call straight to OpenAI', () => {
  it('opens a Live call with the key, the brief and the delegate that holds the tools', async () => {
    const fetchImpl = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      reply(201, { session: { id: 'live_1' }, transport: { sdp: ANSWER } }),
    );
    const connect = connectToOpenAi({
      apiKey: KEY,
      model: 'gpt-live-1.1',
      tools: TOOLS,
      delegate: DELEGATE,
      fetchImpl,
    });
    const signal = new AbortController().signal;
    await expect(connect({ sdp: OFFER, instructions: 'Ask what it is for.', signal })).resolves.toEqual({
      sdp: ANSWER,
      protocol: 'live',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/live/sessions');
    expect(init).toMatchObject({ method: 'POST', signal, headers: { authorization: `Bearer ${KEY}` } });
    expect(sentBody(fetchImpl)).toEqual({
      session: {
        model: 'gpt-live-1.1',
        instructions: 'Ask what it is for.',
        store: false,
        delegation: {
          type: 'responses',
          responses: {
            model: 'gpt-6.1-terra',
            instructions: 'Edit the draft.',
            // Not strict: the Responses API would otherwise refuse tools with optional fields.
            tools: [{ type: 'function', ...TOOLS[0], strict: false }],
            tool_choice: 'auto',
            parallel_tool_calls: false,
            reasoning: { effort: 'low' },
          },
        },
      },
      transport: { type: 'webrtc', sdp: OFFER },
    });
  });

  it('opens a Realtime call with a ten-minute secret, so the key itself never reaches the call', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(reply(200, { value: 'ek_short_lived', expires_at: 1 }))
      .mockResolvedValueOnce(reply(201, ANSWER));
    const connect = connectToOpenAi({
      apiKey: KEY,
      model: 'gpt-realtime-2.1',
      tools: TOOLS,
      delegate: DELEGATE,
      fetchImpl,
    });
    await expect(
      connect({ sdp: OFFER, instructions: 'Brief.', signal: new AbortController().signal }),
    ).resolves.toEqual({ sdp: ANSWER, protocol: 'realtime' });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'https://api.openai.com/v1/realtime/client_secrets',
      'https://api.openai.com/v1/realtime/calls',
    ]);
    expect(sentBody(fetchImpl)).toMatchObject({
      expires_after: { anchor: 'created_at', seconds: 600 },
      session: {
        type: 'realtime',
        model: 'gpt-realtime-2.1',
        instructions: 'Brief.',
        tools: [{ type: 'function', name: 'read_draft' }],
        audio: { input: { transcription: { model: 'gpt-transcribe' } } },
      },
    });
    const [, call] = fetchImpl.mock.calls[1];
    expect(call.headers).toEqual({ authorization: 'Bearer ek_short_lived', 'content-type': 'application/sdp' });
    expect(call.body).toBe(OFFER);
    expect(JSON.stringify(call)).not.toContain(KEY);
  });

  it('shows OpenAI’s refusal and rejects an answer that is not SDP', async () => {
    const refused = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      reply(403, { error: { message: 'Model gpt-live-1.1 is not available.' } }),
    );
    const live = connectToOpenAi({
      apiKey: KEY,
      model: 'gpt-live-1.1',
      tools: [],
      delegate: DELEGATE,
      fetchImpl: refused,
    });
    const offer = { sdp: OFFER, instructions: 'Brief.', signal: new AbortController().signal };
    await expect(live(offer)).rejects.toThrow('OpenAI couldn’t start the call: Model gpt-live-1.1 is not available.');
    const garbled = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      reply(201, { transport: { sdp: 'nope' } }),
    );
    const broken = connectToOpenAi({
      apiKey: KEY,
      model: 'gpt-live-1.1',
      tools: [],
      delegate: DELEGATE,
      fetchImpl: garbled,
    });
    await expect(broken(offer)).rejects.toThrow(/invalid connection answer/);
    const noSecret = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => reply(200, {}));
    const realtime = connectToOpenAi({
      apiKey: KEY,
      model: 'gpt-realtime-2.1',
      tools: [],
      delegate: DELEGATE,
      fetchImpl: noSecret,
    });
    await expect(realtime(offer)).rejects.toThrow(/invalid connection answer/);
    expect(noSecret).toHaveBeenCalledTimes(1);
  });
});

describe('answering the voice’s tool calls', () => {
  const call = (id: string, name = 'read_draft', args = '{}') => ({
    type: 'function_call',
    call_id: id,
    name,
    arguments: args,
  });

  it('answers a Realtime turn’s calls once it is done, then asks it to go on', () => {
    const run = jest.fn((name: string, args: string) => `${name}:${args}`);
    const send = jest.fn((_message: unknown) => true);
    const onEvent = answerToolCalls(false, run);
    expect(onEvent({ type: 'response.function_call_arguments.done', call_id: 'c1' }, send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    const done = {
      type: 'response.done',
      response: { output: [{ type: 'message' }, call('c1'), call('c2', 'x', '{"a":1}')] },
    };
    expect(onEvent(done, send)).toBe(false);
    expect(send.mock.calls.map(([message]) => message)).toEqual([
      {
        type: 'conversation.item.create',
        item: { type: 'function_call_output', call_id: 'c1', output: 'read_draft:{}' },
      },
      { type: 'conversation.item.create', item: { type: 'function_call_output', call_id: 'c2', output: 'x:{"a":1}' } },
      { type: 'response.create' },
    ]);
    // A repeated turn end runs nothing twice; a turn without calls asks nothing.
    onEvent(done, send);
    onEvent({ type: 'response.done', response: { output: [] } }, send);
    expect(run).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('answers Live’s delegate once its turn ends, and leaves the hand-off to it', () => {
    const run = jest.fn((_name: string, _args: string) => '{"ok":true}');
    const send = jest.fn((_message: unknown) => true);
    const onEvent = answerToolCalls(true, run);
    expect(onEvent({ type: 'session.delegation.created', delegation: { id: 'd1', target: 'responses' } }, send)).toBe(
      true,
    );
    // One meant for the page itself keeps the interview's own answer.
    expect(onEvent({ type: 'session.delegation.created', delegation: { id: 'd2', target: 'client' } }, send)).toBe(
      false,
    );
    const envelope = (event: unknown) => ({ type: 'response.event', delegation_id: 'd1', event });
    expect(onEvent(envelope({ type: 'response.output_item.done', item: call('c1') }), send)).toBe(true);
    expect(send).not.toHaveBeenCalled();
    onEvent(envelope({ type: 'response.completed' }), send);
    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { type: 'response.item.create', item: { type: 'function_call_output', call_id: 'c1', output: '{"ok":true}' } },
      { type: 'response.create' },
    ]);
    expect(onEvent({ type: 'session.output_transcript.delta', delta: 'Done.' }, send)).toBe(false);
  });

  it('tells the page when a turn that makes the changes failed, on Live and on Realtime', () => {
    const send = jest.fn((_message: unknown) => true);
    const onFailed = jest.fn();
    const live = answerToolCalls(true, () => '', onFailed);
    const envelope = (event: unknown) => ({ type: 'response.event', delegation_id: 'd1', event });
    live(envelope({ type: 'response.completed' }), send);
    expect(onFailed).not.toHaveBeenCalled();
    live(envelope({ type: 'response.failed', response: { error: { message: 'Model overloaded.' } } }), send);
    expect(onFailed).toHaveBeenLastCalledWith('Model overloaded.');
    const realtime = answerToolCalls(false, () => '', onFailed);
    realtime({ type: 'response.done', response: { status: 'completed', output: [] } }, send);
    expect(onFailed).toHaveBeenCalledTimes(1);
    realtime(
      { type: 'response.done', response: { status: 'failed', status_details: { error: { message: 'Quota.' } } } },
      send,
    );
    expect(onFailed).toHaveBeenLastCalledWith('Quota.');
    // With no reason given, the page is still told.
    live(envelope({ type: 'response.failed' }), send);
    expect(onFailed).toHaveBeenLastCalledWith('');
  });

  it('answers Live’s call after a short wait when the turn’s end does not come through', () => {
    jest.useFakeTimers();
    try {
      const send = jest.fn((_message: unknown) => true);
      const onEvent = answerToolCalls(true, () => 'ok');
      onEvent({ type: 'response.event', event: { type: 'response.output_item.done', item: call('c1') } }, send);
      jest.advanceTimersByTime(1999);
      expect(send).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(send).toHaveBeenCalledTimes(2);
      // A late end then asks for nothing more.
      onEvent({ type: 'response.event', event: { type: 'response.completed' } }, send);
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('treats a request that crossed the person speaking as no failure, and leaves other errors alone', () => {
    const onEvent = answerToolCalls(false, () => '');
    const send = jest.fn((_message: unknown) => true);
    expect(onEvent({ type: 'error', error: { code: 'conversation_already_has_active_response' } }, send)).toBe(true);
    expect(onEvent({ type: 'error', error: { code: 'server_error' } }, send)).toBe(false);
  });
});
