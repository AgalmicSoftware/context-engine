import React, { useEffect, useRef, useState } from 'react';
import { Button, Input } from 'reactstrap';
import { workerGroupPasswordProblem } from '../../../../shared/workerGroupJoin.mjs';
import {
  readGroupLinks,
  keepVerifiedGroupPassword,
  readPasswordForProof,
  type GroupAdminTarget,
} from '../../domains/worker/groupLinkCopies';
import { workerGroupJoinHasEnded, type WorkerGroup } from '../../domains/worker/workerGroupPorts';
import {
  buildWorkerGroupInviteLink,
  groupPasswordToken,
  verifyGroupReadLink,
} from '../../domains/worker/workerGroupSecrets';
import { canAutoJoinWorkerGroup } from '../../domains/worker/workerGroupAutoJoin';
import { tr } from '../../utilities/i18n/translate';
import { copyText } from '../../utilities/ui/copyText';
import styles from './AdminPage.module.scss';

// Copying an invitation never sets or rotates a password on the Worker.
export default function AdminGroupInviteLink({
  target,
  inviteWorker,
  group,
  requiresProof,
}: {
  target: GroupAdminTarget;
  inviteWorker: string;
  group: WorkerGroup;
  requiresProof: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');
  const [manual, setManual] = useState('');
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const protectedGroup = group.joinMode === 'group_password' && group.passwordSet;
  if (workerGroupJoinHasEnded(group) || (!canAutoJoinWorkerGroup(group) && !protectedGroup)) return null;
  const { sessionSlug, sessionId, workerUrl } = target;
  const groupId = group.groupId;
  const clear = () => {
    request.current++;
    setBusy(false);
    setPassword('');
    setStatus('');
    setManual('');
    setOpen(false);
  };
  const copy = async (current: string, remember = false) => {
    const check = ++request.current;
    setStatus('');
    setBusy(true);
    setManual('');
    try {
      const token = protectedGroup ? groupPasswordToken(current) : '';
      if (protectedGroup && requiresProof) {
        const admitted = await verifyGroupReadLink({ sessionSlug, sessionId, workerUrl, groupId, token });
        if (check !== request.current) return;
        if (!admitted) {
          setOpen(true);
          setStatus(tr('Check the current group password.'));
          return;
        }
        if (remember) await keepVerifiedGroupPassword(target, group, current).catch(() => {});
      }
      if (check !== request.current || workerGroupJoinHasEnded(group)) return;
      const link = buildWorkerGroupInviteLink({ sessionSlug, workerUrl: inviteWorker, groupId, token });
      const copied = await copyText(link);
      if (check !== request.current) return;
      setPassword('');
      setOpen(!copied);
      if (copied) setStatus(tr('Copied'));
      else setManual(link);
    } catch {
      if (check === request.current) setStatus(tr('Could not make the auto-join link.'));
    } finally {
      if (check === request.current) setBusy(false);
    }
  };
  const start = async () => {
    if (!protectedGroup) return copy('');
    const check = ++request.current;
    setStatus('');
    if ((group.passwordCopyId || requiresProof) && target.account) {
      setBusy(true);
      const saved = requiresProof
        ? await readPasswordForProof(target, group).catch(() => '')
        : (await readGroupLinks(target, group).catch(() => []))[0];
      if (check !== request.current) return;
      if (saved) return copy(saved);
      setBusy(false);
    }
    setOpen(true);
  };
  return (
    <>
      {!open ? (
        <Button
          size="sm"
          color="primary"
          outline
          aria-label={tr('Invite link for {group}', { group: group.label })}
          disabled={busy}
          onClick={() => void start()}
        >
          {tr('Invite link')}
        </Button>
      ) : (
        <div className={styles.copyInvite}>
          {manual ? (
            <Input
              aria-label={tr('Copy the link to {group}', { group: group.label })}
              readOnly
              autoFocus
              value={manual}
              onFocus={(e) => e.target.select()}
            />
          ) : (
            <>
              <Input
                type="password"
                autoFocus
                onKeyDown={(event) => {
                  if (event.key === 'Escape') clear();
                  if (event.key === 'Enter' && !busy && !workerGroupPasswordProblem(password)) {
                    event.preventDefault();
                    void copy(password, true);
                  }
                }}
                value={password}
                disabled={busy}
                autoComplete="off"
                aria-label={tr('Current group password')}
                placeholder={tr('Current group password')}
                onChange={(event) => {
                  setStatus('');
                  setPassword(event.target.value);
                }}
              />
              <Button
                color="primary"
                size="sm"
                disabled={busy || !!workerGroupPasswordProblem(password)}
                onClick={() => void copy(password, true)}
              >
                {tr('Copy invite link')}
              </Button>
            </>
          )}
          <Button className={styles.subtleActionButton} size="sm" outline onClick={clear}>
            {manual ? tr('Done') : tr('Cancel')}
          </Button>
        </div>
      )}
      {status && (
        <div role="status" className={styles.inviteStatus}>
          {status}
        </div>
      )}
    </>
  );
}
