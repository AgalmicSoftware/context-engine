import React, { useId, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp } from '@fortawesome/free-solid-svg-icons';

import type { DebateComment } from './debateMapTypes';
import styles from './DebateMap.module.scss';
import { tr, trPlural } from '../../utilities/i18n/translate';

// A tweet's length, so the lead can be taken in at a glance.
export const SUMMARY_LEAD_CHARS = 280;

// A sentence ends at its punctuation and any closing quote or bracket, before a
// space or the end of the text.
const SENTENCE_END = /[.!?]+["'”’)\]]*(?=\s|$)/g;
// A full stop after a lone letter abbreviates, as in "e.g." or "U.S."; it ends no sentence.
const ABBREVIATED = /(?:^|[\s.])[A-Za-z]$/;
// A lead shorter than this says too little; the first words up to the limit say more.
const SHORTEST_LEAD = 80;

// The start of the summary: the most whole sentences that fit, or else its first
// words. Always a prefix, so the lead never starts mid-sentence.
export const shortenSummary = (text: string): string => {
  const clean = text.trim();
  if (clean.length <= SUMMARY_LEAD_CHARS) return clean;
  let end = 0;
  for (const match of clean.matchAll(SENTENCE_END)) {
    const stop = (match.index ?? 0) + match[0].length;
    if (stop > SUMMARY_LEAD_CHARS) break;
    if (match[0].startsWith('.') && ABBREVIATED.test(clean.slice(0, match.index))) continue;
    end = stop;
  }
  if (end >= SHORTEST_LEAD) return clean.slice(0, end);
  const cut = clean.slice(0, SUMMARY_LEAD_CHARS - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length)}…`;
};

type Props = {
  entries: DebateComment[];
  // Drawn straight under the summary, ahead of the list. Left out when there is no summary to sit under.
  afterSummary?: React.ReactNode;
  // A lone question needs its own name so it remains distinct from the topic summary beside it.
  label?: string;
};

// The AI's summary of a node: a short lead (the whole summary on request), then every position with how many
// participants hold it, most widely held first. The positions show straight away: they are what a reader opens the node for. A question's
// node lists its categories of answer the same way.
export default function DebateMapGeneratedSummary({
  entries,
  afterSummary,
  label = tr('AI-generated summary'),
}: Props) {
  const [open, setOpen] = useState(false);
  const detailsId = `generated-summary-${useId().replace(/:/g, '')}`;
  const summary = String(entries.find((entry) => !entry.label)?.comment || '').trim();
  // Most widely held first; ties keep the order they came in.
  const positions = entries
    .filter((entry) => String(entry.label || '').trim())
    .sort((a, b) => (Number(b.participantCount) || 0) - (Number(a.participantCount) || 0));
  // A question's entries are the kinds of answer it drew, not positions on a map.
  const listName = positions.some((entry) => entry.kind === 'category') ? tr('Categories') : tr('Positions');
  const lead = shortenSummary(summary);
  const hasMore = lead !== summary;

  return (
    <>
      {summary && (
        <section className={styles.generatedSummarySection} aria-label={label}>
          <div className={styles.generatedSummaryEyebrow}>{label}</div>
          <p id={detailsId} className={styles.generatedSummaryLead}>
            {open ? summary : lead}
          </p>
          {hasMore && (
            <button
              type="button"
              className={styles.generatedSummaryToggle}
              data-ce-control-appearance="frameless"
              aria-expanded={open}
              aria-controls={detailsId}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? tr('See less') : tr('See more')}{' '}
              <FontAwesomeIcon icon={open ? faCaretUp : faCaretDown} aria-hidden="true" />
            </button>
          )}
        </section>
      )}
      {summary ? afterSummary : null}
      {positions.length > 0 && (
        <section className={styles.generatedSummarySection} aria-label={listName}>
          <div className={styles.generatedSummaryHeading}>
            {listName} <span className={styles.generatedSummaryCount}>{positions.length}</span>
          </div>
          <ul className={styles.generatedSummaryPositions}>
            {positions.map((position, index) => {
              const count = Number(position.participantCount) || 0;
              const total = Number(position.participantTotal) || 0;
              const share = total > 0 ? Math.min(100, Math.round((count / total) * 100)) : 0;
              return (
                <li key={String(position.id || index)} className={styles.generatedSummaryPosition}>
                  <div className={styles.generatedSummaryPositionHeader}>
                    <strong>{String(position.label)}</strong>
                    <span className={styles.generatedSummaryCount}>
                      {total > 0
                        ? trPlural(total, '{count} of {total} participant', '{count} of {total} participants', {
                            count,
                            total,
                          })
                        : trPlural(count, '{count} participant', '{count} participants', { count })}
                    </span>
                  </div>
                  {total > 0 && (
                    <div className={styles.generatedSummaryShare} aria-hidden="true">
                      <span style={{ width: `${share}%` }} />
                    </div>
                  )}
                  {String(position.comment || '').trim() && <p>{String(position.comment)}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
