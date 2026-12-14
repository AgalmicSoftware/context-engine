// Keep the publisher, publication check and browser reader on the same byte budgets.
export const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;
export const MAX_REPORT_CONTENT_BYTES = 32 * 1024 * 1024;

export function assertBenchmarkSize(bytes, contentBytes) {
  if (contentBytes > MAX_REPORT_CONTENT_BYTES) throw new Error('Benchmark report exceeds the decoded size limit.');
  if (bytes > MAX_ARTIFACT_BYTES) throw new Error('Benchmark artifact exceeds the transfer size limit.');
}

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

export const isSafeArtifactName = (value) =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value) && !value.includes('..');

export const isValidReportEntry = (entry) =>
  !!entry &&
  isSafeArtifactName(entry.id) &&
  typeof entry.title === 'string' &&
  typeof entry.topic === 'string' &&
  ['development-preview', 'released'].includes(entry.publicationStatus) &&
  typeof entry.generatedAt === 'string' &&
  !Number.isNaN(Date.parse(entry.generatedAt)) &&
  Number.isInteger(entry.questionCount) &&
  entry.questionCount > 0 &&
  Number.isInteger(entry.participantCount) &&
  entry.participantCount > 0 &&
  isSafeArtifactName(entry.artifact) &&
  ['gzip', 'none'].includes(entry.compression) &&
  Number.isInteger(entry.bytes) &&
  entry.bytes > 0 &&
  entry.bytes <= MAX_ARTIFACT_BYTES &&
  Number.isInteger(entry.contentBytes) &&
  entry.contentBytes > 0 &&
  entry.contentBytes <= MAX_REPORT_CONTENT_BYTES &&
  typeof entry.sha256 === 'string' && SHA256_PATTERN.test(entry.sha256) &&
  typeof entry.contentSha256 === 'string' && SHA256_PATTERN.test(entry.contentSha256) &&
  (entry.publicationStatus === 'released'
    ? SHA256_PATTERN.test(String(entry.releaseReportContentHash || ''))
    : entry.releaseReportContentHash == null);

// Edition selection in the browser uses the exact spelling of the published ID.
export const hasDefaultReport = (reports, id) => reports.some((report) => report.id === id);
