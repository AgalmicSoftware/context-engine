import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSpinner } from '@fortawesome/free-solid-svg-icons';

import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import type { SessionSetupConflict } from '../../../utilities/session/sessionModeRuleMessages';
import { setupSectionDomId, type SetupSectionKey } from './SetupPrimitives';
import styles from './SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

export type SetupCreateStage = 'idle' | 'sign-in' | 'deploy' | 'publish';

const STAGE_LABELS: Record<SetupCreateStage, string> = {
  idle: '',
  'sign-in': tr('Confirm with your passkey to create the session…'),
  deploy: tr('Deploying your Session Worker…'),
  publish: tr('Saving the session…'),
};

const SECTION_TITLES: Record<SessionSetupConflict['section'], string> = {
  results: tr('Results visibility'),
  access: tr('Access and identity'),
  hosting: tr('Hosting and storage'),
};

type SetupCreatePanelProps = {
  /** What still has to be filled in, in plain words. */
  missing: string[];
  conflicts: SessionSetupConflict[];
  stage: SetupCreateStage;
  busy: boolean;
  completed: boolean;
  questionsPending?: boolean;
  signInRequired?: boolean;
  hostingError?: string;
  /** A signed step met the Worker's sign-in limit and carries on by itself in a minute. */
  waitingForSignInLimit?: boolean;
  onCreate: () => void;
  onCancel: () => void;
  progress?: React.ReactNode;
  settings?: React.ReactNode;
  results?: React.ReactNode;
};

const jumpTo = (section: SetupSectionKey) => {
  const element = typeof document === 'undefined' ? null : document.getElementById(setupSectionDomId(section));
  if (element && typeof element.scrollIntoView === 'function')
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

// Sign-in and confirmation are separate actions.
const SetupCreatePanel = ({
  missing,
  conflicts,
  stage,
  busy,
  completed,
  questionsPending,
  signInRequired = false,
  hostingError,
  waitingForSignInLimit = false,
  onCreate,
  onCancel,
  progress = null,
  settings = null,
  results = null,
}: SetupCreatePanelProps): React.ReactElement => {
  const blocked = missing.length > 0 || conflicts.length > 0;
  const working = busy || stage !== 'idle';
  return (
    <section className={styles.section} aria-labelledby="ce-setup-create-title" data-testid={E2E_TESTIDS.SETUP_CREATE}>
      <h2 id="ce-setup-create-title" className={styles.sectionTitle}>
        {tr('Create')}
      </h2>
      {!completed && missing.length ? (
        <ul className={styles.hint} data-testid={E2E_TESTIDS.SETUP_CREATE_MISSING}>
          {missing.map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ul>
      ) : null}
      {!completed && conflicts.length ? (
        <div role="status" data-testid={E2E_TESTIDS.SETUP_CREATE_CONFLICTS}>
          {conflicts.map((conflict) => (
            <p key={`${conflict.path}:${conflict.code}`} className={styles.conflict}>
              {conflict.message}{' '}
              <button type="button" className={styles.button} onClick={() => jumpTo(conflict.section)}>
                {SECTION_TITLES[conflict.section]}
              </button>
            </p>
          ))}
        </div>
      ) : null}
      {hostingError && !working && !completed ? (
        <div className={styles.conflict} role="alert">
          {hostingError}{' '}
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              const token = document.getElementById('ce-setup-cloudflare-token');
              if (token) token.focus();
              else jumpTo('hosting');
            }}
          >
            {SECTION_TITLES.hosting}
          </button>
        </div>
      ) : null}
      {settings}
      <div className={styles.buttonRow}>
        <button
          type="button"
          className={`${styles.button} ${styles.primaryButton}`}
          disabled={completed || blocked || working}
          onClick={onCreate}
          data-testid={E2E_TESTIDS.WIZARD_PUBLISH}
        >
          {working ? (
            <>
              <FontAwesomeIcon icon={faSpinner} spin aria-hidden="true" /> {tr('Creating…')}
            </>
          ) : completed ? (
            questionsPending ? (
              tr('Question upload unfinished')
            ) : (
              tr('Session created')
            )
          ) : signInRequired && !blocked ? (
            tr('Sign in')
          ) : (
            tr('Create session')
          )}
        </button>
        {stage === 'sign-in' ? (
          <button type="button" className={styles.button} onClick={onCancel}>
            {tr('Cancel')}
          </button>
        ) : null}
      </div>
      {signInRequired && !completed && !blocked && !working && (
        <p className={styles.hint}>{tr('Sign in, then choose Create session to confirm.')}</p>
      )}
      {stage !== 'idle' ? (
        <p className={styles.statusText} role="status" data-testid={E2E_TESTIDS.SETUP_CREATE_STAGE}>
          {STAGE_LABELS[stage]}
        </p>
      ) : null}
      {progress}
      {waitingForSignInLimit ? (
        <p className={styles.statusText} role="status" data-testid="ce-setup-sign-in-limit-wait">
          {tr('The Session Worker takes five sign-ins a minute. Waiting a minute, then carrying on…')}
        </p>
      ) : null}
      {results}
    </section>
  );
};

export default SetupCreatePanel;
