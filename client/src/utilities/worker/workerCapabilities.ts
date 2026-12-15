import { tr } from '../i18n/translate';
export type WorkerCapabilities = {
  legacy: boolean;
  unavailable?: boolean;
  features: string[];
  apiVersion?: number;
  bundle?: string | null;
  /** The release the Worker bundle was built from; null when it doesn't say (before 0.9.3). */
  release?: string | null;
  session?: {
    readiness: Record<string, string>;
    unavailable: Array<{ operation: string; reason: string }>;
  };
};

export const KNOWN_WORKER_FEATURES = [
  'context_sources_v1',
  'draft_text_v1',
  'envelope_export_identity_v1',
  'participant_context_links_v1',
  'participant_context_v1',
  'recovery_key_export',
  'response_upload_receipts',
  'results_analysis_retry_v1',
  'session_backup_v1',
  'storage_read_batch_v1',
  'upload_authority_stamps',
  'worker_groups',
] as const;

const cache = new Map<string, { until: number; value: Promise<WorkerCapabilities> }>();
const legacy = (): WorkerCapabilities => ({ legacy: true, features: [] });
const unavailable = (): WorkerCapabilities => ({ legacy: false, features: [], unavailable: true });

export const readWorkerCapabilities = async (
  workerUrl: string,
  slug: string,
  {
    fetchImpl = globalThis.fetch,
    now = Date.now,
    refreshUnavailable = false,
    fresh = false,
  }: {
    fetchImpl?: typeof fetch;
    now?: () => number;
    refreshUnavailable?: boolean;
    /** The Worker's code has just changed: drop what is remembered of it, here and in the browser's cache. */
    fresh?: boolean;
  } = {},
): Promise<WorkerCapabilities> => {
  let origin: string;
  try {
    const url = new URL(workerUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return unavailable();
    origin = url.origin;
  } catch {
    return unavailable();
  }
  const key = JSON.stringify([origin, slug]);
  // A Worker can serve several sessions, and each one's remembered answer names the old code.
  if (fresh)
    [...cache.keys()].filter((known) => JSON.parse(known)[0] === origin).forEach((known) => cache.delete(known));
  const cached = cache.get(key);
  if (cached && cached.until > now()) {
    const known = await cached.value;
    if (!refreshUnavailable || !known.session?.unavailable.some((item) => item.operation === 'submit')) return known;
    const newer = cache.get(key);
    if (newer && newer !== cached && newer.until > now()) return newer.value;
  }
  let cacheable = false;
  const value = (async (): Promise<WorkerCapabilities> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetchImpl(`${origin}/capabilities?slug=${encodeURIComponent(slug)}`, {
        method: 'GET',
        credentials: 'omit',
        cache: fresh ? 'reload' : refreshUnavailable ? 'no-store' : 'default',
        signal: controller.signal,
      });
      if (response.status === 404) {
        cacheable = true;
        return legacy();
      }
      if (!response.ok) return unavailable();
      let body;
      try {
        body = await response.json();
      } catch (error) {
        if (!(error instanceof SyntaxError)) return unavailable();
        cacheable = true;
        return legacy();
      }
      if (
        body?.type !== 'ce_worker_capabilities' ||
        body.version !== 1 ||
        !Number.isSafeInteger(body.apiVersion) ||
        body.apiVersion < 1 ||
        !Array.isArray(body.features)
      )
        return unavailable();
      cacheable = true;
      return {
        legacy: false,
        apiVersion: body.apiVersion,
        bundle: typeof body.bundle === 'string' ? body.bundle : null,
        release: typeof body.release === 'string' && body.release ? body.release : null,
        features: body.features.filter((item: unknown): item is string => typeof item === 'string'),
        ...(body.session && Array.isArray(body.session.unavailable)
          ? {
              session: {
                readiness: body.session.readiness || {},
                unavailable: body.session.unavailable.filter(
                  (item: { operation?: unknown; reason?: unknown } | null) =>
                    item && typeof item.operation === 'string' && typeof item.reason === 'string',
                ),
              },
            }
          : {}),
      };
    } catch {
      return unavailable();
    } finally {
      clearTimeout(timeout);
    }
  })();
  const entry = { until: Infinity, value };
  cache.set(key, entry);
  void value.then((result) => {
    if (cache.get(key) !== entry) return;
    if (!cacheable) cache.delete(key);
    else
      entry.until =
        now() + (result.session?.unavailable.some((item) => item.operation === 'submit') ? 30_000 : 5 * 60_000);
  });
  return value;
};

export const describeWorkerUnavailable = (reason: string): string => {
  const reasons: Record<string, string> = {
    coordinator_missing: tr('The session Worker is missing its coordinator binding.'),
    coordinator_unavailable: tr('The session coordinator is unavailable. Try again after the operator restores it.'),
    configAuthority_unavailable: tr('The session configuration is temporarily unavailable.'),
    configAuthority_seeding: tr('The session configuration is still being prepared.'),
    configAuthority_migration_required: tr('The session configuration needs an operator migration.'),
    storage_missing: tr('The session Worker is missing its storage index.'),
    kek_missing: tr('The session Worker is missing its recovery key.'),
    tokenHmac_missing: tr('The session Worker is missing its sign-in key.'),
  };
  return reasons[reason] || tr('The session Worker reports this operation unavailable ({reason}).', { reason });
};
