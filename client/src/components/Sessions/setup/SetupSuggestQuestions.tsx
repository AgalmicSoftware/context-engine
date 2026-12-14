/** @file SetupSuggestQuestions.tsx: "Suggest questions" on /new. */
import { useContext, useRef, useState } from 'react';
import { ReactReduxContext } from 'react-redux';
import { Input } from 'reactstrap';

import SessionWizardInfoTooltip from '../SessionWizardInfoTooltip';
import useSessionWizardTooltipPreference from '../hooks/useSessionWizardTooltipPreference';
import type { PendingContextFiles } from './SetupContextSources';
import { contextFileAccept } from '../../../utilities/docLibrary/contextSources';
import { SetupField, setupHelpId } from './SetupPrimitives';
import {
  MAX_SUGGESTION_LINKS,
  SUGGESTED_QUESTION_COUNT,
  hasSuggestionContext,
  readSuggestionLinks,
  suggestSetupQuestions,
} from './setupQuestionSuggestions';
import type { SetupDraft, SetupQuestion } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';
import { tr, trPlural } from '../../../utilities/i18n/translate';

const ABOUT = tr(
  'Drafts up to {count} questions from this page’s context with your OpenAI key, following the question-generation prompt and tag suggestions under AI, and none when nothing in the context clearly supports one. It reads the name, description and context, link titles and addresses (not the linked pages), the files you added, admins-only ones too, and any file picked with From a file or page given with From a link, neither of which is added to the session, so check each draft. Drafts join the list below, where you can edit or remove them; none reach the session before Create.',
  { count: SUGGESTED_QUESTION_COUNT },
);
const LINKS_ABOUT = tr(
  'Up to {count} https links, separated by spaces. OpenAI opens these pages with its web search and drafts from them too, charged to your key: $10 per 1,000 searches, plus the pages’ text as tokens (OpenAI’s prices, read 11 December 2026). A page is read only for these drafts and joins the session’s context only if you add it there. A page can say anything, so check each draft.',
  { count: MAX_SUGGESTION_LINKS },
);

type Props = {
  draft: SetupDraft;
  pending: PendingContextFiles;
  /** The OpenAI key typed under AI. */
  apiKey: string;
  /** Appends drafts to the draft's questions as they stand then. */
  onAdd: (questions: SetupQuestion[]) => void;
};

export const SetupSuggestQuestions = ({ draft, pending, apiKey, onAdd }: Props) => {
  const tooltipsEnabled = useSessionWizardTooltipPreference(useContext(ReactReduxContext)?.store ?? null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ alert: boolean; message: string }>({ alert: false, message: '' });
  // Files picked here are read with the context's files, PDFs included, but only for these drafts: they never join
  // the session's context.
  const [picked, setPicked] = useState<Record<string, File>>({});
  // Pages OpenAI reads for these drafts only; like picked files, they never join the session's context.
  const [linksOpen, setLinksOpen] = useState(false);
  const [linkText, setLinkText] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const files = { ...pending.files };
  for (const [name, file] of Object.entries(picked)) {
    // A picked file never hides a context file of the same name: it is read as "name (2)".
    let key = name;
    for (let n = 2; key in files; n += 1) key = `${name} (${n})`;
    files[key] = { file, analyze: true };
  }
  const sources: PendingContextFiles = { ...pending, files };
  const hasKey = !!apiKey.trim();
  const typed = hasKey && linksOpen ? readSuggestionLinks(linkText) : { links: [], error: '' };
  const blocked = !hasKey
    ? tr('Add an OpenAI key under AI to get suggestions.')
    : typed.error ||
      (!hasSuggestionContext(draft, sources, typed.links) ? tr('Add some context first: text, links or a file.') : '');
  const suggest = async () => {
    setBusy(true);
    setStatus({ alert: false, message: tr('Drafting questions…') });
    try {
      const { questions, skipped } = await suggestSetupQuestions({
        draft,
        pending: sources,
        apiKey,
        links: typed.links,
      });
      onAdd(questions);
      const added = questions.length
        ? trPlural(
            questions.length,
            'Added {count} draft. Edit or remove them before Create.',
            'Added {count} drafts. Edit or remove them before Create.',
            { count: questions.length },
          )
        : tr('No new questions: nothing in the context clearly supports one.');
      setStatus({
        alert: false,
        message: skipped.length
          ? tr('{added} Not sent to the AI: {files}, too large to send together or unreadable.', {
              added,
              files: skipped.join(', '),
            })
          : added,
      });
    } catch (error) {
      setStatus({ alert: true, message: error instanceof Error ? error.message : tr('Couldn’t draft questions.') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className={`${styles.buttonRow} ${styles.centeredRow}`}>
        <button
          type="button"
          className={styles.button}
          disabled={busy || !!blocked}
          aria-describedby="ce-setup-suggest-about"
          data-testid="ce-setup-suggest-questions"
          onClick={() => void suggest()}
        >
          {busy ? tr('Suggesting…') : tr('Suggest questions')}
        </button>
        <SessionWizardInfoTooltip
          enabled={tooltipsEnabled}
          id="ce-setup-suggest-tip"
          content={ABOUT}
          placement="top"
          ariaLabel={tr('About Suggest questions')}
        />
        <button
          type="button"
          className={styles.button}
          disabled={busy}
          aria-describedby="ce-setup-suggest-about"
          data-testid="ce-setup-suggest-from-file"
          onClick={() => fileInput.current?.click()}
        >
          {tr('From a file')}
        </button>
        {hasKey ? (
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            aria-expanded={linksOpen}
            aria-controls="ce-setup-suggest-links-field"
            data-testid="ce-setup-suggest-from-link"
            onClick={() => setLinksOpen((open) => !open)}
          >
            {tr('From a link')}
          </button>
        ) : null}
      </div>
      <span id="ce-setup-suggest-about" className={styles.srOnly}>
        {ABOUT}
      </span>
      <input
        ref={fileInput}
        type="file"
        multiple
        className={styles.srOnly}
        tabIndex={-1}
        aria-hidden="true"
        accept={contextFileAccept({ images: false })}
        data-testid="ce-setup-suggest-file-input"
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          setPicked((current) => ({ ...current, ...Object.fromEntries(files.map((file) => [file.name, file])) }));
          event.target.value = '';
        }}
      />
      {hasKey && linksOpen ? (
        <div id="ce-setup-suggest-links-field">
          <SetupField inline id="ce-setup-suggest-links" label={tr('Links to read')} help={LINKS_ABOUT}>
            <Input
              id="ce-setup-suggest-links"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://"
              value={linkText}
              disabled={busy}
              aria-describedby={setupHelpId('ce-setup-suggest-links')}
              invalid={!!typed.error}
              data-testid="ce-setup-suggest-links"
              onChange={(event) => setLinkText(event.target.value)}
            />
          </SetupField>
        </div>
      ) : null}
      {Object.keys(picked).length ? (
        <ul className={styles.pickedFiles} data-testid="ce-setup-suggest-files">
          {Object.keys(picked).map((name) => (
            <li key={name}>
              <span>{name}</span>
              <button
                type="button"
                className={styles.button}
                aria-label={tr('Remove {name}', { name })}
                onClick={() =>
                  setPicked((current) =>
                    Object.fromEntries(Object.entries(current).filter(([other]) => other !== name)),
                  )
                }
              >
                {tr('Remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {blocked || status.message ? (
        <p
          className={status.alert && !blocked ? styles.errorText : styles.hint}
          role={status.alert && !blocked ? 'alert' : 'status'}
          data-testid="ce-setup-suggest-status"
        >
          {blocked || status.message}
        </p>
      ) : null}
    </>
  );
};
