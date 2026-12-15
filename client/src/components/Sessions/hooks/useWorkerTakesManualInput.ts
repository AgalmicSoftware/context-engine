/** @file Whether the Worker a session made on /new will run on takes a setting /new offers. */
import { useEffect, useRef, useState } from 'react';

import { readWorkerHasGoogleSignInSwitch, readWorkerTakesManualInput } from '../../../domains/worker/workerRelease';
import { DEPLOYS_OWN_RELEASE_WORKER } from '../../../variables/publicDeploymentConfig';

type AskWorker = (workerOrigin: string, sessionSlug: string) => Promise<boolean>;

/**
 * A Worker that is already verified is asked: until it answers, and when it can't be read, the answer is no.
 * With no Worker verified, Create deploys one, and `deployedTakes` says whether that one takes the setting.
 */
const useWorkerTakes = (ask: AskWorker, verifiedWorkerUrl: string, slug: string, deployedTakes: boolean): boolean => {
  const [answer, setAnswer] = useState({ worker: '', takes: false });
  // What a Worker takes is the same for every session on it, so it is asked once, not at each change of the link.
  const slugRef = useRef(slug);
  slugRef.current = slug;
  useEffect(() => {
    if (!verifiedWorkerUrl) return undefined;
    let stale = false;
    void ask(verifiedWorkerUrl, slugRef.current).then((takes) => {
      if (!stale) setAnswer({ worker: verifiedWorkerUrl, takes });
    });
    return () => {
      stale = true;
    };
  }, [ask, verifiedWorkerUrl]);
  return verifiedWorkerUrl ? answer.worker === verifiedWorkerUrl && answer.takes : deployedTakes;
};

/**
 * Manual input: the Worker Create deploys takes it. Create asks the Worker again before it saves a ticked box.
 */
const useWorkerTakesManualInput = (verifiedWorkerUrl: string, slug: string): boolean =>
  useWorkerTakes(readWorkerTakesManualInput, verifiedWorkerUrl, slug, true);

/**
 * The choice to leave out "Continue with Google". The hosted site's Create deploys the Worker of the site's own
 * release, which keeps the choice. Any other build deploys the pinned Worker, of the release before this one,
 * which is only known to keep it once a release has shipped the Worker that does: there /new offers the choice
 * only for a verified Worker that says it keeps it. Create asks the Worker again before it saves an unticked box.
 */
export const useWorkerHasGoogleSignInSwitch = (verifiedWorkerUrl: string, slug: string): boolean =>
  useWorkerTakes(readWorkerHasGoogleSignInSwitch, verifiedWorkerUrl, slug, DEPLOYS_OWN_RELEASE_WORKER);

export default useWorkerTakesManualInput;
