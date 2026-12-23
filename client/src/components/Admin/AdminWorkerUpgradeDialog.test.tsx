import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { copyText } from '../../utilities/ui/copyText';
import AdminWorkerUpgradeDialog from './AdminWorkerUpgradeDialog';
import { checkBackup, saveBackupFile, type BackupSummary } from '../../utilities/worker/sessionBackupArchive';

jest.mock('../../utilities/ui/copyText', () => ({
  copyText: jest.fn(async () => true),
}));
jest.mock('../Shared/CETooltip', () => () => null);
jest.mock('../../utilities/worker/sessionBackupArchive', () => ({
  ...jest.requireActual<typeof import('../../utilities/worker/sessionBackupArchive')>(
    '../../utilities/worker/sessionBackupArchive',
  ),
  checkBackup: jest.fn(),
  saveBackupFile: jest.fn(),
  // The saved backup hashes as "saved"; a chosen file hashes as its own name.
  sha256OfBlob: jest.fn(async (blob: Blob) => (blob instanceof File ? blob.name : 'saved')),
}));

const SLUG = 'town-hall';
const NEW_BUNDLE = 'b'.repeat(64);
const summary = (responses = 2): BackupSummary => ({
  records: { responses },
  items: responses,
  owners: 1,
  hidden: 0,
  bytes: 10,
  chats: 0,
  settingsDigest: 'settings-1',
  contentDigest: 'content-1',
});
const page = {
  ok: true,
  archiveId: 'archive-1',
  pageNumber: 0,
  nextCursor: '',
  entries: [],
  manifest: {
    type: 'ce_session_backup',
    version: 1,
    sessionSlug: SLUG,
    sessionId: `0x${'1'.repeat(32)}`,
    complete: true,
  },
};
const refusal = (reason: string, text: string, more = {}) =>
  Object.assign(new Error(text), { status: 409, reason, ...more });

// A stand-in for the Worker's admin routes: `update` answers a dry run and the update itself.
const setup = (
  update: (body: Record<string, unknown>) => unknown = () => ({ ok: true, bundle: NEW_BUNDLE }),
  exportPage: () => unknown = () => page,
  fetchImpl: typeof fetch = async () => new Response(JSON.stringify({ bundle: NEW_BUNDLE, release: '1.3.0' })),
  wait: (ms: number) => Promise<void> = async () => {},
) => {
  const calls: { action: string; body: Record<string, unknown> }[] = [];
  const postSignedRequest = jest.fn(async ({ action, body }: { action: string; body: Record<string, unknown> }) => {
    calls.push({ action, body });
    return { data: action === 'update-worker' ? await update(body) : await exportPage() };
  });
  const onClose = jest.fn();
  const { unmount } = render(
    <AdminWorkerUpgradeDialog
      workerUrl="https://ce-town-hall.example.workers.dev"
      sessionSlug={SLUG}
      target={{
        release: '1.3.0',
        bundleUrl: 'https://releases.test/r/sessionCorsWorker.bundle.js',
        bundleManifestUrl: 'https://releases.test/r/worker-release-manifest.json',
      }}
      direction="update"
      fromBundle={'a'.repeat(64)}
      changes={[{ release: '1.3.0', date: '2026-01-01', canGoBack: true, changes: ['Answers save faster.'] }]}
      earlier={false}
      postSignedRequest={postSignedRequest}
      onClose={onClose}
      fetchImpl={fetchImpl}
      wait={wait}
    />,
  );
  const uploads = () => calls.filter(({ action, body }) => action === 'update-worker' && !body.dryRun);
  const exports = () => calls.filter(({ action }) => action === 'export-session-backup');
  return { calls, uploads, exports, onClose, unmount };
};
const setupWith = setup;
const begin = () => {
  fireEvent.change(screen.getByLabelText(/Cloudflare API token/), { target: { value: 'token-1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Back up and update' }));
};
const choose = async (name: string) => {
  const input = await screen.findByLabelText('Saved backup file');
  expect(screen.getByText(/Selecting the matching file starts/)).toBeVisible();
  fireEvent.change(input, { target: { files: [new File(['x'], name)] } });
};

beforeEach(() => {
  jest.mocked(checkBackup).mockReset().mockResolvedValue(summary());
  jest.mocked(saveBackupFile).mockClear();
});

test('keeps release history optional and offers an edit token named for this Worker', async () => {
  const { calls } = setup();
  const changes = screen.getByText('Answers save faster.');
  expect(changes).not.toBeVisible();
  const link = screen.getByRole('link', { name: 'Create edit token' });
  const url = new URL(link.getAttribute('href') || '');
  expect(url.origin).toBe('https://dash.cloudflare.com');
  expect(url.searchParams.get('name')).toContain('updateWorker-ce-town-hall-');
  expect(url.searchParams.get('permissionGroupKeys')).toBe('[]');
  expect(screen.getByText(/Start from scratch.*Specified Workers/)).toBeVisible();
  expect(screen.getByText(/Editor.*7 days/)).toBeVisible();
  expect(screen.getByText('ce-town-hall')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Copy Worker name' }));
  expect(copyText).toHaveBeenCalledWith('ce-town-hall');
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Back up and update' })).toBeDisabled();
  fireEvent.click(screen.getByText('What changes'));
  expect(changes).toBeVisible();
  expect(calls).toHaveLength(0);
});

test('an update checks the token, backs up, updates, then compares the session with the backup', async () => {
  const { calls, uploads, onClose } = setup();
  expect(screen.getByText('Answers save faster.')).toBeInTheDocument();
  begin();
  await choose('saved');
  expect(await screen.findByText('The Worker now runs 1.3.0.')).toBeInTheDocument();
  expect(screen.getByText(/holds the same answers/)).toBeInTheDocument();
  expect(calls.map(({ action, body }) => (body.dryRun ? 'dry-run' : action))).toEqual([
    'dry-run',
    'export-session-backup',
    'update-worker',
    'export-session-backup',
  ]);
  expect(saveBackupFile).toHaveBeenCalledTimes(1);
  expect(uploads()[0].body).toMatchObject({
    sessionSlug: SLUG,
    cloudflareApiToken: 'token-1',
    bundleUrl: 'https://releases.test/r/sessionCorsWorker.bundle.js',
    fromBundleSha256: 'a'.repeat(64),
  });
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledWith({ release: '1.3.0', bundle: NEW_BUNDLE });
});

test('a wrong token is found before any backup is taken', async () => {
  const { exports, uploads } = setup(() => {
    throw refusal('update_token_rejected', 'Cloudflare did not accept this token.');
  });
  begin();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Cloudflare did not accept this token. The old Worker is still running; nothing was changed.',
  );
  expect(exports()).toHaveLength(0);
  expect(uploads()).toHaveLength(0);
});

test('the account ID is asked for only when the Worker cannot tell the account, and is then sent', async () => {
  const ACCOUNT = 'C'.repeat(32);
  const { calls } = setup((body) => {
    if (!body.accountId) throw refusal('update_account_unresolved', 'Give the Cloudflare account ID.');
    return { ok: true, bundle: NEW_BUNDLE };
  });
  expect(screen.queryByLabelText(/Cloudflare account ID/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Cloudflare API token/), { target: { value: 'narrow-token' } });
  fireEvent.click(screen.getByRole('button', { name: 'Back up and update' }));
  const field = await screen.findByLabelText(/Cloudflare account ID/);
  expect(screen.getByText(/Give the Cloudflare account ID/)).toBeInTheDocument();
  expect(checkBackup).not.toHaveBeenCalled();
  // Something that is not an account ID is not sent.
  fireEvent.change(field, { target: { value: 'my account' } });
  expect(screen.getByRole('button', { name: 'Back up and update' })).toBeDisabled();
  fireEvent.change(field, { target: { value: ` ${ACCOUNT} ` } });
  fireEvent.click(screen.getByRole('button', { name: 'Back up and update' }));
  await screen.findByLabelText('Saved backup file');
  expect(calls[1].body).toMatchObject({ dryRun: true, accountId: ACCOUNT.toLowerCase() });
});

test('a Worker that is already current is left alone', async () => {
  const { exports, uploads } = setup(() => {
    throw refusal('update_already_current', 'This Worker already runs that release.');
  });
  begin();
  expect(await screen.findByRole('alert')).toHaveTextContent(/^This Worker already runs that release\.$/);
  expect(exports()).toHaveLength(0);
  expect(uploads()).toHaveLength(0);
});

test('a backup that fails its check stops the update', async () => {
  jest.mocked(checkBackup).mockRejectedValue(new Error('The backup failed its check: a stored item is damaged.'));
  const { uploads } = setup();
  begin();
  expect(await screen.findByRole('alert')).toHaveTextContent(/a stored item is damaged/);
  expect(saveBackupFile).not.toHaveBeenCalled();
  expect(uploads()).toHaveLength(0);
});

test('a backup that cannot be downloaded stops the update', async () => {
  const { uploads } = setup(undefined, () => {
    throw Object.assign(new Error('Sign in as a session admin.'), { status: 403 });
  });
  begin();
  expect(await screen.findByRole('alert')).toHaveTextContent('Sign in as a session admin.');
  expect(saveBackupFile).not.toHaveBeenCalled();
  expect(uploads()).toHaveLength(0);
});

test('the update waits until the saved backup file is chosen, and refuses any other file', async () => {
  const { uploads } = setup();
  begin();
  await choose('another-file');
  expect(await screen.findByRole('alert')).toHaveTextContent(/not the backup just saved/);
  expect(uploads()).toHaveLength(0);
  await choose('saved');
  await waitFor(() => expect(uploads()).toHaveLength(1));
});

test('a failed upload says the old Worker is still running and can be tried again without a new backup', async () => {
  let attempts = 0;
  const { uploads, exports } = setup((body) => {
    if (body.dryRun) return { ok: true, ready: true };
    attempts += 1;
    if (attempts === 1) throw refusal('update_upload_failed', 'Cloudflare did not take the upload.', { status: 502 });
    return { ok: true, bundle: NEW_BUNDLE };
  });
  begin();
  await choose('saved');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Cloudflare did not take the upload. The old Worker is still running; nothing was changed.',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('The Worker now runs 1.3.0.')).toBeInTheDocument();
  expect(uploads()).toHaveLength(2);
  expect(exports()).toHaveLength(2);
});

test('distinguishes an accepted upload from a version that could not be confirmed', async () => {
  const poll = jest.fn(async () => new Response(JSON.stringify({ bundle: 'old' })));
  poll.mockResolvedValueOnce(new Response(JSON.stringify({ bundle: NEW_BUNDLE }), { status: 503 }));
  const { exports, onClose, uploads } = setup(undefined, undefined, poll);
  begin();
  await choose('saved');
  await waitFor(() => expect(poll).toHaveBeenCalledTimes(10));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The update was accepted. Reload this page to check which Worker version is running.',
  );
  expect(screen.queryByText(/No reply/)).not.toBeInTheDocument();
  expect(uploads()).toHaveLength(1);
  expect(screen.queryByText(/now runs/)).not.toBeInTheDocument();
  expect(exports()).toHaveLength(1);
  expect(onClose).not.toHaveBeenCalled();
});

test('a delayed rate-limit retry cannot reuse the token after closing', async () => {
  let resume!: () => void;
  const { calls, unmount } = setup(
    () => {
      throw { status: 429 };
    },
    undefined,
    undefined,
    () =>
      new Promise<void>((resolve) => {
        resume = resolve;
      }),
  );
  begin();
  await waitFor(() => expect(resume).toBeDefined());
  unmount();
  await act(async () => resume());
  expect(calls).toHaveLength(1);
});

test.each(['connection lost', Object.freeze(new Error('connection lost'))])(
  'a non-mutable upload error still leaves the outcome uncertain',
  async (error) => {
    setup((body) => {
      if (body.dryRun) return { ok: true };
      throw error;
    });
    begin();
    await choose('saved');
    expect(await screen.findByRole('alert')).toHaveTextContent(/may still have gone through/);
  },
);

test('a lost reply to the upload says the update may have gone through', async () => {
  setup((body) => {
    if (body.dryRun) return { ok: true, ready: true };
    throw Object.assign(new Error('Failed to fetch'), { noResponse: true });
  });
  begin();
  await choose('saved');
  expect(await screen.findByRole('alert')).toHaveTextContent(/may still have gone through/);
});

test('differences between the backup and the session after the update are listed', async () => {
  jest.mocked(checkBackup).mockResolvedValueOnce(summary(2)).mockResolvedValueOnce(summary(1));
  setup();
  begin();
  await choose('saved');
  expect(await screen.findByText('responses: 2 before, 1 after')).toBeInTheDocument();
  expect(screen.queryByText(/holds the same answers/)).not.toBeInTheDocument();
});

test('a retry after a lost reply finds the release in place and goes on to the check', async () => {
  let attempts = 0;
  const { uploads, exports, onClose } = setup((body) => {
    if (body.dryRun) return { ok: true, ready: true };
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error('Failed to fetch'), { noResponse: true });
    throw refusal('update_already_current', 'This Worker already runs that release.');
  });
  begin();
  await choose('saved');
  expect(await screen.findByRole('alert')).toHaveTextContent(/may still have gone through/);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('The Worker now runs 1.3.0.')).toBeInTheDocument();
  expect(screen.getByText(/holds the same answers/)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(uploads()).toHaveLength(2);
  expect(exports()).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledWith({ release: '1.3.0', bundle: NEW_BUNDLE });
});

test('an outcome Cloudflare has not confirmed, or one it undid, is not called "nothing changed"', async () => {
  for (const [reason, text, expected] of [
    ['update_unconfirmed', 'Cloudflare has not confirmed the update.', /^Cloudflare has not confirmed the update\.$/],
    [
      'update_bindings_lost',
      'Roll back to version v1 in Cloudflare now.',
      /^Roll back to version v1 in Cloudflare now\.$/,
    ],
    ['update_rolled_back', 'The previous version was put back.', /^The previous version was put back\.$/],
  ] as const) {
    const { unmount } = setupWith((body) => {
      if (body.dryRun) return { ok: true, ready: true };
      throw refusal(reason, text, { status: 502 });
    });
    begin();
    await choose('saved');
    expect(await screen.findByRole('alert')).toHaveTextContent(expected);
    unmount();
  }
});

test('a save that fails leaves nothing to reuse: the next try backs up and asks for the file again', async () => {
  jest.mocked(saveBackupFile).mockImplementationOnce(() => {
    throw new Error('The file could not be saved.');
  });
  const { uploads, exports } = setup();
  begin();
  expect(await screen.findByRole('alert')).toHaveTextContent('The file could not be saved.');
  fireEvent.click(screen.getByRole('button', { name: 'Back up and update' }));
  await screen.findByLabelText('Saved backup file');
  expect(uploads()).toHaveLength(0);
  expect(exports()).toHaveLength(2);
});

describe('saving the backup directly to a file', () => {
  const picker = () => {
    const writer = {
      write: jest.fn(async (_blob: Blob) => {}),
      close: jest.fn(async () => {}),
      abort: jest.fn(async () => {}),
    };
    const handle = {
      createWritable: jest.fn(async () => writer),
      getFile: jest
        .fn(async () => new File([JSON.stringify(page) + '\n'], 'saved'))
        .mockResolvedValueOnce(new File([], 'new.jsonl')),
    };
    const pick = jest.fn(async (_options: { suggestedName: string }) => handle);
    Object.defineProperty(window, 'showSaveFilePicker', { value: pick, configurable: true });
    return { pick, handle, writer };
  };

  afterEach(() => {
    Reflect.deleteProperty(window, 'showSaveFilePicker');
  });

  test('opens Save during the click and reads the closed file before replacing the Worker once', async () => {
    const { pick, handle, writer } = picker();
    const { uploads, calls } = setup();
    begin();
    expect(pick).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: expect.stringMatching(/^town-hall-backup-.*\.jsonl$/) }),
    );
    expect(calls).toHaveLength(0);
    await screen.findByText(/holds the same answers/);
    expect(writer.write).toHaveBeenCalledWith(expect.any(Blob));
    expect(writer.write.mock.calls[0][0].size).toBe(new Blob([JSON.stringify(page) + '\n']).size);
    expect(writer.close).toHaveBeenCalledTimes(1);
    expect(handle.getFile).toHaveBeenCalledTimes(2);
    expect(handle.getFile.mock.invocationCallOrder[1]).toBeGreaterThan(writer.close.mock.invocationCallOrder[0]);
    expect(calls.map(({ action, body }) => (body.dryRun ? 'dry-run' : action))).toEqual([
      'dry-run',
      'export-session-backup',
      'update-worker',
      'export-session-backup',
    ]);
    expect(uploads()).toHaveLength(1);
    expect(saveBackupFile).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Saved backup file')).not.toBeInTheDocument();
  });

  test('cancelling Save makes no request and leaves the token available to try again', async () => {
    const { pick } = picker();
    pick.mockRejectedValueOnce(new DOMException('', 'AbortError'));
    const { calls } = setup();
    begin();
    await screen.findByRole('button', { name: 'Back up and update' });
    expect(screen.getByLabelText(/Cloudflare API token/)).toHaveValue('token-1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(calls).toHaveLength(0);
    expect(saveBackupFile).not.toHaveBeenCalled();
  });

  test('never overwrites an existing backup', async () => {
    const { handle } = picker();
    handle.getFile.mockReset().mockResolvedValue(new File(['old'], 'previous.jsonl'));
    const { uploads } = setup();
    begin();
    expect(await screen.findByRole('alert')).toHaveTextContent(/new file/i);
    expect(handle.createWritable).not.toHaveBeenCalled();
    expect(uploads()).toHaveLength(0);
  });

  test.each(['picker', 'write', 'close', 'read', 'mismatch'])(
    'a failed %s leaves the Worker alone and offers the manual check',
    async (stage) => {
      const { pick, handle, writer } = picker();
      const failure = new Error('disk error');
      if (stage === 'picker') pick.mockRejectedValueOnce(failure);
      if (stage === 'write') writer.write.mockRejectedValueOnce(failure);
      if (stage === 'close') writer.close.mockRejectedValueOnce(failure);
      if (stage === 'read') handle.getFile.mockRejectedValue(failure);
      if (stage === 'mismatch') handle.getFile.mockResolvedValue(new File([JSON.stringify(page) + '\n'], 'damaged'));
      const { uploads } = setup();
      begin();
      expect(await screen.findByRole('alert')).toHaveTextContent(/backup/i);
      expect(uploads()).toHaveLength(0);
      if (stage === 'write') expect(writer.abort).toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Download and check manually' }));
      await screen.findByLabelText('Saved backup file');
      expect(uploads()).toHaveLength(0);
      expect(pick).toHaveBeenCalledTimes(1);
      await choose('saved');
      await screen.findByText(/holds the same answers/);
      expect(uploads()).toHaveLength(1);
    },
  );

  test('reuses the empty destination if Cloudflare asks for the hosting account ID', async () => {
    const { pick, writer } = picker();
    const { uploads } = setup((body) => {
      if (!body.accountId) throw refusal('update_account_unresolved', 'Give the Cloudflare account ID.');
      return { ok: true, bundle: NEW_BUNDLE };
    });
    begin();
    const field = await screen.findByLabelText(/Cloudflare account ID/);
    expect(writer.write).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'b'.repeat(32) } });
    fireEvent.click(screen.getByRole('button', { name: 'Back up and update' }));
    await screen.findByText(/holds the same answers/);
    expect(pick).toHaveBeenCalledTimes(1);
    expect(uploads()).toHaveLength(1);
  });

  test('an invalid export is never written to the chosen file', async () => {
    const { handle } = picker();
    jest.mocked(checkBackup).mockRejectedValueOnce(new Error('Session changed'));
    const { uploads } = setup();
    begin();
    expect(await screen.findByRole('alert')).toHaveTextContent('Session changed');
    expect(handle.createWritable).not.toHaveBeenCalled();
    expect(uploads()).toHaveLength(0);
  });

  test('closing during readback prevents the update', async () => {
    const { handle } = picker();
    let finish!: (file: File) => void;
    handle.getFile.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { uploads, unmount } = setup();
    begin();
    await waitFor(() => expect(finish).toBeDefined());
    unmount();
    await act(async () => finish(new File([JSON.stringify(page) + '\n'], 'saved')));
    expect(uploads()).toHaveLength(0);
  });
});
