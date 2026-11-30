import React, { useId, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp, faQuestionCircle, faSpinner } from '@fortawesome/free-solid-svg-icons';

import AiPromptBox from '../Shared/AiPromptBox';
import { findPromptPlaceholders } from '../Shared/aiPromptPieces';
import CETooltip from '../Shared/CETooltip';
import ElapsedLoadingLabel from '../Shared/ElapsedLoadingLabel';
import {
  type ResultsBuildKind,
  type ResultsBuildNextBuild,
} from '../../domains/resultsBuilds/resultsBuildWorkerClient';
import styles from './ResultsBuildStatus.module.scss';
import { tr } from '../../utilities/i18n/translate';

type Props = {
  busy: boolean;
  className?: string;
  // The reader's press lost its connection, and the build it may have started is being followed.
  dropped?: boolean;
  error?: string;
  kind: ResultsBuildKind;
  nextBuild: ResultsBuildNextBuild | null;
  startedAtMs: number | null;
};

// Each kind's prompts, in the order a build sends them.
const PROMPT_SECTIONS: Record<ResultsBuildKind, Array<{ key: string; label: string; heading: string }>> = {
  'debate-atlas': [
    { key: 'plan', label: tr('Planning prompt'), heading: tr('Planning, once') },
    {
      key: 'map',
      label: tr('Mapping prompt'),
      heading: tr('Mapping, once per topic and per category of several topics'),
    },
    // Only a Worker that summarises each question's answers sends this one.
    // i18n-ignore: same words mean a question's text elsewhere; needs its own English label (owner)
    { key: 'question', label: 'Question prompt', heading: tr('Summarising, once per question') },
  ],
  'risk-matrix': [{ key: 'build', label: tr('Building prompt'), heading: tr('Building, in one call') }],
};

const BUILDING_LABELS: Record<ResultsBuildKind, string> = {
  'debate-atlas': tr('Building the atlas'),
  'risk-matrix': tr('Building the risk matrix'),
};

// A running build: how long it has run, the model it calls and, on request,
// the prompts it sends, as the question generator shows its own. One live
// region carries the running build and then its failure, so the failure is read out.
export default function ResultsBuildStatus({
  busy,
  className = '',
  dropped = false,
  error = '',
  kind,
  nextBuild,
  startedAtMs,
}: Props) {
  const [showPrompt, setShowPrompt] = useState(false);
  const id = useId().replace(/:/g, '');
  const promptId = `${kind}-prompt-${id}`;
  const droppedHelpId = `${kind}-dropped-help-${id}`;
  const model = busy ? nextBuild?.model || '' : '';
  const prompts = (busy && nextBuild?.prompts) || {};
  const sections = PROMPT_SECTIONS[kind].filter(({ key }) => prompts[key]);

  return (
    <div className={`${className} ${styles.status}`} data-testid={`ce-session-${kind}-status`}>
      <p role="status">
        {busy ? (
          <>
            <FontAwesomeIcon icon={faSpinner} spin aria-hidden="true" />{' '}
            <ElapsedLoadingLabel label={BUILDING_LABELS[kind]} since={startedAtMs} />
            {dropped && (
              <>
                <br />
                {tr('Connection dropped. The build keeps running and appears here when done.')}
                <button
                  type="button"
                  id={droppedHelpId}
                  className={styles.help}
                  data-ce-control-appearance="frameless"
                  aria-label={tr('About the dropped connection')}
                  onClick={(event) => event.currentTarget.focus()}
                >
                  <FontAwesomeIcon icon={faQuestionCircle} />
                </button>
                <CETooltip target={droppedHelpId} placement="top" trigger="hover focus" autohide={false}>
                  {tr(
                    'A phone can cut a long request, for example when its screen locks or its network changes, while the Worker builds on. This page checks every 20 seconds and when you come back to it, and says so if the build stopped.',
                  )}
                </CETooltip>
              </>
            )}
          </>
        ) : (
          error
        )}
      </p>
      {model && <p>{tr('AI model: {model}', { model })}</p>}
      {sections.length > 0 && (
        <>
          <button
            type="button"
            className={styles.toggle}
            data-ce-control-appearance="frameless"
            aria-expanded={showPrompt}
            aria-controls={promptId}
            onClick={() => setShowPrompt((open) => !open)}
          >
            {showPrompt ? tr('Hide AI prompt') : tr('Show AI prompt')}{' '}
            <FontAwesomeIcon icon={showPrompt ? faCaretUp : faCaretDown} aria-hidden="true" />
          </button>
          {showPrompt && (
            <div id={promptId} className={styles.prompts}>
              {sections.map(({ key, label, heading }) => (
                <section key={key} aria-label={label}>
                  <h4>{heading}</h4>
                  <AiPromptBox
                    prompt={prompts[key]}
                    variables={findPromptPlaceholders(prompts[key], { described: true })}
                    title={null}
                  />
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
