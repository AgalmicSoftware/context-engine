import { Button } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faQuestionCircle } from '@fortawesome/free-solid-svg-icons';
import CETooltip from '../Shared/CETooltip';
import styles from './Account.module.scss';
import { tr } from '../../utilities/i18n/translate';

type LoginTooltipsToggleControlProps = {
  infoId: string;
  onToggle: () => void;
  tooltipPlacement?: 'auto' | 'top' | 'bottom' | 'left' | 'right';
  tooltipsEnabled: boolean;
};

const LoginTooltipsToggleControl = ({
  infoId,
  onToggle,
  tooltipPlacement = 'top',
  tooltipsEnabled,
}: LoginTooltipsToggleControlProps) => (
  <div className={styles.tooltipsToggleControl}>
    <Button
      type="button"
      onClick={onToggle}
      className={`${styles.sendTestnetFundsButton} ${styles.aiSettingsToggleButton} ${styles.tooltipsToggleButton} ${styles.preferenceToggleButton}`}
      aria-pressed={tooltipsEnabled}
      aria-label={tooltipsEnabled ? tr('Explainers On') : tr('Explainers Off')}
    >
      <span className={styles.preferenceToggleLabel}>{tr('Explainers')}</span>
      <span className={styles.preferenceToggleTrack} aria-hidden="true">
        <span className={styles.preferenceToggleThumb} />
      </span>
      <span className={styles.preferenceToggleState} aria-hidden="true">
        {tooltipsEnabled ? tr('On') : tr('Off')}
      </span>
    </Button>
    {tooltipsEnabled ? (
      <>
        <FontAwesomeIcon
          icon={faQuestionCircle}
          className={`${styles.infoIcon} ${styles.tooltipsToggleInfoIcon}`}
          id={infoId}
        />
        <CETooltip
          placement={tooltipPlacement}
          target={infoId}
          delay={0}
          trigger="hover click focus"
          autohide={false}
          className={styles.networkTooltip}
        >
          <div style={{ padding: '10px' }}>{tr('Toggle explainers throughout the app.')}</div>
        </CETooltip>
      </>
    ) : null}
  </div>
);

export default LoginTooltipsToggleControl;
