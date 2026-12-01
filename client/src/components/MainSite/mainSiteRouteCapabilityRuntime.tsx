import React from 'react';
import { BootRecoveryReady } from '../ErrorBoundary/InitialRouteBoundary';
import { normalizeSessionSlug } from '../../domains/sessions/sessionConfig.js';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection';
import {
  resolveWorkerCanonicalCacheIdentity,
  workerCanonicalCacheIdentityMatches,
} from '../../utilities/survey/workerCanonicalCacheIdentity';
import type { AppShell } from './AppShell';
import { MainSiteRouteStatusView } from './mainSiteRouteStatusView';
import { tr } from '../../utilities/i18n/translate';

export type MainSiteRouteCapabilities = ReturnType<typeof resolveSessionCapabilityProjection>;

export type MainSiteRouteCapabilityContext = {
  capabilities: MainSiteRouteCapabilities;
  hasResolvedSession: boolean;
  allowChainContext: boolean;
  allowSbtContext: boolean;
  allowLitContext: boolean;
  allowRegistryScan: boolean;
  cacheScope: string;
};

export const resolveMainSiteRouteCapabilityContext = ({
  slug,
  sessionConfig,
  fallbackChainId,
}: {
  slug: unknown;
  sessionConfig: unknown;
  fallbackChainId?: unknown;
}): MainSiteRouteCapabilityContext => {
  const capabilities = resolveSessionCapabilityProjection(sessionConfig);
  const hasResolvedSession = capabilities.source !== 'missing' || !!normalizeSessionSlug(slug || '');
  let cacheScope = '';
  if (capabilities.profileValid && capabilities.isWorkerCanonical) {
    cacheScope = 'worker';
  } else if (capabilities.chainId && capabilities.hasOnChainComponent) {
    cacheScope = String(capabilities.chainId);
  } else if (!hasResolvedSession) {
    const fallback = Number(fallbackChainId || 0);
    cacheScope = Number.isSafeInteger(fallback) && fallback > 0 ? String(fallback) : '';
  }
  return {
    capabilities,
    hasResolvedSession,
    allowChainContext: !hasResolvedSession || capabilities.hasOnChainComponent,
    allowSbtContext: !hasResolvedSession || capabilities.usesOnChainSbt,
    allowLitContext: !hasResolvedSession || capabilities.source === 'legacy_registry' || capabilities.usesLit,
    allowRegistryScan: !hasResolvedSession || capabilities.isRegistryCanonical,
    cacheScope,
  };
};

export const renderWorkerSurveyMetadataStatus = ({
  context,
  surveyMissing,
  cacheReady,
  cacheError,
  sessionSlug,
  onRetry,
}: {
  context: MainSiteRouteCapabilityContext;
  surveyMissing: boolean;
  cacheReady: boolean;
  cacheError: boolean;
  sessionSlug: string;
  onRetry: () => void;
}): React.ReactNode | null => {
  const workerCanonical =
    context.hasResolvedSession && context.capabilities.profileValid && context.capabilities.isWorkerCanonical;
  if (!workerCanonical || !surveyMissing) return null;
  if (cacheError) {
    return (
      <>
        <MainSiteRouteStatusView
          heading={tr('Survey Metadata Load Error')}
          message={tr('Survey metadata for session "{sessionSlug}" could not be loaded.', { sessionSlug })}
          actionLabel={tr('Retry')}
          onAction={onRetry}
        />
        <BootRecoveryReady />
      </>
    );
  }
  if (cacheReady) return null;
  return (
    <MainSiteRouteStatusView
      heading={tr('Loading Survey Metadata...')}
      message={tr('Loading surveys for session "{sessionSlug}"...', { sessionSlug })}
      showSpinner={true}
    />
  );
};

type MainSiteSurveyMetadataCache = Record<string, { surveys?: Record<string, unknown> } | undefined>;

// The session's own survey node: its cache scope, and for a Worker session only what that Worker wrote.
const readScopedSurveyCacheNode = ({
  cache,
  context,
  sessionConfig,
  sessionSlug,
}: {
  cache: MainSiteSurveyMetadataCache | null;
  context: MainSiteRouteCapabilityContext;
  sessionConfig: unknown;
  sessionSlug: string;
}) => {
  const node = context.cacheScope ? cache?.[context.cacheScope] : null;
  if (!node || context.cacheScope !== 'worker') return node || null;
  try {
    return workerCanonicalCacheIdentityMatches(
      node,
      resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug }),
    )
      ? node
      : null;
  } catch {
    return null;
  }
};

export type SessionSurveyAvailability = 'unknown' | 'none' | 'some';

/**
 * Whether a session has surveys, from its own survey cache. 'none' only after
 * that cache loaded without error: a pending or failed load is 'unknown'.
 */
export const resolveSessionSurveyAvailability = ({
  cache,
  context,
  sessionConfig,
  sessionSlug,
  cacheReady,
  cacheError,
}: {
  cache: MainSiteSurveyMetadataCache | null;
  context: MainSiteRouteCapabilityContext;
  sessionConfig: unknown;
  sessionSlug: string;
  cacheReady: boolean;
  cacheError: boolean;
}): SessionSurveyAvailability => {
  const config = (sessionConfig || {}) as { HIGHLIGHTED_SURVEY_IDS?: unknown };
  if (Array.isArray(config.HIGHLIGHTED_SURVEY_IDS) && config.HIGHLIGHTED_SURVEY_IDS.length) return 'some';
  const surveys = readScopedSurveyCacheNode({ cache, context, sessionConfig, sessionSlug })?.surveys;
  if (surveys && typeof surveys === 'object' && Object.keys(surveys).length) return 'some';
  if (!cacheReady || cacheError || !surveys || typeof surveys !== 'object') return 'unknown';
  return 'none';
};

export const resolveMainSiteSurveyRouteCapabilityState = ({
  host,
  sessionSlug,
  surveyId,
}: {
  host: AppShell;
  sessionSlug: string;
  surveyId: string;
}) => {
  const sessionConfig = host.getDisplaySessionCfg(sessionSlug);
  const context = resolveMainSiteRouteCapabilityContext({
    slug: sessionSlug,
    sessionConfig,
    fallbackChainId: host.getSessionChainId(sessionSlug),
  });
  const cache = host.readDgRecord('surveysCache', sessionSlug, {
    clone: false,
  }) as MainSiteSurveyMetadataCache | null;
  const inCache = !!readScopedSurveyCacheNode({ cache, context, sessionConfig, sessionSlug })?.surveys?.[surveyId];
  const inConfig =
    Array.isArray(sessionConfig?.HIGHLIGHTED_SURVEY_IDS) &&
    sessionConfig.HIGHLIGHTED_SURVEY_IDS.some((id: string) => id.toLowerCase() === surveyId);
  const surveyMissing = !inCache && !inConfig;
  return {
    ...context,
    sessionConfig,
    surveyMissing,
    isScanning: host.state.isScanningForGroup === surveyId,
    hasFailed: host.state.scanFailedFor === surveyId,
    hasError: host.state.scanErrorFor === surveyId,
    workerMetadataStatus: renderWorkerSurveyMetadataStatus({
      context,
      surveyMissing,
      cacheReady: !!host.state.isSurveyCacheReady,
      cacheError: !!host.state.surveyCacheInitializationError,
      sessionSlug,
      onRetry: () => {
        host.setState({ surveyCacheInitializationError: false, isSurveyCacheReady: false });
        void host.initializeSurveyCacheForGroup(sessionSlug, { background: false }).catch(() => undefined);
      },
    }),
  };
};

export const renderMainSiteSurveyResolutionStatus = ({
  host,
  surveyId,
  surveyMissing,
  allowRegistryScan,
  isScanning,
  hasFailed,
  hasError,
}: {
  host: AppShell;
  sessionSlug: string;
  surveyId: string;
  surveyMissing: boolean;
  allowRegistryScan: boolean;
  isScanning: boolean;
  hasFailed: boolean;
  hasError: boolean;
}): React.ReactNode | null => {
  if (allowRegistryScan && surveyMissing && !hasFailed && !hasError && !isScanning) {
    host.queueSurveyGroupScan(surveyId, { hintedSlug: host.getSurveyRouteSessionSlugHint() });
  }
  if (allowRegistryScan && ((surveyMissing && !hasFailed && !hasError) || isScanning)) {
    const routeHintSlug = host.getSurveyRouteSessionSlugHint();
    const id = surveyId.substring(0, 6);
    return (
      <MainSiteRouteStatusView
        heading={tr('Resolving Survey Context...')}
        message={
          routeHintSlug
            ? tr('Scanning session "{slug}" first, then other sessions for ID: {id}...', { slug: routeHintSlug, id })
            : tr('Scanning demo sessions for ID: {id}...', { id })
        }
        showSpinner={true}
      />
    );
  }
  if (hasError) {
    const message =
      String(host.state.scanErrorMessage || '').trim() || tr('Survey metadata was found but could not be loaded.');
    return (
      <>
        <MainSiteRouteStatusView
          heading={tr('Survey Load Error')}
          message={message}
          actionLabel={tr('Retry')}
          onAction={() =>
            host.setState({ scanErrorFor: null, scanErrorMessage: '', scanFailedFor: null }, () =>
              host.queueSurveyGroupScan(surveyId, { hintedSlug: host.getSurveyRouteSessionSlugHint() }),
            )
          }
        />
        <BootRecoveryReady />
      </>
    );
  }
  if (hasFailed || (surveyMissing && !allowRegistryScan)) {
    return (
      <>
        <MainSiteRouteStatusView
          heading={tr('Survey Not Found')}
          message={tr('This survey ID does not exist in any known session.')}
          actionLabel={tr('Go Back')}
          onAction={() => window.history.back()}
        />
        <BootRecoveryReady />
      </>
    );
  }
  return null;
};
