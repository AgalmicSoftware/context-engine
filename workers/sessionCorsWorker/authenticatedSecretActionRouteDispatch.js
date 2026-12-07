import { AI_MODEL_NOT_ALLOWED } from './aiRequestPolicy.js';
import { answerAiCall } from './aiKeepAlive.js';
import { reserveCoordinatedHostedFaucet, finalizeCoordinatedHostedFaucet, withCoordinatedFaucetWalletTurn } from './sessionWriteCoordinator.js';
import { DEFAULT_AI_MODEL, DEFAULT_ANTHROPIC_MODEL } from '../../shared/aiDefaults.mjs';
import { isModelAllowed } from './aiRequestNormalization.js';
import { executeSessionLitChipotleAction } from './chipotleClient.js';
import { buildSessionEndedResponse } from '../shared/sessionLifecycle.mjs';
import { SESSION_AGENT_PATHS, dispatchSessionAgentRoute } from './sessionAgentRoute.js';
import { FEEDBACK_PATH, sendSessionFeedback } from './sessionFeedbackRoute.js';
import { SET_NAME_PATH, setOwnSessionName } from './sessionNames.js';
import { resolveAiDailyLimit } from './aiRateLimitPolicy.js';
import { ANALYSIS_CARD_PICTURE_PATH, dispatchAnalysisCardPictureRoute } from './analysisCardPictureRoute.js';
import { ANALYSIS_CARD_SAVED_PATHS, dispatchAnalysisCardSavedRoute } from './analysisCardSavedRoute.js';
import { grantManualInput } from './manualInput.js';
import { resolveSessionAdminAddresses } from './storageRouteExecution.js';
import { MANUAL_INPUT_GRANT_PATH } from '../../shared/manualInput.mjs';

const resolveDefaultModelForProvider = (provider) => {
  if (provider === 'anthropic') return DEFAULT_ANTHROPIC_MODEL;
  if (provider === 'openrouter') return 'openrouter/auto';
  if (provider === 'openai' || provider === 'custom') return DEFAULT_AI_MODEL;
  return '';
};

const resolveModelForProvider = ({ payload, provider } = {}) => {
  const rawModel = payload?.model;
  const model = typeof rawModel === 'string'
    ? rawModel.trim()
    : (rawModel == null ? '' : String(rawModel).trim());
  return model || resolveDefaultModelForProvider(provider);
};

export const dispatchAuthenticatedSecretActionRoute = async ({
  path,
  action,
  body,
  config,
  slug,
  address,
  env,
  limit,
  headers,
  scopes,
  deps,
} = {}) => {
  if (SESSION_AGENT_PATHS.includes(path)) {
    return {
      handled: true,
      response: await dispatchSessionAgentRoute({ path, body, config, slug, address, env, headers, scopes, deps }),
    };
  }
  if (path === FEEDBACK_PATH) {
    const result = await sendSessionFeedback({
      env, slug, config, body, address, identity: String(address || '').toLowerCase(), checkRateLimit: deps?.checkRateLimit,
    });
    return { handled: true, response: deps?.json?.(result.body, result.status, headers) };
  }
  if (path === SET_NAME_PATH) {
    const result = await setOwnSessionName({ env, slug, config, body, address, checkRateLimit: deps?.checkRateLimit, now: deps?.now });
    return { handled: true, response: deps?.json?.(result.body, result.status, headers) };
  }
  if (path === MANUAL_INPUT_GRANT_PATH) {
    // The admins the session lists now, as an upload's check reads them; a sign-in from before a change doesn't count.
    const isAdmin = resolveSessionAdminAddresses(config).has(String(address || '').toLowerCase());
    const result = await grantManualInput({ env, config, slug, address, isAdmin, body, deps });
    // A grant is for the admin who asked: no cache keeps the answer.
    const privateHeaders = new Headers(headers);
    privateHeaders.set('Cache-Control', 'no-store');
    return { handled: true, response: deps?.json?.(result.body, result.status, privateHeaders) };
  }
  if (path === ANALYSIS_CARD_PICTURE_PATH) {
    return {
      handled: true,
      response: await dispatchAnalysisCardPictureRoute({ body, config, slug, address, env, headers, scopes, deps }),
    };
  }
  if (ANALYSIS_CARD_SAVED_PATHS.includes(path)) {
    return {
      handled: true,
      response: await dispatchAnalysisCardSavedRoute({ path, body, config, slug, address, env, headers, scopes, deps }),
    };
  }
  const isFaucetAction = action === 'request_test_eth';
  const isAiAction = path === '/ai' || action === 'ai';
  const isLitChipotleAction = path === '/lit/chipotle-action' || action === 'lit_chipotle_execute';
  if (!isFaucetAction && !isAiAction && !isLitChipotleAction) {
    return { handled: false };
  }
  if (isAiAction) {
    const endedResponse = buildSessionEndedResponse({
      config,
      headers,
      json: deps?.json,
      now: deps?.now,
    });
    if (endedResponse) {
      return {
        handled: true,
        response: endedResponse,
      };
    }
  }

  if (isFaucetAction) {
    const toStr = typeof deps?.toStr === 'function'
      ? deps.toStr
      : (value) => (typeof value === 'string' ? value : value == null ? '' : String(value));
    const hasProofBackedFaucetRequest = !!toStr(body?.sbtAddress).trim();
    const requestedRecipient = toStr(body?.to || body?.recipient || body?.address).trim().toLowerCase();
    const normalizedAddress = toStr(address).trim().toLowerCase();
    const isSelfFundingRequest = !!requestedRecipient && requestedRecipient === normalizedAddress;
    const hosted = config?.sessionModeProfile?.authority?.mode === 'worker_canonical';
    if (hosted && !isSelfFundingRequest) {
      return { handled: true, response: deps?.json?.({ error: 'Test ETH can only be sent to your own address.' }, 403, headers) };
    }
    const preflight = await deps?.evaluateAuthenticatedRoutePreflight?.({
      scopes,
      scope: 'faucet',
      route: 'faucet',
      config,
      allowWithoutScope: !hosted && (hasProofBackedFaucetRequest || isSelfFundingRequest),
      env,
      slug,
      address,
      limit,
      headers,
      deps: {
        checkRateLimit: hosted ? async () => true : deps?.checkRateLimit,
        computeScopesForLogin: deps?.computeScopesForLogin,
        json: deps?.json,
      },
    });
    if (!preflight?.ok) {
      return {
        handled: true,
        response: preflight?.response,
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
    if (!secretContext?.ok) {
      return {
        handled: true,
        response: secretContext?.response,
      };
    }

    const reserve = deps?.reserveCoordinatedHostedFaucet || reserveCoordinatedHostedFaucet;
    const finalize = deps?.finalizeCoordinatedHostedFaucet || finalizeCoordinatedHostedFaucet;
    const reservation = hosted ? await reserve({ env, slug, address }) : null;
    if (hosted && reservation?.ok !== true) {
      return { handled: true, response: deps?.json?.({ error: 'Faucet coordination is unavailable; try later.' }, 503, headers) };
    }
    if (hosted && !reservation.allowed) {
      return { handled: true, response: deps?.json?.({ error: "Today's test-ETH limit for this address is used up." }, 429, headers) };
    }
    let submissionAttempted = false;
    let response;
    const send = () => deps?.faucet?.({
      payload: body,
      secrets: secretContext.secrets,
      config,
      baseHeaders: headers,
      slug,
      requesterAddress: address,
      tokenHasFaucetScope: preflight.tokenHasScope,
      ...(hosted ? {
        onSubmissionAttempt: () => { submissionAttempted = true; },
      } : {}),
    });
    // Every payout takes turns with its faucet wallet, so two requests never
    // sign the same nonce.
    const takeWalletTurn = deps?.withCoordinatedFaucetWalletTurn || withCoordinatedFaucetWalletTurn;
    try {
      response = await takeWalletTurn({ env, secrets: secretContext.secrets }, send);
    } catch (error) {
      // A failure before submission, such as a malformed key, must not hold a slot.
      if (hosted && !submissionAttempted) {
        await finalize({ env, slug, address, requestId: reservation.requestId, sent: false });
      }
      throw error;
    }
    if (!response) response = deps?.json?.({ error: 'The faucet is busy; try again shortly.' }, 503, headers);
    if (hosted) {
      // HTTP errors do not prove a transfer was rejected. Only release a failed
      // request when no submission was attempted; ambiguous sends expire normally.
      if (!submissionAttempted || response?.status === 200) {
        await finalize({ env, slug, address, requestId: reservation.requestId, sent: response?.status === 200 });
      }
    }
    return { handled: true, response };
  }

  if (isAiAction) {
    const preflight = await deps?.evaluateAuthenticatedRoutePreflight?.({
      scopes,
      scope: 'ai',
      route: 'ai',
      config,
      env,
      slug,
      address,
      limit: resolveAiDailyLimit(config),
      headers,
      deps: {
        checkRateLimit: deps?.checkRateLimit,
        computeScopesForLogin: deps?.computeScopesForLogin,
        json: deps?.json,
      },
      countLater: true,
    });
    if (!preflight?.ok) {
      return {
        handled: true,
        response: preflight?.response,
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
    if (!secretContext?.ok) {
      return {
        handled: true,
        response: secretContext?.response,
      };
    }

    const aiRequest = deps?.normalizeAiRequestPayload?.({ payload: body, config }) || {};
    body = aiRequest.payload || body;
    const provider = aiRequest.provider;
    const model = resolveModelForProvider({ payload: aiRequest.payload || body, provider });
    if (!isModelAllowed(model, provider)) {
      return {
        handled: true,
        response: deps?.json?.(aiRequest.requestApiKey ? { error: 'Model not allowed for provider' } : AI_MODEL_NOT_ALLOWED, aiRequest.requestApiKey ? 400 : 403, headers),
      };
    }
    // Counted only now, so a call refused above costs nothing from the day's AI calls.
    const refused = await preflight.count?.();
    if (refused) return { handled: true, response: refused };
    if (provider === 'anthropic') {
      return {
        handled: true,
        response: await answerAiCall(body, () => deps?.proxyAnthropic?.({
          payload: body,
          config,
          secrets: secretContext.secrets,
          baseHeaders: headers,
        }), headers),
      };
    }
    if (provider === 'openai') {
      return {
        handled: true,
        response: await answerAiCall(body, () => deps?.proxyOpenAI?.({
          payload: body,
          config,
          secrets: secretContext.secrets,
          baseHeaders: headers,
        }), headers),
      };
    }
    if (provider === 'openrouter') {
      return {
        handled: true,
        response: await answerAiCall(body, () => deps?.proxyOpenRouter?.({
          payload: body,
          config,
          secrets: secretContext.secrets,
          baseHeaders: headers,
        }), headers),
      };
    }
    if (provider === 'custom') {
      return {
        handled: true,
        response: await answerAiCall(body, () => deps?.proxyCustomRPC?.({
          payload: body,
          config,
          secrets: secretContext.secrets,
          baseHeaders: headers,
          auth: {
            address,
            scopes,
          },
        }), headers),
      };
    }

    return {
      handled: true,
      response: deps?.json?.({ error: `Unsupported provider: ${provider}` }, 400, headers),
    };
  }

  const preflight = await deps?.evaluateAuthenticatedRoutePreflight?.({
    scopes,
    scope: 'lit',
    route: 'lit',
    config,
    env,
    slug,
    address,
    limit,
    headers,
    deps: {
      checkRateLimit: deps?.checkRateLimit,
      computeScopesForLogin: deps?.computeScopesForLogin,
      json: deps?.json,
    },
  });
  if (!preflight?.ok) {
    return {
      handled: true,
      response: preflight?.response,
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
  if (!secretContext?.ok) {
    return {
      handled: true,
      response: secretContext?.response,
    };
  }

  try {
    const result = await (
      deps?.executeSessionLitChipotleAction || executeSessionLitChipotleAction
    )({
      env,
      config,
      secrets: secretContext.secrets,
      request: body,
      requesterAddress: address,
      sessionSlug: slug,
      fetchImpl: deps?.fetchImpl,
    });
    return {
      handled: true,
      response: deps?.json?.(result, 200, headers),
    };
  } catch (error) {
    const message = error?.message || 'Failed to execute Lit Chipotle action.';
    const normalized = String(message).toLowerCase();
    const status = (
      normalized.includes('required') ||
      normalized.includes('missing') ||
      normalized.includes('invalid') ||
      normalized.includes('must be') ||
      normalized.includes('not configured') ||
      normalized.includes('does not match')
    ) ? 400 : 502;
    return {
      handled: true,
      response: deps?.json?.({ error: message }, status, headers),
    };
  }
};
