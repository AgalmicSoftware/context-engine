import { toStr } from '../../utilities/shared/primitives.js';
import { tr } from '../../utilities/i18n/translate';
import { CLOUDFLARE_MISSING_HANDLER_ERROR, DEPLOY_HELPER_BUNDLE_FETCH_ERROR } from './sessionWizardPublishFlow';

type SessionWizardDeployRecord = Record<string, unknown>;
type ResolveSessionWizardDeployStatusDisplayStateArgs = {
  deployInFlight?: unknown;
  deployStatus?: unknown;
  deployVerifiedInUi?: unknown;
  workerCanonicalPublishCompleted?: unknown;
};
export type SessionWizardDeployStatusDisplayState = {
  deployButtonDisabled: boolean;
  deployStatusText: string;
  isError: boolean;
};

const asDeployRecord = (value: unknown): SessionWizardDeployRecord =>
  value !== null && typeof value === 'object' ? (value as SessionWizardDeployRecord) : {};

const resolveCurrentOrigin = (value: unknown = undefined): string => {
  const override = toStr(value).trim();
  if (override) return override;
  return typeof window !== 'undefined' && window.location ? toStr(window.location.origin).trim() : '';
};

export const buildSessionWizardDeployHelperCorsMessage = ({
  helperBase,
  detail = '',
  currentOrigin,
}: {
  helperBase?: unknown;
  detail?: unknown;
  currentOrigin?: unknown;
} = {}): string => {
  const origin = resolveCurrentOrigin(currentOrigin) || '<current-origin>';
  const helper = toStr(helperBase).trim() || 'deploy-helper';
  return detail
    ? tr(
        'Deploy-helper rejected browser origin {origin} ({detail}). Add this origin to the deploy-helper allowlist at {helper} and retry.',
        { origin, detail: toStr(detail).trim(), helper },
      )
    : tr(
        'Deploy-helper rejected browser origin {origin}. Add this origin to the deploy-helper allowlist at {helper} and retry.',
        { origin, helper },
      );
};

export const buildSessionWizardDeployHelperWorkersDevStatusMessage = (deployResponse: unknown = {}): string => {
  const response = asDeployRecord(deployResponse);
  const subdomain = toStr(response?.subdomain).trim();
  const subdomainStatus = toStr(response?.subdomainStatus).trim();
  const subdomainError = toStr(response?.subdomainError).trim();
  const scriptSubdomainError = toStr(response?.scriptSubdomainError).trim();
  const hasAccountSignal =
    subdomain ||
    subdomainStatus ||
    subdomainError ||
    Object.prototype.hasOwnProperty.call(response, 'subdomainEnabled');
  const hasScriptSignal =
    scriptSubdomainError || Object.prototype.hasOwnProperty.call(response, 'scriptSubdomainEnabled');
  if (!hasAccountSignal && !hasScriptSignal) return '';

  // {status} is Cloudflare's own word for the subdomain (such as "active"), shown as received.
  let accountSummary = '';
  if (subdomainError) {
    accountSummary = subdomain
      ? tr('account issue ({subdomain}): {error}', { subdomain, error: subdomainError })
      : tr('account issue: {error}', { error: subdomainError });
  } else if (subdomainStatus) {
    accountSummary = subdomain
      ? tr('account {status} ({subdomain})', { status: subdomainStatus, subdomain })
      : tr('account {status}', { status: subdomainStatus });
  } else if (subdomain) {
    accountSummary = tr('account ready ({subdomain})', { subdomain });
  }

  let scriptSummary = '';
  if (scriptSubdomainError) {
    scriptSummary = tr('script issue: {error}', { error: scriptSubdomainError });
  } else if (response?.scriptSubdomainEnabled === true) {
    scriptSummary = tr('script enabled');
  } else if (
    Object.prototype.hasOwnProperty.call(response, 'scriptSubdomainEnabled') &&
    (subdomain || toStr(response?.workerUrl).trim())
  ) {
    scriptSummary = tr('script not confirmed');
  }

  const summary = [accountSummary, scriptSummary].filter(Boolean).join('; ');
  return summary ? tr('workers.dev status: {summary}.', { summary }) : '';
};

export const withSessionWizardDeployHelperWorkersDevStatus = (message = '', deployResponse: unknown = {}): string => {
  const base = toStr(message).trim();
  const workersDevStatus = buildSessionWizardDeployHelperWorkersDevStatusMessage(deployResponse);
  if (!workersDevStatus) return base;
  return base ? `${base} ${workersDevStatus}` : workersDevStatus;
};

// Keep the helper's full diagnostics in Hosting. Only a known token error
// should suggest changing the token or be cleared when it changes.
export const cloudflareTokenHint = (status: string): string => {
  if (/^No accounts found for token\b/i.test(status)) {
    return tr('This token can’t access any Cloudflare accounts. Create a token for your hosting account.');
  }
  if (/^Multiple accounts are available for this token\b/i.test(status)) {
    return tr('Choose just one account when you create the Cloudflare token.');
  }
  if (/^(Invalid API Token|Authentication error|Invalid access token)\.?$/i.test(status)) {
    return tr(
      'Check that your Cloudflare token is current and has Edit access to Workers Scripts and Workers KV Storage.',
    );
  }
  return '';
};

export const resolveSessionWizardDeployStatusDisplayState = ({
  deployInFlight = false,
  deployStatus = '',
  deployVerifiedInUi = false,
  workerCanonicalPublishCompleted = false,
}: ResolveSessionWizardDeployStatusDisplayStateArgs = {}): SessionWizardDeployStatusDisplayState => {
  const deployStatusText = toStr(deployStatus);
  const deployStatusLower = deployStatusText.toLowerCase();
  return {
    deployButtonDisabled: !!deployInFlight || !!workerCanonicalPublishCompleted,
    deployStatusText,
    // Finds the English 'Worker deployed.' the success statuses start with, so they stay untranslated.
    isError:
      !!deployStatusText && !deployInFlight && !deployVerifiedInUi && !deployStatusLower.includes('worker deployed'),
  };
};

export const formatSessionWizardDeployBundleDiagnostics = (bundleDiagnostics: unknown = {}): string => {
  const diagnostics = asDeployRecord(bundleDiagnostics);
  const sha256 = toStr(diagnostics?.sha256).trim();
  const parts = [
    `source=${toStr(diagnostics?.source).trim() || 'unknown'}`,
    `len=${Number(diagnostics?.length || 0) || 0}`,
    `sha256=${sha256 ? sha256.slice(0, 16) : 'n/a'}`,
    `export=${diagnostics?.hasAnyExport === true ? '1' : '0'}`,
    `default=${diagnostics?.hasExportDefault === true ? '1' : '0'}`,
    `namedDefault=${diagnostics?.hasNamedDefaultExport === true ? '1' : '0'}`,
    `fetch=${diagnostics?.hasFetchHandler === true ? '1' : '0'}`,
    `swFetch=${diagnostics?.hasServiceWorkerFetch === true ? '1' : '0'}`,
  ];
  return parts.join(' ');
};

const RETAINED_KV_CLEANUP_STATUSES = new Set([
  'retained-live-worker',
  'retained-upload-pending',
  'retained-pre-existing',
  'retained-config-propagation-pending',
]);

const WORKER_MAY_STILL_OWN_KV_STATUSES = new Set([
  'preserved-existing',
  'retained-pre-existing',
  'retained-config-propagation-pending',
  'ownership-changed',
  'ownership-unverified',
]);

const buildRetainedKvGuidance = ({
  kvNamespaceId,
  kvCleanupStatus,
}: {
  kvNamespaceId: string;
  kvCleanupStatus: string;
}): string => {
  if (kvCleanupStatus === 'retained-upload-pending') {
    return tr(
      'KV namespace {kvNamespaceId} was retained for safe deployment retry. Retry normally so Context Engine can recover the same deployment. Do not delete the namespace while recovery is pending.',
      { kvNamespaceId },
    );
  }
  if (kvCleanupStatus === 'retained-pre-existing') {
    return tr(
      'KV namespace {kvNamespaceId} belongs to the existing deployment and was retained. Retry normally or inspect its Worker binding in Cloudflare. Do not delete the namespace before ownership is verified.',
      { kvNamespaceId },
    );
  }
  if (kvCleanupStatus === 'retained-config-propagation-pending') {
    return tr(
      'KV namespace {kvNamespaceId} remains bound while worker config propagation completes. Retry normally so Context Engine can finish verification. Do not delete the namespace.',
      { kvNamespaceId },
    );
  }
  return tr(
    'KV namespace {kvNamespaceId} was retained because it remains or may remain bound to the live worker. Do not delete it before recovery or ownership verification.',
    { kvNamespaceId },
  );
};

export const formatSessionWizardDeployOrphanResources = (value: unknown = {}): string => {
  const resources = asDeployRecord(value);
  const workerName = toStr(resources?.workerName).trim();
  const kvNamespaceId = toStr(resources?.kvNamespaceId).trim();
  const kvCleanupStatus = toStr(resources?.kvCleanupStatus).trim();
  const workerCleanupStatus = toStr(resources?.workerCleanupStatus).trim();
  const workerMayStillOwnKv = WORKER_MAY_STILL_OWN_KV_STATUSES.has(workerCleanupStatus);
  const retainedKv =
    !!kvNamespaceId && (RETAINED_KV_CLEANUP_STATUSES.has(kvCleanupStatus) || (!kvCleanupStatus && workerMayStillOwnKv));
  const removeWorker = !!workerName && workerCleanupStatus === 'owned-delete-failed';
  const removeKv = !!kvNamespaceId && !retainedKv;
  const cleanupInstruction =
    removeWorker && removeKv
      ? tr(
          'Cleanup incomplete: remove worker {workerName} and KV namespace {kvNamespaceId} in Cloudflare before retrying.',
          { workerName, kvNamespaceId },
        )
      : removeWorker
        ? tr('Cleanup incomplete: remove worker {workerName} in Cloudflare before retrying.', { workerName })
        : removeKv
          ? tr('Cleanup incomplete: remove KV namespace {kvNamespaceId} in Cloudflare before retrying.', {
              kvNamespaceId,
            })
          : '';
  const ownershipNote =
    workerCleanupStatus === 'preserved-existing'
      ? tr('The pre-existing worker was preserved.')
      : workerCleanupStatus === 'retained-pre-existing'
        ? tr('The existing worker and deployment state were preserved.')
        : workerCleanupStatus === 'retained-config-propagation-pending'
          ? tr('Worker config propagation is still pending; the deployment was preserved for recovery.')
          : workerCleanupStatus === 'ownership-changed'
            ? tr('A newer or foreign worker deployment was detected and preserved.')
            : workerCleanupStatus === 'ownership-unverified'
              ? tr('Worker ownership could not be verified, so no worker deletion was attempted.')
              : '';
  const retainedKvNote = retainedKv ? buildRetainedKvGuidance({ kvNamespaceId, kvCleanupStatus }) : '';
  // Each note is its own sentence, appended to the deploy error after a space.
  return [cleanupInstruction, ownershipNote, retainedKvNote].map((note) => (note ? ` ${note}` : '')).join('');
};

// The sponsoring Worker refuses a grant, before using it, when no Worker
// release is configured on it (its bundle and manifest URL variables).
const SPONSOR_RELEASE_NOT_CONFIGURED_PATTERN =
  /^Sponsored deploys need [A-Z0-9_]+ and [A-Z0-9_]+ on the sponsoring Worker\.?$/;
// A sponsoring Worker running code older than 0.6.8 deploys the bundle the
// request names, else its own WORKER_BUNDLE_URL. With neither it deploys
// nothing but keeps the grant reserved for that exact request, so only the
// same request can retry it; its wording tells the redeemer to pass a bundle.
const OLDER_SPONSOR_WITHOUT_BUNDLE_PATTERN = /^Missing bundleText or bundleUrl\b/;
// Deploy helpers older than 0.7.0, including the one self-hosted builds pin,
// refuse the participant test-ETH grant before deploying anything. A sponsoring
// Worker has already reserved its grant for that exact request by then.
const OLDER_HELPER_PARTICIPANT_SCOPE_PATTERN =
  /^Worker-canonical authority participantScopes contains an unsupported scope\.?$/;

export const describeSessionWizardSponsoredDeployFailure = ({
  status,
  error,
}: {
  status: number;
  error?: unknown;
}): string => {
  const message = toStr(error).trim();
  // The patterns match the sponsoring Worker's English error; only the advice added to it is translated.
  if (status === 400 && SPONSOR_RELEASE_NOT_CONFIGURED_PATTERN.test(message)) {
    return tr('{error} Your deploy grant was not used. It will work once the sponsor sets these on their Worker.', {
      error: message,
    });
  }
  if (status === 400 && OLDER_SPONSOR_WITHOUT_BUNDLE_PATTERN.test(message)) {
    return tr(
      'The sponsoring Worker has no Worker release to deploy, so nothing was deployed. The grant now only works for this exact request: retry this same draft here once the sponsor sets WORKER_BUNDLE_URL on that Worker. If the sponsor updates its Worker code instead, ask for a new deploy grant.',
    );
  }
  if (status === 400 && OLDER_HELPER_PARTICIPANT_SCOPE_PATTERN.test(message)) {
    return tr(
      'The sponsoring Worker predates participant test ETH, so nothing was deployed. The grant now only works for this exact request: retry this same draft once the sponsor updates that Worker to 0.7.0 or later. To deploy without test ETH instead, ask for a new deploy grant.',
    );
  }
  return message || tr('Worker deploy failed ({status}).', { status });
};

export const normalizeSessionWizardDeployErrorMessage = ({
  err,
  helperBase,
  currentOrigin,
}: {
  err?: unknown;
  helperBase?: unknown;
  currentOrigin?: unknown;
} = {}): string => {
  const error = asDeployRecord(err);
  const raw = toStr(error?.message || (typeof err === 'string' || typeof err === 'number' ? err : '')).trim();
  const lowered = raw.toLowerCase();
  const statusCode = Number(error?.statusCode || 0);
  const responseError = toStr(error?.responseError).trim();
  const responseLower = responseError.toLowerCase();
  const isTerminalDeploymentConflict =
    error?.responseDeploymentRequestConflict === true && error?.responseDeploymentRequestTerminal === true;
  const bundleDiagnostics = error?.responseBundleDiagnostics;
  const diagnosticsSummary = bundleDiagnostics ? formatSessionWizardDeployBundleDiagnostics(bundleDiagnostics) : '';
  const orphanResourcesSummary = formatSessionWizardDeployOrphanResources(error?.responseOrphanResources);
  const withOrphanResources = (message: string): string => `${message}${orphanResourcesSummary}`;

  // After a successful deploy, verification talks to the session Worker, so
  // none of the deploy-helper hints below apply to its message.
  if (error?.sessionWorkerVerificationFailure === true && raw) return raw;

  if ((statusCode === 403 && responseLower.includes('origin')) || responseLower.includes('origin not allowed')) {
    return withOrphanResources(
      buildSessionWizardDeployHelperCorsMessage({
        helperBase,
        // i18n-ignore: stands in for the deploy helper's own English error, shown as received
        detail: responseError || 'Origin not allowed',
        currentOrigin,
      }),
    );
  }
  if (lowered.includes('origin not allowed')) {
    return withOrphanResources(
      buildSessionWizardDeployHelperCorsMessage({
        helperBase,
        detail: raw,
        currentOrigin,
      }),
    );
  }
  if (lowered.includes(DEPLOY_HELPER_BUNDLE_FETCH_ERROR) || responseLower.includes(DEPLOY_HELPER_BUNDLE_FETCH_ERROR)) {
    return withOrphanResources(raw || responseError);
  }
  if (lowered.includes('failed to fetch') || lowered.includes('networkerror')) {
    const helper = toStr(helperBase).trim() || 'deploy-helper';
    const origin = resolveCurrentOrigin(currentOrigin) || '<current-origin>';
    return withOrphanResources(
      tr(
        'Deploy request could not reach {helper}. This is usually CORS or helper availability; ensure {origin} is allowed and retry.',
        { helper, origin },
      ),
    );
  }
  if (
    (lowered.includes(CLOUDFLARE_MISSING_HANDLER_ERROR) || responseLower.includes(CLOUDFLARE_MISSING_HANDLER_ERROR)) &&
    diagnosticsSummary
  ) {
    const base = raw || responseError || tr('Worker deploy failed.');
    return withOrphanResources(
      `${base} ${tr('Bundle diagnostics: {diagnostics}', { diagnostics: diagnosticsSummary })}`,
    );
  }
  if (isTerminalDeploymentConflict) {
    const base = raw || responseError || tr('This deployment attempt cannot be reused.');
    return withOrphanResources(
      `${base} ${tr('Review the account and session details, then click Deploy worker again to start a fresh deployment attempt.')}`,
    );
  }
  // Sponsored failures arrive already described; this advice fits direct deploys,
  // whose next attempt is a fresh request.
  if (OLDER_HELPER_PARTICIPANT_SCOPE_PATTERN.test(raw)) {
    return withOrphanResources(
      `${raw} ${tr('This deploy helper predates participant test ETH. Turn off "Send participants test ETH for gas", or deploy with a 0.7.0 or later deploy helper and Session Worker.')}`,
    );
  }
  if (raw) return withOrphanResources(raw);
  if (statusCode > 0) return withOrphanResources(tr('Worker deploy failed ({status}).', { status: statusCode }));
  return withOrphanResources(tr('Worker deploy failed.'));
};
