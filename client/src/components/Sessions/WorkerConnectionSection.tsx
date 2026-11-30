/** @file WorkerConnectionSection.tsx */
import React from 'react';
import styles from './SessionWizard.module.scss';
import type { SessionWizardTooltipRenderOptions } from './SessionWizardInfoTooltip';
import type { SessionWizardRenderField } from './sessionWizardFieldDescriptors';
import { tr } from '../../utilities/i18n/translate';

type RenderInfoTooltip = (props: {
  id?: string;
  content?: React.ReactNode;
  placement?: SessionWizardTooltipRenderOptions['placement'];
  testId?: string;
  ariaLabel?: string;
}) => React.ReactNode;

export type WorkerConnectionSectionProps = {
  showWorkerUrlField: boolean;
  displayedWorkerUrl: string;
  renderField: SessionWizardRenderField;
  workerUrlAutoFilled: boolean;
  renderInfoTooltip?: RenderInfoTooltip;
};

const WorkerConnectionSection = ({
  showWorkerUrlField,
  displayedWorkerUrl,
  renderField,
  workerUrlAutoFilled,
  renderInfoTooltip,
}: WorkerConnectionSectionProps) => {
  const renderTooltip = typeof renderInfoTooltip === 'function' ? renderInfoTooltip : () => null;

  if (!showWorkerUrlField) {
    return (
      <div className={styles.helperText}>{tr('Worker URL appears here after a successful custom worker deploy.')}</div>
    );
  }

  return (
    <div className={styles.corsFieldRow}>
      <div className={styles.corsFieldBlock}>
        {renderField('corsWorkerUrl', displayedWorkerUrl, [], { forceShow: true })}
        {workerUrlAutoFilled && (
          <div className={styles.corsFieldBadgeRow}>
            <div className={styles.corsFieldBadge}>{tr('Auto-filled from deploy-helper')}</div>
            {renderTooltip({
              id: 'gw-worker-autofill-tip',
              content: tr('You can still edit this field manually if you want to point to a different worker.'),
              placement: 'right',
              testId: 'ce-wizard-worker-tooltip-gw-worker-autofill-tip',
              ariaLabel: tr('Auto-filled worker URL info'),
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default WorkerConnectionSection;
