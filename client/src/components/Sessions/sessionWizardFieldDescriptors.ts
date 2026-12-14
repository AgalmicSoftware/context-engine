import type { ReactNode } from 'react';
import { t } from '../../utilities/ui/terminology.js';
import { tr } from '../../utilities/i18n/translate';
import {
  isSessionWizardModeHiddenTopLevelField,
  type SessionWizardModeFieldPolicy,
} from './sessionWizardModeFieldPolicy';

export type SessionWizardRenderFieldOptions = {
  forceShow?: boolean;
};

export type SessionWizardRenderField = (
  key: string,
  value: unknown,
  path: string[],
  opts?: SessionWizardRenderFieldOptions,
) => ReactNode;

type SessionWizardFieldVisibilityOptions = {
  forceShow?: boolean;
  key: string;
  path?: string[];
  currentPath?: string[];
  modeFieldPolicy?: SessionWizardModeFieldPolicy;
};

const pathKey = (path: string[] = []): string => path.join('.');

const NORMAL_MODE_HIDDEN_TOP_LEVEL_FIELDS = new Set(['slug', 'contracts', 'blockLimits', 'faucet', 'ai', 'lit']);

const HIDDEN_PATHS = new Set([
  'rpc.provider',
  'ai.models.transcription.rpcUrl',
  'rpc.providers.path.rpcUrl',
  'rpc.providers.path.rpcUrlsByChainId',
  'faucet.rpcUrl',
  'faucet.privateKey',
  'faucet.encryptedPrivateKey',
  'interviewMode.enabled',
  'interviewMode.provider',
]);

const FIELD_TOOLTIPS: Record<string, string> = {
  slug: tr(
    'This becomes the session URL. Leave it unlocked if you want to choose the URL yourself, or lock it to use the generated session ID as a more private link.',
  ),
  sessionName: tr('The main name people will see for this session across the app.'),
  sessionInfo: tr('A short description people will see on the session page, cards, and headers.'),
  sessionModeProfile: tr(
    'The session mode profile controls authority, storage, identity, authorization, encryption, surfaces, results, and export behavior.',
  ),
  interviewModeEnabled: tr(
    'Allow participants to open Interview or Group Conversation from the session microphone. Interview uses the session Worker AI key and remains review-only until normal submission.',
  ),
  interviewMode: tr(
    'Configure the Interview voice model, opening question, optional updates as the question bank grows, and suggested question drafts.',
  ),
  resultsAnalysis: tr(
    'Choose which AI-generated result views can be prepared for this session. Automatic background runs require a Worker-canonical Cloudflare session.',
  ),
  'interviewMode.realtimeModel': tr(
    'OpenAI voice model for Interview mode. Defaults to gpt-live-1.1 (Live API), or gpt-live-1 on an older Session Worker; gpt-live-1 is also a choice, and supported legacy gpt-realtime models use the Realtime API.',
  ),
  corsWorkerUrl: tr('Base URL for the worker (AI, transcription, Arweave uploads, faucet).'),
  sessionHeader: tr(
    "The session's logo, shown at the top left of the session's pages in place of the Context Engine logo, and on its admin page. Use an image URL; Arweave-backed sessions can also upload a file.",
  ),
  sessionEndsAt: tr(
    'Optional end time for this Cloudflare session. After this timestamp, participant writes stop while existing groups and results remain readable.',
  ),
  appearance: tr("Choose one bundled color scheme for this session's documented accents and chrome."),
  groupCreationPolicy: tr('Choose whether every participant or only session admins can create groups.'),
  storageProfile: tr('Advanced: choose the session-owned storage profile for documents, context, and media payloads.'),
  defaultTags: tr(
    'Suggested tags for AI-assisted question tagging. They guide the model, but they do not limit which questions or surveys appear.',
  ),
  defaultGroupTags: tr(
    'Suggested tags prefilled when an admin or participant creates a Worker-native Group for this session.',
  ),
  defaultSbtTags: tr(
    'Suggested tags for {sbts} created from this session. Matching tags are prefilled in the Create {sbt} flow, and you can still change them.',
    { sbts: t('sbts'), sbt: t('sbt') },
  ),
  questionsGenPrompt: tr('Extra instructions for the AI when it generates questions for this session.'),
  defaultFilterState: tr(
    'Advanced: a saved starting state for the question filter UI. Most sessions can leave this alone unless you want the page to open with a specific preset.',
  ),
  defaultFeaturedSBTs: tr(
    'Manually feature specific {sbts} for this session. These are surfaced first in {sbt} selectors and featured session views.',
    { sbts: t('sbtsLower'), sbt: t('sbt') },
  ),
  autoFeatureSBTsBySessionSlug: tr(
    'Automatically show {sbts} created for this session in featured Groups areas when their metadata points to this session slug. In list scope, this session can also contribute those {sbts} to the shared featured strip.',
    { sbts: t('sbtsLower') },
  ),
  sponsoredSbtAddress: tr(
    'Legacy default {sbt} gate address. Most sessions should configure Privacy & Access instead.',
    { sbt: t('sbt') },
  ),
  networkChainId: tr('Primary chain id for the session.'),
  contracts: tr('Contract addresses + chain ids for this session.'),
  blockLimits: tr(
    'Optional start and end limits for indexing this session. Use this when the session should only read activity from a certain block range or time window.',
  ),
  perMemberSpendLimits: tr('Reserved for per-member budgeting by resource.'),
  arweave: tr('Arweave upload credentials (can be locked).'),
  rpc: tr('RPC provider settings for reads.'),
  faucet: tr('Testnet faucet signer config (can be locked).'),
  'faucet.rpcUrl': tr('RPC endpoint for faucet balance checks + transfers.'),
  'faucet.amountEth': tr('ETH amount to send for faucet requests.'),
  'faucet.balanceThresholdEth': tr('Max balance eligible for faucet transfers (ETH string).'),
  ai: tr('AI provider settings and API keys.'),
  litCredentials: tr('Lit integration credentials (optional).'),
};

const FIELD_LABELS: Record<string, string> = {
  slug: tr('URL'),
  sessionName: tr('Session Name'),
  sessionInfo: tr('Session Description'),
  sessionModeProfile: tr('Session Mode'),
  interviewModeEnabled: tr('Voice interview modes'),
  contextCardsEnabled: tr('Context cards'),
  manualInputEnabled: tr('Manual input'),
  googleSignInEnabled: tr('Offer Google sign-in'),
  interviewMode: tr('Interview settings'),
  resultsAnalysis: tr('Results analysis'),
  analysisCardEnabled: tr('Analysis card'),
  'interviewMode.realtimeModel': tr('Interview voice model'),
  corsWorkerUrl: tr('Worker URL'),
  sessionHeader: tr('Image'),
  sessionEndsAt: tr('Session end time'),
  appearance: tr('Session colors'),
  groupCreationPolicy: tr('Who can create groups?'),
  storageProfile: tr('Session Storage'),
  defaultTags: tr('Default Tag Suggestions'),
  defaultGroupTags: tr('Default Group Tags'),
  defaultFeaturedSBTs: tr('Default {sbts}', { sbts: t('sbts') }),
  autoFeatureSBTsBySessionSlug: tr('Auto-feature Session {sbts}', { sbts: t('sbts') }),
  sponsoredSbtAddress: tr('Sponsored {sbt} Address', { sbt: t('sbt') }),
  contracts: tr('Smart Contracts'),
  blockLimits: tr('Time Limits'),
  ai: tr('AI providers and models'),
  faucet: tr('Test ETH faucet'),
  questionsGenPrompt: tr('Question-generation prompt'),
  defaultSbtTags: tr('Default {sbt} Tags', { sbt: t('sbt') }),
  defaultFilterState: tr('Default question filters'),
  embeddedDeployHelperEnabled: tr('Built-in deploy helper'),
};

// Admin-only lists should move to a post-create admin UI (keep hidden in /new).
export const SESSION_WIZARD_ADMIN_ONLY_FIELDS = new Set([
  'HIGHLIGHTED_QUESTION_IDS',
  'BLOCKED_QUESTION_IDS',
  'HIGHLIGHTED_SURVEY_IDS',
  'BLOCKED_SURVEY_IDS',
  'ignored_SBTs_LIST',
  'featured_SBTs_LIST',
]);

// Future feature: per-member spend limits should stay hidden until enforced per provider.
export const SESSION_WIZARD_HIDDEN_FIELDS = new Set([
  'perMemberSpendLimits',
  'corsWorkerUrl',
  'fieldEditors',
  'sessionInfoEncrypted',
  'networkChainId',
  'rpc',
  'sponsored',
  'arweave',
  'litCredentials',
]);

export const SESSION_WIZARD_ENCRYPTED_FIELD_KEYS = new Set(['encryptedApiKey', 'encryptedJwk', 'encryptedPrivateKey']);

export const getSessionWizardFieldLabel = (keyString: string, key: string): string =>
  FIELD_LABELS[keyString] || FIELD_LABELS[key] || key;

export const getSessionWizardFieldTooltip = (path: string[], value: unknown): string => {
  const keyString = pathKey(path);
  const lastKey = path[path.length - 1];
  if (FIELD_TOOLTIPS[keyString]) return FIELD_TOOLTIPS[keyString];
  if (FIELD_TOOLTIPS[lastKey]) return FIELD_TOOLTIPS[lastKey];
  if (lastKey === 'apiKey') {
    return tr('API key for this provider. Lock to store as Lit-encrypted.');
  }
  if (lastKey === 'rpcUrl' || lastKey === 'rpcUrlsByChainId') {
    return tr(
      'Private RPC endpoint(s) used by worker deploy and runtime. Credential-bearing URLs stay in worker config and are not published to the session registry.',
    );
  }
  if (lastKey === 'address') return tr('Contract address for this resource.');
  if (lastKey === 'chainId') return tr('Chain id for this contract or provider.');
  if (Array.isArray(value)) return tr('List of values for this setting.');
  if (typeof value === 'boolean') return tr('Toggle for this setting.');
  return tr('Config value for {field}. See docs/session-registry.md for details.', { field: keyString });
};

export const shouldHideSessionWizardField = ({
  forceShow = false,
  key,
  path = [],
  currentPath = [...path, key],
  modeFieldPolicy,
}: SessionWizardFieldVisibilityOptions): boolean => {
  if (currentPath.length === 1 && isSessionWizardModeHiddenTopLevelField(currentPath[0], modeFieldPolicy)) {
    return true;
  }
  const keyString = pathKey(currentPath);

  // These legacy faucet values are secret material, so a dedicated guided
  // control must never be able to opt them back into the public draft renderer.
  if (keyString === 'faucet.privateKey' || keyString === 'faucet.encryptedPrivateKey') {
    return true;
  }

  if (SESSION_WIZARD_ENCRYPTED_FIELD_KEYS.has(key)) {
    return true;
  }

  if (forceShow) return false;

  if (path.length === 0 && (SESSION_WIZARD_ADMIN_ONLY_FIELDS.has(key) || SESSION_WIZARD_HIDDEN_FIELDS.has(key))) {
    return true;
  }

  if (key === 'chainId' || key === 'litChain') {
    return true;
  }

  if (HIDDEN_PATHS.has(keyString)) {
    return true;
  }

  if (currentPath.length >= 2 && currentPath[0] === 'ai' && currentPath[1] === 'providers') {
    return true;
  }

  if (path.length === 0 && NORMAL_MODE_HIDDEN_TOP_LEVEL_FIELDS.has(key)) {
    return true;
  }

  return false;
};
