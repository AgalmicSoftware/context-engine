/** @file SetupSuggestQuestions.tsx: "Suggest questions" on /new. */
import { useEffect, useRef, useState } from 'react';
import { Input } from 'reactstrap';

import { CONTEXT_FILE_TYPES, resolveContextFileType } from '@ce-shared/sessionContextSources.mjs';
import { contextFileAccept } from '../../../utilities/docLibrary/contextSources';
import { tr, trPlural } from '../../../utilities/i18n/translate';
import { AI_PROVIDER_OPTIONS } from '../sessionWizardAiConfig';
import { readContextFiles, type PendingContextFiles } from './SetupContextSources';
import { SetupField, SetupHelp, setupHelpId } from './SetupPrimitives';
import {
  DEFAULT_SUGGESTION_COUNT,
  MAX_SUGGESTION_LINKS,
  SUGGESTION_COUNT_ERROR,
  validSuggestionCount,
  hasSuggestionContext,
  readSuggestionLinks,
  suggestSetupQuestions,
  thinkingSelection,
} from './setupQuestionSuggestions';
import { asList, asRecord, type SetupDraft, type SetupQuestion } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';

const ABOUT = tr(
  'The model uses your session details, context, supported files, existing questions and instructions. Review the suggestions before Create.',
);
const LINKS_ABOUT = tr(
  'Up to {count} https links, separated by spaces. OpenAI opens these pages with its web search and drafts from them too, charged to your key: $10 per 1,000 searches, plus the pages’ text as tokens (OpenAI’s prices, read 11 December 2026). A page is read only for these drafts and joins the session’s context only if you add it there. A page can say anything, so check each draft.',
  { count: MAX_SUGGESTION_LINKS },
);

const FILE_ACCEPT = contextFileAccept({ images: false });
const TEXT_ACCEPT = FILE_ACCEPT.split(',')
  .filter((entry) => entry !== '.pdf' && entry !== 'application/pdf')
  .join(',');

type Props = {
  draft: SetupDraft;
  pending: PendingContextFiles;
  /** Only the key for this draft's Thinking provider. */
  apiKey: string;
  /** Append to the current list, retaining edits made while the provider answered. */
  onAdd: (questions: SetupQuestion[]) => void;
};

export const SetupSuggestQuestions = ({ draft, pending, apiKey, onAdd }: Props) => {
  const [quantity, setQuantity] = useState(String(DEFAULT_SUGGESTION_COUNT));
  const count = Number(quantity);
  const validCount = validSuggestionCount(count);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ alert: boolean; message: string } | null>(null);
  const [picked, setPicked] = useState<Record<string, File>>({});
  const [linksOpen, setLinksOpen] = useState(false);
  const [linkText, setLinkText] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  // The organiser can edit or import questions while the model is answering.
  const currentQuestions = useRef(draft.questions);
  currentQuestions.current = draft.questions;
  const selected = thinkingSelection(draft);
  const provider = selected?.provider;
  const label = AI_PROVIDER_OPTIONS.find((entry) => entry.value === provider)?.label || '';
  const ready = !!provider && !!apiKey.trim();
  const canUseContext = ready && hasSuggestionContext(draft, pending);
  const allowLinks = ready && provider === 'openai';
  const showLinks = allowLinks && linksOpen;
  const typed = showLinks ? readSuggestionLinks(linkText) : { links: [], error: '' };
  const pickedNames = Object.keys(picked);
  const showExtras = ready && (showLinks || pickedNames.length > 0);
  const extras: PendingContextFiles = { ...pending, files: {} };
  for (const [name, file] of Object.entries(picked)) {
    // A picked file never hides a context file of the same name.
    let key = name;
    for (let n = 2; key in pending.files || key in extras.files; n += 1) key = `${name} (${n})`;
    extras.files[key] = { file, analyze: true };
  }
  const canGenerate = showExtras && !typed.error && hasSuggestionContext({ ai: draft.ai }, extras, typed.links);
  const restricted =
    canUseContext &&
    readContextFiles(draft).some(
      ({ name, adminsOnly, groupIds }) =>
        (adminsOnly || groupIds?.length) &&
        pending.files[name] &&
        hasSuggestionContext({ ai: draft.ai }, { ...pending, files: { [name]: pending.files[name] } }),
    );

  // The wizard clones the draft on each edit. Compare input values, excluding the question list so edits can continue.
  const ai = asRecord(draft.ai);
  const inputs = JSON.stringify([
    draft.sessionName,
    draft.sessionInfo,
    draft.sessionContext,
    draft.contextFiles,
    draft.questionsGenPrompt,
    draft.defaultTags,
    asRecord(ai.models).thinking,
    ai.reasoningEffort,
    ai.openrouterZdr,
  ]);
  useEffect(() => {
    setBusy(false);
    setStatus(null);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [inputs, pending.files, apiKey, picked, linksOpen, linkText]);

  const suggest = async (includeExtras: boolean) => {
    if (request.current || !validCount || !(includeExtras ? canGenerate : canUseContext)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setStatus({ alert: false, message: tr('Drafting questions…') });
    try {
      const { questions, skipped } = await suggestSetupQuestions({
        draft,
        count,
        getCurrentQuestions: () => asList(currentQuestions.current),
        pending: includeExtras ? { ...pending, files: { ...pending.files, ...extras.files } } : pending,
        apiKey,
        links: includeExtras ? typed.links : [],
        fetchImpl: (url, init) => fetch(url, { ...init, signal: controller.signal }),
      });
      if (controller.signal.aborted) return;
      if (questions.length) onAdd(questions);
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
        message: skipped.length ? tr('{added} Skipped {files}.', { added, files: skipped.join(', ') }) : added,
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus({ alert: true, message: error instanceof Error ? error.message : tr('Couldn’t draft questions.') });
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  };

  let guidance = typed.error;
  if (!provider) guidance = tr('Choose a supported Thinking provider under AI.');
  else if (!ready) guidance = tr('Add a key for {provider} under AI.', { provider: label });
  else if (!typed.error && pickedNames.length && !canGenerate) {
    guidance =
      provider === 'openrouter'
        ? tr('OpenRouter accepts text, Word and PowerPoint files here. PDFs need OpenAI or Anthropic.')
        : tr('Add context that {provider} can read.', { provider: label });
  } else if (!canUseContext && !showExtras) {
    const pdfs = Object.values(pending.files).filter(
      ({ file }) => resolveContextFileType(file) === CONTEXT_FILE_TYPES.pdf,
    );
    if (provider === 'openrouter' && pdfs.length) {
      guidance = tr('OpenRouter accepts text, Word and PowerPoint files here. PDFs need OpenAI or Anthropic.');
    } else if (pdfs.some(({ analyze }) => !analyze)) {
      guidance = tr('To include a PDF, select “{option}” in Context.', { option: tr('Analyze with the session’s AI') });
    } else guidance = tr('Add text or a URL in Context.');
  }
  const aboutId = setupHelpId('ce-setup-suggest');
  const about = restricted ? `${aboutId} ce-setup-suggest-restricted` : aboutId;
  const contextAbout = !canUseContext && guidance && !showExtras ? `${about} ce-setup-suggest-status` : about;
  return (
    <div
      className={styles.suggestionBox}
      role="group"
      aria-labelledby="ce-setup-suggest-title"
      data-testid="ce-setup-suggest-box"
    >
      <div className={styles.suggestionRow}>
        <span className={styles.fieldLabelRow}>
          <span id="ce-setup-suggest-title" className={styles.fieldLabel}>
            {tr('Suggest questions')}
          </span>
          <SetupHelp
            id="ce-setup-suggest"
            label={tr('Suggest questions')}
            help={selected ? `${label} · ${selected.model}\n\n${ABOUT}` : ABOUT}
          />
          <Input
            className={styles.suggestionCount}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            aria-label={tr('Number of questions')}
            invalid={!validCount}
            aria-describedby={validCount ? aboutId : 'ce-suggest-count-error'}
            value={quantity}
            disabled={busy}
            onChange={(event) => {
              setQuantity(event.target.value);
              setStatus(null);
            }}
          />
        </span>
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={`${styles.button} ${styles.primaryButton}`}
            disabled={busy || !validCount || !canUseContext}
            aria-describedby={contextAbout}
            data-testid="ce-setup-suggest-questions"
            onClick={() => void suggest(false)}
          >
            {tr('From context')}
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            aria-describedby={about}
            data-testid="ce-setup-suggest-from-file"
            onClick={() => fileInput.current?.click()}
          >
            {tr('From a file')}
          </button>
          {allowLinks ? (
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
      </div>
      {!validCount ? (
        <p id="ce-suggest-count-error" className={styles.errorText} role="alert">
          {SUGGESTION_COUNT_ERROR}
        </p>
      ) : null}
      {restricted ? (
        <p id="ce-setup-suggest-restricted" className={styles.hint}>
          {tr('{provider} will also receive restricted context files.', { provider: label })}
        </p>
      ) : null}
      <input
        ref={fileInput}
        type="file"
        multiple
        className={styles.srOnly}
        tabIndex={-1}
        aria-hidden="true"
        accept={provider === 'openrouter' ? TEXT_ACCEPT : FILE_ACCEPT}
        disabled={busy}
        data-testid="ce-setup-suggest-file-input"
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          setPicked((current) => ({ ...current, ...Object.fromEntries(files.map((file) => [file.name, file])) }));
          event.target.value = '';
        }}
      />
      {showLinks ? (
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
      {pickedNames.length ? (
        <ul className={styles.pickedFiles} data-testid="ce-setup-suggest-files">
          {pickedNames.map((name) => (
            <li key={name}>
              <span>{name}</span>
              <button
                type="button"
                className={styles.button}
                disabled={busy}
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
      {showExtras ? (
        <div className={`${styles.buttonRow} ${styles.centeredRow}`}>
          <button
            type="button"
            className={`${styles.button} ${styles.primaryButton}`}
            disabled={busy || !validCount || !canGenerate}
            data-testid="ce-setup-suggest-generate"
            aria-describedby={`${about} ce-setup-suggest-extras`}
            onClick={() => void suggest(true)}
          >
            {tr('Generate questions')}
          </button>
          <span className={styles.hint} id="ce-setup-suggest-extras">
            {tr('These sources go with the context above for this request only.')}
          </span>
        </div>
      ) : null}
      {status || guidance ? (
        <p
          id="ce-setup-suggest-status"
          className={status?.alert ? styles.errorText : styles.hint}
          role={status?.alert ? 'alert' : 'status'}
          data-testid="ce-setup-suggest-status"
        >
          {status?.message || guidance}
        </p>
      ) : null}
    </div>
  );
};
