import React, { useId, useState } from 'react';
import { answerTypeTitles, type AnswerType, type ReportAnswerQuestion } from './polisReportAnswers';
import styles from './PolisAnswerSections.module.scss';
import { displayNumber, tr, trPlural } from '../../utilities/i18n/translate';

const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : '0');
const tone = (value: number) => (value > 0 ? styles.positive : value < 0 ? styles.negative : '');

// A long written answer shows about this much until its reader asks for the rest, so one long answer does not
// bury the short ones beside it.
const WRITTEN_PREVIEW_CHARS = 300;
// An answer only a little over the limit is shown whole: a See more that reveals a word or two is no help.
const WRITTEN_PREVIEW_SLACK = 40;

/** The start of a long answer, ended at a word; null when the answer is short enough to show whole. */
export const writtenAnswerPreview = (text: string): string | null => {
  if (text.length <= WRITTEN_PREVIEW_CHARS) return null;
  const head = text.slice(0, WRITTEN_PREVIEW_CHARS + 1);
  const lastSpace = head.search(/\s\S*$/);
  // A single run without spaces (a link, say) is cut at the limit.
  let cut = lastSpace > WRITTEN_PREVIEW_CHARS / 2 ? lastSpace : WRITTEN_PREVIEW_CHARS;
  // Never between the two halves of one character (an emoji, say).
  const before = text.charCodeAt(cut - 1);
  if (before >= 0xd800 && before <= 0xdbff) cut -= 1;
  if (text.length - cut <= WRITTEN_PREVIEW_SLACK) return null;
  return `${text.slice(0, cut).trimEnd()}…`;
};

function WrittenAnswer({ text, whole }: { text: string; whole: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const preview = whole ? null : writtenAnswerPreview(text);
  return (
    <div className={styles.writtenAnswer} data-pdf-keep-together>
      <p id={id}>{preview !== null && !open ? preview : text}</p>
      {preview !== null && (
        <button
          type="button"
          className={styles.seeMore}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((shown) => !shown)}
        >
          {open ? tr('See less') : tr('See more')}
        </button>
      )}
    </div>
  );
}

function AnswerChart({
  question,
  showAll,
  pdfMode,
}: {
  question: ReportAnswerQuestion;
  showAll: boolean;
  pdfMode: boolean;
}) {
  if (question.type === 'freeform') {
    const texts = showAll ? question.texts : question.texts.slice(0, 3);
    return (
      <div className={styles.written}>
        {texts.map((text, index) => (
          // The export and print show every answer whole.
          <WrittenAnswer key={`${index}:${text.length}`} text={text} whole={pdfMode} />
        ))}
      </div>
    );
  }
  if (question.type === 'rating') {
    const peak = Math.max(1, ...question.bins.map((bin) => bin.count));
    return (
      <div className={styles.rating}>
        <div className={styles.average}>
          <strong>
            {displayNumber(question.average, 1)} / {question.max}
          </strong>
          <span>{tr('Average')}</span>
        </div>
        <svg
          role="img"
          aria-label={tr('Rating distribution, {min} to {max}. {counts}', {
            min: question.min,
            max: question.max,
            counts: question.bins.map((bin) => `${bin.score}: ${bin.count}`).join('; '),
          })}
          viewBox="0 0 440 142"
          className={styles.histogram}
        >
          <line x1="12" y1="114" x2="432" y2="114" stroke="currentColor" />
          {question.bins.map((bin, index) => {
            const width = 420 / question.bins.length;
            const height = (bin.count / peak) * 86;
            return (
              <g key={index}>
                <rect
                  x={12 + index * width + 3}
                  y={114 - height}
                  width={width - 6}
                  height={height}
                  className={styles.histogramBar}
                />
                {bin.count > 0 && (
                  <text x={12 + (index + 0.5) * width} y={107 - height} textAnchor="middle">
                    {bin.count}
                  </text>
                )}
                <text x={12 + (index + 0.5) * width} y="135" textAnchor="middle">
                  {displayNumber(Number(bin.score.toFixed(1)))}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    );
  }
  if (question.type === 'multichoice') {
    // Most chosen first; options chosen as often keep the question's own order.
    const ranked = [...question.options].sort((a, b) => b.count - a.count);
    return (
      // One form for "Pick one" and "Pick any": each option has its own bar, the share of those who answered
      // that chose it, with the count under it. Picks of several options may add up to more than everyone.
      <ul className={styles.choices} aria-label={tr('Multiple choice results')}>
        {ranked.map((option, index) => (
          <li key={index}>
            <span className={styles.choiceLabel}>{option.label}</span>
            <span className={styles.choiceShare}>
              <svg className={styles.choiceTrack} viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true">
                <rect width="100" height="16" className={styles.choiceTrackBg} />
                <rect width={(option.count / question.count) * 100} height="16" className={styles.choiceBar} />
              </svg>
              <span
                className={styles.numeric}
                role="img"
                aria-label={tr('{count} of {total}', { count: option.count, total: question.count })}
              >
                {option.count}/{question.count}
              </span>
            </span>
          </li>
        ))}
      </ul>
    );
  }
  const max = Math.max(1, ...question.options.flatMap((option) => [option.positive, -option.negative]));
  // Most supported first; options with the same net keep the question's own order.
  const ranked = [...question.options].sort((a, b) => b.net - a.net);
  return (
    <div className={styles.quadratic}>
      <div className={styles.legend}>
        <span className={styles.negative}>{tr('− Oppose')}</span>
        <span className={styles.positive}>{tr('+ Support')}</span>
        <span>{tr('Net')}</span>
      </div>
      <ul aria-label={tr('Quadratic allocation results')}>
        {ranked.map((option, index) => (
          <li key={index}>
            <span className={styles.optionLabel}>{option.label}</span>
            <div className={styles.diverging}>
              <div className={styles.leftHalf}>
                <span className={styles.negative}>{signed(option.negative)}</span>
                <i style={{ width: `${(-option.negative / max) * 100}%` }} />
              </div>
              <div className={styles.rightHalf}>
                <i style={{ width: `${(option.positive / max) * 100}%` }} />
                <span className={styles.positive}>{signed(option.positive)}</span>
              </div>
            </div>
            <strong className={`${styles.numeric} ${styles.net} ${tone(option.net)}`}>{signed(option.net)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

// A folded multiple choice question's line: the option chosen most (or those tied for it), with its count.
export const mostChosenLine = (question: ReportAnswerQuestion): string => {
  const top = Math.max(0, ...question.options.map((option) => option.count));
  if (!top) return tr('No option chosen');
  const leaders = question.options.filter((option) => option.count === top).map((option) => option.label);
  const values = { options: leaders.join(', '), count: top, total: question.count };
  return leaders.length > 1
    ? tr('Most chosen: {options} · {count}/{total} each', values)
    : tr('Most chosen: {options} · {count}/{total}', values);
};

// A folded written answer shows about this much of itself.
const FOLDED_ANSWER_CHARS = 90;

// A folded question's line: its answer in short, so a list of folded questions can be read down.
export const foldedLine = (question: ReportAnswerQuestion): string => {
  if (question.type === 'multichoice') return mostChosenLine(question);
  if (question.type === 'rating')
    return tr('Average {average} / {max}', { average: displayNumber(question.average, 1), max: question.max });
  if (question.type === 'quadratic') {
    if (!question.options.length) return tr('No allocations');
    const top = Math.max(...question.options.map((option) => option.net));
    const leaders = question.options.filter((option) => option.net === top).map((option) => option.label);
    const values = { options: leaders.join(', '), net: signed(top) };
    return leaders.length > 1
      ? tr('Highest net: {options} · {net} each', values)
      : tr('Highest net: {options} · {net}', values);
  }
  const text = question.texts[0] || '';
  if (text.length <= FOLDED_ANSWER_CHARS) return text ? `“${text}”` : tr('No written answers');
  const cut = text.slice(0, FOLDED_ANSWER_CHARS + 1).search(/\s\S*$/);
  return `“${text.slice(0, cut > 0 ? cut : FOLDED_ANSWER_CHARS).trimEnd()}…”`;
};

type AnswerSectionType = AnswerType | 'binary';
const sectionTitles = { binary: tr('Binary'), ...answerTypeTitles };
export type AnswerSectionsOpen = Partial<Record<AnswerSectionType, boolean>>;

export default function PolisAnswerSections({
  questions,
  pdfMode = false,
  openSections,
  onToggleSection,
  openQuestions: shownOpenQuestions,
  onOpenQuestionsChange,
  renderBinaryQuestions,
  binaryQuestionCount = 0,
}: {
  questions: ReportAnswerQuestion[];
  pdfMode?: boolean;
  openSections?: AnswerSectionsOpen;
  onToggleSection?: (type: AnswerSectionType) => void;
  openQuestions?: ReadonlySet<string>;
  onOpenQuestionsChange?: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>;
  renderBinaryQuestions?: (heading: React.ReactNode, limit?: number) => React.ReactNode;
  binaryQuestionCount?: number;
}) {
  const id = useId();
  const [localOpen, setLocalOpen] = useState<AnswerSectionsOpen>({});
  const [expanded, setExpanded] = useState<AnswerSectionsOpen>({});
  // Questions opened from their folded line, by id; the export shows every one open.
  const [localOpenQuestions, setLocalOpenQuestions] = useState<ReadonlySet<string>>(() => new Set());
  const openQuestions = shownOpenQuestions || localOpenQuestions;
  const setQuestionsOpen = (ids: string[], isOpen: boolean) =>
    (onOpenQuestionsChange || setLocalOpenQuestions)((prev) => {
      if (ids.every((questionId) => prev.has(questionId) === isOpen)) return prev;
      const next = new Set(prev);
      ids.forEach((questionId) => (isOpen ? next.add(questionId) : next.delete(questionId)));
      return next;
    });
  const toggleSection =
    onToggleSection || ((type: AnswerSectionType) => setLocalOpen((prev) => ({ ...prev, [type]: !prev[type] })));
  return (
    <div
      className={pdfMode ? `${styles.sections} ${styles.pdf}` : styles.sections}
      data-testid="ce-polis-answer-sections"
    >
      {(Object.keys(sectionTitles) as AnswerSectionType[]).map((type) => {
        const items = questions.filter((question) => question.type === type);
        if (type === 'binary' ? !renderBinaryQuestions : !items.length) return null;
        const open = pdfMode || !!(openSections || localOpen)[type];
        const showAll = pdfMode || !!expanded[type];
        // One disclosure reveals both hidden questions and hidden written answers. Its number is always questions:
        // a count of written responses there read as a count of questions.
        const remaining = type === 'binary' ? Math.max(0, binaryQuestionCount - 5) : Math.max(0, items.length - 1);
        const hiddenAnswers = type === 'freeform' && items[0].texts.length > 3;
        const bodyId = `${id}-${type}`;
        const shown = type === 'binary' ? [] : showAll ? items : items.slice(0, 1);
        const allOpen = shown.every((question) => openQuestions.has(question.id));
        return (
          <section key={type} aria-label={sectionTitles[type]} data-testid={`ce-polis-answers-${type}`}>
            {!pdfMode && (
              <h3 className={styles.sectionHeading}>
                <button
                  type="button"
                  className={styles.sectionToggle}
                  aria-expanded={open}
                  aria-controls={bodyId}
                  onClick={() => toggleSection(type)}
                >
                  <span className={styles.caret} aria-hidden="true">
                    {open ? '▾' : '▸'}
                  </span>
                  {sectionTitles[type]}
                </button>
              </h3>
            )}
            {open && (
              <div id={bodyId} className={styles.sectionContent}>
                {type === 'binary'
                  ? renderBinaryQuestions?.(pdfMode ? <h3>{sectionTitles.binary}</h3> : null, showAll ? undefined : 5)
                  : shown.map((question, index) => {
                      const heading = (
                        <div className={styles.questionHeading} data-pdf-keep-together>
                          <h4>
                            {question.prompt}
                            {question.choiceKind && <span className={styles.kindPill}>{question.choiceKind}</span>}
                          </h4>
                          <span>
                            {trPlural(question.count, '{count} response', '{count} responses', {
                              count: question.count,
                            })}
                          </span>
                        </div>
                      );
                      return (
                        <article key={question.id} data-pdf-keep-together className={styles.question}>
                          {pdfMode && index === 0 && <h3>{sectionTitles[type]}</h3>}
                          {/* Folded to its line, so a long list of questions can be read down. */}
                          <details
                            className={styles.questionFold}
                            open={pdfMode || openQuestions.has(question.id)}
                            // The export's opening is not the reader's, so the folds come back after it.
                            onToggle={(event) => {
                              if (!pdfMode) setQuestionsOpen([question.id], event.currentTarget.open);
                            }}
                          >
                            <summary>
                              {heading}
                              <span className={styles.foldLine}>{foldedLine(question)}</span>
                            </summary>
                            <AnswerChart question={question} showAll={showAll} pdfMode={pdfMode} />
                          </details>
                        </article>
                      );
                    })}
                {!pdfMode && shown.length > 1 && (
                  <button
                    type="button"
                    className={styles.more}
                    onClick={() =>
                      setQuestionsOpen(
                        shown.map((question) => question.id),
                        !allOpen,
                      )
                    }
                  >
                    {allOpen ? tr('Fold all') : tr('Open all')}
                  </button>
                )}
                {!pdfMode && (remaining > 0 || hiddenAnswers) && (
                  <button
                    type="button"
                    className={styles.more}
                    aria-expanded={showAll}
                    aria-controls={bodyId}
                    title={
                      showAll
                        ? tr('Return to the question preview')
                        : remaining > 0
                          ? hiddenAnswers
                            ? trPlural(
                                remaining,
                                'Show {count} more question and all written responses',
                                'Show {count} more questions and all written responses',
                                { count: remaining },
                              )
                            : trPlural(remaining, 'Show {count} more question', 'Show {count} more questions', {
                                count: remaining,
                              })
                          : tr('Show all written responses')
                    }
                    onClick={() => setExpanded((prev) => ({ ...prev, [type]: !prev[type] }))}
                  >
                    {showAll
                      ? tr('View less')
                      : remaining > 0
                        ? tr('View more ({count})', { count: remaining })
                        : tr('View more')}
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
