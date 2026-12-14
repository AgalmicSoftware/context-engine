import { Fragment, useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPlus } from '@fortawesome/free-solid-svg-icons';
import { Input } from 'reactstrap';

import { CONTEXT_CARD_COST_USD } from '@ce-shared/contextCards.mjs';
import {
  CONTEXT_SOURCE_LIMITS,
  contextFileIsReadByAi,
  resolveContextFileType,
} from '@ce-shared/sessionContextSources.mjs';
import ContextAccessPicker, { contextGroupsLabel } from './ContextAccessPicker';
import AgentMark from '../../Shared/AgentMark';
import CompactImageChooser from '../../Shared/CompactImageChooser';
import ContextCardChips from '../../OnePageSession/ContextCardChips';
import ContextCardEditor, { CONTEXT_CARD_HELP } from '../../OnePageSession/ContextCardEditor';
import {
  addContextLink,
  checkContextFile,
  contextFileAccept,
  contextAdderLabel,
  contextSourceTakesCard,
  contextSourcesWithoutCards,
  makeContextCard,
  readContextPdf,
  removeContextSource,
  uploadContextFile,
  workerSupportsContextSources,
  type ContextFileAccess,
  type ContextSource,
} from '../../../utilities/docLibrary/contextSources';
import { useContextGroups, type ContextGroup } from '../../../utilities/docLibrary/useContextGroups';
import { getWorkerSessionToken } from '../../../utilities/worker/workerAuth.js';
import {
  useSessionContextSources,
  type SessionContextSourcesState,
} from '../../../utilities/docLibrary/useSessionContextSources';
import { SetupCheck, SetupField, SetupHelp, setupHelpId } from './SetupPrimitives';
import styles from './SessionSetup.module.scss';
import { displayLocale, displayNumber, tr, trPlural } from '../../../utilities/i18n/translate';

export const CONTEXT_PRIVACY_HELP = tr(
  'Only session admins can open it, and the session’s AI uses it only when it works for an admin. Everyone else never receives it.',
);
export const FILE_ACCESS_HELP = tr(
  'A file locked to groups is for their members and the session’s admins; an admins-only file is for admins. The session’s AI uses a file only when it works for someone who may read it.',
);
/** What the Context cards setting does and costs, on the setup page and in Settings. */
export const CONTEXT_CARDS_HELP = tr(
  'The session’s AI writes a short card for each file or link added: a summary, topic tags and key names. Cards show as tags in the list, and tell the AI and agents what a source covers when there is no room to read it. Images can be added too, and whoever adds a PDF or image can have the AI read it once. Each card and each reading uses the session’s AI key.',
);
export const CONTEXT_ANALYZE_HELP = tr(
  'Sends the PDF or image to the session’s own AI provider with the session’s key. The text it returns is saved with the file. Unticked, the file is kept but gives the AI no text.',
);
const LINK_HELP = tr(
  'The Session Worker reads the page now and keeps its text for the session’s AI. Refresh reads it again. Use https:// links to public pages.',
);
const ADD_HELP = tr(
  'A link: type or paste its address, then press +. {linkHelp} A file: Upload picks a PDF, a text or data file, or an image where Context cards are on; Add file then adds it.',
  { linkHelp: LINK_HELP },
);
const ACCESS_HELP = tr(
  'Who may read what you add next. {fileAccessHelp} A link can be for everyone or for admins only: {privacyHelp}',
  { fileAccessHelp: FILE_ACCESS_HELP, privacyHelp: CONTEXT_PRIVACY_HELP },
);

const formatDate = (value: string): string => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleDateString(displayLocale(), { dateStyle: 'medium' }) : '';
};

// Totals below a cent are shown as "under" a cent.
const CARD_COST_SHOWN_MIN_USD = 0.01;

/** What making `count` cards costs, as the estimate an admin sees before any is made. */
export const describeCardCost = (count: number): string => {
  const total = count * CONTEXT_CARD_COST_USD;
  const cost = displayNumber(CONTEXT_CARD_COST_USD);
  const missing = trPlural(count, '{count} item has no card.', '{count} items have no card.', { count });
  return total < CARD_COST_SHOWN_MIN_USD
    ? tr(
        '{missing} Each card is one short call to the session’s AI on the session’s key, about ${cost} on the default model: under ${min} in all.',
        { missing, cost, min: displayNumber(CARD_COST_SHOWN_MIN_USD) },
      )
    : tr(
        '{missing} Each card is one short call to the session’s AI on the session’s key, about ${cost} on the default model: about ${total} in all.',
        { missing, cost, total: displayNumber(total, 2) },
      );
};

/** True for a PDF or an image: a file whose text is the session’s AI’s reading of it. */
export const isAiReadSource = (source: Pick<ContextSource, 'mime'>) => contextFileIsReadByAi(source.mime);

type DescribeOptions = { groups?: ContextGroup[]; adder?: string };

/** The parts of a source's line: who may read it, who added it when known, and what the AI has of it. */
export const contextSourceParts = (source: ContextSource, { groups = [], adder = '' }: DescribeOptions = {}) => [
  source.adminsOnly
    ? tr('Admins only')
    : source.lockedGroupIds.length
      ? contextGroupsLabel(source.lockedGroupIds, groups)
      : tr('Everyone in the session'),
  ...(adder ? [tr('Added by {adder}', { adder })] : []),
  source.kind === 'link'
    ? formatDate(source.fetchedAt)
      ? tr('Read {date}', { date: formatDate(source.fetchedAt) })
      : tr('Read')
    : isAiReadSource(source)
      ? source.reading
        ? tr('Read by AI ({model}, {date})', { model: source.reading.model, date: formatDate(source.reading.at) })
        : tr('Not read by AI')
      : tr('Text file'),
];

/** One line about a source, as text. */
export const describeContextSource = (source: ContextSource, options: DescribeOptions = {}): string =>
  contextSourceParts(source, options).join(' · ');

// The robot follows who added the source (or who may read it, when that isn't known), apart from the name, which
// an agent chooses.
const ContextSourceLine = ({ source, ...options }: DescribeOptions & { source: ContextSource }) => {
  const markAfter = options.adder ? 1 : 0;
  return (
    <>
      {contextSourceParts(source, options).map((part, index) => (
        <Fragment key={part}>
          {index ? ' · ' : ''}
          {part}
          {source.addedByAgent && index === markAfter ? <AgentMark /> : null}
        </Fragment>
      ))}
    </>
  );
};

type Props = {
  sessionSlug: string;
  sessionConfig: Record<string, unknown> | null;
  account: string;
  /** Also offer a sign-in when the shared list has no sign-in button of its own. */
  showSignIn?: boolean;
  /** A list the page already reads; the panel then reads none of its own. */
  list?: SessionContextSourcesState;
  groups?: ContextGroup[];
  /**
   * The page's own box for adding, shown in place of the panel's: it sits behind the same checks, so nothing
   * is offered where the session's Worker cannot take it.
   */
  addBox?: React.ReactNode;
};

// The session's context files and links: admins add, refresh, read with
// the session's AI and remove them. Changes apply at once, not on Save.
const ContextSourcesPanel = ({
  sessionSlug,
  sessionConfig,
  account,
  showSignIn,
  list,
  groups: suppliedGroups,
  addBox = null,
}: Props) => {
  const own = useSessionContextSources({ sessionSlug, sessionConfig, account, enabled: !list, quiet: true });
  const { sources, loading, error, signInNeeded, supported, cardsSupported, reload } = list || own;
  const [workerReady, setWorkerReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [link, setLink] = useState({ url: '', title: '' });
  const { url: linkUrl, title: linkTitle } = link;
  const [file, setFile] = useState<File | null>(null);
  // One choice of audience for whatever is added next, a link or a file.
  const [access, setAccess] = useState<ContextFileAccess>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const ownGroups = useContextGroups({ sessionSlug, sessionConfig, account, enabled: supported && !suppliedGroups });
  const groups = suppliedGroups ?? ownGroups;
  const [analyze, setAnalyze] = useState(true);
  const [fileKey, setFileKey] = useState(0);
  const [editingCard, setEditingCard] = useState('');
  const options = { sessionSlug, sessionConfig, context: { account }, asAdmin: true };

  useEffect(() => {
    if (!supported) return undefined;
    let current = true;
    void workerSupportsContextSources(options).then((ready) => current && setWorkerReady(ready));
    return () => {
      current = false;
    };
    // The Worker's capabilities change only with the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supported, sessionSlug]);

  if (!supported) {
    return (
      <p className={styles.hint} data-testid="ce-context-sources-unsupported">
        {tr('Files and links need a session whose storage is on its Session Worker, without Lit encryption.')}
      </p>
    );
  }
  if (workerReady === false) {
    return (
      <p className={styles.hint} data-testid="ce-context-sources-update-worker">
        {tr('Update this session’s Worker to add files and links.')}
      </p>
    );
  }

  const run = async (working: string, task: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setStatus(working);
    try {
      setStatus(await task());
      reload();
    } catch (failure) {
      setStatus(failure instanceof Error ? failure.message : tr('That did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  const withoutCards = cardsSupported ? contextSourcesWithoutCards(sources) : [];
  // The count and the cost come first; nothing is spent without a yes.
  const makeMissingCards = () => {
    if (!window.confirm(tr('{cardCost} Make them now?', { cardCost: describeCardCost(withoutCards.length) }))) return;
    void run(tr('The session’s AI is writing cards…'), async () => {
      let made = 0;
      let problem = '';
      for (const source of withoutCards) {
        try {
          await makeContextCard(source.id, options);
          made += 1;
        } catch (failure) {
          problem ||= failure instanceof Error ? failure.message : tr('the session’s AI did not answer.');
        }
      }
      const wrote = trPlural(made, 'Wrote {count} card.', 'Wrote {count} cards.', { count: made });
      const failed = withoutCards.length - made;
      return problem
        ? trPlural(
            failed,
            '{wrote} {count} could not be written: {problem}',
            '{wrote} {count} could not be written: {problem}',
            { wrote, count: failed, problem },
          )
        : wrote;
    });
  };
  // One choice serves the link and the file, so each Add says who it is for: a choice changed for one is then
  // seen before the other is added.
  const audience = access.adminsOnly
    ? tr('admins only')
    : access.groupIds?.length
      ? contextGroupsLabel(access.groupIds, groups)
      : tr('everyone in the session');
  // The Worker keeps a link for everyone or for admins only; groups are for files.
  const linkNeedsOtherAudience = !access.adminsOnly && !!access.groupIds?.length;
  const addLink = () => {
    if (!linkUrl.trim() || linkNeedsOtherAudience) return;
    void run(tr('Reading the page…'), async () => {
      await addContextLink({ url: linkUrl.trim(), title: linkTitle.trim(), adminsOnly: !!access.adminsOnly }, options);
      setLink((current) => (current === link ? { url: '', title: '' } : current));
      return tr('Link added.');
    });
  };
  const pasteLink = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text)
        setLink((current) =>
          current === link ? { ...link, url: text.slice(0, CONTEXT_SOURCE_LIMITS.urlChars) } : current,
        );
      setStatus(text ? '' : tr('Nothing to paste: copy a link first.'));
    } catch {
      setStatus(tr('Pasting isn’t allowed here. Click the box and paste into it.'));
    }
  };
  const fileProblem = file ? checkContextFile(file, { images: cardsSupported }) : '';
  const fileIsAiRead = !!file && contextFileIsReadByAi(resolveContextFileType(file));

  return (
    <div className={styles.listRowBody} data-testid="ce-context-sources">
      {/* The page's own box leads, since Add is what opened this; the panel's own follows its list. */}
      {addBox}
      {loading ? <p className={styles.hint}>{tr('Loading files and links…')}</p> : null}
      {/* A list the session page passes in says it needs a sign-in there, with its own button. */}
      {error && (!list || !signInNeeded || showSignIn) ? (
        <p className={styles.errorText}>
          {error}
          {signInNeeded ? (
            <>
              {' '}
              <button
                type="button"
                className={styles.button}
                data-testid="ce-context-sources-sign-in"
                // The token's arrival lists again.
                onClick={() =>
                  void getWorkerSessionToken({ sessionSlug, sessionConfig, context: { account } }).catch(
                    (failure: unknown) =>
                      setStatus(failure instanceof Error ? failure.message : tr('That did not work. Try again.')),
                  )
                }
              >
                {tr('Sign in')}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {sources.length ? (
        <ul className={styles.listRowBody} aria-label={tr('Context files and links')}>
          {sources.map((source) => (
            <li
              key={source.id}
              className={`${styles.listRow} ${styles.contextSourceRow}`}
              data-testid="ce-context-source"
            >
              <div className={styles.listRowBody}>
                <span className={styles.fieldLabel}>{source.title || source.url || tr('Untitled')}</span>
                {source.kind === 'link' && source.url ? (
                  <span className={styles.readOnlyValue}>{source.url}</span>
                ) : null}
                <span className={styles.hint}>
                  <ContextSourceLine
                    source={source}
                    groups={groups}
                    adder={contextAdderLabel(source, sessionConfig, account)}
                  />
                </span>
                <ContextCardChips card={source.card} title={source.title || source.url || tr('Untitled')} />
                {editingCard === source.id ? (
                  <ContextCardEditor
                    source={source}
                    options={options}
                    onSaved={reload}
                    onClose={() => setEditingCard('')}
                  />
                ) : null}
              </div>
              <div className={styles.buttonRow}>
                {cardsSupported && contextSourceTakesCard(source) ? (
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    aria-label={tr('Edit the card of {name}', { name: source.title || source.url })}
                    aria-expanded={editingCard === source.id}
                    onClick={() => setEditingCard((open) => (open === source.id ? '' : source.id))}
                  >
                    {tr('Edit card')}
                  </button>
                ) : null}
                {source.kind === 'link' ? (
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    aria-label={tr('Refresh {name}', { name: source.title || source.url })}
                    onClick={() =>
                      void run(tr('Reading the page again…'), async () => {
                        await addContextLink({ url: source.url, replaces: source.id }, options);
                        return tr('Page read again.');
                      })
                    }
                  >
                    {tr('Refresh')}
                  </button>
                ) : null}
                {isAiReadSource(source) ? (
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    aria-label={
                      source.reading
                        ? tr('Read again with the session’s AI: {name}', { name: source.title })
                        : tr('Read with the session’s AI: {name}', { name: source.title })
                    }
                    onClick={() =>
                      void run(tr('The session’s AI is reading the file…'), async () => {
                        await readContextPdf(source.id, options);
                        return tr('The session’s AI read the file.');
                      })
                    }
                  >
                    {source.reading ? tr('Read again') : tr('Read with AI')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={styles.button}
                  disabled={busy}
                  aria-label={tr('Remove {name}', { name: source.title || source.url })}
                  onClick={() => {
                    const question = source.title
                      ? tr('Remove {name} from the session?', { name: source.title })
                      : tr('Remove this item from the session?');
                    if (!window.confirm(question)) return;
                    void run(tr('Removing…'), async () => {
                      await removeContextSource(source, options);
                      return tr('Removed.');
                    });
                  }}
                >
                  {tr('Remove')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : !loading ? (
        <p className={styles.hint}>{tr('No files or links yet.')}</p>
      ) : null}
      {withoutCards.length ? (
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            aria-describedby={setupHelpId('ce-context-make-cards')}
            data-testid="ce-context-make-cards"
            onClick={makeMissingCards}
          >
            {tr('Make missing cards ({count})', { count: withoutCards.length })}
          </button>
          <SetupHelp id="ce-context-make-cards" label={tr('cards')} help={CONTEXT_CARD_HELP} />
        </div>
      ) : null}
      {/* The question tools' add row in its own box: one row to add a link or pick a file, then who may read it. */}
      {addBox ? null : (
        <div className={styles.contextAddBox} data-testid="ce-context-add-box">
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>{tr('Add a link or a file')}</span>
            <SetupHelp id="ce-context-add" label={tr('adding a link or a file')} help={ADD_HELP} />
          </div>
          <div className={styles.addSourceControls}>
            <div className={styles.urlInputContainer}>
              <Input
                id="ce-context-link-url"
                type="url"
                value={linkUrl}
                maxLength={CONTEXT_SOURCE_LIMITS.urlChars}
                placeholder={tr('Add URL')}
                aria-label={tr('Add a link')}
                aria-describedby={setupHelpId('ce-context-add')}
                className={styles.urlInputField}
                data-testid="ce-context-link-url"
                onChange={(event) => setLink({ ...link, url: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  addLink();
                }}
              />
              <CompactImageChooser
                className={styles.inlineImageChooser}
                showUrlModeButton={false}
                isUploadMode
                showUrlInput={false}
                key={fileKey}
                fileInputTestId="ce-context-file"
                accept={contextFileAccept({ images: cardsSupported })}
                uploadAriaLabel={tr('Upload a file to add')}
                fileInputRef={fileInput}
                disabled={busy}
                onPaste={() => void pasteLink()}
                onUploadClick={() => fileInput.current?.click()}
                onFileChange={(event) => setFile(event.target.files?.[0] || null)}
              />
              <button
                type="button"
                className={styles.internalUrlAddBtn}
                disabled={busy || !linkUrl.trim() || linkNeedsOtherAudience}
                title={tr('Add link for {audience}', { audience })}
                aria-label={tr('Add link for {audience}', { audience })}
                data-testid="ce-context-add-link"
                onClick={addLink}
              >
                <FontAwesomeIcon icon={faPlus} />
              </button>
            </div>
          </div>
          {linkUrl.trim() ? (
            <Input
              id="ce-context-link-title"
              value={linkTitle}
              maxLength={CONTEXT_SOURCE_LIMITS.titleChars}
              placeholder={tr('Link title (optional): the page’s own title if left empty')}
              aria-label={tr('Link title')}
              className={styles.contextAddTitle}
              onChange={(event) => setLink({ ...link, title: event.target.value })}
            />
          ) : null}
          {linkUrl.trim() && !linkNeedsOtherAudience ? (
            <p className={styles.hint} data-testid="ce-context-link-audience">
              {tr('This link will be for {audience}.', { audience })}
            </p>
          ) : null}
          {linkUrl.trim() && linkNeedsOtherAudience ? (
            <p className={styles.hint} data-testid="ce-context-link-audience-hint">
              {tr('A link can be for everyone or for admins only. Change “Visible to” to add it.')}
            </p>
          ) : null}
          {file ? (
            <div className={styles.contextAddFile} data-testid="ce-context-chosen-file">
              <span className={styles.readOnlyValue}>{file.name}</span>
              {fileIsAiRead ? (
                <SetupCheck
                  id="ce-context-file-analyze"
                  label={tr('Analyze with the session’s AI')}
                  help={CONTEXT_ANALYZE_HELP}
                  checked={analyze}
                  onChange={setAnalyze}
                  testId="ce-context-file-analyze"
                />
              ) : null}
              <div className={styles.buttonRow}>
                <button
                  type="button"
                  className={`${styles.button} ${styles.primaryButton}`}
                  disabled={busy || !!fileProblem}
                  data-testid="ce-context-add-file"
                  onClick={() =>
                    void run(tr('Adding the file…'), async () => {
                      const id = await uploadContextFile({ file, ...access }, options);
                      setFile(null);
                      setFileKey((key) => key + 1);
                      if (!(analyze && fileIsAiRead)) return tr('File added.');
                      setStatus(tr('File added. The session’s AI is reading it…'));
                      try {
                        await readContextPdf(id, options);
                        return tr('File added and read by the session’s AI.');
                      } catch (failure) {
                        return failure instanceof Error
                          ? tr('File added, but the session’s AI could not read it: {problem}', {
                              problem: failure.message,
                            })
                          : tr('File added, but the session’s AI could not read it: try Read with AI.');
                      }
                    })
                  }
                >
                  {tr('Add file for {audience}', { audience })}
                </button>
                <button
                  type="button"
                  className={styles.button}
                  disabled={busy}
                  onClick={() => {
                    setFile(null);
                    setFileKey((key) => key + 1);
                    // The row goes with its buttons, so focus goes back to the box.
                    document.getElementById('ce-context-link-url')?.focus();
                  }}
                >
                  {tr('Cancel')}
                </button>
              </div>
            </div>
          ) : null}
          {fileProblem ? <p className={styles.errorText}>{fileProblem}</p> : null}
          <SetupField inline id="ce-context-file-access" label={tr('Visible to')} help={ACCESS_HELP}>
            <ContextAccessPicker
              id="ce-context-file-access"
              value={access}
              groups={groups}
              allowAdminsOnly
              data-testid="ce-context-file-access"
              onChange={setAccess}
            />
          </SetupField>
        </div>
      )}
      {status ? (
        <p className={styles.statusText} role="status" data-testid="ce-context-sources-status">
          {status}
        </p>
      ) : null}
    </div>
  );
};

export default ContextSourcesPanel;
