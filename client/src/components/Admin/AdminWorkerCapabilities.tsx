import { lazy, Suspense, useState } from 'react';
import { Button } from 'reactstrap';
import { buildCloudflareWorkerKeyTemplateUrl } from '../Sessions/cloudflareTokenTemplate';
import { KNOWN_WORKER_FEATURES } from '../../utilities/worker/workerCapabilities';
import { WORKER_SELF_UPDATE_FEATURE, type WorkerReleaseTarget } from '../../domains/worker/workerUpdatePlan';
import { useWorkerRelease, type WorkerUpdated } from './useWorkerRelease';
import styles from './AdminPage.module.scss';
import { tr } from '../../utilities/i18n/translate';

const AdminWorkerUpgradeDialog = lazy(() => import('./AdminWorkerUpgradeDialog'));
// The script name of a workers.dev address; empty for a Worker on another host.
const workerNameOf = (workerUrl: string): string => {
  try {
    const labels = new URL(workerUrl).hostname.split('.');
    return labels.length === 4 && labels.slice(2).join('.') === 'workers.dev' ? labels[0] : '';
  } catch {
    return '';
  }
};

type Props = {
  workerUrl: string;
  sessionSlug: string;
  /** With these two, an admin is offered the update this site can make. */
  canAdminWorker?: boolean;
  postSignedRequest?: (args: {
    action: string;
    path: string;
    body: Record<string, unknown>;
  }) => Promise<{ data?: unknown }>;
  /** Told what an update made here left the Worker running. */
  onUpdated?: (done: WorkerUpdated) => void;
};

const AdminWorkerCapabilities = ({
  workerUrl,
  sessionSlug,
  canAdminWorker = false,
  postSignedRequest,
  onUpdated,
}: Props) => {
  const [dialog, setDialog] = useState<{ direction: 'update' | 'back'; target: WorkerReleaseTarget } | null>(null);
  const { capabilities, plan, noteUpdated } = useWorkerRelease(workerUrl, sessionSlug);
  if (!workerUrl) return null;
  const updatesItself = !!capabilities?.features.includes(WORKER_SELF_UPDATE_FEATURE);
  const workerName = workerNameOf(workerUrl);
  // The Worker finds its own script by its workers.dev name; on another address it cannot be updated from here.
  const mayUpdate = canAdminWorker && !!postSignedRequest && updatesItself && !!workerName;
  return (
    <div className={styles.inlineResourceCard} data-testid="ce-admin-worker-capabilities">
      <div className={styles.inlineResourceBalance}>{tr('Worker version')}</div>
      {!capabilities ? (
        <p className={styles.inlineResourceStatus}>{tr('Checking Worker capabilities…')}</p>
      ) : capabilities.unavailable ? (
        <p className={styles.inlineResourceStatus}>
          {tr('Worker capabilities are temporarily unavailable. Try again.')}
        </p>
      ) : (
        <>
          <p className={styles.inlineResourceStatus}>
            {tr('API version: {version}', { version: capabilities.apiVersion ?? tr('Unknown') })}
          </p>
          <p className={styles.inlineResourceStatus}>
            {tr('Release: {release}', { release: capabilities.release || tr('Not reported') })}
          </p>
          <p className={styles.inlineResourceStatus} style={{ overflowWrap: 'anywhere' }}>
            {tr('Bundle: {bundle}', { bundle: capabilities.bundle || tr('Not reported') })}
          </p>
          {plan?.update && (
            <p className={styles.inlineResourceStatus}>
              {updatesItself
                ? tr('Release {release} is available.', { release: plan.update.release })
                : tr(
                    'Release {release} is available. This Worker cannot update itself yet: update it once another way, and later updates can be made here.',
                    { release: plan.update.release },
                  )}
            </p>
          )}
          {mayUpdate && plan?.update && (
            <Button
              type="button"
              className={styles.actionButton}
              onClick={() => setDialog({ direction: 'update', target: plan.update! })}
            >
              {tr('Update Worker…')}
            </Button>
          )}
          {mayUpdate && plan?.back && (
            <Button
              type="button"
              className={styles.actionButton}
              onClick={() => setDialog({ direction: 'back', target: plan.back! })}
            >
              {tr('Go back to {release}…', { release: plan.back.release })}
            </Button>
          )}
          {(capabilities.legacy ||
            KNOWN_WORKER_FEATURES.some((feature) => !capabilities.features.includes(feature))) && (
            <p className={styles.inlineResourceStatus}>
              {tr(
                'Upgrade recommended. This Worker does not advertise all features used by this client. Update the session Worker to enable safe admin corrections and the latest recovery tools.',
              )}
            </p>
          )}
        </>
      )}
      {canAdminWorker && workerName && (
        <details className={styles.workerTokens}>
          <summary>{tr('Share Cloudflare access')}</summary>
          <p className={styles.inlineResourceStatus}>
            {tr('In Cloudflare choose Specified Workers, select only {worker} and set the token to expire in 7 days.', {
              worker: workerName,
            })}
          </p>
          <div>
            <a
              href={buildCloudflareWorkerKeyTemplateUrl({ workerName, access: 'view' })}
              target="_blank"
              rel="noreferrer"
            >
              {tr('Create view-only token')}
            </a>
            <span>{tr('Choose Metadata Read-Only to check the deployment and logs.')}</span>
          </div>
          <div>
            <a
              href={buildCloudflareWorkerKeyTemplateUrl({ workerName, access: 'edit' })}
              target="_blank"
              rel="noreferrer"
            >
              {tr('Create edit token')}
            </a>
            <span>{tr('Choose Editor only for someone you trust to change the Worker.')}</span>
          </div>
        </details>
      )}
      {dialog && plan && postSignedRequest && (
        <Suspense fallback={null}>
          <AdminWorkerUpgradeDialog
            workerUrl={workerUrl}
            sessionSlug={sessionSlug}
            target={dialog.target}
            direction={dialog.direction}
            fromBundle={capabilities?.bundle || ''}
            changes={plan.changes}
            earlier={plan.earlier}
            postSignedRequest={postSignedRequest}
            onClose={(done) => {
              setDialog(null);
              if (!done) return;
              noteUpdated(done);
              onUpdated?.(done);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
export default AdminWorkerCapabilities;
