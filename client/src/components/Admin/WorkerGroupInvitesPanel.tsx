import { keepNewGroupPassword, keepVerifiedGroupPassword } from '../../domains/worker/groupLinkCopies';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Label } from 'reactstrap';
import {
  addWorkerGroupInvites,
  listWorkerGroupInvites,
  revokeWorkerGroupInvites,
  type PostSignedWorkerGroupRequest,
  type WorkerGroup,
  type WorkerGroupInvite,
  type WorkerGroupInviteCounts,
} from '../../domains/worker/workerGroupPorts';
import {
  buildOneUseInvitesCsv,
  buildWorkerGroupInviteLink,
  makeOneUseInvites,
  oneUseInviteToken,
  saveWorkerGroupPassword,
} from '../../domains/worker/workerGroupSecrets';
import { WORKER_GROUP_INVITE_BATCH_MAX, workerGroupPasswordProblem } from '../../../../shared/workerGroupJoin.mjs';
import WorkerGroupPasswordReveal from './WorkerGroupPasswordReveal';
import { copyText } from '../../utilities/ui/copyText';
import { generateWorkerGroupPassphrase } from '../SBTs/createSbtGroupPasswordHelpers';
import styles from './AdminPage.module.scss';
import { displayLocale, tr, trPlural } from '../../utilities/i18n/translate';

type Props = {
  requiresProof?: boolean;
  passwordVersion?: number;
  account?: string;
  group: WorkerGroup;
  sessionId: string;
  sessionSlug: string;
  workerUrl: string;
  inviteWorker?: string;
  postSignedRequest: PostSignedWorkerGroupRequest;
  onGroupChanged: (group: Partial<WorkerGroup> & { groupId: string }) => void;
};

const STATE_LABELS: Record<WorkerGroupInvite['state'], string> = {
  unused: tr('Unused'),
  used: tr('Used'),
  revoked: tr('Revoked'),
};
const when = (value?: string) => (value ? new Date(value).toLocaleString(displayLocale()) : '');

const download = (content: string, fileName: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

// One-use links are shown once, as on chain: the Worker keeps only their hashes.
function OneUseInvites({
  group,
  sessionId,
  sessionSlug,
  workerUrl,
  inviteWorker = workerUrl,
  postSignedRequest,
  onGroupChanged,
}: Props) {
  const [count, setCount] = useState('10');
  const [expiresAt, setExpiresAt] = useState('');
  const [secrets, setSecrets] = useState<string[]>([]);
  const freshLinks = () =>
    secrets.map((secret) => ({
      secret,
      link: buildWorkerGroupInviteLink({
        sessionSlug,
        groupId: group.groupId,
        workerUrl: inviteWorker,
        token: oneUseInviteToken(secret),
      }),
    }));
  const [invites, setInvites] = useState<WorkerGroupInvite[]>([]);
  const [cursor, setCursor] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const request = { groupId: group.groupId, sessionId, sessionSlug, postSignedRequest };
  const noteCounts = (invitesCounts: WorkerGroupInviteCounts) =>
    onGroupChanged({ groupId: group.groupId, invites: invitesCounts });

  const load = useCallback(
    async (after = '') => {
      setBusy(true);
      try {
        const page = await listWorkerGroupInvites({
          groupId: group.groupId,
          sessionId,
          sessionSlug,
          postSignedRequest,
          cursor: after,
        });
        setInvites((current) => (after ? [...current, ...page.invites] : page.invites));
        setCursor(page.cursor);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : tr('Could not load the invites.'));
      } finally {
        setBusy(false);
      }
    },
    [group.groupId, postSignedRequest, sessionId, sessionSlug],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const total = Number(count);
  const countInvalid = !Number.isSafeInteger(total) || total < 1 || total > WORKER_GROUP_INVITE_BATCH_MAX;
  const generate = async () => {
    setBusy(true);
    setStatus('');
    try {
      const made = await makeOneUseInvites(total);
      const saved = await addWorkerGroupInvites({
        ...request,
        hashes: made.map(({ hash }) => hash),
        ...(expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
      });
      setSecrets(made.map(({ secret }) => secret));
      noteCounts(saved.counts);
      await load();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : tr('Could not make the invites.'));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (hashes: string[] | 'allUnused') => {
    if (
      hashes === 'allUnused' &&
      !window.confirm(tr('Revoke every unused link? People who haven’t joined can’t use them.'))
    )
      return;
    setBusy(true);
    setStatus('');
    try {
      const result = await revokeWorkerGroupInvites({ ...request, hashes });
      noteCounts(result.counts);
      setStatus(trPlural(result.revoked, '{count} link revoked.', '{count} links revoked.', { count: result.revoked }));
      await load();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : tr('Could not revoke.'));
    } finally {
      setBusy(false);
    }
  };
  const copyAll = async () => {
    const copied = await copyText(
      freshLinks()
        .map(({ link }) => link)
        .join('\n'),
    );
    setStatus(copied ? tr('Links copied.') : tr("Copying isn't allowed here. Use Export one-use links."));
  };

  return (
    <>
      <div className={styles.formRow}>
        <Label for={`invites-count-${group.groupId}`}>{tr('How many')}</Label>
        <Input
          id={`invites-count-${group.groupId}`}
          type="number"
          min="1"
          max={WORKER_GROUP_INVITE_BATCH_MAX}
          value={count}
          onChange={(event) => setCount(event.target.value)}
        />
        <Label for={`invites-expiry-${group.groupId}`}>{tr('Expires (optional)')}</Label>
        <Input
          id={`invites-expiry-${group.groupId}`}
          type="datetime-local"
          value={expiresAt}
          onChange={(event) => setExpiresAt(event.target.value)}
        />
        <Button color="primary" disabled={busy || countInvalid} onClick={() => void generate()}>
          {tr('Create one-use links')}
        </Button>
      </div>
      {secrets.length ? (
        <div className={styles.statusItem} data-testid="ce-admin-worker-group-fresh-invites">
          <strong>{tr('Copy or export these now: they won’t be shown again.')}</strong>
          <div>
            <Button
              className={styles.subtleActionButton}
              size="sm"
              color="secondary"
              outline
              onClick={() =>
                download(
                  buildOneUseInvitesCsv(freshLinks()),
                  `${group.groupId}_one_use_links_${new Date().toISOString()}.csv`,
                )
              }
            >
              {tr('Export one-use links')}
            </Button>{' '}
            <Button
              className={styles.subtleActionButton}
              size="sm"
              color="secondary"
              outline
              onClick={() => void copyAll()}
            >
              {tr('Copy all')}
            </Button>{' '}
            <Button
              className={styles.subtleActionButton}
              size="sm"
              color="secondary"
              outline
              onClick={() => setSecrets([])}
            >
              {tr('Done')}
            </Button>
          </div>
        </div>
      ) : null}
      <div className={styles.panelSubtitle}>
        {group.invites
          ? tr('{unused} unused, {used} used, {revoked} revoked', {
              unused: group.invites.unused,
              used: group.invites.used,
              revoked: group.invites.revoked,
            })
          : null}
        {group.invites?.unused ? (
          <>
            {' '}
            <Button
              className={styles.dangerActionButton}
              size="sm"
              color="danger"
              outline
              disabled={busy}
              onClick={() => void revoke('allUnused')}
            >
              {tr('Revoke all unused')}
            </Button>
          </>
        ) : null}
      </div>
      {invites.map((invite) => (
        <div key={invite.hash} className={styles.statusItem}>
          <span>
            <code>{invite.hash.slice(0, 8)}</code> {STATE_LABELS[invite.state]}
            {invite.usedAt ? `, ${when(invite.usedAt)}` : ''}
            {invite.state === 'unused' && invite.expiresAt
              ? `, ${tr('expires {date}', { date: when(invite.expiresAt) })}`
              : ''}
          </span>
          {invite.state === 'unused' ? (
            <Button
              className={styles.dangerActionButton}
              size="sm"
              color="danger"
              outline
              disabled={busy}
              aria-label={tr('Revoke link {link}', { link: invite.hash.slice(0, 8) })}
              onClick={() => void revoke([invite.hash])}
            >
              {tr('Revoke')}
            </Button>
          ) : null}
        </div>
      ))}
      {cursor ? (
        <Button
          className={styles.subtleActionButton}
          size="sm"
          color="secondary"
          outline
          disabled={busy}
          onClick={() => void load(cursor)}
        >
          {tr('Load more')}
        </Button>
      ) : null}
      {status ? (
        <div className={styles.statusNote} role="status">
          {status}
        </div>
      ) : null}
    </>
  );
}

function GroupPassword({
  requiresProof,
  passwordVersion,
  account = '',
  group,
  sessionId,
  sessionSlug,
  workerUrl,
  inviteWorker = workerUrl,
  postSignedRequest,
  onGroupChanged,
}: Props) {
  // A group with no password starts with a generated one, the strong default; it is
  // selected on focus so the admin can type their own over it. A group that has one
  // starts empty, so the field never looks like the current password; so does one
  // whose state is unknown, so one click can't replace a password unasked.
  const [password, setPassword] = useState(() => (group.passwordSet === false ? generateWorkerGroupPassphrase() : ''));
  const [generated, setGenerated] = useState(password);
  const generate = () => {
    const next = generateWorkerGroupPassphrase();
    setPassword(next);
    setGenerated(next);
  };
  const [revealed, setRevealed] = useState<{ password: string; savedInBrowser: boolean }>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const problem = workerGroupPasswordProblem(password);
  const save = async () => {
    if (
      group.passwordSet !== false &&
      !window.confirm(
        tr('Replace the password? The old one, and every link that carries it, stops working. Members stay.'),
      )
    )
      return;
    setBusy(true);
    setStatus('');
    try {
      const target = { sessionId, sessionSlug, workerUrl, account, postSignedRequest };
      // A copy id means "set only if empty" on installed Workers. Only the
      // confirmed replacement omits it and updates the proof cache after saving.
      const replacing = group.passwordSet !== false;
      const passwordCopyId = replacing ? undefined : await keepNewGroupPassword(target, group, password);
      const saved = await saveWorkerGroupPassword({
        password,
        passwordCopyId,
        groupId: group.groupId,
        sessionId,
        sessionSlug,
        postSignedRequest,
      });
      const savedInBrowser = replacing
        ? !!requiresProof &&
          (await keepVerifiedGroupPassword(target, { ...group, ...saved }, password).catch(() => false))
        : Boolean(passwordCopyId);
      onGroupChanged(saved);
      setRevealed({ password, savedInBrowser });
      setPassword('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : tr('Could not set the password.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div>
        {group.passwordSet ? tr('A password is set.') : tr('No password yet: no one can join until one is set.')}
      </div>
      <div className={styles.formRow}>
        <Input
          type="text"
          value={password}
          placeholder={tr('Enter the group password')}
          aria-label={tr('New group password')}
          autoComplete="off"
          spellCheck={false}
          onFocus={(event) => {
            if (password && password === generated) event.target.select();
          }}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button className={styles.subtleActionButton} color="secondary" outline onClick={generate}>
          {tr('Generate new')}
        </Button>
        <Button color="primary" disabled={busy || Boolean(problem)} onClick={() => void save()}>
          {group.passwordSet ? tr('New password') : tr('Set password')}
        </Button>
      </div>
      {password && problem ? <div className={styles.panelSubtitle}>{problem}</div> : null}
      {revealed ? (
        <WorkerGroupPasswordReveal
          key={passwordVersion}
          group={group}
          password={revealed.password}
          savedInBrowser={revealed.savedInBrowser}
          sessionSlug={sessionSlug}
          workerUrl={inviteWorker}
          onDone={() => setRevealed(undefined)}
        />
      ) : null}
      {status ? (
        <div className={styles.statusNote} role="status">
          {status}
        </div>
      ) : null}
    </>
  );
}

/** A secret group's invites: One-use URLs' links, or the Group Password. */
export default function WorkerGroupInvitesPanel(props: Props) {
  const { group } = props;
  const title =
    group.joinMode === 'one_use'
      ? tr('One-use links for {group}', { group: group.label })
      : tr('Shared password for {group}', { group: group.label });
  return (
    <section className={styles.statusItem} aria-label={title}>
      <strong>{title}</strong>
      {group.joinMode === 'one_use' ? <OneUseInvites {...props} /> : <GroupPassword {...props} />}
    </section>
  );
}
