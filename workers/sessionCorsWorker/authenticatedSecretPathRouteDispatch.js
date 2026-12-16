import { readArweaveUploadRequestPayload } from './arweaveUploadRequestNormalization.js';
import { resolveMaxUploadBytes } from './uploadSizeLimits.js';
import { workerGroupsRoute as workerGroupsRouteBoundary } from './workerGroups.js';
import { loadPublicInterviewQuestions as loadPublicInterviewQuestionsBoundary } from './interviewQuestionCatalog.js';
import { buildSessionEndedResponse } from '../shared/sessionLifecycle.mjs';
import { DRAFT_TEXT_PATHS } from './draftTextRoute.js';
import { SESSION_ANSWERS_PATH } from './sessionAnswersRoute.js';
import { isInterviewModeEnabled, readRealtimeCallRequestPayload, proxyOpenAiRealtimeCall } from './realtimeCallExecution.js';
import { resolveAiDailyLimit } from './aiRateLimitPolicy.js';

export const dispatchAuthenticatedSecretPathRoute = async ({
  path,
  method,
  request,
  config,
  slug,
  address,
  expectedAuthority,
  env,
  limit,
  headers,
  scopes,
  deps,
} = {}) => {
  const isInterview = path === '/realtime/call' && method === 'POST';
  const isTranscribeRoute = path === '/transcribe' && method === 'POST';
  const isArweaveUploadRoute = path === '/arweave/upload' && method === 'POST';
  const isAgentQuestionsRoute = path === '/api/agent/questions' && method === 'GET';
  const isStorageRoute = (
    (['/storage/response-field-key/wrap', '/storage/response-field-key/unwrap'].includes(path) && method === 'POST') ||
    (DRAFT_TEXT_PATHS.includes(path) && method === 'POST') ||
    (path === '/storage/upload' && method === 'POST') ||
    (path === '/storage/context' && method === 'POST') ||
    (path === '/storage/read' && (method === 'GET' || method === 'POST')) ||
    (path === '/storage/list' && (method === 'GET' || method === 'POST')) ||
    (path === '/storage/read-batch' && method === 'POST') ||
    (path === SESSION_ANSWERS_PATH && method === 'POST') ||
    (path === '/storage/export-envelopes' && (method === 'GET' || method === 'POST'))
  );
  const isWorkerGroupsRoute = (
    (path === '/groups/my-memberships' && (method === 'GET' || method === 'POST')) ||
    (path === '/groups/members' && (method === 'GET' || method === 'POST')) ||
    (path === '/groups/list' && (method === 'GET' || method === 'POST')) ||
    (path === '/groups/create' && method === 'POST') ||
    (path === '/groups/join' && method === 'POST') ||
    (path === '/groups/leave' && method === 'POST')
  );
  if (!isInterview && !isTranscribeRoute && !isArweaveUploadRoute && !isStorageRoute && !isWorkerGroupsRoute && !isAgentQuestionsRoute) {
    return { handled: false };
  }
  if (isAgentQuestionsRoute && config?.sessionModeProfile?.surfaces?.agentHttp !== true) {
    return {
      handled: true,
      response: deps?.json?.({ error: 'Agent HTTP is disabled for this session.' }, 404, headers),
    };
  }
  const isParticipantWrite = (
    (path === '/storage/response-field-key/wrap' && method === 'POST') ||
    (path === '/storage/draft-text/put' && method === 'POST') ||
    isInterview || isTranscribeRoute ||
    isArweaveUploadRoute ||
    (path === '/storage/upload' && method === 'POST') ||
    (path === '/groups/create' && method === 'POST') ||
    (path === '/groups/join' && method === 'POST') ||
    (path === '/groups/leave' && method === 'POST')
  );
  const endedResponse = isParticipantWrite
    ? buildSessionEndedResponse({ config, headers, json: deps?.json, now: deps?.now })
    : null;
  if (endedResponse) {
    return {
      handled: true,
      response: endedResponse,
    };
  }

  const route = isTranscribeRoute
    ? 'transcribe'
    : ((isStorageRoute || isAgentQuestionsRoute) ? 'storage' : (isWorkerGroupsRoute ? 'groups' : 'arweave'));
  const scope = route === 'storage' && scopes?.storage !== true ? 'arweave' : route;
  // Withdrawing your own AI draft text needs only a sign-in, so someone who lost the session's gate can still do it.
  const allowWithoutScope = path === '/storage/draft-text/delete';
  const preflightFor = (preflightScope, preflightRoute, preflightLimit = limit, countLater = false) => deps?.evaluateAuthenticatedRoutePreflight?.({
    scopes,
    scope: preflightScope,
    route: preflightRoute,
    allowWithoutScope,
    config,
    env,
    slug,
    address,
    limit: preflightLimit,
    headers,
    deps: {
      checkRateLimit: deps?.checkRateLimit,
      computeScopesForLogin: deps?.computeScopesForLogin,
      json: deps?.json,
    },
    countLater,
  });
  // A voice interview spends one signed-in AI request. Check the switch and
  // the offer before counting it, and never use a caller-supplied key.
  if (isInterview) {
    if (!isInterviewModeEnabled(config)) {
      return { handled: true, response: deps.json({ error: 'Interview mode is disabled for this session.' }, 403, headers) };
    }
    const access = await preflightFor('ai', 'ai', resolveAiDailyLimit(config), true);
    if (!access?.ok) return { handled: true, response: access?.response };
    const offer = await readRealtimeCallRequestPayload({ request });
    if (!offer.ok) return { handled: true, response: deps.json({ error: offer.error }, offer.status, headers) };
    const refused = await access.count();
    if (refused) return { handled: true, response: refused };
    const secrets = await deps.getSessionSecrets(env, slug);
    return {
      handled: true,
      response: await proxyOpenAiRealtimeCall({
        payload: offer.payload, secrets, config, baseHeaders: headers, deps: { json: deps.json, fetch: deps.fetch },
      }),
    };
  }
  const preflight = await preflightFor(scope, route);
  if (!preflight?.ok) {
    return {
      handled: true,
      response: preflight?.response,
    };
  }

  if (isAgentQuestionsRoute) {
    const loadPublicInterviewQuestions = deps?.loadPublicInterviewQuestions || loadPublicInterviewQuestionsBoundary;
    const { questions, incomplete } = await loadPublicInterviewQuestions({
      env,
      config,
      slug,
      storageRoute: deps?.storageRoute,
      fetch: deps?.fetch,
    });
    if (!questions.length && incomplete) {
      return { handled: true, response: deps?.json?.({ error: 'Interview question discovery is incomplete. Retry shortly.' }, 503, headers) };
    }
    const url = new URL(request.url);
    const requestedLimit = Number(url.searchParams.get('limit') || url.searchParams.get('count') || 0);
    const limitCount = Number.isFinite(requestedLimit) && requestedLimit > 0
      ? Math.min(100, Math.floor(requestedLimit))
      : questions.length;
    const responseHeaders = new Headers(headers || {});
    responseHeaders.set('cache-control', 'no-store');
    return {
      handled: true,
      response: deps?.json?.({
        ok: true,
        sessionSlug: slug,
        questions: questions.slice(0, limitCount).map((question) => ({
          questionId: question.id,
          prompt: question.prompt,
          questionType: question.type,
          options: question.options,
        })),
      }, 200, responseHeaders),
    };
  }


  if (isStorageRoute) {
    return {
      handled: true,
      response: await deps?.storageRoute?.({
        path,
        method,
        request,
        env,
        config,
        slug,
        uploaderAddress: address,
        expectedAuthority,
        authScopes: scopes,
        baseHeaders: headers,
        // A participant's context link has the Worker fetch a page, as /fetch does.
        checkFetchAccess: () => preflightFor('fetch', 'fetch'),
        // Whoever adds a PDF or image may have the session's AI read it, which counts as /ai does:
        // checked here, and counted by the route's `count()` once the reading has begun.
        checkAiAccess: () => preflightFor('ai', 'ai', resolveAiDailyLimit(config), true),
      }),
    };
  }

  if (isWorkerGroupsRoute) {
    const workerGroupsRoute = deps?.workerGroupsRoute || workerGroupsRouteBoundary;
    return {
      handled: true,
      response: await workerGroupsRoute({
        path,
        method,
        request,
        env,
        config,
        slug,
        requesterAddress: address,
        expectedAuthority,
        baseHeaders: headers,
        deps: {
          json: deps?.json,
          isAddress: deps?.isAddress,
          getAddress: deps?.getAddress,
          now: deps?.now,
          randomUUID: deps?.randomUUID,
          getRandomValues: deps?.getRandomValues,
        },
      }),
    };
  }

  const secretContext = await deps?.resolveAuthenticatedRouteSecrets?.({
    env,
    slug,
    headers,
    deps: {
      getSessionSecrets: deps?.getSessionSecrets,
      json: deps?.json,
    },
  });
  let secrets = secretContext?.secrets;
  if (!secretContext?.ok) {
    let canUseProvidedJwk = false;
    if (isArweaveUploadRoute && secretContext?.reason === 'missing_secrets') {
      const maxUploadBytes = resolveMaxUploadBytes({ env, deps });
      const uploadPayload = await (
        deps?.readArweaveUploadRequestPayload || readArweaveUploadRequestPayload
      )(request, { maxUploadBytes });
      if (uploadPayload?.status === 413) {
        return {
          handled: true,
          response: deps?.json?.({ error: uploadPayload.error }, 413, headers),
        };
      }
      canUseProvidedJwk = !!uploadPayload?.ok && !!uploadPayload?.payload?.providedJwk;
    }
    if (canUseProvidedJwk) {
      // Authenticated uploads with a caller-provided Arweave key can proceed
      // without worker-managed secrets; arweaveUpload will prefer providedJwk.
      secrets = {};
    } else {
      return {
        handled: true,
        response: secretContext?.response,
      };
    }
  }

  if (!secrets) {
    return {
      handled: true,
      response: secretContext?.response,
    };
  }

  if (isTranscribeRoute) {
    return {
      handled: true,
      response: await deps?.transcribe?.({
        config,
        request,
        secrets,
        baseHeaders: headers,
      }),
    };
  }

  return {
    handled: true,
    response: await deps?.arweaveUpload?.({
      request,
      env,
      secrets,
      baseHeaders: headers,
      config,
      slug,
      uploaderAddress: address,
    }),
  };
};
