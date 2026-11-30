import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLock, faQuestionCircle, faSpinner } from '@fortawesome/free-solid-svg-icons';
import CETooltip from '../Shared/CETooltip';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import styles from './SurveyTool.module.scss';
import { tr } from '../../utilities/i18n/translate';
import { trRich } from '../../utilities/i18n/translateRich';

type GatedPromptNoticeProps = {
  questionId?: string;
  tooltipId: string;
  tooltipText: string;
  /** The prompt's status (resolveQuestionPayloadDisplayState); a status with a sentence here picks it. */
  status?: string;
  /** For any other status, the caller's notice in pieces: "<leadingText> <statusText>. <suffix>". */
  leadingText?: string;
  statusText?: string;
  suffix?: string;
  actionBusy?: boolean;
  actionDisabled?: boolean;
  actionLabel?: string;
  actionTestId?: string;
  actionTitle?: string;
  onAction?: () => void;
};

export const resolveGatedPromptLockIconStyle = (): React.CSSProperties => ({
  marginRight: 8,
});

// The notice for each prompt status; <tip> is the word that opens the tooltip.
const noticeSentence = (
  {
    status = '',
    leadingText,
    statusText,
    suffix,
  }: Pick<GatedPromptNoticeProps, 'status' | 'leadingText' | 'statusText' | 'suffix'>,
  tip: (words: string) => React.ReactNode,
): React.ReactNode => {
  if (status === 'unavailable')
    return trRich('This question is <tip>unavailable</tip>. Retry loading the prompt.', { tip });
  if (status === 'worker_sbt_gate')
    return trRich(
      'This question <tip>requires session access</tip>. Connect an eligible account and load the prompt to answer.',
      { tip },
    );
  if (status === 'encrypted' || status === 'lit_encrypted')
    return trRich('This question is <tip>encrypted</tip>. Decrypt the prompt to answer.', { tip });
  if (statusText)
    return (
      <>
        {leadingText} {tip(statusText)}
        {`. ${suffix ?? ''}`}
      </>
    );
  return trRich('This question is <tip>gated</tip>. Decrypt the prompt to answer.', { tip });
};

export const buildGatedPromptTooltipIconClassName = ({
  baseClassName = '',
  tooltipClassName = '',
}: {
  baseClassName?: unknown;
  tooltipClassName?: unknown;
} = {}): string => [String(baseClassName || ''), String(tooltipClassName || '')].filter(Boolean).join(' ');

const GatedPromptNotice = ({
  questionId = '',
  tooltipId,
  tooltipText,
  status,
  leadingText,
  statusText,
  suffix,
  actionBusy = false,
  actionDisabled = false,
  actionLabel = tr('Decrypt Prompt'),
  actionTestId = E2E_TESTIDS.SURVEY_DECRYPT_PROMPT_NOTICE,
  actionTitle = tr('Decrypt gated prompt'),
  onAction,
}: GatedPromptNoticeProps) => (
  <div
    className={styles.gatedPromptNotice}
    role="note"
    data-testid={E2E_TESTIDS.SURVEY_GATED_PROMPT_NOTICE}
    data-ce-question-id={String(questionId || '')
      .trim()
      .toLowerCase()}
  >
    <FontAwesomeIcon icon={faLock} style={resolveGatedPromptLockIconStyle()} />
    <span className={styles.gatedPromptNoticeText}>
      {noticeSentence({ status, leadingText, statusText, suffix }, (words) => (
        <span
          id={tooltipId}
          data-testid={`ce-gated-prompt-tooltip-${questionId}`}
          className={styles.gatedPromptTooltipTrigger}
          onClick={(event) => event.stopPropagation()}
        >
          {words}
          <FontAwesomeIcon
            icon={faQuestionCircle}
            className={buildGatedPromptTooltipIconClassName({
              baseClassName: styles.tooltip,
              tooltipClassName: styles.gatedPromptTooltipIcon,
            })}
          />
        </span>
      ))}
    </span>
    {typeof onAction === 'function' && (
      <button
        type="button"
        className={styles.gatedPromptNoticeActionButton}
        data-testid={actionTestId}
        data-ce-question-id={String(questionId || '')
          .trim()
          .toLowerCase()}
        disabled={actionDisabled}
        aria-busy={actionBusy}
        title={actionTitle}
        onClick={(event) => {
          event.stopPropagation();
          onAction();
        }}
      >
        {actionBusy ? (
          <span className={styles.maskedPromptLoading}>
            <FontAwesomeIcon icon={faSpinner} spin className={styles.maskedPromptLoadingSpinner} />
            <span>{tr('Decrypting...')}</span>
          </span>
        ) : (
          actionLabel
        )}
      </button>
    )}
    <CETooltip
      placement="right"
      trigger="hover focus click"
      target={tooltipId}
      className={styles.tooltipBubble}
      container="body"
    >
      {tooltipText}
    </CETooltip>
  </div>
);

export default GatedPromptNotice;
