/** @file Whether the Worker a session made on /new will run on takes manual input. */
import { useEffect, useRef, useState } from 'react';

import { readWorkerTakesManualInput } from '../../../domains/worker/workerRelease';

/**
 * With no Worker verified, Create deploys one from this release, which takes manual input. A Worker
 * that is already verified is asked: until it answers, and when it can't be read, the answer is no.
 * Create asks the Worker again before it saves a ticked box.
 */
const useWorkerTakesManualInput = (verifiedWorkerUrl: string, slug: string): boolean => {
  const [answer, setAnswer] = useState({ worker: '', takes: false });
  // What a Worker takes is the same for every session on it, so it is asked once, not at each change of the link.
  const slugRef = useRef(slug);
  slugRef.current = slug;
  useEffect(() => {
    if (!verifiedWorkerUrl) return undefined;
    let stale = false;
    void readWorkerTakesManualInput(verifiedWorkerUrl, slugRef.current).then((takes) => {
      if (!stale) setAnswer({ worker: verifiedWorkerUrl, takes });
    });
    return () => {
      stale = true;
    };
  }, [verifiedWorkerUrl]);
  return verifiedWorkerUrl ? answer.worker === verifiedWorkerUrl && answer.takes : true;
};

export default useWorkerTakesManualInput;
