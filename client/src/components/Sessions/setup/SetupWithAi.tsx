/** @file SetupWithAi.tsx: "Set up with AI" on /new. */
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { ReactReduxContext } from 'react-redux';
import { Input, Modal, ModalBody } from 'reactstrap';

import AiPromptBox from '../../Shared/AiPromptBox';
import SessionWizardInfoTooltip from '../SessionWizardInfoTooltip';
import useSessionWizardTooltipPreference from '../hooks/useSessionWizardTooltipPreference';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { copyText } from '../../../utilities/ui/copyText';
import { SetupField, setupHelpId } from './SetupPrimitives';
import { SESSION_SETUP_AI_APPS, buildSessionSetupKickoff } from './sessionSetupKickoff';
import styles from './SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

const ABOUT = tr(
  'Your AI asks about your session, then gives you a link that fills in this page, or JSON to paste under Import. Nothing is created until you review the page and press Create. Add keys here, never in the chat.',
);
const TALK_ABOUT = tr(
  'A voice conversation about your session that fills in this page, using your OpenAI key. Not available yet.',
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
};

// One button that opens a dialog with two routes: the prompt for your own AI (copy it, or open ChatGPT or Claude
// with it), and talking it through, which is not built yet. The prompt holds no keys or tokens; the AI's answer
// comes back through a link or a paste.
export const SetupWithAi = ({ setupUrl, openaiKey = null }: Props) => {
  const tooltipsEnabled = useSessionWizardTooltipPreference(useContext(ReactReduxContext)?.store ?? null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('');
  const [showPrompt, setShowPrompt] = useState(false);
  // Set where copying was refused: the prompt is then shown as plain text, selected to copy by hand.
  const [byHand, setByHand] = useState(false);
  const [selectPrompt, setSelectPrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const prompt = buildSessionSetupKickoff({ setupUrl });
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
      <Modal isOpen={open} toggle={close} labelledBy="ce-setup-ai-title" contentClassName={styles.aiDialog}>
        <ModalBody>
          <div className={styles.aiDialogHeader}>
            <h2 id="ce-setup-ai-title" className={styles.aiDialogTitle}>
              {tr('Set up with AI')}
            </h2>
            <button type="button" className={styles.button} onClick={close}>
              {tr('Close')}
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
              <button
                type="button"
                className={styles.button}
                aria-expanded={showPrompt}
                aria-controls="ce-setup-ai-prompt"
                onClick={() => setShowPrompt((shown) => !shown)}
              >
                {showPrompt ? tr('Hide prompt') : tr('Show prompt')}
              </button>
            </div>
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
            <div className={styles.buttonRow}>
              <button
                type="button"
                className={styles.button}
                disabled
                aria-describedby="ce-setup-ai-talk-about"
                data-testid="ce-setup-with-ai-talk"
              >
                {tr('Coming soon')}
              </button>
            </div>
            <span id="ce-setup-ai-talk-about" className={styles.srOnly}>
              {TALK_ABOUT}
            </span>
          </section>
          {openaiKey ? (
            <SetupField id="ce-setup-ai-openai-key" label={tr('OpenAI key')} help={openaiKey.help}>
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
          ) : null}
        </ModalBody>
      </Modal>
    </div>
  );
};
