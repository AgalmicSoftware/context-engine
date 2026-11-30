import type SBTFilter from './SBTFilter';

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
export const filterFixture = (
  subject: SBTFilter,
): Omit<SBTFilter, 'props'> & {
  props: Mutable<SBTFilter['props']>;
} => subject;

type CacheApi = typeof import('../../utilities/cache/cacheScripts');
export type CachePeek = (...args: Parameters<CacheApi['peekCacheSync']>) => ReturnType<CacheApi['peekCacheSync']>;
// A concrete fixture cache cannot promise an arbitrary caller-selected result type.
// Keep the actual function and its real arguments; inspect its JSON output at reads.
export const cachePeekFixture = (api: CacheApi): Omit<CacheApi, 'peekCacheSync'> & { peekCacheSync: CachePeek } => api;
