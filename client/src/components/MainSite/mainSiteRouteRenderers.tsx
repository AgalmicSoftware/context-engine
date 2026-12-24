import React, { Suspense } from 'react';
import { Navigate } from 'react-router-dom';
import { ethers } from 'ethers';
import type { AppShell } from './AppShell';
import type { SessionConfigLike as ShellSessionConfigLike } from '../shellTypes';
import type { MainSiteSessionConfigLike } from '../../utilities/session/mainSiteSessionConfig.js';
import stylesRaw from './AppShell.module.scss';
import MainAreaTabsRaw from '../MainContent/MainAreaTabs';
import RightSideRaw from '../RightSidebar/RightSide';
import LazyFallbackRaw from '../Shared/LazyFallback';
import InitialRouteBoundaryRaw, { BootRecoveryReady } from '../ErrorBoundary/InitialRouteBoundary';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { resolveCompareCachesReady, resolveCompareSessionScope } from '../UserPage/compareSessionRuntime';
import { t } from '../../utilities/ui/terminology.js';
import { deserializeFilterState } from '../../utilities/survey/filterStateUtils.js';
import { buildQuestionRoutePath } from '../../utilities/survey/questionRouting.js';
import { KNOWN_SESSIONS } from '../../utilities/session/knownSessionsFile';
import { isRouteResponderAddress } from '../../utilities/session/mainSiteUtils.js';
import { sessionRegistryReadsPort } from '../../domains/sessions/registry/sessionRegistryReadPorts.js';
import { normalizeSessionSlug } from '../../domains/sessions/sessionConfig.js';
import { DEFAULT_SESSION_SLUG_ALIAS } from '../../variables/appConfig.js';
import {
  composeMainSiteAuthViewProps,
  composeMainSiteLoginViewProps,
  composeMainSiteQuestionCacheViewProps,
  composeMainSiteSessionCacheViewProps,
  composeMainSiteSurveyCacheViewProps,
  composeMainSiteWalletViewProps,
} from './mainSiteViewProps.js';
import { NotFoundRoute as NotFoundRouteRaw, removeHashQueryParam } from './routeStatusViews';
import { QUESTION_RESULTS_RE, SURVEY_RESULTS_RE, VALID_SURVEY_ID_RE, sessionAdminSlug } from './routeConfig.js';
import { resolveMainSiteRouteMatch } from './routeTable.js';
import { renderMainSiteRouteView } from './mainSiteRouteViewMap.js';
import { renderMainSiteSbtCreateRoute } from './mainSiteSbtCreateRoute';
import { renderPostsRoute } from './postsRouteRenderer.js';
import {
  hasRouteCacheInitializationError,
  hasRouteSessionRegistryIdentity,
  readRouteLocationSearch,
  resolveRequestedRouteChainId,
  resolveRouteNetwork,
  resolveRoutePathParts,
} from './mainSiteRouteSessionNetwork';
import { buildPublicRoute, buildPublicUrl, replaceRouteResponderQueryParam } from './urlUtils.js';
import { hasAutoFlag as hasAutoFlagFn } from './autoHashPersistence';
import {
  buildLegacySbtRouteCredentialCleanPath,
  resolveLegacySbtRouteCredential,
} from '../SBTs/sbtPageAutoMintHelpers';
import {
  resolveMainSiteQuestionRouteSessionContext,
  resolveMainSiteSessionRouteSourceSlug,
} from './routeSessionResolution.js';
import { getWorkerCanonicalRouteController } from './workerCanonicalRouteController.js';
import { getSessionAtlasRedirect, getSessionEntryRedirect } from './sessionEntryRedirect';
import { resolveWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery';
import {
  resolveExplicitWorkerSessionConfig,
  resolveExplicitWorkerSessionNetwork,
} from './workerCanonicalSessionRouteContext';
import { readWorkerGroupIdFromPath } from '../../utilities/worker/workerGroupRoutes.js';
import {
  renderMainSiteSurveyResolutionStatus,
  resolveMainSiteRouteCapabilityContext,
  resolveMainSiteSurveyRouteCapabilityState,
  resolveSessionSurveyAvailability,
} from './mainSiteRouteCapabilityRuntime';
import { MainSiteRouteStatusView } from './mainSiteRouteStatusView';
import {
  renderWorkerCanonicalRouteBootstrap,
  renderListedWorkerNotice,
  renderWorkerCanonicalRouteError,
  renderMissingMainSiteSessionConfig,
  renderUnresolvedMainSiteSessionId,
  resolveMainSiteAdminWorkerRoute,
  resolveMainSiteGroupWorkerRoute,
  resolveMainSiteSessionRouteForRender,
} from './workerCanonicalRouteResolution.js';
import {
  AboutPage as AboutPageRaw,
  AdminPage as AdminPageRaw,
  AgentPage as AgentPageRaw,
  BenchmarksPage as BenchmarksPageRaw,
  DebateMap as DebateMapRaw,
  BookmarksPage as BookmarksPageRaw,
  CompareAddresses as CompareAddressesRaw,
  DocsPage as DocsPageRaw,
  OnePageSession as OnePageSessionRaw,
  PrivateSessionGate as PrivateSessionGateRaw,
  SBTPage as SBTPageRaw,
  SBTsPage as SBTsPageRaw,
  SessionDocumentsPage as SessionDocumentsPageRaw,
  SessionSettingsPage as SessionSettingsPageRaw,
  SessionWizard as SessionWizardRaw,
  SimulatedUserPage as SimulatedUserPageRaw,
  SponsorPage as SponsorPageRaw,
  SurveyPage as SurveyPageRaw,
  SurveyTool as SurveyToolRaw,
  TagPage as TagPageRaw,
  UserPage as UserPageRaw,
} from './routeLazyComponents.js';
import { tr } from '../../utilities/i18n/translate';

type MainSiteRouteRendererHost = AppShell;
type MainSiteRouteComponent = React.ComponentType<Record<string, unknown>>;
type RouteRenderCtx = {
  fullPath: string;
  searchStr: string;
  hashStr: string;
  searchParams: URLSearchParams;
  pathWithoutQuery: string;
  pathSegments: string[];
  firstPathSegment: string;
  routeDemoMode: boolean;
  requestedSessionId: string;
  requestedChainId: number | null;
  requestedSponsoredBundleId: string;
  requestedSponsoredBundleKey: string | null;
  defaultSlug: string;
  defaultSessionCfg: SessionConfigLike | null;
  defaultSessionChainId: number | null | undefined;
  defaultSessionNetwork: MainSiteRouteNetwork;
  cacheInitializationError: boolean;
  surveyIDFromPath: string | null;
  autoOpenResults: boolean;
  parsedFilterStateFromUrl: Record<string, unknown>;
  isResultsRoute: boolean;
};
type RefreshQuestionResponsesOptions = Record<string, unknown>;
type SessionConfigLike = MainSiteSessionConfigLike;
type MainSiteRouteNetwork = Record<string, unknown> | null | undefined;
const styles = stylesRaw as Record<string, string>;
const asMainSiteRouteComponent = (component: unknown): MainSiteRouteComponent => component as MainSiteRouteComponent;
const MainAreaTabs = asMainSiteRouteComponent(MainAreaTabsRaw);
const RightSide = asMainSiteRouteComponent(RightSideRaw);
const LazyFallback = asMainSiteRouteComponent(LazyFallbackRaw);
const InitialRouteBoundary = asMainSiteRouteComponent(InitialRouteBoundaryRaw);
const NotFoundRoute = asMainSiteRouteComponent(NotFoundRouteRaw);
const AboutPage = asMainSiteRouteComponent(AboutPageRaw);
const AdminPage = asMainSiteRouteComponent(AdminPageRaw);
const AdminSessionBackupRecovery = React.lazy(() => import('../Admin/AdminSessionBackupRecovery'));
const AgentPage = asMainSiteRouteComponent(AgentPageRaw);
const BenchmarksPage = asMainSiteRouteComponent(BenchmarksPageRaw);
const DebateMap = asMainSiteRouteComponent(DebateMapRaw);
const BookmarksPage = asMainSiteRouteComponent(BookmarksPageRaw);
const CompareAddresses = asMainSiteRouteComponent(CompareAddressesRaw);
const DocsPage = asMainSiteRouteComponent(DocsPageRaw);
const OnePageSession = asMainSiteRouteComponent(OnePageSessionRaw);
const SBTPage = asMainSiteRouteComponent(SBTPageRaw);
const SBTsPage = asMainSiteRouteComponent(SBTsPageRaw);
const SessionDocumentsPage = asMainSiteRouteComponent(SessionDocumentsPageRaw);
const PrivateSessionGate = asMainSiteRouteComponent(PrivateSessionGateRaw);
const SessionSettingsPage = asMainSiteRouteComponent(SessionSettingsPageRaw);
const SessionWizard = asMainSiteRouteComponent(SessionWizardRaw);
const SimulatedUserPage = asMainSiteRouteComponent(SimulatedUserPageRaw);
const SponsorPage = asMainSiteRouteComponent(SponsorPageRaw);
const SurveyPage = asMainSiteRouteComponent(SurveyPageRaw);
const SurveyTool = asMainSiteRouteComponent(SurveyToolRaw);
const TagPage = asMainSiteRouteComponent(TagPageRaw);
const UserPage = asMainSiteRouteComponent(UserPageRaw);

const privateSessionEntry = (
  host: MainSiteRouteRendererHost,
  config: Record<string, unknown> | null,
  slug: string,
  workerOrigin: string,
  fullPath: string,
  rootId: string,
) => {
  const privateSession = config?.privateSession;
  if (config && (privateSession === 'invite_required' || privateSession === 'invite_invalid')) {
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Session...')} />} resetKey={fullPath}>
        <div data-testid={rootId}>
          <PrivateSessionGate
            onInviteResolved={
              rootId === E2E_TESTIDS.PAGE_SESSION_ROOT
                ? getWorkerCanonicalRouteController(host).handleBootstrapResolved
                : undefined
            }
            sessionSlug={normalizeSessionSlug(config.slug || slug)}
            sessionId={resolveWorkerCanonicalSessionIdHex(config)}
            workerUrl={workerOrigin || config.corsWorkerUrl || ''}
            shell={privateSession}
            sessionConfig={config}
            account={host.props.account}
            provider={host.props.provider}
            toggleLoginModal={(loginModalIsOpen?: boolean) => host.props.toggleLoginModal(loginModalIsOpen)}
          />
        </div>
      </InitialRouteBoundary>
    );
  }

  return null;
};

export const createMainSiteRouteRenderers = (host: MainSiteRouteRendererHost) => ({
  workerCanonicalRoutes: getWorkerCanonicalRouteController(host),
  _renderBookmarksRoute: () => (
    <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Bookmarks...')} />}>
      <div data-testid={E2E_TESTIDS.PAGE_BOOKMARKS_ROOT}>
        <BookmarksPage />
      </div>
    </InitialRouteBoundary>
  ),

  _renderAboutRoute: () => (
    <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading...')} />}>
      <div data-testid={E2E_TESTIDS.PAGE_ABOUT_ROOT}>
        <AboutPage />
      </div>
    </InitialRouteBoundary>
  ),

  _renderBenchmarksRoute: () => (
    <Suspense fallback={<LazyFallback label={tr('Loading benchmarks...')} minHeight="60vh" />}>
      <BenchmarksPage />
    </Suspense>
  ),

  _renderAgentRoute: () => {
    if (process.env.NODE_ENV === 'production') {
      return (
        <InitialRouteBoundary>
          <div>{tr('Page not found or invalid path.')}</div>
        </InitialRouteBoundary>
      );
    }
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Agent...')} />}>
        <div data-testid={E2E_TESTIDS.PAGE_AGENT_ROOT}>
          <AgentPage />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderSimUserRoute: (fullPath: string, defaultSessionNetwork: MainSiteRouteNetwork) => {
    const simUsername = fullPath.slice(4);
    return (
      <InitialRouteBoundary
        fallback={<LazyFallback label={tr('Loading profile...')} minHeight="40vh" />}
        resetKey={fullPath}
      >
        <SimulatedUserPage simUsername={simUsername} provider={host.props.provider} network={defaultSessionNetwork} />
      </InitialRouteBoundary>
    );
  },

  _renderAtlasRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, defaultSlug, defaultSessionNetwork, routeDemoMode, pathWithoutQuery, searchStr } = ctx;
    const sessionAtlas = getSessionAtlasRedirect(pathWithoutQuery, searchStr);
    if (sessionAtlas) return <Navigate replace to={sessionAtlas} />;
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Atlas...')} />} resetKey={fullPath}>
        <div data-testid={E2E_TESTIDS.PAGE_ATLAS_ROOT}>
          <DebateMap
            // Pass necessary context props
            account={host.props.account}
            provider={host.props.provider}
            network={defaultSessionNetwork}
            litHooks={host.state.litHooks}
            toggleLoginModal={host.props.toggleLoginModal}
            loginComplete={host.props.loginComplete}
            activeSessionSlug={defaultSlug}

            // Pass Cache props
            isSBTCacheReady={host.state.isSBTCacheReady}
            isSurveyCacheReady={host.state.isSurveyCacheReady}
            isQuestionCacheReady={host.state.isQuestionCacheReady}
            sbtCacheRevision={host.state.sbtCacheRevision}
            questionResponsesNonce={host.state.questionResponsesNonce}
            questionScanProgress={host.state.questionScanProgress}

            // Pass Data Refresh functions
            refreshSbtData={host.refreshSbtData}
            refreshQuestionMetadata={host.refreshQuestionMetadata}
            refreshQuestionResponses={host.refreshQuestionResponses}

            // Demo/Config props
            demoMode={routeDemoMode}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderTagRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, defaultSlug, defaultSessionNetwork } = ctx;
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Tags...')} />} resetKey={fullPath}>
        <TagPage
          path={fullPath}
          activeSessionSlug={defaultSlug}
          network={defaultSessionNetwork}
          isQuestionCacheReady={host.state.isQuestionCacheReady}
          questionResponsesNonce={host.state.questionResponsesNonce}
        />
      </InitialRouteBoundary>
    );
  },

  _renderCompareRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, defaultSlug, defaultSessionCfg } = ctx;
    const { slug: sessionSlug } = resolveCompareSessionScope({
      activeSessionSlug: defaultSlug,
      pathname: fullPath,
      search: readRouteLocationSearch().searchStr,
    });
    let sessionConfig = sessionSlug === defaultSlug ? defaultSessionCfg : host.getDisplaySessionCfg(sessionSlug);
    const controller = getWorkerCanonicalRouteController(host);
    const workerRoute = resolveMainSiteGroupWorkerRoute({
      workerSessionSlug: sessionSlug,
      sessionConfig,
      searchStr: readRouteLocationSearch().searchStr,
      controller,
    });
    const interruption =
      renderWorkerCanonicalRouteError(workerRoute) || renderWorkerCanonicalRouteBootstrap(workerRoute, controller);
    if (interruption) return interruption;
    if (workerRoute.kind === 'verified') sessionConfig = workerRoute.sessionConfig;
    const comparePath = String(fullPath || '').split('?')[0];
    const firstAddress =
      comparePath
        .replace(/^\/compare\/?/, '')
        .split('&')
        .filter(Boolean)[0] || '';
    const compareCapabilityContext = resolveMainSiteRouteCapabilityContext({
      slug: sessionSlug,
      sessionConfig,
    });
    const onChainProfileEnabled =
      compareCapabilityContext.capabilities.source === 'legacy_registry' ||
      compareCapabilityContext.capabilities.source === 'missing' ||
      compareCapabilityContext.capabilities.usesOnChainSbt;
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading...')} />} resetKey={fullPath}>
        <div data-testid={E2E_TESTIDS.PAGE_COMPARE_ROOT}>
          <CompareAddresses
            activeSessionSlug={sessionSlug}
            sessionConfig={sessionConfig}
            firstAddress={firstAddress}
            account={host.props.account}
            sessionCachesReady={resolveCompareCachesReady({ ...host.state, onChainProfileEnabled })}
            sessionCacheError={
              hasRouteCacheInitializationError(host) ? tr('Could not load session data. Please retry.') : undefined
            }
            loadSessionData={
              onChainProfileEnabled
                ? undefined
                : () => host.initializeWorkerCanonicalCachesForGroup(sessionSlug, { resetReadiness: true })
            }
            scanSpecificUserProfile={onChainProfileEnabled ? host.scanSpecificUserProfile : undefined}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderDocsRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, defaultSlug } = ctx;
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Docs...')} />} resetKey={fullPath}>
        <div>
          <DocsPage activeSessionSlug={defaultSlug} />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderAdminRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, requestedSessionId, requestedChainId, searchStr } = ctx;
    const workerCanonicalRoutes = getWorkerCanonicalRouteController(host);
    const workerRoute = resolveMainSiteAdminWorkerRoute({ fullPath, searchStr, controller: workerCanonicalRoutes });
    const workerInterruption =
      renderWorkerCanonicalRouteError(workerRoute) ||
      renderWorkerCanonicalRouteBootstrap(
        workerRoute,
        workerCanonicalRoutes,
        workerRoute.kind === 'bootstrap' && (
          <Suspense fallback={<LazyFallback label={tr('Loading restore...')} />}>
            <AdminSessionBackupRecovery
              workerUrl={workerRoute.workerOrigin}
              sessionSlug={workerRoute.workerSessionSlug}
              account={typeof host.props.account === 'string' ? host.props.account : undefined}
              provider={host.props.provider}
              chainId={host.props.network?.id}
            />
          </Suspense>
        ),
      );
    if (workerInterruption) return workerInterruption;
    const entry = privateSessionEntry(
      host,
      workerRoute.sessionConfig,
      workerRoute.workerSessionSlug,
      workerRoute.workerOrigin,
      fullPath,
      E2E_TESTIDS.PAGE_ADMIN_ROOT,
    );
    if (entry) return entry;
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Admin...')} />} resetKey={fullPath}>
        <div data-testid={E2E_TESTIDS.PAGE_ADMIN_ROOT}>
          <AdminPage
            pinWorkerSession={!!sessionAdminSlug(fullPath)}
            account={host.props.account}
            provider={host.props.provider}
            network={host.props.network}
            toggleLoginModal={host.props.toggleLoginModal}
            loginComplete={host.props.loginComplete}
            ensureLightSbtUniverse={host.ensureLightSbtUniverse}
            initialSessionId={requestedSessionId}
            initialRegistryChainId={requestedChainId}
            initialSessionConfig={workerRoute.sessionConfig}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderSponsorRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, requestedSessionId, requestedChainId } = ctx;
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Sponsor...')} />} resetKey={fullPath}>
        <div data-testid={E2E_TESTIDS.PAGE_SPONSOR_ROOT}>
          <SponsorPage
            account={host.props.account}
            provider={host.props.provider}
            network={host.props.network}
            toggleLoginModal={host.props.toggleLoginModal}
            loginComplete={host.props.loginComplete}
            initialSessionId={requestedSessionId}
            initialRegistryChainId={requestedChainId}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderSbtsListRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, searchStr, defaultSessionNetwork } = ctx;
    const routeSessionSlug = host.getSbtListRouteSessionSlug(fullPath, searchStr);
    const workerGroupId = readWorkerGroupIdFromPath(fullPath);
    const allSessionsMode = !routeSessionSlug;
    let routeSessionConfig = routeSessionSlug ? host.getDisplaySessionCfg(routeSessionSlug) : null;
    const controller = getWorkerCanonicalRouteController(host);
    const workerRoute = resolveMainSiteGroupWorkerRoute({
      workerSessionSlug: routeSessionSlug,
      sessionConfig: routeSessionConfig,
      searchStr,
      controller,
    });
    const interruption =
      renderWorkerCanonicalRouteError(workerRoute) || renderWorkerCanonicalRouteBootstrap(workerRoute, controller);
    if (interruption) return interruption;
    if (workerRoute.kind === 'verified') routeSessionConfig = workerRoute.sessionConfig;
    if (workerGroupId && workerRoute.kind === 'standard') {
      return (
        <>
          <MainSiteRouteStatusView
            heading={tr('Group unavailable')}
            message={tr(
              'Open this group from its session, or use the full shared link so this browser can find the session.',
            )}
          />
          <BootRecoveryReady />
        </>
      );
    }
    return (
      <InitialRouteBoundary
        fallback={<LazyFallback label={tr('Loading {sbts}...', { sbts: t('sbts') })} />}
        resetKey={fullPath}
      >
        <div data-testid={E2E_TESTIDS.PAGE_SBTS_ROOT}>
          <SBTsPage
            provider={host.props.provider}
            account={host.props.account}
            litHooks={host.state.litHooks}
            network={defaultSessionNetwork}
            modalView={true}
            loginComplete={host.props.loginComplete}
            toggleLoginModal={host.props.toggleLoginModal}
            sessionSlug={routeSessionSlug || undefined}
            sessionConfig={routeSessionConfig}
            workerGroupId={workerGroupId || undefined}
            allSessionsMode={allSessionsMode}
            isSBTCacheReady={host.state.isSBTCacheReady}
            sbtCacheRevision={host.state.sbtCacheRevision}
            refreshSbtData={host.refreshSbtData}
            latestBlockNumber={host.state.latestBlockNumber}
            sbtScanProgressBySlug={host.state.sbtScanProgressBySlug}
            sbtRealtimeCoverageBySlug={host.state.sbtRealtimeCoverageBySlug}
            ensureLightSbtDiscovery={host.ensureLightSbtDiscovery}
            ensureLightSbtUniverse={host.ensureLightSbtUniverse}
            refreshSessionUniverseRegistryCache={host.refreshSessionUniverseRegistryCache}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderSbtCreateRoute: (ctx: RouteRenderCtx) => renderMainSiteSbtCreateRoute(host, ctx),

  _renderSbtDetailRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, searchStr, defaultSlug, defaultSessionNetwork } = ctx;
    const pathParts = fullPath.split('/');
    const sbtAddress = pathParts[2];
    const routeCredential = pathParts.length > 3 ? pathParts[3] : null;
    const sbtPassword = resolveLegacySbtRouteCredential({
      routeCredential,
      sbtAddress,
    });
    if (routeCredential && typeof window !== 'undefined' && window.history?.replaceState) {
      const cleanPath = buildLegacySbtRouteCredentialCleanPath(window.location.href);
      if (cleanPath) window.history.replaceState(null, '', cleanPath);
    }
    const sbtLower = (sbtAddress || '').toLowerCase();
    const detailRouteHintSlug = host.resolveTrustedSbtRouteSessionSlug(searchStr) || '';
    const initialDetailSlug = detailRouteHintSlug || defaultSlug;
    const resolvedDetailSlug =
      host.state.sbtDetailAddress &&
      host.state.sbtDetailAddress.toLowerCase() === sbtLower &&
      host.state.sbtDetailGroupSlug != null
        ? host.state.sbtDetailGroupSlug
        : initialDetailSlug;
    const resolvedDetailNetwork = host.getSessionNetwork(resolvedDetailSlug) || defaultSessionNetwork;
    return (
      <InitialRouteBoundary
        fallback={<LazyFallback label={tr('Loading {sbt}...', { sbt: t('sbt') })} />}
        resetKey={fullPath}
      >
        <div data-testid={E2E_TESTIDS.PAGE_SBT_ROOT}>
          <SBTPage
            SBTAddress={sbtAddress}
            sbtMintPassword={sbtPassword}
            toggleLoginModal={host.props.toggleLoginModal}
            account={host.props.account}
            provider={host.props.provider}
            litHooks={host.state.litHooks}
            loginComplete={host.props.loginComplete}
            loginInProgress={host.props.loginInProgress}
            network={resolvedDetailNetwork}
            chains={host.props.wagmiChainOptions}
            isSBTCacheReady={host.state.isSBTCacheReady}
            sbtCacheRevision={host.state.sbtCacheRevision}
            sessionSlug={resolvedDetailSlug}
            refreshSbtData={host.refreshSbtData}
            sbtScanInProgress={host.readFlag('sbt:fullScanInProgress', resolvedDetailSlug)}
            sbtScanPending={host.readFlag('sbt:deferredFullScanNeeded', resolvedDetailSlug)}
            sbtScanProgress={host.state.sbtScanProgressBySlug?.[resolvedDetailSlug] || null}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderUserProfileRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, defaultSlug, defaultSessionNetwork } = ctx;
    const profileSearchStr = (typeof window !== 'undefined' ? window.location.search : '') || '';
    const profileSearchParams = new URLSearchParams(profileSearchStr);
    let profileSessionConfig = defaultSlug ? host.getDisplaySessionCfg(defaultSlug) : null;
    const controller = getWorkerCanonicalRouteController(host);
    const workerRoute = resolveMainSiteGroupWorkerRoute({
      workerSessionSlug: defaultSlug,
      sessionConfig: profileSessionConfig,
      searchStr: profileSearchStr,
      controller,
    });
    const interruption =
      renderWorkerCanonicalRouteError(workerRoute) || renderWorkerCanonicalRouteBootstrap(workerRoute, controller);
    if (interruption) return interruption;
    if (workerRoute.kind === 'verified') profileSessionConfig = workerRoute.sessionConfig;
    const profileCapabilityContext = resolveMainSiteRouteCapabilityContext({
      slug: defaultSlug,
      sessionConfig: profileSessionConfig,
    });
    const onChainProfileEnabled = !defaultSlug || profileCapabilityContext.capabilities.usesOnChainSbt;

    const viewAddress = host.getUserAddressFromPath(fullPath);
    const defaultTab = profileSearchParams.get('tab');
    const sessionSurveyAvailability = resolveSessionSurveyAvailability({
      cache: host.readDgRecord('surveysCache', defaultSlug, { clone: false }) as Parameters<
        typeof resolveSessionSurveyAvailability
      >[0]['cache'],
      context: profileCapabilityContext,
      sessionConfig: profileSessionConfig,
      sessionSlug: defaultSlug,
      cacheReady: !!host.state.isSurveyCacheReady,
      cacheError: !!host.state.surveyCacheInitializationError,
    });

    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Profile...')} />} resetKey={fullPath}>
        <UserPage
          viewAddress={viewAddress}
          account={host.props.account}
          address={host.props.address}
          provider={host.props.provider}
          toggleLoginModal={host.props.toggleLoginModal}
          network={onChainProfileEnabled ? defaultSessionNetwork : null}
          activeSessionSlug={defaultSlug}
          sessionConfig={profileSessionConfig}
          onChainProfileEnabled={onChainProfileEnabled}
          loadComparisonSessionData={
            onChainProfileEnabled
              ? undefined
              : () => host.initializeWorkerCanonicalCachesForGroup(defaultSlug, { resetReadiness: true })
          }
          comparisonSessionError={
            hasRouteCacheInitializationError(host) ? tr('Could not load session data. Please retry.') : undefined
          }
          sbtCacheRevision={host.state.sbtCacheRevision}
          questionResponsesNonce={host.state.questionResponsesNonce}
          defaultTab={defaultTab}
          sessionSurveyAvailability={sessionSurveyAvailability}
          showSessionSwitch={true}
          isSBTCacheReady={!!host.state.isSBTCacheReady}
          isSurveyCacheReady={!!host.state.isSurveyCacheReady}
          isQuestionCacheReady={!!host.state.isQuestionCacheReady}
          isResponsesCacheReady={!!host.state.isResponsesCacheReady}
          isAllCachesReady={!!host.state.isAllCachesReady}
          cacheHasLoaded={!!host.state.cacheHasLoaded}
          latestBlockNumber={host.state.latestBlockNumber}
          scanSpecificUserProfile={onChainProfileEnabled ? host.scanSpecificUserProfilePriority : undefined}
        />
      </InitialRouteBoundary>
    );
  },

  _renderHomeRoute: (ctx: RouteRenderCtx) => {
    const { defaultSlug, defaultSessionCfg, defaultSessionChainId, defaultSessionNetwork, cacheInitializationError } =
      ctx;
    const controller = getWorkerCanonicalRouteController(host);
    const workerRoute = resolveMainSiteGroupWorkerRoute({
      workerSessionSlug: defaultSlug,
      sessionConfig: defaultSessionCfg,
      searchStr: '',
      controller,
    });
    const sessionLoadingView =
      renderWorkerCanonicalRouteError(workerRoute) || renderWorkerCanonicalRouteBootstrap(workerRoute, controller);
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading...')} />}>
        <div className={styles.main} data-testid={E2E_TESTIDS.PAGE_HOME_ROOT}>
          <MainAreaTabs
            changeFocusedTab={host.props.changeFocusedTab}
            toggleLoginModal={host.props.toggleLoginModal}
            account={host.props.account}
            provider={host.props.provider}
            litHooks={host.state.litHooks}
            focusedTab={host.props.focusedTab}
            loginComplete={host.props.loginComplete}
            loginInProgress={host.props.loginInProgress}
            activeSessionSlug={defaultSlug}
            sessionConfig={workerRoute.kind === 'verified' ? workerRoute.sessionConfig : defaultSessionCfg}
            sessionLoadingView={sessionLoadingView}
            network={defaultSessionNetwork}
            networkChainId={defaultSessionChainId}
            isAllCachesReady={host.state.isAllCachesReady}
            cacheHasLoaded={host.state.cacheHasLoaded}
            sbtCacheRevision={host.state.sbtCacheRevision}
            isSurveyCacheReady={host.state.isSurveyCacheReady}
            isQuestionCacheReady={host.state.isQuestionCacheReady}
            isResponsesCacheReady={host.state.isResponsesCacheReady}
            isSBTCacheReady={host.state.isSBTCacheReady}
            questionResponsesNonce={host.state.questionResponsesNonce}
            questionScanProgress={host.state.questionScanProgress}
            sbtRealtimeCoverageBySlug={host.state.sbtRealtimeCoverageBySlug}
            ensureLightSbtDiscovery={host.ensureLightSbtDiscovery}
            ensureLightSbtUniverse={host.ensureLightSbtUniverse}
            cacheInitializationError={cacheInitializationError}
          />
          <RightSide />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderSurveyIdRoute: (ctx: RouteRenderCtx) => {
    const {
      surveyIDFromPath,
      fullPath,
      searchStr,
      searchParams,
      autoOpenResults,
      parsedFilterStateFromUrl,
      cacheInitializationError,
    } = ctx;
    const sidLower = surveyIDFromPath!.toLowerCase();

    // 0. LOADING GATE: If caches haven't loaded yet, don't attempt to resolve or scan.
    // This prevents "Survey Not Found" from flashing during initial hydration.
    if (!host.state.cacheHasLoaded && !host.state.isAllCachesReady) {
      return <MainSiteRouteStatusView heading={tr('Loading...')} showSpinner={true} />;
    }

    // 1. Determine the "Best Guess" Slug
    const effectiveSlug = host.findGroupSlugForSurvey(sidLower);

    const {
      sessionConfig: cfg,
      capabilities: surveyCapabilities,
      allowChainContext: allowSurveyChainContext,
      allowSbtContext: allowSurveySbtContext,
      allowLitContext: allowSurveyLitContext,
      allowRegistryScan: allowSurveyRegistryScan,
      surveyMissing: surveyMissingFromResolvedSession,
      isScanning,
      hasFailed,
      hasError,
      workerMetadataStatus,
    } = resolveMainSiteSurveyRouteCapabilityState({
      host,
      sessionSlug: effectiveSlug,
      surveyId: sidLower,
    });
    if (workerMetadataStatus) return workerMetadataStatus;

    const resolutionStatus = renderMainSiteSurveyResolutionStatus({
      host,
      sessionSlug: effectiveSlug,
      surveyId: sidLower,
      surveyMissing: surveyMissingFromResolvedSession,
      allowRegistryScan: allowSurveyRegistryScan,
      isScanning,
      hasFailed,
      hasError,
    });
    if (resolutionStatus) return resolutionStatus;

    // 7. Success: We have the data (or config) and the correct slug. Render the Page immediately.
    const effectiveNetwork = allowSurveyChainContext ? host.getSessionNetwork(effectiveSlug) : null;
    const authViewProps = composeMainSiteAuthViewProps(host.props);
    const surveyCacheViewProps = composeMainSiteSurveyCacheViewProps(host.state);
    const surveyPathParts = fullPath.split('/');
    let responderParam = searchParams.get('responder') || null;
    const legacySurveyResponder = surveyPathParts.length > 3 ? surveyPathParts[3] : null;
    const isSurveyResultsRoute = fullPath.includes('/results');
    if (!isSurveyResultsRoute && !responderParam && isRouteResponderAddress(legacySurveyResponder)) {
      responderParam = legacySurveyResponder;
      replaceRouteResponderQueryParam(`/survey/${surveyIDFromPath}`, responderParam, searchStr);
    }

    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading...')} />} resetKey={fullPath}>
        <div data-testid={E2E_TESTIDS.PAGE_SURVEYS_ROOT}>
          <SurveyPage
            key={`${effectiveSlug}-${sidLower}`} // Force remount if slug changes
            surveyID={sidLower}
            autoOpenResults={autoOpenResults}
            filterState={parsedFilterStateFromUrl}
            displayAnswerMode={isSurveyResultsRoute ? false : !!responderParam}
            viewAddress={isSurveyResultsRoute ? null : responderParam}
            {...authViewProps}
            network={effectiveNetwork}
            networkChainId={allowSurveyChainContext ? surveyCapabilities.chainId || effectiveNetwork?.id || null : null}
            activeSessionSlug={effectiveSlug}
            sessionSlug={effectiveSlug}
            sessionSlugPinned={true}
            sessionConfig={cfg}
            {...surveyCacheViewProps}
            refreshSurveyResponsesByID={(id: string) => host.refreshSurveyResponsesByIDForGroup(effectiveSlug, id)}
            refreshQuestionMetadata={(opts = {}) => host.refreshQuestionMetadataForGroup(effectiveSlug, opts)}
            refreshQuestionResponses={(questionIds?: string[] | null, opts: RefreshQuestionResponsesOptions = {}) =>
              host.refreshQuestionResponses(questionIds, {
                ...(opts || {}),
                slug: effectiveSlug,
              })
            }
            refreshSbtData={
              allowSurveySbtContext
                ? (addr: string, slug?: string) => host.refreshSbtData(addr, slug || effectiveSlug)
                : undefined
            }
            scanForSurveyGroup={allowSurveyRegistryScan ? host.scanForSurveyGroup : undefined}
            cacheInitializationError={cacheInitializationError}
            litHooks={allowSurveyLitContext ? host.state.litHooks : null}
            defaultTags={cfg?.defaultTags}
            defaultSbtTags={cfg?.defaultSbtTags}
            defaultFilterState={cfg?.defaultFilterState}
            defaultFeaturedSBTs={cfg?.defaultFeaturedSBTs || []}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderSurveysOrQuestionsListRoute: (ctx: RouteRenderCtx) => {
    const {
      fullPath,
      searchStr,
      searchParams,
      defaultSlug,
      defaultSessionCfg,
      defaultSessionChainId,
      defaultSessionNetwork,
      autoOpenResults,
      parsedFilterStateFromUrl,
      cacheInitializationError,
    } = ctx;

    // Note: Specific survey ID routes are intercepted above.
    // This block now primarily handles /surveys (list) and /questions (list).
    const isQuestionsListRoute = fullPath.startsWith('/questions');
    const initialQuestionRouteSession = isQuestionsListRoute
      ? resolveMainSiteQuestionRouteSessionContext({
          search: searchStr,
          isCacheManagerReady: host.state.isCacheManagerReady,
          getSessionConfigBySlug: (slug: string) => host.getDisplaySessionCfg(slug) as ShellSessionConfigLike | null,
          formatSessionId: sessionRegistryReadsPort.formatSessionId,
          resolveSessionConfigById: (sessionId: string | number) =>
            sessionRegistryReadsPort.getSessionConfigById(sessionId),
        })
      : null;
    const inheritedNetworkWaitSlug =
      isQuestionsListRoute && initialQuestionRouteSession?.sessionSlugPinned
        ? initialQuestionRouteSession.sessionSlug
        : defaultSlug;
    const inheritedNetworkWaitCfg =
      inheritedNetworkWaitSlug === defaultSlug
        ? defaultSessionCfg
        : host.getDisplaySessionCfg(inheritedNetworkWaitSlug);
    const inheritedNetworkWaitChainId =
      inheritedNetworkWaitSlug === defaultSlug
        ? defaultSessionChainId
        : host.getDisplaySessionChainId(inheritedNetworkWaitSlug);
    const slugStatus = host._sessionPathResolver.getSlugStatus(String(inheritedNetworkWaitSlug || ''));
    const shouldWaitForInheritedSessionNetwork =
      !!inheritedNetworkWaitSlug &&
      !inheritedNetworkWaitChainId &&
      !inheritedNetworkWaitCfg?.networkChainId &&
      (!slugStatus.hasAttempted || slugStatus.isPending);
    if (shouldWaitForInheritedSessionNetwork) {
      host.resolveSessionPathSlug(inheritedNetworkWaitSlug);
      return (
        <LazyFallback
          label={fullPath.startsWith('/questions') ? tr('Loading Questions...') : tr('Loading Surveys...')}
        />
      );
    }

    const parts = fullPath.split('?')[0].split('/').filter(Boolean);
    let surveyID = null;
    let displayAnswerMode = false;
    let viewResponseAddress = null;

    // Fallback extraction if regex above didn't catch it (unlikely given logic order, but safe)
    if (parts[0] === 'survey' && parts[1] && VALID_SURVEY_ID_RE.test(parts[1])) {
      surveyID = parts[1];
      let responderParam = searchParams.get('responder') || null;
      const legacySurveyResponder = parts[2] || null;
      if (!responderParam && isRouteResponderAddress(legacySurveyResponder)) {
        responderParam = legacySurveyResponder;
        replaceRouteResponderQueryParam(`/survey/${surveyID}`, responderParam, searchStr);
      }
      if (responderParam) {
        displayAnswerMode = true;
        viewResponseAddress = responderParam;
      }
    }

    const pageRootTestId = fullPath.startsWith('/questions')
      ? E2E_TESTIDS.PAGE_QUESTIONS_ROOT
      : E2E_TESTIDS.PAGE_SURVEYS_ROOT;
    const questionRouteSession = initialQuestionRouteSession || {
      sessionSlug: null,
      sessionId: null,
      sessionSlugKnown: false,
      sessionSlugPinned: false,
      shouldBlockDuringBootstrap: false,
    };
    if (questionRouteSession.shouldBlockDuringBootstrap) {
      return <LazyFallback label={tr('Loading Questions...')} />;
    }
    const effectivePageSlug =
      isQuestionsListRoute && questionRouteSession.sessionSlugPinned ? questionRouteSession.sessionSlug : defaultSlug;
    const effectivePageSessionCfg = isQuestionsListRoute
      ? host.getDisplaySessionCfg(effectivePageSlug)
      : defaultSessionCfg;
    const effectivePageChainId = isQuestionsListRoute
      ? host.getDisplaySessionChainId(effectivePageSlug)
      : defaultSessionChainId;
    const effectivePageNetwork = isQuestionsListRoute
      ? host.getDisplaySessionNetwork(effectivePageSlug)
      : defaultSessionNetwork;
    const strictQuestionRouteSessionCfg =
      isQuestionsListRoute && questionRouteSession.sessionSlugPinned && effectivePageSlug
        ? host.getSessionCfg(effectivePageSlug)
        : null;
    const strictQuestionRouteChainId =
      isQuestionsListRoute && questionRouteSession.sessionSlugPinned && effectivePageSlug
        ? host.getSessionChainId(effectivePageSlug)
        : null;
    const shouldResolvePinnedQuestionRouteSession = !!(
      isQuestionsListRoute &&
      questionRouteSession.sessionSlugPinned &&
      effectivePageSlug &&
      effectivePageSessionCfg &&
      (!strictQuestionRouteSessionCfg || !strictQuestionRouteChainId) &&
      !hasRouteSessionRegistryIdentity(effectivePageSessionCfg)
    );
    if (shouldResolvePinnedQuestionRouteSession) {
      const slugStatus = host._sessionPathResolver.getSlugStatus(String(effectivePageSlug || ''));
      const recentError = !!(slugStatus.lastErrorTs && Date.now() - slugStatus.lastErrorTs < 2 * 60 * 1000);
      const keepResolving = recentError && slugStatus.retryCount > 0;
      host.resolveSessionPathSlug(effectivePageSlug!);
      if (!slugStatus.hasAttempted || slugStatus.isPending || keepResolving) {
        return <LazyFallback label={tr('Loading Questions...')} />;
      }
    }
    const shouldRefreshBuiltInDemoQuestionSources =
      isQuestionsListRoute &&
      questionRouteSession.sessionSlugPinned &&
      normalizeSessionSlug(effectivePageSlug || '') === 'demo';
    const pageRefreshSurveyResponsesByID =
      isQuestionsListRoute && questionRouteSession.sessionSlugPinned
        ? (id: string) => {
            const primary = host.refreshSurveyResponsesByIDForGroup(effectivePageSlug!, id);
            if (!shouldRefreshBuiltInDemoQuestionSources) return primary;
            return Promise.all([
              Promise.resolve(primary),
              Promise.resolve(host.refreshSurveyResponsesByIDForGroup('', id)),
            ]).then(() => undefined);
          }
        : host.refreshSurveyResponsesByID;
    const pageRefreshQuestionMetadata =
      isQuestionsListRoute && questionRouteSession.sessionSlugPinned
        ? (opts = {}) => {
            const primary = host.refreshQuestionMetadataForGroup(effectivePageSlug!, opts);
            if (!shouldRefreshBuiltInDemoQuestionSources) return primary;
            return Promise.all([
              Promise.resolve(primary),
              Promise.resolve(host.refreshQuestionMetadataForGroup('', opts)),
            ]).then(() => undefined);
          }
        : host.refreshQuestionMetadata;
    const pageRefreshQuestionResponses =
      isQuestionsListRoute && questionRouteSession.sessionSlugPinned
        ? (questionIds?: string[] | null, opts: RefreshQuestionResponsesOptions = {}) => {
            // The page's own session starts last, so its load holds readiness.
            const generalSource = shouldRefreshBuiltInDemoQuestionSources
              ? host.refreshQuestionResponses(questionIds, { ...(opts || {}), slug: '' })
              : null;
            const primary = host.refreshQuestionResponses(questionIds, {
              ...(opts || {}),
              slug: effectivePageSlug ?? undefined,
            });
            if (!shouldRefreshBuiltInDemoQuestionSources) return primary;
            return Promise.all([Promise.resolve(primary), Promise.resolve(generalSource)]).then(() => undefined);
          }
        : host.refreshQuestionResponses;
    const pageRefreshSbtData =
      isQuestionsListRoute && questionRouteSession.sessionSlugPinned
        ? (addr: string, slug?: string) => host.refreshSbtData(addr, slug || effectivePageSlug!)
        : host.refreshSbtData;
    const authViewProps = composeMainSiteAuthViewProps(host.props);
    const surveyCacheViewProps = composeMainSiteSurveyCacheViewProps(host.state);

    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading...')} />} resetKey={fullPath}>
        <div data-testid={pageRootTestId}>
          <SurveyPage
            surveyID={surveyID}
            displayAnswerMode={displayAnswerMode}
            viewAddress={viewResponseAddress}
            {...authViewProps}
            network={effectivePageNetwork}
            networkChainId={effectivePageChainId}
            activeSessionSlug={effectivePageSlug}
            sessionSlug={isQuestionsListRoute ? effectivePageSlug : undefined}
            sessionSlugPinned={questionRouteSession.sessionSlugPinned}
            sessionConfig={effectivePageSessionCfg}
            ensureLightSbtUniverse={host.ensureLightSbtUniverse}
            {...surveyCacheViewProps}
            refreshSurveyResponsesByID={pageRefreshSurveyResponsesByID}
            refreshQuestionMetadata={pageRefreshQuestionMetadata}
            refreshQuestionResponses={pageRefreshQuestionResponses}
            autoOpenResults={autoOpenResults}
            filterState={parsedFilterStateFromUrl}
            refreshSbtData={pageRefreshSbtData}
            scanForSurveyGroup={host.scanForSurveyGroup}
            cacheInitializationError={cacheInitializationError}
            litHooks={host.state.litHooks}
            defaultTags={effectivePageSessionCfg?.defaultTags}
            defaultSbtTags={effectivePageSessionCfg?.defaultSbtTags}
            defaultFilterState={effectivePageSessionCfg?.defaultFilterState}
            defaultFeaturedSBTs={effectivePageSessionCfg?.defaultFeaturedSBTs || []}
            contracts={effectivePageSessionCfg?.contracts || {}}
            blockLimits={effectivePageSessionCfg?.blockLimits || { start: null, end: null }}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderQuestionDetailRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, searchStr, defaultSessionNetwork, cacheInitializationError } = ctx;
    const pathParts = fullPath.split('/');
    const questionIndex = pathParts.indexOf('question');
    const questionID = pathParts[questionIndex + 1];
    const urlParams = new URLSearchParams(searchStr);
    let responderAddress = urlParams.get('responder') || null;
    const legacyResponderAddress = pathParts[questionIndex + 2] || null;
    if (!responderAddress && isRouteResponderAddress(legacyResponderAddress)) {
      responderAddress = legacyResponderAddress;
      replaceRouteResponderQueryParam(
        `/question/${String(questionID || '')
          .trim()
          .toLowerCase()}`,
        responderAddress,
        searchStr,
      );
    }
    const questionRouteSession = resolveMainSiteQuestionRouteSessionContext({
      search: searchStr,
      isCacheManagerReady: host.state.isCacheManagerReady,
      getSessionConfigBySlug: (slug: string) => host.getDisplaySessionCfg(slug) as ShellSessionConfigLike | null,
      formatSessionId: sessionRegistryReadsPort.formatSessionId,
      resolveSessionConfigById: (sessionId: string | number) =>
        sessionRegistryReadsPort.getSessionConfigById(sessionId),
    });
    const queryQuestionSlug = questionRouteSession.sessionSlug;
    const queryQuestionSessionId = questionRouteSession.sessionId;
    const questionSlugPinned = questionRouteSession.sessionSlugPinned;
    if (questionRouteSession.shouldBlockDuringBootstrap) {
      return (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: '50vh',
            color: 'var(--ce-panel-text)',
          }}
        >
          <h3>{tr('Loading Question...')}</h3>
          <div style={{ marginTop: '1rem' }} className="spinner-border text-light" role="status" />
        </div>
      );
    }
    // A Worker-run session comes from its Worker: the link's `worker=` for an unlisted session, or, for a listed
    // one, its Worker from known-sessions.json, which opens only the listed session ID and flags any other Worker's
    // config the page holds. Nothing else names a Worker here.
    const questionDisplayCfg = queryQuestionSlug ? host.getDisplaySessionCfg(queryQuestionSlug) : null;
    const awaitsListedWorker = !!queryQuestionSlug && Object.hasOwn(KNOWN_SESSIONS, queryQuestionSlug);
    const workerRoute =
      queryQuestionSlug && urlParams.has('session') && (urlParams.has('worker') || awaitsListedWorker)
        ? resolveMainSiteGroupWorkerRoute({
            workerSessionSlug: queryQuestionSlug,
            sessionConfig: questionDisplayCfg,
            searchStr,
            controller: getWorkerCanonicalRouteController(host),
          })
        : null;
    if (workerRoute && workerRoute.kind !== 'standard') {
      const interruption =
        renderWorkerCanonicalRouteError(workerRoute) ||
        renderWorkerCanonicalRouteBootstrap(workerRoute, getWorkerCanonicalRouteController(host));
      if (interruption) return interruption;
    }
    const cachedQuestionSlug = questionSlugPinned
      ? null
      : host.findGroupSlugForQuestion(questionID, { requireCacheHit: true });
    const effectiveQuestionSlug = questionSlugPinned
      ? queryQuestionSlug
      : (cachedQuestionSlug ?? host.findGroupSlugForQuestion(questionID));
    if (
      (questionSlugPinned || cachedQuestionSlug !== null) &&
      effectiveQuestionSlug != null &&
      typeof window !== 'undefined'
    ) {
      const routePath = buildQuestionRoutePath(questionID, {
        responderAddress,
        sessionSlug: effectiveQuestionSlug,
        sessionId: queryQuestionSessionId || undefined,
      });
      // Only a Worker route opened with `worker=` keeps it: a listed session's address stays clean, and a
      // registry session's never gains one.
      const [routePathname, routeQuery = ''] = routePath.split('?');
      const routeParams = new URLSearchParams(routeQuery);
      routeParams.delete('worker');
      if (urlParams.has('worker') && workerRoute && workerRoute.kind !== 'standard' && workerRoute.workerOrigin) {
        routeParams.set('worker', workerRoute.workerOrigin);
      }
      const canonicalQuestionPath = routeParams.toString() ? `${routePathname}?${routeParams}` : routePathname;
      const currentPath = `${window.location.pathname || ''}${window.location.search || ''}`;
      const canonicalQuestionPublicPath = buildPublicRoute(canonicalQuestionPath);
      if (canonicalQuestionPublicPath !== currentPath) {
        const withHash = `${canonicalQuestionPublicPath}${window.location.hash || ''}`;
        window.history.replaceState({}, '', withHash);
      }
    }
    const questionSessionCfg = host.getDisplaySessionCfg(effectiveQuestionSlug);
    const {
      capabilities: questionCapabilities,
      allowChainContext: allowQuestionChainContext,
      allowSbtContext: allowQuestionSbtContext,
      allowLitContext: allowQuestionLitContext,
      allowRegistryScan: allowQuestionRegistryScan,
    } = resolveMainSiteRouteCapabilityContext({
      slug: effectiveQuestionSlug,
      sessionConfig: questionSessionCfg,
    });
    const walletNetwork = host.props.network && typeof host.props.network === 'object' ? host.props.network : null;
    const effectiveQuestionNetwork = allowQuestionChainContext
      ? host.getSessionNetwork(effectiveQuestionSlug) ||
        defaultSessionNetwork ||
        walletNetwork ||
        host.getSessionNetwork('') ||
        null
      : null;
    const authViewProps = composeMainSiteAuthViewProps(host.props);
    const questionCacheViewProps = composeMainSiteQuestionCacheViewProps(host.state);
    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Question...')} />} resetKey={fullPath}>
        <div data-testid={E2E_TESTIDS.PAGE_QUESTIONS_ROOT}>
          {workerRoute ? renderListedWorkerNotice(workerRoute) : null}
          <SurveyTool
            key={`${effectiveQuestionSlug}-${String(questionID || '').toLowerCase()}-${String(responderAddress || '').toLowerCase()}`}
            questionID={questionID}
            responderAddress={responderAddress}
            singleQuestionMode={true}
            {...authViewProps}
            network={effectiveQuestionNetwork}
            networkChainId={
              allowQuestionChainContext
                ? questionCapabilities.chainId || effectiveQuestionNetwork?.id || host.props.network?.id || null
                : null
            }
            activeSessionSlug={effectiveQuestionSlug}
            sessionSlug={effectiveQuestionSlug}
            sessionSlugPinned={questionSlugPinned}
            sessionConfig={questionSessionCfg}
            ensureLightSbtUniverse={allowQuestionSbtContext ? host.ensureLightSbtUniverse : undefined}
            {...questionCacheViewProps}
            refreshSurveyResponsesByID={(id: string) =>
              host.refreshSurveyResponsesByIDForGroup(effectiveQuestionSlug!, id)
            }
            refreshQuestionMetadata={() => host.refreshQuestionMetadataForGroup(effectiveQuestionSlug!)}
            refreshQuestionResponses={(questionIds?: string[] | null, opts: RefreshQuestionResponsesOptions = {}) =>
              host.refreshQuestionResponses(questionIds, {
                ...(opts || {}),
                slug: effectiveQuestionSlug ?? undefined,
              })
            }
            refreshSbtData={
              allowQuestionSbtContext
                ? (addr: string, slug?: string) => host.refreshSbtData(addr, slug || effectiveQuestionSlug!)
                : undefined
            }
            scanForSurveyGroup={allowQuestionRegistryScan ? host.scanForSurveyGroup : undefined}
            cacheInitializationError={cacheInitializationError}
            litHooks={allowQuestionLitContext ? host.state.litHooks : null}
            defaultTags={questionSessionCfg?.defaultTags}
            defaultSbtTags={questionSessionCfg?.defaultSbtTags}
            defaultFilterState={questionSessionCfg?.defaultFilterState}
            defaultFeaturedSBTs={questionSessionCfg?.defaultFeaturedSBTs || []}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  _renderSessionRoute: (ctx: RouteRenderCtx) => {
    const { fullPath, defaultSessionNetwork, cacheInitializationError, searchStr, hashStr } = ctx;
    const entryRedirect = getSessionEntryRedirect(
      fullPath,
      searchStr,
      hashStr,
      typeof window !== 'undefined' ? window.history.state : null,
    );
    if (entryRedirect) return <Navigate to={entryRedirect} replace />;
    const workerCanonicalRoutes = getWorkerCanonicalRouteController(host);
    const parts = fullPath.split('/').filter(Boolean);
    const sessionTokenRaw = (parts[1] || '').trim();
    const subroute = (parts[2] || '').trim().toLowerCase();
    const isDocsRoute = subroute === 'docs';
    // /about shows the settings page read-only, for everyone the session admits.
    const isSettingsRoute = (subroute === 'settings' || subroute === 'about') && !parts[3];
    const nextSubroute = (parts[3] || '').trim().toLowerCase();
    const isQuestionsRoute = subroute === 'questions' && (!nextSubroute || nextSubroute === 'results');
    const isQuestionResultsRoute = isQuestionsRoute && nextSubroute === 'results' && !parts[4];
    const hasUnsupportedSessionSubroute =
      (!!parts[2] && !isDocsRoute && !isSettingsRoute && !isQuestionsRoute) ||
      (subroute === 'questions' && !!nextSubroute && nextSubroute !== 'results') ||
      (subroute === 'questions' && nextSubroute === 'results' && !!parts[4]);
    const workerRoute = resolveMainSiteSessionRouteForRender({
      sessionTokenRaw,
      searchStr,
      controller: workerCanonicalRoutes,
      resolveSessionSlugFromPathToken: (sessionToken) =>
        host.resolveSessionSlugFromPathToken(sessionToken, { allowAsyncResolve: true }),
    });
    const workerRouteError = renderWorkerCanonicalRouteError(workerRoute);
    if (workerRouteError) return workerRouteError;
    const sessionRoute = workerRoute.sessionRoute!;
    const { workerOrigin, workerOnlySearch } = workerRoute;
    const sessionIdFromPath = sessionRoute.sessionIdFromPath;
    const configBySessionId = sessionRoute.configBySessionId;
    let slug = sessionRoute.sessionSlug;

    if (!isDocsRoute && sessionIdFromPath && configBySessionId && typeof window !== 'undefined') {
      const resolvedSlug = normalizeSessionSlug(configBySessionId.slug || '');
      const canonicalToken = resolvedSlug || DEFAULT_SESSION_SLUG_ALIAS;
      if (sessionTokenRaw.toLowerCase() !== canonicalToken.toLowerCase()) {
        const nextPath = `/session/${canonicalToken}${
          isQuestionResultsRoute
            ? '/questions/results'
            : isQuestionsRoute
              ? '/questions'
              : isSettingsRoute
                ? `/${subroute}`
                : ''
        }`;
        const nextUrl = buildPublicUrl(nextPath, window.location.search || '', window.location.hash || '');
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    }

    const unresolvedSessionIdView = renderUnresolvedMainSiteSessionId(sessionRoute, host);
    if (unresolvedSessionIdView) return unresolvedSessionIdView;

    slug = normalizeSessionSlug(slug);
    const canonicalSessionToken = slug || sessionTokenRaw || DEFAULT_SESSION_SLUG_ALIAS;

    const effectiveSearchStr = (typeof window !== 'undefined' ? window.location.search : searchStr) || '';
    const qp = new URLSearchParams(effectiveSearchStr);
    const hasAutoFlag = hasAutoFlagFn(effectiveSearchStr);

    if (!isDocsRoute && (qp.has('password') || qp.has('gp')) && !hasAutoFlag) {
      const base = `/session/${canonicalSessionToken}`;
      if (typeof window !== 'undefined') window.location.replace(buildPublicUrl(base, workerOnlySearch));
      return <div />;
    }
    const sessionConfig = sessionRoute.sessionConfig;
    if (!sessionConfig) {
      return renderMissingMainSiteSessionConfig({
        sessionConfig,
        slug,
        workerRoute,
        workerController: workerCanonicalRoutes,
        host,
      });
    }
    const effectiveSessionConfig = resolveExplicitWorkerSessionConfig({
      workerOrigin,
      sessionConfig,
    });

    const sessionConfigSlug = normalizeSessionSlug(sessionConfig.slug || '');
    const sessionRegistryInfo =
      sessionConfig.__registry && typeof sessionConfig.__registry === 'object' ? sessionConfig.__registry : {};
    const sessionConfigHasRegistryIdentity = !!(
      sessionConfig.sessionId ||
      sessionConfig.sessionIdHex ||
      sessionConfig.metadataURI ||
      sessionRegistryInfo.sessionId ||
      sessionRegistryInfo.sessionIdHex ||
      sessionRegistryInfo.metadataURI
    );
    if (slug && sessionConfigSlug !== slug && !sessionConfigHasRegistryIdentity) {
      host.resolveSessionPathSlug(slug);
    }

    // A private session's Worker sends a shell to a visitor it can't admit: every page of the session shows only
    // the way in, so nothing loads, or saves, from a config without the session in it.
    const entry = privateSessionEntry(
      host,
      effectiveSessionConfig,
      slug,
      workerOrigin,
      fullPath,
      E2E_TESTIDS.PAGE_SESSION_ROOT,
    );
    if (entry) return entry;

    if (isDocsRoute) {
      const resolvedSlug = normalizeSessionSlug(effectiveSessionConfig.slug || slug);
      const effectiveRegistryInfo =
        effectiveSessionConfig.__registry && typeof effectiveSessionConfig.__registry === 'object'
          ? (effectiveSessionConfig.__registry as Record<string, unknown>)
          : {};
      const sessionNetwork = resolveExplicitWorkerSessionNetwork({
        workerOrigin,
        sessionConfig: effectiveSessionConfig,
        fallbackNetwork: host.getSessionNetwork(resolvedSlug) || defaultSessionNetwork,
      });
      return (
        <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Docs...')} />} resetKey={fullPath}>
          <div data-testid={E2E_TESTIDS.PAGE_SESSION_DOCS_ROOT}>
            <SessionDocumentsPage
              provider={host.props.provider}
              account={host.props.account}
              network={sessionNetwork}
              litHooks={host.state.litHooks}
              toggleLoginModal={(loginModalIsOpen?: boolean) => host.props.toggleLoginModal(loginModalIsOpen)}
              loginComplete={host.props.loginComplete}
              sessionToken={sessionTokenRaw}
              sessionSlug={resolvedSlug}
              sessionConfig={effectiveSessionConfig}
              sessionIdHex={effectiveRegistryInfo.sessionIdHex || null}
              workerOrigin={workerOrigin}
            />
          </div>
        </InitialRouteBoundary>
      );
    }

    if (isSettingsRoute) {
      const resolvedSlug = normalizeSessionSlug(effectiveSessionConfig.slug || slug);
      const sessionNetwork = resolveExplicitWorkerSessionNetwork({
        workerOrigin,
        sessionConfig: effectiveSessionConfig,
        fallbackNetwork: host.getSessionNetwork(resolvedSlug) || defaultSessionNetwork,
      });
      // Another session, or this slug on another Worker, starts a fresh page, not the last one's edits.
      const settingsKey = JSON.stringify([
        workerOrigin || effectiveSessionConfig.corsWorkerUrl || '',
        resolvedSlug,
        resolveWorkerCanonicalSessionIdHex(effectiveSessionConfig),
      ]);
      return (
        <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading settings...')} />} resetKey={fullPath}>
          <div data-testid={E2E_TESTIDS.PAGE_SESSION_SETTINGS_ROOT}>
            <SessionSettingsPage
              key={settingsKey}
              provider={host.props.provider}
              account={host.props.account}
              network={sessionNetwork}
              toggleLoginModal={(loginModalIsOpen?: boolean) => host.props.toggleLoginModal(loginModalIsOpen)}
              loginComplete={host.props.loginComplete}
              sessionSlug={resolvedSlug}
              sessionConfig={effectiveSessionConfig}
              workerOrigin={workerOrigin || ''}
              about={subroute === 'about'}
            />
          </div>
        </InitialRouteBoundary>
      );
    }

    if (hasUnsupportedSessionSubroute) {
      const base = `/session/${canonicalSessionToken}`;
      if (typeof window !== 'undefined') window.location.replace(buildPublicUrl(base, workerOnlySearch));
      return <div />;
    }

    const sessionRouteSourceSlug = resolveMainSiteSessionRouteSourceSlug({
      sessionTokenRaw,
      sessionSlug: slug,
      sessionConfig: effectiveSessionConfig as ShellSessionConfigLike,
    });
    const sessionRouteDisplaySlug = normalizeSessionSlug(effectiveSessionConfig.slug || slug);
    const shouldRefreshBuiltInDemoLiveBucket =
      normalizeSessionSlug(sessionTokenRaw) === 'demo' &&
      sessionRouteDisplaySlug === 'demo' &&
      sessionRouteSourceSlug === '';
    const refreshSessionRouteSurveyResponsesByID = (id: string) => {
      const primary = host.refreshSurveyResponsesByIDForGroup(sessionRouteSourceSlug, id);
      if (!shouldRefreshBuiltInDemoLiveBucket) return primary;
      return Promise.all([
        Promise.resolve(primary),
        Promise.resolve(host.refreshSurveyResponsesByIDForGroup('demo', id)),
      ]).then(() => undefined);
    };
    const refreshSessionRouteQuestionMetadata = (opts = {}) => {
      const primary = host.refreshQuestionMetadataForGroup(sessionRouteSourceSlug, opts);
      if (!shouldRefreshBuiltInDemoLiveBucket) return primary;
      return Promise.all([
        Promise.resolve(primary),
        Promise.resolve(host.refreshQuestionMetadataForGroup('demo', opts)),
      ]).then(() => undefined);
    };
    const refreshSessionRouteQuestionResponses = (
      questionIds?: string[] | null,
      opts: RefreshQuestionResponsesOptions = {},
    ) => {
      const primary = host.refreshQuestionResponses(questionIds, { ...(opts || {}), slug: sessionRouteSourceSlug });
      if (!shouldRefreshBuiltInDemoLiveBucket) return primary;
      return Promise.all([
        Promise.resolve(primary),
        Promise.resolve(host.refreshQuestionResponses(questionIds, { ...(opts || {}), slug: 'demo' })),
      ]).then(() => undefined);
    };
    const resolvedSessionInfo = host.getSessionInfoForGroup(
      effectiveSessionConfig,
      effectiveSessionConfig?.slug || slug,
    );
    const resolvedSessionName = host.getSessionNameForGroup(
      effectiveSessionConfig,
      effectiveSessionConfig?.slug || slug,
    );
    const resolvedSessionHeader = host.getSessionHeaderForGroup(
      effectiveSessionConfig,
      effectiveSessionConfig?.slug || slug,
    );
    const walletViewProps = composeMainSiteWalletViewProps(host.props);
    const loginViewProps = composeMainSiteLoginViewProps(host.props);
    const sessionCacheViewProps = composeMainSiteSessionCacheViewProps(host.state);
    const sessionNetwork = resolveExplicitWorkerSessionNetwork({
      workerOrigin,
      sessionConfig: effectiveSessionConfig,
      fallbackNetwork: defaultSessionNetwork,
    });

    return (
      <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Session...')} />} resetKey={host.props.path}>
        <div data-testid={E2E_TESTIDS.PAGE_SESSION_ROOT}>
          {renderListedWorkerNotice(workerRoute)}
          <OnePageSession
            slug={effectiveSessionConfig.slug || slug}
            sessionName={resolvedSessionName}
            sessionHeader={resolvedSessionHeader}
            sessionInfo={resolvedSessionInfo}
            sessionConfig={effectiveSessionConfig}
            defaultTags={effectiveSessionConfig.defaultTags}
            defaultSbtTags={effectiveSessionConfig.defaultSbtTags}
            defaultFilterState={effectiveSessionConfig.defaultFilterState}
            defaultFeaturedSBTs={effectiveSessionConfig.defaultFeaturedSBTs || []}
            contracts={effectiveSessionConfig.contracts || {}}
            blockLimits={effectiveSessionConfig.blockLimits || { start: null, end: null }}
            networkChainId={effectiveSessionConfig.networkChainId}
            questionsGenPrompt={effectiveSessionConfig.questionsGenPrompt}
            {...walletViewProps}
            network={sessionNetwork}
            {...loginViewProps}
            {...sessionCacheViewProps}
            refreshSurveyResponsesByID={refreshSessionRouteSurveyResponsesByID}
            refreshQuestionMetadata={refreshSessionRouteQuestionMetadata}
            refreshQuestionResponses={refreshSessionRouteQuestionResponses}
            questionSessionSlug={sessionRouteSourceSlug}
            refreshSbtData={host.refreshSbtData}
            ensureLightSbtDiscovery={host.ensureLightSbtDiscovery}
            ensureLightSbtUniverse={host.ensureLightSbtUniverse}
            sbtScanProgressBySlug={host.state.sbtScanProgressBySlug}
            sbtRealtimeCoverageBySlug={host.state.sbtRealtimeCoverageBySlug}
            cacheInitializationError={cacheInitializationError}
            autoFeatureSBTsBySessionSlug={
              effectiveSessionConfig?.autoFeatureSBTsBySessionSlug !== undefined
                ? effectiveSessionConfig.autoFeatureSBTsBySessionSlug
                : effectiveSessionConfig?.autoFeatureSBTsWithFeaturedSbtTags
            }
            routeQuestionsOpen={isQuestionsRoute}
            routeAutoOpenResults={isQuestionResultsRoute}
            litHooks={host.state.litHooks}
          />
        </div>
      </InitialRouteBoundary>
    );
  },

  getMainView: () => {
    // Variable initialization
    let surveyIDFromPath: string | null = null;
    let parsedFilterStateFromUrl: Record<string, unknown> = {};
    let autoOpenResults = false;
    let isResultsRoute = false;
    const cacheInitializationError = hasRouteCacheInitializationError(host);

    let fullPath = host.getEffectiveRoutePath(host.getCurrentPathname());
    const routeLocation = readRouteLocationSearch();
    const { searchStr, searchParams } = routeLocation;
    let { hashStr } = routeLocation;
    const routeDemoMode = searchParams.get('demo') === '1';
    const requestedSessionId = searchParams.get('sessionId') || searchParams.get('sessionID') || '';
    const requestedChainIdRaw = searchParams.get('chainId') || searchParams.get('chainID') || '';
    const requestedSponsoredBundleId = searchParams.get('sponsored') || '';
    const requestedSponsoredBundleKey = null;
    const sanitizedHash = removeHashQueryParam(hashStr, 'k');
    if (sanitizedHash !== hashStr && typeof window !== 'undefined' && window.location && window.history?.replaceState) {
      window.history.replaceState({}, '', `${window.location.pathname || ''}${searchStr}${sanitizedHash}`);
      hashStr = sanitizedHash;
    }
    const requestedChainId = resolveRequestedRouteChainId(requestedChainIdRaw);
    const sessionFallbackTarget = host.applySessionFallbackRedirect({ pathIn: fullPath });
    if (sessionFallbackTarget) {
      fullPath = sessionFallbackTarget.path;
    }
    const [pathWithoutQuery, pathSegments, firstPathSegment] = resolveRoutePathParts(fullPath);

    // Robust results routing (/survey/:id/results or /questions/results)
    const surveyMatch = fullPath.match(SURVEY_RESULTS_RE);
    const questionMatch = fullPath.match(QUESTION_RESULTS_RE);

    // Default slug/network for non-survey routes
    const defaultSlug = sessionFallbackTarget?.slug || host.getRenderActiveSessionSlug(fullPath, searchStr);
    const defaultSessionCfg = host.getDisplaySessionCfg(defaultSlug);
    const [defaultSessionChainId, defaultSessionNetwork] = resolveRouteNetwork(host, defaultSlug, pathWithoutQuery);

    const routeMatch = resolveMainSiteRouteMatch({
      fullPath,
      isAddress: ethers.utils.isAddress,
      surveyIDFromPath,
    });
    if (routeMatch.canonicalPath && typeof window !== 'undefined') {
      window.history.replaceState({}, '', `${buildPublicRoute(routeMatch.canonicalPath)}${searchStr}${hashStr}`);
    }
    const isWizardRoute = routeMatch.key === 'wizard';
    const shouldBypassCacheHydrationWait = routeMatch.shouldBypassCacheHydrationWait;
    const isKnownRoutePrefix = routeMatch.isKnownRoutePrefix;
    if (isWizardRoute) {
      return (
        <InitialRouteBoundary fallback={<LazyFallback label={tr('Loading Session Wizard...')} />} resetKey={fullPath}>
          <div data-testid={E2E_TESTIDS.PAGE_SESSION_WIZARD_ROOT}>
            <SessionWizard
              account={host.props.account}
              provider={host.props.provider}
              network={defaultSessionNetwork}
              activeSessionSlug={defaultSlug}
              ensureLightSbtUniverse={host.ensureLightSbtUniverse}
              sbtCacheRevision={host.state.sbtCacheRevision}
              toggleLoginModal={host.props.toggleLoginModal}
              loginComplete={host.props.loginComplete}
              loginInProgress={host.props.loginInProgress}
              initialSessionId={requestedSessionId}
              initialRegistryChainId={requestedChainId}
              initialSponsoredBundleId={requestedSponsoredBundleId}
              initialSponsoredBundleKey={requestedSponsoredBundleKey}
            />
          </div>
        </InitialRouteBoundary>
      );
    }

    // Prevent cache-backed views from mounting before cache mirror hydration completes.
    if (!host.state.isCacheManagerReady && !shouldBypassCacheHydrationWait && isKnownRoutePrefix) {
      return <LazyFallback label={tr('Initializing Cache...')} />;
    }

    if (surveyMatch) {
      isResultsRoute = true;
      surveyIDFromPath = surveyMatch[1];
      autoOpenResults = true;

      const seg = surveyMatch[2];
      const q = searchParams.get('filter');
      if (seg) {
        parsedFilterStateFromUrl = deserializeFilterState(seg) || {};
      } else if (q) {
        parsedFilterStateFromUrl = deserializeFilterState(q) || {};
      }
    } else if (questionMatch) {
      isResultsRoute = true;
      autoOpenResults = true;
      const seg = questionMatch[1]; // <-- index 1, not 2
      const q = searchParams.get('filter');
      if (seg) {
        parsedFilterStateFromUrl = deserializeFilterState(seg) || {};
      } else if (q) {
        parsedFilterStateFromUrl = deserializeFilterState(q) || {};
      }
    }

    // Extract ID if not already extracted (for non-results view)
    if (!surveyIDFromPath && fullPath.startsWith('/survey/')) {
      const parts = fullPath.split('?')[0].split('/').filter(Boolean);
      if (parts[1] && VALID_SURVEY_ID_RE.test(parts[1])) {
        surveyIDFromPath = parts[1];
      }
    }

    const ctx: RouteRenderCtx = {
      fullPath,
      searchStr,
      hashStr,
      searchParams,
      pathWithoutQuery,
      pathSegments,
      firstPathSegment,
      routeDemoMode,
      requestedSessionId,
      requestedChainId,
      requestedSponsoredBundleId,
      requestedSponsoredBundleKey,
      defaultSlug,
      defaultSessionCfg,
      defaultSessionChainId,
      defaultSessionNetwork,
      cacheInitializationError,
      surveyIDFromPath,
      autoOpenResults,
      parsedFilterStateFromUrl,
      isResultsRoute,
    };

    return renderMainSiteRouteView({
      routeKey: routeMatch.key,
      fullPath,
      renderers: {
        surveyId: () => host._renderSurveyIdRoute(ctx),
        home: () => host._renderHomeRoute(ctx),
        atlas: () => host._renderAtlasRoute(ctx),
        tag: () => host._renderTagRoute(ctx),
        bookmarks: () => host._renderBookmarksRoute(),
        compare: () => host._renderCompareRoute(ctx),
        surveysOrQuestionsList: () => host._renderSurveysOrQuestionsListRoute(ctx),
        questionDetail: () => host._renderQuestionDetailRoute(ctx),
        sbtCreate: () => host._renderSbtCreateRoute(ctx),
        sbtsList: () => host._renderSbtsListRoute(ctx),
        sbtDetail: () => host._renderSbtDetailRoute(ctx),
        simUser: () => host._renderSimUserRoute(fullPath, defaultSessionNetwork),
        userProfile: () => host._renderUserProfileRoute(ctx),
        about: () => host._renderAboutRoute(),
        posts: renderPostsRoute,
        benchmarks: () => host._renderBenchmarksRoute(),
        docs: () => host._renderDocsRoute(ctx),
        admin: () => host._renderAdminRoute(ctx),
        sponsor: () => host._renderSponsorRoute(ctx),
        agent: () => host._renderAgentRoute(),
        session: () => host._renderSessionRoute(ctx),
      },
      renderNotFound: (path: string) => (
        <InitialRouteBoundary resetKey={path}>
          <NotFoundRoute path={path} />
        </InitialRouteBoundary>
      ),
    });
  },
});
