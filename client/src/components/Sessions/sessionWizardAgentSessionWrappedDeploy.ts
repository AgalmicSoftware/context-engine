import { normalizeAgentSessionWrappedCapability } from '../../utilities/session/agentSessionWrapped.js';
import type { ChainIdLike } from '../shellTypes';
import { tr } from '../../utilities/i18n/translate';

type UnknownRecord = Record<string, unknown>;
const hasFields = (value: unknown): value is Readonly<UnknownRecord> => value !== null && value !== undefined;
const readOptionalField = (value: unknown, key: string): unknown => (hasFields(value) ? value[key] : undefined);

export const resolveSessionWizardAgentSessionWrappedDeployment = ({
  draft,
}: {
  draft: UnknownRecord;
  registryChainId?: ChainIdLike;
  networkChainId?: ChainIdLike;
  sessionId?: string | number | null;
  sessionIdHex?: string;
  slug: string;
}): { requested: boolean; payload: UnknownRecord } => {
  const requested = readOptionalField(readOptionalField(draft.sessionModeProfile, 'surfaces'), 'agentHttp') === true;
  if (!requested) return { requested: false, payload: {} };

  return {
    requested: true,
    payload: {},
  };
};

export const requireSessionWizardAgentSessionWrappedCapability = ({
  requested,
  value,
  workerUrl,
}: {
  requested: boolean;
  value: unknown;
  workerUrl?: unknown;
}) => {
  if (!requested) return null;
  const capability = normalizeAgentSessionWrappedCapability(value);
  if (!capability) {
    throw new Error(tr('Agent Session Wrapped deployment did not return a verified capability.'));
  }
  let workerOrigin = '';
  try {
    workerOrigin = new URL(String(workerUrl)).origin;
  } catch {
    /* rejected below */
  }
  if (capability.origin !== workerOrigin) {
    throw new Error(
      tr(
        'Agent capability must use the Session Worker origin. Upgrade the deployment helper or sponsor before retrying.',
      ),
    );
  }
  return capability;
};
