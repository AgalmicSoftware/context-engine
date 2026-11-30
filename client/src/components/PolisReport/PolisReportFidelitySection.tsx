import React, { createContext, useContext, useId, useMemo, useState } from 'react';
import { UncontrolledTooltip } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp, faQuestionCircle } from '@fortawesome/free-solid-svg-icons';

import type {
  FidelityCalibration,
  FidelityCalibrationBin,
  FidelityEstimate,
} from '../../../../shared/agentFidelity.mjs';
import { normalizeInterviewSettings } from '../../../../shared/interviewSettings.mjs';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { isInterviewFeatureEnabled } from '../../utilities/session/interviewFeature';
import PolisReportSectionToggleLabel from './PolisReportSectionToggleLabel';
import { useFidelityOverview } from './useFidelityOverview';
import styles from './PolisReportFidelitySection.module.scss';
import reportStyles from './PolisReport.module.scss';
import { tr, trPlural } from '../../utilities/i18n/translate';

const TITLE = tr('How well AIs predicted people');
const PLATFORM_LABELS: Record<string, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  other: tr('Other'),
  unknown: tr('Not stated'),
};
// Platforms are self-reported, so only the table's own entries can name one.
const platformLabel = (platform: string): string =>
  Object.prototype.hasOwnProperty.call(PLATFORM_LABELS, platform) ? PLATFORM_LABELS[platform] : platform;
const SERIES = [
  { condition: 'shown', label: tr('Drafts shown') },
  { condition: 'blind', label: tr('Drafts hidden') },
] as const;

const whole = (value: number): number => Math.round(value * 100);
const percent = (value: number | null | undefined): string =>
  typeof value === 'number' && Number.isFinite(value) ? `${whole(value)}%` : '–';
const percentRange = (interval: [number, number] | null | undefined, unit = '%'): string =>
  interval ? `${whole(interval[0])}–${whole(interval[1])}${unit}` : '–';
const answers = (count: number): string => trPlural(count, '{count} answer', '{count} answers', { count });
const people = (count: number): string => trPlural(count, '{count} person', '{count} people', { count });

// A PDF can't show tooltips, so the report's PDF mode prints each explanation instead.
const PdfMode = createContext(false);

type HelpProps = { id: string; label: string; children: string };

// A "?" with the explanation in a tooltip; screen readers get it from the hidden copy.
function Help({ id, label, children }: HelpProps) {
  const printing = useContext(PdfMode);
  if (printing) return <span className={styles.printedHelp}>{children}</span>;
  return (
    <>
      <button
        type="button"
        id={`${id}-help`}
        className={styles.help}
        data-ce-control-appearance="frameless"
        aria-label={label}
        aria-describedby={`${id}-about`}
      >
        <FontAwesomeIcon icon={faQuestionCircle} />
      </button>
      <span id={`${id}-about`} hidden>
        {children}
      </span>
      <UncontrolledTooltip target={`${id}-help`} placement="top" trigger="hover focus" autohide={false}>
        {children}
      </UncontrolledTooltip>
    </>
  );
}

type TileProps = {
  id: string;
  label: string;
  help: string;
  estimate: FidelityEstimate;
  detail: string;
  minimum: number;
};

function Tile({ id, label, help, estimate, detail, minimum }: TileProps) {
  return (
    <div className={styles.tile} role="group" aria-labelledby={`${id}-label`}>
      <div className={styles.tileLabel}>
        <span id={`${id}-label`}>{label}</span>
        <Help id={id} label={tr('About {name}', { name: label })}>
          {help}
        </Help>
      </div>
      {estimate.suppressed ? (
        <p className={styles.withheld}>
          {estimate.participants < minimum ? tr('Fewer than {count} people', { count: minimum }) : tr('Withheld')}
        </p>
      ) : (
        <>
          <p className={styles.value}>{percent(estimate.value)}</p>
          <p className={styles.detail}>{tr('95% interval {range}', { range: percentRange(estimate.interval) })}</p>
        </>
      )}
      <p className={styles.detail}>{detail}</p>
    </div>
  );
}

type PlottedBin = Extract<FidelityCalibrationBin, { meanConfidence: number }>;
type ChartSeries = { condition: string; label: string; bins: PlottedBin[] };

// Plot area inside a 260 by 240 view box, with room for the axis labels.
const LEFT = 48;
const TOP = 12;
const SIDE = 196;
const x = (value: number) => LEFT + value * SIDE;
const y = (value: number) => TOP + (1 - value) * SIDE;

function CalibrationChart({ series }: { series: ChartSeries[] }) {
  const most = Math.max(...series.flatMap(({ bins }) => bins.map((bin) => bin.predictions)));
  return (
    <svg className={styles.chart} viewBox="0 0 260 240" role="img" aria-labelledby="ce-results-fidelity-chart-title">
      <title id="ce-results-fidelity-chart-title">
        {tr('Stated confidence against the share of answers people kept; the diagonal is where they are equal.')}
      </title>
      <rect className={styles.chartFrame} x={LEFT} y={TOP} width={SIDE} height={SIDE} />
      <line className={styles.chartDiagonal} x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} />
      {[0, 0.5, 1].map((tick) => (
        <React.Fragment key={tick}>
          <text className={styles.chartTick} x={x(tick)} y={TOP + SIDE + 14} textAnchor="middle">
            {percent(tick)}
          </text>
          <text className={styles.chartTick} x={LEFT - 6} y={y(tick) + 4} textAnchor="end">
            {percent(tick)}
          </text>
        </React.Fragment>
      ))}
      <text className={styles.chartAxis} x={LEFT + SIDE / 2} y={238} textAnchor="middle">
        {tr('Stated confidence')}
      </text>
      <text className={styles.chartAxis} x={-(TOP + SIDE / 2)} y={12} transform="rotate(-90)" textAnchor="middle">
        {tr('Kept unchanged')}
      </text>
      {series.map(({ condition, bins }) => (
        <g key={condition} className={styles[`series-${condition}`]}>
          <polyline
            className={styles.chartLine}
            points={bins.map((bin) => `${x(bin.meanConfidence)},${y(bin.keepRate)}`).join(' ')}
          />
          {bins.map((bin) => (
            <circle
              key={bin.from}
              className={styles.chartPoint}
              cx={x(bin.meanConfidence)}
              cy={y(bin.keepRate)}
              r={3 + 4 * Math.sqrt(bin.predictions / most)}
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

type CalibrationProps = { calibration: Partial<Record<string, FidelityCalibration>>; minimum: number };

function Calibration({ calibration, minimum }: CalibrationProps) {
  const present = SERIES.flatMap(({ condition, label }) => {
    const result = calibration[condition];
    return result ? [{ condition, label, result }] : [];
  });
  if (!present.length) return <p className={styles.detail}>{tr('No draft stated a confidence to check yet.')}</p>;
  const tabled = present.flatMap(({ condition, label, result }) =>
    result.suppressed ? [] : [{ condition, label, bins: result.bins }],
  );
  // Confidence bands from fewer people than the minimum stay off the chart.
  const charted = tabled.flatMap(({ condition, label, bins }) => {
    const plotted = bins.filter((bin): bin is PlottedBin => !bin.suppressed);
    return plotted.length ? [{ condition, label, bins: plotted }] : [];
  });
  return (
    <>
      {charted.length ? <CalibrationChart series={charted} /> : null}
      <ul className={styles.calibrationList}>
        {present.map(({ condition, label, result }) => (
          <li key={condition}>
            {charted.length > 1 ? (
              <span className={`${styles.legendMark} ${styles[`series-${condition}`]}`} aria-hidden="true" />
            ) : null}
            <strong>{label}:</strong>{' '}
            {result.suppressed
              ? tr('withheld, fewer than {count} people', { count: minimum })
              : tr('off by {points} points on average (95% interval {range}), {answers} from {people}', {
                  points: whole(result.expectedCalibrationError),
                  range: percentRange(result.errorInterval, ''),
                  answers: answers(result.predictions),
                  people: people(result.participants),
                })}
          </li>
        ))}
      </ul>
      {tabled.length ? (
        <details className={styles.numbers}>
          <summary>{tr('Numbers')}</summary>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{tr('Drafts')}</th>
                <th scope="col">{tr('Stated confidence')}</th>
                <th scope="col">{tr('Kept unchanged')}</th>
                <th scope="col">{tr('Answers')}</th>
              </tr>
            </thead>
            <tbody>
              {tabled.flatMap(({ condition, label, bins }) =>
                bins.map((bin) => (
                  <tr key={`${condition}-${bin.from}`}>
                    <td>{label}</td>
                    {bin.suppressed ? (
                      <td colSpan={2}>
                        {tr('{range}: fewer than {count} people', {
                          range: percentRange([bin.from, bin.to]),
                          count: minimum,
                        })}
                      </td>
                    ) : (
                      <>
                        <td>{percent(bin.meanConfidence)}</td>
                        <td>{percent(bin.keepRate)}</td>
                      </>
                    )}
                    <td>{bin.predictions}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </details>
      ) : null}
    </>
  );
}

export type PolisReportFidelitySectionProps = {
  sessionConfig?: unknown;
  questions?: Record<string, unknown>;
  // Rows by question, as the report holds them after its filters.
  questionResponses?: unknown;
  pdfMode?: boolean;
};

/**
 * How well people's AI-prefill drafts predicted their answers, for sessions
 * that turn it on (interviewMode.showFidelityResults). It scores the responses
 * the report shows, after its filters, and stays empty until enough people take part.
 */
export default function PolisReportFidelitySection({
  sessionConfig,
  questions,
  questionResponses,
  pdfMode = false,
}: PolisReportFidelitySectionProps) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  const config = sessionConfig && typeof sessionConfig === 'object' ? (sessionConfig as Record<string, unknown>) : {};
  // Its own switch: showFidelityScore only shows each person their own score.
  const { showFidelityResults: enabled, fidelityMinimumPeople: minParticipants } = normalizeInterviewSettings(
    config.interviewMode,
  );
  const input = useMemo(
    () => (enabled && questionResponses ? { questions: questions || {}, questionResponses, minParticipants } : null),
    [enabled, questions, questionResponses, minParticipants],
  );
  const overview = useFidelityOverview(input);
  if (!overview) return null;

  const minimum = overview.options.minParticipants;
  // The Worker sends what people's AIs predicted only to the session's admins (and each person their own), so a
  // reader shown none gets no section rather than a promise it will appear.
  if (!overview.coverage.participants) return null;
  if (overview.coverage.participants < minimum) {
    // With voice interviews off, no more AI-prefill drafts can arrive.
    if (!isInterviewFeatureEnabled(config)) return null;
    return (
      <p className={styles.pending} data-testid={E2E_TESTIDS.SESSION_RESULTS_FIDELITY}>
        {tr('{title} appears once these results include AI-prefill drafts from at least {people}.', {
          title: TITLE,
          people: people(minimum),
        })}
      </p>
    );
  }
  const { coverage, mirrorScore, correctionRate, calibration } = overview;
  const hidden = mirrorScore.byCondition.blind;
  const expanded = open || pdfMode;
  // A minimum of 1, which Interview settings call off, withholds nothing.
  const platformHelp = tr('Which AI drafted the answers, as each prefill reported it.');
  const hiddenHelp = tr(
    "The Mirror Score for drafts kept hidden until the person answered, so seeing the draft couldn't sway them.",
  );
  return (
    <section
      className={reportStyles.sectionCollapse}
      aria-label={TITLE}
      data-testid={E2E_TESTIDS.SESSION_RESULTS_FIDELITY}
    >
      <h2 className={`${reportStyles.sectionHeader} ${reportStyles.sectionTitle}`}>
        <button
          type="button"
          className={reportStyles.allQuestionsToggle}
          aria-label={TITLE}
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <FontAwesomeIcon icon={expanded ? faCaretUp : faCaretDown} />
          {TITLE}
          <span className={`${reportStyles.pdfIgnore} ${reportStyles.allQuestionsToggleLabel}`}>
            <PolisReportSectionToggleLabel open={open} />
          </span>
        </button>
      </h2>
      <PdfMode.Provider value={pdfMode}>
        <div id={bodyId} className={`${reportStyles.statsSection} ${styles.body}`} hidden={!expanded}>
          <p className={styles.detail}>
            {tr('{answers} from {people}, compared with what they submitted.', {
              answers: trPlural(coverage.predictions, '{count} AI-drafted answer', '{count} AI-drafted answers', {
                count: coverage.predictions,
              }),
              people: people(coverage.participants),
            })}
          </p>
          <div className={styles.tiles}>
            <Tile
              id="ce-results-fidelity-mirror"
              label={tr('Mirror Score')}
              help={tr(
                "How closely the AI's drafts matched people's answers, from 0 to 100%. Near misses get partial credit, and each person counts once.",
              )}
              estimate={mirrorScore.overall}
              detail={tr('All drafts')}
              minimum={minimum}
            />
            {hidden ? (
              <Tile
                id="ce-results-fidelity-hidden"
                label={tr('Hidden drafts')}
                help={
                  minimum > 1
                    ? `${hiddenHelp} ${tr('Withheld when showing it beside the platforms would let someone work out the score of fewer than {count} people.', { count: minimum })}`
                    : hiddenHelp
                }
                estimate={hidden}
                detail={trPlural(coverage.byCondition.blind, '{count} draft', '{count} drafts', {
                  count: coverage.byCondition.blind,
                })}
                minimum={minimum}
              />
            ) : null}
            {correctionRate.participants ? (
              <Tile
                id="ce-results-fidelity-changed"
                label={tr('Changed')}
                help={tr(
                  'How many of the choice drafts each person saw they changed before submitting, averaged over people.',
                )}
                estimate={correctionRate}
                detail={tr('Choice drafts shown')}
                minimum={minimum}
              />
            ) : null}
          </div>
          <section className={styles.section} aria-labelledby="ce-results-fidelity-confidence">
            <div className={styles.sectionHeading}>
              <h3 id="ce-results-fidelity-confidence">{tr('Confidence')}</h3>
              <Help id="ce-results-fidelity-calibration" label={tr('About confidence')}>
                {tr(
                  'When the AI says it is 80% sure, people should keep about 80% of those answers. Points below the diagonal mean it was overconfident; above it, underconfident.',
                )}
              </Help>
            </div>
            <Calibration calibration={calibration} minimum={minimum} />
          </section>
          <section className={styles.section} aria-labelledby="ce-results-fidelity-platforms">
            <div className={styles.sectionHeading}>
              <h3 id="ce-results-fidelity-platforms">{tr('By platform')}</h3>
              <Help id="ce-results-fidelity-platform" label={tr('About platforms')}>
                {minimum > 1
                  ? `${platformHelp} ${tr('A platform is withheld when fewer than {count} people used it, or when showing it beside the other platforms and the hidden-draft score would let someone work out the score of fewer than {count} others.', { count: minimum })}`
                  : platformHelp}
              </Help>
            </div>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{tr('Platform')}</th>
                  <th scope="col">{tr('Mirror Score')}</th>
                  <th scope="col">{tr('95% interval')}</th>
                  <th scope="col">{tr('People')}</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(mirrorScore.byPlatform ?? {}).map(([platform, estimate]) => (
                  <tr key={platform}>
                    <th scope="row">{platformLabel(platform)}</th>
                    {estimate.suppressed ? (
                      <td colSpan={2}>
                        {estimate.participants < minimum
                          ? tr('Fewer than {count} people', { count: minimum })
                          : tr('Withheld')}
                      </td>
                    ) : (
                      <>
                        <td>{percent(estimate.value)}</td>
                        <td>{percentRange(estimate.interval)}</td>
                      </>
                    )}
                    <td>{estimate.participants}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      </PdfMode.Provider>
    </section>
  );
}
