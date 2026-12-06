import { resolveWorkerGroupAutoJoinContext } from './workerGroupAutoJoinContext';
import { loadWorkerGroupMembers } from './workerGroupPorts';
import {
  GROUP_FILTER_ROLES,
  type WorkerGroupResultsSelection,
  type WorkerGroupCohort,
} from './workerGroupResultsFilter';
import { tr } from '../../utilities/i18n/translate';
export const resolveWorkerGroupFilterScope = resolveWorkerGroupAutoJoinContext;

// Each group's members as last read whole, with the version the Worker gave that list. A refresh sends the
// version; the Worker checks that this viewer may still see the list and, when no one has joined or left,
// answers "unchanged" without reading a member.
const held = new Map<string, { version: string; addresses: ReadonlySet<string>; at: number }>();
// A held list is read afresh after this long, whatever the Worker says.
const HELD_MS = 5 * 60_000;
const HELD_MAX = 50;

export const loadWorkerGroupCohort = async (
  selection: WorkerGroupResultsSelection,
  credentialToken: string,
): Promise<WorkerGroupCohort['members']> => {
  const ids = [...new Set(GROUP_FILTER_ROLES.flatMap((role) => selection[role].map((group) => group.groupId)))];
  const members: WorkerGroupCohort['members'] = {};
  // No partial directory is usable for exclusion: publish only after every page succeeds.
  for (const groupId of ids) {
    const addresses = new Set<string>();
    const seen = new Set<string>();
    const principals = new Set<string>();
    let expectedCount: number | undefined;
    let cursor = '';
    let complete = false;
    const heldKey = JSON.stringify([selection.workerUrl, selection.sessionId, groupId]);
    const stored = held.get(heldKey);
    const kept = stored && Date.now() - stored.at < HELD_MS ? stored : undefined;
    let version = '';
    let reused = false;
    for (let pageIndex = 0; pageIndex < 100; pageIndex += 1) {
      const page = await loadWorkerGroupMembers({
        ...selection,
        credentialToken,
        groupId,
        cursor,
        limit: 250,
        known: kept?.version,
      });
      if (!cursor && kept && page.unchanged === true && page.version === kept.version) {
        for (const address of kept.addresses) addresses.add(address);
        version = kept.version;
        reused = true;
        break;
      }
      // A list is kept only when every page came from one version of it.
      const pageVersion = typeof page.version === 'string' ? page.version : '';
      version = cursor && version !== pageVersion ? '' : pageVersion;
      if (expectedCount != null && expectedCount !== page.memberCount)
        throw new Error(tr('Group membership changed while loading. Please retry.'));
      expectedCount = page.memberCount;
      for (const member of page.members) {
        const principal = member.principal;
        if (!principal || (principal.kind !== 'evm_address' && principal.kind !== 'passkey_account')) {
          throw new Error(tr('This Group contains identities that cannot yet be matched to report responses.'));
        }
        principals.add(`${principal.kind}:${principal.address.toLowerCase()}`);
        addresses.add(principal.address.toLowerCase());
      }
      if (!page.nextCursor) {
        complete = true;
        break;
      }
      if (seen.has(page.nextCursor)) throw new Error(tr('The Group member list is incomplete. Please retry.'));
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    }
    if (!reused && (!complete || principals.size !== expectedCount))
      throw new Error(tr('The Group member list is incomplete. Please retry.'));
    if (version) {
      if (held.size >= HELD_MAX && !held.has(heldKey)) held.clear();
      held.set(heldKey, { version, addresses, at: (reused && kept?.at) || Date.now() });
    } else {
      // A list read with no version is never taken as unchanged later.
      held.delete(heldKey);
    }
    members[groupId] = addresses;
  }
  return members;
};
