import type { SessionModeProfile } from './sessionModeProfile';

export const hasGroupAccessRule = (profile: SessionModeProfile): boolean =>
  [profile.storage.payloadAccessControl?.accessConditions, profile.encryption.accessConditions].some((rules) =>
    rules?.conditions?.some((rule) => rule.kind === 'worker_group'),
  );

// This editor can switch between the ordinary session policy and a restriction
// to admins or any selected group. A different rule must never be rewritten.
export const sessionAccessGroups = (profile: SessionModeProfile): string[] | null => {
  const access = profile.storage?.payloadAccessControl;
  const rules = access?.accessConditions;
  if (
    profile.authority?.mode !== 'worker_canonical' ||
    profile.storage?.backend !== 'cloudflare' ||
    profile.encryption?.mode !== 'none' ||
    profile.encryption.accessConditions ||
    access?.gate !== 'role_gate' ||
    access.encryption !== 'none' ||
    profile.results?.visibility === 'public_full_if_storage_public' ||
    rules?.match !== 'any' ||
    !Array.isArray(rules.conditions) ||
    rules.conditions.length !== 2 ||
    !rules.conditions.some((rule) => rule.kind === 'worker_role' && rule.role === 'admin')
  )
    return null;
  if (rules.conditions.some((rule) => rule.kind === 'agent_grant_scope' && rule.scope === 'storage')) return [];
  const groups = rules.conditions.find((rule) => rule.kind === 'worker_group');
  return groups?.kind === 'worker_group' && groups.groupIds?.length ? [...groups.groupIds] : null;
};

export const groupInvitePolicy = (sessionConfig: unknown) => {
  const profile = (sessionConfig as { sessionModeProfile?: SessionModeProfile } | null)?.sessionModeProfile;
  const audience = profile && sessionAccessGroups(profile);
  return {
    audience,
    admits: (id: string) => !audience?.length || audience.includes(id),
    sharesAnswers: !!audience?.length && profile?.results?.visibility === 'session_member_full',
  };
};
