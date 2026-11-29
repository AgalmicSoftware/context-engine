import { htmlFixture } from './AudioSurveyGenerator.dom.testUtils';
import { presentFixture } from '../../../utilities/web3/web3.testUtils';
import {
  React,
  act,
  AudioSurveyGenerator,
  E2E_TESTIDS,
  container,
  root,
  findGenerateQuestionsButton,
  getPhotoCards,
  getPhotoCardByName,
  getPhotoSourceId,
  getPhotoAnalysisToggleBySourceId,
  getPhotoAnalysisBodyBySourceId,
  toggleCheckbox,
  setInputValue,
  setAudioInputValue,
  addAdditionalPhoto,
  renderSubject,
  buildAiQuestions,
  mockCallAI,
  mockProcessAdditionalSources,
  mockFetchContentFromURL,
  setupAudioSurveyGeneratorTestLifecycle,
} from './AudioSurveyGenerator.testUtils';

describe('AudioSurveyGenerator input and question generation', () => {
  setupAudioSurveyGeneratorTestLifecycle();

  it('shows transcript mode only when text input exists and toggles placeholder text', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });

    const textarea = presentFixture(container).querySelector<HTMLTextAreaElement>(
      'textarea[data-testid="audio-input"]',
    );
    expect(presentFixture(textarea).placeholder).toBe('Speak or type text here...');
    expect(presentFixture(textarea).getAttribute('data-enable-downloads')).toBe('false');
    expect(presentFixture(container).querySelector('[data-testid="transcript-mode-toggle"]')).toBeNull();

    setAudioInputValue('Transcript source notes');

    const toggle = presentFixture(container).querySelector('[data-testid="transcript-mode-toggle"]');
    expect(toggle).not.toBeNull();
    act(() => {
      presentFixture(toggle).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(presentFixture(textarea).placeholder).toBe('Speak to capture transcript or Paste Text...');
    expect(presentFixture(textarea).getAttribute('data-enable-downloads')).toBe('true');
    expect(presentFixture(container).textContent).toContain('Upload Summary');

    setAudioInputValue('   ');

    expect(presentFixture(container).querySelector('[data-testid="transcript-mode-toggle"]')).toBeNull();
    expect(presentFixture(textarea).placeholder).toBe('Speak or type text here...');
    expect(presentFixture(textarea).getAttribute('data-enable-downloads')).toBe('false');
  });

  it('shows transcript mode when a URL source is typed', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });

    expect(presentFixture(container).querySelector('[data-testid="transcript-mode-toggle"]')).toBeNull();

    setInputValue('input[placeholder="Add URL"]', 'https://example.com/source');

    expect(presentFixture(container).querySelector('[data-testid="transcript-mode-toggle"]')).not.toBeNull();
  });

  it('hides the generate questions button until the full-size database tool has content', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });

    expect(findGenerateQuestionsButton()).toBeUndefined();

    setAudioInputValue('   ');
    expect(findGenerateQuestionsButton()).toBeUndefined();

    setAudioInputValue('This database tool content should unlock question generation.');
    expect(findGenerateQuestionsButton()).toBeTruthy();
  });

  it('hides the generate questions button in minified mode until content exists', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator
          provider={{}}
          network={{}}
          account="0x123"
          loginComplete
          toggleLoginModal={jest.fn()}
          minified
        />,
      );
    });

    expect(findGenerateQuestionsButton()).toBeUndefined();

    setAudioInputValue('Compact database tool content.');
    expect(findGenerateQuestionsButton()).toBeTruthy();
  });

  it('queues multiple photo uploads as preview cards and treats them as valid DatabaseTool input content', async () => {
    const firstPhoto = new File(['photo-one'], 'memo.png', { type: 'image/png' });
    const secondPhoto = new File(['photo-two'], 'diagram.webp', { type: 'image/webp' });

    await renderSubject(
      <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
    );

    expect(findGenerateQuestionsButton()).toBeUndefined();

    addAdditionalPhoto([firstPhoto, secondPhoto]);
    await act(async () => {});

    expect(getPhotoCards()).toHaveLength(2);
    expect(
      presentFixture(container).querySelectorAll(`[data-testid="${E2E_TESTIDS.DATABASE_PHOTO_SOURCE_PREVIEW}"]`),
    ).toHaveLength(2);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
    expect(presentFixture(container).textContent).toContain('memo.png');
    expect(presentFixture(container).textContent).toContain('diagram.webp');
    expect(presentFixture(container).textContent).toContain('Queued for analysis');
    expect(findGenerateQuestionsButton()).toBeTruthy();
  });

  it('queues valid docs and photos from a mixed upload selection and skips unsupported files', async () => {
    const validPng = new File(['photo-one'], 'memo.png', { type: 'image/png' });
    const validPdf = new File(['doc-one'], 'notes.pdf', { type: 'application/pdf' });
    const validGif = new File(['photo-two'], 'diagram.gif', { type: 'image/gif' });
    const invalidSvg = new File(['not-supported'], 'vector.svg', { type: 'image/svg+xml' });

    await renderSubject(
      <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
    );

    addAdditionalPhoto([validPng, validPdf, validGif, invalidSvg]);

    expect(getPhotoCards()).toHaveLength(2);
    expect(presentFixture(container).textContent).toContain(
      'Skipped 2 unsupported files. Use md, txt, csv, json, png, jpg, jpeg, webp, or gif.',
    );
    expect(presentFixture(container).textContent).toContain('memo.png');
    expect(presentFixture(container).textContent).toContain('diagram.gif');
    expect(presentFixture(container).textContent).toContain('notes.pdf');
  });

  it('does not expose inline photo analysis while a queued photo is not ready', async () => {
    await renderSubject(
      <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
    );

    addAdditionalPhoto();

    const photoCard = getPhotoCardByName('memo.png');
    const sourceId = getPhotoSourceId(photoCard);

    expect(photoCard).toBeTruthy();
    expect(presentFixture(photoCard).textContent).toContain('Queued for analysis');
    expect(getPhotoAnalysisToggleBySourceId(sourceId)).toBeNull();
    expect(getPhotoAnalysisBodyBySourceId(sourceId)).toBeNull();
  });

  it('uses simplified section headings in the generator surface', async () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });

    await act(async () => {
      const urlInput = presentFixture(container).querySelector<HTMLInputElement>(
        'input[type="url"][placeholder="Add URL"]',
      );
      presentFixture(
        presentFixture(Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')).set,
      ).call(urlInput, 'https://example.com/seed-source');
      presentFixture(urlInput).dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      const addButton = presentFixture(container).querySelector<HTMLButtonElement>('button[title="Add URL"]');
      presentFixture(addButton).click();
    });
    setAudioInputValue('Question-generation context for the simplified authoring sections.');

    const sectionHeadings = Array.from(presentFixture(container).querySelectorAll('h3')).map((node) =>
      presentFixture(node.textContent).trim(),
    );
    expect(sectionHeadings).toContain('Types');
    expect(sectionHeadings).not.toContain('Content');
    expect(sectionHeadings).not.toContain('Question Types');

    const anyHeading = Array.from(presentFixture(container).querySelectorAll('h1, h2, h3, h4, h5, h6')).map((node) =>
      presentFixture(node.textContent).trim(),
    );
    expect(anyHeading).not.toContain('Content');
    expect(anyHeading).not.toContain('Question Types');
    expect(anyHeading).not.toContain('Additional Context (URL / File)');

    const form = presentFixture(container).querySelector<HTMLFormElement>('form');
    const addSourceControls = presentFixture(form).querySelector(`[class*="addSourceControls"]`);
    expect(addSourceControls).toBeTruthy();
    const additionalContextSection = presentFixture(form).querySelector(`[class*="additionalContextSection"]`);
    expect(additionalContextSection).toBeTruthy();
    expect(presentFixture(additionalContextSection).contains(addSourceControls)).toBe(false);
  });

  it('shows question configuration only when the text box has content', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });

    expect(
      Array.from(presentFixture(container).querySelectorAll('h3')).some(
        (node) => presentFixture(node.textContent).trim() === 'Types',
      ),
    ).toBe(false);
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}"]`),
    ).toBeNull();

    setAudioInputValue('   ');

    expect(
      Array.from(presentFixture(container).querySelectorAll('h3')).some(
        (node) => presentFixture(node.textContent).trim() === 'Types',
      ),
    ).toBe(false);
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}"]`),
    ).toBeNull();

    setAudioInputValue('Context that should reveal question configuration.');

    expect(
      Array.from(presentFixture(container).querySelectorAll('h3')).some(
        (node) => presentFixture(node.textContent).trim() === 'Types',
      ),
    ).toBe(true);
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}"]`),
    ).toBeTruthy();

    setAudioInputValue('');

    expect(
      Array.from(presentFixture(container).querySelectorAll('h3')).some(
        (node) => presentFixture(node.textContent).trim() === 'Types',
      ),
    ).toBe(false);
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}"]`),
    ).toBeNull();
  });

  it('shows a visual preview for every question type after text is entered', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });
    setAudioInputValue('Context that should reveal all question-type previews.');

    const typeCards = Array.from(presentFixture(container).querySelectorAll(`[class*="typeButton"]`));
    const cardFor = (title: string) => typeCards.find((card) => presentFixture(card.textContent).includes(title));

    expect(presentFixture(cardFor('Binary')).textContent).toContain('Agree');
    expect(presentFixture(cardFor('Multichoice')).textContent).toContain('Opt 1');
    expect(presentFixture(cardFor('Rating')).textContent).toContain('1');
    expect(presentFixture(cardFor('Rating')).textContent).toContain('10');
    expect(presentFixture(cardFor('Freeform')).textContent).toContain('Write an answer...');
  });

  it('shows the question count readout with the default value', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });
    setAudioInputValue('Context that should reveal the default question count.');

    expect(
      presentFixture(
        presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}"]`),
      ).textContent,
    ).toBe('10');
    expect(presentFixture(container).textContent).toContain('# Questions');
    expect(presentFixture(container).textContent).not.toContain('Number of Questions');
  });

  it('decrements the question count by five and clamps at five', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });
    setAudioInputValue('Context that should reveal the decrement controls.');

    const countValue = () =>
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}"]`);
    const decrementButton = presentFixture(container).querySelector<HTMLButtonElement>(
      `[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_DECREMENT}"]`,
    );

    expect(presentFixture(countValue()).textContent).toBe('10');
    expect(presentFixture(decrementButton).disabled).toBe(false);

    toggleCheckbox(htmlFixture(presentFixture(decrementButton)));
    expect(presentFixture(countValue()).textContent).toBe('5');
    expect(presentFixture(decrementButton).disabled).toBe(true);

    toggleCheckbox(htmlFixture(presentFixture(decrementButton)));
    expect(presentFixture(countValue()).textContent).toBe('5');
  });

  it('increments the question count by five and clamps at fifty', () => {
    act(() => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });
    setAudioInputValue('Context that should reveal the increment controls.');

    const countValue = () =>
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}"]`);
    const incrementButton = presentFixture(container).querySelector<HTMLButtonElement>(
      `[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_INCREMENT}"]`,
    );

    for (let index = 0; index < 8; index += 1) {
      toggleCheckbox(htmlFixture(presentFixture(incrementButton)));
    }

    expect(presentFixture(countValue()).textContent).toBe('50');
    expect(presentFixture(incrementButton).disabled).toBe(true);

    toggleCheckbox(htmlFixture(presentFixture(incrementButton)));
    expect(presentFixture(countValue()).textContent).toBe('50');
  });

  it('passes the adjusted question count through to the AI prompt on submit', async () => {
    mockCallAI.mockResolvedValue(
      JSON.stringify({
        surveyTitle: 'Adjusted Count Survey',
        questions: buildAiQuestions(15),
      }),
    );

    await renderSubject(
      <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
    );

    setAudioInputValue('This database tool content is comfortably longer than fifty characters for generation.');
    toggleCheckbox(
      htmlFixture(
        presentFixture(
          presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_INCREMENT}"]`),
        ),
      ),
    );

    const form = presentFixture(container).querySelector<HTMLFormElement>('form');
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(mockCallAI).toHaveBeenCalledTimes(1);
    expect(
      presentFixture(
        presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}"]`),
      ).textContent,
    ).toBe('15');
    expect(mockCallAI.mock.calls[0][0]).toMatch(/Write at most 15 questions/);
  });

  it('uses webpage source type when only additional URL sources are provided', async () => {
    mockProcessAdditionalSources.mockResolvedValue({
      text: 'This is extracted webpage content from additional sources only, and it is long enough to pass validation.',
      extractedCharacters:
        'This is extracted webpage content from additional sources only, and it is long enough to pass validation.'
          .length,
      skipped: [],
    });
    mockCallAI.mockResolvedValue(
      JSON.stringify({
        surveyTitle: 'URL Source Survey',
        questions: [
          {
            prompt: 'Should this be treated as webpage content?',
            questionType: 'binary',
            tags: ['webpage'],
          },
        ],
      }),
    );

    await act(async () => {
      presentFixture(root).render(
        <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
      );
    });

    const urlInput = presentFixture(container).querySelector<HTMLInputElement>('input[placeholder="Add URL"]');
    act(() => {
      const setValue = presentFixture(Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')).set;
      presentFixture(setValue).call(urlInput, 'https://example.com/article');
      presentFixture(urlInput).dispatchEvent(new Event('input', { bubbles: true }));
    });

    const addUrlButton = presentFixture(container).querySelector<HTMLButtonElement>('button[title="Add URL"]');
    await act(async () => {
      presentFixture(addUrlButton).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(presentFixture(container).textContent).toContain('[url]');

    const form = presentFixture(container).querySelector<HTMLFormElement>('form');
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(mockProcessAdditionalSources).toHaveBeenCalledTimes(1);
    expect(mockFetchContentFromURL).not.toHaveBeenCalled();
    expect(mockCallAI).toHaveBeenCalledTimes(1);
    expect(mockCallAI.mock.calls[0][0]).toMatch(/Source type: webpage\./);
  });
  it('rejects a PDF alone with an actionable message and no model call', async () => {
    await renderSubject(
      <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
    );
    addAdditionalPhoto([new File(['PDF_BINARY_MARKER'], 'memo.pdf', { type: 'application/pdf' })]);
    expect(presentFixture(container).textContent).toContain('memo.pdf');
    expect(presentFixture(container).textContent).toMatch(/unsupported|cannot extract/i);
    expect(presentFixture(container).textContent).toMatch(/txt|paste/i);
    expect(findGenerateQuestionsButton()).toBeUndefined();
    expect(mockCallAI).not.toHaveBeenCalled();
  });

  it.each([true, false])('generates only from extracted TXT text with mixed PDF=%s', async (includePdf) => {
    const { processAdditionalSources } = jest.requireActual<typeof import('../../../utilities/ai/aiClientSourceFetch')>(
      '../../../utilities/ai/aiClientSourceFetch',
    );
    mockProcessAdditionalSources.mockImplementation(processAdditionalSources);
    mockCallAI.mockResolvedValue(JSON.stringify({ questions: buildAiQuestions(5) }));
    await renderSubject(
      <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
    );
    const text = 'TXT_CONTENT_MARKER useful source notes long enough for question generation.';
    addAdditionalPhoto([
      ...(includePdf ? [new File(['PDF_BINARY_MARKER'], 'memo.pdf', { type: 'application/pdf' })] : []),
      new File([text], 'notes.txt', { type: 'text/plain' }),
    ]);
    if (includePdf) {
      expect(presentFixture(container).textContent).toContain('memo.pdf');
      expect(presentFixture(container).textContent).toContain('Skipped');
    }
    await act(async () => {
      presentFixture(presentFixture(container).querySelector<HTMLFormElement>('form')).dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(mockCallAI).toHaveBeenCalledTimes(1);
    expect(mockCallAI.mock.calls[0][0]).toContain(text);
    expect(mockCallAI.mock.calls[0][0]).not.toMatch(/PDF_BINARY_MARKER|memo.pdf|not currently supported/);
    expect(presentFixture(presentFixture(container).textContent).includes('memo.pdf')).toBe(includePdf);
    expect(presentFixture(presentFixture(container).textContent).includes('Skipped')).toBe(includePdf);
  });

  it('does not count source headings toward minimum extracted text', async () => {
    const { processAdditionalSources } = jest.requireActual<typeof import('../../../utilities/ai/aiClientSourceFetch')>(
      '../../../utilities/ai/aiClientSourceFetch',
    );
    mockProcessAdditionalSources.mockImplementation(processAdditionalSources);
    await renderSubject(
      <AudioSurveyGenerator provider={{}} network={{}} account="0x123" loginComplete toggleLoginModal={jest.fn()} />,
    );
    addAdditionalPhoto([new File(['short'], 'a-very-long-source-name-which-would-pass-fifty-characters.txt')]);
    await act(async () => {
      presentFixture(presentFixture(container).querySelector<HTMLFormElement>('form')).dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(mockCallAI).not.toHaveBeenCalled();
    expect(presentFixture(container).textContent).toContain('min 50');
  });
});
