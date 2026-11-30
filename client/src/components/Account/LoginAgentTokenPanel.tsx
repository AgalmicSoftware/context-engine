import React from 'react';
import { Button } from 'reactstrap';
import type { AgentClientLoginEnvelope } from '../../utilities/session/agentClientLogin';
import styles from './Account.module.scss';
import { tr } from '../../utilities/i18n/translate';

export type LoginAgentTokenPanelProps = {
  agentTokenError: string;
  agentTokenInput: string;
  agentTokenLoginOpen: boolean;
  agentTokenStatus: string;
  cachedEnvelope: AgentClientLoginEnvelope | null;
  onInputChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void | Promise<void>;
  onToggle: () => void;
};

const LoginAgentTokenPanel = ({
  agentTokenError,
  agentTokenInput,
  agentTokenLoginOpen,
  agentTokenStatus,
  cachedEnvelope,
  onInputChange,
  onSubmit,
  onToggle,
}: LoginAgentTokenPanelProps) => (
  <div className={styles.agentTokenLoginPanel} data-testid="ce-agent-token-login-panel">
    <button
      type="button"
      className={styles.agentTokenLoginToggle}
      onClick={onToggle}
      data-testid="ce-agent-token-login-toggle"
      aria-expanded={agentTokenLoginOpen}
    >
      {tr('Log in with agent token')}
    </button>
    {cachedEnvelope ? (
      <div className={styles.agentTokenLoginHint}>
        {tr('An agent client session is active in this page. Reloading requires login again.')}
      </div>
    ) : null}
    {agentTokenLoginOpen ? (
      <form onSubmit={onSubmit}>
        <p className={styles.agentTokenLoginCopy}>
          {tr(
            'Only paste tokens issued by your trusted Context Engine session service. Tokens grant limited access until they expire.',
          )}
        </p>
        <label className={styles.agentTokenLoginLabel}>
          <span>{tr('Raw agent token')}</span>
          <input
            type="password"
            autoComplete="one-time-code"
            value={agentTokenInput}
            onChange={onInputChange}
            className={styles.agentTokenLoginInput}
            data-testid="ce-agent-token-login-input"
          />
        </label>
        <div className={styles.agentTokenLoginHint}>
          {tr('Request an agent token from your session administrator.')}
        </div>
        {agentTokenError ? (
          <div className={styles.agentTokenLoginError} role="alert" data-testid="ce-agent-token-login-error">
            {agentTokenError}
          </div>
        ) : null}
        <Button
          type="submit"
          color="primary"
          size="sm"
          disabled={agentTokenStatus === 'loading'}
          data-testid="ce-agent-token-login-submit"
        >
          {agentTokenStatus === 'loading' ? tr('Logging in...') : tr('Login')}
        </Button>
      </form>
    ) : null}
  </div>
);

export default LoginAgentTokenPanel;
