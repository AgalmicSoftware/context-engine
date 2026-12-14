import React from 'react';
import { createHash } from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import BenchmarksPage from './BenchmarksPage';
import { decodeBenchmarkReport, type BenchmarkReportEntry } from './benchmarkArtifact';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const previewHtml = '<!doctype html><title>Benchmark preview</title>';
const reportEntry = (html: string, overrides: Partial<BenchmarkReportEntry> = {}): BenchmarkReportEntry => ({
  id: 'preview',
  title: 'AI Futures & Policy',
  topic: 'AI Futures & Policy',
  publicationStatus: 'development-preview',
  generatedAt: '2026-07-15T07:20:37.000Z',
  questionCount: 200,
  participantCount: 5,
  artifact: 'preview.html',
  compression: 'none',
  bytes: Buffer.byteLength(html),
  sha256: sha256(html),
  contentBytes: Buffer.byteLength(html),
  contentSha256: sha256(html),
  ...overrides,
});

const installFetchMock = (mock: jest.Mock): jest.Mock => {
  global.fetch = mock as unknown as typeof fetch;
  return mock;
};

const manifest = {
  schemaVersion: 1,
  defaultReportId: 'preview',
  reports: [reportEntry(previewHtml)],
};

describe('BenchmarksPage', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    window.history.replaceState(null, '', '/');
    jest.restoreAllMocks();
  });

  it('loads the manifest and embeds the selected interactive report', async () => {
    installFetchMock(
      jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify(manifest), { status: 200 }))
        .mockResolvedValueOnce(new Response(previewHtml, { status: 200 })),
    );

    render(<BenchmarksPage />);

    expect(screen.getByTestId(E2E_TESTIDS.PAGE_BENCHMARKS_ROOT)).toBeInTheDocument();
    expect(screen.queryByText('Context Engine benchmarks')).not.toBeInTheDocument();
    expect(screen.queryByText('200 questions')).not.toBeInTheDocument();
    expect(screen.queryByText('5 model participants')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Benchmark report')).not.toBeInTheDocument();

    const frame = await screen.findByTestId('ce-benchmark-report-frame');
    expect(frame).toHaveAttribute('srcdoc', expect.stringContaining('Benchmark preview'));
    expect(global.fetch).toHaveBeenNthCalledWith(1, '/benchmark-artifacts/manifest.json', expect.any(Object));
    expect(global.fetch).toHaveBeenNthCalledWith(2, '/benchmark-artifacts/preview.html', expect.any(Object));
  });

  it('pins a shared comparison to its report even after a default change and clears it on switching', async () => {
    const other = reportEntry('<p>other</p>', { id: 'other', artifact: 'other.html' });
    window.history.replaceState(null, '', '/benchmark?report=other#wording%3Fleft=a&right=b');
    installFetchMock(
      jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ ...manifest, reports: [...manifest.reports, other] })))
        .mockResolvedValueOnce(new Response('<p>other</p>'))
        .mockResolvedValueOnce(new Response(previewHtml)),
    );
    render(<BenchmarksPage />);
    const frame = (await screen.findByTestId('ce-benchmark-report-frame')) as HTMLIFrameElement;
    expect(frame.srcdoc).toBe('<p>other</p>');
    const post = jest.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation(() => {});
    fireEvent.load(frame);
    expect(post.mock.calls).toContainEqual([{ type: 'ce-benchmark-set-hash', hash: '#wording?left=a&right=b' }, '*']);
    expect(post.mock.calls).toContainEqual([
      expect.objectContaining({ reportUrl: `${window.location.origin}/benchmarks?report=other` }),
      '*',
    ]);
    fireEvent.change(screen.getByLabelText('Benchmark report'), { target: { value: 'preview' } });
    await waitFor(() => expect(screen.getByTestId('ce-benchmark-report-frame')).toHaveAttribute('srcdoc', previewHtml));
    expect(window.location.search).toBe('?report=preview');
    expect(window.location.hash).toBe('');
  });

  it('does not silently substitute a different edition for a missing version', async () => {
    window.history.replaceState(null, '', '/benchmarks?report=missing');
    installFetchMock(jest.fn().mockResolvedValueOnce(new Response(JSON.stringify(manifest))));
    render(<BenchmarksPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('requested benchmark version is unavailable');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('shows an actionable error when the report artifact is missing', async () => {
    installFetchMock(
      jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify(manifest), { status: 200 }))
        .mockResolvedValueOnce(new Response('', { status: 404 })),
    );

    render(<BenchmarksPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Benchmark report request failed (404).');
    expect(screen.queryByTestId('ce-benchmark-report-frame')).not.toBeInTheDocument();
  });

  it('rejects unsafe artifact names without crashing the page', async () => {
    installFetchMock(
      jest.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...manifest,
            reports: [{ ...manifest.reports[0], artifact: '../preview.html' }],
          }),
          { status: 200 },
        ),
      ),
    );

    render(<BenchmarksPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('invalid report entry');
    expect(screen.queryByTitle('Download compressed benchmark artifact')).not.toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('uses the fallback styles for embedded reports after verifying the archived bytes', async () => {
    const html = [
      '<!doctype html><head><title>Benchmark preview</title>',
      '<link href="https://fonts.googleapis.com/css?family=Poppins" rel="stylesheet" />',
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
      '<style>body { font-family: sans-serif }</style></head>',
    ].join('');
    installFetchMock(
      jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ ...manifest, reports: [reportEntry(html)] })))
        .mockResolvedValueOnce(new Response(html)),
    );

    render(<BenchmarksPage />);

    const frame = await screen.findByTestId('ce-benchmark-report-frame');
    expect(frame.getAttribute('srcdoc')).not.toContain('https://fonts.');
    expect(frame.getAttribute('srcdoc')).toContain('font-family: sans-serif');
  });

  it.each(['missing', 'PREVIEW'])(
    'rejects a default report id without an exact match (%s)',
    async (defaultReportId) => {
      const html = '<p>fallback report</p>';
      installFetchMock(
        jest.fn().mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ...manifest,
              defaultReportId,
              reports: [reportEntry(html)],
            }),
            { status: 200 },
          ),
        ),
      );

      render(<BenchmarksPage />);

      expect(await screen.findByRole('alert')).toHaveTextContent('default report is invalid');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each([{ bytes: 8 * 1024 * 1024 + 1 }, { contentBytes: 32 * 1024 * 1024 + 1 }, { generatedAt: 'undated' }])(
    'keeps the valid default available if an optional edition is invalid %p',
    async (invalidFields) => {
      const invalid = reportEntry(previewHtml, { id: 'invalid-edition', ...invalidFields });
      installFetchMock(
        jest
          .fn()
          .mockResolvedValueOnce(new Response(JSON.stringify({ ...manifest, reports: [...manifest.reports, invalid] })))
          .mockResolvedValueOnce(new Response(previewHtml)),
      );
      render(<BenchmarksPage />);
      expect(await screen.findByTestId('ce-benchmark-report-frame')).toHaveAttribute('srcdoc', previewHtml);
      expect(screen.getByRole('status')).toHaveTextContent('Some benchmark reports are unavailable.');
      expect(screen.queryByRole('combobox')).toBeNull();
      expect(global.fetch).toHaveBeenCalledTimes(2);
    },
  );

  it('never substitutes a different report for an invalid requested version', async () => {
    window.history.replaceState(null, '', '/benchmarks?report=oversize');
    const invalid = reportEntry(previewHtml, { id: 'oversize', bytes: 8 * 1024 * 1024 + 1 });
    installFetchMock(
      jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ ...manifest, reports: [...manifest.reports, invalid] }))),
    );
    render(<BenchmarksPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('requested benchmark version is unavailable');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports an empty manifest instead of loading forever', async () => {
    installFetchMock(
      jest.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...manifest,
            defaultReportId: '',
            reports: [],
          }),
          { status: 200 },
        ),
      ),
    );

    render(<BenchmarksPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('does not contain any reports');
    expect(screen.queryByText('Loading benchmark report...')).not.toBeInTheDocument();
  });

  it('decodes uncompressed report responses without browser stream support', async () => {
    const html = '<p>report</p>';
    await expect(decodeBenchmarkReport(new Response(html), reportEntry(html))).resolves.toBe(html);
  });

  it('does not decompress a gzip artifact twice when the HTTP server already decoded it', async () => {
    const html = '<p>report</p>';
    const response = new Response(html, {
      headers: { 'content-encoding': 'gzip' },
    });
    await expect(
      decodeBenchmarkReport(response, reportEntry(html, { compression: 'gzip', artifact: 'preview.html.gz' })),
    ).resolves.toBe(html);
  });

  it('rejects gzip responses without a readable response body', async () => {
    const response = { body: null } as Response;
    await expect(
      decodeBenchmarkReport(
        response,
        reportEntry('<p>report</p>', { compression: 'gzip', artifact: 'preview.html.gz' }),
      ),
    ).rejects.toThrow('readable body');
  });

  it('rejects report bytes that do not match the signed manifest entry', async () => {
    await expect(
      decodeBenchmarkReport(new Response('<p>tampered</p>'), reportEntry('<p>expected</p>')),
    ).rejects.toThrow('report content hash does not match');
  });

  it('rejects manifest entries without integrity metadata', async () => {
    const { sha256: _artifactHash, contentSha256: _contentHash, ...unsigned } = reportEntry(previewHtml);
    installFetchMock(
      jest.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...manifest,
            reports: [unsigned],
          }),
          { status: 200 },
        ),
      ),
    );

    render(<BenchmarksPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('invalid report entry');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects released entries without a bound release report hash', async () => {
    installFetchMock(
      jest.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...manifest,
            reports: [
              reportEntry(previewHtml, {
                publicationStatus: 'released',
                releaseReportContentHash: null,
              }),
            ],
          }),
          { status: 200 },
        ),
      ),
    );

    render(<BenchmarksPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid report entry');
  });

  it('rejects non-numeric question and participant counts', async () => {
    installFetchMock(
      jest.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...manifest,
            reports: [reportEntry(previewHtml, { questionCount: { value: 200 } as unknown as number })],
          }),
          { status: 200 },
        ),
      ),
    );

    render(<BenchmarksPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid report entry');
  });

  it('keeps the loading state while the manifest is unresolved', async () => {
    installFetchMock(jest.fn(() => new Promise(() => {})));
    render(<BenchmarksPage />);
    expect(screen.getByText('Loading benchmark report...')).toBeInTheDocument();
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  });

  it('synchronizes safe report hashes across the sandboxed iframe boundary', async () => {
    installFetchMock(
      jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify(manifest), { status: 200 }))
        .mockResolvedValueOnce(new Response(previewHtml, { status: 200 })),
    );
    window.history.replaceState(null, '', `${window.location.pathname}#breakdown`);

    render(<BenchmarksPage />);

    const frame = (await screen.findByTestId('ce-benchmark-report-frame')) as HTMLIFrameElement;
    expect(frame).toHaveAttribute('sandbox', expect.stringContaining('allow-modals'));
    expect(frame.contentWindow).not.toBeNull();
    const postMessage = jest.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation(() => {});
    fireEvent.load(frame);
    expect(postMessage.mock.calls).toContainEqual([
      {
        type: 'ce-benchmark-set-hash',
        hash: '#breakdown',
      },
      '*',
    ]);
    expect(postMessage.mock.calls).toContainEqual([
      {
        type: 'ce-benchmark-config',
        reportUrl: `${window.location.origin}/benchmarks?report=preview`,
        downloadUrl: '/benchmark-artifacts/preview.html',
        downloadFilename: 'preview.html',
      },
      '*',
    ]);

    window.history.replaceState(null, '', `${window.location.pathname}#risk-matrix`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(postMessage.mock.calls).toContainEqual([
      {
        type: 'ce-benchmark-set-hash',
        hash: '#risk-matrix',
      },
      '*',
    ]);

    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'ce-benchmark-hash-change', hash: '#question-aidb_0001' },
        source: frame.contentWindow,
      }),
    );
    expect(window.location.hash).toBe('#question-aidb_0001');

    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'ce-benchmark-hash-change', hash: '#bad hash<script>' },
        source: frame.contentWindow,
      }),
    );
    expect(window.location.hash).toBe('#question-aidb_0001');
  });

  it('downloads the selected verified artifact when the report header requests it', async () => {
    installFetchMock(
      jest
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify(manifest), { status: 200 }))
        .mockResolvedValueOnce(new Response(previewHtml, { status: 200 })),
    );

    render(<BenchmarksPage />);

    const frame = (await screen.findByTestId('ce-benchmark-report-frame')) as HTMLIFrameElement;
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const createElement = document.createElement.bind(document);
    const downloadAnchors: HTMLAnchorElement[] = [];
    jest.spyOn(document, 'createElement').mockImplementation((tagName, options) => {
      const element = createElement(tagName, options);
      if (tagName.toLowerCase() === 'a') downloadAnchors.push(element as HTMLAnchorElement);
      return element;
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'ce-benchmark-download' },
        source: frame.contentWindow,
      }),
    );

    expect(click).toHaveBeenCalledTimes(1);
    expect(downloadAnchors).toHaveLength(1);
    expect(downloadAnchors[0].getAttribute('href')).toBe('/benchmark-artifacts/preview.html');
    expect(downloadAnchors[0].download).toBe('preview.html');
  });
});
