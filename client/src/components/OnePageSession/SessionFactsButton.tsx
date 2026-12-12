/** @file SessionFactsButton.tsx: the "i" by a session's title, or the cog for its admins, which opens its facts. */
import React, { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCog, faInfoCircle, faTimes } from '@fortawesome/free-solid-svg-icons';

import { isSessionAdmin } from '../../utilities/session/sessionCapabilityProjection';
import styles from './SessionFactsButton.module.scss';
import { tr } from '../../utilities/i18n/translate';

// The card comes with the settings page's code, which it shares, and only once someone opens it.
const SessionFactsCard = React.lazy(() =>
  import('../Sessions/settings/SessionSettingsPage').then((page) => ({ default: page.SessionFactsCard })),
);

type Props = {
  id: string;
  className?: string;
  sessionSlug: string;
  sessionConfig: unknown;
  /** Set once the sign-in is checked; until then everyone sees the "i". */
  account?: string;
  description?: React.ReactNode;
};

type Opened = '' | 'hover' | 'click';
// Long enough to move the pointer from the icon onto the card.
const LEAVE_DELAY_MS = 200;
const GAP_PX = 6;
const MARGIN_PX = 8;

// A non-modal card, drawn in a portal so the title row can't clip it, with no backdrop. A click, a tap, Enter or
// Space opens it and moves focus into it; a mouse hovering opens it without moving focus, and leaving both the icon
// and the card closes it unless a click opened it. Escape closes it and returns focus to the icon, and a click
// outside closes it.
const SessionFactsButton = ({ id, className, sessionSlug, sessionConfig, account = '', description }: Props) => {
  const admin = isSessionAdmin(sessionConfig, account);
  const name = admin ? tr('Admin') : tr('About this session');
  const [opened, setOpened] = useState<Opened>('');
  const [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const leaveTimer = useRef<number | undefined>(undefined);
  const cardId = `${id}-card`;

  const cancelLeave = () => window.clearTimeout(leaveTimer.current);
  const close = useCallback((refocus: boolean) => {
    window.clearTimeout(leaveTimer.current);
    setOpened('');
    if (refocus) button.current?.focus();
  }, []);
  const hover = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    cancelLeave();
    setOpened((now) => now || 'hover');
  };
  const leave = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    cancelLeave();
    leaveTimer.current = window.setTimeout(() => setOpened((now) => (now === 'hover' ? '' : now)), LEAVE_DELAY_MS);
  };

  // Under the icon, as wide as fits: the whole width of a phone, less a margin.
  const place = useCallback(() => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(360, window.innerWidth - 2 * MARGIN_PX);
    const left = Math.max(
      MARGIN_PX,
      Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - MARGIN_PX),
    );
    setPosition({ top: rect.bottom + GAP_PX + window.scrollY, left: left + window.scrollX, width });
  }, []);

  useLayoutEffect(() => {
    if (!opened) return;
    place();
  }, [opened, place]);

  useLayoutEffect(() => {
    if (opened === 'click' && position) card.current?.focus({ preventScroll: true });
  }, [opened, position]);

  useEffect(() => {
    if (!opened) return undefined;
    // Escape anywhere closes the card, but only takes focus back to the icon from the card or the icon itself:
    // a card opened by hovering must not pull someone out of the field they are typing in.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const focused = document.activeElement;
      close(!!focused && !!(button.current?.contains(focused) || card.current?.contains(focused)));
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (button.current?.contains(target) || card.current?.contains(target))) return;
      close(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', place);
    };
  }, [close, opened, place]);

  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  return (
    <>
      <button
        ref={button}
        type="button"
        id={id}
        className={[className, styles.button].filter(Boolean).join(' ')}
        data-ce-control-appearance="frameless"
        data-testid="ce-session-facts-button"
        data-role={admin ? 'admin' : 'participant'}
        aria-label={name}
        aria-expanded={!!opened}
        aria-haspopup="dialog"
        aria-controls={opened ? cardId : undefined}
        onClick={() => setOpened((now) => (now === 'click' ? '' : 'click'))}
        onPointerEnter={hover}
        onPointerLeave={leave}
      >
        <FontAwesomeIcon icon={admin ? faCog : faInfoCircle} aria-hidden="true" />
      </button>
      {opened
        ? createPortal(
            <div
              ref={card}
              id={cardId}
              role="dialog"
              aria-label={tr('About this session')}
              tabIndex={-1}
              className={styles.card}
              data-testid="ce-session-facts-card"
              style={position ? { ...position } : { visibility: 'hidden' }}
              onPointerEnter={hover}
              onPointerLeave={leave}
              onBlur={(event) => {
                const next = event.relatedTarget as Node | null;
                if (next && !event.currentTarget.contains(next) && next !== button.current) close(false);
              }}
            >
              <div className={styles.cardHeader}>
                <span className={styles.cardTitle}>{tr('About this session')}</span>
                <button
                  type="button"
                  className={styles.close}
                  data-ce-control-appearance="frameless"
                  aria-label={tr('Close')}
                  onClick={() => close(true)}
                >
                  <FontAwesomeIcon icon={faTimes} aria-hidden="true" />
                </button>
              </div>
              <Suspense fallback={<p className={styles.loading}>{tr('Loading…')}</p>}>
                <SessionFactsCard
                  sessionSlug={sessionSlug}
                  sessionConfig={sessionConfig}
                  account={account}
                  description={description}
                />
              </Suspense>
            </div>,
            document.body,
          )
        : null}
    </>
  );
};

export default SessionFactsButton;
