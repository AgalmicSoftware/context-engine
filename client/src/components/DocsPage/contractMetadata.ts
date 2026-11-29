import { toStr } from '../../utilities/shared/primitives.js';
import { t } from '../../utilities/ui/terminology.js';
import { buildPublicRoute } from '../../utilities/ui/publicUrl.js';
import { tr } from '../../utilities/i18n/translate';

export const CONTRACT_NAME_MAPPING = Object.freeze({
  surveys: tr('Questions and Surveys'),
  sbtFactory: tr('{group} Factory', { group: t('sbt') }),
  sessionRegistry: tr('Session Registry'),
  customSBT: tr('Custom {group} (Template)', { group: t('sbt') }),
});

export const CONTRACT_EXPLAINERS = Object.freeze({
  surveys: tr('Keeps track of questions / surveys (+ responses) storage hashes on Arweave.'),
  sbtFactory: tr(
    'Allows anyone to easily create {groupFull}s (Non-transferrable NFTs) to signify event participation, {groupLower} membership, or public belief / association.',
    { groupFull: t('sbtFull'), groupLower: t('sbtLower') },
  ),
  sessionRegistry: tr(
    'On-chain registry mapping session slugs to their contract addresses and configuration. One per chain.',
  ),
  customSBT: tr(
    '{groupFull} contract template deployed by {group} Factory for each {groupLower}. Non-transferable ERC-721.',
    { groupFull: t('sbtFull'), group: t('sbt'), groupLower: t('sbtLower') },
  ),
});

export const CONTRACT_SOURCE_FILES = Object.freeze({
  surveys: 'Surveys.sol',
  sbtFactory: 'SBTFactory.sol',
  sessionRegistry: 'SessionRegistry.sol',
  customSBT: 'CustomSBT.sol',
});

export const SUPPORTED_CONTRACT_KEYS = Object.freeze(['surveys', 'sbtFactory', 'sessionRegistry', 'customSBT']);

export const CONTRACT_VIEWER_SECTION_TESTID = 'ce-contract-viewer-section';
export const CONTRACT_VIEWER_TOGGLE_TESTID = 'ce-contract-viewer-toggle';
export const WIZARD_CONTRACT_MODAL_TESTID = 'ce-wizard-contract-modal';

export const normalizeContractKeyParam = (value = ''): string => {
  const normalized = toStr(value).trim();
  return SUPPORTED_CONTRACT_KEYS.includes(normalized) ? normalized : '';
};

export const getContractDisplayName = (contractKey = ''): string =>
  (CONTRACT_NAME_MAPPING as Record<string, string>)[contractKey] || contractKey;

export const getContractExplainer = (contractKey = ''): string =>
  (CONTRACT_EXPLAINERS as Record<string, string>)[contractKey] ||
  tr('Core contract for {contractKey}.', { contractKey });

export const getContractSourceFileName = (contractKey = ''): string =>
  (CONTRACT_SOURCE_FILES as Record<string, string>)[contractKey] || '';

export const getContractSourcePanelId = (contractKey = ''): string => `contract-source-${contractKey}`;
export const getContractViewerCardTestId = (contractKey = ''): string => `ce-contract-viewer-card-${contractKey}`;
export const getContractViewerSourceTestId = (contractKey = ''): string => `ce-contract-viewer-source-${contractKey}`;
export const getSessionWizardContractRowTestId = (contractKey = ''): string => `ce-wizard-contract-row-${contractKey}`;
export const getSessionWizardContractTooltipTestId = (contractKey = ''): string =>
  `ce-wizard-contract-tooltip-${contractKey}`;
export const getSessionWizardContractModalTriggerTestId = (contractKey = ''): string =>
  `ce-wizard-contract-modal-trigger-${contractKey}`;

type DocsContractsHrefOptions = {
  contractKey?: unknown;
  sessionSlug?: unknown;
};

export const buildDocsContractsHref = ({
  contractKey = '',
  sessionSlug = '',
}: DocsContractsHrefOptions = {}): string => {
  const normalizedContractKey = normalizeContractKeyParam(toStr(contractKey));
  const normalizedSessionSlug = toStr(sessionSlug).trim();
  const searchParams = new URLSearchParams();

  if (normalizedContractKey) searchParams.set('contract', normalizedContractKey);
  if (normalizedSessionSlug) searchParams.set('session', normalizedSessionSlug);

  const query = searchParams.toString();
  return buildPublicRoute(query ? `/docs?${query}` : '/docs');
};
