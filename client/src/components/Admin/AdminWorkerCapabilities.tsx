import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import CETooltip from '../Shared/CETooltip';
import { buildCloudflareWorkerKeyTemplateUrl } from '../Sessions/cloudflareTokenTemplate';
import {
  KNOWN_WORKER_FEATURES,
  readWorkerCapabilities,
  type WorkerCapabilities,
} from '../../utilities/worker/workerCapabilities';
import {
  planWorkerUpdate,
  WORKER_SELF_UPDATE_FEATURE,
  type WorkerReleaseTarget,
} from '../../domains/worker/workerUpdatePlan';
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
const appRelease = (): string => (typeof __CE_APP_RELEASE__ === 'string' ? __CE_APP_RELEASE__ : '');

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
};

const AdminWorkerCapabilities = ({ workerUrl, sessionSlug, canAdminWorker = false, postSignedRequest }: Props) => {
  const [result, setResult] = useState<{ target: string; capabilities: WorkerCapabilities } | null>(null);
  const [dialog, setDialog] = useState<{ direction: 'update' | 'back'; target: WorkerReleaseTarget } | null>(null);
  // What an update in this visit left the Worker running; the capabilities read is cached for minutes.
  const [updated, setUpdated] = useState<{ target: string; release: string; bundle: string } | null>(null);
  const target = JSON.stringify([workerUrl, sessionSlug]);
  useEffect(() => {
    let active = true;
    if (workerUrl)
      void readWorkerCapabilities(workerUrl, sessionSlug).then((capabilities) => {
        if (active) setResult({ target, capabilities });
      });
    return () => {
      active = false;
    };
  }, [workerUrl, sessionSlug, target]);
  if (!workerUrl) return null;
  const read = result?.target === target ? result.capabilities : null;
  const capabilities = read && updated?.target === target ? { ...read, ...updated } : read;
  const plan =
    capabilities && !capabilities.unavailable
      ? planWorkerUpdate({ workerRelease: capabilities.release || '', appRelease: appRelease() })
      : null;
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
      {canAdminWorker && updatesItself && (
        <p className={styles.inlineResourceStatus}>
          <a href={buildCloudflareWorkerKeyTemplateUrl({ workerName })} target="_blank" rel="noreferrer">
            {tr('Create a Cloudflare key for someone else')}
          </a>{' '}
          <FontAwesomeIcon
            icon={faExclamationTriangle}
            id="ce-admin-worker-key-warning"
            tabIndex={0}
            style={{ color: 'var(--ce-status-danger)' }}
            aria-label={tr('Warning')}
          />
          <CETooltip
            placement="right"
            trigger="hover focus click"
            target="ce-admin-worker-key-warning"
            className={styles.tooltipBubble}
          >
            {workerName
              ? tr(
                  'This gives someone else access to your Cloudflare account. On Cloudflare’s form, limit the key to this session’s Worker: under Resources choose Specified Workers and pick {worker}. Send the key privately, and delete it in Cloudflare when it is no longer needed.',
                  { worker: workerName },
                )
              : tr(
                  'This gives someone else access to your Cloudflare account. On Cloudflare’s form, limit the key to this session’s Worker: under Resources choose Specified Workers and pick it. Send the key privately, and delete it in Cloudflare when it is no longer needed.',
                )}
          </CETooltip>
        </p>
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
              if (done) setUpdated({ target, ...done });
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
export default AdminWorkerCapabilities;
