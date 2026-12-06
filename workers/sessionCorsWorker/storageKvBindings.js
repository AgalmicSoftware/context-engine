import { routedStorageIndex } from './answerStoreBinding.js';

// The Deploy to Cloudflare template provisions one KV namespace, so it opts in to keeping
// Cloudflare payloads in GROUP_KV. Any other Worker offers that storage only by binding an index.
// A session that keeps its answers in its coordinator gets a binding of the same shape
// that sends answer keys there (answerStoreBinding.js); any other session gets the KV binding itself.
export const getKvStorageIndexBinding = (env = {}) =>
  env.CE_STORAGE_INDEX_KV ||
  env.STORAGE_INDEX_KV ||
  env.STORAGE_KV ||
  (env.CE_STORAGE_IN_GROUP_KV === '1' ? env.GROUP_KV : null) ||
  null;

export const getStorageIndexBinding = (env = {}) => routedStorageIndex(env, getKvStorageIndexBinding(env));

export const getStorageAuditBinding = (env = {}) => env.CE_STORAGE_AUDIT_KV || getStorageIndexBinding(env);
