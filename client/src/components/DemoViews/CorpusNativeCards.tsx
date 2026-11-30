import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowRight, faBookOpen, faChartLine, faProjectDiagram } from '@fortawesome/free-solid-svg-icons';

import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import baseStyles from './CorpusViewer.module.scss';
import nativeStyles from './CorpusNativeCards.module.scss';
import { DebateMapSection, ExternalSourceLink, type CorpusEntry } from './TweetCard';
import { displayLocale, tr } from '../../utilities/i18n/translate';

const styles = { ...baseStyles, ...nativeStyles };

type NativeCorpusEntry = CorpusEntry & {
  id?: string;
  title?: string;
  author?: string;
  authors?: string[];
  summary?: string;
  url?: string;
  source_label?: string;
  date?: string | number;
  year?: string | number;
  category?: string;
  tags?: string[];
  themes?: string[];
  novel_arguments_and_concepts?: string;
  novel_arguments_and_perspectives?: string;
  central_tension?: string;
  featured_source_title?: string;
  featured_source_author?: string;
  featured_source_corpus?: string;
  corpora_synthesized?: string[];
  confirmed_agreement_count?: number;
  chart_data?: {
    type?: string;
    labels?: string[];
    values?: number[];
    unit?: string;
  };
  debate_map_issues?: unknown[];
  [key: string]: unknown;
};

type NativeCorpusCardProps = {
  entry?: NativeCorpusEntry | null;
  onTagClick?: (tag: string) => void;
  onAtlasIssueOpen?: (issueId: string) => void;
};

const normalizeText = (value: unknown = '') =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim();

const truncate = (value: unknown = '', maxLength = 360) => {
  const normalized = normalizeText(value);
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1).trimEnd()}…` : normalized;
};

const formatYear = (entry: NativeCorpusEntry = {}) => {
  if (entry.year) return String(entry.year);
  if (!entry.date) return '';
  const date = new Date(entry.date);
  return Number.isNaN(date.getTime()) ? '' : String(date.getFullYear());
};

const uniqueLabels = (...labelGroups: Array<unknown[] | undefined>) =>
  Array.from(
    new Set(
      labelGroups
        .flatMap((labels) => (Array.isArray(labels) ? labels : []))
        .map((label) => normalizeText(label))
        .filter(Boolean),
    ),
  );

const TagPills = ({
  labels,
  onTagClick,
  variantClassName = '',
}: {
  labels: string[];
  onTagClick?: (tag: string) => void;
  variantClassName?: string;
}) =>
  labels.length > 0 ? (
    <div className={styles.pillRow}>
      {labels.slice(0, 6).map((label) => (
        <button
          key={label}
          type="button"
          className={`${styles.pill} ${styles.pillButton} ${variantClassName}`.trim()}
          onClick={() => onTagClick?.(label)}
        >
          {label}
        </button>
      ))}
    </div>
  ) : null;

const CardFooter = ({
  entry,
  label,
  onAtlasIssueOpen,
  actionClassName = '',
}: {
  entry: NativeCorpusEntry;
  label: string;
  onAtlasIssueOpen?: (issueId: string) => void;
  actionClassName?: string;
}) => (
  <div className={styles.cardFooter}>
    <DebateMapSection entry={entry} onAtlasIssueOpen={onAtlasIssueOpen} className={actionClassName} />
    {entry.url ? (
      <div className={styles.cardFooterLinks}>
        <ExternalSourceLink entry={entry} fallbackLabel={label} className={actionClassName} />
      </div>
    ) : null}
  </div>
);

export const LessWrongCard = ({ entry = {}, onTagClick, onAtlasIssueOpen }: NativeCorpusCardProps) => {
  const resolvedEntry = entry || {};
  const novelArgument =
    resolvedEntry.novel_arguments_and_concepts || resolvedEntry.novel_arguments_and_perspectives || '';
  const readingMinutes = Math.max(3, Math.round(normalizeText(resolvedEntry.summary).split(' ').length / 45));

  return (
    <article className={`${styles.card} ${styles.lessWrongCard}`} data-testid={E2E_TESTIDS.CONTEXT_LESSWRONG_CARD}>
      <header className={styles.lessWrongHeader}>
        <div className={styles.nativeCardEyebrow}>
          <span>{tr('LessWrong essay')}</span>
          <span>{tr('{minutes} min read', { minutes: readingMinutes })}</span>
        </div>
        <h3 className={styles.lessWrongTitle}>{resolvedEntry.title || resolvedEntry.id || tr('Untitled essay')}</h3>
        <div className={styles.lessWrongByline}>
          {[resolvedEntry.author, formatYear(resolvedEntry)].filter(Boolean).join(' • ')}
        </div>
      </header>

      <div className={styles.lessWrongArgumentPath} aria-label={tr('Argument path')}>
        <span>{tr('Claim')}</span>
        <FontAwesomeIcon icon={faArrowRight} aria-hidden="true" />
        <span>{tr('Reasoning')}</span>
        <FontAwesomeIcon icon={faArrowRight} aria-hidden="true" />
        <span>{tr('Implication')}</span>
      </div>

      {resolvedEntry.summary ? <p className={styles.lessWrongSummary}>{resolvedEntry.summary}</p> : null}
      {novelArgument ? (
        <aside className={styles.lessWrongInsight}>
          <div className={styles.lessWrongInsightLabel}>{tr('Novel argument')}</div>
          <div>{truncate(novelArgument)}</div>
        </aside>
      ) : null}

      <div className={styles.lessWrongInset}>
        <TagPills
          labels={uniqueLabels(resolvedEntry.tags)}
          onTagClick={onTagClick}
          variantClassName={styles.paperPill}
        />
      </div>
      <div className={styles.lessWrongFooter}>
        <CardFooter
          entry={resolvedEntry}
          label={tr('View source')}
          onAtlasIssueOpen={onAtlasIssueOpen}
          actionClassName={styles.paperAction}
        />
      </div>
    </article>
  );
};

export const SciFiCard = ({ entry = {}, onTagClick, onAtlasIssueOpen }: NativeCorpusCardProps) => {
  const resolvedEntry = entry || {};
  const themes = uniqueLabels(resolvedEntry.themes, resolvedEntry.tags);

  return (
    <article className={`${styles.card} ${styles.sciFiCard}`} data-testid={E2E_TESTIDS.CONTEXT_SCIFI_CARD}>
      <div className={styles.sciFiContent}>
        <h3 className={styles.sciFiTitle}>{resolvedEntry.title || resolvedEntry.id || tr('Untitled story')}</h3>
        <div className={styles.sciFiByline}>
          <span>{resolvedEntry.author || tr('Unknown author')}</span>
          <span className={styles.sciFiEdition}>
            <FontAwesomeIcon icon={faBookOpen} aria-hidden="true" />
            <span>{formatYear(resolvedEntry) || tr('FUTURE')}</span>
          </span>
          <ExternalSourceLink
            entry={resolvedEntry}
            fallbackLabel={tr('Explore story')}
            className={styles.sciFiAction}
          />
        </div>
        {resolvedEntry.summary ? <p className={styles.sciFiSummary}>{resolvedEntry.summary}</p> : null}

        {themes.length > 0 ? (
          <div className={styles.themeConstellation} aria-label={tr('Story themes')}>
            {themes.slice(0, 5).map((theme, index) => (
              <button key={theme} type="button" onClick={() => onTagClick?.(theme)}>
                <span aria-hidden="true" style={{ '--theme-index': index } as React.CSSProperties} />
                {theme}
              </button>
            ))}
          </div>
        ) : null}

        <DebateMapSection entry={resolvedEntry} onAtlasIssueOpen={onAtlasIssueOpen} />
      </div>
    </article>
  );
};

export const CrossCorpusCard = ({ entry = {}, onTagClick, onAtlasIssueOpen }: NativeCorpusCardProps) => {
  const resolvedEntry = entry || {};
  const corpora = uniqueLabels(resolvedEntry.corpora_synthesized);
  const featuredSource = [resolvedEntry.featured_source_corpus, resolvedEntry.featured_source_title]
    .map((value) => normalizeText(value))
    .filter(Boolean)
    .join(' • ');

  return (
    <article className={`${styles.card} ${styles.crossCorpusCard}`} data-testid={E2E_TESTIDS.CONTEXT_CROSS_CARD}>
      <h3 className={styles.crossCorpusTitle}>{resolvedEntry.title || resolvedEntry.id || tr('Untitled debate')}</h3>
      {resolvedEntry.summary ? <p className={styles.crossCorpusQuestion}>{resolvedEntry.summary}</p> : null}

      {resolvedEntry.central_tension ? (
        <aside className={styles.crossCorpusTension}>
          <div className={styles.entryInsightLabel}>{tr('Central tension')}</div>
          <div>{truncate(resolvedEntry.central_tension, 260)}</div>
        </aside>
      ) : null}

      <div className={styles.sourceNetwork} aria-label={tr('Sources synthesized')}>
        <div className={styles.sourceNetworkNodes}>
          {corpora.slice(0, 4).map((corpus) => (
            <span key={corpus}>{corpus}</span>
          ))}
        </div>
        <div className={styles.sourceNetworkAxis} aria-hidden="true">
          <FontAwesomeIcon icon={faProjectDiagram} />
        </div>
        <div className={styles.sourceNetworkLabel}>
          {corpora.length > 0
            ? tr('Synthesizes: {corpora}', { corpora: corpora.slice(0, 4).join(' • ') })
            : tr('Cross-source synthesis')}
        </div>
      </div>

      {featuredSource ? (
        <div className={styles.crossCorpusSource}>{tr('Featured source: {source}', { source: featuredSource })}</div>
      ) : null}
      {Number(resolvedEntry.confirmed_agreement_count || 0) > 0 ? (
        <div className={styles.crossCorpusAgreement}>
          {tr('Shared ground: {count} confirmed agreements', { count: resolvedEntry.confirmed_agreement_count || 0 })}
        </div>
      ) : null}

      <TagPills labels={uniqueLabels(resolvedEntry.tags)} onTagClick={onTagClick} />
      <CardFooter entry={resolvedEntry} label={tr('Open dataset')} onAtlasIssueOpen={onAtlasIssueOpen} />
    </article>
  );
};

export const MetricCard = ({ entry = {}, onTagClick, onAtlasIssueOpen }: NativeCorpusCardProps) => {
  const resolvedEntry = entry || {};
  const labels = Array.isArray(resolvedEntry.chart_data?.labels) ? resolvedEntry.chart_data?.labels : [];
  const values = Array.isArray(resolvedEntry.chart_data?.values) ? resolvedEntry.chart_data?.values : [];
  const maxValue = Math.max(...values.map((value) => Number(value) || 0), 1);
  const unit = normalizeText(resolvedEntry.chart_data?.unit) || tr('score');

  return (
    <article className={`${styles.card} ${styles.metricCard}`} data-testid={E2E_TESTIDS.CONTEXT_METRIC_CARD}>
      <div className={styles.metricCopy}>
        <div className={styles.nativeCardEyebrow}>
          <FontAwesomeIcon icon={faChartLine} aria-hidden="true" />
          <span>{resolvedEntry.category || tr('Evaluation metric')}</span>
        </div>
        <h3 className={styles.metricTitle}>{resolvedEntry.title || resolvedEntry.id || tr('Untitled metric')}</h3>
        <div className={styles.metricMeta}>
          {[
            Array.isArray(resolvedEntry.authors) ? resolvedEntry.authors.join(', ') : resolvedEntry.author,
            formatYear(resolvedEntry),
          ]
            .filter(Boolean)
            .join(' • ')}
        </div>
        {resolvedEntry.summary ? <p className={styles.metricSummary}>{resolvedEntry.summary}</p> : null}
        <TagPills
          labels={uniqueLabels(resolvedEntry.tags)}
          onTagClick={onTagClick}
          variantClassName={styles.metricPill}
        />
        <CardFooter
          entry={resolvedEntry}
          label={tr('Open full report')}
          onAtlasIssueOpen={onAtlasIssueOpen}
          actionClassName={styles.metricAction}
        />
      </div>

      {values.length > 0 ? (
        <figure
          className={styles.metricFigure}
          aria-label={
            resolvedEntry.title ? tr('{title} trend chart', { title: resolvedEntry.title }) : tr('Metric trend chart')
          }
        >
          <figcaption>{tr('Measured trend • {unit}', { unit })}</figcaption>
          <div className={styles.metricPlot}>
            {values.map((value, index) => {
              const numericValue = Number(value) || 0;
              const barHeight = Math.max(8, Math.round((numericValue / maxValue) * 100));
              return (
                <div className={styles.metricPlotColumn} key={`${labels[index] || index}-${numericValue}`}>
                  <span className={styles.metricValue}>{numericValue.toLocaleString(displayLocale())}</span>
                  <span
                    className={styles.metricBar}
                    style={{ '--metric-bar-height': `${barHeight}%` } as React.CSSProperties}
                  />
                  <span className={styles.metricLabel}>{labels[index] || index + 1}</span>
                </div>
              );
            })}
          </div>
        </figure>
      ) : null}
    </article>
  );
};
