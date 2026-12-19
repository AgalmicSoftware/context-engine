import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import {
  PILE_LOADING_ICON_WRAP_STYLE,
  PILE_SCAN_ERROR_DETAIL_STYLE,
  PileSubmittedCheck,
  buildPileCardClassName,
  buildPileFilterButtonClassName,
  buildPileFooterClassName,
  buildPileSubmitButtonClassName,
  renderPileInteractionSurface,
  questionAccessNotice,
  resolvePileCardStatusClassName,
  resolvePileFilterButtonStyle,
  resolvePileFilterIconStyle,
  resolvePileLoadingProgressFillStyle,
  resolvePileMiniLoaderStyle,
  resolvePileNavCounterStyle,
  type PileInteractionSurfaceProps,
  type PileQuestionLike,
} from './surveyPileInteractionSurface';
import { splitPileSubmitLabel } from './SubmitCountLabel';
import styles from './SurveyTool.module.scss';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { forgetGroupReadHeader, saveGroupReadHeader } from '../../utilities/worker/workerGroupReadProof';

type TestTreeNode = React.ReactNode;
type TestElementNode = React.ReactElement<{
  children?: React.ReactNode;
  className?: string;
  [key: string]: unknown;
}>;
type TestTreePredicate = (node: unknown) => boolean;

const isElementNode = (node: unknown): node is TestElementNode => React.isValidElement(node);

const findElement = (node: TestTreeNode, predicate: TestTreePredicate): unknown => {
  const stack: unknown[] = [node];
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

const nodeHasClassName = (node: unknown, className: string): boolean => {
  if (!isElementNode(node)) return false;
  const value = node.props.className;
  if (typeof value !== 'string') return false;
  return value.split(/\s+/).includes(className);
};

const findNodeByClassName = (node: TestTreeNode, className: string): TestElementNode | null =>
  findElement(node, (candidate) => nodeHasClassName(candidate, className)) as TestElementNode | null;

const countElements = (node: TestTreeNode, predicate: TestTreePredicate): number => {
  let count = 0;
  const stack: unknown[] = [node];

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
    if (predicate(current)) count += 1;
    if (!isElementNode(current)) continue;
    const children = current.props.children;
    if (children !== undefined) stack.push(children);
  }

  return count;
};

const treeHasText = (node: TestTreeNode, text: string): boolean => {
  if (node == null) return false;
  if (Array.isArray(node)) return node.some((child) => treeHasText(child, text));
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node).includes(text);
  }
  if (!isElementNode(node)) return false;
  return treeHasText(node.props.children, text);
};

const collectTreeText = (node: TestTreeNode): string => {
  if (node == null) return '';
  if (Array.isArray(node)) return node.map(collectTreeText).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!isElementNode(node)) return '';
  return collectTreeText(node.props.children);
};

const treeTextIncludes = (node: TestTreeNode, text: string): boolean => collectTreeText(node).includes(text);

const getElementChildren = (node: TestTreeNode): TestElementNode[] => {
  if (!isElementNode(node)) return [];
  const children = node.props.children;
  if (children == null) return [];
  return (Array.isArray(children) ? children : [children]).filter(isElementNode);
};

const buildBaseProps = (): PileInteractionSurfaceProps => ({
  showMiniBackgroundSpinner: false,
  priorResponsesHydrating: false,
  showLongLoading: false,
  loadingElapsedSec: 0,
  pileQuestions: [],
  activePileIndex: 0,
  renderActiveQuestion: jest.fn(() => <div data-testid="active-question" />),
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
  onViewAllClick: jest.fn(),
  handleViewAllFromPile: jest.fn(),
  pileTopRailVisible: true,
  showSuccessBadge: false,
  showSubmitButton: true,
  handlePileSubmitClick: jest.fn(),
  hasPendingPileChanges: true,
  shouldHidePileSubmitButton: false,
  isSubmitting: false,
  activePromptMasked: false,
  finalSubmitText: 'Submit',
  showClearPendingButton: false,
  handleRevertPendingChanges: jest.fn(),
  navCounterVisible: true,
  handlePrev: jest.fn(),
  handleNext: jest.fn(),
});

describe('surveyPileInteractionSurface', () => {
  it('builds pile display classes and styles', () => {
    expect(PILE_SCAN_ERROR_DETAIL_STYLE).toEqual({ opacity: 0.8, marginTop: 8 });
    expect(PILE_LOADING_ICON_WRAP_STYLE).toEqual({
      fontSize: '2.5rem',
      display: 'flex',
      alignItems: 'center',
      gap: '15px',
    });
    expect(resolvePileNavCounterStyle(true)).toEqual({
      opacity: 0.8,
      transition: 'opacity 0.5s ease-in-out',
    });
    expect(resolvePileNavCounterStyle(false)).toEqual({
      opacity: 0,
      transition: 'opacity 0.5s ease-in-out',
    });
    expect(resolvePileFilterButtonStyle(true)).toEqual({
      color: 'var(--ce-status-success)',
      borderColor: 'var(--ce-status-success)',
      opacity: 0.75,
    });
    expect(resolvePileFilterButtonStyle(false)).toEqual({});
    expect(resolvePileFilterIconStyle(true)).toEqual({ color: 'var(--ce-status-success)' });
    expect(resolvePileFilterIconStyle(false)).toEqual({});
    expect(buildPileFilterButtonClassName(styles, true)).toBe(`${styles.actionButton} ${styles.actionButtonActive}`);
    expect(buildPileFooterClassName(styles, false)).toBe(`${styles.pileFooter} ${styles.pileFooterHidden}`);
    expect(buildPileSubmitButtonClassName(styles, true, true)).toBe(
      `${styles.pileSubmitButton} ${styles.submitGlow} ${styles.pileSubmitButtonInactive}`,
    );
    expect(resolvePileCardStatusClassName(styles, 0)).toBe(styles.pileCardActive);
    expect(resolvePileCardStatusClassName(styles, 1)).toBe(styles.pileCardNext);
    expect(resolvePileCardStatusClassName(styles, -1)).toBe(styles.pileCardPrev);
    expect(resolvePileCardStatusClassName(styles, 2)).toBe(styles.pileCardAfter);
    expect(resolvePileCardStatusClassName(styles, -2)).toBe(styles.pileCardBefore);
    expect(buildPileCardClassName(styles, styles.pileCardActive)).toBe(`${styles.pileCard} ${styles.pileCardActive}`);
    expect(
      resolvePileLoadingProgressFillStyle({
        isHydrating: true,
        hydrateDone: 3,
        hydrateDiscovered: 5,
        scanPercent: 80,
      }),
    ).toEqual({ width: '60%' });
    expect(
      resolvePileLoadingProgressFillStyle({
        isHydrating: false,
        hydrateDone: 0,
        hydrateDiscovered: 0,
        scanPercent: 72,
      }),
    ).toEqual({ width: '72%' });
    expect(resolvePileMiniLoaderStyle(true)).toEqual({ opacity: 0.5 });
    expect(resolvePileMiniLoaderStyle(false)).toEqual({ opacity: 1 });
  });

  it('renders the gated empty panel before the generic empty copy when gating is active', () => {
    const tree = renderPileInteractionSurface({
      ...buildBaseProps(),
      pileQuestions: [],
      showGatedEmptyState: true,
      gatedEmptyPanel: <div data-testid="gated-empty">Locked by gate</div>,
    });

    expect(
      findElement(tree, (node) => isElementNode(node) && node.props['data-testid'] === 'gated-empty'),
    ).not.toBeNull();
    expect(treeHasText(tree, 'No questions available.')).toBe(false);
  });

  it('renders the pile loading empty state with progress copy and fill width', () => {
    const tree = renderPileInteractionSurface({
      ...buildBaseProps(),
      pileQuestions: [],
      isStillLoading: true,
      loadingElapsedSec: 12,
      isHydrating: true,
      hydrateDone: 3,
      hydrateDiscovered: 5,
      scanTotalBlocks: 20,
      pileScanDisplay: {
        metaLeftText: 'ignored left',
        metaRightText: 'ignored right',
      },
      scanPercent: 80,
    });

    const loadingHeadline = findNodeByClassName(tree, 'pileLoadingHeadline');
    const loadingSubhead = findNodeByClassName(tree, 'pileLoadingSubhead');
    const progressList = findNodeByClassName(tree, 'pileLoadingProgressList');
    const progressFillCount = countElements(tree, (node) => nodeHasClassName(node, 'pileLoadingProgressFill'));
    const progressFill = findElement(tree, (node) =>
      nodeHasClassName(node, 'pileLoadingProgressFill'),
    ) as TestElementNode | null;

    expect(treeTextIncludes(loadingHeadline, 'Loading... 12s')).toBe(true);
    expect(treeHasText(loadingSubhead, 'Loading Metadata (3 / 5)')).toBe(true);
    expect(progressList).toBeNull();
    expect(progressFillCount).toBe(1);
    expect(progressFill?.props?.style).toEqual(
      expect.objectContaining({
        width: '60%',
      }),
    );
    expect(treeHasText(tree, 'Session')).toBe(false);
    expect(treeHasText(tree, 'Groups')).toBe(false);
    expect(treeHasText(tree, 'Questions')).toBe(false);
    expect(treeHasText(tree, 'Responses')).toBe(false);
  });

  it('keeps the dev-style timer-only loading copy when scan and hydration counters are unavailable', () => {
    const tree = renderPileInteractionSurface({
      ...buildBaseProps(),
      pileQuestions: [],
      isStillLoading: true,
      loadingElapsedSec: 101,
      isHydrating: false,
      hydrateDone: 0,
      hydrateDiscovered: 0,
      scanTotalBlocks: 0,
      pileScanDisplay: {
        metaLeftText: '',
        metaRightText: '',
      },
      scanPercent: 0,
    });

    const progressList = findNodeByClassName(tree, 'pileLoadingProgressList');
    const progressFillCount = countElements(tree, (node) => nodeHasClassName(node, 'pileLoadingProgressFill'));
    const activeRowCount = countElements(
      tree,
      (node) => isElementNode(node) && node.props['data-progress-status'] === 'active',
    );

    expect(treeTextIncludes(tree, 'Loading... 101s')).toBe(true);
    expect(progressList).toBeNull();
    expect(progressFillCount).toBe(0);
    expect(activeRowCount).toBe(0);
    expect(treeHasText(tree, 'Session')).toBe(false);
    expect(treeHasText(tree, 'Groups')).toBe(false);
    expect(treeHasText(tree, 'Questions')).toBe(false);
    expect(treeHasText(tree, 'Responses')).toBe(false);
    expect(treeHasText(tree, 'Loading session data')).toBe(false);
  });

  it('renders a pile deck with one progress counter and controls stacked under the cards', () => {
    const renderActiveQuestion = jest.fn((question: PileQuestionLike) => (
      <div data-testid={`active-${question.id}`}>{question.prompt}</div>
    ));
    const toggleVoiceModeModal = jest.fn();
    const tree = renderPileInteractionSurface({
      ...buildBaseProps(),
      showMiniBackgroundSpinner: true,
      showVoiceModeControl: true,
      voiceModeActive: true,
      toggleVoiceModeModal,
      pileQuestions: [
        { id: 'q1', prompt: 'Q1' },
        { id: 'q2', prompt: 'Q2' },
        { id: 'q3', prompt: 'Q3' },
        { id: 'q4', prompt: 'Q4' },
        { id: 'q5', prompt: 'Q5' },
        { id: 'q6', prompt: 'Q6' },
      ],
      activePileIndex: 3,
      renderActiveQuestion,
    });

    const controlsNode = findNodeByClassName(tree, 'pileControls');
    const spinnerNode = findNodeByClassName(tree, 'miniSpinnerWrapper');
    const deckCardCount = countElements(tree, (node) => nodeHasClassName(node, 'pileCard'));
    const controlsChildren = getElementChildren(controlsNode);

    expect(renderActiveQuestion).toHaveBeenCalledTimes(1);
    expect(renderActiveQuestion).toHaveBeenCalledWith(expect.objectContaining({ id: 'q4' }));
    expect(
      findElement(tree, (node) => isElementNode(node) && node.props['data-testid'] === 'active-q4'),
    ).not.toBeNull();
    expect(deckCardCount).toBe(5);
    expect(spinnerNode).not.toBeNull();
    expect(controlsNode).not.toBeNull();
    expect(controlsChildren).toHaveLength(3);
    expect(nodeHasClassName(controlsChildren[0], 'pileActions')).toBe(true);
    expect(nodeHasClassName(controlsChildren[0], 'pileActionsMenuEligible')).toBe(true);
    expect(nodeHasClassName(controlsChildren[1], 'pileFooter')).toBe(true);
    expect(nodeHasClassName(controlsChildren[2], 'pileNav')).toBe(true);
    expect(findNodeByClassName(tree, 'pileActionMenuToggle')).not.toBeNull();
    expect(findNodeByClassName(tree, 'pileActionButtonGroup')).not.toBeNull();
    expect(findNodeByClassName(tree, 'pileWindowTitlebar')).toBeNull();
    expect(findNodeByClassName(tree, 'pileWindowClose')).toBeNull();
    expect(treeTextIncludes(tree, 'Question 4 of 6')).toBe(false);
    expect(treeTextIncludes(tree, '4 / 6')).toBe(true);
    const counter = findNodeByClassName(tree, 'pileNavCounterText');
    expect(getElementChildren(counter).map(collectTreeText)).toEqual(['4', ' / ', '6']);

    const listeningToggle = findElement(
      tree,
      (node) => isElementNode(node) && node.props['data-testid'] === 'ce-session-listening-toggle',
    ) as TestElementNode | null;
    expect(listeningToggle).not.toBeNull();
    expect(listeningToggle?.props['aria-pressed']).toBe(true);
    expect(nodeHasClassName(listeningToggle, 'actionButtonActive')).toBe(true);
    (listeningToggle?.props.onClick as () => void)();
    expect(toggleVoiceModeModal).toHaveBeenCalledTimes(1);
  });

  it('keeps voice mode beside the question menu, with one reachable control and the existing handler', () => {
    const toggleVoiceModeModal = jest.fn();
    const { rerender } = render(
      renderPileInteractionSurface({ ...buildBaseProps(), showVoiceModeControl: true, toggleVoiceModeModal }),
    );
    const voice = screen.getByRole('button', { name: 'Open voice mode' });
    const menu = screen.getByRole('button', { name: 'Question actions' }).parentElement;
    expect(menu?.parentElement).toBe(voice.parentElement);
    expect(within(menu!).queryByTestId('ce-session-listening-toggle')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('ce-session-listening-toggle')).toHaveLength(1);
    expect(voice).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(voice);
    expect(toggleVoiceModeModal).toHaveBeenCalledTimes(1);

    rerender(renderPileInteractionSurface({ ...buildBaseProps(), showVoiceModeControl: false }));
    expect(screen.queryByTestId('ce-session-listening-toggle')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Question actions' })).toBeInTheDocument();
  });

  it('opens labelled question actions over a dismissible backdrop and preserves each action', () => {
    const toggleFilterModal = jest.fn(),
      toggleCreate = jest.fn(),
      handleViewAllFromPile = jest.fn();
    render(
      renderPileInteractionSurface({ ...buildBaseProps(), toggleFilterModal, toggleCreate, handleViewAllFromPile }),
    );
    const toggle = screen.getByRole('button', { name: 'Question actions' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    const dialog = screen.getByRole('dialog', { name: 'Question actions' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByRole('button', { name: 'Filter questions' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Add questions' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'All questions' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-question-actions-backdrop'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
    for (const [label, handler] of [
      ['Filter questions', toggleFilterModal],
      ['Add questions', toggleCreate],
      ['All questions', handleViewAllFromPile],
    ] as const) {
      fireEvent.click(toggle);
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: label }));
      expect(handler).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('ce-question-actions-backdrop')).not.toBeInTheDocument();
    }
  });

  it('marks every icon-only pile toolbar button as frameless', () => {
    const tree = renderPileInteractionSurface({
      ...buildBaseProps(),
      pileQuestions: [{ id: 'q1', prompt: 'Q1' }],
      showClearPendingButton: true,
    });
    const controlsNode = findNodeByClassName(tree, 'pileControls');
    const isIconToolbarButton = (node: unknown): boolean =>
      isElementNode(node) &&
      node.type === 'button' &&
      ['pileActionMenuToggle', 'actionButton', 'pileNavArrow', 'pileIconButton'].some((className) =>
        nodeHasClassName(node, className),
      );

    const iconButtonCount = countElements(controlsNode, isIconToolbarButton);
    const framelessIconButtonCount = countElements(
      controlsNode,
      (node) =>
        isIconToolbarButton(node) && isElementNode(node) && node.props['data-ce-control-appearance'] === 'frameless',
    );

    expect(iconButtonCount).toBe(8);
    expect(framelessIconButtonCount).toBe(iconButtonCount);
  });

  it('counts pending page answers beside their submit action', () => {
    const { rerender } = render(renderPileInteractionSurface({ ...buildBaseProps(), pendingAnswerCount: 2 }));
    const notice = screen.getByText("2 answers on the page aren't submitted yet.");
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice.closest('button')).toBeNull();
    rerender(renderPileInteractionSurface({ ...buildBaseProps(), pendingAnswerCount: 0 }));
    expect(screen.queryByText(/answers on the page/)).not.toBeInTheDocument();
  });

  it('makes the mobile action menu available before there are pending answers', () => {
    const tree = renderPileInteractionSurface({
      ...buildBaseProps(),
      hasPendingPileChanges: false,
      pileTopRailVisible: false,
      shouldHidePileSubmitButton: true,
      pileQuestions: [{ id: 'q1', prompt: 'Q1' }],
    });

    const actionsNode = findNodeByClassName(tree, 'pileActions');

    expect(actionsNode).not.toBeNull();
    expect(nodeHasClassName(actionsNode, 'pileActionsMenuEligible')).toBe(true);
    expect(findNodeByClassName(tree, 'pileActionMenuToggle')).not.toBeNull();
    expect(findNodeByClassName(tree, 'pileActionButtonGroup')).not.toBeNull();
  });
});

describe('the check after a submit', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('is Submit turned green reading Submitted for ten seconds, then hides in its place, and leads nowhere', () => {
    jest.useFakeTimers();
    render(<PileSubmittedCheck />);
    const check = screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMITTED_INDICATOR);
    // Submit, which had focus, is gone, so focus stays on what replaced it.
    expect(check).toHaveFocus();
    expect(check).toHaveTextContent(/^Submitted$/);
    expect(check).toHaveClass('pileSubmitButton', 'pileSubmitDone');
    expect(check.querySelector('svg')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(9_999);
    });
    expect(check).not.toHaveClass('pileSubmitDoneGone');
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(check).toHaveClass('pileSubmitDone', 'pileSubmitDoneGone');
  });

  it('says it is shown until it hides or goes', () => {
    jest.useFakeTimers();
    const onShown = jest.fn();
    const { rerender, unmount } = render(<PileSubmittedCheck onShown={onShown} />);
    expect(onShown.mock.calls).toEqual([[true]]);
    // The page passes a new copy of its handler each render: that alone says nothing new.
    rerender(<PileSubmittedCheck onShown={(shown) => onShown(shown)} />);
    expect(onShown.mock.calls).toEqual([[true]]);
    act(() => {
      jest.advanceTimersByTime(10_000);
    });
    expect(onShown.mock.calls).toEqual([[true], [false]]);
    unmount();
    expect(onShown).toHaveBeenCalledTimes(2);
    const early = jest.fn();
    render(<PileSubmittedCheck onShown={early} />).unmount();
    expect(early.mock.calls).toEqual([[true], [false]]);
  });
});

it('pulses Next only while it is the step to take, keeping its name', () => {
  const props = { ...buildBaseProps(), pileQuestions: [{ id: 'q1' }, { id: 'q2' }] };
  const { rerender } = render(renderPileInteractionSurface({ ...props, nextNudge: true }));
  expect(screen.getByRole('button', { name: 'Next Question' })).not.toHaveClass('pileNavArrowNudge');
  rerender(renderPileInteractionSurface({ ...props, nextIsPrimary: true, nextNudge: true }));
  expect(screen.getByRole('button', { name: 'Next Question' })).toHaveClass('pileNavArrowPrimary', 'pileNavArrowNudge');
  rerender(renderPileInteractionSurface({ ...props, nextIsPrimary: true }));
  expect(screen.getByRole('button', { name: 'Next Question' })).not.toHaveClass('pileNavArrowNudge');
  rerender(
    renderPileInteractionSurface({
      ...props,
      nextIsPrimary: true,
      nextNudge: true,
      activePileIndex: 1,
      endOfSetCard: <div />,
    }),
  );
  expect(screen.getByRole('button', { name: 'Next Question' })).not.toHaveClass('pileNavArrowNudge');
});

it('makes Next the step to take once the card has an answer, until the end of the set', () => {
  const props = { ...buildBaseProps(), pileQuestions: [{ id: 'q1' }, { id: 'q2' }] };
  const { rerender } = render(renderPileInteractionSurface(props));
  const next = screen.getByRole('button', { name: 'Next Question' });
  expect(next).not.toHaveClass('pileNavArrowPrimary');
  rerender(renderPileInteractionSurface({ ...props, nextIsPrimary: true }));
  // Highlighted, not widened by a word: the arrows keep their places in the phone row.
  expect(screen.getByRole('button', { name: 'Next Question' })).toHaveClass('pileNavArrowPrimary');
  expect(screen.getByRole('button', { name: 'Next Question' })).toHaveTextContent('');
  // At the end of the set Next does nothing, so it does not look like the step to take.
  rerender(renderPileInteractionSurface({ ...props, nextIsPrimary: true, activePileIndex: 1, endOfSetCard: <div /> }));
  expect(screen.getByRole('button', { name: 'Next Question' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Next Question' })).not.toHaveClass('pileNavArrowPrimary');
});

it('sizes the phone card from the measured top of the card, kept current as the page above it changes', () => {
  const observers: Array<() => void> = [];
  const original = { ResizeObserver: window.ResizeObserver, raf: window.requestAnimationFrame };
  window.ResizeObserver = class {
    constructor(callback: () => void) {
      observers.push(callback);
    }
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  }) as typeof window.requestAnimationFrame;
  let top = 157;
  const rect = jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    // A notice above the card inside the pile moves the card, not the pile.
    .mockImplementation(function (this: HTMLElement) {
      return { top: this.classList.contains('pileCardContainer') ? top : 0 } as DOMRect;
    });
  try {
    const { container } = render(
      renderPileInteractionSurface({
        ...buildBaseProps(),
        savedAnswersNotice: { retrying: false, onRetry: jest.fn() },
      }),
    );
    const unit = container.querySelector('.pileInteractionUnit') as HTMLElement;
    expect(unit.style.getPropertyValue('--pile-card-top')).toBe('157px');
    // The session title fades out above it: the card grows into the room.
    top = 133;
    act(() => observers.forEach((callback) => callback()));
    expect(unit.style.getPropertyValue('--pile-card-top')).toBe('133px');
  } finally {
    rect.mockRestore();
    window.ResizeObserver = original.ResizeObserver;
    window.requestAnimationFrame = original.raf;
  }
});

it('sets the Submit count apart, for the corner without its brackets, while the name keeps them', () => {
  expect(splitPileSubmitLabel('Submit (12)')).toEqual({ word: 'Submit', count: '(12)' });
  expect(splitPileSubmitLabel('Submit')).toEqual({ word: 'Submit', count: '' });
  expect(splitPileSubmitLabel('Submitted')).toEqual({ word: 'Submitted', count: '' });
  render(renderPileInteractionSurface({ ...buildBaseProps(), finalSubmitText: 'Submit (3)' }));
  const submit = screen.getByRole('button', { name: 'Submit (3)' });
  expect(submit.querySelector('.pileSubmitButtonCount')).toHaveTextContent(/^3$/);
  // The word is marked while it carries a number, so a phone row can set it clear of the number above it.
  expect(submit.querySelector('.pileSubmitButtonLabel')).toHaveClass('pileSubmitButtonLabelCounted');
  cleanup();
  render(renderPileInteractionSurface({ ...buildBaseProps(), finalSubmitText: 'Submit' }));
  expect(document.querySelector('.pileSubmitButtonLabel')).not.toHaveClass('pileSubmitButtonLabelCounted');
});

it('reads the submit out from a status region that was already there', () => {
  const { rerender } = render(renderPileInteractionSurface(buildBaseProps()));
  const status = document.querySelector('.pileSubmitStatusText');
  expect(status).toHaveAttribute('role', 'status');
  expect(status).toBeEmptyDOMElement();
  rerender(renderPileInteractionSurface({ ...buildBaseProps(), showSuccessBadge: true }));
  expect(document.querySelector('.pileSubmitStatusText')).toBe(status);
  expect(status).toHaveTextContent('Your answers are submitted.');
});

it('times a Submit and shows its count, as the AI flows do', () => {
  const { rerender } = render(renderPileInteractionSurface({ ...buildBaseProps(), isSubmitting: true }));
  expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).toHaveTextContent('Saving · 0s');
  rerender(renderPileInteractionSurface({ ...buildBaseProps(), isSubmitting: true, submitCountText: '12 of 40' }));
  expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).toHaveTextContent('Saving 12 of 40 · 0s');
  // A stale count from an earlier Submit never shows once it is done.
  rerender(renderPileInteractionSurface({ ...buildBaseProps(), isSubmitting: false, submitCountText: '40 of 40' }));
  expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).not.toHaveTextContent('Saving');
});

it('counts the seconds of each Submit from its own start', () => {
  jest.useFakeTimers();
  try {
    const { rerender } = render(renderPileInteractionSurface({ ...buildBaseProps(), isSubmitting: true }));
    act(() => {
      jest.advanceTimersByTime(5_000);
    });
    expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).toHaveTextContent('Saving · 5s');
    rerender(renderPileInteractionSurface({ ...buildBaseProps(), isSubmitting: false }));
    rerender(renderPileInteractionSurface({ ...buildBaseProps(), isSubmitting: true }));
    expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).toHaveTextContent('Saving · 0s');
  } finally {
    jest.useRealTimers();
  }
});

it('shows the end of the set in place of the cards and stops Next there', () => {
  render(
    renderPileInteractionSurface({
      ...buildBaseProps(),
      pileQuestions: [{ id: 'q1' }],
      activePileIndex: 0,
      nextIsPrimary: true,
      showClearPendingButton: true,
      endOfSetCard: <div data-testid="end-of-set">End</div>,
    }),
  );
  expect(screen.getByTestId('end-of-set')).toBeInTheDocument();
  // In the same frame as a question card, so nothing below it moves.
  expect(screen.getByTestId('end-of-set').parentElement).toHaveClass('pileCard', 'pileCardActive');
  expect(screen.queryByTestId('active-question')).not.toBeInTheDocument();
  const next = screen.getByRole('button', { name: 'Next Question' });
  expect(next).toBeDisabled();
  expect(next).not.toHaveClass('pileNavArrowPrimary');
  // Back returns to a lone question.
  expect(screen.getByRole('button', { name: 'Previous Question' })).toBeEnabled();
  // The card has its own Submit, so the rail's Submit and Clear step aside without moving anything.
  expect(screen.getByRole('button', { name: 'Clear pending changes' })).toHaveClass('pileFooterControlAway');
});

it('announces a draft storage failure without hiding the submit error', () => {
  const { rerender } = render(renderPileInteractionSurface(buildBaseProps()));
  const draftStatus = () => screen.getAllByRole('status').find((el) => !el.classList.contains('pileSubmitStatusText'));
  const status = draftStatus();
  expect(status).toBeEmptyDOMElement();
  rerender(
    renderPileInteractionSurface({
      ...buildBaseProps(),
      draftPersistenceError: 'Draft changes are only in memory.',
      submissionError: 'The response was not submitted.',
    }),
  );
  expect(draftStatus()).toHaveTextContent('Draft changes are only in memory.');
  expect(draftStatus()).toBe(status);
  expect(screen.getByRole('alert')).toHaveTextContent('The response was not submitted.');
});

it('brings the submit error into view when it appears or changes, since it starts below a phone\u2019s screen', () => {
  const scrolled: Array<{ text: string; options: unknown }> = [];
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  HTMLElement.prototype.scrollIntoView = function scrollIntoView(this: HTMLElement, options?: unknown) {
    scrolled.push({ text: this.textContent || '', options });
  };
  try {
    const withError = (submissionError: string) =>
      renderPileInteractionSurface({ ...buildBaseProps(), submissionError });
    const { rerender } = render(withError(''));
    expect(scrolled).toEqual([]);
    rerender(withError('The response was not submitted.'));
    expect(scrolled).toEqual([{ text: 'The response was not submitted.', options: { block: 'nearest' } }]);
    // The same message again does not move the page; a new one does.
    rerender(withError('The response was not submitted.'));
    expect(scrolled).toHaveLength(1);
    rerender(withError('Your login file is needed again.'));
    expect(scrolled).toHaveLength(2);
    expect(scrolled[1].text).toBe('Your login file is needed again.');
  } finally {
    if (original) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', original);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});

it('explains protected question storage when signed out without replacing genuine public errors', () => {
  const config = { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'role_gate' } } };
  expect(questionAccessNotice(config, false)).toBe('signIn');
  expect(questionAccessNotice(config, true)).toBeUndefined();
  expect(questionAccessNotice({}, false)).toBeUndefined();
  // An invite holder reads a private session's questions signed out.
  const worker = 'https://salon.example.workers.dev';
  const privateConfig = { ...config, corsWorkerUrl: `${worker}/`, slug: 'salon' };
  saveGroupReadHeader({
    workerUrl: worker,
    sessionSlug: 'salon',
    sessionId: `0x${'2a'.repeat(16)}`,
    header: `rxc:0x${'ab'.repeat(65)}`,
  });
  try {
    expect(questionAccessNotice(privateConfig, false)).toBe('invite');
    expect(questionAccessNotice(privateConfig, true)).toBeUndefined();
    expect(questionAccessNotice({ ...privateConfig, slug: 'other' }, false)).toBe('signIn');
  } finally {
    forgetGroupReadHeader(worker, 'salon');
  }
  expect(
    questionAccessNotice({ storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none' } } }, false),
  ).toBeUndefined();
  const { rerender } = render(
    renderPileInteractionSurface({ ...buildBaseProps(), hasError: true, accessNotice: 'signIn' }),
  );
  expect(screen.getByText('Sign in to view this session’s questions.')).toBeVisible();
  expect(screen.queryByText(/Cache initialization error/)).not.toBeInTheDocument();
  rerender(renderPileInteractionSurface({ ...buildBaseProps(), hasError: true, accessNotice: 'invite' }));
  expect(screen.getByText(/Cache initialization error/)).toBeVisible();
  expect(screen.queryByText(/Sign in to join the group/)).toBeNull();
  rerender(renderPileInteractionSurface({ ...buildBaseProps(), isStillLoading: true, accessNotice: 'invite' }));
  expect(screen.getByText(/Loading\.\.\./)).toBeVisible();
  expect(screen.queryByText(/Sign in to join the group/)).toBeNull();
});
