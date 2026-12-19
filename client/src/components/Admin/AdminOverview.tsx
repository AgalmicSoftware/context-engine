import { groupInvitePolicy } from '../../utilities/session/sessionGroupAccess';
import { useEffect, useState, type ReactNode } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCopy, faExclamationCircle } from '@fortawesome/free-solid-svg-icons';
import { getCachedWorkerSessionToken, getWorkerSessionToken } from '../../utilities/worker/workerAuth';
import { loadListedQuestionCount } from '../CommunityTab/communityWorkerListingCounts';
import {
  loadPublicWorkerGroups,
  loadWorkerGroupOverview,
  type WorkerGroup,
} from '../../domains/worker/workerGroupPorts';
import { buildWorkerGroupInviteLink } from '../../domains/worker/workerGroupSecrets';
import type { WorkerCapabilities } from '../../utilities/worker/workerCapabilities';
import type { WorkerUpdatePlan } from '../../domains/worker/workerUpdatePlan';
import {
  InterviewCatalogEmptyError,
  readInterviewKickoffCatalog,
} from '../SurveyTool/sessionInterviewCatalogValidation';
import { getShortenedAddress } from '../../utilities/ui/displayHelpers.js';
import { copyText } from '../../utilities/ui/copyText';
import { notify } from '../../utilities/ui/notify.js';
import { listConsoleAdmins } from './AdminAdminsPanel';
import { describeAdminRole } from './adminPageHelpers';
import { useInviteWorkerHint } from './useInviteWorkerHint';
import type { ConsolePart } from './AdminConsoleTabs';
import styles from './AdminConsole.module.scss';
import { tr, trPlural } from '../../utilities/i18n/translate';

type Props = {
  sessionConfig: unknown;
  sessionSlug: string;
  sessionId: string;
  sessionUrl: string;
  workerUrl: string;
  account: string;
  canReadCounts?: boolean;
  provider?: unknown;
  worker: { capabilities: WorkerCapabilities | null; plan: WorkerUpdatePlan | null };
  /** Opens another part of the console; `item` names what to show there. */
  onShow: (part: ConsolePart, item?: string) => void;
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const SHOWN = 3;

const AdminOverview = ({
  sessionConfig,
  sessionSlug,
  sessionId,
  sessionUrl,
  workerUrl,
  account,
  canReadCounts = false,
  provider,
  worker,
  onShow,
}: Props) => {
  // Public previews stay public. If they are restricted, count only what this
  // admin can list on the verified Worker. A signature requires a click.
  const target = JSON.stringify([workerUrl, sessionSlug, sessionId, account, canReadCounts]);
  const [content, setContent] = useState<{
    target: string;
    prompts: string[] | null;
    questionCount: number | null;
    groups: WorkerGroup[] | null;
    signIn?: () => void;
    signingIn?: boolean;
  } | null>(null);
  useEffect(() => {
    let active = true;
    if (!workerUrl || !sessionSlug) return undefined;
    const load = async () => {
      const [prompts, groups] = await Promise.all([
        readInterviewKickoffCatalog({ workerUrl, sessionSlug, sessionUrl })
          .then(({ catalog }) =>
            (Array.isArray(catalog.questions) ? catalog.questions : [])
              .map((question) => String(record(question).prompt || '').trim())
              .filter(Boolean),
          )
          .catch((error: unknown) => (error instanceof InterviewCatalogEmptyError ? [] : null)),
        sessionId ? loadPublicWorkerGroups({ workerUrl, sessionId, sessionSlug }).catch(() => null) : null,
      ]);
      if (!active) return;
      const preview = { target, prompts, questionCount: prompts?.length ?? null, groups };
      if ((prompts && groups) || !canReadCounts || !sessionId || !account) return setContent(preview);
      const context = { account, providerLike: provider };
      const options = { sessionSlug, sessionConfig, workerUrl, context, allowDemoFallback: false };
      const count = async (prompt: boolean) => {
        if (!active) return;
        if (prompt) setContent({ ...preview, signingIn: true });
        const token = await (prompt ? getWorkerSessionToken(options) : getCachedWorkerSessionToken(options)).catch(
          () => '',
        );
        if (!active) return;
        if (!token) {
          if (prompt) notify.error(tr('Sign-in failed.'));
          setContent({ ...preview, signIn: () => void count(true) });
          return;
        }
        const [questionCount, listed] = await Promise.all([
          preview.questionCount ??
            loadListedQuestionCount({ sessionSlug, sessionConfig, ...context }).catch(() => null),
          groups ??
            loadWorkerGroupOverview({ workerUrl, sessionId, sessionSlug, credentialToken: token })
              .then((overview) => overview.groups)
              .catch(() => null),
        ]);
        if (active) setContent({ ...preview, questionCount, groups: listed });
      };
      await count(false);
    };
    void load();
    return () => {
      active = false;
    };
  }, [workerUrl, sessionSlug, sessionId, sessionUrl, target, canReadCounts, account, sessionConfig, provider]);
  const loaded = content?.target === target ? content : null;
  const prompts = loaded?.prompts;
  const groupList = loaded?.groups;
  const questionCount = loaded?.questionCount;
  const invites = groupInvitePolicy(sessionConfig);
  const canCopy = (group: WorkerGroup) => group.joinMode === 'open' && invites.admits(group.groupId);
  const admins = listConsoleAdmins(sessionConfig);
  const models = record(record(record(sessionConfig).ai).models);
  const model = (role: string) => String(record(models[role]).model || '').trim() || tr('Default');
  const { capabilities, plan } = worker;
  const release = capabilities?.release || '';
  const update = plan?.update?.release || '';

  const inviteWorker = useInviteWorkerHint({ sessionSlug, sessionId, workerUrl }, sessionConfig);
  const copyGroupLink = async (group: WorkerGroup) => {
    const link = buildWorkerGroupInviteLink({ sessionSlug, groupId: group.groupId, workerUrl: inviteWorker });
    if (await copyText(link)) notify.success(tr('Copied to clipboard'));
    else notify.error(tr("Copying isn't allowed here. Copy the link yourself: {link}", { link }));
  };
  const stat = (
    key: string,
    name: string,
    label: ReactNode,
    value: string,
    note: string,
    to: ConsolePart,
    item?: string,
    warning = false,
  ) => (
    <div className={styles.statCard} data-tone={warning ? 'warning' : undefined}>
      <span className={styles.statLabel}>{label}</span>
      {/* The whole card is the button: its face is the card's, so it wears no button chrome of its own. */}
      <button
        type="button"
        className={styles.statValue}
        data-ce-control-appearance="frameless"
        data-testid={`ce-admin-overview-${key}`}
        aria-label={`${name}: ${value}`}
        onClick={() => onShow(to, item)}
      >
        {value}
      </button>
      <span className={styles.statNote}>{note}</span>
    </div>
  );
  const count = (value?: number | null) =>
    value != null ? String(value) : !loaded && workerUrl && sessionSlug ? tr('Checking…') : tr('Unavailable');

  return (
    <div className={styles.overview} data-testid="ce-admin-overview">
      <div className={styles.stats}>
        {stat(
          'worker',
          tr('Worker'),
          <>
            {tr('Worker')}
            {update ? <FontAwesomeIcon icon={faExclamationCircle} className={styles.notice} /> : null}
          </>,
          !workerUrl
            ? tr('Worker URL is missing.')
            : !capabilities
              ? tr('Checking…')
              : capabilities.unavailable
                ? tr('Not reached')
                : update
                  ? tr('Update available')
                  : tr('Up to date'),
          update
            ? `${release || tr('Not reported')} → ${update}`
            : release
              ? tr('Release {release}', { release })
              : tr('Release not reported'),
          'hosting',
          undefined,
          !!update,
        )}
        {stat(
          'questions',
          tr('Questions'),
          tr('Questions'),
          count(questionCount),
          questionCount != null ? tr('Add, hide or highlight') : tr('Not read'),
          'content',
          'questions',
        )}
        {stat(
          'groups',
          tr('Groups'),
          tr('Groups'),
          count(groupList?.length),
          groupList ? tr('In the group list') : tr('Open to see them'),
          'content',
          'groups',
        )}
        {stat('admins', tr('Admins'), tr('Admins'), String(admins.length), tr('Full and results admins'), 'admins')}
      </div>

      {loaded?.signIn || loaded?.signingIn ? (
        <div className={styles.countSignIn}>
          <button type="button" className={styles.button} disabled={loaded.signingIn} onClick={loaded.signIn}>
            {loaded.signingIn ? tr('Signing in…') : tr('Sign in to see counts')}
          </button>
        </div>
      ) : null}
      <div className={styles.column}>
        <section className={styles.card}>
          <div className={styles.cardTitleRow}>
            <h2 className={styles.cardTitle}>{tr('Questions')}</h2>
            <button type="button" className={styles.button} onClick={() => onShow('content', 'questions')}>
              {tr('New question')}
            </button>
          </div>
          {prompts?.length ? (
            <ul className={styles.plainList}>
              {prompts.slice(0, SHOWN).map((prompt, index) => (
                <li key={`${index}:${prompt}`}>{prompt}</li>
              ))}
            </ul>
          ) : questionCount === 0 ? (
            <p className={styles.muted}>{tr('No questions yet.')}</p>
          ) : null}
          {prompts && prompts.length > SHOWN ? (
            <p className={styles.muted}>{tr('+ {count} more', { count: prompts.length - SHOWN })}</p>
          ) : null}
          {canReadCounts && workerUrl && questionCount !== 0 ? (
            <button type="button" className={styles.button} onClick={() => onShow('content', 'questions')}>
              {tr('Manage published questions')}
            </button>
          ) : null}
        </section>

        <section className={styles.card}>
          <div className={styles.cardTitleRow}>
            <h2 className={styles.cardTitle}>{tr('AI models')}</h2>
            <button type="button" className={styles.button} onClick={() => onShow('settings')}>
              {tr('Edit')}
            </button>
          </div>
          <ul className={styles.plainList}>
            <li>
              <span className={styles.statLabel}>{tr('Everyday model')}</span> {model('fast')}
            </li>
            <li>
              <span className={styles.statLabel}>{tr('Thinking model')}</span> {model('thinking')}
            </li>
            <li>
              <span className={styles.statLabel}>{tr('Transcription model')}</span> {model('transcription')}
            </li>
          </ul>
        </section>
      </div>
      <div className={styles.column}>
        <section className={styles.card}>
          <div className={styles.cardTitleRow}>
            <h2 className={styles.cardTitle}>{tr('Groups and access')}</h2>
            <button type="button" className={styles.button} onClick={() => onShow('content', 'groups')}>
              {tr('New group')}
            </button>
          </div>
          {groupList?.length ? (
            <ul className={styles.plainList}>
              {groupList.slice(0, 6).map((group) => (
                <li key={group.groupId}>
                  <span>
                    <strong>{group.label}</strong>
                    {Number.isSafeInteger(group.memberCount)
                      ? ` · ${trPlural(group.memberCount as number, '{count} member', '{count} members', { count: group.memberCount as number })}`
                      : ''}
                  </span>
                  <button
                    type="button"
                    className={styles.button}
                    aria-label={
                      canCopy(group)
                        ? tr('Copy the link to {group}', { group: group.label })
                        : tr('Manage access') + ' · ' + group.label
                    }
                    onClick={() => (canCopy(group) ? void copyGroupLink(group) : onShow('content', 'groups'))}
                  >
                    {canCopy(group) ? (
                      <>
                        {tr('Copy')} <FontAwesomeIcon icon={faCopy} />
                      </>
                    ) : (
                      tr('Manage access')
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>
              {groupList ? tr('No listed groups yet.') : tr('This session’s groups are listed under Content.')}
            </p>
          )}
          {groupList && groupList.length > 6 ? (
            <p className={styles.muted}>{tr('+ {count} more', { count: groupList.length - 6 })}</p>
          ) : null}
        </section>

        <section className={styles.card}>
          <div className={styles.cardTitleRow}>
            <h2 className={styles.cardTitle}>{tr('Admins')}</h2>
            <button type="button" className={styles.button} onClick={() => onShow('admins')}>
              {tr('Manage')}
            </button>
          </div>
          <ul className={styles.plainList}>
            {admins.slice(0, 5).map((admin) => (
              <li key={admin.address}>
                <code title={admin.address}>{getShortenedAddress(admin.address, false)}</code>
                <span>
                  {admin.address.toLowerCase() === account.toLowerCase() ? (
                    <span className={styles.chip}>{tr('You')}</span>
                  ) : null}{' '}
                  <span className={styles.chip}>
                    {admin.role === 'results' ? tr('Results admin') : describeAdminRole(admin.role)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className={styles.column}>
        <section className={styles.card} data-testid="ce-admin-overview-hosting">
          <h2 className={styles.cardTitle}>{tr('Hosting and updates')}</h2>
          <p>
            {release ? tr('Worker {release}', { release }) : tr('Worker release not reported')}{' '}
            {update ? (
              <span className={styles.updateChip}>{tr('Update available: {release}', { release: update })}</span>
            ) : null}
          </p>
          {update ? (
            <>
              <div className={styles.buttonRow}>
                <button type="button" className={styles.button} onClick={() => onShow('hosting', 'workerVersion')}>
                  {tr('Update Worker…')}
                </button>
              </div>
              <p className={styles.muted}>{tr('Backs up first, then updates.')}</p>
              {plan?.changes[0]?.changes.length ? (
                <>
                  <strong>{tr('What changes')}</strong>
                  <ul className={styles.changes}>
                    {plan.changes[0].changes.slice(0, 4).map((change) => (
                      <li key={change}>{change}</li>
                    ))}
                  </ul>
                </>
              ) : null}
            </>
          ) : (
            <div className={styles.buttonRow}>
              <button type="button" className={styles.button} onClick={() => onShow('hosting', 'backup')}>
                {tr('Back up')}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default AdminOverview;
