import {
  SESSION_TEMPLATE_FORMAT,
  sessionTemplateFromDraft,
  validateSessionTemplate,
  type SessionTemplate,
  type SessionTemplateGiven,
} from '@ce-shared/sessionTemplate.mjs';
import {
  SESSION_MODE_PRESET_IDS,
  cloneSessionModePreset,
  type SessionModeProfile,
} from '../../utilities/session/sessionModeProfile';
import {
  applySessionTemplateToDraft,
  buildSessionWizardCacheWritePayload,
  buildSessionWizardDefaultTemplate,
  buildSessionWizardInitialDraftFromCache,
} from './sessionWizardDraftState';
import { realLengthSessionWizardDraft, sessionWizardTemplateProfiles } from './sessionWizardTemplate.testUtils';

const template = (value: unknown): SessionTemplate => {
  const result = validateSessionTemplate(value);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.template;
};
// Only the fields the input names, as /new applies a file, a paste or a link.
const given = (value: unknown): SessionTemplateGiven => {
  const result = validateSessionTemplate(value);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.given;
};
const exportDraft = (draft: unknown): SessionTemplate => {
  const result = sessionTemplateFromDraft(draft);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.template;
};
const defaults = () => template({ format: SESSION_TEMPLATE_FORMAT });
// The page's reload: the sessionStorage cache write, then the cache read.
const reload = (draft: Record<string, unknown>) =>
  buildSessionWizardInitialDraftFromCache({
    cachedWizard: { draft: buildSessionWizardCacheWritePayload({ draft }).draft },
  });
const edited = (
  presetId: 'fast_cheap_cloudflare' | 'trustless_public_decentralized',
  edit: (profile: SessionModeProfile) => void,
) => {
  const profile = cloneSessionModePreset(presetId);
  profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
  edit(profile);
  return profile;
};
const importProfiles = (): Array<[string, SessionModeProfile]> => [
  ...Object.entries(sessionWizardTemplateProfiles()),
  [
    'registry sign-in conflict',
    edited(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED, (profile) => {
      profile.identity = { default: 'passkey', enabled: ['passkey'] };
    }),
  ],
  [
    'unexpected chain conflict',
    edited(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE, (profile) => {
      profile.evm.registryChainId = 11155420;
    }),
  ],
];

describe('session templates and the setup draft', () => {
  it('starts research sharing off and preserves an explicit choice through partial imports and reloads', () => {
    const partial = given({ format: SESSION_TEMPLATE_FORMAT, interviewMode: { steeringPrompt: 'Be brief' } });
    expect(applySessionTemplateToDraft(partial).interviewMode.shareDraftChangesByDefault).toBe(false);
    for (const shareDraftChangesByDefault of [true, false]) {
      const imported = applySessionTemplateToDraft(
        given({
          format: SESSION_TEMPLATE_FORMAT,
          interviewMode: { researchEnabled: true, shareDraftChangesByDefault },
        }),
      );
      const updated = applySessionTemplateToDraft(partial, reload(imported));
      expect(exportDraft(updated).interviewMode).toMatchObject({
        steeringPrompt: 'Be brief',
        shareDraftChangesByDefault,
      });
    }
    expect(buildSessionWizardInitialDraftFromCache().interviewMode.shareDraftChangesByDefault).toBe(false);
  });

  it('exports a fresh setup draft as exactly the template defaults', () => {
    expect(exportDraft(buildSessionWizardDefaultTemplate())).toEqual(defaults());
  });

  it.each(Object.entries(sessionWizardTemplateProfiles()))(
    'round-trips a real-length draft with the %s profile',
    (_name, profile) => {
      const draft = realLengthSessionWizardDraft(profile);
      const exported = exportDraft(draft);
      expect(exported.sessionModeProfile).toEqual(profile);
      expect(exported.sessionContext.paragraphs.join('').length).toBeGreaterThan(5000);
      expect(exportDraft(applySessionTemplateToDraft(exported))).toEqual(exported);
    },
  );

  it.each(importProfiles())('imports the %s profile as given and keeps it through a reload', (_name, profile) => {
    const shared = template({ format: SESSION_TEMPLATE_FORMAT, sessionName: 'Salon', sessionModeProfile: profile });
    const imported = applySessionTemplateToDraft(shared);
    expect(imported.sessionModeProfile).toEqual(profile);
    expect(exportDraft(reload(imported))).toEqual(shared);
  });

  it('keeps the base draft’s deployment fields and rebuilds storage from the imported profile', () => {
    const { cloudflare, decentralized } = sessionWizardTemplateProfiles();
    const shared = exportDraft(realLengthSessionWizardDraft(decentralized));
    const local = {
      ...realLengthSessionWizardDraft(cloudflare),
      slug: 'jess-salon',
      corsWorkerUrl: 'https://jess-salon.example.workers.dev',
      sessionId: `0x${'ab'.repeat(16)}`,
      networkChainId: 10,
      sessionName: 'Local name',
    };
    const imported = applySessionTemplateToDraft(shared, local);
    expect(imported).toMatchObject({
      slug: 'jess-salon',
      corsWorkerUrl: 'https://jess-salon.example.workers.dev',
      sessionId: `0x${'ab'.repeat(16)}`,
      networkChainId: 11155420,
      draftId: shared.draftId,
      sessionName: shared.sessionName,
      sessionModeProfile: decentralized,
    });
    expect(imported.storageProfile).toMatchObject({ backend: 'arweave' });
    expect(exportDraft(imported)).toEqual(shared);
  });

  it('a template turns Context cards on for the session it sets up, through a reload and an export', () => {
    const shared = template({ format: SESSION_TEMPLATE_FORMAT, sessionName: 'Salon', contextCardsEnabled: true });
    const imported = applySessionTemplateToDraft(shared);
    expect(imported.contextCardsEnabled).toBe(true);
    expect(exportDraft(reload(imported)).contextCardsEnabled).toBe(true);
    // A template that doesn't say keeps the draft's choice.
    const plain = given({ format: SESSION_TEMPLATE_FORMAT, sessionName: 'Plain' });
    expect(applySessionTemplateToDraft(plain, imported).contextCardsEnabled).toBe(true);
    expect(applySessionTemplateToDraft(plain).contextCardsEnabled).toBe(false);
  });

  it('a partial template or setup link over a filled draft changes only the fields it names', () => {
    const local = realLengthSessionWizardDraft(sessionWizardTemplateProfiles().publicWithAgents);
    local.draftId = 'mine';
    const before = exportDraft(local);
    const imported = applySessionTemplateToDraft(
      given({
        format: SESSION_TEMPLATE_FORMAT,
        sessionName: 'Fresh',
        questions: [{ prompt: 'Parks?', type: 'binary' }],
      }),
      local,
    );
    expect(imported.corsWorkerUrl).toBe(local.corsWorkerUrl);
    expect(exportDraft(imported)).toEqual({
      ...before,
      sessionName: 'Fresh',
      questions: [{ prompt: 'Parks?', type: 'binary' }],
    });
  });

  it('merges partial settings objects, but applies the context and each model whole', () => {
    const local = realLengthSessionWizardDraft(sessionWizardTemplateProfiles().publicWithAgents);
    const before = exportDraft(local);
    const after = exportDraft(
      applySessionTemplateToDraft(
        given({
          format: SESSION_TEMPLATE_FORMAT,
          interviewMode: { steeringPrompt: 'Be brief' },
          resultsAnalysis: { views: { riskMatrix: false } },
          sessionContext: { paragraphs: ['Only this'] },
          ai: { models: { fast: { model: 'gpt-6.1-terra' } } },
        }),
        local,
      ),
    );
    expect(after).toEqual({
      ...before,
      interviewMode: { ...before.interviewMode, steeringPrompt: 'Be brief' },
      resultsAnalysis: { ...before.resultsAnalysis, views: { ...before.resultsAnalysis.views, riskMatrix: false } },
      sessionContext: { title: '', paragraphs: ['Only this'], links: [], html: '' },
      ai: { ...before.ai, models: { ...before.ai.models, fast: { provider: 'openai', model: 'gpt-6.1-terra' } } },
    });
  });

  it('a whole template still replaces every portable field, and round-trips exactly', () => {
    const { cloudflare, decentralized } = sessionWizardTemplateProfiles();
    const shared = exportDraft(realLengthSessionWizardDraft(decentralized));
    const local = { ...realLengthSessionWizardDraft(cloudflare), sessionName: 'Local', contextCardsEnabled: true };
    expect(exportDraft(applySessionTemplateToDraft(given(shared), local))).toEqual(shared);
  });

  it('keeps the base profile when the template has none and resets every other portable field', () => {
    const local = realLengthSessionWizardDraft(sessionWizardTemplateProfiles().publicWithAgents);
    const imported = applySessionTemplateToDraft(
      template({ format: SESSION_TEMPLATE_FORMAT, sessionName: 'Fresh' }),
      local,
    );
    expect(imported.corsWorkerUrl).toBe(local.corsWorkerUrl);
    expect(imported).not.toHaveProperty('draftId');
    expect(exportDraft(imported)).toEqual({
      ...defaults(),
      sessionName: 'Fresh',
      sessionModeProfile: local.sessionModeProfile,
    });
  });
  it('a template turns the analysis card off for the session it sets up, through a reload and an export', () => {
    const shared = template({ format: SESSION_TEMPLATE_FORMAT, sessionName: 'Salon', analysisCardEnabled: false });
    const imported = applySessionTemplateToDraft(shared);
    expect(imported.analysisCardEnabled).toBe(false);
    expect(exportDraft(reload(imported)).analysisCardEnabled).toBe(false);
    // A template that doesn't say keeps the draft's choice.
    const plain = given({ format: SESSION_TEMPLATE_FORMAT, sessionName: 'Plain' });
    expect(applySessionTemplateToDraft(plain, imported).analysisCardEnabled).toBe(false);
    expect(applySessionTemplateToDraft(plain).analysisCardEnabled).toBe(true);
  });
});

describe('a header picture kept with the session', () => {
  it('stays out of templates and links, while a picture link travels', () => {
    expect(exportDraft({ sessionHeader: 'data:image/webp;base64,c2hydW5r' }).sessionHeader).toBe('');
    expect(exportDraft({ sessionHeader: 'https://example.test/header.png' }).sessionHeader).toBe(
      'https://example.test/header.png',
    );
  });
});
