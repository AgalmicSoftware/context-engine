import { checkOpenAiVoiceKey, withoutKeyText } from './openAiVoiceKey';

const KEY = 'sk-test-voice';
const answer = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

describe('checking an OpenAI key for a voice call', () => {
  it('lists the key’s models once, at OpenAI only, and picks Live where the key has it', async () => {
    const fetchImpl = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      answer(200, { data: [{ id: 'gpt-realtime-2.1' }, { id: 'gpt-live-1.1' }, { id: 'gpt-6.1-sol' }] }),
    );
    await expect(checkOpenAiVoiceKey(` ${KEY} `, fetchImpl)).resolves.toEqual({ ok: true, model: 'gpt-live-1.1' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith('https://api.openai.com/v1/models', {
      headers: { authorization: `Bearer ${KEY}` },
    });
  });

  it('falls back to Realtime, and says so when the key has neither voice model', async () => {
    const realtime = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      answer(200, { data: [{ id: 'gpt-realtime-2.1' }] }),
    );
    await expect(checkOpenAiVoiceKey(KEY, realtime)).resolves.toEqual({ ok: true, model: 'gpt-realtime-2.1' });
    const neither = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      answer(200, { data: [{ id: 'gpt-6.1-sol' }] }),
    );
    const result = await checkOpenAiVoiceKey(KEY, neither);
    expect(result).toEqual({ ok: false, message: expect.stringContaining('gpt-live-1.1, gpt-realtime-2.1') });
  });

  it('shows OpenAI’s own error for a bad key, without the part of the key it quotes', async () => {
    const fetchImpl = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      answer(401, {
        error: {
          message: 'Incorrect API key provided: sk-test-***cdef. You can find your API key in your settings.',
          code: 'invalid_api_key',
        },
      }),
    );
    const result = await checkOpenAiVoiceKey(KEY, fetchImpl);
    expect(result).toEqual({
      ok: false,
      message:
        'OpenAI didn’t accept the key: Incorrect API key provided: …. You can find your API key in your settings.',
    });
    expect(JSON.stringify(result)).not.toMatch(/sk-/);
  });

  it('names other failures as OpenAI gives them, and a network failure plainly', async () => {
    const limited = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      answer(429, { error: { message: 'You exceeded your current quota.' } }),
    );
    await expect(checkOpenAiVoiceKey(KEY, limited)).resolves.toEqual({
      ok: false,
      message: 'OpenAI couldn’t check the key: You exceeded your current quota.',
    });
    const blank = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => answer(500, 'not json'));
    await expect(checkOpenAiVoiceKey(KEY, blank)).resolves.toEqual({
      ok: false,
      message: 'OpenAI couldn’t check the key: HTTP 500',
    });
    const offline = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
      throw new TypeError('Failed to fetch');
    });
    await expect(checkOpenAiVoiceKey(KEY, offline)).resolves.toEqual({
      ok: false,
      message: 'Couldn’t reach OpenAI. Check your connection and try again.',
    });
  });

  it('cuts every key-shaped part out of a message', () => {
    expect(withoutKeyText('Bad keys sk-proj-ab12***yz9, ek_x and ek-abc*** here.')).toBe(
      'Bad keys …, ek_x and … here.',
    );
  });
});
