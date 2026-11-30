import { useEffect, useRef, useState } from 'react';
import { Button } from 'reactstrap';
import {
  STORED_VERSIONS_FIELD,
  isStoredVersionsDiagnostics,
  type StoredVersionsDiagnostics,
} from '@ce-shared/sessionDiagnostics.mjs';
import { adminWorkerPorts } from '../../domains/worker/adminWorkerPorts';
import styles from './AdminPage.module.scss';
import { displayLocale, tr, trPlural } from '../../utilities/i18n/translate';

type Diagnostics = {
  type: 'ce_session_diagnostics';
  version: 1;
  observedAtMs: number;
  uploadReceipts: {
    pendingLeases: number;
    oldestPendingAgeMs: number | null;
    settledCount: number;
    complete: boolean;
    cursor: string | null;
  };
  analysis: {
    lastSuccessAtMs: number | null;
    retryAttempt: number;
    nextAttemptAtMs: number | null;
    retriesExhausted: boolean;
  };
  configProjection: { pending: boolean; sinceMs: number | null };
  // First page only, from Workers that count it; null when the Worker couldn't.
  [STORED_VERSIONS_FIELD]?: StoredVersionsDiagnostics | null;
};
type Props = {
  workerUrl: string;
  sessionSlug: string;
  sessionId?: string;
  account?: string;
  canAdminWorker: boolean;
  workerAuthContext?: Record<string, unknown>;
};
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const nonnegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const nullableNumber = (value: unknown) => value === null || nonnegative(value);
const isDiagnostics = (value: unknown): value is Diagnostics => {
  const body = record(value);
  const receipts = record(body.uploadReceipts);
  const analysis = record(body.analysis);
  const projection = record(body.configProjection);
  return (
    body.type === 'ce_session_diagnostics' &&
    body.version === 1 &&
    nonnegative(body.observedAtMs) &&
    nonnegative(receipts.pendingLeases) &&
    nonnegative(receipts.settledCount) &&
    nullableNumber(receipts.oldestPendingAgeMs) &&
    (receipts.complete === true
      ? receipts.cursor === null
      : receipts.complete === false &&
        (receipts.cursor === null ||
          (typeof receipts.cursor === 'string' && /^[a-f0-9]{64}$/.test(receipts.cursor)))) &&
    nullableNumber(analysis.lastSuccessAtMs) &&
    nonnegative(analysis.retryAttempt) &&
    nullableNumber(analysis.nextAttemptAtMs) &&
    typeof analysis.retriesExhausted === 'boolean' &&
    typeof projection.pending === 'boolean' &&
    nullableNumber(projection.sinceMs) &&
    (!(STORED_VERSIONS_FIELD in body) || isStoredVersionsDiagnostics(body[STORED_VERSIONS_FIELD]))
  );
};
const timestamp = (value: number | null, empty: string) =>
  value === null ? empty : new Date(value).toLocaleString(displayLocale());
const formatCount = (value: number) => value.toLocaleString(displayLocale('en-US'));
// An AI build reads every counted version at once, so it stops past the limit; warn from 80%.
const storedVersionsNote = ({ count, limit, overLimit }: StoredVersionsDiagnostics) =>
  overLimit
    ? tr(
        "Over the limit: the atlas, the risk matrix and the Session Agent's update can't be built, and the Session Agent's Detailed answers leave out members' answers. Each person's latest answer to each question counts; for answers saved before 0.9.10, every saved change counts.",
      )
    : count >= limit * 0.8
      ? tr(
          "Close to the limit: past {limit}, the atlas, the risk matrix and the Session Agent's update can't be built, and the Session Agent's Detailed answers leave out members' answers. Each person's latest answer to each question counts; for answers saved before 0.9.10, every saved change counts.",
          { limit: formatCount(limit) },
        )
      : '';

const AdminSessionDiagnostics = ({
  workerUrl,
  sessionSlug,
  sessionId,
  account,
  canAdminWorker,
  workerAuthContext,
}: Props) => {
  const target = JSON.stringify([workerUrl, sessionSlug, sessionId, account, canAdminWorker]);
  const [result, setResult] = useState<{ target: string; data: Diagnostics } | null>(null);
  const snapshot = result?.target === target ? result.data : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult(null);
    setError('');
    setBusy(false);
    return () => request.current?.abort();
  }, [workerUrl, sessionSlug, sessionId, account, canAdminWorker]);

  const refresh = async (append = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    const previous = append ? snapshot : null;
    try {
      const query = new URLSearchParams({ sessionSlug });
      if (previous?.uploadReceipts.cursor) query.set('cursor', previous.uploadReceipts.cursor);
      const response = await adminWorkerPorts.adminAuth.fetchWorkerWithAuth(
        `${workerUrl.replace(/\/+$/, '')}/admin/diagnostics?${query}`,
        { method: 'GET', cache: 'no-store', signal: controller.signal },
        { sessionSlug, workerUrl, context: workerAuthContext },
      );
      const body = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok)
        throw new Error(
          response.status === 404
            ? tr('This Worker does not provide session diagnostics. Update the Worker to enable them.')
            : tr('Session diagnostics are unavailable. Check your admin access and try again.'),
        );
      if (!isDiagnostics(body)) throw new Error(tr('The Worker returned an invalid diagnostics response.'));
      const counts = body.uploadReceipts;
      const prior = previous?.uploadReceipts;
      const data = prior
        ? {
            ...body,
            // Later pages carry receipts only; the count stays from the first.
            [STORED_VERSIONS_FIELD]: previous[STORED_VERSIONS_FIELD],
            uploadReceipts: {
              ...counts,
              pendingLeases: prior.pendingLeases + counts.pendingLeases,
              settledCount: prior.settledCount + counts.settledCount,
              oldestPendingAgeMs:
                prior.oldestPendingAgeMs === null
                  ? counts.oldestPendingAgeMs
                  : Math.max(
                      prior.oldestPendingAgeMs + body.observedAtMs - previous.observedAtMs,
                      counts.oldestPendingAgeMs ?? 0,
                    ),
            },
          }
        : body;
      setResult({ target, data });
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(failure instanceof Error ? failure.message : tr('Session diagnostics are unavailable.'));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  if (!workerUrl || !canAdminWorker) return null;
  return (
    <section
      className={`${styles.inlineResourceCard} ${styles.diagnosticsCard}`}
      aria-label={tr('Session diagnostics')}
      data-testid="ce-admin-session-diagnostics"
    >
      <div className={styles.inlineResourceBalance}>{tr('Session diagnostics')}</div>
      <Button
        color="primary"
        className={styles.actionButton}
        disabled={busy}
        onClick={() => void refresh()}
        data-testid="ce-admin-diagnostics-refresh"
      >
        {busy ? tr('Reading diagnostics…') : tr('Refresh diagnostics')}
      </Button>
      {error && <p role="alert">{error}</p>}
      {!snapshot && !error && (
        <p className={styles.inlineResourceStatus}>{tr('Refresh to read current session activity.')}</p>
      )}
      {snapshot && (
        <>
          <dl>
            <dt>{tr('Pending upload leases')}</dt>
            <dd>{snapshot.uploadReceipts.pendingLeases}</dd>
            <dt>{tr('Oldest pending lease')}</dt>
            <dd>
              {snapshot.uploadReceipts.oldestPendingAgeMs === null
                ? tr('None')
                : trPlural(
                    Math.floor(snapshot.uploadReceipts.oldestPendingAgeMs / 1000),
                    '{count} seconds',
                    '{count} seconds',
                    { count: Math.floor(snapshot.uploadReceipts.oldestPendingAgeMs / 1000) },
                  )}
            </dd>
            <dt>{tr('Settled upload receipts')}</dt>
            <dd>{snapshot.uploadReceipts.settledCount}</dd>
            <dt>{tr('Last automatic analysis success')}</dt>
            <dd>{timestamp(snapshot.analysis.lastSuccessAtMs, tr('None recorded'))}</dd>
            <dt>{tr('Automatic retry attempt')}</dt>
            <dd>{tr('{attempt} of 3', { attempt: snapshot.analysis.retryAttempt })}</dd>
            <dt>{tr('Next automatic attempt')}</dt>
            <dd>{timestamp(snapshot.analysis.nextAttemptAtMs, tr('Not scheduled'))}</dd>
            <dt>{tr('Automatic retries exhausted')}</dt>
            <dd>{snapshot.analysis.retriesExhausted ? tr('Yes — automatic retries have stopped') : tr('No')}</dd>
            {snapshot[STORED_VERSIONS_FIELD] !== undefined && (
              <>
                <dt>{tr('Stored question and answer versions')}</dt>
                <dd data-testid="ce-admin-diagnostics-stored-versions">
                  {snapshot[STORED_VERSIONS_FIELD] === null
                    ? tr('Couldn’t be counted')
                    : snapshot[STORED_VERSIONS_FIELD].overLimit
                      ? tr('More than {limit}', { limit: formatCount(snapshot[STORED_VERSIONS_FIELD].limit) })
                      : tr('{count} of {limit}', {
                          count: formatCount(snapshot[STORED_VERSIONS_FIELD].count),
                          limit: formatCount(snapshot[STORED_VERSIONS_FIELD].limit),
                        })}
                </dd>
              </>
            )}
            <dt>{tr('Config projection repair')}</dt>
            <dd>
              {!snapshot.configProjection.pending
                ? tr('Not pending')
                : snapshot.configProjection.sinceMs === null
                  ? tr('Pending since an unknown time')
                  : tr('Pending since {time}', { time: timestamp(snapshot.configProjection.sinceMs, '') })}
            </dd>
          </dl>
          {snapshot[STORED_VERSIONS_FIELD] && storedVersionsNote(snapshot[STORED_VERSIONS_FIELD]) && (
            <p role="status" className={styles.inlineResourceStatus}>
              {storedVersionsNote(snapshot[STORED_VERSIONS_FIELD])}
            </p>
          )}
          {!snapshot.uploadReceipts.complete && (
            <>
              <p className={styles.inlineResourceStatus}>
                {snapshot.uploadReceipts.cursor
                  ? tr('Receipt totals are partial. Load the next page to include more uploads.')
                  : tr('Receipt totals are incomplete because some diagnostics are unavailable. Refresh to retry.')}
              </p>
              {snapshot.uploadReceipts.cursor && (
                <Button
                  color="primary"
                  className={styles.actionButton}
                  disabled={busy}
                  onClick={() => void refresh(true)}
                >
                  {tr('Load more receipt totals')}
                </Button>
              )}
            </>
          )}
          <p className={styles.inlineResourceStatus}>
            {tr('Read {time}. Receipt totals reflect the retained seven-day window and may change while pages load.', {
              time: timestamp(snapshot.observedAtMs, ''),
            })}
          </p>
        </>
      )}
    </section>
  );
};
export default AdminSessionDiagnostics;
