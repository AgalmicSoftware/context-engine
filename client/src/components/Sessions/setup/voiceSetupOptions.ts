/** Draft-only voice edits. The model never receives credentials, group identifiers or the full form. */
// i18n-ignore-file: English voice tool definitions and replies
import { looksSecret } from '@ce-shared/secretText.mjs';
import { WORKER_GROUP_JOIN_MODES, WORKER_GROUP_MEMBER_CEILING_MAX } from '@ce-shared/workerGroupJoin.mjs';
import type { DirectVoiceTool } from '../../../utilities/audio/openAiDirectVoice';
import { validateSessionModeProfile, type SessionModeExportScope } from '../../../utilities/session/sessionModeProfile';
import { SESSION_COLOR_SCHEME_REGISTRY } from '../../../utilities/ui/sessionColorSchemes';
import { isSafeHttpsUrl, WORKER_GROUP_REMOVAL_AUTHS } from '../../../domains/worker/workerGroupPorts';
import { applySessionModeProfileSelectionToDraft } from '../sessionWizardModeProfileDraftController';
import {
  MAX_PENDING_WORKER_GROUP_DRAFTS,
  createPendingWorkerGroupDraft,
  resolveDraftGroupMemberCeiling,
  validatePendingWorkerGroupDrafts,
  type PendingWorkerGroupDraft,
} from '../sessionWizardPendingWorkerGroups';
import {
  defaultSessionSetupProfile,
  editSessionSetupProfile,
  effectiveEnvelopeConditions,
  isSessionModeProfile,
  MEMBER_RESULTS,
  PUBLIC_RESULTS,
  setEncryptionMode,
  setEnvelopeConditions,
  setHosting,
  setResultsVisibility,
  supportsMemberResults,
  supportsPublicResults,
  usesDefaultEnvelopeRules,
} from './sessionSetupProfile';
import { VOICE_AI_FIELDS, applyVoiceAi, readVoiceAi } from './voiceSetupAi';
import { readVoiceAccess } from './voiceSetupRules';
import { resolveVoiceEndTime } from './voiceSetupTime';
import type { SetupSectionKey } from './SetupPrimitives';

type Fields = Record<string, unknown>;
type WorkerChoices = { perWalletPerDay: string; perAnonymousIpPerDay: string; allowedOrigins: string };
export type VoiceEdit = {
  draft: Fields;
  sections: SetupSectionKey[];
  analysis?: { index: number; enabled: boolean };
  worker?: WorkerChoices;
};
export type VoiceForm = {
  worker?: WorkerChoices;
  attachments?: Array<{ analyze?: boolean; file?: File }>;
  draft: Fields;
  groups?: PendingWorkerGroupDraft[];
  directoryAvailable?: boolean;
  googleSignInSupported?: boolean;
  googleSignInSiteConfigured?: boolean;
  manualInputSupported?: boolean;
  registryChainId?: number | null;
};

const visibility = {
  public: PUBLIC_RESULTS,
  members: MEMBER_RESULTS,
  own: 'participant_aggregate',
  group: 'session_member_aggregate',
} as const;
const choices = (values: readonly string[]) => ({ type: 'string', enum: values });
const flag = { type: 'boolean' };
const profileFields = {
  hosting: choices(['worker_canonical', 'evm_registry_canonical']),
  registryChainId: { type: 'integer', enum: [11155420, 84532] },
  resultsVisibility: {
    ...choices(Object.keys(visibility)),
    description:
      'public shows every answer to anyone. members shows all to signed-in members. own shows only personal answers. group requires membership for agent summaries.',
  },
  hideSmallGroups: flag,
  minGroupSize: { type: 'integer', minimum: 2 },
  encryption: choices(['none', 'worker_envelope', 'lit']),
  encryptedReaders: {
    ...choices(['default', 'admins_only']),
    description:
      'For Worker encryption. Default allows admins and accounts with storage permission. Only change this on explicit request.',
  },
  agentHttp: flag,
  exportScope: choices(['admin_raw', 'all_session', 'encrypted_envelopes_only']),
  sbtPermissions: flag,
};
const limits = {
  type: 'integer',
  minimum: 0,
  maximum: 2147483647,
  description: 'Daily request budget. Zero removes the limit.',
};
const fields = {
  perWalletPerDay: limits,
  perAnonymousIpPerDay: limits,
  embeddedDeployHelperEnabled: flag,
  allowedOrigins: {
    type: 'array',
    items: { type: 'string' },
    description:
      'Only HTTPS site origins provided by the organiser. No paths or wildcards. Empty restores site defaults.',
  },
  ...profileFields,
  ...VOICE_AI_FIELDS,
  publicLink: {
    ...flag,
    description:
      'Use a short session link. Off uses a full link. Does not list the session or change access to answers.',
  },
  googleSignInEnabled: flag,
  manualInputEnabled: flag,
  groupMemberCeiling: {
    type: 'integer',
    minimum: 0,
    maximum: WORKER_GROUP_MEMBER_CEILING_MAX,
    description: 'Zero clears the ceiling.',
  },
  colorScheme: choices(SESSION_COLOR_SCHEME_REGISTRY.map(({ id }) => id)),
  headerImage: {
    type: 'string',
    description: 'A public HTTPS URL supplied by the person or an empty string to clear.',
  },
};
const groupFields = {
  number: { type: 'integer', minimum: 1 },
  name: { type: 'string' },
  category: {
    type: 'string',
    maxLength: 64,
    description:
      'Optional group category, e.g. Region. Empty clears it. Groups keep their own join and membership rules.',
  },
  description: { type: 'string' },
  imageUrl: { type: 'string', description: 'Public HTTPS image URL, or empty to clear.' },
  documentURLs: {
    type: 'array',
    items: { type: 'string' },
    description: 'Replace the reference list with the supplied public HTTPS links.',
  },
  tags: { type: 'array', items: { type: 'string' } },
  memberLimit: { type: 'integer', minimum: 0 },
  joinEndsAt: { type: 'string', description: 'Future browser-local YYYY-MM-DDTHH:mm, or empty to clear.' },
  joinMode: choices(WORKER_GROUP_JOIN_MODES),
  memberVisibility: choices(['session', 'members', 'admin_only']),
  removalAuth: choices(WORKER_GROUP_REMOVAL_AUTHS),
};
const addGroupFields = {
  names: { type: 'array', items: { type: 'string' } },
  joinMode: groupFields.joinMode,
  category: groupFields.category,
};
const params = (properties: Fields, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const groupNames = { type: 'array', items: { type: 'string' } };
const match = choices(['any', 'all']);
const conditions = (groups: boolean) => ({
  type: 'array',
  items: params({
    role: { type: 'string' },
    scope: { type: 'string' },
    ...(groups ? { groups: groupNames } : {}),
    existingSbt: { type: 'integer', minimum: 1 },
    sbtMatch: match,
  }),
  description:
    'One per rule. Specify a role, a scope, a list of group names when available or an existing SBT rule number with optional sbtMatch. Never give addresses.',
});
export const VOICE_FORM_TOOLS: DirectVoiceTool[] = [
  {
    name: 'set_context_file',
    description:
      'Set file access and/or optional AI analysis by number. Supply group names only for groups access. No upload.',
    parameters: params(
      {
        number: groupFields.number,
        visibleTo: choices(['everyone', 'admins', 'groups']),
        groups: groupNames,
        analyze: flag,
      },
      ['number'],
    ),
  },
  {
    name: 'set_encrypted_readers',
    description:
      'Replace custom Worker encryption rules. Use read_draft first and confirm the whole new list with the organiser.',
    parameters: params({ match, conditions: conditions(false) }, ['match', 'conditions']),
  },
  {
    name: 'set_agent_audiences',
    description:
      'Replace Session Agent audiences in order. First match wins. Use admin role, ai scope for everyone, group names or existing SBT. Empty means admins only.',
    parameters: params(
      {
        audiences: {
          type: 'array',
          items: params({ answers: choices(['general', 'detailed']), match, conditions: conditions(true) }, [
            'answers',
            'match',
            'conditions',
          ]),
        },
      },
      ['audiences'],
    ),
  },
  {
    name: 'remove_group',
    description: 'Remove one unpublished draft group by number. Leaves existing sessions alone.',
    parameters: params({ number: groupFields.number }, ['number']),
  },
  {
    name: 'set_options',
    description:
      'Change the requested settings in this unpublished draft. Use resultsVisibility for who can see answers. Do not change encryption, provider or privacy unless explicitly asked.',
    parameters: params(fields),
  },
  {
    name: 'add_groups',
    description:
      'Queue groups with the same join mode for Create. Ask how people join if unspecified. Existing groups stay unchanged.',
    parameters: params(addGroupFields, ['names', 'joinMode']),
  },
  {
    name: 'change_group',
    description: 'Edit one draft group by its number from read_draft. Zero clears its member limit.',
    parameters: params(groupFields, ['number']),
  },
];

// Group links and short claim codes can otherwise pass the general credential check.
const groupInvite = /[?#&]groupInvite=|(?:^|\s)(?:(?:gp|inv):\S|[\da-f]{32}\b)/i;
export const isSafeVoiceValue = (value: unknown) =>
  typeof value === 'string' && !looksSecret(value) && !/\b0x[\da-f]{40}\b/i.test(value) && !groupInvite.test(value);
const safe = isSafeVoiceValue;
function check(input: Fields, schema: Fields) {
  if (!Object.keys(input).length) throw new Error('No settings were supplied.');
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(schema, key)) throw new Error('Unrecognised setting. Use read_draft and the listed options.');
    const rule = schema[key] as { type: string; enum?: readonly unknown[]; minimum?: number; maximum?: number };
    const valid =
      rule.type === 'integer'
        ? typeof value === 'number' &&
          Number.isSafeInteger(value) &&
          value >= (rule.minimum ?? 0) &&
          value <= (rule.maximum ?? Number.MAX_SAFE_INTEGER)
        : rule.type === 'array'
          ? Array.isArray(value) && value.every(safe)
          : rule.type === 'string'
            ? safe(value)
            : typeof value === rule.type;
    if (!valid || (rule.enum && !rule.enum.includes(value))) throw new Error('Unsupported value for ' + key + '.');
  }
}

function encryptedReaders(profile: ReturnType<typeof defaultSessionSetupProfile>) {
  if (profile.encryption.mode !== 'worker_envelope') return undefined;
  if (usesDefaultEnvelopeRules(profile)) return 'default';
  const { conditions } = effectiveEnvelopeConditions(profile);
  const [rule] = conditions;
  return conditions.length === 1 && rule.kind === 'worker_role' && rule.role === 'admin' ? 'admins_only' : 'custom';
}

export function readVoiceOptions({
  draft,
  groups,
  worker,
  attachments,
  directoryAvailable,
  googleSignInSupported,
  googleSignInSiteConfigured = true,
  manualInputSupported,
}: VoiceForm) {
  const profile = isSessionModeProfile(draft.sessionModeProfile)
    ? draft.sessionModeProfile
    : defaultSessionSetupProfile();
  const hosted = profile.authority.mode === 'worker_canonical';
  const ai = Object.fromEntries(
    Object.entries(readVoiceAi(draft, groups)).filter(([, v]) => typeof v !== 'string' || safe(v)),
  );
  return {
    ...ai,
    ...readVoiceAccess({ draft, groups, attachments }),
    ...(worker
      ? {
          embeddedDeployHelperEnabled: draft.embeddedDeployHelperEnabled === true,
          perWalletPerDay: Number(worker.perWalletPerDay) || 0,
          perAnonymousIpPerDay: Number(worker.perAnonymousIpPerDay) || 0,
          allowedOriginCount: worker.allowedOrigins.split(/[,\s]+/).filter(Boolean).length,
        }
      : {}),
    hosting: profile.authority.mode,
    registryChainId: profile.evm.registryChainId,
    encryption: profile.encryption.mode,
    encryptedReaders: encryptedReaders(profile),
    agentHttp: profile.surfaces.agentHttp,
    exportScope: profile.export.scope,
    resultsVisibility: Object.keys(visibility).find(
      (k) => visibility[k as keyof typeof visibility] === profile.results.visibility,
    ),
    hideSmallGroups: profile.results.exposure?.anonymizedGroupsEnabled === true,
    minGroupSize: profile.results.exposure?.minGroupSize,
    sbtPermissions: profile.authorization.mechanisms.includes('sbt_onchain'),
    publicLink: hosted && directoryAvailable ? draft.sessionDirectory !== 'off' : undefined,
    googleSignInEnabled: hosted ? draft.googleSignInEnabled !== false : undefined,
    googleSignInAvailability: hosted
      ? !googleSignInSiteConfigured
        ? 'site_not_configured'
        : googleSignInSupported
          ? 'available'
          : 'worker_support_unconfirmed'
      : undefined,
    manualInputEnabled:
      hosted && (manualInputSupported || draft.manualInputEnabled === true)
        ? draft.manualInputEnabled === true
        : undefined,
    colorScheme: (draft.appearance as { colorSchemeId?: string } | undefined)?.colorSchemeId,
    groupMemberCeiling: draft.groupMemberCeiling || 0,
    groups: groups?.map(
      ({ label, category, tags, joinMode, memberVisibility, memberLimit, removalAuth, joinEndsAt }, i) => ({
        number: i + 1,
        name: safe(label) ? label : '',
        ...(category && safe(category) ? { category } : {}),
        tags: tags.filter(safe),
        joinMode,
        memberVisibility,
        memberLimit,
        removalAuth,
        joinEndsAt,
      }),
    ),
  };
}

export function updateVoiceGroups(form: VoiceForm, tool: 'add_groups' | 'change_group', input: Fields) {
  if (!form.groups) throw new Error('Draft groups require a session hosted by a Session Worker.');
  const drafts = [...form.groups];
  const category = typeof input.category === 'string' ? input.category.trim() : undefined;
  if (category && category.length > 64) throw new Error('Use a group category of up to 64 characters.');
  const unique = new Set(drafts.map(({ label }) => label.trim().toLowerCase()));
  const labelOf = (raw: unknown) => {
    if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 120)
      throw new Error('Use group names of 1 to 120 characters.');
    return raw.trim();
  };
  if (tool === 'add_groups') {
    check(input, addGroupFields);
    if (!Array.isArray(input.names) || !input.names.length || input.names.length > MAX_PENDING_WORKER_GROUP_DRAFTS)
      throw new Error('Give a list of 1 to 100 group names.');
    // Calls from older briefs supplied names alone and use the draft's default.
    const joinMode = WORKER_GROUP_JOIN_MODES.find((mode) => mode === input.joinMode);
    for (const raw of input.names) {
      const label = labelOf(raw);
      if (unique.has(label.toLowerCase())) continue;
      unique.add(label.toLowerCase());
      drafts.push(createPendingWorkerGroupDraft(label, { joinMode, category }));
    }
  } else {
    check(input, groupFields);
    const { number, name, memberLimit, ...patch } = input;
    const index = Number(number) - 1;
    const current = drafts[index];
    if (!current || Object.keys(input).length < 2)
      throw new Error('Give an existing group number and the fields to change.');
    const label = name === undefined ? current.label : labelOf(name);
    if (patch.imageUrl !== undefined && current.imageFile)
      throw new Error('Review the uploaded picture on the page before replacing it.');
    if (label.toLowerCase() !== current.label.toLowerCase() && unique.has(label.toLowerCase()))
      throw new Error('That group name is in use.');
    if (patch.joinEndsAt && !resolveVoiceEndTime({ localDateTime: patch.joinEndsAt }).ok)
      throw new Error(
        'Give the join deadline as an unambiguous future browser-local YYYY-MM-DDTHH:mm, without an offset.',
      );
    const next = {
      ...current,
      ...patch,
      ...(category !== undefined ? { category } : {}),
      label,
      memberLimit: memberLimit === undefined ? current.memberLimit : String(memberLimit || ''),
    };
    if (next.joinMode === 'open' && next.memberVisibility === 'admin_only')
      throw new Error('An open group cannot hide its members from everyone except admins.');
    drafts[index] = next;
  }
  const issues = validatePendingWorkerGroupDrafts(
    drafts,
    resolveDraftGroupMemberCeiling(form.draft.groupMemberCeiling),
  );
  if (issues.length) throw new Error(issues[0]);
  return drafts;
}

export function applyVoiceOptions(form: VoiceForm, input: Fields): VoiceEdit {
  check(input, fields);
  let draft = { ...form.draft };
  const sections = new Set<SetupSectionKey>();
  if (Object.keys(input).some((k) => Object.hasOwn(profileFields, k))) {
    const before = isSessionModeProfile(draft.sessionModeProfile)
      ? draft.sessionModeProfile
      : defaultSessionSetupProfile();
    const { profile, compiled } = editSessionSetupProfile(draft.sessionModeProfile, (p) => {
      const chain = Number(input.registryChainId || form.registryChainId) || null;
      if (typeof input.hosting === 'string' && input.hosting !== p.authority.mode) {
        if (form.groups?.length) throw new Error('Review existing group drafts before switching hosting.');
        setHosting(p, input.hosting, chain);
        sections.add('basics');
      }
      if (typeof input.registryChainId === 'number') p.evm.registryChainId = input.registryChainId;
      if (typeof input.encryption === 'string' && input.encryption !== p.encryption.mode)
        setEncryptionMode(p, input.encryption, chain);
      if (input.encryptedReaders) {
        const readers = encryptedReaders(p);
        if (!readers) throw new Error('These read rules require Session Worker encryption.');
        if (readers === 'custom') throw new Error('Edit the existing custom access rules on the page.');
        setEnvelopeConditions(
          p,
          input.encryptedReaders === 'default'
            ? undefined
            : {
                match: 'any',
                conditions: [{ kind: 'worker_role', role: 'admin' }],
              },
        );
      }
      if (typeof input.agentHttp === 'boolean') p.surfaces.agentHttp = input.agentHttp;
      if (typeof input.exportScope === 'string') p.export = { scope: input.exportScope as SessionModeExportScope };
      if (typeof input.sbtPermissions === 'boolean') {
        if (
          input.sbtPermissions &&
          p.authority.mode === 'worker_canonical' &&
          !effectiveEnvelopeConditions(p).conditions.some((rule) => rule.kind === 'sbt_onchain')
        )
          throw new Error(
            'Add the SBT holders rule and its contract on the Access and identity page first. Never read an address aloud.',
          );
        const other = p.authorization.mechanisms.filter((v) => v !== 'sbt_onchain');
        p.authorization.mechanisms = input.sbtPermissions ? [...other, 'sbt_onchain'] : other;
      }
      if (input.resultsVisibility) {
        const requested = visibility[input.resultsVisibility as keyof typeof visibility];
        if (requested === PUBLIC_RESULTS && !supportsPublicResults(p))
          throw new Error(
            'Public results require unencrypted answers. Keep encryption unless the person explicitly asks to turn it off.',
          );
        if (requested === MEMBER_RESULTS && !supportsMemberResults(p))
          throw new Error('Members-only results require Worker hosting.');
        setResultsVisibility(p, requested);
      }
      if (input.minGroupSize !== undefined || input.hideSmallGroups !== undefined) {
        p.results.exposure = {
          aggregateResultsEnabled: p.results.exposure?.aggregateResultsEnabled !== false,
          anonymizedGroupsEnabled: input.hideSmallGroups !== false,
          minGroupSize: Number(input.minGroupSize || p.results.exposure?.minGroupSize || 2),
        };
      }
    });
    // Hosting changes also settle incompatible encryption, storage and visibility choices.
    // A spoken hosting request alone is never consent to any of these disclosures.
    if (before.encryption.mode !== 'none' && profile.encryption.mode === 'none' && input.encryption !== 'none')
      throw new Error(
        'This change would disable encryption. Ask whether to switch encryption or keep the current hosting.',
      );
    const publicStorage = profile.storage.backend === 'arweave' && profile.encryption.mode === 'none';
    const becomingPublic =
      (profile.results.visibility === PUBLIC_RESULTS && before.results.visibility !== PUBLIC_RESULTS) ||
      (publicStorage && (before.storage.backend !== 'arweave' || before.encryption.mode !== 'none'));
    if (becomingPublic && input.resultsVisibility !== 'public')
      throw new Error(
        'This change would make answers public. Ask whether anyone may read every answer before changing it.',
      );
    if (
      before.export.scope === 'encrypted_envelopes_only' &&
      profile.export.scope !== before.export.scope &&
      !input.exportScope
    )
      throw new Error('This change would allow unencrypted exports. Ask for an explicit export choice first.');
    if (!validateSessionModeProfile(profile).valid)
      throw new Error('These settings conflict. Review hosting, permissions and encryption together.');
    if (input.registryChainId && profile.evm.registryChainId !== input.registryChainId)
      throw new Error('No network is needed with these settings.');
    draft = applySessionModeProfileSelectionToDraft(draft, profile, compiled);
    if (input.hosting || input.agentHttp !== undefined || input.exportScope || input.registryChainId)
      sections.add('hosting');
    if (input.encryption || input.encryptedReaders || input.sbtPermissions !== undefined || input.hosting)
      sections.add('access');
    if (
      input.resultsVisibility ||
      input.hideSmallGroups !== undefined ||
      input.minGroupSize ||
      input.encryption ||
      input.hosting
    )
      sections.add('results');
  }
  const hosted =
    isSessionModeProfile(draft.sessionModeProfile) && draft.sessionModeProfile.authority.mode === 'worker_canonical';
  if (input.publicLink !== undefined) {
    if (!hosted || !form.directoryAvailable)
      throw new Error('A public link requires a hosted session and a configured session directory.');
    draft.sessionDirectory = input.publicLink ? 'link' : 'off';
    sections.add('basics');
  }
  if (input.googleSignInEnabled !== undefined) {
    const restoresDefault = draft.googleSignInEnabled === false && input.googleSignInEnabled === true;
    if (!hosted) throw new Error('Only Worker-hosted sessions have a Google sign-in setting.');
    if (!form.googleSignInSupported && !restoresDefault) {
      const preference =
        draft.googleSignInEnabled === false
          ? 'The draft has Google sign-in turned off.'
          : 'The draft already allows Google sign-in by default.';
      const availability =
        form.googleSignInSiteConfigured === false
          ? 'This site has no Google sign-in configured.'
          : 'The Session Worker must support this setting before participants can use Google sign-in.';
      throw new Error(preference + ' ' + availability);
    }
    draft.googleSignInEnabled = input.googleSignInEnabled;
    sections.add('access');
  }
  if (input.manualInputEnabled !== undefined) {
    const restoresDefault = draft.manualInputEnabled === true && input.manualInputEnabled === false;
    if (!hosted || (!form.manualInputSupported && !restoresDefault))
      throw new Error('Manual input is unavailable here.');
    draft.manualInputEnabled = input.manualInputEnabled;
    sections.add('participation');
  }
  if (input.groupMemberCeiling !== undefined) {
    if (!hosted) throw new Error('Group limits require a Session Worker.');
    draft.groupMemberCeiling = String(input.groupMemberCeiling || '');
    const issues = validatePendingWorkerGroupDrafts(
      form.groups ?? [],
      resolveDraftGroupMemberCeiling(draft.groupMemberCeiling),
    );
    if (issues.length) throw new Error(issues[0]);
    sections.add('groups');
  }
  if (input.colorScheme) {
    draft.appearance = { colorSchemeId: input.colorScheme };
    sections.add('basics');
  }
  if (input.headerImage !== undefined) {
    if (input.headerImage && !isSafeHttpsUrl(String(input.headerImage)))
      throw new Error('Use a public HTTPS image address.');
    draft.sessionHeader = input.headerImage;
    sections.add('basics');
  }
  const ai = Object.fromEntries(Object.entries(input).filter(([k]) => Object.hasOwn(VOICE_AI_FIELDS, k)));
  if (Object.keys(ai).length) {
    draft = applyVoiceAi(draft, ai, form.groups);
    sections.add('ai');
  }
  let worker: WorkerChoices | undefined;
  if (
    ['perWalletPerDay', 'perAnonymousIpPerDay', 'allowedOrigins', 'embeddedDeployHelperEnabled'].some((k) =>
      Object.hasOwn(input, k),
    )
  ) {
    if (!form.worker) throw new Error('These hosting controls are unavailable here.');
    worker = { ...form.worker };
    if (input.embeddedDeployHelperEnabled !== undefined)
      draft.embeddedDeployHelperEnabled = input.embeddedDeployHelperEnabled;
    if (input.perWalletPerDay !== undefined) worker.perWalletPerDay = String(input.perWalletPerDay);
    if (input.perAnonymousIpPerDay !== undefined) worker.perAnonymousIpPerDay = String(input.perAnonymousIpPerDay);
    if (Array.isArray(input.allowedOrigins)) {
      const origins = input.allowedOrigins.map((value) => {
        if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(value) || !URL.canParse(value))
          throw new Error('Use just a secure site origin without paths or wildcards.');
        return new URL(value).origin;
      });
      worker.allowedOrigins = [...new Set(origins)].join(', ');
    }
    sections.add('hosting');
  }
  return { draft, sections: [...sections], ...(worker ? { worker } : {}) };
}
