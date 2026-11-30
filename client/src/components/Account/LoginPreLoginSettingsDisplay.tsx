import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCog } from '@fortawesome/free-solid-svg-icons';
import styles from './Account.module.scss';
import LanguageSelect, { switcherLanguages } from './LanguageSelect';
import LoginThemeQuickControl from './LoginThemeQuickControl';
import { tr } from '../../utilities/i18n/translate';

type LoginSettingsOverview = {
  activeSession: {
    label?: string;
    slug?: string;
  };
  capabilities: {
    showNetworkControls: boolean;
  };
  cryptoTerminology: boolean;
  showWalletNetwork: boolean;
  targetNetworkName: string;
  walletNetworkName: string;
};

type LoginPreLoginSettingsDisplayProps = {
  overview: LoginSettingsOverview;
  preLoginConfigOpen: boolean;
  preLoginSettingsOpen: boolean;
  sessionControl: React.ReactNode;
  renderInlineNetworkSummary: (args: Record<string, unknown>) => React.ReactNode;
  renderPreLoginConfigPanel: () => React.ReactNode;
  renderSettingsControlRow: (args: Record<string, unknown>) => React.ReactNode;
  renderSettingsOverviewPanel: (args: Record<string, unknown>) => React.ReactNode;
  renderStaticSettingsSection: (args: { children: React.ReactNode; summary: string; title: string }) => React.ReactNode;
  togglePreLoginConfigPanel: () => void;
  togglePreLoginSettingsPanel: () => void;
};

const LoginPreLoginSettingsDisplay = ({
  overview,
  preLoginConfigOpen,
  preLoginSettingsOpen,
  sessionControl,
  renderInlineNetworkSummary,
  renderPreLoginConfigPanel,
  renderSettingsControlRow,
  renderSettingsOverviewPanel,
  renderStaticSettingsSection,
  togglePreLoginConfigPanel,
  togglePreLoginSettingsPanel,
}: LoginPreLoginSettingsDisplayProps) => {
  const { activeSession, cryptoTerminology } = overview;
  const gear = (
    <button
      type="button"
      aria-label={tr('Toggle pre-login settings')}
      className={styles.preLoginSettingsGear}
      onClick={togglePreLoginSettingsPanel}
      aria-expanded={preLoginSettingsOpen}
    >
      <FontAwesomeIcon icon={faCog} />
    </button>
  );

  return (
    <div className={styles.preLoginSettingsShell}>
      <div className={styles.preLoginSettingsTopRow}>
        <div className={styles.preLoginSessionSummary}>{sessionControl}</div>
        {switcherLanguages().length ? (
          // One item of the row, so when the row wraps the switcher and the gear move together.
          <div className={styles.preLoginLanguageAndGear}>
            <LanguageSelect />
            {gear}
          </div>
        ) : (
          gear
        )}
      </div>
      {preLoginSettingsOpen ? (
        <div className={styles.preLoginSettingsPanel} data-testid="ce-prelogin-settings-panel">
          {renderSettingsControlRow({
            activeSession,
            configOpen: preLoginConfigOpen,
            onToggleConfig: togglePreLoginConfigPanel,
            configTestId: 'ce-prelogin-config-toggle',
            betweenSessionAndTooltips:
              cryptoTerminology && overview.capabilities.showNetworkControls
                ? renderInlineNetworkSummary({
                    targetNetworkName: overview.targetNetworkName,
                    walletNetworkName: overview.walletNetworkName,
                    showWalletNetwork: overview.showWalletNetwork,
                    tooltipId: 'preLoginNetworkInfoTooltipInline',
                  })
                : null,
            tooltipsInfoId: 'preLoginTooltipsToggleTooltip',
            tooltipPlacement: 'right',
            containerClassName: styles.preLoginSettingsSummaryContainer,
            rowClassName: styles.preLoginSettingsControlRow,
            showSession: false,
          })}
          {renderSettingsOverviewPanel({
            overview,
            networkTooltipId: 'preLoginNetworkInfoTooltipPanel',
            extraContent: (
              <>
                {preLoginConfigOpen
                  ? renderStaticSettingsSection({
                      title: tr('Config'),
                      summary: tr('Session selection and local AI overrides'),
                      children: renderPreLoginConfigPanel(),
                    })
                  : null}
                <LoginThemeQuickControl />
              </>
            ),
          })}
        </div>
      ) : null}
    </div>
  );
};

export default LoginPreLoginSettingsDisplay;
