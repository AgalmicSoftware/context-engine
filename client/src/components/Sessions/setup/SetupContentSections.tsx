import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Input } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp, faPlus, faTimes } from '@fortawesome/free-solid-svg-icons';

import InterviewSettingsFields, {
  DRAFT_TEXT_NEEDS_NEWER_WORKER,
  DRAFT_TEXT_NEEDS_WORKER,
} from '../InterviewSettingsFields';
import { SESSION_CONTEXT_LIMITS, isHttpsUrl, validateSessionContext } from '@ce-shared/sessionContext.mjs';
import { stableCanonicalSerialize } from '@ce-shared/canonicalJson.mjs';
import { WORKER_GROUP_MEMBER_CEILING_MAX } from '@ce-shared/workerGroupJoin.mjs';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import {
  DEFAULT_SESSION_COLOR_SCHEME_ID,
  SESSION_COLOR_SCHEME_REGISTRY,
  normalizeSessionColorSchemeId,
} from '../../../utilities/ui/sessionColorSchemes';
import {
  DEFAULT_NEW_SESSION_GROUP_CREATION_POLICY,
  normalizeGroupCreationPolicy,
} from '../../../utilities/session/groupCreationPolicy';
import { SetupCheck, SetupField, SetupHelp, SetupSection, setupFieldClass, setupHelpId } from './SetupPrimitives';
import SetupContextHtmlField from './SetupContextHtmlField';
import InterviewSuggestedQuestionPrompt from '../../SurveyTool/InterviewSuggestedQuestionPrompt';
import reviewStyles from '../../SurveyTool/CreateQuestionsAndSurveys.module.scss';
import SetupQuestionTypes from './SetupQuestionTypes';
import SetupQuestionEditor from './SetupQuestionEditor';
import SetupQuestionJsonImport from './SetupQuestionJsonImport';
import { describeQuestionProblem } from './setupQuestionJson';
import {
  asList,
  asRecord,
  setupQuestionUsesOptions,
  text,
  type SetupQuestion,
  type SetupSectionProps,
} from './setupSectionTypes';
import styles from './SessionSetup.module.scss';
import { displayLocale, tr, trPlural } from '../../../utilities/i18n/translate';

type BasicsProps = Pick<SetupSectionProps, 'draft' | 'onChange'> & {
  /** /new: the Centralized or Decentralized toggle, first on the page. */
  runsOn?: React.ReactNode;
  /** The session link: a preview while creating, fixed once published. */
  link?: React.ReactNode;
  /** /new passes its header image control (paste, upload); otherwise a URL. */
  headerImage?: React.ReactNode;
  showKeyShortcut?: boolean;
};

const NAME_HELP = tr('The name appears on the session page and sets the suggested link.');
const COLORS_HELP = tr(
  'Accent colours on this session’s pages, the same for everyone who opens it. Each person’s site theme stays as they set it.',
);

// The session's colour schemes as swatches, each drawn in its own colours. Choosing one recolours the page
// around it at once, where the page sits in a session colour scope.
const SetupColorSwatches = ({ value, onChange }: { value: string; onChange: (id: string) => void }) => (
  <div className={setupFieldClass(true)}>
    <div className={styles.fieldLabelRow}>
      <span id="ce-setup-colors-label" className={styles.fieldLabel}>
        {tr('Colors')}
      </span>
      <SetupHelp id="ce-setup-colors" label={tr('Colors')} help={COLORS_HELP} />
    </div>
    <div
      role="radiogroup"
      aria-labelledby="ce-setup-colors-label"
      aria-describedby={setupHelpId('ce-setup-colors')}
      className={styles.swatches}
      data-testid={E2E_TESTIDS.WIZARD_SESSION_COLOR_SCHEME}
    >
      {SESSION_COLOR_SCHEME_REGISTRY.map(({ id, label }) => (
        <label key={id} className={styles.swatch} data-ce-session-color-scheme={id}>
          <input type="radio" name="ce-setup-colors" value={id} checked={id === value} onChange={() => onChange(id)} />
          <span className={styles.swatchChip} aria-hidden="true" />
          {label}
        </label>
      ))}
    </div>
  </div>
);

export const SetupBasicsSection = ({
  draft,
  onChange,
  runsOn = null,
  link = null,
  headerImage = null,
  showKeyShortcut = false,
}: BasicsProps) => {
  const colorSchemeId = normalizeSessionColorSchemeId(asRecord(draft.appearance).colorSchemeId);
  // Starts open when the session already has colours of its own.
  const [appearanceOpen, setAppearanceOpen] = useState(colorSchemeId !== DEFAULT_SESSION_COLOR_SCHEME_ID);
  return (
    <SetupSection sectionKey="basics" title={tr('Basics')} alwaysOpen>
      {runsOn}
      <SetupField inline id="ce-setup-name" label={tr('Name')} help={NAME_HELP}>
        <Input
          id="ce-setup-name"
          value={text(draft.sessionName)}
          required
          aria-required="true"
          autoComplete="off"
          aria-describedby={setupHelpId('ce-setup-name')}
          data-testid={E2E_TESTIDS.WIZARD_SESSION_NAME}
          onChange={(event) => onChange(['sessionName'], event.target.value)}
        />
      </SetupField>
      {link}
      <SetupField
        id="ce-setup-description"
        label={tr('Description')}
        help={tr('Shown on the session page and in link previews.')}
      >
        <Input
          id="ce-setup-description"
          type="textarea"
          className={styles.textarea}
          value={text(draft.sessionInfo)}
          aria-describedby={setupHelpId('ce-setup-description')}
          data-testid={E2E_TESTIDS.WIZARD_SESSION_INFO}
          onChange={(event) => onChange(['sessionInfo'], event.target.value)}
        />
      </SetupField>
      {headerImage ||
        (text(draft.sessionHeader).startsWith('data:image/') ? (
          // A picture uploaded on /new is kept with the session, too long to show or edit as a link.
          <SetupField
            id="ce-setup-header-image"
            label={tr('Image')}
            help={tr(
              "The session's logo, a picture kept with the session, shown at the top left of the session's pages in place of the Context Engine logo, and on its admin page. Remove it to give an image link instead.",
            )}
          >
            <div className={styles.headerPicture}>
              <img className={styles.headerPicturePreview} src={text(draft.sessionHeader)} alt={tr('Logo')} />
              <button
                type="button"
                className={styles.button}
                aria-describedby={setupHelpId('ce-setup-header-image')}
                onClick={() => onChange(['sessionHeader'], '')}
              >
                {tr('Remove picture')}
              </button>
            </div>
          </SetupField>
        ) : (
          <SetupField
            id="ce-setup-header-image"
            label={tr('Image')}
            help={tr(
              "The session's logo, shown at the top left of the session's pages in place of the Context Engine logo, and on its admin page. An https:// image link.",
            )}
          >
            <div className={styles.headerPicture}>
              <Input
                id="ce-setup-header-image"
                type="url"
                value={text(draft.sessionHeader)}
                aria-describedby={setupHelpId('ce-setup-header-image')}
                data-testid={E2E_TESTIDS.WIZARD_SESSION_HEADER_URL}
                onChange={(event) => onChange(['sessionHeader'], event.target.value)}
              />
              {/^https:\/\/\S+$/i.test(text(draft.sessionHeader).trim()) ? (
                // The link drawn as session pages draw it; one that doesn't load shows nothing. Keyed by the link,
                // so a new link gets a fresh try.
                <img
                  key={text(draft.sessionHeader).trim()}
                  className={styles.headerPicturePreview}
                  src={text(draft.sessionHeader).trim()}
                  alt=""
                  data-testid="ce-setup-header-image-preview"
                  onError={(event) => {
                    event.currentTarget.hidden = true;
                  }}
                />
              ) : null}
            </div>
          </SetupField>
        ))}
      {showKeyShortcut && text(draft.sessionName).trim() ? (
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={styles.button}
            data-testid="ce-setup-jump-to-keys"
            onClick={() => {
              const target =
                document.getElementById('ce-setup-cloudflare-token') ??
                document.getElementById('ce-setup-ai-fast-provider');
              target?.focus();
            }}
          >
            {tr('Jump to hosting and AI')}
          </button>
        </div>
      ) : null}
      {/* /new offers no colours for now; a draft that already has its own can still change them. */}
      {runsOn && colorSchemeId === DEFAULT_SESSION_COLOR_SCHEME_ID ? null : (
        <div>
          <button
            type="button"
            className={styles.moreButton}
            aria-expanded={appearanceOpen}
            aria-controls="ce-setup-appearance"
            data-testid="ce-setup-appearance-toggle"
            onClick={() => setAppearanceOpen((open) => !open)}
          >
            <FontAwesomeIcon icon={appearanceOpen ? faCaretUp : faCaretDown} aria-hidden="true" />
            {tr('Appearance')}
          </button>
          {appearanceOpen ? (
            <div id="ce-setup-appearance" className={styles.disclosureBody}>
              <SetupColorSwatches
                value={colorSchemeId}
                onChange={(next) => onChange(['appearance'], { colorSchemeId: next })}
              />
            </div>
          ) : null}
        </div>
      )}
    </SetupSection>
  );
};

type ContextLink = { label: string; url: string };

const readContext = (draft: SetupSectionProps['draft']) => {
  const context = asRecord(draft.sessionContext);
  return {
    title: text(context.title),
    paragraphs: asList(context.paragraphs).map(text),
    links: asList(context.links).map((link) => ({ label: text(asRecord(link).label), url: text(asRecord(link).url) })),
    html: text(context.html),
  };
};

const LINK_URL_PATH = /^sessionContext\.links\.\d+\.url$/;

// The writer's problems with the draft's context, as Create and Save see them.
const contextProblems = (draft: SetupSectionProps['draft']) => {
  const result = validateSessionContext(readContext(draft));
  return result.ok ? [] : result.errors;
};

/** The first thing to fix in the context before Create, or ''. */
export const describeContextProblem = (draft: SetupSectionProps['draft']): string =>
  contextProblems(draft)[0]?.message || '';

export const summarizeContext = (draft: SetupSectionProps['draft']): string => {
  const { title, paragraphs, links, html } = readContext(draft);
  if (html.trim()) return title ? tr('{title}: HTML file', { title }) : tr('HTML file');
  const parts = [
    paragraphs.length
      ? trPlural(paragraphs.length, '{count} paragraph', '{count} paragraphs', { count: paragraphs.length })
      : '',
    links.length ? trPlural(links.length, '{count} link', '{count} links', { count: links.length }) : '',
  ].filter(Boolean);
  if (!parts.length) return tr('No context yet');
  return title ? tr('{title}: {summary}', { title, summary: parts.join(', ') }) : parts.join(', ');
};

type ContextProps = SetupSectionProps & {
  /** Files and private links: chosen for after Create on /new, managed live on the edit page. */
  sources?: React.ReactNode;
  /** After creation: what adds the chosen files and reads the links. */
  publisher?: React.ReactNode;
  /** /new: the id of the file input in `sources`, which "Add file" opens. */
  fileInputId?: string;
  /**
   * How much of each linked page the session's Worker keeps when it reads the links by itself; 0 where it does
   * not (an older Worker, the setting off, or a session not created yet), which keeps the older help.
   */
  linksReadChars?: number;
  /** Whether the session's own link-reading setting was there to read (it is admin-only). */
  linkReadingSettingSeen?: boolean;
};

const ADD_TEXT_HELP = tr(
  'Add text: a paragraph on the session page. Add URL: a link there, with the words it shows. Each is its own entry, with Remove.',
);
const ADD_FILE_HELP = tr(
  'Add file: a PDF, a text or data file, or with AI analyze on an image, added after Create for the people you choose in its Visible to.',
);
const ADD_HTML_HELP = tr(
  'Add HTML: one .html file shown on the session page instead of text and links. Choosing one kind removes the other, after asking.',
);
const TITLE_HELP = tr(
  'Names the context for screen readers, and the session’s AI reads it. It isn’t shown as a heading on the session page.',
);
const PARAGRAPH_HELP = tr(
  'Plain text, up to {count} characters, shown on the session page in this order. The session’s AI reads it too.',
  { count: SESSION_CONTEXT_LIMITS.paragraphChars.toLocaleString(displayLocale('en-US')) },
);
const LINK_LABEL_HELP = tr('The words the session page shows for this link, up to {count} characters.', {
  count: SESSION_CONTEXT_LIMITS.labelChars,
});
const LINK_URL_HELP = tr(
  'An https:// address, for everyone who can open the session. Its page is read for the AI only if you choose that after Create.',
);
/**
 * How much of each linked page the session keeps when its Worker reads the links by itself, from the session's
 * saved settings: the default, the session's own smaller figure, or 0 where an admin has turned the reading off.
 */
export const sessionLinksReadChars = (config: unknown): number => {
  const setting = asRecord(asRecord(config).sessionLinkReading);
  if (setting.on === false || setting.links === 0) return 0;
  // As the Worker reads it: a whole number from 1,000 to 100,000, and the default for anything else.
  const chars = setting.pageChars;
  return typeof chars === 'number' && Number.isInteger(chars) && chars >= 1000 && chars <= 100_000 ? chars : 100_000;
};

/**
 * The link's help where the session's Worker reads its links by itself, keeping `pageChars` of each page.
 * `settingSeen` is false where this page cannot see the session's admin-only setting, which may turn the
 * reading off or shorten it: the text then says so instead of promising.
 */
export const linkUrlHelpWhenRead = (pageChars: number, settingSeen = true) => {
  const count = pageChars.toLocaleString(displayLocale('en-US'));
  return settingSeen
    ? tr(
        'An https:// address, for everyone who can open the session. After you save, the session reads the page for its AI by itself, keeping up to its first {count} characters. A page that couldn’t be read is tried again later. Each page is read once; refresh it from the files list to read it again.',
        { count },
      )
    : tr(
        'An https:// address, for everyone who can open the session. After you save, the session reads the page for its AI by itself, unless its link reading is turned off, keeping up to its first {count} characters. A page that couldn’t be read is tried again later. Each page is read once; refresh it from the files list to read it again.',
        { count },
      );
};
// /new: the session does not exist yet, so which of the two it will be is not known.
const NEW_LINK_URL_HELP = tr(
  'An https:// address, for everyone who can open the session. After Create its page is read for the AI: by the session itself where it does that, and otherwise if you choose it there.',
);
const LEAVE_TEXT = tr('Use an HTML file instead? The paragraphs and links will be removed.');
const LEAVE_HTML = tr('Use typed text instead? The HTML file will be removed.');

// The add row stays visible while the section is closed. In edit mode, files and links for the AI sit
// under More. Without `sources`, file names from a template come back as a reminder to attach them.
export const SetupContextSection = ({
  draft,
  onChange,
  mode,
  open,
  onToggle,
  sources = null,
  publisher = null,
  fileInputId = '',
  linksReadChars = 0,
  linkReadingSettingSeen = true,
}: ContextProps) => {
  const linkUrlHelp =
    linksReadChars > 0
      ? linkUrlHelpWhenRead(linksReadChars, linkReadingSettingSeen)
      : fileInputId
        ? NEW_LINK_URL_HELP
        : LINK_URL_HELP;
  const context = readContext(draft);
  const hasText =
    context.paragraphs.some((paragraph) => paragraph.trim()) || context.links.some((link) => link.url.trim());
  const [chosenFormat, setChosenFormat] = useState<'text' | 'html'>(context.html ? 'html' : 'text');
  // Stored or imported HTML always shows as the HTML form.
  const format = context.html.trim() ? 'html' : chosenFormat;
  // /new keeps imported titles when saving the other fields. Only edit mode offers title controls.
  const hasEntry = format === 'html' || context.paragraphs.length > 0 || context.links.length > 0;
  const [titleChosen, setTitleChosen] = useState(false);
  const showTitle = !!context.title || titleChosen;
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (titleChosen) titleRef.current?.focus();
  }, [titleChosen]);
  // A link's https problem shows beside the link itself.
  const problems = contextProblems(draft).filter((problem) => !LINK_URL_PATH.test(problem.path));
  const files = asList(draft.contextFiles)
    .map((file) => text(asRecord(file).name))
    .filter(Boolean);
  // A blank html is left out, so a text context keeps its usual shape.
  const save = (next: Partial<typeof context>) => {
    const { html, ...typed } = { ...context, ...next };
    onChange(['sessionContext'], html.trim() ? { ...typed, html } : typed);
  };
  const setLink = (index: number, patch: Partial<ContextLink>) =>
    save({ links: context.links.map((link, at) => (at === index ? { ...link, ...patch } : link)) });
  // One kind replaces the other only after asking, as long as the other holds something.
  const addTyped = (next: Partial<typeof context>) => {
    if (format === 'html' && context.html.trim() && !window.confirm(LEAVE_HTML)) return;
    setChosenFormat('text');
    save({ ...next, html: '' });
  };
  const addHtml = () => {
    if (hasText && !window.confirm(LEAVE_TEXT)) return;
    setChosenFormat('html');
    save({ paragraphs: [], links: [] });
  };
  const addRow = (
    <div className={styles.addRow} role="group" aria-label={tr('Add to the context')}>
      <button
        type="button"
        className={styles.button}
        data-testid="ce-setup-context-add-paragraph"
        aria-describedby={setupHelpId('ce-setup-context-add')}
        disabled={format === 'text' && context.paragraphs.length >= SESSION_CONTEXT_LIMITS.paragraphs}
        onClick={() => addTyped({ paragraphs: [...(format === 'text' ? context.paragraphs : []), ''] })}
      >
        <FontAwesomeIcon icon={faPlus} aria-hidden="true" /> {tr('Add text')}
      </button>
      <button
        type="button"
        className={styles.button}
        data-testid="ce-setup-context-add-link"
        aria-describedby={setupHelpId('ce-setup-context-add')}
        disabled={format === 'text' && context.links.length >= SESSION_CONTEXT_LIMITS.links}
        onClick={() => addTyped({ links: [...(format === 'text' ? context.links : []), { label: '', url: '' }] })}
      >
        <FontAwesomeIcon icon={faPlus} aria-hidden="true" /> {tr('Add URL')}
      </button>
      {fileInputId ? (
        // The file input sits with the files in `sources`; this opens its picker.
        <button
          type="button"
          className={styles.button}
          data-testid="ce-setup-context-add-file"
          aria-describedby={setupHelpId('ce-setup-context-add')}
          onClick={() => document.getElementById(fileInputId)?.click()}
        >
          <FontAwesomeIcon icon={faPlus} aria-hidden="true" /> {tr('Add file')}
        </button>
      ) : null}
      <button
        type="button"
        className={styles.button}
        data-testid="ce-setup-context-add-html"
        aria-describedby={setupHelpId('ce-setup-context-add')}
        disabled={format === 'html'}
        onClick={addHtml}
      >
        <FontAwesomeIcon icon={faPlus} aria-hidden="true" /> {tr('Add HTML')}
      </button>
      <SetupHelp
        id="ce-setup-context-add"
        label={tr('adding to the context')}
        help={[ADD_TEXT_HELP, fileInputId ? ADD_FILE_HELP : '', ADD_HTML_HELP].filter(Boolean).join(' ')}
      />
    </div>
  );
  const entries = (
    <>
      {mode === 'create' ? null : showTitle ? (
        <SetupField inline id="ce-setup-context-heading" label={tr('Title')} help={TITLE_HELP}>
          <Input
            id="ce-setup-context-heading"
            innerRef={titleRef}
            value={context.title}
            maxLength={SESSION_CONTEXT_LIMITS.titleChars}
            aria-describedby={setupHelpId('ce-setup-context-heading')}
            data-testid="ce-setup-context-title"
            onChange={(event) => {
              // Typing keeps the field, so clearing a stored title to retype it doesn't take the field away.
              setTitleChosen(true);
              save({ title: event.target.value });
            }}
          />
        </SetupField>
      ) : hasEntry ? (
        <div className={styles.addRow}>
          <button
            type="button"
            className={styles.button}
            data-testid="ce-setup-context-add-title"
            aria-describedby={setupHelpId('ce-setup-context-add-title')}
            onClick={() => setTitleChosen(true)}
          >
            <FontAwesomeIcon icon={faPlus} aria-hidden="true" /> {tr('Add title')}
          </button>
          <SetupHelp id="ce-setup-context-add-title" label={tr('Add title')} help={TITLE_HELP} />
        </div>
      ) : null}
      {format === 'html' ? (
        <SetupContextHtmlField
          html={context.html}
          onChange={(html) => save({ html })}
          colorSchemeId={normalizeSessionColorSchemeId(asRecord(draft.appearance).colorSchemeId)}
        />
      ) : null}
      {format === 'text' &&
        context.paragraphs.map((paragraph, index) => (
          <div key={`paragraph-${index}`} className={styles.listRow} data-testid="ce-setup-context-entry">
            <div className={styles.listRowBody}>
              <SetupField
                id={`ce-setup-context-paragraph-${index}`}
                label={tr('Text {number}', { number: index + 1 })}
                help={PARAGRAPH_HELP}
              >
                <Input
                  id={`ce-setup-context-paragraph-${index}`}
                  type="textarea"
                  className={styles.textarea}
                  value={paragraph}
                  aria-describedby={setupHelpId(`ce-setup-context-paragraph-${index}`)}
                  maxLength={SESSION_CONTEXT_LIMITS.paragraphChars}
                  onChange={(event) =>
                    save({
                      paragraphs: context.paragraphs.map((entry, at) => (at === index ? event.target.value : entry)),
                    })
                  }
                />
              </SetupField>
            </div>
            <button
              type="button"
              className={styles.button}
              aria-label={tr('Remove text {number}', { number: index + 1 })}
              onClick={() => save({ paragraphs: context.paragraphs.filter((_entry, at) => at !== index) })}
            >
              {tr('Remove')}
            </button>
          </div>
        ))}
      {format === 'text' &&
        context.links.map((link, index) => (
          <div key={`link-${index}`} className={styles.listRow} data-testid="ce-setup-context-entry">
            <div className={styles.listRowBody}>
              <SetupField
                inline
                id={`ce-setup-context-link-url-${index}`}
                label={tr('URL {number}', { number: index + 1 })}
                help={linkUrlHelp}
              >
                <Input
                  id={`ce-setup-context-link-url-${index}`}
                  type="url"
                  value={link.url}
                  aria-describedby={setupHelpId(`ce-setup-context-link-url-${index}`)}
                  maxLength={SESSION_CONTEXT_LIMITS.urlChars}
                  invalid={!!link.url && !isHttpsUrl(link.url.trim())}
                  onChange={(event) => setLink(index, { url: event.target.value })}
                />
              </SetupField>
              {link.url && !isHttpsUrl(link.url.trim()) ? (
                <p className={styles.errorText}>{tr('Use an https:// link.')}</p>
              ) : null}
              <SetupField
                inline
                id={`ce-setup-context-link-label-${index}`}
                label={tr('Link label')}
                help={LINK_LABEL_HELP}
              >
                <Input
                  id={`ce-setup-context-link-label-${index}`}
                  value={link.label}
                  aria-describedby={setupHelpId(`ce-setup-context-link-label-${index}`)}
                  maxLength={SESSION_CONTEXT_LIMITS.labelChars}
                  onChange={(event) => setLink(index, { label: event.target.value })}
                />
              </SetupField>
            </div>
            <button
              type="button"
              className={styles.button}
              aria-label={tr('Remove link {number}', { number: index + 1 })}
              onClick={() => save({ links: context.links.filter((_entry, at) => at !== index) })}
            >
              {tr('Remove')}
            </button>
          </div>
        ))}
      {problems.length ? (
        <ul className={styles.errorText} role="alert" data-testid="ce-setup-context-problems">
          {problems.map((problem) => (
            <li key={problem.path}>
              {problem.message}
              {mode === 'create' && problem.path === 'sessionContext.title' ? (
                <button className={styles.button} type="button" onClick={() => save({ title: '' })}>
                  {tr('Remove')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
  return (
    <SetupSection
      sectionKey="context"
      title={tr('Context')}
      summary={summarizeContext(draft)}
      open={open}
      onToggle={onToggle}
      quick={
        <>
          {addRow}
          {entries}
          {/* /new: the files sit beside the row whose Add file opens their picker. */}
          {sources && fileInputId ? sources : null}
          {!sources && files.length ? (
            <p className={styles.hint} data-testid="ce-setup-context-files">
              {tr('Attach these files again after setup: {files}.', { files: files.join(', ') })}
            </p>
          ) : null}
          {publisher}
        </>
      }
    >
      {sources && !fileInputId ? (
        <>
          <h3 className={styles.subheading}>{tr('Files and links for the AI')}</h3>
          {sources}
        </>
      ) : null}
    </SetupSection>
  );
};

export const readSetupQuestions = (draft: SetupSectionProps['draft']): SetupQuestion[] =>
  asList(draft.questions).map((value) => {
    const question = asRecord(value);
    return { ...question, prompt: text(question.prompt), type: text(question.type) || 'binary' } as SetupQuestion;
  });

// Removes one draft per published question, by exact content, so an edit or an
// addition made while the upload ran stays in the draft.
export const withoutPublishedQuestions = (draftQuestions: unknown, published: SetupQuestion[]): unknown[] => {
  const left = new Map<string, number>();
  published.forEach((question) => {
    const key = JSON.stringify(question);
    left.set(key, (left.get(key) ?? 0) + 1);
  });
  const current = asList(draftQuestions);
  const readable = readSetupQuestions({ questions: current });
  return current.filter((_entry, index) => {
    const key = JSON.stringify(readable[index]);
    const count = left.get(key) ?? 0;
    if (count) left.set(key, count - 1);
    return !count;
  });
};

const splitOptions = (value: string): string[] =>
  value
    .split('\n')
    .map((entry) => entry.trim())
    .filter(Boolean);

type QuestionsProps = SetupSectionProps & {
  /** After creation: what adds the questions to the session. */
  publisher?: React.ReactNode;
  /** /new: drafts questions from the page's context. */
  onUnaddedQuestion?: (dirty: boolean) => void;
  suggest?: React.ReactNode;
};

const QUESTION_TYPE_HELP = tr(
  'How people answer: Agree or disagree, an open answer in their own words, a rating, one of several options, or a quadratic vote, where they spread a budget of votes across options.',
);
const QUESTION_PROMPT_HELP = tr(
  'One statement or question, in plain words. Add question puts it in the list below, where you can still edit it; it reaches the session after Create.',
);
const QUESTION_OPTIONS_HELP = tr('The choices people pick from, at least two, one per line.');

// Local edits and removals retain the specific row, even between identical siblings.
// Voice and form updates clone the draft, so match remaining copies by their full contents in order.
const useQuestionKeys = (source: unknown[], questions: SetupQuestion[]) => {
  const [ids] = useState(() => new WeakMap<object, number>());
  const previous = useRef<{ content: string; key: number }[]>([]);
  const focused = useRef<number>();
  const retained = new Set<number>();
  const known = source.map((item) => {
    const key = ids.get(asRecord(item));
    if (!key || retained.has(key)) return undefined;
    retained.add(key);
    return key;
  });
  const available = new Map<string, number[]>();
  let next = 0;
  for (const { key, content } of previous.current) {
    next = Math.max(next, key);
    if (retained.has(key)) continue;
    const matches = available.get(content) ?? [];
    matches.push(key);
    available.set(content, matches);
  }
  const rows = questions.map((question, index) => {
    const content = stableCanonicalSerialize(question);
    return { content, key: known[index] ?? available.get(content)?.shift() ?? 0 };
  });
  // An import can replace every object and collapse multiple identical copies into one. Prefer the active copy
  // only for a truly ambiguous clone, never when a local or voice removal identifies the surviving row.
  if (rows.length < previous.current.length && !rows.some(({ key }) => key === focused.current)) {
    const active = previous.current.find(({ key }) => key === focused.current);
    const copy = rows.findLast((row, index) => !known[index] && row.content === active?.content);
    if (active && copy) copy.key = active.key;
  }
  // A voice edit can replace the open row itself. Reuse its place only after matching every unchanged sibling.
  const matched = new Set(rows.map(({ key }) => key));
  rows.forEach((row, index) => {
    if (row.key) return;
    const prior = previous.current[index];
    row.key = rows.length === previous.current.length && !matched.has(prior.key) ? prior.key : ++next;
  });
  useLayoutEffect(() => {
    previous.current = rows;
    rows.forEach(({ key }, index) => {
      ids.set(questions[index], key);
      const original = asRecord(source[index]);
      if (!ids.has(original)) ids.set(original, key);
    });
  });
  return { rows, focused, retain: (index: number, edited: SetupQuestion) => ids.set(edited, rows[index].key) };
};

// Questions travel with a template. They're added to the session once it
// exists, as the question editor adds them, so a draft only lists them.
export const SetupQuestionsSection = ({
  draft,
  onChange,
  open,
  onToggle,
  publisher = null,
  mode,
  onUnaddedQuestion,
  suggest = null,
}: QuestionsProps) => {
  const questions = readSetupQuestions(draft);
  const { rows, focused, retain } = useQuestionKeys(asList(draft.questions), questions);
  const problem = describeQuestionProblem(questions);
  // No type is chosen at first: the new question's fields appear once one is.
  const [newType, setNewType] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newOptions, setNewOptions] = useState('');
  const [addAttempted, setAddAttempted] = useState(false);
  const [jsonDirty, setJsonDirty] = useState(false);
  const unadded = !!(newPrompt.trim() || newOptions.trim() || jsonDirty);
  useEffect(() => {
    onUnaddedQuestion?.(unadded);
  }, [unadded, onUnaddedQuestion]);
  const [jsonOpen, setJsonOpen] = useState(false);
  // Applying a voice change clones the whole draft. Reopen only for edits to the questions themselves.
  const [collapsedAt, setCollapsedAt] = useState<string | null>(null);
  const reviewOpen = collapsedAt === null;
  const review = useRef<HTMLButtonElement>(null);
  const importing = useRef(false);
  useEffect(() => {
    if (collapsedAt !== null && JSON.stringify(draft.questions) !== collapsedAt) setCollapsedAt(null);
    if (importing.current) review.current?.focus();
    importing.current = false;
  }, [draft.questions, collapsedAt]);
  const save = (next: SetupQuestion[]) => onChange(['questions'], next);
  const update = (index: number, edited: SetupQuestion) => {
    retain(index, edited);
    save(questions.map((question, at) => (at === index ? edited : question)));
  };
  const canAdd = !!newPrompt.trim() && (!setupQuestionUsesOptions(newType) || splitOptions(newOptions).length >= 2);
  const question: SetupQuestion = { prompt: newPrompt.trim(), type: newType, tags: [] };
  if (setupQuestionUsesOptions(newType)) question.options = splitOptions(newOptions);
  const addProblem = addAttempted && canAdd && !problem ? describeQuestionProblem([...questions, question]) : '';
  const add = () => {
    if (!canAdd) return;
    if (describeQuestionProblem([...questions, question])) {
      setAddAttempted(true);
      return;
    }
    save([...questions, question]);
    setAddAttempted(false);
    setNewPrompt('');
    setNewOptions('');
  };
  return (
    <SetupSection
      sectionKey="questions"
      title={tr('Questions')}
      summary={
        unadded
          ? tr('You have an unfinished question or JSON import.')
          : questions.length
            ? trPlural(questions.length, '{count} question', '{count} questions', { count: questions.length })
            : mode === 'create'
              ? tr('Optional. Add questions now or later.')
              : tr('No draft questions')
      }
      open={open}
      onToggle={onToggle}
      action={
        mode === 'create' && (
          <button
            id="ce-setup-question-json-toggle"
            type="button"
            className={styles.jsonToggle}
            aria-expanded={jsonOpen}
            aria-controls="ce-setup-question-json-panel"
            data-testid="ce-setup-question-json-toggle"
            onClick={() => setJsonOpen(!jsonOpen)}
          >
            <FontAwesomeIcon icon={jsonOpen ? faCaretUp : faCaretDown} aria-hidden="true" />
            {tr('Add questions from JSON')}
          </button>
        )
      }
      quick={
        mode === 'create' ? (
          <>
            <SetupQuestionJsonImport
              onUnaddedChange={setJsonDirty}
              open={jsonOpen}
              questions={questions}
              onAdd={(items) => {
                importing.current = true;
                save([...questions, ...items]);
                if (!open) onToggle?.();
              }}
            />
            {publisher}
          </>
        ) : (
          publisher
        )
      }
    >
      <div className={styles.field}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>{tr('New question type')}</span>
          <SetupHelp id="ce-setup-question-type" label={tr('New question type')} help={QUESTION_TYPE_HELP} />
        </div>
        <SetupQuestionTypes
          value={newType}
          onChange={(value) => {
            setNewType(value);
            if (!setupQuestionUsesOptions(value)) setNewOptions('');
          }}
          describedBy={setupHelpId('ce-setup-question-type')}
        />
      </div>
      {newType ? (
        <>
          <SetupField id="ce-setup-question-prompt" label={tr('New question')} help={QUESTION_PROMPT_HELP}>
            <Input
              id="ce-setup-question-prompt"
              type="textarea"
              value={newPrompt}
              aria-describedby={setupHelpId('ce-setup-question-prompt')}
              placeholder={tr('Write your question')}
              data-testid="ce-setup-question-prompt"
              onChange={(event) => setNewPrompt(event.target.value)}
            />
          </SetupField>
          {setupQuestionUsesOptions(newType) ? (
            <SetupField id="ce-setup-question-options" label={tr('Options, one per line')} help={QUESTION_OPTIONS_HELP}>
              <Input
                id="ce-setup-question-options"
                type="textarea"
                value={newOptions}
                aria-describedby={setupHelpId('ce-setup-question-options')}
                onChange={(event) => setNewOptions(event.target.value)}
              />
            </SetupField>
          ) : null}
          <div className={styles.buttonRow}>
            <button
              type="button"
              className={`${styles.button} ${styles.primaryButton}`}
              disabled={!canAdd}
              data-testid="ce-setup-question-add"
              onClick={add}
            >
              {tr('Add question')}
            </button>
          </div>
          {addProblem && (
            <p className={styles.errorText} role="alert">
              {addProblem}
            </p>
          )}
        </>
      ) : null}
      {suggest}
      {questions.length > 0 && (
        <section aria-labelledby="ce-setup-suggested-title" className={styles.suggestedQuestions}>
          <button
            type="button"
            id="ce-setup-suggested-title"
            data-testid="ce-setup-suggested-toggle"
            ref={review}
            className={styles.reviewToggle}
            aria-expanded={reviewOpen}
            aria-controls="ce-setup-suggested-list"
            onClick={() => setCollapsedAt(reviewOpen ? JSON.stringify(draft.questions) : null)}
          >
            <FontAwesomeIcon icon={reviewOpen ? faCaretUp : faCaretDown} aria-hidden="true" />
            {tr('Suggested questions')} ({questions.length})
          </button>
          {problem && (
            <p className={styles.errorText} role="alert">
              {problem}
            </p>
          )}
          <div hidden={!reviewOpen} id="ce-setup-suggested-list">
            {questions.map((question, index) => (
              <article
                key={rows[index].key}
                onFocusCapture={() => {
                  focused.current = rows[index].key;
                }}
                aria-label={tr('Question {number}', { number: index + 1 })}
                className={styles.draftQuestion}
                data-testid="ce-setup-question"
              >
                <InterviewSuggestedQuestionPrompt
                  prompt={question.prompt}
                  type={question.type}
                  options={question.options}
                  singleSelect={question.singleSelect}
                  scale={question.scale}
                  voiceCredits={question.voiceCredits}
                  onChange={(prompt) => update(index, { ...question, prompt })}
                  actions={
                    <button
                      type="button"
                      className={reviewStyles.removeQuestionButton}
                      aria-label={tr('Remove question {number}', { number: index + 1 })}
                      onClick={() => save(questions.filter((_entry, at) => at !== index))}
                    >
                      <FontAwesomeIcon icon={faTimes} />
                    </button>
                  }
                  editor={
                    <SetupQuestionEditor
                      question={question}
                      number={index + 1}
                      onChange={(edited) => update(index, edited)}
                    />
                  }
                />
              </article>
            ))}
          </div>
        </section>
      )}
    </SetupSection>
  );
};

const toLocalDateTime = (value: unknown): string => {
  const raw = text(value).trim();
  const parsed = raw ? new Date(raw) : null;
  return parsed && Number.isFinite(parsed.getTime())
    ? new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    : raw;
};

const GROUP_CREATION_HELP = tr(
  'Anyone in the session: every signed-in participant can start a group for others to join. Admins only: only admins start groups, and participants join them.',
);
export const summarizeGroups = (draft: SetupSectionProps['draft'], toCreate = 0): string =>
  [
    normalizeGroupCreationPolicy(draft.groupCreationPolicy, DEFAULT_NEW_SESSION_GROUP_CREATION_POLICY) === 'admin_only'
      ? tr('Admins create groups')
      : tr('Anyone creates groups'),
    toCreate ? trPlural(toCreate, '{count} group to create', '{count} groups to create', { count: toCreate }) : '',
  ]
    .filter(Boolean)
    .join(' · ');

type GroupsProps = SetupSectionProps & {
  /** The group size limit applies only to Worker-hosted sessions. */
  workerHosted: boolean;
  /** False when the session's Worker predates group join choices, which brought the ceiling. */
  groupCeilingSupported?: boolean;
  /** /new on a Session Worker: the groups Create makes, and how many there are. */
  toCreate?: React.ReactNode;
  toCreateCount?: number;
};

// Groups and the rules for making them. A decentralized session's SBT groups stay under Access and identity.
export const SetupGroupsSection = ({
  draft,
  onChange,
  open,
  onToggle,
  workerHosted,
  groupCeilingSupported = true,
  toCreate = null,
  toCreateCount = 0,
}: GroupsProps) => (
  <SetupSection
    sectionKey="groups"
    title={tr('Groups')}
    summary={summarizeGroups(draft, toCreateCount)}
    open={open}
    onToggle={onToggle}
  >
    {toCreate}
    <SetupField id="ce-setup-group-creation" label={tr('Who can create groups')} help={GROUP_CREATION_HELP} inline>
      <Input
        id="ce-setup-group-creation"
        type="select"
        value={normalizeGroupCreationPolicy(draft.groupCreationPolicy, DEFAULT_NEW_SESSION_GROUP_CREATION_POLICY)}
        aria-describedby={setupHelpId('ce-setup-group-creation')}
        data-testid={E2E_TESTIDS.WIZARD_GROUP_CREATION_POLICY}
        onChange={(event) => onChange(['groupCreationPolicy'], event.target.value)}
      >
        <option value="participants">{tr('Anyone in the session')}</option>
        <option value="admin_only">{tr('Admins only')}</option>
      </Input>
    </SetupField>
    <SetupField
      inline
      id="ce-setup-group-tags"
      label={tr('Group tags')}
      help={tr('Suggested when someone creates a group. Separate with commas.')}
    >
      <Input
        id="ce-setup-group-tags"
        value={text(draft.defaultGroupTags)}
        aria-describedby={setupHelpId('ce-setup-group-tags')}
        onChange={(event) => onChange(['defaultGroupTags'], event.target.value)}
      />
    </SetupField>
    {workerHosted && groupCeilingSupported ? (
      <SetupField
        id="ce-setup-group-member-ceiling"
        inline
        label={tr('Most members in a group')}
        help={tr('The largest any group may be, up to {maxSize}. Leave blank for no limit.', {
          maxSize: WORKER_GROUP_MEMBER_CEILING_MAX.toLocaleString(displayLocale('en-US')),
        })}
      >
        <Input
          id="ce-setup-group-member-ceiling"
          type="number"
          min="1"
          max={WORKER_GROUP_MEMBER_CEILING_MAX}
          step="1"
          placeholder={tr('Unlimited')}
          value={text(draft.groupMemberCeiling)}
          aria-describedby={setupHelpId('ce-setup-group-member-ceiling')}
          onChange={(event) => onChange(['groupMemberCeiling'], event.target.value)}
        />
      </SetupField>
    ) : null}
  </SetupSection>
);

export const summarizeParticipation = (draft: SetupSectionProps['draft']): string => {
  const interview = draft.interviewModeEnabled !== false;
  const endsAt = text(draft.sessionEndsAt).trim();
  const ends =
    endsAt && Number.isFinite(new Date(endsAt).getTime())
      ? tr('ends {time}', { time: new Date(endsAt).toLocaleString(displayLocale()) })
      : '';
  return [interview ? tr('Voice interviews and AI prefill on') : tr('Voice interviews off'), ends]
    .filter(Boolean)
    .join(' · ');
};

// Whether the session's admins may enter answers that were given somewhere else, each marked with where it
// came from. In setup and in settings; off unless ticked.
export const ManualInputChoice = ({
  id,
  draft,
  onChange,
}: Pick<SetupSectionProps, 'draft' | 'onChange'> & { id: string }) => (
  <SetupCheck
    id={id}
    label={tr('Manual input')}
    help={tr(
      'Admins can import answers from a post using a separate command-line tool. Each answer links to its source.',
    )}
    checked={draft.manualInputEnabled === true}
    testId={id}
    onChange={(checked) => onChange(['manualInputEnabled'], checked)}
  />
);

type ParticipationProps = SetupSectionProps & {
  /** End times and instructions for AI agents apply only to Worker-hosted sessions. */
  workerHosted: boolean;
  /** /new: true when the session's Worker takes manual input. Settings has its own switch and leaves this out. */
  manualInputSupported?: boolean;
  /** False when the session's Worker predates keeping AI draft text for admins. */
  draftTextSupported?: boolean;
  /** False when the session's Worker would refuse the note on where research data goes. */
  dataNoteSupported?: boolean;
  /** False when the session's Worker would refuse gpt-live-1.1 as the interview voice model. */
  gptLive11Supported?: boolean | null;
  modelInAi?: boolean;
  /** True when the session's Worker takes the voice context setting; /new leaves it at its default, off. */
  voiceContextSupported?: boolean | null;
  /** True when the session's Worker takes the question order setting; /new leaves it at its default, newest. */
  questionOrderSupported?: boolean | null;
  researchSupported?: boolean | null;
};

export const SetupParticipationSection = ({
  draft,
  onChange,
  open,
  onToggle,
  mode,
  workerHosted,
  manualInputSupported = false,
  draftTextSupported,
  dataNoteSupported = true,
  gptLive11Supported = true,
  modelInAi = mode === 'create',
  voiceContextSupported = mode === 'create' ? true : null,
  questionOrderSupported = mode === 'create' ? true : null,
  researchSupported = mode === 'create',
}: ParticipationProps) => (
  <SetupSection
    sectionKey="participation"
    title={tr('Participation')}
    summary={summarizeParticipation(draft)}
    open={open}
    onToggle={onToggle}
  >
    <SetupCheck
      id="ce-setup-interviews"
      label={tr('Voice interviews and AI prefill')}
      help={tr(
        'People can answer by voice interview, record a group conversation, or prefill answers with their own AI. Voice uses OpenAI.',
      )}
      checked={draft.interviewModeEnabled !== false}
      testId="ce-setup-interviews"
      onChange={(checked) => onChange(['interviewModeEnabled'], checked)}
    />
    {draft.interviewModeEnabled !== false ? (
      <InterviewSettingsFields
        value={draft.interviewMode}
        onChange={(value) => onChange(['interviewMode'], value)}
        steeringElsewhere
        modelInAi={modelInAi}
        draftTextUnavailable={
          !workerHosted ? DRAFT_TEXT_NEEDS_WORKER : draftTextSupported === false ? DRAFT_TEXT_NEEDS_NEWER_WORKER : ''
        }
        dataNoteSupported={dataNoteSupported}
        gptLive11Supported={gptLive11Supported}
        voiceContextSupported={voiceContextSupported}
        questionOrderSupported={questionOrderSupported}
        researchSupported={researchSupported}
      />
    ) : null}
    {workerHosted ? (
      <>
        <SetupField
          id="ce-setup-ends-at"
          label={tr('End time')}
          help={tr('Optional. Answers and group changes stop at this time; results stay readable.')}
          inline
        >
          <Input
            id="ce-setup-ends-at"
            type="datetime-local"
            value={toLocalDateTime(draft.sessionEndsAt)}
            aria-describedby={setupHelpId('ce-setup-ends-at')}
            data-testid={E2E_TESTIDS.WIZARD_SESSION_ENDS_AT}
            onChange={(event) => onChange(['sessionEndsAt'], event.target.value)}
          />
        </SetupField>
        {/* /new only: Settings has its own switch. A box ticked before the Worker changed stays, so it can be unticked. */}
        {mode === 'create' && (manualInputSupported || draft.manualInputEnabled === true) ? (
          <ManualInputChoice id="ce-setup-manual-input" draft={draft} onChange={onChange} />
        ) : null}
      </>
    ) : null}
  </SetupSection>
);
