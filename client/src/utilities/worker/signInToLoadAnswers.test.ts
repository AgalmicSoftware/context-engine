// SPDX-License-Identifier: MPL-2.0

import { signInToLoadAnswers } from './signInToLoadAnswers';
import { getWorkerSessionToken } from './workerAuth.js';
import { sessionAnswersRequireLogin } from '../session/sessionCapabilityProjection';

jest.mock('./workerAuth.js', () => ({ getWorkerSessionToken: jest.fn(async () => 'token') }));
jest.mock('../session/sessionCapabilityProjection', () => ({ sessionAnswersRequireLogin: jest.fn() }));

describe('signInToLoadAnswers', () => {
  it('signs in first, and may ask, where only signed-in people may read the answers', async () => {
    jest.mocked(sessionAnswersRequireLogin).mockReturnValue(true);
    await signInToLoadAnswers('demo', { slug: 'demo' });
    expect(getWorkerSessionToken).toHaveBeenCalledWith({ sessionSlug: 'demo', sessionConfig: { slug: 'demo' } });
  });

  it('asks for nothing where anyone may read them', async () => {
    jest.mocked(sessionAnswersRequireLogin).mockReturnValue(false);
    jest.mocked(getWorkerSessionToken).mockClear();
    await signInToLoadAnswers('demo', { slug: 'demo' });
    expect(getWorkerSessionToken).not.toHaveBeenCalled();
  });

  it('passes a declined sign-in on, so the load is not tried again for nothing', async () => {
    jest.mocked(sessionAnswersRequireLogin).mockReturnValue(true);
    jest.mocked(getWorkerSessionToken).mockRejectedValueOnce(new Error('cancelled'));
    await expect(signInToLoadAnswers('demo', {})).rejects.toThrow('cancelled');
  });
});
