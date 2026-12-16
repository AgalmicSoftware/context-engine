import { INTERVIEW_RESEARCH_FEATURE } from '@ce-shared/realtimeInterviewConfig.mjs';
import { ANALYSIS_CARD_FEATURE } from '@ce-shared/analysisCardSaved.mjs';
import { MANUAL_INPUT_FEATURE } from '@ce-shared/manualInput.mjs';
import {
  PUBLIC_WORKER_AI_FIELDS,
  PUBLIC_WORKER_CONFIG_FIELDS,
  SET_CONFIG_MERGES_AI_FIELD,
  WORKER_SUPPORT_FIELDS,
} from '@ce-shared/workerSessionPublicConfig.mjs';
import {
  normalizeWorkerCanonicalSessionIdHex,
  parseSessionWorkerDiscoveryOrigin,
  type DiscoveryEnvironment,
} from '../../utilities/session/sessionWorkerDiscovery';
import { classifySessionModeProfileSupport, type SessionModeProfile } from '../../utilities/session/sessionModeProfile';
import { CHIPOTLE_LIT_CONFIG_FIELDS } from './sessionWizardWorkerSecretSupport';
import { fingerprintSessionWizardJson } from './sessionWizardCanonicalJson';
import { ANSWER_STORE_COORDINATOR, readSetupAddressChoices } from './setup/setupAddressChoices';
import { sanitizeSessionSlug as normalizeSlug } from '../../utilities/session/sessionSlug';
import { tr } from '../../utilities/i18n/translate';
import { QUESTION_IDS_FEATURE, QUESTION_IDS_FIELD, QUESTION_IDS_RANDOM } from '@ce-shared/questions/questionId.mjs';

type UnknownRecord = Record<string, unknown>;

export type SessionWizardWorkerConfigSignInput = {
  action: 'set-config';
  body: SessionWizardWorkerConfigWriteBody;
  targetSlug: string;
  workerUrl: string;
};

export type SessionWizardWorkerConfigWriteBody = {
  sessionSlug: string;
  adminAddress: string;
  config: UnknownRecord;
};

export type SessionWizardWorkerConfigSignPort = (input: SessionWizardWorkerConfigSignInput) => Promise<UnknownRecord>;

export type SessionWizardWorkerConfigFetchPort = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export type SessionWizardNewWorkerConfig = { seedRevision?: string };

export type PersistAndVerifySessionWizardWorkerConfigInput = {
  workerUrl: unknown;
  slug: unknown;
  sessionId: unknown;
  adminAddress: unknown;
  config: unknown;
  signAdminAction: SessionWizardWorkerConfigSignPort;
  fetchImpl?: SessionWizardWorkerConfigFetchPort;
  configRevision?: unknown;
  newWorkerConfig?: SessionWizardNewWorkerConfig;
  finalizePublication?: boolean;
  sleep?: ((delayMs: number) => Promise<void>) | null;
  retryDelaysMs?: readonly number[];
  environment?: DiscoveryEnvironment;
};

export type VerifiedSessionWizardWorkerConfig = {
  workerOrigin: string;
  configRevision: string;
  publicConfig: UnknownRecord;
};

// Cloudflare KV may serve a stale or missing value for roughly a minute after a
// successful write. Keep the default horizon production-realistic while tests
// inject bounded zero/small delays through the existing port.
export const SESSION_WIZARD_WORKER_CONFIG_VISIBILITY_RETRY_DELAYS_MS = Object.freeze([
  250, 500, 1_000, 2_000, 4_000, 8_000, 12_000, 16_000, 17_000,
]);
const RETRYABLE_CONFIG_READ_STATUSES = new Set([404, 408, 425, 429]);
const isRetryableConfigReadStatus = (status: number): boolean =>
  RETRYABLE_CONFIG_READ_STATUSES.has(status) || (status >= 500 && status <= 599);
const WORKER_CANONICAL_PUBLICATION_REVISION_KEY = 'workerCanonicalPublicationRevision';
// The Worker sets these public fields itself: the authorization epoch and the
// publication marker on writes, and response field encryption and every
// "this Worker supports X" field on every read. They are not config the
// wizard writes, so the readback check skips them.
const WORKER_MANAGED_PUBLIC_CONFIG_FIELDS = Object.freeze([
  'authzEpoch',
  WORKER_CANONICAL_PUBLICATION_REVISION_KEY,
  'responseFieldEncryption',
  // The Worker keeps the kind of question ID only when asked as the session is made (withQuestionIdsAsked).
  QUESTION_IDS_FIELD,
  ...WORKER_SUPPORT_FIELDS,
]);
// Only a finalizing write claims a revision. Before that, a stored revision
// (such as one the deploy helper staged) is not part of the checked config.
// set-config preserves stored group agents and the answer store selected
// during setup. Explicit settings are checked.
const KEPT_WHEN_LEFT_OUT = Object.freeze(['groupAgents', 'answerStore', 'sessionDirectory']);
const resolveIgnoredPublicConfigFields = (finalizePublication: boolean, config: UnknownRecord): readonly string[] => [
  ...WORKER_MANAGED_PUBLIC_CONFIG_FIELDS,
  ...KEPT_WHEN_LEFT_OUT.filter((field) => !Object.prototype.hasOwnProperty.call(config, field)),
  ...(finalizePublication ? [] : ['configRevision']),
];
const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/;
const REVISION_PATTERN = /^[a-z0-9._:-]{1,128}$/i;
const LIT_CREDENTIAL_DESCRIPTOR_FIELDS = new Set<string>(CHIPOTLE_LIT_CONFIG_FIELDS);

const toTrimmedString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();

const normalizeSessionId = normalizeWorkerCanonicalSessionIdHex;

const normalizeAdminAddress = (value: unknown): string => {
  const normalized = toTrimmedString(value).toLowerCase();
  return ADDRESS_PATTERN.test(normalized) ? normalized : '';
};

const normalizeSecretFieldKey = (value: unknown): string =>
  toTrimmedString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const isSecretBearingConfigField = (key: unknown): boolean => {
  const normalized = normalizeSecretFieldKey(key);
  if (!normalized) return false;
  if (normalized === 'secret' || normalized === 'secrets') return true;
  if (normalized.endsWith('token')) return true;
  if (normalized.endsWith('apikey')) return true;
  if (normalized.endsWith('privatekey') || normalized.endsWith('secretkey')) return true;
  if (normalized.endsWith('jwk')) return true;
  if (normalized === 'aikey') return true;
  if (/^(openai|anthropic|openrouter|gemini|googleai|mistral|groq)(api)?key$/.test(normalized)) return true;
  if (normalized === 'litcredentials') return true;
  if (normalized.startsWith('rpc') || normalized.startsWith('customrpc')) return true;
  if (normalized.startsWith('faucet')) return true;
  return false;
};

const hasUrlCredentials = (value: unknown): boolean => {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return false;
  try {
    const parsed = new URL(value);
    return !!parsed.username || !!parsed.password;
  } catch {
    return false;
  }
};

const cloneLitCredentialsDescriptor = (value: unknown, path: string): UnknownRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(tr('Secret-bearing worker config field "{path}" is not allowed.', { path }));
  }
  return Object.entries(value as UnknownRecord).reduce((acc: UnknownRecord, [key, entry]) => {
    const nextPath = `${path}.${key}`;
    if (!LIT_CREDENTIAL_DESCRIPTOR_FIELDS.has(key) || typeof entry !== 'string' || hasUrlCredentials(entry)) {
      throw new Error(tr('Secret-bearing worker config field "{path}" is not allowed.', { path: nextPath }));
    }
    const normalized = entry.trim();
    if (normalized) acc[key] = normalized;
    return acc;
  }, {});
};

const clonePublicConfigValue = (value: unknown, path: string, seen: WeakSet<object>): unknown => {
  if (value == null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(tr('Worker config field "{path}" must be JSON-safe.', { path }));
    return value;
  }
  if (typeof value !== 'object') {
    throw new Error(tr('Worker config field "{path}" must be JSON-safe.', { path }));
  }
  if (seen.has(value)) throw new Error(tr('Worker config field "{path}" must not be circular.', { path }));
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry, index) => clonePublicConfigValue(entry, `${path}[${index}]`, seen));
    }

    const source = value as UnknownRecord;
    const next: UnknownRecord = {};
    for (const [key, entry] of Object.entries(source)) {
      const nextPath = path ? `${path}.${key}` : key;
      if (path === 'config' && key === 'litCredentials') {
        next[key] = cloneLitCredentialsDescriptor(entry, nextPath);
        continue;
      }
      if (
        isSecretBearingConfigField(key) &&
        !(normalizeSecretFieldKey(key).startsWith('exposes') && typeof entry === 'boolean')
      ) {
        throw new Error(tr('Secret-bearing worker config field "{path}" is not allowed.', { path: nextPath }));
      }
      next[key] = clonePublicConfigValue(entry, nextPath, seen);
    }
    return next;
  } finally {
    seen.delete(value);
  }
};

const clonePublicConfig = (value: unknown): UnknownRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(tr('Prepared worker config must be an object.'));
  }
  return clonePublicConfigValue(value, 'config', new WeakSet()) as UnknownRecord;
};

const pickFields = (source: UnknownRecord, fields: readonly string[]): UnknownRecord =>
  fields.reduce<UnknownRecord>((picked, field) => {
    if (Object.prototype.hasOwnProperty.call(source, field)) picked[field] = source[field];
    return picked;
  }, {});

const buildExpectedPublicConfig = (config: UnknownRecord, ignoredFields: readonly string[]): UnknownRecord =>
  PUBLIC_WORKER_CONFIG_FIELDS.reduce<UnknownRecord>((expected, key) => {
    if (ignoredFields.includes(key) || !Object.prototype.hasOwnProperty.call(config, key)) return expected;
    // A Session Agent of null is off, as no setting is (see the readback below).
    if (key === 'sessionAgent' && config.sessionAgent === null) return expected;
    if (key === 'ai') {
      const ai =
        config.ai && typeof config.ai === 'object' && !Array.isArray(config.ai) ? (config.ai as UnknownRecord) : {};
      expected.ai = pickFields(ai, PUBLIC_WORKER_AI_FIELDS);
      return expected;
    }
    expected[key] = config[key];
    return expected;
  }, {});

// A Worker without the merges-ai field is older and shows only ai.models.
const expectedForWorker = (expected: UnknownRecord, readback: UnknownRecord): UnknownRecord =>
  readback[SET_CONFIG_MERGES_AI_FIELD] === true || !expected.ai || typeof expected.ai !== 'object'
    ? expected
    : { ...expected, ai: pickFields(expected.ai as UnknownRecord, ['models']) };

const verifyExpectedPublicConfigValue = (expected: unknown, actual: unknown, path: string): void => {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      throw new Error(tr('Worker config verification failed: public config mismatch at "{path}".', { path }));
    }
    expected.forEach((entry, index) => verifyExpectedPublicConfigValue(entry, actual[index], `${path}[${index}]`));
    return;
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
      throw new Error(tr('Worker config verification failed: public config mismatch at "{path}".', { path }));
    }
    const expectedKeys = Object.keys(expected as UnknownRecord).sort();
    const actualKeys = Object.keys(actual as UnknownRecord).sort();
    // Field names only: values are never part of the message.
    const missingKeys = expectedKeys.filter((key) => !actualKeys.includes(key));
    const unexpectedKeys = actualKeys.filter((key) => !expectedKeys.includes(key));
    if (missingKeys.length || unexpectedKeys.length) {
      const missing = missingKeys.join(', ');
      const unexpected = unexpectedKeys.join(', ');
      throw new Error(
        !unexpected
          ? tr('Worker config verification failed: public config mismatch at "{path}" (missing {missing}).', {
              path,
              missing,
            })
          : !missing
            ? tr('Worker config verification failed: public config mismatch at "{path}" (unexpected {unexpected}).', {
                path,
                unexpected,
              })
            : tr(
                'Worker config verification failed: public config mismatch at "{path}" (missing {missing}; unexpected {unexpected}).',
                { path, missing, unexpected },
              ),
      );
    }
    Object.entries(expected as UnknownRecord).forEach(([key, entry]) => {
      verifyExpectedPublicConfigValue(entry, (actual as UnknownRecord)[key], `${path}.${key}`);
    });
    return;
  }
  if (!Object.is(expected, actual)) {
    throw new Error(tr('Worker config verification failed: public config mismatch at "{path}".', { path }));
  }
};

const buildComparableActualPublicConfig = ({
  config,
  revision,
  workerOrigin,
  ignoredFields,
}: {
  config: UnknownRecord;
  revision: string;
  workerOrigin: string;
  ignoredFields: readonly string[];
}): UnknownRecord => {
  if (
    Object.prototype.hasOwnProperty.call(config, WORKER_CANONICAL_PUBLICATION_REVISION_KEY) &&
    toTrimmedString(config[WORKER_CANONICAL_PUBLICATION_REVISION_KEY]) !== revision
  ) {
    throw new Error(tr('Worker config verification failed: publication revision mismatch.'));
  }
  const comparableConfig = { ...config };
  ignoredFields.forEach((key) => {
    delete comparableConfig[key];
  });
  // The Worker stores an off Session Agent as no setting; null means the same.
  if (comparableConfig.sessionAgent === null) delete comparableConfig.sessionAgent;
  // The critical-field check has already matched this URL's origin; a
  // trailing slash or letter case does not change the Worker it names.
  comparableConfig.corsWorkerUrl = workerOrigin;
  return comparableConfig;
};

const deriveConfigRevision = (value: UnknownRecord): string =>
  `config:${fingerprintSessionWizardJson('context-engine:worker-canonical-publication:v1', value)}`;

const resolveConfigRevision = ({
  configRevision,
  derivedRevision,
}: {
  configRevision: unknown;
  derivedRevision: string;
}): string => {
  const revision = toTrimmedString(configRevision || derivedRevision);
  if (!REVISION_PATTERN.test(revision)) {
    // i18n-ignore: developer error; the wizard always derives a valid revision
    throw new Error('Worker config revision must be a non-secret identifier of 1-128 safe characters.');
  }
  return revision;
};

const defaultSleep = (delayMs: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, delayMs));
  });

const readResponseJson = async (response: Response): Promise<UnknownRecord> => {
  const body = await response.json().catch(() => ({}));
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as UnknownRecord) : {};
};

const readResponseError = (body: UnknownRecord): string =>
  toTrimmedString(body.error || body.message || body.statusMessage);

const getPublicConfigFromResponse = (body: UnknownRecord): UnknownRecord => {
  const candidate = body.config || body.sessionConfig || body;
  if (
    candidate &&
    typeof candidate === 'object' &&
    !Array.isArray(candidate) &&
    Object.prototype.hasOwnProperty.call(candidate, 'litCredentials')
  ) {
    throw new Error(tr('Public worker config response exposed litCredentials.'));
  }
  return clonePublicConfig(candidate);
};

// set-config merges fields, so a config that leaves out its instructions for AI
// agents or its Session Agent must clear stored ones, with '' and null. Older
// Workers refuse these fields, so each clear is sent only when the Worker's
// config already has the field. A Worker with no config answers 404. Any other
// failed read stops before signing: leaving a field out could keep what is
// stored, and would change the revision a retry signs.
// set-config replaces limits whole and /new has no AI daily limit, so the one
// stored (set in Settings) is kept the same way.
const CLEARED_WHEN_LEFT_OUT = { agentInstructions: '', sessionAgent: null } as const;
// The two card switches. Each is off unless true, and a config leaves it out
// when off. Both are a session's own choice, made in Settings as well as on
// /new, so a /new write onto a session that exists must not undo one: only a
// box the admin moved off its default is a choice of this page.
// - Context cards start unticked. Ticked is a choice and is sent. Left out says
//   nothing: what the Worker holds is sent back as it is.
// - The analysis card starts ticked. Unticked (left out) is a choice: where the
//   Worker holds the switch it is turned off. Ticked says nothing: what the
//   Worker holds is sent back, and a session that never saved the switch is not
//   given one. Only a session with no config at all, one being made, gets the
//   ticked default; the deploy seed carries it for a session /new deploys.
// Without this, pointing /new at a session that exists would turn its analysis
// card on, since the box always starts ticked, or its Context cards off.
// Manual input starts unticked and is treated as Context cards are.
const CARD_SWITCHES = ['contextCardsEnabled', 'analysisCardEnabled', 'manualInputEnabled'] as const;
// The switches that start unticked. A tick is a choice the admin made on the
// page, so a Worker that cannot be asked, or is too old, stops the save and says so.
const TICKED_CHOICES = {
  contextCardsEnabled: {
    feature: 'context_cards_v1',
    unasked: () =>
      tr("The Session Worker couldn't be checked for Context cards, so the settings weren't saved. Try again."),
    tooOld: () =>
      tr(
        'This Session Worker is too old to keep Context cards. Untick Context cards under Context, or update the Worker, then try again.',
      ),
  },
  manualInputEnabled: {
    feature: MANUAL_INPUT_FEATURE,
    unasked: () =>
      tr("The Session Worker couldn't be checked for Manual input, so the settings weren't saved. Try again."),
    tooOld: () =>
      tr(
        'This Session Worker is too old for Manual input. Untick Manual input under Participation, or update the Worker, then try again.',
      ),
  },
} as const;
type TickedChoice = keyof typeof TICKED_CHOICES;
const TICKED_CHOICE_FIELDS = Object.keys(TICKED_CHOICES) as TickedChoice[];

// What the Worker says it has; null when it cannot be asked. Asked afresh each
// time, so a Worker just updated is not judged by an earlier answer. A Worker
// from before capabilities answers 404: it has neither kind of card.
const readWorkerCapabilities = async (
  workerOrigin: string,
  slug: string,
  fetchImpl: SessionWizardWorkerConfigFetchPort,
): Promise<{ features: unknown[]; configAuthority?: unknown } | null> => {
  try {
    const response = await fetchImpl(`${workerOrigin}/capabilities?slug=${encodeURIComponent(slug)}`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) return { features: [] };
    if (!response.ok) return null;
    const body = await readResponseJson(response);
    const session = body.session as { readiness?: { configAuthority?: unknown } } | undefined;
    return Array.isArray(body.features)
      ? {
          features: body.features,
          configAuthority: session?.readiness?.configAuthority,
        }
      : null;
  } catch {
    return null;
  }
};
const readWorkerFeatures = async (
  workerOrigin: string,
  slug: string,
  fetchImpl: SessionWizardWorkerConfigFetchPort,
): Promise<unknown[] | null> => (await readWorkerCapabilities(workerOrigin, slug, fetchImpl))?.features ?? null;

// A switch this page turns on is sent only to a Worker that says it has the
// feature: an older one would refuse the whole save, naming only the field.
// Context cards and Manual input are choices the admin made on the page, so a
// Worker too old for one, or one that cannot be asked, stops the save and says
// so. The analysis card is on only because its box starts ticked, and every new
// session passes here: unless the Worker says it has the card, the switch is
// left out and the session is made without one (an admin can turn it on in
// Settings). A check that fails must never be what stops a session being made.
const withSwitchesTheWorkerHas = async <T extends UnknownRecord>(
  config: T,
  fromPage: ReadonlyArray<(typeof CARD_SWITCHES)[number]>,
  workerOrigin: string,
  slug: string,
  fetchImpl: SessionWizardWorkerConfigFetchPort,
): Promise<T> => {
  const asked = fromPage.filter((field) => config[field] === true);
  if (!asked.length) return config;
  const features = await readWorkerFeatures(workerOrigin, slug, fetchImpl);
  TICKED_CHOICE_FIELDS.filter((field) => asked.includes(field)).forEach((field) => {
    const { feature, unasked, tooOld } = TICKED_CHOICES[field];
    if (!features) throw new Error(unasked());
    if (!features.includes(feature)) throw new Error(tooOld());
  });
  if (!asked.includes('analysisCardEnabled') || features?.includes(ANALYSIS_CARD_FEATURE)) return config;
  const { analysisCardEnabled: _none, ...rest } = config;
  return rest as T;
};

// Google sign-in is offered unless a session turns it off, and a Worker too old to keep the choice refuses
// the key. So off is sent as it is, and checked first: it is a choice the admin made on the page, and a Worker
// too old for it, or one that cannot be asked, stops the save and says so, rather than leaving the button
// showing. On is sent only to a session that already holds the switch, which its Worker therefore keeps; a
// session that never saved it is given none, since absent means offered.
const withGoogleSignInOffChecked = async <T extends UnknownRecord>(
  config: T,
  workerOrigin: string,
  slug: string,
  fetchImpl: SessionWizardWorkerConfigFetchPort,
): Promise<T> => {
  const features = await readWorkerFeatures(workerOrigin, slug, fetchImpl);
  if (!features) {
    throw new Error(
      tr(
        "The Session Worker couldn't be checked for the Google sign-in choice, so the settings weren't saved. Try again.",
      ),
    );
  }
  if (!features.includes('google_sign_in_switch_v1')) {
    throw new Error(
      tr(
        'This Session Worker is too old to leave out Google sign-in. Tick Offer Google sign-in under Access and identity, or update the Worker, then try again.',
      ),
    );
  }
  return config;
};
// held: what the session's Worker holds; undefined where it holds none, or there is no session yet.
const withGoogleSignInKept = <T extends UnknownRecord>(config: T, held: boolean | undefined): T => {
  const said = config.googleSignInEnabled;
  if (said === false) return config;
  const { googleSignInEnabled: _none, ...rest } = config;
  if (held === undefined) return rest as T;
  // A box never moved says nothing, so what an admin set in Settings stays.
  const kept: UnknownRecord = { ...rest, googleSignInEnabled: said === true ? true : held };
  return kept as T;
};

// The Worker accepts the answer store only during session creation. An
// explicit link requires support. For a proven new deployment the wizard
// also sends the setting if the Worker advertises support.
const withAnswerStoreAsked = async <T extends UnknownRecord>(
  config: T,
  workerOrigin: string,
  slug: string,
  fetchImpl: SessionWizardWorkerConfigFetchPort,
  newWorkerState?: 'unconfigured' | 'helper-seed',
): Promise<T> => {
  const { answerStore } = readSetupAddressChoices();
  const profile = config.sessionModeProfile as { storage?: { backend?: unknown } } | undefined;
  const storage = config.storageProfile as { backend?: unknown } | undefined;
  const hostedCreation =
    newWorkerState && profile?.storage?.backend === 'cloudflare' && storage?.backend === 'cloudflare';
  if (!answerStore && !hostedCreation) return config;
  const capabilities = await readWorkerCapabilities(workerOrigin, slug, fetchImpl);
  if (!capabilities) {
    throw new Error(tr("The Session Worker couldn't be reached, so the settings weren't saved. Try again."));
  }
  if (!capabilities.features.includes('answer_store_coordinator_v1')) {
    if (answerStore) throw new Error(tr('Worker update required'));
    return config;
  }
  // /session-config can also hide non-Worker-canonical data with a 404.
  // Only the coordinator's seeding state proves it holds no config.
  if (!answerStore && newWorkerState === 'unconfigured' && capabilities.configAuthority !== 'seeding') return config;
  return { ...config, answerStore: ANSWER_STORE_COORDINATOR };
};

// Whether people's own software may read the session's answers as data
// (/storage/answers) has no control on the page yet. A save from an address
// with `?answersPull=on` or `?answersPull=off` sends the choice; any other save
// leaves it out, and the Worker then keeps what it holds. A Worker without the
// route stops the save rather than quietly dropping the choice.
const withAnswersPullAsked = async <T extends UnknownRecord>(
  config: T,
  workerOrigin: string,
  slug: string,
  fetchImpl: SessionWizardWorkerConfigFetchPort,
): Promise<T> => {
  const asked = readSetupAddressChoices().answersPull;
  if (!asked) return config;
  const features = await readWorkerFeatures(workerOrigin, slug, fetchImpl);
  if (!features) {
    throw new Error(tr("The Session Worker couldn't be reached, so the settings weren't saved. Try again."));
  }
  if (!features.includes('session_answers_pull')) throw new Error(tr('Worker update required'));
  return { ...config, answersPull: asked === 'on' };
};

// The page asks for random question IDs in every session it makes. The key goes only to a Worker that says
// it keeps the choice: an older one would refuse the whole save, and one that cannot be asked is sent none,
// so that session is made with IDs derived from each question's content. A check that fails must never be
// what stops a session being made for question IDs. Other explicit choices below must be honoured.
const withCreationFeatures = async <T extends UnknownRecord>(
  config: T,
  workerOrigin: string,
  slug: string,
  fetchImpl: SessionWizardWorkerConfigFetchPort,
): Promise<T> => {
  const askIds = Object.hasOwn(config, QUESTION_IDS_FIELD);
  const researchOff = (config.interviewMode as { researchEnabled?: unknown } | undefined)?.researchEnabled === false;
  if (!askIds && !researchOff && !Object.hasOwn(config, 'sessionDirectory')) return config;
  const { [QUESTION_IDS_FIELD]: _asked, sessionDirectory, ...rest } = config;
  const features = await readWorkerFeatures(workerOrigin, slug, fetchImpl);
  // Omitting this switch on an earlier Worker would enable research.
  if (researchOff) {
    if (!features)
      throw new Error(tr("The Session Worker couldn't be reached, so the settings weren't saved. Try again."));
    if (!features.includes(INTERVIEW_RESEARCH_FEATURE))
      throw new Error(
        tr('AI drafts and research') + ' · ' + tr('Update the Worker to {release}', { release: '0.9.68+' }),
      );
  }
  if (sessionDirectory && !features) throw new Error(tr('Could not check the session. Try again.'));
  if (sessionDirectory && sessionDirectory !== 'off' && !features?.includes('session_directory_v1')) {
    throw new Error(tr('This Worker needs an update for public links. Uncheck Public link to continue.'));
  }
  return {
    ...rest,
    ...(askIds && features?.includes(QUESTION_IDS_FEATURE) ? { [QUESTION_IDS_FIELD]: QUESTION_IDS_RANDOM } : {}),
    ...(sessionDirectory && features?.includes('session_directory_v1') ? { sessionDirectory } : {}),
  } as T;
};

type StoredConfigKeptInput<T> = {
  config: T;
  workerOrigin: string;
  slug: string;
  fetchImpl: SessionWizardWorkerConfigFetchPort;
  newWorkerConfig?: SessionWizardNewWorkerConfig;
};

export const withStoredConfigKept = async <T extends UnknownRecord>(input: StoredConfigKeptInput<T>): Promise<T> => {
  const profile = input.config.sessionModeProfile as { authority?: { mode?: unknown } } | undefined;
  if (profile?.authority?.mode !== 'worker_canonical') return input.config;
  const kept = await storedConfigKept(input);
  const asked = await withCreationFeatures(
    await withAnswersPullAsked(kept, input.workerOrigin, input.slug, input.fetchImpl),
    input.workerOrigin,
    input.slug,
    input.fetchImpl,
  );
  // Only the page's own off is checked: an off the session already holds, its Worker already keeps.
  const google =
    input.config.googleSignInEnabled === false
      ? await withGoogleSignInOffChecked(asked, input.workerOrigin, input.slug, input.fetchImpl)
      : asked;
  return withOpenRouterZdrSettled(google, input.workerOrigin, input.slug, input.fetchImpl);
};

// OpenRouter's zero-data-retention choice. With no use on OpenRouter it is left out, so an unseen "off" can't
// outlive a change of provider. Stated as "only", it is a promise the session's Worker must be able to keep: a
// Worker from before the choice sends OpenRouter no such filter, so the save stops and says so.
const withOpenRouterZdrSettled = async <T extends UnknownRecord>(
  config: T,
  workerOrigin: string,
  slug: string,
  fetchImpl: SessionWizardWorkerConfigFetchPort,
): Promise<T> => {
  const ai = config.ai && typeof config.ai === 'object' ? (config.ai as UnknownRecord) : null;
  if (!ai || !Object.prototype.hasOwnProperty.call(ai, 'openrouterZdr')) return config;
  const models = ai.models && typeof ai.models === 'object' ? (ai.models as UnknownRecord) : {};
  const onOpenRouter = ['fast', 'thinking', 'session-agent'].some(
    (use) => String((models[use] as UnknownRecord | undefined)?.provider || '').toLowerCase() === 'openrouter',
  );
  if (!onOpenRouter) {
    const { openrouterZdr: _unused, ...rest } = ai;
    return { ...config, ai: rest };
  }
  if (ai.openrouterZdr !== 'only') return config;
  const features = await readWorkerFeatures(workerOrigin, slug, fetchImpl);
  if (!features) {
    throw new Error(
      tr(
        "The Session Worker couldn't be checked for the zero-data-retention choice, so the settings weren't saved. Try again.",
      ),
    );
  }
  if (!features.includes('openrouter_zdr_v1')) {
    throw new Error(
      tr(
        'This Session Worker is too old to keep OpenRouter to zero-data-retention providers. Untick Only zero-data-retention providers under AI, or update the Worker, then try again.',
      ),
    );
  }
  return config;
};

const storedConfigKept = async <T extends UnknownRecord>({
  config,
  workerOrigin,
  slug,
  fetchImpl,
  newWorkerConfig,
}: StoredConfigKeptInput<T>): Promise<T> => {
  const profile = config.sessionModeProfile as { authority?: { mode?: unknown } } | undefined;
  if (profile?.authority?.mode !== 'worker_canonical') return config;
  const has = (field: string): boolean => Object.prototype.hasOwnProperty.call(config, field);
  const leftOut = Object.keys(CLEARED_WHEN_LEFT_OUT).filter((field) => !has(field)) as Array<
    keyof typeof CLEARED_WHEN_LEFT_OUT
  >;
  // A switch stated as off needs no look at what is stored: off is sent as it is.
  const switches = CARD_SWITCHES.filter((field) => !has(field) || config[field] === true);
  const limits = config.limits && typeof config.limits === 'object' ? (config.limits as UnknownRecord) : null;
  const keepsAiLimit = !!limits && !Object.prototype.hasOwnProperty.call(limits, 'aiPerWalletPerDay');
  // The Google sign-in choice stated as on is sent only where the session already holds the switch, so it
  // needs the look at what is stored. Unstated, it is settled below with that look, which every save from
  // /new makes: its card switches are each left out or on.
  const googleSaidOn = config.googleSignInEnabled === true;
  if (!leftOut.length && !switches.length && !keepsAiLimit && !googleSaidOn && !newWorkerConfig) {
    return withAnswerStoreAsked(config, workerOrigin, slug, fetchImpl);
  }
  let response: Response;
  try {
    response = await fetchImpl(`${workerOrigin}/session-config`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      headers: { Accept: 'application/json', 'X-Session-Slug': slug },
    });
  } catch {
    throw new Error(tr("The Session Worker couldn't be reached, so the settings weren't saved. Try again."));
  }
  // No session there yet: it is made as the page says.
  if (response.status === 404) {
    const kept = await withSwitchesTheWorkerHas(
      withGoogleSignInKept(config, undefined),
      switches,
      workerOrigin,
      slug,
      fetchImpl,
    );
    return withAnswerStoreAsked(kept, workerOrigin, slug, fetchImpl, newWorkerConfig ? 'unconfigured' : undefined);
  }
  if (!response.ok) {
    throw new Error(
      tr("The Session Worker's settings couldn't be read ({status}), so the settings weren't saved. Try again.", {
        status: response.status,
      }),
    );
  }
  const stored = getPublicConfigFromResponse(await readResponseJson(response));
  const storedAiLimit = (stored.limits as UnknownRecord | undefined)?.aiPerWalletPerDay;
  const next: UnknownRecord =
    keepsAiLimit && storedAiLimit != null
      ? { ...config, limits: { ...limits, aiPerWalletPerDay: storedAiLimit } }
      : { ...config };
  const held = (field: string): boolean | undefined =>
    typeof stored[field] === 'boolean' ? (stored[field] as boolean) : undefined;
  const google = withGoogleSignInKept(next, held('googleSignInEnabled'));
  if ('googleSignInEnabled' in google) next.googleSignInEnabled = google.googleSignInEnabled;
  else delete next.googleSignInEnabled;
  // Context cards or Manual input left out: what the Worker holds stays. Ticked is this page's choice, checked below.
  const ticked = TICKED_CHOICE_FIELDS.filter((field) => switches.includes(field) && has(field));
  TICKED_CHOICE_FIELDS.forEach((field) => {
    if (switches.includes(field) && !ticked.includes(field) && held(field) !== undefined) next[field] = held(field);
  });
  // The analysis card ticked: what the Worker holds stays, and a session that never saved it is given none.
  // Unticked: turned off where the Worker holds it.
  if (switches.includes('analysisCardEnabled')) {
    const kept = held('analysisCardEnabled');
    if (!has('analysisCardEnabled')) {
      if (kept !== undefined) next.analysisCardEnabled = false;
    } else if (kept === undefined) {
      delete next.analysisCardEnabled;
    } else {
      next.analysisCardEnabled = kept;
    }
  }
  leftOut
    .filter((field) => Object.prototype.hasOwnProperty.call(stored, field))
    .forEach((field) => {
      next[field] = CLEARED_WHEN_LEFT_OUT[field];
    });
  // What the Worker already holds it could already take: only this page's own tick is checked.
  const kept = await withSwitchesTheWorkerHas(next as T, ticked, workerOrigin, slug, fetchImpl);
  // A helper can replay a prior deployment receipt. Only its original seed
  // revision authorizes selection, and a different revision stays as stored.
  const seedRevision = newWorkerConfig?.seedRevision;
  return withAnswerStoreAsked(
    kept,
    workerOrigin,
    slug,
    fetchImpl,
    seedRevision && stored.configRevision === seedRevision ? 'helper-seed' : undefined,
  );
};

// prepared: the config about to be written; otherwise the one the Worker read back.
const assertReachableWorkerCanonicalProfile = (profile: unknown, prepared: boolean): SessionModeProfile => {
  const support = classifySessionModeProfileSupport(profile);
  if (support.status !== 'reachable') {
    const firstIssue = support.validation.issues[0];
    const at = firstIssue ? { path: firstIssue.path || 'profile', code: firstIssue.code } : null;
    throw new Error(
      prepared
        ? at
          ? tr('Prepared worker config failed: unsupported session mode profile at "{path}" ({code}).', at)
          : tr('Prepared worker config failed: unsupported session mode profile.')
        : at
          ? tr('Worker config verification failed: unsupported session mode profile at "{path}" ({code}).', at)
          : tr('Worker config verification failed: unsupported session mode profile.'),
    );
  }
  const reachableProfile = profile as SessionModeProfile;
  if (reachableProfile.authority.mode !== 'worker_canonical') {
    throw new Error(
      prepared
        ? tr('Prepared worker config is not worker_canonical.')
        : tr('Worker config verification is not worker_canonical.'),
    );
  }
  return reachableProfile;
};

const verifyCriticalWorkerConfigFields = ({
  config,
  slug,
  sessionId,
  workerOrigin,
  environment,
}: {
  config: UnknownRecord;
  slug: string;
  sessionId: string;
  workerOrigin: string;
  environment?: DiscoveryEnvironment;
}): void => {
  if (normalizeSlug(config.slug) !== slug) {
    throw new Error(tr('Worker config verification failed: session slug mismatch.'));
  }
  if (normalizeSessionId(config.sessionIdHex || config.sessionId) !== sessionId) {
    throw new Error(tr('Worker config verification failed: session ID mismatch.'));
  }
  assertReachableWorkerCanonicalProfile(config.sessionModeProfile, false);
  let representedWorkerOrigin = '';
  try {
    representedWorkerOrigin = parseSessionWorkerDiscoveryOrigin(config.corsWorkerUrl, { environment });
  } catch {
    representedWorkerOrigin = '';
  }
  if (representedWorkerOrigin !== workerOrigin) {
    throw new Error(tr('Worker config verification failed: CORS worker origin mismatch.'));
  }
};

const PUBLICATION_FINALIZED_ERROR_PATTERN = /publication is already finalized/i;

const readConfigForIdentity = async ({
  fetchImpl,
  workerOrigin,
  slug,
  sessionId,
  adminAddress,
  environment,
}: {
  fetchImpl: SessionWizardWorkerConfigFetchPort;
  workerOrigin: string;
  slug: string;
  sessionId: string;
  adminAddress: string;
  environment?: DiscoveryEnvironment;
}): Promise<UnknownRecord | null> => {
  try {
    const response = await fetchImpl(`${workerOrigin}/session-config`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      headers: { Accept: 'application/json', 'X-Session-Slug': slug },
    });
    if (!response.ok) return null;
    const config = getPublicConfigFromResponse(await readResponseJson(response));
    verifyCriticalWorkerConfigFields({ config, slug, sessionId, workerOrigin, environment });
    return normalizeAdminAddress(config.adminAddress) === adminAddress ? config : null;
  } catch {
    return null;
  }
};

// Both a partial deploy and public verification can make the first signed save.
// A prior save may have fixed KV without changing the helper's seed revision.
// The public config doesn't expose that distinction until the Worker refuses
// the automatic choice. Only that refusal can retry, with a fresh signature.
export const writeSessionWizardWorkerConfig = async ({
  workerOrigin,
  slug,
  adminAddress,
  config,
  suppliedConfig,
  newWorkerConfig,
  signAdminAction,
  fetchImpl,
  environment,
}: StoredConfigKeptInput<UnknownRecord> & {
  adminAddress: string;
  suppliedConfig: UnknownRecord;
  signAdminAction: SessionWizardWorkerConfigSignPort;
  environment?: DiscoveryEnvironment;
}) => {
  const write = async (settings: UnknownRecord) => {
    const body = { sessionSlug: slug, adminAddress, config: settings };
    const auth = await signAdminAction({ action: 'set-config', body, targetSlug: slug, workerUrl: workerOrigin });
    if (!auth || typeof auth !== 'object' || Array.isArray(auth)) {
      throw new Error(tr('Worker config signing returned an invalid authorization payload.'));
    }
    const response = await fetchImpl(`${workerOrigin}/admin/set-config`, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...auth, ...body, adminAddress: adminAddress || auth.address }),
    });
    const failure = response.ok ? {} : await readResponseJson(response);
    return { response, failure, config: settings };
  };
  const seedRevision = newWorkerConfig?.seedRevision;
  const automatic = !Object.hasOwn(suppliedConfig, 'answerStore') && !readSetupAddressChoices().answerStore;
  const result = await write(config);
  if (
    !seedRevision ||
    !automatic ||
    config.answerStore !== ANSWER_STORE_COORDINATOR ||
    Object.hasOwn(config, 'configRevision') ||
    result.response.status !== 409 ||
    result.failure.error !== 'answerStore can only be set when the session is created.'
  )
    return result;

  const sessionId = normalizeSessionId(config.sessionIdHex || config.sessionId);
  const admin = normalizeAdminAddress(adminAddress);
  if (!sessionId || !admin) return result;
  const held = await readConfigForIdentity({
    fetchImpl,
    workerOrigin,
    slug,
    sessionId,
    adminAddress: admin,
    environment,
  });
  if (
    !held ||
    held.configRevision !== seedRevision ||
    held[WORKER_CANONICAL_PUBLICATION_REVISION_KEY] ||
    Object.hasOwn(held, 'answerStore') ||
    readSetupAddressChoices().answerStore
  )
    return result;
  const { answerStore: _automatic, ...withoutStore } = config;
  return write(withoutStore);
};

export const persistAndVerifySessionWizardWorkerConfig = async ({
  workerUrl,
  slug,
  sessionId,
  adminAddress,
  config,
  signAdminAction,
  fetchImpl = globalThis.fetch.bind(globalThis),
  configRevision,
  newWorkerConfig,
  finalizePublication = true,
  sleep = defaultSleep,
  retryDelaysMs = SESSION_WIZARD_WORKER_CONFIG_VISIBILITY_RETRY_DELAYS_MS,
  environment,
}: PersistAndVerifySessionWizardWorkerConfigInput): Promise<VerifiedSessionWizardWorkerConfig> => {
  let workerOrigin = '';
  try {
    workerOrigin = parseSessionWorkerDiscoveryOrigin(workerUrl, { environment });
  } catch {
    throw new Error(tr('A validated worker origin is required.'));
  }
  const normalizedSlug = normalizeSlug(slug);
  if (!normalizedSlug) throw new Error(tr('A valid session slug is required for worker config persistence.'));
  const normalizedSessionId = normalizeSessionId(sessionId);
  if (!normalizedSessionId) {
    throw new Error(tr('A valid 16-byte session ID is required for worker config persistence.'));
  }
  const normalizedAdminAddress = normalizeAdminAddress(adminAddress);
  if (!normalizedAdminAddress) {
    throw new Error(tr('A valid admin address is required for worker config persistence.'));
  }
  // i18n-ignore: developer error; the wizard always passes a signer
  if (typeof signAdminAction !== 'function') throw new Error('Worker config signing is unavailable.');
  // i18n-ignore: developer error; fetch is the default transport
  if (typeof fetchImpl !== 'function') throw new Error('Worker config transport is unavailable.');

  const preparedConfig = clonePublicConfig(config);
  assertReachableWorkerCanonicalProfile(preparedConfig.sessionModeProfile, true);
  const publicConfig = await withStoredConfigKept({
    config: preparedConfig,
    workerOrigin,
    slug: normalizedSlug,
    fetchImpl,
    newWorkerConfig,
  });

  const revisionConfig = { ...publicConfig };
  delete revisionConfig.configRevision;
  delete revisionConfig.workerCanonicalPublicationRevision;
  delete revisionConfig.authzEpoch;
  // Regression guard: transport loss after the worker commits must be
  // retryable across reloads. Hash the canonical public publication payload so
  // independent invocations produce the same server-side revision marker.
  const revision = resolveConfigRevision({
    configRevision,
    derivedRevision: deriveConfigRevision({
      config: revisionConfig,
      slug: normalizedSlug,
      sessionId: normalizedSessionId,
      adminAddress: normalizedAdminAddress,
      corsWorkerUrl: workerOrigin,
    }),
  });
  const configToPersist: UnknownRecord = {
    ...revisionConfig,
    slug: normalizedSlug,
    sessionId: normalizedSessionId,
    adminAddress: normalizedAdminAddress,
    corsWorkerUrl: workerOrigin,
    ...(finalizePublication ? { configRevision: revision } : {}),
  };
  const {
    response: writeResponse,
    failure,
    config: writtenConfig,
  } = await writeSessionWizardWorkerConfig({
    workerOrigin,
    slug: normalizedSlug,
    adminAddress: normalizedAdminAddress,
    config: configToPersist,
    suppliedConfig: preparedConfig,
    newWorkerConfig,
    signAdminAction,
    fetchImpl,
    environment,
  });
  if (!writeResponse.ok) {
    const detail = readResponseError(failure);
    if (
      finalizePublication &&
      writeResponse.status === 409 &&
      PUBLICATION_FINALIZED_ERROR_PATTERN.test(detail) &&
      (await readConfigForIdentity({
        fetchImpl,
        workerOrigin,
        slug: normalizedSlug,
        sessionId: normalizedSessionId,
        adminAddress: normalizedAdminAddress,
        environment,
      }))
    ) {
      throw Object.assign(
        new Error(
          tr('This session is already published. Its earlier settings are live; later edits were not applied.'),
        ),
        { workerCanonicalAlreadyPublished: true },
      );
    }
    const status = writeResponse.status;
    throw new Error(
      detail
        ? tr('Worker config write failed ({status}): {detail}', { status, detail })
        : tr('Worker config write failed ({status}).', { status }),
    );
  }

  const ignoredPublicConfigFields = resolveIgnoredPublicConfigFields(finalizePublication, writtenConfig);
  const expectedPublicConfig = buildExpectedPublicConfig(writtenConfig, ignoredPublicConfigFields);
  const delays = Array.isArray(retryDelaysMs)
    ? retryDelaysMs.map((delay) => Math.max(0, Number(delay) || 0))
    : [...SESSION_WIZARD_WORKER_CONFIG_VISIBILITY_RETRY_DELAYS_MS];
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    let readResponse: Response;
    try {
      readResponse = await fetchImpl(`${workerOrigin}/session-config`, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'X-Session-Slug': normalizedSlug,
        },
      });
    } catch (error) {
      if (attempt >= delays.length) throw error;
      // i18n-ignore: developer error; sleep has a default
      if (typeof sleep !== 'function') throw new Error('Worker config retry sleep port is unavailable.');
      await sleep(delays[attempt]);
      continue;
    }
    if (!readResponse.ok) {
      const readBody = await readResponseJson(readResponse);
      const detail = readResponseError(readBody);
      if (isRetryableConfigReadStatus(readResponse.status) && attempt < delays.length) {
        // i18n-ignore: developer error; sleep has a default
        if (typeof sleep !== 'function') throw new Error('Worker config retry sleep port is unavailable.');
        await sleep(delays[attempt]);
        continue;
      }
      const status = readResponse.status;
      throw new Error(
        detail
          ? tr('Worker config read failed ({status}): {detail}', { status, detail })
          : tr('Worker config read failed ({status}).', { status }),
      );
    }

    const readBody = await readResponseJson(readResponse);
    const verifiedPublicConfig = getPublicConfigFromResponse(readBody);
    verifyCriticalWorkerConfigFields({
      config: verifiedPublicConfig,
      slug: normalizedSlug,
      sessionId: normalizedSessionId,
      workerOrigin,
      environment,
    });
    if (!finalizePublication || toTrimmedString(verifiedPublicConfig.configRevision) === revision) {
      // A revision alone proves only that some write claimed this identity. Verify
      // every public field this publication expected so a partial/foreign merge
      // cannot be reported as a successful canonical publication.
      let configMatches = true;
      try {
        verifyExpectedPublicConfigValue(
          expectedForWorker(expectedPublicConfig, verifiedPublicConfig),
          buildComparableActualPublicConfig({
            config: verifiedPublicConfig,
            revision,
            workerOrigin,
            ignoredFields: ignoredPublicConfigFields,
          }),
          'config',
        );
      } catch (error) {
        if (finalizePublication || attempt === delays.length) throw error;
        configMatches = false;
      }
      if (configMatches)
        return {
          workerOrigin,
          configRevision: finalizePublication ? revision : '',
          publicConfig: verifiedPublicConfig,
        };
    }

    if (attempt < delays.length) {
      // i18n-ignore: developer error; sleep has a default
      if (typeof sleep !== 'function') throw new Error('Worker config retry sleep port is unavailable.');
      await sleep(delays[attempt]);
    }
  }

  throw new Error(tr('Timed out waiting for worker config revision "{revision}".', { revision }));
};
