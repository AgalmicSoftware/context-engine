import type React from 'react';
export type MockSelectorProps = Pick<
  React.ComponentProps<typeof import('../SBTs/SBTSelector').default>,
  'id' | 'sessionSlug' | 'chainId' | 'onAddSBT' | 'onRemoveSBT'
> & {
  selectedSBTs?: Array<string | { address?: string; sbtAddress?: string }>;
  sessionConfig?: {
    slug?: string;
    blockLimits?: { start?: number };
    contracts?: { sbtFactory?: { address?: string } };
  };
};
export type MockCreateGroupProps = React.ComponentProps<(typeof import('../SBTs/CreateSBTGroup'))['default']> & {
  sessionSlug?: string;
  sessionConfigOverride?: { slug?: string };
  arweaveJwkOverride?: string;
  onSaveDraft?: (draft: import('./hooks/usePendingSbtDrafts').PendingSbtDraft) => void;
};

export type MockWizardProps = React.ComponentProps<typeof import('./SessionWizard').default>;
export type MockDraftOverrides = {
  predictedAddress?: string;
  displayName?: string;
  contractName?: string;
  symbol?: string;
  create2Salt?: string;
  tokenURI?: string;
  metadataPreview?: Record<string, unknown>;
  authoringPayload?: Record<string, unknown>;
  passwordList?: string[];
  groupPassword?: string;
  usesInviteCodes?: boolean;
  deployed?: boolean;
};
export type MockTooltipAction = { type: string; payload?: boolean };
export const browserCryptoFixture: { crypto: Crypto | typeof import('node:crypto').webcrypto } = globalThis;

type ViewerBuilder = typeof import('../DocsPage/contractViewerUtils').buildContractViewerContracts;
type ViewerContract = ReturnType<ViewerBuilder>[number];
type ViewerAddress = NonNullable<ViewerContract['addresses']>[number];
export const contractViewerFixture = (
  build: ViewerBuilder,
): ((...args: Parameters<ViewerBuilder>) => (Omit<ViewerContract, 'addresses'> & {
  addresses?: (Omit<ViewerAddress, 'id'> & { id?: number | string })[];
})[]) => build;
type KeyGetter = typeof import('../../utilities/session/resourceKeys').getEffectiveArweaveKey;
type KeyResult = Awaited<ReturnType<KeyGetter>>;
export type MockResourceKeys = Omit<typeof import('../../utilities/session/resourceKeys'), 'getEffectiveArweaveKey'> & {
  getEffectiveArweaveKey: (
    ...args: Parameters<KeyGetter>
  ) => Promise<Omit<Partial<KeyResult>, 'source'> & { source?: KeyResult['source'] | 'memory' }>;
};
