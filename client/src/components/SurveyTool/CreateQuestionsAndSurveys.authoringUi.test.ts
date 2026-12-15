import { createElement } from 'react';
import { render, screen } from '@testing-library/react';
import {
  E2E_TESTIDS,
  REGISTRY_CACHE_KEY,
  arweaveClient,
  cacheScripts,
  collectTreeNodes,
  contractScripts,
  cryptoUtils,
  getChainById,
  getDefaultHttpRpc,
  makeInstance,
  nodeHasClassName,
  normalizeArweaveUrl,
  peekCacheSyncMock,
  renderToStaticMarkup,
  resourceKeys,
  sessionRegistryStore,
  sessionRegistryUtils,
  subscribeCacheUpdatesMock,
  treeHasText,
  writeCacheOptimisticMock,
  hasSubmittedResourcesInManagedCache,
  readManagedCacheSnapshot,
  sanitizeDocumentUrls,
  selectManagedNetBucketSnapshot,
} from './CreateQuestionsAndSurveys.cacheTestUtils';
import * as aiClient from '../../utilities/ai/aiClient';

type RenderTreeNode = {
  props: Record<string, unknown>;
  type?: unknown;
};

const asRenderTreeNode = (node: unknown): RenderTreeNode => node as RenderTreeNode;
const clickTreeNode = (node: unknown): void => {
  (asRenderTreeNode(node).props.onClick as () => void)?.();
};
const changeTreeNode = (node: unknown, value: string): void => {
  (asRenderTreeNode(node).props.onChange as (event: { target: { value: string } }) => void)?.({ target: { value } });
};

describe('CreateQuestionsAndSurveys managed cache reads', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    try {
      delete (globalThis as any).CE_ARWEAVE_GATEWAY_URL;
    } catch (_) {}
    try {
      delete (globalThis as any).CE_ARWEAVE_AR_IO_URL;
    } catch (_) {}
    try {
      delete (globalThis as any).CE_ARWEAVE_DIRECT_TO_AR_IO;
    } catch (_) {}
  });

  it('generates question tags through the selected session AI settings', async () => {
    const call = jest.spyOn(aiClient, 'callAI').mockResolvedValue('{"tags":["local planning","participation"]}');
    const instance = makeInstance({ activeSessionSlug: 'fixture' });
    const save = jest.spyOn(instance, 'saveToLocalStorage').mockImplementation(() => {});
    instance.setState({
      questions: [{ id: 'q1', type: 'freeform', prompt: 'How should decisions be made?', tags: [] }],
    });
    await instance.suggestTagsForQuestion(0);
    expect(call).toHaveBeenCalledWith(
      expect.stringContaining('How should decisions be made?'),
      expect.objectContaining({ sessionSlug: 'fixture', taskType: 'categorize' }),
    );
    const options = call.mock.calls[0][1] as Record<string, unknown>;
    expect(options).not.toHaveProperty('model');
    expect(options).not.toHaveProperty('tools');
    expect(instance.state.questions).toEqual([
      expect.objectContaining({ tags: ['local planning', 'participation'], isGeneratingTags: false }),
    ]);
    expect(save).toHaveBeenCalled();
  });

  const pendingTags = () => {
    let resolve!: (value: string) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<string>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };
  const tagDraft = () => {
    const instance = makeInstance();
    jest.spyOn(instance, 'saveToLocalStorage').mockImplementation(() => {});
    jest.spyOn(instance, 'updateSurveyHash').mockImplementation(() => {});
    jest.spyOn(window, 'alert').mockImplementation(() => {});
    instance.setState({
      showAutoTool: false,
      isStandaloneQuestion: true,
      questions: [
        { id: 'q1', uiKey: 'row-one', type: 'freeform', prompt: 'First question?', tags: ['first'] },
        { id: 'q2', uiKey: 'row-two', type: 'freeform', prompt: 'Second question?', tags: ['second'] },
      ],
    });
    return instance;
  };
  const expectTagSubmitEnabled = (instance: ReturnType<typeof makeInstance>) => {
    const [submit] = collectTreeNodes(
      instance.render(),
      (node) => node.props?.['data-testid'] === E2E_TESTIDS.CREATE_SUBMIT,
    );
    expect(asRenderTreeNode(submit).props.disabled).toBe(false);
  };
  it.each([
    [0, false],
    [1, false],
    [0, true],
    [1, true],
  ] as const)(
    'tag request for row %s remains with its question after removal (failure=%s)',
    async (requestIndex, fails) => {
      const pending = pendingTags();
      jest.spyOn(aiClient, 'callAI').mockReturnValue(pending.promise);
      const instance = tagDraft();
      const run = instance.suggestTagsForQuestion(requestIndex);
      instance.removeQuestion(0);
      if (fails) pending.reject(new Error('model failed'));
      else pending.resolve('{"tags":["own-result"]}');
      await run;
      expect(instance.state.questions).toHaveLength(1);
      expect(instance.state.questions[0]).toMatchObject({
        id: 'q2',
        prompt: 'Second question?',
        tags: requestIndex === 1 && !fails ? ['own-result'] : ['second'],
      });
      expect(instance.state.questions[0].isGeneratingTags).not.toBe(true);
      expectTagSubmitEnabled(instance);
    },
  );
  it('saves editable draft content without prior publication or hydration status', () => {
    const instance = tagDraft();
    Object.assign(instance.state, {
      lastSubmittedSurveyId: 'published-survey',
      lastSubmittedSurveyArweaveTxId: 'published-transaction',
      cacheLoaded: true,
    });
    const draft = JSON.parse(instance.serializeUnfinishedSurveyDraft());
    expect(draft.questions[0].prompt).toBe('First question?');
    for (const key of ['lastSubmittedSurveyId', 'lastSubmittedSurveyArweaveTxId', 'cacheLoaded']) {
      expect(draft).not.toHaveProperty(key);
    }
  });

  it('never stores an in-progress tag request in a draft', async () => {
    const pending = pendingTags();
    jest.spyOn(aiClient, 'callAI').mockReturnValue(pending.promise);
    const instance = tagDraft();
    const run = instance.suggestTagsForQuestion(0);
    try {
      expect(instance.state.questions[0].isGeneratingTags).toBe(true);
      expect(JSON.parse(instance.serializeUnfinishedSurveyDraft()).questions[0]).not.toHaveProperty('isGeneratingTags');
    } finally {
      pending.resolve('{"tags":["generated"]}');
      await run;
    }
  });

  it('keeps tags entered while a tag request is pending', async () => {
    const pending = pendingTags();
    jest.spyOn(aiClient, 'callAI').mockReturnValue(pending.promise);
    const instance = tagDraft();
    const run = instance.suggestTagsForQuestion(0);
    instance.handleCurrentTagInputChange(0, 'typed-while-pending');
    instance.processTagInput(0);
    pending.resolve('{"tags":["generated"]}');
    await run;
    expect(instance.state.questions[0].tags).toEqual(['generated', 'typed-while-pending']);
    expectTagSubmitEnabled(instance);
  });

  it('keeps a tag removed while a tag request is pending removed', async () => {
    const pending = pendingTags();
    jest.spyOn(aiClient, 'callAI').mockReturnValue(pending.promise);
    const instance = tagDraft();
    const run = instance.suggestTagsForQuestion(0);
    instance.removeTagFromQuestion(0, 0);
    pending.resolve('{"tags":["first","generated"]}');
    await run;
    expect(instance.state.questions[0].tags).toEqual(['generated']);
    expect(instance.state.questions[0].aiGeneratedTagsFromSource).toEqual(['first', 'generated']);
  });

  it('editing a question discards pending tags and releases its busy state', async () => {
    const pending = pendingTags();
    jest.spyOn(aiClient, 'callAI').mockReturnValue(pending.promise);
    const instance = tagDraft();
    const run = instance.suggestTagsForQuestion(0);
    instance.handleQuestionChange(0, 'prompt', 'Edited first question?');
    pending.resolve('{"tags":["stale"]}');
    await run;
    expect(instance.state.questions[0]).toMatchObject({ prompt: 'Edited first question?', tags: ['first'] });
    expect(instance.state.questions[0].isGeneratingTags).not.toBe(true);
    expectTagSubmitEnabled(instance);
  });
  it('an older tag generation cannot clear a newer request after editing back to the same text', async () => {
    const first = pendingTags();
    const second = pendingTags();
    jest.spyOn(aiClient, 'callAI').mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const instance = tagDraft();
    instance.handleQuestionChange(0, 'prompt', 'Original question?');
    const firstRun = instance.suggestTagsForQuestion(0);
    instance.handleQuestionChange(0, 'prompt', 'Edited question?');
    instance.handleQuestionChange(0, 'prompt', 'Original question?');
    const secondRun = instance.suggestTagsForQuestion(0);
    first.resolve('{"tags":["stale"]}');
    await firstRun;
    expect(instance.state.questions[0].isGeneratingTags).toBe(true);
    expect(instance.state.questions[0].tags).toEqual(['first']);
    second.resolve('{"tags":["current"]}');
    await secondRun;
    expect(instance.state.questions[0].tags).toEqual(['current']);
    expectTagSubmitEnabled(instance);
  });

  it('tag completion survives repeated React state-updater evaluation', async () => {
    jest.spyOn(aiClient, 'callAI').mockResolvedValue('{"tags":["current"]}');
    const instance = tagDraft();
    jest.spyOn(instance, 'setState').mockImplementation((update, callback) => {
      if (typeof update === 'function') update(instance.state, instance.props);
      const patch = typeof update === 'function' ? update(instance.state, instance.props) : update;
      if (patch && typeof patch === 'object') instance.state = { ...instance.state, ...patch };
      callback?.();
    });
    await instance.suggestTagsForQuestion(0);
    expect(instance.state.questions[0]).toMatchObject({ tags: ['current'], isGeneratingTags: false });
  });

  it('supports the Interview upload label and styling through the existing submit handler', () => {
    const instance = makeInstance({
      interviewQuestionReview: true,
      questionSubmitLabel: 'Upload Questions',
      submitClassName: 'interviewSubmit',
    });
    instance.setState({
      isStandaloneQuestion: true,
      showAutoTool: false,
      questions: [{ id: 'q1', type: 'freeform', prompt: 'Which AI impact matters?' }],
    });
    const buttons = collectTreeNodes(
      instance.render(),
      (node) => node?.props?.['data-testid'] === E2E_TESTIDS.CREATE_SUBMIT,
    );
    expect(buttons).toHaveLength(1);
    expect(treeHasText(buttons[0], 'Upload Questions')).toBe(true);
    expect(nodeHasClassName(buttons[0], 'interviewSubmit')).toBe(true);
    expect(buttons[0]).toHaveProperty('props.onClick', instance.handleSubmitButtonClick);
    const tree = instance.render();
    expect(treeHasText(tree, 'Choose Question Type')).toBe(false);
    expect(collectTreeNodes(tree, (node) => nodeHasClassName(node, 'modeHeader'))).toHaveLength(0);
    expect(collectTreeNodes(tree, (node) => node?.props?.['aria-label'] === 'Add tag')).toHaveLength(1);
    expect(
      collectTreeNodes(tree, (node) => node?.props?.['data-testid'] === E2E_TESTIDS.CREATE_QUESTION_TAG_INPUT),
    ).toHaveLength(0);
  });

  it('marks a drafted choice question Pick one or Pick any, as the draft says', () => {
    const draft = (prompt: string, singleSelect?: boolean) => ({
      type: 'multichoice',
      prompt,
      options: ['Pilot', 'Full launch'],
      ...(singleSelect === undefined ? {} : { singleSelect }),
    });
    const instance = makeInstance({
      interviewQuestionReview: true,
      preformedQuestions: [draft('Which path comes first?', true), draft('Which paths are worth testing?')],
      preformedMode: 'questions',
    });
    const markup = renderToStaticMarkup(instance.render());
    // The pill ends each prompt, as on any choice question.
    const pills = [
      ...markup.matchAll(/(first|testing)\? <span class="choiceKindPill" aria-hidden="true">(Pick \w+)</g),
    ];
    expect(pills.map(([, word, pill]) => [word, pill])).toEqual([
      ['first', 'Pick one'],
      ['testing', 'Pick any'],
    ]);
  });

  it('previews the proposed rating endpoints and quadratic budget in interview review', () => {
    const scale = { min: 1, max: 5, minLabel: 'Not ready', maxLabel: 'Ready' };
    const instance = makeInstance({
      interviewQuestionReview: true,
      preformedQuestions: [
        { type: 'rating', prompt: 'How ready are you?', scale },
        { type: 'quadratic', prompt: 'Allocate support', options: ['Parks', 'Transit'], voiceCredits: 25 },
      ],
      preformedMode: 'questions',
    });
    render(instance.render());
    expect(screen.getByText('1 Not ready')).toBeInTheDocument();
    expect(screen.getByText('5 Ready')).toBeInTheDocument();
    expect(screen.getByTestId('ce-quadratic-budget')).toHaveTextContent('25 credits left');
  });

  it('shows interview suggestion type, options, and compact tag authoring while keeping review-only chrome hidden', () => {
    const instance = makeInstance({
      interviewQuestionReview: true,
      preformedQuestions: [
        {
          id: 'q-choice',
          type: 'multichoice',
          prompt: 'Which path should the group compare?',
          options: ['Pilot', 'Full launch'],
          tags: ['governance'],
        },
      ],
      preformedMode: 'questions',
    });

    const tree = instance.render();
    const markup = renderToStaticMarkup(tree);

    expect(markup).toContain('Multiple choice');
    // The card previews the answer, options included; their fields wait behind Edit.
    expect(markup).toMatch(/aria-label="Answer preview"[\s\S]*Pilot[\s\S]*Full launch/);
    expect(markup).not.toContain('Add Option');
    expect(treeHasText(tree, 'Survey')).toBe(false);
    expect(treeHasText(tree, 'from URL / Content')).toBe(false);
    expect(markup).toContain('interviewQuestionPromptEditButton');
    const promptNodes = collectTreeNodes(tree, (node) =>
      String((node as { type?: { name?: string } })?.type?.name || '').includes('InterviewSuggestedQuestionPrompt'),
    );
    expect(promptNodes).toHaveLength(1);
    expect(
      nodeHasClassName((promptNodes[0] as { props?: { actions?: unknown } })?.props?.actions, 'removeQuestionButton'),
    ).toBe(true);
    expect(
      nodeHasClassName((promptNodes[0] as { props?: { editor?: unknown } })?.props?.editor, 'optionsContainer'),
    ).toBe(true);
    expect(markup).toContain('revealTagInputButton');
    expect(markup).toContain('aria-label="Add tag"');
    expect(markup).not.toContain('tagInputGroup');
    expect(
      collectTreeNodes(tree, (node) => node?.props?.['data-testid'] === E2E_TESTIDS.CREATE_QUESTION_TAG_INPUT),
    ).toHaveLength(0);
    const revealButtons = collectTreeNodes(tree, (node) => node?.props?.['aria-label'] === 'Add tag');
    expect(revealButtons).toHaveLength(1);
    (revealButtons[0] as { props?: { onClick?: () => void } })?.props?.onClick?.();
    let activeTree = instance.render();
    expect(collectTreeNodes(activeTree, (node) => nodeHasClassName(node, 'revealTagInputButton'))).toHaveLength(0);
    expect(
      collectTreeNodes(activeTree, (node) => node?.props?.['data-testid'] === E2E_TESTIDS.CREATE_QUESTION_TAG_INPUT),
    ).toHaveLength(1);

    const preventDefault = jest.fn();
    instance.setState({ activeTagInputKey: '' });
    (
      revealButtons[0] as { props?: { onKeyDown?: (event: { key: string; preventDefault: () => void }) => void } }
    )?.props?.onKeyDown?.({ key: 'Enter', preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    activeTree = instance.render();
    expect(
      collectTreeNodes(activeTree, (node) => node?.props?.['data-testid'] === E2E_TESTIDS.CREATE_QUESTION_TAG_INPUT),
    ).toHaveLength(1);
  });

  it('appends only new Interview suggestions without undoing question edits or removals', () => {
    const original = { id: 'q1', type: 'freeform', prompt: 'Original?', tags: ['original'] };
    const removed = { id: 'q2', type: 'freeform', prompt: 'Removed?' };
    const added = { id: 'q3', type: 'freeform', prompt: 'New?', tags: ['new'] };
    const instance = makeInstance({
      interviewQuestionReview: true,
      preformedQuestions: [original, removed],
      preformedMode: 'questions',
    });
    instance.setState({ questions: [{ ...original, prompt: 'My edited question?', tags: ['manual'] }] });
    const prevProps = instance.props;
    const prevState = instance.state;
    Object.assign(instance, { props: { ...prevProps, preformedQuestions: [original, removed, added] } });
    instance.componentDidUpdate(prevProps, prevState);
    expect(instance.state.questions.map(({ id }) => id)).toEqual(['q1', 'q3']);
    expect(instance.state.questions[0]).toMatchObject({ prompt: 'My edited question?', tags: ['manual'] });
    expect(instance.state.questions[1]).toMatchObject({ prompt: 'New?', tags: ['new'] });
  });

  it('appends listening-mode preformed questions without undoing edits and removes submitted drafts', () => {
    const original = { id: 'q1', type: 'freeform', prompt: 'Original?', tags: ['original'] };
    const removed = { id: 'q2', type: 'freeform', prompt: 'Removed?' };
    const added = { id: 'q3', type: 'freeform', prompt: 'New?', tags: ['new'] };
    const instance = makeInstance({
      appendPreformedQuestions: true,
      preformedQuestions: [original, removed],
      preformedMode: 'questions',
    });
    instance.setState({
      questions: [
        { ...original, prompt: 'My edited question?', tags: ['manual'] },
        { ...removed, prompt: 'Still visible before upload?' },
      ],
      questionsAddedSuccessfully: true,
      uploadedQuestions: [{ questionId: 'q2' }],
    });
    const prevProps = instance.props;
    const prevState = instance.state;
    Object.assign(instance, { props: { ...prevProps, preformedQuestions: [original, removed, added] } });

    instance.componentDidUpdate(prevProps, prevState);

    expect(instance.state.questions.map(({ id }) => id)).toEqual(['q1', 'q3']);
    expect(instance.state.questions[0]).toMatchObject({ prompt: 'My edited question?', tags: ['manual'] });
    expect(instance.state.questions[1]).toMatchObject({ prompt: 'New?', tags: ['new'] });
  });

  it('prunes uploaded question IDs from append-mode drafts after submit success', () => {
    const instance = makeInstance({ appendPreformedQuestions: true, preformedMode: 'questions' });
    instance.setState({
      questions: [
        { id: 'q1', type: 'freeform', prompt: 'Uploaded already?' },
        { id: 'q2', type: 'freeform', prompt: 'Still a draft?' },
      ],
    });

    instance.removeUploadedQuestionDrafts([{ questionId: 'Q1' }]);

    expect(instance.state.questions.map(({ id }) => id)).toEqual(['q2']);
  });

  it('renders the survey/questions toggle immediately on initial load', () => {
    const instance = makeInstance();

    const tree = instance.render();

    expect(treeHasText(tree, 'Survey')).toBe(true);
    expect(treeHasText(tree, 'Questions')).toBe(true);
  });

  it('renders recognizable previews for rating and freeform question types', () => {
    const instance = makeInstance();
    const tree = instance.renderTypeSelector();
    const ratingButtons = collectTreeNodes(tree, (node) => node?.props?.['aria-label'] === 'Add Rating question');
    const freeformButtons = collectTreeNodes(tree, (node) => node?.props?.['aria-label'] === 'Add Freeform question');

    expect(ratingButtons).toHaveLength(1);
    expect(collectTreeNodes(ratingButtons[0], (node) => nodeHasClassName(node, 'ratingPreview'))).toHaveLength(1);
    expect(treeHasText(ratingButtons[0], '1')).toBe(true);
    expect(treeHasText(ratingButtons[0], '10')).toBe(true);

    expect(freeformButtons).toHaveLength(1);
    expect(collectTreeNodes(freeformButtons[0], (node) => nodeHasClassName(node, 'freeformPreview'))).toHaveLength(1);
    expect(treeHasText(freeformButtons[0], 'Write an answer...')).toBe(true);
  });

  it('hides the survey/questions toggle on untouched pile-entry auto mode while keeping the manual switch visible', () => {
    const instance = makeInstance({ hideSurveyQuestionToggleUntilAuthoring: true });

    const tree = instance.render();
    const modeToggles = collectTreeNodes(tree, (node) => nodeHasClassName(node, 'modeToggle'));
    const modeSwitches = collectTreeNodes(tree, (node) => node?.props?.['data-testid'] === 'ce-create-mode-switch');

    expect(modeToggles).toHaveLength(0);
    expect(modeSwitches).toHaveLength(1);
    expect(treeHasText(modeSwitches[0], 'Manual')).toBe(true);
  });

  it('shows the survey/questions toggle after switching pile entry into manual mode', () => {
    const instance = makeInstance({ hideSurveyQuestionToggleUntilAuthoring: true });
    instance.state = { ...instance.state, showAutoTool: false };

    const tree = instance.render();
    const modeToggles = collectTreeNodes(tree, (node) => nodeHasClassName(node, 'modeToggle'));

    expect(modeToggles).toHaveLength(1);
    expect(treeHasText(modeToggles[0], 'Survey')).toBe(true);
    expect(treeHasText(modeToggles[0], 'Questions')).toBe(true);
  });

  it('shows the survey/questions toggle after AI generation loads authored draft content for pile entry', () => {
    const instance = makeInstance({ hideSurveyQuestionToggleUntilAuthoring: true });
    instance.clearUnfinishedSurveyDraft = jest.fn();
    instance.updateSurveyHash = jest.fn();
    instance.saveToLocalStorage = jest.fn();

    instance.handleAutoQuestionsGenerated([{ type: 'freeform', prompt: 'What should happen next?', tags: [] }], [], '');

    const tree = instance.render();
    const modeToggles = collectTreeNodes(tree, (node) => nodeHasClassName(node, 'modeToggle'));

    expect(instance.state.showAutoTool).toBe(false);
    expect(instance.state.questions).toHaveLength(1);
    expect(modeToggles).toHaveLength(1);
    expect(treeHasText(modeToggles[0], 'Survey')).toBe(true);
    expect(treeHasText(modeToggles[0], 'Questions')).toBe(true);
  });

  it('adds generated questions after a manual draft instead of replacing it', () => {
    const instance = makeInstance();
    instance.clearUnfinishedSurveyDraft = jest.fn();
    instance.updateSurveyHash = jest.fn();
    instance.saveToLocalStorage = jest.fn();
    const manual = { id: 'manual-id', uiKey: 'manual', type: 'freeform', prompt: 'My own question', tags: [] };
    instance.state = {
      ...instance.state,
      title: 'My survey',
      isStandaloneQuestion: false,
      documentURLs: ['https://docs.example.test/mine'],
      questions: [manual],
    };

    instance.handleAutoQuestionsGenerated(
      [
        { id: 'manual-id', type: 'freeform', prompt: 'My own question', tags: [] },
        { type: 'binary', prompt: 'Generated question?', tags: [] },
      ],
      ['https://docs.example.test/source'],
      'AI title',
    );

    expect(instance.state.questions.map((question) => question.prompt)).toEqual([
      'My own question',
      'Generated question?',
    ]);
    expect(instance.state.title).toBe('My survey');
    expect(instance.state.isStandaloneQuestion).toBe(false);
    expect(instance.state.documentURLs).toEqual(['https://docs.example.test/mine', 'https://docs.example.test/source']);
    expect(instance.state.focusTargetUiKey).toBe(instance.state.questions[1].uiKey);
  });

  it('keeps standalone mode when generated questions join an untitled draft', () => {
    const instance = makeInstance();
    instance.clearUnfinishedSurveyDraft = jest.fn();
    instance.updateSurveyHash = jest.fn();
    instance.saveToLocalStorage = jest.fn();
    instance.state = {
      ...instance.state,
      title: '',
      isStandaloneQuestion: true,
      questions: [{ id: 'manual-id', uiKey: 'manual', type: 'freeform', prompt: 'My own question', tags: [] }],
    };

    instance.handleAutoQuestionsGenerated(
      [{ type: 'binary', prompt: 'Generated question?', tags: [] }],
      [],
      'AI title',
    );

    expect(instance.state.questions).toHaveLength(2);
    expect(instance.state.isStandaloneQuestion).toBe(true);
  });

  it('renders labeled manual and AI mode switch text instead of icon-only toggle', () => {
    const instance = makeInstance();

    let tree = instance.render();
    let modeSwitches = collectTreeNodes(tree, (node) => node?.props?.['data-testid'] === 'ce-create-mode-switch');
    expect(modeSwitches).toHaveLength(1);
    expect(treeHasText(modeSwitches[0], 'Manual')).toBe(true);

    instance.state = { ...instance.state, showAutoTool: false };
    tree = instance.render();
    modeSwitches = collectTreeNodes(tree, (node) => node?.props?.['data-testid'] === 'ce-create-mode-switch');
    expect(modeSwitches).toHaveLength(1);
    expect(treeHasText(modeSwitches[0], 'from URL / Content')).toBe(true);
  });

  it.each([25, undefined])('preserves the AI quadratic budget %s when opening the editor', (voiceCredits) => {
    const instance = makeInstance();
    instance.clearUnfinishedSurveyDraft = jest.fn();
    instance.updateSurveyHash = jest.fn();
    instance.saveToLocalStorage = jest.fn();
    const options = ['Parks', 'Transit'];

    instance.handleAutoQuestionsGenerated(
      [{ type: 'quadratic', prompt: 'Allocate support', options, voiceCredits }],
      [],
      '',
    );

    const budget = voiceCredits ?? 99;
    expect(instance.state.questions[0]).toMatchObject({
      type: 'quadratic',
      options,
      voiceCredits: budget,
      id: instance.generateQuestionId('quadratic', 'Allocate support', options, false, budget),
    });
    const [budgetToggle] = collectTreeNodes(
      instance.render(),
      (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget-toggle',
    );
    expect(treeHasText(budgetToggle, `Credits: ${budget}`)).toBe(true);
    expect(asRenderTreeNode(budgetToggle).props['aria-expanded']).toBe(false);
    expect(
      collectTreeNodes(instance.render(), (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget'),
    ).toHaveLength(0);
    clickTreeNode(budgetToggle);
    const budgetInputs = collectTreeNodes(
      instance.render(),
      (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget',
    );
    expect(budgetInputs).toHaveLength(1);
    expect(asRenderTreeNode(budgetInputs[0]).props.value).toBe(budget);
  });

  it('starts each quadratic question from the type picker with its own 99-credit budget', () => {
    const instance = makeInstance();
    instance.updateSurveyHash = jest.fn();
    instance.saveToLocalStorage = jest.fn();
    instance.setState({ showAutoTool: false, questions: [] });
    const [button] = collectTreeNodes(
      instance.renderTypeSelector(),
      (node) => node?.props?.['aria-label'] === 'Add Quadratic allocation question',
    );

    clickTreeNode(button);
    instance.handleQuestionChange(0, 'voiceCredits', 25);
    clickTreeNode(button);

    expect(instance.state.questions.map(({ voiceCredits }) => voiceCredits)).toEqual([25, 99]);
    const toggles = collectTreeNodes(
      instance.render(),
      (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget-toggle',
    );
    expect(treeHasText(toggles[0], 'Credits: 25')).toBe(true);
    expect(treeHasText(toggles[1], 'Credits: 99')).toBe(true);
    clickTreeNode(toggles[1]);
    const [slider] = collectTreeNodes(
      instance.render(),
      (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget',
    );
    expect(asRenderTreeNode(slider).props).toMatchObject({ type: 'range', min: '1', step: '1', value: 99 });
    changeTreeNode(slider, '144');
    expect(instance.state.questions.map(({ voiceCredits }) => voiceCredits)).toEqual([25, 144]);
    const updatedToggles = collectTreeNodes(
      instance.render(),
      (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget-toggle',
    );
    expect(treeHasText(updatedToggles[1], 'Credits: 144')).toBe(true);
    clickTreeNode(updatedToggles[1]);
    expect(
      collectTreeNodes(instance.render(), (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget'),
    ).toHaveLength(0);
    expect(instance.state.questions[1].voiceCredits).toBe(144);
  });

  it('keeps a larger saved budget within a stable slider range while editing', () => {
    const instance = makeInstance();
    instance.updateSurveyHash = jest.fn();
    instance.saveToLocalStorage = jest.fn();
    instance.setState({
      showAutoTool: false,
      questions: [
        {
          uiKey: 'large-budget',
          type: 'quadratic',
          prompt: 'Allocate support',
          options: ['Parks', 'Transit'],
          voiceCredits: 2500,
        },
      ],
    });
    const [toggle] = collectTreeNodes(
      instance.render(),
      (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget-toggle',
    );
    clickTreeNode(toggle);
    const getSlider = () =>
      collectTreeNodes(instance.render(), (node) => node?.props?.['data-testid'] === 'ce-quadratic-author-budget')[0];
    expect(asRenderTreeNode(getSlider()).props).toMatchObject({ value: 2500, max: 2500 });
    changeTreeNode(getSlider(), '1200');
    expect(asRenderTreeNode(getSlider()).props).toMatchObject({ value: 1200, max: 2500 });
  });

  it('hides survey/question gate controls when the active session exposes no selectable gates', () => {
    const instance = makeInstance();
    instance.resolveGateOptions = jest.fn(() => ({
      gateMap: {},
      gateOptions: [],
      defaultGateId: '',
    }));
    instance.state = {
      ...instance.state,
      showAutoTool: false,
      isStandaloneQuestion: false,
      title: 'Survey Title',
      questions: [
        {
          uiKey: 'q1',
          id: 'q1',
          type: 'freeform',
          prompt: 'Question 1',
          tags: [],
          currentTagInputValue: '',
          aiGeneratedTagsFromSource: [],
          isGeneratingTags: false,
        },
      ],
    };

    const tree = instance.render();
    const markup = renderToStaticMarkup(tree);
    const gateLockMatches = markup.match(new RegExp(`data-testid="${E2E_TESTIDS.GATE_LOCK}"`, 'g')) || [];
    const surveyTitleLocks = collectTreeNodes(tree, (node) => nodeHasClassName(node, 'surveyTitleLock'));
    const inheritToggles = collectTreeNodes(tree, (node) => nodeHasClassName(node, 'inheritToggle'));

    expect(gateLockMatches).toHaveLength(0);
    expect(surveyTitleLocks).toHaveLength(0);
    expect(inheritToggles).toHaveLength(0);
  });

  it('renders survey/question gate controls when the active session has selectable gates', () => {
    const instance = makeInstance();
    instance.resolveGateOptions = jest.fn(() => ({
      gateMap: {
        gate_1: { id: 'gate_1' },
      },
      gateOptions: [
        {
          id: 'gate_1',
          label: 'Edge Session',
          displayLabel: 'Edge Session',
          badgeLabel: 'Edge Session',
          color: '#5affc2',
          mode: 'any' as const,
          requireAll: false,
          sbtAddress: '',
          sbtAddresses: [] as string[],
          resourceKey: 'default',
        },
      ],
      defaultGateId: 'gate_1',
    }));
    instance.state = {
      ...instance.state,
      showAutoTool: false,
      isStandaloneQuestion: false,
      title: 'Survey Title',
      questions: [
        {
          uiKey: 'q1',
          id: 'q1',
          type: 'freeform',
          prompt: 'Question 1',
          tags: [],
          currentTagInputValue: '',
          aiGeneratedTagsFromSource: [],
          isGeneratingTags: false,
        },
      ],
    };

    const tree = instance.render();
    const markup = renderToStaticMarkup(tree);
    const gateLockMatches = markup.match(new RegExp(`data-testid="${E2E_TESTIDS.GATE_LOCK}"`, 'g')) || [];
    const surveyTitleLocks = collectTreeNodes(tree, (node) => nodeHasClassName(node, 'surveyTitleLock'));
    const inheritToggles = collectTreeNodes(tree, (node) => nodeHasClassName(node, 'inheritToggle'));

    expect(gateLockMatches).toHaveLength(2);
    expect(surveyTitleLocks).toHaveLength(1);
    expect(inheritToggles).toHaveLength(1);
  });

  it('renders uploaded-question Arweave links against ar.io when direct mode is enabled', () => {
    const txId = '8_2VRRP5Ka0b5F9yiq_nm2hJto8qnQazZ2EtfLJ0viE';
    (globalThis as any).CE_ARWEAVE_DIRECT_TO_AR_IO = true;
    (globalThis as any).CE_ARWEAVE_AR_IO_URL = 'https://ar-io.example.test';

    const instance = makeInstance();
    instance.state = {
      ...instance.state,
      showAutoTool: false,
      questionsAddedSuccessfully: true,
      questions: [
        {
          uiKey: 'q1',
          id: 'question-id-1234567890',
          type: 'freeform',
          prompt: 'Question 1',
          tags: [],
          currentTagInputValue: '',
          aiGeneratedTagsFromSource: [],
          isGeneratingTags: false,
        },
      ],
      uploadedQuestions: [{ questionId: 'question-id-1234567890', arweaveTxId: txId }],
    };

    const markup = renderToStaticMarkup(instance.render());

    expect(markup).toContain(`href="https://ar-io.example.test/${txId}"`);
  });

  it('names each uploaded question by its text, with its ID beneath', () => {
    const named = '0xaaaaaaaa11111111222222223333333344444444555555556666666677777777';
    const unnamed = '0xbbbbbbbb11111111222222223333333344444444555555556666666688888888';
    const instance = makeInstance();
    instance.state = {
      ...instance.state,
      showAutoTool: false,
      questionsAddedSuccessfully: true,
      uploadedQuestions: [{ questionId: named }, { questionId: unnamed }],
      uploadedQuestionPrompts: { [named]: 'Who should check an AI summary?' },
    };

    const items = collectTreeNodes(instance.render(), (node) => nodeHasClassName(node, 'uploadedQuestionLabel')).map(
      (node) => renderToStaticMarkup(node as Parameters<typeof renderToStaticMarkup>[0]).replace(/<[^>]+>/g, '|'),
    );

    expect(items).toEqual(['||Who should check an AI summary?||0xaaaaaaaa...77777777||', '||0xbbbbbbbb...88888888||']);
  });

  it('puts what a page offers beside the submit button on one line, and leaves the button alone otherwise', () => {
    const question = { id: 'q1', type: 'freeform', prompt: 'Why?', tags: [] as string[] };
    const reviewList = {
      interviewQuestionReview: true,
      preformedQuestions: [question],
      preformedMode: 'questions' as const,
    };
    const plain = makeInstance({ ...reviewList, submitClassName: 'button' });
    plain.setState({ questions: [question] });
    expect(collectTreeNodes(plain.render(), (node) => nodeHasClassName(node, 'submitLine'))).toHaveLength(0);

    const instance = makeInstance({
      ...reviewList,
      submitRowClassName: 'submitLine',
      submitAccessory: createElement('input', { 'aria-label': 'Beside the button' }),
    });
    instance.setState({ questions: [question] });
    const markup = renderToStaticMarkup(
      collectTreeNodes(instance.render(), (node) => nodeHasClassName(node, 'submitLine'))[0] as never,
    );
    expect(markup).toMatch(/aria-label="Beside the button"[\s\S]*Create Questions/);
  });

  it('folds the JSON and AI prompt views into a closed disclosure', () => {
    const instance = makeInstance();
    instance.state = { ...instance.state, showAutoTool: false };

    const detailsNodes = collectTreeNodes(instance.render(), (node) => asRenderTreeNode(node).type === 'details');
    expect(detailsNodes).toHaveLength(1);
    expect(asRenderTreeNode(detailsNodes[0]).props.open).toBeUndefined();
    const markup = renderToStaticMarkup(detailsNodes[0] as Parameters<typeof renderToStaticMarkup>[0]);
    expect(markup).toMatch(/^<details[^>]*><summary>JSON and AI prompt<\/summary>/);
    expect(markup).toContain('Show JSON');
    expect(markup).toContain('Show AI Prompt');
  });

  it('renders submitted-survey Arweave links against ar.io when direct mode is enabled', () => {
    const txId = '8_2VRRP5Ka0b5F9yiq_nm2hJto8qnQazZ2EtfLJ0viE';
    (globalThis as any).CE_ARWEAVE_DIRECT_TO_AR_IO = true;
    (globalThis as any).CE_ARWEAVE_AR_IO_URL = 'https://ar-io.example.test';

    const instance = makeInstance();
    instance.state = {
      ...instance.state,
      showAutoTool: false,
      surveyAddedSuccessfully: true,
      isStandaloneQuestion: false,
      title: 'Survey Title',
      questions: [
        {
          uiKey: 'q1',
          id: 'question-id-1234567890',
          type: 'freeform',
          prompt: 'Question 1',
          tags: [],
          currentTagInputValue: '',
          aiGeneratedTagsFromSource: [],
          isGeneratingTags: false,
        },
      ],
      lastSubmittedSurveyId: '0xSurvey',
      lastSubmittedSurveyArweaveTxId: txId,
    };

    const markup = renderToStaticMarkup(instance.render());

    expect(markup).toContain(`href="https://ar-io.example.test/${txId}"`);
  });

  it('canonicalizes submitted-survey display links for reserved session aliases', () => {
    const buildSurveyLinks = (activeSessionSlug: string) => {
      const instance = makeInstance({ activeSessionSlug });
      instance.state = {
        ...instance.state,
        showAutoTool: false,
        surveyAddedSuccessfully: true,
        isStandaloneQuestion: false,
        title: 'Survey Title',
        questions: [
          {
            uiKey: 'q1',
            id: 'question-id-1234567890',
            type: 'freeform',
            prompt: 'Question 1',
            tags: [],
            currentTagInputValue: '',
            aiGeneratedTagsFromSource: [],
            isGeneratingTags: false,
          },
        ],
        lastSubmittedSurveyId: '0xSurvey',
      };

      return collectTreeNodes(
        instance.render(),
        (node) => node?.type === 'a' && typeof node?.props?.href === 'string' && node.props.href.startsWith('/survey/'),
      ).map((node) => asRenderTreeNode(node).props.href);
    };

    const debateLinks = buildSurveyLinks('DEBATE');
    expect(debateLinks).toContain('/survey/0xSurvey?session=DEBATE');
    expect(debateLinks).not.toContain('/survey/0xSurvey?session=rxc');

    const generalLinks = buildSurveyLinks('general');
    expect(generalLinks).toContain('/survey/0xSurvey');
    expect(generalLinks).not.toContain('/survey/0xSurvey?session=general');
  });

  it('filters authoring lock options to response-related gates and labels them with the session name', () => {
    const instance = makeInstance();
    instance.state = {
      ...instance.state,
      isStandaloneQuestion: false,
    };

    const { gateOptions, defaultGateId } = instance.resolveGateOptions(
      {
        sessionName: 'FOR TEST 12',
        __registry: {
          gateAuthority: 'onchain',
          gatesByResource: {
            surveyResponses: {
              gateId: 'survey_gate',
              sbtAddresses: ['0x1111111111111111111111111111111111111111'],
              lookupStatus: 'ok',
            },
            default: {
              gateId: 'default_gate',
              sbtAddresses: ['0x2222222222222222222222222222222222222222'],
              lookupStatus: 'ok',
            },
            docUrls: {
              gateId: 'doc_urls_gate',
              sbtAddresses: ['0x3333333333333333333333333333333333333333'],
              lookupStatus: 'ok',
            },
          },
        },
        sponsored: {
          gates: {
            survey_gate: {
              label: 'Registry surveyResponses gate',
              mode: 'all',
              sbtAddresses: ['0x1111111111111111111111111111111111111111'],
            },
            default_gate: {
              label: 'Registry default gate',
              mode: 'any',
              sbtAddresses: ['0x2222222222222222222222222222222222222222'],
            },
            doc_urls_gate: {
              label: 'Registry docUrls gate',
              mode: 'any',
              sbtAddresses: ['0x3333333333333333333333333333333333333333'],
            },
          },
        },
      },
      { isStandaloneQuestion: false },
    );

    expect(defaultGateId).toBe('survey_gate');
    expect(gateOptions).toEqual([
      expect.objectContaining({
        id: 'default_gate',
        label: 'FOR TEST 12 (default)',
        badgeLabel: 'FOR TEST 12',
        mode: 'any',
        sbtAddress: '0x2222222222222222222222222222222222222222',
        sbtAddresses: ['0x2222222222222222222222222222222222222222'],
      }),
      expect.objectContaining({
        id: 'survey_gate',
        label: 'FOR TEST 12 (survey)',
        badgeLabel: 'FOR TEST 12',
        mode: 'all',
        sbtAddress: '0x1111111111111111111111111111111111111111',
        sbtAddresses: ['0x1111111111111111111111111111111111111111'],
      }),
    ]);
  });
});
