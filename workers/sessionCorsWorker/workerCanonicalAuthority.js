import { isWorkerGroupMember as isWorkerGroupMemberBoundary } from './workerGroups.js';
import { resolveCanonicalWorkerSessionIdHex } from './sessionConfigMutation.js';
import { resolveRoleAddressSet } from './sessionAdmins.js';
import { toStr } from './stringCoercion.js';

const trim = (value) => toStr(value).trim();
const lower = (value) => trim(value).toLowerCase();
const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

const ALLOWED_WORKER_SCOPE_KEYS = new Set([
  'ai',
  'transcribe',
  'storage',
  'groups',
  'arweave',
  'faucet',
  'faucet_self',
  'fetch',
  'lit',
]);

const normalizeScopeList = (value) => (
  Array.isArray(value)
    ? [...new Set(value.map(lower).filter((scope) => ALLOWED_WORKER_SCOPE_KEYS.has(scope)))]
    : []
);

const resolveAuthorityPolicy = (config) => {
  const policy = isObj(config?.workerAuthority) ? config.workerAuthority : null;
  if (!policy || Number(policy.version) !== 1) return null;
  return policy;
};

const resolveLoginConditions = (policy) => {
  const gate = isObj(policy?.loginGate) ? policy.loginGate : {};
  return {
    match: lower(gate.match) === 'all' ? 'all' : 'any',
    conditions: Array.isArray(gate.conditions) ? gate.conditions.filter(isObj) : [],
  };
};

const evaluateLoginCondition = async ({ condition, address, config, env, slug, agentKey, deps }) => {
  const kind = lower(condition?.kind);
  if (kind === 'worker_role') {
    const role = lower(condition?.role || 'admin') || 'admin';
    return resolveRoleAddressSet({ config, role, agentKey }).has(lower(address));
  }
  if (kind === 'worker_group') {
    const groupId = trim(condition?.groupId);
    if (!groupId) return false;
    const checkMembership = typeof deps?.isWorkerGroupMember === 'function'
      ? deps.isWorkerGroupMember
      : isWorkerGroupMemberBoundary;
    const result = await checkMembership({
      env,
      slug,
      sessionId: resolveCanonicalWorkerSessionIdHex(config),
      groupId,
      requesterAddress: address,
    });
    return result?.ok === true;
  }
  return false;
};

const passesLoginGate = async ({ address, config, env, slug, policy, agentKey, deps }) => {
  const gate = resolveLoginConditions(policy);
  if (!gate.conditions.length) return true;
  const results = [];
  for (const condition of gate.conditions) {
    // Deliberately sequential: membership reads can share an eventually-consistent
    // worker store, and preserving config order keeps diagnostics deterministic.
    results.push(await evaluateLoginCondition({ condition, address, config, env, slug, agentKey, deps }));
  }
  return gate.match === 'all' ? results.every(Boolean) : results.some(Boolean);
};

export const isWorkerCanonicalSessionConfig = (config) => (
  lower(config?.sessionModeProfile?.authority?.mode) === 'worker_canonical'
);

// `agentKey`: the scopes of a key made from a person's sign-in, which acts as that account, never as an admin.
export const resolveWorkerCanonicalLoginScopes = async ({
  address,
  config,
  env,
  slug,
  agentKey = false,
  deps,
} = {}) => {
  if (!isWorkerCanonicalSessionConfig(config)) {
    throw new Error('Access denied: worker-canonical authority profile missing.');
  }
  const policy = resolveAuthorityPolicy(config);
  if (!policy) {
    throw new Error('Access denied: worker-canonical authority policy missing.');
  }

  const normalizedAddress = lower(address);
  const isAdmin = resolveRoleAddressSet({ config, role: 'admin', agentKey }).has(normalizedAddress);
  if (!isAdmin && !await passesLoginGate({ address, config, env, slug, policy, agentKey, deps })) {
    throw new Error('Access denied: worker-canonical login gate failed.');
  }

  // Regression guard: an empty policy must never become grant-all. The client
  // writes the participant contract explicitly, while config.scopes may only narrow it.
  const configuredScopes = normalizeScopeList(policy.participantScopes);
  const scopes = configuredScopes.reduce((acc, scope) => {
    // Only Workers with bounded, self-only faucet dispatch recognize this grant.
    // Keep the route token shape stable for existing clients and MCP sessions.
    const routeScope = scope === 'faucet_self' ? 'faucet' : scope;
    acc[routeScope] = config?.scopes?.[routeScope] !== false && config?.scopes?.[scope] !== false;
    return acc;
  }, {});
  if (isAdmin) scopes.admin = true;
  return scopes;
};

export const evaluateWorkerCanonicalAnonymousAccess = ({ config, route } = {}) => {
  const scope = lower(route) === 'transcribe' ? 'transcribe' : 'ai';
  const policy = isWorkerCanonicalSessionConfig(config) ? resolveAuthorityPolicy(config) : null;
  const gate = resolveLoginConditions(policy);
  const allowed = !!policy && gate.conditions.length === 0 && normalizeScopeList(policy.anonymousScopes).includes(scope);
  return allowed
    ? { ok: true, reason: 'worker-canonical-open', scope }
    : { ok: false, reason: 'worker-canonical-anonymous-scope-denied', scope };
};
