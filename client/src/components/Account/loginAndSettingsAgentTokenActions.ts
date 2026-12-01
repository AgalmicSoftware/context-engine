import { AGENT_TOKEN_LOGIN_OFFERED } from './agentTokenLoginOffered';
import { getClientAuthGeneration } from '../../utilities/session/clientAuthGeneration';
import type { FormEvent } from 'react';
import type { AgentClientLoginEnvelope } from '../../utilities/session/agentClientLogin';
import {
  cacheAgentClientLoginEnvelope,
  resolveAgentClientLoginIdentityTarget,
  resolveSessionAgentWorkerUrl,
} from '../OnePageSession/onePageSessionAgentController';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection';
import { tr } from '../../utilities/i18n/translate';

type UnknownRecord = Record<string, unknown>;
export type LoginDisplaySessionConfig = UnknownRecord & {
  chainId?: unknown;
  name?: unknown;
  networkChainId?: unknown;
  sessionName?: unknown;
  slug?: unknown;
  sponsoredKeys?: UnknownRecord;
  title?: unknown;
};

export type LoginAgentSessionContext = {
  agentWorkerUrl: string;
  sessionId: string;
  sessionConfig: LoginDisplaySessionConfig;
  sessionSlug: string;
  workerCanonical: boolean;
  workerUrl: string;
};

type AgentClientTokenValidation = { ok: boolean; reason?: string };
type AgentTokenStatePatch =
  | { agentTokenError: string; agentTokenInput: string; agentTokenStatus: string }
  | { agentTokenError: string; agentTokenInput: string; agentTokenLoginOpen: boolean; agentTokenStatus: string };

export type LoginAgentActionsDeps = {
  changeAccount: (payload: unknown) => void;
  exchangeAgentClientLogin: (args: {
    agentWorkerUrl: string;
    sessionId?: unknown;
    sessionSlug: string;
    tokenOrLink: string;
    workerUrl?: unknown;
  }) => Promise<AgentClientLoginEnvelope>;
  extractAgentClientToken: (tokenOrLink: string) => AgentClientTokenValidation;
  getActiveSessionSlug: () => string;
  getAgentTokenInput: () => string;
  getDemoSessionConfigBySlug: (slug: string, options: { allowDemoFallback: boolean }) => unknown;
  getPropSessionConfig: () => unknown;
  getSessionConfigBySlugOrDefault: (slug: string) => unknown;
  getTargetNetwork: () => unknown;
  isHostedAgentSessionConfig: (sessionConfig: unknown) => boolean;
  normalizeSettingsSessionSlug: (slug: unknown) => string;
  setState: (patch: AgentTokenStatePatch | ((prev: { agentTokenLoginOpen: boolean }) => AgentTokenStatePatch)) => void;
  setStateIfMounted: (patch: { agentTokenError?: string; agentTokenInput?: string; agentTokenStatus?: string }) => void;
  updateLoginInfo: (payload: { loginComplete: boolean; loginInProgress: boolean; provider: string | null }) => void;
  windowTarget?: (Window & typeof globalThis) | null;
};

export type LoginAgentActions = {
  completeAgentClientLogin: (envelope: AgentClientLoginEnvelope) => void;
  formatAgentTokenError: (error: unknown) => string;
  getAgentTokenLoginSessionContext: () => LoginAgentSessionContext;
  getDisplaySessionConfig: (slugIn?: unknown, cfgIn?: unknown) => LoginDisplaySessionConfig;
  handleAgentTokenLoginSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  resolveAgentWorkerUrl: (sessionConfig?: unknown) => string;
  shouldShowAgentTokenLogin: () => boolean;
  toggleAgentTokenLogin: () => void;
};

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const toRecord = (value: unknown): UnknownRecord => (isRecord(value) ? value : {});

export const resolveValidatedWorkerCanonicalLoginConfig = ({
  sessionConfig,
  expectedSlug = '',
  normalizeSessionSlug,
}: {
  sessionConfig: unknown;
  expectedSlug?: unknown;
  normalizeSessionSlug: (slug: unknown) => string;
}): LoginDisplaySessionConfig | null => {
  if (!isRecord(sessionConfig)) return null;
  const configSlug = normalizeSessionSlug(sessionConfig.slug);
  const normalizedExpectedSlug = normalizeSessionSlug(expectedSlug);
  if (!configSlug || (normalizedExpectedSlug && configSlug !== normalizedExpectedSlug)) return null;
  const projection = resolveSessionCapabilityProjection(sessionConfig);
  return projection.profileValid && projection.isWorkerCanonical ? sessionConfig : null;
};

const mergeDisplaySessionConfig = (overlay: UnknownRecord, canonical: UnknownRecord): LoginDisplaySessionConfig => ({
  ...overlay,
  ...canonical,
  sponsoredKeys: {
    ...(isRecord(overlay.sponsoredKeys) ? overlay.sponsoredKeys : {}),
    ...(isRecord(canonical.sponsoredKeys) ? canonical.sponsoredKeys : {}),
  },
  contracts: {
    ...(isRecord(overlay.contracts) ? overlay.contracts : {}),
    ...(isRecord(canonical.contracts) ? canonical.contracts : {}),
  },
});

const toStr = (value: unknown): string => String(value ?? '').trim();

export const formatAgentTokenError = (error: unknown): string => {
  const reason = toStr(isRecord(error) && 'message' in error ? error.message : error);
  if (reason.includes('expired'))
    return tr('This token is expired. Request a fresh agent token from your session administrator and paste it again.');
  if (reason.includes('session_mismatch')) return tr('This token is for a different session.');
  if (reason.includes('session_identity'))
    return tr(
      'This session’s exact Worker identity is unavailable. Reload its canonical session configuration and try again.',
    );
  if (reason.includes('scope_denied')) return tr('This token does not have permission to unlock the client view.');
  if (reason.includes('origin_denied') || reason.includes('origin_not_allowed'))
    return tr('This browser origin is not allowed for this session.');
  if (reason.includes('not_enabled') || reason.includes('disabled'))
    return tr('Client token login is not enabled for this session.');
  if (reason.includes('empty')) return tr('Paste a Context Engine agent token first.');
  if (reason.includes('multiline')) return tr('Paste one raw token on a single line.');
  if (reason.includes('unsupported_format')) return tr('Paste the raw ceagt_ token, not a link.');
  return tr('Agent token login failed. Request a fresh token from your session administrator and try again.');
};

export const createLoginAgentActions = (deps: LoginAgentActionsDeps): LoginAgentActions => {
  const getDisplaySessionConfig = (slugIn: unknown = '', cfgIn: unknown = null): LoginDisplaySessionConfig => {
    const cfgRecord = isRecord(cfgIn) ? cfgIn : {};
    const slug = deps.normalizeSettingsSessionSlug(slugIn || cfgRecord.slug || '');
    const propSessionConfig = deps.getPropSessionConfig();
    const propConfigRecord = isRecord(propSessionConfig) ? propSessionConfig : null;
    const propConfigSlug = deps.normalizeSettingsSessionSlug(propConfigRecord?.slug || slug);
    const verifiedWorkerConfig = resolveValidatedWorkerCanonicalLoginConfig({
      sessionConfig: propSessionConfig,
      expectedSlug: slug,
      normalizeSessionSlug: deps.normalizeSettingsSessionSlug,
    });
    if (!cfgIn && verifiedWorkerConfig) return verifiedWorkerConfig;
    if (!cfgIn && propConfigRecord && propConfigSlug === slug) {
      const canonicalConfig = deps.getSessionConfigBySlugOrDefault(slug);
      // Regression guard: route/demo overlays may add display fields, but registry
      // worker URLs and sponsorship flags remain operational authority.
      return isRecord(canonicalConfig)
        ? mergeDisplaySessionConfig(propConfigRecord, canonicalConfig)
        : propConfigRecord;
    }
    return toRecord(
      cfgIn ||
        deps.getSessionConfigBySlugOrDefault(slug) ||
        deps.getDemoSessionConfigBySlug(slug, { allowDemoFallback: true }) ||
        {},
    );
  };

  const resolveAgentWorkerUrl = (sessionConfig: unknown = null): string => resolveSessionAgentWorkerUrl(sessionConfig);

  const getAgentTokenLoginSessionContext = (): LoginAgentSessionContext => {
    const sessionSlug = deps.getActiveSessionSlug();
    const sessionConfig = getDisplaySessionConfig(sessionSlug);
    const projection = resolveSessionCapabilityProjection(sessionConfig);
    const identity = resolveAgentClientLoginIdentityTarget({ sessionConfig, sessionSlug });
    return {
      sessionSlug,
      sessionConfig,
      agentWorkerUrl: resolveAgentWorkerUrl(sessionConfig),
      sessionId: toStr(identity.sessionId),
      workerCanonical: projection.isWorkerCanonical,
      workerUrl: toStr(identity.workerUrl),
    };
  };

  const shouldShowAgentTokenLogin = (): boolean => {
    if (!AGENT_TOKEN_LOGIN_OFFERED) return false;
    const { sessionSlug, sessionConfig } = getAgentTokenLoginSessionContext();
    if (!sessionSlug) return false;
    return deps.isHostedAgentSessionConfig(sessionConfig);
  };

  const toggleAgentTokenLogin = (): void => {
    deps.setState((prev) => ({
      agentTokenLoginOpen: !prev.agentTokenLoginOpen,
      agentTokenError: '',
      agentTokenStatus: '',
      agentTokenInput: '',
    }));
  };

  const completeAgentClientLogin = (envelope: AgentClientLoginEnvelope): void => {
    const targetNetwork = deps.getTargetNetwork();
    try {
      cacheAgentClientLoginEnvelope(envelope);
      const windowTarget = deps.windowTarget ?? (typeof window !== 'undefined' ? window : null);
      if (windowTarget && typeof windowTarget.dispatchEvent === 'function') {
        windowTarget.dispatchEvent(
          new CustomEvent('ce-agent-client-login', {
            detail: { sessionSlug: envelope.sessionSlug, envelope },
          }),
        );
      }
    } catch (_) {}
    deps.changeAccount({
      account: envelope.address,
      provider: 'agent_token',
      network: targetNetwork,
      userImageURL: undefined,
      agentClientSession: {
        sessionSlug: envelope.sessionSlug,
        expiresAt: envelope.expiresAt,
        capabilities: envelope.capabilities,
      },
    });
    deps.updateLoginInfo({
      loginInProgress: false,
      loginComplete: true,
      provider: 'agent_token',
    });
  };

  const handleAgentTokenLoginSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const generation = getClientAuthGeneration();
    if (!shouldShowAgentTokenLogin()) return;
    const { sessionSlug, agentWorkerUrl, sessionId, workerCanonical, workerUrl } = getAgentTokenLoginSessionContext();
    const tokenOrLink = deps.getAgentTokenInput();
    const validation = deps.extractAgentClientToken(tokenOrLink);
    deps.setState({
      agentTokenInput: '',
      agentTokenError: validation.ok ? '' : formatAgentTokenError(new Error(validation.reason || '')),
      agentTokenStatus: validation.ok ? 'loading' : 'error',
    });
    if (!validation.ok) return;
    if (workerCanonical && (!sessionId || !workerUrl)) {
      deps.setStateIfMounted({
        agentTokenInput: '',
        agentTokenStatus: 'error',
        agentTokenError: formatAgentTokenError(new Error('session_identity_missing')),
      });
      return;
    }

    deps.updateLoginInfo({
      loginInProgress: true,
      loginComplete: false,
      provider: 'agent_token',
    });

    try {
      const envelope = await deps.exchangeAgentClientLogin({
        agentWorkerUrl,
        sessionId,
        sessionSlug,
        tokenOrLink,
        workerUrl,
      });
      if (generation !== getClientAuthGeneration()) return;
      deps.setStateIfMounted({
        agentTokenInput: '',
        agentTokenStatus: 'success',
        agentTokenError: '',
      });
      completeAgentClientLogin(envelope);
    } catch (error) {
      if (generation !== getClientAuthGeneration()) return;
      deps.updateLoginInfo({
        loginInProgress: false,
        loginComplete: false,
        provider: null,
      });
      deps.setStateIfMounted({
        agentTokenInput: '',
        agentTokenStatus: 'error',
        agentTokenError: formatAgentTokenError(error),
      });
    }
  };

  return {
    completeAgentClientLogin,
    formatAgentTokenError,
    getAgentTokenLoginSessionContext,
    getDisplaySessionConfig,
    handleAgentTokenLoginSubmit,
    resolveAgentWorkerUrl,
    shouldShowAgentTokenLogin,
    toggleAgentTokenLogin,
  };
};
