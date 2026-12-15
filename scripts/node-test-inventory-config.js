'use strict';

const ROOT_NODE_TEST_FILES = Object.freeze([
  'tests/root/agentFidelity.test.mjs',
  'tests/root/agentParticipant.worker.test.mjs',
  'tests/root/agentAnalysisCard.worker.test.mjs',
  'tests/root/agentPrivateSessionReads.worker.test.mjs',
  'tests/root/agentSignInLink.worker.test.mjs',
  'tests/root/analysisCardPicture.test.mjs',
  'tests/root/analysisCardSaved.test.mjs',
  'tests/root/canonicalJson.test.mjs',
  'tests/root/contextCards.test.mjs',
  'tests/root/contextOfficeText.test.mjs',
  'tests/root/sessionAgent.test.mjs',
  'tests/root/linkPayload.test.mjs',
  'tests/root/protectedResponses.worker.test.mjs',
  'tests/root/townAnswersManualInput.worker.test.mjs',
  'tests/root/questionId.test.mjs',
  'tests/root/sessionContext.test.mjs',
  'tests/root/sessionContextText.test.mjs',
  'tests/root/sessionDirectory.test.mjs',
  'tests/root/sessionTemplate.test.mjs',
  'tests/root/sessionTemplateLink.test.mjs',
  'tests/root/testEthOffer.test.mjs',
  'tests/root/workerGroupJoin.test.mjs',
  'tests/root/arweave-metadata-uri.test.js',
  'tests/root/client.package.test.js',
  'tests/root/deployHelperOrigins.test.mjs',
  'tests/root/e2eTestIds.compat.test.js',
  'tests/root/rpcDefaults.compat.test.js',
  'tests/root/sessionCorsWorker.faucet-proof.test.mjs',
  'workers/shared/deployHelperEndpointConfig.test.mjs',
  'workers/shared/workerConfigModeValidation.test.mjs',
]);

// These tests belong to private E2E surfaces that are stripped from public
// release copies. The normal checkout runs them when present without making
// their absence a public test-inventory failure.
const ROOT_OPTIONAL_NODE_TEST_FILES = Object.freeze([
  'scripts/e2e/cloudflare/session-worker-ui.test.js',
  'scripts/e2e/cloudflare/worker-login-result.test.js',
]);

const ROOT_JEST_TEST_FILES = Object.freeze([
  'tests/root/agentParticipant.hydration.test.js',
  'tests/root/agentParticipant.registryHydration.test.js',
  'tests/root/deployHelper.worker.test.js',
  'tests/root/sessionCorsWorker.admin.test.js',
  'tests/root/sessionCorsWorker.arweave.test.js',
  'tests/root/sessionCorsWorker.auth.test.js',
  'tests/root/sessionCorsWorker.authenticatedActions.test.js',
  'tests/root/sessionCorsWorker.authenticatedRoutes.test.js',
  'tests/root/sessionCorsWorker.gates.test.js',
  'tests/root/sessionCorsWorker.health.test.js',
  'tests/root/workerPreviousRelease.compat.test.mjs',
  'tests/root/workerWayBack.compat.test.mjs',
]);

const ROOT_LOCAL_CHAIN_TEST_FILES = Object.freeze([
  'tests/root/contractScripts.surveys-sbt.test.js',
]);

const ROOT_PRIVATE_STRIPPED_TEST_FILE_RE = /^tests\/root\/[^/]+\.private\.test\.(?:c?js|mjs)$/;

const ROOT_TEST_FILES = Object.freeze([
  ...ROOT_NODE_TEST_FILES,
  ...ROOT_JEST_TEST_FILES,
  ...ROOT_LOCAL_CHAIN_TEST_FILES,
]);

module.exports = {
  ROOT_JEST_TEST_FILES,
  ROOT_LOCAL_CHAIN_TEST_FILES,
  ROOT_NODE_TEST_FILES,
  ROOT_OPTIONAL_NODE_TEST_FILES,
  ROOT_PRIVATE_STRIPPED_TEST_FILE_RE,
  ROOT_TEST_FILES,
};
