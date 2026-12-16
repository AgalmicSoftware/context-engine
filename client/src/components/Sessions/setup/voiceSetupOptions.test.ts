import { defaultSessionSetupProfile, MEMBER_RESULTS, PUBLIC_RESULTS } from './sessionSetupProfile';
import { applyVoiceOptions, readVoiceOptions, updateVoiceGroups, type VoiceForm } from './voiceSetupOptions';
import { createPendingWorkerGroupDraft, MAX_PENDING_WORKER_GROUP_DRAFTS } from '../sessionWizardPendingWorkerGroups';

const form = (): VoiceForm => ({
  draft: { sessionModeProfile: defaultSessionSetupProfile(), unrelated: 'unchanged' },
  groups: [],
  googleSignInSupported: true,
  manualInputSupported: true,
});
describe('voice editing the new session draft', () => {
  it('reads and edits a group category without changing join rules, membership or ownership', () => {
    const groups = updateVoiceGroups(form(), 'add_groups', {
      names: ['Asia', 'Europe'],
      category: ' Region ',
      joinMode: 'one_use',
    });
    expect(readVoiceOptions({ ...form(), groups }).groups?.map((g) => g.category)).toEqual(['Region', 'Region']);
    const moved = updateVoiceGroups({ ...form(), groups }, 'change_group', { number: 2, category: 'Area' });
    expect(moved[1]).toEqual({ ...groups[1], category: 'Area' });
    expect(moved[0]).toEqual(groups[0]);
    expect(() =>
      updateVoiceGroups(form(), 'add_groups', { names: ['A'], category: 'x'.repeat(65), joinMode: 'open' }),
    ).toThrow();
    expect(() =>
      updateVoiceGroups(form(), 'add_groups', { names: ['A'], category: 'gp:sample', joinMode: 'open' }),
    ).toThrow();
  });
  it('toggles the public link without listing a session or changing who sees answers', () => {
    const state = { ...form(), directoryAvailable: true };
    expect(readVoiceOptions(state).publicLink).toBe(true);
    const off = applyVoiceOptions(state, { publicLink: false });
    expect(off.draft.sessionDirectory).toBe('off');
    expect(readVoiceOptions({ ...state, draft: off.draft }).publicLink).toBe(false);
    expect(off.sections).toContain('basics');
    const on = applyVoiceOptions({ ...state, draft: off.draft }, { publicLink: true });
    expect(on.draft.sessionDirectory).toBe('link');
    expect(on.draft.sessionModeProfile).toEqual(state.draft.sessionModeProfile);
    expect(() => applyVoiceOptions(form(), { publicLink: true })).toThrow(/link/i);
    expect(() => applyVoiceOptions(state, { publicLink: 'listed' })).toThrow();
  });

  it('adds both requested groups in one step and does not duplicate them on retry', () => {
    const state = form();
    const input = { names: ['Slide', 'Handlebars'] };
    const groups = updateVoiceGroups(state, 'add_groups', input);
    expect(groups.map(({ label }) => label)).toEqual(input.names);
    expect(groups.map(({ joinMode }) => joinMode)).toEqual(['open', 'open']);
    expect(groups[0].groupId).not.toEqual(groups[1].groupId);
    expect(updateVoiceGroups({ ...state, groups }, 'add_groups', { names: [' slide ', 'Handlebars'] })).toEqual(groups);
    expect(state.groups).toEqual([]);
  });
  it('keeps invite links, claim codes and group password tokens out of names, tags and voice readback', () => {
    const tokens = ['https://example.org/#groupInvite=sample', 'a'.repeat(32), 'gp:test-only'];
    const groups = [createPendingWorkerGroupDraft('Readers', { tags: ['weekly', ...tokens] })];
    const state = { ...form(), groups };
    for (const value of tokens) {
      expect(() => updateVoiceGroups(state, 'add_groups', { names: [value] })).toThrow();
      expect(() => updateVoiceGroups(state, 'change_group', { number: 1, tags: [value] })).toThrow();
    }
    expect(readVoiceOptions(state).groups?.[0].tags).toEqual(['weekly']);
  });
  it('preserves existing metadata and never passes private group fields to voice', () => {
    const group = createPendingWorkerGroupDraft('Slides', {
      adminAddress: '0x' + 'a'.repeat(40),
      description: 'Details',
    });
    const state = { ...form(), groups: [group] };
    const changed = updateVoiceGroups(state, 'change_group', { number: 1, name: 'Slide', joinMode: 'admin_add' });
    expect(changed[0]).toMatchObject({
      groupId: group.groupId,
      description: 'Details',
      label: 'Slide',
      joinMode: 'admin_add',
    });
    expect(group.label).toBe('Slides');
    expect(JSON.stringify(readVoiceOptions(state))).not.toContain(group.adminAddress);
    expect(JSON.stringify(readVoiceOptions(state))).not.toContain(group.groupId);
    expect(() => updateVoiceGroups(state, 'change_group', { number: 1, adminAddress: 'other' })).toThrow();
  });
  it('refuses invalid, non-hosted and oversized group edits without partial changes', () => {
    for (const names of [
      ['Slide', ''],
      ['a'.repeat(121)],
      ['a', 5],
      Array.from({ length: MAX_PENDING_WORKER_GROUP_DRAFTS + 1 }, (_, i) => String(i)),
    ]) {
      expect(() => updateVoiceGroups(form(), 'add_groups', { names })).toThrow();
    }
    expect(() => updateVoiceGroups({ ...form(), groups: undefined }, 'add_groups', { names: ['Slide'] })).toThrow();
  });
  it('accepts public group pictures and references while keeping uploaded files under manual control', () => {
    const state = { ...form(), groups: [createPendingWorkerGroupDraft('Slide')] };
    const patch = { number: 1, imageUrl: 'https://example.org/park.jpg', documentURLs: ['https://example.org/park'] };
    expect(updateVoiceGroups(state, 'change_group', patch)[0]).toMatchObject({
      imageUrl: patch.imageUrl,
      documentURLs: patch.documentURLs,
    });
    expect(() => updateVoiceGroups(state, 'change_group', { ...patch, documentURLs: ['invalid'] })).toThrow();
    const group = { ...state.groups[0], imageFile: new Blob(['abc'], { type: 'image/png' }) };
    expect(() => updateVoiceGroups({ ...state, groups: [group] }, 'change_group', patch)).toThrow(/upload/i);
  });
  it('stores only future browser-local minutes that the join deadline field can display', () => {
    const state = { ...form(), groups: [createPendingWorkerGroupDraft('Slide')] };
    const change = (joinEndsAt: string) => updateVoiceGroups(state, 'change_group', { number: 1, joinEndsAt });
    expect(change('2090-12-22T13:00')[0].joinEndsAt).toBe('2090-12-22T13:00');
    expect(change('')[0].joinEndsAt).toBe('');
    for (const time of ['2090-12-22T20:00:00Z', '2090-12-22T13:00-07:00', '2090-02-30T14:15', '2000-12-01T09:00']) {
      expect(() => change(time)).toThrow(/join deadline/i);
    }
  });
  it('requires explicit permission for each privacy change triggered by changing hosting', () => {
    const state = form();
    const hosting = 'evm_registry_canonical';
    expect(() => applyVoiceOptions(state, { hosting })).toThrow(/public/i);
    const encrypted = { ...state, draft: applyVoiceOptions(state, { encryption: 'worker_envelope' }).draft };
    expect(() => applyVoiceOptions(encrypted, { hosting, resultsVisibility: 'public' })).toThrow(/encrypt/i);
    expect(() => applyVoiceOptions(encrypted, { hosting, encryption: 'none' })).toThrow(/public/i);
    const next = applyVoiceOptions(encrypted, { hosting, encryption: 'none', resultsVisibility: 'public' });
    expect(next.draft.sessionModeProfile).toMatchObject({
      authority: { mode: hosting },
      results: { visibility: PUBLIC_RESULTS },
      encryption: { mode: 'none' },
    });
    expect(encrypted.draft.sessionModeProfile).toMatchObject({
      authority: { mode: 'worker_canonical' },
      results: { visibility: MEMBER_RESULTS },
      encryption: { mode: 'worker_envelope' },
    });
  });
  it('switches to public through the normal profile editor and preserves unrelated fields', () => {
    const state = form();
    const next = applyVoiceOptions(state, {
      resultsVisibility: 'public',
      googleSignInEnabled: false,
      manualInputEnabled: true,
      groupMemberCeiling: 40,
    });
    expect(next.draft).toMatchObject({
      unrelated: 'unchanged',
      googleSignInEnabled: false,
      manualInputEnabled: true,
      groupMemberCeiling: '40',
      sessionModeProfile: {
        results: { visibility: PUBLIC_RESULTS },
        storage: { payloadAccessControl: { gate: 'none' } },
      },
    });
    expect(next.sections).toEqual(expect.arrayContaining(['results', 'access', 'participation', 'groups']));
    expect(readVoiceOptions({ ...state, draft: next.draft })).toMatchObject({
      resultsVisibility: 'public',
      googleSignInEnabled: false,
    });
    expect(state.draft.sessionModeProfile).toMatchObject({ results: { visibility: MEMBER_RESULTS } });
    expect(
      applyVoiceOptions({ ...state, draft: next.draft }, { resultsVisibility: 'members' }).draft.sessionModeProfile,
    ).toMatchObject({ results: { visibility: MEMBER_RESULTS } });
  });
  it('keeps encryption when the requested public setting is unavailable', () => {
    const state = form();
    const encrypted = applyVoiceOptions(state, { encryption: 'worker_envelope' }).draft;
    expect(() => applyVoiceOptions({ ...state, draft: encrypted }, { resultsVisibility: 'public' })).toThrow(
      /encrypt/i,
    );
  });
  it('sets encrypted read access without exposing rule identifiers or accepting addresses from a call', () => {
    const next = applyVoiceOptions(form(), { encryption: 'worker_envelope', encryptedReaders: 'admins_only' });
    expect(next.draft.sessionModeProfile).toMatchObject({
      encryption: { accessConditions: { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }] } },
    });
    const state = { ...form(), draft: next.draft };
    expect(readVoiceOptions(state).encryptedReaders).toBe('admins_only');
    const restored = applyVoiceOptions(state, { encryptedReaders: 'default' });
    expect(readVoiceOptions({ ...form(), draft: restored.draft }).encryptedReaders).toBe('default');
    expect(() => applyVoiceOptions(form(), { encryptedReaders: 'admins_only' })).toThrow(/encryption/i);
    expect(() => applyVoiceOptions(state, { sbtPermissions: true })).toThrow(/contract.*page/i);
    expect(() => applyVoiceOptions(state, { sbtContract: '0x' + 'a'.repeat(40) })).toThrow();
  });
  it('validates every setting and blocks credentials and unavailable switches', () => {
    for (const input of [
      { resultsVisibility: 'misspelt' },
      { googleSignInEnabled: 'false' },
      { groupMemberCeiling: 10001 },
      { openaiKey: 'secret' },
      { agentHttp: true, deploy: true },
      { minGroupSize: 1 },
    ]) {
      expect(() => applyVoiceOptions(form(), input)).toThrow();
    }
    expect(() =>
      applyVoiceOptions({ ...form(), googleSignInSupported: false }, { googleSignInEnabled: true }),
    ).toThrow();
  });
  it('reports the draft preference separately from site and Worker availability', () => {
    const unsupported = { ...form(), googleSignInSupported: false };
    const local = { ...unsupported, googleSignInSiteConfigured: false };
    expect(readVoiceOptions(local)).toMatchObject({
      googleSignInEnabled: true,
      googleSignInAvailability: 'site_not_configured',
    });
    expect(() => applyVoiceOptions(local, { googleSignInEnabled: true })).toThrow(
      /draft already allows Google sign-in.*site has no Google sign-in configured/i,
    );
    expect(readVoiceOptions(unsupported)).toMatchObject({
      googleSignInEnabled: true,
      googleSignInAvailability: 'worker_support_unconfirmed',
    });
    expect(() => applyVoiceOptions(unsupported, { googleSignInEnabled: false })).toThrow(/Worker.*support/i);
    expect(readVoiceOptions(form())).toMatchObject({
      googleSignInEnabled: true,
      googleSignInAvailability: 'available',
    });
  });

  it('can undo stale Worker options by voice when their capability switches disappear', () => {
    const current = form();
    const stale = {
      ...current,
      googleSignInSupported: false,
      manualInputSupported: false,
      draft: { ...current.draft, googleSignInEnabled: false, manualInputEnabled: true },
    };
    expect(readVoiceOptions(stale)).toMatchObject({ googleSignInEnabled: false, manualInputEnabled: true });
    const changes = { googleSignInEnabled: true, manualInputEnabled: false };
    const next = applyVoiceOptions(stale, changes);
    expect(next.draft).toMatchObject(changes);
    expect(stale.draft).toMatchObject({ googleSignInEnabled: false, manualInputEnabled: true });
    const corrected = { ...stale, draft: next.draft };
    expect(readVoiceOptions(corrected).googleSignInEnabled).toBe(true);
    expect(readVoiceOptions(corrected).manualInputEnabled).toBeUndefined();
    expect(() => applyVoiceOptions(corrected, { googleSignInEnabled: false })).toThrow();
    expect(() => applyVoiceOptions(corrected, { manualInputEnabled: true })).toThrow();
  });

  it('changes the profile, export and agent settings without deploying anything', () => {
    const next = applyVoiceOptions(form(), {
      agentHttp: true,
      hideSmallGroups: true,
      minGroupSize: 4,
      exportScope: 'all_session',
    });
    expect(next.draft.sessionModeProfile).toMatchObject({
      surfaces: { agentHttp: true },
      results: { exposure: { anonymizedGroupsEnabled: true, minGroupSize: 4 } },
      export: { scope: 'all_session' },
    });
  });
});
