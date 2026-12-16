import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

import {
  SESSION_TEMPLATE_FORMAT,
  SESSION_TEMPLATE_MAX_BYTES,
  parseSessionTemplateJson,
  diffSessionTemplates,
  validateSessionTemplate,
  type SessionTemplate,
} from '@ce-shared/sessionTemplate.mjs';
import { decodeSessionTemplateLink, encodeSessionTemplateLink } from '@ce-shared/sessionTemplateLink.mjs';
import { prose, salonSetupTemplateFields } from '../sessionWizardTemplate.testUtils';
import { SessionTemplateActions, SessionTemplateLinkNotice, SetupQuestionsPublisher } from './SessionTemplateTools';
import { readSetupQuestions, withoutPublishedQuestions } from './SetupContentSections';

const mockPublishQuestions = jest.fn();
jest.mock('../../../domains/surveys/workerCanonicalAuthoringPort', () => ({
  workerCanonicalAuthoringPort: { publishQuestions: (...args: unknown[]) => mockPublishQuestions(...args) },
}));

const template = (fields: Record<string, unknown> = {}): SessionTemplate => {
  const result = validateSessionTemplate({ format: SESSION_TEMPLATE_FORMAT, ...fields });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.template;
};

const renderActions = (props: Partial<React.ComponentProps<typeof SessionTemplateActions>> = {}) => {
  const onImport = jest.fn();
  const mine = template({ draftId: 'draft-1', sessionName: 'Mine' });
  render(
    <SessionTemplateActions
      buildTemplate={() => ({ ok: true, template: mine, given: mine })}
      onImport={onImport}
      fromLink={false}
      fileName="salon"
      linkBase="https://contextengine.sh/new"
      {...props}
    />,
  );
  return { onImport, mine };
};

describe('session template tools', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows Export, Import and Copy setup template link as named icon buttons, with their status beside them', async () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn(async () => undefined) } });
    renderActions();
    for (const [testId, name] of [
      ['ce-template-export', 'Export'],
      ['ce-template-import', 'Import'],
      ['ce-template-share', 'Copy setup template link'],
    ]) {
      const button = screen.getByTestId(testId);
      expect(button).toHaveAccessibleName(name);
      expect(button).toHaveTextContent('');
      expect(button.querySelector('svg')).not.toBeNull();
      // The site's tooltips are on, so the browser's own title would only repeat them.
      expect(button).not.toHaveAttribute('title');
    }
    expect(screen.getByTestId('ce-template-import')).toHaveAttribute('aria-expanded', 'false');
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-template-share'));
    });
    expect(await screen.findByTestId('ce-template-status')).toHaveTextContent('Setup template link copied');
  });

  it('names the icon buttons in their title when the site tooltips are off', () => {
    const store = createStore(() => ({ sessionState: { tooltipsEnabled: false } }));
    const mine = template({ sessionName: 'Mine' });
    render(
      <Provider store={store}>
        <SessionTemplateActions
          buildTemplate={() => ({ ok: true, template: mine, given: mine })}
          onImport={jest.fn()}
          fromLink={false}
          fileName="parks"
          linkBase="https://contextengine.sh/new"
        />
      </Provider>,
    );
    expect(screen.getByTestId('ce-template-export')).toHaveAttribute('title', 'Export');
    expect(screen.getByTestId('ce-template-import')).toHaveAttribute('title', 'Import');
    expect(screen.getByTestId('ce-template-share')).toHaveAttribute('title', 'Copy setup template link');
    expect(screen.getByTestId('ce-template-share')).toHaveAccessibleName('Copy setup template link');
  });

  it('copies a share link that decodes to the draft, and names it for the recipient', async () => {
    const writeText = jest.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const { mine } = renderActions({ fromLink: true });
    const share = screen.getByTestId('ce-template-share');
    expect(share).toHaveAccessibleName('Copy link with my changes');
    await act(async () => {
      fireEvent.click(share);
    });
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const link = String((writeText.mock.calls[0] as unknown[])[0]);
    expect(link.startsWith('https://contextengine.sh/new#template=')).toBe(true);
    const decoded = await decodeSessionTemplateLink(new URL(link).hash);
    expect(decoded?.ok && decoded.template).toEqual(mine);
    expect(screen.getByTestId('ce-template-status')).toHaveTextContent('It carries no keys or tokens.');
  });

  it('copies a made link on a second tap, and says when copying is refused', async () => {
    const writeText = jest.fn().mockRejectedValue(new Error('denied'));
    Object.assign(navigator, { clipboard: { writeText } });
    renderActions();
    const share = screen.getByTestId('ce-template-share');
    const status = (text: string) =>
      waitFor(() => expect(screen.getByTestId('ce-template-status')).toHaveTextContent(text));
    fireEvent.click(share);
    await status('The link is ready. Tap the button again to copy it.');
    fireEvent.click(share);
    await status("Copying isn't allowed here. Download the .json instead.");
    writeText.mockResolvedValue(undefined);
    fireEvent.click(share);
    await status('Setup template link copied.');
    expect(new Set(writeText.mock.calls.map(([link]) => link)).size).toBe(1);
  });

  it('offers a .json download when the link would pass 8,000 characters', async () => {
    const long = template({ sessionInfo: prose(9, 30000) });
    const encoded = await encodeSessionTemplateLink(long);
    expect(encoded).toMatchObject({ ok: false, reason: 'too_long' });
    const createObjectURL = jest.fn(() => 'blob:template');
    const revokeObjectURL = jest.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderActions({ buildTemplate: () => ({ ok: true, template: long, given: long }) });
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-template-share'));
    });
    expect(await screen.findByTestId('ce-template-status')).toHaveTextContent('too long for a link');
    fireEvent.click(screen.getByTestId('ce-template-share-download'));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = (createObjectURL.mock.calls[0] as unknown[])[0] as Blob;
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
    expect(JSON.parse(text)).toEqual(long);
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it.each(['Tea ', 'Café '])('downloads reimportable UTF-8 JSON up to the exact limit (%s)', async (word) => {
    const base = template();
    const remaining = SESSION_TEMPLATE_MAX_BYTES - new Blob([JSON.stringify(base)]).size;
    const bytes = new Blob([word]).size;
    const prefix = word.repeat(Math.floor((remaining - 1) / bytes));
    const padding = remaining - new Blob([prefix]).size;
    const exported: Blob[] = [];
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => {
        exported.push(blob);
        return 'blob:template';
      },
      revokeObjectURL: jest.fn(),
    });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const draft = { ...base };
      renderActions({ buildTemplate: () => validateSessionTemplate(draft) });
      for (const offset of [-1, 0, 1]) {
        draft.sessionInfo = prefix + 'x'.repeat(padding + offset);
        fireEvent.click(screen.getByTestId('ce-template-export'));
        if (offset > 0) {
          expect(exported).toHaveLength(0);
          expect(screen.getByTestId('ce-template-errors')).toHaveTextContent('larger than 256 KB');
          continue;
        }
        const [file] = exported.splice(0);
        expect(file.size).toBe(SESSION_TEMPLATE_MAX_BYTES + offset);
        const text = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.readAsText(file);
        });
        const roundTrip = parseSessionTemplateJson(text);
        expect(roundTrip.ok && roundTrip.template).toEqual(draft);
      }
    } finally {
      click.mockRestore();
    }
  });

  it('refuses to share or export a draft holding a secret', async () => {
    renderActions({
      buildTemplate: () =>
        validateSessionTemplate({ format: SESSION_TEMPLATE_FORMAT, sessionInfo: `sk-${'a'.repeat(30)}` }),
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-template-share'));
    });
    expect(screen.getByTestId('ce-template-errors')).toHaveTextContent('looks like a key, token or password');
  });

  it('requires a new check after editing pasted JSON or choosing an oversized replacement', () => {
    renderActions();
    fireEvent.click(screen.getByTestId('ce-template-import'));
    const paste = screen.getByTestId('ce-template-paste');
    const check = screen.getByRole('button', { name: 'Check' });
    const json = (sessionName: string) => JSON.stringify({ format: SESSION_TEMPLATE_FORMAT, sessionName });
    fireEvent.change(paste, { target: { value: json('First') } });
    fireEvent.click(check);
    expect(screen.getByTestId('ce-template-changes')).toHaveTextContent('First');
    fireEvent.change(paste, { target: { value: json('Second') } });
    expect(screen.queryByTestId('ce-template-import-apply')).not.toBeInTheDocument();
    fireEvent.click(check);
    expect(screen.getByTestId('ce-template-changes')).toHaveTextContent('Second');
    const large = new File(['x'.repeat(SESSION_TEMPLATE_MAX_BYTES + 1)], 'large.json');
    fireEvent.change(screen.getByTestId('ce-template-file'), { target: { files: [large] } });
    expect(screen.getByTestId('ce-template-errors')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-template-import-apply')).not.toBeInTheDocument();
  });

  it('ignores a late file read after a pasted template is checked', () => {
    const read = jest.spyOn(FileReader.prototype, 'readAsText').mockImplementation(() => undefined);
    try {
      const { onImport } = renderActions();
      fireEvent.click(screen.getByTestId('ce-template-import'));
      fireEvent.change(screen.getByTestId('ce-template-file'), { target: { files: [new File(['{}'], 'first.json')] } });
      const reader = read.mock.contexts[0] as FileReader;
      const json = (sessionName: string) => JSON.stringify({ format: SESSION_TEMPLATE_FORMAT, sessionName });
      fireEvent.change(screen.getByTestId('ce-template-paste'), { target: { value: json('New paste') } });
      fireEvent.click(screen.getByRole('button', { name: 'Check' }));
      Object.defineProperty(reader, 'result', { value: json('Old file') });
      act(() => {
        reader.dispatchEvent(new ProgressEvent('load'));
      });
      fireEvent.click(screen.getByTestId('ce-template-import-apply'));
      expect(onImport.mock.calls[0][0].sessionName).toBe('New paste');
    } finally {
      read.mockRestore();
    }
  });

  it('compares a checked import to current edits before applying', () => {
    let mine = template({ sessionName: 'Mine' });
    renderActions({ buildTemplate: () => ({ ok: true, template: mine, given: mine }) });
    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.change(screen.getByTestId('ce-template-paste'), {
      target: { value: JSON.stringify({ format: SESSION_TEMPLATE_FORMAT, sessionName: 'New' }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByTestId('ce-template-changes')).toHaveTextContent('Mine → New');
    mine = template({ sessionName: 'Edited' });
    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.click(screen.getByTestId('ce-template-import'));
    expect(screen.getByTestId('ce-template-changes')).toHaveTextContent('Edited → New');
  });

  it('imports pasted JSON only after showing what it changes', async () => {
    const { onImport } = renderActions();
    fireEvent.click(screen.getByTestId('ce-template-import'));
    const paste = screen.getByTestId('ce-template-paste');
    fireEvent.change(paste, { target: { value: '{"format":"ce.session-template/v1","sessionNmae":"Typo"}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByTestId('ce-template-errors')).toHaveTextContent('Unknown field: sessionNmae.');
    fireEvent.change(paste, { target: { value: '{"__proto__":{"x":1}}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByTestId('ce-template-errors')).toHaveTextContent('not an allowed field name');

    fireEvent.change(paste, {
      target: { value: JSON.stringify({ format: SESSION_TEMPLATE_FORMAT, sessionName: '<script>alert(1)</script>' }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const changes = screen.getByTestId('ce-template-changes');
    expect(changes).toHaveTextContent('sessionName: Mine → <script>alert(1)</script>');
    expect(document.querySelector('script')).toBeNull();
    expect(onImport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ce-template-import-apply'));
    // With the fields the pasted JSON itself named: every other field of the template is a default.
    expect(onImport).toHaveBeenCalledWith(
      expect.objectContaining({ sessionName: '<script>alert(1)</script>' }),
      ['format', 'sessionName'],
      { format: SESSION_TEMPLATE_FORMAT, sessionName: '<script>alert(1)</script>' },
    );
  });

  it('imports the JSON an AI returns for a salon-sized session', () => {
    const { onImport } = renderActions();
    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.change(screen.getByTestId('ce-template-paste'), {
      target: { value: `\n${JSON.stringify(salonSetupTemplateFields(), null, 2)}\n` },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByTestId('ce-template-changes')).toHaveTextContent('questions: 0 items → 28 items');
    fireEvent.click(screen.getByTestId('ce-template-import-apply'));
    expect(onImport).toHaveBeenCalledWith(
      expect.objectContaining({ questions: expect.any(Array) }),
      expect.arrayContaining(['questions']),
      expect.objectContaining({ questions: expect.any(Array) }),
    );
    expect((onImport.mock.calls[0][0] as SessionTemplate).questions).toHaveLength(28);
  });

  it('imports an uploaded template file after the same check', async () => {
    const { onImport } = renderActions();
    fireEvent.click(screen.getByTestId('ce-template-import'));
    const file = new File([JSON.stringify({ format: SESSION_TEMPLATE_FORMAT, defaultTags: 'parks' })], 'salon.json', {
      type: 'application/json',
    });
    fireEvent.change(screen.getByTestId('ce-template-file'), { target: { files: [file] } });
    expect(await screen.findByTestId('ce-template-changes')).toHaveTextContent('defaultTags: (empty) → parks');
    fireEvent.click(screen.getByTestId('ce-template-import-apply'));
    expect(onImport).toHaveBeenCalledWith(
      expect.objectContaining({ defaultTags: 'parks' }),
      ['format', 'defaultTags'],
      {
        format: SESSION_TEMPLATE_FORMAT,
        defaultTags: 'parks',
      },
    );
  });

  it('on a page that keeps unnamed fields, lists only the changes the template names', () => {
    const { onImport } = renderActions({ keepsUnnamed: true });
    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.change(screen.getByTestId('ce-template-paste'), {
      target: { value: JSON.stringify({ format: SESSION_TEMPLATE_FORMAT, defaultTags: 'parks' }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const changes = screen.getByTestId('ce-template-changes');
    expect(changes).toHaveTextContent('defaultTags: (empty) → parks');
    // The draft's own name and ID stay, so they are not listed.
    expect(changes).not.toHaveTextContent('sessionName');
    expect(changes).not.toHaveTextContent('draftId');
    fireEvent.click(screen.getByTestId('ce-template-import-apply'));
    expect(onImport.mock.calls[0][2]).toEqual({ format: SESSION_TEMPLATE_FORMAT, defaultTags: 'parks' });
  });

  it('refuses a template file over 256 KB without reading it', () => {
    const readAsText = jest.spyOn(FileReader.prototype, 'readAsText');
    renderActions();
    fireEvent.click(screen.getByTestId('ce-template-import'));
    const file = new File(['x'.repeat(256 * 1024 + 1)], 'huge.json', { type: 'application/json' });
    fireEvent.change(screen.getByTestId('ce-template-file'), { target: { files: [file] } });
    expect(readAsText).not.toHaveBeenCalled();
    expect(screen.getByTestId('ce-template-errors')).toHaveTextContent('larger than 256 KB');
    readAsText.mockRestore();
  });

  it('names both text providers and models in a starter link without showing internal paths', () => {
    const mine = template({});
    const theirs = template({
      ai: {
        models: {
          fast: { provider: 'openrouter', model: 'z-ai/glm-5.3' },
          thinking: { provider: 'openrouter', model: 'z-ai/glm-5.4' },
        },
      },
    });
    const onAccept = jest.fn();
    render(
      <SessionTemplateLinkNotice
        result={{ ok: true, template: theirs, given: theirs }}
        changes={diffSessionTemplates(mine, theirs)}
        sameDraft={false}
        onAccept={onAccept}
        onDismiss={jest.fn()}
      />,
    );
    const changes = screen.getByTestId('ce-template-changes');
    expect(changes).toHaveTextContent(/Everyday provider.*OpenRouter/);
    expect(changes).toHaveTextContent(/Thinking provider.*OpenRouter/);
    expect(changes).toHaveTextContent(/Everyday model.*glm-5.3/);
    expect(changes).toHaveTextContent(/Thinking model.*glm-5.4/);
    expect(changes).not.toHaveTextContent('ai.models');
    expect(onAccept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use this draft' }));
    expect(onAccept).toHaveBeenCalledWith(theirs);
  });

  it('shows a link draft and its differences before anything is used', () => {
    const mine = template({ draftId: 'draft-1', sessionName: 'Mine' });
    const theirs = template({ draftId: 'draft-1', sessionName: 'Theirs', defaultTags: 'parks' });
    const onAccept = jest.fn();
    const onDismiss = jest.fn();
    render(
      <SessionTemplateLinkNotice
        result={{ ok: true, template: theirs, given: theirs }}
        changes={diffSessionTemplates(mine, theirs)}
        sameDraft
        onAccept={onAccept}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByText('This draft came from a link')).toBeInTheDocument();
    expect(screen.getByTestId('ce-template-changes')).toHaveTextContent('sessionName: Mine → Theirs');
    expect(screen.getByTestId('ce-template-changes')).toHaveTextContent('defaultTags: (empty) → parks');
    fireEvent.click(screen.getByTestId('ce-template-link-accept'));
    expect(onAccept).toHaveBeenCalledWith(theirs);
  });

  it('explains a damaged link instead of using it', () => {
    const onDismiss = jest.fn();
    render(
      <SessionTemplateLinkNotice
        result={{
          ok: false,
          errors: [{ path: '', message: 'This link is damaged: its template cannot be unpacked.' }],
        }}
        changes={[]}
        sameDraft={false}
        onAccept={jest.fn()}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByTestId('ce-template-errors')).toHaveTextContent('cannot be unpacked');
    expect(screen.getByText(/paste it under Import/)).toBeInTheDocument();
    expect(screen.queryByTestId('ce-template-link-accept')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-template-link-dismiss'));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('does not add a question that is no longer valid', async () => {
    const questions = [
      { prompt: 'Parks need shade.', type: 'binary' },
      { prompt: ' ', type: 'binary' },
      { prompt: 'Which park?', type: 'multichoice', options: ['North'] },
    ];
    render(
      <SetupQuestionsPublisher
        questions={questions}
        sessionSlug="salon"
        account="0xaa"
        onPublished={jest.fn()}
        sessionConfig={{ slug: 'salon', sessionName: 'Salon' }}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-questions-publish'));
    });
    const errors = screen.getByTestId('ce-template-errors');
    expect(errors).toHaveTextContent('questions.1.prompt is required.');
    expect(errors).toHaveTextContent('questions.2.options needs at least two options.');
    expect(mockPublishQuestions).not.toHaveBeenCalled();
  });

  it.each(
    [
      [
        { type: 'binary', prompt: 'Same?' },
        { type: 'binary', prompt: 'Same?' },
      ],
      [5, 10].map((max) => ({
        type: 'rating',
        prompt: 'How useful?',
        scale: { min: 1, max, minLabel: 'Little', maxLabel: 'Very' },
      })),
      [' Priorities ', 'priorities'].map((prompt) => ({
        type: 'multichoice',
        prompt,
        options: ['Parks', 'Transit'],
        singleSelect: false,
      })),
    ].map(([first, second]) => ({ first, second })),
  )('names both colliding rows and keeps the unpublished drafts for $first.type', async ({ first, second }) => {
    const onPublished = jest.fn();
    render(
      <SetupQuestionsPublisher
        questions={[first, { type: 'binary', prompt: 'Distinct?' }, second]}
        sessionSlug="salon"
        account="0xaa"
        onPublished={onPublished}
        sessionConfig={{ slug: 'salon', sessionName: 'Salon' }}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-questions-publish'));
    });
    expect(screen.getByTestId('ce-setup-questions-status')).toHaveTextContent(
      'Questions 1 and 3 have the same ID. Give them different prompts.',
    );
    expect(mockPublishQuestions).not.toHaveBeenCalled();
    expect(onPublished).not.toHaveBeenCalled();
  });

  it('removes only what was published, keeping edits made while it uploaded', async () => {
    let finishUpload: (value: unknown) => void = () => {};
    mockPublishQuestions.mockReturnValue(
      new Promise((resolve) => {
        finishUpload = resolve;
      }),
    );
    const first = { prompt: 'First', type: 'binary' };
    const second = { prompt: 'Second', type: 'binary' };
    let setCurrent: (next: unknown[]) => void = () => {};
    const Harness = () => {
      const [draft, setDraft] = React.useState({ questions: [first, second] as unknown[] });
      setCurrent = (questions) => setDraft((prev) => ({ ...prev, questions }));
      return (
        <>
          <output data-testid="draft">{JSON.stringify(draft.questions)}</output>
          <SetupQuestionsPublisher
            questions={readSetupQuestions(draft)}
            sessionConfig={{ slug: 'salon', sessionName: 'Salon' }}
            sessionSlug="salon"
            account="0xaa"
            onPublished={(published) =>
              setDraft((prev) => ({ ...prev, questions: withoutPublishedQuestions(prev.questions, published) }))
            }
          />
        </>
      );
    };
    render(<Harness />);
    fireEvent.click(screen.getByTestId('ce-setup-questions-publish'));
    await screen.findByText('Adding…');

    // While the upload runs, the author edits one question and adds another.
    const edited = { prompt: 'Second, edited', type: 'binary' };
    const added = { prompt: 'Added later', type: 'rating' };
    act(() => setCurrent([first, edited, added]));
    await act(async () => {
      finishUpload({ uploadedQuestions: [{}, {}] });
    });

    expect(await screen.findByTestId('ce-setup-questions-status')).toHaveTextContent('Added 2 questions.');
    expect(JSON.parse(screen.getByTestId('draft').textContent || '')).toEqual([edited, added]);
    expect(screen.getByTestId('ce-setup-questions-publish')).toHaveTextContent('Add 2 questions to the session');
  });

  it('removes one draft for each published copy of an identical question', () => {
    const same = { prompt: 'Same', type: 'binary' };
    expect(withoutPublishedQuestions([same, same, { prompt: 'Other', type: 'binary' }], [same])).toEqual([
      same,
      { prompt: 'Other', type: 'binary' },
    ]);
    expect(withoutPublishedQuestions(undefined, [same])).toEqual([]);
  });

  it('adds a template’s questions once the session exists', async () => {
    mockPublishQuestions.mockResolvedValue({ uploadedQuestions: [{}, {}] });
    const onPublished = jest.fn();
    const questions = [
      { prompt: 'Parks need shade.', type: 'binary' },
      { prompt: 'How safe?', type: 'rating', scale: { min: 0, max: 10, minLabel: 'Not', maxLabel: 'Very' } },
    ];
    const props = { questions, sessionSlug: 'salon', account: '0xaa', onPublished };
    const { rerender } = render(<SetupQuestionsPublisher {...props} sessionConfig={null} />);
    expect(screen.getByText('These questions are added to the session once it is created.')).toBeInTheDocument();

    const sessionConfig = { slug: 'salon', sessionName: 'Salon' };
    rerender(<SetupQuestionsPublisher {...props} sessionConfig={sessionConfig} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-questions-publish'));
    });
    expect(await screen.findByTestId('ce-setup-questions-status')).toHaveTextContent('Added 2 questions.');
    expect(onPublished).toHaveBeenCalled();
    const [input] = mockPublishQuestions.mock.calls[0] as [Record<string, unknown>];
    expect(input).toMatchObject({ account: '0xaa', sessionConfig, sessionSlug: 'salon' });
    expect(input.questions).toEqual([
      expect.objectContaining({ type: 'binary', prompt: 'Parks need shade.', sessionSlug: 'salon' }),
      expect.objectContaining({ type: 'rating', scale: { min: 0, max: 10, minLabel: 'Not', maxLabel: 'Very' } }),
    ]);
  });
});
