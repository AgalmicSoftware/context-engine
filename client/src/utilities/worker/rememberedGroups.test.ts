// SPDX-License-Identifier: MPL-2.0

import {
  forgetOtherAccountsGroups,
  forgetRememberedGroups,
  readRememberedGroups,
  rememberGroups,
} from './rememberedGroups';
import { adoptTokenCaches, resetTokenCaches } from './workerAuthTokenCache';

const ALICE = '0x00000000000000000000000000000000000000A1';
const BOB = '0x00000000000000000000000000000000000000b2';
const session = { sessionId: '0x' + '1'.repeat(64), sessionSlug: 'remembered-test' };
const other = { sessionId: '0x' + '2'.repeat(64), sessionSlug: 'remembered-other' };

describe('remembered groups', () => {
  beforeEach(() => {
    localStorage.clear();
    adoptTokenCaches(ALICE);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps only the id and name of each group, for that account and session', () => {
    const group = { groupId: 'g1', label: 'Readers', adminAddresses: [BOB], memberCount: 4, passwordSet: true };
    rememberGroups(ALICE, session, [group]);

    expect(readRememberedGroups(ALICE.toLowerCase(), session)).toEqual([{ groupId: 'g1', label: 'Readers' }]);
    expect(readRememberedGroups(ALICE, other)).toEqual([]);
    expect(readRememberedGroups(BOB, session)).toEqual([]);
    expect(readRememberedGroups('', session)).toEqual([]);
    expect(localStorage.getItem('ce:rememberedGroups')).not.toContain(BOB.toLowerCase().slice(2));
    expect(localStorage.getItem('ce:rememberedGroups')).not.toContain('memberCount');
  });

  it('replaces a session’s groups with the latest, and forgets them once there are none', () => {
    rememberGroups(ALICE, session, [{ groupId: 'g1', label: 'Readers' }]);
    rememberGroups(ALICE, other, [{ groupId: 'g9', label: 'Writers' }]);
    rememberGroups(ALICE, session, [{ groupId: 'g2', label: 'Makers' }]);
    expect(readRememberedGroups(ALICE, session)).toEqual([{ groupId: 'g2', label: 'Makers' }]);

    rememberGroups(ALICE, session, []);
    expect(readRememberedGroups(ALICE, session)).toEqual([]);
    expect(readRememberedGroups(ALICE, other)).toEqual([{ groupId: 'g9', label: 'Writers' }]);

    rememberGroups(ALICE, other, []);
    expect(localStorage.getItem('ce:rememberedGroups')).toBeNull();
  });

  it('forgets one account’s groups when another account signs in or remembers its own', () => {
    rememberGroups(ALICE, session, [{ groupId: 'g1', label: 'Readers' }]);
    forgetOtherAccountsGroups(ALICE.toLowerCase());
    forgetOtherAccountsGroups('');
    expect(readRememberedGroups(ALICE, session)).toHaveLength(1);

    forgetOtherAccountsGroups(BOB);
    expect(localStorage.getItem('ce:rememberedGroups')).toBeNull();

    rememberGroups(ALICE, session, [{ groupId: 'g1', label: 'Readers' }]);
    resetTokenCaches(BOB);
    rememberGroups(BOB, other, [{ groupId: 'g9', label: 'Writers' }]);
    expect(readRememberedGroups(ALICE, session)).toEqual([]);
    expect(readRememberedGroups(BOB, other)).toEqual([{ groupId: 'g9', label: 'Writers' }]);
  });

  it('forgets everything on sign-out', () => {
    rememberGroups(ALICE, session, [{ groupId: 'g1', label: 'Readers' }]);
    forgetRememberedGroups();
    expect(localStorage.getItem('ce:rememberedGroups')).toBeNull();
  });

  it('ignores what it cannot read and survives storage that refuses', () => {
    localStorage.setItem('ce:rememberedGroups', '{not json');
    expect(readRememberedGroups(ALICE, session)).toEqual([]);
    localStorage.setItem(
      'ce:rememberedGroups',
      JSON.stringify({
        account: ALICE.toLowerCase(),
        sessions: { [`${session.sessionId}/${session.sessionSlug}`]: [{ groupId: 1 }] },
      }),
    );
    expect(readRememberedGroups(ALICE, session)).toEqual([]);

    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => rememberGroups(ALICE, session, [{ groupId: 'g1', label: 'Readers' }])).not.toThrow();
  });
});

describe('remembered groups after a sign-out or account switch', () => {
  beforeEach(() => {
    localStorage.clear();
    adoptTokenCaches(ALICE);
  });

  it('remembers nothing a load brings back after this tab signed out', () => {
    resetTokenCaches('');
    rememberGroups(ALICE, session, [{ groupId: 'g1', label: 'Readers' }]);
    expect(localStorage.getItem('ce:rememberedGroups')).toBeNull();
  });

  it('remembers nothing for this tab once another tab signed out or switched account', () => {
    localStorage.setItem('ce:workerSignIns:v1', 'another-tab');
    rememberGroups(ALICE, session, [{ groupId: 'g1', label: 'Readers' }]);
    expect(localStorage.getItem('ce:rememberedGroups')).toBeNull();
  });

  it('remembers nothing for an account this tab is no longer signed in as', () => {
    resetTokenCaches(BOB);
    rememberGroups(ALICE, session, [{ groupId: 'g1', label: 'Readers' }]);
    expect(localStorage.getItem('ce:rememberedGroups')).toBeNull();
    rememberGroups(BOB, session, [{ groupId: 'g2', label: 'Makers' }]);
    expect(readRememberedGroups(BOB, session)).toEqual([{ groupId: 'g2', label: 'Makers' }]);
  });
});
