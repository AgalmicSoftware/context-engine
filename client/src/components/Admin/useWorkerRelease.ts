import { useEffect, useState } from 'react';
import { readWorkerCapabilities, type WorkerCapabilities } from '../../utilities/worker/workerCapabilities';
import { planWorkerUpdate, type WorkerUpdatePlan } from '../../domains/worker/workerUpdatePlan';

const appRelease = (): string => (typeof __CE_APP_RELEASE__ === 'string' ? __CE_APP_RELEASE__ : '');

export type WorkerUpdated = { release: string; bundle: string };

/** What a session's Worker runs, and the update this site can make to it. The read is cached for minutes. */
export const useWorkerRelease = (
  workerUrl: string,
  sessionSlug: string,
): {
  capabilities: WorkerCapabilities | null;
  plan: WorkerUpdatePlan | null;
  /** What an update in this visit left the Worker running, since the cached read still names the old release. */
  noteUpdated: (done: WorkerUpdated) => void;
} => {
  const [result, setResult] = useState<{ target: string; capabilities: WorkerCapabilities } | null>(null);
  const [updated, setUpdated] = useState<({ target: string } & WorkerUpdated) | null>(null);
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
  const read = result?.target === target ? result.capabilities : null;
  const capabilities =
    read && updated?.target === target ? { ...read, release: updated.release, bundle: updated.bundle } : read;
  const plan =
    capabilities && !capabilities.unavailable
      ? planWorkerUpdate({ workerRelease: capabilities.release || '', appRelease: appRelease() })
      : null;
  return { capabilities, plan, noteUpdated: (done) => setUpdated({ target, ...done }) };
};
