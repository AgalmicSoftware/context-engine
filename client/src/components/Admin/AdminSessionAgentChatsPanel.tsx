/** @file AdminSessionAgentChatsPanel.tsx: an admin's reading and clearing of chats stored with the Session Agent. */
import { useState } from 'react';

import { fetchWorkerWithAuth } from '../../utilities/worker/workerAuth';
import { defaultStrictAllowDemoFallback } from '../../utilities/worker/workerSessionResolution.js';
import panel from './AdminSessionBackupPanel.module.scss';
import styles from './AdminSessionAgentChatsPanel.module.scss';
import SessionAgentAnswer from '../OnePageSession/SessionAgentAnswer';
import { displayLocale, tr, trPlural } from '../../utilities/i18n/translate';

type Chat = {
  id: string;
  day: string;
  answers: string;
  question: string;
  answer: string;
  by: string;
  name: string;
  // Whom the answer was fit for: an admin, or members of these groups; otherwise anyone its style reaches.
  forAdmins: boolean;
  groups: string[];
  // Asked without signing in.
  signedOut: boolean;
};

type Props = {
  workerUrl: string;
  sessionSlug: string;
  sessionConfig: Record<string, unknown> | null;
  account: string;
  // Only config admins are offered it; the Worker refuses everyone else, results admins included.
  canAdminWorker: boolean;
  postSignedRequest: (args: {
    action: string;
    path: string;
    body: Record<string, unknown>;
  }) => Promise<{ data?: unknown }>;
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const chatOf = (value: unknown): Chat => {
  const row = asRecord(value);
  return {
    id: text(row.id),
    day: text(row.day),
    answers: row.answers === 'detailed' ? tr('Detailed answer') : tr('General answer'),
    question: text(row.question),
    answer: text(row.answer),
    by: text(row.by),
    name: text(row.name),
    forAdmins: row.scope === 'admin',
    groups: (Array.isArray(row.groups) ? row.groups : []).map(text).filter(Boolean),
    signedOut: row.signedOut === true,
  };
};
// Who asked, only as far as they chose to say.
const asker = ({ by, name, signedOut }: Chat) =>
  [name, by, signedOut ? tr('not signed in') : ''].filter(Boolean).join(', ') || tr('No address or name');
// An admin's answer may hold what no member is given, so the export leaves it out.
const reach = ({ forAdmins, groups }: Chat) =>
  forAdmins
    ? ` · ${tr('Answered to an admin; not exported')}`
    : groups.length
      ? ` · ${tr('For {groups}', { groups: groups.join(', ') })}`
      : '';

/**
 * The chats people chose to store, newest first, a page at a time. Read with the admin's sign-in, so paging
 * takes no signature; deleting takes one.
 */
const AdminSessionAgentChatsPanel = ({
  workerUrl,
  sessionSlug,
  sessionConfig,
  account,
  canAdminWorker,
  postSignedRequest,
}: Props) => {
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [cursor, setCursor] = useState('');
  const [stored, setStored] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Deleting all takes a second click, on a button that says how many go.
  const [confirmingAll, setConfirmingAll] = useState(false);
  if (!canAdminWorker || !workerUrl) return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (caught) {
      setError((caught instanceof Error && caught.message) || tr('That didn’t work. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const readPage = async (from: string) => {
    const base = workerUrl.replace(/\/+$/, '');
    const query = new URLSearchParams({ slug: sessionSlug, ...(from ? { cursor: from } : {}) });
    const response = await fetchWorkerWithAuth(
      `${base}/admin/session-agent/chats?${query}`,
      { method: 'GET' },
      {
        sessionSlug,
        sessionConfig,
        context: { account },
        allowDemoFallback: defaultStrictAllowDemoFallback(),
        workerUrl: base,
      },
    );
    const result = asRecord(await response.json().catch(() => ({})));
    if (response.status === 404) {
      throw new Error(tr('This Session Worker doesn’t store chats yet. Update the Session Worker first.'));
    }
    if (!response.ok) {
      throw new Error(
        text(result.error) || tr('The Session Worker couldn’t list the chats ({status}).', { status: response.status }),
      );
    }
    const page = (Array.isArray(result.entries) ? result.entries : []).map(chatOf).filter((chat) => chat.id);
    setChats((shown) => (from && shown ? [...shown, ...page] : page));
    setCursor(text(result.cursor));
    setStored(Number(result.stored) || 0);
    setConfirmingAll(false);
  };

  const remove = (what: { ids: string[] } | { through: string }) =>
    run(async () => {
      await postSignedRequest({
        action: 'session-agent/chats/delete',
        path: '/admin/session-agent/chats/delete',
        body: { sessionSlug, ...what },
      });
      await readPage('');
    });

  return (
    <section
      className={panel.panel}
      aria-labelledby="admin-session-agent-chats-title"
      data-testid="ce-admin-session-agent-chats"
    >
      <h3 id="admin-session-agent-chats-title" className={panel.panelTitle}>
        {tr('Session Agent chats')}
      </h3>
      <p className={panel.statusNote}>
        {tr(
          'Chats people chose to store when asking the Session Agent, with their address or name only if they gave it.',
        )}
      </p>
      <div className={styles.buttons}>
        <button
          type="button"
          className={panel.actionButton}
          disabled={busy}
          onClick={() => void run(() => readPage(''))}
        >
          {chats ? tr('Refresh') : tr('Show stored chats')}
        </button>
        {chats?.length && !confirmingAll ? (
          <button type="button" className={panel.actionButton} disabled={busy} onClick={() => setConfirmingAll(true)}>
            {tr('Delete all')}
          </button>
        ) : null}
        {chats?.length && confirmingAll ? (
          <>
            <button
              type="button"
              className={panel.actionButton}
              disabled={busy}
              // Every chat up to the newest one shown, the ones not yet shown included; one
              // stored since the list was read stays, unread.
              onClick={() => void remove({ through: chats[0].id })}
            >
              {trPlural(stored, 'Delete the {count} stored chat', 'Delete all {count} stored chats', {
                count: stored.toLocaleString(displayLocale('en-US')),
              })}
            </button>
            <button
              type="button"
              className={panel.actionButton}
              disabled={busy}
              onClick={() => setConfirmingAll(false)}
            >
              {tr('Keep them')}
            </button>
          </>
        ) : null}
      </div>
      {chats ? (
        <p className={panel.statusNote} role="status">
          {stored === 0
            ? tr('No chats are stored.')
            : tr('{stored} stored; showing {shown}, newest first.', {
                stored: stored.toLocaleString(displayLocale('en-US')),
                shown: chats.length.toLocaleString(displayLocale('en-US')),
              })}
        </p>
      ) : null}
      {chats?.length ? (
        <ul className={styles.list}>
          {chats.map((chat) => (
            <li key={chat.id} className={styles.chat} data-testid="ce-admin-session-agent-chat">
              <p className={styles.meta}>
                {chat.day} · {chat.answers} · {asker(chat)}
                {reach(chat)}
              </p>
              <p>
                <strong>{tr('Asked:')}</strong> {chat.question}
              </p>
              <div>
                <strong>{tr('Answered:')}</strong> <SessionAgentAnswer text={chat.answer} />
              </div>
              <button
                type="button"
                className={panel.actionButton}
                disabled={busy}
                aria-label={tr('Delete the chat asking “{question}”', { question: chat.question.slice(0, 60) })}
                onClick={() => void remove({ ids: [chat.id] })}
              >
                {tr('Delete')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {chats && cursor ? (
        <button
          type="button"
          className={panel.actionButton}
          disabled={busy}
          onClick={() => void run(() => readPage(cursor))}
        >
          {tr('Show more')}
        </button>
      ) : null}
      {error && (
        <p className={panel.warningNote} role="alert">
          {error}
        </p>
      )}
    </section>
  );
};

export default AdminSessionAgentChatsPanel;
