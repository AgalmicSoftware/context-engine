import { groupAccessCall, type GroupAccess } from './groupAccessVoice';
import { keepGroupLinks } from '../../../domains/worker/groupLinkCopies';
import { addWorkerGroupInvites, addWorkerGroupMember } from '../../../domains/worker/workerGroupPorts';
import { saveWorkerGroupPassword } from '../../../domains/worker/workerGroupSecrets';

jest.mock('../../../domains/worker/groupLinkCopies', () => ({ keepGroupLinks: jest.fn(async () => {}) }));
jest.mock('../../../domains/worker/workerGroupPorts', () => ({
  workerGroupJoinHasEnded: jest.requireActual<typeof import('../../../domains/worker/workerGroupPorts')>(
    '../../../domains/worker/workerGroupPorts',
  ).workerGroupJoinHasEnded,
  addWorkerGroupInvites: jest.fn(async () => ({ added: 2, counts: { unused: 2, revoked: 0, used: 0 } })),
  addWorkerGroupMember: jest.fn(async () => ({ group: { groupId: 'willow', memberCount: 1 } })),
}));
jest.mock('../../../domains/worker/workerGroupSecrets', () => ({
  makeOneUseInvites: jest.fn(async () => [
    { hash: 'mock-hash-1', secret: 'fiction-a' },
    { hash: 'mock-hash-2', secret: 'fiction-b' },
  ]),
  saveWorkerGroupPassword: jest.fn(async () => ({ groupId: 'maple', passwordSet: true })),
}));
jest.mock('../../SBTs/createSbtGroupPasswordHelpers', () => ({
  generateWorkerGroupPassphrase: () => 'fiction-password',
}));

function setup() {
  const access: GroupAccess = {
    target: {
      account: 'organiser',
      workerUrl: 'https://example.test',
      sessionId: 'test-room',
      sessionSlug: 'room',
      postSignedRequest: jest.fn(),
    },
    groups: [
      { groupId: 'cedar', label: 'Cedar', joinMode: 'open', memberVisibility: 'session' },
      { groupId: 'fern', label: 'Fern', joinMode: 'one_use', memberVisibility: 'session' },
      {
        groupId: 'maple',
        label: 'Maple',
        joinMode: 'group_password',
        memberVisibility: 'session',
        passwordSet: false,
        passwordCopyId: '',
      },
      { groupId: 'willow', label: 'Willow', joinMode: 'admin_add', memberVisibility: 'session' },
    ],
    address: '0x' + '1'.repeat(40),
    report: jest.fn(),
    changed: jest.fn(),
  };
  const controller = new AbortController();
  const call = groupAccessCall(() => access, controller.signal);
  return {
    access,
    controller,
    observe: call.observe,
    run: async (name: string, args: Record<string, unknown> = {}) =>
      JSON.parse(await call.run(name, JSON.stringify(args))),
    say: (delta: string, event_id = crypto.randomUUID() as string) =>
      call.observe({ type: 'session.input_transcript.delta', event_id, delta }),
  };
}

describe('signed actions after Create', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });
  const fern = { group: 'Fern', count: 2 };
  it('requires a fresh, exact confirmation for one named action and never sends the codes to voice', async () => {
    const { run, say } = setup();
    say('Confirm Fern');
    expect((await run('prepare_access', fern)).saved).toBe(false);
    expect((await run('confirm_access', { group: 'Fern' })).ok).toBe(false);
    await run('prepare_access', fern);
    say('Do not confirm Fern.');
    expect((await run('confirm_access', { group: 'Fern' })).ok).toBe(false);
    expect(keepGroupLinks).not.toHaveBeenCalled();
    await run('prepare_access', fern);
    say('Confirm ');
    say('Fern.');
    const saved = await run('confirm_access', { group: 'Fern' });
    expect(saved).toMatchObject({ saved: true, count: 2, nextStep: expect.stringContaining('Admin') });
    expect(JSON.stringify(saved)).not.toMatch(/fiction|mock-hash/);
    expect(addWorkerGroupInvites).toHaveBeenCalledWith(
      expect.objectContaining({ hashes: ['mock-hash-1', 'mock-hash-2'] }),
    );
    expect((await run('confirm_access', { group: 'Fern' })).ok).toBe(false);
    expect(addWorkerGroupInvites).toHaveBeenCalledTimes(1);
  });
  it('rejects an open group, a missing count, an ambiguous name and a cancelled or disconnected proposal', async () => {
    const { access, controller, run, say } = setup();
    for (const input of [{ group: 'Cedar' }, { group: 'Fern' }, { ...fern, count: 0 }, { ...fern, count: 1.5 }]) {
      expect((await run('prepare_access', input)).ok).toBe(false);
    }
    await run('prepare_access', fern);
    say('Confirm Fern');
    await run('cancel_access');
    expect((await run('confirm_access', { group: 'Fern' })).ok).toBe(false);
    await run('prepare_access', fern);
    say('Confirm Fern');
    access.groups.push({ ...access.groups[1], groupId: 'more' });
    expect((await run('confirm_access', { group: 'Fern' })).ok).toBe(false);
    access.groups.pop();
    await run('prepare_access', fern);
    say('Confirm Fern');
    controller.abort();
    expect((await run('confirm_access', { group: 'Fern' })).ok).toBe(false);
    expect(addWorkerGroupInvites).not.toHaveBeenCalled();
  });
  it('requires a new turn even if an earlier transcription arrives late', async () => {
    const { run, say, observe } = setup();
    const commit = (item_id: string) => observe({ type: 'input_audio_buffer.committed', item_id });
    const finish = (item_id: string) =>
      observe({ type: 'conversation.item.input_audio_transcription.completed', item_id, transcript: 'Confirm Fern' });
    const confirm = () => run('confirm_access', { group: 'Fern' });
    commit('early');
    say('Confirm Fern', 'earlier');
    await run('prepare_access', fern);
    finish('early');
    expect((await confirm()).ok).toBe(false);
    await run('prepare_access', fern);
    say('Confirm Fern', 'earlier');
    expect((await confirm()).ok).toBe(false);
    await run('prepare_access', fern);
    commit('fresh');
    finish('fresh');
    expect((await confirm()).saved).toBe(true);
    await run('prepare_access', fern);
    commit('fresh');
    finish('fresh');
    expect((await confirm()).ok).toBe(false);
    expect(addWorkerGroupInvites).toHaveBeenCalledTimes(1);
  });

  it('refuses closed self-join even when the deadline passes during readback', async () => {
    const { run, say, access } = setup();
    await run('prepare_access', fern);
    access.groups[1].joinEndsAt = new Date(0).toISOString();
    say('Confirm Fern');
    expect((await run('confirm_access', { group: 'Fern' })).ok).toBe(false);
    expect((await run('prepare_access', fern)).ok).toBe(false);
    expect(addWorkerGroupInvites).not.toHaveBeenCalled();
    access.groups[3].joinEndsAt = new Date(0).toISOString();
    expect((await run('prepare_access', { group: 'Willow' })).ok).toBe(true);
  });

  it('reports an uncertain result when a call ends during a save', async () => {
    const { run, say, access, controller } = setup();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    jest.mocked(addWorkerGroupInvites).mockImplementationOnce(async () => {
      controller.abort();
      await pending;
      return { added: 2, counts: { unused: 2, used: 0, revoked: 0 } };
    });
    await run('prepare_access', fern);
    say('Confirm Fern');
    const result = run('confirm_access', { group: 'Fern' });
    finish();
    await result;
    expect(access.report).toHaveBeenLastCalledWith('failed', expect.anything());
    expect(access.changed).not.toHaveBeenCalled();
  });

  it('stops before a write if the browser cannot keep the copy', async () => {
    const { run, say } = setup();
    jest.mocked(keepGroupLinks).mockRejectedValueOnce(new Error('not persisted'));
    await run('prepare_access', fern);
    say('Confirm Fern');
    expect((await run('confirm_access', { group: 'Fern' })).ok).toBe(false);
    expect(addWorkerGroupInvites).not.toHaveBeenCalled();
  });
  it('protects existing passwords and older Workers and never returns a generated password', async () => {
    const { run, say, access } = setup();
    const group = access.groups[2];
    group.passwordSet = true;
    expect((await run('prepare_access', { group: 'Maple' })).ok).toBe(false);
    group.passwordSet = false;
    delete group.passwordCopyId;
    expect((await run('prepare_access', { group: 'Maple' })).ok).toBe(false);
    group.passwordCopyId = '';
    await run('prepare_access', { group: 'Maple' });
    say('Confirm Maple');
    const saved = await run('confirm_access', { group: 'Maple' });
    expect(saved.saved).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('fiction-password');
    expect(saveWorkerGroupPassword).toHaveBeenCalledWith(
      expect.objectContaining({ passwordCopyId: expect.stringMatching(/^[a-f0-9]{32}$/) }),
    );
  });
  it('only adds the address present on screen at both preparation and confirmation', async () => {
    const { access, run, say } = setup();
    expect(JSON.stringify(await run('read_groups'))).not.toContain(access.address);
    const input = { group: 'Willow' };
    await run('prepare_access', input);
    say('Confirm Willow');
    access.address = '0x' + '2'.repeat(40);
    expect((await run('confirm_access', input)).ok).toBe(false);
    expect(addWorkerGroupMember).not.toHaveBeenCalled();
    await run('prepare_access', input);
    say('Confirm Willow');
    expect((await run('confirm_access', input)).saved).toBe(true);
    expect(addWorkerGroupMember).toHaveBeenCalledWith(
      expect.objectContaining({ principal: { kind: 'evm_address', address: access.address } }),
    );
  });
});
