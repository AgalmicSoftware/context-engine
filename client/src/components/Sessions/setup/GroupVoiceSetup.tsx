import { useEffect, useRef, useState } from 'react';
import type { GroupAdminTarget } from '../../../domains/worker/groupLinkCopies';
import { listWorkerGroupsAdmin, type WorkerGroup } from '../../../domains/worker/workerGroupPorts';
import { checkOpenAiVoiceKey, type SetupVoiceModel } from '../../../utilities/audio/openAiVoiceKey';
import { tr } from '../../../utilities/i18n/translate';
import { WORKER_GROUP_JOIN_LABELS } from '../../Shared/WorkerGroupJoinChoiceHelp';
import type { GroupAccess, GroupProposal } from './groupAccessVoice';
import SetupVoice from './SetupVoice';
import styles from './SessionSetup.module.scss';

type Props = {
  target: GroupAdminTarget;
  initialKey?: string;
  groups?: WorkerGroup[];
  onLoaded?: (groups: WorkerGroup[]) => void;
  onChange?: GroupAccess['changed'];
};
type Receipt = { state: Parameters<GroupAccess['report']>[0]; task: GroupProposal };

function Progress({ state, task }: Receipt) {
  const group = task.group.label;
  return (
    <div role="status" data-testid="ce-group-voice-progress">
      <strong>{group}</strong> · {WORKER_GROUP_JOIN_LABELS[task.group.joinMode]}{' '}
      {task.address || (task.group.joinMode === 'one_use' ? '× ' + task.count : '')}
      <div>
        {state === 'review'
          ? tr('Say “Confirm {group}” to save.', { group })
          : state === 'saved'
            ? tr('Saved')
            : state === 'saving'
              ? tr('Saving…')
              : tr('Check Admin before trying again.')}
      </div>
    </div>
  );
}

// Deliberately separate from the /new drafting call. A signed group list and an
// explicit Start are required before opening the microphone for admin work.
export default function GroupVoiceSetup({ target, initialKey = '', groups, onLoaded, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState<WorkerGroup[]>([]);
  const [voice, setVoice] = useState<SetupVoiceModel | null>(null);
  const [address, setAddress] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const close = () => {
    request.current++;
    setOpen(false);
    setKey('');
    setMessage('');
    setChecking(false);
    setVoice(null);
    setAddress('');
    setReceipt(null);
  };
  const start = async () => {
    const attempt = ++request.current;
    setChecking(true);
    setMessage('');
    try {
      const available = (await listWorkerGroupsAdmin(target)).groups;
      if (attempt !== request.current) return;
      onLoaded?.(available);
      if (!available.some((group) => group.joinMode !== 'open')) {
        setMessage(tr('Check Admin before trying again.'));
        return;
      }
      const result = await checkOpenAiVoiceKey(key.trim());
      if (attempt !== request.current) return;
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      setLoaded(available);
      setVoice(result.model);
    } catch {
      if (attempt === request.current) setMessage(tr('Could not load worker groups.'));
    } finally {
      if (attempt === request.current) setChecking(false);
    }
  };
  if (!open)
    return (
      <button
        type="button"
        className={styles.button}
        data-testid="ce-group-voice-open"
        onClick={() => {
          setKey(initialKey);
          setOpen(true);
        }}
      >
        {tr('Finish group setup by voice')}
      </button>
    );
  const available = groups ?? loaded;
  const direct = available.filter((group) => group.joinMode === 'admin_add');
  return (
    <div className={styles.suggestionBox} data-testid="ce-group-voice">
      <p className={styles.hint}>{tr('OpenAI charges for calls. Confirm each group by voice. No links are sent.')}</p>
      <p className={styles.hint}>
        {tr(
          'Copy links later in Admin → Content → Groups → Saved links. Use this browser and admin account. Clearing site data removes the copies.',
        )}
      </p>
      {!voice ? (
        <>
          <label className={styles.field}>
            {tr('OpenAI key')}
            <input
              type="password"
              autoComplete="off"
              value={key}
              disabled={checking}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <div className={styles.buttonRow}>
            <button
              className={styles.button}
              type="button"
              disabled={checking || !key.trim()}
              onClick={() => void start()}
            >
              {checking ? tr('Checking…') : tr('Start talking')}
            </button>
            <button className={styles.button} type="button" onClick={close}>
              {tr('Cancel')}
            </button>
          </div>
          {message && <p role="alert">{message}</p>}
        </>
      ) : (
        <>
          <SetupVoice
            apiKey={key}
            model={voice}
            draft={{}}
            onApply={() => {}}
            onChanged={() => {}}
            onClose={close}
            access={{
              target,
              groups: available,
              address: address.trim(),
              report: (state, task) => {
                if (state === 'saved' && task.address)
                  setAddress((value) => (value.trim() === task.address ? '' : value));
                setReceipt(state === 'cancelled' ? null : { state, task });
              },
              changed: (patch) => {
                setLoaded((current) =>
                  current.map((group) => (group.groupId === patch.groupId ? { ...group, ...patch } : group)),
                );
                onChange?.(patch);
              },
            }}
          />
          {direct.length > 0 && (
            <label className={styles.field}>
              {tr('Member address')} · {direct.map((group) => group.label).join(', ')}
              <input
                aria-label={tr('Member address')}
                autoComplete="off"
                value={address}
                placeholder="0x…"
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
          )}
          {receipt && <Progress {...receipt} />}
        </>
      )}
    </div>
  );
}
