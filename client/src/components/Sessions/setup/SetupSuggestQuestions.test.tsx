import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { PendingContextFiles } from './SetupContextSources';
import { SetupSuggestQuestions } from './SetupSuggestQuestions';
import type { SetupDraft } from './setupSectionTypes';

const NO_FILES = { files: {}, set: jest.fn() } as unknown as PendingContextFiles;
const DRAFT: SetupDraft = {
  sessionName: 'Town hall',
  sessionContext: { title: '', paragraphs: ['The library has a new budget.'], links: [] },
  questions: [],
};

const answer = (status: number, body: unknown) =>
  jest.fn(async () => ({ ok: status < 400, status, json: async () => body }));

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

  it('says what it needs before it can draft', () => {
    const { rerender } = render(
      <SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey=" " onAdd={jest.fn()} />,
    );
    const button = screen.getByRole('button', { name: 'Suggest questions' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(
      /^Drafts up to 5 questions from this page’s context with your OpenAI key/,
    );
    expect(screen.getByRole('button', { name: 'About Suggest questions' })).toBeInTheDocument();
    expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent(
      'Add an OpenAI key under AI to get suggestions.',
    );

    const empty = { ...DRAFT, sessionContext: { title: '', paragraphs: [], links: [] } };
    rerender(<SetupSuggestQuestions draft={empty} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
    expect(button).toBeDisabled();
    expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent(
      'Add some context first: text, links or a file.',
    );

    rerender(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
    expect(button).toBeEnabled();
    expect(screen.queryByTestId('ce-setup-suggest-status')).not.toBeInTheDocument();
  });

  it('adds the drafts and says they can still be edited', async () => {
    globalThis.fetch = answer(200, draftsReply) as unknown as typeof fetch;
    const onAdd = jest.fn();
    render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={onAdd} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest questions' }));
    expect(screen.getByRole('button', { name: 'Suggesting…' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Drafting questions…');
    expect(await screen.findByText('Added 1 draft. Edit or remove them before Create.')).toHaveAttribute(
      'role',
      'status',
    );
    expect(onAdd).toHaveBeenCalledWith([{ prompt: 'Open on Sundays.', type: 'binary', tags: [] }]);
    expect(screen.getByRole('button', { name: 'Suggest questions' })).toBeEnabled();
  });

  it('says plainly when the context supports no new questions', async () => {
    globalThis.fetch = answer(200, {
      output_text: JSON.stringify({ surveyTitle: 'Library budget', questions: [] }),
    }) as unknown as typeof fetch;
    render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest questions' }));
    expect(await screen.findByText('No new questions: nothing in the context clearly supports one.')).toHaveAttribute(
      'role',
      'status',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows OpenAI’s refusal as an alert and adds nothing', async () => {
    globalThis.fetch = answer(401, {
      error: { message: 'Incorrect API key provided: sk-test.' },
    }) as unknown as typeof fetch;
    const onAdd = jest.fn();
    render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={onAdd} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest questions' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'OpenAI didn’t accept the key. Check the OpenAI key under AI.',
    );
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('reads a picked file beside a context file of the same name, hiding neither', async () => {
    const fetchMock = answer(200, draftsReply);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const contextNotes = new File(['Context notes on opening hours.'], 'notes.txt', { type: 'text/plain' });
    const pending = {
      files: { 'notes.txt': { file: contextNotes, analyze: true } },
      set: jest.fn(),
    } as unknown as PendingContextFiles;
    const onAdd = jest.fn();
    render(<SetupSuggestQuestions draft={DRAFT} pending={pending} apiKey="sk-test" onAdd={onAdd} />);
    const picked = new File(['Picked notes on the budget.'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId('ce-setup-suggest-file-input'), { target: { files: [picked] } });
    fireEvent.click(screen.getByRole('button', { name: 'Suggest questions' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalled());
    const [[, init]] = fetchMock.mock.calls as unknown as Array<[string, { body: string }]>;
    expect(init.body).toContain('Context notes on opening hours.');
    expect(init.body).toContain('Picked notes on the budget.');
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
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      const onAdd = jest.fn();
      render(<SetupSuggestQuestions draft={EMPTY} pending={NO_FILES} apiKey="sk-test" onAdd={onAdd} />);
      const suggest = screen.getByRole('button', { name: 'Suggest questions' });
      expect(suggest).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'From a link' }));
      const field = screen.getByLabelText('Links to read');
      fireEvent.change(field, { target: { value: 'http://library.example.org' } });
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent('Use https links only.');
      expect(suggest).toBeDisabled();
      fireEvent.change(field, { target: { value: PAGE } });
      expect(suggest).toBeEnabled();
      fireEvent.click(suggest);
      expect(await screen.findByText('Added 1 draft. Edit or remove them before Create.')).toBeInTheDocument();
      const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
      expect(calls.map(([url]) => url)).toEqual(['https://api.openai.com/v1/responses']);
      expect(JSON.parse(String(calls[0][1].body)).tools).toEqual([
        { type: 'web_search', filters: { allowed_domains: ['library.example.org'] } },
      ]);
      expect(onAdd).toHaveBeenCalledWith([{ prompt: 'Open on Sundays.', type: 'binary', tags: [] }]);
    });

    it('leaves closed links out of the request', async () => {
      const fetchMock = answer(200, draftsReply);
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      render(<SetupSuggestQuestions draft={DRAFT} pending={NO_FILES} apiKey="sk-test" onAdd={jest.fn()} />);
      const toggle = screen.getByRole('button', { name: 'From a link' });
      fireEvent.click(toggle);
      fireEvent.change(screen.getByLabelText('Links to read'), { target: { value: PAGE } });
      fireEvent.click(toggle);
      fireEvent.click(screen.getByRole('button', { name: 'Suggest questions' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
      expect(JSON.parse(String(calls[0][1].body))).not.toHaveProperty('tools');
    });
  });
});
