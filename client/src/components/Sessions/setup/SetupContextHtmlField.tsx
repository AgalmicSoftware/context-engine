import React, { Suspense, useState } from 'react';
import { Input } from 'reactstrap';

import { SESSION_CONTEXT_LIMITS } from '@ce-shared/sessionContext.mjs';
import LazyFallback from '../../Shared/LazyFallback';
import { SetupField, setupHelpId } from './SetupPrimitives';
import styles from './SessionSetup.module.scss';
import { displayLocale, tr } from '../../../utilities/i18n/translate';

// The sanitizer and the page view load only when someone uses an HTML page.
const SessionContextHtml = React.lazy(() => import('../../OnePageSession/SessionContextHtml'));
const loadCleaner = () =>
  import('../../../utilities/session/contextHtml').then(({ loadContextHtmlCleaner }) => loadContextHtmlCleaner());

const MAX_FILE_BYTES = 1024 * 1024;
// FileReader, as the client's other uploads use.
const readFileText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    // i18n-ignore: never shown; the caller shows its own message.
    reader.onerror = () => reject(reader.error || new Error('The file could not be read.'));
    reader.readAsText(file);
  });
const FILE_HELP = tr(
  'One .html file, with its own CSS if you like. Scripts, event handlers, frames, forms and @import are removed before it is saved. Its CSS styles only the page, and can use the site’s colours, such as var(--ce-context-text). Everyone who can open the session sees it, and the session’s AI reads its words.',
);

type Props = {
  html: string;
  onChange: (html: string) => void;
  /** The draft's colour scheme, so the preview looks as the session page will. */
  colorSchemeId: string;
};

// The context section's HTML form: upload a file, see it as the session page
// will show it, and what cleaning took out of it.
const SetupContextHtmlField = ({ html, onChange, colorSchemeId }: Props): React.ReactElement => {
  const [removed, setRemoved] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const choose = async (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError(tr('The file is larger than {size} MB.', { size: MAX_FILE_BYTES / (1024 * 1024) }));
      return;
    }
    let cleaned;
    try {
      const [clean, source] = await Promise.all([loadCleaner(), readFileText(file)]);
      cleaned = clean(source);
    } catch {
      setError(tr('This file couldn’t be read.'));
      return;
    }
    if (!cleaned.html) {
      setError(tr('Nothing in this file can be shown.'));
      return;
    }
    if (cleaned.html.length > SESSION_CONTEXT_LIMITS.htmlChars) {
      setError(
        tr('The cleaned page is longer than {count} characters.', {
          count: SESSION_CONTEXT_LIMITS.htmlChars.toLocaleString(displayLocale('en-US')),
        }),
      );
      return;
    }
    setRemoved(cleaned.removed);
    onChange(cleaned.html);
  };
  return (
    <>
      <SetupField
        inline
        id="ce-setup-context-html-file"
        label={html ? tr('Replace HTML file') : tr('HTML file')}
        help={FILE_HELP}
      >
        <Input
          id="ce-setup-context-html-file"
          type="file"
          accept=".html,.htm,text/html"
          aria-describedby={setupHelpId('ce-setup-context-html-file')}
          data-testid="ce-setup-context-html-file"
          onChange={(event) => {
            const input = event.currentTarget;
            void choose(input.files?.[0]).finally(() => {
              input.value = '';
            });
          }}
        />
      </SetupField>
      {error ? (
        <p className={styles.errorText} role="alert" data-testid="ce-setup-context-html-error">
          {error}
        </p>
      ) : null}
      {html ? (
        <div data-testid="ce-setup-context-html-preview">
          <h3 className={styles.subheading}>{tr('Preview')}</h3>
          <Suspense fallback={<LazyFallback label={tr('Loading preview...')} minHeight="8vh" />}>
            <SessionContextHtml html={html} framed colorSchemeId={colorSchemeId} testId="ce-setup-context-html-shown" />
          </Suspense>
          {removed ? (
            <p className={styles.hint} role="status" data-testid="ce-setup-context-html-removed">
              {removed.length
                ? tr('Removed from the file: {items}.', { items: removed.join(', ') })
                : tr('Nothing was removed from the file.')}
            </p>
          ) : null}
          <div className={styles.buttonRow}>
            <button
              type="button"
              className={styles.button}
              data-testid="ce-setup-context-html-remove"
              onClick={() => {
                setRemoved(null);
                onChange('');
              }}
            >
              {tr('Remove HTML file')}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
};

export default SetupContextHtmlField;
