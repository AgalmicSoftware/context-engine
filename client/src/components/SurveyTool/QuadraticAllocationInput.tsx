import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMinus, faPlus, faQuestionCircle, faUndo } from '@fortawesome/free-solid-svg-icons';
import CETooltip from '../Shared/CETooltip';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import {
  getVoiceCredits,
  quadraticCreditsSpent,
  validateQuadraticAllocation,
  validateQuadraticQuestion,
} from '../../../../shared/questions/quadraticAllocation.mjs';
import styles from './QuadraticAllocationInput.module.scss';
import { ListScrollCue } from './QuadraticScrollControls';
import { measurePileListRows, resolvePileHalfRowCut } from './pileHalfRowCut';
import { tr, trPlural } from '../../utilities/i18n/translate';

const COUNT_MARK = '\u0000';

type Props = {
  questionId: string;
  options?: unknown[];
  voiceCredits?: unknown;
  value?: unknown;
  disabled?: boolean;
  deferDragUpdates?: boolean;
  onChange?: (value: number[]) => void;
  onReset?: () => void;
  canReset?: boolean;
};

export default function QuadraticAllocationInput({
  questionId,
  options = [],
  voiceCredits,
  value,
  disabled = false,
  deferDragUpdates = false,
  onChange,
  onReset,
  canReset,
}: Props) {
  const instanceId = useId().replace(/:/g, '');
  const viewportRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const [optionsHeight, setOptionsHeight] = useState<number>();
  const [scrollState, setScrollState] = useState({ overflow: false, canScrollDown: false, canScrollUp: false });
  const optionsId = `quadratic-options-${instanceId}`;
  // In a bounded pile card the list ends partway through an option, so it never looks complete. Measure the
  // available parent, not the fitted list, to avoid resize feedback loops.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const list = optionsRef.current;
    if (!viewport || !list || typeof ResizeObserver === 'undefined') return;
    list.scrollTop = 0;
    const updateScrollState = () => {
      const overflow = list.scrollHeight > list.clientHeight + 1;
      const canScrollDown = overflow && list.scrollTop + list.clientHeight < list.scrollHeight - 1;
      const canScrollUp = overflow && list.scrollTop > 1;
      setScrollState((previous) =>
        previous.overflow === overflow &&
        previous.canScrollDown === canScrollDown &&
        previous.canScrollUp === canScrollUp
          ? previous
          : { overflow, canScrollDown, canScrollUp },
      );
    };
    const fit = () => {
      setOptionsHeight(
        resolvePileHalfRowCut(viewport.clientHeight, measurePileListRows(list, Array.from(list.children))),
      );
    };
    const observer = new ResizeObserver(() => {
      fit();
      updateScrollState();
    });
    observer.observe(viewport);
    observer.observe(list);
    Array.from(list.children).forEach((option) => observer.observe(option));
    fit();
    updateScrollState();
    list.addEventListener('scroll', updateScrollState, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', updateScrollState);
    };
  }, [options.length, questionId]);
  const helpId = `quadratic-help-${instanceId}`;
  const question = { options, voiceCredits };
  const questionError = validateQuadraticQuestion(question);
  const budget = getVoiceCredits(question);
  const hasValue = value !== undefined && value !== null && value !== '';
  const valueError = hasValue ? validateQuadraticAllocation(value, question) : '';
  const committedVotes: number[] = hasValue && !valueError ? (value as number[]) : options.map(() => 0);
  const sourceKey = JSON.stringify(
    questionError ? [questionId, questionError] : [questionId, options, budget, hasValue, valueError, committedVotes],
  );
  const [preview, setPreview] = useState<{ sourceKey: string; votes: number[] } | null>(null);
  const dragSourceRef = useRef<string | null>(null);
  const draggedOptionRef = useRef<number | null>(null);
  const pendingRef = useRef<typeof preview>(null);
  const votes = deferDragUpdates && !disabled && preview?.sourceKey === sourceKey ? preview.votes : committedVotes;

  // Keep pointer movement inside this small component; the full question engine
  // still receives the final allocation through its normal edit/save handler.
  const finishDrag = () => {
    dragSourceRef.current = null;
    draggedOptionRef.current = null;
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending) return;
    setPreview(null);
    if (disabled || pending.sourceKey !== sourceKey) return;
    if (!hasValue || pending.votes.some((vote, index) => vote !== committedVotes[index])) onChange?.(pending.votes);
  };
  const finishDragRef = useRef(finishDrag);
  finishDragRef.current = finishDrag;

  useEffect(() => {
    if (!deferDragUpdates) return;
    const finish = () => finishDragRef.current();
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
    return () => {
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
    };
  }, [deferDragUpdates]);

  useEffect(() => {
    if (disabled || !deferDragUpdates || (dragSourceRef.current !== null && dragSourceRef.current !== sourceKey)) {
      dragSourceRef.current = null;
      draggedOptionRef.current = null;
      pendingRef.current = null;
      setPreview(null);
    }
  }, [sourceKey, disabled, deferDragUpdates]);

  if (questionError) return <p role="alert">{questionError}</p>;
  const spent = quadraticCreditsSpent(votes);
  // Keep a fixed, symmetric scale so neutral never moves as other options change.
  const limit = Math.floor(Math.sqrt(budget));
  // Keep the help example enactable on small budgets.
  const example = Math.min(7, limit);
  // Cost squares: one small square per credit, n×n for n votes. The unit keeps
  // blocks through 12 votes inside a fixed 36px box for any budget.
  const squareUnit = Math.floor(36 / Math.min(limit, 12));
  const formatVote = (vote: number) => (vote > 0 ? `+${vote}` : vote < 0 ? `−${Math.abs(vote)}` : '0');
  const credits = (count: number) => trPlural(count, '{count} credit', '{count} credits', { count });
  // What a screen reader hears for a vote: its signed count, its cost and its direction.
  const voteText = (vote: number) => {
    const cost = credits(vote ** 2);
    if (vote > 0)
      return trPlural(vote, '+{count} vote, {cost}, support', '+{count} votes, {cost}, support', { count: vote, cost });
    if (vote < 0)
      return trPlural(-vote, '-{count} vote, {cost}, oppose', '-{count} votes, {cost}, oppose', { count: -vote, cost });
    return trPlural(0, '{count} vote, {cost}, neutral', '{count} votes, {cost}, neutral', { count: 0, cost });
  };
  // The count is bold inside its sentence; the mark finds where the language's plural form puts it.
  const left = budget - spent;
  const [leftBefore, leftAfter] = trPlural(left, '{count} credit left', '{count} credits left', {
    count: COUNT_MARK,
  }).split(COUNT_MARK);
  const canStep = (index: number, step: number) => {
    const next = votes[index] + step;
    return Math.abs(next) <= limit && spent - votes[index] ** 2 + next ** 2 <= budget;
  };
  const updateVote = (index: number, requested: number) => {
    if (disabled || !Number.isSafeInteger(requested)) return;
    const available = budget - (spent - votes[index] ** 2);
    const affordable = Math.floor(Math.sqrt(available));
    const next = [...votes];
    next[index] = Math.max(-affordable, Math.min(affordable, requested));
    if (validateQuadraticAllocation(next, question)) return;
    if (deferDragUpdates && dragSourceRef.current === sourceKey) {
      const nextPreview = { sourceKey, votes: next };
      pendingRef.current = nextPreview;
      setPreview(nextPreview);
    } else {
      onChange?.(next);
    }
  };
  return (
    <fieldset
      className={styles.allocation}
      data-testid="ce-quadratic-allocation"
      data-question-id={questionId}
      style={{ '--vote-digits': String(limit).length } as React.CSSProperties}
    >
      <legend className={styles.srOnly}>{tr('Quadratic allocation')}</legend>
      <div className={styles.header}>
        <div className={styles.budget}>
          <p role="status" data-testid="ce-quadratic-budget">
            {leftBefore}
            {leftAfter !== undefined && <strong>{left}</strong>}
            {leftAfter}
          </p>
          <button
            type="button"
            id={helpId}
            className={styles.help}
            data-ce-control-appearance="frameless"
            aria-label={tr('How voice credits work')}
          >
            <FontAwesomeIcon icon={faQuestionCircle} />
          </button>
          <button
            className={styles.reset}
            data-ce-control-appearance="frameless"
            type="button"
            aria-label={tr('Reset')}
            title={onReset ? tr('Undo answer changes') : tr('Reset all votes to neutral')}
            disabled={disabled || !(canReset ?? (Boolean(valueError) || votes.some((vote) => vote !== 0)))}
            onClick={() => {
              dragSourceRef.current = null;
              draggedOptionRef.current = null;
              pendingRef.current = null;
              setPreview(null);
              if (onReset) onReset();
              else onChange?.(options.map(() => 0));
            }}
          >
            <FontAwesomeIcon icon={faUndo} />
          </button>
        </div>
        <CETooltip
          target={helpId}
          trigger="hover focus"
          placement="top"
          autohide={false}
          innerClassName={styles.helpContent}
          popperClassName={styles.helpTooltip}
        >
          {trPlural(
            example ** 2,
            'Votes cost their square: +{votes} or −{votes} uses {count} credit.',
            'Votes cost their square: +{votes} or −{votes} uses {count} credits.',
            { votes: example, count: example ** 2 },
          )}{' '}
          {trPlural(
            budget,
            'Share your {count} credit across the options.',
            'Share your {count} credits across the options.',
            { count: budget },
          )}{' '}
          {tr('You may leave credits unused. Use + to support an option and − to oppose it.')}
        </CETooltip>
      </div>
      <div className={styles.meter} aria-hidden="true" data-testid="ce-quadratic-meter">
        {votes.map((vote, index) =>
          vote === 0 ? null : (
            <span
              key={index}
              data-direction={vote > 0 ? 'positive' : 'negative'}
              style={{ width: `${(vote ** 2 / budget) * 100}%` }}
            />
          ),
        )}
      </div>
      <div className={styles.optionsViewport} ref={viewportRef}>
        <div id={optionsId} className={styles.options} ref={optionsRef} style={{ height: optionsHeight }}>
          {options.map((option, index) => {
            const vote = votes[index];
            const inputId = `quadratic-${instanceId}-${index}`;
            return (
              <div
                className={styles.option}
                key={index}
                data-direction={vote > 0 ? 'positive' : vote < 0 ? 'negative' : 'neutral'}
              >
                <div className={styles.optionDescription}>
                  <label htmlFor={inputId} className={styles.optionLabel} data-quadratic-option-label>
                    {String(option)}
                  </label>
                  <span className={styles.cost} data-testid={`ce-quadratic-cost-${index}`}>
                    {vote === 0 ? '' : credits(vote ** 2)}
                  </span>
                </div>
                <div className={styles.stepper}>
                  {/* Pointer shortcuts; the range input below is the keyboard and assistive control. */}
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-hidden="true"
                    className={styles.step}
                    data-step="down"
                    data-active={vote < 0}
                    data-ce-control-appearance="frameless"
                    disabled={disabled || !canStep(index, -1)}
                    title={`${formatVote(vote - 1)} (${credits((vote - 1) ** 2)})`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => updateVote(index, vote - 1)}
                    data-testid={`ce-quadratic-decrease-${index}`}
                  >
                    <FontAwesomeIcon icon={faMinus} />
                  </button>
                  <span className={styles.vote} aria-hidden="true">
                    {Math.abs(vote)}
                  </span>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-hidden="true"
                    className={styles.step}
                    data-step="up"
                    data-active={vote > 0}
                    data-ce-control-appearance="frameless"
                    disabled={disabled || !canStep(index, 1)}
                    title={`${formatVote(vote + 1)} (${credits((vote + 1) ** 2)})`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => updateVote(index, vote + 1)}
                    data-testid={`ce-quadratic-increase-${index}`}
                  >
                    <FontAwesomeIcon icon={faPlus} />
                  </button>
                  <input
                    id={inputId}
                    className={styles.voteInput}
                    type="range"
                    min={-limit}
                    max={limit}
                    step={1}
                    value={vote}
                    disabled={disabled}
                    aria-valuetext={voteText(vote)}
                    onPointerDown={() => {
                      if (deferDragUpdates && !disabled) {
                        dragSourceRef.current = sourceKey;
                        draggedOptionRef.current = index;
                      }
                    }}
                    onBlur={() => {
                      // A new slider's pointerdown precedes the old slider's blur.
                      // Only blur on the dragged option may end the new interaction.
                      if (draggedOptionRef.current === index) finishDrag();
                    }}
                    onKeyDown={finishDrag}
                    onChange={(event) => updateVote(index, Number(event.target.value))}
                    data-testid={`ce-quadratic-vote-${index}`}
                  />
                </div>
                <span
                  className={styles.squares}
                  aria-hidden="true"
                  data-testid={`ce-quadratic-squares-${index}`}
                  data-solid={Math.abs(vote) > 12 ? '' : undefined}
                  style={{ '--votes': Math.abs(vote), '--unit': `${squareUnit}px` } as React.CSSProperties}
                >
                  {vote !== 0 &&
                    (Math.abs(vote) <= 12 ? (
                      Array.from({ length: vote ** 2 }, (_, cell) => <i key={cell} />)
                    ) : (
                      <i className={styles.solidSquare} />
                    ))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {scrollState.overflow && (
        <ListScrollCue
          listRef={optionsRef}
          rows={() => Array.from(optionsRef.current?.children || [])}
          controlsId={optionsId}
          canScrollUp={scrollState.canScrollUp}
          canScrollDown={scrollState.canScrollDown}
          nextTestId={E2E_TESTIDS.QUADRATIC_SCROLL_MORE}
        />
      )}
      {valueError && (
        <p className={styles.error} role="alert">
          {valueError}
        </p>
      )}
    </fieldset>
  );
}
