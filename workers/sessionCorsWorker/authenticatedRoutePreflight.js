import { rateLimitRefusal } from './rateLimitRefusal.js';

export const evaluateAuthenticatedRoutePreflight = async ({
  scopes,
  scope,
  route,
  allowWithoutScope = false,
  config,
  env,
  slug,
  address,
  limit,
  headers,
  deps,
  // When set, nothing is counted here: the caller runs `count()` once the
  // request can no longer be refused for any other reason, and gets the
  // refusal to send, or null.
  countLater = false,
} = {}) => {
  let tokenHasScope = scopes?.[scope] === true;
  if (!tokenHasScope && !allowWithoutScope) {
    return {
      ok: false,
      tokenHasScope,
      response: deps?.json?.({ error: `Token missing ${scope} scope.` }, 403, headers),
    };
  }

  let currentScopes;
  try {
    currentScopes = await deps?.computeScopesForLogin?.({
      env,
      slug,
      address,
      config,
      requestedScopes: [scope],
    });
  } catch {
    currentScopes = null;
  }
  if (!currentScopes || typeof currentScopes !== 'object' || Array.isArray(currentScopes)) {
    return {
      ok: false,
      tokenHasScope: false,
      response: deps?.json?.({ error: 'Current authorization check failed.' }, 403, headers),
    };
  }
  tokenHasScope = tokenHasScope && currentScopes?.[scope] === true;
  if (!tokenHasScope && !allowWithoutScope) {
    return {
      ok: false,
      tokenHasScope,
      response: deps?.json?.({ error: `Token missing ${scope} scope.` }, 403, headers),
    };
  }

  const count = async ({ reserveLast = false } = {}) => {
    const rateAllowed = await deps?.checkRateLimit?.({
      env,
      slug,
      address,
      limit,
      route,
      ...(reserveLast ? { reserveLast: true } : {}),
    });
    return rateAllowed ? null : rateLimitRefusal(rateAllowed, deps?.json, headers);
  };
  if (countLater) return { ok: true, tokenHasScope, count };
  const refused = await count();
  if (refused) {
    return {
      ok: false,
      tokenHasScope,
      response: refused,
    };
  }

  return {
    ok: true,
    tokenHasScope,
  };
};
