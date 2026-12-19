import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createWorkerAuthRemoteError } from '../../utilities/worker/workerAuthRemoteError';
import type { PostSignedWorkerGroupRequest, SignedWorkerGroupRequestArgs } from '../../domains/worker/workerGroupPorts';
import { saveWorkerGroupPassword } from '../../domains/worker/workerGroupSecrets';
import { keepNewGroupPassword, keepVerifiedGroupPassword, readGroupLinks } from '../../domains/worker/groupLinkCopies';
import { copyText } from '../../utilities/ui/copyText';
jest.mock('../../utilities/ui/copyText', () => ({
  ...jest.requireActual<typeof import('../../utilities/ui/copyText')>('../../utilities/ui/copyText'),
  copyText: jest.fn(async () => true),
}));
import AdminWorkerGroupsPanel from './AdminWorkerGroupsPanel';

jest.mock('../../domains/worker/groupLinkCopies', () => ({
  ...jest.requireActual<object>('../../domains/worker/groupLinkCopies'),
  keepNewGroupPassword: jest.fn(async () => undefined),
  keepVerifiedGroupPassword: jest.fn(async () => true),
  readGroupLinks: jest.fn(async () => []),
}));

// Stretching a password takes far too long in jsdom; workerGroupSecrets.test.ts covers the real derivation.
jest.mock('../../domains/worker/workerGroupSecrets', () => {
  type MockSecrets = typeof import('../../domains/worker/workerGroupSecrets');
  const actual = jest.requireActual<MockSecrets>('../../domains/worker/workerGroupSecrets');
  const ports = jest.requireActual<typeof import('../../domains/worker/workerGroupPorts')>(
    '../../domains/worker/workerGroupPorts',
  );
  return {
    ...actual,
    saveWorkerGroupPassword: jest.fn(
      ({ password: _password, ...request }: Parameters<MockSecrets['saveWorkerGroupPassword']>[0]) =>
        ports.setWorkerGroupPassword({ ...request, signer: `0x${'2'.repeat(40)}` }),
    ),
  };
});

const ADDRESS = '0x00000000000000000000000000000000000000aa';
const SESSION_ID = '0x11111111111111111111111111111111';
const OTHER_SESSION_ID = '0x22222222222222222222222222222222';

describe('AdminWorkerGroupsPanel', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('prefills Worker-native tag defaults for admin-created groups', () => {
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        sessionId={SESSION_ID}
        sessionConfig={{ defaultGroupTags: ['facilitators', 'reviewers'] }}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={jest.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Remove facilitators' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove reviewers' })).toBeInTheDocument();
  });

  it.each([false, true])(
    'retries a refused list once only while still on that Worker (switch %s)',
    async (switched) => {
      jest.useFakeTimers();
      try {
        const list = jest
          .fn()
          .mockRejectedValueOnce(createWorkerAuthRemoteError({ kind: 'admin_nonce', payload: {}, status: 429 }))
          .mockResolvedValue({ data: { sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [] } });
        const panel = (id: string) => (
          <AdminWorkerGroupsPanel
            canAdminWorker
            sessionId={id}
            sessionSlug="alpha"
            workerUrl="https://session-worker.example"
            postSignedRequest={list}
          />
        );
        const view = render(panel(SESSION_ID));
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        await act(async () => undefined);
        expect(screen.getByText(/Waiting a minute, then carrying on/)).toBeInTheDocument();
        if (switched) view.rerender(panel(OTHER_SESSION_ID));
        await act(async () => {
          await jest.advanceTimersByTimeAsync(61000);
        });
        expect(list).toHaveBeenCalledTimes(switched ? 1 : 2);
        expect(screen.queryByText(/Waiting a minute, then carrying on/)).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it.each(['list', 'add', 'cancel', 'switch', 'unmount', 'network', 'refresh', 'refresh-cancel'])(
    'waits for a refused member sign-in without repeating a completed change (%s)',
    async (mode) => {
      jest.useFakeTimers();
      try {
        const group = {
          groupId: 'north',
          label: 'North',
          sessionSlug: 'alpha',
          joinMode: 'admin_add',
          memberVisibility: 'members',
        };
        const data = { sessionId: SESSION_ID, sessionSlug: 'alpha', group };
        const limited = createWorkerAuthRemoteError({ kind: 'admin_nonce', payload: {}, status: 429 });
        let reads = 0;
        let writes = 0;
        const send = jest.fn(async ({ action }: SignedWorkerGroupRequestArgs) => {
          if (action === 'groups/list') return { data: { ...data, groups: [group] } };
          if (action === 'groups/list-members') {
            if ((++reads === 1 && mode === 'list') || (reads === 2 && mode.startsWith('refresh'))) throw limited;
            return { data: { ...data, members: [] } };
          }
          if (action === 'groups/add-member') {
            writes++;
            if (mode === 'network') throw new Error('Connection lost');
            if (writes === 1 && !mode.startsWith('refresh')) throw limited;
            return { data: { ...data, member: { sessionSlug: 'alpha' } } };
          }
          throw new Error('Unexpected action');
        });
        const panel = (id: string) => (
          <AdminWorkerGroupsPanel
            canAdminWorker
            sessionId={id}
            sessionSlug="alpha"
            workerUrl="https://session-worker.example"
            postSignedRequest={send}
          />
        );
        const view = render(panel(SESSION_ID));
        const click = async (name: string) => {
          await act(async () => {
            fireEvent.click(screen.getByRole('button', { name }));
          });
        };
        await click('Refresh');
        await click('Manage North members');
        if (mode !== 'list') {
          fireEvent.change(screen.getByTestId('ce-admin-worker-group-member-address'), { target: { value: ADDRESS } });
          await click('Add member');
        }
        if (mode !== 'network') {
          expect(screen.getByText(/Retrying in 61s/)).toBeInTheDocument();
          expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass(
            'subtleActionButton',
            'btn-outline-secondary',
          );
          expect(screen.getByRole('button', { name: 'Add member' })).toBeDisabled();
          await act(async () => {
            await jest.advanceTimersByTimeAsync(2000);
          });
          expect(screen.getByText(/Retrying in 59s/)).toBeInTheDocument();
        }
        if (mode === 'switch') view.rerender(panel(OTHER_SESSION_ID));
        if (mode === 'unmount') view.unmount();
        if (mode === 'refresh-cancel') {
          expect(screen.getByText('Member added.')).toBeInTheDocument();
          await click('Cancel');
          expect(screen.getByTestId('ce-admin-worker-group-member-address')).toHaveValue('');
        }
        if (mode === 'cancel') {
          await click('Cancel');
          expect(screen.getByTestId('ce-admin-worker-group-member-address')).toHaveValue(ADDRESS);
          expect(screen.getByRole('button', { name: 'Add member' })).toBeEnabled();
        }
        await act(async () => {
          await jest.advanceTimersByTimeAsync(62000);
        });
        expect(screen.queryByText(/Retrying in/)).toBeNull();
        expect(reads).toBe(mode === 'refresh' ? 3 : ['list', 'add', 'refresh-cancel'].includes(mode) ? 2 : 1);
        expect(writes).toBe(mode === 'list' ? 0 : mode === 'add' ? 2 : 1);
        if (mode === 'add' || mode.startsWith('refresh')) {
          expect(screen.getByText('Member added.')).toBeInTheDocument();
        }
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('says when signing is rate limited instead of showing an internal code', async () => {
    const postSignedRequest = jest.fn(async () => {
      throw createWorkerAuthRemoteError({ kind: 'admin_nonce', payload: {}, status: 429 });
    });
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-label'), { target: { value: 'Salon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));
    expect(await screen.findByText('Too many sign-in attempts. Wait a minute and try again.')).toBeInTheDocument();
    expect(screen.queryByText('worker_group_admin_request_failed')).not.toBeInTheDocument();
  });

  it('retains drafts and the group list through equivalent config and callback updates', async () => {
    const list = jest.fn(async () => ({ data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [] } }));
    const panel = () => (
      <AdminWorkerGroupsPanel
        canAdminWorker
        autoLoad
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        sessionConfig={{ defaultGroupTags: ['reviewers'] }}
        postSignedRequest={() => list()}
      />
    );
    const { rerender } = render(panel());
    await act(async () => undefined);
    const label = screen.getByTestId('ce-admin-worker-group-create-label');
    fireEvent.change(label, { target: { value: 'Unfinished' } });
    await act(async () => rerender(panel()));
    expect(label).toHaveValue('Unfinished');
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('keeps the next group draft typed during a create request', async () => {
    const postSignedRequest = jest.fn().mockResolvedValue({
      data: {
        ok: true,
        sessionId: SESSION_ID,
        sessionSlug: 'alpha',
        group: {
          groupId: 'salon',
          sessionSlug: 'alpha',
          label: 'Salon',
          joinMode: 'open',
          memberVisibility: 'session',
        },
      },
    });
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );
    const label = screen.getByTestId('ce-admin-worker-group-create-label');
    fireEvent.change(label, { target: { value: 'Salon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));
    fireEvent.change(label, { target: { value: 'Next group' } });
    await screen.findByText('Group created.');
    expect(label).toHaveValue('Next group');
  });

  it('keeps group edits typed during a save', async () => {
    const group = {
      groupId: 'salon',
      sessionSlug: 'alpha',
      label: 'Salon',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const postSignedRequest = jest.fn(async ({ action, body }) => ({
      data: {
        ok: true,
        sessionId: SESSION_ID,
        sessionSlug: 'alpha',
        ...(action === 'groups/list' ? { groups: [group] } : { group: { ...group, label: body.group.label } }),
      },
    }));
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker
        autoLoad
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Salon' }));
    const label = screen.getByTestId('ce-admin-worker-group-edit-label');
    fireEvent.change(label, { target: { value: 'Saved' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
    fireEvent.change(label, { target: { value: 'Still editing' } });
    await screen.findByText('Group updated.');
    expect(screen.getByTestId('ce-admin-worker-group-edit-label')).toHaveValue('Still editing');
  });

  it('starts a new group open to anyone who can see the session', async () => {
    const postSignedRequest = jest.fn().mockResolvedValue({
      ok: true,
      data: {
        group: {
          groupId: 'salon',
          sessionSlug: 'alpha',
          label: 'Salon',
          joinMode: 'open',
          memberVisibility: 'session',
        },
      },
    });
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        createOnly
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );
    const mode = screen.getByTestId('ce-admin-worker-group-create-mode');
    const visibility = screen.getByTestId('ce-admin-worker-group-create-visibility');
    expect(mode).toHaveValue('open');
    expect(visibility).toHaveValue('session');
    // A roster that admins fill by hand doesn't stay visible to the session, and an open group doesn't stay hidden.
    fireEvent.change(mode, { target: { value: 'admin_add' } });
    expect(visibility).toHaveValue('admin_only');
    fireEvent.change(mode, { target: { value: 'open' } });
    expect(visibility).toHaveValue('session');
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-label'), { target: { value: 'Salon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));
    await waitFor(() =>
      expect(postSignedRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'groups/create',
          body: expect.objectContaining({
            group: expect.objectContaining({ label: 'Salon', joinMode: 'open', memberVisibility: 'session' }),
          }),
        }),
      ),
    );
  });

  it('keeps the form for a new group behind a button when asked to, under the groups it lists', async () => {
    const postSignedRequest = jest.fn().mockResolvedValue({ ok: true, data: { groups: [] } });
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        autoLoad
        createFolded
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );
    // The list loads without a press of Refresh.
    await waitFor(() =>
      expect(postSignedRequest).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'groups/list', path: '/admin/groups/list' }),
      ),
    );
    expect(screen.queryByTestId('ce-admin-worker-group-create-label')).not.toBeInTheDocument();
    const add = screen.getByTestId('ce-admin-worker-group-new');
    expect(add).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(add);
    expect(add).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('ce-admin-worker-group-create-label')).toBeInTheDocument();
  });

  it('manages the supported group and membership operations through signed worker requests', async () => {
    const buildGroup = (group: Record<string, unknown> = {}) => {
      const built: Record<string, unknown> = {
        groupId: 'reviewers',
        sessionSlug: 'alpha',
        label: 'Reviewers',
        joinMode: 'admin_add',
        memberVisibility: 'members',
        ...group,
      };
      if (built.memberLimit === 0) delete built.memberLimit;
      if (!built.joinEndsAt) delete built.joinEndsAt;
      if (!built.adminAddress) delete built.adminAddress;
      return built;
    };
    const postSignedRequest = jest.fn(async ({ action, body }) => {
      if (action === 'groups/list') {
        return {
          data: {
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              {
                groupId: 'reviewers',
                sessionSlug: 'alpha',
                label: 'Reviewers',
                description: 'Can review session material.',
                imageUrl: 'https://ar-io.dev/reviewers-image',
                joinMode: 'admin_add',
                memberVisibility: 'members',
                memberCount: 3,
              },
            ],
          },
        };
      }
      if (action === 'groups/list-members') {
        return {
          data: {
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group: buildGroup(),
            members: [
              {
                sessionSlug: 'alpha',
                principal: { kind: 'evm_address', address: ADDRESS },
                principalKey: `evm:${ADDRESS}`,
              },
            ],
          },
        };
      }
      if (action === 'groups/create') {
        return {
          data: {
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group: buildGroup({ groupId: 'open-participants', ...body?.group }),
          },
        };
      }
      if (action === 'groups/update') {
        return {
          data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', group: buildGroup(body?.group) },
        };
      }
      if (action === 'groups/add-member') {
        return {
          data: {
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group: buildGroup(),
            member: { sessionSlug: 'alpha', principal: body?.principal },
          },
        };
      }
      return { data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', body } };
    });
    jest.spyOn(window, 'confirm').mockReturnValue(true);

    render(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );

    // The theme's plain outline-secondary label is its button fill: 1.1:1 in Minimal, and 1:1 in Classic 95.
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveClass('subtleActionButton');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Reviewers')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Reviewers' })).toHaveClass('subtleActionButton');
    expect(screen.getByRole('button', { name: 'Manage Reviewers members' })).toHaveClass('subtleActionButton');
    expect(screen.getByRole('button', { name: 'Delete Reviewers' })).toHaveClass('dangerActionButton');
    // A group with no limit of its own stops at the session's.
    expect(screen.getByText('Members: 3')).toBeInTheDocument();
    expect(postSignedRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'groups/list',
        workerUrl: 'https://session-worker.example',
      }),
    );
    expect(screen.getByTestId('ce-admin-worker-group-image')).toHaveAttribute(
      'src',
      'https://ar-io.dev/reviewers-image',
    );

    fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-label'), {
      target: { value: 'Open participants' },
    });
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-description'), {
      target: { value: 'Public acceleration discussion group.' },
    });
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-image'), {
      target: { value: 'https://upload.wikimedia.org/wikipedia/commons/rocket.jpg' },
    });
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-mode'), {
      target: { value: 'open' },
    });
    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'reviewers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    fireEvent.change(screen.getByLabelText('Reference URL'), {
      target: { value: 'https://docs.example.test/brief' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add reference URL' }));
    fireEvent.change(screen.getByLabelText('Member limit'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Join deadline'), { target: { value: '2030-01-01T12:00' } });
    // A Worker from before groups had several takes one admin, sent as before.
    fireEvent.change(screen.getByLabelText('Admin address'), { target: { value: ADDRESS } });
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }));
    expect(screen.queryByLabelText('Admin address')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Admins of Reviewers' })).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-admin-worker-group-create-visibility')).toHaveValue('session');
    fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));
    await waitFor(() =>
      expect(postSignedRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'groups/create',
          workerUrl: 'https://session-worker.example',
          body: expect.objectContaining({
            sessionId: SESSION_ID,
            group: expect.objectContaining({
              label: 'Open participants',
              description: 'Public acceleration discussion group.',
              imageUrl: 'https://upload.wikimedia.org/wikipedia/commons/rocket.jpg',
              tags: ['reviewers'],
              documentURLs: ['https://docs.example.test/brief'],
              memberLimit: 25,
              joinEndsAt: new Date('2030-01-01T12:00').toISOString(),
              adminAddress: ADDRESS,
              joinMode: 'open',
              memberVisibility: 'session',
            }),
          }),
        }),
      ),
    );
    expect(await screen.findByText('Group created.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/network/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/contract address/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Reviewers' }));
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-edit-label'), {
      target: { value: 'Session reviewers' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
    await waitFor(() =>
      expect(postSignedRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'groups/update',
          body: expect.objectContaining({ groupId: 'reviewers' }),
        }),
      ),
    );
    await screen.findByRole('button', { name: 'Delete Session reviewers' });

    fireEvent.click(screen.getByRole('button', { name: 'Manage Session reviewers members' }));
    expect(await screen.findByText(ADDRESS)).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-member-address'), { target: { value: ADDRESS } });
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    await waitFor(() =>
      expect(postSignedRequest).toHaveBeenCalledWith(expect.objectContaining({ action: 'groups/add-member' })),
    );
    expect(await screen.findByText('Member added.')).toBeInTheDocument();
    const memberAddress = screen.getByTestId('ce-admin-worker-group-member-address');
    fireEvent.change(memberAddress, { target: { value: 'Next member' } });
    fireEvent.click(screen.getByRole('button', { name: `Remove ${ADDRESS}` }));
    await waitFor(() =>
      expect(postSignedRequest).toHaveBeenCalledWith(expect.objectContaining({ action: 'groups/remove-member' })),
    );
    expect(await screen.findByText('Member removed.')).toBeInTheDocument();
    expect(memberAddress).toHaveValue('Next member');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Session reviewers' }));
    await waitFor(() =>
      expect(postSignedRequest).toHaveBeenCalledWith(expect.objectContaining({ action: 'groups/delete' })),
    );
  });

  describe('a group’s admins', () => {
    const OTHER = '0x00000000000000000000000000000000000000bb';
    const remoteError = (reason: string, status: number) => Object.assign(new Error(reason), { reason, status });
    const setup = ({ removeFails = '', account = '' } = {}) => {
      let admins = [ADDRESS];
      const reply = (data: Record<string, unknown>) => ({
        data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', ...data },
      });
      const group = () => ({
        groupId: 'reviewers',
        sessionSlug: 'alpha',
        label: 'Reviewers',
        joinMode: 'open',
        memberVisibility: 'session',
        adminAddresses: admins,
      });
      const postSignedRequest = jest.fn(async ({ action, body }) => {
        if (action === 'groups/list') return reply({ groups: [group()] });
        if (action === 'groups/admins/add') {
          admins = [...admins, String(body?.admin)];
          return reply({ group: group() });
        }
        if (action === 'groups/admins/remove') {
          if (removeFails) throw remoteError(removeFails, 409);
          admins = admins.filter((address) => address !== body?.admin);
          return reply({ group: group() });
        }
        return reply({});
      });
      render(
        <AdminWorkerGroupsPanel
          canAdminWorker={true}
          autoLoad={true}
          sessionConfig={{ groupAdmins: true }}
          sessionId={SESSION_ID}
          sessionSlug="alpha"
          workerUrl="https://session-worker.example"
          workerAuthContext={account ? { account } : undefined}
          postSignedRequest={postSignedRequest}
        />,
      );
      return postSignedRequest;
    };

    it('preserves the next address while saving an admin', async () => {
      setup();
      fireEvent.click(await screen.findByRole('button', { name: 'Admins of Reviewers' }));
      const input = screen.getByLabelText('Admin address for Reviewers');
      fireEvent.change(input, { target: { value: OTHER } });
      fireEvent.click(screen.getByRole('button', { name: 'Add admin to Reviewers' }));
      fireEvent.change(input, { target: { value: '0x123' } });
      await screen.findByText('Admin added.');
      expect(input).toHaveValue('0x123');
    });

    it('adds and removes them, keeping at least one', async () => {
      const postSignedRequest = setup();
      fireEvent.click(await screen.findByRole('button', { name: 'Admins of Reviewers' }));
      const admins = screen.getByTestId('ce-admin-worker-group-admins');
      expect(admins).toHaveTextContent('Admins of Reviewers');
      expect(screen.getByRole('button', { name: `Remove admin ${ADDRESS} from Reviewers` })).toBeDisabled();

      fireEvent.change(screen.getByLabelText('Admin address for Reviewers'), { target: { value: 'nope' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add admin to Reviewers' }));
      expect(await screen.findByText('Enter a valid EVM address.')).toBeInTheDocument();
      expect(postSignedRequest).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'groups/admins/add' }));
      expect(screen.getByLabelText('Admin address for Reviewers')).toHaveValue('nope');

      fireEvent.change(screen.getByLabelText('Admin address for Reviewers'), { target: { value: OTHER } });
      fireEvent.click(screen.getByRole('button', { name: 'Add admin to Reviewers' }));
      expect(await screen.findByText('Admin added.')).toBeInTheDocument();
      expect(postSignedRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'groups/admins/add',
          body: expect.objectContaining({ groupId: 'reviewers', admin: OTHER, sessionId: SESSION_ID }),
        }),
      );
      expect(screen.getByLabelText('Admin address for Reviewers')).toHaveValue('');
      expect(screen.getByText(/^Admins: /)).toHaveTextContent(/, /);

      fireEvent.click(screen.getByRole('button', { name: `Remove admin ${OTHER} from Reviewers` }));
      expect(await screen.findByText('Admin removed.')).toBeInTheDocument();
      expect(postSignedRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'groups/admins/remove',
          body: expect.objectContaining({ groupId: 'reviewers', admin: OTHER }),
        }),
      );
      expect(screen.queryByRole('button', { name: `Remove admin ${OTHER} from Reviewers` })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: `Remove admin ${ADDRESS} from Reviewers` })).toBeDisabled();
    });

    it('removes the signed-in admin without asking them to sign again', async () => {
      const postSignedRequest = setup({ account: ADDRESS });
      fireEvent.click(await screen.findByRole('button', { name: 'Admins of Reviewers' }));
      fireEvent.change(screen.getByLabelText('Admin address for Reviewers'), { target: { value: OTHER } });
      fireEvent.click(screen.getByRole('button', { name: 'Add admin to Reviewers' }));
      await screen.findByText('Admin added.');
      fireEvent.click(screen.getByRole('button', { name: `Remove admin ${ADDRESS} from Reviewers` }));
      expect(await screen.findByText('Admin removed.')).toBeInTheDocument();
      expect(postSignedRequest.mock.calls.filter((call) => call[0]?.action === 'groups/list')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: `Remove admin ${ADDRESS} from Reviewers` })).not.toBeInTheDocument();
    });

    it.each([
      ['worker_group_last_admin', 'A group keeps at least one admin.'],
      ['worker_group_admin_required', 'Only this group’s admins can do that.'],
    ])('says plainly when the Worker refuses with %s', async (reason, message) => {
      setup({ removeFails: reason });
      fireEvent.click(await screen.findByRole('button', { name: 'Admins of Reviewers' }));
      fireEvent.change(screen.getByLabelText('Admin address for Reviewers'), { target: { value: OTHER } });
      fireEvent.click(screen.getByRole('button', { name: 'Add admin to Reviewers' }));
      await screen.findByText('Admin added.');
      fireEvent.click(screen.getByRole('button', { name: `Remove admin ${OTHER} from Reviewers` }));
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.queryByText(reason)).not.toBeInTheDocument();
    });

    it('shows one group, without the create form, under that group’s page', async () => {
      const postSignedRequest = jest.fn(async ({ action }) =>
        action === 'groups/list'
          ? {
              data: {
                ok: true,
                sessionId: SESSION_ID,
                sessionSlug: 'alpha',
                groups: [
                  {
                    groupId: 'reviewers',
                    sessionSlug: 'alpha',
                    label: 'Reviewers',
                    joinMode: 'open',
                    memberVisibility: 'session',
                  },
                  {
                    groupId: 'hosts',
                    sessionSlug: 'alpha',
                    label: 'Hosts',
                    joinMode: 'open',
                    memberVisibility: 'session',
                  },
                ],
              },
            }
          : { data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha' } },
      );
      render(
        <AdminWorkerGroupsPanel
          canAdminWorker={true}
          autoLoad={true}
          groupId="hosts"
          sessionConfig={{ groupAdmins: true }}
          sessionId={SESSION_ID}
          sessionSlug="alpha"
          workerUrl="https://session-worker.example"
          postSignedRequest={postSignedRequest}
        />,
      );
      expect(await screen.findByRole('button', { name: 'Edit Hosts' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit Reviewers' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('ce-admin-worker-group-create-label')).not.toBeInTheDocument();
    });

    it('keeps the one recorded admin editable on a Worker from before several admins', async () => {
      // Such a Worker sends a group's one admin as adminAddress, and none for a group without one.
      const groups = [
        { groupId: 'reviewers', label: 'Reviewers', adminAddress: ADDRESS },
        { groupId: 'hosts', label: 'Hosts' },
      ].map((group) => ({ sessionSlug: 'alpha', joinMode: 'open', memberVisibility: 'session', ...group }));
      const postSignedRequest = jest.fn(async ({ action, body }) => {
        const reply = (data: Record<string, unknown>) => ({
          data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', ...data },
        });
        if (action === 'groups/list') return reply({ groups });
        if (action === 'groups/update') {
          const group: Record<string, unknown> = {
            ...groups.find((candidate) => candidate.groupId === body?.groupId),
            ...body?.group,
          };
          ['memberLimit', 'joinEndsAt', 'adminAddress'].forEach((field) => {
            if (!group[field]) delete group[field];
          });
          return reply({ group });
        }
        return reply({});
      });
      const updates = () =>
        postSignedRequest.mock.calls
          .filter(([request]) => request.action === 'groups/update')
          .map(([request]) => request);
      const renderPanel = (sessionConfig?: Record<string, unknown>) =>
        render(
          <AdminWorkerGroupsPanel
            canAdminWorker={true}
            autoLoad={true}
            sessionConfig={sessionConfig}
            sessionId={SESSION_ID}
            sessionSlug="alpha"
            workerUrl="https://session-worker.example"
            postSignedRequest={postSignedRequest}
          />,
        );

      const { unmount } = renderPanel();
      fireEvent.click(await screen.findByRole('button', { name: 'Edit Reviewers' }));
      const field = screen.getByTestId('ce-admin-worker-group-edit-admin-address');
      expect(field).toHaveValue(ADDRESS);
      fireEvent.change(field, { target: { value: OTHER } });
      fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
      expect(await screen.findByText('Group updated.')).toBeInTheDocument();
      expect(updates()[0].body.group).toEqual(expect.objectContaining({ label: 'Reviewers', adminAddress: OTHER }));

      // A group with no admin sends an empty one, or the Worker would record whoever saves it.
      fireEvent.click(screen.getByRole('button', { name: 'Edit Hosts' }));
      expect(screen.getByTestId('ce-admin-worker-group-edit-admin-address')).toHaveValue('');
      fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
      await waitFor(() => expect(updates()).toHaveLength(2));
      expect(updates()[1].body.group).toEqual(expect.objectContaining({ label: 'Hosts', adminAddress: '' }));
      unmount();

      // Where the Worker runs several admins, they change through Admins, never with the group's details.
      renderPanel({ groupAdmins: true });
      fireEvent.click(await screen.findByRole('button', { name: 'Edit Reviewers' }));
      expect(screen.queryByTestId('ce-admin-worker-group-edit-admin-address')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
      await waitFor(() => expect(updates()).toHaveLength(3));
      expect(updates()[2].body.group).not.toHaveProperty('adminAddress');
    });
  });

  describe('who can remove members', () => {
    const listed = [
      { groupId: 'kept', sessionSlug: 'alpha', label: 'Kept', joinMode: 'open', memberVisibility: 'session' },
      { groupId: 'legacy', sessionSlug: 'alpha', label: 'Legacy', joinMode: 'open', memberVisibility: 'session' },
    ];
    // A current Worker saves the setting it is sent; one deployed before the setting drops it.
    const workerReplies = ({ keepsSetting }: { keepsSetting: boolean }) =>
      jest.fn(async ({ action, body }) => {
        const saved = (group: Record<string, unknown>) => {
          const copy: Record<string, unknown> = { sessionSlug: 'alpha', ...group };
          ['memberLimit', 'joinEndsAt', 'adminAddress'].forEach((field) => {
            if (!copy[field]) delete copy[field];
          });
          if (!keepsSetting) delete copy.removalAuth;
          return copy;
        };
        const reply = (data: Record<string, unknown>) => ({
          data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', ...data },
        });
        const groups = [{ ...listed[0], removalAuth: 'member_only' }, listed[1]];
        if (action === 'groups/list') return reply({ groups });
        if (action === 'groups/create') return reply({ group: saved({ groupId: 'salon', ...body?.group }) });
        if (action === 'groups/update') return reply({ group: saved({ groupId: body?.groupId, ...body?.group }) });
        if (action === 'groups/list-members') {
          return reply({
            group: groups.find((group) => group.groupId === body?.groupId),
            members: [
              { sessionSlug: 'alpha', principal: { kind: 'evm_address', address: ADDRESS }, principalKey: ADDRESS },
            ],
          });
        }
        return reply({});
      });
    const renderPanel = (postSignedRequest: ReturnType<typeof workerReplies>) =>
      render(
        <AdminWorkerGroupsPanel
          canAdminWorker={true}
          sessionId={SESSION_ID}
          sessionSlug="alpha"
          workerUrl="https://session-worker.example"
          postSignedRequest={postSignedRequest}
        />,
      );
    const sentGroup = (postSignedRequest: ReturnType<typeof workerReplies>, action: string) =>
      postSignedRequest.mock.calls.filter(([request]) => request.action === action).at(-1)?.[0].body.group;

    it('is set on create and edit, listed, and decides whether admins see Remove', async () => {
      const postSignedRequest = workerReplies({ keepsSetting: true });
      renderPanel(postSignedRequest);
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(await screen.findByText('Who can remove members: The member only')).toBeInTheDocument();
      expect(screen.getByText('Who can remove members: Admins and the member')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Manage Kept members' }));
      expect(await screen.findByText(ADDRESS)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: `Remove ${ADDRESS}` })).not.toBeInTheDocument();
      expect(screen.getByTestId('ce-admin-worker-group-members-removal-auth')).toHaveTextContent(
        'Who can remove members: The member only',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Manage Legacy members' }));
      expect(await screen.findByRole('button', { name: `Remove ${ADDRESS}` })).toBeInTheDocument();
      expect(screen.queryByTestId('ce-admin-worker-group-members-removal-auth')).not.toBeInTheDocument();

      const createSetting = screen.getByTestId('ce-admin-worker-group-create-removal-auth');
      expect(createSetting).toHaveValue('both');
      fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-label'), { target: { value: 'Salon' } });
      fireEvent.change(createSetting, { target: { value: 'neither' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));
      expect(await screen.findByText('Group created.')).toBeInTheDocument();
      expect(sentGroup(postSignedRequest, 'groups/create')).toEqual(
        expect.objectContaining({ removalAuth: 'neither' }),
      );
      expect(screen.getByTestId('ce-admin-worker-group-create-removal-auth')).toHaveValue('both');

      fireEvent.click(screen.getByRole('button', { name: 'Edit Kept' }));
      const editSetting = screen.getByTestId('ce-admin-worker-group-edit-removal-auth');
      expect(editSetting).toHaveValue('member_only');
      fireEvent.change(editSetting, { target: { value: 'admin_only' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
      expect(await screen.findByText('Group updated.')).toBeInTheDocument();
      expect(sentGroup(postSignedRequest, 'groups/update')).toEqual(
        expect.objectContaining({ removalAuth: 'admin_only' }),
      );
      expect(screen.getByText('Who can remove members: Admins only')).toBeInTheDocument();
    });

    it('says when an older Worker ignores the setting', async () => {
      const postSignedRequest = workerReplies({ keepsSetting: false });
      renderPanel(postSignedRequest);
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      await screen.findByText('Who can remove members: The member only');

      fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-label'), { target: { value: 'Salon' } });
      fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-removal-auth'), {
        target: { value: 'admin_only' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));
      expect(await screen.findByText(/^Group created\. This session’s Worker doesn’t support/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Edit Legacy' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
      expect(await screen.findByText('Group updated.')).toBeInTheDocument();
    });
  });

  it.each(['last', 'first', 'page', 'error', 'revisit'])('ignores superseded member replies (%s)', async (order) => {
    const groups = ['red', 'blue'].map((groupId) => ({
      groupId,
      label: groupId,
      sessionSlug: 'alpha',
      joinMode: 'admin_add',
      memberVisibility: 'members',
    }));
    const reply = (index: number, value: string, nextCursor = '') => ({
      data: {
        ok: true,
        sessionId: SESSION_ID,
        sessionSlug: 'alpha',
        group: groups[index],
        nextCursor,
        members: [{ sessionSlug: 'alpha', principalKey: value, principal: { kind: 'telegram', principalId: value } }],
      },
    });
    let resolveOld: (value: unknown) => void = () => {};
    let rejectOld: (value: unknown) => void = () => {};
    let resolveNew: (value: unknown) => void = () => {};
    const postSignedRequest = jest.fn().mockResolvedValueOnce({
      data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups },
    });
    if (order === 'page') postSignedRequest.mockResolvedValueOnce(reply(0, 'telegram:101', 'page-2'));
    postSignedRequest.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        resolveOld = resolve;
        rejectOld = reject;
      }),
    );
    if (order === 'revisit') postSignedRequest.mockResolvedValueOnce(reply(1, 'telegram:301'));
    postSignedRequest.mockReturnValueOnce(new Promise((resolve) => (resolveNew = resolve)));
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Manage red members' }));
    if (order === 'page') {
      fireEvent.click(await screen.findByRole('button', { name: 'Load more members' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Manage blue members' }));
    expect(screen.queryByText('telegram:101')).toBeNull();
    if (order === 'revisit') fireEvent.click(screen.getByRole('button', { name: 'Manage red members' }));
    const stale = () =>
      order === 'error' ? rejectOld(new Error('List failed.')) : resolveOld(reply(0, 'telegram:102', 'page-3'));
    if (order === 'first') {
      await act(async () => stale());
      expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
    }
    await act(async () => resolveNew(reply(order === 'revisit' ? 0 : 1, 'telegram:201')));
    const settled = screen.getByTestId('ce-admin-worker-groups').textContent;
    if (order !== 'first') await act(async () => stale());
    expect(screen.getByTestId('ce-admin-worker-groups').textContent).toBe(settled);
    expect(screen.getByText(order === 'revisit' ? 'Members of red' : 'Members of blue')).toBeInTheDocument();
    expect(screen.getByText('telegram:201')).toBeInTheDocument();
    expect(screen.queryByText('telegram:102')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Load more members' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add member' })).toBeEnabled();
  });

  it('loads additional signed member pages without presenting the first page as complete', async () => {
    const secondAddress = '0x00000000000000000000000000000000000000bb';
    const group = {
      groupId: 'reviewers',
      sessionSlug: 'alpha',
      label: 'Reviewers',
      joinMode: 'admin_add',
      memberVisibility: 'members',
    };
    const postSignedRequest = jest.fn(async ({ action, body }) => {
      if (action === 'groups/list') {
        return { data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [group] } };
      }
      if (action === 'groups/list-members' && body?.cursor === 'page-2') {
        return {
          data: {
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group,
            members: [
              {
                sessionSlug: 'alpha',
                principal: { kind: 'evm_address', address: secondAddress },
                principalKey: `evm:${secondAddress}`,
              },
            ],
            nextCursor: '',
          },
        };
      }
      return {
        data: {
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          group,
          members: [
            {
              sessionSlug: 'alpha',
              principal: { kind: 'evm_address', address: ADDRESS },
              principalKey: `evm:${ADDRESS}`,
            },
            {
              sessionSlug: 'alpha',
              principal: { kind: 'telegram', principalId: 'telegram:12345' },
              principalKey: 'telegram:12345',
            },
          ],
          nextCursor: 'page-2',
        },
      };
    });

    render(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Manage Reviewers members' }));
    expect(await screen.findByText('Members of Reviewers')).toBeInTheDocument();
    expect(await screen.findByText(ADDRESS)).toBeInTheDocument();
    expect(screen.getByText('telegram:12345')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove telegram:12345' })).not.toBeInTheDocument();
    const loadMore = screen.getByRole('button', { name: 'Load more members' });
    fireEvent.click(loadMore);

    expect(await screen.findByText(secondAddress)).toBeInTheDocument();
    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more members' })).not.toBeInTheDocument();
    expect(postSignedRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'groups/list-members',
        body: {
          groupId: 'reviewers',
          cursor: 'page-2',
          sessionId: SESSION_ID,
        },
      }),
    );
  });

  it('stays read-only when the connected wallet is not the worker admin', () => {
    const postSignedRequest = jest.fn();
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker={false}
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );

    expect(screen.getByText('Connect the configured worker admin wallet to manage access groups.')).toBeInTheDocument();
    expect(postSignedRequest).not.toHaveBeenCalled();
  });

  it('preserves an unsaved group draft without rendering arbitrary signed-request errors', async () => {
    const canarySignature = '0xsigned-admin-canary-never-render';
    const postSignedRequest = jest.fn(async ({ action }) => {
      if (action === 'groups/list') {
        return { data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [] } };
      }
      throw new Error(`Worker echoed signature ${canarySignature}`);
    });
    render(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={postSignedRequest}
      />,
    );
    const label = await screen.findByTestId('ce-admin-worker-group-create-label');
    fireEvent.change(label, { target: { value: 'Keep this draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));

    expect(await screen.findByText('worker_group_admin_request_failed')).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(canarySignature, 'i'))).not.toBeInTheDocument();
    expect(label).toHaveValue('Keep this draft');
  });

  it('clears drafts and ignores a late admin list when only the exact session identity changes', async () => {
    let resolveFirstIdentity: (value: { data: unknown }) => void = () => {};
    const firstIdentityRequest = jest.fn(
      () =>
        new Promise<{ data: unknown }>((resolve) => {
          resolveFirstIdentity = resolve;
        }),
    );
    const secondIdentityRequest = jest.fn(async () => ({
      data: {
        ok: true,
        sessionId: OTHER_SESSION_ID,
        sessionSlug: 'alpha',
        groups: [
          {
            groupId: 'second-reviewers',
            sessionSlug: 'alpha',
            label: 'Second-identity reviewers',
            joinMode: 'open',
            memberVisibility: 'session',
          },
        ],
      },
    }));

    const { rerender } = render(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={firstIdentityRequest}
        autoLoad={true}
      />,
    );
    await waitFor(() => expect(firstIdentityRequest).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-label'), {
      target: { value: 'Alpha draft' },
    });

    rerender(
      <AdminWorkerGroupsPanel
        canAdminWorker={true}
        sessionId={OTHER_SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
        postSignedRequest={secondIdentityRequest}
        autoLoad={true}
      />,
    );

    expect(screen.getByTestId('ce-admin-worker-group-create-label')).toHaveValue('');
    expect(await screen.findByText('Second-identity reviewers')).toBeInTheDocument();

    await act(async () => {
      resolveFirstIdentity({
        data: {
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [
            {
              groupId: 'first-reviewers',
              sessionSlug: 'alpha',
              label: 'First-identity reviewers',
              joinMode: 'open',
              memberVisibility: 'session',
            },
          ],
        },
      });
      await Promise.resolve();
    });

    expect(screen.getByText('Second-identity reviewers')).toBeInTheDocument();
    expect(screen.queryByText('First-identity reviewers')).not.toBeInTheDocument();
  });

  describe('join choices', () => {
    const CHOICES = { groupJoinChoices: true, groupMemberCeiling: 2000 };
    const respond = (data: Record<string, unknown>) => ({
      data: { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', ...data },
    });
    const group = (fields: Record<string, unknown>) => ({
      groupId: 'salon',
      sessionSlug: 'alpha',
      label: 'Salon',
      memberVisibility: 'members',
      ...fields,
    });
    type Request = SignedWorkerGroupRequestArgs;
    const renderPanel = (
      postSignedRequest: PostSignedWorkerGroupRequest,
      sessionConfig: unknown = CHOICES,
      autoLoad = false,
    ) =>
      render(
        <AdminWorkerGroupsPanel
          canAdminWorker={true}
          sessionId={SESSION_ID}
          sessionConfig={sessionConfig}
          sessionSlug="alpha"
          workerUrl="https://session-worker.example"
          postSignedRequest={postSignedRequest}
          autoLoad={autoLoad}
        />,
      );
    const optionLabels = () =>
      Array.from((screen.getByTestId('ce-admin-worker-group-create-mode') as HTMLSelectElement).options).map(
        (option) => option.textContent,
      );

    it('offers the on-chain labels only when the Worker has join choices', () => {
      const { unmount } = renderPanel(jest.fn(), {});
      expect(optionLabels()).toEqual(['Public URL', 'Admin adds members']);
      expect(screen.queryByLabelText('Group password')).not.toBeInTheDocument();
      unmount();
      renderPanel(jest.fn());
      expect(optionLabels()).toEqual(['One-use URLs', 'Group Password', 'Public URL', 'Admin adds members']);
    });

    const restrictedProfile = {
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
      results: { visibility: 'session_member_full' },
    };

    it('explains before copying when an invited reader can see member answers', async () => {
      const post = jest.fn(async () =>
        respond({ groups: [group({ joinMode: 'group_password', passwordSet: true, listed: true })] }),
      );
      renderPanel(post, { ...CHOICES, sessionModeProfile: restrictedProfile }, true);
      expect(await screen.findByRole('button', { name: 'Invite link for Salon' })).toBeVisible();
      expect(screen.getByText(/Anyone with the invite link can read everyone/)).toBeVisible();
    });

    it('offers a same-admin local copy before asking for the password and keeps saved passwords out of the panel', async () => {
      const current = group({
        joinMode: 'group_password',
        passwordSet: true,
        passwordCopyId: 'd'.repeat(32),
        listed: true,
      });
      const post = jest.fn(async () => respond({ groups: [current] }));
      jest.mocked(readGroupLinks).mockResolvedValueOnce(['lake-stone-forest-moon']);
      render(
        <AdminWorkerGroupsPanel
          canAdminWorker
          sessionId={SESSION_ID}
          sessionConfig={CHOICES}
          sessionSlug="alpha"
          workerAuthContext={{ account: ADDRESS }}
          workerUrl="https://session-worker.example"
          postSignedRequest={post}
          autoLoad
        />,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Invite link for Salon' }));
      expect(await screen.findByText('Copied')).toBeVisible();
      expect(readGroupLinks).toHaveBeenCalledWith(
        expect.objectContaining({ account: ADDRESS }),
        expect.objectContaining({ groupId: 'salon' }),
      );
      expect(screen.queryByLabelText('Current group password')).toBeNull();
      expect(document.body.textContent).not.toContain('lake-stone');
    });
    it('ties a newly saved manual password to its browser copy without uploading the password', async () => {
      const current = group({ joinMode: 'group_password', passwordSet: false, passwordCopyId: '', listed: true });
      const post = jest.fn(async ({ action }: Request) =>
        action === 'groups/list'
          ? respond({ groups: [current] })
          : respond({ groupId: 'salon', passwordSet: true, signerSetAt: '2026-11-12T00:00:00.000Z' }),
      );
      jest.mocked(keepNewGroupPassword).mockResolvedValueOnce('c'.repeat(32));
      render(
        <AdminWorkerGroupsPanel
          canAdminWorker
          sessionId={SESSION_ID}
          sessionConfig={CHOICES}
          sessionSlug="alpha"
          workerAuthContext={{ account: ADDRESS }}
          workerUrl="https://session-worker.example"
          postSignedRequest={post}
          autoLoad
        />,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Password for Salon' }));
      fireEvent.change(screen.getByLabelText('New group password'), { target: { value: 'lake-stone-forest-moon' } });
      fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
      await screen.findByTestId('ce-admin-worker-group-password-reveal');
      expect(keepNewGroupPassword).toHaveBeenCalledWith(
        expect.objectContaining({ account: ADDRESS }),
        expect.objectContaining({ groupId: 'salon' }),
        'lake-stone-forest-moon',
      );
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'groups/password/set',
          body: expect.objectContaining({ passwordCopyId: 'c'.repeat(32) }),
        }),
      );
      expect(JSON.stringify(post.mock.calls)).not.toContain('lake-stone');
    });

    it('replaces a confirmed group password without a first-save id and only caches the successful change', async () => {
      const current = group({
        joinMode: 'group_password',
        passwordSet: true,
        passwordCopyId: 'a'.repeat(32),
        listed: true,
      });
      const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
      const post = jest.fn(async ({ action, body }: Request) => {
        if (action === 'groups/list') return respond({ groups: [current] });
        if (body?.passwordCopyId) throw new Error('worker_group_password_already_set');
        return respond({ groupId: 'salon', passwordSet: true, signerSetAt: '2026-11-12T00:00:00.000Z' });
      });
      jest.mocked(keepNewGroupPassword).mockResolvedValue('c'.repeat(32));
      jest.mocked(keepVerifiedGroupPassword).mockClear();
      render(
        <AdminWorkerGroupsPanel
          canAdminWorker
          sessionId={SESSION_ID}
          sessionConfig={{ ...CHOICES, sessionModeProfile: restrictedProfile }}
          sessionSlug="alpha"
          workerAuthContext={{ account: ADDRESS }}
          workerUrl="https://session-worker.example"
          postSignedRequest={post}
          autoLoad
        />,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Password for Salon' }));
      const next = 'lake-stone-forest-moon';
      fireEvent.change(screen.getByLabelText('New group password'), { target: { value: next } });
      const change = screen.getByRole('button', { name: 'New password' });
      fireEvent.click(change);
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(post.mock.calls.map(([r]) => r.action)).toEqual(['groups/list']);
      expect(keepVerifiedGroupPassword).not.toHaveBeenCalled();
      post.mockRejectedValueOnce(new Error('Save refused'));
      fireEvent.click(change);
      await waitFor(() => expect(change).toBeEnabled());
      expect(screen.queryByTestId('ce-admin-worker-group-password-reveal')).toBeNull();
      expect(keepVerifiedGroupPassword).not.toHaveBeenCalled();
      fireEvent.click(change);
      await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
      expect(post.mock.calls.at(-1)?.[0].body).not.toHaveProperty('passwordCopyId');
      expect(await screen.findByTestId('ce-admin-worker-group-password-reveal')).toBeVisible();
      expect(screen.getByText(/An encrypted copy is saved in this browser/)).toBeVisible();
      expect(keepVerifiedGroupPassword).toHaveBeenCalledTimes(1);
      expect(keepVerifiedGroupPassword).toHaveBeenCalledWith(
        expect.objectContaining({ account: ADDRESS }),
        expect.objectContaining({ groupId: 'salon', passwordCopyId: '' }),
        next,
      );
      const writes = post.mock.calls.map(([r]) => r).filter((r) => r.action === 'groups/password/set');
      expect(writes).toHaveLength(2);
      for (const { body } of writes) expect(body).not.toHaveProperty('passwordCopyId');
      expect(JSON.stringify(writes)).not.toContain(next);
      jest.mocked(keepNewGroupPassword).mockResolvedValue(undefined);
    });

    it.each(['unrestricted', 'blocked storage'] as const)(
      'keeps a replacement available to copy by hand when a browser copy cannot be reused (%s)',
      async (mode) => {
        jest.spyOn(window, 'confirm').mockReturnValue(true);
        const current = group({ joinMode: 'group_password', passwordSet: true, listed: true });
        const post = jest.fn(async ({ action }: Request) =>
          action === 'groups/list' ? respond({ groups: [current] }) : respond({ groupId: 'salon', passwordSet: true }),
        );
        jest.mocked(keepVerifiedGroupPassword).mockClear();
        if (mode === 'blocked storage')
          jest.mocked(keepVerifiedGroupPassword).mockRejectedValueOnce(new Error('blocked'));
        render(
          <AdminWorkerGroupsPanel
            canAdminWorker
            sessionId={SESSION_ID}
            sessionConfig={{
              ...CHOICES,
              sessionModeProfile: mode === 'blocked storage' ? restrictedProfile : undefined,
            }}
            sessionSlug="alpha"
            workerAuthContext={{ account: ADDRESS }}
            workerUrl="https://session-worker.example"
            postSignedRequest={post}
            autoLoad
          />,
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Password for Salon' }));
        fireEvent.change(screen.getByLabelText('New group password'), { target: { value: 'silver-lake-morning' } });
        fireEvent.click(screen.getByRole('button', { name: 'New password' }));
        const reveal = await screen.findByTestId('ce-admin-worker-group-password-reveal');
        expect(reveal).toHaveTextContent('Keep a copy');
        expect(reveal).toHaveTextContent('silver-lake-morning');
        expect(keepVerifiedGroupPassword).toHaveBeenCalledTimes(mode === 'blocked storage' ? 1 : 0);
      },
    );

    it('copies a registered group invite without the Worker address, including from Saved links', async () => {
      const worker = 'https://salon.team.workers.dev';
      const previous = global.fetch;
      const enabled = process.env.REACT_APP_CE_SESSION_DIRECTORY;
      process.env.REACT_APP_CE_SESSION_DIRECTORY = 'true';
      const lookup = jest
        .fn()
        .mockResolvedValue({ status: 200, json: async () => ({ worker, sessionId: SESSION_ID }) });
      global.fetch = lookup;
      const current = group({
        joinMode: 'group_password',
        passwordSet: true,
        listed: true,
        passwordCopyId: 'a'.repeat(32),
      });
      const post = jest.fn(async () =>
        respond({
          groups: [
            current,
            group({ groupId: 'garden', label: 'Garden', joinMode: 'open', memberVisibility: 'session' }),
          ],
        }),
      );
      const password = 'orange + violet & lime';
      jest.mocked(readGroupLinks).mockResolvedValueOnce([password]).mockResolvedValueOnce([password]);
      try {
        render(
          <AdminWorkerGroupsPanel
            canAdminWorker
            sessionId={SESSION_ID}
            sessionConfig={{ ...CHOICES, sessionDirectory: 'link' }}
            sessionSlug="alpha"
            workerAuthContext={{ account: ADDRESS }}
            workerUrl={worker}
            postSignedRequest={post}
            autoLoad
            voiceEnabled
          />,
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Invite link for Salon' }));
        expect(await screen.findByText('Copied')).toBeVisible();
        const expected =
          window.location.origin + '/session/alpha?joinGroup=salon#groupInvite=' + encodeURIComponent('gp:' + password);
        expect(copyText).toHaveBeenLastCalledWith(expected);
        fireEvent.click(screen.getByRole('button', { name: 'Saved links' }));
        expect(await screen.findByRole('textbox', { name: 'Copy the link to Salon' })).toHaveValue(expected);
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Copy link 1' }));
        });
        expect(copyText).toHaveBeenLastCalledWith(expected);
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Invite link for Garden' }));
        });
        expect(copyText).toHaveBeenLastCalledWith(window.location.origin + '/session/alpha?joinGroup=garden');
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(lookup).toHaveBeenCalledWith(
          '/session-directory/v1/sessions/alpha',
          expect.objectContaining({
            method: 'GET',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'error',
          }),
        );
        expect(JSON.stringify(lookup.mock.calls)).not.toContain(password);
        expect(readGroupLinks).toHaveBeenLastCalledWith(
          expect.objectContaining({ workerUrl: worker }),
          expect.anything(),
        );
        expect(post).toHaveBeenCalledTimes(1);
      } finally {
        global.fetch = previous;
        if (enabled === undefined) delete process.env.REACT_APP_CE_SESSION_DIRECTORY;
        else process.env.REACT_APP_CE_SESSION_DIRECTORY = enabled;
      }
    });

    it('copies an existing password invite without resetting the group or sending the password to the Worker', async () => {
      const post = jest.fn(async ({ action }: Request) => {
        expect(action).toBe('groups/list');
        return respond({ groups: [group({ joinMode: 'group_password', passwordSet: true, listed: true })] });
      });
      renderPanel(post, CHOICES, true);
      fireEvent.click(await screen.findByRole('button', { name: 'Invite link for Salon' }));
      const field = screen.getByLabelText('Current group password');
      const copy = screen.getByRole('button', { name: 'Copy invite link' });
      expect(screen.queryByRole('button', { name: 'Invite link for Salon' })).not.toBeInTheDocument();
      expect(field).toHaveFocus();
      expect(field).toHaveAttribute('type', 'password');
      expect(copy).toBeDisabled();
      fireEvent.change(field, { target: { value: 'sample-moon-copper-train' } });
      fireEvent.click(copy);
      expect(await screen.findByText('Copied')).toBeVisible();
      const link = new URL(jest.mocked(copyText).mock.calls.at(-1)?.[0] as string);
      expect(link.pathname).toBe('/session/alpha');
      expect(link.searchParams.get('joinGroup')).toBe('salon');
      expect(link.searchParams.get('worker')).toBe('https://session-worker.example');
      expect(link.search).not.toContain('sample-moon-copper-train');
      expect(decodeURIComponent(link.hash)).toBe('#groupInvite=gp:sample-moon-copper-train');
      expect(screen.queryByDisplayValue('sample-moon-copper-train')).toBeNull();
      expect(JSON.stringify(post.mock.calls)).not.toContain('sample-moon-copper-train');
      expect(post).toHaveBeenCalledTimes(1);
    });
    it.each([
      { joinMode: 'admin_add' },
      { joinMode: 'one_use' },
      { joinMode: 'group_password', passwordSet: false },
      { joinMode: 'group_password', passwordSet: true, joinEndsAt: '2020-04-01T00:00:00.000Z' },
    ])('never offers a reusable link for %p', async (fields) => {
      const post = jest.fn(async () => respond({ groups: [group(fields)] }));
      renderPanel(post, CHOICES, true);
      expect(await screen.findByText('Salon')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Invite link for Salon' })).toBeNull();
    });

    it('keeps a set password through an edit, and reads the list again when the mode changes', async () => {
      let stored: Record<string, unknown> = group({ joinMode: 'group_password', passwordSet: true, listed: true });
      const postSignedRequest = jest.fn(async ({ action, body }: Request) => {
        if (action === 'groups/list') return respond({ groups: [stored] });
        if (action === 'groups/update') {
          // Like the Worker, the update reply has no admin-only fields.
          const { label, joinMode, listed } = body?.group as Record<string, unknown>;
          const reply: Record<string, unknown> = { ...stored, label, joinMode, listed };
          delete reply.passwordSet;
          stored = { ...stored, ...reply };
          return respond({ group: reply });
        }
        throw new Error(`unexpected ${action}`);
      });
      const lists = () => postSignedRequest.mock.calls.filter(([request]) => request.action === 'groups/list');
      renderPanel(postSignedRequest);
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      await screen.findByRole('button', { name: 'Edit Salon' });
      expect(screen.queryByText('No password yet: no one can join.')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Edit Salon' }));
      fireEvent.change(screen.getByTestId('ce-admin-worker-group-edit-label'), { target: { value: 'Salon 2' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
      expect(await screen.findByText('Group updated.')).toBeInTheDocument();
      expect(screen.queryByText('No password yet: no one can join.')).not.toBeInTheDocument();
      expect(lists()).toHaveLength(1);

      fireEvent.click(screen.getByRole('button', { name: 'Edit Salon 2' }));
      fireEvent.change(document.getElementById('worker-group-edit-mode')!, { target: { value: 'open' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save group' }));
      expect(await screen.findByText('Group updated.')).toBeInTheDocument();
      await waitFor(() => expect(lists()).toHaveLength(2));
    });

    it('creates a Group Password group, sets its signer and shows the password once', async () => {
      const postSignedRequest = jest.fn(async ({ action, body }: Request) => {
        if (action === 'groups/create') {
          const { joinMode, listed } = body?.group as Record<string, unknown>;
          return respond({ group: group({ joinMode, listed, passwordSet: false }) });
        }
        if (action === 'groups/password/set')
          return respond({ groupId: 'salon', passwordSet: true, signerSetAt: '2026-11-12T00:00:00.000Z' });
        throw new Error(`unexpected ${action}`);
      });
      renderPanel(postSignedRequest);
      fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-mode'), {
        target: { value: 'group_password' },
      });
      fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-label'), { target: { value: 'Salon' } });
      // The field opens with a generated three-word password, the strong default.
      const generated = (screen.getByLabelText('Group password') as HTMLInputElement).value;
      expect(generated).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
      expect(screen.getByRole('button', { name: 'Create Group' })).toBeEnabled();
      // Clearing it to type another doesn't refill it.
      fireEvent.change(screen.getByLabelText('Group password'), { target: { value: '' } });
      expect(screen.getByLabelText('Group password')).toHaveValue('');
      fireEvent.change(screen.getByLabelText('Group password'), { target: { value: 'short' } });
      expect(screen.getByRole('button', { name: 'Create Group' })).toBeDisabled();
      // A joiner's typed text is trimmed, so a password with an edge space could never be entered.
      fireEvent.change(screen.getByLabelText('Group password'), { target: { value: 'river-stone-lamp ' } });
      expect(screen.getByText('No spaces at the start or end.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create Group' })).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Group password'), { target: { value: 'river-stone-lamp-oak-moss' } });
      fireEvent.click(screen.getByRole('checkbox', { name: 'Show in the group list' }));
      fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));

      const reveal = await screen.findByTestId('ce-admin-worker-group-password-reveal');
      expect(reveal).toHaveTextContent('river-stone-lamp-oak-moss');
      const [create, setPassword] = postSignedRequest.mock.calls.map(([request]) => request);
      expect(create.body?.group).toMatchObject({ joinMode: 'group_password', listed: false });
      expect(JSON.stringify(create.body)).not.toContain('river-stone');
      expect(setPassword).toMatchObject({ action: 'groups/password/set', body: { groupId: 'salon' } });
      expect(saveWorkerGroupPassword).toHaveBeenCalledWith(
        expect.objectContaining({ password: 'river-stone-lamp-oak-moss', groupId: 'salon', sessionId: SESSION_ID }),
      );
      expect(JSON.stringify(setPassword.body)).not.toContain('river-stone');

      // Leave both a previous reveal and a failed clipboard fallback open across replacement.
      jest.spyOn(window, 'confirm').mockReturnValue(true);
      fireEvent.click(screen.getByRole('button', { name: 'Password for Salon' }));
      const rotate = async (value: string) => {
        fireEvent.change(screen.getByLabelText('New group password'), { target: { value } });
        fireEvent.click(screen.getByRole('button', { name: 'New password' }));
        await screen.findByText(value);
        expect(screen.getAllByTestId('ce-admin-worker-group-password-reveal')).toHaveLength(1);
      };
      await rotate('silver-lake-morning');
      expect(reveal).not.toBeInTheDocument();
      jest.mocked(copyText).mockResolvedValueOnce(false);
      fireEvent.click(screen.getByRole('button', { name: 'Copy link with password' }));
      expect(((await screen.findByLabelText('Link to copy')) as HTMLInputElement).value).toContain(
        'silver-lake-morning',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Invite link for Salon' }));
      const original = await screen.findByLabelText('Current group password');
      await rotate('mountain-trail-evening');
      expect(screen.queryByLabelText('Link to copy')).toBeNull();
      expect(original).not.toBeInTheDocument();
      expect(screen.queryByText('silver-lake-morning')).toBeNull();
    });

    it('makes one-use links shown once and revokes them by hash', async () => {
      const counts = { unused: 1, used: 1, revoked: 0 };
      const listed = [
        { hash: 'a'.repeat(64), state: 'unused' },
        { hash: 'b'.repeat(64), state: 'used', usedAt: '2026-11-20T10:00:00.000Z' },
      ];
      const postSignedRequest = jest.fn(async ({ action, body }: Request) => {
        if (action === 'groups/list')
          return respond({ groups: [group({ joinMode: 'one_use', listed: false, invites: counts })] });
        if (action === 'groups/invites/list') return respond({ groupId: 'salon', invites: listed, counts });
        if (action === 'groups/invites/add')
          return respond({ groupId: 'salon', added: 2, counts: { ...counts, unused: 3 } });
        if (action === 'groups/invites/revoke')
          return respond({ groupId: 'salon', revoked: 1, counts: { unused: 0, used: 1, revoked: 1 } });
        throw new Error(`unexpected ${action} ${JSON.stringify(body)}`);
      });
      renderPanel(postSignedRequest, CHOICES, true);
      expect(await screen.findByText('Not in the group list')).toBeInTheDocument();
      expect(screen.getByText('One-use URLs', { selector: 'span' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Invites for Salon' }));
      expect(await screen.findByText('aaaaaaaa')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Revoke link bbbbbbbb' })).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('How many'), { target: { value: '2' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create one-use links' }));
      const fresh = await screen.findByTestId('ce-admin-worker-group-fresh-invites');
      const add = postSignedRequest.mock.calls
        .map(([request]) => request)
        .find((r) => r.action === 'groups/invites/add');
      const hashes = add?.body?.hashes as string[];
      expect(hashes).toHaveLength(2);
      hashes.forEach((hash) => expect(hash).toMatch(/^[0-9a-f]{64}$/));
      expect(fresh).toHaveTextContent('they won’t be shown again');

      jest.spyOn(window, 'confirm').mockReturnValue(true);
      fireEvent.click(screen.getByRole('button', { name: 'Revoke link aaaaaaaa' }));
      expect(await screen.findByText('1 link revoked.')).toBeInTheDocument();
      const revoke = postSignedRequest.mock.calls
        .map(([request]) => request)
        .find((r) => r.action === 'groups/invites/revoke');
      expect(revoke?.body).toMatchObject({ groupId: 'salon', hashes: ['a'.repeat(64)] });
    });
  });
});
