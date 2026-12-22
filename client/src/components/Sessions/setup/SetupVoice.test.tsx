import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { SESSION_TEMPLATE_FORMAT, validateSessionTemplate } from '@ce-shared/sessionTemplate.mjs';
import type { SetupVoiceModel } from '../../../utilities/audio/openAiVoiceKey';
import {
  startSessionRealtimeInterview,
  type RealtimeInterviewSession,
} from '../../../utilities/audio/realtimeInterviewClient';
import { defaultSessionSetupProfile } from './sessionSetupProfile';
import { applySessionTemplateToDraft } from '../sessionWizardDraftState';
import SetupVoice from './SetupVoice';
import { SetupJustChanged, SetupSection } from './SetupPrimitives';

jest.mock('../../../utilities/audio/realtimeInterviewClient', () => ({
  ...(jest.requireActual('../../../utilities/audio/realtimeInterviewClient') as object),
  startSessionRealtimeInterview: jest.fn(),
}));

type StartOptions = Parameters<typeof startSessionRealtimeInterview>[0];
const start = startSessionRealtimeInterview as jest.MockedFunction<typeof startSessionRealtimeInterview>;
const draftOf = (fields: Record<string, unknown>) => {
  const result = validateSessionTemplate({ format: SESSION_TEMPLATE_FORMAT, ...fields });
  if (!result.ok) throw new Error('invalid');
  return result.template;
};
const DRAFT = draftOf({ sessionName: 'Library hours' });

const setup = ({ model = 'gpt-realtime-2.1', draft = DRAFT }: { model?: SetupVoiceModel; draft?: unknown } = {}) => {
  let options!: StartOptions;
  const session = {
    mediaStream: { id: 'call-microphone' },
    stop: jest.fn(async () => ({ transcript: '', turns: [] })),
  } as unknown as RealtimeInterviewSession & {
    stop: jest.Mock;
  };
  let resolve!: (value: RealtimeInterviewSession) => void;
  let reject!: (reason: unknown) => void;
  start.mockImplementation((given) => {
    options = given;
    return new Promise((ok, fail) => {
      resolve = ok;
      reject = fail;
    }) as ReturnType<typeof startSessionRealtimeInterview>;
  });
  const props = { apiKey: 'sk-test-voice', model, onApply: jest.fn(), onChanged: jest.fn(), onClose: jest.fn() };
  const view = render(<SetupVoice {...props} draft={draft} />);
  return {
    props,
    session,
    view,
    options: () => options,
    connected: async () => act(async () => resolve(session)),
    failed: async (reason: unknown) => act(async () => reject(reason)),
  };
};

describe('Talk it through on the page', () => {
  beforeEach(() => {
    start.mockReset();
  });

  it('keeps private changes pending until a real reply and drops a stale proposal after a keyboard edit', async () => {
    const h = setup();
    const form = { groups: [], onGroups: jest.fn(), onOptions: jest.fn(), directoryAvailable: true };
    const renderDraft = (name: string) =>
      h.view.rerender(
        <SetupVoice
          {...h.props}
          draft={{ ...DRAFT, sessionModeProfile: defaultSessionSetupProfile(), sessionName: name }}
          form={form}
        />,
      );
    renderDraft('Library hours');
    await h.connected();
    const emit = (event: Record<string, unknown>) =>
      act(() => {
        h.options().onEvent?.(event, () => true);
      });
    let serial = 0;
    const call = (name: string, args: object = {}) =>
      emit({
        type: 'response.done',
        response: {
          output: [{ type: 'function_call', call_id: String(++serial), name, arguments: JSON.stringify(args) }],
        },
      });
    const reply = (id: string, text: string) => {
      emit({ type: 'input_audio_buffer.committed', item_id: id });
      emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, transcript: text });
    };
    reply('old', 'Confirm changes.');
    call('set_options', { publicLink: false });
    expect(screen.getByTestId('ce-setup-voice-review')).toHaveTextContent(/Public link.*Off/);
    expect(form.onOptions).not.toHaveBeenCalled();
    call('confirm_changes');
    expect(form.onOptions).not.toHaveBeenCalled();
    call('set_options', { publicLink: false });
    reply('no', 'Do not confirm changes.');
    call('confirm_changes');
    expect(form.onOptions).not.toHaveBeenCalled();
    call('set_options', { publicLink: false });
    reply('first', 'Confirm changes.');
    renderDraft('A different draft');
    call('confirm_changes');
    expect(form.onOptions).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ce-setup-voice-review')).toBeNull();
    call('set_options', { publicLink: false });
    reply('second', 'Confirm changes.');
    call('confirm_changes');
    call('confirm_changes');
    expect(form.onOptions).toHaveBeenCalledTimes(1);
    expect(form.onOptions).toHaveBeenCalledWith(
      expect.objectContaining({ sessionName: 'A different draft', sessionDirectory: 'off' }),
    );
  });

  it('shows the value or clearing of every field in a combined request for review', async () => {
    const h = setup();
    const form = { groups: [], onGroups: jest.fn(), onOptions: jest.fn(), directoryAvailable: true };
    h.view.rerender(
      <SetupVoice
        {...h.props}
        draft={{
          ...DRAFT,
          sessionModeProfile: defaultSessionSetupProfile(),
          sessionEndsAt: '2099-06-01T15:00:00.000Z',
        }}
        form={form}
      />,
    );
    await h.connected();
    act(() => {
      h.options().onEvent?.(
        {
          type: 'response.done',
          response: {
            output: [
              {
                type: 'function_call',
                call_id: 'a',
                name: 'set_fields',
                arguments: JSON.stringify({ sessionName: 'Afternoons', sessionEndsAt: '' }),
              },
              {
                type: 'function_call',
                call_id: 'b',
                name: 'set_options',
                arguments: JSON.stringify({ publicLink: false, agentInstructions: 'Reply in French.' }),
              },
            ],
          },
        },
        () => true,
      );
    });
    const review = screen.getByTestId('ce-setup-voice-review');
    expect(review).toHaveTextContent(/Name.*Afternoons/);
    expect(review).toHaveTextContent(/End time.*None/);
    expect(review).toHaveTextContent(/Public link.*Off/);
    expect(review).toHaveTextContent(/Instructions for AI agents.*Reply in French/);
    expect(form.onOptions).not.toHaveBeenCalled();
    expect(h.props.onApply).not.toHaveBeenCalled();
  });

  it('shows research sharing for review, allows cancellation and discards pending changes on hang-up', async () => {
    const h = setup();
    await h.connected();
    const propose = (id: string) =>
      act(() => {
        h.options().onEvent?.(
          {
            type: 'response.done',
            response: {
              output: [
                {
                  type: 'function_call',
                  call_id: id,
                  name: 'set_fields',
                  arguments: JSON.stringify({
                    interviewMode: { researchEnabled: true, shareDraftChangesByDefault: true },
                  }),
                },
              ],
            },
          },
          () => true,
        );
      });
    propose('1');
    const review = () => screen.getByTestId('ce-setup-voice-review');
    expect(review()).toHaveTextContent(/research.*On/i);
    fireEvent.click(within(review()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('ce-setup-voice-review')).toBeNull();
    expect(h.props.onApply).not.toHaveBeenCalled();
    propose('2');
    fireEvent.click(within(review()).getByRole('button', { name: 'Apply changes' }));
    expect(h.props.onApply).toHaveBeenCalledTimes(1);
    propose('3');
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    expect(screen.queryByTestId('ce-setup-voice-review')).toBeNull();
    expect(h.props.onApply).toHaveBeenCalledTimes(1);
  });

  it('opens a call on the page’s key, briefed to ask what the session is for', async () => {
    const h = setup();
    expect(start).toHaveBeenCalledTimes(1);
    const options = h.options();
    expect(options.instructions).toMatch(/^You help one person set up a Context Engine session/);
    expect(options.instructions).toContain('"sessionName":"Library hours"');
    // Its own opening, not the interview's, which would tell it to put a survey question.
    expect(options.openingInstruction).toMatch(/set up a Context Engine session.*what the session is for/);
    expect(options.openingInstruction).not.toMatch(/opening question/);
    expect(options.workerUrl).toBeUndefined();
    expect(typeof options.connect).toBe('function');
    expect(screen.getByRole('button', { name: 'Hang up' })).toBeInTheDocument();
    expect(screen.getByTestId('ce-setup-voice-status')).toHaveTextContent('Connecting…');
    await h.connected();
    expect(screen.getByTestId('ce-setup-voice-status')).toHaveTextContent('Listening');
    expect(screen.getByText('Nothing is created until you press Create.')).toBeInTheDocument();
  });

  it('shows a temporary microphone pause without ending or restarting the call', async () => {
    const h = setup();
    await h.connected();
    act(() => h.options().onRecordingState?.('reconnecting'));
    expect(screen.getByTestId('ce-setup-voice-status')).toHaveTextContent('Connecting');
    act(() => h.options().onRecordingState?.('paused'));
    expect(screen.getByTestId('ce-setup-voice-status')).toHaveTextContent('Paused');
    expect(screen.getByRole('button', { name: 'Hang up' })).toBeEnabled();
    act(() => h.options().onRecordingState?.('recording'));
    expect(screen.getByTestId('ce-setup-voice-status')).toHaveTextContent('Listening');
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('keeps Live text collapsed and groups word, punctuation and subword fragments by speaker', async () => {
    const h = setup({ model: 'gpt-live-1.1' });
    await h.connected();
    const parts = (role: 'interviewer' | 'responder', words: string[]) =>
      words.map((text, index) => ({ itemId: role + index, text, fragment: true, role }));
    const question = parts('interviewer', [
      'Sure',
      ',',
      ' I’ll',
      ' help you',
      ' set',
      ' it up',
      '.',
      ' What',
      '’s',
      ' the',
      ' session',
      ' for',
      '?',
    ]);
    act(() => h.options().onTranscript?.('', question));
    expect(screen.queryByRole('list', { name: 'Conversation' })).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Transcript' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    const transcript = screen.getByRole('list', { name: 'Conversation' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', transcript.id);
    expect(within(transcript).getByRole('listitem')).toHaveTextContent(
      'AssistantSure, I’ll help you set it up. What’s the session for?',
    );
    const answer = parts('responder', ['Impro', 'ving', ' local', ' parks', '.']);
    act(() => h.options().onTranscript?.('', [...question, ...answer]));
    const rows = within(transcript).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent('YouImproving local parks.');
    fireEvent.click(toggle);
    expect(screen.queryByRole('list', { name: 'Conversation' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    fireEvent.click(toggle);
    expect(screen.getByRole('list', { name: 'Conversation' })).toHaveTextContent('Improving local parks.');
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.queryByText('Improving local parks.')).not.toBeInTheDocument();
    act(() => h.options().onTranscript?.('', [{ itemId: 'a', role: 'interviewer', text: 'New call.' }]));
    expect(screen.getByRole('button', { name: 'Transcript' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('uses the active call’s microphone for the waveform and releases the analyser on hang up', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'AudioContext');
    const analyser = {};
    const source = { connect: jest.fn(), disconnect: jest.fn() };
    const audio = {
      createAnalyser: jest.fn(() => analyser),
      createMediaStreamSource: jest.fn((_stream: MediaStream) => source),
      close: jest.fn(async () => {}),
    };
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: jest.fn(() => audio) });
    try {
      const h = setup();
      expect(screen.queryByTestId('ce-setup-voice-waveform')).not.toBeInTheDocument();
      await h.connected();
      expect(screen.getByTestId('ce-setup-voice-waveform').querySelector('canvas')).toBeInTheDocument();
      expect(audio.createMediaStreamSource).toHaveBeenCalledWith(h.session.mediaStream);
      expect(source.connect).toHaveBeenCalledWith(analyser);
      fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
      expect(screen.queryByTestId('ce-setup-voice-waveform')).not.toBeInTheDocument();
      expect(source.disconnect).toHaveBeenCalledWith(analyser);
      expect(audio.close).toHaveBeenCalledTimes(1);
    } finally {
      if (previous) Object.defineProperty(window, 'AudioContext', previous);
      else Reflect.deleteProperty(window, 'AudioContext');
    }
  });

  it('applies a tool call that passes the template check, marks its section and answers the model', async () => {
    const h = setup();
    await h.connected();
    const send = jest.fn((_message: unknown) => true);
    const call = {
      type: 'function_call',
      call_id: 'c1',
      name: 'set_fields',
      arguments: JSON.stringify({ sessionInfo: 'When should the library open?' }),
    };
    act(() => {
      h.options().onEvent?.({ type: 'response.done', response: { output: [call] } }, send);
    });
    expect(h.props.onApply).toHaveBeenCalledWith({
      format: SESSION_TEMPLATE_FORMAT,
      sessionInfo: 'When should the library open?',
    });
    expect(h.props.onChanged).toHaveBeenLastCalledWith(['basics']);
    expect(send).toHaveBeenCalledWith({
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: 'c1', output: '{"ok":true,"changed":["sessionInfo"]}' },
    });
    // The page renders the change; the panel lists what changed since the call started.
    h.view.rerender(
      <SetupVoice
        {...h.props}
        draft={draftOf({ sessionName: 'Library hours', sessionInfo: 'When should the library open?' })}
      />,
    );
    expect(screen.getByTestId('ce-setup-voice-changes')).toHaveTextContent('Description When should the library open?');
  });

  it('reads choices without marking a change and takes a voice model change to AI', async () => {
    const h = setup();
    await h.connected();
    const send = jest.fn(() => true);
    const ask = (name: string, args: object) =>
      act(() => {
        const item = { type: 'function_call', call_id: name, name, arguments: JSON.stringify(args) };
        h.options().onEvent?.({ type: 'response.done', response: { output: [item] } }, send);
      });
    ask('read_draft', {});
    expect(h.props.onApply).not.toHaveBeenCalled();
    expect(h.props.onChanged).not.toHaveBeenCalled();
    const interviewMode = { realtimeModel: 'gpt-live-1' };
    ask('set_fields', { interviewMode });
    expect(h.props.onChanged).toHaveBeenLastCalledWith(['ai']);
    h.view.rerender(
      <SetupVoice {...h.props} draft={{ ...DRAFT, interviewMode: { ...DRAFT.interviewMode, ...interviewMode } }} />,
    );
    const changes = screen.getByTestId('ce-setup-voice-changes');
    expect(changes).toHaveTextContent('Interview voice model gpt-live-1');
    expect(changes).not.toHaveTextContent('Participation');
  });

  it('tells the editor which of two identical questions the voice removed', async () => {
    const question = { prompt: 'Same question?', type: 'freeform' };
    const h = setup({ draft: draftOf({ questions: [question, { ...question }] }) });
    await h.connected();
    const call = {
      type: 'function_call',
      call_id: 'remove-first',
      name: 'remove_question',
      arguments: JSON.stringify({ number: 1 }),
    };
    act(() => h.options().onEvent?.({ type: 'response.done', response: { output: [call] } }, jest.fn()));
    expect(h.props.onApply).toHaveBeenCalledWith({ format: SESSION_TEMPLATE_FORMAT, questions: [question] }, 0);
  });

  it('shows named groups, public visibility and a closing time without losing two same-turn questions', async () => {
    const h = setup();
    const onGroups = jest.fn();
    const onOptions = jest.fn();
    const form = { groups: [], onGroups, onOptions };
    let draft: Record<string, unknown> = { ...DRAFT };
    const render = () => h.view.rerender(<SetupVoice {...h.props} draft={draft} form={form} />);
    h.props.onApply.mockImplementation((given) => {
      draft = applySessionTemplateToDraft(given, draft);
      render();
    });
    render();
    await h.connected();
    const send = jest.fn((_message: unknown) => true);
    let id = 0;
    const call = (name: string, args: unknown) => ({
      type: 'function_call',
      call_id: String(++id),
      name,
      arguments: JSON.stringify(args),
    });
    act(() =>
      h.options().onEvent?.(
        {
          type: 'response.done',
          response: {
            output: [
              call('add_question', { prompt: 'Where?', type: 'freeform' }),
              call('add_question', { prompt: 'Which?', type: 'multichoice', options: ['Slide', 'Handlebars'] }),
              call('add_groups', { names: ['Slide', 'Handlebars'], joinMode: 'open' }),
              call('set_end_time', { daysFromNow: 7 }),
              call('set_options', { resultsVisibility: 'public' }),
              call('read_draft', {}),
            ],
          },
        },
        send,
      ),
    );
    expect(onGroups).not.toHaveBeenCalled();
    expect(onOptions).not.toHaveBeenCalled();
    const proposed = screen.getByTestId('ce-setup-voice-review');
    expect(proposed).toHaveTextContent(/Slide.*Handlebars/);
    expect(proposed).toHaveTextContent('Anyone can see all answers');
    fireEvent.click(within(proposed).getByRole('button', { name: 'Apply changes' }));
    expect(onGroups.mock.calls[0][0]).toMatchObject([{ label: 'Slide' }, { label: 'Handlebars' }]);
    const updated = onOptions.mock.calls[0][0];
    expect(updated.questions).toHaveLength(2);
    expect(updated.sessionEndsAt).toBeTruthy();
    expect(updated.sessionModeProfile.results.visibility).toBe('public_full_if_storage_public');
    h.view.rerender(<SetupVoice {...h.props} draft={updated} form={{ ...form, groups: onGroups.mock.calls[0][0] }} />);
    const summary = screen.getByTestId('ce-setup-voice-changes');
    expect(summary).toHaveTextContent('Slide (Public URL), Handlebars (Public URL)');
    expect(summary).toHaveTextContent('Anyone can see all answers');
    expect(summary).toHaveTextContent('End time');
    expect(summary).toHaveTextContent('2 questions');
    expect(summary).not.toHaveTextContent('sessionModeProfile');
  });

  it('applies nothing the template check refuses, and tells the model why', async () => {
    const h = setup();
    await h.connected();
    const send = jest.fn((_message: unknown) => true);
    const call = {
      type: 'function_call',
      call_id: 'c2',
      name: 'add_question',
      arguments: '{"prompt":"Pick","type":"x"}',
    };
    act(() => {
      h.options().onEvent?.({ type: 'response.done', response: { output: [call] } }, send);
    });
    expect(h.props.onApply).not.toHaveBeenCalled();
    expect(JSON.parse((send.mock.calls[0] as unknown as [{ item: { output: string } }])[0].item.output)).toEqual({
      ok: false,
      error: 'questions.0.type must be one of binary, freeform, rating, multichoice, quadratic.',
    });
  });

  it.each([
    ['NotAllowedError', 'Microphone access was refused. Allow it for this site in your browser, then start again.'],
    ['NotFoundError', 'No microphone was found. Connect one, then start again.'],
    ['NotReadableError', 'The microphone is in use or can’t be read. Close other apps using it, then start again.'],
  ])('names a microphone that fails with %s, and offers to start again', async (name, message) => {
    const getUserMedia = jest.fn(async () => {
      throw new DOMException('no', name);
    });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
    const h = setup();
    await act(async () => {
      await h
        .options()
        .mediaDevices?.getUserMedia({ audio: true })
        .catch(() => {});
    });
    await h.failed(new Error('Microphone permission was denied.'));
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('shows OpenAI’s refusal as it gives it', async () => {
    const h = setup();
    await h.failed(new Error('OpenAI couldn’t start the call: Model not available.'));
    expect(screen.getByRole('alert')).toHaveTextContent('OpenAI couldn’t start the call: Model not available.');
  });

  it('says when OpenAI could not make a change, while the call goes on', async () => {
    const h = setup({ model: 'gpt-live-1.1' });
    await h.connected();
    expect(screen.queryByTestId('ce-setup-voice-message')).not.toBeInTheDocument();
    const failed = { type: 'response.failed', response: { error: { message: 'Model overloaded.' } } };
    act(() => {
      h.options().onEvent?.({ type: 'response.event', delegation_id: 'd1', event: failed }, () => true);
    });
    expect(screen.getByTestId('ce-setup-voice-message')).toHaveTextContent(
      'A change may not have been made: Model overloaded. Check the page',
    );
    expect(screen.getByTestId('ce-setup-voice-status')).toHaveTextContent('Listening');
  });

  it('says when the call drops, and keeps what it changed', async () => {
    const h = setup();
    await h.connected();
    act(() => h.options().onError?.(new Error('lost')));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The call dropped. Its changes so far are in the form below; start again to go on.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(h.props.onClose).toHaveBeenCalled();
  });

  it('hangs up at once, then offers to start again or close', async () => {
    const h = setup({ model: 'gpt-live-1.1' });
    await h.connected();
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    expect(h.session.stop).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Call ended.');
    expect(screen.getByRole('button', { name: 'Start again' })).toBeInTheDocument();
  });

  it('hangs up a call still connecting: it never goes live, and is ended once it connects', async () => {
    const h = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    expect(h.options().signal?.aborted).toBe(true);
    await h.connected();
    expect(h.session.stop).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Call ended.');
    expect(screen.queryByText('Listening')).not.toBeInTheDocument();
  });

  it('applies nothing a call sends after it was hung up', async () => {
    const h = setup();
    await h.connected();
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    const send = jest.fn((_message: unknown) => true);
    const call = { type: 'function_call', call_id: 'late', name: 'set_fields', arguments: '{"sessionInfo":"Late"}' };
    act(() => {
      h.options().onEvent?.({ type: 'response.done', response: { output: [call] } }, send);
    });
    expect(h.props.onApply).not.toHaveBeenCalled();
  });

  it.each([undefined, true])('keeps interview settings through a partial voice edit (sharing %s)', async (sharing) => {
    const h = setup({
      draft: draftOf({
        sessionName: 'Library hours',
        interviewModeEnabled: true,
        interviewMode: {
          openingMode: 'auto',
          steeringPrompt: 'Ask about weekends.',
          ...(sharing === undefined ? {} : { shareDraftChangesByDefault: sharing }),
        },
      }),
    });
    await h.connected();
    const send = jest.fn((_message: unknown) => true);
    const calls = [
      {
        type: 'function_call',
        call_id: 'o',
        name: 'set_fields',
        arguments: '{"interviewMode":{"openingMode":"owner","openingPrompt":"Which hours suit you?"}}',
      },
      { type: 'function_call', call_id: 'r', name: 'read_draft', arguments: '{}' },
    ];
    act(() => {
      h.options().onEvent?.({ type: 'response.done', response: { output: calls } }, send);
    });
    const read = JSON.parse((send.mock.calls[1] as unknown as [{ item: { output: string } }])[0].item.output);
    expect(read.interviewMode).toEqual({
      ...DRAFT.interviewMode,
      shareDraftChangesByDefault: sharing ?? false,
      openingMode: 'owner',
      openingPrompt: 'Which hours suit you?',
      steeringPrompt: 'Ask about weekends.',
    });
  });

  it('ends a call that connects after the panel has closed', async () => {
    const h = setup();
    h.view.unmount();
    await h.connected();
    expect(h.session.stop).toHaveBeenCalled();
  });
});

describe('the mark on a section a call just changed', () => {
  it('shows only while the call says so', () => {
    const section = <SetupSection sectionKey="questions" title="Questions" summary="none" />;
    const { rerender } = render(section);
    expect(screen.queryByText('Just changed')).not.toBeInTheDocument();
    rerender(<SetupJustChanged.Provider value={new Set(['questions'] as const)}>{section}</SetupJustChanged.Provider>);
    expect(screen.getByText('Just changed')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /Questions/ })).toHaveAttribute('data-ce-just-changed', 'true');
  });
});
