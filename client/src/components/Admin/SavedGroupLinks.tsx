import { useEffect, useRef, useState } from 'react';
import { Button, Input } from 'reactstrap';
import { readGroupLinks, type GroupAdminTarget } from '../../domains/worker/groupLinkCopies';
import type { WorkerGroup } from '../../domains/worker/workerGroupPorts';
import {
  buildWorkerGroupInviteLink,
  groupPasswordToken,
  oneUseInviteToken,
} from '../../domains/worker/workerGroupSecrets';
import { tr } from '../../utilities/i18n/translate';
import { copyText } from '../../utilities/ui/copyText';
import styles from './AdminPage.module.scss';

export default function SavedGroupLinks({
  target,
  group,
  inviteWorker,
}: {
  target: GroupAdminTarget;
  group: WorkerGroup;
  inviteWorker: string;
}) {
  const [values, setValues] = useState<string[] | null>(null);
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const toggle = async () => {
    const attempt = ++request.current;
    setOpen(!open);
    setValues(null);
    setStatus('');
    if (open) return;
    try {
      const current = await readGroupLinks(target, group);
      if (attempt !== request.current) return;
      setValues(current);
      if (!current.length) setStatus(tr('No active links saved in this browser for this admin.'));
    } catch {
      if (attempt === request.current) {
        setValues([]);
        setStatus(tr('Could not load the invites.'));
      }
    }
  };
  const copy = async (text: string) => {
    const attempt = request.current;
    const copied = await copyText(text);
    if (attempt === request.current)
      setStatus(copied ? tr('Copied') : tr("Copying isn't allowed here, so nothing was copied."));
  };
  return (
    <>
      <Button
        className={styles.subtleActionButton}
        size="sm"
        outline
        aria-expanded={open}
        data-testid="ce-admin-saved-links"
        onClick={() => void toggle()}
      >
        {tr('Saved links')}
      </Button>{' '}
      {open && (
        <div data-testid="ce-admin-link-copies">
          {values?.map((value, index) => {
            const password = group.joinMode === 'group_password';
            const link = buildWorkerGroupInviteLink({
              sessionSlug: target.sessionSlug,
              workerUrl: inviteWorker,
              groupId: group.groupId,
              token: password ? groupPasswordToken(value) : oneUseInviteToken(value),
            });
            return (
              <div key={index}>
                <Input
                  aria-label={tr('Copy the link to {group}', { group: group.label })}
                  value={link}
                  readOnly
                  onFocus={(event) => event.target.select()}
                />
                <Button className={styles.subtleActionButton} outline size="sm" onClick={() => void copy(link)}>
                  {tr('Copy link')} {index + 1}
                </Button>{' '}
                {password && (
                  <Button className={styles.subtleActionButton} outline size="sm" onClick={() => void copy(value)}>
                    {tr('Copy password')}
                  </Button>
                )}
              </div>
            );
          })}
          <div role="status">{values === null ? tr('Checking…') : status}</div>
        </div>
      )}
    </>
  );
}
