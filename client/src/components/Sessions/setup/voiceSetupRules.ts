// i18n-ignore-file: voice protocol. Use names and positions, never raw addresses or group IDs.
import { validateSessionAgent } from '@ce-shared/sessionAgent.mjs';
import {
  validateSessionModeProfile,
  type SessionModeAccessConditionDocument,
} from '../../../utilities/session/sessionModeProfile';
import { applySessionModeProfileSelectionToDraft } from '../sessionWizardModeProfileDraftController';
import { asList, asRecord } from './setupSectionTypes';
import { namedGroup } from './voiceSetupAi';
import {
  editSessionSetupProfile,
  effectiveEnvelopeConditions,
  isSessionModeProfile,
  setEnvelopeConditions,
} from './sessionSetupProfile';
import type { VoiceForm, VoiceEdit } from './voiceSetupOptions';

type Fields = Record<string, unknown>;
type Rule = SessionModeAccessConditionDocument['conditions'][number];
const ruleName = (v: unknown): v is string => typeof v === 'string' && /^[a-z][\w-]{0,47}$/i.test(v);
const exact = (obj: Fields, keys: string[]) => Object.keys(obj).every((k) => keys.includes(k));
function invalid(): never {
  throw new Error(
    'Give complete rules in order, using named groups or the existing numbered SBT rules. No access changed.',
  );
}
function idsFor(names: unknown, { groups = [] }: VoiceForm) {
  if (!Array.isArray(names) || !names.length) return invalid();
  const ids = names.map((name) => namedGroup(name, groups)?.groupId ?? invalid());
  if (new Set(ids).size !== ids.length) return invalid();
  return ids;
}
function namesFor(ids: unknown[], { groups = [] }: VoiceForm) {
  return ids.map((id) => {
    const label = groups.find((g) => g.groupId === id)?.label;
    return namedGroup(label, groups)?.label ?? null;
  });
}
const agentRules = (form: VoiceForm) => asList(asRecord(form.draft.sessionAgent).audiences).map((a) => asRecord(a));
const encryptionRules = (form: VoiceForm) => {
  const p = form.draft.sessionModeProfile;
  if (isSessionModeProfile(p) && p.encryption.mode === 'worker_envelope') return effectiveEnvelopeConditions(p);
};
const files = (form: VoiceForm) => asList(form.draft.contextFiles).map(asRecord);

export function readVoiceAccess(form: VoiceForm) {
  let sbt = 0;
  function describe(value: unknown) {
    const rule = asRecord(value);
    if (rule.kind === 'worker_role' && ruleName(rule.role)) return { role: rule.role };
    if (rule.kind === 'agent_grant_scope' && ruleName(rule.scope)) return { scope: rule.scope };
    if (rule.kind === 'worker_group') return { groups: namesFor(asList(rule.groupIds), form) };
    if (rule.kind === 'sbt_onchain') return { existingSbt: ++sbt, sbtMatch: rule.anyOrAll === 'all' ? 'all' : 'any' };
    return null;
  }
  const encrypted = encryptionRules(form);
  const encryptedRules = encrypted && { match: encrypted.match, conditions: encrypted.conditions.map(describe) };
  sbt = 0;
  const agentAudiences = form.draft.sessionAgent
    ? agentRules(form).map((a) => {
        const who = asRecord(a.who);
        return {
          answers: a.answers === 'general' ? 'general' : 'detailed',
          match: who.match === 'all' ? 'all' : 'any',
          conditions: asList(who.conditions).map(describe),
        };
      })
    : undefined;
  return {
    encryptedRules,
    agentAudiences,
    files: files(form).map((entry, index) => {
      const ids = asList(entry.groupIds);
      return {
        number: index + 1,
        visibleTo: ids.length ? 'groups' : entry.adminsOnly ? 'admins' : 'everyone',
        ...(ids.length ? { groups: namesFor(ids, form) } : {}),
        analyze: form.attachments?.[index]?.analyze,
      };
    }),
  };
}

function parseRules(input: Fields, form: VoiceForm, sbts: Rule[], agent: boolean): SessionModeAccessConditionDocument {
  const { match, conditions } = input;
  if (
    (match !== 'any' && match !== 'all') ||
    !Array.isArray(conditions) ||
    !conditions.length ||
    !exact(input, agent ? ['match', 'conditions', 'answers'] : ['match', 'conditions'])
  )
    return invalid();
  return {
    match,
    conditions: conditions.map((value): Rule => {
      const rule = asRecord(value);
      if (exact(rule, ['role']) && ruleName(rule.role)) return { kind: 'worker_role', role: rule.role };
      if (exact(rule, ['scope']) && ruleName(rule.scope)) return { kind: 'agent_grant_scope', scope: rule.scope };
      if (agent && exact(rule, ['groups'])) return { kind: 'worker_group', groupIds: idsFor(rule.groups, form) };
      if (exact(rule, ['existingSbt', 'sbtMatch']) && Number.isSafeInteger(rule.existingSbt)) {
        const previous = sbts[Number(rule.existingSbt) - 1];
        if (previous?.kind !== 'sbt_onchain') return invalid();
        const mode = rule.sbtMatch === undefined ? previous.anyOrAll : rule.sbtMatch;
        if (mode !== 'any' && mode !== 'all') return invalid();
        return { ...previous, anyOrAll: mode };
      }
      return invalid();
    }),
  };
}

export function editVoiceAccess(form: VoiceForm, name: string, input: Fields): VoiceEdit {
  const draft = form.draft;
  if (name === 'set_context_file') {
    const index = Number(input.number) - 1;
    const entries = files(form);
    const entry = entries[index];
    const { visibleTo, analyze } = input;
    if (
      !Number.isSafeInteger(input.number) ||
      !entry ||
      !exact(input, ['number', 'visibleTo', 'groups', 'analyze']) ||
      (analyze === undefined && visibleTo === undefined) ||
      (visibleTo === 'groups') !== Object.hasOwn(input, 'groups')
    )
      return invalid();
    if (visibleTo !== undefined) {
      if (!['everyone', 'groups', 'admins'].includes(String(visibleTo)) || typeof visibleTo !== 'string')
        return invalid();
      const { groupIds: _old, ...kept } = entry;
      entries[index] = {
        ...kept,
        adminsOnly: visibleTo !== 'everyone',
        ...(visibleTo === 'groups' ? { groupIds: idsFor(input.groups, form) } : {}),
      };
    }
    if (analyze !== undefined && (typeof analyze !== 'boolean' || form.attachments?.[index]?.analyze === undefined))
      throw new Error('The file must be attached and support AI analysis on the page.');
    return {
      draft: { ...draft, contextFiles: entries },
      sections: ['context'],
      ...(typeof analyze === 'boolean' ? { analysis: { index, enabled: analyze } } : {}),
    };
  }
  if (name === 'set_encrypted_readers') {
    const current = encryptionRules(form);
    if (!current) throw new Error('Choose Worker encryption first.');
    const rules = parseRules(
      input,
      form,
      current.conditions.filter((rule) => rule.kind === 'sbt_onchain'),
      false,
    );
    const { profile, compiled } = editSessionSetupProfile(draft.sessionModeProfile, (p) =>
      setEnvelopeConditions(p, rules),
    );
    if (!validateSessionModeProfile(profile).valid) return invalid();
    return { draft: applySessionModeProfileSelectionToDraft(draft, profile, compiled), sections: ['access'] };
  }
  if (name !== 'set_agent_audiences' || !exact(input, ['audiences']) || !Array.isArray(input.audiences))
    return invalid();
  if (isSessionModeProfile(draft.sessionModeProfile) && draft.sessionModeProfile.authority.mode !== 'worker_canonical')
    throw new Error('Session Agent audiences need Worker hosting.');
  if (!draft.sessionAgent) throw new Error('Enable the Session Agent first.');
  const sbts = agentRules(form)
    .flatMap((a) => asList(asRecord(a.who).conditions))
    .filter((r) => asRecord(r).kind === 'sbt_onchain') as Rule[];
  const audiences = input.audiences.map((value) => {
    const entry = asRecord(value);
    return { who: parseRules(entry, form, sbts, true), answers: entry.answers };
  });
  const checked = validateSessionAgent({ ...asRecord(draft.sessionAgent), audiences });
  if (!checked.ok || !checked.value) return invalid();
  return { draft: { ...draft, sessionAgent: checked.value }, sections: ['ai'] };
}

export function removeVoiceGroup(form: VoiceForm, input: Fields) {
  const index = Number(input.number) - 1;
  const group = form.groups?.[index];
  if (!form.groups || !group || !Number.isSafeInteger(input.number) || !exact(input, ['number']))
    throw new Error('Choose a draft group by number.');
  const uses = (rule: unknown) =>
    asList(asRecord(rule).groupIds).some(
      (id) => typeof id === 'string' && id.toLowerCase() === group.groupId.toLowerCase(),
    );
  if (
    files(form).some(uses) ||
    agentRules(form).some((a) => asList(asRecord(a.who).conditions).some(uses)) ||
    encryptionRules(form)?.conditions.some(uses)
  )
    throw new Error('This group controls access. Change the access rules before removing it.');
  return form.groups.filter((_, i) => i !== index);
}
