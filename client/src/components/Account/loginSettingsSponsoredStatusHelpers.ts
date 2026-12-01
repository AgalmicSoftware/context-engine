import { tr } from '../../utilities/i18n/translate';

type SponsoredStatusEntry = Record<string, unknown> & {
  status?: string;
};

type SponsorSessionDisplayEntry = Record<string, unknown> & {
  isActive?: boolean;
  label?: string;
};

export type SponsoredAccessRecord = Record<string, SponsoredStatusEntry | null | undefined>;
type SponsoredKeysRecord = Record<string, unknown>;
type WorkerResourcePresenceRecord = Partial<Record<'ai' | 'arweave' | 'rpc' | 'txGas', boolean>>;
type SponsorSessionsRecord = Record<string, unknown> & {
  byResource?: Record<string, readonly SponsorSessionDisplayEntry[]>;
};

export type SponsorshipCheckStatus = 'checking' | 'unavailable' | '';

type SponsorshipCardArgs = {
  checkStatus?: SponsorshipCheckStatus;
  activeSession?: unknown;
  key: string;
  sponsoredAccess?: SponsoredAccessRecord;
  sponsorSessions?: SponsorSessionsRecord;
  title: string;
  gateKind?: 'sbt' | 'session';
};

type ResourceSponsorHintArgs = {
  resourceKey?: string;
  resourceLabel?: string;
  sponsoredKeys?: SponsoredKeysRecord;
  sponsorSessions?: SponsorSessionsRecord;
};

const SETTINGS_SPONSORSHIP_RESOURCES = Object.freeze([
  { key: 'ai', title: tr('AI') },
  // i18n-ignore: brand name
  { key: 'arweave', title: 'Arweave' },
  { key: 'rpc', title: tr('RPC') },
  { key: 'txGas', title: tr('Tx gas') },
]);

export const getSponsoredKeyAliases = (resourceKey: string = ''): string[] => {
  if (resourceKey === 'txGas') return ['faucet', 'txGas'];
  return [resourceKey];
};

export const mergeWorkerResourcePresenceIntoSponsoredKeys = (
  sponsoredKeys: SponsoredKeysRecord = {},
  presence: WorkerResourcePresenceRecord | null = null,
): SponsoredKeysRecord => {
  const merged = { ...(sponsoredKeys || {}) };
  if (!presence) return merged;
  (['ai', 'arweave', 'rpc', 'txGas'] as const).forEach((resourceKey) => {
    const aliases = getSponsoredKeyAliases(resourceKey);
    aliases.forEach((alias) => {
      if (presence[resourceKey] === true) merged[alias] = true;
      else if (presence[resourceKey] === false) delete merged[alias];
    });
  });
  return merged;
};

export const formatSponsoredStatusMeta = (
  entry: SponsoredStatusEntry | null = null,
  hasActiveSponsor: boolean = false,
  gateKind: 'sbt' | 'session' = 'session',
  checkStatus: SponsorshipCheckStatus = '',
) => {
  if (checkStatus === 'checking')
    return { label: tr('Checking'), tone: 'muted', detail: tr('Checking session sponsorship…') };
  if (checkStatus === 'unavailable')
    return {
      label: tr('Check unavailable'),
      tone: 'muted',
      detail: tr('Could not confirm sponsorship. Reopen Settings to try again.'),
    };
  const status = entry?.status === 'unresolved' ? 'error' : entry?.status || 'no-gate';
  if (!hasActiveSponsor) {
    return { label: tr('Not sponsored'), tone: 'muted', detail: tr('This session does not pay for this.') };
  }
  if (status === 'worker-managed') {
    return {
      label: tr('Sponsored'),
      tone: 'ok',
      detail: tr('The session pays for this. Who may use it follows the session’s own rules.'),
    };
  }
  if (status === 'granted') {
    return { label: tr('Gate unlocked'), tone: 'ok', detail: tr('Sponsored key is available for the active session.') };
  }
  if (status === 'denied') {
    return {
      label: tr('Gate locked'),
      tone: 'warn',
      detail:
        gateKind === 'sbt'
          ? tr('Sponsored key exists, but this wallet does not satisfy the SBT gate.')
          : tr('Sponsored key exists, but this identity does not satisfy the configured session gate.'),
    };
  }
  if (status === 'needs-wallet') {
    return {
      label: tr('Connect wallet'),
      tone: 'warn',
      detail: tr('Connect a wallet to evaluate the sponsor gate for this session.'),
    };
  }
  if (status === 'invalid-gate') {
    return { label: tr('Invalid gate'), tone: 'warn', detail: tr('This sponsor gate configuration is incomplete.') };
  }
  if (status === 'unknown' || status === 'error') {
    return {
      label: tr('Check unavailable'),
      tone: 'muted',
      detail: tr('We could not confirm gate access for the active-session sponsor.'),
    };
  }
  if (status === 'no-gate' && hasActiveSponsor) {
    return {
      label: tr('Sponsored'),
      tone: 'ok',
      // Says no more than is known: this status also shows before the access check has answered.
      detail: tr('The session pays for this.'),
    };
  }
  return { label: tr('Not sponsored'), tone: 'muted', detail: tr('This session does not pay for this.') };
};

export const buildLoginSettingsSponsorshipCard = ({
  activeSession = null,
  key,
  sponsoredAccess = {},
  sponsorSessions = {},
  title,
  gateKind = 'session',
  checkStatus = '',
}: SponsorshipCardArgs) => {
  const sessions = sponsorSessions.byResource?.[key] || [];
  const activeSponsorSession = sessions.find((entry) => entry?.isActive) || null;
  const otherSponsorSessions = sessions.filter((entry) => !entry?.isActive);
  const access = sponsoredAccess[key] || null;
  return {
    key,
    title,
    status: formatSponsoredStatusMeta(access, !!activeSponsorSession, gateKind, checkStatus),
    access,
    activeSession,
    activeSponsorSession,
    otherSponsorSessions,
    sessions,
  };
};

export const buildLoginSettingsSponsorshipCards = ({
  activeSession = null,
  sponsoredAccess = {},
  sponsorSessions = {},
  resourceKeys = SETTINGS_SPONSORSHIP_RESOURCES.map(({ key }) => key),
  gateKind = 'session',
  checkStatus = '',
}: {
  checkStatus?: SponsorshipCheckStatus;
  activeSession?: unknown;
  sponsoredAccess?: SponsoredAccessRecord;
  sponsorSessions?: SponsorSessionsRecord;
  resourceKeys?: readonly string[];
  gateKind?: 'sbt' | 'session';
} = {}) =>
  SETTINGS_SPONSORSHIP_RESOURCES.filter(({ key }) => resourceKeys.includes(key)).map(({ key, title }) =>
    buildLoginSettingsSponsorshipCard({
      activeSession,
      key,
      sponsoredAccess,
      sponsorSessions,
      title,
      gateKind,
      checkStatus,
    }),
  );

export const formatResourceSponsorHint = ({
  resourceKey = '',
  resourceLabel = '',
  sponsoredKeys = {},
  sponsorSessions = {},
}: ResourceSponsorHintArgs = {}) => {
  const resource = resourceLabel || resourceKey || tr('resource');
  const activeHasSponsor = getSponsoredKeyAliases(resourceKey).some((alias) => !!sponsoredKeys?.[alias]);
  const otherSessions = (sponsorSessions?.byResource?.[resourceKey] || []).filter((entry) => !entry?.isActive);
  const sessions = otherSessions.map((entry) => entry.label).join(', ');
  if (activeHasSponsor) {
    if (!otherSessions.length) return tr('{resource} sponsor is configured for the active session.', { resource });
    return tr(
      '{resource} sponsor is configured for the active session. Other sessions also sponsor {resource}: {sessions}.',
      { resource, sessions },
    );
  }
  if (otherSessions.length) {
    return tr(
      'No active-session {resource} sponsor. Other sessions with {resource}: {sessions}. Switch sessions to use one.',
      {
        resource,
        sessions,
      },
    );
  }
  return tr('No active-session {resource} sponsor configured.', { resource });
};
