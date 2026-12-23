/** @file The dialog that updates a session's Worker, or takes it back a release: backup first, counts check after. */
import { useEffect, useRef, useState } from 'react';
import { Modal, ModalBody } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faQuestionCircle } from '@fortawesome/free-solid-svg-icons';
import { buildCloudflareWorkerKeyTemplateUrl, workerNameOf } from '../Sessions/cloudflareTokenTemplate';
import WorkerTokenScope from './WorkerTokenScope';
import CETooltip from '../Shared/CETooltip';
import dialogStyles from '../Shared/RecoveryKeyDialog.module.scss';
import type { WorkerReleaseNote, WorkerReleaseTarget } from '../../domains/worker/workerUpdatePlan';
import {
  backupBlob,
  backupFileName,
  backupMustRestart,
  checkBackup,
  compareBackupSummaries,
  fetchBackupPages,
  saveBackupFile,
  sha256OfBlob,
  type BackupPage,
  type BackupSummary,
} from '../../utilities/worker/sessionBackupArchive';
import { buildPublicRepoBlobUrl } from '../../variables/publicRepoMetadata';
import { tr } from '../../utilities/i18n/translate';

type RequestArgs = { action: string; path: string; body: Record<string, unknown> };
type Props = {
  workerUrl: string;
  sessionSlug: string;
  target: WorkerReleaseTarget;
  /** `back` puts an earlier release in place; the steps are the same. */
  direction: 'update' | 'back';
  /** The bundle the Worker ran when the page read it; the Worker refuses if it has moved since. */
  fromBundle: string;
  changes: WorkerReleaseNote[];
  earlier: boolean;
  postSignedRequest: (args: RequestArgs) => Promise<{ data?: unknown }>;
  /** Called on close; `bundle` is set when the Worker's code was replaced. */
  onClose: (updated: { release: string; bundle: string } | null) => void;
  fetchImpl?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
};
type Step = 'ready' | 'working' | 'confirm' | 'done';
type Saved = { pages: BackupPage[]; summary: BackupSummary; sha256: string; confirmed: boolean };

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const message = (failure: unknown) => (failure instanceof Error ? failure.message : tr('The update failed.'));
// The Worker's reasons after which its code may have changed; after any other, the old Worker still runs.
const MAY_HAVE_CHANGED = ['update_unconfirmed', 'update_rolled_back', 'update_bindings_lost'];

type SaveWindow = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
};
const chooseBackupFile = (slug: string) => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return (window as SaveWindow).showSaveFilePicker?.({
    suggestedName: backupFileName(slug).replace(/\.jsonl$/, '-' + stamp + '.jsonl'),
  });
};

// Closing commits the file. Only a fresh read of the saved bytes can authorize the update.
const writeAndCheckBackup = async (file: FileSystemFileHandle, blob: Blob, sha256: string) => {
  const stream = await file.createWritable();
  try {
    await stream.write(blob);
    await stream.close();
  } catch (failure) {
    await stream.abort().catch(() => {});
    throw failure;
  }
  const saved = await file.getFile();
  if (saved.size !== blob.size || (await sha256OfBlob(saved)) !== sha256) throw new Error('backup_mismatch');
};

const AdminWorkerUpgradeDialog = ({
  workerUrl,
  sessionSlug,
  target,
  direction,
  fromBundle,
  changes,
  earlier,
  postSignedRequest,
  onClose,
  fetchImpl = fetch,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: Props) => {
  const [step, setStep] = useState<Step>('ready');
  const [token, setToken] = useState('');
  // Asked for only when the Worker could not tell which Cloudflare account the token is for.
  const [accountAsked, setAccountAsked] = useState(false);
  const [accountId, setAccountId] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [updated, setUpdated] = useState('');
  const [differences, setDifferences] = useState<string[] | null>(null);
  const [backedUp, setBackedUp] = useState(false);
  const [manual, setManual] = useState(false);
  const destination = useRef<FileSystemFileHandle>();
  const saved = useRef<Saved | null>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const request = async (action: string, body: Record<string, unknown>) => {
    for (let attempt = 0; ; attempt += 1) {
      if (!open.current) throw new DOMException('', 'AbortError');
      try {
        return (await postSignedRequest({ action, path: `/admin/${action}`, body: { sessionSlug, ...body } })).data;
      } catch (failure) {
        if (!open.current || Number(record(failure).status) !== 429 || attempt >= 2) throw failure;
        setStatus(tr('Worker rate limit reached. Resuming in one minute…'));
        await wait(61_000);
      }
    }
  };
  // A session that changes while it is exported starts again; a busy one gets three tries.
  const readSession = async (): Promise<{ pages: BackupPage[]; summary: BackupSummary }> => {
    for (let attempt = 0; ; attempt += 1) {
      const pages: BackupPage[] = [];
      try {
        await fetchBackupPages({ request, slug: sessionSlug, pages, onStatus: setStatus });
        return { pages, summary: await checkBackup(pages, sessionSlug) };
      } catch (failure) {
        if (!backupMustRestart(failure) || attempt >= 2) throw failure;
      }
    }
  };
  const release = {
    bundleUrl: target.bundleUrl,
    bundleManifestUrl: target.bundleManifestUrl,
    ...(target.manifestSha256 ? { manifestSha256: target.manifestSha256 } : {}),
    ...(fromBundle ? { fromBundleSha256: fromBundle } : {}),
    ...(accountId.trim() ? { accountId: accountId.trim().toLowerCase() } : {}),
  };
  const accountIdWrong = !!accountId.trim() && !/^[a-f0-9]{32}$/i.test(accountId.trim());
  const fail = (failure: unknown, uploading = false) => {
    if (!open.current) return;
    const reason = String(record(failure).reason || '');
    if (reason === 'update_account_unresolved') setAccountAsked(true);
    setError(
      // Sent, and no verdict from the Worker came back: it may have gone through.
      uploading && !reason
        ? tr(
            'No reply came back, so the update may still have gone through. Reload this page to see which release the Worker runs.',
          )
        : reason && reason !== 'update_already_current' && !MAY_HAVE_CHANGED.includes(reason)
          ? tr('{message} The old Worker is still running; nothing was changed.', { message: message(failure) })
          : message(failure),
    );
    setStatus('');
    setStep('ready');
  };

  // Waits for the new code to answer, then reads the session again and compares it with the backup.
  const update = async () => {
    setStep('working');
    setError('');
    try {
      setStatus(tr('Replacing the Worker’s code…'));
      let bundle = '';
      try {
        bundle = String(record(await request('update-worker', { cloudflareApiToken: token, ...release })).bundle || '');
      } catch (failure) {
        // After an earlier try whose reply was lost, the Worker already runs the release: that try went through.
        if (record(failure).reason !== 'update_already_current') return fail(failure, true);
      }
      setToken('');
      setStatus(tr('Waiting for the new Worker to answer…'));
      const origin = new URL(workerUrl).origin;
      let confirmed = false;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        if (!open.current) return;
        const seen = record(
          await fetchImpl(`${origin}/capabilities?slug=${encodeURIComponent(sessionSlug)}`, {
            cache: 'no-store',
            credentials: 'omit',
          })
            .then((response) => (response.ok ? response.json() : null))
            .catch(() => null),
        );
        if (bundle ? seen.bundle === bundle : seen.release === target.release) {
          bundle = String(seen.bundle || '');
          confirmed = true;
          break;
        }
        if (attempt < 9) await wait(3000);
      }
      if (!open.current) return;
      if (!confirmed)
        return fail(
          new Error(tr('The update was accepted. Reload this page to check which Worker version is running.')),
        );
      setUpdated(bundle);
      try {
        const after = await readSession();
        if (open.current) setDifferences(compareBackupSummaries(saved.current!.summary, after.summary));
      } catch (failure) {
        if (open.current)
          setError(
            tr(
              'The Worker was updated, but the check afterwards could not finish: {message} Download a backup from Backup & restore to check by hand.',
              { message: message(failure) },
            ),
          );
      }
      if (!open.current) return;
      setStatus('');
      setStep('done');
    } catch (failure) {
      fail(failure);
    }
  };
  const offerManualDownload = () => {
    setManual(true);
    fail(new Error(tr('The backup could not be saved and verified. The update has not started.')));
  };
  const start = async () => {
    if (saved.current?.confirmed) return update();
    setStep('working');
    setError('');
    setStatus(tr('Saving…'));
    // The browser requires the Save dialog to open in the click, before any network requests.
    if (!manual && !destination.current) {
      try {
        destination.current = await chooseBackupFile(sessionSlug);
      } catch (failure) {
        if (!open.current) return;
        if (record(failure).name !== 'AbortError') return offerManualDownload();
        setStep('ready');
        setStatus('');
        return;
      }
    }
    if (!open.current) return;
    try {
      setStatus(tr('Checking the token with Cloudflare…'));
      await request('update-worker', { cloudflareApiToken: token, dryRun: true, ...release });
      const { pages, summary } = await readSession();
      setStatus(tr('Checking the backup…'));
      const blob = backupBlob(pages);
      const sha256 = await sha256OfBlob(blob);
      if (!open.current) return;
      // Keep the empty destination across an Account ID prompt, never across a write.
      const file = destination.current;
      if (file) {
        destination.current = undefined;
        try {
          if ((await file.getFile()).size)
            return fail(new Error(tr('Choose a new file to keep your existing backup.')));
          if (!open.current) return;
          await writeAndCheckBackup(file, blob, sha256);
        } catch {
          if (open.current) offerManualDownload();
          return;
        }
        if (!open.current) return;
      } else {
        saveBackupFile(pages, sessionSlug);
      }
      saved.current = { pages, summary, sha256, confirmed: !!file };
      setBackedUp(true);
      if (file) return update();
      setStatus('');
      setStep('confirm');
    } catch (failure) {
      fail(failure);
    }
  };
  const confirm = async (file: File | undefined) => {
    if (!file || !saved.current || saved.current.confirmed) return;
    setError('');
    setStatus(tr('Checking the backup…'));
    setStep('working');
    try {
      if ((await sha256OfBlob(file)) !== saved.current.sha256)
        throw new Error(
          tr('That file is not the backup just saved. Choose {name} from your downloads.', {
            name: backupFileName(sessionSlug),
          }),
        );
    } catch (failure) {
      if (!open.current) return;
      setStep('confirm');
      setError(message(failure));
      return;
    }
    if (!open.current || saved.current.confirmed) return;
    saved.current.confirmed = true;
    return update();
  };

  const workerName = workerNameOf(workerUrl);
  const back = direction === 'back';
  const working = step === 'working';
  return (
    <Modal
      isOpen
      backdrop="static"
      keyboard={false}
      labelledBy="ce-worker-upgrade-title"
      contentClassName={dialogStyles.dialog}
    >
      <ModalBody data-testid="ce-worker-upgrade-dialog">
        <h2 id="ce-worker-upgrade-title">
          {back
            ? tr('Take the Worker back to {release}', { release: target.release })
            : tr('Update the Worker to {release}', { release: target.release })}
        </h2>
        {step === 'ready' && (
          <>
            <p>
              {tr(
                'Only the Worker’s code is replaced. Answers, context, settings, groups, sign-ins and keys stay where they are.',
              )}{' '}
              <FontAwesomeIcon icon={faQuestionCircle} id="ce-worker-upgrade-steps-tip" tabIndex={0} />
              <CETooltip placement="right" trigger="hover focus click" target="ce-worker-upgrade-steps-tip">
                {tr(
                  'First a backup of the session is downloaded and checked. After the update the session is read again and compared with it. The swap takes a few seconds; an answer sent in that moment may need sending again.',
                )}
              </CETooltip>
            </p>
            {!back && changes.length > 0 && (
              <details>
                <summary>{tr('What changes')}</summary>
                {changes.map((note) => (
                  <div key={note.release}>
                    <strong>{note.release}</strong>
                    <ul>
                      {note.changes.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </details>
            )}
            {!back && earlier && (
              <p>
                {tr('This Worker is older than this list.')}{' '}
                <a href={buildPublicRepoBlobUrl('CHANGELOG.md')} target="_blank" rel="noreferrer">
                  {tr('Earlier changes')}
                </a>
              </p>
            )}
            {workerName && (
              <>
                <a
                  style={{ textDecoration: 'underline' }}
                  href={buildCloudflareWorkerKeyTemplateUrl({ workerName, access: 'edit' })}
                  target="_blank"
                  rel="noreferrer"
                >
                  {tr('Create edit token')}
                </a>
                <WorkerTokenScope worker={workerName} update />
              </>
            )}
            <label htmlFor="ce-worker-upgrade-token">
              {tr('Cloudflare API token')}{' '}
              <FontAwesomeIcon icon={faQuestionCircle} id="ce-worker-upgrade-token-tip" tabIndex={0} />
            </label>
            <CETooltip placement="right" trigger="hover focus click" target="ce-worker-upgrade-token-tip">
              {tr(
                'Use a token with Editor access to this Worker. The Worker uses it for this update without saving it.',
              )}
            </CETooltip>
            <input
              id="ce-worker-upgrade-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            {accountAsked && (
              <>
                <label htmlFor="ce-worker-upgrade-account">
                  {tr('Cloudflare account ID')}{' '}
                  <FontAwesomeIcon icon={faQuestionCircle} id="ce-worker-upgrade-account-tip" tabIndex={0} />
                </label>
                <CETooltip placement="right" trigger="hover focus click" target="ce-worker-upgrade-account-tip">
                  {tr(
                    'The 32-character Account ID that Cloudflare shows on the account’s overview page. It is needed when the token cannot list its accounts or reaches more than one.',
                  )}
                </CETooltip>
                <input
                  id="ce-worker-upgrade-account"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={accountIdWrong}
                  value={accountId}
                  onChange={(event) => setAccountId(event.target.value)}
                />
              </>
            )}
            <button
              type="button"
              className={dialogStyles.primary}
              disabled={!token.trim() || accountIdWrong}
              onClick={start}
            >
              {backedUp
                ? tr('Try again')
                : manual
                  ? tr('Download and check manually')
                  : back
                    ? tr('Back up and go back')
                    : tr('Back up and update')}
            </button>
            <button type="button" onClick={() => onClose(null)}>
              {tr('Cancel')}
            </button>
          </>
        )}
        {step === 'confirm' && (
          <>
            <p>
              {tr('Choose the backup you just downloaded, {name}. Selecting the matching file starts the update.', {
                name: backupFileName(sessionSlug),
              })}
            </p>
            <label htmlFor="ce-worker-upgrade-file">{tr('Saved backup file')}</label>
            <input
              id="ce-worker-upgrade-file"
              type="file"
              accept=".jsonl"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void confirm(file);
              }}
            />
            <button type="button" onClick={() => saveBackupFile(saved.current!.pages, sessionSlug)}>
              {tr('Save it again')}
            </button>
            <button type="button" onClick={() => onClose(null)}>
              {tr('Cancel')}
            </button>
          </>
        )}
        {working && <p role="status">{status}</p>}
        {step === 'done' && (
          <>
            <p>{tr('The Worker now runs {release}.', { release: target.release })}</p>
            {differences?.length === 0 && (
              <p>{tr('The session holds the same answers, context, groups and settings as the backup.')}</p>
            )}
            {!!differences?.length && (
              <>
                <p>
                  {tr(
                    'The session differs from the backup taken before the update. New activity during the update explains a rise; anything else needs a look.',
                  )}
                </p>
                <ul>
                  {differences.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            )}
            <button
              type="button"
              className={dialogStyles.primary}
              onClick={() => onClose({ release: target.release, bundle: updated })}
            >
              {tr('Close')}
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </ModalBody>
    </Modal>
  );
};
export default AdminWorkerUpgradeDialog;
