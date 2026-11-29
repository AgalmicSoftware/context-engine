import type { Wallet } from 'ethers';

export type WalletRequest = { method: string; params?: unknown[] };
export type TypedDataFixture = {
  domain: Parameters<Wallet['_signTypedData']>[0];
  types: Parameters<Wallet['_signTypedData']>[1];
  message: Parameters<Wallet['_signTypedData']>[2];
};
export const presentFixture = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('Expected a populated fixture');
  return value;
};
export const readFixturePath = (value: unknown, path: PropertyKey[]): unknown => {
  let current = value;
  for (const key of path) {
    if (current === null || (typeof current !== 'object' && typeof current !== 'function'))
      throw new Error('Expected a fixture object');
    current = Reflect.get(current, key);
  }
  return current;
};
export const fixtureRecord = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a fixture record');
  return value as Record<string, unknown>;
};
export const fixtureString = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('Expected a fixture string');
  return value;
};
export type EnvelopeFixture = {
  ciphertext: string;
  meta: { kind: string };
  recipients: { type: string; lit: Record<string, unknown> }[];
};
export const parseEnvelopeFixture = (value: unknown): EnvelopeFixture => JSON.parse(fixtureString(value));

type LitHooks = NonNullable<ReturnType<typeof import('./litProtocol').createLitHooks>>;
export function requireLitHooks(hooks: LitHooks | null): asserts hooks is LitHooks & {
  saveKey: NonNullable<LitHooks['saveKey']>;
  getKey: NonNullable<LitHooks['getKey']>;
} {
  if (!hooks || typeof hooks.saveKey !== 'function' || typeof hooks.getKey !== 'function')
    throw new Error('Expected encryption and decryption hooks');
}
export const fixtureBytes = (value: unknown): Uint8Array => {
  if (!(value instanceof Uint8Array)) throw new Error('Expected fixture bytes');
  return value;
};
export type WorkerFetchFixture = (
  ...args: Parameters<typeof import('../worker/workerAuth').fetchWorkerWithAuth>
) => Promise<Partial<Response>>;
