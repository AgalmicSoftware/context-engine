import { presentFixture } from './sbtFixtures.testUtils';
import { createGroupFixture, lifecycleStateFixture, type CreateGroupFixture } from './createGroupFixtures.testUtils';
import { cryptoUtils } from '../../utilities/crypto/cryptography';
import { useFastGroupPasswordKdf } from '../../utilities/crypto/groupPasswordKdf.testUtils';
import {
  CreateSBTGroup,
  contractScripts,
  cacheScripts,
  getScopedCreateSbtFormCacheKey,
  SBT_PASSWORD_RECOVERY_STORAGE_KEY,
  makeFactoryReceiptLog,
  makeInstance as makeActualInstance,
  setupCreateSBTGroupTestLifecycle,
} from './CreateSBTGroup.testUtils';
const makeInstance = (...args: Parameters<typeof makeActualInstance>) =>
  createGroupFixture(makeActualInstance(...args));

describe('CreateSBTGroup deploy and persistence flows', () => {
  setupCreateSBTGroupTestLifecycle();

  it('uses a placeholder on-chain contract name when the SBT name is locked', async () => {
    const instance = makeInstance({
      provider: 'mock-provider',
      account: '0xCreator',
      loginComplete: true,
      network: { id: 84532, name: 'Base Sepolia' },
    });
    instance.state = {
      ...instance.state,
      sbtName: 'Private Name',
      tokenURI: 'ar://metadata',
      metadataLockGateIds: {
        ...instance.state.metadataLockGateIds,
        name: ['test-sbt'],
      },
      sbtDistribution: {
        ...instance.state.sbtDistribution,
        burnAuth: 'AdminOnly',
      },
    };

    instance.getSessionConfigForNetwork = jest.fn(() => ({ slug: 'test', networkChainId: 84532 }));
    const countCreatedSpy = jest.spyOn(contractScripts, 'countSBTCreated').mockResolvedValue(11);
    const createSpy = jest.spyOn(contractScripts, 'createSBT').mockResolvedValue({
      logs: [makeFactoryReceiptLog('SBTCreated', ['0x00000000000000000000000000000000000000a1'])],
    });

    await instance.mintSBT();

    expect(createSpy).toHaveBeenCalledWith(
      'mock-provider',
      'CE-SBT-12',
      'CE-SBT-12',
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      'ar://metadata',
      expect.anything(),
      expect.anything(),
      expect.anything(),
      {},
    );
    countCreatedSpy.mockRestore();
    createSpy.mockRestore();
  });

  it('stores a public auto-mint session URL for anyone-can-mint SBTs', async () => {
    const sbtAddress = '0x00000000000000000000000000000000000000b1';
    const instance = makeInstance({
      provider: 'mock-provider',
      account: '0xCreator',
      loginComplete: true,
      network: { id: 84532, name: 'Base Sepolia' },
      sessionSlug: 'edge',
    });
    instance.state = {
      ...instance.state,
      sbtName: 'Open Group',
      tokenURI: 'ar://metadata',
      sbtDistribution: {
        ...instance.state.sbtDistribution,
        burnAuth: 'AdminOnly',
        distributionOption: 'anyoneCanMint',
      },
    };

    instance.getSessionConfigForNetwork = jest.fn(() => ({ slug: 'edge', networkChainId: 84532 }));
    jest.spyOn(contractScripts, 'countSBTCreated').mockResolvedValue(2);
    jest.spyOn(contractScripts, 'createSBT').mockResolvedValue({
      events: [{ event: 'SBTCreated', args: { sbtAddress } }],
    });

    await instance.mintSBT();

    expect(instance.state.autoJoinUrl).toBe(
      `http://localhost/session/edge?sbt=${encodeURIComponent(sbtAddress)}&auto=1`,
    );
    expect(instance.state.shareableUrl).toBe(instance.state.autoJoinUrl);
  });

  it('clears and suppresses draft cache persistence after a successful mint', async () => {
    const sbtAddress = '0x00000000000000000000000000000000000000b2';
    const instance = makeInstance({
      provider: 'mock-provider',
      account: '0xCreator',
      loginComplete: true,
      network: { id: 84532, name: 'Base Sepolia' },
      sessionSlug: 'edge',
    });
    instance.state = {
      ...instance.state,
      sbtName: 'Open Group',
      sbtDescription: 'Cached before mint',
      tokenURI: 'ar://metadata',
      sbtDistribution: {
        ...instance.state.sbtDistribution,
        burnAuth: 'AdminOnly',
        distributionOption: 'anyoneCanMint',
      },
    };
    instance.getSessionConfigForNetwork = jest.fn(() => ({ slug: 'edge', networkChainId: 84532 }));
    instance.schedulePredictedAddressRefresh = jest.fn();

    const scopedKey = getScopedCreateSbtFormCacheKey('edge');
    instance.persistFormCache();
    expect(sessionStorage.getItem(scopedKey)).toContain('"Open Group"');

    const prevProps = instance.props;
    const prevState = { ...instance.state };
    jest.spyOn(contractScripts, 'countSBTCreated').mockResolvedValue(2);
    jest.spyOn(contractScripts, 'createSBT').mockResolvedValue({
      events: [{ event: 'SBTCreated', args: { sbtAddress } }],
    });

    await instance.mintSBT();

    expect(sessionStorage.getItem(scopedKey)).toBeNull();
    expect(instance._suppressFormCachePersistence).toBe(true);

    instance.componentDidUpdate(prevProps, lifecycleStateFixture(prevState));

    expect(sessionStorage.getItem(scopedKey)).toBeNull();
  });

  it('keeps password recovery codes export-only after mint', async () => {
    localStorage.clear();
    const sbtAddress = '0x00000000000000000000000000000000000000b3';
    const instance = makeInstance({
      provider: 'mock-provider',
      account: '0xCreator',
      loginComplete: true,
      network: { id: 84532, name: 'Base Sepolia' },
      sessionSlug: 'edge',
    });
    instance.state = {
      ...instance.state,
      sbtName: 'Password Group',
      tokenURI: 'ar://metadata',
      groupPassword: 'shared-secret',
      sbtDistribution: {
        ...instance.state.sbtDistribution,
        burnAuth: 'AdminOnly',
        distributionOption: 'groupPassword',
        isLimited: true,
        limitedNumber: 1,
      },
    };

    instance.getSessionConfigForNetwork = jest.fn(() => ({ slug: 'edge', networkChainId: 84532 }));
    useFastGroupPasswordKdf();
    jest.spyOn(instance, 'generateSBTInviteLinks').mockResolvedValue(undefined);
    jest.spyOn(contractScripts, 'predictSBTAddress').mockResolvedValue(sbtAddress);
    const createSpy = jest.spyOn(contractScripts, 'createSBT').mockResolvedValue({
      logs: [makeFactoryReceiptLog('SBTCreated', [sbtAddress])],
    });

    await instance.mintSBT();

    const groupPasswordHash = await cryptoUtils.computeGroupPasswordHash({ password: 'shared-secret', sbtAddress });
    expect(createSpy.mock.calls[0][10]).toBe(groupPasswordHash);
    expect(instance.generateSBTInviteLinks).toHaveBeenCalledWith(sbtAddress, instance.state.passwordList);
    expect(instance.state.passwordList).toHaveLength(1);
    expect(cryptoUtils.decodeInvite(instance.state.passwordList[0])).toMatchObject({
      chainId: '84532',
      sbtAddress,
      nonce: '1',
    });
    expect(JSON.stringify(instance.state.passwordList)).not.toContain('shared-secret');
    expect(localStorage.getItem(SBT_PASSWORD_RECOVERY_STORAGE_KEY)).toBeNull();
  });

  it('sends no create transaction when the account changes during the create', async () => {
    const instance = makeInstance({
      provider: 'mock-provider',
      account: '0xCreator',
      loginComplete: true,
      network: { id: 84532, name: 'Base Sepolia' },
    });
    instance.state = {
      ...instance.state,
      sbtName: 'Open Group',
      tokenURI: 'ar://metadata',
      sbtDistribution: {
        ...instance.state.sbtDistribution,
        burnAuth: 'AdminOnly',
        distributionOption: 'anyoneCanMint',
      },
    };
    instance.getSessionConfigForNetwork = jest.fn(() => ({ slug: 'edge', networkChainId: 84532 }));
    jest.spyOn(contractScripts, 'countSBTCreated').mockImplementation(async () => {
      instance.props = { ...instance.props, account: '0xOther' };
      return 2;
    });
    const createSpy = jest.spyOn(contractScripts, 'createSBT').mockResolvedValue({
      events: [{ event: 'SBTCreated', args: { sbtAddress: '0x00000000000000000000000000000000000000b4' } }],
    });

    await instance.mintSBT();

    expect(createSpy).not.toHaveBeenCalled();
    expect(instance.state).toMatchObject({ startedMinting: false, currentStep: 0, sbtMinted: false });
    expect(instance.state.error).toMatch(/account changed/);
  });

  it('saves no draft when the account changes while the draft is prepared', async () => {
    const onSaveDraft = jest.fn();
    const instance = makeInstance({
      account: '0xCreator',
      loginComplete: true,
      deferredDeploy: true,
      attemptImmediateDeferredUpload: false,
      onSaveDraft,
    });
    instance.state = { ...instance.state, sbtName: 'Draft Group' };
    instance.buildSerializableAuthoringPayload = jest.fn(async () => ({}));
    instance.getEffectiveArweaveUploadKey = jest.fn(async () => {
      instance.props = { ...instance.props, account: '0xOther' };
      return {};
    });
    const planSpy = jest
      .spyOn(instance, 'resolvePredictableDeployPlan')
      .mockResolvedValue({ predictedAddress: '0x00000000000000000000000000000000000000b5', tokenURI: '' });

    await expect(instance.handleDeferredSave()).rejects.toThrow(/account changed/);
    expect(planSpy).not.toHaveBeenCalled();
    expect(onSaveDraft).not.toHaveBeenCalled();
  });

  describe('uploads after an account switch', () => {
    const CREATOR = '0x00000000000000000000000000000000000000c1';
    const OTHER = '0x00000000000000000000000000000000000000c2';
    const switchAccount = (instance: CreateGroupFixture) => {
      instance.props = { ...instance.props, account: OTHER };
    };
    const stubUploads = (instance: CreateGroupFixture, switchBetweenUploads: boolean) => {
      instance.uploadImageToArweave = jest.fn(async () => {
        if (switchBetweenUploads) switchAccount(instance);
      });
      instance.uploadTokenUriToArweave = jest.fn(async () => 'ar://metadata');
    };

    it.each([
      ['before the image upload', false],
      ['between the image and metadata uploads', true],
    ])('uploads nothing more for a create when the account changes %s', async (_when, switchBetweenUploads) => {
      const instance = makeInstance({ account: CREATOR, loginComplete: true, toggleLoginModal: jest.fn() });
      instance.state = { ...instance.state, sbtName: 'Open Group' };
      instance.commitPendingDocumentUrl = jest.fn(async () => {
        if (!switchBetweenUploads) switchAccount(instance);
      });
      stubUploads(instance, switchBetweenUploads);
      instance.mintSBT = jest.fn();

      await instance.handleMintClick();

      expect(instance.uploadImageToArweave).toHaveBeenCalledTimes(switchBetweenUploads ? 1 : 0);
      expect(instance.uploadTokenUriToArweave).not.toHaveBeenCalled();
      expect(instance.mintSBT).not.toHaveBeenCalled();
      expect(instance.state).toMatchObject({ startedMinting: false, currentStep: 0 });
      expect(instance.state.error).toMatch(/account changed/);
    });

    it.each([
      ['before the image upload', false],
      ['between the image and metadata uploads', true],
    ])('uploads nothing more for a draft when the account changes %s', async (_when, switchBetweenUploads) => {
      const onSaveDraft = jest.fn();
      const instance = makeInstance({ account: CREATOR, loginComplete: true, deferredDeploy: true, onSaveDraft });
      instance.state = { ...instance.state, sbtName: 'Draft Group' };
      instance.buildSerializableAuthoringPayload = jest.fn(async () => ({}));
      instance.getResolvedArweaveUploadWorkerUrl = jest.fn(() => 'https://uploads.example');
      instance.getEffectiveArweaveUploadKey = jest.fn(async () => {
        if (!switchBetweenUploads) switchAccount(instance);
        return {};
      });
      stubUploads(instance, switchBetweenUploads);

      await expect(instance.handleDeferredSave()).rejects.toThrow(/account changed/);
      expect(instance.uploadImageToArweave).toHaveBeenCalledTimes(switchBetweenUploads ? 1 : 0);
      expect(instance.uploadTokenUriToArweave).not.toHaveBeenCalled();
      expect(onSaveDraft).not.toHaveBeenCalled();
    });
  });

  it('applies an sbt bookmark to the latest saved bookmarks', async () => {
    const instance = makeInstance({ sessionSlug: 'edge' });
    instance.state.bookmarkedSbtsSet = new Set();
    // Another tab saved 0xaaa after this page loaded its bookmarks.
    let saved: unknown = { sbts: ['0xaaa'], questions: ['q1'] };
    const updateSpy = jest
      .spyOn(cacheScripts, 'updateCacheAtomic')
      .mockImplementation(async (_namespace, _slug, update) => {
        saved = presentFixture(update)(saved);
        return saved;
      });

    instance.bookmarkSBT('0xBBB');
    await Promise.resolve();

    expect(updateSpy).toHaveBeenCalledWith('bookmarksCache', 'edge', expect.any(Function));
    expect(saved).toEqual({ sbts: ['0xaaa', '0xbbb'], questions: ['q1'] });
  });

  it('componentWillUnmount clears countdown interval and tracked reset timers', () => {
    jest.useFakeTimers();
    try {
      const instance = makeInstance();
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      const clearIntervalSpy = jest.spyOn(global, 'clearInterval');

      const timeoutA = setTimeout(() => {}, 2000);
      const timeoutB = setTimeout(() => {}, 1500);
      const intervalId = setInterval(() => {}, 1000);

      instance._isMounted = true;
      instance._trackedTimeouts.set('copyLinkSuccess', timeoutA);
      instance._trackedTimeouts.set('copyJsonSuccess', timeoutB);
      instance.countdownTimer = intervalId;

      instance.componentWillUnmount();

      expect(instance._isMounted).toBe(false);
      expect(instance.countdownTimer).toBeNull();
      expect(instance._trackedTimeouts.size).toBe(0);
      expect(clearIntervalSpy).toHaveBeenCalledWith(intervalId);
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timeoutA);
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timeoutB);
    } finally {
      jest.useRealTimers();
    }
  });
});
