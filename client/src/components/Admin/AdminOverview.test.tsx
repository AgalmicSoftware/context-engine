import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AdminOverview from './AdminOverview';
import { getCachedWorkerSessionToken, getWorkerSessionToken } from '../../utilities/worker/workerAuth';
import { listSessionStorageRefsPage } from '../../utilities/storage/storageClient';
import { loadPublicWorkerGroups, loadWorkerGroupOverview } from '../../domains/worker/workerGroupPorts';
import {
  InterviewCatalogEmptyError,
  readInterviewKickoffCatalog,
} from '../SurveyTool/sessionInterviewCatalogValidation';

jest.mock('../../domains/worker/workerGroupPorts', () => ({
  ...jest.requireActual<object>('../../domains/worker/workerGroupPorts'),
  loadPublicWorkerGroups: jest.fn(),
  loadWorkerGroupOverview: jest.fn(),
}));
jest.mock('../../utilities/worker/workerAuth', () => ({
  getCachedWorkerSessionToken: jest.fn(),
  getWorkerSessionToken: jest.fn(),
}));
jest.mock('../../utilities/storage/storageClient', () => ({ listSessionStorageRefsPage: jest.fn() }));
jest.mock('../SurveyTool/sessionInterviewCatalogValidation', () => ({
  ...jest.requireActual<object>('../SurveyTool/sessionInterviewCatalogValidation'),
  readInterviewKickoffCatalog: jest.fn(),
}));

const ADMIN = '0x00000000000000000000000000000000000000aa';
const WORKER = 'https://town-hall.example.test';
const config = {
  slug: 'town-hall',
  adminAddress: ADMIN,
  adminAddresses: ['0x00000000000000000000000000000000000000bb'],
  resultsAdminAddresses: ['0x00000000000000000000000000000000000000cc'],
  ai: { models: { thinking: { model: 'deep-1' } } },
};
const upToDate = {
  capabilities: { legacy: false, features: [], release: '1.2.0', apiVersion: 1 },
  plan: { update: null, back: null, changes: [], earlier: false },
};
const behind = {
  capabilities: upToDate.capabilities,
  plan: {
    update: { release: '1.3.0', bundleUrl: 'https://r.test/b.js', bundleManifestUrl: 'https://r.test/m.json' },
    back: null,
    changes: [{ release: '1.3.0', changes: ['Groups get an agent.', 'Backups are quicker.'] }],
    earlier: false,
  },
};
const show = (
  worker: unknown = upToDate,
  canReadCounts = false,
  sessionConfig: unknown = config,
  workerUrl = WORKER,
) => {
  const onShow = jest.fn();
  render(
    <AdminOverview
      sessionConfig={sessionConfig}
      sessionSlug="town-hall"
      sessionId="0x1234567890abcdef1234567890abcdef"
      sessionUrl="https://site.example/session/town-hall"
      workerUrl={workerUrl}
      account={ADMIN}
      canReadCounts={canReadCounts}
      worker={worker as Parameters<typeof AdminOverview>[0]['worker']}
      onShow={onShow}
    />,
  );
  return onShow;
};
const writeText = jest.fn().mockResolvedValue(undefined);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getCachedWorkerSessionToken).mockResolvedValue('');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  jest.mocked(readInterviewKickoffCatalog).mockResolvedValue({
    ticket: '',
    catalog: { questions: ['One', 'Two', 'Three', 'Four'].map((prompt, id) => ({ id: `0xq${id}`, prompt })) },
  } as Awaited<ReturnType<typeof readInterviewKickoffCatalog>>);
  jest
    .mocked(loadPublicWorkerGroups)
    .mockResolvedValue([
      { groupId: 'north-pier', sessionSlug: 'town-hall', label: 'North Pier', joinMode: 'open', memberCount: 2 },
    ] as Awaited<ReturnType<typeof loadPublicWorkerGroups>>);
});

test('counts what the session holds and opens the part each count belongs to', async () => {
  const onShow = show();
  await waitFor(() => expect(screen.getByTestId('ce-admin-overview-questions')).toHaveTextContent('4'));
  await waitFor(() => expect(screen.getByTestId('ce-admin-overview-groups')).toHaveTextContent('1'));
  expect(screen.getByTestId('ce-admin-overview-admins')).toHaveTextContent('3');
  expect(screen.getByTestId('ce-admin-overview-worker')).toHaveTextContent('Up to date');
  // The first questions, then how many more there are.
  expect(screen.getByText('Three')).toBeInTheDocument();
  expect(screen.queryByText('Four')).not.toBeInTheDocument();
  expect(screen.getByText('+ 1 more')).toBeInTheDocument();
  // A model the session names; the others are the Worker's own choice.
  expect(screen.getByText('deep-1')).toBeInTheDocument();
  expect(screen.getAllByText('Default')).toHaveLength(2);

  fireEvent.click(screen.getByTestId('ce-admin-overview-questions'));
  expect(onShow).toHaveBeenLastCalledWith('content', 'questions');
  fireEvent.click(screen.getByTestId('ce-admin-overview-groups'));
  expect(onShow).toHaveBeenLastCalledWith('content', 'groups');
  fireEvent.click(screen.getByTestId('ce-admin-overview-admins'));
  expect(onShow).toHaveBeenLastCalledWith('admins', undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Back up' }));
  expect(onShow).toHaveBeenLastCalledWith('hosting', 'backup');
  // Neither read asks the admin to sign anything.
  expect(readInterviewKickoffCatalog).toHaveBeenCalledWith({
    workerUrl: WORKER,
    sessionSlug: 'town-hall',
    sessionUrl: 'https://site.example/session/town-hall',
  });
});

test('directs restricted groups to access management instead of copying a bare URL', async () => {
  jest
    .mocked(loadPublicWorkerGroups)
    .mockResolvedValueOnce([
      { groupId: 'fern', sessionSlug: 'town-hall', label: 'Fern', joinMode: 'one_use' },
    ] as Awaited<ReturnType<typeof loadPublicWorkerGroups>>);
  const onShow = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Manage access · Fern' }));
  expect(onShow).toHaveBeenCalledWith('content', 'groups');
  expect(writeText).not.toHaveBeenCalled();
});

test('does not offer a bare invite for groups outside a saved access rule', async () => {
  const sessionModeProfile = {
    authority: { mode: 'worker_canonical' },
    encryption: { mode: 'none' },
    storage: {
      backend: 'cloudflare',
      payloadAccessControl: {
        gate: 'role_gate',
        encryption: 'none',
        accessConditions: {
          match: 'any',
          conditions: [
            { kind: 'worker_role', role: 'admin' },
            { kind: 'worker_group', groupIds: ['salon'] },
          ],
        },
      },
    },
    results: { visibility: 'participant_aggregate' },
  };
  const onShow = show(upToDate, false, { ...config, sessionModeProfile });
  fireEvent.click(await screen.findByRole('button', { name: 'Manage access · North Pier' }));
  expect(onShow).toHaveBeenCalledWith('content', 'groups');
  expect(writeText).not.toHaveBeenCalled();
});

test('copies an open group’s short link from Overview after verifying the registration', async () => {
  const initial = process.env.REACT_APP_CE_SESSION_DIRECTORY;
  const original = global.fetch;
  const worker = 'https://town.team.workers.dev';
  process.env.REACT_APP_CE_SESSION_DIRECTORY = 'true';
  global.fetch = jest.fn().mockResolvedValue({
    status: 200,
    json: async () => ({ worker, sessionId: '0x1234567890abcdef1234567890abcdef' }),
  });
  try {
    show(upToDate, false, { ...config, sessionDirectory: 'link' }, worker);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy the link to North Pier' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const link = new URL(writeText.mock.calls[0][0]);
    expect(link.pathname + link.search).toBe('/session/town-hall?joinGroup=north-pier');
  } finally {
    global.fetch = original;
    if (initial === undefined) delete process.env.REACT_APP_CE_SESSION_DIRECTORY;
    else process.env.REACT_APP_CE_SESSION_DIRECTORY = initial;
  }
});

test('copies an open group’s link', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Copy the link to North Pier' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const link = new URL(String(writeText.mock.calls[0][0]));
  expect(link.pathname).toBe('/session/town-hall');
  expect(link.searchParams.get('worker')).toBe(WORKER);
  expect(link.toString()).toContain('north-pier');
});

test('marks an update, says what changes, and leads to the Worker’s version', async () => {
  const onShow = show(behind);
  expect(screen.getByTestId('ce-admin-overview-worker')).toHaveTextContent('Update available');
  const hosting = within(screen.getByTestId('ce-admin-overview-hosting'));
  expect(hosting.getByText('Update available: 1.3.0')).toBeInTheDocument();
  expect(hosting.getByText('Groups get an agent.')).toBeInTheDocument();
  expect(hosting.queryByRole('button', { name: 'Back up' })).not.toBeInTheDocument();
  fireEvent.click(hosting.getByRole('button', { name: 'Update Worker…' }));
  expect(onShow).toHaveBeenLastCalledWith('hosting', 'workerVersion');
  await waitFor(() => expect(screen.getByTestId('ce-admin-overview-questions')).toHaveTextContent('4'));
});

test('says so when a session has no questions, and points to Content when its groups are not public', async () => {
  jest.mocked(readInterviewKickoffCatalog).mockRejectedValue(new InterviewCatalogEmptyError());
  jest.mocked(loadPublicWorkerGroups).mockRejectedValue(new Error('refused'));
  show();
  expect(await screen.findByText('No questions yet.')).toBeInTheDocument();
  expect(screen.getByTestId('ce-admin-overview-questions')).toHaveTextContent('0');
  expect(screen.getByTestId('ce-admin-overview-groups')).toHaveTextContent('Unavailable');
  expect(screen.getByText('This session’s groups are listed under Content.')).toBeInTheDocument();
});

test.each([true, false])(
  'counts member-only content without asking for a signature on mount (already signed in: %s)',
  async (signed) => {
    jest.mocked(readInterviewKickoffCatalog).mockRejectedValue(new Error('sign_in_required'));
    jest.mocked(loadPublicWorkerGroups).mockRejectedValue(new Error('refused'));
    jest.mocked(getCachedWorkerSessionToken).mockResolvedValue(signed ? 'member' : '');
    jest.mocked(getWorkerSessionToken).mockResolvedValue('member');
    jest.mocked(loadWorkerGroupOverview).mockResolvedValue({
      groups: [
        { groupId: 'north', label: 'North', joinMode: 'open', sessionSlug: 'town-hall', memberVisibility: 'members' },
      ],
      memberships: [],
    });
    jest.mocked(listSessionStorageRefsPage).mockResolvedValue({
      listComplete: true,
      items: ['one', 'one', 'two', 'hidden'].map((resourceId) => ({
        metadata: { resourceId, hidden: resourceId === 'hidden' },
      })),
    } as Awaited<ReturnType<typeof listSessionStorageRefsPage>>);
    show(upToDate, true);
    if (!signed) {
      const signIn = await screen.findByRole('button', { name: 'Sign in to see counts' });
      expect(getWorkerSessionToken).not.toHaveBeenCalled();
      expect(loadWorkerGroupOverview).not.toHaveBeenCalled();
      expect(listSessionStorageRefsPage).not.toHaveBeenCalled();
      fireEvent.click(signIn);
    }
    await waitFor(() => expect(screen.getByTestId('ce-admin-overview-questions')).toHaveTextContent('2'));
    await waitFor(() => expect(screen.getByTestId('ce-admin-overview-groups')).toHaveTextContent('1'));
    expect(getWorkerSessionToken).toHaveBeenCalledTimes(signed ? 0 : 1);
    expect(loadWorkerGroupOverview).toHaveBeenCalledWith(
      expect.objectContaining({ workerUrl: WORKER, credentialToken: 'member' }),
    );
    expect(listSessionStorageRefsPage).toHaveBeenCalledTimes(1);
    expect(listSessionStorageRefsPage).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'questions', prompt: false }),
    );
    expect(screen.queryByText('The questions could not be read here.')).toBeNull();
    expect(screen.queryByText('No questions yet.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in to see counts' })).toBeNull();
  },
);

test('an unverified destination never requests a signed count or reports an empty room on failure', async () => {
  jest.mocked(readInterviewKickoffCatalog).mockRejectedValue(new Error('refused'));
  jest.mocked(loadPublicWorkerGroups).mockRejectedValue(new Error('refused'));
  show();
  await waitFor(() => expect(screen.getByTestId('ce-admin-overview-questions')).toHaveTextContent('Unavailable'));
  expect(screen.getByTestId('ce-admin-overview-groups')).toHaveTextContent('Unavailable');
  expect(getCachedWorkerSessionToken).not.toHaveBeenCalled();
  expect(getWorkerSessionToken).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Sign in to see counts' })).toBeNull();
});
