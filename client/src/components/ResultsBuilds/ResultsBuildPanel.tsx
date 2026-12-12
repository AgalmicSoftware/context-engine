import React, { useId } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faQuestionCircle } from '@fortawesome/free-solid-svg-icons';

import CETooltip from '../Shared/CETooltip';
import { type ResultsBuildKind, type ResultsBuildSummary } from '../../domains/resultsBuilds/resultsBuildWorkerClient';
import styles from './ResultsBuildPanel.module.scss';
import { displayLocale, tr, trPlural } from '../../utilities/i18n/translate';

type Props = {
  build: ResultsBuildSummary;
  builds: ResultsBuildSummary[];
  children: React.ReactNode;
  className?: string;
  /** What the "?" says the view is. */
  help: React.ReactNode;
  kind: ResultsBuildKind;
  /** The view's name, for those who cannot see its tab. */
  label: string;
  onSelectBuild: (id: string) => void;
};

const ABOUT_LABELS: Record<ResultsBuildKind, string> = {
  'debate-atlas': tr('About this atlas'),
  'risk-matrix': tr('About this risk matrix'),
};

const formatBuiltAt = (value: string): string => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(displayLocale(), { dateStyle: 'medium', timeStyle: 'short' });
};

// "gpt-6.1 · 1,512 responses · 47 participants"
const describeBuild = (build: ResultsBuildSummary): string => {
  const counts = build.counts || {};
  return [
    build.model || '',
    Number.isFinite(counts.responses)
      ? trPlural(Number(counts.responses), '{count} response', '{count} responses', {
          count: Number(counts.responses).toLocaleString(displayLocale()),
        })
      : '',
    Number.isFinite(counts.participants)
      ? trPlural(Number(counts.participants), '{count} participant', '{count} participants', {
          count: Number(counts.participants).toLocaleString(displayLocale()),
        })
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
};

// A built Results view under one small header: the version picked, with its
// model and counts beside it, and what the view is behind a "?". The tab names the view.
export default function ResultsBuildPanel({
  build,
  builds,
  children,
  className = '',
  help,
  kind,
  label,
  onSelectBuild,
}: Props) {
  const helpId = `${kind}-help-${useId().replace(/:/g, '')}`;
  const counts = build.counts;
  const sampled = Number(counts?.aiResponses) < Number(counts?.responses);

  return (
    <section className={`${styles.panel} ${className}`} aria-label={label} data-testid={`ce-session-${kind}`}>
      <header className={styles.header}>
        {/* Shown with one build too, so the time sits in the same place in every built view. */}
        <label className={styles.picker}>
          <span>{tr('Version')}</span>
          <select value={build.id} onChange={(event) => onSelectBuild(event.target.value)}>
            {builds.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {formatBuiltAt(entry.builtAt) || entry.id}
              </option>
            ))}
          </select>
        </label>
        <p className={styles.meta}>
          <span>{describeBuild(build)}</span>
          <button
            type="button"
            id={helpId}
            className={styles.help}
            data-ce-control-appearance="frameless"
            aria-label={ABOUT_LABELS[kind]}
          >
            <FontAwesomeIcon icon={faQuestionCircle} />
          </button>
        </p>
        <CETooltip target={helpId} placement="bottom" trigger="hover focus" autohide={false}>
          {help}
          {sampled ? ' ' : ''}
          {sampled
            ? tr('The AI read {sampledCount} of the {count} responses.', {
                sampledCount: String(build.counts?.aiResponses),
                count: String(build.counts?.responses),
              })
            : ''}
          {counts?.aiParticipants && counts.participants
            ? ` ${trPlural(counts.participants, '{count} of {total} participant', '{count} of {total} participants', {
                count: counts.aiParticipants,
                total: counts.participants,
              })}`
            : ''}
          {counts?.questionsWithEvidence && counts.questions
            ? ` · ${tr('{included}/{total} questions included', {
                included: counts.questionsWithEvidence,
                total: counts.questions,
              })}`
            : ''}
        </CETooltip>
      </header>
      {children}
    </section>
  );
}
