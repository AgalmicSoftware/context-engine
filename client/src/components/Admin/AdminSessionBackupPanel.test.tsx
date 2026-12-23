import { ReadableStream, TextDecoderStream } from 'node:stream/web';
import { TextEncoder } from 'node:util';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdminSessionBackupPanel from './AdminSessionBackupPanel';
import { postSignedAdminWorkerRequest } from '../../utilities/worker/signedAdminWorkerRequest';
import { readWorkerCapabilities } from '../../utilities/worker/workerCapabilities';
jest.mock('../../utilities/worker/workerCapabilities', () => ({
  ...jest.requireActual<typeof import('../../utilities/worker/workerCapabilities')>(
    '../../utilities/worker/workerCapabilities',
  ),
  readWorkerCapabilities: jest.fn(),
}));

const page = (pageNumber: number, complete = false) => ({
  ok: true,
  pageNumber,
  archiveId: 'fixture',
  nextCursor: complete ? '' : `cursor-${pageNumber + 1}`,
  manifest: {
    type: 'ce_session_backup',
    version: 1,
    sessionSlug: 'sample',
    sessionId: `0x${'3'.repeat(32)}`,
    complete,
  },
  entries: [],
});
const props = { workerUrl: 'https://backup.test', sessionSlug: 'sample', account: '0xadmin', canAdminWorker: true };
const chooseFile = async (pages: unknown[]) => {
  const file = new File([], 'sample.jsonl');
  const bytes = new TextEncoder().encode(pages.map((value) => JSON.stringify(value)).join('\r\n'));
  Object.defineProperty(file, 'text', {
    value: jest.fn(() => {
      throw new Error('Whole-file strings are forbidden.');
    }),
  });
  Object.defineProperty(file, 'stream', {
    value: jest.fn(() => {
      let offset = 0;
      return new ReadableStream({
        pull(controller) {
          if (offset === bytes.length) {
            controller.close();
            return;
          }
          controller.enqueue(bytes.slice(offset, offset + 37));
          offset = Math.min(bytes.length, offset + 37);
        },
      });
    }),
  });
  const input = await screen.findByLabelText('Backup file');
  await act(async () => fireEvent.change(input, { target: { files: [file] } }));
  return file;
};
beforeEach(() => {
  Object.defineProperty(globalThis, 'TextDecoderStream', { configurable: true, value: TextDecoderStream });
  jest.mocked(readWorkerCapabilities).mockResolvedValue({ legacy: false, features: ['session_backup_v1'] });
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: jest.fn(() => 'blob:backup') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

test('hides backup actions on Workers without the capability', async () => {
  jest.mocked(readWorkerCapabilities).mockResolvedValue({ legacy: true, features: [] });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={jest.fn()} />);
  await waitFor(() => expect(readWorkerCapabilities).toHaveBeenCalled());
  expect(screen.queryByText('Backup & restore')).not.toBeInTheDocument();
});

test('downloads all pages and resumes after a lost export reply', async () => {
  const post = jest
    .fn()
    .mockResolvedValueOnce({ data: page(0) })
    .mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce({ data: page(1, true) });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Download backup' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Resume download' }));
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[2][0].body.cursor).toBe('cursor-1');
  expect(screen.getByRole('status')).toHaveTextContent('Downloaded 2 pages');
});

test('restore help explains a fresh target without selecting the option or changing the session', async () => {
  const post = jest.fn();
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  const option = await screen.findByRole('checkbox', { name: /Adopt the backup session ID/ });
  expect(screen.getByText(/Updates keep your session in place.*new Worker.*slug and recovery key/)).toBeVisible();
  expect(
    screen.queryByText(/empty target session|Abandoning an unfinished restore|Archives exclude/),
  ).not.toBeInTheDocument();
  const downloadHelp = screen.getByRole('button', { name: 'About Download backup' });
  fireEvent.focus(downloadHelp);
  expect(await screen.findByText(/Archives exclude agent credentials/)).toBeVisible();
  fireEvent.blur(downloadHelp);
  expect(screen.queryByText(/keeps the original session ID/)).not.toBeInTheDocument();
  const hint = screen.getByRole('button', { name: 'About Session ID' });
  fireEvent.click(hint);
  expect(await screen.findByText(/keeps the original session ID/)).toBeVisible();
  expect(option).not.toBeChecked();
  expect(post).not.toHaveBeenCalled();
});

test('an occupied destination points to restore status or a new Worker, never clearing this one', async () => {
  const post = jest.fn().mockRejectedValue(
    Object.assign(new Error('Restore requires an empty target session.'), {
      reason: 'backup_target_not_empty',
    }),
  );
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([page(0, true)]);
  fireEvent.click(await screen.findByRole('button', { name: 'Restore from backup' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This Worker already has data. Check restore status or use a new Worker.',
  );
  expect(screen.queryByText(/Restoring page/)).not.toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('ce-admin-backup-abandon')).not.toBeInTheDocument();
});

test('an initial restore waits for explicit session ID adoption, including with help closed', async () => {
  const post = jest.fn().mockResolvedValue({
    data: { ok: true, complete: true, counts: { written: 1, skipped: 0, conflicts: 0 } },
  });
  render(<AdminSessionBackupPanel {...props} freshDeployment canAdminWorker={false} postSignedRequest={post} />);
  await chooseFile([page(0, true)]);
  const option = screen.getByRole('checkbox', { name: /Adopt the backup session ID.*Required/ });
  const restore = screen.getByTestId('ce-admin-backup-restore');
  expect(option).toBeRequired();
  expect(option).not.toBeChecked();
  expect(restore).toBeDisabled();
  fireEvent.click(restore);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(option);
  expect(restore).toBeEnabled();
  fireEvent.click(restore);
  await screen.findByText(/Restore complete/);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][0].body.adoptSessionId).toBe(true);
});

test('imports every page with identity adoption and reports conflicts', async () => {
  const post = jest
    .fn()
    .mockResolvedValueOnce({ data: { ok: true, complete: false, counts: { written: 2, skipped: 0, conflicts: 0 } } })
    .mockResolvedValueOnce({
      data: {
        ok: true,
        complete: false,
        counts: { written: 2, skipped: 1, conflicts: 1 },
        conflicts: ['ce-storage:sample:responses:fixture'],
      },
    });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([page(0), page(1, true)]);
  fireEvent.click(screen.getByLabelText(/Adopt the backup session ID/));
  fireEvent.click(await screen.findByRole('button', { name: 'Restore from backup' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[0][0].body.adoptSessionId).toBe(true);
  expect(post.mock.calls[0][0].body.sessionId).toBe(page(0).manifest.sessionId);
  expect(await screen.findByRole('alert')).toHaveTextContent('1 conflict');
  expect(screen.getByRole('alert')).toHaveTextContent('Abandon this restore to remove its imported data');
  expect(screen.queryByText('Restore complete.')).not.toBeInTheDocument();
});

test('restores an archive of a session that keeps answers in its coordinator, and refuses a later version', async () => {
  const versioned = (version: number, pageNumber: number, complete = false) => {
    const base = page(pageNumber, complete);
    return { ...base, manifest: { ...base.manifest, version, answerStore: 'coordinator-v1' } };
  };
  const post = jest
    .fn()
    .mockResolvedValue({ data: { ok: true, complete: false, counts: { written: 1, skipped: 0, conflicts: 0 } } });
  const view = render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([versioned(2, 0), versioned(2, 1, true)]);
  fireEvent.click(screen.getByLabelText(/Adopt the backup session ID/));
  fireEvent.click(await screen.findByRole('button', { name: 'Restore from backup' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[0][0].body.page.manifest).toMatchObject({ version: 2, answerStore: 'coordinator-v1' });
  view.unmount();

  const later = jest.fn();
  render(<AdminSessionBackupPanel {...props} postSignedRequest={later} />);
  await chooseFile([versioned(3, 0, true)]);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(later).not.toHaveBeenCalled();
});

test('rejects a partial or out-of-order file before signing any import', async () => {
  const post = jest.fn();
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([page(1, true)]);
  expect(await screen.findByRole('alert')).toHaveTextContent(/complete backup in page order/i);
  expect(post).not.toHaveBeenCalled();
});

test('waits for the nonce rate limit and resumes the same export page', async () => {
  jest.useFakeTimers();
  try {
    const post = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('Limited'), { status: 429 }))
      .mockResolvedValueOnce({ data: page(0, true) });
    render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download backup' }));
    await screen.findByText(/Resuming in one minute/);
    await act(async () => jest.advanceTimersByTimeAsync(61_000));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0][0]).toEqual(post.mock.calls[1][0]);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('leaving the session prevents a late export reply from downloading a file', async () => {
  let finish: () => void = () => {};
  const post = jest.fn(
    () =>
      new Promise<{ data: unknown }>((resolve) => {
        finish = () => resolve({ data: page(0, true) });
      }),
  );
  const view = render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Download backup' }));
  view.unmount();
  await act(async () => finish());
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

test('recovery export asks for confirmation and signs it, then hides the key after dismissal', async () => {
  jest
    .mocked(readWorkerCapabilities)
    .mockResolvedValue({ legacy: false, features: ['session_backup_v1', 'recovery_key_export'] });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const post = jest
    .fn()
    .mockResolvedValue({ data: { ok: true, recoveryKey: 'a'.repeat(64), fingerprint: 'b'.repeat(64) } });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Show recovery key' }));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Show recovery key' }));
  expect(await screen.findByLabelText('Recovery key', { selector: 'input' })).toHaveAttribute('type', 'password');
  expect(screen.queryByText('The Worker uses a generated recovery key.')).not.toBeInTheDocument();
  expect(post).toHaveBeenCalledWith({
    action: 'export-recovery-key',
    path: '/admin/export-recovery-key',
    body: { sessionSlug: 'sample', confirm: 'export-recovery-key' },
  });
  fireEvent.click(screen.getByRole('button', { name: "I've saved it" }));
  await waitFor(() => expect(screen.queryByLabelText('Recovery key', { selector: 'input' })).not.toBeInTheDocument());
  expect(confirm).toHaveBeenCalledTimes(2);
});

test('hides key export when the Worker advertises backup without deployment key custody', async () => {
  render(<AdminSessionBackupPanel {...props} postSignedRequest={jest.fn()} />);
  expect(await screen.findByRole('button', { name: 'Download backup' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Show recovery key' })).not.toBeInTheDocument();
});

test.each([{ sessionSlug: 'other' }, { workerUrl: 'https://other.test' }, { account: 'other' }])(
  'drops a selected restore file when the target changes to %j',
  async (next) => {
    const post = jest.fn();
    const view = render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
    await chooseFile([page(0, true)]);
    expect(screen.getByTestId('ce-admin-backup-restore')).toBeEnabled();
    view.rerender(<AdminSessionBackupPanel {...props} {...next} postSignedRequest={post} />);
    expect(await screen.findByTestId('ce-admin-backup-restore')).toBeDisabled();
    expect(screen.queryByText(/Ready to restore/)).not.toBeInTheDocument();
  },
);

test('abandonment is bounded per click even when the Worker never completes', async () => {
  let calls = 0;
  const post = jest.fn(async ({ action }) => {
    if (action === 'session-backup-status')
      return { data: { ok: true, restore: { archiveId: 'unfinished', canAbandon: true } } };
    return { data: { ok: true, complete: ++calls > 8 } };
  });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  fireEvent.click(await screen.findByTestId('ce-admin-backup-status'));
  const abandon = await screen.findByTestId('ce-admin-backup-abandon');
  await act(async () => void fireEvent.click(abandon));
  expect(calls).toBe(8);
  expect(abandon).toBeEnabled();
  fireEvent.click(abandon);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Restore abandoned'));
});

test('offers abandonment after the Worker reports an unfinished restore', async () => {
  const post = jest
    .fn()
    .mockResolvedValueOnce({
      data: { ok: true, restore: { archiveId: 'unfinished', inProgress: true, canAbandon: true } },
    })
    .mockResolvedValueOnce({ data: { ok: true, complete: true } });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check restore status' }));
  const abandon = await screen.findByRole('button', { name: 'Abandon restore' });
  expect(screen.getByText(/Abandoning an unfinished restore removes all data it imported/)).toBeVisible();
  fireEvent.click(abandon);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Restore abandoned'));
  expect(screen.getByRole('status')).toHaveTextContent('All data written by this restore was removed');
  expect(screen.queryByText(/Abandoning an unfinished restore/)).not.toBeInTheDocument();
  expect(post.mock.calls[1][0].action).toBe('abandon-session-backup');
  expect(post.mock.calls[1][0].body.archiveId).toBe('unfinished');
  expect(screen.queryByRole('button', { name: 'Abandon restore' })).not.toBeInTheDocument();
});

const committed = { archiveId: 'fixture', inProgress: true, canAbandon: false, cleaning: true };
const complete = { data: { ok: true, restore: null, counts: { written: 40, skipped: 0 } } };

test('after reload, checking a committed restore finishes cleanup without replaying a selected archive', async () => {
  const post = jest
    .fn()
    .mockResolvedValueOnce({ data: { ok: true, restore: committed } })
    .mockResolvedValueOnce({ data: { ok: true, restore: committed } })
    .mockResolvedValueOnce(complete);
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([{ ...page(0, true), archiveId: 'different' }]);
  fireEvent.click(await screen.findByRole('button', { name: 'Check restore status' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Restore complete. 40 written'));
  expect(post.mock.calls.map(([request]) => request.action)).toEqual(Array(3).fill('session-backup-status'));
  expect(screen.queryByRole('button', { name: 'Abandon restore' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Restore from backup' })).toBeDisabled();
});

test('reselecting a committed archive after reload switches to cleanup only when the Worker confirms it', async () => {
  const post = jest
    .fn()
    .mockRejectedValueOnce(Object.assign(new Error('Other archive'), { reason: 'backup_restore_in_progress' }))
    .mockRejectedValueOnce(Object.assign(new Error('Finish cleanup'), { reason: 'backup_restore_committed' }))
    .mockResolvedValueOnce(complete);
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([{ ...page(0, true), archiveId: 'different' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Restore from backup' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Other archive');
  expect(post).toHaveBeenCalledTimes(1);

  await chooseFile([page(0), page(1, true)]);
  fireEvent.click(screen.getByRole('button', { name: 'Restore from backup' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Restore complete. 40 written'));
  expect(post.mock.calls[2][0].action).toBe('session-backup-status');
  expect(post).toHaveBeenCalledTimes(3);
});

test('a Worker that sends no counts for a finished restore still ends it, with the last page’s counts', async () => {
  // Workers before 0.9.63 answer a finished restore with `restore: null` alone.
  const finished = { data: { ok: true, restore: null } };
  const post = jest
    .fn()
    .mockResolvedValueOnce({
      data: { ok: true, pageComplete: true, counts: { written: 12, skipped: 3 }, restore: committed },
    })
    .mockResolvedValueOnce({ data: { ok: true, restore: committed } })
    .mockResolvedValueOnce(finished);
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([page(0), page(1, true)]);
  fireEvent.click(screen.getByRole('button', { name: 'Restore from backup' }));
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('Restore complete. 12 written, 3 already present.'),
  );
  expect(post.mock.calls.map(([request]) => request.action)).toEqual([
    'import-session-backup',
    'session-backup-status',
    'session-backup-status',
  ]);
  // Nothing is left to resume: the archive is let go and the page count is back at none.
  expect(screen.queryByRole('button', { name: 'Resume restore' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Restore from backup' })).toBeDisabled();
});

test('after reload, a committed restore that an older Worker reports gone is finished, and one never seen is not', async () => {
  const finished = { data: { ok: true, restore: null } };
  const post = jest.fn().mockResolvedValueOnce({ data: { ok: true, restore: committed } });
  for (let batch = 1; batch < 8; batch++) post.mockResolvedValueOnce({ data: { ok: true, restore: committed } });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([page(0), page(1, true)]);
  fireEvent.click(await screen.findByRole('button', { name: 'Check restore status' }));
  const resume = await screen.findByRole('button', { name: 'Resume restore' });
  await waitFor(() => expect(resume).toBeEnabled());
  post.mockResolvedValueOnce(finished);
  fireEvent.click(resume);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('No unfinished restore.'));
  expect(screen.queryByRole('button', { name: 'Resume restore' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Restore from backup' })).toBeDisabled();

  // With no restore seen, the same reply leaves a chosen archive ready to restore.
  await chooseFile([page(0), page(1, true)]);
  post.mockResolvedValueOnce(finished);
  fireEvent.click(screen.getByRole('button', { name: 'Check restore status' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(10));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Restore from backup' })).toBeEnabled());
});

test('status checks stop after a bounded batch and can resume without a file', async () => {
  const post = jest.fn(async () => ({ data: { ok: true, restore: committed } }));
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check restore status' }));
  const resume = await screen.findByRole('button', { name: 'Resume restore' });
  await waitFor(() => expect(resume).toBeEnabled());
  expect(post).toHaveBeenCalledTimes(8);
  expect(screen.getByLabelText('Backup file')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Abandon restore' })).not.toBeInTheDocument();
  post.mockRejectedValueOnce(new Error('Network unavailable'));
  fireEvent.click(resume);
  expect(await screen.findByRole('alert')).toHaveTextContent('Network unavailable');
  expect(screen.getByRole('button', { name: 'Resume restore' })).toBeEnabled();
});

test('follows bounded group preparation without putting it in the archive', async () => {
  const post = jest
    .fn()
    .mockResolvedValueOnce({ data: { ok: true, preparing: true, nextCursor: 'groups-next' } })
    .mockResolvedValueOnce({ data: page(0, true) });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Download backup' }));
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[1][0].body.cursor).toBe('groups-next');
  expect(screen.getByRole('status')).toHaveTextContent('Downloaded 1 pages');
});

test('resends the same import page until its operation budget continuation finishes', async () => {
  const counts = { written: 1, skipped: 0, conflicts: 0 };
  const post = jest
    .fn()
    .mockResolvedValueOnce({ data: { ok: true, pageComplete: false, complete: false, counts } })
    .mockResolvedValueOnce({ data: { ok: true, complete: true, counts } });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  await chooseFile([page(0, true)]);
  fireEvent.click(await screen.findByRole('button', { name: 'Restore from backup' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Restore complete'));
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0][0]).toEqual(post.mock.calls[1][0]);
  expect(post.mock.calls[0][0].body.workerUrl).toBe(props.workerUrl);
});

test('streams split UTF-8 lines and reopens the file to resume an interrupted restore', async () => {
  const counts = { written: 1, skipped: 0, conflicts: 0 };
  const post = jest
    .fn()
    .mockResolvedValueOnce({ data: { ok: true, complete: false, counts } })
    .mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce({ data: { ok: true, complete: true, counts } });
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  const first = { ...page(0), note: '☃'.repeat(80) };
  const file = await chooseFile([first, page(1, true)]);
  expect(screen.getByRole('status')).toHaveTextContent('Ready to restore 2 pages');
  fireEvent.click(screen.getByRole('button', { name: 'Restore from backup' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
  fireEvent.click(screen.getByRole('button', { name: 'Resume restore' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Restore complete'));
  expect(post.mock.calls.map(([request]) => request.body.page.pageNumber)).toEqual([0, 1, 1]);
  expect(post.mock.calls[0][0].body.page.note).toBe(first.note);
  expect(file.text).not.toHaveBeenCalled();
  expect(file.stream).toHaveBeenCalledTimes(3);
});

test.each([
  [409, 'backup_session_changed'],
  [403, 'backup_cursor_invalid'],
  [200, 'backup_session_changed'],
])('discards unusable pages and offers only restart (%s, %s)', async (status, reason) => {
  const failure = { reason, error: 'Restart the backup.' };
  const fetchImpl = jest
    .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValueOnce(new Response(JSON.stringify(page(0)), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(failure), { status: Number(status) }))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ ...page(0, true), archiveId: 'new-archive' }), { status: 200 }),
    );
  const signAdminAction = jest.fn().mockResolvedValue({});
  const post = jest.fn((request) =>
    postSignedAdminWorkerRequest({ ...request, workerUrl: props.workerUrl, signAdminAction, fetchImpl }),
  );
  render(<AdminSessionBackupPanel {...props} postSignedRequest={post} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Download backup' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Restart the backup');
  expect(screen.queryByRole('button', { name: 'Resume download' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save partial backup' })).not.toBeInTheDocument();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Restart download' }));
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[2][0].body.cursor).toBe('');
  expect(screen.getByRole('status')).toHaveTextContent('Downloaded 1 pages');
});

test('shows the restore target before the first signed request on an empty deployment', async () => {
  const post = jest.fn().mockResolvedValue({ data: { ok: true, restore: null } });
  render(<AdminSessionBackupPanel {...props} canAdminWorker={false} postSignedRequest={post} />);
  await screen.findByRole('button', { name: 'Check restore status' });
  expect(screen.getByText(/Target Worker:/)).toHaveTextContent(props.workerUrl);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Check restore status' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
});
