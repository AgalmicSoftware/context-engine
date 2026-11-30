import React from 'react';
import { FormGroup, Input, Label } from 'reactstrap';

import styles from './SessionWizard.module.scss';
import type { SessionWizardModeRequirements } from './sessionWizardModeRequirements';
import { tr } from '../../utilities/i18n/translate';

export type SessionPublishAdvancedSettingsPanelProps = {
  manualGasLimit: string;
  manualGasPriceGwei: string;
  manualMaxFeePerGasGwei: string;
  manualMaxPriorityFeePerGasGwei: string;
  manualMetadataUrl: string;
  onManualGasLimitChange: (value: string) => void;
  onManualGasPriceGweiChange: (value: string) => void;
  onManualMaxFeePerGasGweiChange: (value: string) => void;
  onManualMaxPriorityFeePerGasGweiChange: (value: string) => void;
  onManualMetadataUrlChange: (value: string) => void;
  publishSettingsCapabilities: SessionWizardModeRequirements['publishSettings'];
  renderInfoTooltip: (options: Record<string, unknown>) => React.ReactNode;
  resolvedWorkerBaseUrl: string;
  workerUrlSource: string;
};

const SessionPublishAdvancedSettingsPanel = ({
  manualGasLimit,
  manualGasPriceGwei,
  manualMaxFeePerGasGwei,
  manualMaxPriorityFeePerGasGwei,
  manualMetadataUrl,
  onManualGasLimitChange,
  onManualGasPriceGweiChange,
  onManualMaxFeePerGasGweiChange,
  onManualMaxPriorityFeePerGasGweiChange,
  onManualMetadataUrlChange,
  publishSettingsCapabilities,
  renderInfoTooltip,
  resolvedWorkerBaseUrl,
  workerUrlSource,
}: SessionPublishAdvancedSettingsPanelProps): React.ReactElement | null => {
  const { showArweaveMetadataControls, showGasOverrideControls } = publishSettingsCapabilities;
  if (!showArweaveMetadataControls && !showGasOverrideControls) return null;

  return (
    <>
      {showArweaveMetadataControls ? (
        <>
          <div className={styles.statusNote}>
            {tr('Arweave upload worker: {url} ({source})', {
              url: resolvedWorkerBaseUrl || tr('Not set'),
              source: workerUrlSource,
            })}
          </div>
          <FormGroup className={styles.fieldGroup}>
            <Label for="ce-wizard-manual-metadata-uri" className={styles.fieldLabelRow}>
              <span>{tr('Manual metadata URI (optional)')}</span>
              {renderInfoTooltip({
                id: 'gw-tip-manual-metadata-uri',
                content: tr(
                  'The ar:// or arweave.net address of this session’s metadata, if it is already on Arweave. The registry entry then points to it instead of the metadata Create uploads.',
                ),
                placement: 'right',
                testId: 'ce-wizard-worker-tooltip-gw-tip-manual-metadata-uri',
                ariaLabel: tr('Manual metadata URI info'),
              })}
            </Label>
            <Input
              id="ce-wizard-manual-metadata-uri"
              type="text"
              value={manualMetadataUrl}
              placeholder={tr('ar://<txId> or https://arweave.net/<txId>')}
              onChange={(e) => onManualMetadataUrlChange(e.target.value)}
            />
          </FormGroup>
        </>
      ) : null}
      {showGasOverrideControls ? (
        <>
          <FormGroup className={styles.fieldGroup}>
            <Label className={styles.fieldLabelRow}>
              <span>{tr('Gas limit override')}</span>
              {renderInfoTooltip({
                id: 'gw-tip-gas-limit',
                content: tr(
                  'Optional. Observed gas: createSession ~350k, setSessionFields ~275k (gates vary with count).',
                ),
                placement: 'right',
                testId: 'ce-wizard-worker-tooltip-gw-tip-gas-limit',
                ariaLabel: tr('Gas limit override info'),
              })}
            </Label>
            <Input
              type="number"
              value={manualGasLimit}
              placeholder="1000000"
              onChange={(e) => onManualGasLimitChange(e.target.value)}
            />
          </FormGroup>
          <FormGroup className={styles.fieldGroup}>
            <Label className={styles.fieldLabelRow}>
              <span>{tr('Gas price override (gwei, legacy)')}</span>
              {renderInfoTooltip({
                id: 'gw-tip-gas-price',
                content: tr(
                  'Optional. Forces a legacy gas price (type 0). Some wallets may ignore this on EIP-1559 networks.',
                ),
                placement: 'right',
                testId: 'ce-wizard-worker-tooltip-gw-tip-gas-price',
                ariaLabel: tr('Gas price override info'),
              })}
            </Label>
            <Input
              type="number"
              step="any"
              value={manualGasPriceGwei}
              placeholder={tr('(leave blank)')}
              onChange={(e) => onManualGasPriceGweiChange(e.target.value)}
            />
          </FormGroup>
          <FormGroup className={styles.fieldGroup}>
            <Label className={styles.fieldLabelRow}>
              <span>{tr('Max fee per gas (gwei)')}</span>
              {renderInfoTooltip({
                id: 'gw-tip-max-fee',
                content: tr(
                  'Optional. EIP-1559 maxFeePerGas override. Use this (and priority fee) to bump a stuck/pending tx when you hit "replacement fee too low". Leave blank to use wallet defaults.',
                ),
                placement: 'right',
                testId: 'ce-wizard-worker-tooltip-gw-tip-max-fee',
                ariaLabel: tr('Max fee per gas info'),
              })}
            </Label>
            <Input
              type="number"
              step="any"
              value={manualMaxFeePerGasGwei}
              placeholder={tr('(leave blank)')}
              onChange={(e) => onManualMaxFeePerGasGweiChange(e.target.value)}
            />
          </FormGroup>
          <FormGroup className={styles.fieldGroup}>
            <Label className={styles.fieldLabelRow}>
              <span>{tr('Max priority fee per gas (gwei)')}</span>
              {renderInfoTooltip({
                id: 'gw-tip-max-priority',
                content: tr(
                  'Optional. EIP-1559 maxPriorityFeePerGas override (tip). Leave blank to use wallet defaults.',
                ),
                placement: 'right',
                testId: 'ce-wizard-worker-tooltip-gw-tip-max-priority',
                ariaLabel: tr('Max priority fee per gas info'),
              })}
            </Label>
            <Input
              type="number"
              step="any"
              value={manualMaxPriorityFeePerGasGwei}
              placeholder={tr('(leave blank)')}
              onChange={(e) => onManualMaxPriorityFeePerGasGweiChange(e.target.value)}
            />
          </FormGroup>
        </>
      ) : null}
    </>
  );
};

export default SessionPublishAdvancedSettingsPanel;
