import { cryptoFixture } from '../SurveyTool/surveyQuestions.testUtils';
import { presentFixture, fixtureRecord, fixtureString } from '../../utilities/web3/web3.testUtils';
import { readCacheFixture, cacheFixtureArray } from '../../utilities/survey/survey.testUtils';
import {
  userPageFixture,
  userPageGlobals,
  renderAnalyzeButtonFixture,
  sbtRefreshFixture,
  type UserPageFixture,
  type UserPageTreeNode,
} from './userPageFixtures.testUtils';
import { ethers } from 'ethers';

import UserPage from './UserPage';
import { cryptoUtils } from '../../utilities/crypto/cryptography.js';

jest.mock('../../utilities/crypto/litProtocol.js', () => ({
  getGlobalLitHooks: jest.fn(() => null),
}));

jest.mock('../../utilities/crypto/cryptography.js', () => ({
  cryptoUtils: {
    decryptSingleField: jest.fn(),
  },
}));

jest.mock('../../utilities/web3/sponsoredAccess.js', () => ({
  checkSponsoredAccess: jest.fn(),
}));

jest.mock('utilities/ai/aiClient.js', () => ({
  analyzeUserOpinions: jest.fn(async () => ({
    summary: 'summary',
    details: 'details',
    name: 'name',
    historicalAlignment: {},
  })),
}));

const makeInstance = (props: Partial<import('react').ComponentProps<typeof UserPage>> = {}) => {
  const instance = userPageFixture(
    new UserPage({
      viewAddress: '0x00000000000000000000000000000000000000aa',
      network: { id: 84532 },
      isSurveyCacheReady: true,
      isQuestionCacheReady: true,
      isResponsesCacheReady: true,
      isSBTCacheReady: true,
      sbtCacheRevision: 0,
      questionResponsesNonce: 0,
      ...props,
    }),
  );

  instance._isMounted = true;
  instance.setState = jest.fn((update, cb) => {
    const patch = typeof update === 'function' ? update(instance.state, instance.props) : update;
    if (patch && typeof patch === 'object') {
      instance.state = { ...instance.state, ...patch };
    }
    if (typeof cb === 'function') cb();
  });

  return instance;
};

describe('UserPage response decrypt helpers', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('keeps decrypt clicks inert without a connected account', async () => {
    const instance = makeInstance({
      account: '',
      provider: 'wagmi',
    });
    const encryptedResponse = {
      questionID: 'q1',
      answer: {
        value: '*',
        encrypted: true,
        encryptedPortion: '{"v":2}',
      },
      additional: {
        value: '',
        encrypted: false,
      },
    };

    const didDecrypt = await instance.handleDecryptQuestionAnswer('q1', 'answer', encryptedResponse);

    expect(didDecrypt).toBe(false);
    expect(cryptoUtils.decryptSingleField).not.toHaveBeenCalled();
    expect(instance.setState).not.toHaveBeenCalled();
  });

  it('decrypts gated responses and patches detailed response state', async () => {
    const instance = makeInstance({
      account: '0x00000000000000000000000000000000000000bb',
      provider: 'wagmi',
    });
    const encryptedResponse = {
      questionID: 'q1',
      answer: {
        value: '*',
        encrypted: true,
        encryptedPortion: '{"v":2}',
      },
      additional: {
        value: '',
        encrypted: false,
      },
    };
    instance.state = {
      ...instance.state,
      detailedQuestionResponses: {
        q1: encryptedResponse,
      },
      detailedSurveyResponses: {
        s1: [
          {
            questionData: { id: 'q1', prompt: 'Question 1', type: 'freeform' },
            responseData: encryptedResponse,
            canDecryptOtherResponses: true,
          },
        ],
      },
    };
    jest.mocked(cryptoFixture(cryptoUtils).decryptSingleField).mockResolvedValue({
      answers: {
        q1: { value: 'clear text answer' },
      },
      additionalComments: {},
      importance: {},
    });

    const didDecrypt = await instance.handleDecryptQuestionAnswer('q1', 'answer', encryptedResponse);

    expect(didDecrypt).toBe(true);
    expect(cryptoUtils.decryptSingleField).toHaveBeenCalled();
    expect(instance.state.detailedQuestionResponses.q1.answer.value).toBe('clear text answer');
    expect(instance.state.detailedQuestionResponses.q1.answer.encrypted).toBe(true);
    expect(instance.state.detailedQuestionResponses.q1.answer.decryptedLocally).toBe(true);
    expect(instance.state.detailedQuestionResponses.q1.answer.encryptedPortion).toBeUndefined();
    expect(instance.state.detailedSurveyResponses.s1[0].responseData.answer.value).toBe('clear text answer');
  });

  it('passes survey binding context when decrypting survey-backed responses', async () => {
    const instance = makeInstance({
      account: '0x00000000000000000000000000000000000000bb',
      provider: 'wagmi',
    });
    const surveyId = `0x${'12'.repeat(32)}`;
    const encryptedResponse = {
      questionID: 'q1',
      answer: {
        value: '*',
        encrypted: true,
        encryptedPortion: '{"v":2}',
      },
      additional: {
        value: '',
        encrypted: false,
      },
    };
    instance.state = {
      ...instance.state,
      detailedQuestionResponses: {
        q1: encryptedResponse,
      },
      detailedSurveyResponses: {
        [surveyId]: [
          {
            questionData: {
              id: 'q1',
              prompt: 'Question 1',
              type: 'freeform',
              associatedSurveyId: surveyId,
            },
            responseData: encryptedResponse,
            canDecryptOtherResponses: true,
          },
        ],
      },
    };
    jest.mocked(cryptoFixture(cryptoUtils).decryptSingleField).mockResolvedValue({
      answers: {
        q1: { value: 'clear text answer' },
      },
      additionalComments: {},
      importance: {},
    });

    await instance.handleDecryptQuestionAnswer('q1', 'answer', encryptedResponse);

    const expectedDecryptSlice: NonNullable<Parameters<typeof cryptoUtils.decryptSingleField>[0]> & {
      conviction: Record<string, unknown>;
    } = {
      answers: {
        q1: {
          value: '*',
          encrypted: true,
          encryptedPortion: '{"v":2}',
        },
      },
      additionalComments: {
        q1: {
          value: '',
          encrypted: false,
        },
      },
      importance: {},
      conviction: {},
    };
    expect(cryptoUtils.decryptSingleField).toHaveBeenCalledWith(
      expectedDecryptSlice,
      'q1',
      'answer',
      expect.objectContaining({
        account: '0x00000000000000000000000000000000000000bb',
        provider: 'wagmi',
        providerKind: 'wagmi',
        chainId: 84532,
        surveyId,
        acceptedSurveyIds: [surveyId, ethers.constants.HashZero],
        lit: null,
        throwOnError: true,
      }),
    );
  });

  it.each(['question', 'survey'])(
    'uses the source %s session when a profile aggregates other sessions',
    async (kind) => {
      const instance = makeInstance({
        account: '0x00000000000000000000000000000000000000bb',
        activeSessionSlug: 'active',
      });
      const sourceConfig = { slug: 'source', corsWorkerUrl: 'https://source.example.org/' };
      instance._getSessionConfigForSlugExact = jest.fn((slug) => (slug === 'source' ? sourceConfig : null));
      const response = { questionID: 'q1', answer: { value: '*', encrypted: true, encryptedPortion: '{"v":2}' } };
      instance.state.questionResponseInfo = kind === 'question' ? [{ id: 'q1', sessionSlug: 'source' }] : [];
      instance.state.surveyResponseInfo = [{ id: 's1', slug: 'source' }];
      instance.state.detailedSurveyResponses = { s1: [{ questionData: { id: 'q1' }, responseData: response }] };
      jest
        .mocked(cryptoFixture(cryptoUtils).decryptSingleField)
        .mockResolvedValue({ answers: { q1: { value: 'clear' } } });
      await instance.handleDecryptQuestionAnswer('q1', 'answer', response);
      expect(cryptoUtils.decryptSingleField).toHaveBeenCalledWith(
        expect.anything(),
        'q1',
        'answer',
        expect.objectContaining({ sessionSlug: 'source', sessionConfig: sourceConfig }),
      );
    },
  );

  it('keeps encrypted response state unchanged when decrypt execution fails', async () => {
    const instance = makeInstance({
      account: '0x00000000000000000000000000000000000000bb',
      provider: 'wagmi',
    });
    const encryptedResponse = {
      questionID: 'q1',
      answer: {
        value: '*',
        encrypted: true,
        encryptedPortion: '{"v":2}',
      },
      additional: {
        value: '',
        encrypted: false,
      },
    };
    instance.state = {
      ...instance.state,
      detailedQuestionResponses: {
        q1: encryptedResponse,
      },
      detailedSurveyResponses: {
        s1: [
          {
            questionData: { id: 'q1', prompt: 'Question 1', type: 'freeform' },
            responseData: encryptedResponse,
            canDecryptOtherResponses: true,
          },
        ],
      },
    };
    jest.mocked(cryptoFixture(cryptoUtils).decryptSingleField).mockRejectedValue(new Error('lit unavailable'));

    const didDecrypt = await instance.handleDecryptQuestionAnswer('q1', 'answer', encryptedResponse);

    expect(didDecrypt).toBe(false);
    expect(cryptoUtils.decryptSingleField).toHaveBeenCalled();
    expect(instance.setState).not.toHaveBeenCalled();
    expect(instance.state.detailedQuestionResponses.q1).toBe(encryptedResponse);
    expect(instance.state.detailedQuestionResponses.q1.answer.encrypted).toBe(true);
    expect(instance.state.detailedSurveyResponses.s1[0].responseData).toBe(encryptedResponse);
  });

  it('keeps duplicated payload strings isolated when decrypting one response', async () => {
    const instance = makeInstance({
      account: '0x00000000000000000000000000000000000000bb',
      provider: 'wagmi',
    });
    const duplicatedPayload = JSON.stringify({
      answer: {
        value: '*',
        encrypted: true,
        encryptedPortion: '{"v":2}',
      },
      additional: {
        value: '',
        encrypted: false,
      },
    });
    const firstResponse = instance.parseCachedResponsePayload(duplicatedPayload);
    const secondResponse = instance.parseCachedResponsePayload(duplicatedPayload);
    expect(firstResponse).not.toBe(secondResponse);
    instance.state = {
      ...instance.state,
      detailedQuestionResponses: {
        q1: firstResponse,
        q2: secondResponse,
      },
      detailedSurveyResponses: {
        s1: [
          {
            questionData: { id: 'q1', prompt: 'Question 1', type: 'freeform' },
            responseData: firstResponse,
            canDecryptOtherResponses: true,
          },
          {
            questionData: { id: 'q2', prompt: 'Question 2', type: 'freeform' },
            responseData: secondResponse,
            canDecryptOtherResponses: true,
          },
        ],
      },
    };
    jest.mocked(cryptoFixture(cryptoUtils).decryptSingleField).mockResolvedValue({
      answers: {
        q1: { value: 'clear text answer' },
      },
      additionalComments: {},
      importance: {},
    });

    const didDecrypt = await instance.handleDecryptQuestionAnswer('q1', 'answer', firstResponse);

    expect(didDecrypt).toBe(true);
    expect(instance.state.detailedQuestionResponses.q1.answer.value).toBe('clear text answer');
    expect(instance.state.detailedQuestionResponses.q2.answer.value).toBe('*');
    expect(instance.state.detailedQuestionResponses.q2.answer.encrypted).toBe(true);
    expect(instance.state.detailedSurveyResponses.s1[1].responseData.answer.value).toBe('*');
  });

  it.each(['revision', 'profile', 'viewer', 'session', 'unmount', 'generation'])(
    'ignores a pending decrypt after its %s changes',
    async (change) => {
      const instance = makeInstance({ account: '0x00000000000000000000000000000000000000bb' });
      const response = {
        questionID: 'q1',
        storageRef: { backend: 'cloudflare', id: 'cf_old' },
        answer: { value: '*', encrypted: true, encryptedPortion: '{"v":2}' },
      };
      instance.state.questionResponseInfo = [{ id: 'q1', sessionSlug: 'source' }];
      instance.state.detailedQuestionResponses = { q1: response };
      let finish:
        ((value: Awaited<ReturnType<ReturnType<typeof cryptoFixture>['decryptSingleField']>>) => void) | undefined;
      jest.mocked(cryptoFixture(cryptoUtils).decryptSingleField).mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const pending = instance.handleDecryptQuestionAnswer('q1', 'answer', response);
      if (change === 'revision')
        instance.state.detailedQuestionResponses = {
          q1: {
            ...response,
            storageRef: { backend: 'cloudflare', id: 'cf_new' },
            answer: { value: 'new revision' },
          },
        };
      if (change === 'profile')
        instance.props = { ...instance.props, viewAddress: '0x00000000000000000000000000000000000000cc' };
      if (change === 'viewer')
        instance.props = { ...instance.props, account: '0x00000000000000000000000000000000000000cc' };
      if (change === 'session') instance.state.questionResponseInfo = [{ id: 'q1', sessionSlug: 'another' }];
      if (change === 'unmount') instance._isMounted = false;
      if (change === 'generation') instance._resetResponseGateAccess();
      const current = instance.state.detailedQuestionResponses.q1;
      presentFixture<(value: Awaited<ReturnType<ReturnType<typeof cryptoFixture>['decryptSingleField']>>) => void>(
        finish,
      )({ answers: { q1: { value: 'old decrypted answer' } } });
      await expect(pending).resolves.toBe(false);
      expect(instance.state.detailedQuestionResponses.q1).toBe(current);
    },
  );

  it('still applies a decrypt when a refreshed response has the same immutable identity', async () => {
    const instance = makeInstance({ account: '0x00000000000000000000000000000000000000bb' });
    const response = {
      questionID: 'q1',
      arweaveTxId: 'immutable-fixture',
      answer: { value: '*', encrypted: true, encryptedPortion: '{"v":2}' },
    };
    instance.state.detailedQuestionResponses = { q1: response };
    let finish:
      ((value: Awaited<ReturnType<ReturnType<typeof cryptoFixture>['decryptSingleField']>>) => void) | undefined;
    jest.mocked(cryptoFixture(cryptoUtils).decryptSingleField).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = instance.handleDecryptQuestionAnswer('q1', 'answer', response);
    instance.state.detailedQuestionResponses = { q1: { ...response } };
    presentFixture<(value: Awaited<ReturnType<ReturnType<typeof cryptoFixture>['decryptSingleField']>>) => void>(
      finish,
    )({ answers: { q1: { value: 'clear answer' } } });
    await expect(pending).resolves.toBe(true);
    expect(instance.state.detailedQuestionResponses.q1.answer.value).toBe('clear answer');
  });

  it('clones __proto__ payload keys as data without mutating object prototype', () => {
    const instance = makeInstance();
    const payload = '{"__proto__":{"polluted":"yes"},"answer":{"value":"safe"}}';

    const parsed = instance.parseCachedResponsePayload(payload);

    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(true);
    expect(readCacheFixture(parsed, ['__proto__'])).toEqual({ polluted: 'yes' });
    expect(readCacheFixture(parsed, ['answer', 'value'])).toBe('safe');
    expect(readCacheFixture(parsed, ['polluted'])).toBeUndefined();
  });
});
