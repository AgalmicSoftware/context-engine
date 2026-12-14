#!/usr/bin/env node

import { gzipSync, gunzipSync } from 'node:zlib';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  sha256,
  hashJson,
  reportPublicationState,
  validateReleaseValidationReceipt,
} from '../src/provenance.mjs';
import { assertBenchmarkSize, isValidReportEntry, hasDefaultReport } from '../../shared/benchmarkArtifactLimits.mjs';
import { renderHtmlReport } from '../src/render-html.mjs';
import { attachAnalysisOverlay } from '../src/analysis-export.mjs';

const parseArgs = (argv) => {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    if (key === 'release') {
      args.release = true;
      continue;
    }
    args[key] = argv[index + 1];
    index += 1;
  }
  return args;
};

const safeId = (value) => {
  const normalized = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(normalized) || normalized.includes('..')) {
    throw new Error('report id must use only lowercase letters, numbers, dots, underscores, and hyphens');
  }
  return normalized;
};

export const buildStaticReportPublication = ({
  html,
  report,
  reportId,
  topic = 'AI Futures & Policy',
  title = '',
  requireRelease = false,
}) => {
  const id = safeId(reportId);
  const publication = reportPublicationState(report);
  if (publication.status === 'released' && !requireRelease) {
    throw new Error('official benchmark publication requires --release confirmation');
  }
  const releaseErrors = requireRelease ? validateReleaseValidationReceipt(report) : [];
  if (requireRelease && publication.status !== 'released') {
    const warnings = [
      ...(report?.integrity?.warnings || []),
      ...releaseErrors,
    ];
    throw new Error(`official benchmark publication blocked:\n- ${warnings.join('\n- ')}`);
  }
  const providedHtml = String(html || '');
  const renderedHtml = renderHtmlReport(report);
  if (providedHtml && providedHtml !== renderedHtml) {
    throw new Error('benchmark publication blocked: HTML does not match the supplied report');
  }
  const artifact = `${id}.html.gz`;
  const contentBytes = Buffer.from(renderedHtml, 'utf8');
  const artifactBytes = gzipSync(contentBytes, { level: 9, mtime: 0 });
  assertBenchmarkSize(artifactBytes.byteLength, contentBytes.byteLength);
  const entry = {
    id,
    title: title || report?.title || 'Context Engine AI Opinions Benchmark',
    topic,
    publicationStatus: publication.manifestStatus,
    generatedAt: report?.generatedAt ?? new Date(0).toISOString(),
    questionCount: Number(report?.counts?.questions || report?.questions?.length || 0),
    participantCount: Number(report?.counts?.models || report?.participants?.length || 0),
    artifact,
    compression: 'gzip',
    bytes: artifactBytes.byteLength,
    sha256: sha256(artifactBytes),
    contentBytes: contentBytes.byteLength,
    contentSha256: sha256(contentBytes),
    releaseReportContentHash: publication.status === 'released'
      ? report.releaseValidationReceipt.reportContentHash
      : null,
  };
  if (!isValidReportEntry(entry)) throw new Error(`Invalid publication metadata for ${id}`);
  return { artifact, artifactBytes, entry };
};

const embeddedReport = (html) => {
  const embedded = html.match(/id="ce-ai-discourse-bench-report">([\s\S]*?)<\/script>/);
  if (!embedded) throw new Error('existing edition has no embedded report');
  return JSON.parse(embedded[1]);
};

const readEdition = async (outDir, entry) => {
  if (entry.artifact !== `${safeId(entry.id)}.html.gz`) throw new Error('unexpected edition filename');
  const bytes = await readFile(path.join(outDir, entry.artifact));
  if (sha256(bytes) !== entry.sha256) throw new Error('existing edition checksum mismatch');
  return embeddedReport(gunzipSync(bytes).toString('utf8'));
};

// Both refresh and publish share one directory lock across processes. Prepare
// both files on the same filesystem, then commit the manifest last.
const updatePublication = async (outDir, prepare) => {
  await mkdir(outDir, { recursive: true });
  const lock = path.join(outDir, '.publication-lock');
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error(`Publication directory is locked. Check for an interrupted writer at ${lock}`);
      await delay(50);
    }
  }
  try {
    const manifestPath = path.join(outDir, 'manifest.json');
    let prior;
    try {
      prior = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (prior !== undefined && (prior?.schemaVersion !== 1 || !Array.isArray(prior.reports) ||
        !prior.reports.every(isValidReportEntry) || !hasDefaultReport(prior.reports, prior.defaultReportId))) {
      throw new Error('Invalid existing publication manifest');
    }
    const { publication, manifest } = await prepare(prior);
    const ids = manifest.reports.map(entry => entry.id.toLowerCase());
    if (new Set(ids).size !== ids.length) throw new Error('Duplicate publication ID');
    const target = path.join(outDir, publication.artifact);
    const staged = path.join(lock, 'artifact');
    const stagedManifest = path.join(lock, 'manifest');
    const previous = path.join(lock, 'previous');
    await writeFile(staged, publication.artifactBytes);
    await writeFile(stagedManifest, `${JSON.stringify(manifest, null, 2)}\n`);
    const replacing = prior?.reports.some(entry => entry.artifact === publication.artifact);
    if (replacing) await copyFile(target, previous);
    await rename(staged, target);
    try {
      await rename(stagedManifest, manifestPath);
    } catch (error) {
      if (replacing) await rename(previous, target);
      else await rm(target, { force: true });
      throw error;
    }
    return { manifestPath, ...publication };
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
};

export const publishStaticReport = async ({
  htmlPath,
  reportPath,
  analysisPath,
  outDir,
  reportId,
  topic,
  title,
  requireRelease = false,
}) => {
  if (!htmlPath || !reportPath || !outDir || !reportId) {
    throw new Error('required arguments: --html <report.html> --report <report.json> --out-dir <directory> --id <report-id>');
  }
  const [html, reportText] = await Promise.all([
    readFile(htmlPath, 'utf8'),
    readFile(reportPath, 'utf8'),
  ]);
  const sourceReport = JSON.parse(reportText);
  const report = analysisPath
    ? attachAnalysisOverlay(sourceReport, JSON.parse(await readFile(analysisPath, 'utf8')))
    : sourceReport;
  const publication = buildStaticReportPublication({
    html,
    report,
    reportId,
    topic,
    title,
    requireRelease,
  });
  return updatePublication(outDir, async (prior) => {
    const reports = prior?.reports || [];
    const existing = reports.find(entry => entry.id === publication.entry.id);
    if (existing && hashJson(await readEdition(outDir, existing)) !== hashJson(embeddedReport(html))) {
      throw new Error('report id already identifies different data; publish under a new --id');
    }
    const nextReports = [...reports.filter(entry => entry !== existing), publication.entry]
      .sort((left, right) => left.id.localeCompare(right.id));
    return { publication, manifest: {
      schemaVersion: 1, defaultReportId: prior?.defaultReportId ?? publication.entry.id, reports: nextReports,
    } };
  });
};

// Refresh only the presentation of the saved preview. Never rerun or promote its measurements.
const refreshPreview = (outDir, id) => updatePublication(outDir, async (manifest) => {
  const entry = manifest?.reports.find(item => item.id === id);
  if (entry?.publicationStatus !== 'development-preview') throw new Error('expected an existing preview id');
  const report = await readEdition(outDir, entry);
  const publication = buildStaticReportPublication({ reportId: id, title: entry.title, topic: entry.topic, report });
  if (hashJson(embeddedReport(gunzipSync(publication.artifactBytes).toString('utf8'))) !== hashJson(report)) {
    throw new Error('refresh would change the saved report; publish a new edition instead');
  }
  Object.assign(entry, publication.entry);
  return { manifest, publication };
});

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isDirectRun) {
  const args = parseArgs(process.argv.slice(2));
  const publication = args['refresh-preview'] ? refreshPreview(args['out-dir'], args['refresh-preview']) : publishStaticReport({
    htmlPath: args.html,
    reportPath: args.report,
    analysisPath: args.analysis,
    outDir: args['out-dir'],
    reportId: args.id,
    topic: args.topic,
    title: args.title,
    requireRelease: Boolean(args.release),
  });
  publication.then((result) => {
    console.log(`published ${result.entry.publicationStatus} artifact ${result.artifact}`);
    console.log(`manifest: ${result.manifestPath}`);
  }).catch((caught) => {
    console.error(caught?.stack || caught?.message || String(caught));
    process.exitCode = 1;
  });
}
