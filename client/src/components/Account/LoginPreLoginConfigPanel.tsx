import React from 'react';
import styles from './Account.module.scss';
import { tr } from '../../utilities/i18n/translate';

type LoginPreLoginConfigPanelProps = {
  anthropicApiKey: string;
  customRpcUrl: string;
  onAiEndpointChange: React.ChangeEventHandler<HTMLInputElement>;
  onAiProviderKeyChange: (provider: string, event: React.ChangeEvent<HTMLInputElement>) => void;
  openAiApiKey: string;
  sessionSettings: React.ReactNode;
};

const LoginPreLoginConfigPanel = ({
  anthropicApiKey,
  customRpcUrl,
  onAiEndpointChange,
  onAiProviderKeyChange,
  openAiApiKey,
  sessionSettings,
}: LoginPreLoginConfigPanelProps) => (
  <div className={styles.preLoginSettingsConfigPanel} data-testid="ce-prelogin-config-panel">
    {sessionSettings}
    <div className={styles.preLoginSettingsTitle}>{tr('AI settings')}</div>
    <label className={styles.preLoginSettingsField}>
      <span className={styles.preLoginSettingsLabel}>{tr('OpenAI API key')}</span>
      <input
        type="password"
        className={styles.preLoginSettingsInput}
        value={openAiApiKey}
        onChange={(event) => onAiProviderKeyChange('openai', event)}
        placeholder="sk-..."
      />
    </label>
    <label className={styles.preLoginSettingsField}>
      <span className={styles.preLoginSettingsLabel}>{tr('Anthropic API key')}</span>
      <input
        type="password"
        className={styles.preLoginSettingsInput}
        value={anthropicApiKey}
        onChange={(event) => onAiProviderKeyChange('anthropic', event)}
        placeholder="sk-ant-..."
      />
    </label>
    <label className={styles.preLoginSettingsField}>
      <span className={styles.preLoginSettingsLabel}>{tr('AI endpoint')}</span>
      <input
        type="text"
        className={styles.preLoginSettingsInput}
        value={customRpcUrl}
        onChange={onAiEndpointChange}
        placeholder="https://your-ai-endpoint.example/v1"
      />
    </label>
    <div className={styles.preLoginSettingsHint}>
      {tr(
        'Anthropic powers local text tasks here. Audio and transcription still use local OpenAI, session defaults, or a custom endpoint until downloadable local transcription lands.',
      )}
    </div>
  </div>
);

export default LoginPreLoginConfigPanel;
