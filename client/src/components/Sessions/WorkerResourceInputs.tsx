/** @file WorkerResourceInputs.tsx */
import React from 'react';
import { faucetAddressFromKey } from './sessionWizardHostedFaucet';
import { FormGroup, Input, Label } from 'reactstrap';
import styles from './SessionWizard.module.scss';
import { SetupHelp, setupHelpId } from './setup/SetupPrimitives';
import { toStr } from '../../utilities/shared/primitives.js';
import { tr } from '../../utilities/i18n/translate';

type ResourceSecretField = {
  key: string;
  label: string;
  type?: React.ComponentProps<typeof Input>['type'];
  required?: boolean;
  placeholder?: string;
  rows?: number;
  readOnly?: boolean;
  help?: string;
};

type WorkerSecrets = Record<string, unknown>;

export type WorkerResourceInputsProps = {
  resourceKey: string;
  fields?: ResourceSecretField[];
  workerSecrets?: WorkerSecrets;
  workerSecretsEnabled: boolean;
  effectiveDefaultWorkerRpcUrl?: string;
  getSecretFieldTestId?: (fieldKey: string) => string | undefined;
  onUpdateSecret: (fieldKey: string, value: string) => void;
};

const WorkerResourceInputs = ({
  resourceKey,
  fields = [],
  workerSecrets = {},
  workerSecretsEnabled,
  effectiveDefaultWorkerRpcUrl = '',
  getSecretFieldTestId,
  onUpdateSecret,
}: WorkerResourceInputsProps) => {
  const buildSecretFieldTestId = typeof getSecretFieldTestId === 'function' ? getSecretFieldTestId : () => undefined;

  const renderGenericField = (field: ResourceSecretField) => {
    const value = toStr(workerSecrets[field.key]);
    const faucetAddress = field.key === 'faucetPrivateKey' ? faucetAddressFromKey(value) : null;
    const label = `${field.label}${field.required ? ' *' : ''}`;
    const id = `ce-resource-${resourceKey}-${field.key}`;
    const isTextarea = field.type === 'textarea';
    const placeholder =
      resourceKey === 'rpc' && field.key === 'customRpcUrl' && !toStr(value).trim()
        ? effectiveDefaultWorkerRpcUrl || field.placeholder || ''
        : field.placeholder || '';

    return (
      <FormGroup key={field.key} className={`${styles.resourceInput} ${!isTextarea ? styles.inlineLabelInput : ''}`}>
        <Label for={id}>{label}</Label>
        {field.help ? <SetupHelp id={id} label={field.label} help={field.help} /> : null}
        <Input
          id={id}
          aria-describedby={field.help ? setupHelpId(id) : undefined}
          type={isTextarea ? 'textarea' : field.type}
          rows={isTextarea ? field.rows || 3 : undefined}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onUpdateSecret(field.key, e.target.value)}
          disabled={!workerSecretsEnabled}
          required={workerSecretsEnabled && field.required}
          readOnly={field.readOnly}
          data-testid={buildSecretFieldTestId(field.key)}
        />
        {field.key === 'faucetPrivateKey' && value.trim() && (
          <div className={styles.helperText} role="status">
            {faucetAddress
              ? tr('Faucet address: {address}', { address: faucetAddress })
              : tr('Faucet private key must be a valid 32-byte hexadecimal EVM key.')}
          </div>
        )}
      </FormGroup>
    );
  };

  if (!fields.length) {
    return null;
  }

  if (resourceKey === 'lit') {
    const litAccountField: ResourceSecretField = {
      key: 'litAccountApiKey',
      label: tr('Lit API key'),
      type: 'password',
      placeholder: tr('Paste LIT_USAGE_API_KEY'),
      help: fields[0]?.help,
    };

    return (
      <div className={styles.resourceFields}>
        <div className={styles.resourceInputGrid}>{renderGenericField(litAccountField)}</div>
        <div className={styles.helperText}>
          {/* Worker deploy derives the Lit group, PKP, and CE action from this key when needed. */}
        </div>
      </div>
    );
  }

  return <div className={styles.resourceInputGrid}>{fields.map(renderGenericField)}</div>;
};

export default WorkerResourceInputs;
