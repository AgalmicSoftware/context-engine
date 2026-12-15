import React, { useEffect, useState } from 'react';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { Input } from 'reactstrap';

import ResultsAnalysisSettingsFields from '../ResultsAnalysisSettingsFields';
import {
  getBackgroundResultsAnalysisUnsupportedReason,
  supportsBackgroundResultsAnalysis,
} from '../resultsAnalysisSettingsSupport';
import { conflictsAt } from '../../../utilities/session/sessionModeRuleMessages';
import type {
  SessionModeAccessConditionDocument,
  SessionModeExportScope,
  SessionModeProfile,
  SessionModeResultsVisibility,
} from '../../../utilities/session/sessionModeProfile';
import {
  SetupCheck,
  SetupConflicts,
  SetupFact,
  SetupField,
  SetupHelp,
  SetupSection,
  SetupToggle,
  setupHelpId,
} from './SetupPrimitives';
import {
  DEFAULT_REGISTRY_CHAIN_ID,
  MEMBER_RESULTS,
  PUBLIC_RESULTS,
  effectiveEnvelopeConditions,
  isSessionModeProfile,
  setEncryptionMode,
  setEnvelopeConditions,
  setHosting,
  setResultsVisibility,
  supportsMemberResults,
  supportsPublicResults,
  usesDefaultEnvelopeRules,
} from './sessionSetupProfile';
import { asRecord, text, type SetupProfileEditor, type SetupSectionProps } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

type PolicyProps = SetupSectionProps & {
  editProfile: SetupProfileEditor;
  registryChainId: number | null;
};

const profileOf = (draft: SetupSectionProps['draft']): SessionModeProfile | null =>
  isSessionModeProfile(draft.sessionModeProfile) ? draft.sessionModeProfile : null;

const VISIBILITY_LABELS: Partial<Record<SessionModeResultsVisibility, string>> = {
  [MEMBER_RESULTS]: tr('Session members see all answers'),
  participant_aggregate: tr('Each person sees their own answers'),
  session_member_aggregate: tr('Own answers; agents need a group'),
  [PUBLIC_RESULTS]: tr('Anyone can see all answers'),
};

const VISIBILITY_HELP = [
  tr(
    'Session members: everyone signed in to the session sees every answer, and the Session Agent may tell them about the results as a whole; signed-out visitors see none. Needs the Session Worker; an older one must be redeployed first.',
  ),
  tr('Each person: people see only their own answers.'),
  tr(
    'Own answers; agents need a group: as Each person, and agents get summaries only for accounts in a group of at least 2 people, or of the size set with Hide small groups in summaries.',
  ),
  tr('Anyone: everyone sees every answer, signed in or not. Needs answers stored unencrypted.'),
  tr('Admins always see every answer.'),
].join(' ');

const visibilityUnavailable = (profile: SessionModeProfile, value: string, memberResultsSupported: boolean): boolean =>
  (value === PUBLIC_RESULTS && !supportsPublicResults(profile)) ||
  (value === MEMBER_RESULTS && !(memberResultsSupported && supportsMemberResults(profile)));

const EXPORT_LABELS: Partial<Record<SessionModeExportScope, string>> = {
  admin_raw: tr('Raw results'),
  all_session: tr('Whole session'),
  encrypted_envelopes_only: tr('Encrypted records'),
};

const ENCRYPTION_LABELS: Record<string, string> = {
  none: tr('None'),
  // i18n-ignore: product name
  worker_envelope: 'Session Worker',
  lit: 'Lit',
};

const CHAINS = [
  // i18n-ignore: network name
  { value: 11155420, label: 'OP Sepolia' },
  // i18n-ignore: network name
  { value: 84532, label: 'Base Sepolia' },
];
const chainLabel = (chainId: number | null | undefined) =>
  CHAINS.find((chain) => chain.value === chainId)?.label || (chainId ? tr('Chain {chainId}', { chainId }) : tr('none'));

export const summarizeResults = (draft: SetupSectionProps['draft']): string => {
  const profile = profileOf(draft);
  // Only a session whose Session Agent updates automatically, a paid call each time, says so here.
  const analysis = text(asRecord(draft.resultsAnalysis).generationMode);
  const visibility = profile ? VISIBILITY_LABELS[profile.results.visibility] || profile.results.visibility : '';
  return [visibility, analysis === 'automatic' || analysis === 'both' ? tr('automatic Session Agent updates') : '']
    .filter(Boolean)
    .join(' · ');
};

const MinGroupSizeInput = ({
  profile,
  editProfile,
}: {
  profile: SessionModeProfile;
  editProfile: SetupProfileEditor;
}) => {
  const committed = Math.max(2, Math.floor(Number(profile.results.exposure?.minGroupSize || 2) || 2));
  const [value, setValue] = useState(String(committed));
  useEffect(() => setValue(String(committed)), [committed]);
  return (
    <SetupField
      id="ce-setup-min-group"
      inline
      label={tr('Smallest group shown')}
      help={tr(
        'Group summaries leave out any group with fewer people than this, so no one can be picked out. At least 2.',
      )}
    >
      <Input
        id="ce-setup-min-group"
        type="number"
        min={2}
        inputMode="numeric"
        value={value}
        aria-describedby={setupHelpId('ce-setup-min-group')}
        onChange={(event) => {
          setValue(event.target.value);
          const next = Number(event.target.value);
          if (!/^\d+$/.test(event.target.value) || next < 2) return;
          editProfile((draft) => {
            draft.results.exposure = {
              aggregateResultsEnabled: draft.results.exposure?.aggregateResultsEnabled !== false,
              anonymizedGroupsEnabled: true,
              minGroupSize: Math.floor(next),
            };
          });
        }}
        onBlur={() => setValue(String(committed))}
      />
    </SetupField>
  );
};

export const SetupResultsSection = ({
  draft,
  onChange,
  open,
  onToggle,
  conflicts,
  editProfile,
  admins = null,
  names = null,
  memberResultsSupported = true,
}: PolicyProps & {
  admins?: React.ReactNode;
  /** Settings only: whether people signed out see usernames. */
  names?: React.ReactNode;
  /** False when the session's Worker predates members-only results. */
  memberResultsSupported?: boolean;
}) => {
  const profile = profileOf(draft);
  const sectionConflicts = conflicts.filter((conflict) => conflict.section === 'results');
  const visibilityConflicts = conflictsAt(sectionConflicts, ['results.visibility']);
  return (
    <SetupSection
      sectionKey="results"
      title={tr('Results visibility')}
      summary={summarizeResults(draft)}
      open={open || sectionConflicts.length > 0}
      onToggle={onToggle}
      conflictCount={sectionConflicts.length}
    >
      {profile ? (
        <>
          <SetupField id="ce-setup-results-visibility" inline label={tr('Who sees results')} help={VISIBILITY_HELP}>
            <Input
              id="ce-setup-results-visibility"
              type="select"
              value={profile.results.visibility}
              aria-describedby={setupHelpId('ce-setup-results-visibility')}
              data-testid={E2E_TESTIDS.SETUP_RESULTS_VISIBILITY}
              onChange={(event) =>
                editProfile((next) => setResultsVisibility(next, event.target.value as SessionModeResultsVisibility))
              }
            >
              {Object.entries(VISIBILITY_LABELS).map(([value, label]) => (
                <option
                  key={value}
                  value={value}
                  disabled={visibilityUnavailable(profile, value, memberResultsSupported)}
                >
                  {label}
                </option>
              ))}
              {VISIBILITY_LABELS[profile.results.visibility] ? null : (
                <option value={profile.results.visibility}>{profile.results.visibility}</option>
              )}
            </Input>
          </SetupField>
          <SetupConflicts conflicts={visibilityConflicts} />
          <SetupCheck
            id="ce-setup-hide-small-groups"
            label={tr('Hide small groups in summaries')}
            help={tr('Leaves a group out of group summaries when it has fewer members than a size you set.')}
            checked={profile.results.exposure?.anonymizedGroupsEnabled === true}
            onChange={(checked) =>
              editProfile((next) => {
                next.results.exposure = {
                  aggregateResultsEnabled: next.results.exposure?.aggregateResultsEnabled !== false,
                  anonymizedGroupsEnabled: checked,
                  minGroupSize: Math.max(2, Number(next.results.exposure?.minGroupSize || 2) || 2),
                };
              })
            }
          />
          {profile.results.exposure?.anonymizedGroupsEnabled ? (
            <MinGroupSizeInput profile={profile} editProfile={editProfile} />
          ) : null}
          <SetupConflicts conflicts={sectionConflicts.filter((conflict) => !visibilityConflicts.includes(conflict))} />
        </>
      ) : null}
      <ResultsAnalysisSettingsFields
        value={draft.resultsAnalysis}
        onChange={(value) => onChange(['resultsAnalysis'], value)}
        backgroundAutoSupported={supportsBackgroundResultsAnalysis(draft)}
        unsupportedReason={getBackgroundResultsAnalysisUnsupportedReason(draft)}
      />
      {names}
      {admins}
    </SetupSection>
  );
};

const SIGN_IN_LABELS: Record<string, string> = { passkey: tr('passkey'), wallet: tr('wallet') };

// "Passkey", or "Wallet or passkey": the default method first.
const signInMethods = (profile: SessionModeProfile): string =>
  [profile.identity.default, ...profile.identity.enabled.filter((method) => method !== profile.identity.default)]
    .map((method) => SIGN_IN_LABELS[method] || method)
    .map((label, index) => (index ? label : `${label.charAt(0).toUpperCase()}${label.slice(1)}`))
    .reduce((others, last) => tr('{others} or {last}', { others, last }));

export const summarizeAccess = (draft: SetupSectionProps['draft']): string => {
  const profile = profileOf(draft);
  if (!profile) return '';
  const encryption =
    profile.encryption.mode === 'none'
      ? tr('not encrypted')
      : tr('encrypted by {method}', { method: ENCRYPTION_LABELS[profile.encryption.mode] });
  return `${tr('{methods} sign-in', { methods: signInMethods(profile) })} · ${encryption}`;
};

const PERMISSION_LABELS: Record<string, string> = { worker_roles: tr('Session roles'), sbt_onchain: tr('SBT holders') };

const SIGN_IN_HELP = tr(
  'Set by Runs on. Centralized sessions sign people in with a passkey, which the Session Worker checks. Decentralized sessions use a wallet, and passkeys work too.',
);
const PERMISSIONS_HELP = tr(
  'Who may do more than answer, such as add questions or manage the session. Set by Runs on: Centralized sessions use roles the Session Worker keeps, such as admin; Decentralized sessions use the session’s SBTs.',
);
const SBT_PERMISSIONS_HELP = tr(
  'Holders of the SBTs in this session’s access rules get permissions too. It needs an SBT holders rule, which Session Worker encryption’s access rules can add.',
);

// A template can bring sign-in, permissions or storage that Runs on doesn't
// allow; this puts back what it needs.
const MatchRunsOn = ({
  editProfile,
  registryChainId,
}: {
  editProfile: SetupProfileEditor;
  registryChainId: number | null;
}) => (
  <div className={styles.buttonRow}>
    <button
      type="button"
      className={styles.button}
      onClick={() => editProfile((next) => setHosting(next, next.authority.mode, registryChainId))}
    >
      {tr('Match Runs on')}
    </button>
  </div>
);

const RULE_LABELS: Record<SessionModeAccessConditionDocument['conditions'][number]['kind'], string> = {
  worker_role: tr('Session role'),
  sbt_onchain: tr('SBT holders'),
  agent_grant_scope: tr('Authorized accounts'),
  worker_group: tr('Group members'),
};

const RULES_HELP = tr(
  'Who can read encrypted answers. Session role: accounts with that role, such as admin. Authorized accounts: accounts granted that permission scope, such as storage, which participants and agents get. SBT holders: accounts holding SBTs from that contract on the registry network.',
);

const EnvelopeRules = ({
  profile,
  registryChainId,
  editProfile,
}: {
  profile: SessionModeProfile;
  registryChainId: number | null;
  editProfile: SetupProfileEditor;
}) => {
  const conditions = effectiveEnvelopeConditions(profile);
  const commit = (next: SessionModeAccessConditionDocument) =>
    editProfile((draft) => setEnvelopeConditions(draft, next));
  const updateRule = (
    index: number,
    patch: (
      rule: SessionModeAccessConditionDocument['conditions'][number],
    ) => SessionModeAccessConditionDocument['conditions'][number],
  ) => {
    const next = effectiveEnvelopeConditions(profile);
    if (!next.conditions[index]) return;
    next.conditions[index] = patch(next.conditions[index]);
    commit(next);
  };
  const add = (kind: SessionModeAccessConditionDocument['conditions'][number]['kind']) => {
    const next = effectiveEnvelopeConditions(profile);
    if (kind === 'worker_role') next.conditions.push({ kind, role: 'admin' });
    if (kind === 'agent_grant_scope') next.conditions.push({ kind, scope: 'storage' });
    if (kind === 'sbt_onchain') {
      const chainId = Number(profile.evm.registryChainId || registryChainId || DEFAULT_REGISTRY_CHAIN_ID);
      next.conditions.push({ kind, chainId, contract: '', anyOrAll: 'any' });
      editProfile((draft) => {
        draft.evm.registryChainId = draft.evm.registryChainId || chainId;
        setEnvelopeConditions(draft, next);
      });
      return;
    }
    commit(next);
  };
  return (
    <>
      <SetupField
        id="ce-setup-rule-match"
        inline
        label={tr('Give access when')}
        help={tr('Any rule matches: meeting one rule below is enough. All rules match: a reader must meet every rule.')}
      >
        <Input
          id="ce-setup-rule-match"
          type="select"
          value={conditions.match}
          aria-describedby={setupHelpId('ce-setup-rule-match')}
          onChange={(event) => commit({ ...conditions, match: event.target.value === 'all' ? 'all' : 'any' })}
        >
          <option value="any">{tr('Any rule matches')}</option>
          <option value="all">{tr('All rules match')}</option>
        </Input>
      </SetupField>
      <div
        role="group"
        aria-labelledby="ce-setup-rules-label"
        aria-describedby={setupHelpId('ce-setup-rules')}
        className={styles.field}
      >
        <div className={styles.fieldLabelRow}>
          <span id="ce-setup-rules-label" className={styles.fieldLabel}>
            {tr('Access rules')}
          </span>
          <SetupHelp id="ce-setup-rules" label={tr('Access rules')} help={RULES_HELP} />
        </div>
        {conditions.conditions.map((rule, index) => (
          <div key={`${rule.kind}-${index}`} className={styles.listRow}>
            <div className={styles.listRowBody}>
              <span className={styles.questionType}>{RULE_LABELS[rule.kind]}</span>
              {rule.kind === 'worker_role' ? (
                <Input
                  aria-label={tr('Session role')}
                  value={rule.role}
                  onChange={(event) => updateRule(index, () => ({ kind: 'worker_role', role: event.target.value }))}
                />
              ) : null}
              {rule.kind === 'agent_grant_scope' ? (
                <Input
                  aria-label={tr('Permission scope')}
                  value={rule.scope}
                  onChange={(event) =>
                    updateRule(index, () => ({ kind: 'agent_grant_scope', scope: event.target.value }))
                  }
                />
              ) : null}
              {rule.kind === 'sbt_onchain' ? (
                <>
                  <Input
                    aria-label={tr('SBT contract address')}
                    placeholder="0x…"
                    value={rule.contract}
                    onChange={(event) =>
                      updateRule(index, (current) => ({ ...current, contract: event.target.value }) as typeof current)
                    }
                  />
                  <Input
                    type="select"
                    aria-label={tr('SBT requirement')}
                    value={rule.anyOrAll}
                    onChange={(event) =>
                      updateRule(
                        index,
                        (current) =>
                          ({ ...current, anyOrAll: event.target.value === 'all' ? 'all' : 'any' }) as typeof current,
                      )
                    }
                  >
                    <option value="any">{tr('Any SBT from this contract')}</option>
                    <option value="all">{tr('All SBTs from this contract')}</option>
                  </Input>
                </>
              ) : null}
            </div>
            <button
              type="button"
              className={styles.button}
              aria-label={tr('Remove {rule} rule', { rule: RULE_LABELS[rule.kind] })}
              onClick={() =>
                commit({ ...conditions, conditions: conditions.conditions.filter((_rule, at) => at !== index) })
              }
            >
              {tr('Remove')}
            </button>
          </div>
        ))}
        <div className={styles.buttonRow}>
          <button type="button" className={styles.button} onClick={() => add('worker_role')}>
            {tr('Add session role')}
          </button>
          <button type="button" className={styles.button} onClick={() => add('agent_grant_scope')}>
            {tr('Add authorized accounts')}
          </button>
          <button type="button" className={styles.button} onClick={() => add('sbt_onchain')}>
            {tr('Add SBT holders')}
          </button>
        </div>
      </div>
    </>
  );
};

type AccessProps = PolicyProps & {
  /** On-chain sessions: the SBT gates panel. */
  gates?: React.ReactNode;
  /** True where this site offers Google sign-in and the session's Worker keeps the choice to leave it out. */
  googleSignInSupported?: boolean;
  googleSignInSiteConfigured?: boolean;
};

export const SetupAccessSection = ({
  draft,
  onChange,
  mode,
  open,
  onToggle,
  conflicts,
  editProfile,
  registryChainId,
  gates = null,
  googleSignInSupported = false,
  googleSignInSiteConfigured = true,
}: AccessProps) => {
  const profile = profileOf(draft);
  const sectionConflicts = conflicts.filter((conflict) => conflict.section === 'access');
  if (!profile) return null;
  const workerHosted = profile.authority.mode === 'worker_canonical';
  const googleReasonId =
    mode === 'create' && workerHosted && !googleSignInSupported ? 'ce-setup-google-unavailable' : undefined;
  const hasRegistryChain = !!(profile.evm.registryChainId || registryChainId);
  // On a Worker-hosted session SBT holders are the one choice here, below.
  const permissions = profile.authorization.mechanisms
    .filter((mechanism) => !(workerHosted && mechanism === 'sbt_onchain'))
    .map((mechanism) => PERMISSION_LABELS[mechanism] || mechanism);
  const identityConflicts = conflictsAt(sectionConflicts, ['identity', 'authorization']);
  return (
    <SetupSection
      sectionKey="access"
      title={tr('Access and identity')}
      summary={summarizeAccess(draft)}
      open={open || sectionConflicts.length > 0}
      onToggle={onToggle}
      conflictCount={sectionConflicts.length}
    >
      <SetupFact id="ce-setup-sign-in" label={tr('Sign-in')} help={SIGN_IN_HELP} testId="ce-setup-sign-in">
        {signInMethods(profile)}
      </SetupFact>
      {/* Keep an existing opt-out visible so it can be reversed even if support changes. */}
      {workerHosted && (mode === 'create' || googleSignInSupported || draft.googleSignInEnabled === false) ? (
        <SetupCheck
          id="ce-setup-google-sign-in"
          descriptionId={googleReasonId}
          label={tr('Offer Google sign-in')}
          help={tr(
            'Shows “Continue with Google” in this session’s log-in window. Unticked, the button is left out there; accounts already made with Google keep working. Changing it signs nobody out.',
          )}
          disabled={!googleSignInSupported && draft.googleSignInEnabled !== false}
          checked={draft.googleSignInEnabled !== false}
          testId="ce-setup-google-sign-in"
          onChange={(checked) => onChange(['googleSignInEnabled'], checked)}
        />
      ) : null}
      {googleReasonId ? (
        <p id={googleReasonId} className={styles.hint}>
          {googleSignInSiteConfigured
            ? tr('The Session Worker must support this setting before participants can use Google sign-in.')
            : tr('This site has no Google sign-in configured.')}
        </p>
      ) : null}
      <SetupFact
        id="ce-setup-permissions"
        label={tr('Permissions')}
        help={PERMISSIONS_HELP}
        testId="ce-setup-permissions"
      >
        {permissions.length
          ? permissions.reduce((names, last) => tr('{names} and {last}', { names, last }))
          : tr('None')}
      </SetupFact>
      {workerHosted ? (
        <SetupCheck
          id="ce-setup-permission-sbt"
          label={tr('SBTs grant permissions')}
          help={SBT_PERMISSIONS_HELP}
          checked={profile.authorization.mechanisms.includes('sbt_onchain')}
          onChange={(checked) =>
            editProfile((next) => {
              const others = next.authorization.mechanisms.filter((mechanism) => mechanism !== 'sbt_onchain');
              next.authorization = { mechanisms: checked ? [...others, 'sbt_onchain'] : others };
            })
          }
        />
      ) : null}
      <SetupConflicts conflicts={identityConflicts} />
      {mode === 'create' &&
      identityConflicts.some((conflict) => conflict.code !== 'sbt_authorization_requires_condition') ? (
        <MatchRunsOn editProfile={editProfile} registryChainId={registryChainId} />
      ) : null}
      {/* Groups first: the settings below decide what they and others may read. */}
      {gates}
      <SetupField
        id="ce-setup-encryption"
        inline
        label={tr('Encryption')}
        help={tr(
          'Session Worker: the Worker encrypts answers before Cloudflare stores them and checks access before decrypting. Lit: on-chain rules release the key.',
        )}
      >
        <Input
          id="ce-setup-encryption"
          type="select"
          value={profile.encryption.mode}
          aria-describedby={setupHelpId('ce-setup-encryption')}
          data-testid={E2E_TESTIDS.SETUP_ENCRYPTION}
          onChange={(event) => editProfile((next) => setEncryptionMode(next, event.target.value, registryChainId))}
        >
          <option
            value="worker_envelope"
            disabled={profile.storage.backend !== 'cloudflare' && profile.encryption.mode !== 'worker_envelope'}
          >
            {ENCRYPTION_LABELS.worker_envelope}
          </option>
          <option value="lit" disabled={!hasRegistryChain && profile.encryption.mode !== 'lit'}>
            {ENCRYPTION_LABELS.lit}
          </option>
          <option value="none">{ENCRYPTION_LABELS.none}</option>
        </Input>
      </SetupField>
      {profile.encryption.mode === 'worker_envelope' ? (
        <>
          <SetupCheck
            id="ce-setup-default-rules"
            label={tr('Default access rules')}
            help={tr(
              'Admins and accounts with storage permission, including participants and agents, can read encrypted data.',
            )}
            checked={usesDefaultEnvelopeRules(profile)}
            onChange={(checked) =>
              editProfile((next) =>
                setEnvelopeConditions(
                  next,
                  checked
                    ? undefined
                    : {
                        match: 'any',
                        conditions: [
                          { kind: 'worker_role', role: 'admin' },
                          { kind: 'agent_grant_scope', scope: 'storage' },
                        ],
                      },
                ),
              )
            }
          />
          {usesDefaultEnvelopeRules(profile) ? null : (
            <EnvelopeRules profile={profile} registryChainId={registryChainId} editProfile={editProfile} />
          )}
        </>
      ) : null}
      <SetupConflicts conflicts={conflictsAt(sectionConflicts, ['encryption'])} />
    </SetupSection>
  );
};

const RUNS_ON_HELP = tr(
  'Centralized: a Session Worker in your own Cloudflare account runs the session and keeps its data in Cloudflare storage.\n\nDecentralized: the session is registered on a public EVM chain by wallet transaction. Data is stored permanently on Arweave, as plain text or encrypted with Lit. On-chain resources needed.',
);

/** /new: where the session runs, the choice the rest of the page follows. */
export const SetupRunsOn = ({
  draft,
  editProfile,
  registryChainId,
}: Pick<PolicyProps, 'draft' | 'editProfile' | 'registryChainId'>) => {
  const profile = profileOf(draft);
  if (!profile) return null;
  return (
    <SetupToggle
      id="ce-setup-authority"
      label={tr('Runs on')}
      help={RUNS_ON_HELP}
      value={profile.authority.mode}
      options={[
        { value: 'worker_canonical', label: tr('Centralized') },
        { value: 'evm_registry_canonical', label: tr('Decentralized') },
      ]}
      testId={E2E_TESTIDS.SETUP_AUTHORITY}
      inline
      onChange={(mode) => editProfile((next) => setHosting(next, mode, registryChainId))}
    />
  );
};

const STORAGE_LABELS: Record<string, string> = { cloudflare: 'Cloudflare', arweave: 'Arweave' };
const STORAGE_HELP = tr(
  'Set by Runs on. Centralized sessions keep their data in Cloudflare storage in your account. Decentralized sessions store it permanently on Arweave, where anyone can read it unless it is encrypted with Lit.',
);

export const summarizeHosting = (draft: SetupSectionProps['draft'], status = ''): string => {
  const profile = profileOf(draft);
  if (!profile) return status;
  const where =
    profile.authority.mode === 'worker_canonical'
      ? tr('Session Worker on {storage}', {
          storage: profile.storage.backend === 'cloudflare' ? 'Cloudflare' : profile.storage.backend,
        })
      : tr('On-chain registry ({chain}) with {storage}', {
          chain: chainLabel(profile.evm.registryChainId),
          storage: profile.storage.backend === 'arweave' ? 'Arweave' : profile.storage.backend,
        });
  return [where, status].filter(Boolean).join(' · ');
};

type HostingProps = PolicyProps & {
  /** The deploy status in a few words, shown in the summary. */
  status?: string;
  quick?: React.ReactNode;
  /** Read-only facts that can't change after publishing (edit page). */
  locked?: React.ReactNode;
  /** /new's Worker deployment, dashboard handoff and other hosting controls. */
  deployment?: React.ReactNode;
  onRegistryChainChange?: (chainId: number) => void;
};

export const SetupHostingSection = ({
  draft,
  mode,
  open,
  onToggle,
  conflicts,
  editProfile,
  registryChainId,
  status = '',
  quick = null,
  locked = null,
  deployment = null,
  onRegistryChainChange,
}: HostingProps) => {
  const profile = profileOf(draft);
  const sectionConflicts = conflicts.filter((conflict) => conflict.section === 'hosting');
  if (!profile) return null;
  const chainRelevant =
    profile.authority.mode === 'evm_registry_canonical' ||
    profile.encryption.mode === 'lit' ||
    [profile.encryption.accessConditions, profile.storage.payloadAccessControl?.accessConditions].some((document) =>
      document?.conditions?.some((rule) => rule.kind === 'sbt_onchain'),
    );
  const storageConflicts = conflictsAt(sectionConflicts, ['authority', 'storage']);
  const placedPaths = ['authority', 'storage', 'evm', 'surfaces', 'export'];
  const unplaced = sectionConflicts.filter((conflict) => !conflictsAt([conflict], placedPaths).length);
  return (
    <SetupSection
      sectionKey="hosting"
      title={tr('Hosting and storage')}
      summary={summarizeHosting(draft, status)}
      open={open || sectionConflicts.length > 0}
      onToggle={onToggle}
      conflictCount={sectionConflicts.length}
      quick={quick}
    >
      {locked}
      {mode === 'create' ? (
        <SetupFact id="ce-setup-storage" label={tr('Storage')} help={STORAGE_HELP} testId={E2E_TESTIDS.SETUP_STORAGE}>
          {STORAGE_LABELS[profile.storage.backend] || profile.storage.backend}
        </SetupFact>
      ) : null}
      <SetupConflicts conflicts={storageConflicts} />
      {mode === 'create' && storageConflicts.length ? (
        <MatchRunsOn editProfile={editProfile} registryChainId={registryChainId} />
      ) : null}
      {chainRelevant && mode === 'create' ? (
        <SetupField
          id="ce-setup-chain"
          inline
          label={tr('Registry network')}
          help={tr(
            'The test network whose contracts this session uses: its registry entry when Decentralized, and its SBTs and Lit rules. Transactions on it are paid in its test gas.',
          )}
        >
          <Input
            id="ce-setup-chain"
            type="select"
            value={String(profile.evm.registryChainId || registryChainId || DEFAULT_REGISTRY_CHAIN_ID)}
            aria-describedby={setupHelpId('ce-setup-chain')}
            onChange={(event) => {
              const chainId = Number(event.target.value);
              onRegistryChainChange?.(chainId);
              editProfile((next) => {
                next.evm.registryChainId = chainId;
              });
            }}
          >
            {CHAINS.map((chain) => (
              <option key={chain.value} value={chain.value}>
                {chain.label}
              </option>
            ))}
          </Input>
        </SetupField>
      ) : null}
      <SetupConflicts conflicts={conflictsAt(sectionConflicts, ['evm'])} />
      {profile.authority.mode === 'worker_canonical' ? (
        <SetupCheck
          id="ce-setup-agent-http"
          label={tr('Agents (HTTP API)')}
          help={tr('Authorized agents can use this session through its Worker’s HTTP API with a scoped credential.')}
          checked={profile.surfaces.agentHttp}
          disabled={mode === 'edit'}
          onChange={(checked) =>
            editProfile((next) => {
              next.surfaces.agentHttp = checked;
            })
          }
        />
      ) : null}
      <SetupConflicts conflicts={conflictsAt(sectionConflicts, ['surfaces'])} />
      <SetupField
        id="ce-setup-export"
        inline
        label={tr('Export')}
        help={tr('Saved as a preference; downloads follow the session’s access rules.')}
      >
        <Input
          id="ce-setup-export"
          type="select"
          value={profile.export.scope}
          aria-describedby={setupHelpId('ce-setup-export')}
          onChange={(event) =>
            editProfile((next) => {
              next.export = { scope: event.target.value as SessionModeExportScope };
            })
          }
        >
          {Object.entries(EXPORT_LABELS).map(([value, label]) => (
            <option
              key={value}
              value={value}
              disabled={value === 'encrypted_envelopes_only' && profile.encryption.mode === 'none'}
            >
              {label}
            </option>
          ))}
          {EXPORT_LABELS[profile.export.scope] ? null : (
            <option value={profile.export.scope}>{profile.export.scope}</option>
          )}
        </Input>
      </SetupField>
      <SetupConflicts conflicts={conflictsAt(sectionConflicts, ['export'])} />
      <SetupConflicts conflicts={unplaced} />
      {deployment}
    </SetupSection>
  );
};
