/** @file SessionLogo.tsx: the session's logo beside its title. */
import React, { useState } from 'react';

import { tr } from '../../utilities/i18n/translate';
import styles from './OnePageSession.module.scss';

// An image link, a picture kept with the session, or a path on this site; older configs may hold other text.
const IMAGE_SOURCE_RE = /^(?:https?:\/\/|data:image\/|blob:|\/(?!\/))/i;

type Props = {
  /** The session's Logo (stored as its header image), already resolved for display. */
  src: unknown;
  /** The session's title, for the alt text. */
  name: string;
  className?: string;
};

// Nothing is drawn when the session has no logo, or when it fails to load.
const SessionLogo = ({ src, name, className = '' }: Props) => {
  const url = typeof src === 'string' ? src.trim() : '';
  const [failed, setFailed] = useState('');
  if (!IMAGE_SOURCE_RE.test(url) || failed === url) return null;
  return (
    <img
      className={`${styles.sessionLogo} ${className}`.trim()}
      src={url}
      alt={name ? tr('{name} logo', { name }) : tr('Session logo')}
      data-testid="ce-session-logo"
      onError={() => setFailed(url)}
    />
  );
};

export default SessionLogo;
