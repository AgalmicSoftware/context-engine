import { useContext, useMemo, useRef, useState } from 'react';
import { ReactReduxContext } from 'react-redux';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { Input } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faFileExport, faFileImport, faLink, type IconDefinition } from '@fortawesome/free-solid-svg-icons';

import {
  SESSION_TEMPLATE_FORMAT,
  SESSION_TEMPLATE_MAX_BYTES,
  diffSessionTemplates,
  parseSessionTemplateJson,
  sessionTemplateFromDraft,
  validateSessionTemplate,
  type SessionTemplate,
  type SessionTemplateChange,
  type SessionTemplateError,
  type SessionTemplateGiven,
  type SessionTemplateResult,
} from '@ce-shared/sessionTemplate.mjs';
import { encodeSessionTemplateLink } from '@ce-shared/sessionTemplateLink.mjs';
import CETooltip from '../../Shared/CETooltip';
import useSessionWizardTooltipPreference from '../hooks/useSessionWizardTooltipPreference';
import { notify } from '../../../utilities/ui/notify.js';
import { copyText } from '../../../utilities/ui/copyText';
import { AI_PROVIDER_OPTIONS } from '../sessionWizardAiConfig';
import { publishSetupQuestions } from './setupQuestionsPublish';
import type { SetupQuestion } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';
import { SetupBoard } from './SetupPrimitives';
import { tr, trPlural } from '../../../utilities/i18n/translate';

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// The draft's own values at a template's fields, unchecked: a draft the template
// checks refuse, such as one with a blank link row, can still be compared.
const pickTemplateFields = (value: unknown, like: unknown): unknown =>
  isPlainRecord(value) && isPlainRecord(like)
    ? Object.fromEntries(Object.keys(like).map((key) => [key, pickTemplateFields(value[key], like[key])]))
    : value;

export const diffDraftToTemplate = (draft: unknown, next: SessionTemplateGiven) => {
  const mine = sessionTemplateFromDraft(draft);
  return diffSessionTemplates(mine.ok ? mine.template : (pickTemplateFields(draft, next) as SessionTemplate), next);
};

const MAX_VALUE_TEXT = 90;
const NO_KEPT_FIELDS: readonly string[] = [];

// A short, plain rendering of a template value for the list of differences.
export const describeTemplateValue = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return tr('(empty)');
  if (Array.isArray(value)) return trPlural(value.length, '{count} item', '{count} items', { count: value.length });
  const raw = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return raw.length > MAX_VALUE_TEXT ? `${raw.slice(0, MAX_VALUE_TEXT - 1)}…` : raw;
};

export const downloadSessionTemplate = (template: SessionTemplate, name: string) => {
  // Validation measures compact JSON. Keep indentation and the newline only when they fit too.
  const pretty = new Blob([`${JSON.stringify(template, null, 2)}\n`], { type: 'application/json' });
  const blob =
    pretty.size <= SESSION_TEMPLATE_MAX_BYTES
      ? pretty
      : new Blob([JSON.stringify(template)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${(name || 'session').replace(/[^\w-]+/g, '-')}.template.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

const TemplateErrors = ({ errors }: { errors: SessionTemplateError[] }) =>
  errors.length ? (
    <ul className={styles.errorText} role="alert" data-testid="ce-template-errors">
      {errors.slice(0, 8).map((error) => (
        <li key={`${error.path}:${error.message}`}>{error.message}</li>
      ))}
      {errors.length > 8 ? <li>{tr('{count} more', { count: errors.length - 8 })}</li> : null}
    </ul>
  ) : null;

const modelLabels: Record<string, string> = {
  'ai.models.fast.provider': tr('Everyday provider'),
  'ai.models.fast.model': tr('Everyday model'),
  'ai.models.thinking.provider': tr('Thinking provider'),
  'ai.models.thinking.model': tr('Thinking model'),
  'ai.models.transcription.model': tr('Transcription model'),
  'ai.models.session-agent.provider': tr('Session Agent provider'),
  'ai.models.session-agent.model': tr('Session Agent model'),
  'ai.openrouterZdr': tr('Only zero-data-retention providers'),
  'interviewMode.realtimeModel': tr('Interview voice model'),
  interviewModeEnabled: tr('Voice interviews and AI prefill'),
};

const changeValue = (path: string, value: unknown) => {
  if (path.endsWith('.provider'))
    return AI_PROVIDER_OPTIONS.find((option) => option.value === value)?.label || describeTemplateValue(value);
  if (path === 'ai.openrouterZdr' && (value === 'only' || value === 'off'))
    return value === 'only' ? tr('On') : tr('Off');
  if (typeof value === 'boolean') return value ? tr('On') : tr('Off');
  return describeTemplateValue(value);
};

export const TemplateChanges = ({ changes }: { changes: SessionTemplateChange[] }) =>
  changes.length ? (
    <ul className={styles.diffList} data-testid={E2E_TESTIDS.SETUP_TEMPLATE_CHANGES}>
      {changes.map((change) => (
        <li key={change.path}>
          <span className={styles.diffPath}>{modelLabels[change.path] || change.path}</span>:{' '}
          {changeValue(change.path, change.before)} → {changeValue(change.path, change.after)}
        </li>
      ))}
    </ul>
  ) : (
    <p className={styles.hint}>{tr('No differences from your draft.')}</p>
  );

type IconActionProps = {
  id: string;
  icon: IconDefinition;
  label: string;
  testId: string;
  onClick: () => void;
  expanded?: boolean;
  disabled?: boolean;
};

// An icon with its name in aria-label and in the site's tooltip; where the site's tooltips are switched off,
// the browser's own title shows it instead, so the name never depends on them.
const IconAction = ({ id, icon, label, testId, onClick, expanded, disabled }: IconActionProps) => {
  const tooltipsEnabled = useSessionWizardTooltipPreference(useContext(ReactReduxContext)?.store ?? null);
  // On the settings board there is room for the words, so the button says what it does.
  const board = useContext(SetupBoard);
  if (board)
    return (
      <button
        type="button"
        id={id}
        className={styles.button}
        aria-expanded={expanded}
        disabled={disabled}
        data-testid={testId}
        onClick={onClick}
      >
        <FontAwesomeIcon icon={icon} aria-hidden="true" /> {label}
      </button>
    );
  return (
    <>
      <button
        type="button"
        id={id}
        className={`${styles.button} ${styles.iconButton}`}
        aria-label={label}
        title={tooltipsEnabled ? undefined : label}
        aria-expanded={expanded}
        disabled={disabled}
        data-testid={testId}
        onClick={onClick}
      >
        <FontAwesomeIcon icon={icon} aria-hidden="true" />
      </button>
      <CETooltip target={id} placement="bottom" trigger="hover focus">
        {label}
      </CETooltip>
    </>
  );
};

type SessionTemplateActionsProps = {
  /** The current draft as a template (validated). */
  buildTemplate: () => SessionTemplateResult;
  /** Compare directly against setup's raw draft, even if an unrelated edit is invalid. */
  previewDraft?: unknown;
  /** Optional post-apply draft builder so pages that apply a subset of template fields only list actual changes. */
  previewNextDraft?: (template: SessionTemplate, named: string[], given: SessionTemplateGiven) => unknown;
  exportBlocker?: React.ReactNode;
  /** Optional non-blocking note appended to export/share status (for example when unsigned export omits files). */
  exportNote?: string;
  /**
   * `named` lists the fields the imported JSON itself gave; every other field of `template` is a default.
   * `given` holds only what the JSON gave, for a page that keeps every field a template leaves out.
   */
  onImport: (template: SessionTemplate, named: string[], given: SessionTemplateGiven) => void;
  /** The page applies `given`, so the listed changes are only the fields the template names. */
  keepsUnnamed?: boolean;
  /**
   * Fields a template changes only when it names them. For a session that already exists, a template made before
   * such a field existed says nothing about it, so the session's own setting stays and is not listed as a change.
   */
  keptUnlessNamed?: readonly string[];
  /** The draft came from a share link: sharing sends it back with these changes. */
  fromLink: boolean;
  fileName: string;
  /** Where a share link opens: /new on this site. */
  linkBase: string;
};

export const isQuestionsOnlyTemplate = (named: string[]) =>
  named.includes('questions') && named.every((key) => key === 'format' || key === 'questions');

// Export, Import (upload or paste) and Copy share link. Nothing here reads or
// writes secrets: templates hold portable fields only.
export const SessionTemplateActions = ({
  buildTemplate,
  previewDraft,
  previewNextDraft,
  exportBlocker,
  exportNote,
  onImport,
  keptUnlessNamed = NO_KEPT_FIELDS,
  keepsUnnamed = false,
  fromLink,
  fileName,
  linkBase,
}: SessionTemplateActionsProps) => {
  const board = useContext(SetupBoard);
  const [importOpen, setImportOpen] = useState(false);
  const [pasted, setPasted] = useState('');
  const [candidate, setCandidate] = useState<{
    template: SessionTemplate;
    given: SessionTemplateGiven;
    named: string[];
  } | null>(null);
  const [errors, setErrors] = useState<SessionTemplateError[]>([]);
  const [status, setStatus] = useState('');
  const [tooLong, setTooLong] = useState(false);
  const currentRead = useRef(0);
  // Keep the import preview current while the draft changes.
  const changes = useMemo(() => {
    if (!importOpen || !candidate) return [];
    const next = keepsUnnamed ? candidate.given : candidate.template;
    const kept = keptUnlessNamed.filter((field) => !candidate.named.includes(field));
    if (previewDraft !== undefined) {
      if (previewNextDraft) {
        const appliedDraft = previewNextDraft(candidate.template, candidate.named, candidate.given);
        const applied = sessionTemplateFromDraft(appliedDraft);
        const after = applied.ok
          ? applied.template
          : (pickTemplateFields(appliedDraft, candidate.template) as SessionTemplate);
        return diffDraftToTemplate(previewDraft, after).filter((change) => !kept.includes(change.path));
      }
      return diffDraftToTemplate(previewDraft, next).filter((change) => !kept.includes(change.path));
    }
    const mine = buildTemplate();
    if (!mine.ok) return [];
    return diffSessionTemplates(mine.template, next).filter((change) => !kept.includes(change.path));
  }, [importOpen, candidate, buildTemplate, keptUnlessNamed, keepsUnnamed, previewDraft, previewNextDraft]);

  const resetImport = () => {
    currentRead.current++;
    setStatus('');
    setCandidate(null);
    setErrors([]);
  };

  const current = () => {
    const result = buildTemplate();
    if (!result.ok) setErrors(result.errors);
    return result.ok ? result.template : null;
  };
  const exportFile = () => {
    setErrors([]);
    setStatus('');
    const template = current();
    if (!template) return;
    downloadSessionTemplate(template, fileName);
    setStatus(exportNote ? `${tr('Template downloaded.')} ${exportNote}` : tr('Template downloaded.'));
  };
  // The last link made. Making one takes an await, after which phones refuse to copy, so a second
  // tap on an unchanged draft copies this one inside the tap.
  const made = useRef({ key: '', link: '' });
  const share = async () => {
    setErrors([]);
    setTooLong(false);
    const template = current();
    if (!template) return;
    const key = `${linkBase}${JSON.stringify(template)}`;
    const ready = made.current.key === key;
    if (!ready) {
      const result = await encodeSessionTemplateLink(template);
      if (!result.ok) {
        if (result.reason === 'too_long') {
          setTooLong(true);
          setStatus(
            tr('This draft is too long for a link ({count} characters). Download the .json instead.', {
              count: result.length,
            }),
          );
        } else setErrors(result.errors);
        return;
      }
      made.current = { key, link: `${linkBase}${result.fragment}` };
    }
    if (await copyText(made.current.link)) {
      notify.success(tr('Copied to clipboard'));
      const baseStatus = tr('Setup template link copied. It opens a new draft. It carries no keys or tokens.');
      setStatus(exportNote ? `${baseStatus} ${exportNote}` : baseStatus);
    } else {
      setStatus(
        ready
          ? tr("Copying isn't allowed here. Download the .json instead.")
          : tr('The link is ready. Tap the button again to copy it.'),
      );
    }
  };
  const check = (json: string) => {
    resetImport();
    const result = parseSessionTemplateJson(json);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    const named = Object.keys(JSON.parse(json) as Record<string, unknown>);
    setCandidate({ template: result.template, given: result.given, named });
  };
  const readFile = (file: File | undefined) => {
    resetImport();
    if (!file) return;
    const read = currentRead.current;
    // Refused before reading, so an oversized file never loads into memory.
    if (file.size > SESSION_TEMPLATE_MAX_BYTES) {
      setErrors([
        {
          path: '',
          message: tr('This template is larger than {size} KB.', { size: SESSION_TEMPLATE_MAX_BYTES / 1024 }),
        },
      ]);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (read === currentRead.current) check(String(reader.result ?? ''));
    };
    reader.onerror = () => {
      if (read === currentRead.current) setErrors([{ path: '', message: tr('That file could not be read.') }]);
    };
    reader.readAsText(file);
  };

  return (
    <div className={`${styles.buttonRow} ${styles.centeredRow}`} data-testid="ce-template-actions">
      <IconAction
        id="ce-template-export"
        icon={faFileExport}
        label={board ? tr('Export as template') : tr('Export')}
        testId={E2E_TESTIDS.SETUP_TEMPLATE_EXPORT}
        disabled={!!exportBlocker}
        onClick={exportFile}
      />
      <IconAction
        id="ce-template-import"
        icon={faFileImport}
        label={board ? tr('Import template') : tr('Import')}
        testId={E2E_TESTIDS.SETUP_TEMPLATE_IMPORT}
        expanded={importOpen}
        onClick={() => setImportOpen((open) => !open)}
      />
      <IconAction
        id="ce-template-share"
        icon={faLink}
        label={fromLink ? tr('Copy link with my changes') : tr('Copy setup template link')}
        testId={E2E_TESTIDS.SETUP_TEMPLATE_SHARE}
        disabled={!!exportBlocker}
        onClick={() => void share()}
      />
      {exportBlocker ? (
        <div role="status" className={styles.hint}>
          {exportBlocker}
        </div>
      ) : null}
      {tooLong && !exportBlocker ? (
        <button type="button" className={styles.button} data-testid="ce-template-share-download" onClick={exportFile}>
          {tr('Download .json')}
        </button>
      ) : null}
      {status ? (
        <p className={styles.statusText} role="status" data-testid="ce-template-status">
          {status}
        </p>
      ) : null}
      <TemplateErrors errors={errors} />
      {importOpen ? (
        <div className={styles.banner} data-testid="ce-template-import-panel">
          <label className={styles.fieldLabel} htmlFor="ce-template-file">
            {tr('Template file')}
          </label>
          <input
            id="ce-template-file"
            type="file"
            accept=".json,application/json"
            data-testid={E2E_TESTIDS.SETUP_TEMPLATE_FILE}
            onChange={(event) => readFile(event.target.files?.[0])}
          />
          <label className={styles.fieldLabel} htmlFor="ce-template-paste">
            {tr('Or paste it')}
          </label>
          <Input
            id="ce-template-paste"
            type="textarea"
            className={styles.textarea}
            value={pasted}
            data-testid={E2E_TESTIDS.SETUP_TEMPLATE_PASTE}
            onChange={(event) => {
              resetImport();
              setPasted(event.target.value);
            }}
          />
          <div className={styles.buttonRow}>
            <button type="button" className={styles.button} disabled={!pasted.trim()} onClick={() => check(pasted)}>
              {tr('Check')}
            </button>
          </div>
          {candidate ? (
            <>
              <p className={styles.bannerTitle}>{tr('This template changes:')}</p>
              <TemplateChanges changes={changes} />
              <div className={styles.buttonRow}>
                <button
                  type="button"
                  className={`${styles.button} ${styles.primaryButton}`}
                  data-testid={E2E_TESTIDS.SETUP_TEMPLATE_IMPORT_APPLY}
                  onClick={() => {
                    onImport(candidate.template, candidate.named, candidate.given);
                    setCandidate(null);
                    setPasted('');
                    setImportOpen(false);
                    setStatus(
                      isQuestionsOnlyTemplate(candidate.named)
                        ? ''
                        : tr('Template imported. Review the sections, then save or create.'),
                    );
                  }}
                >
                  {tr('Use this template')}
                </button>
                <button type="button" className={styles.button} onClick={() => setCandidate(null)}>
                  {tr('Cancel')}
                </button>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

type SessionTemplateLinkNoticeProps = {
  /** The decoded link, or its errors. */
  result: SessionTemplateResult;
  changes: SessionTemplateChange[];
  /** The link carries this browser's own draft (same draftId). */
  sameDraft: boolean;
  /** Receives only the fields the link gave; the rest of the draft stays. */
  onAccept: (given: SessionTemplateGiven) => void;
  onDismiss: () => void;
};

// Shown before anything from a link is used.
export const SessionTemplateLinkNotice = ({
  result,
  changes,
  sameDraft,
  onAccept,
  onDismiss,
}: SessionTemplateLinkNoticeProps) => (
  <section
    className={styles.banner}
    aria-labelledby="ce-template-link-title"
    data-testid={E2E_TESTIDS.SETUP_TEMPLATE_LINK_NOTICE}
  >
    <p id="ce-template-link-title" className={styles.bannerTitle}>
      {tr('This draft came from a link')}
    </p>
    {result.ok ? (
      <>
        <p className={styles.hint}>
          {sameDraft ? tr('Changes from your draft:') : tr('Review these changes before applying them.')}
        </p>
        <TemplateChanges changes={changes} />
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={`${styles.button} ${styles.primaryButton}`}
            data-testid={E2E_TESTIDS.SETUP_TEMPLATE_LINK_ACCEPT}
            onClick={() => onAccept(result.given)}
          >
            {tr('Use this draft')}
          </button>
          <button
            type="button"
            className={styles.button}
            data-testid={E2E_TESTIDS.SETUP_TEMPLATE_LINK_DISMISS}
            onClick={onDismiss}
          >
            {tr('Keep mine')}
          </button>
        </div>
      </>
    ) : (
      <>
        <TemplateErrors errors={result.errors} />
        <p className={styles.hint}>
          {tr('Ask for the template as JSON instead, and paste it under Import → Or paste it.')}
        </p>
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={styles.button}
            data-testid={E2E_TESTIDS.SETUP_TEMPLATE_LINK_DISMISS}
            onClick={onDismiss}
          >
            {tr('Dismiss')}
          </button>
        </div>
      </>
    )}
  </section>
);

type SetupQuestionsPublisherProps = {
  questions: SetupQuestion[];
  /** The session's public config once it exists; null before creation. */
  sessionConfig: Record<string, unknown> | null;
  sessionSlug: string;
  account: string;
  provider?: unknown;
  /** Called with the questions the upload held, which edits made while it ran may differ from. */
  onPublished: (published: SetupQuestion[]) => void;
};

// After creation, adds the questions a template brought.
export const SetupQuestionsPublisher = ({
  questions,
  sessionConfig,
  sessionSlug,
  account,
  provider,
  onPublished,
}: SetupQuestionsPublisherProps) => {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [errors, setErrors] = useState<SessionTemplateError[]>([]);
  if (!questions.length) return status ? <p className={styles.statusText}>{status}</p> : null;
  if (!sessionConfig) {
    return <p className={styles.hint}>{tr('These questions are added to the session once it is created.')}</p>;
  }
  const publish = async () => {
    // Questions edited since import must still pass the template's checks.
    const checked = validateSessionTemplate({ format: SESSION_TEMPLATE_FORMAT, questions });
    setErrors(checked.ok ? [] : checked.errors);
    if (!checked.ok) return;
    setBusy(true);
    setStatus(tr('Adding questions…'));
    try {
      const count = await publishSetupQuestions({ questions, sessionConfig, sessionSlug, account, provider });
      setStatus(trPlural(count, 'Added {count} question.', 'Added {count} questions.', { count }));
      onPublished(questions);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : tr('Adding the questions failed. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.buttonRow}>
      <button
        type="button"
        className={`${styles.button} ${styles.primaryButton}`}
        disabled={busy}
        data-testid={E2E_TESTIDS.SETUP_QUESTIONS_PUBLISH}
        onClick={() => void publish()}
      >
        {busy
          ? tr('Adding…')
          : trPlural(questions.length, 'Add {count} question to the session', 'Add {count} questions to the session', {
              count: questions.length,
            })}
      </button>
      {status ? (
        <p className={styles.statusText} role="status" data-testid="ce-setup-questions-status">
          {status}
        </p>
      ) : null}
      <TemplateErrors errors={errors} />
    </div>
  );
};
