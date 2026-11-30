import type { ReactNode } from 'react';
import type SBTPage from './SBTPage';
import SbtPageHolderStatusDisplay from './SbtPageHolderStatusDisplay';
import SbtPageIdentityPanel from './SbtPageIdentityPanel';
import SbtPageStatsSection from './SbtPageStatsSection';
import SbtPageAdminSection from './SbtPageAdminSection';
import type { SbtTestElement, SbtTestTree } from './sbtFixtures.testUtils';

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
type SbtPageFixture = Omit<SBTPage, 'props'> & { props: Mutable<SBTPage['props']> };
export const sbtPageFixture = (subject: SBTPage): SbtPageFixture => subject;

// A rendered element carries its own component's props. Keep the original object.
export const componentPropsFixture = <Props extends object>(
  element: SbtTestElement,
  component: (props: Props) => ReactNode,
): Props => {
  if (element.type !== component) throw new Error('Expected the rendered component');
  return element.props as Props;
};
export const renderSbtPageTreeComponent = (element: SbtTestElement): SbtTestTree => {
  if (element.type === SbtPageHolderStatusDisplay)
    return SbtPageHolderStatusDisplay(componentPropsFixture(element, SbtPageHolderStatusDisplay) || {});
  if (element.type === SbtPageIdentityPanel)
    return SbtPageIdentityPanel(componentPropsFixture(element, SbtPageIdentityPanel) || {});
  if (element.type === SbtPageStatsSection)
    return SbtPageStatsSection(componentPropsFixture(element, SbtPageStatsSection) || {});
  if (element.type === SbtPageAdminSection)
    return SbtPageAdminSection(componentPropsFixture(element, SbtPageAdminSection) || {});
  throw new Error('Expected a resolvable SBTPage component');
};

export const sbtPageRuntime: {
  document: Document;
  CE_ARWEAVE_GATEWAY_URL?: unknown;
  CE_ARWEAVE_AR_IO_URL?: unknown;
  CE_ARWEAVE_DIRECT_TO_AR_IO?: unknown;
} = globalThis;

type CacheApi = typeof import('../../utilities/cache/cacheScripts');
type ListEntries = CacheApi['listNamespaceEntriesSync'];
export const cacheEntriesFixture = (
  api: CacheApi,
): Omit<CacheApi, 'listNamespaceEntriesSync'> & {
  listNamespaceEntriesSync: (...args: Parameters<ListEntries>) => Partial<ReturnType<ListEntries>[number]>[];
} => api;
type LitApi = (typeof import('../../utilities/crypto/litProtocol'))['litStorage'];
type Download = LitApi['downloadEncryptedArweaveData'];
export const litDownloadFixture = (
  api: LitApi,
): Omit<LitApi, 'downloadEncryptedArweaveData'> & {
  downloadEncryptedArweaveData: (...args: Parameters<Download>) => Promise<Partial<Awaited<ReturnType<Download>>>>;
} => api;

type BlobFixture = Partial<Blob> & { parts?: BlobPart[]; options?: BlobPropertyBag };
export const blobBrowserFixture: {
  document: Document;
  Blob: new (...args: ConstructorParameters<typeof Blob>) => BlobFixture;
} = globalThis;
