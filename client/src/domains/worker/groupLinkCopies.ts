/** Voice-created copies stay on this origin. The Worker remains the authority on which links still work. */
import type { PostSignedWorkerGroupRequest, WorkerGroup } from './workerGroupPorts';
import { listWorkerGroupInvites, listWorkerGroupsAdmin, workerGroupJoinHasEnded } from './workerGroupPorts';
import { normalizeWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery';

export type GroupAdminTarget = {
  sessionId: string;
  sessionSlug: string;
  workerUrl: string;
  account: string;
  postSignedRequest: PostSignedWorkerGroupRequest;
};

const encoder = new TextEncoder();
const STORE = 'copies';
type Sealed = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };

function openCopies(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('ce-group-links', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(write: boolean, operation: (store: IDBObjectStore) => T): Promise<T> {
  const db = await openCopies();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, write ? 'readwrite' : 'readonly');
      tx.onabort = () => reject(tx.error);
      const result = operation(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result);
    });
  } finally {
    db.close();
  }
}

const slot = (target: GroupAdminTarget, group: WorkerGroup, id: string) =>
  JSON.stringify([
    target.workerUrl.replace(/\/+$/, ''),
    normalizeWorkerCanonicalSessionIdHex(target.sessionId),
    target.sessionSlug,
    target.account.toLowerCase(),
    group.groupId,
    group.joinMode,
    id,
  ]);

// Persist before asking the Worker to commit. A lost response must not lose the only copy.
// Each unexportable key is local to the browser profile, not protection against same-origin scripts.
export async function keepGroupLinks(
  target: GroupAdminTarget,
  group: WorkerGroup,
  items: { id: string; value: string }[],
) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const rows = await Promise.all(
    items.map(async ({ id, value }) => {
      const name = slot(target, group, id);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: encoder.encode(name) },
        key,
        encoder.encode(value),
      );
      return { name, sealed: { key, iv, ciphertext } };
    }),
  );
  await transaction(true, (store) => rows.forEach((row) => store.put(row.sealed, row.name)));
}

// A new signed read precedes every reveal, including after a reload, rotation or revocation.
export async function readGroupLinks(target: GroupAdminTarget, group: WorkerGroup) {
  const ids: { id: string; expires?: number }[] = [];
  if (workerGroupJoinHasEnded(group)) return [];
  const { groups } = await listWorkerGroupsAdmin(target);
  const current = groups.find((candidate) => candidate.groupId === group.groupId);
  if (!current || current.joinMode !== group.joinMode || workerGroupJoinHasEnded(current)) return [];
  if (group.joinMode === 'group_password') {
    if (current.passwordSet && current.passwordCopyId) ids.push({ id: current.passwordCopyId });
  } else if (group.joinMode === 'one_use') {
    let cursor = '';
    do {
      const page = await listWorkerGroupInvites({ ...target, groupId: group.groupId, cursor });
      for (const invite of page.invites)
        if (invite.state === 'unused')
          ids.push({ id: invite.hash, expires: invite.expiresAt ? Date.parse(invite.expiresAt) : undefined });
      if (page.cursor && page.cursor <= cursor) throw new Error('invalid_cursor');
      cursor = page.cursor;
    } while (cursor);
  }
  if (!ids.length) return [];
  const rows = await transaction(false, (store) =>
    ids.map(({ id, expires }) => {
      const name = slot(target, group, id);
      return { name, expires, request: store.get(name) as IDBRequest<Sealed | undefined> };
    }),
  );
  const result: string[] = [];
  for (const { name, expires, request } of rows) {
    if (!request.result || (expires !== undefined && expires <= Date.now())) continue;
    const { iv, key, ciphertext } = request.result;
    const data = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(name) },
      key,
      ciphertext,
    );
    result.push(new TextDecoder().decode(data));
  }
  return workerGroupJoinHasEnded(current) ? [] : result;
}
