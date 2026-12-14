import { waitFor } from '@testing-library/react';
import { QuestionFilter as QuestionFilterComponent, shouldEnableQuestionFilterSbt } from './QuestionFilter';
import {
  QuestionFilterQuestionTypesSection,
  QuestionFilterSbtSection,
  QuestionFilterSummaryControls,
  QuestionFilterTagsSection,
} from './QuestionFilterSections';
import {
  QUESTION_FILTER_DISABLED_TEXT_SPACING_STYLE,
  QUESTION_FILTER_ENCRYPTED_COUNT_LOCK_STYLE,
  QUESTION_FILTER_MODAL_HEADER_ROW_STYLE,
  QUESTION_FILTER_MODAL_TITLE_ROW_STYLE,
  QUESTION_FILTER_SBT_SPINNER_STYLE,
  buildQuestionFilterAiCombineRowClassName,
  buildQuestionFilterDisabledSectionClassName,
  buildQuestionFilterSectionIconClassName,
  buildQuestionFilterTagBubbleClassName,
  buildQuestionFilterTypeButtonClassName,
  buildQuestionFilterTypePillClassName,
  resolveQuestionFilterEncryptedCountBadgeStyle,
  resolveQuestionFilterInlineVisibilityStyle,
  resolveQuestionFilterSectionBodyStyle,
  resolveQuestionFilterSectionHeaderStyle,
} from './questionFilterDisplayHelpers';
import GateTooltip from '../Gates/GateTooltip';
import * as cacheScriptsModule from '../../utilities/cache/cacheScripts.js';
import { serializeFilterState as serializeFilterStateStrict } from '../../utilities/survey/filterStateUtils.js';
import { isFreeformBlankAnswer } from '../../utilities/survey/freeformAnswerUtils.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { notify } from '../../utilities/ui/notify.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import {
  SESSION_MODE_PRESET_IDS,
  cloneSessionModePreset,
  validateSessionModeProfile,
} from '../../utilities/session/sessionModeProfile';
import styles from './QuestionFilter.module.scss';

jest.mock('../SBTs/SBTFilter', () => () => null);
jest.mock('../Shared/AudioInput/AudioInput', () => () => null);

type TreeNode = any;
type TreePredicate = (node: TreeNode) => boolean;
type QuestionFilterProps = Record<string, any>;
const QuestionFilter: any = QuestionFilterComponent;
const cacheScripts: any = cacheScriptsModule;
const { initCacheManager, listNamespaceEntriesSync, readCache, removeCache, writeCache } = cacheScripts as any;
const serializeFilterState: any = serializeFilterStateStrict;

const MANAGED_NAMESPACES = ['questionsCache', 'surveysCache', 'bookmarksCache', 'filters', 'sbtCache', 'userCache'];

const clearManagedCaches = async () => {
  await initCacheManager();
  for (const namespace of MANAGED_NAMESPACES) {
    const entries = listNamespaceEntriesSync(namespace);
    await Promise.all(entries.map((entry: any) => removeCache(namespace, entry?.slug || '')));
    await removeCache(namespace, '');
  }
};

const findElement = (node: TreeNode, predicate: TreePredicate): TreeNode | null => {
  const stack: TreeNode[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        stack.push(current[i]);
      }
      continue;
    }
    if (typeof current !== 'object') continue;
    if (predicate(current)) return current;
    if (
      typeof current.type === 'function' &&
      !current.type.prototype?.render &&
      String(current.type.name || '').startsWith('QuestionFilter')
    ) {
      stack.push(current.type(current.props || {}));
      continue;
    }
    const children = current?.props?.children;
    if (children !== undefined) stack.push(children);
  }
  return null;
};

const getNodeText = (node: TreeNode): string => {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getNodeText).join('');
  if (typeof node !== 'object') return '';
  return getNodeText(node?.props?.children);
};

describe('question filter loaded metadata', () => {
  it('derives tags only from question records', () => {
    const instance = new QuestionFilter({
      questions: [
        { id: 'q1', tags: ['Question topic'] },
        { id: 'q2', tags: ['question topic', 'Another topic'] },
      ],
    });
    expect(instance.getAllTagsWithCounts()).toEqual(['question topic', 'another topic']);
  });

  it('shows a locally calculated count while the question cache is still syncing', () => {
    const instance = new QuestionFilter({
      questions: [{ id: 'q1', tags: ['topic'] }],
      questionResponses: {},
      filterModalOpen: true,
      isQuestionCacheReady: false,
    });
    instance.buildFilterPipelineResult = jest.fn(() => ({ finalQuestions: [{ id: 'q1' }], count: 1 }));
    instance.getAiAccessState = jest.fn(() => ({ enabled: false, localKeyAvailable: false }));
    expect(getNodeText(instance.render())).toContain('Filter Questions (1');
  });
});

describe('QuestionFilter copy filter link', () => {
  it('says so when copying the filter link is refused', async () => {
    const writeText = jest.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const error = jest.spyOn(notify, 'error').mockImplementation(() => '');
    const success = jest.spyOn(notify, 'success').mockImplementation(() => '');
    const instance = new QuestionFilter({ currentViewModeForUrl: 'questions' });
    instance.buildFilterState = jest.fn(() => ({ tags: ['topic'] }));
    instance.isFilterStateDefault = jest.fn(() => false);
    instance.setState = jest.fn();
    try {
      instance.handleCopyFilterUrl();
      await waitFor(() =>
        expect(error).toHaveBeenCalledWith("Copying isn't allowed here, so the filter link could not be copied."),
      );
      expect(writeText.mock.calls[0][0]).toContain('filter=');
      expect(success).not.toHaveBeenCalled();
      expect(instance.setState).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
      success.mockRestore();
    }
  });
});

describe('isFreeformBlankAnswer', () => {
  it('returns true for freeform answers with blank text', () => {
    expect(
      isFreeformBlankAnswer('freeform', {
        answer: { value: '   ' },
      }),
    ).toBe(true);
  });

  it('returns false for missing or unknown question type', () => {
    const parsedResponse = { answer: { value: '   ' } };
    expect(isFreeformBlankAnswer(undefined, parsedResponse)).toBe(false);
    expect(isFreeformBlankAnswer(null, parsedResponse)).toBe(false);
    expect(isFreeformBlankAnswer('', parsedResponse)).toBe(false);
    expect(isFreeformBlankAnswer('binary', parsedResponse)).toBe(false);
  });

  it('returns false for non-blank freeform answers', () => {
    expect(
      isFreeformBlankAnswer('freeform', {
        answer: { value: 'response' },
      }),
    ).toBe(false);
  });

  it('returns false for malformed response payloads', () => {
    expect(isFreeformBlankAnswer('freeform', null)).toBe(false);
    expect(isFreeformBlankAnswer('freeform', 'response')).toBe(false);
    expect(isFreeformBlankAnswer('freeform', { answer: '   ' })).toBe(false);
    expect(isFreeformBlankAnswer('freeform', { answer: { value: 0 } })).toBe(false);
  });
});

describe('QuestionFilterTagsSection', () => {
  it('exposes tag selections as keyboard-operable toggle buttons', () => {
    const onTagSelection = jest.fn();
    const section = QuestionFilterTagsSection({
      allTagsCount: 2,
      disabled: false,
      disabledReason: '',
      expandedSections: { tags: true },
      onTagSelection,
      onToggleSection: jest.fn(),
      onToggleShowAllTags: jest.fn(),
      selectedTags: ['safety'],
      showAllTags: true,
      tagsToDisplay: ['safety', 'governance'],
      tooltipId: 'tag-help',
    });
    const selectedTag = findElement(
      section.props.content,
      (element) => element?.type === 'button' && getNodeText(element) === '#safety',
    );

    expect(selectedTag).toBeTruthy();
    expect(selectedTag.props.type).toBe('button');
    expect(selectedTag.props['aria-pressed']).toBe(true);
    selectedTag.props.onClick();
    expect(onTagSelection).toHaveBeenCalledWith('safety');
  });
});

describe('QuestionFilterQuestionTypesSection', () => {
  it('renders recognizable rating and freeform previews', () => {
    const section = QuestionFilterQuestionTypesSection({
      disabled: false,
      expandedSections: { types: true },
      onToggleSection: jest.fn(),
      onTypeSelection: jest.fn(),
      pendingSelectedTypes: [],
    });
    const ratingButton = findElement(
      section.props.content,
      (element) => element?.type === 'button' && getNodeText(element).includes('Rating'),
    );
    const freeformButton = findElement(
      section.props.content,
      (element) => element?.type === 'button' && getNodeText(element).includes('Freeform'),
    );

    expect(ratingButton).toBeTruthy();
    expect(getNodeText(ratingButton)).toContain('1');
    expect(getNodeText(ratingButton)).toContain('10');
    expect(freeformButton).toBeTruthy();
    expect(getNodeText(freeformButton)).toContain('Write an answer...');
  });
});

describe('QuestionFilterSummaryControls', () => {
  const buildSummaryProps = (overrides: Record<string, any> = {}) => ({
    copiedUrlSuccess: false,
    filterBookmarkedFeedback: false,
    filterUrlInput: '',
    isCurrentFilterBookmarked: false,
    isDefault: false,
    onBookmarkCurrentFilter: jest.fn(),
    onClearFilters: jest.fn(),
    onCopyFilterUrl: jest.fn(),
    onFilterUrlInputChange: jest.fn(),
    onLoadFilter: jest.fn(),
    onToggleLoadInput: jest.fn(),
    showLoadInput: false,
    summaryItems: [],
    ...overrides,
  });
  const getActionButtons = (summary: TreeNode): TreeNode[] => {
    const actions = findElement(summary, (element) => element?.props?.className === styles.filterSummaryActions);
    return [actions.props.children].flat().filter((child: TreeNode) => child?.type === 'button');
  };
  const findLoadInput = (summary: TreeNode) =>
    findElement(summary, (element) => element?.props?.placeholder === 'Load filter from URL/string...');

  it('renders Clear, Copy, Bookmark and Load as labelled native buttons in that order', () => {
    const buttons = getActionButtons(QuestionFilterSummaryControls(buildSummaryProps()));

    expect(buttons.map(getNodeText)).toEqual(['Clear', 'Copy', 'Bookmark', 'Load']);
    expect(buttons.map((button) => button.props.type)).toEqual(['button', 'button', 'button', 'button']);
    expect(buttons[0].props['data-testid']).toBe(E2E_TESTIDS.QUESTION_FILTER_CLEAR_ALL);
  });

  it('disables Clear, Copy and Bookmark on the default filter but keeps Load available', () => {
    const summary = QuestionFilterSummaryControls(buildSummaryProps({ isDefault: true }));
    const buttons = getActionButtons(summary);

    expect(buttons.map((button) => !!button.props.disabled)).toEqual([true, true, true, false]);
    expect(buttons.slice(0, 3).map((button) => button.props.title)).toEqual([
      'No filters to clear',
      'No custom filters to copy',
      'No custom filters to bookmark',
    ]);
    expect(findElement(summary, (element) => element?.props?.className === styles.summaryItemsRow)).toBeNull();
  });

  it('toggles the saved-filter input row from Load', () => {
    const props = buildSummaryProps();
    const closed = QuestionFilterSummaryControls(props);
    const loadButton = getActionButtons(closed)[3];

    expect(loadButton.props['aria-expanded']).toBe(false);
    expect(findLoadInput(closed)).toBeNull();
    loadButton.props.onClick();
    expect(props.onToggleLoadInput).toHaveBeenCalledTimes(1);

    const open = QuestionFilterSummaryControls({ ...props, showLoadInput: true });
    expect(getActionButtons(open)[3].props['aria-expanded']).toBe(true);
    expect(findLoadInput(open)).toBeTruthy();
  });

  it('calls each enabled action handler once', () => {
    const props = buildSummaryProps();
    const [clear, copy, bookmark] = getActionButtons(QuestionFilterSummaryControls(props));

    clear.props.onClick();
    copy.props.onClick();
    bookmark.props.onClick();

    expect(props.onClearFilters).toHaveBeenCalledTimes(1);
    expect(props.onCopyFilterUrl).toHaveBeenCalledTimes(1);
    expect(props.onBookmarkCurrentFilter).toHaveBeenCalledTimes(1);
    expect(props.onToggleLoadInput).not.toHaveBeenCalled();
  });

  it('shows the copied state on Copy without copying again', () => {
    const copy = getActionButtons(QuestionFilterSummaryControls(buildSummaryProps({ copiedUrlSuccess: true })))[1];

    expect(getNodeText(copy)).toBe('Copied');
    expect(copy.props.title).toBe('URL Copied!');
    expect(copy.props.onClick).toBeUndefined();
  });

  it('renders removable filter chips as native buttons', () => {
    const onRemove = jest.fn();
    const summary = QuestionFilterSummaryControls(
      buildSummaryProps({ summaryItems: [{ label: 'Rating', onRemove, type: 'questionType' }] }),
    );
    const removeButton = findElement(
      summary,
      (element) => element?.type === 'button' && element?.props?.['aria-label'] === 'Remove filter: Rating',
    );

    expect(removeButton).toBeTruthy();
    expect(removeButton.props.type).toBe('button');
    removeButton.props.onClick();
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});

describe('QuestionFilter display helpers', () => {
  it('builds section display state', () => {
    expect(QUESTION_FILTER_ENCRYPTED_COUNT_LOCK_STYLE).toEqual({
      marginRight: '3px',
      fontSize: '0.85em',
    });
    expect(QUESTION_FILTER_SBT_SPINNER_STYLE).toEqual({ marginLeft: '8px' });
    expect(QUESTION_FILTER_DISABLED_TEXT_SPACING_STYLE).toEqual({ marginBottom: '10px' });
    expect(QUESTION_FILTER_MODAL_HEADER_ROW_STYLE).toEqual({
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      width: '100%',
    });
    expect(QUESTION_FILTER_MODAL_TITLE_ROW_STYLE).toEqual({
      display: 'flex',
      alignItems: 'center',
    });
    expect(
      resolveQuestionFilterSectionHeaderStyle({
        clickable: true,
        disabled: false,
      }),
    ).toEqual({ cursor: 'pointer', opacity: 1 });
    expect(
      resolveQuestionFilterSectionHeaderStyle({
        clickable: false,
        disabled: true,
      }),
    ).toEqual({ cursor: 'not-allowed', opacity: 0.5 });
    expect(buildQuestionFilterSectionIconClassName(styles, true)).toBe(`${styles.icon} ${styles.expanded}`);
    expect(buildQuestionFilterSectionIconClassName(styles, false)).toBe(`${styles.icon} `);
    expect(resolveQuestionFilterSectionBodyStyle(true, false)).toEqual({ display: 'block' });
    expect(resolveQuestionFilterSectionBodyStyle(true, true)).toEqual({ display: 'none' });
    expect(resolveQuestionFilterEncryptedCountBadgeStyle('12px')).toEqual({
      marginLeft: '12px',
      opacity: 0.7,
    });
    expect(buildQuestionFilterTagBubbleClassName(styles, true)).toBe(`${styles.tagBubble} ${styles.tagBubbleSelected}`);
    expect(buildQuestionFilterTagBubbleClassName(styles, false)).toBe(styles.tagBubble);
    expect(buildQuestionFilterTypeButtonClassName(styles, true)).toBe(
      `${styles.typeButton} ${styles.typeButtonActive}`,
    );
    expect(buildQuestionFilterTypeButtonClassName(styles, false)).toBe(styles.typeButton);
    expect(buildQuestionFilterTypePillClassName(styles, 'agree')).toBe(`${styles.typePill} ${styles.typePillAgree}`);
    expect(buildQuestionFilterTypePillClassName(styles)).toBe(styles.typePill);
    expect(buildQuestionFilterAiCombineRowClassName(styles)).toBe(`${styles.filterOption} ${styles.aiCombineRow}`);
    expect(buildQuestionFilterDisabledSectionClassName(styles, true)).toBe(styles.disabledSection);
    expect(buildQuestionFilterDisabledSectionClassName(styles, false)).toBe('');
    expect(resolveQuestionFilterInlineVisibilityStyle(true)).toEqual({ display: 'block' });
    expect(resolveQuestionFilterInlineVisibilityStyle(false)).toEqual({ display: 'none' });
  });
});

describe('QuestionFilter.getMemoizedQuestionResponseStats', () => {
  it('counts a standalone conviction and a locked freeform response but omits a full clear', () => {
    const instance = new QuestionFilter({});
    const relevantResponses = {
      Q1: {
        '0x1': JSON.stringify({ answer: { value: '   ' }, conviction: 2 }),
        '0x2': JSON.stringify({ answer: { value: 'Visible answer' }, conviction: 3 }),
        '0x3': JSON.stringify({ answer: { value: '*', encrypted: true }, conviction: 1 }),
        '0x4': JSON.stringify({ answer: { value: ' ' }, conviction: null }),
      },
    };
    const mergedQuestions = [{ id: 'q1', type: 'freeform' }];

    const stats = instance.getMemoizedQuestionResponseStats(relevantResponses, mergedQuestions, 1, 1);
    const q1Stats = stats.get('q1');

    expect(q1Stats).toEqual({
      responseCount: 3,
      totalImportance: 6,
    });
  });

  it('counts binary responses with independent conviction but skips a fully cleared response', () => {
    const instance = new QuestionFilter({});
    const relevantResponses = {
      q2: {
        '0x1': JSON.stringify({ answer: { value: '   ' }, conviction: 4 }),
        '0x2': JSON.stringify({ answer: { value: 'Agree' }, conviction: 1 }),
        '0x3': JSON.stringify({ answer: { value: '' }, conviction: null }),
      },
    };
    const mergedQuestions = [{ id: 'q2', type: 'binary' }];

    const stats = instance.getMemoizedQuestionResponseStats(relevantResponses, mergedQuestions, 2, 2);
    const q2Stats = stats.get('q2');

    expect(q2Stats).toEqual({
      responseCount: 2,
      totalImportance: 5,
    });
  });
});

describe('QuestionFilter session resolution', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('builds AI request options without inheriting missing explicit session aliases', () => {
    const configSpy = jest.spyOn(contractScriptsModule, 'getSessionConfigBySlug').mockImplementation((slug) => {
      if (slug === 'rxc') return { slug: 'rxc', networkChainId: 84532 };
      return null;
    });

    const instance = new QuestionFilter({
      sessionSlug: 'DEBATE',
      network: { id: 84532 },
    });

    expect(instance.buildAiRequestOptions()).toEqual({
      sessionSlug: 'DEBATE',
      sessionConfig: {},
      context: {
        account: '',
        providerLike: undefined,
        chainId: 84532,
      },
    });
    expect(configSpy).toHaveBeenCalledWith('DEBATE');
  });

  it('does not inherit the general session config for unknown non-general slugs', () => {
    const configSpy = jest.spyOn(contractScriptsModule, 'getSessionConfigBySlug').mockImplementation((slug) => {
      if (slug === '') return { slug: '', networkChainId: 84532 };
      return null;
    });

    const instance = new QuestionFilter({
      sessionSlug: 'missing-session-slug',
    });

    expect(instance.getEffectiveSessionConfig()).toEqual({});
    expect(instance.buildAiRequestOptions()).toMatchObject({
      sessionSlug: 'missing-session-slug',
      sessionConfig: {},
      context: {
        chainId: null,
      },
    });
    expect(configSpy).toHaveBeenCalledWith('missing-session-slug');
    expect(configSpy).not.toHaveBeenCalledWith('');
  });

  it('passes resolved session warm-start props into the SBT filter section', () => {
    const sessionConfig = {
      slug: 'edge',
      networkChainId: 84532,
      __registry: {
        chainId: 84532,
        sessionIdHex: '0x00112233445566778899aabbccddeeff',
      },
    };
    const ensureLightSbtUniverse = jest.fn();
    const instance = new QuestionFilter({
      activeSessionSlug: 'edge',
      sessionSlug: 'alpha',
      sessionConfig,
      ensureLightSbtUniverse,
      questions: [],
      questionResponses: {},
      network: { id: 84532 },
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSurveyCacheReady: true,
      isSBTCacheReady: true,
    });

    instance.buildFilterPipelineResult = jest.fn(() => ({
      finalQuestions: [],
      count: 0,
    }));
    instance.getAllTagsWithCounts = jest.fn(() => []);
    instance.getAiAccessState = jest.fn(() => ({
      enabled: false,
      localKeyAvailable: false,
    }));

    const tree = instance.render();
    const sbtFilterNode = findElement(
      tree,
      (element) => element?.props?.mode === 'creator' && element?.props?.autoExpand === true,
    );

    expect(sbtFilterNode).toBeTruthy();
    expect(sbtFilterNode?.props.sessionSlug).toBe('edge');
    expect(sbtFilterNode?.props.activeSessionSlug).toBe('edge');
    expect(sbtFilterNode?.props.sessionConfig).toBe(sessionConfig);
    expect(sbtFilterNode?.props.ensureLightSbtUniverse).toBe(ensureLightSbtUniverse);
  });

  it('enables SBT filtering only for global unscoped or strong registry contexts when profiles are absent', () => {
    expect(shouldEnableQuestionFilterSbt({})).toBe(true);
    expect(shouldEnableQuestionFilterSbt({ slug: '' })).toBe(true);
    expect(shouldEnableQuestionFilterSbt({ slug: 'missing', networkChainId: 84532 })).toBe(false);
    expect(
      shouldEnableQuestionFilterSbt({
        slug: 'legacy',
        networkChainId: 84532,
        __registry: {
          chainId: 84532,
          sessionIdHex: '0x00112233445566778899aabbccddeeff',
        },
      }),
    ).toBe(true);
    expect(
      shouldEnableQuestionFilterSbt({
        slug: 'invalid',
        sessionModeProfile: { authority: { mode: 'worker_canonical' } },
      }),
    ).toBe(false);

    const concreteMissingInstance = new QuestionFilter({
      sessionSlug: 'missing',
      sessionConfig: {},
      questions: [],
      questionResponses: {},
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSurveyCacheReady: true,
      isSBTCacheReady: true,
    });
    concreteMissingInstance.buildFilterPipelineResult = jest.fn(() => ({
      finalQuestions: [],
      count: 0,
    }));
    concreteMissingInstance.getAllTagsWithCounts = jest.fn(() => []);
    concreteMissingInstance.getAiAccessState = jest.fn(() => ({
      enabled: false,
      localKeyAvailable: false,
    }));

    expect(
      findElement(
        concreteMissingInstance.render(),
        (element) => element?.props?.mode === 'creator' && element?.props?.autoExpand === true,
      ),
    ).toBeNull();
  });
});

describe('QuestionFilter encrypted count gate tooltip integration', () => {
  it('hides response-status controls and summary chips when no account is connected', () => {
    const instance = new QuestionFilter({
      questions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      questionResponses: {},
      network: { id: 84532 },
      resultsMode: true,
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSBTCacheReady: true,
      account: undefined,
    });

    instance.state = {
      ...instance.state,
      filterByResponded: true,
      filteredQuestionsCount: 1,
    };
    instance.handleApplyFilters = jest.fn();
    instance.setState = jest.fn((next, cb) => {
      const patch = typeof next === 'function' ? next(instance.state, instance.props) : next;
      instance.state = { ...instance.state, ...(patch || {}) };
      if (typeof cb === 'function') cb();
      return patch;
    });
    instance.buildFilterPipelineResult = jest.fn(() => ({
      finalQuestions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      count: 1,
    }));
    instance.getAllTagsWithCounts = jest.fn(() => []);
    instance.getAiAccessState = jest.fn(() => ({
      enabled: false,
      localKeyAvailable: false,
    }));

    const summaryItems = instance.getFilterSummaryItems();
    const respondedItem = summaryItems.find((item: any) => item.label === 'Responded');
    const tree = instance.render();
    const responseStatusHeader = findElement(
      tree,
      (element) => element?.type === 'h3' && getNodeText(element).includes('Response Status'),
    );

    expect(respondedItem).toBeUndefined();
    expect(responseStatusHeader).toBeNull();
  });

  it('shows response-status controls when an account is connected', () => {
    const instance = new QuestionFilter({
      questions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      questionResponses: {},
      network: { id: 84532 },
      resultsMode: true,
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSBTCacheReady: true,
      account: '0xabc',
    });

    instance.state = {
      ...instance.state,
      filterByResponded: true,
      filteredQuestionsCount: 1,
    };
    instance.handleApplyFilters = jest.fn();
    instance.setState = jest.fn((next, cb) => {
      const patch = typeof next === 'function' ? next(instance.state, instance.props) : next;
      instance.state = { ...instance.state, ...(patch || {}) };
      if (typeof cb === 'function') cb();
      return patch;
    });
    instance.buildFilterPipelineResult = jest.fn(() => ({
      finalQuestions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      count: 1,
    }));
    instance.getAllTagsWithCounts = jest.fn(() => []);
    instance.getAiAccessState = jest.fn(() => ({
      enabled: false,
      localKeyAvailable: false,
    }));

    const summaryItems = instance.getFilterSummaryItems();
    const respondedItem = summaryItems.find((item: any) => item.label === 'Responded');
    const tree = instance.render();
    const responseStatusHeader = findElement(
      tree,
      (element) => element?.type === 'h3' && getNodeText(element).includes('Response Status'),
    );

    expect(respondedItem).toBeTruthy();
    expect(responseStatusHeader).not.toBeNull();
  });

  it('hides response-status summary chips while AI override owns the results', () => {
    const instance = new QuestionFilter({
      questions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      questionResponses: {},
      network: { id: 84532 },
      resultsMode: true,
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSBTCacheReady: true,
      account: '0xabc',
    });

    instance.state = {
      ...instance.state,
      aiAppliedTopN: 5,
      aiCombineWithOtherFilters: false,
      aiFilterApplied: true,
      aiSearchQuery: 'priority topics',
      filterByResponded: true,
      filteredQuestionsCount: 1,
    };

    let summaryItems = instance.getFilterSummaryItems();
    expect(summaryItems.find((item: any) => item.type === 'ai')).toBeTruthy();
    expect(summaryItems.find((item: any) => item.label === 'Responded')).toBeUndefined();

    instance.state = {
      ...instance.state,
      aiCombineWithOtherFilters: true,
    };

    summaryItems = instance.getFilterSummaryItems();
    expect(summaryItems.find((item: any) => item.label === 'Responded')).toBeTruthy();
  });

  it('shows visible group-loading status while SBT cache is still hydrating', () => {
    const instance = new QuestionFilter({
      questions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      questionResponses: {},
      network: { id: 84532 },
      resultsMode: true,
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSBTCacheReady: false,
    });

    instance.state = {
      ...instance.state,
      filteredQuestionsCount: 1,
    };
    instance.buildFilterPipelineResult = jest.fn(() => ({
      finalQuestions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      count: 1,
    }));
    instance.getFilterSummaryItems = jest.fn(() => []);
    instance.getAllTagsWithCounts = jest.fn(() => []);
    instance.getAiAccessState = jest.fn(() => ({
      enabled: false,
      localKeyAvailable: false,
    }));

    const tree = instance.render();
    const sbtHeader = findElement(
      tree,
      (element) => element?.type === 'h3' && getNodeText(element).includes('Group(s) of Question Creator'),
    );

    expect(sbtHeader).toBeTruthy();
    expect(getNodeText(sbtHeader)).toContain('Loading groups');
  });

  it('does not mount or apply the SBT filter for an exact pure-Worker profile', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const questions = [
      { id: 'q1', prompt: 'Q1', type: 'freeform' },
      { id: 'q2', prompt: 'Q2', type: 'freeform' },
    ];
    const instance = new QuestionFilter({
      questions,
      questionResponses: {},
      network: { id: 11155420 },
      resultsMode: true,
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSBTCacheReady: true,
      sessionConfig: {
        slug: 'demo-sh',
        // Compatibility metadata must not grant an undeclared chain capability.
        networkChainId: 11155420,
        sessionModeProfile,
      },
      filterState: {
        sbtFilter: {
          selectedSBTGroups: [{ address: '0x00000000000000000000000000000000000000aa', name: 'Legacy' }],
        },
      },
    });

    expect(validateSessionModeProfile(sessionModeProfile).valid).toBe(true);
    expect(shouldEnableQuestionFilterSbt(instance.props.sessionConfig)).toBe(false);
    expect(instance.state.sbtFilterLocalState).toBeNull();

    instance.state = {
      ...instance.state,
      sbtFilterLocalState: {
        selectedSBTGroups: [{ address: '0x00000000000000000000000000000000000000aa', name: 'Stale' }],
      },
      sbtFilteredQuestions: [questions[0]],
      pendingSbtFilteredQuestions: [questions[0]],
      filteredQuestionsCount: questions.length,
    };
    instance.getAllTagsWithCounts = jest.fn(() => []);
    instance.getAiAccessState = jest.fn(() => ({
      enabled: false,
      localKeyAvailable: false,
    }));

    const tree = instance.render();

    expect(findElement(tree, (element) => element?.type === QuestionFilterSbtSection)).toBeNull();
    expect(getNodeText(tree)).not.toContain('Group(s) of Question Creator');
    expect(instance.buildFilterPipelineResult(true).finalQuestions).toEqual(questions);
    expect(instance.buildFilterState().sbtFilter).toBeNull();
    expect(instance.getFilterSummaryItems().some((item: any) => item.type === 'sbt')).toBe(false);

    instance.setState = jest.fn();
    instance.handleFilteredQuestions([questions[0]], {
      selectedSBTGroups: [{ address: '0x00000000000000000000000000000000000000aa' }],
    });
    expect(instance.setState).not.toHaveBeenCalled();
  });

  it('preserves the SBT filter for reachable registry and Worker-hybrid profiles', () => {
    const registryProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    const hybridProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    hybridProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    hybridProfile.evm.registryChainId = 11155420;
    hybridProfile.encryption.accessConditions = {
      match: 'all',
      conditions: [
        { kind: 'worker_role', role: 'reviewer' },
        {
          kind: 'sbt_onchain',
          chainId: 11155420,
          contract: '0x00000000000000000000000000000000000000aa',
          anyOrAll: 'any',
        },
      ],
    };

    expect(validateSessionModeProfile(registryProfile).valid).toBe(true);
    expect(validateSessionModeProfile(hybridProfile).valid).toBe(true);
    expect(shouldEnableQuestionFilterSbt({ sessionModeProfile: registryProfile })).toBe(true);
    expect(shouldEnableQuestionFilterSbt({ sessionModeProfile: hybridProfile })).toBe(true);

    const instance = new QuestionFilter({
      questions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      questionResponses: {},
      network: { id: 11155420 },
      resultsMode: true,
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSBTCacheReady: true,
      sessionConfig: {
        slug: 'hybrid',
        sessionModeProfile: hybridProfile,
      },
    });
    instance.getAllTagsWithCounts = jest.fn(() => []);
    instance.getAiAccessState = jest.fn(() => ({
      enabled: false,
      localKeyAvailable: false,
    }));

    expect(findElement(instance.render(), (element) => element?.type === QuestionFilterSbtSection)).toBeTruthy();
  });

  it('passes session gate details into the encrypted-count badge tooltip when available', () => {
    const gateSbt = '0x1111111111111111111111111111111111111111';
    const instance = new QuestionFilter({
      questions: [{ id: 'q1', prompt: '[encrypted]', type: 'freeform' }],
      questionResponses: {},
      network: { id: 84532 },
      resultsMode: true,
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSBTCacheReady: true,
    });

    instance.state = {
      ...instance.state,
      filteredQuestionsCount: 1,
    };
    instance.buildFilterPipelineResult = jest.fn(() => ({
      finalQuestions: [{ id: 'q1', prompt: '[encrypted]', type: 'freeform' }],
    }));
    instance.getFilterSummaryItems = jest.fn(() => []);
    instance.getAllTagsWithCounts = jest.fn(() => []);
    instance.getAiAccessState = jest.fn(() => ({
      enabled: false,
      localKeyAvailable: false,
    }));
    instance.getEffectiveSessionConfig = jest.fn(() => ({
      encryption: {
        defaultGateId: 'vip_access',
        gates: {
          vip_access: {
            gateId: 'vip_access',
            label: 'VIP Gate',
            mode: 'all',
            sbtAddresses: [gateSbt],
          },
        },
      },
    }));

    const tree = instance.render();
    const tooltip = findElement(
      tree,
      (element) => element?.type === GateTooltip && element?.props?.gateId === 'vip_access',
    );

    expect(tooltip).toBeTruthy();
    expect(tooltip.props.gateConfig).toMatchObject({
      label: 'VIP Gate',
      mode: 'all',
    });
    expect(tooltip.props.sbtAddresses).toEqual([gateSbt]);
  });

  it('renders compact AI apply copy with elapsed seconds', () => {
    const instance = new QuestionFilter({
      questions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      questionResponses: {},
      network: { id: 84532 },
      resultsMode: true,
      filterModalOpen: true,
      isQuestionCacheReady: true,
      isSBTCacheReady: true,
    });

    instance.state = {
      ...instance.state,
      aiDraftQuery: 'a question of each type',
      aiRankingCount: 4,
      aiApplying: true,
      aiApplyingElapsedSec: 9,
      expandedSections: {
        ...instance.state.expandedSections,
        ai: true,
      },
      filteredQuestionsCount: 1,
    };
    instance.buildFilterPipelineResult = jest.fn(() => ({
      finalQuestions: [{ id: 'q1', prompt: 'Q1', type: 'freeform' }],
      count: 1,
    }));
    instance.getFilterSummaryItems = jest.fn(() => []);
    instance.getAllTagsWithCounts = jest.fn(() => []);
    instance.getAiAccessState = jest.fn(() => ({
      enabled: true,
      localKeyAvailable: false,
    }));

    const tree = instance.render();
    const aiApplyButton = findElement(
      tree,
      (element) => element?.props?.['data-testid'] === E2E_TESTIDS.QUESTION_FILTER_AI_APPLY,
    );

    expect(aiApplyButton).toBeTruthy();
    expect(getNodeText(aiApplyButton)).toContain('Applying... 9s');
  });
});

describe('native Group filter state isolation', () => {
  const nativeSelection = {
    sessionId: '0x' + '1'.repeat(32),
    sessionSlug: 'test',
    workerUrl: 'https://worker.example',
    creatorInclude: [],
    creatorExclude: [],
    responderInclude: [{ groupId: 'eddy-2026', label: 'EDDY-2026' }],
    responderExclude: [],
  };
  it('retains native selections for Cloudflare results, marks them active, and clears them with other filters', () => {
    const instance = new QuestionFilter({
      resultsMode: true,
      filterState: { workerGroupFilter: nativeSelection },
      sessionConfig: {
        slug: 'test',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      },
    });
    expect(instance.buildFilterState().workerGroupFilter).toEqual(nativeSelection);
    expect(instance.isFilterStateDefault(instance.buildFilterState())).toBe(false);
    instance.state = { ...instance.state, ...instance.getDefaultFilterStatePatch() };
    expect(instance.buildFilterState().workerGroupFilter).toBeNull();
  });
  it('does not export a stale native Group selection into the on-chain SBT filter state', () => {
    const sbtFilter = { selectedSBTGroupsResponder: [{ address: '0x' + 'a'.repeat(40) }] };
    const instance = new QuestionFilter({
      resultsMode: true,
      filterState: { workerGroupFilter: nativeSelection, sbtFilter },
      sessionConfig: {
        slug: 'test',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
      },
    });
    expect(instance.buildFilterState().workerGroupFilter).toBeUndefined();
    expect(instance.buildFilterState().sbtFilter).toEqual(sbtFilter);
  });
  it('reapplies question and AI candidates when membership resolves without a response-cache change', () => {
    const instance = new QuestionFilter({ questions: [{ id: 'q1' }], workerGroupAllowedQuestionIds: [] });
    instance.handleApplyFilters = jest.fn();
    instance.queueAutoApplyAiFilter = jest.fn();
    instance.setState = (_patch: unknown, done: () => void) => done();
    const previousProps = instance.props;
    instance.props = { ...previousProps, workerGroupAllowedQuestionIds: ['q1'] };
    instance.componentDidUpdate(previousProps, instance.state);
    expect(instance.handleApplyFilters).toHaveBeenCalledWith(true);
    expect(instance.queueAutoApplyAiFilter).toHaveBeenCalledWith('update:questions-or-responses');
    instance.handleApplyFilters.mockClear();
    instance.componentDidUpdate({ ...instance.props, workerGroupAllowedQuestionIds: ['q1'] }, instance.state);
    expect(instance.handleApplyFilters).not.toHaveBeenCalled();
  });
});

describe('SBT filter state resets and AI Top-N override isolation', () => {
  it('bypasses stale SBT response maps and holder waiting during AI Top-N override, and clears stale maps on chip removal', () => {
    const onFilter = jest.fn();
    const sbtGroup = { address: '0x' + 'a'.repeat(40), name: 'Core' };
    const sbtFilter = { selectedSBTGroupsResponder: [sbtGroup] };
    const q1 = { id: 'q1', prompt: 'Q1', type: 'binary' };
    const q2 = { id: 'q2', prompt: 'Q2', type: 'binary' };
    const instance = new QuestionFilter({
      resultsMode: true,
      creatorAndResponderMode: true,
      onFilter,
      questions: [q1, q2],
      sessionConfig: {
        slug: 'test',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
      },
    });
    instance.setState = (patch: unknown, done?: () => void) => {
      const next = typeof patch === 'function' ? patch(instance.state) : patch;
      if (next) instance.state = { ...instance.state, ...next };
      done?.();
    };
    instance.state = {
      ...instance.state,
      mergedQuestions: [q1, q2],
      sbtFilterLocalState: sbtFilter,
      pendingSbtFilteredQuestions: [q1],
      sbtFilteredQuestions: [q1],
      sbtResponsesByQuestion: { q1: [{ responder: '0x111' }] },
      resolvedSbtSelection: '',
      aiFilterApplied: true,
      aiSearchQuery: 'governance',
      aiCombineWithOtherFilters: false,
      aiRankedQuestionIds: ['q2', 'q1'],
      aiAppliedTopN: 2,
    };

    // In AI Top-N Override mode, emit the AI-ranked questions array directly instead of waiting on or truncating via disabled SBT maps
    instance.handleApplyFilters(true);
    expect(onFilter).toHaveBeenLastCalledWith(
      [q2, q1],
      expect.objectContaining({ aiFilter: 'governance', aiCombine: false }),
    );

    // Removing the last SBT chip resets pendingSbtFilteredQuestions / sbtResponsesByQuestion and reapplies immediately
    onFilter.mockClear();
    instance.state = { ...instance.state, aiFilterApplied: false, aiSearchQuery: '' };
    instance.removeSBTFilterItem({ role: 'responderInclude', sbtAddress: sbtGroup.address });
    expect(instance.state.sbtResponsesByQuestion).toBeNull();
    expect(instance.state.pendingSbtFilteredQuestions).toBeNull();
    expect(onFilter).toHaveBeenLastCalledWith([q1, q2], expect.any(Object));
  });
});
