/** @file openAiDirectVoice.ts: a voice call from this browser straight to OpenAI, on a key typed into the page. */
import { DEFAULT_TRANSCRIPTION_MODEL } from '@ce-shared/aiDefaults.mjs';
import { isLiveInterviewModel } from '@ce-shared/realtimeInterviewConfig.mjs';
import { tr } from '../i18n/translate';
import { OPENAI_API_URL, readOpenAiError } from './openAiVoiceKey';
import type { RealtimeInterviewConnect } from './realtimeInterviewClient';

/** A function the voice may call; the page runs it and answers with text. */
export type DirectVoiceTool = { name: string; description: string; parameters: Record<string, unknown> };

type ConnectOptions = {
  apiKey: string;
  model: string;
  tools: DirectVoiceTool[];
  /** Live only: the Responses model that makes the tool calls the voice hands it, with its own brief. */
  delegate: { model: string; instructions: string; reasoning?: { effort: string } };
  fetchImpl?: typeof fetch;
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
const isAnswer = (sdp: unknown): sdp is string => typeof sdp === 'string' && /^v=0(?:\r?\n|$)/.test(sdp);
const functions = (tools: DirectVoiceTool[]) => tools.map((tool) => ({ type: 'function', ...tool }));
// The Responses API reads a function as strict unless told otherwise, and a strict one must require every field
// and close every object. These tools have optional fields, so they say they are not strict.
const looseFunctions = (tools: DirectVoiceTool[]) => functions(tools).map((tool) => ({ ...tool, strict: false }));
const refused = async (response: Response) =>
  new Error(tr('OpenAI couldn’t start the call: {message}', { message: await readOpenAiError(response) }));
const noAnswer = () => new Error(tr('OpenAI returned an invalid connection answer. Try again.'));

/**
 * Trades the offer with OpenAI itself, as the session Worker's relay does with the session's key. Live has no
 * short-lived secret, so the key opens the call; Realtime makes a ten-minute secret with the key, and only the
 * secret opens the call. Either way nothing goes to any other host.
 */
export const connectToOpenAi =
  ({ apiKey, model, tools, delegate, fetchImpl = globalThis.fetch }: ConnectOptions): RealtimeInterviewConnect =>
  async ({ sdp, instructions, signal }) => {
    const headers = { authorization: `Bearer ${apiKey.trim()}`, 'content-type': 'application/json' };
    if (isLiveInterviewModel(model)) {
      // A Live voice has no tools of its own: it hands work to a Responses model, billed by token besides its minutes.
      const responses = {
        model: delegate.model,
        instructions: delegate.instructions,
        tools: looseFunctions(tools),
        tool_choice: 'auto',
        parallel_tool_calls: false,
        ...(delegate.reasoning ? { reasoning: delegate.reasoning } : {}),
      };
      const response = await fetchImpl(`${OPENAI_API_URL}/live/sessions`, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          session: { model, instructions, store: false, delegation: { type: 'responses', responses } },
          transport: { type: 'webrtc', sdp },
        }),
      });
      if (!response.ok) throw await refused(response);
      const answer = asRecord(asRecord(await response.json().catch(() => ({}))).transport).sdp;
      if (!isAnswer(answer)) throw noAnswer();
      return { sdp: answer, protocol: 'live' };
    }
    const session = {
      type: 'realtime',
      model,
      instructions,
      output_modalities: ['audio'],
      max_output_tokens: 2048,
      tools: functions(tools),
      tool_choice: 'auto',
      audio: {
        input: {
          transcription: { model: DEFAULT_TRANSCRIPTION_MODEL },
          turn_detection: { type: 'server_vad', create_response: true, interrupt_response: true },
        },
      },
    };
    const secret = await fetchImpl(`${OPENAI_API_URL}/realtime/client_secrets`, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({ expires_after: { anchor: 'created_at', seconds: 600 }, session }),
    });
    if (!secret.ok) throw await refused(secret);
    const value = asRecord(await secret.json().catch(() => ({}))).value;
    if (typeof value !== 'string' || !value) throw noAnswer();
    const call = await fetchImpl(`${OPENAI_API_URL}/realtime/calls`, {
      method: 'POST',
      headers: { authorization: `Bearer ${value}`, 'content-type': 'application/sdp' },
      signal,
      body: sdp,
    });
    if (!call.ok) throw await refused(call);
    const answer = await call.text();
    if (!isAnswer(answer)) throw noAnswer();
    return { sdp: answer, protocol: 'realtime' };
  };

type ToolCall = { callId: string; name: string; args: string };
const readCall = (value: unknown): ToolCall | null => {
  const item = asRecord(value);
  return item.type === 'function_call' && typeof item.call_id === 'string' && typeof item.name === 'string'
    ? { callId: item.call_id, name: item.name, args: typeof item.arguments === 'string' ? item.arguments : '{}' }
    : null;
};
// How a model's turn ends: Realtime's own event, and those of the Responses stream Live passes on.
const TURN_ENDS = new Set(['response.done', 'response.completed', 'response.incomplete', 'response.failed']);
// Live passes on its delegate's events; should a turn's end not come through, its calls are answered after this.
const LIVE_REPLY_WAIT_MS = 2000;

/**
 * The data-channel listener that runs the voice's tool calls and answers them: once the model's turn has ended,
 * each call's result, then one request to go on. Live wraps its delegate's Responses events in response.event;
 * Realtime lists a turn's calls when the turn is done. A turn that failed is told to `onFailed` with the reason
 * OpenAI gave, since the voice itself may carry on as though the work was done.
 */
export const answerToolCalls = (
  live: boolean,
  run: (name: string, args: string) => string | Promise<string>,
  onFailed: (reason: string) => void = () => {},
) => {
  const failed = (response: unknown) => {
    const record = asRecord(response);
    const error = asRecord(record.error ?? asRecord(record.status_details).error);
    onFailed(typeof error.message === 'string' ? error.message : '');
  };
  const seen = new Set<string>();
  let waiting: ToolCall[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reply = async (send: (message: unknown) => boolean) => {
    clearTimeout(timer);
    const calls = waiting;
    waiting = [];
    if (!calls.length) return;
    for (const call of calls) {
      const result = run(call.name, call.args);
      const item = {
        type: 'function_call_output',
        call_id: call.callId,
        output: typeof result === 'string' ? result : await result,
      };
      send({ type: live ? 'response.item.create' : 'conversation.item.create', item });
    }
    send({ type: 'response.create' });
  };
  const add = (item: unknown) => {
    const call = readCall(item);
    if (!call || seen.has(call.callId)) return;
    seen.add(call.callId);
    waiting.push(call);
  };
  return (event: Record<string, unknown>, send: (message: unknown) => boolean): boolean => {
    // A request to go on that crossed the person speaking again is no failure: their turn gets its own answer.
    if (event.type === 'error' && asRecord(event.error).code === 'conversation_already_has_active_response') {
      return true;
    }
    if (!live) {
      if (event.type === 'response.done') {
        if (asRecord(event.response).status === 'failed') failed(event.response);
        const output = asRecord(event.response).output;
        (Array.isArray(output) ? output : []).forEach(add);
        reply(send);
      }
      return false;
    }
    // The delegate takes every hand-off; only one meant for this page would be answered as the interview does.
    if (event.type === 'session.delegation.created') return asRecord(event.delegation).target !== 'client';
    if (event.type !== 'response.event') return false;
    const inner = asRecord(event.event);
    if (inner.type === 'response.output_item.done' && readCall(inner.item)) {
      add(inner.item);
      clearTimeout(timer);
      timer = setTimeout(() => reply(send), LIVE_REPLY_WAIT_MS);
    } else if (TURN_ENDS.has(String(inner.type))) {
      if (inner.type === 'response.failed') failed(inner.response);
      reply(send);
    }
    return true;
  };
};
