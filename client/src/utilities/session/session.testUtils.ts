export { presentFixture, fixtureRecord, readFixturePath, returnedFixture, deferred } from '../web3/web3.testUtils';

export const sessionRuntime: {
  document: Document;
  CE_SESSION_SCAN_RESOLVE_DEMO_SESSION_ALIASES?: unknown;
  CE_SESSION_SCAN_SCOPE?: unknown;
  CE_SESSION_SCAN_SLUGS?: unknown;
} = globalThis;

export const windowRuntime: { window?: Window } = globalThis;

export function requireError(value: unknown): Error {
  if (!(value instanceof Error)) throw new Error('Expected an Error fixture');
  return value;
}
