import { revokeAuthTokenRecord } from './authTokenClaims.js';
import { dispatchSessionAgentQueue } from './agent/queueBoundary.mjs';
import { isAgentPath } from './agent/routes.mjs';
import { dispatchAgentHttpRequest } from './agent/requestBoundary.mjs';
import { readCurrentSessionConfig } from './sessionConfigAuthority.js';
import { evaluateAuthenticatedRoutePreflight as evaluateAuthenticatedRoutePreflightBoundary } from './authenticatedRoutePreflight.js';
import { dispatchInterviewStarterRequest } from './interviewStarter.js';
import { dispatchAnonymousFeedbackRequest } from './sessionFeedbackRoute.js';
import { dispatchSignedOutSessionAgentRequest } from './sessionAgentSignedOut.js';
import { evaluatePrivateSessionAccess, privateSessionRefusal, readGroupReadInviteHeader } from './privateSessionAccess.js';
import { createRequesterAccessChecks, groupReadInviteDeps } from './storageRouteExecution.js';
import { callSessionNamesStore, readSessionNames } from './sessionNames.js';
import { checkAgentSignInAtLogin, dispatchAgentSignInLinkRequest } from './agentSignInLink.js';
import { BodyByteLimitError, readBodyBytes } from '../shared/bodyByteLimit.mjs';
import { resolveMaxUploadBytes } from './uploadSizeLimits.js';
import {
  dispatchAnonymousRouteEntry as dispatchAnonymousRouteEntryBoundary,
} from './anonymousRouteEntry.js';
import {
  dispatchAnonymousRoute as dispatchAnonymousRouteBoundary,
} from './anonymousRouteDispatch.js';
import {
  dispatchAuthenticatedRouteEntry as dispatchAuthenticatedRouteEntryBoundary,
} from './authenticatedRouteEntry.js';
import {
  dispatchAuthenticatedRoute as dispatchAuthenticatedRouteBoundary,
} from './authenticatedRouteDispatch.js';
import {
  resolveAuthenticatedRouteContext as resolveAuthenticatedRouteContextBoundary,
} from './authenticatedRouteContextResolution.js';
import {
  dispatchAdminRequest as dispatchAdminRequestBoundary,
} from './adminRequestDispatch.js';
import {
  dispatchAdminAbuseSummaryRequest as dispatchAdminAbuseSummaryRequestBoundary,
} from './adminAbuseSummaryDispatch.js';
import {
  dispatchAdminResultsAnalysisStatusRequest as dispatchAdminResultsAnalysisStatusRequestBoundary,
} from './adminResultsAnalysisDispatch.js';
import {
  dispatchResultsAnalysisArtifactRequest as dispatchResultsAnalysisArtifactRequestBoundary,
} from './resultsAnalysisArtifactDispatch.js';
import { dispatchDebateAtlasReadRequest as dispatchDebateAtlasReadRequestBoundary } from './debateAtlasBuild.js';
import { dispatchRiskMatrixReadRequest as dispatchRiskMatrixReadRequestBoundary } from './riskMatrixBuild.js';
import {
  dispatchAuthNonceRequest as dispatchAuthNonceRequestBoundary,
} from './authNonceRequestDispatch.js';
import {
  dispatchAuthLoginRequest as dispatchAuthLoginRequestBoundary,
} from './authLoginRequestDispatch.js';
import {
  issueNonce as issueNonceBoundary,
} from './nonceLifecycle.js';
import {
  dispatchBootstrapArweaveUpload as dispatchBootstrapArweaveUploadBoundary,
} from './bootstrapArweaveUploadDispatch.js';
import {
  dispatchSponsoredBootstrapRedeem as dispatchSponsoredBootstrapRedeemBoundary,
} from './sponsoredBootstrapRedeemDispatch.js';
import {
  dispatchResourcePresenceRequest as dispatchResourcePresenceRequestBoundary,
} from './resourcePresenceDispatch.js';
import {
  dispatchSessionAgentInstructionsRequest as dispatchSessionAgentInstructionsRequestBoundary,
  dispatchSessionConfigBootstrapRequest as dispatchSessionConfigBootstrapRequestBoundary,
} from './sessionConfigBootstrapDispatch.js';
import {
  dispatchInterviewBriefRequest as dispatchInterviewBriefRequestBoundary,
  dispatchInterviewCatalogTicketRequest as dispatchInterviewCatalogTicketRequestBoundary,
} from './interviewBriefDispatch.js';
import {
  getRouteBaseHeaders as getRouteBaseHeadersBoundary,
} from './routeBaseHeaders.js';
import {
  getDefaultWorkerSessionSlug as getDefaultWorkerSessionSlugBoundary,
} from './sessionSlugResolution.js';
import {
  resolveTopLevelRouteSelection as resolveTopLevelRouteSelectionBoundary,
} from './topLevelRouteSelection.js';

export const createWorkerRouteShellWithWorkerDeps = ({
  deps,
  constants,
} = {}) => {
  const resolveTopLevelRouteSelection = (
    deps?.resolveTopLevelRouteSelection || resolveTopLevelRouteSelectionBoundary
  );
  const getRouteBaseHeaders = deps?.getRouteBaseHeaders || getRouteBaseHeadersBoundary;
  const getDefaultWorkerSessionSlug = (
    deps?.getDefaultWorkerSessionSlug || getDefaultWorkerSessionSlugBoundary
  );
  const dispatchAuthNonceRequest = deps?.dispatchAuthNonceRequest || dispatchAuthNonceRequestBoundary;
  const dispatchAuthLoginRequest = deps?.dispatchAuthLoginRequest || dispatchAuthLoginRequestBoundary;
  const dispatchBootstrapArweaveUpload = (
    deps?.dispatchBootstrapArweaveUpload || dispatchBootstrapArweaveUploadBoundary
  );
  const dispatchSponsoredBootstrapRedeem = (
    deps?.dispatchSponsoredBootstrapRedeem || dispatchSponsoredBootstrapRedeemBoundary
  );
  const dispatchResourcePresenceRequest = (
    deps?.dispatchResourcePresenceRequest || dispatchResourcePresenceRequestBoundary
  );
  const dispatchSessionConfigBootstrapRequest = (
    deps?.dispatchSessionConfigBootstrapRequest || dispatchSessionConfigBootstrapRequestBoundary
  );
  const dispatchSessionAgentInstructionsRequest = (
    deps?.dispatchSessionAgentInstructionsRequest || dispatchSessionAgentInstructionsRequestBoundary
  );
  const dispatchInterviewBriefRequest = (
    deps?.dispatchInterviewBriefRequest || dispatchInterviewBriefRequestBoundary
  );
  const dispatchInterviewCatalogTicketRequest = (
    deps?.dispatchInterviewCatalogTicketRequest || dispatchInterviewCatalogTicketRequestBoundary
  );
  const dispatchSignedOutSessionAgent = (
    deps?.dispatchSignedOutSessionAgentRequest || dispatchSignedOutSessionAgentRequest
  );
  const dispatchAdminRequest = deps?.dispatchAdminRequest || dispatchAdminRequestBoundary;
  const dispatchAdminAbuseSummaryRequest = (
    deps?.dispatchAdminAbuseSummaryRequest || dispatchAdminAbuseSummaryRequestBoundary
  );
  const dispatchAdminResultsAnalysisStatusRequest = (
    deps?.dispatchAdminResultsAnalysisStatusRequest || dispatchAdminResultsAnalysisStatusRequestBoundary
  );
  const dispatchResultsAnalysisArtifactRequest = (
    deps?.dispatchResultsAnalysisArtifactRequest || dispatchResultsAnalysisArtifactRequestBoundary
  );
  const dispatchDebateAtlasReadRequest = deps?.dispatchDebateAtlasReadRequest || dispatchDebateAtlasReadRequestBoundary;
  const dispatchRiskMatrixReadRequest = deps?.dispatchRiskMatrixReadRequest || dispatchRiskMatrixReadRequestBoundary;
  const dispatchAnonymousRouteEntry = (
    deps?.dispatchAnonymousRouteEntry || dispatchAnonymousRouteEntryBoundary
  );
  const dispatchAnonymousRoute = deps?.dispatchAnonymousRoute || dispatchAnonymousRouteBoundary;
  const dispatchAuthenticatedRouteEntry = (
    deps?.dispatchAuthenticatedRouteEntry || dispatchAuthenticatedRouteEntryBoundary
  );
  const dispatchAuthenticatedRoute = (
    deps?.dispatchAuthenticatedRoute || dispatchAuthenticatedRouteBoundary
  );
  const resolveAuthenticatedRouteContext = (
    deps?.resolveAuthenticatedRouteContext || resolveAuthenticatedRouteContextBoundary
  );
  const log = deps?.log || (() => {});
  const ResponseCtor = deps?.Response || Response;

  // Who a signed-out route's optional bearer names: a route that serves both
  // the signed out and the signed in reads a missing, failing or other
  // session's token as signed out.
  const resolveOptionalRequester = async ({ request, env, slug, config, headers }) => {
    const signedOut = { address: '', scopes: {} };
    if (!deps?.toStr?.(request.headers.get('authorization') || '').trim()) return signedOut;
    const auth = await deps?.requireAuth?.({ request, env, baseHeaders: headers, slugHint: slug });
    if (!auth?.ok || auth.slug !== slug) return signedOut;
    const context = await resolveAuthenticatedRouteContext({
      request, env, auth, baseHeaders: headers,
      deps: {
        readCurrentSessionConfig: async () => ({ config }),
        getCorsContext: deps?.getCorsContext,
        json: deps?.json, toStr: deps?.toStr,
        SESSION_CONFIG_NOT_FOUND_ERROR: constants?.sessionConfigNotFoundError,
      },
    });
    return context?.ok ? { address: context.address, scopes: context.scopes } : signedOut;
  };

  const handleRequest = async (request, env) => {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const routeSelection = resolveTopLevelRouteSelection({
      path,
      method,
      request,
      deps: { toStr: deps?.toStr },
    });
    const routeBaseHeaders = getRouteBaseHeaders({
      request,
      deps: { corsHeaders: deps?.corsHeaders },
    });
    try {
      if (isAgentPath(path)) return await dispatchAgentHttpRequest({ request, env, deps, baseHeaders: routeBaseHeaders });
      if (routeSelection.kind === 'options') {
        if (path === '/arweave/upload') {
          log('[arweave] preflight', {
            origin: request.headers.get('Origin') || '',
            requestMethod: request.headers.get('Access-Control-Request-Method') || '',
            requestHeaders: request.headers.get('Access-Control-Request-Headers') || '',
            url: request.url,
          });
        }
        return new ResponseCtor(null, { status: 204, headers: routeBaseHeaders });
      }

      if (request.body) {
        const bytes = await readBodyBytes(request, resolveMaxUploadBytes({ env }));
        request = new Request(request, { body: bytes });
      }
      const envSlug = getDefaultWorkerSessionSlug(env);

      // Readiness must remain public when config authority is missing or down.
      if (routeSelection.kind === 'capabilities') {
        return await dispatchAnonymousRoute({
          path, request, anonymousContext: { env, headers: routeBaseHeaders },
        });
      }

      if (routeSelection.kind === 'session-config' || routeSelection.kind === 'agent-instructions') {
        return await (routeSelection.kind === 'agent-instructions'
          ? dispatchSessionAgentInstructionsRequest
          : dispatchSessionConfigBootstrapRequest)({
          request,
          env,
          slugHint: envSlug,
          baseHeaders: routeBaseHeaders,
          deps: {
            resolveRequestSlugWithoutToken: deps?.resolveRequestSlugWithoutToken,
            getSessionConfig: deps?.getSessionConfig,
            getCorsContext: deps?.getCorsContext,
            json: deps?.json,
            resolveOptionalRequester,
          },
          constants: {
            missingSlugError: constants?.missingSlugError,
            sessionConfigNotFoundError: constants?.sessionConfigNotFoundError,
          },
        });
      }

      if (routeSelection.kind === 'feedback') {
        return await dispatchAnonymousFeedbackRequest({
          request,
          env,
          slugHint: envSlug,
          baseHeaders: routeBaseHeaders,
          deps: {
            resolveRequestSlugWithoutToken: deps?.resolveRequestSlugWithoutToken,
            readCurrentSessionConfig: deps?.readCurrentSessionConfig,
            getCorsContext: deps?.getCorsContext,
            resolveAnonymousRateIdentity: deps?.resolveAnonymousRateIdentity,
            checkRateLimit: deps?.checkRateLimit,
            json: deps?.json,
          },
          constants: {
            missingSlugError: constants?.missingSlugError,
            sessionConfigNotFoundError: constants?.sessionConfigNotFoundError,
          },
        });
      }

      if (routeSelection.kind === 'session-agent-signed-out') {
        return await dispatchSignedOutSessionAgent({
          request,
          env,
          path: routeSelection.path,
          slugHint: envSlug,
          baseHeaders: routeBaseHeaders,
          deps: {
            // As a signed-in question does, an answer starts reading the session's saved links.
            readSessionLinks: deps?.readSessionLinks,
            resolveRequestSlugWithoutToken: deps?.resolveRequestSlugWithoutToken,
            readCurrentSessionConfig: deps?.readCurrentSessionConfig,
            getCorsContext: deps?.getCorsContext,
            resolveAnonymousRateIdentity: deps?.resolveAnonymousRateIdentity,
            checkRateLimit: deps?.checkRateLimit,
            // As the signed-in route has them: the session's AI, and its gates for who may ask and what they may read.
            resolveAuthenticatedRouteSecrets: deps?.resolveAuthenticatedRouteSecrets,
            normalizeAiRequestPayload: deps?.normalizeAiRequestPayload,
            proxyAnthropic: deps?.proxyAnthropic,
            proxyOpenAI: deps?.proxyOpenAI,
            proxyOpenRouter: deps?.proxyOpenRouter,
            proxyCustomRPC: deps?.proxyCustomRPC,
            getSessionSecrets: deps?.getSessionSecrets,
            readResourceGateOnChain: deps?.readResourceGateOnChain,
            resolveRegistryRpcUrls: deps?.resolveRegistryRpcUrls,
            toRegistrySessionSlug: deps?.toRegistrySessionSlug,
            resolveRpcUrlListForGate: deps?.resolveRpcUrlListForGate,
            checkSbtGate: deps?.checkSbtGate,
            json: deps?.json,
            toStr: deps?.toStr,
            now: deps?.now,
          },
          constants: {
            missingSlugError: constants?.missingSlugError,
            sessionConfigNotFoundError: constants?.sessionConfigNotFoundError,
          },
        });
      }

      if (routeSelection.kind === 'interview-brief' || routeSelection.kind === 'interview-starter') {
        return await (routeSelection.kind === 'interview-starter' ? dispatchInterviewStarterRequest : dispatchInterviewBriefRequest)({
          request,
          env,
          slugHint: envSlug,
          baseHeaders: routeBaseHeaders,
          deps: {
            resolveRequestSlugWithoutToken: deps?.resolveRequestSlugWithoutToken,
            readCurrentSessionConfig: deps?.readCurrentSessionConfig,
            getCorsContext: deps?.getCorsContext,
            ...(routeSelection.kind === 'interview-starter' ? {
              evaluateAuthenticatedRoutePreflight: deps?.evaluateAuthenticatedRoutePreflight,
              getSessionSecrets: deps?.getSessionSecrets,
              safeFetch: deps?.safeFetch,
              isBlockedOutboundUrl: deps?.isBlockedOutboundUrl,
              log: deps?.log,
              evaluateAnonymousRouteAccess: deps?.evaluateAnonymousRouteAccess,
              resolveOptionalRequester,
            } : {}),
            resolveAnonymousRateIdentity: deps?.resolveAnonymousRateIdentity,
            checkRateLimit: deps?.checkRateLimit,
            storageRoute: deps?.storageRoute,
            fetch: deps?.fetch,
            json: deps?.json,
            // A catalog ticket is checked against the person's current access.
            computeScopesForLogin: deps?.computeScopesForLogin,
            now: deps?.now,
          },
          constants: {
            missingSlugError: constants?.missingSlugError,
            sessionConfigNotFoundError: constants?.sessionConfigNotFoundError,
          },
        });
      }

      if (routeSelection.kind === 'interview-catalog-ticket') {
        return await dispatchInterviewCatalogTicketRequest({
          request,
          env,
          baseHeaders: routeBaseHeaders,
          slug: envSlug,
          deps: {
            json: deps?.json,
            requireAuth: deps?.requireAuth,
            readCurrentSessionConfig: deps?.readCurrentSessionConfig,
            getCorsContext: deps?.getCorsContext,
            computeScopesForLogin: deps?.computeScopesForLogin,
            checkRateLimit: deps?.checkRateLimit,
            toStr: deps?.toStr,
            now: deps?.now,
            SESSION_CONFIG_NOT_FOUND_ERROR: constants?.sessionConfigNotFoundError,
          },
        });
      }

      if (routeSelection.kind === 'resource-presence') {
        return await dispatchResourcePresenceRequest({
          request,
          env,
          slugHint: envSlug,
          baseHeaders: routeBaseHeaders,
          deps: {
            resolveRequestSlugWithoutToken: deps?.resolveRequestSlugWithoutToken,
            getSessionConfig: deps?.getSessionConfig,
            getCorsContext: deps?.getCorsContext,
            getSessionSecrets: deps?.getSessionSecrets,
            evaluateAnonymousRouteAccess: deps?.evaluateAnonymousRouteAccess,
            evaluateAuthenticatedRoutePreflight: deps?.evaluateAuthenticatedRoutePreflight,
            computeScopesForLogin: deps?.computeScopesForLogin,
            resolveOptionalRequester,
            json: deps?.json,
          },
          constants: {
            missingSlugError: constants?.missingSlugError,
            sessionConfigNotFoundError: constants?.sessionConfigNotFoundError,
          },
        });
      }

      if (routeSelection.kind === 'auth-nonce') {
        return await dispatchAuthNonceRequest({
          request,
          env,
          baseHeaders: routeBaseHeaders,
          slug: envSlug,
          deps: {
            json: deps?.json,
            toStr: deps?.toStr,
            isAddress: deps?.isAddress,
            resolveWorkerBodySlugContext: deps?.resolveWorkerBodySlugContext,
            resolveExistingSessionCors: deps?.resolveExistingSessionCors,
            validateTrustedLoginRequestOrigin: deps?.validateTrustedLoginRequestOrigin,
            resolveTrustedAdminOrigins: deps?.resolveTrustedAdminOrigins,
            checkNonceRateLimit: deps?.checkNonceRateLimit,
            ...(deps?.recordAbuseEvent ? { recordAbuseEvent: deps.recordAbuseEvent } : {}),
            now: deps?.now,
            buildNonce: () => deps?.buildNonce?.(),
            issueNonce: (currentEnv, slugArg, addressArg, nonceArg, ttl) => (
              deps?.issueNonce || issueNonceBoundary
            )(
              currentEnv,
              slugArg,
              addressArg,
              nonceArg,
              ttl,
              {
                now: deps?.now,
              },
            ),
            MISSING_SLUG_ERROR: constants?.missingSlugError,
            NONCE_TTL_SECONDS: constants?.nonceTtlSeconds,
            NONCE_RATE_LIMIT_MAX: constants?.nonceRateLimitMax,
            NONCE_SHARED_NETWORK_RATE_LIMIT_MAX: constants?.nonceSharedNetworkRateLimitMax,
            NONCE_RATE_LIMIT_WINDOW_MS: constants?.nonceRateLimitWindowMs,
            NONCE_RATE_LIMIT_TTL_SECONDS: constants?.nonceRateLimitTtlSeconds,
          },
        });
      }

      if (routeSelection.kind === 'auth-logout') {
        // Signing out ends the token here too, so a copy of it stops working at once.
        const auth = await deps?.requireAuth?.({ request, env, baseHeaders: routeBaseHeaders, slugHint: envSlug });
        if (!auth?.ok) return auth?.response;
        await revokeAuthTokenRecord({ env, slug: auth.slug, sub: auth.payload?.sub, jti: auth.payload?.jti });
        return deps?.json?.({ ok: true }, 200, routeBaseHeaders);
      }

      // What a signed message is checked with, for a sign-in and for the requests that are proved the same way.
      const loginDeps = () => ({
        json: deps?.json,
        normalizeSignedWorkerRequest: deps?.normalizeSignedWorkerRequest,
        resolveWorkerBodySlugContext: deps?.resolveWorkerBodySlugContext,
        isAddress: deps?.isAddress,
        resolveExistingSessionCors: deps?.resolveExistingSessionCors,
        verifyMessage: deps?.verifyMessage,
        validateRecoveredAddressMatchesRequest: deps?.validateRecoveredAddressMatchesRequest,
        parseSiweMessage: deps?.parseSiweMessage,
        validateSiwe: deps?.validateSiwe,
        validateBrowserLoginOrigin: deps?.validateBrowserLoginOrigin,
        resolveTrustedAdminOrigins: deps?.resolveTrustedAdminOrigins,
        validateSiweAddressMatchesRequest: deps?.validateSiweAddressMatchesRequest,
        consumeNonce: (envArg, slugArg, addressArg, nonceArg) => deps?.consumeNonce?.(
          envArg,
          slugArg,
          addressArg,
          nonceArg,
          {
            usedNonceTtlSeconds: constants?.usedNonceTtlSeconds,
            ...(deps?.recordAbuseEvent ? { recordAbuseEvent: deps.recordAbuseEvent } : {}),
          },
        ),
        computeScopesForLogin: deps?.computeScopesForLogin,
        signToken: deps?.signToken,
        getAddress: deps?.getAddress,
        buildAuthTokenJti: deps?.buildAuthTokenJti,
        persistAuthTokenRecord: deps?.persistAuthTokenRecord,
        ...(deps?.recordAbuseEvent ? { recordAbuseEvent: deps.recordAbuseEvent } : {}),
        now: deps?.now,
        LOGIN_SIWE_MAX_AGE_MS: constants?.loginSiweMaxAgeMs,
        LOGIN_SIWE_FUTURE_SKEW_MS: constants?.loginSiweFutureSkewMs,
        TOKEN_TTL_SECONDS: constants?.tokenTtlSeconds,
        MISSING_SLUG_ERROR: constants?.missingSlugError,
        SESSION_CONFIG_NOT_FOUND_ERROR: constants?.sessionConfigNotFoundError,
      });

      if (routeSelection.kind === 'auth-login') {
        return await dispatchAuthLoginRequest({
          request,
          env,
          baseHeaders: routeBaseHeaders,
          slug: envSlug,
          deps: { ...loginDeps(), checkAgentSignInAtLogin: deps?.checkAgentSignInAtLogin || checkAgentSignInAtLogin },
        });
      }

      if (routeSelection.kind === 'agent-sign-in-link') {
        return await dispatchAgentSignInLinkRequest({
          path: routeSelection.path,
          request,
          env,
          baseHeaders: routeBaseHeaders,
          slug: envSlug,
          deps: {
            json: deps?.json,
            now: deps?.now,
            // Whether an address has a saved name: true, false, or null where the store can't say. The name
            // itself never goes to the sign-in routes.
            hasSessionName: async ({ slug: nameSlug, address }) => {
              const read = await callSessionNamesStore(env, nameSlug, 'read', { address }).catch(() => null);
              return read?.ok === true ? !!read.body?.name : null;
            },
            loginDeps: loginDeps(),
            requireAuth: deps?.requireAuth,
            readCurrentSessionConfig: deps?.readCurrentSessionConfig,
            getCorsContext: deps?.getCorsContext,
            resolveExistingSessionCors: deps?.resolveExistingSessionCors,
            resolveWorkerBodySlugContext: deps?.resolveWorkerBodySlugContext,
            validateTrustedLoginRequestOrigin: deps?.validateTrustedLoginRequestOrigin,
            resolveTrustedAdminOrigins: deps?.resolveTrustedAdminOrigins,
            resolveAnonymousRateIdentity: deps?.resolveAnonymousRateIdentity,
            checkRateLimit: deps?.checkRateLimit,
            computeScopesForLogin: deps?.computeScopesForLogin,
            signToken: deps?.signToken,
            getAddress: deps?.getAddress,
            buildAuthTokenJti: deps?.buildAuthTokenJti,
            persistAuthTokenRecord: deps?.persistAuthTokenRecord,
            toStr: deps?.toStr,
            TOKEN_TTL_SECONDS: constants?.tokenTtlSeconds,
            SESSION_CONFIG_NOT_FOUND_ERROR: constants?.sessionConfigNotFoundError,
          },
        });
      }

      if (routeSelection.kind === 'arweave-upload') {
        const logBootstrapInfo = typeof log === 'function' ? log : () => {};
        const warn = (
          (typeof log?.warn === 'function' ? log.warn : null) ||
          (typeof deps?.warn === 'function' ? deps.warn : null) ||
          (typeof log === 'function' ? log : null) ||
          console.warn
        );
        const origin = request?.headers?.get?.('Origin') || '';
        const contentType = request?.headers?.get?.('content-type') || '';

        logBootstrapInfo('[arweave] request', {
          url: request?.url,
          hasAuthHeader: !!routeSelection.hasAuthorizationHeader,
          origin,
          contentType,
          cfRay: request?.headers?.get?.('CF-Ray') || '',
          ua: request?.headers?.get?.('User-Agent') || '',
        });

        const bootstrapUpload = await dispatchBootstrapArweaveUpload({
          request,
          env,
          hasAuthorization: routeSelection.hasAuthorizationHeader,
          deps: {
            corsHeaders: deps?.corsHeaders,
            readArweaveBootstrapUploadPayload: deps?.readArweaveBootstrapUploadPayload,
            resolveWorkerBodySlugContext: ({ body }) => (
              deps?.resolveWorkerBodySlugContext?.({ body, env })
            ),
            json: deps?.json,
            MISSING_SLUG_ERROR: constants?.missingSlugError,
            readCurrentSessionConfig: deps?.readCurrentSessionConfig,
            BOOTSTRAP_SESSION_CONFIG_REQUIRED_ERROR: constants?.bootstrapSessionConfigRequiredError,
            getCorsContext: deps?.getCorsContext,
            verifyAdminSignature: (value) => deps?.verifyAdminSignature?.({ ...value, env }),
            getSessionSecrets: (slug) => deps?.getSessionSecrets?.(env, slug),
            arweaveUpload: (value) => deps?.arweaveUpload?.({ ...value, env }),
            logBootstrapPayload: ({ requestId, body }) => logBootstrapInfo('[arweave] bootstrap payload', {
              requestId: requestId || null,
              hasAddress: !!body?.address,
              hasMessage: !!body?.message,
              hasSignature: !!body?.signature,
              sessionSlug: body?.sessionSlug || '',
              groupSlug: body?.groupSlug || '',
            }),
            logBootstrapConfigMissing: ({ targetSlug, requestId }) => (
              warn('[arweave] bootstrap config missing', {
                targetSlug,
                requestId: requestId || null,
              })
            ),
            logBootstrapCorsReject: ({ requestId, targetSlug, allowOrigins }) => (
              warn('[arweave] cors reject', {
                requestId: requestId || null,
                origin,
                targetSlug,
                allowOrigins,
              })
            ),
          },
        });
        if (bootstrapUpload.handled) return bootstrapUpload.response;
      }

      if (routeSelection.kind === 'sponsored-bootstrap-redeem') {
        return await dispatchSponsoredBootstrapRedeem({
        request,
        env,
        baseHeaders: routeBaseHeaders,
        action: routeSelection.action,
        deps: {
          json: deps?.json,
          fetch: deps?.fetch,
          getCorsContext: deps?.getCorsContext,
          faucet: deps?.faucet,
        },
      });
    }

      if (routeSelection.kind === 'admin-abuse-summary') {
        return await dispatchAdminAbuseSummaryRequest({
        request,
        env,
        baseHeaders: routeBaseHeaders,
        slug: envSlug,
        deps: {
          json: deps?.json,
          requireAuth: deps?.requireAuth,
          getSessionConfig: deps?.getSessionConfig,
          readCurrentSessionConfig: deps?.readCurrentSessionConfig,
          getCorsContext: deps?.getCorsContext,
          validateAdmin: deps?.validateAdmin,
          ...(deps?.readAbuseCounterSummary ? { readAbuseCounterSummary: deps.readAbuseCounterSummary } : {}),
          ...(deps?.recordAbuseEvent ? { recordAbuseEvent: deps.recordAbuseEvent } : {}),
          toStr: deps?.toStr,
          now: deps?.now,
        },
      });
      }

      if (['admin-results-analysis-status', 'admin-session-diagnostics', 'admin-feedback-list', 'admin-session-agent-chats', 'admin-group-agent-chats'].includes(routeSelection.kind)) {
        return await dispatchAdminResultsAnalysisStatusRequest({
          diagnostics: routeSelection.kind === 'admin-session-diagnostics',
          feedback: routeSelection.kind === 'admin-feedback-list',
          chats: routeSelection.kind === 'admin-session-agent-chats' || routeSelection.kind === 'admin-group-agent-chats',
          groupChats: routeSelection.kind === 'admin-group-agent-chats',
          request,
          env,
          baseHeaders: routeBaseHeaders,
          slug: envSlug,
          deps: {
            json: deps?.json,
            requireAuth: deps?.requireAuth,
            getSessionConfig: deps?.getSessionConfig,
            readCurrentSessionConfig: deps?.readCurrentSessionConfig,
            getCorsContext: deps?.getCorsContext,
            validateAdmin: deps?.validateAdmin,
            readResultsAnalysisAdminStatus: deps?.readResultsAnalysisAdminStatus,
            readCoordinatedResultsAnalysisStatus: deps?.readCoordinatedResultsAnalysisStatus,
            ...(deps?.recordAbuseEvent ? { recordAbuseEvent: deps.recordAbuseEvent } : {}),
            toStr: deps?.toStr,
            now: deps?.now,
          },
        });
      }

      if (routeSelection.kind === 'admin') {
        return await dispatchAdminRequest({
          request,
          env,
          baseHeaders: routeBaseHeaders,
          slug: envSlug,
          action: routeSelection.action,
          deps: {
            json: deps?.json,
            normalizeSignedWorkerRequest: deps?.normalizeSignedWorkerRequest,
            resolveWorkerBodySlugContext: deps?.resolveWorkerBodySlugContext,
            isAddress: deps?.isAddress,
            getAddress: deps?.getAddress,
            resolveExistingSessionCors: deps?.resolveExistingSessionCors,
            verifyMessage: deps?.verifyMessage,
            validateRecoveredAddressMatchesRequest: deps?.validateRecoveredAddressMatchesRequest,
            parseSiweMessage: deps?.parseSiweMessage,
            validateSiwe: deps?.validateSiwe,
            validateSiweAddressMatchesRequest: deps?.validateSiweAddressMatchesRequest,
            consumeNonce: (envArg, slugArg, addressArg, nonceArg) => deps?.consumeNonce?.(
              envArg,
              slugArg,
              addressArg,
              nonceArg,
              {
                usedNonceTtlSeconds: constants?.usedNonceTtlSeconds,
                ...(deps?.recordAbuseEvent ? { recordAbuseEvent: deps.recordAbuseEvent } : {}),
              },
            ),
            validateBootstrapAdmin: deps?.validateBootstrapAdmin,
            validateAdmin: deps?.validateAdmin,
            mergeWorkerConfigRecords: deps?.mergeWorkerConfigRecords,
            mergeWorkerLimitRecords: deps?.mergeWorkerLimitRecords,
            putSessionConfig: deps?.putSessionConfig,
            getSessionSecrets: deps?.getSessionSecrets,
            storageRoute: deps?.storageRoute,
            readSessionLinks: deps?.readSessionLinks,
            readCoordinatedResultsAnalysisStatus: deps?.readCoordinatedResultsAnalysisStatus,
            reserveCoordinatedResultsAnalysis: deps?.reserveCoordinatedResultsAnalysis,
            finalizeCoordinatedResultsAnalysis: deps?.finalizeCoordinatedResultsAnalysis,
            generateAnalysisArtifact: deps?.generateAnalysisArtifact,
            proxyAnthropic: deps?.proxyAnthropic,
            proxyOpenAI: deps?.proxyOpenAI,
            proxyOpenRouter: deps?.proxyOpenRouter,
            proxyCustomRPC: deps?.proxyCustomRPC,
            fetch: deps?.fetch,
            normalizeSecretValue: deps?.normalizeSecretValue,
            putSessionSecrets: deps?.putSessionSecrets,
            ...(deps?.recordAbuseEvent ? { recordAbuseEvent: deps.recordAbuseEvent } : {}),
            MISSING_SLUG_ERROR: constants?.missingSlugError,
          },
        });
      }


      // Atlases, risk matrices and names share this route's slug, CORS and optional sign-in handling.
      if (['results-analysis-artifact', 'debate-atlas', 'risk-matrix', 'names'].includes(routeSelection.kind)) {
        const withQuerySlugHeader = (() => {
          try {
            const params = new URL(request.url).searchParams;
            const querySlug = deps?.toStr?.(params.get('sessionSlug') || params.get('slug'))?.trim?.() || '';
            if (!querySlug || request.headers.get('x-session-slug')) return request;
            const headers = new Headers(request.headers);
            headers.set('x-session-slug', querySlug);
            return new Request(request, { headers });
          } catch {
            return request;
          }
        })();
        const slugResolution = deps?.resolveRequestSlugWithoutToken?.({ request: withQuerySlugHeader, env, slugHint: envSlug }) || {
          ok: false,
          error: constants?.missingSlugError || 'Missing session slug.',
        };
        if (!slugResolution?.ok || !slugResolution?.explicitSlugProvided) {
          return deps?.json?.({ error: slugResolution?.error || constants?.missingSlugError }, 400, routeBaseHeaders);
        }
        const targetSlug = slugResolution.slug;
        let config;
        try {
          ({ config } = await (deps?.readCurrentSessionConfig || readCurrentSessionConfig)({ env, slug: targetSlug }));
        } catch (error) {
          return deps?.json?.({ error: error.message }, 503, routeBaseHeaders);
        }
        if (!config) return deps?.json?.({ error: constants?.sessionConfigNotFoundError }, 404, routeBaseHeaders);
        const corsContext = await deps?.getCorsContext?.({ request: withQuerySlugHeader, config, baseHeaders: routeBaseHeaders });
        if (corsContext && !corsContext.ok) return corsContext.response;
        const hasAuth = !!deps?.toStr?.(withQuerySlugHeader.headers.get('authorization') || '').trim();
        let address = '';
        let scopes = {};
        if (hasAuth) {
          const auth = await deps?.requireAuth?.({ request: withQuerySlugHeader, env, baseHeaders: corsContext?.headers || routeBaseHeaders, slugHint: targetSlug });
          if (!auth?.ok) return auth?.response;
          const context = await resolveAuthenticatedRouteContext({
            request: withQuerySlugHeader, env, auth, baseHeaders: corsContext?.headers || routeBaseHeaders,
            deps: {
              readCurrentSessionConfig: async () => ({ config }),
              getCorsContext: deps?.getCorsContext,
              json: deps?.json, toStr: deps?.toStr,
              SESSION_CONFIG_NOT_FOUND_ERROR: constants?.sessionConfigNotFoundError,
            },
          });
          if (!context?.ok) return context?.response;
          const evaluatePreflight = deps?.evaluateAuthenticatedRoutePreflight || evaluateAuthenticatedRoutePreflightBoundary;
          const preflight = await evaluatePreflight({
            ...context, env, route: 'storage', scope: context.scopes?.storage === true ? 'storage' : 'arweave',
            deps: { computeScopesForLogin: deps?.computeScopesForLogin, checkRateLimit: deps?.checkRateLimit, json: deps?.json },
          });
          if (!preflight?.ok) return preflight?.response;
          config = context.config;
          address = context.address;
          scopes = context.scopes;
        }
        if (routeSelection.kind === 'names') {
          const result = await readSessionNames({
            env, slug: targetSlug, config, path: routeSelection.path, address,
            // The gate's chain and secret lookups, as the reads below get them.
            sessionGate: () => createRequesterAccessChecks({
              env, config, slug: targetSlug, requesterAddress: address, authScopes: scopes,
              deps: {
                checkSbtGate: deps?.checkSbtGate, resolveRpcUrlListForGate: deps?.resolveRpcUrlListForGate,
                readResourceGateOnChain: deps?.readResourceGateOnChain, resolveRegistryRpcUrls: deps?.resolveRegistryRpcUrls,
                toRegistrySessionSlug: deps?.toRegistrySessionSlug, getSessionSecrets: deps?.getSessionSecrets,
              },
            }).sessionGate(),
          });
          // Each reader's own map: kept briefly by their browser, never shared.
          const namesHeaders = new Headers(corsContext?.headers || routeBaseHeaders || {});
          namesHeaders.set('Cache-Control', routeSelection.path === '/names' && result.status === 200 ? 'private, max-age=30' : 'private, no-store');
          namesHeaders.append('Vary', 'Authorization');
          return deps?.json?.(result.body, result.status, namesHeaders);
        }
        // A private session's results follow its rule; the reads below see the
        // invite too, so someone signed out reads what members are shown.
        const resultsAccess = await evaluatePrivateSessionAccess({
          env, slug: targetSlug, config, request: withQuerySlugHeader, requesterAddress: address, authScopes: scopes, part: 'results',
          codeReads: true,
        });
        if (!resultsAccess.ok) {
          return privateSessionRefusal({ access: resultsAccess, json: deps?.json, headers: corsContext?.headers || routeBaseHeaders });
        }
        const readInvite = groupReadInviteDeps(withQuerySlugHeader, { codeReads: true });
        if (routeSelection.kind === 'debate-atlas' || routeSelection.kind === 'risk-matrix') {
          const dispatchBuildRead = routeSelection.kind === 'debate-atlas' ? dispatchDebateAtlasReadRequest : dispatchRiskMatrixReadRequest;
          return await dispatchBuildRead({
            request: withQuerySlugHeader,
            env,
            config,
            slug: targetSlug,
            address,
            scopes,
            headers: corsContext?.headers || routeBaseHeaders,
            deps: {
              ...readInvite,
              json: deps?.json,
              validateAdmin: deps?.validateAdmin,
              authorizeCloudflareStorageResourceRead: deps?.authorizeCloudflareStorageResourceRead,
              evaluateResultsAnalysisViewerEligibility: deps?.evaluateResultsAnalysisViewerEligibility,
              getSessionSecrets: deps?.getSessionSecrets,
              readResourceGateOnChain: deps?.readResourceGateOnChain,
              resolveRegistryRpcUrls: deps?.resolveRegistryRpcUrls,
              toRegistrySessionSlug: deps?.toRegistrySessionSlug,
              resolveRpcUrlListForGate: deps?.resolveRpcUrlListForGate,
              checkSbtGate: deps?.checkSbtGate,
            },
          });
        }
        return await dispatchResultsAnalysisArtifactRequest({
          request: withQuerySlugHeader,
          env,
          config,
          slug: targetSlug,
          address,
          scopes,
          headers: corsContext?.headers || routeBaseHeaders,
          deps: {
            ...readInvite,
            json: deps?.json,
            authorizeCloudflareStorageResourceRead: deps?.authorizeCloudflareStorageResourceRead,
            readPublishedResultsAnalysisArtifact: deps?.readPublishedResultsAnalysisArtifact,
            readCoordinatedResultsAnalysisStatus: deps?.readCoordinatedResultsAnalysisStatus,
            evaluateResultsAnalysisViewerEligibility: deps?.evaluateResultsAnalysisViewerEligibility,
            getSessionSecrets: deps?.getSessionSecrets,
            readResourceGateOnChain: deps?.readResourceGateOnChain,
            resolveRegistryRpcUrls: deps?.resolveRegistryRpcUrls,
            toRegistrySessionSlug: deps?.toRegistrySessionSlug,
            resolveRpcUrlListForGate: deps?.resolveRpcUrlListForGate,
            checkSbtGate: deps?.checkSbtGate,
          },
        });
      }

      if (routeSelection.kind === 'anonymous') {
        return await dispatchAnonymousRouteEntry({
          path,
          anonymousRoute: routeSelection.anonymousRoute,
          request,
          env,
          slugHint: envSlug,
          baseHeaders: routeBaseHeaders,
          deps: {
            resolveRequestSlugWithoutToken: deps?.resolveRequestSlugWithoutToken,
            json: deps?.json,
            MISSING_SLUG_ERROR: constants?.missingSlugError,
            readCurrentSessionConfig: deps?.readCurrentSessionConfig,
            SESSION_CONFIG_NOT_FOUND_ERROR: constants?.sessionConfigNotFoundError,
            getCorsContext: deps?.getCorsContext,
            resolveAnonymousRateIdentity: deps?.resolveAnonymousRateIdentity,
            checkRateLimit: deps?.checkRateLimit,
            dispatchAnonymousRoute: (value) => dispatchAnonymousRoute({
              ...value,
              deps: {
                storageRoute: deps?.storageRoute,
                readTranscribeRequestPayload: deps?.readTranscribeRequestPayload,
                evaluateAnonymousRouteAccess: deps?.evaluateAnonymousRouteAccess,
                resolveOptionalRequester,
                getSessionSecrets: (sessionSlug) => deps?.getSessionSecrets?.(env, sessionSlug),
                transcribe: deps?.transcribe,
                readAiRequestPayload: deps?.readAiRequestPayload,
                validateAnonymousAiRequest: deps?.validateAnonymousAiRequest,
                proxyAnthropic: deps?.proxyAnthropic,
                proxyOpenAI: deps?.proxyOpenAI,
                proxyOpenRouter: deps?.proxyOpenRouter,
                proxyCustomRPC: deps?.proxyCustomRPC,
                json: deps?.json,
                now: deps?.now,
                ANONYMOUS_ROUTE_DENIED_ERROR: constants?.anonymousRouteDeniedError,
              },
            }),
          },
        });
      }

      return await dispatchAuthenticatedRouteEntry({
        path,
        method,
        request,
        env,
        baseHeaders: routeBaseHeaders,
        deps: {
          json: deps?.json,
          requireAuth: deps?.requireAuth,
          resolveAuthenticatedRouteContext: (value) => resolveAuthenticatedRouteContext({
            ...value,
            deps: {
              readCurrentSessionConfig: deps?.readCurrentSessionConfig,
              getCorsContext: deps?.getCorsContext,
              json: deps?.json,
              toStr: deps?.toStr,
              SESSION_CONFIG_NOT_FOUND_ERROR: constants?.sessionConfigNotFoundError,
            },
          }),
          dispatchAuthenticatedRoute: (value) => dispatchAuthenticatedRoute({
            ...value,
            deps: {
              dispatchAuthenticatedSecretPathRoute: (routeValue) => (
                deps?.dispatchAuthenticatedSecretPathRoute?.({
                  ...routeValue,
                  env,
                  deps: {
                    evaluateAuthenticatedRoutePreflight: deps?.evaluateAuthenticatedRoutePreflight,
                    computeScopesForLogin: deps?.computeScopesForLogin,
                    resolveAuthenticatedRouteSecrets: deps?.resolveAuthenticatedRouteSecrets,
                    checkRateLimit: deps?.checkRateLimit,
                    getSessionSecrets: deps?.getSessionSecrets,
                    json: deps?.json,
                    isAddress: deps?.isAddress,
                    getAddress: deps?.getAddress,
                    fetch: deps?.fetch,
                    transcribe: deps?.transcribe,
                    arweaveUpload: deps?.arweaveUpload,
                    storageRoute: deps?.storageRoute,
                    authorizeCloudflareStorageResourceRead: deps?.authorizeCloudflareStorageResourceRead,
                    readPublishedResultsAnalysisArtifact: deps?.readPublishedResultsAnalysisArtifact,
                    readCoordinatedResultsAnalysisStatus: deps?.readCoordinatedResultsAnalysisStatus,
                    evaluateResultsAnalysisViewerEligibility: deps?.evaluateResultsAnalysisViewerEligibility,
                    readResourceGateOnChain: deps?.readResourceGateOnChain,
                    resolveRegistryRpcUrls: deps?.resolveRegistryRpcUrls,
                    toRegistrySessionSlug: deps?.toRegistrySessionSlug,
                    resolveRpcUrlListForGate: deps?.resolveRpcUrlListForGate,
                    checkSbtGate: deps?.checkSbtGate,
                    now: deps?.now,
                  },
                })
              ),
              readAuthenticatedActionPayload: deps?.readAuthenticatedActionPayload,
              dispatchAuthenticatedNonSecretActionRoute: (routeValue) => (
                deps?.dispatchAuthenticatedNonSecretActionRoute?.({
                  ...routeValue,
                  env,
                  deps: {
                    evaluateAuthenticatedRoutePreflight: deps?.evaluateAuthenticatedRoutePreflight,
                    computeScopesForLogin: deps?.computeScopesForLogin,
                    fetchImage: deps?.fetchImage,
                    fetchUrl: deps?.fetchUrl,
                    checkRateLimit: deps?.checkRateLimit,
                    json: deps?.json,
                    now: deps?.now,
                  },
                })
              ),
              dispatchAuthenticatedSecretActionRoute: (routeValue) => (
                deps?.dispatchAuthenticatedSecretActionRoute?.({
                  ...routeValue,
                  env,
                  deps: {
                    evaluateAuthenticatedRoutePreflight: deps?.evaluateAuthenticatedRoutePreflight,
                    computeScopesForLogin: deps?.computeScopesForLogin,
                    resolveAuthenticatedRouteSecrets: deps?.resolveAuthenticatedRouteSecrets,
                    normalizeAiRequestPayload: deps?.normalizeAiRequestPayload,
                    proxyAnthropic: deps?.proxyAnthropic,
                    proxyOpenAI: deps?.proxyOpenAI,
                    proxyOpenRouter: deps?.proxyOpenRouter,
                    proxyCustomRPC: deps?.proxyCustomRPC,
                    faucet: deps?.faucet,
                    checkRateLimit: deps?.checkRateLimit,
                    getSessionSecrets: deps?.getSessionSecrets,
                    // An analysis card's picture asks OpenAI directly with the session's key.
                    fetch: deps?.fetch,
                    // The Session Agent checks who may ask and reads files and results
                    // under the session's gates, as the storage routes do.
                    readResourceGateOnChain: deps?.readResourceGateOnChain,
                    resolveRegistryRpcUrls: deps?.resolveRegistryRpcUrls,
                    toRegistrySessionSlug: deps?.toRegistrySessionSlug,
                    resolveRpcUrlListForGate: deps?.resolveRpcUrlListForGate,
                    checkSbtGate: deps?.checkSbtGate,
                    // A question reads the session's saved links that aren't sources yet, in the background.
                    readSessionLinks: deps?.readSessionLinks,
                    json: deps?.json,
                    toStr: deps?.toStr,
                    now: deps?.now,
                  },
                })
              ),
              json: deps?.json,
            },
          }),
        },
      });
    } catch (error) {
      if (error instanceof BodyByteLimitError) {
        const responseHeaders = new Headers(routeBaseHeaders);
        responseHeaders.set('Content-Type', 'application/json');
        return new ResponseCtor(JSON.stringify({ error: error.message }), {
          status: 413, headers: responseHeaders,
        });
      }
      log?.error?.('[worker] unhandled route error', {
        path,
        method,
        error: error?.message || String(error || 'Unknown error'),
      });
      const message = (
        typeof deps?.toStr === 'function'
          ? deps.toStr(error?.message || error)
          : String(error?.message || error || '')
      ).trim() || 'Worker request failed.';
      if (typeof deps?.json === 'function') {
        return deps.json({ error: message }, 500, routeBaseHeaders);
      }
      return new ResponseCtor(JSON.stringify({ error: message }), {
        status: 500,
        headers: routeBaseHeaders,
      });
    }
  };

  return {
    fetch: handleRequest,
    queue: (batch, env) => dispatchSessionAgentQueue({ batch, env, deps }),
  };
};
