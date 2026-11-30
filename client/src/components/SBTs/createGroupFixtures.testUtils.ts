import type CreateSBTGroup from './CreateSBTGroup';
import { fixtureRecord } from '../../utilities/web3/web3.testUtils';

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
type StubOutput<Call extends (...args: never[]) => unknown> = (
  ...args: Parameters<Call>
) => ReturnType<Call> extends Promise<infer Result>
  ? Promise<Partial<Result> | null | void>
  : Partial<ReturnType<Call>>;
type GateResult = ReturnType<CreateSBTGroup['resolveLockGateOptions']>;
type GateOption = NonNullable<GateResult['gateOptions']>[number];
type Gate = GateResult['gateMap'][string];
type GateFixtureResult = Omit<Partial<GateResult>, 'gateOptions' | 'gateMap'> & {
  gateOptions?: (Pick<GateOption, 'id'> & Partial<GateOption>)[];
  gateMap?: Record<string, Pick<Gate, 'id'> & Partial<Gate>>;
};
type StubbedMethods =
  | 'buildGateObjectsAndRecipients'
  | 'resolvePredictableDeployPlan'
  | 'buildSerializableAuthoringPayload'
  | 'uploadTokenUriToArweave'
  | 'uploadImageToArweave'
  | 'mintSBT'
  | 'commitPendingDocumentUrl'
  | 'processQrImage';
export type CreateGroupFixture = Omit<CreateSBTGroup, 'props' | 'state' | StubbedMethods | 'resolveLockGateOptions'> & {
  resolveLockGateOptions: (...args: Parameters<CreateSBTGroup['resolveLockGateOptions']>) => GateFixtureResult;
  props: Mutable<CreateSBTGroup['props']>;
  state: Mutable<CreateSBTGroup['state']>;
} & { [Key in StubbedMethods]: StubOutput<CreateSBTGroup[Key]> };

// The class harness mutates props/state and stubs only selected method outputs.
// Retain the same instance and the real argument lists for every method.
export const createGroupFixture = (instance: CreateSBTGroup): CreateGroupFixture => instance;

type LifecycleState = Parameters<CreateSBTGroup['componentDidUpdate']>[1];
export const lifecycleStateFixture = (value: unknown): LifecycleState => {
  const state = fixtureRecord(value);
  const distribution = fixtureRecord(state.sbtDistribution);
  if (
    (distribution.distributionOption !== undefined && typeof distribution.distributionOption !== 'string') ||
    (distribution.isLimited !== undefined && typeof distribution.isLimited !== 'boolean') ||
    (distribution.limitedNumber !== undefined &&
      typeof distribution.limitedNumber !== 'string' &&
      typeof distribution.limitedNumber !== 'number')
  )
    throw new Error('Expected the component distribution state');
  return state as LifecycleState;
};

type ArweaveKeysApi = typeof import('../../utilities/session/resourceKeys');
type KeyGetter = ArweaveKeysApi['getEffectiveArweaveKey'];
export const arweaveKeysFixture = (
  api: ArweaveKeysApi,
): Omit<ArweaveKeysApi, 'getEffectiveArweaveKey'> & {
  getEffectiveArweaveKey: (...args: Parameters<KeyGetter>) => Promise<Partial<Awaited<ReturnType<KeyGetter>>>>;
} => api;

type CryptoApi = (typeof import('../../utilities/crypto/cryptography'))['cryptoUtils'];
type EncryptEnvelope = CryptoApi['encryptEnvelopeValue'];
// This metadata scenario stubs encryption with the original object marker.
export const envelopeCryptoFixture = (
  api: CryptoApi,
): Omit<CryptoApi, 'encryptEnvelopeValue'> & {
  encryptEnvelopeValue: (
    ...args: Parameters<EncryptEnvelope>
  ) => Promise<Awaited<ReturnType<EncryptEnvelope>> | { encrypted: boolean }>;
} => api;

type ImageConstructorFixture = new (...args: ConstructorParameters<typeof Image>) => Partial<HTMLImageElement>;
type ClipboardConstructorFixture = new (
  ...args: ConstructorParameters<typeof ClipboardItem>
) => Partial<ClipboardItem> & {
  items?: ConstructorParameters<typeof ClipboardItem>[0];
};
export const qrBrowserFixture: {
  document: Document;
  Image?: ImageConstructorFixture;
  ClipboardItem?: ClipboardConstructorFixture;
} = globalThis;
export const clipboardNavigatorFixture: { clipboard?: Navigator['clipboard'] } = navigator;
export const qrCanvasFixture = (
  canvas: HTMLCanvasElement,
): Omit<HTMLCanvasElement, 'getContext'> & {
  getContext: (
    ...args: Parameters<HTMLCanvasElement['getContext']>
  ) => RenderingContext | Partial<CanvasRenderingContext2D> | null;
} => canvas;

export type BootstrapSigner = (input: {
  statement: string;
  targetSlug: string;
  workerUrl: string;
}) => ReturnType<CreateSBTGroup['getArweaveUploadBootstrapAuth']>;
