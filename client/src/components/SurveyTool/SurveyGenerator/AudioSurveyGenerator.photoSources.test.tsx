import { htmlFixture } from './AudioSurveyGenerator.dom.testUtils';
import { presentFixture } from '../../../utilities/web3/web3.testUtils';
import {
  React,
  act,
  AudioSurveyGenerator,
  E2E_TESTIDS,
  container,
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
  addAdditionalFile,
  addAdditionalUrl,
  renderSubject,
  makeSessionConfig,
  mockCallAI,
  mockProcessAdditionalSources,
  mockAnalyzePhotoForQuestionGeneration,
  mockUploadDocLibraryFile,
  mockFetchImageFromURL,
  setupAudioSurveyGeneratorTestLifecycle,
} from './AudioSurveyGenerator.testUtils';

describe('AudioSurveyGenerator photo and extra source handling', () => {
  setupAudioSurveyGeneratorTestLifecycle();

  it('keeps selection-time rejections visible when generation starts', async () => {
    await renderSubject(<AudioSurveyGenerator activeSessionSlug="edge" sessionConfig={makeSessionConfig()} />);
    addAdditionalPhoto(new File(['fixture'], 'memo.pdf', { type: 'application/pdf' }));
    setAudioInputValue('A long discussion about shared priorities and practical ways to improve public decisions.');
    expect(presentFixture(container).textContent).toContain('Skipped: memo.pdf');
    mockCallAI.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      presentFixture(presentFixture(container).querySelector<HTMLFormElement>('form')).dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockCallAI).toHaveBeenCalled();
    expect(presentFixture(container).textContent).toContain('Skipped: memo.pdf');
  });

  it('repeats a selection-time rejection for the next generation only', async () => {
    await renderSubject(<AudioSurveyGenerator activeSessionSlug="edge" sessionConfig={makeSessionConfig()} />);
    addAdditionalPhoto(new File(['fixture'], 'memo.pdf', { type: 'application/pdf' }));
    setAudioInputValue('A long discussion about shared priorities and practical ways to improve public decisions.');
    const form = presentFixture(container).querySelector<HTMLFormElement>('form');
    mockCallAI.mockRejectedValueOnce(new Error('Provider unavailable.'));
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(presentFixture(container).textContent).toContain('Skipped: memo.pdf');

    mockCallAI.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(mockCallAI).toHaveBeenCalledTimes(2);
    expect(presentFixture(container).textContent).not.toContain('Skipped: memo.pdf');
  });

  it('leaves a selection-time rejection out of generation once the sources change', async () => {
    await renderSubject(<AudioSurveyGenerator activeSessionSlug="edge" sessionConfig={makeSessionConfig()} />);
    addAdditionalPhoto(new File(['fixture'], 'memo.pdf', { type: 'application/pdf' }));
    expect(presentFixture(container).textContent).toContain('Skipped: memo.pdf');
    addAdditionalFile(new File(['notes'], 'memo.txt', { type: 'text/plain' }));
    setAudioInputValue('A long discussion about shared priorities and practical ways to improve public decisions.');
    mockProcessAdditionalSources.mockResolvedValueOnce({
      text: 'Notes from the memo about shared priorities.',
      extractedCharacters: 44,
      skipped: [],
    });
    mockCallAI.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      presentFixture(presentFixture(container).querySelector<HTMLFormElement>('form')).dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    expect(mockCallAI).toHaveBeenCalled();
    expect(presentFixture(container).textContent).not.toContain('Skipped: memo.pdf');
  });

  it('clears source warnings when a new generation successfully reads the source', async () => {
    mockProcessAdditionalSources.mockResolvedValueOnce({
      text: '',
      extractedCharacters: 0,
      skipped: [{ name: 'Retry source', reason: 'Temporarily unreadable' }],
    });
    mockCallAI.mockResolvedValueOnce(
      JSON.stringify({ questions: [{ prompt: 'Choose a shared priority?', questionType: 'binary' }] }),
    );
    await renderSubject(<AudioSurveyGenerator activeSessionSlug="edge" sessionConfig={makeSessionConfig()} />);
    await addAdditionalUrl();
    const form = presentFixture(container).querySelector<HTMLFormElement>('form');
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(presentFixture(container).textContent).toContain('Skipped Retry source: Temporarily unreadable');
    mockProcessAdditionalSources.mockResolvedValueOnce({
      text: 'A readable source about public decision making and shared priorities.',
      extractedCharacters: 70,
      skipped: [],
    });
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(mockProcessAdditionalSources).toHaveBeenCalledTimes(2);
    expect(mockCallAI).toHaveBeenCalledTimes(1);
    expect(presentFixture(container).textContent).not.toContain('Skipped Retry source: Temporarily unreadable');
  });

  it('blocks question generation when photo analysis is unsupported by the configured AI provider or model', async () => {
    mockAnalyzePhotoForQuestionGeneration.mockRejectedValueOnce(
      new Error('Photo analysis requires a vision-capable OpenAI, Anthropic, or OpenRouter model.'),
    );

    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="edge"
        sessionConfig={makeSessionConfig()}
      />,
    );

    addAdditionalPhoto();

    const form = presentFixture(container).querySelector<HTMLFormElement>('form');
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(mockAnalyzePhotoForQuestionGeneration).toHaveBeenCalledTimes(1);
    expect(mockCallAI).not.toHaveBeenCalled();
    expect(mockUploadDocLibraryFile).not.toHaveBeenCalled();
    expect(presentFixture(container).textContent).toContain(
      'Photo analysis requires a vision-capable OpenAI, Anthropic, or OpenRouter model.',
    );
    expect(presentFixture(container).textContent).toContain('Photo analysis failed for memo.png');
  });

  it('injects successful photo analysis into the question-generation prompt without calling generic file processing', async () => {
    const photo = new File(['photo-source'], 'whiteboard.png', { type: 'image/png' });
    mockAnalyzePhotoForQuestionGeneration.mockResolvedValueOnce({
      text: 'This screenshot shows a policy whiteboard with three budget scenarios, two risk warnings, and a recommendation to phase in disclosure requirements over six months.',
    });
    mockCallAI.mockResolvedValue(
      JSON.stringify({
        surveyTitle: 'Photo Survey',
        questions: [
          {
            prompt: 'Should the phased disclosure plan move forward?',
            questionType: 'binary',
            tags: ['photo'],
          },
        ],
      }),
    );

    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="edge"
        sessionConfig={makeSessionConfig()}
      />,
    );

    addAdditionalPhoto(photo);

    const form = presentFixture(container).querySelector<HTMLFormElement>('form');
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(mockAnalyzePhotoForQuestionGeneration).toHaveBeenCalledWith(
      photo,
      expect.objectContaining({
        sessionSlug: 'edge',
      }),
    );
    expect(mockProcessAdditionalSources).not.toHaveBeenCalled();
    expect(mockCallAI).toHaveBeenCalledTimes(1);
    expect(mockCallAI.mock.calls[0][0]).toContain('Photo Source: whiteboard.png');
    expect(mockCallAI.mock.calls[0][0]).toContain('phase in disclosure requirements over six months');
    expect(presentFixture(container).textContent).toContain('Analysis complete');
    expect(presentFixture(container).textContent).not.toContain('Analysis ready');
  });

  it('expands and collapses inline photo analysis from the Analysis complete toggle', async () => {
    const photo = new File(['photo-source'], 'whiteboard.png', { type: 'image/png' });
    mockAnalyzePhotoForQuestionGeneration.mockResolvedValueOnce({
      text: 'This screenshot shows a policy whiteboard with three budget scenarios, two risk warnings, and a recommendation to phase in disclosure requirements over six months.',
    });
    mockCallAI.mockResolvedValue(
      JSON.stringify({
        surveyTitle: 'Photo Survey',
        questions: [
          {
            prompt: 'Should the phased disclosure plan move forward?',
            questionType: 'binary',
            tags: ['photo'],
          },
        ],
      }),
    );

    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="edge"
        sessionConfig={makeSessionConfig()}
      />,
    );

    addAdditionalPhoto(photo);

    const form = presentFixture(container).querySelector<HTMLFormElement>('form');
    await act(async () => {
      presentFixture(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const photoCard = getPhotoCardByName('whiteboard.png');
    const sourceId = getPhotoSourceId(photoCard);
    const analysisToggle = getPhotoAnalysisToggleBySourceId(sourceId);

    expect(analysisToggle).toBeTruthy();
    expect(presentFixture(analysisToggle).textContent).toContain('Analysis complete');
    expect(presentFixture(analysisToggle).getAttribute('aria-expanded')).toBe('false');
    expect(getPhotoAnalysisBodyBySourceId(sourceId)).toBeNull();

    toggleCheckbox(htmlFixture(presentFixture(analysisToggle)));
    expect(presentFixture(getPhotoAnalysisToggleBySourceId(sourceId)).getAttribute('aria-expanded')).toBe('true');
    expect(presentFixture(getPhotoAnalysisBodyBySourceId(sourceId)).textContent).toContain(
      'phase in disclosure requirements over six months',
    );

    toggleCheckbox(htmlFixture(presentFixture(getPhotoAnalysisToggleBySourceId(sourceId))));
    expect(presentFixture(getPhotoAnalysisToggleBySourceId(sourceId)).getAttribute('aria-expanded')).toBe('false');
    expect(getPhotoAnalysisBodyBySourceId(sourceId)).toBeNull();
  });

  it('hides the session-context checkbox until a file or URL source is present', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="edge"
        sessionConfig={makeSessionConfig()}
      />,
    );

    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE}"]`),
    ).toBeNull();
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_ADD_LIBRARY_BUTTON}"]`),
    ).toBeNull();

    setInputValue('input[placeholder="Add URL"]', 'https://example.com/source');

    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE}"]`),
    ).toBeTruthy();
    expect(presentFixture(container).textContent).toContain('Add to Edge Session when generating questions');
    expect(presentFixture(container).textContent).not.toContain('Session Doc Library');
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_ADD_LIBRARY_BUTTON}"]`),
    ).toBeTruthy();
    expect(presentFixture(container).textContent).toContain('Add to Edge Session');

    await act(async () => {
      presentFixture(
        presentFixture(container).querySelector<HTMLButtonElement>('button[title="Add URL"]'),
      ).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE}"]`),
    ).toBeTruthy();
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_ADD_LIBRARY_BUTTON}"]`),
    ).toBeTruthy();
  });

  it('queues image URLs through the shared Add URL field', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    mockFetchImageFromURL.mockResolvedValueOnce(new File(['remote-image'], 'remote_image.png', { type: 'image/png' }));
    setInputValue('input[placeholder="Add URL"]', 'https://example.com/context.png');

    await act(async () => {
      presentFixture(
        presentFixture(container).querySelector<HTMLButtonElement>('button[title="Add URL"]'),
      ).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(mockFetchImageFromURL).toHaveBeenCalledWith('https://example.com/context.png');
    expect(getPhotoCards()).toHaveLength(1);
    expect(presentFixture(container).textContent).toContain('remote_image.png');
  });

  it('keeps unsupported fetched image subtypes as URL sources', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    mockFetchImageFromURL.mockResolvedValueOnce(
      new File(['remote-svg'], 'remote_image.svg', { type: 'image/svg+xml' }),
    );
    setInputValue('input[placeholder="Add URL"]', 'https://example.com/context.png');

    await act(async () => {
      presentFixture(
        presentFixture(container).querySelector<HTMLButtonElement>('button[title="Add URL"]'),
      ).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(mockFetchImageFromURL).toHaveBeenCalledWith('https://example.com/context.png');
    expect(getPhotoCards()).toHaveLength(0);
    expect(presentFixture(container).textContent).toContain('[url]');
    expect(presentFixture(container).textContent).toContain('https://example.com/context.png');
    expect(presentFixture(container).textContent).not.toContain('unsupported photo');
    expect(
      presentFixture(presentFixture(container).querySelector<HTMLInputElement>('input[placeholder="Add URL"]')).value,
    ).toBe('');
  });

  it('adds extensionless URLs directly without speculative image fetches', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    setInputValue('input[placeholder="Add URL"]', 'https://example.com/assets/render?id=123');

    await act(async () => {
      presentFixture(
        presentFixture(container).querySelector<HTMLButtonElement>('button[title="Add URL"]'),
      ).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(mockFetchImageFromURL).not.toHaveBeenCalled();
    expect(getPhotoCards()).toHaveLength(0);
    expect(presentFixture(container).textContent).toContain('[url]');
    expect(presentFixture(container).textContent).toContain('https://example.com/assets/render?id=123');
  });

  it('does not download ordinary article URLs through the image worker', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    setInputValue('input[placeholder="Add URL"]', 'https://example.com/articles/policy-context');

    await act(async () => {
      presentFixture(
        presentFixture(container).querySelector<HTMLButtonElement>('button[title="Add URL"]'),
      ).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(mockFetchImageFromURL).not.toHaveBeenCalled();
    expect(getPhotoCards()).toHaveLength(0);
    expect(presentFixture(container).textContent).toContain('[url]');
    expect(presentFixture(container).textContent).toContain('https://example.com/articles/policy-context');
  });

  it('keeps Add mode on a single URL entry path', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    expect(presentFixture(container).querySelectorAll<HTMLInputElement>('input[placeholder="Add URL"]')).toHaveLength(
      1,
    );
    expect(
      Array.from(presentFixture(container).querySelectorAll<HTMLButtonElement>('button')).filter(
        (node) => presentFixture(node.textContent).trim() === 'URL',
      ),
    ).toHaveLength(0);
  });

  it('embeds paste and upload controls at the trailing end of the Add URL field', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    const urlInput = presentFixture(container).querySelector<HTMLInputElement>('input[placeholder="Add URL"]');
    const urlControl = presentFixture(urlInput).parentElement;
    const chooser = presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_IMAGE_CHOOSER}"]`);
    const pasteButton = presentFixture(container).querySelector<HTMLButtonElement>(
      `[data-testid="${E2E_TESTIDS.DATABASE_IMAGE_PASTE}"]`,
    );
    const uploadButton = presentFixture(container).querySelector<HTMLButtonElement>(
      `[data-testid="${E2E_TESTIDS.DATABASE_IMAGE_UPLOAD}"]`,
    );
    const addButton = presentFixture(container).querySelector<HTMLButtonElement>('button[title="Add URL"]');

    expect(presentFixture(chooser).parentElement).toBe(urlControl);
    expect(urlControl).toContainElement(pasteButton);
    expect(urlControl).toContainElement(uploadButton);
    expect(presentFixture(urlControl).lastElementChild).toBe(addButton);
  });

  it('shows the title field only after an uploaded file source is queued', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    expect(presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_TITLE_INPUT}"]`)).toBeNull();

    addAdditionalPhoto(new File(['photo-source'], 'briefing.jpeg', { type: 'image/jpeg' }));

    expect(presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_TITLE_INPUT}"]`)).toBeTruthy();
  });

  it('accepts both docs and jpeg images in the shared upload chooser', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
      />,
    );

    const fileInput = presentFixture(container).querySelector(
      `[data-testid="${E2E_TESTIDS.DATABASE_IMAGE_FILE_INPUT}"]`,
    );
    expect(presentFixture(fileInput).getAttribute('accept')).not.toContain('.pdf');
    expect(presentFixture(fileInput).getAttribute('accept')).not.toContain('.ppt');
    expect(presentFixture(fileInput).getAttribute('accept')).toContain('.txt');
    expect(presentFixture(fileInput).getAttribute('accept')).toContain('.jpeg');
    expect(presentFixture(fileInput).getAttribute('accept')).toContain('.jpg');
  });

  it('does not expose direct session-context upload controls for pasted text-only input', async () => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{ request: jest.fn() }}
        network={{ id: 84532 }}
        account="0x123"
        loginComplete
        toggleLoginModal={jest.fn()}
        activeSessionSlug="edge"
        sessionConfig={makeSessionConfig({
          sessionId: '0xSessionToken',
          sessionIdHex: `0x${'8'.repeat(32)}`,
        })}
      />,
    );

    expect(presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_TITLE_INPUT}"]`)).toBeNull();
    setAudioInputValue(
      'These are durable context notes that should generate questions without exposing a direct context upload action.',
    );

    expect(findGenerateQuestionsButton()).toBeTruthy();
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_ADD_LIBRARY_BUTTON}"]`),
    ).toBeNull();
    expect(
      presentFixture(container).querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE}"]`),
    ).toBeNull();
    expect(presentFixture(container).textContent).not.toContain('Add to Library');
    expect(presentFixture(container).textContent).not.toContain('when generating questions');
    expect(mockUploadDocLibraryFile).not.toHaveBeenCalled();
  });
});
