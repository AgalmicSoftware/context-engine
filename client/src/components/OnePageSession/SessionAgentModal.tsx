/** @file SessionAgentModal.tsx: asks the Session Agent, sets whether it may use what you gave, and gives the prompt for your own AI agent. */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faChevronDown, faChevronUp, faCopy } from '@fortawesome/free-solid-svg-icons';
import { Modal, ModalBody, ModalHeader } from 'reactstrap';

import { SESSION_AGENT_LIMITS } from '@ce-shared/sessionAgent.mjs';
import { dictationNeedsSignIn, dictationOffered, sessionEnded } from '../../domains/worker/sessionDictationPorts';
import SessionAgentHelp from './SessionAgentHelp';
import { SESSION_AGENT_README_URL } from './SessionAgentNotice';
import SessionAgentUseOption from './SessionAgentUseOption';
import { buildQuestionRoutePath } from '../../utilities/survey/questionRouting.js';
import { isKnownSessionWorker } from '../../utilities/session/knownSessionsFile';
import { buildWorkerSessionPath } from '../../utilities/worker/workerGroupRoutes.js';
import { buildPublicRoute } from '../../utilities/ui/publicUrl.js';
import { copyText, selectText } from '../../utilities/ui/copyText';
import { readWorkerCapabilities } from '../../utilities/worker/workerCapabilities';
import SessionDictation from './SessionDictation';
import ElapsedLoadingLabel from '../Shared/ElapsedLoadingLabel';
import { useWaitSeconds } from '../SurveyTool/useWaitSeconds';
import {
  KAMI_GLOSSARY_URL,
  SESSION_AGENT_ABOUT,
  SESSION_AGENT_KAMI,
  sessionAgentFullerAnswersNote,
} from './sessionAgentWording';
import {
  ANSWER_FIRST,
  askSessionAgent,
  readSessionAgentStatus,
  sessionAgentWorkerUrl,
  type SessionAgentReply,
  type SessionAgentRequestOptions,
  type SessionAgentSource,
  type SessionAgentStatus,
} from './sessionAgentRequests';
import styles from './SessionAgentModal.module.scss';
import SessionAgentAnswer from './SessionAgentAnswer';
import { displayLocale, tr, trPlural } from '../../utilities/i18n/translate';

type Props = SessionAgentRequestOptions & {
  onClose: () => void;
  /** Opens the page's Results; left out where the page has none to open. */
  onOpenResults?: () => void;
  /** Opens the log-in dialog, for a visitor who must sign in before asking. */
  onSignIn?: () => void;
};

// What the "?" by the title says: the Session Agent in general, then, for someone it answers, their own access and
// how long a response may be, then what a Kami is. Its links follow.
const aboutText = (status: SessionAgentStatus | null, sessionConfig: unknown): string[] => {
  const style = status?.on && !status.closed ? status.answers : null;
  if (!status || !style) return [SESSION_AGENT_ABOUT, SESSION_AGENT_KAMI];
  // Whole sentences, so each language can make "General" or "Detailed" agree with its noun.
  const yours = {
    admin: {
      general: tr('As an admin, you get General responses.'),
      detailed: tr('As an admin, you get Detailed responses.'),
    },
    signedOut: {
      general: tr('Not signed in, you get General responses.'),
      detailed: tr('Not signed in, you get Detailed responses.'),
    },
    signedIn: { general: tr('You get General responses.'), detailed: tr('You get Detailed responses.') },
  }[status.audience === 'admin' ? 'admin' : status.signedOut ? 'signedOut' : 'signedIn'][style];
  const fuller = style === 'general' ? ` ${sessionAgentFullerAnswersNote(sessionConfig, status.signedOut)}` : '';
  return [
    SESSION_AGENT_ABOUT,
    yours + fuller,
    tr('Responses are at most {count} words.', { count: number(SESSION_AGENT_LIMITS.answerWords) }),
    SESSION_AGENT_KAMI,
  ];
};
const ABOUT_LINKS = [
  { href: KAMI_GLOSSARY_URL, text: tr('What is a Kami?') },
  { href: SESSION_AGENT_README_URL, text: tr('How the Session Agent works') },
];

const STORE_HELP = tr(
  'This question and its response will be kept in this session’s records, available to its organisers, and may be exported. Untick it to keep this one out.',
);
// The box starts ticked, and a chat is stored without the asker's address unless they choose it.
const STORE_TO_START = true;
const ADDRESS_TO_START = false;

const CLOSED = {
  session_ended: tr('This session has ended, so the Session Agent no longer responds.'),
  ai_disabled: tr('AI is turned off for this session, so the Session Agent isn’t responding.'),
};

const errorText = (error: unknown) =>
  (error instanceof Error && error.message) || tr('Something went wrong. Try again.');

const number = (value: number) => value.toLocaleString(displayLocale('en-US'));

const SECONDS_PER_MINUTE = 60;
// How often a screen reader hears that an answer is still coming; the count on screen moves every second.
const SAY_WAIT_EVERY_SECONDS = 30;

// The wait in words, for a screen reader, which would read the button's "1:30" as a time of day.
const waitWords = (seconds: number) => {
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const rest = seconds % SECONDS_PER_MINUTE;
  return [
    minutes ? trPlural(minutes, '{count} minute', '{count} minutes', { count: number(minutes) }) : '',
    rest ? trPlural(rest, '{count} second', '{count} seconds', { count: number(rest) }) : '',
  ]
    .filter(Boolean)
    .join(' ');
};

// What the Worker read for the answer, so a reader can tell General from Detailed.
const drewOn = ({ context, results, answers }: SessionAgentReply['read']) => {
  const [first, second, third] = [
    context ? trPlural(context, '{count} item of context', '{count} items of context', { count: number(context) }) : '',
    results ? tr('the results') : '',
    answers
      ? trPlural(answers, '{count} answer from members', '{count} answers from members', { count: number(answers) })
      : '',
  ].filter(Boolean);
  if (third) return tr('Drew on {first}, {second} and {third}.', { first, second, third });
  if (second) return tr('Drew on {first} and {second}.', { first, second });
  if (first) return tr('Drew on {first}.', { first });
  return tr('Nothing in this session could be read for this response.');
};

const SOURCE_KIND = {
  'session-link': tr('link in the session’s context'),
  'session-note': tr('the session’s context'),
  link: tr('link'),
  file: tr('file'),
};

// One item the answer read: a link when it has a web address, and what kind of item it is.
const Source = ({ source }: { source: SessionAgentSource }) => (
  <li>
    {source.url ? (
      <a href={source.url} target="_blank" rel="noopener noreferrer" className={styles.link}>
        {source.title}
      </a>
    ) : (
      source.title
    )}{' '}
    <span className={styles.hint}>
      ({source.readByAi ? tr('PDF, as the session’s AI read it') : SOURCE_KIND[source.kind]})
    </span>
  </li>
);

const Help = (props: Omit<React.ComponentProps<typeof SessionAgentHelp>, 'className'>) => (
  <SessionAgentHelp {...props} className={styles.helpLink} />
);

// How long the copy icon shows a tick once the prompt is copied.
const COPIED_FOR_MS = 2000;

// The session's link for the MCP, on the Worker the dialog asks. A session the site lists on that Worker opens from
// its plain link; any other needs the Worker named, since the MCP reads a link without one as a listed session or an
// on-chain one. A Worker address the link can't carry gives null: a plain link would find the wrong session or none.
const agentSessionLink = (sessionSlug: string, workerUrl: string): string | null => {
  if (isKnownSessionWorker({ workerUrl, sessionSlug })) {
    return window.location.origin + buildPublicRoute(`/session/${encodeURIComponent(sessionSlug)}`);
  }
  const path = buildWorkerSessionPath({ sessionSlug, workerUrl });
  return path.includes('worker=') ? window.location.origin + path : null;
};

/**
 * What a person copies for their own AI agent, so that it answers questions about this session with its own
 * model: it reads the questions and the answers it may read through the MCP, at the person's cost and not the
 * session's. It carries no key and no question, and the agent reads as its own account, as `mcp/README.md`
 * sets it up. It is told not to ask the Session Agent, which runs on the session's key. Kept in this file,
 * which loads only with the dialog.
 *
 * That reading needs a Worker that lists `session_answers_pull`. On one that does not (`pull` false), the agent
 * could read nothing, so the prompt is the earlier one, which asks the session's own Session Agent.
 */
const sessionAgentAgentPrompt = (sessionLink: string, pull: boolean): string =>
  'Add the Context Engine MCP server (npx -y --prefer-online @agalmic/contextengine@latest). ' + // i18n-ignore: AI prompt
  (pull ? pullPrompt(sessionLink) : askPrompt(sessionLink));
const askPrompt = (sessionLink: string): string =>
  `Then use join_session with ${sessionLink} and ask this session's Session Agent with ask_session_agent.`; // i18n-ignore: AI prompt
const pullPrompt = (sessionLink: string): string =>
  // i18n-ignore: AI prompt
  `Then use join_session with ${sessionLink}. To answer my questions about this session, call list_questions with filter all, ` +
  'pull the answers you need with get_session_data (pass questionIds) and reason over them yourself. ' + // i18n-ignore: AI prompt
  'Do not call ask_session_agent: it runs on the session’s AI key. ' + // i18n-ignore: AI prompt
  'If get_session_data is not available, or gives only your own answers, tell me so and stop.'; // i18n-ignore: AI prompt

/**
 * The prompt a person gives their own AI agent to work over this session: the whole block copies it, and its icon
 * shows a tick for a moment. Copying the prompt sends nothing anywhere. Where copying is refused, the words are
 * selected to copy by hand, and a click that ends a selection of some of them leaves that selection be.
 */
const AgentPrompt = ({ id, options }: { id: string; options: SessionAgentRequestOptions }) => {
  const [copied, setCopied] = useState<'' | 'copied' | 'refused'>('');
  // Each copy restarts the tick's time.
  const [copies, setCopies] = useState(0);
  // The Worker the dialog asks: '' while it is read, null when it can't be.
  const [workerUrl, setWorkerUrl] = useState<string | null>('');
  // Whether that Worker gives answers as data; one that doesn't say, or can't be asked, counts as not.
  const [pull, setPull] = useState(false);
  const words = useRef<HTMLSpanElement>(null);
  // Read when the Worker is looked up, so a config object rebuilt on each render looks nothing up again.
  const asked = useRef(options);
  asked.current = options;
  const { sessionSlug, account } = options;
  useEffect(() => {
    let active = true;
    sessionAgentWorkerUrl(asked.current)
      .then(async (url) => {
        const offers = url ? (await readWorkerCapabilities(url, sessionSlug)).features : [];
        if (!active) return;
        setPull(offers.includes('session_answers_pull'));
        setWorkerUrl(url || null);
      })
      .catch(() => active && setWorkerUrl(null));
    return () => {
      active = false;
    };
  }, [sessionSlug, account]);
  useEffect(() => {
    if (copied !== 'copied') return undefined;
    const timer = setTimeout(() => setCopied(''), COPIED_FOR_MS);
    return () => clearTimeout(timer);
  }, [copied, copies]);
  if (workerUrl === '') return null;
  const link = workerUrl && agentSessionLink(sessionSlug, workerUrl);
  if (!link) {
    return (
      <p id={id} className={styles.hint} data-testid="ce-session-agent-agent">
        {tr('This session’s Worker couldn’t be read, so there’s no prompt to copy. Close this and try again.')}
      </p>
    );
  }
  const prompt = sessionAgentAgentPrompt(link, pull);
  // A click that ends a selection of some of the words leaves it be; Enter or Space always copies.
  const copy = (fromClick: boolean) => {
    const selection = window.getSelection();
    if (fromClick && selection && !selection.isCollapsed && words.current?.contains(selection.anchorNode)) return;
    // Emptied first, so a second "Copied." is heard too.
    setCopied('');
    void copyText(prompt).then((done) => {
      setCopied(done ? 'copied' : 'refused');
      if (done) setCopies((n) => n + 1);
      else selectText(words.current);
    });
  };
  return (
    <div id={id} className={styles.agent} data-testid="ce-session-agent-agent">
      <p className={styles.agentHeading}>{tr('Paste this into your AI agent:')}</p>
      <div className={styles.prompt}>
        <div
          role="button"
          tabIndex={0}
          className={styles.promptButton}
          data-ce-control-appearance="frameless"
          aria-label={tr('Copy prompt')}
          aria-describedby={`${id}-prompt`}
          data-testid="ce-session-agent-prompt"
          onClick={() => copy(true)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            copy(false);
          }}
        >
          <span id={`${id}-prompt`} ref={words} className={styles.promptText}>
            {prompt}
          </span>
          <FontAwesomeIcon
            icon={copied === 'copied' ? faCheck : faCopy}
            className={styles.copyIcon}
            aria-hidden="true"
          />
        </div>
      </div>
      <p className={copied === 'refused' ? styles.hint : styles.srOnly} role="status">
        {copied === 'copied'
          ? tr('Copied.')
          : copied === 'refused'
            ? tr('Copying isn’t allowed here. The prompt is selected: copy it by hand.')
            : ''}
      </p>
      <p className={styles.hint}>{tr('No key is in this prompt.')}</p>
    </div>
  );
};

// The dialog shows only the latest answer. A chat is kept only where the
// session stores chats and the asker leaves "Store this chat" ticked.
export default function SessionAgentModal({
  sessionSlug,
  sessionConfig,
  account,
  onClose,
  onOpenResults,
  onSignIn,
}: Props) {
  const baseId = `ce-session-agent-${useId().replace(/:/g, '')}`;
  const options = { sessionSlug, sessionConfig, account };
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<SessionAgentStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [reply, setReply] = useState<SessionAgentReply | null>(null);
  const [askError, setAskError] = useState('');
  // How long the answer being asked for has taken; 0 when none is.
  const waited = useWaitSeconds(asking ? 'answer' : '');
  const said = waited - (waited % SAY_WAIT_EVERY_SECONDS);
  const [store, setStore] = useState(STORE_TO_START);
  const [withAddress, setWithAddress] = useState(ADDRESS_TO_START);
  // Whether the session writes this person's speech down, as for an answer: asked once they may ask.
  const [speech, setSpeech] = useState<boolean | null>(null);
  // A visitor the session writes no speech down for, though it would once they sign in.
  const [speechAfterSignIn, setSpeechAfterSignIn] = useState(false);
  const [listening, setListening] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  // Spoken words that didn't fit under the question's limit.
  const [cut, setCut] = useState(false);
  // What is in the box now: words are written down after a wait, during which more may be typed.
  const typed = useRef(question);
  typed.current = question;
  // Whose dialog is on screen. When someone else signs in it starts afresh, and
  // a word that lands for the person before is not shown as theirs.
  const person = `${sessionSlug}\n${account}`;
  const shownFor = useRef(person);

  // A recheck keeps what was shown until the answer comes, so the form stays put.
  useEffect(() => {
    let active = true;
    if (shownFor.current !== person) {
      shownFor.current = person;
      setStatus(null);
      setReply(null);
      // What the person before typed and chose is theirs: the next starts as anyone does.
      setQuestion('');
      setSpeech(null);
      setSpeechAfterSignIn(false);
      setCut(false);
      setStore(STORE_TO_START);
      setWithAddress(ADDRESS_TO_START);
    }
    setStatusError('');
    readSessionAgentStatus({ sessionSlug, sessionConfig, account })
      .then((next) => active && setStatus(next))
      .catch((error) => active && setStatusError(errorText(error)));
    return () => {
      active = false;
    };
  }, [sessionSlug, sessionConfig, account, attempt, person]);

  const mayAsk = !!status?.on && !status.closed && !!status.answers;
  useEffect(() => {
    if (!mayAsk || speech !== null) return undefined;
    let active = true;
    const asker = { sessionSlug, sessionConfig, account };
    void dictationOffered(asker).then(async (offered) => {
      // A Worker that couldn't be read gives null, so the next check asks again.
      if (offered === null) return;
      // Both answers before either is set: setting the first ends this check.
      const afterSignIn = !offered && (await dictationNeedsSignIn(asker));
      if (!active || shownFor.current !== person) return;
      setSpeech(offered);
      setSpeechAfterSignIn(afterSignIn);
    });
    return () => {
      active = false;
    };
  }, [mayAsk, speech, sessionSlug, sessionConfig, account, person]);

  // Spoken words join the end of what is there, as in an answer, up to the question's limit.
  const addWords = useCallback((words: string) => {
    const spoken = words.trim();
    if (!spoken) return;
    const base = typed.current.trimEnd();
    const joined = `${base}${base ? ' ' : ''}${spoken}`;
    setQuestion(joined.slice(0, SESSION_AGENT_LIMITS.questionChars));
    setCut(joined.length > SESSION_AGENT_LIMITS.questionChars);
  }, []);

  // Asked when the dialog opened; a session that has ended since writes no more speech down.
  const microphone = speech === true && !sessionEnded(sessionConfig);
  const hasAddress = status?.unattributed != null;
  const ask = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!question.trim() || asking || listening) return;
    setAsking(true);
    setAskError('');
    try {
      // Only someone signed in with an address has one to store.
      const keep = store
        ? { attribution: withAddress && hasAddress ? ('address' as const) : ('anonymous' as const) }
        : null;
      setReply(
        status?.recording
          ? await askSessionAgent(question.trim(), options, keep)
          : await askSessionAgent(question.trim(), options),
      );
    } catch (error) {
      setReply(null);
      setAskError(errorText(error));
    } finally {
      setAsking(false);
    }
  };

  const style = status?.answers;
  let body: React.ReactNode;
  if (statusError) {
    body = (
      <>
        <p className={styles.error} role="alert">
          {statusError}
        </p>
        <div>
          <button type="button" className={styles.ask} onClick={() => setAttempt((value) => value + 1)}>
            {tr('Try again')}
          </button>
        </div>
      </>
    );
  } else if (!status) {
    body = <p className={styles.hint}>{tr('Checking…')}</p>;
  } else if (!status.on) {
    body = <p>{tr('An admin has turned the Session Agent off.')}</p>;
  } else if (status.closed) {
    body = (
      <>
        <p>{CLOSED[status.closed]}</p>
      </>
    );
  } else if (!style) {
    body = (
      <>
        <p>
          {status.signedOut
            ? tr('Sign in to ask the Session Agent.')
            : status.answerFirst
              ? ANSWER_FIRST()
              : tr('The Session Agent isn’t open to you in this session.')}
        </p>
        {status.signedOut && onSignIn ? (
          <div>
            <button type="button" className={styles.ask} data-testid="ce-session-agent-sign-in" onClick={onSignIn}>
              {tr('Log in')}
            </button>
          </div>
        ) : null}
      </>
    );
  } else {
    body = (
      <>
        <form className={styles.form} onSubmit={ask}>
          {/* The microphone shows on the box's left, as in the answer field; the box comes first for the keyboard. */}
          <div className={styles.questionRow}>
            <textarea
              id={`${baseId}-question`}
              className={`form-control ${styles.question}`}
              value={question}
              maxLength={SESSION_AGENT_LIMITS.questionChars}
              rows={3}
              aria-label={tr('Your question')}
              placeholder={tr('Your question')}
              data-testid="ce-session-agent-question"
              onChange={(event) => {
                setQuestion(event.target.value);
                setCut(false);
              }}
            />
            {microphone ? (
              <SessionDictation
                options={{ sessionSlug, sessionConfig, account }}
                onWords={addWords}
                onBusy={setListening}
                testId="ce-session-agent-mic"
              />
            ) : null}
          </div>
          {cut ? (
            <p className={styles.hint} role="status">
              {tr('The end of what you said didn’t fit in {count} characters.', {
                count: number(SESSION_AGENT_LIMITS.questionChars),
              })}
            </p>
          ) : null}
          {speech === false && speechAfterSignIn ? (
            <p className={styles.hint}>{tr('Sign in to ask by voice.')}</p>
          ) : null}
          <div className={styles.row}>
            {status.recording ? (
              // What to keep of this chat, on one line: the address choice only while it is to be stored.
              <div className={styles.keep} data-testid="ce-session-agent-keep">
                <span className={styles.switchRow}>
                  <label htmlFor={`${baseId}-store`}>
                    <input
                      id={`${baseId}-store`}
                      type="checkbox"
                      checked={store}
                      data-testid="ce-session-agent-store"
                      onChange={(event) => setStore(event.target.checked)}
                    />
                    {tr('Store this chat')}
                  </label>
                  <Help id={`${baseId}-store-help`} label={tr('About storing this chat')} text={STORE_HELP} />
                </span>
                {store && hasAddress ? (
                  <fieldset className={styles.choice}>
                    <legend className={styles.srOnly}>{tr('Store it with')}</legend>
                    <label>
                      <input
                        type="radio"
                        name={`${baseId}-identity`}
                        checked={!withAddress}
                        onChange={() => setWithAddress(false)}
                      />
                      {tr('No address')}
                    </label>
                    <label>
                      <input
                        type="radio"
                        name={`${baseId}-identity`}
                        checked={withAddress}
                        onChange={() => setWithAddress(true)}
                      />
                      {tr('My address')}
                    </label>
                  </fieldset>
                ) : null}
              </div>
            ) : (
              <p className={styles.hint}>{tr('Questions and responses aren’t kept.')}</p>
            )}
            <button
              type="submit"
              className={styles.ask}
              disabled={asking || listening || !question.trim()}
              data-testid="ce-session-agent-ask"
            >
              {/* The count is seen, not heard: the button keeps its name, and the status below speaks now and then. */}
              {asking ? <ElapsedLoadingLabel label={tr('Asking…')} /> : tr('Ask')}
            </button>
          </div>
        </form>
        <p className={styles.srOnly} role="status">
          {asking && said ? tr('Still waiting for the response: {wait}.', { wait: waitWords(said) }) : ''}
        </p>
        {askError ? (
          <p className={styles.error} role="alert">
            {askError}
          </p>
        ) : null}
        <div aria-live="polite">
          {reply ? (
            <div className={styles.answer} data-testid="ce-session-agent-answer">
              <SessionAgentAnswer text={reply.answer} />
              {reply.sources?.length ? (
                <details className={styles.sources} data-testid="ce-session-agent-sources">
                  <summary className={styles.hint}>{drewOn(reply.read)}</summary>
                  <p className={styles.hint}>{tr('The context it read, which you may read too:')}</p>
                  <ul>
                    {reply.sources.map((source, index) => (
                      // The same item can be added twice, so its place is its key.
                      <Source key={index} source={source} />
                    ))}
                  </ul>
                </details>
              ) : (
                <p className={styles.hint}>{drewOn(reply.read)}</p>
              )}
              {reply.questions.length ? (
                <div className={styles.sources} data-testid="ce-session-agent-questions">
                  <p className={styles.hint}>
                    {tr('Session questions related to what you asked:')}
                    <Help
                      id={`${baseId}-questions-help`}
                      label={tr('Where these questions come from')}
                      text={
                        reply.questionsFrom === 'results'
                          ? tr(
                              'The session’s questions, among those the session’s results cite, most related to your question.',
                            )
                          : tr(
                              'The session’s questions, among those whose answers the Session Agent read, most related to your question.',
                            )
                      }
                    />
                  </p>
                  <ul>
                    {reply.questions.map(({ id, question: prompt }) => (
                      <li key={id}>
                        <a
                          // The route helper names the session, and its Worker where a fresh browser needs it.
                          href={buildPublicRoute(buildQuestionRoutePath(id, { sessionSlug }))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.link}
                        >
                          {prompt}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {reply.read.results && onOpenResults ? (
                <p>
                  <button
                    type="button"
                    className={styles.link}
                    data-ce-control-appearance="frameless"
                    data-testid="ce-session-agent-open-results"
                    onClick={() => {
                      onClose();
                      onOpenResults();
                    }}
                  >
                    {tr('Open Results')}
                  </button>
                </p>
              ) : null}
              {reply.stored ? <p className={styles.hint}>{tr('This chat was stored.')}</p> : null}
              {reply.note ? <p className={styles.hint}>{reply.note}</p> : null}
            </div>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <Modal
      isOpen
      toggle={onClose}
      centered
      className={styles.dialog}
      contentClassName={styles.content}
      labelledBy={`${baseId}-title`}
    >
      {/* Not a heading: the "?" opens its words and links inline, which a heading would read as its name. */}
      <ModalHeader toggle={onClose} className={styles.header} tag="div">
        {/* i18n-ignore: product name */}
        <span id={`${baseId}-title`}>Session Agent</span>
        {/* For everyone, signed in or not, since the robot by the session's title opens this dialog. */}
        <Help
          id={`${baseId}-about`}
          label={tr('About the Session Agent')}
          text={aboutText(status, sessionConfig)}
          links={ABOUT_LINKS}
        />
        {mayAsk && style ? (
          <span className={styles.badge} data-testid="ce-session-agent-access">
            {style === 'detailed' ? tr('Access: Detailed responses') : tr('Access: General responses')}
          </span>
        ) : null}
      </ModalHeader>
      <ModalBody className={styles.body} data-testid="ce-session-agent">
        {body}
        {/* The same switch as the Context section's, for someone signed in, and the prompt for their own agent. */}
        {status?.on && ((account && !status.signedOut) || mayAsk) ? (
          <div className={styles.footer}>
            {account && !status.signedOut ? (
              <SessionAgentUseOption
                sessionSlug={sessionSlug}
                sessionConfig={sessionConfig}
                account={account}
                inDialog={{ status }}
              />
            ) : null}
            {mayAsk ? (
              <button
                type="button"
                className={`${styles.link} ${styles.agentToggle}`}
                aria-expanded={agentOpen}
                aria-controls={`${baseId}-agent`}
                data-ce-control-appearance="frameless"
                data-testid="ce-session-agent-agent-toggle"
                onClick={() => setAgentOpen((open) => !open)}
              >
                {tr('Use with an agent')}{' '}
                <FontAwesomeIcon icon={agentOpen ? faChevronUp : faChevronDown} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : null}
        {mayAsk && agentOpen ? (
          <AgentPrompt id={`${baseId}-agent`} options={{ sessionSlug, sessionConfig, account }} />
        ) : null}
      </ModalBody>
    </Modal>
  );
}
