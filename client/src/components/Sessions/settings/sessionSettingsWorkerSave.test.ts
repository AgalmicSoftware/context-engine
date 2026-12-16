import { cacheFixtureObject, cacheFixtureArray } from '../../../utilities/survey/survey.testUtils';
import { spreadFixture } from './settingsFixtures.testUtils';
import { readCacheFixture } from '../../../utilities/survey/survey.testUtils';
import { applySessionConfigMutation } from '../../../../../workers/sessionCorsWorker/sessionConfigMutation.js';
import { resolveAiDailyLimit } from '../../../../../workers/sessionCorsWorker/aiRateLimitPolicy.js';
import { projectPublicWorkerSessionConfig } from '../../../../../workers/shared/workerSessionConfig.mjs';
import { WORKER_CANONICAL_SET_CONFIG_KEYS } from '@ce-shared/sessionConfigEdits.mjs';
import { GROUP_AGENTS_READY_FIELD, GROUP_JOIN_CHOICES_FIELD } from '@ce-shared/workerSessionPublicConfig.mjs';
import { readWorkerGroupMemberCeiling } from '@ce-shared/workerGroupJoin.mjs';
import { cloneSessionModePreset, compileSessionModeProfile } from '../../../utilities/session/sessionModeProfile';
import { buildSessionWizardDefaultTemplate } from '../sessionWizardDraftState';
import { applySessionModeProfileSelectionToDraft } from '../sessionWizardModeProfileDraftController';
import { buildSessionWizardWorkerConfigPayload } from '../sessionWizardWriteNormalization';
import { editSessionSetupProfile, setEncryptionMode, setResultsVisibility } from '../setup/sessionSetupProfile';
import { normalizeInterviewSettings } from '@ce-shared/interviewSettings.mjs';
import { normalizeResultsAnalysisSettings } from '@ce-shared/resultsAnalysisSettings.mjs';
import { SESSION_TEMPLATE_FORMAT, sessionTemplateFromDraft } from '@ce-shared/sessionTemplate.mjs';
import {
  SESSION_AGENT_DEFAULT_INSTRUCTIONS,
  type SessionAgentStyle,
  groupAgentsCeiling,
  validateGroupAgents,
} from '@ce-shared/sessionAgent.mjs';
import {
  applyTemplateToSessionSettingsDraft,
  keepSettingsWorkerRefuses,
  buildSessionSettingsDraft,
  buildSessionSettingsSave,
  describeSessionSettingsPath,
  rebaseSessionSettingsDraft,
} from './sessionSettingsEdits';

const SLUG = 'edit-salon';
const ADMIN = '0x00000000000000000000000000000000000000aa';
const WORKER_URL = 'https://edit-salon.example.workers.dev';

const workerSave = (existingConfig: unknown, incomingConfig: unknown) =>
  applySessionConfigMutation({ existingConfig, mutation: { kind: 'set-config', incomingConfig }, slug: SLUG });
// saveSessionSettings sends limits to set-limits, which merges them, and the rest to set-config.
const workerSaveLimits = (existingConfig: unknown, incomingLimits: unknown) =>
  applySessionConfigMutation({ existingConfig, mutation: { kind: 'set-limits', incomingLimits }, slug: SLUG });

// A Worker-hosted session stored the way the setup page publishes it.
const publishedSession = () => {
  const profile = cloneSessionModePreset('fast_cheap_cloudflare');
  const draft = applySessionModeProfileSelectionToDraft(
    buildSessionWizardDefaultTemplate(),
    profile,
    compileSessionModeProfile(profile),
  );
  Object.assign(draft, {
    slug: SLUG,
    sessionName: 'Edit salon',
    sessionInfo: 'Before the salon.',
    interviewMode: {
      ...spreadFixture(draft.interviewMode),
      openingMode: 'owner',
      openingPrompt: 'Where do you see the gap?',
    },
  });
  const config = buildSessionWizardWorkerConfigPayload({
    slug: SLUG,
    draft,
    deployPayload: { adminAddress: ADMIN, allowOrigins: ['https://contextengine.sh'], limits: {}, scopes: {} },
    account: ADMIN,
    sessionId: `0x${'1f'.repeat(16)}`,
    workerUrl: WORKER_URL,
  });
  const created = workerSave(null, config);
  expect(created).toMatchObject({ ok: true });
  return cacheFixtureObject(readCacheFixture(created, ['config']));
};

// The edit page reads the public config, edits it, and saves only the changes.
const editAndSave = (stored: unknown, edit: (draft: ReturnType<typeof buildSessionSettingsDraft>) => void) => {
  const before = projectPublicWorkerSessionConfig(stored);
  const draft = buildSessionSettingsDraft(before);
  edit(draft);
  const save = buildSessionSettingsSave(before, draft);
  return { save, result: workerSave(stored, save.patch) };
};

describe('saving the edit page through the Session Worker', () => {
  it('saves name, description and context without signing anyone out', () => {
    const stored = publishedSession();
    const { save, result } = editAndSave(stored, (draft) => {
      draft.sessionName = 'Reverse Alignment';
      draft.sessionInfo = 'Share your views before the salon.';
      draft.sessionContext = { title: 'Context', paragraphs: ['Why this matters.'], links: [] };
    });

    expect(Object.keys(save.patch).sort()).toEqual(['sessionContext', 'sessionInfo', 'sessionName']);
    expect(save.classification).toEqual({
      content: ['sessionName', 'sessionInfo', 'sessionContext'],
      authority: [],
      signsParticipantsOut: false,
    });
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config'])).toMatchObject({
      sessionName: 'Reverse Alignment',
      sessionContext: { title: 'Context' },
    });
    expect(readCacheFixture(result, ['config', 'authzEpoch'])).toBe(stored.authzEpoch);
  });

  it('saves an uploaded HTML context as content, and a blank one in the draft is no change', () => {
    const stored = publishedSession();
    const html = '<h2>Areas</h2><details><summary>Trust</summary><p>Who decides?</p></details>';
    const { save, result } = editAndSave(stored, (draft) => {
      draft.sessionContext = { title: 'Atlas', paragraphs: [], links: [], html };
    });
    expect(Object.keys(save.patch)).toEqual(['sessionContext']);
    expect(save.classification.signsParticipantsOut).toBe(false);
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'sessionContext'])).toEqual({
      title: 'Atlas',
      html,
      paragraphs: [],
      links: [],
    });

    // A page with no title is still the stored context, so another edit doesn't resend it.
    const untitled = { ...stored, sessionContext: { title: '', html, paragraphs: [], links: [] } };
    const renamed = editAndSave(untitled, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(Object.keys(renamed.save.patch)).toEqual(['sessionName']);

    const blank = editAndSave(stored, (draft) => {
      draft.sessionContext = { ...spreadFixture(draft.sessionContext), html: '' };
    });
    expect(blank.save.patch).not.toHaveProperty('sessionContext');
  });

  // The default voice model is never stored, so each Worker runs its own; any other is.
  it.each([undefined, true, false])(
    'respects an unchecked sharing box after re-enabling research, with stored sharing %s',
    (previous) => {
      const stored = publishedSession();
      stored.interviewMode = {
        researchEnabled: false,
        ...(previous === undefined ? {} : { shareDraftChangesByDefault: previous }),
      };
      const saved = editAndSave(stored, (draft) => {
        expect(draft.interviewMode).toMatchObject({ researchEnabled: false, shareDraftChangesByDefault: false });
        draft.interviewMode = { ...spreadFixture(draft.interviewMode), researchEnabled: true };
      });
      expect(saved.result).toMatchObject({ ok: true });
      const reread = readCacheFixture(saved, ['result', 'config', 'interviewMode']);
      expect(normalizeInterviewSettings(reread)).toMatchObject({
        researchEnabled: true,
        shareDraftChangesByDefault: false,
      });
    },
  );

  it('saves the interview voice model only when it is not the default, and a session stays on one it chose', () => {
    const stored = publishedSession();
    expect(stored.interviewMode).not.toHaveProperty('realtimeModel');
    const toOne = editAndSave(stored, (draft) => {
      draft.interviewMode = { ...spreadFixture(draft.interviewMode), realtimeModel: 'gpt-live-1' };
    });
    expect(readCacheFixture(toOne, ['save', 'patch', 'interviewMode', 'realtimeModel'])).toBe('gpt-live-1');
    expect(toOne.save.classification.signsParticipantsOut).toBe(false);
    expect(readCacheFixture(toOne, ['result', 'config', 'interviewMode', 'realtimeModel'])).toBe('gpt-live-1');
    // An unrelated edit leaves the chosen model alone.
    const renamed = editAndSave(readCacheFixture(toOne, ['result', 'config']), (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(Object.keys(renamed.save.patch)).toEqual(['sessionName']);
    expect(readCacheFixture(renamed, ['result', 'config', 'interviewMode', 'realtimeModel'])).toBe('gpt-live-1');
    // Choosing gpt-live-1.1, the default, clears the stored model.
    const toDefault = editAndSave(readCacheFixture(renamed, ['result', 'config']), (draft) => {
      draft.interviewMode = { ...spreadFixture(draft.interviewMode), realtimeModel: 'gpt-live-1.1' };
    });
    expect(toDefault.save.patch.interviewMode).not.toHaveProperty('realtimeModel');
    expect(toDefault.result).toMatchObject({ ok: true });
    expect(readCacheFixture(toDefault, ['result', 'config', 'interviewMode'])).not.toHaveProperty('realtimeModel');
  });

  it('clears a stored gpt-live-1.1 or a model no Worker takes on the next save, so a Worker too old for it saves again', () => {
    for (const realtimeModel of ['gpt-live-1.1', 'GPT-LIVE-1']) {
      const stored = publishedSession();
      stored.interviewMode = { ...spreadFixture(stored.interviewMode), realtimeModel };
      const before = projectPublicWorkerSessionConfig(stored);
      const draft = buildSessionSettingsDraft(before);
      draft.sessionName = 'Renamed';
      const { patch } = buildSessionSettingsSave(before, draft);
      expect(patch.sessionName).toBe('Renamed');
      expect(patch.interviewMode).toBeDefined();
      expect(patch.interviewMode).not.toHaveProperty('realtimeModel');
    }
  });

  it('keeps an opening-question edit as content, as the Worker does', () => {
    const stored = publishedSession();
    const { save, result } = editAndSave(stored, (draft) => {
      draft.interviewMode = { ...spreadFixture(draft.interviewMode), openingPrompt: 'What would you pilot first?' };
    });

    expect(save.patch).toEqual({
      interviewMode: expect.objectContaining({ openingPrompt: 'What would you pilot first?' }),
    });
    expect(save.classification.signsParticipantsOut).toBe(false);
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'authzEpoch'])).toBe(stored.authzEpoch);
  });

  it('keeps every interview setting edit as content, even turning interviews off', () => {
    const stored = publishedSession();
    const groups = editAndSave(stored, (draft) => {
      draft.interviewMode = {
        ...spreadFixture(draft.interviewMode),
        ...normalizeInterviewSettings(draft.interviewMode),
        followNewQuestions: true,
        joinMatchingGroups: true,
        groupSuggestionData: ['country', 'town'],
      };
    });
    expect(groups.save.classification).toEqual({
      content: expect.arrayContaining([
        'interviewMode.followNewQuestions',
        'interviewMode.joinMatchingGroups',
        'interviewMode.groupSuggestionData',
      ]),
      authority: [],
      signsParticipantsOut: false,
    });
    expect(readCacheFixture(groups, ['result', 'config', 'authzEpoch'])).toBe(stored.authzEpoch);

    const off = editAndSave(stored, (draft) => {
      draft.interviewModeEnabled = false;
    });
    expect(off.save.patch).toMatchObject({ interviewModeEnabled: false });
    expect(off.save.classification).toMatchObject({ authority: [], signsParticipantsOut: false });
    expect(readCacheFixture(off, ['result', 'config', 'authzEpoch'])).toBe(stored.authzEpoch);
  });

  it('previews the sign-out the Worker applies for authority edits', () => {
    const stored = publishedSession();
    const { save, result } = editAndSave(stored, (draft) => {
      draft.groupCreationPolicy = 'admin_only';
      draft.interviewMode = { ...spreadFixture(draft.interviewMode), followNewQuestions: true };
      draft.defaultTags = 'democracy, ai';
    });

    expect(save.classification).toEqual({
      content: ['interviewMode.followNewQuestions'],
      authority: expect.arrayContaining(['groupCreationPolicy', 'defaultTags']),
      signsParticipantsOut: true,
    });
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'authzEpoch'])).not.toBe(stored.authzEpoch);
  });

  it('saves a profile edit with its storage profile, which the Worker accepts', () => {
    const stored = publishedSession();
    const { save, result } = editAndSave(stored, (draft) => {
      draft.sessionModeProfile = editSessionSetupProfile(draft.sessionModeProfile, (profile) => {
        setEncryptionMode(profile, 'none', null);
        setResultsVisibility(profile, 'public_full_if_storage_public');
      }).profile;
    });

    expect(Object.keys(save.patch).sort()).toEqual(['sessionModeProfile', 'storageProfile']);
    expect(save.classification.signsParticipantsOut).toBe(true);
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'sessionModeProfile', 'results', 'visibility'])).toBe(
      'public_full_if_storage_public',
    );
  });

  it('sends only fields the Worker accepts, even when every section changes', () => {
    const stored = publishedSession();
    const { save, result } = editAndSave(stored, (draft) => {
      Object.assign(draft, {
        sessionName: 'All changed',
        sessionInfo: 'Every field.',
        sessionHeader: 'https://example.org/header.png',
        appearance: { colorSchemeId: 'ocean' },
        sessionEndsAt: '2099-11-21T02:00',
        sessionContext: { title: 'T', paragraphs: ['P'], links: [{ label: 'L', url: 'https://example.org/' }] },
        defaultTags: 'a, b',
        defaultGroupTags: 'c',
        questionsGenPrompt: 'Prefer concrete next steps.',
        groupCreationPolicy: 'admin_only',
        interviewModeEnabled: false,
        resultsAnalysis: { ...spreadFixture(draft.resultsAnalysis), mode: 'manual' },
        ai: { ...spreadFixture(draft.ai), reasoningEffort: 'high' },
      });
    });

    Object.keys(save.patch).forEach((key) => expect(WORKER_CANONICAL_SET_CONFIG_KEYS).toContain(key));
    expect(save.patch).not.toHaveProperty('slug');
    expect(save.patch).not.toHaveProperty('corsWorkerUrl');
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config'])).toMatchObject({
      sessionName: 'All changed',
      interviewModeEnabled: false,
    });
  });

  it('saves only the AI parts the admin changed, and the Worker keeps the parts the page cannot see', () => {
    const created = publishedSession();
    const stored = readCacheFixture(
      workerSave(created, {
        ai: {
          ...spreadFixture(created.ai),
          reasoningEffort: 'high',
          taskReasoningEffort: { generate: 'medium' },
          providers: { custom: { functions: '[{"name":"lookup"}]' } },
        },
      }),
      ['config'],
    );
    const before = projectPublicWorkerSessionConfig(stored);
    expect(before.ai).not.toHaveProperty('providers');
    const { save, result } = editAndSave(stored, (draft) => {
      cacheFixtureObject(readCacheFixture(draft, ['ai'])).reasoningEffort = 'medium';
      cacheFixtureObject(readCacheFixture(draft, ['ai'])).taskReasoningEffort = {
        generate: 'medium',
        'interview-map': 'high',
      };
    });

    expect(save.patch).toEqual({
      ai: { reasoningEffort: 'medium', taskReasoningEffort: { generate: 'medium', 'interview-map': 'high' } },
    });
    expect(save.classification).toEqual({ content: [], authority: ['ai'], signsParticipantsOut: true });
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'ai'])).toEqual({
      ...spreadFixture(readCacheFixture(stored, ['ai'])),
      reasoningEffort: 'medium',
      taskReasoningEffort: { generate: 'medium', 'interview-map': 'high' },
    });
    expect(readCacheFixture(result, ['config', 'authzEpoch'])).not.toBe(readCacheFixture(stored, ['authzEpoch']));

    // A model edit sends the models alone; a model outside the list is kept as saved.
    const models = editAndSave(readCacheFixture(result, ['config']), (draft) => {
      cacheFixtureObject(readCacheFixture(draft, ['ai', 'models', 'fast'])).model = 'gpt-legacy-fast';
    });
    expect(Object.keys(cacheFixtureObject(models.save.patch.ai))).toEqual(['models']);
    expect(readCacheFixture(models, ['result', 'config', 'ai', 'reasoningEffort'])).toBe('medium');
    expect(readCacheFixture(models, ['result', 'config', 'ai', 'models', 'fast', 'model'])).toBe('gpt-legacy-fast');
  });

  it('leaves AI alone on an older Worker, which replaces ai whole and shows only the models', () => {
    const stored = readCacheFixture(
      workerSave(publishedSession(), { ai: { ...spreadFixture(publishedSession().ai), reasoningEffort: 'high' } }),
      ['config'],
    );
    const before = projectPublicWorkerSessionConfig(stored);
    delete before.setConfigMergesAi;
    before.ai = { models: before.ai.models };
    const draft = buildSessionSettingsDraft(before);
    cacheFixtureObject(readCacheFixture(draft, ['ai', 'models', 'fast'])).model = 'claude-sonnet-5-5';
    expect(buildSessionSettingsSave(before, draft).patch).toEqual({});
  });

  it('keeps the highlighted and hidden lists out of a save to an older Worker, which refuses them', () => {
    const before = projectPublicWorkerSessionConfig(publishedSession());
    delete before.setConfigMergesAi;
    const draft = buildSessionSettingsDraft(before);
    draft.sessionName = 'Renamed';
    cacheFixtureObject(readCacheFixture(draft, ['lists'])).BLOCKED_QUESTION_IDS = 'q-1';
    expect(buildSessionSettingsSave(before, draft).patch).toEqual({ sessionName: 'Renamed' });
  });

  it('saves other fields when the stored context fails a newer check, but checks an edited context', () => {
    const before = {
      ...projectPublicWorkerSessionConfig(publishedSession()),
      sessionContext: { title: 'Context', paragraphs: [`Old note: sk-${'a'.repeat(24)}`], links: [] },
    };
    const draft = buildSessionSettingsDraft(before);
    draft.sessionName = 'Renamed';
    expect(buildSessionSettingsSave(before, draft).patch).toEqual({ sessionName: 'Renamed' });

    draft.sessionContext = { ...spreadFixture(draft.sessionContext), title: 'Edited' };
    expect(() => buildSessionSettingsSave(before, draft)).toThrow('looks like a key, token or password');
  });

  it('saves an interview voice model edit, but not an unknown model', () => {
    const stored = publishedSession();
    const { save, result } = editAndSave(stored, (draft) => {
      draft.interviewMode = { ...spreadFixture(draft.interviewMode), realtimeModel: 'gpt-realtime-2.1' };
    });
    expect(save.patch.interviewMode).toMatchObject({ realtimeModel: 'gpt-realtime-2.1' });
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'interviewMode', 'realtimeModel'])).toBe('gpt-realtime-2.1');

    const unknown = editAndSave(stored, (draft) => {
      draft.interviewMode = { ...spreadFixture(draft.interviewMode), realtimeModel: 'not-a-voice-model' };
    });
    expect(unknown.save.patch).toEqual({});
  });

  it('does not sign anyone out for a profile edit that changes nothing back', () => {
    const stored = publishedSession();
    const { save, result } = editAndSave(stored, (draft) => {
      draft.sessionModeProfile = editSessionSetupProfile(draft.sessionModeProfile, () => {}).profile;
    });
    expect(save.patch).toEqual({});
    expect(readCacheFixture(result, ['config', 'authzEpoch'])).toBe(stored.authzEpoch);
  });

  it('exports a session saved without results analysis settings', () => {
    const before = projectPublicWorkerSessionConfig(publishedSession());
    delete before.resultsAnalysis;
    const draft = buildSessionSettingsDraft(before);
    expect(draft.resultsAnalysis).toEqual(normalizeResultsAnalysisSettings(undefined));
    expect(sessionTemplateFromDraft(draft)).toMatchObject({ ok: true });
    expect(buildSessionSettingsSave(before, draft).patch).toEqual({});
  });

  it('keeps the session’s own agent access when a template is imported', () => {
    const stored = publishedSession();
    const before = projectPublicWorkerSessionConfig(stored);
    const profile = editSessionSetupProfile(before.sessionModeProfile, (next) => {
      next.surfaces.agentHttp = !before.sessionModeProfile.surfaces.agentHttp;
    }).profile;
    const { draft } = applyTemplateToSessionSettingsDraft(buildSessionSettingsDraft(before), {
      format: SESSION_TEMPLATE_FORMAT,
      sessionModeProfile: profile,
    });
    expect(readCacheFixture(draft, ['sessionModeProfile', 'surfaces', 'agentHttp'])).toBe(
      before.sessionModeProfile.surfaces.agentHttp,
    );
    expect(buildSessionSettingsSave(before, draft).patch).not.toHaveProperty('sessionModeProfile');
  });

  it('keeps the session’s own value where its Worker does not take a setting an imported template brings', () => {
    const before = projectPublicWorkerSessionConfig(publishedSession());
    const own = buildSessionSettingsDraft(before);
    const made = sessionTemplateFromDraft(own);
    if (!made.ok) throw new Error('Expected the session to export as a template');
    const memberProfile = structuredClone(before.sessionModeProfile);
    expect(memberProfile.results.visibility).not.toBe('session_member_full');
    memberProfile.results.visibility = 'session_member_full';
    // A template from a newer release: settings an older Worker refuses, with the whole save.
    const template = {
      ...made.template,
      interviewMode: {
        ...made.template.interviewMode,
        researchEnabled: true,
        dataNote: 'Kept by the research team.',
        keepDraftTextForAdmins: true,
        voiceSessionContext: true,
        questionOrder: 'arranged',
        openingPrompt: 'What brought you here?',
      },
      sessionModeProfile: memberProfile,
    };
    const imported = applyTemplateToSessionSettingsDraft(own, template).draft;
    const everything = {
      dataNoteSupported: true,
      draftTextSupported: true,
      voiceContextSupported: true,
      questionOrderSupported: true,
      researchSupported: true,
      memberResultsSupported: true,
    };

    // A Worker that takes them all gets them all.
    expect(keepSettingsWorkerRefuses(imported, own, everything)).toEqual(imported);
    expect(readCacheFixture(imported, ['sessionModeProfile', 'results', 'visibility'])).toBe('session_member_full');

    const older = keepSettingsWorkerRefuses(imported, own, {
      dataNoteSupported: false,
      draftTextSupported: false,
      voiceContextSupported: false,
      questionOrderSupported: false,
      researchSupported: false,
      memberResultsSupported: false,
    });
    const interview = spreadFixture(older.interviewMode);
    const ownInterview = spreadFixture(own.interviewMode);
    for (const key of ['dataNote', 'keepDraftTextForAdmins', 'voiceSessionContext', 'questionOrder']) {
      expect(interview[key]).toEqual(ownInterview[key]);
    }
    // What every supported Worker takes still follows the template.
    expect(interview.openingPrompt).toBe('What brought you here?');
    expect(readCacheFixture(older, ['sessionModeProfile', 'results', 'visibility'])).toBe(
      before.sessionModeProfile.results.visibility,
    );
    const { patch } = buildSessionSettingsSave(before, older);
    for (const key of ['dataNote', 'keepDraftTextForAdmins', 'voiceSessionContext', 'questionOrder']) {
      expect(patch.interviewMode).not.toHaveProperty(key);
    }
    expect(patch.interviewMode).toMatchObject({ openingPrompt: 'What brought you here?' });
    expect(patch).not.toHaveProperty('sessionModeProfile');
    // Without the fix the same import sends them, and such a Worker answers 400.
    expect(buildSessionSettingsSave(before, imported).patch.interviewMode).toMatchObject({
      dataNote: 'Kept by the research team.',
      voiceSessionContext: true,
    });

    // Not yet known is not a refusal: the page shows those two settings while they are on.
    const unknown = keepSettingsWorkerRefuses(imported, own, {
      ...everything,
      voiceContextSupported: null,
      questionOrderSupported: null,
    });
    expect(readCacheFixture(unknown, ['interviewMode', 'voiceSessionContext'])).toBe(true);
  });

  it('leaves who can add context alone when a template is imported, and saves a change without signing anyone out', () => {
    const stored = { ...publishedSession(), contextAdditionPolicy: 'admin_only' };
    const before = projectPublicWorkerSessionConfig(stored);
    const { draft } = applyTemplateToSessionSettingsDraft(buildSessionSettingsDraft(before), {
      format: SESSION_TEMPLATE_FORMAT,
    });
    expect(draft.contextAdditionPolicy).toBe('admin_only');
    expect(buildSessionSettingsSave(before, draft).patch).not.toHaveProperty('contextAdditionPolicy');

    const { save, result } = editAndSave(publishedSession(), (next) => {
      next.contextAdditionPolicy = 'admin_only';
    });
    expect(save.patch).toEqual({ contextAdditionPolicy: 'admin_only' });
    expect(save.classification.signsParticipantsOut).toBe(false);
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'contextAdditionPolicy'])).toBe('admin_only');
  });

  it('saves the most members in a group, and blank takes the ceiling away', () => {
    const stored = publishedSession();
    expect(stored).not.toHaveProperty('groupMemberCeiling');
    const raised = editAndSave(stored, (draft) => {
      expect(draft.groupMemberCeiling).toBe('');
      draft.groupMemberCeiling = '2500';
    });
    expect(raised.save.patch).toEqual({ groupMemberCeiling: 2500 });
    expect(raised.save.classification.signsParticipantsOut).toBe(false);
    expect(raised.result).toMatchObject({ ok: true });
    expect(readCacheFixture(raised, ['result', 'config', 'groupMemberCeiling'])).toBe(2500);

    const cleared = editAndSave(readCacheFixture(raised, ['result', 'config']), (draft) => {
      expect(draft.groupMemberCeiling).toBe('2500');
      draft.groupMemberCeiling = '';
    });
    expect(cleared.save.patch).toEqual({ groupMemberCeiling: 0 });
    expect(cleared.result).toMatchObject({ ok: true });

    const before = projectPublicWorkerSessionConfig(stored);
    const draft = buildSessionSettingsDraft(before);
    draft.groupMemberCeiling = '10001';
    expect(() => buildSessionSettingsSave(before, draft)).toThrow(
      'Most members in a group: a whole number from 1 to 10,000.',
    );
    // A Worker without join choices refuses the field, so it stays out of the save.
    const { [GROUP_JOIN_CHOICES_FIELD]: _choices, ...older } = before;
    expect(buildSessionSettingsSave(older, draft).patch).not.toHaveProperty('groupMemberCeiling');
    // A Worker from before a session could go without a ceiling refuses 0 and applies 1,000 where none is
    // set: clearing a stored ceiling sends that 1,000, so the save goes through.
    const { groupCeilingOptional: _optional, ...capped } = { ...before, groupMemberCeiling: 2500 };
    expect(before).toHaveProperty('groupCeilingOptional', true);
    const blank = buildSessionSettingsDraft(capped);
    blank.groupMemberCeiling = '';
    expect(buildSessionSettingsSave(capped, blank).patch).toEqual({ groupMemberCeiling: 1000 });
    // The site has no ceiling of its own: it shows one only where the session's config holds one.
    const { groupMemberCeiling: _ceiling, ...unset } = capped;
    expect([readWorkerGroupMemberCeiling(unset), readWorkerGroupMemberCeiling(capped)]).toEqual([0, 2500]);
  });

  it('saves only the AI daily limit, signing no one out and keeping newer limits; blank goes back to the daily limit', () => {
    const stored = readCacheFixture(workerSave(publishedSession(), { limits: { perWalletPerDay: 300 } }), ['config']);
    const before = projectPublicWorkerSessionConfig(stored);
    const draft = buildSessionSettingsDraft(before);
    expect(buildSessionSettingsSave(before, draft).patch).not.toHaveProperty('limits');
    expect(draft.aiPerWalletPerDay).toBe('');
    draft.aiPerWalletPerDay = '40';
    const save = buildSessionSettingsSave(before, draft);
    expect(save.patch).toEqual({ limits: { aiPerWalletPerDay: 40 } });
    // set-limits, unlike set-config, never moves the sign-in epoch.
    expect(save.classification.signsParticipantsOut).toBe(false);
    expect(save.classification.content.map(describeSessionSettingsPath)).toEqual(['AI requests per person a day']);

    // Another admin raised the request limit after this page loaded; the AI limit merges in without undoing it.
    const raised = readCacheFixture(workerSave(stored, { limits: { perWalletPerDay: 500 } }), ['config']);
    const set = workerSaveLimits(raised, save.patch.limits);
    expect(set).toMatchObject({ ok: true });
    expect(readCacheFixture(set, ['config', 'limits'])).toMatchObject({ perWalletPerDay: 500, aiPerWalletPerDay: 40 });
    expect(readCacheFixture(set, ['config', 'authzEpoch'])).toBe(readCacheFixture(raised, ['authzEpoch']));
    expect(resolveAiDailyLimit(cacheFixtureObject(readCacheFixture(set, ['config'])))).toBe(40);

    const after = projectPublicWorkerSessionConfig(readCacheFixture(set, ['config']));
    const clearing = buildSessionSettingsDraft(after);
    expect(clearing.aiPerWalletPerDay).toBe('40');
    clearing.aiPerWalletPerDay = '';
    const cleared = buildSessionSettingsSave(after, clearing);
    expect(cleared.patch).toEqual({ limits: { aiPerWalletPerDay: null } });
    const clearedConfig = readCacheFixture(workerSaveLimits(readCacheFixture(set, ['config']), cleared.patch.limits), [
      'config',
    ]);
    expect(resolveAiDailyLimit(cacheFixtureObject(clearedConfig))).toBe(500);
    expect(buildSessionSettingsDraft(projectPublicWorkerSessionConfig(clearedConfig)).aiPerWalletPerDay).toBe('');

    // 0 and blank are the same setting, so neither is a change.
    draft.aiPerWalletPerDay = '0';
    expect(buildSessionSettingsSave(before, draft).patch).not.toHaveProperty('limits');
    draft.aiPerWalletPerDay = '100001';
    expect(() => buildSessionSettingsSave(before, draft)).toThrow(
      'AI requests per person a day: Use a whole number from 0 to 100,000, or leave it blank.',
    );
  });

  it('saves highlighted and hidden lists, one ID per line, without signing anyone out', () => {
    const stored = publishedSession();
    const questionId = `0x${'ab'.repeat(32)}`;
    const { save, result } = editAndSave(stored, (draft) => {
      cacheFixtureObject(readCacheFixture(draft, ['lists'])).HIGHLIGHTED_QUESTION_IDS =
        `${questionId}\n\n ${questionId.toUpperCase()} \nq-2`;
      cacheFixtureObject(readCacheFixture(draft, ['lists'])).BLOCKED_SURVEY_IDS = 'survey-1, survey-2';
    });

    expect(save.patch).toEqual({
      HIGHLIGHTED_QUESTION_IDS: [questionId, 'q-2'],
      BLOCKED_SURVEY_IDS: ['survey-1', 'survey-2'],
    });
    expect(save.classification.signsParticipantsOut).toBe(false);
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'authzEpoch'])).toBe(stored.authzEpoch);

    const before = projectPublicWorkerSessionConfig(readCacheFixture(result, ['config']));
    const draft = buildSessionSettingsDraft(before);
    expect(readCacheFixture(draft, ['lists', 'HIGHLIGHTED_QUESTION_IDS'])).toBe(`${questionId}\nq-2`);
    cacheFixtureObject(readCacheFixture(draft, ['lists'])).BLOCKED_QUESTION_IDS = 'not an id';
    expect(() => buildSessionSettingsSave(before, draft)).toThrow('Hidden questions: up to 500 IDs, one per line');
  });

  it('saves default filters as a JSON object or a query, and never blocks on an untouched stored value', () => {
    const stored = publishedSession();
    const object = editAndSave(stored, (draft) => {
      draft.defaultFilterState = '{"selectedTags":["housing"]}';
    });
    expect(object.save.patch).toEqual({ defaultFilterState: { selectedTags: ['housing'] } });
    expect(object.result).toMatchObject({ ok: true });

    const query = editAndSave(readCacheFixture(object, ['result', 'config']), (draft) => {
      draft.defaultFilterState = 'tag=housing&sort=importance';
    });
    expect(query.save.patch).toEqual({ defaultFilterState: 'tag=housing&sort=importance' });

    const before = projectPublicWorkerSessionConfig(stored);
    const draft = buildSessionSettingsDraft(before);
    draft.defaultFilterState = '{"selectedTags":';
    expect(() => buildSessionSettingsSave(before, draft)).toThrow('Default filters must be a JSON object');

    // A stored value this page would refuse stays as it is while untouched.
    const legacy = { ...before, defaultFilterState: ['legacy'] };
    const untouched = buildSessionSettingsDraft(legacy);
    untouched.sessionName = 'Renamed';
    expect(buildSessionSettingsSave(legacy, untouched).patch).toEqual({ sessionName: 'Renamed' });
  });

  it('saves the pile navigation choice and leaves the deployment default alone otherwise', () => {
    const stored = publishedSession();
    const { save, result } = editAndSave(stored, (draft) => {
      draft.pileAutoAdvanceEnabled = !draft.pileAutoAdvanceEnabled;
    });
    expect(Object.keys(save.patch)).toEqual(['pileAutoAdvanceEnabled']);
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'pileAutoAdvanceEnabled'])).toBe(save.patch.pileAutoAdvanceEnabled);
  });

  it('saves the Feedback box choice only when it changes, and signs no one out', () => {
    const stored = publishedSession();
    // On unless turned off: a session that never set it shows the box ticked.
    const off = editAndSave(stored, (draft) => {
      expect(draft.feedbackEnabled).toBe(true);
      draft.feedbackEnabled = false;
    });
    expect(off.save.patch).toEqual({ feedbackEnabled: false });
    expect(off.save.classification).toMatchObject({ content: ['feedbackEnabled'], signsParticipantsOut: false });
    expect(describeSessionSettingsPath('feedbackEnabled')).toBe('Feedback box');
    expect(off.result).toMatchObject({ ok: true });
    expect(projectPublicWorkerSessionConfig(readCacheFixture(off, ['result', 'config'])).feedbackEnabled).toBe(false);

    const on = editAndSave(readCacheFixture(off, ['result', 'config']), (draft) => {
      expect(draft.feedbackEnabled).toBe(false);
      draft.feedbackEnabled = true;
    });
    expect(on.save.patch).toEqual({ feedbackEnabled: true });
    expect(on.result).toMatchObject({ ok: true });

    // Left alone, it is never sent, so a Worker too old to know it refuses nothing.
    const untouched = editAndSave(stored, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(untouched.save.patch).toEqual({ sessionName: 'Renamed' });
  });

  it('saves the AI agents choice only when it changes, and signs no one out', () => {
    const stored = publishedSession();
    // On unless turned off: a session that never set it lets agents take part, as before the setting.
    const off = editAndSave(stored, (draft) => {
      expect(draft.agentParticipationEnabled).toBe(true);
      draft.agentParticipationEnabled = false;
    });
    expect(off.save.patch).toEqual({ agentParticipationEnabled: false });
    expect(off.save.classification).toMatchObject({
      content: ['agentParticipationEnabled'],
      signsParticipantsOut: false,
    });
    expect(describeSessionSettingsPath('agentParticipationEnabled')).toBe('Agent access (MCP and Agent HTTP)');
    // Sign-in links from agents: off unless turned on, stored only when changed, and nobody signed out.
    const linksOn = editAndSave(stored, (draft) => {
      expect(draft.agentSignInLinksEnabled).toBe(false);
      draft.agentSignInLinksEnabled = true;
    });
    expect(linksOn.save.patch).toEqual({ agentSignInLinksEnabled: true });
    expect(linksOn.save.classification).toMatchObject({
      content: ['agentSignInLinksEnabled'],
      signsParticipantsOut: false,
    });
    expect(linksOn.result).toMatchObject({ ok: true });
    expect(
      projectPublicWorkerSessionConfig(readCacheFixture(linksOn, ['result', 'config'])).agentSignInLinksEnabled,
    ).toBe(true);
    // Turned off again from on, and left alone when untouched.
    const linksOff = editAndSave(readCacheFixture(linksOn, ['result', 'config']), (draft) => {
      expect(draft.agentSignInLinksEnabled).toBe(true);
      draft.agentSignInLinksEnabled = false;
    });
    expect(linksOff.save.patch).toEqual({ agentSignInLinksEnabled: false });
    expect(linksOff.result).toMatchObject({ ok: true });
    expect(off.result).toMatchObject({ ok: true });
    expect(
      projectPublicWorkerSessionConfig(readCacheFixture(off, ['result', 'config'])).agentParticipationEnabled,
    ).toBe(false);

    const on = editAndSave(readCacheFixture(off, ['result', 'config']), (draft) => {
      expect(draft.agentParticipationEnabled).toBe(false);
      draft.agentParticipationEnabled = true;
    });
    expect(on.save.patch).toEqual({ agentParticipationEnabled: true });
    expect(on.result).toMatchObject({ ok: true });

    // Left alone, it is never sent, so a Worker too old to know it refuses nothing.
    const untouched = editAndSave(stored, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(untouched.save.patch).toEqual({ sessionName: 'Renamed' });
  });

  it('saves the usernames-for-visitors choice only when it changes, and signs no one out', () => {
    const stored = publishedSession();
    // Off unless turned on: a session that never set it shows the box clear.
    const on = editAndSave(stored, (draft) => {
      expect(draft.namesPublic).toBe(false);
      draft.namesPublic = true;
    });
    expect(on.save.patch).toEqual({ namesPublic: true });
    expect(on.save.classification).toMatchObject({ content: ['namesPublic'], signsParticipantsOut: false });
    expect(describeSessionSettingsPath('namesPublic')).toBe('Show usernames to signed-out visitors');
    expect(on.result).toMatchObject({ ok: true });
    expect(projectPublicWorkerSessionConfig(readCacheFixture(on, ['result', 'config'])).namesPublic).toBe(true);

    const off = editAndSave(readCacheFixture(on, ['result', 'config']), (draft) => {
      expect(draft.namesPublic).toBe(true);
      draft.namesPublic = false;
    });
    expect(off.save.patch).toEqual({ namesPublic: false });
    expect(off.result).toMatchObject({ ok: true });

    // Left alone, it is never sent, so a Worker too old to know it refuses nothing.
    const untouched = editAndSave(stored, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(untouched.save.patch).toEqual({ sessionName: 'Renamed' });
  });

  it('saves the Google sign-in choice only when it changes, and signs no one out', () => {
    const stored = publishedSession();
    // Offered unless turned off: a session that never set it shows the box ticked.
    const off = editAndSave(stored, (draft) => {
      expect(draft.googleSignInEnabled).toBe(true);
      draft.googleSignInEnabled = false;
    });
    expect(off.save.patch).toEqual({ googleSignInEnabled: false });
    expect(off.save.classification).toMatchObject({ content: ['googleSignInEnabled'], signsParticipantsOut: false });
    expect(describeSessionSettingsPath('googleSignInEnabled')).toBe('Offer Google sign-in');
    expect(off.result).toMatchObject({ ok: true });
    expect(projectPublicWorkerSessionConfig(readCacheFixture(off, ['result', 'config'])).googleSignInEnabled).toBe(
      false,
    );

    const on = editAndSave(readCacheFixture(off, ['result', 'config']), (draft) => {
      expect(draft.googleSignInEnabled).toBe(false);
      draft.googleSignInEnabled = true;
    });
    expect(on.save.patch).toEqual({ googleSignInEnabled: true });
    expect(on.result).toMatchObject({ ok: true });

    // Left alone, it is never sent, so a Worker too old to know it refuses nothing.
    const untouched = editAndSave(stored, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(untouched.save.patch).toEqual({ sessionName: 'Renamed' });
  });

  it('saves the manual input choice only when it changes, and signs no one out', () => {
    const stored = publishedSession();
    // Off unless turned on: a session that never set it shows the box clear.
    const on = editAndSave(stored, (draft) => {
      expect(draft.manualInputEnabled).toBe(false);
      draft.manualInputEnabled = true;
    });
    expect(on.save.patch).toEqual({ manualInputEnabled: true });
    expect(on.save.classification).toMatchObject({ content: ['manualInputEnabled'], signsParticipantsOut: false });
    expect(describeSessionSettingsPath('manualInputEnabled')).toBe('Manual input');
    expect(on.result).toMatchObject({ ok: true });
    expect(projectPublicWorkerSessionConfig(readCacheFixture(on, ['result', 'config'])).manualInputEnabled).toBe(true);

    const off = editAndSave(readCacheFixture(on, ['result', 'config']), (draft) => {
      expect(draft.manualInputEnabled).toBe(true);
      draft.manualInputEnabled = false;
    });
    expect(off.save.patch).toEqual({ manualInputEnabled: false });
    expect(off.result).toMatchObject({ ok: true });

    // Left alone, it is never sent, so a Worker too old to know it refuses nothing.
    const untouched = editAndSave(stored, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(untouched.save.patch).toEqual({ sessionName: 'Renamed' });
  });

  it('saves the Context cards choice only when it changes, and signs no one out', () => {
    const stored = publishedSession();
    // Off unless turned on: a session that never set it shows the box clear.
    const on = editAndSave(stored, (draft) => {
      expect(draft.contextCardsEnabled).toBe(false);
      draft.contextCardsEnabled = true;
    });
    expect(on.save.patch).toEqual({ contextCardsEnabled: true });
    expect(on.save.classification).toMatchObject({ content: ['contextCardsEnabled'], signsParticipantsOut: false });
    expect(describeSessionSettingsPath('contextCardsEnabled')).toBe('Context cards');
    expect(on.result).toMatchObject({ ok: true });
    expect(projectPublicWorkerSessionConfig(readCacheFixture(on, ['result', 'config'])).contextCardsEnabled).toBe(true);

    const off = editAndSave(readCacheFixture(on, ['result', 'config']), (draft) => {
      expect(draft.contextCardsEnabled).toBe(true);
      draft.contextCardsEnabled = false;
    });
    expect(off.save.patch).toEqual({ contextCardsEnabled: false });
    expect(off.result).toMatchObject({ ok: true });

    // Left alone, it is never sent, so a Worker too old to know it refuses nothing.
    const untouched = editAndSave(stored, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(untouched.save.patch).toEqual({ sessionName: 'Renamed' });
  });

  it('saves SBT defaults only where SBTs grant access, as the Worker requires', () => {
    const plain = editAndSave(publishedSession(), (draft) => {
      draft.defaultSbtTags = 'members';
      cacheFixtureObject(readCacheFixture(draft, ['lists'])).defaultFeaturedSBTs =
        '0x00000000000000000000000000000000000000f1';
    });
    expect(plain.save.patch).toEqual({});

    // A Worker-hosted session where SBT holders may read, stored as the Worker keeps it.
    const stored = publishedSession();
    const rules = {
      match: 'any',
      conditions: [
        { kind: 'worker_role', role: 'admin' },
        { kind: 'sbt_onchain', chainId: 11155420, contract: `0x${'01'.repeat(20)}`, anyOrAll: 'any' },
      ],
    };
    cacheFixtureObject(readCacheFixture(stored, ['sessionModeProfile'])).preset = 'custom';
    cacheFixtureObject(readCacheFixture(stored, ['sessionModeProfile', 'evm'])).registryChainId = 11155420;
    cacheFixtureArray(readCacheFixture(stored, ['sessionModeProfile', 'authorization', 'mechanisms'])).push(
      'sbt_onchain',
    );
    cacheFixtureObject(
      readCacheFixture(stored, ['sessionModeProfile', 'storage', 'payloadAccessControl']),
    ).accessConditions = rules;
    cacheFixtureObject(readCacheFixture(stored, ['storageProfile', 'payloadAccessControl'])).accessConditions = rules;
    const { save, result } = editAndSave(stored, (draft) => {
      draft.defaultSbtTags = 'members';
      cacheFixtureObject(readCacheFixture(draft, ['lists'])).defaultFeaturedSBTs =
        '0x00000000000000000000000000000000000000f1';
      draft.autoFeatureSBTsBySessionSlug = false;
    });
    expect(save.patch).toEqual({
      defaultSbtTags: 'members',
      defaultFeaturedSBTs: ['0x00000000000000000000000000000000000000f1'],
      autoFeatureSBTsBySessionSlug: false,
    });
    expect(result).toMatchObject({ ok: true });
  });

  it('keeps typed edits when a fresh copy of the settings arrives', () => {
    const before = projectPublicWorkerSessionConfig(publishedSession());
    const draft = buildSessionSettingsDraft(before);
    draft.sessionName = 'Typed name';
    cacheFixtureObject(readCacheFixture(draft, ['ai'])).reasoningEffort = 'high';
    const fresh = {
      ...before,
      sessionInfo: 'Changed elsewhere',
      ai: { ...before.ai, models: { fast: { model: 'm2' } } },
    };

    const rebased = rebaseSessionSettingsDraft(draft, before, fresh);
    expect(rebased.sessionName).toBe('Typed name');
    expect(rebased.sessionInfo).toBe('Changed elsewhere');
    expect(rebased.ai).toEqual({ ...fresh.ai, reasoningEffort: 'high' });
    expect(buildSessionSettingsSave(fresh, rebased).patch).toEqual({
      sessionName: 'Typed name',
      ai: { reasoningEffort: 'high' },
    });
  });

  it('saves instructions for AI agents as content, clears them, and refuses more than 8,000 characters', () => {
    const stored = publishedSession();
    const instructions = '# Taking part\n\nJoin the Reviewers group.';
    const { save, result } = editAndSave(stored, (draft) => {
      draft.agentInstructions = `  ${instructions}\n`;
    });
    expect(save.patch).toEqual({ agentInstructions: instructions });
    expect(save.classification).toEqual({ content: ['agentInstructions'], authority: [], signsParticipantsOut: false });
    expect(describeSessionSettingsPath('agentInstructions')).toBe('Instructions for AI agents');
    expect(result).toMatchObject({ ok: true, config: { agentInstructions: instructions } });
    expect(readCacheFixture(result, ['config', 'authzEpoch'])).toBe(stored.authzEpoch);

    const cleared = editAndSave(readCacheFixture(result, ['config']), (draft) => {
      expect(draft.agentInstructions).toBe(instructions);
      draft.agentInstructions = '';
    });
    expect(cleared.save.patch).toEqual({ agentInstructions: '' });
    expect(cleared.result).toMatchObject({ ok: true, config: { agentInstructions: '' } });

    const before = projectPublicWorkerSessionConfig(stored);
    const draft = { ...buildSessionSettingsDraft(before), agentInstructions: 'x'.repeat(8001) };
    expect(() => buildSessionSettingsSave(before, draft)).toThrow(
      'Instructions for AI agents: up to 8,000 characters.',
    );
  });

  it('keeps an interview setting changed elsewhere while another one is edited here', () => {
    const before = projectPublicWorkerSessionConfig(publishedSession());
    const draft = buildSessionSettingsDraft(before);
    // As Interview settings writes an edit: every setting, then the one changed.
    draft.interviewMode = {
      ...spreadFixture(draft.interviewMode),
      ...normalizeInterviewSettings(draft.interviewMode),
      steeringPrompt: 'Listen first.',
    };
    const fresh = { ...before, interviewMode: { ...before.interviewMode, hiddenDraftShare: 0.2 } };

    const rebased = rebaseSessionSettingsDraft(draft, before, fresh);
    expect(buildSessionSettingsSave(fresh, rebased).patch).toEqual({
      interviewMode: { ...fresh.interviewMode, steeringPrompt: 'Listen first.' },
    });
  });

  it('saves what the AI may use for group suggestions only while they are on and it is not the default', () => {
    // As Interview settings writes an edit: every setting, then the ones changed.
    const edit = (changes: Record<string, unknown>) => (draft: ReturnType<typeof buildSessionSettingsDraft>) => {
      draft.interviewMode = {
        ...spreadFixture(draft.interviewMode),
        ...normalizeInterviewSettings(draft.interviewMode),
        ...changes,
      };
    };
    const stored = publishedSession();
    const on = editAndSave(stored, edit({ joinMatchingGroups: true }));
    expect(on.save.patch.interviewMode).toMatchObject({ joinMatchingGroups: true });
    expect(on.save.patch.interviewMode).not.toHaveProperty('groupSuggestionData');

    const town = editAndSave(stored, edit({ joinMatchingGroups: true, groupSuggestionData: ['town'] }));
    expect(readCacheFixture(town, ['save', 'patch', 'interviewMode', 'groupSuggestionData'])).toEqual(['town']);
    expect(town.result).toMatchObject({ ok: true });
    expect(editAndSave(stored, edit({ groupSuggestionData: ['town'] })).save.patch).toEqual({});

    const back = editAndSave(
      readCacheFixture(town, ['result', 'config']),
      edit({ groupSuggestionData: ['country', 'work', 'interests'] }),
    );
    expect(back.save.patch.interviewMode).not.toHaveProperty('groupSuggestionData');
    expect(readCacheFixture(back, ['result', 'config', 'interviewMode'])).not.toHaveProperty('groupSuggestionData');

    const off = editAndSave(readCacheFixture(town, ['result', 'config']), edit({ joinMatchingGroups: false }));
    expect(off.save.patch.interviewMode).not.toHaveProperty('groupSuggestionData');
    expect(readCacheFixture(off, ['result', 'config', 'interviewMode'])).not.toHaveProperty('groupSuggestionData');
  });

  it('saves how many questions a group recording drafts, and when, and the Worker refuses values out of range', () => {
    const edit = (changes: Record<string, unknown>) => (draft: ReturnType<typeof buildSessionSettingsDraft>) => {
      draft.interviewMode = {
        ...spreadFixture(draft.interviewMode),
        ...normalizeInterviewSettings(draft.interviewMode),
        ...changes,
      };
    };
    const stored = publishedSession();
    expect(stored.interviewMode).not.toHaveProperty('recordingQuestionCount');
    expect(stored.interviewMode).not.toHaveProperty('recordingQuestionTiming');
    const perChunk = editAndSave(stored, edit({ recordingQuestionCount: 5, recordingQuestionTiming: 'chunk' }));
    expect(perChunk.result).toMatchObject({ ok: true });
    expect(readCacheFixture(perChunk, ['result', 'config', 'interviewMode'])).toMatchObject({
      recordingQuestionCount: 5,
      recordingQuestionTiming: 'chunk',
    });
    expect(
      normalizeInterviewSettings(
        projectPublicWorkerSessionConfig(readCacheFixture(perChunk, ['result', 'config'])).interviewMode,
      ),
    ).toMatchObject({ recordingQuestionCount: 5, recordingQuestionTiming: 'chunk' });
    for (const wrong of [
      { recordingQuestionCount: 11 },
      { recordingQuestionCount: 2.5 },
      { recordingQuestionTiming: 'sometimes' },
    ]) {
      const result = workerSave(stored, { interviewMode: { ...spreadFixture(stored.interviewMode), ...wrong } });
      expect(result).toMatchObject({ ok: false });
    }
    const back = editAndSave(
      readCacheFixture(perChunk, ['result', 'config']),
      edit({ recordingQuestionCount: 3, recordingQuestionTiming: 'end' }),
    );
    expect(back.save.patch.interviewMode).not.toHaveProperty('recordingQuestionCount');
    expect(readCacheFixture(back, ['result', 'config', 'interviewMode'])).not.toHaveProperty('recordingQuestionTiming');
  });

  it('saves the interview question order only when it is not newest first, and the Worker refuses other orders', () => {
    const edit = (changes: Record<string, unknown>) => (draft: ReturnType<typeof buildSessionSettingsDraft>) => {
      draft.interviewMode = {
        ...spreadFixture(draft.interviewMode),
        ...normalizeInterviewSettings(draft.interviewMode),
        ...changes,
      };
    };
    const stored = publishedSession();
    expect(stored.interviewMode).not.toHaveProperty('questionOrder');
    const arranged = editAndSave(stored, edit({ questionOrder: 'arranged' }));
    expect(arranged.result).toMatchObject({ ok: true });
    expect(readCacheFixture(arranged, ['result', 'config', 'interviewMode'])).toMatchObject({
      questionOrder: 'arranged',
    });
    expect(
      normalizeInterviewSettings(
        projectPublicWorkerSessionConfig(readCacheFixture(arranged, ['result', 'config'])).interviewMode,
      ).questionOrder,
    ).toBe('arranged');
    expect(
      workerSave(stored, { interviewMode: { ...spreadFixture(stored.interviewMode), questionOrder: 'oldest' } }),
    ).toMatchObject({
      ok: false,
    });
    const back = editAndSave(readCacheFixture(arranged, ['result', 'config']), edit({ questionOrder: 'newest' }));
    expect(back.save.patch.interviewMode).not.toHaveProperty('questionOrder');
    expect(readCacheFixture(back, ['result', 'config', 'interviewMode'])).not.toHaveProperty('questionOrder');
  });

  it('saves the Session Agent as the Worker stores it, without signing anyone out, and turns it off with null', () => {
    const stored = publishedSession();
    expect(stored).not.toHaveProperty('sessionAgent');
    expect(buildSessionSettingsDraft(projectPublicWorkerSessionConfig(stored)).sessionAgent).toBeNull();
    const everyone = {
      who: { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] },
      answers: 'general',
    };
    const salon = (groupId: string) => ({
      who: { match: 'any', conditions: [{ kind: 'worker_group', groupIds: [groupId] }] },
      answers: 'detailed',
    });
    const { save, result } = editAndSave(stored, (draft) => {
      draft.sessionAgent = {
        audiences: [salon(' Salon '), everyone],
        instructions: { general: SESSION_AGENT_DEFAULT_INSTRUCTIONS.general, detailed: ' Cite the files. ' },
      };
    });
    const sessionAgent = { audiences: [salon('salon'), everyone], instructions: { detailed: 'Cite the files.' } };
    expect(save.patch).toEqual({ sessionAgent });
    expect(save.classification.signsParticipantsOut).toBe(false);
    expect(result).toMatchObject({ ok: true });
    expect(readCacheFixture(result, ['config', 'sessionAgent'])).toEqual(sessionAgent);
    // The page sent the stored form, so reading it back shows no change.
    const reread = projectPublicWorkerSessionConfig(readCacheFixture(result, ['config']));
    expect(buildSessionSettingsSave(reread, buildSessionSettingsDraft(reread)).patch).toEqual({});

    const off = editAndSave(readCacheFixture(result, ['config']), (draft) => {
      draft.sessionAgent = null;
    });
    expect(off.save.patch).toEqual({ sessionAgent: null });
    expect(readCacheFixture(off, ['result', 'config'])).not.toHaveProperty('sessionAgent');
  });

  it('says what to fix in a Session Agent setting before saving', () => {
    const before = projectPublicWorkerSessionConfig(publishedSession());
    const draft = buildSessionSettingsDraft(before);
    draft.sessionAgent = {
      audiences: [{ who: { match: 'any', conditions: [{ kind: 'worker_group', groupIds: [] }] }, answers: 'detailed' }],
    };
    expect(() => buildSessionSettingsSave(before, draft)).toThrow(
      'Session Agent: Audience 1, rule 1, needs at least one group.',
    );
  });

  it('saves the Analysis card choice only when it changes, and signs no one out', () => {
    // A session made on /new has the card on, as the box there starts ticked.
    const { analysisCardEnabled: made, ...stored } = publishedSession();
    expect(made).toBe(true);
    // Off unless turned on: a session that never set it, as every one from before the card, shows the box unticked.
    const on = editAndSave(stored, (draft) => {
      expect(draft.analysisCardEnabled).toBe(false);
      draft.analysisCardEnabled = true;
    });
    expect(on.save.patch).toEqual({ analysisCardEnabled: true });
    expect(on.save.classification).toMatchObject({ content: ['analysisCardEnabled'], signsParticipantsOut: false });
    expect(describeSessionSettingsPath('analysisCardEnabled')).toBe('Analysis card');
    expect(on.result).toMatchObject({ ok: true });
    expect(projectPublicWorkerSessionConfig(readCacheFixture(on, ['result', 'config'])).analysisCardEnabled).toBe(true);

    const off = editAndSave(readCacheFixture(on, ['result', 'config']), (draft) => {
      expect(draft.analysisCardEnabled).toBe(true);
      draft.analysisCardEnabled = false;
    });
    expect(off.save.patch).toEqual({ analysisCardEnabled: false });
    expect(off.result).toMatchObject({ ok: true });

    // Left alone, it is never sent, so a Worker too old to know it refuses nothing.
    const untouched = editAndSave(stored, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(untouched.save.patch).toEqual({ sessionName: 'Renamed' });
  });

  // The page has no control for it yet. The site's code reads it with the shared names, which are typed.
  it('reads whether a session’s groups may have agents, and leaves the setting as it is on a save', () => {
    const allowed = workerSave(publishedSession(), { groupAgents: { answers: 'general' } });
    expect(allowed).toMatchObject({ ok: true });
    const stored = cacheFixtureObject(readCacheFixture(allowed, ['config']));
    const shown = projectPublicWorkerSessionConfig(stored);
    expect(shown[GROUP_AGENTS_READY_FIELD]).toBe(true);
    const ceiling: SessionAgentStyle | null = groupAgentsCeiling(shown.groupAgents);
    expect([ceiling, groupAgentsCeiling(undefined)]).toEqual(['general', null]);
    const refused = validateGroupAgents({ answers: 'everything' });
    expect(refused.ok ? '' : refused.error).toContain('General or Detailed');

    const renamed = editAndSave(stored, (draft) => {
      draft.sessionName = 'Renamed';
    });
    expect(renamed.save.patch).toEqual({ sessionName: 'Renamed' });
    expect(readCacheFixture(renamed.result, ['config'])).toMatchObject({ groupAgents: { answers: 'general' } });
  });

  it('saves nothing when nothing changed', () => {
    const stored = publishedSession();
    const { save } = editAndSave(stored, () => {});
    expect(save.patch).toEqual({});
    expect(save.classification.signsParticipantsOut).toBe(false);
  });
});
