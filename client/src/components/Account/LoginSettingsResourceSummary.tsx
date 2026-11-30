import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp } from '@fortawesome/free-solid-svg-icons';

import styles from './Account.module.scss';
import { tr, trPlural } from '../../utilities/i18n/translate';

type SessionPillEntry = {
  detail?: string;
  isActive?: boolean;
  label?: string;
  slug?: string;
  slugLabel?: string;
};

type SponsoredResourceCard = {
  key: string;
  status: {
    detail: string;
    label: string;
    tone: string;
  };
  title: string;
};

export const LoginSettingsSessionPills = ({
  emptyText = tr('No sponsor sessions configured.'),
  sessions = [],
}: {
  emptyText?: string;
  sessions?: SessionPillEntry[];
}): React.ReactElement => {
  if (!sessions.length) {
    return <div className={styles.aiSettingsHintStrong}>{emptyText}</div>;
  }
  return (
    <div className={styles.sessionPills}>
      {sessions.map((sessionEntry) => (
        <span
          key={`${sessionEntry.slug}:${sessionEntry.label}`}
          className={`${styles.sessionPill} ${sessionEntry.isActive ? styles.sessionPillActive : ''} ${
            sessionEntry.detail ? styles.sessionPillWithDetail : ''
          }`}
        >
          {sessionEntry.label}{' '}
          <span className={`${styles.sessionPillMeta} ${sessionEntry.detail ? styles.supportedResourceDetail : ''}`}>
            {sessionEntry.detail || (sessionEntry.isActive ? tr('active') : sessionEntry.slugLabel)}
          </span>
        </span>
      ))}
    </div>
  );
};

export const LoginSettingsSupportedResourceCard = ({
  activeSession,
  card,
  extraSessions = [],
  extrasExpanded = false,
  onToggleSessions,
}: {
  activeSession: SessionPillEntry;
  card: SponsoredResourceCard;
  extraSessions?: SessionPillEntry[];
  extrasExpanded?: boolean;
  onToggleSessions?: (resourceKey: string) => void;
}): React.ReactElement => {
  const extraCount = extraSessions.length;

  return (
    <div className={styles.supportedResourceCard} data-testid={`ce-settings-resource-${card.key}`}>
      <div className={styles.supportedResourceHeader}>
        <div className={styles.supportedResourceName}>{card.title}</div>
        <span className={`${styles.aiSponsoredStatus} ${styles[`aiSponsoredStatus${card.status.tone}`]}`}>
          {card.status.label}
        </span>
      </div>
      <div className={styles.supportedResourceSessions}>
        <div className={styles.supportedResourceSessionsLabel}>{tr('Active session')}</div>
        {/* The session's name, then what its status means, as plain lines: a pill stretched round two lines of
            text drew as a wide oval. */}
        <div className={styles.supportedResourcePrimarySession} data-testid={`ce-settings-resource-${card.key}-active`}>
          <span className={styles.supportedResourceActiveName}>{activeSession.label}</span>
          {card.status.detail ? <span className={styles.supportedResourceDetail}>{card.status.detail}</span> : null}
        </div>
        {extraCount > 0 ? (
          <div className={styles.supportedResourceOtherSessions}>
            <div className={styles.supportedResourceSessionsLabel}>
              {tr('Other sessions with {resource}', { resource: card.title })}
            </div>
            <button
              type="button"
              className={styles.supportedResourceMoreButton}
              onClick={() => onToggleSessions?.(card.key)}
              aria-expanded={extrasExpanded}
              aria-label={
                extrasExpanded
                  ? tr('Hide other {resource} sponsor sessions', { resource: card.title })
                  : tr('Show other {resource} sponsor sessions', { resource: card.title })
              }
            >
              {extrasExpanded
                ? tr('Hide other sessions')
                : trPlural(extraCount, '{count} other session', '{count} other sessions', { count: extraCount })}
              <FontAwesomeIcon
                icon={extrasExpanded ? faCaretUp : faCaretDown}
                className={styles.supportedResourceMoreChevron}
              />
            </button>
          </div>
        ) : null}
        {extraCount > 0 && extrasExpanded ? (
          <div className={styles.supportedResourceExtraSessions}>
            <LoginSettingsSessionPills sessions={extraSessions} />
          </div>
        ) : null}
      </div>
    </div>
  );
};
