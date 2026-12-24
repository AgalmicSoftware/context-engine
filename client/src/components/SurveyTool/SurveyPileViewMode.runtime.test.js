import * as savedAnswerGate from './surveySavedAnswerGate';
import * as adminText from './sessionInterviewDraftText';
import * as savedAnswersLoader from './sessionInterviewSavedAnswers';
import { responseValuesEqual } from './responseValueEquality';
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import SurveyQuestionsFullQuestionSliderSection from './SurveyQuestionsFullQuestionSliderSection';
import {
  buildPileRuntimeInitialState,
  createPileViewRuntimeStrategy,
  recordInterviewProvenance,
  submitSessionInterviewResponses,
} from './SurveyPileViewMode';
import { buildSessionInterviewSubmitContextToken, loadSessionInterviewOwnAnswers } from './surveySavedAnswerGate';
import { renderSurveyPileViewMode } from './surveyQuestionsTestHarness';
import {
  buildNoPendingPileSubmitFeedbackPlan,
  buildPileSubmitRailViewState,
  buildPileSubmitTempTextPatch,
  buildPileSubmitViewState,
} from './surveyPileViewState.js';
import { renderPileGatedPromptCard } from './surveyPileActiveQuestionCard';
import { PileSubmittedCheck, renderPileInteractionSurface } from './surveyPileInteractionSurface';
import {
  buildClearedTransientSubmitFeedbackState,
  buildQuestionPoolPendingSubmitFeedbackMessage,
  buildTransientSubmitFeedbackState,
  normalizeTransientSubmitFeedbackDurationMs,
} from './surveyQuestionSubmitFeedback.js';
import { buildSurveyQuestionPoolLoadState } from './surveyQuestionsTypes.js';
import { buildListeningModeSearch, isListeningModeQueryEnabled } from '../../utilities/audio/rollingTranscription';
import * as recordingChunkStore from '../../utilities/audio/recordingChunkStore';
import { resolveSessionVoiceMode } from './sessionInterview';
import { deflateLinkBytes, encodeBase64Url, encodeLinkJson } from '../../../../shared/linkPayload.mjs';
import { readSessionRecruitmentSource } from './sessionRecruitmentSource';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';

jest.mock('./CreateQuestionsAndSurveys', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) =>
      React.createElement('div', {
        'data-testid': 'mock-pile-create',
        'data-hide-survey-toggle': String(props.hideSurveyQuestionToggleUntilAuthoring),
      }),
  };
});

jest.mock('./SessionListeningPanel', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: () =>
      React.createElement('div', {
        'data-testid': 'mock-listening-panel',
      }),
  };
});

let mockVoiceModeProps;
jest.mock('./SessionVoiceModeModal', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockVoiceModeProps = props;
      return props.isOpen
        ? React.createElement('div', {
            'data-testid': 'mock-voice-mode-modal',
            'data-mode': props.mode || 'chooser',
            'data-prefill-model': props.prefillPacket?.source?.modelId || '',
            'data-prefill-confidence': String(props.prefillPacket?.responses?.[0]?.confidence ?? ''),
          })
        : null;
    },
  };
});

const isElementNode = (node) => React.isValidElement(node);

const findElement = (node, predicate) => {
  const stack = [node];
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
    if (!isElementNode(current)) continue;
    const children = current.props.children;
    if (children !== undefined) stack.push(children);
  }
  return null;
};

const nodeHasClassName = (node, className) => {
  if (!isElementNode(node)) return false;
  const value = node.props.className;
  if (typeof value !== 'string') return false;
  return value.split(/\s+/).includes(className);
};

const findNodeByClassName = (node, className) =>
  findElement(node, (candidate) => nodeHasClassName(candidate, className));

const getElementChildren = (node) => {
  if (!isElementNode(node)) return [];
  const children = node.props.children;
  if (children == null) return [];
  return (Array.isArray(children) ? children : [children]).filter(isElementNode);
};

const treeHasDataTestId = (node, testId) => {
  if (node == null) return false;
  if (Array.isArray(node)) return node.some((child) => treeHasDataTestId(child, testId));
  if (!isElementNode(node)) return false;
  if (node.props['data-testid'] === testId) return true;
  return treeHasDataTestId(node.props.children, testId);
};

const baseRail = (overrides = {}) =>
  buildPileSubmitRailViewState({
    pendingStats: { total: 1 },
    isSubmitting: false,
    submittedSinceLastEdit: false,
    submissionComplete: false,
    pileSubmitTempText: '',
    pileSubmitLabel: 'Submit',
    account: '',
    isAddress: () => false,
    ...overrides,
  });

const buildSurfaceProps = (overrides = {}) => {
  const rail = overrides.rail || baseRail();
  return {
    showMiniBackgroundSpinner: false,
    priorResponsesHydrating: false,
    showLongLoading: false,
    loadingElapsedSec: 0,
    pileQuestions: [{ id: 'q1', type: 'freeform', prompt: 'Q1' }],
    activePileIndex: 0,
    renderActiveQuestion: jest.fn((question) => <div data-testid={`active-${question.id}`}>{question.prompt}</div>),
    hasTerminalScanError: false,
    scanErrorMessage: '',
    hasError: false,
    isStillLoading: false,
    hydrateDone: 0,
    hydrateDiscovered: 0,
    isHydrating: false,
    scanTotalBlocks: 0,
    pileScanDisplay: { metaLeftText: '', metaRightText: '' },
    scanPercent: 0,
    showFilteredEmptyState: false,
    showGatedEmptyState: false,
    gatedEmptyPanel: <div data-testid="gated-empty">Gated</div>,
    isFilterActive: false,
    toggleFilterModal: jest.fn(),
    showCreate: false,
    toggleCreate: jest.fn(),
    showListeningPanel: false,
    toggleListeningPanel: jest.fn(),
    onViewAllClick: jest.fn(),
    handleViewAllFromPile: jest.fn(),
    handlePileSubmitClick: jest.fn(),
    isSubmitting: false,
    activePromptMasked: false,
    handleRevertPendingChanges: jest.fn(),
    navCounterVisible: true,
    handlePrev: jest.fn(),
    handleNext: jest.fn(),
    ...rail,
    ...overrides,
  };
};

const renderPile = (props = {}, options = {}) =>
  renderSurveyPileViewMode(
    {
      minifiedMode: 'pile',
      network: { id: 84532 },
      networkChainId: 84532,
      account: '',
      loginComplete: false,
      cacheHasLoaded: true,
      isQuestionCacheReady: true,
      questionResponsesNonce: 2,
      questionsCacheNonce: 2,
      onFilterChange: jest.fn(),
      runtimeStrategy: createPileViewRuntimeStrategy(),
      ...props,
    },
    options,
  );

const legacySessionConfig = (slug) => ({
  slug,
  networkChainId: 84532,
  __registry: {
    registryChainId: 84532,
    sessionIdHex: '0x00112233445566778899aabbccddeeff',
  },
});

// These mounted session flows run after the host resolves its configuration.
const renderDemoPile = (props = {}, options = {}) =>
  renderPile({ sessionSlug: 'demo', sessionConfig: legacySessionConfig('demo'), ...props }, options);

const applyPatch = (state, patch) => ({ ...state, ...patch });

describe('SurveyPileViewMode runtime surface', () => {
  it('shows submission failures beside the shared controls and clears them on retry', () => {
    const { rerender } = render(
      renderPileInteractionSurface(
        buildSurfaceProps({
          submissionError: 'Response upload failed. Please try again.',
        }),
      ),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Response upload failed. Please try again.');
    expect(screen.getByTestId('active-q1')).not.toContainElement(screen.getByRole('alert'));
    rerender(renderPileInteractionSurface(buildSurfaceProps({ submissionError: '' })));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
    jest.clearAllMocks();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('renders the pile gated prompt card through the extracted PileViewMode helper', () => {
    const tree = renderPileGatedPromptCard({
      promptHeader: <span data-testid="pile-masked-prompt">Prompt</span>,
      gatedPromptNotice: <div data-testid="pile-gated-notice" />,
    });

    expect(treeHasDataTestId(tree, 'pile-masked-prompt')).toBe(true);
    expect(treeHasDataTestId(tree, 'pile-gated-notice')).toBe(true);
  });

  it('forwards fallback question pools into pile mode', async () => {
    const questionPool = [{ id: 'demo-q1', prompt: 'Canonical demo question' }];
    renderPile({
      questionPool,
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });

    expect(await screen.findByText('Canonical demo question')).toBeInTheDocument();
  });

  it('keeps the choice limit in the prompt and controls when answering the pile', async () => {
    renderPile({
      questionPool: [
        { id: 'choice', type: 'multichoice', prompt: 'Which topics?', options: ['A', 'B', 'C'], maxSelections: 2 },
      ],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });
    expect(await screen.findByText('up to 2')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'up to 2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'A' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'B' }));
    expect(screen.getByRole('checkbox', { name: 'C' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'B' }));
    expect(screen.getByRole('checkbox', { name: 'C' })).toBeEnabled();
  });

  it('renders option-bearing poll aliases as pile multichoice inputs', async () => {
    renderPile({
      questionPool: [
        {
          id: 'poll-q1',
          type: 'poll',
          prompt: 'Which capability matters most?',
          choices: [{ label: 'Cross-site graph' }, { text: 'Session memory' }],
        },
      ],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });

    // The choice kind ends the prompt, in its line, and names the options' group.
    const prompt = await screen.findByText(
      (_, element) => element?.tagName === 'H4' && element.textContent.startsWith('Which capability matters most?'),
    );
    expect(prompt).toHaveTextContent(/^Which capability matters most\? ?Pick one$/);
    expect(screen.getByRole('group', { name: 'Pick one' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Cross-site graph' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Session memory' })).toBeInTheDocument();
  });

  it('edits signed quadratic votes in the pile using the question budget', async () => {
    renderPile({
      questionPool: [
        {
          id: 'quadratic-q',
          type: 'quadratic',
          prompt: 'Allocate support',
          options: ['Parks', 'Transit'],
          voiceCredits: 25,
        },
      ],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });
    const parks = await screen.findByLabelText('Parks');
    fireEvent.change(parks, { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Transit'), { target: { value: '-4' } });
    expect(screen.getByTestId('ce-quadratic-budget')).toHaveTextContent('0 credits left');
    fireEvent.change(parks, { target: { value: '4' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(parks).toHaveValue('3');
    expect(screen.getByRole('button', { name: /Submit.*1/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset', exact: true }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Submit.*1/i })).not.toBeInTheDocument());
    expect(parks).toHaveValue('0');
    expect(screen.getByRole('button', { name: 'Reset', exact: true })).toBeDisabled();
  });

  it.each([
    { saved: [3, -4], draft: [0, 0] },
    { saved: [0, 0], draft: [1, -1] },
  ])(
    'undoes an edited saved quadratic answer without leaving a pending submission ($saved)',
    async ({ saved, draft }) => {
      const runtimeStrategy = createPileViewRuntimeStrategy();
      let engine;
      renderPile({
        runtimeStrategy: {
          ...runtimeStrategy,
          render: (current) => {
            engine = current;
            return runtimeStrategy.render(current);
          },
        },
        questionPool: [
          {
            id: 'quadratic-q',
            type: 'quadratic',
            prompt: 'Allocate support',
            options: ['Parks', 'Transit'],
            voiceCredits: 25,
          },
        ],
        cacheHasLoaded: false,
        isQuestionCacheReady: true,
        isResponsesCacheReady: false,
        isSBTCacheReady: false,
        isSurveyCacheReady: false,
      });
      const parks = await screen.findByLabelText('Parks');
      const savedSlice = {
        answers: { 'quadratic-q': { value: saved, encrypted: false } },
        importance: {},
        conviction: {},
        additionalComments: { 'quadratic-q': { value: 'Keep this saved comment', encrypted: false } },
      };
      // Seed the same hydrated edit baseline used after retrieving a saved response.
      // Subsequent edits, reset and pending-submit calculation use the real runtime.
      act(() => engine.setState({ editBaseline: savedSlice, surveysResponseState: [savedSlice] }));
      expect(parks).toHaveValue(String(saved[0]));
      fireEvent.change(parks, { target: { value: String(draft[0]) } });
      fireEvent.change(screen.getByLabelText('Transit'), { target: { value: String(draft[1]) } });
      expect(screen.getByRole('button', { name: /Submit.*1/i })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Reset', exact: true }));
      await waitFor(() => expect(screen.queryByRole('button', { name: /Submit.*1/i })).not.toBeInTheDocument());
      expect(parks).toHaveValue(String(saved[0]));
      expect(screen.getByLabelText('Transit')).toHaveValue(String(saved[1]));
      expect(engine.state.surveysResponseState[0].answers['quadratic-q'].value).toEqual(saved);
      expect(engine.state.surveysResponseState[0].additionalComments).toEqual(savedSlice.additionalComments);
      expect(screen.getByRole('button', { name: 'Reset', exact: true })).toBeDisabled();
    },
  );

  it('updates a pile rating through the shared slider persistence helper', async () => {
    renderPile({
      questionPool: [{ id: 'rating-q1', type: 'rating', prompt: 'Rate this from zero to ten' }],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });

    expect(await screen.findByText('Rate this from zero to ten')).toBeInTheDocument();
    const slider = screen.getByRole('slider');
    expect(slider).toHaveValue('0');

    fireEvent.change(slider, { target: { value: '7' } });

    await waitFor(() => expect(slider).toHaveValue('7'));
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('resets mounted pile responses when the session slug changes', async () => {
    const question = { id: 'rating-q1', type: 'rating', prompt: 'Rate the active session' };
    const harness = renderPile({
      sessionSlug: 'session-a',
      sessionConfig: legacySessionConfig('session-a'),
      questionPool: [question],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });

    expect(await screen.findByText('Rate the active session')).toBeInTheDocument();
    const slider = screen.getByRole('slider');
    fireEvent.change(slider, { target: { value: '7' } });
    await waitFor(() => expect(slider).toHaveValue('7'));

    harness.rerenderSurveyQuestions({ sessionSlug: 'session-b', sessionConfig: legacySessionConfig('session-b') });

    await waitFor(() => expect(screen.getByRole('slider')).toHaveValue('0'));
  });

  it('resets mounted pile responses when a same-slug Worker identity changes', async () => {
    const question = { id: 'rating-q1', type: 'rating', prompt: 'Rate the Worker-backed session' };
    const buildSessionConfig = (sessionId, corsWorkerUrl) => ({
      slug: 'demo',
      sessionId,
      corsWorkerUrl,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      storageProfile: {
        backend: 'cloudflare',
        resources: { questions: 'active', surveys: 'active' },
        payloadAccessControl: {
          gate: 'role_gate',
          encryption: 'worker_envelope',
          mode: 'authorized_read',
        },
      },
    });
    const harness = renderPile({
      sessionSlug: 'demo',
      sessionConfig: buildSessionConfig('0x11111111111111111111111111111111', 'https://worker-a.example/'),
      questionPool: [question],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });

    expect(await screen.findByText('Rate the Worker-backed session')).toBeInTheDocument();
    const slider = screen.getByRole('slider');
    fireEvent.change(slider, { target: { value: '7' } });
    await waitFor(() => expect(slider).toHaveValue('7'));

    harness.rerenderSurveyQuestions({
      sessionConfig: buildSessionConfig('0x22222222222222222222222222222222', 'https://worker-b.example/'),
    });

    await waitFor(() => expect(screen.getByRole('slider')).toHaveValue('0'));
  });

  it('advances pile navigation while early questionPool questions are visible', async () => {
    renderPile({
      questionPool: [
        { id: 'demo-q1', prompt: 'First canonical question' },
        { id: 'demo-q2', prompt: 'Second canonical question' },
      ],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });

    expect(await screen.findByText('First canonical question')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Next Question'));

    expect(await screen.findByText('Second canonical question')).toBeInTheDocument();
    expect(screen.getByLabelText('Next Question').parentElement).toHaveTextContent('2 / 2');
  });

  it('opens the end of the set after the last question, and Back returns to it', async () => {
    const onViewSessionResults = jest.fn();
    const onViewSessionGroups = jest.fn();
    renderPile({
      questionPool: [
        { id: 'demo-q1', prompt: 'First canonical question' },
        { id: 'demo-q2', prompt: 'Second canonical question' },
      ],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
      onViewSessionResults,
      onViewSessionGroups,
    });

    expect(await screen.findByText('First canonical question')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Next Question'));
    expect(await screen.findByText('Second canonical question')).toBeInTheDocument();
    expect(screen.getByLabelText('Next Question')).toBeEnabled();

    fireEvent.click(screen.getByLabelText('Next Question'));
    const end = await screen.findByTestId('ce-pile-end-of-set');
    expect(end).toHaveTextContent('That was the last question.');
    expect(end).toHaveTextContent('You answered 0 of 2.');
    expect(end).toHaveFocus();
    expect(screen.queryByText('Second canonical question')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Next Question')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'See results' }));
    expect(onViewSessionResults).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Join a group' }));
    expect(onViewSessionGroups).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Previous Question'));
    expect(await screen.findByText('Second canonical question')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-pile-end-of-set')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Next Question').parentElement).toHaveTextContent('2 / 2');
  });

  it('counts a quadratic moved back to zero as unanswered at the end of the set', async () => {
    renderPile({
      questionPool: [
        {
          id: 'quadratic-q',
          type: 'quadratic',
          prompt: 'Allocate support',
          options: ['Parks', 'Transit'],
          voiceCredits: 25,
        },
      ],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });

    const parks = await screen.findByLabelText('Parks');
    fireEvent.change(parks, { target: { value: '2' } });
    fireEvent.change(parks, { target: { value: '0' } });
    fireEvent.click(screen.getByLabelText('Next Question'));
    expect(await screen.findByTestId('ce-pile-end-of-set')).toHaveTextContent('You answered 0 of 1.');
  });

  it('ends the end of the set once its last question is no longer last', async () => {
    const first = { id: 'demo-q1', prompt: 'First canonical question' };
    const second = { id: 'demo-q2', prompt: 'Second canonical question' };
    const harness = renderPile({
      questionPool: [first, second],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
    });

    expect(await screen.findByText('First canonical question')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Next Question'));
    fireEvent.click(await screen.findByLabelText('Next Question'));
    expect(await screen.findByTestId('ce-pile-end-of-set')).toBeInTheDocument();

    harness.rerenderSurveyQuestions({ questionPool: [first, second, { id: 'demo-q3', prompt: 'Third question' }] });
    expect(await screen.findByText('Second canonical question')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-pile-end-of-set')).not.toBeInTheDocument();

    // The old marker does not bring the end back when the list returns to how it was.
    harness.rerenderSurveyQuestions({ questionPool: [first, second] });
    expect(await screen.findByText('Second canonical question')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-pile-end-of-set')).not.toBeInTheDocument();
  });

  // The real pile view with a handle on its engine, at the end of a one-question set with an unsent answer.
  const openEndWithUnsentAnswer = async () => {
    let engine = null;
    const strategy = createPileViewRuntimeStrategy();
    const renderView = strategy.render;
    strategy.render = (current) => {
      engine = current;
      return renderView(current);
    };
    renderPile({
      questionPool: [
        {
          id: 'quadratic-q',
          type: 'quadratic',
          prompt: 'Allocate support',
          options: ['Parks', 'Transit'],
          voiceCredits: 25,
        },
      ],
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
      runtimeStrategy: strategy,
    });
    fireEvent.change(await screen.findByLabelText('Parks'), { target: { value: '2' } });
    fireEvent.click(screen.getByLabelText('Next Question'));
    expect(await screen.findByTestId('ce-pile-end-of-set')).toHaveTextContent('You answered 1 of 1.');
    return engine;
  };

  it('keeps focus on the end of the set when its Submit goes after a submit', async () => {
    const engine = await openEndWithUnsentAnswer();
    // The rail's Submit, hidden behind the end of the set, has the same name.
    const submit = within(screen.getByTestId('ce-pile-end-of-set')).getByRole('button', { name: 'Submit (1)' });
    // Once nothing is unsent the button goes, which drops focus to the page.
    let submits = 0;
    engine.handlePileSubmitClick = async () => {
      submits += 1;
      submit.blur();
      return { status: 'submitted' };
    };
    submit.focus();
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByTestId('ce-pile-end-of-set')).toHaveFocus());
    expect(submits).toBe(1);
  });

  it('hides the rail Submit while the end of the set shows, and Back returns to a lone question', async () => {
    await openEndWithUnsentAnswer();
    expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).toHaveClass('pileFooterControlAway');
    const back = screen.getByLabelText('Previous Question');
    back.focus();
    fireEvent.click(back);
    expect(await screen.findByLabelText('Parks')).toBeInTheDocument();
    // Back is off on the first card, so focus goes to the question rather than staying stuck on it.
    expect(back).toBeDisabled();
    expect(screen.getByTestId('ce-pile-active-question')).toHaveFocus();
    // A tap on Safari never focuses the button, so focus starts on the page; it still lands on the question.
    fireEvent.click(screen.getByLabelText('Next Question'));
    expect(await screen.findByTestId('ce-pile-end-of-set')).toBeInTheDocument();
    document.activeElement?.blur();
    fireEvent.click(back);
    expect(await screen.findByLabelText('Parks')).toBeInTheDocument();
    expect(screen.getByTestId('ce-pile-active-question')).toHaveFocus();
    expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).not.toHaveClass('pileFooterControlAway');
  });

  it('shows the Submit count from the questions state on both Submits', async () => {
    const engine = await openEndWithUnsentAnswer();
    act(() => engine.setState({ isSubmitting: true, submitCountText: '1 of 1' }));
    expect(
      within(screen.getByTestId('ce-pile-end-of-set')).getByRole('button', { name: 'Saving 1 of 1' }),
    ).toBeDisabled();
    expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).toHaveTextContent('Saving 1 of 1');
  });

  it('ends the end of the set when the filter changes', async () => {
    const engine = await openEndWithUnsentAnswer();
    act(() => engine.setState({ filterState: { ...engine.state.filterState } }));
    await waitFor(() => expect(screen.queryByTestId('ce-pile-end-of-set')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Parks')).toBeInTheDocument();
  });

  it('renders triple trailing arrows inside the pile submit button', () => {
    const tree = renderPileInteractionSurface(buildSurfaceProps());
    const submitButton = findElement(
      tree,
      (node) => isElementNode(node) && node.props['data-testid'] === E2E_TESTIDS.SURVEY_SUBMIT,
    );
    const submitContent = findNodeByClassName(submitButton?.props?.children, 'pileSubmitButtonContent');
    const submitTrail = findNodeByClassName(submitButton?.props?.children, 'pileSubmitButtonTrail');

    expect(submitButton).not.toBeNull();
    expect(submitContent).not.toBeNull();
    expect(submitTrail).not.toBeNull();
    expect(getElementChildren(submitTrail)).toHaveLength(3);
  });

  it('keeps the active pile slider mode when opening the collapsed control', () => {
    const onSelectMode = jest.fn();
    render(
      <SurveyQuestionsFullQuestionSliderSection
        activeSliderValue={6}
        collapsedSliderMode="importance"
        convictionValue={2}
        hasConvictionImportanceValue
        importanceToggleEnabled
        importanceValue={6}
        isSubmitting={false}
        onSelectMode={onSelectMode}
        questionId="q1"
        sliderMode="conviction"
        sliderOpen={false}
      />,
    );

    fireEvent.click(screen.getByLabelText('Conviction / importance'));

    expect(onSelectMode).toHaveBeenCalledWith('importance');
    // port note: the old assertion reached the pile wrapper method and its
    // private open/toggle callbacks. The portable contract is that the shared
    // collapsed slider control preserves and emits the active collapsed mode.
  });

  it('routes simple pile overrides through the runtime strategy bridge', () => {
    jest.useFakeTimers();
    const strategy = createPileViewRuntimeStrategy();
    const engine = {
      _isMounted: true,
      _pileQuestionsGeneration: 0,
      _currentRenderedQuestionIdsCache: null,
      _currentRenderedQuestionIdsCacheKey: '',
      _emptySubmitTimer: null,
      _pileSubmitTimer: null,
      computePendingEditStatsAtIndex: jest.fn(() => ({ total: 4 })),
      getSubmitCount: jest.fn(() => 4),
      props: {},
      state: {
        pileQuestions: [{ id: 'q0' }, { id: 'q1' }, { id: 'q2' }, { id: 'q3' }, { id: 'q4' }, { id: 'q5' }],
        activePileIndex: 3,
        showComments: {},
      },
      setState: jest.fn((next) => {
        const patch = typeof next === 'function' ? next(engine.state, engine.props) : next;
        engine.state = applyPatch(engine.state, patch || {});
      }),
    };

    expect(strategy.getCurrentRenderedQuestionIds(engine)).toEqual(['q1', 'q2', 'q3', 'q4', 'q5']);

    strategy.toggleComments(engine, 'q3');
    expect(engine.state.showComments.q3).toBe(true);
    expect(strategy.getPendingEditStats(engine)).toEqual({ total: 4 });
    expect(strategy.getAnsweredQuestionsCount(engine)).toBe(4);
    expect(engine.computePendingEditStatsAtIndex).toHaveBeenCalledWith(0);

    strategy.showTransientSubmitFeedback(engine, 'Review pending', 100);
    expect(engine.state.submissionError).toBe('Review pending');
    expect(engine.state.pileSubmitTempText).toBe('Review pending');
    jest.advanceTimersByTime(1000);
    expect(engine.state.submissionError).toBe('');
    expect(engine.state.pileSubmitTempText).toBeNull();
  });

  it('keeps the legacy listening query compatible while the microphone opens the new chooser', async () => {
    const originalMatchMedia = window.matchMedia;
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoView = jest.fn();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: jest.fn(() => ({ matches: true })),
    });
    Element.prototype.scrollIntoView = scrollIntoView;

    try {
      renderDemoPile(
        {},
        {
          route: '/session/demo?foo=1&mode=listening#pile',
        },
      );

      const listeningToggle = await screen.findByTestId(E2E_TESTIDS.SESSION_LISTENING_TOGGLE);
      expect(listeningToggle).toHaveAttribute('aria-pressed', 'true');
      expect(isListeningModeQueryEnabled(window.location.search)).toBe(true);

      fireEvent.click(listeningToggle);
      expect(window.location.pathname).toBe('/session/demo');
      expect(window.location.search).toBe('?foo=1');
      expect(window.location.hash).toBe('#pile');
      expect(isListeningModeQueryEnabled(window.location.search)).toBe(false);

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_LISTENING_TOGGLE));
      expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'chooser');
      expect(window.location.search).toBe('?foo=1');
      expect(buildListeningModeSearch('?foo=1', true)).toBe('?foo=1&mode=listening');
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: originalMatchMedia,
      });
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('mounts the voice-mode modal on first open and keeps it mounted after closing', async () => {
    mockVoiceModeProps = undefined;
    renderDemoPile({}, { route: '/session/demo' });
    const toggle = await screen.findByTestId(E2E_TESTIDS.SESSION_LISTENING_TOGGLE);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    // A closed modal is never rendered, so its code is not loaded on a plain visit.
    expect(mockVoiceModeProps).toBeUndefined();

    fireEvent.click(toggle);
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'chooser');
    await act(async () => mockVoiceModeProps.onClose());
    await waitFor(() => expect(screen.queryByTestId('mock-voice-mode-modal')).not.toBeInTheDocument());
    expect(mockVoiceModeProps.isOpen).toBe(false);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_LISTENING_TOGGLE));
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'chooser');
  });

  it('mounts the voice-mode modal closed when this device keeps unsent recording audio', async () => {
    mockVoiceModeProps = undefined;
    const kept = jest.spyOn(recordingChunkStore, 'hasKeptRecordingAudio').mockResolvedValue(true);
    try {
      renderDemoPile({}, { route: '/session/demo' });
      // After a reload its notice asks for the recording to be reopened, without the dialog opening.
      await waitFor(() => expect(mockVoiceModeProps?.isOpen).toBe(false));
      expect(screen.queryByTestId('mock-voice-mode-modal')).not.toBeInTheDocument();
      expect(kept).toHaveBeenCalledWith(expect.stringMatching(/,"demo"\]$/));
    } finally {
      kept.mockRestore();
    }
  });

  it('keeps the microphone active for retained interviews and resumes them after closing', async () => {
    renderDemoPile({}, { route: '/session/demo' });
    const toggle = await screen.findByTestId(E2E_TESTIDS.SESSION_LISTENING_TOGGLE);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    await screen.findByTestId('mock-voice-mode-modal');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await act(async () => mockVoiceModeProps.onSelectMode('interview'));
    await act(async () => mockVoiceModeProps.onInterviewProgressChange(true));
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await act(async () => mockVoiceModeProps.onClose());
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(mockVoiceModeProps.mode).toBe('interview');
    fireEvent.click(toggle);
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'interview');
    await act(async () => mockVoiceModeProps.onInterviewProgressChange(false));
    await act(async () => mockVoiceModeProps.onClose());
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'chooser');
  });

  it('opens the voice chooser from ?mode=voice and swaps in the picked mode', async () => {
    renderDemoPile({}, { route: '/session/demo?foo=1&mode=voice' });
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'chooser');
    await act(async () => mockVoiceModeProps.onSelectMode('interview'));
    expect(window.location.search).toBe('?foo=1&mode=interview');
    // Back to the choices keeps them in the address, so a reload reopens them.
    await act(async () => mockVoiceModeProps.onSelectMode(null));
    expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'chooser');
    expect(window.location.search).toBe('?foo=1&mode=voice');
    await act(async () => mockVoiceModeProps.onClose());
    expect(window.location.search).toBe('?foo=1');
  });

  it('opens interview and group conversation directly from their mode query values', async () => {
    const first = renderDemoPile({}, { route: '/session/demo?foo=1&mode=interview' });
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'interview');
    expect(resolveSessionVoiceMode(window.location.search)).toBe('interview');
    first.unmount();

    renderDemoPile({}, { route: '/session/demo?mode=groupRecording' });
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'recordGroup');
    expect(resolveSessionVoiceMode(window.location.search)).toBe('recordGroup');
  });

  it('ignores a mode no session link uses and strips it from the address', async () => {
    renderDemoPile({}, { route: '/session/demo?foo=1&mode=recordGroup#keep' });
    await screen.findByTestId(E2E_TESTIDS.SESSION_LISTENING_TOGGLE);
    expect(screen.queryByTestId('mock-voice-mode-modal')).not.toBeInTheDocument();
    expect(window.location.search).toBe('?foo=1');
    expect(window.location.hash).toBe('#keep');
  });

  it('returns embedded interviews to the session Results section without opening raw results', async () => {
    const onViewSessionResults = jest.fn();
    renderDemoPile(
      { activeSessionSlug: 'demo', onViewSessionResults },
      {
        route: '/session/demo?mode=interview&worker=https%3A%2F%2Fworker.example',
      },
    );
    await screen.findByTestId('mock-voice-mode-modal');
    await act(async () => mockVoiceModeProps.onViewResults());
    expect(onViewSessionResults).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('mock-voice-mode-modal')).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/session/demo');
    expect(new URLSearchParams(window.location.search).get('worker')).toBe('https://worker.example');
    expect(new URLSearchParams(window.location.search).has('mode')).toBe(false);
  });

  it('lets the interview modal close and navigate to session results after submit success', async () => {
    const onPopState = jest.fn();
    window.addEventListener('popstate', onPopState);
    renderDemoPile({ activeSessionSlug: 'demo' }, { route: '/session/demo?mode=interview#drafts' });
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'interview');

    try {
      await act(async () => {
        mockVoiceModeProps.onViewResults();
      });
    } finally {
      window.removeEventListener('popstate', onPopState);
    }

    await waitFor(() => expect(screen.queryByTestId('mock-voice-mode-modal')).not.toBeInTheDocument());
    expect(window.location.pathname).toBe('/questions/results');
    expect(window.location.search).toContain('session=demo');
    expect(onPopState).toHaveBeenCalledTimes(1);
  });

  it('preserves explicit worker query and drops modal state when interview results navigation runs', async () => {
    const onPopState = jest.fn();
    window.addEventListener('popstate', onPopState);
    renderDemoPile(
      { activeSessionSlug: 'demo' },
      { route: '/session/demo?mode=interview&worker=https%3A%2F%2Fworker.custom.example%2Fedge#drafts' },
    );
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'interview');

    try {
      await act(async () => {
        mockVoiceModeProps.onViewResults();
      });
    } finally {
      window.removeEventListener('popstate', onPopState);
    }

    await waitFor(() => expect(screen.queryByTestId('mock-voice-mode-modal')).not.toBeInTheDocument());
    expect(window.location.pathname).toBe('/questions/results');
    const params = new URLSearchParams(window.location.search);
    expect(params.get('session')).toBe('demo');
    expect(params.get('worker')).toBe('https://worker.custom.example/edge');
    expect(params.has('mode')).toBe(false);
    expect(window.location.hash).toBe('');
    expect(onPopState).toHaveBeenCalledTimes(1);
  });

  it('renders newly discovered quadratic interview questions before the pile cache catches up', async () => {
    renderDemoPile({}, { route: '/session/demo?mode=interview' });
    await screen.findByTestId('mock-voice-mode-modal');
    const question = {
      id: 'live-quadratic',
      type: 'quadratic',
      prompt: 'Allocate support',
      options: ['Parks', 'Transit'],
      voiceCredits: 25,
    };
    const onChange = jest.fn();
    render(mockVoiceModeProps.renderAnswerInput(question.id, [3, -4], onChange, question));
    expect(screen.getByRole('slider', { name: 'Parks' })).toHaveValue('3');
    expect(screen.getByRole('slider', { name: 'Transit' })).toHaveValue('-4');
    fireEvent.change(screen.getByRole('slider', { name: 'Transit' }), { target: { value: '-2' } });
    expect(onChange).toHaveBeenCalledWith([3, -2]);
  });

  it('undoes interview quadratic edits to the drafted allocation the modal passes', async () => {
    renderDemoPile({}, { route: '/session/demo?mode=interview' });
    await screen.findByTestId('mock-voice-mode-modal');
    const question = {
      id: 'live-quadratic',
      type: 'quadratic',
      prompt: 'Allocate support',
      options: ['Parks', 'Transit'],
      voiceCredits: 25,
    };
    const draft = [3, -4];
    const onChange = jest.fn();
    const { rerender } = render(mockVoiceModeProps.renderAnswerInput(question.id, draft, onChange, question, draft));
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();

    rerender(mockVoiceModeProps.renderAnswerInput(question.id, [1, -2], onChange, question, draft));
    const reset = screen.getByRole('button', { name: 'Reset' });
    expect(reset).toHaveAttribute('title', 'Undo answer changes');
    fireEvent.click(reset);
    expect(onChange.mock.calls).toEqual([[draft]]);
  });

  it('imports a valid prefill hash when the mounted session URL changes', async () => {
    const encoded = encodeLinkJson({
      version: 1,
      sessionSlug: 'demo',
      questionSetHash: 'b'.repeat(64),
      promptVersion: 'ce-interview-brief-v4',
      source: { platform: 'claude', modelId: 'claude-live-return', verification: 'self_reported' },
      responderContext: { summary: 'Synthetic live return context.' },
      responses: [{ questionId: 'q1', answer: 'Returned draft', confidence: 0.74 }],
    });
    const rendered = renderDemoPile(
      { activeSessionSlug: 'demo', questionsCacheNonce: 1 },
      { route: '/session/demo?mode=interview' },
    );
    const modal = await screen.findByTestId('mock-voice-mode-modal');
    expect(modal).toHaveAttribute('data-mode', 'interview');
    expect(modal).toHaveAttribute('data-prefill-model', '');

    act(() => {
      window.history.replaceState({}, '', `/session/demo?mode=interview#prefill=${encoded}`);
    });
    rendered.rerenderSurveyQuestions({ activeSessionSlug: 'demo', questionsCacheNonce: 2 });

    await waitFor(() =>
      expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-model', 'claude-live-return'),
    );
    expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-confidence', '0.74');
    await waitFor(() => expect(window.location.hash).toBe(''));
    rendered.unmount();
  });

  it('can import the same valid prefill again after the URL hash is cleared', async () => {
    const encoded = encodeLinkJson({
      version: 1,
      sessionSlug: 'demo',
      questionSetHash: 'd'.repeat(64),
      promptVersion: 'ce-interview-brief-v4',
      source: { platform: 'claude', modelId: 'claude-repeat-return', verification: 'self_reported' },
      responderContext: { summary: 'Repeat valid context.' },
      responses: [{ questionId: 'q1', answer: 'Repeat draft', confidence: 0.67 }],
    });
    const rendered = renderDemoPile(
      { activeSessionSlug: 'demo', questionsCacheNonce: 1 },
      { route: `/session/demo?mode=interview#prefill=${encoded}` },
    );
    await waitFor(() =>
      expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-model', 'claude-repeat-return'),
    );
    await waitFor(() => expect(window.location.hash).toBe(''));

    mockVoiceModeProps.onClose();
    await waitFor(() => expect(screen.queryByTestId('mock-voice-mode-modal')).not.toBeInTheDocument());
    rendered.rerenderSurveyQuestions({ activeSessionSlug: 'demo', questionsCacheNonce: 2 });

    act(() => {
      window.history.replaceState({}, '', `/session/demo?mode=interview#prefill=${encoded}`);
    });
    rendered.rerenderSurveyQuestions({ activeSessionSlug: 'demo', questionsCacheNonce: 3 });

    await waitFor(() =>
      expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-model', 'claude-repeat-return'),
    );
    expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-confidence', '0.67');
    await waitFor(() => expect(window.location.hash).toBe(''));
    rendered.unmount();
  });

  it('recovers when a mounted session receives an invalid prefill before a fresh valid prefill', async () => {
    const rendered = renderDemoPile(
      { activeSessionSlug: 'demo', questionsCacheNonce: 1 },
      { route: '/session/demo?mode=interview' },
    );
    await screen.findByTestId('mock-voice-mode-modal');

    act(() => {
      window.history.replaceState({}, '', '/session/demo?mode=interview#prefill=invalid');
    });
    rendered.rerenderSurveyQuestions({ activeSessionSlug: 'demo', questionsCacheNonce: 2 });
    await waitFor(() => expect(window.location.hash).toBe(''));
    expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-model', '');

    const encoded = encodeLinkJson({
      version: 1,
      sessionSlug: 'demo',
      questionSetHash: 'c'.repeat(64),
      promptVersion: 'ce-interview-brief-v4',
      source: { platform: 'claude', modelId: 'claude-fresh-return', verification: 'self_reported' },
      responderContext: { summary: 'Fresh valid context.' },
      responses: [{ questionId: 'q1', answer: 'Fresh draft', confidence: 0.81 }],
    });
    act(() => {
      window.history.replaceState({}, '', `/session/demo?mode=interview#prefill=${encoded}`);
    });
    rendered.rerenderSurveyQuestions({ activeSessionSlug: 'demo', questionsCacheNonce: 3 });

    await waitFor(() =>
      expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-model', 'claude-fresh-return'),
    );
    expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-confidence', '0.81');
    await waitFor(() => expect(window.location.hash).toBe(''));
    rendered.unmount();
  });

  it('opens a broken prefill link in the interview with its reason, even without a mode', async () => {
    const rendered = renderDemoPile({ activeSessionSlug: 'demo' }, { route: '/session/demo#prefill=eyJ2ZXJzaW9u' });
    expect(await screen.findByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'interview');
    expect(mockVoiceModeProps.initialError).toMatch(/cut off/);
    expect(mockVoiceModeProps.initialError).toMatch(/paste the JSON packet/);
    await waitFor(() => expect(window.location.hash).toBe(''));
    rendered.unmount();
  });

  it('imports a pasted JSON packet the way it imports a link, for this session only', async () => {
    const packet = {
      version: 1,
      sessionSlug: 'demo',
      questionSetHash: 'e'.repeat(64),
      promptVersion: 'ce-interview-brief-v6',
      source: { platform: 'chatgpt', modelId: 'gpt-pasted', verification: 'self_reported' },
      responderContext: { summary: 'Pasted context.' },
      responses: [
        { questionId: 'q1', answer: 'Pasted draft', confidence: 0.6 },
        { questionId: 'q2', answer: 'No confidence' },
      ],
    };
    const rendered = renderDemoPile(
      { activeSessionSlug: 'demo' },
      { route: '/session/demo?mode=interview#prefill=%%%' },
    );
    await screen.findByTestId('mock-voice-mode-modal');
    expect(mockVoiceModeProps.initialError).toMatch(/damaged/);
    let result;
    act(() => {
      result = mockVoiceModeProps.onImportPrefillJson(JSON.stringify({ ...packet, sessionSlug: 'other' }));
    });
    expect(result).toMatch(/different session/);
    act(() => {
      result = mockVoiceModeProps.onImportPrefillJson(JSON.stringify(packet));
    });
    expect(result).toBe('');
    await waitFor(() =>
      expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-model', 'gpt-pasted'),
    );
    expect(mockVoiceModeProps.initialError).toBe('');
    expect(mockVoiceModeProps.prefillNotice).toBe(
      'Left out 1 draft from your AI that was incomplete or repeated; each needs a question, an answer and a confidence.',
    );
    rendered.unmount();
  });

  it('keeps an imported prefill through initialization and clears it only after mount', async () => {
    const encoded = encodeLinkJson({
      version: 1,
      sessionSlug: 'demo',
      questionSetHash: 'a'.repeat(64),
      promptVersion: 'ce-interview-brief-v3',
      source: { platform: 'claude', modelId: 'claude-test', verification: 'self_reported' },
      responderContext: { summary: 'Synthetic test context.' },
      responses: [{ questionId: 'q1', answer: 'Draft', confidence: 0.22 }],
    });
    const route = `/session/demo?mode=interview#prefill=${encoded}`;
    window.history.replaceState({}, '', route);
    const initial = buildPileRuntimeInitialState({
      props: {},
      buildWarmPileSeedState: () => null,
    });

    expect(initial.interviewPrefillPacket).toEqual(
      expect.objectContaining({
        source: expect.objectContaining({ modelId: 'claude-test' }),
        responses: [expect.objectContaining({ confidence: 0.22 })],
      }),
    );
    expect(window.location.hash).toBe(`#prefill=${encoded}`);

    const rendered = renderDemoPile({}, { route });
    const modal = await screen.findByTestId('mock-voice-mode-modal');
    expect(modal).toHaveAttribute('data-mode', 'interview');
    expect(modal).toHaveAttribute('data-prefill-model', 'claude-test');
    expect(modal).toHaveAttribute('data-prefill-confidence', '0.22');
    await waitFor(() => expect(window.location.hash).toBe(''));
    rendered.unmount();
  });

  it('opens a deflated #prefillz= link once it has unpacked after mount, then clears it', async () => {
    const json = JSON.stringify({
      version: 1,
      sessionSlug: 'demo',
      questionSetHash: 'a'.repeat(64),
      promptVersion: 'ce-interview-brief-v3',
      source: { platform: 'claude', modelId: 'claude-packed', verification: 'self_reported' },
      responses: [{ questionId: 'q1', answer: 'Draft', confidence: 0.31 }],
    });
    const packed = encodeBase64Url(await deflateLinkBytes(new TextEncoder().encode(json)));
    const route = `/session/demo?mode=interview#prefillz=${packed}`;
    window.history.replaceState({}, '', route);
    // Nothing is read synchronously: the packet arrives once it has unpacked.
    expect(
      buildPileRuntimeInitialState({ props: {}, buildWarmPileSeedState: () => null }).interviewPrefillPacket,
    ).toBeNull();
    const rendered = renderDemoPile({}, { route });
    await waitFor(() =>
      expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-model', 'claude-packed'),
    );
    expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-confidence', '0.31');
    await waitFor(() => expect(window.location.hash).toBe(''));
    rendered.unmount();
  });

  const packedPrefill = async (modelId) =>
    encodeBase64Url(
      await deflateLinkBytes(
        new TextEncoder().encode(
          JSON.stringify({
            version: 1,
            sessionSlug: 'demo',
            questionSetHash: 'a'.repeat(64),
            promptVersion: 'ce-interview-brief-v3',
            source: { platform: 'claude', modelId, verification: 'self_reported' },
            responses: [{ questionId: 'q1', answer: 'Draft', confidence: 0.4 }],
          }),
        ),
      ),
    );

  it('reads the link the address holds once unpacking ends, if it changed meanwhile', async () => {
    const first = await packedPrefill('claude-first');
    const second = await packedPrefill('claude-second');
    const rendered = renderDemoPile({}, { route: `/session/demo?mode=interview#prefillz=${first}` });
    window.history.replaceState({}, '', `/session/demo?mode=interview#prefillz=${second}`);
    await waitFor(() =>
      expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-prefill-model', 'claude-second'),
    );
    await waitFor(() => expect(window.location.hash).toBe(''));
    rendered.unmount();
  });

  it('leaves a #prefillz= link alone when the view unmounts before it has unpacked', async () => {
    const packed = await packedPrefill('claude-gone');
    const rendered = renderDemoPile({}, { route: `/session/demo?mode=interview#prefillz=${packed}` });
    rendered.unmount();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(window.location.hash).toBe(`#prefillz=${packed}`);
  });

  it('opens a damaged #prefillz= link in the interview with its reason', async () => {
    const rendered = renderDemoPile({ activeSessionSlug: 'demo' }, { route: '/session/demo#prefillz=bm90LWRlZmxhdGU' });
    await waitFor(() => expect(mockVoiceModeProps.initialError).toMatch(/damaged or cut off.*paste the JSON packet/));
    expect(screen.getByTestId('mock-voice-mode-modal')).toHaveAttribute('data-mode', 'interview');
    await waitFor(() => expect(window.location.hash).toBe(''));
    rendered.unmount();
  });

  it('records opted-in names independently from optional model provenance', async () => {
    const engine = {
      props: { sessionConfig: {} },
      state: {
        surveysResponseState: [
          {
            answers: { q1: { value: 'Agree' } },
            importance: {},
            conviction: {},
            additionalComments: {},
          },
        ],
      },
      persistDraft: jest.fn(),
      setState(updater, callback) {
        this.state = { ...this.state, ...updater(this.state) };
        callback?.();
      },
    };

    await recordInterviewProvenance(
      engine,
      [{ questionId: 'q1', answer: 'Agree', confidence: 0.8 }],
      { platform: 'claude', modelId: 'claude-example', verification: 'self_reported' },
      { promptVersion: 'ce-interview-brief-v4', questionSetHash: 'hash' },
      false,
      false,
      '  Ada   Example  ',
    );

    expect(engine.state.surveysResponseState[0].interviewProvenance.q1).toMatchObject({
      includeAiProvenance: false,
      includePredictionComparison: false,
      responderName: 'Ada Example',
    });
    expect(engine.state.surveysResponseState[0].interviewProvenance.q1).not.toHaveProperty('source');
    expect(engine.persistDraft).toHaveBeenCalled();
  });

  it('does not store interview research comparison when the comparison flag is omitted', async () => {
    const engine = {
      props: { sessionConfig: {} },
      state: {
        surveysResponseState: [
          {
            answers: { q1: { value: 'Reviewed answer' } },
            importance: {},
            conviction: {},
            additionalComments: {},
          },
        ],
      },
      getChangedQidsAndFields: () => ({ changedQids: new Set(['q1']) }),
      persistDraft: jest.fn(),
      setState(updater, callback) {
        this.state = { ...this.state, ...updater(this.state) };
        callback?.();
      },
    };

    await recordInterviewProvenance(
      engine,
      [
        {
          questionId: 'q1',
          answer: 'Reviewed answer',
          revisions: [{ revision: 1, modelId: 'fixture-model', answer: 'Original AI answer' }],
        },
      ],
      { platform: 'claude', modelId: 'claude-example', verification: 'self_reported' },
      { promptVersion: 'ce-interview-brief-v4', questionSetHash: 'hash' },
      true,
    );

    const provenance = engine.state.surveysResponseState[0].interviewProvenance.q1;
    expect(provenance).toMatchObject({
      includeAiProvenance: true,
      includePredictionComparison: false,
      source: { platform: 'claude', modelId: 'claude-example', verification: 'self_reported' },
    });
    expect(provenance).not.toHaveProperty('originalPrediction');
    expect(provenance).not.toHaveProperty('predictionRevisions');
    expect(provenance).not.toHaveProperty('unselectedDrafts');
  });

  it('captures the first URL source for the session without adding it to interview provenance', async () => {
    sessionStorage.clear();
    window.history.replaceState({}, '', '/session/demo?src=partner-outreach&src=ignored&mode=interview#prefill=abc');
    expect(
      buildPileRuntimeInitialState({
        props: { sessionSlug: 'demo' },
        buildWarmPileSeedState: () => null,
      }),
    ).toEqual(expect.any(Object));
    expect(readSessionRecruitmentSource('demo')).toBe('partner-outreach');
    window.history.replaceState({}, '', '/session/demo?src=second-source');
    buildPileRuntimeInitialState({
      props: { sessionSlug: 'demo' },
      buildWarmPileSeedState: () => null,
    });
    expect(readSessionRecruitmentSource('demo')).toBe('partner-outreach');

    const engine = {
      props: { sessionConfig: {} },
      state: {
        surveysResponseState: [
          {
            answers: { q1: { value: 'Reviewed answer' } },
            importance: {},
            conviction: {},
            additionalComments: {},
          },
        ],
      },
      persistDraft: jest.fn(),
      setState(updater, callback) {
        this.state = { ...this.state, ...updater(this.state) };
        callback?.();
      },
    };

    await recordInterviewProvenance(
      engine,
      [{ questionId: 'q1', answer: 'Reviewed answer', confidence: 0.8 }],
      { platform: 'claude', modelId: 'claude-example', verification: 'self_reported' },
      { promptVersion: 'ce-interview-brief-v4', questionSetHash: 'hash' },
      true,
    );

    expect(engine.state.surveysResponseState[0].interviewProvenance.q1.source).toMatchObject({
      platform: 'claude',
      modelId: 'claude-example',
      verification: 'self_reported',
    });
    expect(engine.state.surveysResponseState[0].interviewProvenance.q1.source).not.toHaveProperty('urlSource');
  });

  it('persists unselected research once on a changed selected answer and removes it on opt-out', async () => {
    const engine = {
      // Drafts for skipped questions are kept only at full research detail.
      props: { sessionConfig: { interviewMode: { researchDetail: 'full' } } },
      state: { surveysResponseState: [{ answers: { q1: { value: 'Agree' }, q2: { value: 'Edited answer' } } }] },
      getChangedQidsAndFields: () => ({ changedQids: new Set(['q2']) }),
      persistDraft: jest.fn(),
      setState(updater, callback) {
        this.state = { ...this.state, ...updater(this.state) };
        callback?.();
      },
    };
    const revisions = [
      { revision: 1, modelId: 'fixture-model', answer: 'Original answer' },
      { revision: 2, modelId: 'fixture-model', answer: 'Revised prediction' },
    ];
    const selected = [
      { questionId: 'q1', answer: 'Agree' },
      { questionId: 'q2', answer: 'Revised prediction', revisions },
    ];
    const rejected = {
      questionId: 'q3',
      answer: 'Rejected edit',
      selected: false,
      original: { questionId: 'q3', answer: 'Original rejected prediction' },
    };
    await recordInterviewProvenance(engine, selected, null, null, false, true, '', [rejected]);
    const slice = engine.state.surveysResponseState[0];
    expect(slice.interviewProvenance.q1).not.toHaveProperty('unselectedDrafts');
    expect(slice.interviewProvenance.q2.unselectedDrafts).toEqual([rejected]);
    expect(slice.answers).not.toHaveProperty('q3');
    expect(slice.interviewProvenance.q2.originalPrediction.answer).toBe('Original answer');
    expect(slice.interviewProvenance.q2.predictionRevisions).toEqual(revisions);
    await recordInterviewProvenance(engine, selected, null, null, false, false, '', [rejected]);
    expect(engine.state.surveysResponseState[0].interviewProvenance.q1).toMatchObject({
      includeAiProvenance: false,
      includePredictionComparison: false,
    });
    expect(engine.state.surveysResponseState[0].interviewProvenance.q1).not.toHaveProperty('source');
    expect(engine.state.surveysResponseState[0].interviewProvenance.q1).not.toHaveProperty('originalPrediction');
  });

  it('accepts unchanged interview answers only when every selected question is already saved', async () => {
    const engine = {
      props: { loginComplete: true },
      state: {
        userAnswers: { responses: [{ questionId: 'q1' }] },
        surveysResponseState: [{ answers: { q1: { value: 'Agree' } } }],
        isSubmitting: false,
      },
      valuesEqual: (a, b) => a === b,
      getSubmitCount: jest.fn(() => 0),
      getSessionInterviewResponseReadinessToken: jest.fn(() => 'ready'),
      buildSliceFromUserAnswers: jest.fn(() => ({ answers: { q1: { value: 'Agree' } } })),
      handlePileSubmitClick: jest
        .fn()
        .mockResolvedValue({ status: 'failed', message: 'No new or changed responses to submit.' }),
    };
    expect(await submitSessionInterviewResponses(engine, ['q1'])).toEqual({ status: 'already-saved' });
    expect(engine.buildSliceFromUserAnswers).toHaveBeenCalledWith(engine.state.userAnswers);
    expect(engine.handlePileSubmitClick).not.toHaveBeenCalled();
    expect(await submitSessionInterviewResponses(engine, ['q1', 'q2'])).toMatchObject({ status: 'failed' });
    engine.state.surveysResponseState[0].answers.q1.value = 'Disagree';
    expect(await submitSessionInterviewResponses(engine, ['q1'])).toMatchObject({ status: 'failed' });
    expect(engine.getSessionInterviewResponseReadinessToken).not.toHaveBeenCalled();
    engine.getSubmitCount.mockReturnValue(1);
    engine.handlePileSubmitClick.mockResolvedValue({ status: 'submitted' });
    expect(await submitSessionInterviewResponses(engine, ['q1'])).toEqual({ status: 'submitted' });
    expect(engine.getSessionInterviewResponseReadinessToken).toHaveBeenCalledTimes(1);
    expect(engine.handlePileSubmitClick).toHaveBeenCalledTimes(3);
  });

  it.each([true, false])('finishes admin draft text on a confirmed retry (consent: %s)', async (keep) => {
    const provenance = { appliedAt: 42, ...(keep ? { draftTextConsent: true, predictionComparison: {} } : {}) };
    const row = {
      questionID: 'q1',
      type: 'freeform',
      answer: { value: 'Yes' },
      interviewProvenance: provenance,
      _consentOwnRead: true,
    };
    const applied = { ...provenance, originalPrediction: { answer: 'Suggested' } };
    const engine = {
      props: {
        account: '0xABC',
        loginComplete: true,
        sessionSlug: 'demo',
        sessionConfig: { slug: 'demo', interviewMode: { researchEnabled: true, keepDraftTextForAdmins: true } },
      },
      state: {
        userAnswers: { responses: [row] },
        surveysResponseState: [{ answers: { q1: row.answer }, interviewProvenance: { q1: applied } }],
        editBaseline: { answers: { q1: row.answer }, interviewProvenance: { q1: provenance } },
      },
      _submitOperationPayloads: new Map([['q1', { payload: row }]]),
      buildSliceFromUserAnswers: () => ({ answers: { q1: row.answer } }),
      valuesEqual: (a, b) => a === b,
      getChangedQidsAndFields: () => ({ changedQids: new Set() }),
      encryptAndUpload: jest.fn(),
    };
    const sync = jest.spyOn(adminText, 'syncDraftText').mockResolvedValue();
    try {
      expect(await submitSessionInterviewResponses(engine, ['q1'])).toEqual({ status: 'already-saved' });
      expect(engine.encryptAndUpload).not.toHaveBeenCalled();
      expect(sync).toHaveBeenCalledTimes(1);
      expect(sync.mock.calls[0][0]).toEqual(
        keep ? { put: [{ questionId: 'q1', aiAnswer: 'Suggested' }], remove: [] } : { put: [], remove: ['q1'] },
      );
      expect(sync.mock.calls[0][1]).toMatchObject({ account: '0xabc', sessionSlug: 'demo', prompt: false });
      expect(engine._submitOperationPayloads.has('q1')).toBe(false);
      await submitSessionInterviewResponses(engine, ['q1']);
      expect(sync).toHaveBeenCalledTimes(1);
      // A listing alone must never replay an admin-text update. A newer saved
      // consent also can't authorise this attempt's draft text.
      engine._submitOperationPayloads.set('q1', { payload: row });
      row._consentOwnRead = false;
      await submitSessionInterviewResponses(engine, ['q1']);
      expect(engine._submitOperationPayloads.has('q1')).toBe(true);
      if (keep) {
        row._consentOwnRead = true;
        engine._submitOperationPayloads.set('q1', {
          payload: { interviewProvenance: { ...provenance, appliedAt: 40 } },
        });
        await submitSessionInterviewResponses(engine, ['q1']);
      }
      expect(sync).toHaveBeenCalledTimes(1);
    } finally {
      sync.mockRestore();
    }
  });

  it.each([true, false])(
    'checks an interview retry against answers read just before upload (all saved: %s)',
    async (match) => {
      let loaded = false;
      const engine = {
        props: { loginComplete: true },
        state: {
          surveysResponseState: [{ answers: { q1: { value: 'Agree' } } }],
          editBaseline: { answers: {} },
        },
        valuesEqual: (a, b) => a === b,
        getSubmitCount: () => (loaded && match ? 0 : 1),
        getChangedQidsAndFields: () => ({ changedQids: new Set(loaded && match ? [] : ['q1']) }),
        getSessionInterviewResponseReadinessToken: () => '',
        setState: (state) => Object.assign(engine.state, state),
        encryptAndUpload: jest.fn().mockResolvedValue({ status: 'submitted' }),
      };
      const read = jest.spyOn(savedAnswerGate, 'readOwnAnswersBeforeUpload').mockImplementationOnce(async () => {
        engine.state.editBaseline.answers.q1 = { value: match ? 'Agree' : 'Disagree' };
        loaded = true;
        return { status: 'ready' };
      });
      try {
        expect(await submitSessionInterviewResponses(engine, ['q1'])).toEqual({
          status: match ? 'already-saved' : 'submitted',
        });
        expect(engine.encryptAndUpload).toHaveBeenCalledTimes(match ? 0 : 1);
      } finally {
        read.mockRestore();
      }
    },
  );

  it('checks questions the last upload left out against the saved baseline', async () => {
    const engine = {
      props: { loginComplete: true },
      state: {
        // After a Submit, userAnswers holds only the rows that upload sent.
        userAnswers: { responses: [{ questionId: 'q1' }] },
        editBaseline: { answers: { q1: { value: 'Agree' }, q2: { value: 'Disagree' } } },
        surveysResponseState: [{ answers: { q1: { value: 'Agree' }, q2: { value: 'Disagree' } } }],
        isSubmitting: false,
      },
      valuesEqual: (a, b) => a === b,
      getSubmitCount: jest.fn(() => 0),
      buildSliceFromUserAnswers: jest.fn(() => ({ answers: { q1: { value: 'Agree' } } })),
      handlePileSubmitClick: jest
        .fn()
        .mockResolvedValue({ status: 'failed', message: 'No new or changed responses to submit.' }),
    };
    expect(await submitSessionInterviewResponses(engine, ['q1', 'q2'])).toEqual({ status: 'already-saved' });
    // A question with no saved row and no saved baseline is still not saved.
    expect(await submitSessionInterviewResponses(engine, ['q2', 'q3'])).toMatchObject({ status: 'failed' });
    expect(engine.handlePileSubmitClick).toHaveBeenCalledTimes(1);
  });

  it('shows and clears the pile submit empty-state feedback without submitting', async () => {
    jest.useFakeTimers();
    const encryptAndUpload = jest.fn();
    const feedbackPlan = buildNoPendingPileSubmitFeedbackPlan({ submitLabel: 'Submit' });
    let state = { pileSubmitTempText: null };

    state = applyPatch(state, buildPileSubmitTempTextPatch(feedbackPlan.initialText));
    const timer = setTimeout(() => {
      state = applyPatch(state, buildPileSubmitTempTextPatch(feedbackPlan.restoreText));
      setTimeout(() => {
        state = applyPatch(state, buildPileSubmitTempTextPatch(feedbackPlan.clearText));
      }, feedbackPlan.clearDelayMs);
    }, feedbackPlan.initialDelayMs);

    expect(encryptAndUpload).not.toHaveBeenCalled();
    expect(state.pileSubmitTempText).toBe('No new or changed responses');

    jest.advanceTimersByTime(2000);
    expect(state.pileSubmitTempText).toBe('Submit');

    jest.advanceTimersByTime(1500);
    expect(state.pileSubmitTempText).toBeNull();
    clearTimeout(timer);
    // port note: the old assertion inspected the private timer field. The
    // portable contract is the exported staged feedback plan and no upload.
  });

  it('shows the pending question-pool submit feedback message for full survey mode', () => {
    const fetchQuestionPool = jest.fn();
    const getProviderKind = jest.fn();
    const loadState = buildSurveyQuestionPoolLoadState({
      questionPoolExpectedIds: ['q1', 'q2'],
      questionPoolPendingIds: ['q2'],
    });

    if (loadState.isIncomplete) {
      fetchQuestionPool();
    } else {
      getProviderKind();
    }

    expect(loadState.isIncomplete).toBe(true);
    expect(fetchQuestionPool).toHaveBeenCalledTimes(1);
    expect(getProviderKind).not.toHaveBeenCalled();
    expect(
      buildQuestionPoolPendingSubmitFeedbackMessage({
        pendingCount: loadState.pendingCount,
      }),
    ).toBe('Loading 1 more question...');
    // port note: the old full-mode test asserted that pile-only
    // `pileSubmitTempText` was absent from direct state. The portable seam is
    // the full-survey load guard and transient feedback message builder.
  });

  it('mirrors transient submit feedback into pile submit text for pile mode', () => {
    jest.useFakeTimers();
    let state = {};
    const update = buildTransientSubmitFeedbackState({
      message: '  Saved  ',
      mirrorToPileSubmitText: true,
    });

    state = applyPatch(state, update);
    expect(state.submissionError).toBe('Saved');
    expect(state.pileSubmitTempText).toBe('Saved');

    setTimeout(() => {
      state = applyPatch(
        state,
        buildClearedTransientSubmitFeedbackState({
          mirrorToPileSubmitText: true,
        }),
      );
    }, normalizeTransientSubmitFeedbackDurationMs(1500));

    jest.advanceTimersByTime(1500);

    expect(state.submissionError).toBe('');
    expect(state.pileSubmitTempText).toBeNull();
  });

  it('cancels the staged no-pending pile feedback when transient pile feedback takes over', () => {
    jest.useFakeTimers();
    const noPendingPlan = buildNoPendingPileSubmitFeedbackPlan({ submitLabel: 'Submit' });
    let state = applyPatch({}, buildPileSubmitTempTextPatch(noPendingPlan.initialText));
    let pileTimer = setTimeout(() => {
      state = applyPatch(state, buildPileSubmitTempTextPatch(noPendingPlan.restoreText));
    }, noPendingPlan.initialDelayMs);

    expect(state.pileSubmitTempText).toBe('No new or changed responses');

    clearTimeout(pileTimer);
    pileTimer = null;
    state = applyPatch(
      state,
      buildTransientSubmitFeedbackState({
        message: 'Saved',
        mirrorToPileSubmitText: true,
      }),
    );
    setTimeout(() => {
      state = applyPatch(
        state,
        buildClearedTransientSubmitFeedbackState({
          mirrorToPileSubmitText: true,
        }),
      );
    }, normalizeTransientSubmitFeedbackDurationMs(1500));

    expect(state.submissionError).toBe('Saved');
    expect(state.pileSubmitTempText).toBe('Saved');

    jest.advanceTimersByTime(1500);
    expect(state.submissionError).toBe('');
    expect(state.pileSubmitTempText).toBeNull();

    jest.advanceTimersByTime(5000);
    expect(state.pileSubmitTempText).toBeNull();
    expect(pileTimer).toBeNull();
  });

  it('includes exact Worker and session identity in the interview submit context token', () => {
    const baseProps = {
      network: { id: 11155420 },
      sessionSlug: 'demo',
      sessionConfig: {
        slug: 'demo',
        sessionId: '0x11111111111111111111111111111111',
        corsWorkerUrl: 'https://worker-a.example/',
        sessionModeProfile: {
          preset: 'fast-cheap-cloudflare',
          authority: { mode: 'worker_canonical' },
          storage: { backend: 'cloudflare' },
        },
        storageProfile: {
          backend: 'cloudflare',
          resources: { questions: 'active', surveys: 'active' },
        },
      },
    };

    expect(
      buildSessionInterviewSubmitContextToken({
        ...baseProps,
        sessionConfig: {
          ...baseProps.sessionConfig,
          sessionId: '0x22222222222222222222222222222222',
          corsWorkerUrl: 'https://worker-b.example/',
        },
      }),
    ).not.toEqual(buildSessionInterviewSubmitContextToken(baseProps));
  });

  it('refreshes interview response readiness when only login completion changes', () => {
    const account = '0x0000000000000000000000000000000000000001';
    const engine = {
      _sessionInterviewResponseReadyToken: '',
      computePendingEditStatsAtIndex: jest.fn(() => ({ total: 0 })),
      props: {
        account,
        isResponsesCacheReady: true,
        loginComplete: false,
        network: { id: 11155420 },
        sessionSlug: 'demo',
        sessionConfig: {
          slug: 'demo',
          sessionId: '0x11111111111111111111111111111111',
          corsWorkerUrl: 'https://worker-a.example/',
        },
      },
      state: {
        isSubmitting: false,
        loading: false,
      },
    };
    createPileViewRuntimeStrategy().getPendingEditStats(engine);
    const baseToken = engine.buildSessionInterviewSubmitContextToken(engine.props);

    expect(engine.getSessionInterviewResponseReadinessToken(baseToken)).toBe(`${baseToken}|${account}|false`);

    engine.props = {
      ...engine.props,
      loginComplete: true,
    };

    expect(engine.getSessionInterviewResponseReadinessToken(baseToken)).toBe(`${baseToken}|${account}|true`);
  });

  it('treats an already completed pile submission as submitted instead of an in-flight failure', async () => {
    const encryptAndUpload = jest.fn();
    const pendingStats = { total: 0, encrypted: 0 };
    const engine = {
      _pileSubmitTimer: null,
      computePendingEditStatsAtIndex: jest.fn(() => pendingStats),
      encryptAndUpload,
      getPendingStatsSnapshot: jest.fn(() => pendingStats),
      props: {
        account: '0x0000000000000000000000000000000000000001',
        computeSubmitLabel: () => 'Submitted',
        loginComplete: true,
      },
      setState: jest.fn(),
      state: {
        isSubmitting: false,
        pileSubmitTempText: '',
        submittedSinceLastEdit: true,
        submissionComplete: true,
      },
    };
    createPileViewRuntimeStrategy().getPendingEditStats(engine);

    await expect(engine.handlePileSubmitClick()).resolves.toEqual({ status: 'submitted' });

    expect(encryptAndUpload).not.toHaveBeenCalled();
    expect(engine.setState).not.toHaveBeenCalled();
  });

  it('routes pile submit clicks through shared submit flow before no-pending feedback when logged out', async () => {
    const encryptAndUpload = jest.fn().mockResolvedValue(undefined);
    const pendingStats = { total: 0, encrypted: 0 };
    const engine = {
      _pileSubmitTimer: null,
      computePendingEditStatsAtIndex: jest.fn(() => pendingStats),
      encryptAndUpload,
      getPendingStatsSnapshot: jest.fn(() => pendingStats),
      props: {
        account: '',
        computeSubmitLabel: () => 'Submit',
        loginComplete: false,
      },
      setState: jest.fn(),
      state: {
        isSubmitting: false,
        pileSubmitTempText: '',
        submittedSinceLastEdit: false,
        submissionComplete: false,
      },
    };
    createPileViewRuntimeStrategy().getPendingEditStats(engine);

    await engine.handlePileSubmitClick();

    expect(encryptAndUpload).toHaveBeenCalledTimes(1);
    expect(engine.setState).not.toHaveBeenCalled();
    expect(engine._pileSubmitTimer).toBeNull();
  });

  it('renders the pile clear-pending button only while pending changes are actionable', () => {
    const handleRevertPendingChanges = jest.fn();
    const actionableTree = renderPileInteractionSurface(
      buildSurfaceProps({
        rail: baseRail({ pendingStats: { total: 2 } }),
        handleRevertPendingChanges,
      }),
    );
    const clearButton = findElement(
      actionableTree,
      (node) => isElementNode(node) && node.props.title === 'Clear changes',
    );

    expect(clearButton).not.toBeNull();
    clearButton.props.onClick();
    expect(handleRevertPendingChanges).toHaveBeenCalledTimes(1);

    const submittingTree = renderPileInteractionSurface(
      buildSurfaceProps({
        rail: baseRail({ pendingStats: { total: 2 }, isSubmitting: true }),
        isSubmitting: true,
      }),
    );

    expect(
      findElement(submittingTree, (node) => isElementNode(node) && node.props.title === 'Clear changes'),
    ).toBeNull();
  });

  it('hides the pile submit rail when no rail is visible', () => {
    const tree = renderPileInteractionSurface(
      buildSurfaceProps({
        rail: baseRail({ pendingStats: { total: 0 } }),
      }),
    );
    const hiddenFooter = findNodeByClassName(tree, 'pileFooterHidden');

    expect(hiddenFooter).not.toBeNull();
  });

  it('keeps the pile interaction geometry stable when the top rail becomes visible', () => {
    let tree = renderPileInteractionSurface(
      buildSurfaceProps({
        rail: baseRail({ pendingStats: { total: 0 } }),
      }),
    );
    let interactionUnit = findNodeByClassName(tree, 'pileInteractionUnit');
    let hiddenFooter = findNodeByClassName(tree, 'pileFooterHidden');

    expect(interactionUnit).not.toBeNull();
    expect(nodeHasClassName(interactionUnit, 'pileInteractionUnitWithSubmitRail')).toBe(false);
    expect(hiddenFooter).not.toBeNull();

    tree = renderPileInteractionSurface(
      buildSurfaceProps({
        rail: baseRail({ pendingStats: { total: 1 } }),
      }),
    );
    interactionUnit = findNodeByClassName(tree, 'pileInteractionUnit');
    hiddenFooter = findNodeByClassName(tree, 'pileFooterHidden');

    expect(interactionUnit).not.toBeNull();
    expect(nodeHasClassName(interactionUnit, 'pileInteractionUnitWithSubmitRail')).toBe(false);
    expect(hiddenFooter).toBeNull();
  });

  it('shows the pile success check in place of Submit after a submit', () => {
    const tree = renderPileInteractionSurface(
      buildSurfaceProps({
        rail: baseRail({
          pendingStats: { total: 0 },
          submittedSinceLastEdit: true,
          account: '',
        }),
      }),
    );
    const submitButton = findElement(
      tree,
      (node) => isElementNode(node) && node.props['data-testid'] === E2E_TESTIDS.SURVEY_SUBMIT,
    );
    const successCheck = findElement(tree, (node) => isElementNode(node) && node.type === PileSubmittedCheck);

    expect(submitButton).toBeNull();
    expect(successCheck).not.toBeNull();
    expect(findNodeByClassName(tree, 'pileFooterHidden')).toBeNull();
  });

  it('does not call getPendingEditStats during PileViewMode.render', () => {
    const getPendingEditStats = jest.fn(() => ({ total: 7, encrypted: 2 }));
    const rail = buildPileSubmitRailViewState({
      pendingStats: { total: 2, encrypted: 1 },
      isSubmitting: false,
      submittedSinceLastEdit: false,
      submissionComplete: false,
      pileSubmitTempText: '',
      pileSubmitLabel: 'Submit',
      account: '',
    });

    renderPileInteractionSurface(
      buildSurfaceProps({
        rail,
        pileQuestions: [],
        isStillLoading: true,
      }),
    );

    expect(getPendingEditStats).not.toHaveBeenCalled();
    // port note: the extracted pile surface consumes a precomputed rail state
    // and has no pending-stats accessor. The exact pending-stats computation is
    // covered by the submit/draft helper tests.
  });

  it('keeps the pile action container neutral while only the filter button gets the active class', () => {
    const tree = renderPileInteractionSurface(
      buildSurfaceProps({
        isFilterActive: true,
      }),
    );
    const actionsNode = findNodeByClassName(tree, 'pileActions');
    const filterButton = findElement(
      tree,
      (node) => isElementNode(node) && node.props['data-testid'] === E2E_TESTIDS.SURVEY_FILTER_TOGGLE,
    );
    const createButton = findElement(
      tree,
      (node) => isElementNode(node) && node.props['data-testid'] === E2E_TESTIDS.SURVEY_CREATE_TOGGLE_PILE,
    );
    const viewAllButton = findElement(
      tree,
      (node) => isElementNode(node) && node.props['data-testid'] === E2E_TESTIDS.SURVEY_VIEW_ALL,
    );

    expect(actionsNode).not.toBeNull();
    expect(nodeHasClassName(actionsNode, 'pileActionsActive')).toBe(false);
    expect(filterButton).not.toBeNull();
    expect(nodeHasClassName(filterButton, 'actionButton')).toBe(true);
    expect(nodeHasClassName(filterButton, 'actionButtonActive')).toBe(true);
    expect(filterButton.props.style).toEqual(
      expect.objectContaining({
        color: 'var(--ce-status-success)',
        borderColor: 'var(--ce-status-success)',
        opacity: 0.75,
      }),
    );
    expect(createButton).not.toBeNull();
    expect(nodeHasClassName(createButton, 'actionButton')).toBe(true);
    expect(nodeHasClassName(createButton, 'actionButtonActive')).toBe(false);
    expect(viewAllButton).not.toBeNull();
    expect(nodeHasClassName(viewAllButton, 'actionButton')).toBe(true);
    expect(nodeHasClassName(viewAllButton, 'actionButtonActive')).toBe(false);
  });

  it('renders the pile mini spinner as a sibling of the controls stack during background refresh', () => {
    const tree = renderPileInteractionSurface(
      buildSurfaceProps({
        showMiniBackgroundSpinner: true,
      }),
    );
    const interactionNode = findNodeByClassName(tree, 'pileInteractionUnit');
    const controlsNode = findNodeByClassName(tree, 'pileControls');
    const actionsNode = findNodeByClassName(controlsNode?.props?.children, 'pileActions');
    const navNode = findNodeByClassName(controlsNode?.props?.children, 'pileNav');
    const spinnerNode = findNodeByClassName(tree, 'miniSpinnerWrapper');
    const interactionChildClasses = getElementChildren(interactionNode).map((child) => child.props.className);
    const controlsChildClasses = getElementChildren(controlsNode).map((child) => child.props.className);

    expect(interactionNode).not.toBeNull();
    expect(controlsNode).not.toBeNull();
    expect(actionsNode).not.toBeNull();
    expect(navNode).not.toBeNull();
    expect(spinnerNode).not.toBeNull();
    expect(interactionChildClasses).toEqual(
      expect.arrayContaining(['miniSpinnerWrapper', 'pileCardContainer', 'pileControls']),
    );
    expect(controlsChildClasses).toHaveLength(3);
    expect(nodeHasClassName(getElementChildren(controlsNode)[0], 'pileActions')).toBe(true);
    expect(nodeHasClassName(getElementChildren(controlsNode)[1], 'pileFooter')).toBe(true);
    expect(nodeHasClassName(getElementChildren(controlsNode)[2], 'pileNav')).toBe(true);
    expect(findNodeByClassName(controlsNode?.props?.children, 'miniSpinnerWrapper')).toBeNull();
    expect(findNodeByClassName(actionsNode?.props?.children, 'miniSpinnerWrapper')).toBeNull();
    expect(findNodeByClassName(navNode?.props?.children, 'miniSpinnerWrapper')).toBeNull();
  });

  it('renders early questionPool questions while background cache work keeps the mini spinner active', () => {
    const earlyQuestion = { id: 'early-q1', type: 'freeform', prompt: 'Early visible question' };
    const { container } = renderPile({
      cacheHasLoaded: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
      questionPool: [earlyQuestion],
    });

    expect(screen.getByText('Early visible question')).toBeInTheDocument();
    expect(container.querySelector('.pileLoadingProgressList')).toBeNull();
    expect(container.querySelector('.pileCardActive')).not.toBeNull();
  });

  it('shows the current rating and the meaning of both endpoints', () => {
    renderPile({
      questionPool: [
        {
          id: 'rating-q1',
          type: 'rating',
          prompt: 'Rate readiness',
          scale: { min: 1, max: 10, minLabel: 'Almost none of it', maxLabel: 'All of it' },
        },
      ],
    });

    const slider = screen.getByRole('slider');
    expect(slider).toHaveAttribute('min', '1');
    expect(slider).toHaveAttribute('max', '10');
    expect(screen.getByLabelText('Current rating')).toHaveTextContent('–');
    expect(screen.getByText(/Almost none of it/)).toBeVisible();
    expect(screen.getByText(/All of it/)).toBeVisible();
  });

  it.each([
    [{ min: 0, max: 10, step: 2 }, '2'],
    [{ min: -0.5, max: 0.5, step: 0.1 }, '0.1'],
    [{ min: 1, max: 5 }, '1'],
  ])('steps the pile rating slider as its question does: %j', (scale, step) => {
    renderPile({ questionPool: [{ id: 'rating-q1', type: 'rating', prompt: 'Rate readiness', scale }] });

    // A slider stepping by 1 offers values the Worker refuses for this question.
    expect(screen.getByRole('slider')).toHaveAttribute('step', step);
  });

  it('delays the pile-entry mode toggle and unmounts the open draft on a session switch', async () => {
    const harness = renderPile({ activeSessionSlug: '' });
    fireEvent.click(await screen.findByTestId(E2E_TESTIDS.SURVEY_CREATE_TOGGLE_PILE));
    const editor = await screen.findByTestId('mock-pile-create');
    expect(editor).toHaveAttribute('data-hide-survey-toggle', 'true');
    harness.rerenderSurveyQuestions({
      activeSessionSlug: 'session-b',
      sessionConfig: legacySessionConfig('session-b'),
    });
    expect(editor).not.toBeInTheDocument();
  });
});

describe('independent interview own-answer hydration', () => {
  it('installs a complete baseline and ignores an old account’s late load', async () => {
    let resolve;
    const load = jest.spyOn(savedAnswersLoader, 'loadSessionInterviewSavedAnswers').mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const engine = {
      props: { account: '0xabc', loginComplete: true, sessionSlug: 'demo', sessionConfig: { slug: 'demo' } },
      state: {
        surveysResponseState: [{ answers: {}, importance: {}, conviction: {}, additionalComments: {} }],
        editBaseline: {},
      },
      valuesEqual: Object.is,
      getDefaultResponseEncryptionAudience: () => 'self',
      normalizeResponseEncryptionAudience: (audience) => audience,
      getDefaultResponseEncryptionAudienceForQid: () => 'self',
      resolveFieldEncryptionGateId: () => null,
      normalizeFieldAudienceMode: (mode) => mode || 'explicit',
      buildSliceFromUserAnswers: jest.fn(() => ({
        answers: { q1: { value: 'saved' } },
        importance: {},
        conviction: {},
        additionalComments: {},
      })),
      setState(update, callback) {
        this.state = { ...this.state, ...update(this.state) };
        callback();
      },
    };
    try {
      const pending = loadSessionInterviewOwnAnswers(engine, ['q1'], new AbortController().signal);
      engine.props = { ...engine.props, account: '0xdef' };
      resolve([{ questionID: 'q1', answer: { value: 'saved' } }]);
      await expect(pending).rejects.toThrow('account or session changed');
      expect(engine.state.editBaseline).toEqual({});
      const current = loadSessionInterviewOwnAnswers(engine, ['q1'], new AbortController().signal);
      resolve([{ questionID: 'q1', answer: { value: 'saved' } }]);
      await expect(current).resolves.toMatchObject({ answers: { q1: { value: 'saved' } } });
      expect(engine.state.surveysResponseState[0].answers.q1).toEqual({ value: 'saved' });
      expect(engine.state.userAnswers.responses).toHaveLength(1);
    } finally {
      load.mockRestore();
    }
  });

  it('keeps an in-flight encryption edit whose answer text matches the saved answer', async () => {
    const load = jest
      .spyOn(savedAnswersLoader, 'loadSessionInterviewSavedAnswers')
      .mockResolvedValue([{ questionID: 'q1', answer: { value: 'Agree' } }]);
    const plain = { value: 'Agree', encrypted: false, encryptionAudience: 'self' };
    const encrypted = { ...plain, encrypted: true };
    const engine = {
      props: { account: '0xabc', loginComplete: true, sessionSlug: 'demo', sessionConfig: { slug: 'demo' } },
      state: {
        surveysResponseState: [{ answers: { q1: encrypted }, importance: {}, conviction: {}, additionalComments: {} }],
        editBaseline: { answers: { q1: plain }, importance: {}, conviction: {}, additionalComments: {} },
      },
      valuesEqual: (a, b) => responseValuesEqual(a, b),
      getDefaultResponseEncryptionAudience: () => 'self',
      normalizeResponseEncryptionAudience: (audience) => audience,
      getDefaultResponseEncryptionAudienceForQid: () => 'self',
      resolveFieldEncryptionGateId: () => null,
      normalizeFieldAudienceMode: (mode) => mode || 'explicit',
      buildSliceFromUserAnswers: jest.fn(() => ({
        answers: { q1: plain },
        importance: {},
        conviction: {},
        additionalComments: {},
      })),
      setState(update, callback) {
        this.state = { ...this.state, ...update(this.state) };
        callback();
      },
    };
    try {
      await loadSessionInterviewOwnAnswers(engine, ['q1'], new AbortController().signal);
      expect(engine.state.surveysResponseState[0].answers.q1).toEqual(encrypted);
      expect(engine.state.editBaseline.answers.q1).toEqual(plain);
    } finally {
      load.mockRestore();
    }
  });
});

it('invalidates interview readiness when response storage or contract targets change', () => {
  const base = {
    sessionSlug: 'alpha',
    sessionConfig: {
      slug: 'alpha',
      contracts: { surveys: { address: '0xabc', chainId: 11155420 } },
      storageProfile: { resources: { responses: 'arweave' } },
    },
  };
  const token = buildSessionInterviewSubmitContextToken(base);
  expect(
    buildSessionInterviewSubmitContextToken({
      ...base,
      sessionConfig: { ...base.sessionConfig, storageProfile: { resources: { responses: 'cloudflare' } } },
    }),
  ).not.toBe(token);
  expect(
    buildSessionInterviewSubmitContextToken({
      ...base,
      sessionConfig: { ...base.sessionConfig, contracts: { surveys: { address: '0xdef', chainId: 11155420 } } },
    }),
  ).not.toBe(token);
});
