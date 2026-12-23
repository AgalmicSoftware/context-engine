import { useState } from 'react';
import { Button, Input, Modal, ModalBody } from 'reactstrap';
import { utils } from 'ethers';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCopy, faQuestionCircle } from '@fortawesome/free-solid-svg-icons';
import { MAX_RESULTS_ADMINS } from '@ce-shared/sessionConfigEdits.mjs';
import CETooltip from '../Shared/CETooltip';
import { HelpButton } from '../Shared/WorkerGroupJoinChoiceHelp';
import dialogStyles from '../Shared/RecoveryKeyDialog.module.scss';
import {
  isSessionAdmin,
  listSessionAdmins,
  sessionAdminAddresses,
} from '../../utilities/session/sessionCapabilityProjection';
import { generateBlockieDataUrl } from '../../utilities/ui/blockieAvatars';
import { getShortenedAddress } from '../../utilities/ui/displayHelpers.js';
import { copyText } from '../../utilities/ui/copyText';
import { notify } from '../../utilities/ui/notify.js';
import { describeAdminRole } from './adminPageHelpers';
import pageStyles from './AdminPage.module.scss';
import styles from './AdminConsole.module.scss';
import { tr } from '../../utilities/i18n/translate';

type Role = 'registry' | 'original' | 'full' | 'results';
type Admin = { address: string; role: Role };
/** The roles a session's Worker can tell apart today, and none. */
export type AdminRoleChoice = 'full' | 'results' | 'none';
type Choice = AdminRoleChoice;

const lower = (value: unknown): string => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const addressList = (value: unknown): string[] => (Array.isArray(value) ? value.map(lower).filter(Boolean) : []);

/** Every admin the session's settings name: the full admins first, then those who only build results. */
export const listConsoleAdmins = (config: unknown): Admin[] => {
  const full: Admin[] = listSessionAdmins(config);
  const taken = new Set(full.map((admin) => lower(admin.address)));
  const results = addressList((config as Record<string, unknown> | null)?.resultsAdminAddresses)
    .filter((address, index, all) => !taken.has(address) && all.indexOf(address) === index)
    .map((address): Admin => ({ address, role: 'results' }));
  return [...full, ...results];
};

/** The settings change that gives `address` the role `to`: only the lists that change. */
export const adminRolePatch = (config: unknown, address: string, to: Choice): Record<string, string[]> => {
  const record = (config || {}) as Record<string, unknown>;
  const who = lower(address);
  const full = sessionAdminAddresses(record.adminAddresses).map(lower);
  const results = addressList(record.resultsAdminAddresses);
  // Someone who already has the role is left as they are, in whichever lists name them.
  if (to === (full.includes(who) ? 'full' : results.includes(who) ? 'results' : 'none')) return {};
  const without = (list: string[]) => list.filter((entry) => entry !== who);
  const nextFull = to === 'full' ? [...without(full), who] : without(full);
  const nextResults = to === 'results' ? [...without(results), who] : without(results);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((entry, index) => entry === b[index]);
  return {
    ...(same(full, nextFull) ? {} : { adminAddresses: nextFull }),
    ...(same(results, nextResults) ? {} : { resultsAdminAddresses: nextResults }),
  };
};

const roleName = (role: Role): string => (role === 'results' ? tr('Results admin') : describeAdminRole(role));
const roleAllows = (role: Role | 'none'): string =>
  role === 'results'
    ? tr(
        'Builds the debate atlas and the risk matrix, and updates the Session Agent, in Results. Nothing else: no settings, no groups, no private answers.',
      )
    : role === 'none'
      ? tr('No longer an admin of this session. They keep their own account and answers.')
      : tr(
          'Everything: settings, questions, groups, private answers, keys, backups, the Worker and the admin list itself.',
        );

type Props = {
  sessionConfig: unknown;
  account: string;
  /** Whether the signed-in account may change other admins: today, any full admin of a Worker-hosted session. */
  canChange: boolean;
  /** Whether this session's Worker keeps a list of results admins. */
  takesResultsAdmins: boolean;
  /** Gives one admin a role; rejects with the reason when the Worker refuses. */
  onSave: (address: string, role: AdminRoleChoice) => Promise<void>;
};

type GrantProps = Pick<Props, 'sessionConfig' | 'account' | 'onSave'> & { help?: string };

export const AddFullAdmin = ({ sessionConfig, account, onSave, help }: GrantProps) => {
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [added, setAdded] = useState(false);
  const valid = /^0x[0-9a-fA-F]{40}$/.test(address) && !/^0x0{40}$/.test(address) && utils.isAddress(address);
  const known = valid && (lower(account) === lower(address) || isSessionAdmin(sessionConfig, address));
  const save = async () => {
    if (!valid || known || saving || added) return;
    setSaving(true);
    setProblem('');
    try {
      await onSave(lower(address), 'full');
      setAdded(true);
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : tr('Saving it failed.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className={pageStyles.addAdmin}>
      <div>
        <label htmlFor="ce-admin-public-address">{tr('Context Engine address')}</label>
        {help && (
          <HelpButton label={tr('About {setting}', { setting: tr('Context Engine address') })}>{help}</HelpButton>
        )}
      </div>
      <Input
        id="ce-admin-public-address"
        type="textarea"
        rows={address ? 2 : 1}
        placeholder="0x…"
        value={address}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={saving}
        aria-describedby="ce-admin-grant-info"
        aria-invalid={!!address && !valid}
        onChange={(event) => {
          setAddress(event.target.value.trim());
          setAdded(false);
          setProblem('');
        }}
      />
      <p id="ce-admin-grant-info" role="status">
        {added
          ? tr('Full admin added.')
          : known
            ? tr('Already a full admin.')
            : address && !valid
              ? tr('Enter a valid public address starting with 0x.')
              : valid &&
                tr(
                  'Full admins can read all answers, change settings and manage admins until removed. Adding an admin signs all participants out.',
                )}
      </p>
      {problem && <p role="alert">{problem}</p>}
      {!added && !known && (
        <Button type="button" className={pageStyles.actionButton} disabled={!valid || saving} onClick={save}>
          {saving ? tr('Saving…') : tr('Add full admin')}
        </Button>
      )}
    </section>
  );
};

const AdminAdminsPanel = ({ sessionConfig, account, canChange, takesResultsAdmins, onSave }: Props) => {
  const admins = listConsoleAdmins(sessionConfig);
  const [openAddress, setOpenAddress] = useState('');
  const [choice, setChoice] = useState<Choice>('full');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const open = admins.find((admin) => admin.address === openAddress);
  const me = lower(account);
  const show = (admin: Admin) => {
    setOpenAddress(admin.address);
    setChoice(admin.role === 'results' ? 'results' : 'full');
    setProblem('');
  };
  const copyAddress = async (address: string) => {
    if (await copyText(address)) notify.success(tr('Copied to clipboard'));
    else notify.error(tr("Copying isn't allowed here. Copy the address yourself: {address}", { address }));
  };

  // Why this person's role stays as it is, or '' when the signed-in admin may change it.
  const fixedReason = (admin: Admin): string =>
    admin.role === 'registry'
      ? tr('An on-chain session has one admin, the one its registry names. It is changed there.')
      : admin.role === 'original'
        ? tr('The original admin created the session, and that role stays with them.')
        : !canChange
          ? tr('Only a full admin of this session changes who its admins are.')
          : lower(admin.address) === me
            ? tr('You can’t change your own role. Another full admin can.')
            : '';
  const patch = open ? adminRolePatch(sessionConfig, open.address, choice) : {};
  const changed = Object.keys(patch).length > 0;
  const tooManyResults = (patch.resultsAdminAddresses?.length || 0) > MAX_RESULTS_ADMINS;
  const save = async () => {
    setSaving(true);
    setProblem('');
    try {
      if (open) await onSave(open.address, choice);
      setOpenAddress('');
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : tr('Saving it failed.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={`${styles.card} ${pageStyles.widePanel}`} data-testid="ce-admin-admins">
      <div className={styles.cardTitleRow}>
        <h2 className={styles.cardTitle}>
          {tr('Admins')}{' '}
          <FontAwesomeIcon icon={faQuestionCircle} id="ce-admin-admins-tip" tabIndex={0} className={styles.muted} />
        </h2>
        <CETooltip placement="right" trigger="hover focus click" target="ce-admin-admins-tip">
          {tr(
            'Select a person to see what their role allows. Group admins look after one group each; they are set on the group, under Content.',
          )}
        </CETooltip>
      </div>
      {canChange && (
        <details className={pageStyles.workerTokens}>
          <summary>{tr('Add an admin')}</summary>
          <AddFullAdmin key={account} account={account} sessionConfig={sessionConfig} onSave={onSave} />
        </details>
      )}
      {admins.length ? (
        <table className={styles.adminTable}>
          <thead>
            <tr>
              <th scope="col">{tr('Admin')}</th>
              <th scope="col">{tr('Role')}</th>
              <th scope="col">{tr('Can do')}</th>
            </tr>
          </thead>
          <tbody>
            {admins.map((admin) => {
              const avatar = generateBlockieDataUrl(admin.address);
              return (
                // A click anywhere on the row opens it; the keyboard and a screen reader use the button on the address.
                <tr
                  key={admin.address}
                  className={styles.adminRow}
                  data-testid="ce-admin-admin-row"
                  onClick={() => show(admin)}
                >
                  <td>
                    <span className={styles.adminWho}>
                      {avatar ? <img src={avatar} alt="" /> : null}
                      <button
                        type="button"
                        className={styles.adminOpen}
                        data-ce-control-appearance="frameless"
                        title={admin.address}
                        aria-label={tr('{address}: {role}', { address: admin.address, role: roleName(admin.role) })}
                        onClick={(event) => {
                          event.stopPropagation();
                          show(admin);
                        }}
                      >
                        <code className={styles.adminAddress}>{getShortenedAddress(admin.address, false)}</code>
                      </button>
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={tr('Copy {address}', { address: admin.address })}
                        onClick={(event) => {
                          event.stopPropagation();
                          void copyAddress(admin.address);
                        }}
                      >
                        <FontAwesomeIcon icon={faCopy} />
                      </button>
                      {lower(admin.address) === me ? <span className={styles.chip}>{tr('You')}</span> : null}
                    </span>
                  </td>
                  <td>
                    <span className={styles.chip}>{roleName(admin.role)}</span>
                  </td>
                  <td>{admin.role === 'results' ? tr('Results only') : tr('Everything')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className={styles.muted}>{tr('This session’s settings name no admin yet.')}</p>
      )}
      {open ? (
        <Modal
          isOpen
          toggle={() => (saving ? undefined : setOpenAddress(''))}
          labelledBy="ce-admin-role-title"
          contentClassName={dialogStyles.dialog}
        >
          <ModalBody data-testid="ce-admin-role-dialog">
            <h2 id="ce-admin-role-title">{roleName(open.role)}</h2>
            <p className={dialogStyles.fingerprint}>{open.address}</p>
            {fixedReason(open) ? (
              <>
                <p>{roleAllows(open.role)}</p>
                <p>{fixedReason(open)}</p>
              </>
            ) : (
              <>
                <fieldset className={styles.choiceList} aria-label={tr('Role')}>
                  {(['full', ...(takesResultsAdmins ? ['results'] : []), 'none'] as Choice[]).map((key) => (
                    <label key={key} className={styles.choice}>
                      <input
                        type="radio"
                        name="ce-admin-role"
                        checked={choice === key}
                        disabled={saving}
                        onChange={() => setChoice(key)}
                      />
                      <span>
                        <strong>{key === 'none' ? tr('Not an admin') : roleName(key)}</strong>
                        {roleAllows(key)}
                      </span>
                    </label>
                  ))}
                </fieldset>
                {patch.adminAddresses ? (
                  <p className={styles.warning} role="note" data-testid="ce-admin-role-signs-out">
                    {tr(
                      'Changing who the full admins are signs every participant out. They sign in again, and nothing they wrote is lost.',
                    )}
                  </p>
                ) : null}
                {tooManyResults ? (
                  <p role="alert">{tr('A session has at most {max} results admins.', { max: MAX_RESULTS_ADMINS })}</p>
                ) : null}
                {problem ? <p role="alert">{problem}</p> : null}
                <button
                  type="button"
                  className={dialogStyles.primary}
                  disabled={!changed || tooManyResults || saving}
                  data-testid="ce-admin-role-save"
                  onClick={() => void save()}
                >
                  {saving ? tr('Saving…') : patch.adminAddresses ? tr('Save and sign participants out') : tr('Save')}
                </button>
              </>
            )}
            <button type="button" disabled={saving} onClick={() => setOpenAddress('')}>
              {fixedReason(open) ? tr('Close') : tr('Cancel')}
            </button>
          </ModalBody>
        </Modal>
      ) : null}
    </section>
  );
};

export default AdminAdminsPanel;
