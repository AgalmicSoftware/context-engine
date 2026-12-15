import { publishPendingWorkerGroupDrafts } from './sessionWizardPendingWorkerGroupPublish';
import type { PendingWorkerGroupDraft } from './sessionWizardPendingWorkerGroups';
import { postSignedAdminWorkerRequest } from '../../utilities/worker/signedAdminWorkerRequest';
import { SIGN_IN_LIMIT_WINDOW_MS, waitOutSignInLimit } from '../../utilities/worker/signInLimitWait';
import { createWorkerAuthRemoteError } from '../../utilities/worker/workerAuthRemoteError';

const SESSION_ID = `0x${'12'.repeat(16)}`;
const ADMIN_ADDRESS = `0x${'34'.repeat(20)}`;
const draft: PendingWorkerGroupDraft = {
  groupId: 'group-draft-1',
  label: 'Research team',
  description: 'Reviews research questions.',
  imageUrl: 'https://images.example.test/research.png',
  tags: ['policy'],
  documentURLs: ['https://docs.example.test/brief'],
  memberLimit: '25',
  joinEndsAt: '2099-01-02T03:04',
  adminAddress: ADMIN_ADDRESS,
  joinMode: 'admin_add',
  memberVisibility: 'members',
  removalAuth: 'admin_only',
};

const payloadGroup = {
  groupId: draft.groupId,
  label: draft.label,
  description: draft.description,
  imageUrl: draft.imageUrl,
  tags: ['research', 'policy'],
  documentURLs: draft.documentURLs,
  memberLimit: 25,
  joinEndsAt: new Date('2099-01-02T03:04').toISOString(),
  adminAddress: ADMIN_ADDRESS,
  joinMode: draft.joinMode,
  memberVisibility: draft.memberVisibility,
  removalAuth: draft.removalAuth,
  sessionSlug: 'test-session',
  sessionId: SESSION_ID,
};

const workerRequestResult = (data: unknown) => ({
  baseUrl: 'https://worker.example',
  response: new Response(null, { status: 200 }),
  data,
});

describe('publishPendingWorkerGroupDrafts', () => {
  it('creates queued groups with stable IDs and the session default tags', async () => {
    const signTypedAdminAction = jest.fn(async (_input: unknown) => ({ auth: 'signed' }));
    const postSignedRequestImpl: jest.MockedFunction<typeof postSignedAdminWorkerRequest> = jest.fn(async (request) => {
      await request.signAdminAction({
        action: request.action || 'groups/create',
        body: request.body || {},
        chainId: null,
        workerUrl: 'https://worker.example',
      });
      return workerRequestResult({
        sessionSlug: 'test-session',
        sessionId: SESSION_ID,
        group: payloadGroup,
      });
    });

    await expect(
      publishPendingWorkerGroupDrafts({
        drafts: [draft],
        sessionConfig: { defaultGroupTags: ['research'] },
        sessionId: SESSION_ID,
        sessionSlug: 'test-session',
        signerAccount: ADMIN_ADDRESS,
        workerUrl: 'https://worker.example',
        signTypedAdminAction,
        postSignedRequestImpl,
      }),
    ).resolves.toEqual({ created: 1, reused: 0 });

    expect(postSignedRequestImpl).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'groups/create',
        path: '/admin/groups/create',
        body: expect.objectContaining({
          sessionId: SESSION_ID,
          group: expect.objectContaining({
            groupId: draft.groupId,
            tags: ['research', 'policy'],
            documentURLs: ['https://docs.example.test/brief'],
            memberLimit: 25,
            removalAuth: 'admin_only',
          }),
        }),
      }),
    );
    expect(signTypedAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ targetSlug: 'test-session', accountOverride: ADMIN_ADDRESS }),
    );
  });

  it('waits out the sign-in limit at the group that meets it, then creates the rest', async () => {
    // Create has spent two sign-ins on the settings, so the Worker refuses the fourth group's.
    const drafts = [1, 2, 3, 4, 5].map((n) => ({ ...draft, groupId: `group-draft-${n}`, label: `Organisation ${n}` }));
    const wait = jest.fn(async (_ms: number) => {});
    const waiting: boolean[] = [];
    let signIns = 0;
    const sign = jest.fn(async (_input: unknown) => {
      signIns += 1;
      if (signIns === 4) {
        throw createWorkerAuthRemoteError({
          kind: 'admin_nonce',
          payload: { error: 'Too many nonce requests.' },
          status: 429,
        });
      }
      return { auth: 'signed' };
    });
    const made: string[] = [];
    const postSignedRequestImpl: jest.MockedFunction<typeof postSignedAdminWorkerRequest> = jest.fn(async (request) => {
      await request.signAdminAction({
        action: request.action || 'groups/create',
        body: request.body || {},
        chainId: null,
        workerUrl: 'https://worker.example',
      });
      const group = (request.body as { group: { groupId: string } }).group;
      made.push(group.groupId);
      return workerRequestResult({
        sessionSlug: 'test-session',
        sessionId: SESSION_ID,
        group: { ...group, sessionSlug: 'test-session', sessionId: SESSION_ID },
      });
    });

    await expect(
      publishPendingWorkerGroupDrafts({
        drafts,
        sessionId: SESSION_ID,
        sessionSlug: 'test-session',
        signerAccount: ADMIN_ADDRESS,
        workerUrl: 'https://worker.example',
        // As the set-up page signs: each step waits the limit out once.
        signTypedAdminAction: (input) =>
          waitOutSignInLimit(() => sign(input), { onWaiting: (now) => waiting.push(now), wait }),
        postSignedRequestImpl,
      }),
    ).resolves.toEqual({ created: 5, reused: 0 });

    expect(wait).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledWith(SIGN_IN_LIMIT_WINDOW_MS);
    expect(waiting).toEqual([true, false]);
    expect(made).toEqual(drafts.map((entry) => entry.groupId));
  });

  it("refuses a queued group above the session's typed ceiling before any request", async () => {
    const postSignedRequestImpl = jest.fn();
    await expect(
      publishPendingWorkerGroupDrafts({
        drafts: [{ ...draft, memberLimit: '200' }],
        sessionConfig: { groupMemberCeiling: '50' },
        sessionId: SESSION_ID,
        sessionSlug: 'test-session',
        signerAccount: ADMIN_ADDRESS,
        workerUrl: 'https://worker.example',
        signTypedAdminAction: jest.fn(),
        postSignedRequestImpl,
      }),
    ).rejects.toThrow('from 1 to 50, the most members in a group');
    expect(postSignedRequestImpl).not.toHaveBeenCalled();
  });

  it('reuses an identical stable-ID group after a partial publish retry', async () => {
    const postSignedRequestImpl: jest.MockedFunction<typeof postSignedAdminWorkerRequest> = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('already exists'), { reason: 'worker_group_exists', status: 409 }))
      .mockResolvedValueOnce(
        workerRequestResult({
          sessionSlug: 'test-session',
          sessionId: SESSION_ID,
          groups: [payloadGroup],
        }),
      );

    await expect(
      publishPendingWorkerGroupDrafts({
        drafts: [draft],
        sessionConfig: { defaultGroupTags: ['research'] },
        sessionId: SESSION_ID,
        sessionSlug: 'test-session',
        signerAccount: ADMIN_ADDRESS,
        workerUrl: 'https://worker.example',
        signTypedAdminAction: jest.fn(),
        postSignedRequestImpl,
      }),
    ).resolves.toEqual({ created: 0, reused: 1 });

    expect(postSignedRequestImpl.mock.calls.map(([request]) => request.action)).toEqual([
      'groups/create',
      'groups/list',
    ]);
  });

  it('reuses a retried group when its removal setting matches or its Worker predates the setting', async () => {
    const retryAgainst = (existing: Record<string, unknown>, queued: PendingWorkerGroupDraft) =>
      publishPendingWorkerGroupDrafts({
        drafts: [queued],
        sessionConfig: { defaultGroupTags: ['research'] },
        sessionId: SESSION_ID,
        sessionSlug: 'test-session',
        signerAccount: ADMIN_ADDRESS,
        workerUrl: 'https://worker.example',
        signTypedAdminAction: jest.fn(),
        postSignedRequestImpl: jest
          .fn()
          .mockRejectedValueOnce(
            Object.assign(new Error('already exists'), { reason: 'worker_group_exists', status: 409 }),
          )
          .mockResolvedValueOnce(
            workerRequestResult({ sessionSlug: 'test-session', sessionId: SESSION_ID, groups: [existing] }),
          ),
      });
    const { removalAuth: _removalAuth, ...unsetGroup } = payloadGroup;

    await expect(retryAgainst({ ...payloadGroup, removalAuth: 'both' }, draft)).rejects.toThrow(
      'Queued Group "Research team" conflicts with an existing Worker Group.',
    );
    // An older Worker omits the setting, and saved the queued group without it the first time too.
    for (const removalAuth of ['admin_only', 'both'] as const) {
      await expect(retryAgainst(unsetGroup, { ...draft, removalAuth })).resolves.toEqual({ created: 0, reused: 1 });
    }
  });

  it('reuses a retried group whether its Worker names its one admin or lists them, unless they differ', async () => {
    const OTHER = `0x${'56'.repeat(20)}`;
    const retryAgainst = (existing: Record<string, unknown>) =>
      publishPendingWorkerGroupDrafts({
        drafts: [draft],
        sessionConfig: { defaultGroupTags: ['research'] },
        sessionId: SESSION_ID,
        sessionSlug: 'test-session',
        signerAccount: ADMIN_ADDRESS,
        workerUrl: 'https://worker.example',
        signTypedAdminAction: jest.fn(),
        postSignedRequestImpl: jest
          .fn()
          .mockRejectedValueOnce(
            Object.assign(new Error('already exists'), { reason: 'worker_group_exists', status: 409 }),
          )
          .mockResolvedValueOnce(
            workerRequestResult({ sessionSlug: 'test-session', sessionId: SESSION_ID, groups: [existing] }),
          ),
      });
    const { adminAddress: _adminAddress, ...listed } = payloadGroup;

    await expect(retryAgainst({ ...listed, adminAddresses: [ADMIN_ADDRESS] })).resolves.toEqual({
      created: 0,
      reused: 1,
    });
    for (const adminAddresses of [[ADMIN_ADDRESS, OTHER], [OTHER]]) {
      await expect(retryAgainst({ ...listed, adminAddresses })).rejects.toThrow(
        'Queued Group "Research team" conflicts with an existing Worker Group.',
      );
    }
  });

  it('reuses a group when the Worker canonicalizes host-only URLs', async () => {
    const postSignedRequestImpl: jest.MockedFunction<typeof postSignedAdminWorkerRequest> = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('already exists'), { reason: 'worker_group_exists', status: 409 }))
      .mockResolvedValueOnce(
        workerRequestResult({
          sessionSlug: 'test-session',
          sessionId: SESSION_ID,
          groups: [
            { ...payloadGroup, imageUrl: 'https://images.example.test/', documentURLs: ['https://docs.example.test/'] },
          ],
        }),
      );
    await expect(
      publishPendingWorkerGroupDrafts({
        drafts: [{ ...draft, imageUrl: 'https://images.example.test', documentURLs: ['https://docs.example.test'] }],
        sessionConfig: { defaultGroupTags: ['research'] },
        sessionId: SESSION_ID,
        sessionSlug: 'test-session',
        signerAccount: ADMIN_ADDRESS,
        workerUrl: 'https://worker.example',
        signTypedAdminAction: jest.fn(),
        postSignedRequestImpl,
      }),
    ).resolves.toEqual({ created: 0, reused: 1 });
  });

  it('uploads a selected draft image after Worker verification and persists its retry URL', async () => {
    const imageFile = new File(['image'], 'research.png', { type: 'image/png' });
    const uploadImageImpl = jest.fn(async (_input: unknown) => 'https://worker.example/storage/read?id=image-1');
    const getWorkerTokenImpl = jest.fn(async (_input: unknown) => 'worker-token');
    const onDraftImageUploaded = jest.fn((_groupId: string, _imageUrl: string) => undefined);
    const postSignedRequestImpl: jest.MockedFunction<typeof postSignedAdminWorkerRequest> = jest.fn(async () =>
      workerRequestResult({
        sessionSlug: 'test-session',
        sessionId: SESSION_ID,
        group: payloadGroup,
      }),
    );
    const imageDraft: PendingWorkerGroupDraft = {
      ...draft,
      imageUrl: '',
      imageFile,
      adminAddress: '',
    };

    await expect(
      publishPendingWorkerGroupDrafts({
        drafts: [imageDraft],
        sessionConfig: { defaultGroupTags: ['research'], storageProfile: { backend: 'cloudflare' } },
        sessionId: SESSION_ID,
        sessionSlug: 'test-session',
        signerAccount: ADMIN_ADDRESS,
        workerUrl: 'https://worker.example',
        signTypedAdminAction: jest.fn(),
        postSignedRequestImpl,
        uploadImageImpl,
        getWorkerTokenImpl,
        onDraftImageUploaded,
      }),
    ).resolves.toEqual({ created: 1, reused: 0 });

    expect(getWorkerTokenImpl).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionSlug: 'test-session',
        workerUrl: 'https://worker.example',
      }),
    );
    expect(uploadImageImpl).toHaveBeenCalledWith(
      expect.objectContaining({
        file: imageFile,
        sessionSlug: 'test-session',
        workerUrl: 'https://worker.example',
        credentialToken: 'worker-token',
        context: { account: ADMIN_ADDRESS },
      }),
    );
    expect(onDraftImageUploaded).toHaveBeenCalledWith(
      imageDraft.groupId,
      'https://worker.example/storage/read?id=image-1',
    );
    expect(postSignedRequestImpl).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          group: expect.objectContaining({
            imageUrl: 'https://worker.example/storage/read?id=image-1',
            adminAddress: ADMIN_ADDRESS,
          }),
        }),
      }),
    );
  });
});
