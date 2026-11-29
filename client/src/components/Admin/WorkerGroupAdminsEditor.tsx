import { useState } from 'react';
import { Button, Input } from 'reactstrap';
import type { WorkerGroup } from '../../domains/worker/workerGroupPorts';
import { WORKER_GROUP_ADMINS_MAX } from '../../../../shared/workerGroupAdmins.mjs';
import { WorkerGroupAdminsHelp } from '../Shared/WorkerGroupJoinChoiceHelp';
import styles from './AdminPage.module.scss';

type Props = {
  group: WorkerGroup;
  busy: boolean;
  /** Adds or removes one admin; resolves true once the Worker has saved the change. */
  onChange: (mode: 'add' | 'remove', address: string) => Promise<boolean>;
};

/** A group's admins: add one by address, or remove one while another stays. */
export default function WorkerGroupAdminsEditor({ group, busy, onChange }: Props) {
  const [draft, setDraft] = useState('');
  const admins = group.adminAddresses || [];
  const add = async () => {
    if (await onChange('add', draft)) setDraft('');
  };
  return (
    <div data-testid="ce-admin-worker-group-admins">
      <div className={styles.panelSubtitle}>
        Admins of {group.label}
        <WorkerGroupAdminsHelp runGroup={true} />
      </div>
      <div className={styles.formRow}>
        <Input
          data-testid="ce-admin-worker-group-admin-address"
          aria-label={`Admin address for ${group.label}`}
          value={draft}
          placeholder="0x…"
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button
          color="primary"
          disabled={busy || admins.length >= WORKER_GROUP_ADMINS_MAX}
          aria-label={`Add admin to ${group.label}`}
          onClick={() => void add()}
        >
          Add admin
        </Button>
      </div>
      {admins.map((address) => (
        <div key={address} className={styles.statusItem}>
          <span>{address}</span>
          <Button
            className={styles.dangerActionButton}
            size="sm"
            color="danger"
            outline
            // A group keeps at least one admin.
            disabled={busy || admins.length < 2}
            aria-label={`Remove admin ${address} from ${group.label}`}
            onClick={() => void onChange('remove', address)}
          >
            Remove
          </Button>
        </div>
      ))}
    </div>
  );
}
