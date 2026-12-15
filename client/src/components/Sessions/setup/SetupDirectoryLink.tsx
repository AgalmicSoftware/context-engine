import React, { useEffect, useState } from 'react';
import { directoryAvailable, directoryMode, type DirectoryMode } from '../../../utilities/session/sessionDirectory';
import { tr } from '../../../utilities/i18n/translate';
import { sessionRegistryReadsPort } from '../../../domains/sessions/registry/sessionRegistryReadPorts';
import SetupSlugPreview from './SetupSlugPreview';
import { SetupCheck } from './SetupPrimitives';
import styles from './SessionSetup.module.scss';

export function useDirectoryCheck(slug: string, choice: unknown, active: boolean, availability?: string) {
  const enabled = active && directoryMode(choice) !== 'off' && !!slug;
  const [attempt, retry] = useState(0);
  const [checked, setChecked] = useState({ slug: '', status: '' });
  useEffect(() => {
    if (!enabled) {
      setChecked({ slug: '', status: '' });
      return;
    }
    if (sessionRegistryReadsPort.getSessionConfig(slug) || sessionRegistryReadsPort.formatSessionId(slug)) {
      setChecked({ slug, status: 'taken' });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      void directoryAvailable(slug, signal)
        .then((free) => {
          if (!signal.aborted) setChecked({ slug, status: free ? 'available' : 'taken' });
        })
        .catch(() => {
          if (!signal.aborted) setChecked({ slug, status: 'error' });
        });
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [slug, enabled, attempt]);
  const status = !enabled
    ? ''
    : availability === 'taken'
      ? 'taken'
      : checked.slug === slug
        ? checked.status
        : 'checking';
  const problem =
    status === 'checking'
      ? tr('Checking availability…')
      : status === 'taken'
        ? tr('That link is taken. Change the name.')
        : status === 'error'
          ? tr('Could not check the session. Try again.')
          : '';
  return {
    status,
    problem,
    retry: () => {
      setChecked({ slug: '', status: '' });
      retry(attempt + 1);
    },
  };
}

type Props = {
  slug: string;
  choice: unknown;
  error?: string;
  check: ReturnType<typeof useDirectoryCheck>;
  setChoice: (mode: DirectoryMode) => void;
  setSlug: (slug: string) => void;
};

export default function SetupDirectoryLink({ slug, choice, setChoice, setSlug, error = '', check }: Props) {
  const mode = directoryMode(choice);
  const enabled = mode !== 'off';
  const { status } = check;
  const [last, setLast] = useState({ base: '', count: 1, slug: '' });
  const base = last.slug === slug ? last.base : slug;
  const count = last.slug === slug ? last.count + 1 : 2;
  const suffix = '-' + count;
  const alternative = base.slice(0, 128 - suffix.length) + suffix;
  return (
    <>
      <SetupCheck
        id="ce-directory-link"
        label={tr('Public link')}
        checked={enabled}
        onChange={(on) => setChoice(on ? 'link' : 'off')}
        help={tr('Anyone who knows the link can find the session. Access rules still apply.')}
      />
      {enabled ? (
        <>
          <SetupSlugPreview slug={slug} availability={status === 'taken' ? '' : status} error={error} />
          {status === 'taken' && !error ? (
            <button
              type="button"
              className={styles.button}
              style={{ maxWidth: '100%', overflowWrap: 'anywhere' }}
              onClick={() => {
                setLast({ base, count, slug: alternative });
                setSlug(alternative);
              }}
            >
              {tr('Use {slug}', { slug: alternative })}
            </button>
          ) : null}
          {status === 'error' ? (
            <p className={styles.hint}>
              {check.problem}{' '}
              <button type="button" className={styles.button} onClick={check.retry}>
                {tr('Retry')}
              </button>
            </p>
          ) : null}
          <SetupCheck
            id="ce-directory-list"
            label={tr('List publicly')}
            checked={mode === 'listed'}
            onChange={(on) => setChoice(on ? 'listed' : 'link')}
          />
        </>
      ) : error ? (
        <p className={styles.errorText}>{error}</p>
      ) : null}
    </>
  );
}
