import React from 'react';

import { SbtListStandardCard } from '../../SBTs/SbtListDisplayCards';
import sbtStyles from '../../SBTs/SBTsList.module.scss';
import styles from '../OnePageSession.module.scss';
import type { AgentBucketCard } from '../../../utilities/session/agentSessionData';
import { tr } from '../../../utilities/i18n/translate';

type AgentBucketCardsProps = {
  cards: AgentBucketCard[] | null;
  onReconnect?: () => void;
};

const noopClick: React.MouseEventHandler<HTMLAnchorElement> = (event) => {
  event.preventDefault();
};

const AgentBucketCards = ({ cards, onReconnect }: AgentBucketCardsProps): React.ReactElement => {
  if (cards === null) {
    return (
      <section className={styles.agentListPanel} data-testid="ce-agent-http-buckets">
        <div className={styles.agentListEmpty}>{tr('Reconnect to refresh groups.')}</div>
        <button
          type="button"
          className={styles.agentSecondaryButton}
          data-testid="ce-agent-http-buckets-reconnect"
          onClick={onReconnect}
        >
          {tr('Reconnect')}
        </button>
      </section>
    );
  }

  if (!cards.length) {
    return (
      <section className={styles.agentListPanel} data-testid="ce-agent-http-buckets">
        <div className={styles.agentListEmpty}>{tr('No group buckets are available for this participant.')}</div>
      </section>
    );
  }

  return (
    <section className={styles.agentListPanel} data-testid="ce-agent-http-buckets">
      <div className={styles.agentBucketGrid}>
        {cards.map((card) => {
          const selected = card.options.filter((option) => option.selected);
          const model = {
            key: card.categoryId,
            sbtAddress: card.categoryId,
            sbtAddressLower: card.categoryId.toLowerCase(),
            sessionSlug: 'agent',
            name: card.categoryLabel,
            description: selected.length
              ? selected.map((option) => option.label).join(', ')
              : tr('No bucket selected.'),
            imageSrc: '',
            locked: false,
          };
          return (
            <SbtListStandardCard
              key={card.categoryId}
              href="#agent-bucket"
              model={model}
              onClick={noopClick}
              sbtLabel={tr('Group')}
              shellClassName={sbtStyles.standardCardShell}
              styles={sbtStyles}
              detailsPanel={
                <label className={styles.agentBucketSelect}>
                  <span>{card.categoryLabel}</span>
                  <select
                    data-testid="ce-agent-http-bucket-select"
                    value={selected[0]?.optionId || ''}
                    onChange={() => undefined}
                  >
                    <option value="">{tr('No selection')}</option>
                    {card.options.map((option) => (
                      <option key={option.optionId} value={option.optionId}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              }
              isExpanded={true}
            />
          );
        })}
      </div>
    </section>
  );
};

export default AgentBucketCards;
