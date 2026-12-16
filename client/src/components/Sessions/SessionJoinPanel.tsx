import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { UncontrolledTooltip } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCopy, faExternalLinkAlt, faQuestionCircle } from '@fortawesome/free-solid-svg-icons';
import { getCorsProxyUrlOrThrow } from '../../utilities/worker/corsProxy.js';
import { claimsWorkerCanonicalAuthority } from '../../utilities/session/sessionCapabilityProjection';
import { buildGroupRecorderLink, normalizeShareableWorkerOrigin } from './sessionWizardUrlSupport';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { copyText } from '../../utilities/ui/copyText';
import { buildExternalInterviewKickoff } from '../SurveyTool/sessionInterview';
import {
  InterviewCatalogSignInError,
  readInterviewKickoffCatalog,
} from '../SurveyTool/sessionInterviewCatalogValidation';
import styles from './SessionJoinPanel.module.scss';
import { tr } from '../../utilities/i18n/translate';

type Props = {
  sessionUrl?: string;
  sessionSlug?: string;
  workerUrl?: string;
  sessionConfig?: unknown;
  /** Admins also get the group recorder link, one per breakout room. */
  isAdmin?: boolean;
  /** `page` lays every link out in the open, a row each, beside the code to scan; the default folds them away. */
  layout?: 'folded' | 'page';
};

export default function SessionJoinPanel({
  sessionUrl,
  sessionSlug,
  workerUrl = '',
  sessionConfig,
  isAdmin = false,
  layout = 'folded',
}: Props) {
  const [folded, setOpen] = useState(false);
  const open = folded || layout === 'page';
  const [resolvedWorker, setResolvedWorker] = useState({ session: '', url: '' });
  const [attempt, setAttempt] = useState(0);
  const [validation, setValidation] = useState<{ key: string; error: string; catalog?: Record<string, unknown> }>({
    key: '',
    error: '',
  });
  const [copyState, setCopyState] = useState({ key: '', text: '', error: '' });
  const copyFieldRef = useRef<HTMLTextAreaElement>(null);
  // The text shown after a refused copy is selected, ready to copy by hand.
  useLayoutEffect(() => {
    copyFieldRef.current?.focus();
    copyFieldRef.current?.select();
  }, [copyState]);
  const helpId = `ce-join-help-${useId().replace(/:/g, '')}`;
  let url: URL | null = null;
  let slug = '';
  try {
    url = new URL(sessionUrl || `/session/${encodeURIComponent(sessionSlug || '')}`, window.location.origin);
    if (!['http:', 'https:'].includes(url.protocol) || !/^\/session\/[^/]+\/?$/.test(url.pathname)) url = null;
    if (url) slug = decodeURIComponent(url.pathname.split('/')[2]);
  } catch {
    url = null;
    slug = '';
  }
  const linkedWorker = normalizeShareableWorkerOrigin(url?.searchParams.get('worker'));
  const activeWorker =
    normalizeShareableWorkerOrigin(workerUrl) ||
    linkedWorker ||
    normalizeShareableWorkerOrigin(resolvedWorker.session === slug ? resolvedWorker.url : '');
  const pinWorker = claimsWorkerCanonicalAuthority(sessionConfig) || Boolean(linkedWorker);
  // A Worker hint selects routing authority, so registry links must not gain one.
  const returnUrl =
    url && activeWorker
      ? `${url.origin}${url.pathname}${pinWorker ? `?${new URLSearchParams({ worker: activeWorker })}` : ''}`
      : '';
  const voiceUrl = returnUrl ? `${returnUrl}${pinWorker ? '&' : '?'}mode=voice` : '';
  // One recorder link per breakout room; it keeps the voice link's Worker pin.
  const groupRecorderUrl = isAdmin ? buildGroupRecorderLink(returnUrl) : '';
  const checked = returnUrl ? `${activeWorker}\n${returnUrl}` : '';
  // A prompt copied to share never carries anyone's catalog ticket. It carries the question ids of the catalog
  // read without one, which is the catalog anyone's AI gets, so an AI that is given only a summary of it can
  // still make the review link.
  const kickoff = returnUrl
    ? buildExternalInterviewKickoff({
        workerUrl: activeWorker,
        sessionSlug: slug,
        sessionUrl: returnUrl,
        catalog: validation.key === checked ? validation.catalog : undefined,
      })
    : '';
  useEffect(() => {
    if (!open || !slug) return;
    let current = true;
    setValidation({ key: '', error: '' });
    const check = async () => {
      if (!activeWorker) {
        const worker = await getCorsProxyUrlOrThrow({ sessionSlug: slug, sessionConfig, allowDemoFallback: false });
        if (!normalizeShareableWorkerOrigin(worker))
          throw new Error(tr('This session needs a Worker before its join links are available.'));
        if (current) setResolvedWorker({ session: slug, url: worker });
        return;
      }
      const { catalog } = await readInterviewKickoffCatalog({
        workerUrl: activeWorker,
        sessionSlug: slug,
        sessionUrl: returnUrl,
      });
      if (current) setValidation({ key: checked, error: '', catalog });
    };
    void check().catch((error: unknown) => {
      if (current)
        setValidation({
          key: checked,
          error:
            error instanceof InterviewCatalogSignInError
              ? tr(
                  'This session’s questions need a sign-in, so each person copies their own prompt from the session page once signed in.',
                )
              : error instanceof Error
                ? error.message
                : tr('Could not check this session.'),
        });
    });
    return () => {
      current = false;
    };
  }, [open, slug, activeWorker, returnUrl, checked, sessionConfig, attempt]);
  const copy = async (text: string) => {
    if (await copyText(text)) {
      setCopyState({ key: returnUrl, text: '', error: '' });
    } else {
      setCopyState({
        key: returnUrl,
        text,
        error: tr("Copying isn't allowed here, so the text below is selected. Copy it yourself."),
      });
    }
  };
  if (!slug) return null;
  const compatible = Boolean(kickoff && validation.key === checked && !validation.error);
  const help = (
    <>
      <button type="button" id={helpId} className={styles.help} aria-label={tr('About interview and sharing links')}>
        <FontAwesomeIcon icon={faQuestionCircle} />
      </button>
      <UncontrolledTooltip target={helpId} trigger="hover focus" autohide={false}>
        {tr('Scan to join on your own device. Your AI can also draft answers for you to review before submitting.')}
      </UncontrolledTooltip>
    </>
  );
  const promptProblem = validation.error ? (
    <div role="alert">
      {validation.error}{' '}
      <button type="button" onClick={() => setAttempt(attempt + 1)}>
        {tr('Retry')}
      </button>
    </div>
  ) : !compatible ? (
    <div role="status">{tr('Loading the session’s questions…')}</div>
  ) : null;
  const copied =
    returnUrl && copyState.key === returnUrl ? (
      <div role={copyState.error ? 'alert' : 'status'}>
        {copyState.error || tr('Copied.')}
        {copyState.text ? (
          <textarea ref={copyFieldRef} aria-label={tr('Text to copy')} value={copyState.text} readOnly rows={5} />
        ) : null}
      </div>
    ) : null;
  if (layout === 'page') {
    // Every copy button looks the same: the word and the clipboard. Its name says what it copies.
    const copyButton = (text: string, name: string, testId?: string, ready = true) => (
      <button type="button" aria-label={name} disabled={!ready} data-testid={testId} onClick={() => void copy(text)}>
        {tr('Copy')} <FontAwesomeIcon icon={faCopy} />
      </button>
    );
    return (
      <section className={styles.page} data-testid="ce-session-join">
        <div className={styles.pageLinks}>
          <h2 className={styles.pageTitle}>
            {tr('Interview & share')} {help}
          </h2>
          {returnUrl ? (
            <div className={styles.row}>
              <span className={styles.rowLabel}>{tr('Join link')}</span>
              <a className={styles.rowLink} href={returnUrl}>
                {returnUrl.replace(/^https?:\/\//, '')}
              </a>
              {copyButton(returnUrl, tr('Copy join link'))}
            </div>
          ) : null}
          {voiceUrl ? (
            <div className={styles.row}>
              <span className={styles.rowLabel}>{tr('Voice interview')}</span>
              <a className={styles.open} href={voiceUrl} target="_blank" rel="noreferrer">
                {tr('Open')} <FontAwesomeIcon icon={faExternalLinkAlt} />
              </a>
              {copyButton(voiceUrl, tr('Copy voice link'))}
            </div>
          ) : null}
          <div className={styles.row}>
            <span className={styles.rowLabel}>{tr('For your AI')}</span>
            {copyButton(kickoff, tr('Copy AI prompt'), undefined, compatible)}
            {promptProblem}
          </div>
          {groupRecorderUrl ? (
            <div className={styles.row}>
              <span className={styles.rowLabel}>{tr('Group recorder')}</span>
              {copyButton(
                groupRecorderUrl,
                tr('Copy group recorder link'),
                E2E_TESTIDS.SESSION_JOIN_GROUP_RECORDER_LINK,
              )}
            </div>
          ) : null}
          {copied}
        </div>
        {voiceUrl ? (
          <div className={styles.pageCode}>
            <QRCodeSVG value={voiceUrl} level="M" size={220} marginSize={4} title={tr('Join the voice interview')} />
            <p>{tr('Scan to open the voice interview on your device.')}</p>
          </div>
        ) : null}
      </section>
    );
  }
  return (
    <section className={styles.panel} data-testid="ce-session-join">
      <button type="button" className={styles.toggle} aria-expanded={open} onClick={() => setOpen(!folded)}>
        {tr('Interview & share')}
      </button>
      {open ? (
        <div className={styles.content}>
          <div className={styles.heading}>
            {tr('Voice interview')} {help}
          </div>
          {voiceUrl ? (
            <>
              <QRCodeSVG value={voiceUrl} level="M" size={168} marginSize={4} title={tr('Join the voice interview')} />
              <div>
                <a href={voiceUrl}>{tr('Open voice interview')}</a>{' '}
                <button
                  type="button"
                  aria-label={tr('Copy voice link')}
                  onClick={() => {
                    void copy(voiceUrl);
                  }}
                >
                  {tr('Copy link')}
                </button>
              </div>
            </>
          ) : null}
          {groupRecorderUrl ? (
            <button
              type="button"
              data-testid={E2E_TESTIDS.SESSION_JOIN_GROUP_RECORDER_LINK}
              onClick={() => {
                void copy(groupRecorderUrl);
              }}
            >
              {tr('Copy group recorder link')}
            </button>
          ) : null}
          <div className={styles.heading}>{tr('For your AI')}</div>
          <button
            type="button"
            disabled={!compatible}
            onClick={() => {
              void copy(kickoff);
            }}
          >
            {validation.error || compatible ? tr('Copy AI prompt') : tr('Loading questions…')}
          </button>
          {promptProblem}
          {copied}
        </div>
      ) : null}
    </section>
  );
}
