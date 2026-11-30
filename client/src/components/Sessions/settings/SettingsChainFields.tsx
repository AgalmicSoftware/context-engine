import React, { useState } from 'react';
import { Input } from 'reactstrap';

import { rpcProvidersChainReadsPort } from '../../../domains/chain/rpcProvidersChainReadsPort';
import { SetupCheck, SetupField, setupHelpId } from '../setup/SetupPrimitives';
import { asRecord, text, type SetupDraft } from '../setup/setupSectionTypes';
import styles from '../setup/SessionSetup.module.scss';
import { SETTINGS_CONTRACTS, describeChain, readRegistryFacts } from './sessionSettingsChain';
import { displayLocale, tr } from '../../../utilities/i18n/translate';

// What an on-chain session's registry record fixes: shown, never edited.
export const SettingsChainFacts = ({
  config,
  sessionSlug,
  workerOrigin,
}: {
  config: Record<string, unknown> | null;
  sessionSlug: string;
  workerOrigin: string;
}) => {
  const facts = readRegistryFacts(config);
  return (
    <dl className={styles.hint} data-testid="ce-settings-locked">
      <dt>{tr('Link name')}</dt>
      <dd className={styles.readOnlyValue}>{sessionSlug}</dd>
      <dt>{tr('Session ID')}</dt>
      <dd className={styles.readOnlyValue}>{facts.sessionId}</dd>
      <dt>{tr('Registry network')}</dt>
      <dd className={styles.readOnlyValue} data-testid="ce-settings-registry-chain">
        {describeChain(facts.registryChainId)}
      </dd>
      <dt>{tr('Registry admin')}</dt>
      <dd className={styles.readOnlyValue}>{facts.adminAddress}</dd>
      <dt>{tr('Metadata')}</dt>
      <dd className={styles.readOnlyValue}>{facts.metadataURI || tr('none yet')}</dd>
      <dt>{tr('Session Worker')}</dt>
      <dd className={styles.readOnlyValue}>{workerOrigin || tr('none')}</dd>
      <dt>{tr('Runs on')}</dt>
      <dd className={styles.readOnlyValue}>{tr('On-chain registry (fixed once published)')}</dd>
    </dl>
  );
};

type FieldsProps = {
  config: Record<string, unknown> | null;
  draft: SetupDraft;
  onChange: (path: string[], value: unknown) => void;
  /** True while saving would publish synthesized contract addresses. */
  needsContractCheck: boolean;
};

// An on-chain session's contracts, block range and faucet amounts. The
// faucet's key stays with the Worker's other secrets in Admin.
export const SettingsChainFields = ({ config, draft, onChange, needsContractCheck }: FieldsProps) => {
  const facts = readRegistryFacts(config);
  const [blockStatus, setBlockStatus] = useState('');
  const contracts = asRecord(draft.contracts);
  const range = asRecord(draft.blockLimits);
  const faucet = asRecord(draft.faucet);
  const readCurrentBlock = async () => {
    setBlockStatus(tr('Reading the current block…'));
    try {
      const block = await rpcProvidersChainReadsPort.getLatestBlockNumberForChain(facts.chainId);
      onChange(['blockLimits', 'start'], String(block));
      setBlockStatus(
        tr('Current block on {chain}: {block}.', {
          chain: describeChain(facts.chainId),
          block: Number(block).toLocaleString(displayLocale()),
        }),
      );
    } catch {
      setBlockStatus(
        tr('Couldn’t read the current block on {chain}. Enter it instead.', { chain: describeChain(facts.chainId) }),
      );
    }
  };
  const field = (id: string, label: string, value: unknown, path: string[], help: string, numeric = false) => (
    <SetupField id={id} label={label} help={help}>
      <Input
        id={id}
        value={text(value)}
        inputMode={numeric ? 'numeric' : undefined}
        aria-describedby={setupHelpId(id)}
        data-testid={id}
        onChange={(event) => onChange(path, event.target.value)}
      />
    </SetupField>
  );
  return (
    <>
      <h3 className={styles.subheading}>{tr('Contracts')}</h3>
      {SETTINGS_CONTRACTS.map(({ key, label }) => (
        <React.Fragment key={key}>
          {field(
            `ce-settings-contract-${key}`,
            label,
            contracts[key],
            ['contracts', key],
            tr('Its address on {chain}.', {
              chain: describeChain(key === 'sessionRegistry' ? facts.registryChainId : facts.chainId),
            }),
          )}
        </React.Fragment>
      ))}
      {facts.metadataUnavailable ? (
        <p className={styles.conflict} data-testid="ce-settings-metadata-unavailable">
          {tr(
            'The session’s metadata couldn’t be loaded, so this page shows the last copy this browser kept, or defaults where it has none, such as the chain’s default contracts. Saving replaces the metadata with what this page shows.',
          )}
        </p>
      ) : null}
      {needsContractCheck || draft.contractsChecked === true ? (
        <SetupCheck
          id="ce-settings-contracts-checked"
          label={tr('These contract addresses are right')}
          help={tr('Saving is off until you correct these addresses or confirm them.')}
          checked={draft.contractsChecked === true}
          testId="ce-settings-contracts-checked"
          onChange={(checked) => onChange(['contractsChecked'], checked)}
        />
      ) : null}
      <h3 className={styles.subheading}>{tr('Block range')}</h3>
      {field(
        'ce-settings-block-start',
        tr('Start block'),
        range.start,
        ['blockLimits', 'start'],
        tr('The first block whose questions and answers belong to this session.'),
        true,
      )}
      {field(
        'ce-settings-block-end',
        tr('End block'),
        range.end,
        ['blockLimits', 'end'],
        tr('Optional. Activity after this block is left out.'),
        true,
      )}
      <div className={styles.buttonRow}>
        <button
          type="button"
          className={styles.button}
          disabled={!facts.chainId}
          data-testid="ce-settings-block-current"
          onClick={() => void readCurrentBlock()}
        >
          {tr('Use the current block')}
        </button>
      </div>
      {blockStatus ? (
        <p className={styles.statusText} role="status">
          {blockStatus}
        </p>
      ) : null}
      <h3 className={styles.subheading}>{tr('Test ETH faucet')}</h3>
      {field(
        'ce-settings-faucet-amount',
        tr('Amount (ETH)'),
        faucet.amountEth,
        ['faucet', 'amountEth'],
        tr('How much test ETH a participant receives.'),
      )}
      {field(
        'ce-settings-faucet-threshold',
        tr('Refill below (ETH)'),
        faucet.balanceThresholdEth,
        ['faucet', 'balanceThresholdEth'],
        tr('Participants with less than this receive test ETH.'),
      )}
      <p className={styles.hint}>{tr('The faucet’s key is a Worker secret; change it in Admin.')}</p>
    </>
  );
};
