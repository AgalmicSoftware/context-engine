import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faClipboard, faQuestionCircle } from '@fortawesome/free-solid-svg-icons';

import styles from './CreateSBTGroup.module.scss';
import CEDateTimeInput from '../Shared/CEDateTimeInput';
import CETooltip from '../Shared/CETooltip';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { t } from '../../utilities/ui/terminology.js';
import {
  buildCreateSbtActiveClassName,
  CREATE_SBT_GROUP_PASSWORD_MIN_LENGTH,
  resolveCreateSbtTooltipIconStyle,
} from './createSbtGroupHelpers';
import { tr, trPlural } from '../../utilities/i18n/translate';

type CreateSbtDistributionState = Record<string, unknown> & {
  burnAdmin?: string;
  burnAuth?: string;
  distributionOption?: string;
  groupPassword?: string;
  isLimited?: boolean;
  isTimeLimited?: boolean;
  limitedNumber?: number | string;
  mintingEndTime?: Date | null;
  unlisted?: boolean;
};

type CreateSbtChainOption = {
  id: number | string;
  name: string;
};

type MintOptionsDisplayState = Record<string, unknown> & {
  shouldUseLimitedOptionActiveClass?: boolean;
  shouldRenderLimitedNumberInput?: boolean;
  shouldUseTimeLimitedOptionActiveClass?: boolean;
  shouldRenderTimeLimitedInput?: boolean;
  shouldRenderNetworkSelector?: boolean;
  shouldRenderNetworkReadonly?: boolean;
  shouldUsePredictableAddressActiveClass?: boolean;
  shouldRenderPredictableAddressDetails?: boolean;
  shouldRenderPredictableAddressBusy?: boolean;
};

type SelectableDistributionOptionConfig = {
  value: string;
  label: string;
  tooltipId: string;
  tooltipText: string;
  selected: boolean;
  shouldUseActiveClass: boolean;
};

type ActionDisplayState = Record<string, unknown> & {
  shouldRenderGroupPasswordInput?: boolean;
};

type RenderCreateSbtMintOptionsSectionArgs = {
  sbtDistribution: CreateSbtDistributionState;
  mintOptionsDisplayState: MintOptionsDisplayState;
  authoringChainId: number | string;
  authoringChain?: CreateSbtChainOption | null;
  chainOptions: CreateSbtChainOption[];
  predictableAddressActive: boolean;
  predictableAddressLocked: boolean;
  predictedAddressDisplayText: string;
  handleInputChange: React.ChangeEventHandler<HTMLInputElement>;
  handleBurnAuthChange: React.ChangeEventHandler<HTMLSelectElement>;
  handleNetworkChange: React.ChangeEventHandler<HTMLSelectElement>;
  handleMintingEndTimeChange: (value: unknown) => void;
  onPredictableAddressToggle: (checked: boolean) => void;
};

export const renderCreateSbtMintOptionsSection = ({
  sbtDistribution,
  mintOptionsDisplayState,
  authoringChainId,
  authoringChain,
  chainOptions,
  predictableAddressActive,
  predictableAddressLocked,
  predictedAddressDisplayText,
  handleInputChange,
  handleBurnAuthChange,
  handleNetworkChange,
  handleMintingEndTimeChange,
  onPredictableAddressToggle,
}: RenderCreateSbtMintOptionsSectionArgs) => {
  const calendarStyles = { color: 'var(--ce-document-text)' };

  return (
    <div className={styles.sbtTokenOptions}>
      <div className={styles.optionsGrid}>
        <div
          className={buildCreateSbtActiveClassName({
            activeClassName: styles.activeOption,
            baseClassNames: styles.optionCard,
            shouldUseActiveClass: mintOptionsDisplayState.shouldUseLimitedOptionActiveClass,
          })}
        >
          <label className={styles.optionHeader}>
            <input
              type="checkbox"
              name="sbtDistribution.isLimited"
              checked={Boolean(sbtDistribution.isLimited)}
              onChange={handleInputChange}
            />
            <span>{tr('Limited Tokens')}</span>
            <FontAwesomeIcon
              icon={faQuestionCircle}
              className={styles.tooltip}
              id="limitedNumberTooltip"
              style={resolveCreateSbtTooltipIconStyle()}
            />
            <CETooltip placement="right" target="limitedNumberTooltip" className={styles.tooltipBubble}>
              {tr('Specify the maximum number of {sbts} that can be {minted}.', {
                sbts: t('sbts'),
                minted: t('mintedLower'),
              })}
            </CETooltip>
          </label>

          {mintOptionsDisplayState.shouldRenderLimitedNumberInput && (
            <div className={styles.optionBody}>
              <input
                type="number"
                name="sbtDistribution.limitedNumber"
                value={sbtDistribution.limitedNumber as number | string}
                onChange={handleInputChange}
                placeholder={tr('Qty (e.g. 100)')}
                className={styles.inlineNumberInput}
              />
            </div>
          )}
        </div>

        <div
          className={buildCreateSbtActiveClassName({
            activeClassName: styles.activeOption,
            baseClassNames: styles.optionCard,
            shouldUseActiveClass: mintOptionsDisplayState.shouldUseTimeLimitedOptionActiveClass,
          })}
        >
          <label className={styles.optionHeader}>
            <input
              type="checkbox"
              name="sbtDistribution.isTimeLimited"
              checked={Boolean(sbtDistribution.isTimeLimited)}
              onChange={handleInputChange}
            />
            <span>{tr('Time-Limited')}</span>
            <FontAwesomeIcon
              icon={faQuestionCircle}
              className={styles.tooltip}
              id="timeLimitedTooltip"
              style={resolveCreateSbtTooltipIconStyle()}
            />
            <CETooltip placement="right" target="timeLimitedTooltip" className={styles.tooltipBubble}>
              {tr('Set an end time for the minting period.')}
            </CETooltip>
          </label>

          {mintOptionsDisplayState.shouldRenderTimeLimitedInput && (
            <div className={styles.timeLimitedOptions}>
              <CEDateTimeInput
                selected={sbtDistribution.mintingEndTime}
                onChange={handleMintingEndTimeChange}
                showTimeSelect
                timeFormat="HH:mm"
                timeIntervals={15}
                timeCaption="time"
                // i18n-ignore: a date-fns pattern, not text (CEDateTimeInput does not use it)
                dateFormat="MMMM d, yyyy h:mm aa"
                calendarClassName={styles.blackText}
                style={calendarStyles}
                placeholderText={tr('Select End Date')}
              />
            </div>
          )}
        </div>
      </div>

      <div className={styles.settingsStack}>
        <div className={styles.settingRow}>
          <div className={styles.settingCopy}>
            <span className={styles.settingLabel}>
              {tr('{burn} Auth', { burn: t('burn') })}
              <FontAwesomeIcon
                icon={faQuestionCircle}
                className={styles.tooltip}
                id="burnAuthTooltip"
                style={resolveCreateSbtTooltipIconStyle()}
              />
            </span>
            <CETooltip placement="right" target="burnAuthTooltip" className={styles.tooltipBubble}>
              {tr('Specify who can burn the token.')}
            </CETooltip>
          </div>
          <select
            name="sbtDistribution.burnAuth"
            value={sbtDistribution.burnAuth}
            onChange={handleBurnAuthChange}
            className={styles.compactSelect}
          >
            <option value="AdminOnly">{tr('Admin Only')}</option>
            <option value="OwnerOnly">{tr('Owner Only')}</option>
            <option value="Both">{tr('Both')}</option>
            <option value="Neither">{tr('Neither')}</option>
          </select>
        </div>

        <div className={styles.settingRow}>
          <div className={styles.settingCopy}>
            <span className={styles.settingLabel}>
              {tr('Admin Address')}
              <FontAwesomeIcon
                icon={faQuestionCircle}
                className={styles.tooltip}
                id="burnAdminTooltip"
                style={resolveCreateSbtTooltipIconStyle()}
              />
            </span>
            <CETooltip placement="right" target="burnAdminTooltip" className={styles.tooltipBubble}>
              {tr('Enter the address that can burn the token.')}
            </CETooltip>
          </div>
          <input
            type="text"
            name="sbtDistribution.burnAdmin"
            value={sbtDistribution.burnAdmin}
            onChange={handleInputChange}
            placeholder={tr('0x... (default: deployer)')}
            className={styles.compactTextInput}
          />
        </div>

        {mintOptionsDisplayState.shouldRenderNetworkSelector ? (
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.settingLabel}>
                {tr('Network')}
                <FontAwesomeIcon
                  icon={faQuestionCircle}
                  className={styles.tooltip}
                  id="networkTooltip"
                  style={resolveCreateSbtTooltipIconStyle()}
                />
              </span>
              <CETooltip placement="right" target="networkTooltip" className={styles.tooltipBubble}>
                {tr('Select the network for minting.')}
              </CETooltip>
            </div>
            <select className={styles.compactSelect} value={authoringChainId} onChange={handleNetworkChange}>
              {chainOptions.map((c: CreateSbtChainOption) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.id})
                </option>
              ))}
            </select>
          </div>
        ) : mintOptionsDisplayState.shouldRenderNetworkReadonly ? (
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.settingLabel}>{tr('Network')}</span>
            </div>
            <span className={styles.readonlyPill}>{authoringChain?.name || tr('Session chain')}</span>
          </div>
        ) : null}

        <div
          className={buildCreateSbtActiveClassName({
            activeClassName: styles.settingRowActive,
            baseClassNames: [styles.settingRow, styles.settingToggleRow],
            shouldUseActiveClass: mintOptionsDisplayState.shouldUsePredictableAddressActiveClass,
          })}
        >
          <label className={styles.settingToggleLabel}>
            <input
              type="checkbox"
              checked={predictableAddressActive}
              disabled={predictableAddressLocked}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => onPredictableAddressToggle(e.target.checked)}
              data-testid={E2E_TESTIDS.SBT_CREATE_PREDICTABLE_TOGGLE}
            />
            <span className={styles.settingCopy}>
              <span className={styles.settingLabel}>
                {tr('Make address predictable before deploy')}
                <FontAwesomeIcon
                  icon={faQuestionCircle}
                  className={styles.tooltip}
                  id="create2SaltTooltip"
                  style={resolveCreateSbtTooltipIconStyle()}
                />
              </span>
            </span>
            <CETooltip placement="right" target="create2SaltTooltip" className={styles.tooltipBubble}>
              {tr('Use deterministic deployment so the {sbt} address is known before on-chain creation.', {
                sbt: t('sbt'),
              })}
            </CETooltip>
          </label>
          {mintOptionsDisplayState.shouldRenderPredictableAddressDetails && (
            <div className={styles.settingRowDetails}>
              <div className={styles.addressPreviewRow}>
                <span className={styles.previewLabel}>{tr('Predicted address')}</span>
                <code className={styles.addressPreviewValue} data-testid={E2E_TESTIDS.SBT_CREATE_PREDICTED_ADDRESS}>
                  {predictedAddressDisplayText}
                </code>
              </div>
              {mintOptionsDisplayState.shouldRenderPredictableAddressBusy && (
                <div className={styles.fieldHelpText}>{tr('Calculating address…')}</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

type RenderCreateSbtDistributionOptionsSectionArgs = {
  distributionOptions: SelectableDistributionOptionConfig[];
  // Locked while a create runs, because the create reads the chosen mode as it goes.
  distributionLocked: boolean;
  actionDisplayState: ActionDisplayState;
  groupPassword: string;
  groupPasswordIsShort: boolean;
  // Locked while a create runs (it uses the password captured at Create) and after it succeeds (the field then
  // holds the only copy of the deployed password).
  groupPasswordLocked: boolean;
  groupPasswordRestoreNotice: boolean;
  groupPasswordWeakConfirmed: boolean;
  sbtDistribution: CreateSbtDistributionState;
  handleInputChange: React.ChangeEventHandler<HTMLInputElement>;
  onGenerateGroupPassword: () => void;
};

export const renderCreateSbtDistributionOptionsSection = ({
  distributionOptions,
  distributionLocked,
  actionDisplayState,
  groupPassword,
  groupPasswordIsShort,
  groupPasswordLocked,
  groupPasswordRestoreNotice,
  groupPasswordWeakConfirmed,
  sbtDistribution,
  handleInputChange,
  onGenerateGroupPassword,
}: RenderCreateSbtDistributionOptionsSectionArgs) => (
  <div className={styles.distributionSection}>
    <div className={styles.distributionGrid}>
      {distributionOptions.map((option) => (
        <label
          key={option.value}
          className={buildCreateSbtActiveClassName({
            activeClassName: styles.distributionCardActive,
            baseClassNames: styles.distributionCard,
            shouldUseActiveClass: option.shouldUseActiveClass,
          })}
        >
          <span className={styles.distributionCardTop}>
            <span className={styles.distributionChoice}>
              <input
                type="radio"
                name="sbtDistribution.distributionOption"
                value={option.value}
                checked={option.selected}
                disabled={distributionLocked}
                onChange={handleInputChange}
              />
              <span>{option.label}</span>
            </span>
            <span className={styles.distributionTooltipWrap}>
              <FontAwesomeIcon
                icon={faQuestionCircle}
                className={styles.tooltip}
                id={option.tooltipId}
                style={resolveCreateSbtTooltipIconStyle()}
              />
              <CETooltip placement="right" target={option.tooltipId} className={styles.tooltipBubble}>
                {option.tooltipText}
              </CETooltip>
            </span>
          </span>
        </label>
      ))}
    </div>

    {actionDisplayState.shouldRenderGroupPasswordInput && (
      <div className={styles.groupPasswordInputContainer}>
        <div className={styles.groupPasswordRow}>
          <input
            type="text"
            name="groupPassword"
            value={groupPassword}
            onChange={handleInputChange}
            placeholder={tr('Enter the group password')}
            aria-label={tr('Group password')}
            className={styles.groupPasswordInput}
            disabled={groupPasswordLocked}
            data-testid={E2E_TESTIDS.SBT_CREATE_GROUP_PASSWORD_INPUT}
          />
          <button
            type="button"
            onClick={onGenerateGroupPassword}
            className={styles.exportButton}
            disabled={groupPasswordLocked}
            data-testid={E2E_TESTIDS.SBT_CREATE_GROUP_PASSWORD_GENERATE}
          >
            {tr('Generate new')}
          </button>
        </div>
        {groupPasswordRestoreNotice && (
          <p className={styles.fieldHelpText} role="status">
            {tr('A new passphrase was generated; the previous one was not saved.')}
          </p>
        )}
        {groupPasswordIsShort && (
          <div className={styles.groupPasswordWarning} data-testid={E2E_TESTIDS.SBT_CREATE_GROUP_PASSWORD_WARNING}>
            <p>
              {trPlural(
                CREATE_SBT_GROUP_PASSWORD_MIN_LENGTH,
                "This group's password check is public on-chain, so a password shorter than {count} character can be guessed offline. Use the generated passphrase or a longer password.",
                "This group's password check is public on-chain, so a password shorter than {count} characters can be guessed offline. Use the generated passphrase or a longer password.",
                { count: CREATE_SBT_GROUP_PASSWORD_MIN_LENGTH },
              )}
            </p>
            <label>
              <input
                type="checkbox"
                name="groupPasswordWeakConfirmed"
                checked={groupPasswordWeakConfirmed}
                disabled={groupPasswordLocked}
                onChange={handleInputChange}
                data-testid={E2E_TESTIDS.SBT_CREATE_GROUP_PASSWORD_CONFIRM}
              />
              <span>{tr('I understand a short password can be guessed offline.')}</span>
            </label>
          </div>
        )}
      </div>
    )}

    <label className={styles.distributionCheckboxRow}>
      <span className={styles.distributionChoice}>
        <input
          type="checkbox"
          name="sbtDistribution.unlisted"
          checked={Boolean(sbtDistribution.unlisted)}
          onChange={handleInputChange}
        />
        <span>{tr('Unlisted')}</span>
      </span>
      <span className={styles.distributionTooltipWrap}>
        <FontAwesomeIcon
          icon={faQuestionCircle}
          className={styles.tooltip}
          id="unlistedTooltip"
          style={resolveCreateSbtTooltipIconStyle()}
        />
        <CETooltip placement="right" target="unlistedTooltip" className={styles.tooltipBubble}>
          {tr(
            'If checked, the {sbt} will not appear in the public list but will still be discoverable via the Arweave transaction if not encrypted.',
            { sbt: t('sbtLower') },
          )}
        </CETooltip>
      </span>
    </label>
  </div>
);

type RenderCreateSbtCreatedGroupPasswordArgs = {
  copied: boolean;
  groupPassword: string;
  onCopy: () => void;
};

// Shown after an unlimited group-password create: nothing else keeps a copy of the password members join with.
export const renderCreateSbtCreatedGroupPassword = ({
  copied,
  groupPassword,
  onCopy,
}: RenderCreateSbtCreatedGroupPasswordArgs) => (
  <div className={styles.shareableBlock}>
    <div className={styles.leftCol}>
      <h3 className={styles.blockTitle}>{tr('Group password')}</h3>
      <div className={styles.groupPasswordRow}>
        <code className={styles.addressPreviewValue}>{groupPassword}</code>
        <button type="button" onClick={onCopy} className={styles.exportButton} aria-label={tr('Copy group password')}>
          <FontAwesomeIcon icon={copied ? faCheck : faClipboard} /> {copied ? tr('Copied') : tr('Copy')}
        </button>
      </div>
      <p className={styles.fieldHelpText}>
        {tr(
          "Members join with this password. Share it separately from the claim link, and keep a copy: it isn't saved anywhere.",
        )}
      </p>
    </div>
  </div>
);
