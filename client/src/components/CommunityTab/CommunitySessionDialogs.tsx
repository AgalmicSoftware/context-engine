/** @file CommunitySessionDialogs.tsx: the Stats Groups and Questions dialogs, a list of sessions that opens one. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowRight, faChevronLeft, faChevronRight, faSpinner } from '@fortawesome/free-solid-svg-icons';
import BeeswarmPlot, { type BeeswarmPoint } from '../Shared/BeeswarmPlot/BeeswarmPlot';
import { HelpButton } from '../Shared/WorkerGroupJoinChoiceHelp';
import styles from './CommunityTab.module.scss';
import { tr, trPlural } from '../../utilities/i18n/translate';
import { t } from '../../utilities/ui/terminology';

/**
 * One session in a dialog's list. `ready` sessions hold `count` and open; the others say why there is no number:
 * still being counted, not shown to this viewer, or not readable here.
 */
export type CommunityDialogSession = {
  slug: string;
  name: string;
  count: number;
  state: 'ready' | 'loading' | 'private' | 'unread';
};

export type CommunityDialogGroup = {
  key: string;
  name: string;
  /** Whether it can be joined. Left out where the groups are held from an earlier read, which may be out of date. */
  open?: boolean;
  href: string;
};

/** What a dialog lists: questions, or groups in the site's word for them (group or SBT). */
export type CommunityDialogNoun = 'question' | 'group';

export const countOf = (count: number, noun: CommunityDialogNoun | 'session'): string => {
  if (noun === 'session') return trPlural(count, '{count} session', '{count} sessions', { count });
  if (noun === 'question') return trPlural(count, '{count} question', '{count} questions', { count });
  return trPlural(count, '{count} {sbt}', '{count} {sbts}', { count, sbt: t('sbtLower'), sbts: t('sbtsLower') });
};

// The word for what a dialog lists, for sentences that name it without counting it.
const wordsFor = (noun: CommunityDialogNoun) =>
  noun === 'question' ? { one: tr('question'), many: tr('questions') } : { one: t('sbtLower'), many: t('sbtsLower') };

/** Most first. Where several sessions are in view, one counted at zero has nothing to open and is left out. */
export const dialogSessionList = (sessions: CommunityDialogSession[]): CommunityDialogSession[] =>
  sessions
    .filter((session) => sessions.length === 1 || session.state !== 'ready' || session.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));

const SessionState = ({ session, noun }: { session: CommunityDialogSession; noun: CommunityDialogNoun }) => {
  if (session.state === 'loading') {
    return (
      <>
        <FontAwesomeIcon icon={faSpinner} spin /> {tr('counting')}
      </>
    );
  }
  if (session.state === 'unread') return <>{tr('can’t be read here')}</>;
  if (session.state === 'private') {
    const nouns = wordsFor(noun).many;
    return (
      <>
        {tr('{nouns} not public', { nouns })}
        <HelpButton label={tr('About {nouns} not public', { nouns })}>
          {tr('This session shows its {nouns} only to people signed in to it.', { nouns })}
        </HelpButton>
      </>
    );
  }
  return (
    <>
      {countOf(session.count, noun)} <FontAwesomeIcon icon={faChevronRight} />
    </>
  );
};

/**
 * The sessions in view with their counts, sorted by `dialogSessionList`. Choosing one shows `renderSession` for it,
 * with a way back; with one session in view the dialog opens straight to it.
 */
export const CommunitySessionDialog = ({
  noun,
  sessions,
  total,
  totalHelp = '',
  emptyText,
  renderSession,
  testId,
}: {
  noun: CommunityDialogNoun;
  sessions: CommunityDialogSession[];
  /** The tile's number, which counts once what several sessions share. */
  total: number;
  /** Said beside the total where the rows add up to more than it. */
  totalHelp?: string;
  emptyText: string;
  renderSession: (session: CommunityDialogSession) => React.ReactNode;
  testId: string;
}) => {
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const lastOpened = useRef<string | null>(null);
  const only = sessions.length === 1 && sessions[0].state === 'ready' ? sessions[0] : null;
  const open = only || sessions.find((session) => session.slug === openSlug && session.state === 'ready') || null;
  const single = !!only;
  const openedSlug = open?.slug ?? null;

  // Focus follows the view: into a session at its way back, and out of it to the row it was opened from.
  useEffect(() => {
    if (single) return;
    if (openedSlug !== null) {
      lastOpened.current = openedSlug;
      backRef.current?.focus();
    } else if (lastOpened.current !== null) {
      const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-ce-session-slug]') || []);
      rows.find((row) => row.dataset.ceSessionSlug === lastOpened.current)?.focus();
      lastOpened.current = null;
    }
  }, [single, openedSlug]);

  if (open) {
    return (
      <div className={styles.dialogSession} data-testid={`${testId}-session`} data-ce-session-slug={open.slug}>
        {!only && (
          <button ref={backRef} type="button" className={styles.dialogBack} onClick={() => setOpenSlug(null)}>
            <FontAwesomeIcon icon={faChevronLeft} /> {tr('All sessions')}
          </button>
        )}
        {renderSession(open)}
      </div>
    );
  }
  if (!sessions.length) {
    return (
      <p className={styles.dialogNote} data-testid={testId}>
        {emptyText}
      </p>
    );
  }
  return (
    <div className={styles.sessionsContent} data-testid={testId}>
      <p className={styles.dialogNote}>
        {countOf(sessions.length, 'session')}, {countOf(total, noun)}
        {totalHelp && (
          <HelpButton label={tr('About the {noun} total', { noun: wordsFor(noun).one })}>{totalHelp}</HelpButton>
        )}
      </p>
      <div className={styles.sessionListScroller} role="region" aria-label={tr('Sessions')}>
        <ul ref={listRef} className={styles.sessionList}>
          {sessions.map((session) => {
            const content = (
              <>
                <strong className={styles.sessionIdentity}>{session.name}</strong>
                <span className={styles.sessionKind}>
                  <SessionState session={session} noun={noun} />
                </span>
              </>
            );
            return (
              <li key={session.slug}>
                {session.state === 'ready' ? (
                  <button
                    type="button"
                    className={styles.sessionLink}
                    data-ce-session-slug={session.slug}
                    onClick={() => setOpenSlug(session.slug)}
                  >
                    {content}
                  </button>
                ) : (
                  <div className={styles.sessionLink} data-ce-session-slug={session.slug}>
                    {content}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
};

/** A session's groups, each opening its own page, then the session's groups page. `noun` is the site's word. */
export const CommunityGroupsSession = ({
  session,
  groups,
  href,
  noun,
}: {
  session: CommunityDialogSession;
  groups: CommunityDialogGroup[];
  /** The session's groups page. */
  href: string;
  noun: CommunityDialogNoun;
}) => (
  <>
    <h6 className={styles.dialogHeading}>
      {session.name}: {countOf(groups.length, noun)}
    </h6>
    {groups.length ? (
      <ul className={styles.sessionList}>
        {groups.map((group) => (
          <li key={group.key}>
            <a className={styles.sessionLink} href={group.href}>
              <strong className={styles.sessionIdentity}>{group.name}</strong>
              <span className={styles.sessionKind}>
                {group.open === undefined ? null : `${group.open ? tr('Open to join') : tr('Closed')} `}
                <FontAwesomeIcon icon={faChevronRight} />
              </span>
            </a>
          </li>
        ))}
      </ul>
    ) : (
      <p className={styles.dialogNote}>{tr('No {nouns} in this session yet.', { nouns: wordsFor(noun).many })}</p>
    )}
    <a className={styles.dialogMore} href={href}>
      {tr('See all of this session’s {nouns}', { nouns: wordsFor(noun).many })} <FontAwesomeIcon icon={faArrowRight} />
    </a>
  </>
);

export type CommunityDialogQuestion = { key: string; prompt: string; type: string };

/** Where an opened session's questions stand: in hand, being read, slow or failed to read, or not readable here. */
export type CommunityQuestionsState = 'ready' | 'loading' | 'slow' | 'failed' | 'unopened';

// Each kind's name, the stored types it covers, and how a summary counts it; a summary lists them in this order.
type QuestionKind = [string, string[], (count: number) => string];
const QUESTION_KINDS: QuestionKind[] = [
  [
    tr('agree/disagree'),
    ['binary'],
    (count) => trPlural(count, '{count} agree/disagree', '{count} agree/disagree', { count }),
  ],
  [
    tr('choice'),
    ['multichoice', 'multiple-choice', 'poll'],
    (count) => trPlural(count, '{count} choice', '{count} choice', { count }),
  ],
  [tr('rating'), ['rating'], (count) => trPlural(count, '{count} rating', '{count} rating', { count })],
  [tr('written'), ['freeform', 'text'], (count) => trPlural(count, '{count} written', '{count} written', { count })],
  [tr('quadratic'), ['quadratic'], (count) => trPlural(count, '{count} quadratic', '{count} quadratic', { count })],
];
const OTHER_KIND: QuestionKind = [
  tr('other'),
  [],
  (count) => trPlural(count, '{count} other', '{count} other', { count }),
];

const kindOf = (type: string): QuestionKind =>
  QUESTION_KINDS.find(([, types]) => types.includes(type.trim().toLowerCase())) || OTHER_KIND;

/** What kind of question a stored type is, in the words the dialog uses. */
export const questionKind = (type: string): string => kindOf(type)[0];

/** "31 agree/disagree, 5 choice, 4 written": each kind present, in a fixed order. */
export const questionKindSummary = (questions: CommunityDialogQuestion[]): string => {
  const counts = new Map<QuestionKind, number>();
  questions.forEach(({ type }) => counts.set(kindOf(type), (counts.get(kindOf(type)) || 0) + 1));
  return [...QUESTION_KINDS, OTHER_KIND]
    .filter((kind) => counts.has(kind))
    .map((kind) => kind[2](counts.get(kind) || 0))
    .join(', ');
};

/** Answered agree/disagree questions it takes for the chart to show first. */
export const CHART_FIRST_MIN_QUESTIONS = 3;

/** A box's laid-out width, kept current: 0 until measured, and where the browser cannot measure. */
const useBoxWidth = () => {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node || typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.current.observe(node);
  }, []);
  return [ref, width] as const;
};

/**
 * A session's questions as a chart of its answered agree/disagree questions or as a list; a dot or a row opens the
 * session's results at `href`. `onOpen` runs once the session is shown, to read what this browser does not hold.
 */
export const CommunityQuestionsSession = ({
  session,
  questions,
  points,
  href,
  state,
  answersNote = '',
  onOpen,
  onRetry,
  onOpenResults,
}: {
  session: CommunityDialogSession;
  questions: CommunityDialogQuestion[];
  /** Answered agree/disagree questions only. */
  points: BeeswarmPoint[];
  href: string;
  state: CommunityQuestionsState;
  answersNote?: string;
  onOpen?: () => void;
  onRetry?: () => void;
  /** Opens `href`, from a dot. */
  onOpenResults: () => void;
}) => {
  const [picked, setPicked] = useState<'chart' | 'list' | null>(null);
  // The chart is drawn at its box's own width, so a phone shows all of it without scrolling sideways.
  const [plotRef, plotWidth] = useBoxWidth();
  const opened = useRef(onOpen);
  opened.current = onOpen;
  // Also when a read becomes needed while the session is shown: the cache it was drawn from can start reading again.
  const wantsRead = !!onOpen;
  useEffect(() => opened.current?.(), [session.slug, wantsRead]);
  // Until a view is picked, the default follows what has been read.
  const view = picked || (points.length >= CHART_FIRST_MIN_QUESTIONS ? 'chart' : 'list');

  let body: React.ReactNode;
  if (state === 'unopened') {
    body = (
      <>
        <p className={styles.dialogNote}>{tr('This session’s questions can be read here once it has been opened.')}</p>
        <a data-app-link className={styles.dialogMore} href={href}>
          {tr('Open the session')} <FontAwesomeIcon icon={faArrowRight} />
        </a>
      </>
    );
  } else if (state === 'loading') {
    body = (
      <p className={styles.dialogNote} role="status">
        <FontAwesomeIcon icon={faSpinner} spin /> {tr('Reading questions…')}
      </p>
    );
  } else if (state === 'slow' || state === 'failed') {
    body = (
      <>
        <p className={styles.dialogNote} role="status">
          {state === 'slow' ? tr('This is taking too long.') : tr('This session’s questions can’t be read here.')}
        </p>
        <button type="button" className={styles.dialogBack} onClick={onRetry}>
          {tr('Try again')}
        </button>
      </>
    );
  } else if (!questions.length) {
    body = <p className={styles.dialogNote}>{tr('No questions in this session yet.')}</p>;
  } else {
    body = (
      <>
        <p className={styles.dialogNote}>{questionKindSummary(questions)}</p>
        {points.length > 0 && (
          <div className={styles.dialogToggle} role="group" aria-label={tr('Show questions as')}>
            {(['chart', 'list'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={view === option}
                className={view === option ? styles.dialogTogglePressed : undefined}
                onClick={() => setPicked(option)}
              >
                {option === 'chart' ? tr('Chart') : tr('List')}
              </button>
            ))}
          </div>
        )}
        {view === 'chart' && points.length > 0 ? (
          <div className={styles.dialogPlot} ref={plotRef}>
            <BeeswarmPlot
              points={points}
              width={plotWidth || undefined}
              domain={[0, 1]}
              height={200}
              showIdleSummary={false}
              testIdPrefix="ce-community-questions-plot"
              onClick={onOpenResults}
            />
            <p className={styles.dialogNote}>{tr('Click a dot to open its results.')}</p>
            {/* The dots are no links to a keyboard or a screen reader, and all lead here. */}
            <a data-app-link className={styles.dialogMore} href={href}>
              {tr('Open this session’s results')} <FontAwesomeIcon icon={faArrowRight} />
            </a>
          </div>
        ) : (
          <ul className={styles.sessionList}>
            {questions.map((question) => (
              <li key={question.key}>
                <a data-app-link className={styles.sessionLink} href={href}>
                  <strong className={styles.sessionIdentity}>{question.prompt}</strong>
                  <span className={styles.sessionKind}>{questionKind(question.type)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        {answersNote && <p className={styles.dialogNote}>{answersNote}</p>}
      </>
    );
  }
  return (
    <>
      <h6 className={styles.dialogHeading}>
        {/* Once its questions are in hand, the heading counts what the list shows. */}
        {session.name}: {countOf(state === 'ready' ? questions.length : session.count, 'question')}
      </h6>
      {body}
    </>
  );
};
