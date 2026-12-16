import {
  buildPendingWorkerGroupInput,
  createPendingWorkerGroupDraft,
  normalizePendingWorkerGroupDrafts,
  resolveDraftGroupMemberCeiling,
  serializePendingWorkerGroupDrafts,
  validatePendingWorkerGroupDrafts,
} from './sessionWizardPendingWorkerGroups';

describe('sessionWizardPendingWorkerGroups', () => {
  it('keeps the category through recovery and sends it first, before tags supplied by the session', () => {
    const draft = createPendingWorkerGroupDraft('Europe', {
      category: ' Region ',
      tags: ['Places', 'region'],
      joinMode: 'one_use',
    });
    const [restored] = normalizePendingWorkerGroupDrafts(serializePendingWorkerGroupDrafts([draft]));
    expect(restored.category).toBe('Region');
    expect(buildPendingWorkerGroupInput({ draft: restored, defaultTags: ['Host', 'places'] })).toMatchObject({
      label: 'Europe',
      joinMode: 'one_use',
      tags: ['Region', 'Places', 'Host'],
    });
    expect(validatePendingWorkerGroupDrafts([{ ...draft, category: 'x'.repeat(65) }], 10)).not.toEqual([]);
    expect(
      validatePendingWorkerGroupDrafts([{ ...draft, tags: Array.from({ length: 20 }, (_, i) => String(i)) }], 10),
    ).not.toEqual([]);
  });

  it.each(['one_use', 'group_password', 'open', 'admin_add'] as const)(
    'keeps %s on draft recovery and assigns the organiser on publish',
    (joinMode) => {
      const admin = `0x${'78'.repeat(20)}`;
      const group = createPendingWorkerGroupDraft('Neighbourhood', { joinMode });
      const [draft] = normalizePendingWorkerGroupDrafts(serializePendingWorkerGroupDrafts([group]));
      expect(buildPendingWorkerGroupInput({ defaultTags: [], draft, defaultAdminAddress: admin })).toMatchObject({
        joinMode,
        adminAddress: admin,
      });
    },
  );

  it('creates a stable Worker-compatible draft and normalizes open-group visibility', () => {
    const draft = createPendingWorkerGroupDraft(' Research team ', {
      groupId: 'Draft-1',
      joinMode: 'open',
      memberVisibility: 'admin_only',
    });

    expect(draft).toEqual({
      groupId: 'Draft-1',
      label: 'Research team',
      description: '',
      imageUrl: '',
      tags: [],
      documentURLs: [],
      memberLimit: '',
      joinEndsAt: '',
      adminAddress: '',
      joinMode: 'open',
      memberVisibility: 'session',
      removalAuth: 'both',
    });
    expect(buildPendingWorkerGroupInput({ defaultTags: ['research'], draft })).toEqual({
      groupId: 'Draft-1',
      label: 'Research team',
      tags: ['research'],
      joinMode: 'open',
      memberVisibility: 'session',
      removalAuth: 'both',
    });
  });

  it('restores only bounded, unique, Worker-compatible cache entries', () => {
    expect(
      normalizePendingWorkerGroupDrafts([
        { groupId: 'group-1', label: 'One', joinMode: 'open', memberVisibility: 'session' },
        { groupId: 'GROUP-1', label: 'Duplicate', joinMode: 'open', memberVisibility: 'session' },
        { groupId: 'bad/id', label: 'Invalid', joinMode: 'open', memberVisibility: 'session' },
      ]),
    ).toEqual([
      {
        groupId: 'group-1',
        label: 'One',
        description: '',
        imageUrl: '',
        tags: [],
        documentURLs: [],
        memberLimit: '',
        joinEndsAt: '',
        adminAddress: '',
        joinMode: 'open',
        memberVisibility: 'session',
        removalAuth: 'both',
      },
    ]);
  });

  it('keeps a queued removal setting and restores older or unknown ones as both', () => {
    expect(
      normalizePendingWorkerGroupDrafts([
        { groupId: 'kept', label: 'Kept', removalAuth: 'neither' },
        { groupId: 'older', label: 'Older' },
        { groupId: 'unknown', label: 'Unknown', removalAuth: 'owner_only' },
      ]).map((draft) => draft.removalAuth),
    ).toEqual(['neither', 'both', 'both']);
  });

  it('builds the complete Worker Group metadata contract and merges default tags', () => {
    const draft = createPendingWorkerGroupDraft('Research team', {
      groupId: 'research-team',
      description: 'Reviews research questions.',
      imageUrl: 'https://images.example.test/research.png',
      tags: ['Research', 'Policy'],
      documentURLs: ['https://docs.example.test/brief'],
      memberLimit: '25',
      joinEndsAt: '2099-01-02T03:04',
      adminAddress: `0x${'34'.repeat(20)}`,
      joinMode: 'admin_add',
      memberVisibility: 'members',
      removalAuth: 'member_only',
    });

    expect(buildPendingWorkerGroupInput({ defaultTags: ['research', 'Session'], draft })).toEqual({
      groupId: 'research-team',
      label: 'Research team',
      description: 'Reviews research questions.',
      imageUrl: 'https://images.example.test/research.png',
      tags: ['research', 'Session', 'Policy'],
      documentURLs: ['https://docs.example.test/brief'],
      memberLimit: 25,
      joinEndsAt: new Date('2099-01-02T03:04').toISOString(),
      adminAddress: `0x${'34'.repeat(20)}`,
      joinMode: 'admin_add',
      memberVisibility: 'members',
      removalAuth: 'member_only',
    });
  });

  it('blocks publishing when a queued group no longer has a name', () => {
    expect(
      validatePendingWorkerGroupDrafts(
        [{ groupId: 'group-1', label: '', description: '', joinMode: 'open', memberVisibility: 'session' }],
        1000,
      ),
    ).toContain('Group 1 needs a name.');
  });

  it('rejects unsafe rich metadata before publishing', () => {
    expect(
      validatePendingWorkerGroupDrafts(
        [
          {
            groupId: 'group-1',
            label: 'Research',
            imageUrl: 'http://images.example.test/group.png',
            tags: ['Research', 'research'],
            documentURLs: ['http://docs.example.test/brief'],
            memberLimit: '0',
            joinEndsAt: '2020-01-01T00:00',
            adminAddress: 'not-an-address',
            joinMode: 'open',
            memberVisibility: 'session',
          },
        ],
        1000,
      ),
    ).toEqual(
      expect.arrayContaining([
        'Group 1 image must use a public HTTPS URL.',
        'Group 1 tags must be unique, non-empty, and 64 characters or fewer.',
        'Group 1 references must be unique public HTTPS URLs.',
        'Group 1 member limit must be a whole number from 1 to 1,000, the most members in a group.',
        'Group 1 join deadline must be in the future.',
        'Group 1 admin address must be a valid Ethereum address.',
      ]),
    );
  });

  it('bounds member limits by the session ceiling typed on /new, not a fixed 1,000', () => {
    const group = (memberLimit: string) => [
      {
        groupId: 'group-1',
        label: 'Room',
        description: '',
        joinMode: 'open',
        memberVisibility: 'session',
        memberLimit,
      },
    ];
    expect(validatePendingWorkerGroupDrafts(group('2000'), resolveDraftGroupMemberCeiling('5000'))).toEqual([]);
    expect(validatePendingWorkerGroupDrafts(group('200'), resolveDraftGroupMemberCeiling('50'))).toEqual([
      'Group 1 member limit must be a whole number from 1 to 50, the most members in a group.',
    ]);
    expect(['', ' ', 'abc', '0', '20000'].map(resolveDraftGroupMemberCeiling)).toEqual([
      10000, 10000, 10000, 10000, 10000,
    ]);
    expect(resolveDraftGroupMemberCeiling(250)).toBe(250);
  });
});
