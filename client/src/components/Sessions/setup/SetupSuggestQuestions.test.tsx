import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { deferred } from '../../../utilities/web3/web3.testUtils';
import type { PendingContextFiles } from './SetupContextSources';
import { SetupSuggestQuestions } from './SetupSuggestQuestions';
import type { SetupDraft } from './setupSectionTypes';

const NO_FILES: PendingContextFiles = { files: {}, set: jest.fn() };
const DRAFT: SetupDraft = {
  sessionName: 'Town hall',
  sessionContext: { title: '', paragraphs: ['The library has a new budget.'], links: [] },
  questions: [],
};

const response = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;
const answer = (status: number, body: unknown) =>
  jest.fn(async (_url: unknown, _init?: RequestInit) => response(status, body));

const ROUTER = { ...DRAFT, ai: { models: { thinking: { provider: 'openrouter', model: 'z-ai/glm-5.4' } } } };

const draftsReply = {
  output_text: JSON.stringify({
    surveyTitle: 'Library budget',
    questions: [{ prompt: 'Open on Sundays.', questionType: 'binary', options: [], voiceCredits: null, tags: [] }],
  }),
};

describe('Suggest questions on /new', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('explains why From context is disabled, enables it for usable context and never probes the key', () => {
    globalThis.fetch = jest.fn();
    const { rerender } = render(
      <SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey=" " onAdd={jest.fn()} />,
    );
    expect(screen.queryByTestId('ce-setup-suggest-provider')).not.toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'From context' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/Add a key for OpenAI under AI\./);
    expect(screen.getByRole('button', { name: 'About Suggest questions' })).toBeInTheDocument();
    expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent('Add a key for OpenAI under AI.');

    const empty = { ...DRAFT, sessionContext: { title: '', paragraphs: [], links: [] } };
    rerender(<SetupSuggestQuestions draft={empty} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/Add text or a URL in Context\./);

    rerender(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
    expect(button).toBeEnabled();
    expect(button).toHaveAccessibleDescription(/OpenAI · gpt-6\.1-sol/);
    expect(button).toHaveAccessibleDescription(/Review.*before Create/);
    expect(button).not.toHaveAccessibleDescription(/up to 5 questions/);
    expect(screen.queryByTestId('ce-setup-suggest-status')).not.toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('asks for the chosen number of questions and prevents a paid request for an invalid number', async () => {
    const fetchMock = answer(200, draftsReply);
    globalThis.fetch = fetchMock;
    const onAdd = jest.fn();
    render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="test" onAdd={onAdd} />);
    const count = screen.getByRole('spinbutton', { name: 'Number of questions' });
    const button = screen.getByRole('button', { name: 'From context' });
    expect(count).toHaveValue(10);
    for (const value of ['', '0', '-1', '1.5']) {
      fireEvent.change(count, { target: { value } });
      expect(count).toHaveAttribute('aria-invalid', 'true');
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(count, { target: { value: '12' } });
    fireEvent.click(button);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][1]?.body)).toContain('Write at most 12 questions');
  });

  it('puts the selected provider and model in help and sends text only on request with AI analyze off', async () => {
    const fetchMock = answer(200, draftsReply);
    globalThis.fetch = fetchMock;
    const draft = {
      contextCardsEnabled: false,
      sessionContext: { paragraphs: ['cool'] },
      ai: { models: { thinking: { provider: 'openai', model: 'gpt-6-astra' } } },
    };
    const onAdd = jest.fn();
    render(<SetupSuggestQuestions draft={draft} pending={NO_FILES} apiKey="test" onAdd={onAdd} />);
    const button = screen.getByRole('button', { name: 'From context' });
    expect(button).toBeEnabled();
    expect(button).toHaveAccessibleDescription(/OpenAI · gpt-6-astra/);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.model).toBe('gpt-6-astra');
    expect(body.input[0].content.at(-1).text).toContain('"notes":["cool"]');
  });

  it('shows a visible notice before sending restricted context, and hides it when the file is excluded', () => {
    const file = new File(['%PDF'], 'private.pdf', { type: 'application/pdf' });
    const draft = { ...DRAFT, sessionContext: {}, contextFiles: [{ name: file.name, adminsOnly: true }] };
    const view = (analyze: boolean) => (
      <SetupSuggestQuestions
        draft={draft}
        pending={{ ...NO_FILES, files: { [file.name]: { file, analyze } } }}
        apiKey="test"
        onAdd={jest.fn()}
      />
    );
    const { rerender } = render(view(true));
    expect(screen.getByText('OpenAI will also receive restricted context files.')).toBeVisible();
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeEnabled();
    rerender(view(false));
    expect(screen.queryByText(/restricted context files/)).not.toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'From context' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/To include a PDF, select “Analyze with the session’s AI” in Context/);
  });

  it('does not offer web search or PDF inputs with OpenRouter', () => {
    globalThis.fetch = jest.fn();
    render(<SetupSuggestQuestions draft={ROUTER} pending={NO_FILES} apiKey="test-router" onAdd={jest.fn()} />);
    expect(screen.queryByTestId('ce-setup-suggest-from-link')).not.toBeInTheDocument();
    const input = screen.getByTestId('ce-setup-suggest-file-input');
    expect(input).not.toHaveAttribute('accept', expect.stringContaining('pdf'));
    const file = new File(['%PDF'], 'private.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(screen.getByText(/PDFs need OpenAI or Anthropic/)).toBeVisible();
    expect(screen.getByTestId('ce-setup-suggest-generate')).toBeDisabled();
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeEnabled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it.each(['context', 'key', 'provider', 'files'])('ignores a late result after the %s changes', async (change) => {
    const delayed = deferred<Response>();
    globalThis.fetch = jest.fn(() => delayed.promise);
    const props = { draft: DRAFT, pending: NO_FILES, apiKey: 'test-key', onAdd: jest.fn() };
    const { rerender } = render(<SetupSuggestQuestions {...props} />);
    fireEvent.click(screen.getByTestId('ce-setup-suggest-questions'));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
    const next = {
      context: { draft: { ...DRAFT, sessionContext: { paragraphs: ['Different topic'] } } },
      provider: { draft: ROUTER },
      key: { apiKey: 'different' },
      files: {
        pending: { ...NO_FILES, files: { 'notes.txt': { file: new File(['changed'], 'notes.txt'), analyze: true } } },
      },
    }[change];
    rerender(<SetupSuggestQuestions {...props} {...next} />);
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeEnabled();
    await act(async () => delayed.resolve(response(200, draftsReply)));
    expect(props.onAdd).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ce-setup-suggest-status')).not.toBeInTheDocument();
  });

  it('checks the latest question IDs when the organiser edits while waiting for suggestions', async () => {
    const delayed = deferred<Response>();
    globalThis.fetch = jest.fn(() => delayed.promise);
    const props = { pending: NO_FILES, apiKey: 'test-key', onAdd: jest.fn() };
    const { rerender } = render(<SetupSuggestQuestions {...props} draft={DRAFT} />);
    fireEvent.click(screen.getByTestId('ce-setup-suggest-questions'));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
    const edited = { ...DRAFT, questions: [{ type: 'binary', prompt: 'OPEN ON SUNDAYS.' }] };
    rerender(<SetupSuggestQuestions {...props} draft={edited} />);
    await act(async () => delayed.resolve(response(200, draftsReply)));
    expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent(
      'The AI sent no usable questions. Try again.',
    );
    expect(screen.getByRole('alert')).toBeVisible();
    expect(props.onAdd).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('adds the drafts and says they can still be edited', async () => {
    globalThis.fetch = answer(200, draftsReply);
    const onAdd = jest.fn();
    render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={onAdd} />);
    fireEvent.click(screen.getByTestId('ce-setup-suggest-questions'));
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Drafting questions…');
    expect(await screen.findByText('Added 1 draft. Edit or remove them before Create.')).toHaveAttribute(
      'role',
      'status',
    );
    expect(onAdd).toHaveBeenCalledWith([{ prompt: 'Open on Sundays.', type: 'binary', tags: [] }]);
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeEnabled();
  });

  it('says plainly when the context supports no new questions', async () => {
    globalThis.fetch = answer(200, {
      output_text: JSON.stringify({ surveyTitle: 'Library budget', questions: [] }),
    });
    render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
    fireEvent.click(screen.getByTestId('ce-setup-suggest-questions'));
    expect(await screen.findByText('No new questions: nothing in the context clearly supports one.')).toHaveAttribute(
      'role',
      'status',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows OpenAI’s refusal as an alert and adds nothing', async () => {
    globalThis.fetch = answer(401, {
      error: { message: 'Incorrect API key provided: sk-test.' },
    });
    const onAdd = jest.fn();
    render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={onAdd} />);
    fireEvent.click(screen.getByTestId('ce-setup-suggest-questions'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'OpenAI didn’t accept the key. Check the OpenAI key under AI.',
    );
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('uses only context for the primary action and includes staged files only on Generate questions', async () => {
    const fetchMock = answer(200, draftsReply);
    globalThis.fetch = fetchMock;
    const contextNotes = new File(['Context notes on opening hours.'], 'notes.txt', { type: 'text/plain' });
    const pending = {
      files: { 'notes.txt': { file: contextNotes, analyze: true } },
      set: jest.fn(),
    } satisfies PendingContextFiles;
    const onAdd = jest.fn();
    render(<SetupSuggestQuestions draft={DRAFT} pending={pending} apiKey="sk-test" onAdd={onAdd} />);
    const picked = new File(['Picked notes on the budget.'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId('ce-setup-suggest-file-input'), { target: { files: [picked] } });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ce-setup-suggest-questions'));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][1]?.body).toContain('Context notes on opening hours.');
    expect(fetchMock.mock.calls[0][1]?.body).not.toContain('Picked notes on the budget.');
    fireEvent.click(screen.getByRole('button', { name: 'Generate questions' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][1]?.body).toContain('Context notes on opening hours.');
    expect(fetchMock.mock.calls[1][1]?.body).toContain('Picked notes on the budget.');
  });

  describe('From a link', () => {
    const EMPTY: SetupDraft = { ...DRAFT, sessionContext: { title: '', paragraphs: [], links: [] } };
    const PAGE = 'https://library.example.org/budget';

    it('shows only while there is a key, and says in its "?" who reads the page and who pays', () => {
      const { rerender } = render(
        <SetupSuggestQuestions draft={EMPTY} pending={NO_FILES} apiKey="" onAdd={jest.fn()} />,
      );
      expect(screen.queryByRole('button', { name: 'From a link' })).not.toBeInTheDocument();
      rerender(<SetupSuggestQuestions draft={EMPTY} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
      const toggle = screen.getByRole('button', { name: 'From a link' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const field = screen.getByLabelText('Links to read');
      expect(field).toHaveAccessibleDescription(
        /OpenAI opens these pages with its web search .* charged to your key.* joins the session’s context only if you add it there/,
      );
      expect(screen.getByRole('button', { name: 'About Links to read' })).toBeInTheDocument();
      rerender(<SetupSuggestQuestions draft={EMPTY} pending={NO_FILES} apiKey=" " onAdd={jest.fn()} />);
      expect(screen.queryByLabelText('Links to read')).not.toBeInTheDocument();
    });

    it('takes a link as context, says what is wrong with one it can’t send, and drafts from it', async () => {
      const fetchMock = answer(200, draftsReply);
      globalThis.fetch = fetchMock;
      const onAdd = jest.fn();
      render(<SetupSuggestQuestions draft={EMPTY} pending={NO_FILES} apiKey="sk-test" onAdd={onAdd} />);
      expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'From a link' }));
      const suggest = screen.getByTestId('ce-setup-suggest-generate');
      const field = screen.getByLabelText('Links to read');
      fireEvent.change(field, { target: { value: 'http://library.example.org' } });
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent('Use https links only.');
      expect(suggest).toBeDisabled();
      fireEvent.change(field, { target: { value: PAGE } });
      expect(suggest).toBeEnabled();
      expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();
      expect(fetchMock).not.toHaveBeenCalled();
      fireEvent.click(suggest);
      expect(await screen.findByText('Added 1 draft. Edit or remove them before Create.')).toBeInTheDocument();
      const calls = fetchMock.mock.calls;
      expect(calls.map(([url]) => url)).toEqual(['https://api.openai.com/v1/responses']);
      expect(JSON.parse(String(calls[0][1]?.body)).tools).toEqual([
        { type: 'web_search', filters: { allowed_domains: ['library.example.org'] } },
      ]);
      expect(onAdd).toHaveBeenCalledWith([{ prompt: 'Open on Sundays.', type: 'binary', tags: [] }]);
    });

    it('leaves even open links out of the context request and removes the extra action when closed', async () => {
      const fetchMock = answer(200, draftsReply);
      globalThis.fetch = fetchMock;
      render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
      const toggle = screen.getByRole('button', { name: 'From a link' });
      fireEvent.click(toggle);
      fireEvent.change(screen.getByLabelText('Links to read'), { target: { value: PAGE } });
      fireEvent.click(screen.getByTestId('ce-setup-suggest-questions'));
      expect(await screen.findByText(/Added 1 draft/)).toBeInTheDocument();
      const body = String(fetchMock.mock.calls[0][1]?.body);
      expect(JSON.parse(body)).not.toHaveProperty('tools');
      expect(body).not.toContain(PAGE);
      fireEvent.click(toggle);
      expect(screen.queryByTestId('ce-setup-suggest-generate')).not.toBeInTheDocument();
    });
  });
});
