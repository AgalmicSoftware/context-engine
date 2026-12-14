/** @file SetupWithAi.tsx: "Set up with AI" on /new. */
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { ReactReduxContext } from 'react-redux';
import { Input, Modal, ModalBody } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp } from '@fortawesome/free-solid-svg-icons';

import AiPromptBox from '../../Shared/AiPromptBox';
import SessionWizardInfoTooltip from '../SessionWizardInfoTooltip';
import useSessionWizardTooltipPreference from '../hooks/useSessionWizardTooltipPreference';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { checkOpenAiVoiceKey, type SetupVoiceModel, type VoiceKeyCheck } from '../../../utilities/audio/openAiVoiceKey';
import { copyText } from '../../../utilities/ui/copyText';
import { SetupField, setupHelpId } from './SetupPrimitives';
import { SESSION_SETUP_AI_APPS, buildSessionSetupKickoff } from './sessionSetupKickoff';
import styles from './SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

const ABOUT = tr(
  'Your AI asks about your session, then gives you a link that fills in this page, or JSON to paste under Import. Nothing is created until you review the page and press Create. Add keys here, never in the chat.',
);
const TALK_ABOUT = tr(
  'Talk about your session with OpenAI’s voice, which fills in this page as you speak; nothing is created until you press Create. Your OpenAI key is used only in this browser and sent only to OpenAI. A call on gpt-live-1.1 costs $0.05 a minute while active and $0.02 on standby, plus the tokens of the model that edits the draft; on gpt-realtime-2.1, audio costs $32 per million tokens in and $64 out. OpenAI’s prices, read 11 December 2026.',
);

type OpenAiKeyField = {
  value: string;
  onChange: (value: string) => void;
  /** The same help the key has under AI. */
  help: string;
  disabled?: boolean;
};

type Props = {
  /** Where the AI's link opens: /new on this site. */
  setupUrl: string;
  /** The page's OpenAI key, the one under AI, so typing in either fills both. Absent where the page asks for none. */
  openaiKey?: OpenAiKeyField | null;
  /** Starts Talk it through on the page, with the voice model the key check found. */
  onTalk: (model: SetupVoiceModel) => void;
};

// One button that opens a dialog with two routes: the prompt for your own AI (copy it, or open ChatGPT or Claude
// with it), and talking it through, a voice call on the page's OpenAI key once one check of the key passes. The
// prompt holds no keys or tokens; the AI's answer comes back through a link or a paste.
export const SetupWithAi = ({ setupUrl, openaiKey = null, onTalk }: Props) => {
  const tooltipsEnabled = useSessionWizardTooltipPreference(useContext(ReactReduxContext)?.store ?? null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('');
  const [showPrompt, setShowPrompt] = useState(false);
  // Set where copying was refused: the prompt is then shown as plain text, selected to copy by hand.
  const [byHand, setByHand] = useState(false);
  const [selectPrompt, setSelectPrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  // The last key check, kept with the key it checked: editing the key asks for a new one.
  const [keyCheck, setKeyCheck] = useState<{ key: string; result: VoiceKeyCheck | null } | null>(null);
  const prompt = buildSessionSetupKickoff({ setupUrl });
  const key = openaiKey?.value.trim() || '';
  const check = keyCheck?.key === key ? keyCheck.result : null;
  const checking = keyCheck?.key === key && !keyCheck.result;
  const verify = () => {
    setKeyCheck({ key, result: null });
    void checkOpenAiVoiceKey(key).then((result) =>
      setKeyCheck((current) => (current?.key === key ? { key, result } : current)),
    );
  };
  // Safari needs the copy to start in the tap itself, so nothing is awaited first.
  const copy = (said: string) => {
    void copyText(prompt).then((done) => {
      if (done) {
        setStatus(said);
        // The box's own button shows its tick for a moment.
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
        return;
      }
      setShowPrompt(true);
      setByHand(true);
      setSelectPrompt(true);
      setStatus(tr("Copying isn't allowed here, so the prompt is selected. Copy it yourself."));
    });
  };
  useLayoutEffect(() => {
    if (!selectPrompt) return;
    setSelectPrompt(false);
    promptRef.current?.focus();
    promptRef.current?.select();
  }, [selectPrompt]);
  const close = () => setOpen(false);
  const tip = (id: string, content: string, ariaLabel: string) => (
    <SessionWizardInfoTooltip
      enabled={tooltipsEnabled}
      id={id}
      content={content}
      placement="top"
      ariaLabel={ariaLabel}
    />
  );
  return (
    <div className={styles.aiSetup} data-testid={E2E_TESTIDS.SETUP_WITH_AI}>
      <button
        type="button"
        className={styles.button}
        aria-haspopup="dialog"
        data-testid={E2E_TESTIDS.SETUP_WITH_AI_OPEN}
        onClick={() => setOpen(true)}
      >
        {tr('Set up with AI')}
      </button>
      <Modal isOpen={open} toggle={close} labelledBy="ce-setup-with-ai-title" contentClassName={styles.aiDialog}>
        <ModalBody>
          <div className={styles.aiDialogHeader}>
            <h2 id="ce-setup-with-ai-title" className={styles.aiDialogTitle}>
              {tr('Set up with AI')}
            </h2>
            <button
              type="button"
              className={styles.aiDialogClose}
              data-ce-control-appearance="frameless"
              aria-label={tr('Close')}
              onClick={close}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <section className={styles.aiRoute} aria-labelledby="ce-setup-ai-own">
            <div className={styles.fieldLabelRow}>
              <h3 id="ce-setup-ai-own" className={styles.aiRouteTitle}>
                {tr('Use your own AI')}
              </h3>
              {tip('ce-setup-ai-tip', ABOUT, tr('About setting up with your AI'))}
            </div>
            <span id="ce-setup-ai-about" className={styles.srOnly}>
              {ABOUT}
            </span>
            <div className={styles.buttonRow}>
              <button
                type="button"
                className={styles.button}
                aria-describedby="ce-setup-ai-about"
                data-testid={E2E_TESTIDS.SETUP_WITH_AI_COPY}
                onClick={() => copy(tr('Prompt copied. Paste it into ChatGPT, Claude or another AI.'))}
              >
                {tr('Copy prompt')}
              </button>
              {SESSION_SETUP_AI_APPS.map((app) => (
                <a
                  key={app.name}
                  className={styles.button}
                  data-ce-control-appearance="raised"
                  href={app.url(prompt)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-describedby="ce-setup-ai-about"
                  onClick={() =>
                    copy(tr('Prompt copied too. If {app} opens without it, paste it into the chat.', { app: app.name }))
                  }
                >
                  {tr('Open in {app}', { app: app.name })}
                </a>
              ))}
            </div>
            <button
              type="button"
              className={styles.aiPromptToggle}
              data-ce-control-appearance="frameless"
              aria-expanded={showPrompt}
              aria-controls="ce-setup-ai-prompt"
              onClick={() => setShowPrompt((shown) => !shown)}
            >
              {showPrompt ? tr('Hide prompt') : tr('Show prompt')}{' '}
              <FontAwesomeIcon icon={showPrompt ? faCaretUp : faCaretDown} aria-hidden="true" />
            </button>
            {status ? (
              <p className={styles.statusText} role="status">
                {status}
              </p>
            ) : null}
            {showPrompt && !byHand ? (
              <AiPromptBox
                id="ce-setup-ai-prompt"
                prompt={prompt}
                // The one value that changes: where the AI's link opens.
                variables={[{ name: 'SetupLink', value: setupUrl }]}
                onCopy={() => copy(tr('Prompt copied. Paste it into ChatGPT, Claude or another AI.'))}
                copied={copied}
              />
            ) : null}
            {showPrompt && byHand ? (
              <textarea
                id="ce-setup-ai-prompt"
                className={styles.textarea}
                aria-label={tr('Setup prompt')}
                ref={promptRef}
                readOnly
                rows={8}
                value={prompt}
              />
            ) : null}
          </section>
          <section className={styles.aiRoute} aria-labelledby="ce-setup-ai-talk">
            <div className={styles.fieldLabelRow}>
              <h3 id="ce-setup-ai-talk" className={styles.aiRouteTitle}>
                {tr('Talk it through')}
              </h3>
              {tip('ce-setup-ai-talk-tip', TALK_ABOUT, tr('About Talk it through'))}
            </div>
            <span id="ce-setup-ai-talk-about" className={styles.srOnly}>
              {TALK_ABOUT}
            </span>
            {openaiKey ? (
              <>
                <SetupField inline id="ce-setup-ai-openai-key" label={tr('OpenAI key')} help={openaiKey.help}>
                  <Input
                    id="ce-setup-ai-openai-key"
                    type="password"
                    autoComplete="off"
                    value={openaiKey.value}
                    disabled={openaiKey.disabled}
                    aria-describedby={`${setupHelpId('ce-setup-ai-openai-key')} ce-setup-ai-openai-key-same`}
                    data-testid="ce-setup-ai-openai-key"
                    onChange={(event) => openaiKey.onChange(event.target.value)}
                  />
                  <span id="ce-setup-ai-openai-key-same" className={styles.hint}>
                    {tr('The same key as under AI.')}
                  </span>
                </SetupField>
                <div className={styles.buttonRow}>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={!key || checking}
                    data-testid="ce-setup-with-ai-verify"
                    onClick={verify}
                  >
                    {checking ? tr('Checking…') : tr('Verify key')}
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={!check?.ok}
                    aria-describedby="ce-setup-ai-talk-about"
                    data-testid="ce-setup-with-ai-talk"
                    onClick={() => {
                      if (!check?.ok) return;
                      close();
                      onTalk(check.model);
                    }}
                  >
                    {tr('Start talking')}
                  </button>
                </div>
                {check ? (
                  <p
                    className={check.ok ? styles.hint : styles.errorText}
                    role={check.ok ? 'status' : 'alert'}
                    data-testid="ce-setup-with-ai-key-status"
                  >
                    {check.ok ? tr('Key verified. The call uses {model}.', { model: check.model }) : check.message}
                  </p>
                ) : null}
              </>
            ) : (
              <p className={styles.hint}>{tr('This kind of session asks for no OpenAI key, which a call needs.')}</p>
            )}
          </section>
        </ModalBody>
      </Modal>
    </div>
  );
};
