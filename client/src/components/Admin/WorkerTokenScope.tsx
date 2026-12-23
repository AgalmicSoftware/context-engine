import { useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faCopy } from '@fortawesome/free-solid-svg-icons';
import { tr } from '../../utilities/i18n/translate';
import { copyText, selectText } from '../../utilities/ui/copyText';
import styles from './AdminPage.module.scss';

// Cloudflare accepts a token name in the link. The person creating it selects the Worker and expiry.
export default function WorkerTokenScope({ worker, update = false }: { worker: string; update?: boolean }) {
  const name = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState('');
  const copy = async () => {
    if (await copyText(worker)) setCopied(worker);
    else {
      setCopied('');
      selectText(name.current);
    }
  };
  const label = copied === worker ? tr('Copied') : tr('Copy Worker name');
  return (
    <p className={styles.tokenScope}>
      {tr('Start from scratch → Specified Workers')}
      <span>
        <strong ref={name}>{worker}</strong>
        <button type="button" title={label} aria-label={label} onClick={copy} onBlur={() => setCopied('')}>
          <FontAwesomeIcon icon={copied === worker ? faCheck : faCopy} />
        </button>
      </span>
      {update ? tr('Editor → 7 days → Review token') : tr('Set the token to expire in 7 days.')}
    </p>
  );
}
