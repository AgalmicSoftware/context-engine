import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildPublicRoute } from '../MainSite/urlUtils.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { MAX_ARTIFACT_BYTES, MAX_REPORT_CONTENT_BYTES } from '../../../../shared/benchmarkArtifactLimits.mjs';
import { decodeBenchmarkReport, type BenchmarkReportEntry } from './benchmarkArtifact';
import styles from './BenchmarksPage.module.scss';
import { tr } from '../../utilities/i18n/translate';

type BenchmarkManifest = {
  defaultReportId: string;
  reports: BenchmarkReportEntry[];
  schemaVersion: number;
  skippedReports: boolean;
};

const MANIFEST_URL = buildPublicRoute('/benchmark-artifacts/manifest.json');
const SHA256_PATTERN = /^[a-f0-9]{64}$/i;
const BENCHMARK_HASH_PATTERN = /^#[a-z0-9][a-z0-9._~!$&'()*+,;=:@%/?-]{0,2047}$/i;

const reportLink = (id: string) => {
  const url = new URL(buildPublicRoute('/benchmarks'), window.location.origin);
  url.searchParams.set('report', id);
  return url.href;
};

// Archived reports link to Google Fonts. Use their CSS fallbacks when embedded
// and keep the verified download untouched. Only scan the small document head.
const embeddedReportHtml = (html: string): string => {
  const end = html.indexOf('</head>');
  if (end < 0) return html;
  const head = html
    .slice(0, end)
    .replace(/<link\b[^>]*\bhref=["']https:\/\/fonts\.(?:googleapis|gstatic)\.com(?:\/[^"']*)?["'][^>]*>/gi, '');
  return head + html.slice(end);
};

const normalizeBenchmarkHash = (value: unknown): string => {
  const candidate = String(value || '');
  const hash = candidate.startsWith('#') ? candidate : `#${candidate}`;
  // The site router can encode the fragment separator on a fresh navigation.
  return BENCHMARK_HASH_PATTERN.test(hash) ? hash.replace(/^#wording%3f/i, '#wording?') : '';
};

const isSafeArtifactName = (value: string): boolean =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value) && !value.includes('..');

const isValidReportEntry = (entry: BenchmarkReportEntry): boolean =>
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
  SHA256_PATTERN.test(entry.sha256) &&
  SHA256_PATTERN.test(entry.contentSha256) &&
  (entry.publicationStatus === 'released'
    ? SHA256_PATTERN.test(String(entry.releaseReportContentHash || ''))
    : entry.releaseReportContentHash == null);

const loadManifest = async (signal: AbortSignal): Promise<BenchmarkManifest> => {
  const response = await fetch(MANIFEST_URL, { cache: 'no-store', signal });
  if (!response.ok) throw new Error(tr('Benchmark manifest request failed ({status}).', { status: response.status }));
  const manifest = (await response.json()) as BenchmarkManifest;
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.reports)) {
    throw new Error(tr('The benchmark manifest is invalid.'));
  }
  if (manifest.reports.length === 0) {
    throw new Error(tr('The benchmark manifest does not contain any reports.'));
  }
  const reports = manifest.reports.filter(isValidReportEntry);
  if (!reports.length) {
    throw new Error(tr('The benchmark manifest contains an invalid report entry.'));
  }
  // Keep rejecting ambiguous edition IDs, even when only one copy is readable.
  const ids = manifest.reports.filter((entry) => typeof entry?.id === 'string').map((entry) => entry.id.toLowerCase());
  if (new Set(ids).size !== ids.length) {
    throw new Error(tr('The benchmark manifest contains duplicate report ids.'));
  }
  if (!reports.some((report) => report.id === manifest.defaultReportId)) {
    throw new Error(tr('The benchmark manifest default report is invalid.'));
  }
  return { ...manifest, reports, skippedReports: reports.length !== manifest.reports.length };
};

const reportArtifactUrl = (report: BenchmarkReportEntry): string => {
  if (!isSafeArtifactName(report.artifact)) throw new Error(tr('The benchmark artifact path is invalid.'));
  return buildPublicRoute(`/benchmark-artifacts/${report.artifact}`);
};

const BenchmarksPage = () => {
  const reportFrameRef = useRef<HTMLIFrameElement>(null);
  const [manifest, setManifest] = useState<BenchmarkManifest | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [reportHtml, setReportHtml] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const selectedReport = useMemo(
    () => manifest?.reports.find((report) => report.id === selectedId) || null,
    [manifest, selectedId],
  );
  const selectedArtifact = useMemo(() => {
    if (!selectedReport) return { url: '', error: '' };
    try {
      return { url: reportArtifactUrl(selectedReport), error: '' };
    } catch (caught) {
      return {
        url: '',
        error: caught instanceof Error ? caught.message : tr('The benchmark artifact path is invalid.'),
      };
    }
  }, [selectedReport]);
  const syncHashToReport = useCallback(() => {
    const hash = normalizeBenchmarkHash(window.location.hash) || '#report';
    reportFrameRef.current?.contentWindow?.postMessage(
      {
        type: 'ce-benchmark-set-hash',
        hash,
      },
      '*',
    );
  }, []);
  const downloadSelectedArtifact = useCallback(() => {
    if (!selectedReport || !selectedArtifact.url) return;
    const anchor = document.createElement('a');
    anchor.href = selectedArtifact.url;
    anchor.download = selectedReport.artifact;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, [selectedArtifact.url, selectedReport]);
  const initializeReportFrame = useCallback(() => {
    syncHashToReport();
    if (!selectedReport || !selectedArtifact.url) return;
    reportFrameRef.current?.contentWindow?.postMessage(
      {
        type: 'ce-benchmark-config',
        reportUrl: reportLink(selectedReport.id),
        downloadUrl: selectedArtifact.url,
        downloadFilename: selectedReport.artifact,
      },
      '*',
    );
  }, [selectedArtifact.url, selectedReport, syncHashToReport]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    loadManifest(controller.signal)
      .then((nextManifest) => {
        if (controller.signal.aborted) return;
        const id = new URLSearchParams(window.location.search).get('report') ?? nextManifest.defaultReportId;
        if (!nextManifest.reports.some((report) => report.id === id)) {
          throw new Error(tr('The requested benchmark version is unavailable.'));
        }
        setManifest(nextManifest);
        setSelectedId(id);
        setError('');
      })
      .catch((caught) => {
        if (controller.signal.aborted) return;
        setError(caught?.message || tr('The benchmark manifest could not be loaded.'));
        setLoading(false);
      });
    return () => controller.abort();
  }, [syncHashToReport]);

  useEffect(() => {
    const handleParentHashChange = () => syncHashToReport();
    window.addEventListener('hashchange', handleParentHashChange);
    return () => window.removeEventListener('hashchange', handleParentHashChange);
  }, [syncHashToReport]);

  useEffect(() => {
    if (!selectedReport) return;
    const controller = new AbortController();
    setLoading(true);
    setReportHtml('');
    setError('');
    if (selectedArtifact.error) {
      setError(selectedArtifact.error);
      setLoading(false);
      return () => controller.abort();
    }
    fetch(selectedArtifact.url, { cache: 'no-store', signal: controller.signal })
      .then((response) => {
        if (!response.ok)
          throw new Error(tr('Benchmark report request failed ({status}).', { status: response.status }));
        return decodeBenchmarkReport(response, selectedReport);
      })
      .then((html) => {
        if (controller.signal.aborted) return;
        setReportHtml(embeddedReportHtml(html));
        setLoading(false);
      })
      .catch((caught) => {
        if (controller.signal.aborted) return;
        setError(caught?.message || tr('The benchmark report could not be loaded.'));
        setLoading(false);
      });
    return () => controller.abort();
  }, [selectedArtifact, selectedReport]);

  useEffect(() => {
    const handleReportMessage = (event: MessageEvent) => {
      if (event.source !== reportFrameRef.current?.contentWindow) return;
      if (event.data?.type === 'ce-benchmark-download') {
        downloadSelectedArtifact();
        return;
      }
      if (event.data?.type !== 'ce-benchmark-hash-change') return;
      const hash = normalizeBenchmarkHash(event.data.hash);
      if (!hash || !selectedReport) return;
      const url = new URL(window.location.href);
      url.searchParams.set('report', selectedReport.id);
      url.hash = hash;
      if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url.href);
    };
    window.addEventListener('message', handleReportMessage);
    return () => window.removeEventListener('message', handleReportMessage);
  }, [downloadSelectedArtifact, selectedReport]);

  const showReportChooser = (manifest?.reports.length || 0) > 1;

  return (
    <main className={styles.page} data-testid={E2E_TESTIDS.PAGE_BENCHMARKS_ROOT}>
      {manifest?.skippedReports ? (
        <div role="status">{tr('Some benchmark reports are unavailable.')}</div>
      ) : null}
      {showReportChooser ? (
        <div className={styles.reportChooser}>
          <label className={styles.selector}>
            <span>{tr('Benchmark report')}</span>
            <select
              value={selectedId}
              onChange={(event) => {
                const id = event.target.value;
                window.history.replaceState(window.history.state, '', reportLink(id));
                setSelectedId(id);
              }}
              aria-label={tr('Benchmark report')}
            >
              {(manifest?.reports || []).map((report) => (
                <option key={report.id} value={report.id}>
                  {report.title} ({report.generatedAt.slice(0, 10)}, {report.id})
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      <section
        className={`${styles.reportSurface} ${showReportChooser ? styles.reportSurfaceWithChooser : ''}`}
        aria-busy={loading}
      >
        {loading ? <div className={styles.status}>{tr('Loading benchmark report...')}</div> : null}
        {error ? (
          <div className={styles.error} role="alert">
            <strong>{tr('Report unavailable')}</strong>
            <span>{error}</span>
            <a href={buildPublicRoute('/benchmarks')}>{tr('Open default report')}</a>
          </div>
        ) : null}
        {reportHtml ? (
          <iframe
            ref={reportFrameRef}
            className={styles.reportFrame}
            data-testid="ce-benchmark-report-frame"
            title={selectedReport?.title || tr('Context Engine benchmark report')}
            srcDoc={reportHtml}
            sandbox="allow-downloads allow-modals allow-popups allow-scripts"
            onLoad={initializeReportFrame}
          />
        ) : null}
      </section>
    </main>
  );
};

export default BenchmarksPage;
