import type { KeyboardEvent } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faExclamationCircle } from '@fortawesome/free-solid-svg-icons';
import styles from './AdminConsole.module.scss';
import { tr } from '../../utilities/i18n/translate';

// The console's parts, in order. The part shown is kept in the address, so a link can open one; it opens on Overview.
export const CONSOLE_PARTS = ['overview', 'share', 'admins', 'settings', 'content', 'hosting'] as const;
export type ConsolePart = (typeof CONSOLE_PARTS)[number];
export const readConsolePart = (): ConsolePart => {
  const part = typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('part');
  return CONSOLE_PARTS.find((key) => key === part) || 'overview';
};

/** What a link asks the part to open: a row of Hosting, or one of Content's items. */
export const readConsoleOpen = (): string =>
  (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('open')) || '';

const partLabel = (part: ConsolePart): string =>
  ({
    overview: tr('Overview'),
    share: tr('Share'),
    admins: tr('Admins'),
    settings: tr('Settings'),
    content: tr('Content'),
    hosting: tr('Hosting'),
  })[part];

type Props = {
  part: ConsolePart;
  onShow: (part: ConsolePart) => void;
  /** A part with something to see to gets a mark; the text says what. */
  notices?: Partial<Record<ConsolePart, string>>;
};

const AdminConsoleTabs = ({ part, onShow, notices = {} }: Props) => {
  // Arrow keys, Home and End move along the tabs, as in any tab row.
  const moveAlongTabs = (event: KeyboardEvent, from: ConsolePart) => {
    const at = CONSOLE_PARTS.indexOf(from);
    const steps: Record<string, number> = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 };
    if (!(event.key in steps)) return;
    event.preventDefault();
    const next = CONSOLE_PARTS[(steps[event.key] + CONSOLE_PARTS.length) % CONSOLE_PARTS.length];
    onShow(next);
    document.getElementById(`ce-admin-part-${next}`)?.focus();
  };
  return (
    <div className={styles.tabs} role="tablist" aria-label={tr('Admin')}>
      {CONSOLE_PARTS.map((key) => (
        <button
          key={key}
          type="button"
          role="tab"
          id={`ce-admin-part-${key}`}
          aria-selected={part === key}
          aria-controls="ce-admin-part"
          tabIndex={part === key ? 0 : -1}
          className={styles.tab}
          data-testid={`ce-admin-part-${key}`}
          onClick={() => onShow(key)}
          onKeyDown={(event) => moveAlongTabs(event, key)}
        >
          {partLabel(key)}
          {notices[key] ? (
            <FontAwesomeIcon
              icon={faExclamationCircle}
              className={styles.notice}
              title={notices[key]}
              aria-label={notices[key]}
              data-testid={`ce-admin-part-${key}-notice`}
            />
          ) : null}
        </button>
      ))}
    </div>
  );
};

export default AdminConsoleTabs;
