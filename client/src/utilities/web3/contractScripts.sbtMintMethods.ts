import type { BigNumberish, BytesLike, Contract, providers } from 'ethers';
import type {
  BlockInput,
  InjectedProviderWindow,
  SessionInput,
  SbtMintBurnCountsResult,
  SbtMintContext,
  SbtMintDeps,
  SbtReadContract,
} from './contractScripts.types.js';
import { tr } from '../i18n/translate';

type SbtReadProviderRef = string | Record<string, unknown>;
type SbtReadGroupKeyOrConfig = SessionInput;
type SbtReadOptions = { allowInjectedReadFallback?: boolean; [key: string]: unknown };
type GroupPasswordHashInput = {
  password?: unknown;
  sbtAddress?: unknown;
};
type SignGroupMintAuthorizationInput = {
  chainId: string | number;
  password?: unknown;
  sbtAddress?: string | null;
  userAddress?: string | null;
  groupPasswordHash: string;
};
type GenerateInvitePayloadsInput = {
  chainId: string | number;
  password?: unknown;
  sbtAddress?: string | null;
  nonces?: Array<string | number>;
  groupPasswordHash: string;
};
type InvitePayloadResult = {
  chainId: string;
  sbtAddress: string;
  nonce: string;
  signature: string;
  inviteCode: string;
};
type EncodedInvitePayload = {
  c: string;
  a: string;
  n: string;
  s: string;
};

export const createContractScriptsSbtMintMethods = (deps: SbtMintDeps) => {
  const {
    CUSTOM_SBT_ABI,
    GAS_FALLBACKS,
    SBT_READ_PROVIDER_OPTIONS,
    buildSbtScopeMemoTag,
    callWithRetry,
    cryptoUtils,
    ethers,
    getLocalAwareReadProviderForGroup,
    inviteLog,
    memoizedResolveSession,
    normalizeAddress,
    normalizeSbtHistorySummary,
    resolveReadProvider,
    resolveTxGasOverrides,
    rpcLog,
    sendContractWriteViaProvider,
  } = deps;

  return {
    startClaim: async function (
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      userCommit: BytesLike,
      expectedChainId: string | number,
    ) {
      if (providerName === 'none') throw new Error('startClaim requires a signer-capable provider (not read-only).');
      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();
      const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, signer) as SbtReadContract;
      const txOverrides = await resolveTxGasOverrides({
        contract: CustomSBT,
        method: 'startClaim',
        args: [userCommit],
        fallbackGasLimit: '400000',
        minEstimate: '70000',
        logLabel: 'startClaim',
        preferFallbackGasLimit: true,
      });
      // i18n-ignore: log label
      rpcLog('RPC Call (Tx):', {
        function: 'startClaim',
        method: 'CustomSBT.startClaim',
        params: { userCommitLength: userCommit?.length || 0 },
      });
      const { receipt } = await sendContractWriteViaProvider({
        expectedChainId,
        signingProvider: providerLocation,
        ethersProvider,
        signer,
        contract: CustomSBT,
        method: 'startClaim',
        args: [userCommit],
        txOverrides,
        rpcFunction: 'startClaim',
        revertMessage: tr('{method} transaction reverted on-chain.', { method: 'startClaim' }),
        sensitiveArgs: true,
      });
      return receipt;
    },

    claimWithPassword: async function (
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      password: string,
      expectedChainId: string | number,
    ) {
      if (providerName === 'none')
        throw new Error('claimWithPassword requires a signer-capable provider (not read-only).');
      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();
      const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, signer) as SbtReadContract;
      const txOverrides = await resolveTxGasOverrides({
        contract: CustomSBT,
        method: 'claimWithPassword',
        args: [password],
        fallbackGasLimit: '700000',
        minEstimate: '120000',
        logLabel: 'claimWithPassword',
        preferFallbackGasLimit: true,
      });
      // i18n-ignore: log label
      rpcLog('RPC Call (Tx):', {
        function: 'claimWithPassword',
        method: 'CustomSBT.claimWithPassword',
        params: { passwordProvided: !!password },
      });
      const { receipt } = await sendContractWriteViaProvider({
        expectedChainId,
        signingProvider: providerLocation,
        ethersProvider,
        signer,
        contract: CustomSBT,
        expectedEvent: 'Transfer',
        method: 'claimWithPassword',
        args: [password],
        txOverrides,
        rpcFunction: 'claimWithPassword',
        revertMessage: tr('{method} transaction reverted on-chain.', { method: 'claimWithPassword' }),
        sensitiveArgs: true,
      });
      return receipt;
    },

    claimWithInvite: async function (
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      nonce: BigNumberish,
      signature: BytesLike,
      expectedChainId: string | number,
    ) {
      if (providerName === 'none')
        throw new Error('claimWithInvite requires a signer-capable provider (not read-only).');
      if (!SBTAddress || !ethers.utils.isAddress(SBTAddress)) {
        throw new Error(tr('Invalid SBT address for claimWithInvite.'));
      }
      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();
      const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, signer) as SbtReadContract;
      try {
        await CustomSBT.callStatic.claimWithInvite(nonce, signature);
      } catch {
        throw new Error(tr('Invite claim preflight failed.'));
      }
      const txOverrides = await resolveTxGasOverrides({
        contract: CustomSBT,
        method: 'claimWithInvite',
        args: [nonce, signature],
        fallbackGasLimit: '10000000',
        minEstimate: '120000',
        logLabel: 'claimWithInvite',
        preferFallbackGasLimit: true,
      });
      // i18n-ignore: log label
      rpcLog('RPC Call (Tx):', {
        function: 'claimWithInvite',
        method: 'CustomSBT.claimWithInvite',
        params: {
          credentialProvided: !!(nonce && signature),
          gasLimit: txOverrides?.gasLimit?.toString?.() || null,
        },
      });
      const { receipt } = await sendContractWriteViaProvider({
        expectedChainId,
        signingProvider: providerLocation,
        ethersProvider,
        signer,
        contract: CustomSBT,
        expectedEvent: 'Transfer',
        method: 'claimWithInvite',
        args: [nonce, signature],
        txOverrides,
        rpcFunction: 'claimWithInvite',
        revertMessage: tr('{method} transaction reverted on-chain.', { method: 'claimWithInvite' }),
        sensitiveArgs: true,
      });
      return receipt;
    },

    isPasswordValid: async function (
      providerLike: unknown,
      sbtAddress: string,
      hashedPasswordBytes32: BytesLike,
      groupKeyOrCfg: SessionInput = null,
    ) {
      try {
        const provider = getLocalAwareReadProviderForGroup(groupKeyOrCfg, SBT_READ_PROVIDER_OPTIONS);

        let ok = false;
        try {
          const contract = new ethers.Contract(sbtAddress, CUSTOM_SBT_ABI, provider) as SbtReadContract;
          ok = await callWithRetry(() => contract.isPasswordValid(hashedPasswordBytes32), 'CustomSBT.isPasswordValid');
        } catch {
          inviteLog.error('[LIMITED][isPasswordValid] call failed.');
          ok = false;
        }
        inviteLog.log('[LIMITED][isPasswordValid] completed.', { sbtAddress, ok });
        return ok;
      } catch {
        inviteLog.error('[LIMITED][isPasswordValid] provider resolution failed.');
        return false;
      }
    },

    /**
     * Group password hash (slow v4 KDF) scoped to the address the SBT has or will have.
     * Deploy callers pass the predicted CREATE2 address; there is no unscoped form.
     */
    computeGroupPasswordHash({ password, sbtAddress }: GroupPasswordHashInput): Promise<string> {
      return cryptoUtils.computeGroupPasswordHash({ password, sbtAddress });
    },

    async signGroupMintAuthorization({
      password,
      sbtAddress,
      userAddress,
      chainId,
      groupPasswordHash,
    }: SignGroupMintAuthorizationInput) {
      // i18n-ignore: log label
      rpcLog('Local Sign (SBT-scoped group signature):', {
        function: 'signGroupMintAuthorization',
        params: { sbtAddress, userAddress },
      });
      return cryptoUtils.signGroupMintAuthorization({
        password,
        sbtAddress,
        userAddress,
        chainId,
        groupPasswordHash,
      });
    },

    async generateInvitePayloads({
      password,
      sbtAddress,
      nonces,
      chainId,
      groupPasswordHash,
    }: GenerateInvitePayloadsInput) {
      if (!Array.isArray(nonces) || nonces.length === 0) {
        throw new Error('generateInvitePayloads requires a non-empty nonces array.');
      }
      const normalizedPassword = cryptoUtils.normalizeGroupPasswordInput(password);
      if (!normalizedPassword) {
        throw new Error('generateInvitePayloads requires a non-empty group password.');
      }
      inviteLog.log('[INVITE_DEBUG v4] generateInvitePayloads (SBT-scoped derivation)', {
        sbtAddress,
        nonceCount: nonces.length,
      });
      // One slow derivation signs every slot.
      const signatures = await cryptoUtils.signInvites({
        password: normalizedPassword,
        sbtAddress,
        nonces,
        chainId,
        groupPasswordHash,
      });
      return nonces.map((nonce, index): InvitePayloadResult => {
        const signature = signatures[index];
        const payload: EncodedInvitePayload = {
          c: String(chainId),
          a: String(sbtAddress),
          n: String(nonce),
          s: signature,
        };
        return {
          chainId: String(chainId),
          sbtAddress: String(sbtAddress),
          nonce: String(nonce),
          signature,
          inviteCode: cryptoUtils.encodeInvite(payload),
        };
      });
    },

    // "Group" here refers to SBT token group/collection, not session group
    /** Read helper for on-chain groupPasswordHash */
    async getGroupPasswordHash(
      providerName: SbtReadProviderRef,
      SBTAddress: string,
      groupKeyOrCfg: SbtReadGroupKeyOrConfig = null,
      options: SbtReadOptions = {},
    ) {
      try {
        const provider = getLocalAwareReadProviderForGroup(groupKeyOrCfg, SBT_READ_PROVIDER_OPTIONS);
        const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, provider) as SbtReadContract;
        if (!CustomSBT.groupPasswordHash) return null;
        const v = await callWithRetry(() => CustomSBT.groupPasswordHash(), 'CustomSBT.groupPasswordHash');
        return v;
      } catch (error) {
        try {
          const win: { ethereum?: providers.ExternalProvider } =
            typeof window !== 'undefined' ? (window as InjectedProviderWindow) : {};
          const fallback = resolveReadProvider({
            groupKeyOrCfg,
            readOptions: SBT_READ_PROVIDER_OPTIONS,
            allowInjectedReadFallback: !!options?.allowInjectedReadFallback,
            injectedProvider: win.ethereum,
            readProviderFactory: () => {
              throw error;
            },
          });
          if (fallback.ok && fallback.source === 'injected-wallet') {
            const provider = new ethers.providers.Web3Provider(fallback.provider, 'any');
            const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, provider) as SbtReadContract;
            if (!CustomSBT.groupPasswordHash) return null;
            inviteLog.warn(
              '[INVITE_DEBUG v2] getGroupPasswordHash falling back to injected provider by explicit opt-in',
            );
            const v = await CustomSBT.groupPasswordHash();
            return v;
          }
        } catch {}
        return null;
      }
    },

    /** Read helper for on-chain mintedTokens */
    async getMintedTokens(
      providerName: SbtReadProviderRef,
      SBTAddress: string,
      groupKeyOrCfg: SbtReadGroupKeyOrConfig = null,
      options: SbtReadOptions = {},
    ) {
      try {
        if (!SBTAddress || !ethers.utils.isAddress(SBTAddress)) return null;
        const provider = getLocalAwareReadProviderForGroup(groupKeyOrCfg, SBT_READ_PROVIDER_OPTIONS);
        const CustomSBT = new ethers.Contract(
          SBTAddress,
          ['function mintedTokens() view returns (uint256)'],
          provider,
        ) as Contract & Pick<SbtReadContract, 'mintedTokens'>;
        const v = await callWithRetry(() => CustomSBT.mintedTokens(), 'CustomSBT.mintedTokens');
        return v != null ? v.toString() : null;
      } catch (error) {
        try {
          const win: { ethereum?: providers.ExternalProvider } =
            typeof window !== 'undefined' ? (window as InjectedProviderWindow) : {};
          const fallback = resolveReadProvider({
            groupKeyOrCfg,
            readOptions: SBT_READ_PROVIDER_OPTIONS,
            allowInjectedReadFallback: !!options?.allowInjectedReadFallback,
            injectedProvider: win.ethereum,
            readProviderFactory: () => {
              throw error;
            },
          });
          if (fallback.ok && fallback.source === 'injected-wallet') {
            const provider = new ethers.providers.Web3Provider(fallback.provider, 'any');
            const CustomSBT = new ethers.Contract(
              SBTAddress,
              ['function mintedTokens() view returns (uint256)'],
              provider,
            ) as Contract & Pick<SbtReadContract, 'mintedTokens'>;
            inviteLog.warn('[INVITE_DEBUG v2] getMintedTokens falling back to injected provider by explicit opt-in');
            const v = await CustomSBT.mintedTokens();
            return v != null ? v.toString() : null;
          }
        } catch {}
        return null;
      }
    },

    async getSbtHistorySummary(
      providerName: SbtReadProviderRef,
      SBTAddress: string,
      groupKeyOrCfg: SbtReadGroupKeyOrConfig = null,
    ) {
      try {
        if (!SBTAddress || !ethers.utils.isAddress(SBTAddress)) return null;
        const provider = getLocalAwareReadProviderForGroup(groupKeyOrCfg, SBT_READ_PROVIDER_OPTIONS);
        const CustomSBT = new ethers.Contract(
          SBTAddress,
          [
            'function getHistorySummary() view returns (uint256 totalMinted,uint256 totalBurned,uint256 activeSupply,uint256 currentHolderCount,uint256 historicalHolderCount)',
          ],
          provider,
        ) as Contract & Pick<SbtReadContract, 'getHistorySummary'>;
        const summary = await callWithRetry(() => CustomSBT.getHistorySummary(), 'CustomSBT.getHistorySummary');
        return normalizeSbtHistorySummary(summary);
      } catch {
        return null;
      }
    },

    computeGroupMintMessageHash: function (sbtAddress: string, userAddress: string, chainId: string | number) {
      return cryptoUtils.computeGroupMintMessageHash(sbtAddress, userAddress, chainId);
    },

    mintWithGroupSignature: async function (
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      signature: BytesLike,
      expectedChainId: string | number,
    ) {
      if (providerName === 'none')
        throw new Error('mintWithGroupSignature requires a signer-capable provider (not read-only).');
      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();
      const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, signer) as SbtReadContract;
      const txOverrides = await resolveTxGasOverrides({
        contract: CustomSBT,
        method: 'mintWithGroupSignature',
        args: [signature],
        fallbackGasLimit: '700000',
        minEstimate: '120000',
        logLabel: 'mintWithGroupSignature',
        preferFallbackGasLimit: true,
      });
      // i18n-ignore: log label
      rpcLog('RPC Call (Tx):', {
        function: 'mintWithGroupSignature',
        method: 'CustomSBT.mintWithGroupSignature',
        params: { signatureLength: signature ? signature.length : 0 },
      });
      const { receipt } = await sendContractWriteViaProvider({
        expectedChainId,
        signingProvider: providerLocation,
        ethersProvider,
        signer,
        contract: CustomSBT,
        expectedEvent: 'Transfer',
        method: 'mintWithGroupSignature',
        args: [signature],
        txOverrides,
        rpcFunction: 'mintWithGroupSignature',
        revertMessage: tr('{method} transaction reverted on-chain.', { method: 'mintWithGroupSignature' }),
        sensitiveArgs: true,
      });
      return receipt;
    },

    claim: async function (
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      expectedChainId: string | number,
    ) {
      if (providerName === 'none') throw new Error('claim requires a signer-capable provider (not read-only).');
      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();
      const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, signer) as SbtReadContract;
      const txOverrides = await resolveTxGasOverrides({
        contract: CustomSBT,
        method: 'claim',
        args: [],
        fallbackGasLimit: '400000',
        minEstimate: '70000',
        logLabel: 'claim',
        preferFallbackGasLimit: true,
      });
      // i18n-ignore: log label
      rpcLog('RPC Call (Tx):', { function: 'claim', method: 'CustomSBT.claim', params: {} });
      const { receipt } = await sendContractWriteViaProvider({
        expectedChainId,
        signingProvider: providerLocation,
        ethersProvider,
        signer,
        contract: CustomSBT,
        expectedEvent: 'Transfer',
        method: 'claim',
        args: [],
        txOverrides,
        rpcFunction: 'claim',
        revertMessage: tr('{method} transaction reverted on-chain.', { method: 'claim' }),
      });
      return receipt;
    },

    addHashedPasswords: async function (
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      hashedPasswords: BytesLike[],
      expectedChainId: string | number,
    ) {
      if (providerName === 'none')
        throw new Error('addHashedPasswords requires a signer-capable provider (not read-only).');
      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();
      const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, signer) as SbtReadContract;
      const txOverrides = await resolveTxGasOverrides({
        contract: CustomSBT,
        method: 'addHashedPasswords',
        args: [hashedPasswords],
        fallbackGasLimit: String(GAS_FALLBACKS.addHashedPasswords(hashedPasswords.length)),
        minEstimate: '100000',
        logLabel: 'addHashedPasswords',
        preferFallbackGasLimit: true,
      });
      // i18n-ignore: log label
      rpcLog('RPC Call (Tx):', {
        function: 'addHashedPasswords',
        method: 'CustomSBT.addHashedPasswords',
        params: { hashedPasswordsCount: hashedPasswords.length },
      });
      const { receipt } = await sendContractWriteViaProvider({
        expectedChainId,
        signingProvider: providerLocation,
        ethersProvider,
        signer,
        contract: CustomSBT,
        method: 'addHashedPasswords',
        args: [hashedPasswords],
        txOverrides,
        rpcFunction: 'addHashedPasswords',
        revertMessage: tr('{method} transaction reverted on-chain.', { method: 'addHashedPasswords' }),
        sensitiveArgs: true,
      });
      return receipt;
    },

    burnToken: async function (
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      tokenId: BigNumberish,
      expectedChainId: string | number,
    ) {
      if (providerName === 'none') throw new Error('burnToken requires a signer-capable provider (not read-only).');
      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();
      const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, signer) as SbtReadContract;
      const tokenIdFormatted = this.getBigNumber(tokenId);
      const txOverrides = await resolveTxGasOverrides({
        contract: CustomSBT,
        method: 'burn',
        args: [tokenIdFormatted],
        fallbackGasLimit: '500000',
        minEstimate: '100000',
        logLabel: 'burnToken',
        preferFallbackGasLimit: true,
      });
      // i18n-ignore: log label
      rpcLog('RPC Call (Tx):', {
        function: 'burnToken',
        method: 'CustomSBT.burn',
        params: { tokenId: tokenIdFormatted.toString() },
      });
      const { receipt } = await sendContractWriteViaProvider({
        expectedChainId,
        signingProvider: providerLocation,
        ethersProvider,
        signer,
        contract: CustomSBT,
        expectedEvent: 'Transfer',
        method: 'burn',
        args: [tokenIdFormatted],
        txOverrides,
        rpcFunction: 'burnToken',
        revertMessage: tr('{method} transaction reverted on-chain.', { method: 'burnToken' }),
      });
      return receipt;
    },

    async userHasSBT(
      providerName: string,
      SBTAddress: string,
      userAddress: string,
      fromBlock: BlockInput = 0,
      toBlock: BlockInput = 'latest',
      groupKeyOrCfg: SessionInput = null,
    ) {
      // Resolve group-aware read provider
      const provider = getLocalAwareReadProviderForGroup(groupKeyOrCfg, SBT_READ_PROVIDER_OPTIONS);
      const CustomSBT = new ethers.Contract(SBTAddress, CUSTOM_SBT_ABI, provider) as SbtReadContract;

      void fromBlock;
      void toBlock;

      // Fast path: use the dedicated owner mapping when available.
      try {
        if (ethers.utils.isAddress(userAddress) && CustomSBT && typeof CustomSBT.getTokenIdByOwner === 'function') {
          const tokenId = await callWithRetry(
            () => CustomSBT.getTokenIdByOwner(userAddress),
            'CustomSBT.getTokenIdByOwner (userHasSBT)',
          );
          if (tokenId && typeof tokenId.gt === 'function' && tokenId.gt(0)) return true;
        }
      } catch {
        // Fall back to balanceOf below if the helper is unavailable.
      }

      try {
        if (ethers.utils.isAddress(userAddress) && CustomSBT && typeof CustomSBT.balanceOf === 'function') {
          const bal = await callWithRetry(() => CustomSBT.balanceOf(userAddress), 'CustomSBT.balanceOf (userHasSBT)');
          if (bal && typeof bal.gt === 'function' && bal.gt(0)) return true;
        }
      } catch {
        // Fall through to false when neither direct ownership helper succeeds.
      }

      return false;
    },

    async getCachedSbtMintBurnCountsByAddress(
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      fromBlock: BlockInput = 0,
      toBlock: BlockInput = 'latest',
      groupKeyOrCfg: SessionInput = null,
    ) {
      const scanFn = this.getSbtMintBurnCountsByAddress;
      if (typeof scanFn !== 'function') {
        return {
          mintedCountByAddress: {},
          burnedCountByAddress: {},
          mintedEventCount: 0,
          burnedEventCount: 0,
          scannedToBlock: null,
          ok: false,
        };
      }
      const self = scanFn;
      const memo = (self._sharedAddressMemo ??= {});
      const inflight = (self._sharedAddressInflight ??= {});
      const cfg = memoizedResolveSession(groupKeyOrCfg === undefined ? '' : groupKeyOrCfg);
      const scopeTag = buildSbtScopeMemoTag(groupKeyOrCfg, cfg);
      const memoKey = [
        String(providerName || 'none'),
        normalizeAddress(SBTAddress || ''),
        String(fromBlock ?? ''),
        String(toBlock ?? ''),
        scopeTag,
      ].join(':');
      const TTL_MS = 45 * 1000;
      const now = Date.now();
      const hit = memo[memoKey];
      if (hit && now - hit.ts < TTL_MS) return hit.value;
      if (inflight[memoKey]) return inflight[memoKey];
      const run = Promise.resolve(scanFn.call(this, providerName, SBTAddress, fromBlock, toBlock, groupKeyOrCfg))
        .then((value: SbtMintBurnCountsResult) => {
          memo[memoKey] = { ts: Date.now(), value };
          return value;
        })
        .finally(() => {
          if (inflight[memoKey] === run) delete inflight[memoKey];
        });
      inflight[memoKey] = run;
      return run;
    },

    async getAddressesWhoMintedSBT(
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      fromBlock: BlockInput = 0,
      toBlock: BlockInput = 'latest',
      groupKeyOrCfg: SessionInput = null,
    ) {
      const counts = await this.getCachedSbtMintBurnCountsByAddress(
        providerName,
        SBTAddress,
        fromBlock,
        toBlock,
        groupKeyOrCfg,
      );
      return Object.keys(counts?.mintedCountByAddress || {});
    },

    async getAddressesWhoBurnedSBT(
      this: SbtMintContext,
      providerName: string,
      SBTAddress: string,
      fromBlock: BlockInput = 0,
      toBlock: BlockInput = 'latest',
      groupKeyOrCfg: SessionInput = null,
    ) {
      const counts = await this.getCachedSbtMintBurnCountsByAddress(
        providerName,
        SBTAddress,
        fromBlock,
        toBlock,
        groupKeyOrCfg,
      );
      return Object.keys(counts?.burnedCountByAddress || {});
    },
  };
};
