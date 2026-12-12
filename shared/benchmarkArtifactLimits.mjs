// Keep the publisher, publication check and browser reader on the same byte budgets.
export const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;
export const MAX_REPORT_CONTENT_BYTES = 32 * 1024 * 1024;

export function assertBenchmarkSize(bytes, contentBytes) {
  if (contentBytes > MAX_REPORT_CONTENT_BYTES) throw new Error('Benchmark report exceeds the decoded size limit.');
  if (bytes > MAX_ARTIFACT_BYTES) throw new Error('Benchmark artifact exceeds the transfer size limit.');
}
