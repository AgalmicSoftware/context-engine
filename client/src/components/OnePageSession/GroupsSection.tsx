import React, { Suspense, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faCaretDown,
  faCaretUp,
  faExpand,
  faPlus,
  faQuestionCircle,
  faSyncAlt,
} from '@fortawesome/free-solid-svg-icons';
import { resolveAdminCapabilities } from '../Admin/adminPageHelpers';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection.js';
import { t } from '../../utilities/ui/terminology.js';
import { lazyWithRetry } from '../../utilities/ui/lazyImportRetry.js';
import {
  GROUP_CREATION_POLICIES,
  LEGACY_GROUP_CREATION_POLICY,
  resolveGroupCreationPolicy,
} from '../../utilities/session/groupCreationPolicy';
import styles from './OnePageSession.module.scss';
import { SESSION_GROUPS_SECTION_ID } from './sessionSectionIds';
import WorkerGroupsLoading from './WorkerGroupsLoading';
import WorkerSessionGroupsPanel from './WorkerSessionGroupsPanel';
import LinkedWorkerGroup, { type LinkedWorkerGroupReference } from './LinkedWorkerGroup';
import { tr } from '../../utilities/i18n/translate';

// Only registry (on-chain) sessions render the SBT groups page, so Worker-native Groups skip its code.
const SBTsPage = lazyWithRetry(() => import('../SBTs/SBTsPage'));

export type GroupsSectionProps = {
  sectionRef?: React.Ref<HTMLDivElement>;
  requestedGroupId?: string;
  onRequestedGroupHandled?: () => void;
  account: unknown;
  autoMintingMode: boolean;
  blockLimits: Record<string, unknown> | null;
  contracts: Record<string, unknown> | null;
  defaultFeaturedSBTs: unknown;
  defaultSbtTags: unknown;
  embeddedGroupsSessionConfig: unknown;
  embeddedGroupsSessionSlug: string;
  ensureLightSbtDiscovery?: unknown;
  ensureLightSbtUniverse?: unknown;
  isSBTCacheReady: unknown;
  loginComplete: unknown;
  network: Record<string, unknown> | null;
  networkChainId: string | number | null;
  provider: unknown;
  refreshSbtData: unknown;
  resolvedSessionConfig: unknown;
  sbtRealtimeCoverageBySlug: unknown;
  sbtScanProgressBySlug: unknown;
  sessionInfo: React.ReactNode;
  sessionName: unknown;
  showEmbeddedCreateGroup: boolean;
  showGroups: boolean;
  toggleLoginModal: unknown;
  onGroupsViewAll: (event: React.MouseEvent<HTMLElement>) => void;
  onToggleEmbeddedCreateGroup: (event?: React.MouseEvent<HTMLElement>) => void;
  onToggleGroups: () => void;
};

const renderSectionHeading = (title: React.ReactNode, subtitle: React.ReactNode) => (
  <span className={styles.sectionHeaderText}>
    <span className={styles.sectionHeaderTitle}>{title}</span>
    {subtitle ? <span className={styles.sectionHeaderSubtitle}>{subtitle}</span> : null}
  </span>
);

type ConfiguredOnChainCondition = {
  chainId: number;
  contract: string;
  anyOrAll: 'any' | 'all';
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const readConfiguredOnChainConditions = (sessionConfig: unknown): ConfiguredOnChainCondition[] => {
  const config = asRecord(sessionConfig);
  const profile = asRecord(config.sessionModeProfile);
  const storage = asRecord(profile.storage);
  const payloadAccessControl = asRecord(storage.payloadAccessControl);
  const encryption = asRecord(profile.encryption);
  const documents = [payloadAccessControl.accessConditions, encryption.accessConditions];
  const seen = new Set<string>();
  const conditions: ConfiguredOnChainCondition[] = [];

  documents.forEach((document) => {
    const source = asRecord(document);
    const rows = Array.isArray(source.conditions) ? source.conditions : [];
    rows.forEach((row) => {
      const condition = asRecord(row);
      if (String(condition.kind || '').trim() !== 'sbt_onchain') return;
      const chainId = Number(condition.chainId || 0);
      const contract = String(condition.contract || '').trim();
      if (!Number.isSafeInteger(chainId) || chainId <= 0 || !contract) return;
      const anyOrAll = String(condition.anyOrAll || '').trim() === 'all' ? 'all' : 'any';
      const key = `${chainId}:${contract.toLowerCase()}:${anyOrAll}`;
      if (seen.has(key)) return;
      seen.add(key);
      conditions.push({ chainId, contract, anyOrAll });
    });
  });

  return conditions;
};

const OnePageSessionGroupsSection = ({
  sectionRef,
  requestedGroupId = '',
  onRequestedGroupHandled,
  account,
  autoMintingMode,
  blockLimits,
  contracts,
  defaultFeaturedSBTs,
  defaultSbtTags,
  embeddedGroupsSessionConfig,
  embeddedGroupsSessionSlug,
  ensureLightSbtDiscovery,
  ensureLightSbtUniverse,
  isSBTCacheReady,
  loginComplete,
  network,
  networkChainId,
  provider,
  refreshSbtData,
  resolvedSessionConfig,
  sbtRealtimeCoverageBySlug,
  sbtScanProgressBySlug,
  sessionInfo,
  sessionName,
  showEmbeddedCreateGroup,
  showGroups,
  toggleLoginModal,
  onGroupsViewAll,
  onToggleEmbeddedCreateGroup,
  onToggleGroups,
}: GroupsSectionProps) => {
  const [workerGroupsRefreshNonce, setWorkerGroupsRefreshNonce] = useState(0);
  const sessionConfigForGroups =
    embeddedGroupsSessionConfig && typeof embeddedGroupsSessionConfig === 'object'
      ? embeddedGroupsSessionConfig
      : resolvedSessionConfig;
  const linkedGroups = asRecord(sessionConfigForGroups).linkedWorkerGroups;
  const groupReferences = Array.isArray(linkedGroups) ? (linkedGroups as LinkedWorkerGroupReference[]) : [];
  const groupCapabilities = resolveSessionCapabilityProjection(sessionConfigForGroups);
  const usesWorkerNativeGroups =
    groupCapabilities.source === 'profile' && groupCapabilities.profileValid && groupCapabilities.isWorkerCanonical;
  const usesRegistryGroups =
    (groupCapabilities.source === 'profile' &&
      groupCapabilities.profileValid &&
      groupCapabilities.isRegistryCanonical) ||
    (groupCapabilities.source === 'legacy_registry' && groupCapabilities.isRegistryCanonical);
  const usesConfiguredOnChainGates = usesWorkerNativeGroups && groupCapabilities.usesOnChainSbt;
  const configuredOnChainConditions = usesConfiguredOnChainGates
    ? readConfiguredOnChainConditions(sessionConfigForGroups)
    : [];
  const groupAdminCapabilities = resolveAdminCapabilities({
    account,
    sessionConfig:
      sessionConfigForGroups && typeof sessionConfigForGroups === 'object'
        ? (sessionConfigForGroups as Record<string, unknown>)
        : null,
  });
  const canAttemptWorkerGroupCreate =
    groupAdminCapabilities.canAdminWorker || !groupAdminCapabilities.workerAdminAddress;
  const groupCreationPolicy = resolveGroupCreationPolicy(
    sessionConfigForGroups,
    usesRegistryGroups ? GROUP_CREATION_POLICIES.PARTICIPANTS : LEGACY_GROUP_CREATION_POLICY,
  );
  const participantGroupCreationEnabled = groupCreationPolicy === GROUP_CREATION_POLICIES.PARTICIPANTS;
  const canCreateGroup =
    (usesRegistryGroups && (participantGroupCreationEnabled || groupAdminCapabilities.canAdminRegistry)) ||
    (usesWorkerNativeGroups && (participantGroupCreationEnabled || canAttemptWorkerGroupCreate));

  return (
    <div
      ref={sectionRef}
      id={SESSION_GROUPS_SECTION_ID}
      className={`${styles.sectionContainer} ${showGroups ? styles.sectionExpanded : ''}`}
    >
      <div
        className={`${styles.sectionHeaderRow} ${styles.groupsHeaderRow} ${usesWorkerNativeGroups ? styles.workerGroupsHeaderRow : ''}`}
      >
        <h2 onClick={onToggleGroups} className={styles.sectionHeader} data-testid={E2E_TESTIDS.SESSION_GROUPS_TOGGLE}>
          {showGroups ? (
            <FontAwesomeIcon icon={faCaretUp} className={styles.sectionToggleIcon} />
          ) : (
            <FontAwesomeIcon icon={faCaretDown} className={styles.sectionToggleIcon} />
          )}
          {renderSectionHeading(
            usesRegistryGroups ? t('sbts') : tr('Groups'),
            showGroups ? null : tr('Join or Create'),
          )}
          {showGroups ? (
            <div
              className={`${styles.tooltip} ${styles.sectionHeaderTooltip}`}
              onClick={(event: React.MouseEvent<HTMLElement>) => event.stopPropagation()}
            >
              <FontAwesomeIcon icon={faQuestionCircle} />
              <span className={styles.tooltiptext}>
                {tr('Use groups to organize people and manage access to shared content and tools.')}
              </span>
            </div>
          ) : null}
        </h2>

        {showGroups ? (
          <div className={styles.sectionHeaderActionsScroller}>
            <div className={styles.sectionHeaderActions}>
              {usesRegistryGroups ? (
                <button type="button" onClick={onGroupsViewAll} className={styles.sectionHeaderActionButton}>
                  <FontAwesomeIcon icon={faExpand} />
                  {tr('View All')}
                </button>
              ) : null}
              {canCreateGroup ? (
                <button
                  type="button"
                  onClick={onToggleEmbeddedCreateGroup}
                  className={styles.sectionHeaderActionButton}
                  data-testid={E2E_TESTIDS.SBTS_CREATE_TOGGLE}
                >
                  <FontAwesomeIcon icon={faPlus} />
                  {showEmbeddedCreateGroup ? tr('Exit') : tr('Create')}
                </button>
              ) : null}
              {usesWorkerNativeGroups ? (
                <button
                  type="button"
                  onClick={() => setWorkerGroupsRefreshNonce((nonce) => nonce + 1)}
                  className={styles.groupsRefreshButton}
                  data-ce-control-appearance="frameless"
                  aria-label={tr('Refresh groups')}
                  title={tr('Refresh groups')}
                >
                  <FontAwesomeIcon icon={faSyncAlt} />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {showGroups ? (
        <div className={styles.miniSectionContent}>
          {usesWorkerNativeGroups ? (
            <>
              {groupReferences.map((reference) => (
                <LinkedWorkerGroup
                  key={`${reference.sessionId}:${reference.groupId}`}
                  reference={reference}
                  account={account}
                  provider={provider}
                  networkChainId={networkChainId}
                  refreshNonce={workerGroupsRefreshNonce}
                  toggleLoginModal={toggleLoginModal as ((open: boolean) => void) | undefined}
                />
              ))}
              <WorkerSessionGroupsPanel
                account={account}
                provider={provider}
                networkChainId={networkChainId}
                sessionConfig={sessionConfigForGroups}
                sessionName={String(sessionName || '')}
                sessionSlug={embeddedGroupsSessionSlug}
                showCreate={showEmbeddedCreateGroup}
                refreshNonce={workerGroupsRefreshNonce}
                showGroupDescriptions={false}
                showMembershipListHeader={false}
                showEmptyState={groupReferences.length === 0}
                showLoadingState={groupReferences.length === 0}
                inlineDetails
                requestedGroupId={requestedGroupId}
                onRequestedGroupHandled={onRequestedGroupHandled}
                toggleLoginModal={toggleLoginModal as ((open: boolean) => void) | undefined}
              />
              {usesConfiguredOnChainGates ? (
                <section
                  className={styles.workerGroupsPanel}
                  data-testid={E2E_TESTIDS.SESSION_ADVANCED_ONCHAIN_ACCESS_GATES}
                  aria-label={tr('Advanced on-chain access gates')}
                >
                  <h3>{tr('Advanced on-chain access gates')}</h3>
                  <p className={styles.workerGroupNotice}>
                    {tr(
                      'These external conditions are configured in this session profile. Native Groups remain Worker-owned.',
                    )}
                  </p>
                  {configuredOnChainConditions.length ? (
                    configuredOnChainConditions.map((condition) => (
                      <div
                        key={`${condition.chainId}:${condition.contract.toLowerCase()}:${condition.anyOrAll}`}
                        className={styles.workerGroupNotice}
                      >
                        <strong>{condition.contract}</strong>
                        <span>
                          {tr('Chain {chainId} · match {anyOrAll}', {
                            chainId: condition.chainId,
                            anyOrAll: condition.anyOrAll,
                          })}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className={styles.workerGroupNotice}>
                      {tr('No explicit on-chain access conditions are configured.')}
                    </div>
                  )}
                </section>
              ) : null}
            </>
          ) : usesRegistryGroups ? (
            <Suspense fallback={<WorkerGroupsLoading />}>
              <SBTsPage
                key={`sbtspage:${embeddedGroupsSessionSlug || 'general'}`}
                provider={provider}
                network={network}
                account={account}
                loginComplete={loginComplete}
                toggleLoginModal={toggleLoginModal}
                miniaturized={true}
                hideMiniActionRow={true}
                sessionName={sessionName}
                sessionInfo={sessionInfo}
                defaultFeaturedSBTs={defaultFeaturedSBTs}
                defaultSbtTags={defaultSbtTags}
                isSBTCacheReady={isSBTCacheReady}
                autoMintingMode={autoMintingMode}
                showCreateGroupAboveFeatured={true}
                showCreateGroupExternal={showEmbeddedCreateGroup}
                onCreateGroupToggleExternal={onToggleEmbeddedCreateGroup}
                preferCacheBackedFeaturedCards={true}
                requireExplicitAutoFeatureSessionSlug={true}
                refreshSbtData={refreshSbtData}
                sessionSlug={embeddedGroupsSessionSlug}
                contracts={contracts}
                blockLimits={blockLimits}
                networkChainId={networkChainId}
                sessionConfig={embeddedGroupsSessionConfig}
                sbtScanProgressBySlug={sbtScanProgressBySlug}
                sbtRealtimeCoverageBySlug={sbtRealtimeCoverageBySlug}
                ensureLightSbtDiscovery={ensureLightSbtDiscovery}
                ensureLightSbtUniverse={ensureLightSbtUniverse}
              />
            </Suspense>
          ) : (
            <div className={styles.workerGroupNotice} data-testid={E2E_TESTIDS.SESSION_GROUPS_UNAVAILABLE}>
              {tr('Groups are unavailable because this session has no valid Worker or registry Groups authority.')}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};

export default OnePageSessionGroupsSection;
