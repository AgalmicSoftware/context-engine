/** @file openAiVoiceKey.ts: checks an OpenAI key typed into /new, from this browser, before a voice call. */
import { tr } from '../i18n/translate';

export const OPENAI_API_URL = 'https://api.openai.com/v1';
/** The voice models a setup call may use, in the order it prefers them: Live, then Realtime. */
export const SETUP_VOICE_MODELS = ['gpt-live-1.1', 'gpt-realtime-2.1'] as const;
export type SetupVoiceModel = (typeof SETUP_VOICE_MODELS)[number];

export type VoiceKeyCheck = { ok: true; model: SetupVoiceModel } | { ok: false; message: string };

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

// OpenAI's message for a rejected key quotes part of it; that part never reaches the page.
export const withoutKeyText = (message: string) => message.replace(/\b(?:sk|ek|rk)-[\w*.-]*[\w*]/g, '…');

/** OpenAI's own error message, without any part of a key, or its status where it gives none. */
export const readOpenAiError = async (response: Response): Promise<string> => {
  const data = asRecord(await response.json().catch(() => ({})));
  const message = withoutKeyText(String(asRecord(data.error).message ?? '').trim());
  return message || tr('HTTP {status}', { status: response.status });
};

/**
 * One call that runs no model: the key's list of models, which also tells which voice model it may use.
 * The key goes only to OpenAI.
 */
export const checkOpenAiVoiceKey = async (
  apiKey: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<VoiceKeyCheck> => {
  let response: Response;
  try {
    response = await fetchImpl(`${OPENAI_API_URL}/models`, { headers: { authorization: `Bearer ${apiKey.trim()}` } });
  } catch {
    return { ok: false, message: tr('Couldn’t reach OpenAI. Check your connection and try again.') };
  }
  if (!response.ok) {
    const message = await readOpenAiError(response);
    return {
      ok: false,
      message:
        response.status === 401
          ? tr('OpenAI didn’t accept the key: {message}', { message })
          : tr('OpenAI couldn’t check the key: {message}', { message }),
    };
  }
  const data = asRecord(await response.json().catch(() => ({})));
  const listed = new Set((Array.isArray(data.data) ? data.data : []).map((model) => asRecord(model).id));
  const model = SETUP_VOICE_MODELS.find((id) => listed.has(id));
  return model
    ? { ok: true, model }
    : {
        ok: false,
        message: tr('This key can’t use {models}, the voice models a call needs.', {
          models: SETUP_VOICE_MODELS.join(', '),
        }),
      };
};
