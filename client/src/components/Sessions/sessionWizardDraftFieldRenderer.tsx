import InterviewSettingsFields from './InterviewSettingsFields';
import ResultsAnalysisSettingsFields from './ResultsAnalysisSettingsFields';
import { type MutableRefObject, type ReactNode } from 'react';
import { Button, FormGroup, Input, Label } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faCaretDown,
  faCaretUp,
  faCheck,
  faExclamationCircle,
  faImage,
  faSpinner,
} from '@fortawesome/free-solid-svg-icons';
import styles from './SessionWizard.module.scss';
import { renderAiOrGateSelect, type RenderAiOrGateSelectParams } from './AiFieldSelect';
import LockableFieldFrame, { type LockableFieldFrameProps } from './LockableFieldFrame';
import BlockLimitsField, { type BlockLimitsFieldProps } from './BlockLimitsField';
import SessionHeaderField, { type SessionHeaderFieldProps } from './SessionHeaderField';
import FeaturedSbtField, { type FeaturedSbtFieldProps } from './FeaturedSbtField';
import CollapsibleFieldGroup from './CollapsibleFieldGroup';
import SessionWizardContractsField from './SessionWizardContractsField';
import SessionColorSchemeField from './SessionColorSchemeField';
import SessionGroupCreationPolicyField from './SessionGroupCreationPolicyField';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { seedGenPrompt } from '../../prompts/seedGenPrompt.js';
import { t } from '../../utilities/ui/terminology.js';
import { toStr } from '../../utilities/shared/primitives.js';
import type { UnknownRecord } from '../../utilities/session/sessionTypes.js';
import { getSessionSlugValidationError } from './sessionWizardSlugValidation';
import { getSessionWizardContractDefaults, getVisibleSessionWizardContractKeys } from './sessionWizardContracts.js';
import {
  getSessionWizardFieldLabel,
  getSessionWizardFieldTooltip,
  shouldHideSessionWizardField,
  type SessionWizardRenderFieldOptions,
} from './sessionWizardFieldDescriptors';
import type { SessionWizardModeFieldPolicy } from './sessionWizardModeFieldPolicy';
import { normalizeSbtSelection, serializeDefaultFeaturedSbtSelections } from './sessionWizardSbtSelections';
import { getChainName } from './sessionWizardCoreUtils';
import {
  getBackgroundResultsAnalysisUnsupportedReason,
  supportsBackgroundResultsAnalysis,
} from './resultsAnalysisSettingsSupport';
import { isSecretFieldPath, isStringArray, shouldLockable } from './sessionWizardGateUtils';
import type { MetadataObjectCollapsedState } from './hooks/useSessionWizardChromeState';
import type { ChainIdLike, NetworkLike, SessionConfigLike, SessionContractsLike } from '../shellTypes';
import type { WorkerPanelProps } from './WorkerPanel';
import { tr } from '../../utilities/i18n/translate';

type DraftState = UnknownRecord &
  NonNullable<WorkerPanelProps['draft']> & {
    sessionHeader?: string;
  };

type GateOption = {
  id: unknown;
  label?: unknown;
  color?: unknown;
};

type EncryptionGateState = UnknownRecord & {
  id: string;
  label?: string;
  color?: string;
};

type StateUpdater<T> = (nextValueOrUpdater: T | ((prev: T) => T)) => void;

export type SessionWizardDraftFieldRenderer = (
  key: string,
  value: unknown,
  path: string[],
  opts?: SessionWizardRenderFieldOptions,
) => ReactNode;

type SessionWizardDraftFieldRendererOptions = {
  blockLimitDuration: number | string;
  blockLimitUnit: string;
  compactSessionHeaderInputRef: MutableRefObject<HTMLInputElement | null>;
  compactSessionHeaderMode: SessionHeaderFieldProps['compactSessionHeaderMode'];
  defaultGateId: string;
  draft: DraftState;
  encryptedFieldGates: UnknownRecord;
  encryptionGates: EncryptionGateState[];
  ensureLightSbtUniverse: FeaturedSbtFieldProps['ensureLightSbtUniverse'];
  fieldErrors: Record<string, string>;
  gateOptions: GateOption[];
  getGateById: (gateId: unknown) => EncryptionGateState | null;
  handleClearSessionHeaderPreview: () => void;
  handlePasteSessionHeaderFromClipboard: SessionHeaderFieldProps['onPaste'];
  handleRemoveDefaultFeaturedSbt: (address: unknown) => void;
  latestBlockStatus: ReactNode;
  latestChainBlock: BlockLimitsFieldProps['latestChainBlock'];
  launchCreateSbtModal: (options: { targetType: string }) => void;
  markBlockStartManual: () => void;
  metadataObjectCollapsed: MetadataObjectCollapsedState;
  modeFieldPolicy?: SessionWizardModeFieldPolicy;
  network: NetworkLike | undefined;
  openContractViewerModal: (contractKey: string) => void;
  openLockKey: string;
  pendingSbtSelectorOptions: FeaturedSbtFieldProps['additionalSBTOptions'];
  privateSlugMode: boolean;
  registryChainId: ChainIdLike | undefined;
  renderSessionWizardInfoTooltip: (options?: {
    id?: string;
    content?: ReactNode;
    placement?: LockableFieldFrameProps['tooltipPlacement'];
    testId?: string;
    ariaLabel?: string;
  }) => ReactNode;
  resolvedActiveSessionSlug: string;
  sbtCacheRevision: unknown;
  selectorSourceChainId: ChainIdLike | null;
  selectorSourceSessionConfig: SessionConfigLike | null | undefined;
  sessionHeaderMode: SessionHeaderFieldProps['sessionHeaderMode'];
  sessionHeaderPreviewSrc: SessionHeaderFieldProps['sessionHeaderPreviewSrc'];
  sessionHeaderUploadStatus: SessionHeaderFieldProps['sessionHeaderUploadStatus'];
  sessionHeaderUploadStatusTone: SessionHeaderFieldProps['sessionHeaderUploadStatusTone'];
  sessionWizardTooltipsEnabled: boolean;
  showPromptPreview: boolean;
  slugAvailability: { status?: string };
  slugPinnedByPendingSbtDrafts: boolean;
  togglePrivateSlugMode: () => void;
  updateArrayValue: (path: string[], raw: string, asJson?: boolean) => void;
  updateDraftValue: (path: string[], value: unknown) => void;
  workerSecretsEnabled: boolean;
  normalizeGateIds: (value: unknown) => string[];
  setBlockLimitDuration: (value: string) => void;
  setBlockLimitUnit: (value: string) => void;
  setCompactSessionHeaderMode: StateUpdater<string>;
  setDefaultGateId: (gateId: string) => void;
  setEncryptedFieldGates: StateUpdater<UnknownRecord>;
  setMetadataObjectCollapsed: (updater: (prev: MetadataObjectCollapsedState) => MetadataObjectCollapsedState) => void;
  setOpenLockKey: StateUpdater<string>;
  setSessionHeaderFile: (file: File | null) => boolean;
  setSessionHeaderMode: StateUpdater<string>;
  setSessionHeaderStatus: (message: string) => void;
  setShowPromptPreview: StateUpdater<boolean>;
  setWorkerUrlAutoFilled: (value: boolean) => void;
};

const pathKey = (path: string[]): string => path.join('.');

export const buildSessionWizardDraftFieldRenderer = ({
  blockLimitDuration,
  blockLimitUnit,
  compactSessionHeaderInputRef,
  compactSessionHeaderMode,
  defaultGateId,
  draft,
  encryptedFieldGates,
  encryptionGates,
  ensureLightSbtUniverse,
  fieldErrors,
  gateOptions,
  getGateById,
  handleClearSessionHeaderPreview,
  handlePasteSessionHeaderFromClipboard,
  handleRemoveDefaultFeaturedSbt,
  latestBlockStatus,
  latestChainBlock,
  launchCreateSbtModal,
  markBlockStartManual,
  metadataObjectCollapsed,
  modeFieldPolicy,
  network,
  normalizeGateIds,
  openContractViewerModal,
  openLockKey,
  pendingSbtSelectorOptions,
  privateSlugMode,
  registryChainId,
  renderSessionWizardInfoTooltip,
  resolvedActiveSessionSlug,
  sbtCacheRevision,
  selectorSourceChainId,
  selectorSourceSessionConfig,
  sessionHeaderMode,
  sessionHeaderPreviewSrc,
  sessionHeaderUploadStatus,
  sessionHeaderUploadStatusTone,
  sessionWizardTooltipsEnabled,
  setBlockLimitDuration,
  setBlockLimitUnit,
  setCompactSessionHeaderMode,
  setDefaultGateId,
  setEncryptedFieldGates,
  setMetadataObjectCollapsed,
  setOpenLockKey,
  setSessionHeaderFile,
  setSessionHeaderMode,
  setSessionHeaderStatus,
  setShowPromptPreview,
  setWorkerUrlAutoFilled,
  showPromptPreview,
  slugAvailability,
  slugPinnedByPendingSbtDrafts,
  togglePrivateSlugMode,
  updateArrayValue,
  updateDraftValue,
  workerSecretsEnabled,
}: SessionWizardDraftFieldRendererOptions): SessionWizardDraftFieldRenderer => {
  const renderField: SessionWizardDraftFieldRenderer = (
    key,
    value,
    path,
    opts: SessionWizardRenderFieldOptions = {},
  ) => {
    const forceShow = !!opts.forceShow;
    const currentPath = [...path, key];
    if (
      shouldHideSessionWizardField({
        forceShow,
        key,
        path,
        currentPath,
        modeFieldPolicy,
      })
    ) {
      return null;
    }
    const keyString = pathKey(currentPath);
    const isSlugField = keyString === 'slug';
    const displayLabel =
      keyString === 'contracts' && modeFieldPolicy?.visibleContractKeys.join(',') === 'sbtFactory'
        ? tr('On-chain Group Factory')
        : getSessionWizardFieldLabel(keyString, key);
    const isSecretPath = isSecretFieldPath(currentPath);
    const canLock = shouldLockable(value) && (!isSecretPath || !workerSecretsEnabled);
    if (!forceShow && isSecretPath && workerSecretsEnabled) return null;
    const isDefaultFilterState = keyString === 'defaultFilterState';
    const isQuestionsPrompt = keyString === 'questionsGenPrompt';
    const isSessionHeaderField = keyString === 'sessionHeader';
    const isCorsWorkerField = keyString === 'corsWorkerUrl';
    const isNetworkChainField = keyString === 'networkChainId';
    if (path.length === 0 && key === 'sessionModeProfile') return null;
    const e2eTestId = (() => {
      if (keyString === 'sessionName') return E2E_TESTIDS.WIZARD_SESSION_NAME;
      if (keyString === 'sessionInfo') return E2E_TESTIDS.WIZARD_SESSION_INFO;
      if (keyString === 'slug') return E2E_TESTIDS.WIZARD_SLUG;
      if (keyString === 'corsWorkerUrl') return E2E_TESTIDS.WIZARD_WORKER_URL;
      if (keyString === 'sessionEndsAt') return E2E_TESTIDS.WIZARD_SESSION_ENDS_AT;
      if (keyString === 'interviewMode.realtimeModel') return E2E_TESTIDS.WIZARD_INTERVIEW_REALTIME_MODEL;
      return '';
    })();
    const gateIds = gateOptions.map((opt) => toStr(opt.id).trim()).filter(Boolean);
    const selectedGateIds = !isSlugField
      ? normalizeGateIds(encryptedFieldGates[keyString]).filter((id) => gateIds.includes(id))
      : [];
    const primaryGate = selectedGateIds.length === 1 ? getGateById(selectedGateIds[0]) : null;
    const primaryGateLabel = toStr(primaryGate?.label).trim();
    const primaryGateColor = toStr(primaryGate?.color).trim();
    const locked = selectedGateIds.length > 0;
    const lockActive = isSlugField ? privateSlugMode : locked;
    // Unprotected fields show no badge; the lock button explains how to add an access rule.
    const defaultLockLabel = '';
    const lockBadgeLabel: ReactNode = isSlugField
      ? tr('ID')
      : selectedGateIds.length === 0
        ? defaultLockLabel
        : selectedGateIds.length === 1
          ? primaryGateLabel || selectedGateIds[0] || defaultLockLabel
          : tr('{count} {gates}', { count: selectedGateIds.length, gates: t('gatesLower') });
    const showLockBadge = !!lockBadgeLabel;
    const lockBadgeStyle =
      !isSlugField && selectedGateIds.length === 1 && primaryGateColor
        ? { borderColor: primaryGateColor, color: primaryGateColor }
        : undefined;
    const lockTitle = isSlugField
      ? slugPinnedByPendingSbtDrafts
        ? tr('Queued {sbt} drafts pinned this session URL. Remove them before changing the slug.', { sbt: t('sbt') })
        : privateSlugMode
          ? tr('Private URL mode enabled (uses session ID). Click to restore manual URL.')
          : tr('Use session ID as the URL (private mode). This does not encrypt the URL.')
      : locked
        ? selectedGateIds.length === 1
          ? tr('Locked with {gate}. Click to edit or unlock.', { gate: primaryGateLabel || selectedGateIds[0] })
          : tr('Locked with {count} {gates}. Click to edit or unlock.', {
              count: selectedGateIds.length,
              gates: t('gatesLower'),
            })
        : tr('Click to lock with a {gate}.', { gate: t('gateLower') });
    const lockIconStyle =
      !isSlugField && selectedGateIds.length === 1 && primaryGateColor ? { color: primaryGateColor } : undefined;
    const handleLockClick = () => {
      if (isSlugField) {
        if (slugPinnedByPendingSbtDrafts) return;
        togglePrivateSlugMode();
      }
    };
    const tooltipId = `gw-tip-${keyString.replace(/[^a-z0-9_-]/gi, '-')}`;
    const tooltipText = getSessionWizardFieldTooltip(currentPath, value);
    const chainName = /chainid$/i.test(keyString) ? getChainName(value as ChainIdLike) : '';
    const displayLabelText = chainName ? `${displayLabel} (${chainName})` : displayLabel;
    const fieldTooltipPlacement: LockableFieldFrameProps['tooltipPlacement'] = 'right';
    const fieldTooltipControl = renderSessionWizardInfoTooltip({
      id: tooltipId,
      content: tooltipText,
      placement: fieldTooltipPlacement,
      ariaLabel: tr('{label} info', { label: displayLabelText }),
    });
    const slugValidationError = isSlugField ? getSessionSlugValidationError(value) : '';
    const fieldGateLockProps = !isSlugField
      ? {
          gateOptions,
          selectedGateIds,
          onChangeSelectedGateIds: (nextIds: unknown) => {
            const filtered = normalizeGateIds(nextIds).filter((id) => gateIds.includes(id));
            setEncryptedFieldGates((prev) => {
              const next = { ...(prev || {}) };
              if (!filtered.length) {
                delete next[keyString];
                return next;
              }
              next[keyString] = filtered.length === 1 ? filtered[0] : filtered;
              return next;
            });
            if (!filtered.length) setOpenLockKey('');
          },
          open: openLockKey === keyString,
          onToggleOpen: (nextOpen: boolean) => setOpenLockKey(nextOpen ? keyString : ''),
          disabled: !gateIds.length,
          showDots: true,
        }
      : null;
    const fieldFrameProps: LockableFieldFrameProps = {
      label: displayLabelText,
      tooltipText,
      tooltipId,
      tooltipPlacement: fieldTooltipPlacement,
      tooltipAriaLabel: tr('{label} info', { label: displayLabelText }),
      tooltipsEnabled: sessionWizardTooltipsEnabled,
      canLock,
      isLocked: lockActive,
      onLockToggle: handleLockClick,
      lockTitle,
      lockBadgeLabel: showLockBadge ? lockBadgeLabel : '',
      lockBadgeStyle,
      lockIconStyle,
      gateLockProps: fieldGateLockProps,
    };

    const aiOrGateSelect = renderAiOrGateSelect({
      keyString,
      value,
      currentPath,
      displayLabelText,
      fieldTooltipControl,
      onUpdateDraftValue: updateDraftValue,
      draft: draft as RenderAiOrGateSelectParams['draft'],
      encryptionGates,
      defaultGateId,
      onSetDefaultGateId: setDefaultGateId,
    });
    if (aiOrGateSelect) return aiOrGateSelect;

    if (keyString === 'defaultFeaturedSBTs') {
      const selections = normalizeSbtSelection(value);
      const uniqueSelections = selections.filter((sbt, idx, arr) => {
        const addr = toStr(sbt.address).toLowerCase();
        return addr && arr.findIndex((other) => toStr(other.address).toLowerCase() === addr) === idx;
      });
      return (
        <FeaturedSbtField
          key={keyString}
          label={displayLabelText}
          tooltipControl={fieldTooltipControl}
          createButtonLabel={tr('Create {sbt}', { sbt: t('sbt') })}
          onCreateSbt={() => launchCreateSbtModal({ targetType: 'defaultFeaturedSBTs' })}
          selectedSBTs={uniqueSelections}
          onSelectionsChange={(next) => {
            updateDraftValue(['defaultFeaturedSBTs'], serializeDefaultFeaturedSbtSelections(next));
          }}
          onRemove={(address) => handleRemoveDefaultFeaturedSbt(address)}
          selectorLabel={tr('Choose {sbts} to feature by default', { sbts: t('sbts') })}
          network={network}
          additionalSBTOptions={pendingSbtSelectorOptions}
          chainId={selectorSourceChainId}
          sessionSlug={selectorSourceSessionConfig?.slug || resolvedActiveSessionSlug || ''}
          sessionConfig={selectorSourceSessionConfig}
          sbtCacheRevision={sbtCacheRevision}
          ensureLightSbtUniverse={ensureLightSbtUniverse}
        />
      );
    }

    if (path.length === 0 && key === 'contracts') {
      const contracts: SessionContractsLike =
        value && typeof value === 'object' && !Array.isArray(value) ? (value as SessionContractsLike) : {};
      const defaults = getSessionWizardContractDefaults(registryChainId);
      const visibleKeys = getVisibleSessionWizardContractKeys(
        contracts,
        defaults,
        modeFieldPolicy?.visibleContractKeys,
      );
      const isCollapsed = metadataObjectCollapsed.contracts;
      return (
        <SessionWizardContractsField
          key={keyString}
          title={displayLabel}
          contracts={contracts}
          defaults={defaults}
          visibleKeys={visibleKeys}
          isCollapsed={isCollapsed}
          onToggleCollapsed={() => setMetadataObjectCollapsed((prev) => ({ ...prev, contracts: !prev.contracts }))}
          onAddressChange={(contractKey, address) => updateDraftValue(['contracts', contractKey, 'address'], address)}
          onOpenContractViewer={openContractViewerModal}
          renderInfoTooltip={renderSessionWizardInfoTooltip}
        />
      );
    }

    if (path.length === 0 && key === 'faucet') {
      const faucet = value && typeof value === 'object' ? value : {};
      const isCollapsed = metadataObjectCollapsed.faucet;
      return (
        <CollapsibleFieldGroup
          key={keyString}
          title={displayLabel}
          isCollapsed={isCollapsed}
          toggleAriaLabel={
            isCollapsed
              ? tr('{label} expand', { label: displayLabel })
              : tr('{label} collapse', { label: displayLabel })
          }
          onToggleCollapsed={() => setMetadataObjectCollapsed((prev) => ({ ...prev, faucet: !prev.faucet }))}
        >
          {!isCollapsed &&
            Object.entries(faucet).map(([childKey, childValue]) => renderField(childKey, childValue, currentPath))}
        </CollapsibleFieldGroup>
      );
    }

    if (path.length === 0 && key === 'ai') {
      const ai = value && typeof value === 'object' ? value : {};
      const isCollapsed = metadataObjectCollapsed.ai;
      return (
        <CollapsibleFieldGroup
          key={keyString}
          title={displayLabel}
          isCollapsed={isCollapsed}
          toggleAriaLabel={
            isCollapsed
              ? tr('{label} expand', { label: displayLabel })
              : tr('{label} collapse', { label: displayLabel })
          }
          onToggleCollapsed={() => setMetadataObjectCollapsed((prev) => ({ ...prev, ai: !prev.ai }))}
        >
          {!isCollapsed &&
            Object.entries(ai).map(([childKey, childValue]) => renderField(childKey, childValue, currentPath))}
        </CollapsibleFieldGroup>
      );
    }

    if (path.length === 0 && key === 'lit') return null;

    if (path.length === 0 && key === 'storageProfile') return null;

    if (path.length === 0 && key === 'appearance') {
      const appearanceValue = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      return (
        <SessionColorSchemeField
          key={keyString}
          isCollapsed={metadataObjectCollapsed.appearance}
          value={appearanceValue}
          onChange={(nextAppearance) => updateDraftValue(['appearance'], nextAppearance)}
          onToggleCollapsed={() => setMetadataObjectCollapsed((prev) => ({ ...prev, appearance: !prev.appearance }))}
        />
      );
    }

    if (path.length === 0 && key === 'interviewMode') return null;

    if (path.length === 0 && key === 'interviewModeEnabled') {
      const interviewEnabled = value !== false;
      return (
        <section key={keyString} className={styles.interviewModePanel} aria-label={tr('Voice interview settings')}>
          <LockableFieldFrame
            {...fieldFrameProps}
            labelInlineControl={
              <Input
                type="checkbox"
                checked={interviewEnabled}
                onChange={(e) => updateDraftValue(currentPath, !!e.target.checked)}
                className={`${styles.inlineCheckbox} ${styles.interviewModeToggleCheckbox}`}
              />
            }
          />
          {interviewEnabled ? (
            <div className={styles.interviewModePanelBody}>
              <InterviewSettingsFields
                value={draft.interviewMode}
                onChange={(next) => updateDraftValue(['interviewMode'], next)}
              />
            </div>
          ) : null}
        </section>
      );
    }

    if (path.length === 0 && key === 'resultsAnalysis') {
      const backgroundAutoSupported = supportsBackgroundResultsAnalysis(draft);
      return (
        <ResultsAnalysisSettingsFields
          key={keyString}
          value={value}
          onChange={(next) => updateDraftValue(['resultsAnalysis'], next)}
          backgroundAutoSupported={backgroundAutoSupported}
          unsupportedReason={backgroundAutoSupported ? '' : getBackgroundResultsAnalysisUnsupportedReason(draft)}
        />
      );
    }

    if (path.length === 0 && key === 'groupCreationPolicy') {
      const sessionModeProfile = draft.sessionModeProfile as { authority?: { mode?: unknown } } | null | undefined;
      return (
        <SessionGroupCreationPolicyField
          key={keyString}
          value={value}
          isWorkerCanonical={sessionModeProfile?.authority?.mode === 'worker_canonical'}
          onChange={(nextPolicy) => updateDraftValue(['groupCreationPolicy'], nextPolicy)}
        />
      );
    }

    if (path.length === 0 && key === 'blockLimits') {
      return (
        <BlockLimitsField
          key={keyString}
          blockLimits={value as BlockLimitsFieldProps['blockLimits']}
          onStartChange={(raw) => {
            markBlockStartManual();
            updateDraftValue(['blockLimits', 'start'], raw === '' ? null : Number(raw));
          }}
          blockLimitDuration={blockLimitDuration}
          blockLimitUnit={blockLimitUnit}
          onDurationChange={setBlockLimitDuration}
          onUnitChange={setBlockLimitUnit}
          latestChainBlock={latestChainBlock}
          latestBlockStatus={latestBlockStatus}
          label={displayLabelText}
          tooltipControl={fieldTooltipControl}
        />
      );
    }

    if (path.length === 0 && key === 'sessionEndsAt') {
      const raw = toStr(value).trim();
      const parsed = raw ? new Date(raw) : null;
      const localValue =
        parsed && Number.isFinite(parsed.getTime())
          ? new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
          : raw;
      return (
        <LockableFieldFrame key={keyString} {...fieldFrameProps} fieldError={fieldErrors[keyString]}>
          <Input
            type="datetime-local"
            value={localValue}
            data-testid={e2eTestId || undefined}
            onChange={(event) => updateDraftValue(currentPath, event.target.value)}
          />
          <div className={styles.helperText}>
            {tr(
              'Optional. Participant submissions and group mutations stop at this time; existing groups and results stay readable.',
            )}
          </div>
        </LockableFieldFrame>
      );
    }

    if (Array.isArray(value)) {
      const isFlat = isStringArray(value);
      const display = isFlat ? value.join('\n') : JSON.stringify(value, null, 2);
      return (
        <LockableFieldFrame key={keyString} {...fieldFrameProps} fieldError={fieldErrors[keyString]}>
          <Input
            type="textarea"
            rows="4"
            value={display}
            onChange={(e) => updateArrayValue(currentPath, e.target.value, !isFlat)}
            className={styles.textarea}
          />
        </LockableFieldFrame>
      );
    }

    if (value && typeof value === 'object') {
      const childNodes = Object.entries(value)
        .map(([childKey, childValue]) => renderField(childKey, childValue, currentPath))
        .filter(Boolean);
      return (
        <div key={keyString} className={styles.objectGroup}>
          <div className={styles.objectHeader}>
            <div className={styles.objectTitle}>{displayLabel}</div>
          </div>
          <div className={styles.objectBody}>
            {childNodes.length ? (
              childNodes
            ) : (
              <div className={styles.helperText}>
                {key === 'arweave' && workerSecretsEnabled
                  ? tr('Arweave keys are stored in worker secrets.')
                  : tr('No editable fields in this section yet.')}
              </div>
            )}
          </div>
        </div>
      );
    }

    const isBool = typeof value === 'boolean';
    const isNumber = typeof value === 'number';
    if (isBool) {
      const checkboxClass = keyString === 'autoFeatureSBTsBySessionSlug' ? styles.checkboxOffset : '';
      return (
        <LockableFieldFrame
          key={keyString}
          {...fieldFrameProps}
          labelInlineControl={
            <Input
              type="checkbox"
              checked={!!value}
              onChange={(e) => updateDraftValue(currentPath, !!e.target.checked)}
              disabled={isDefaultFilterState || isNetworkChainField}
              className={`${styles.inlineCheckbox} ${checkboxClass}`}
            />
          }
        />
      );
    }
    if (isSessionHeaderField) {
      return (
        <LockableFieldFrame
          key={keyString}
          {...fieldFrameProps}
          label={tr('Image')}
          labelPrefix={<FontAwesomeIcon icon={faImage} className={styles.compactSessionHeaderIcon} />}
        >
          <SessionHeaderField
            value={draft?.sessionHeader}
            sessionHeaderMode={sessionHeaderMode}
            compactSessionHeaderMode={compactSessionHeaderMode}
            sessionHeaderPreviewSrc={sessionHeaderPreviewSrc}
            sessionHeaderUploadStatus={sessionHeaderUploadStatus}
            sessionHeaderUploadStatusTone={sessionHeaderUploadStatusTone}
            compactSessionHeaderInputRef={compactSessionHeaderInputRef}
            onCompactUrlChange={(event) => {
              updateDraftValue(['sessionHeader'], event.target.value);
              setSessionHeaderStatus('');
            }}
            onToggleCompactUrlMode={() => {
              setCompactSessionHeaderMode((prev) => (prev === 'url' ? 'idle' : 'url'));
              setSessionHeaderMode('url');
              setSessionHeaderFile(null);
              setSessionHeaderStatus('');
            }}
            onPaste={handlePasteSessionHeaderFromClipboard}
            // Only a chosen file replaces the picture: closing the file chooser leaves a typed link in place.
            onCompactUploadClick={() => {
              setSessionHeaderStatus('');
              if (compactSessionHeaderInputRef.current) {
                compactSessionHeaderInputRef.current.click();
              }
            }}
            onCompactFileChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (!setSessionHeaderFile(file)) {
                event.target.value = '';
                return;
              }
              setCompactSessionHeaderMode('idle');
              setSessionHeaderMode('upload');
              setSessionHeaderStatus('');
            }}
            onClear={handleClearSessionHeaderPreview}
          />
        </LockableFieldFrame>
      );
    }

    if (isQuestionsPrompt) {
      const promptPreview = seedGenPrompt.replace('<GroupCustomInstructions>', toStr(value || ''));
      return (
        <FormGroup key={keyString} className={styles.fieldGroup}>
          <div className={styles.fieldHeader}>
            <div className={styles.fieldLabelRow}>
              <Label>{displayLabelText}</Label>
              {fieldTooltipControl}
            </div>
            <Button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setShowPromptPreview((prev) => !prev)}
            >
              {tr('Preview prompt')}{' '}
              <FontAwesomeIcon icon={showPromptPreview ? faCaretUp : faCaretDown} style={{ marginLeft: 6 }} />
            </Button>
          </div>
          <Input
            type="textarea"
            rows="4"
            value={toStr(value)}
            onChange={(e) => updateDraftValue(currentPath, e.target.value)}
            className={styles.textarea}
          />
          {showPromptPreview && (
            <div className={styles.promptPreview}>
              <pre className={styles.promptPreviewText}>{promptPreview}</pre>
            </div>
          )}
        </FormGroup>
      );
    }
    return (
      <LockableFieldFrame
        key={keyString}
        {...fieldFrameProps}
        lockTrailingContent={
          isSlugField ? (
            <>
              {!privateSlugMode && slugAvailability.status === 'checking' && (
                <FontAwesomeIcon
                  icon={faSpinner}
                  spin
                  style={{ marginLeft: 6, opacity: 0.5, fontSize: 12 }}
                  title={tr('Checking availability…')}
                />
              )}
              {!privateSlugMode && slugAvailability.status === 'available' && (
                <FontAwesomeIcon
                  icon={faCheck}
                  style={{ marginLeft: 6, color: 'var(--ce-status-success-text)', fontSize: 12 }}
                  title={tr('Slug available')}
                  data-testid={E2E_TESTIDS.WIZARD_SLUG_AVAILABLE}
                />
              )}
              {!privateSlugMode && slugAvailability.status === 'taken' && (
                <FontAwesomeIcon
                  icon={faExclamationCircle}
                  style={{ marginLeft: 6, color: 'var(--ce-status-warning-text)', fontSize: 12 }}
                  title={tr('Slug already taken')}
                  data-testid={E2E_TESTIDS.WIZARD_SLUG_TAKEN}
                />
              )}
            </>
          ) : null
        }
        fieldError={slugValidationError}
      >
        <Input
          type={isNumber ? 'number' : 'text'}
          value={value == null ? '' : typeof value === 'number' ? value : toStr(value)}
          disabled={
            isDefaultFilterState ||
            isNetworkChainField ||
            (isSlugField && (privateSlugMode || slugPinnedByPendingSbtDrafts))
          }
          data-testid={e2eTestId || undefined}
          onChange={(e) => {
            const raw = e.target.value;
            if (isCorsWorkerField) setWorkerUrlAutoFilled(false);
            updateDraftValue(currentPath, isNumber ? Number(raw) : raw);
          }}
        />
        {isSlugField && slugPinnedByPendingSbtDrafts && (
          <div className={styles.helperText}>
            {tr(
              'Queued {sbt} drafts pinned this slug so their uploaded metadata stays aligned with the final session URL.',
              {
                sbt: t('sbt'),
              },
            )}
          </div>
        )}
      </LockableFieldFrame>
    );
  };

  return renderField;
};
