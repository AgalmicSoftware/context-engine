export const deepClone = <T>(value: T): T => (value == null ? value : JSON.parse(JSON.stringify(value)));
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
export const cacheRuntime: { indexedDB?: IDBFactory; BroadcastChannel?: new (name: string) => unknown } = globalThis;
export const navigatorRuntime: { locks?: unknown } = navigator;
export const frameRuntime: {
  requestAnimationFrame?: typeof window.requestAnimationFrame;
  cancelAnimationFrame?: typeof window.cancelAnimationFrame;
} = window;
export type StoreFixture = { dbName?: string; storeName?: string };
export type MessageFixture = { data: unknown };
export type MessageHandler = (event: MessageFixture) => void;
export type BroadcastFixture = {
  name: string;
  emitMessage: (data: unknown) => void;
  postMessage: jest.Mock<void, [unknown]>;
};
export type CursorFixture = { key: string; value: unknown; continue: () => void };
export type RequestFixture = { result?: unknown; onsuccess?: () => void };
export type CursorRequestFixture = { result?: CursorFixture | null; onsuccess?: () => void };
export type TransactionFixture = {
  oncomplete?: () => void;
  onabort?: () => void;
  abort?: () => unknown;
  objectStore?: () => { get?: () => unknown; put?: () => unknown; openCursor?: () => CursorRequestFixture };
};
export type DatabaseFixture = {
  objectStoreNames: { contains: () => boolean };
  transaction: () => TransactionFixture;
  close?: () => void;
  onversionchange?: () => void;
};
export const fireFixtureHandler = (object: object, name: string): void => {
  const handler: unknown = Reflect.get(object, name);
  if (typeof handler !== 'function') throw new Error('Expected the fixture event handler');
  Reflect.apply(handler, object, []);
};

export const presentFixture = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('Expected a populated fixture');
  return value;
};
export type CacheData = Record<string, unknown> & {
  counter?: number;
  items?: string[];
  value?: string | number;
  questions?: string[];
  touched?: boolean;
};
export type CacheUpdateFixture = Parameters<Parameters<typeof import('./cacheScripts').subscribeCacheUpdates>[0]>[0];
export type TabBroadcastFixture = { name: string; listeners: MessageHandler[] };
export type SentFixture = { from: TabBroadcastFixture; data: unknown };

export const optionalFixtureField = (value: unknown, key: PropertyKey): unknown =>
  value !== null && (typeof value === 'object' || typeof value === 'function') ? Reflect.get(value, key) : undefined;
