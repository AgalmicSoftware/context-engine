// SPDX-License-Identifier: MPL-2.0

import { sessionAnswersRequireLogin } from '../session/sessionCapabilityProjection';
import { getWorkerSessionToken } from './workerAuth.js';

/**
 * Before a press loads a session's answers again. The page loads them by itself without asking for the passkey,
 * so a session whose answers only signed-in people may read can't load them until someone signs in to it: the
 * press does that first, and may ask.
 */
export const signInToLoadAnswers = async (sessionSlug: string, sessionConfig: unknown): Promise<void> => {
  if (sessionAnswersRequireLogin(sessionConfig)) await getWorkerSessionToken({ sessionSlug, sessionConfig });
};
