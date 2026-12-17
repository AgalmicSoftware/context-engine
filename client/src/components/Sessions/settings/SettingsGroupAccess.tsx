import React, { useState } from 'react';
import {
  listWorkerGroupsAdmin,
  type PostSignedWorkerGroupRequest,
  type WorkerGroup,
} from '../../../domains/worker/workerGroupPorts';
import { tr } from '../../../utilities/i18n/translate';
import {
  isSessionModeProfile,
  PUBLIC_RESULTS,
  sessionAccessGroups,
  setSessionAccessGroups,
} from '../setup/sessionSetupProfile';
import type { SetupProfileEditor } from '../setup/setupSectionTypes';
import styles from '../setup/SessionSetup.module.scss';
import board from './SettingsBoard.module.scss';

type Props = {
  profile: unknown;
  editProfile: SetupProfileEditor;
  sessionSlug: string;
  sessionId: string;
  postSignedRequest: PostSignedWorkerGroupRequest;
};

export const SettingsGroupAccess = ({ profile, editProfile, sessionSlug, sessionId, postSignedRequest }: Props) => {
  const [groups, setGroups] = useState<WorkerGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [removing, setRemoving] = useState(false);
  if (!isSessionModeProfile(profile)) return null;
  const selected = sessionAccessGroups(profile);
  if (!selected)
    return profile.results.visibility === PUBLIC_RESULTS ? (
      <p className={styles.hint}>
        {tr('To restrict this session to a group, first change public results to members or own answers.')}
      </p>
    ) : null;
  const load = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const result = await listWorkerGroupsAdmin({ sessionSlug, sessionId, postSignedRequest });
      setGroups(result.groups);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };
  const choose = (next: string[]) => {
    setRemoving(false);
    editProfile((p) => setSessionAccessGroups(p, next));
  };
  const missing = groups ? selected.filter((id) => !groups.some((g) => g.groupId === id)) : [];
  return (
    <div className={board.groupAccess} data-testid="ce-settings-group-access">
      <div className={board.actions}>
        <strong>{tr('Session access')}</strong>
        <button type="button" className={styles.button} disabled={loading} onClick={load}>
          {loading ? tr('Loading groups…') : groups ? tr('Refresh groups') : tr('Choose groups')}
        </button>
      </div>
      {failed && (
        <p className={styles.errorText} role="alert">
          {tr('Couldn’t load groups. Check your sign-in and try again.')}
        </p>
      )}
      {selected.length ? (
        <p className={styles.hint}>
          {tr(
            'Only selected groups and session admins can take part. Invite links let people read before signing in. Share older questions under Content → Questions.',
          )}
        </p>
      ) : (
        <p className={styles.hint}>{tr('No group required. Choose a group to restrict the whole session.')}</p>
      )}
      {selected.length > 0 && profile.results.visibility === 'session_member_full' && (
        <p role="alert" className={styles.hint}>
          {tr('Anyone with the invite link can read everyone’s answers before signing in.')}{' '}
          {tr('For private answers, choose “Each person sees their own answers” under Results visibility.')}
        </p>
      )}
      {groups &&
        (groups.length === 0 ? (
          <p className={styles.hint}>{tr('Create a group under Content → Groups first.')}</p>
        ) : (
          <div role="group" aria-label={tr('Groups allowed into the session')}>
            {groups.map((group) => {
              const on = selected.includes(group.groupId);
              const why =
                group.joinMode === 'open'
                  ? tr('Anyone can join')
                  : group.joinMode === 'group_password' && !group.passwordSet
                    ? tr('Set a group password first')
                    : '';
              return (
                <label key={group.groupId}>
                  <input
                    type="checkbox"
                    aria-label={group.label}
                    checked={on}
                    disabled={loading || (!on && !!why)}
                    onChange={(e) => {
                      if (!e.target.checked && selected.length === 1) setRemoving(true);
                      else
                        choose(
                          e.target.checked
                            ? [...selected, group.groupId]
                            : selected.filter((id) => id !== group.groupId),
                        );
                    }}
                  />
                  <span>
                    {group.label}
                    {why && <span className={styles.hint}> · {why}</span>}
                  </span>
                </label>
              );
            })}
          </div>
        ))}
      {missing.length > 0 && (
        <p role="alert" className={styles.errorText}>
          {tr('A selected group is no longer listed. Its access rule is still in place.')}
        </p>
      )}
      {selected.length > 0 &&
        (removing ? (
          <div>
            <p>{tr('Anyone can read the context after you save. Older questions may still require group access.')}</p>
            <div className={board.actions}>
              <button className={styles.button} type="button" onClick={() => setRemoving(false)}>
                {tr('Keep restriction')}
              </button>
              <button className={styles.button} type="button" onClick={() => choose([])}>
                {tr('Allow access without a group')}
              </button>
            </div>
          </div>
        ) : (
          (!groups || missing.length > 0) && (
            <button type="button" className={styles.button} onClick={() => setRemoving(true)}>
              {tr('Remove group restriction')}
            </button>
          )
        ))}
    </div>
  );
};
