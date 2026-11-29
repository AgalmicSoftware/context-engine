import { resolveSessionWizardWorkerStorageProfilePayload } from './sessionWizardWriteNormalization.js';
import { toStr } from '../../utilities/shared/primitives.js';
type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const firstTrimmed = (...values: unknown[]): string => {
  for (const value of values) {
    const trimmed = toStr(value).trim();
    if (trimmed) return trimmed;
  }
  return '';
};

const resolveDeployOnlyR2BucketName = (draft: UnknownRecord, deployPayload: UnknownRecord): string => {
  const rawStorageProfile = isRecord(draft.storageProfile)
    ? draft.storageProfile
    : isRecord(deployPayload.storageProfile)
      ? deployPayload.storageProfile
      : {};
  const cloudflare = isRecord(rawStorageProfile.cloudflare) ? rawStorageProfile.cloudflare : {};
  const r2 = isRecord(cloudflare.r2) ? cloudflare.r2 : {};
  return firstTrimmed(
    rawStorageProfile.r2BucketName,
    rawStorageProfile.r2Bucket,
    rawStorageProfile.bucketName,
    rawStorageProfile.bucket,
    cloudflare.r2BucketName,
    cloudflare.r2Bucket,
    cloudflare.bucketName,
    cloudflare.bucket,
    r2.bucketName,
    r2.bucket,
  );
};

export const buildSessionWizardDeployStorageProfilePayload = (
  draft: UnknownRecord,
  deployPayload: UnknownRecord,
): UnknownRecord | null => {
  const { storageProfile, sessionModeProfile } = resolveSessionWizardWorkerStorageProfilePayload({
    draft,
    deployPayload,
  });
  // A versioned profile must include its matching storage side for deploy validation.
  if (toStr(storageProfile.backend).trim().toLowerCase() !== 'cloudflare') {
    return sessionModeProfile ? storageProfile : null;
  }
  const r2BucketName = resolveDeployOnlyR2BucketName(draft, deployPayload);
  if (!r2BucketName) return storageProfile;
  return {
    ...storageProfile,
    cloudflare: {
      ...(isRecord(storageProfile.cloudflare) ? storageProfile.cloudflare : {}),
      r2BucketName,
    },
  };
};
