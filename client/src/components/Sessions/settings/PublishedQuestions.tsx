import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faClock, faPen, faSyncAlt } from '@fortawesome/free-solid-svg-icons';
import React, { useEffect, useRef, useState } from 'react';
import {
  loadPublishedQuestionWordings,
  correctPublishedQuestion,
  sharePublishedQuestions,
  type PublishedQuestionWording,
} from '../../../domains/surveys/workerQuestionRevisions';
import { isSessionModeProfile, sessionAccessGroups } from '../setup/sessionSetupProfile';
import type { ContextGroup } from '../../../utilities/docLibrary/useContextGroups';
import { tr } from '../../../utilities/i18n/translate';
import styles from '../setup/SessionSetup.module.scss';
import board from './SettingsBoard.module.scss';

type Props = { account: string; providerLike: unknown; sessionConfig: Record<string, unknown>; sessionSlug: string };
type Edit = { question: PublishedQuestionWording; prompt: string; share?: boolean };

export const PublishedQuestions = ({ groups, ...input }: Props & { groups: ContextGroup[] }) => {
  const profile = input.sessionConfig.sessionModeProfile;
  const audience = isSessionModeProfile(profile) ? sessionAccessGroups(profile) : null;
  const groupNames = audience?.map((id) => groups.find((g) => g.groupId === id)?.label || id).join(', ');
  const [allowInvites, setAllowInvites] = useState(false);
  const [questions, setQuestions] = useState<PublishedQuestionWording[] | null>(null);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open && edit?.question.id) field.current?.focus();
  }, [open, edit?.question.id]);
  const load = async () => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setQuestions(await loadPublishedQuestionWordings(input));
    } catch {
      setError(tr('Couldn’t load published questions. Check your sign-in and try again.'));
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  const save = async () => {
    if (
      active.current ||
      !edit ||
      (edit.question.canShare && !edit.share) ||
      !edit.prompt.trim() ||
      edit.prompt.trim() === edit.question.prompt
    )
      return;
    active.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const ref = await correctPublishedQuestion(
        input,
        edit.share ? { ...edit.question, shareWithInvitees: true } : edit.question,
        edit.prompt,
      );
      setEdit(null);
      // Never submit again on a slow read after a successful write.
      const latest = await loadPublishedQuestionWordings(input).catch(() => null);
      const verified = latest?.some(
        (q) => q.ref === ref && q.id === edit.question.id && q.prompt === edit.prompt.trim(),
      );
      setQuestions(verified ? latest : null);
      setNotice(
        verified ? tr('Wording saved.') : tr('Correction sent. Refresh the list to check the published wording.'),
      );
    } catch (e) {
      setError(
        e instanceof Error && e.message === 'question_correction_stale'
          ? tr('This question changed since you opened it. Copy your edit, cancel and refresh the list.')
          : tr('Couldn’t confirm the correction. Check the published wording before trying again.'),
      );
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  const shareable = questions?.filter((q) => q.canShare) || [];
  const share = async () => {
    if (active.current || !allowInvites || !shareable.length) return;
    active.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await sharePublishedQuestions(input, shareable);
      const latest = await loadPublishedQuestionWordings(input);
      setQuestions(latest);
      if (
        !shareable.every((row) =>
          latest.some(
            (q) => q.id === row.id && q.prompt === row.prompt && q.canEdit && q.ref !== row.ref && !q.canShare,
          ),
        )
      )
        throw new Error('share_unconfirmed');
      setNotice(tr('Questions shared with invitees.'));
    } catch {
      // A partial save is possible. Never retry the entire selection.
      setQuestions(await loadPublishedQuestionWordings(input).catch(() => null));
      setError(tr('Couldn’t confirm all questions. Refresh the list and review what still needs sharing.'));
    } finally {
      active.current = false;
      setBusy(false);
      setAllowInvites(false);
    }
  };
  return (
    <div className={board.published} data-testid="ce-published-questions">
      <div className={board.actions}>
        <button
          type="button"
          className={styles.button}
          aria-expanded={open}
          onClick={() => {
            if (!open && !questions) void load();
            if (!busy) setAllowInvites(false);
            setOpen(!open);
          }}
        >
          {tr('Published questions')}
          {questions ? ' (' + questions.length + ')' : ''}
        </button>
        {open && !edit && !busy && !allowInvites && (
          <button
            type="button"
            className={board.iconAction}
            onClick={load}
            aria-label={tr('Refresh list')}
            title={tr('Refresh list')}
          >
            <FontAwesomeIcon icon={faSyncAlt} />
          </button>
        )}
      </div>
      {open && (
        <>
          {busy && (
            <span role="status">
              {allowInvites ? tr('Sharing questions…') : edit ? tr('Publishing correction…') : tr('Loading questions…')}
            </span>
          )}
          {error && (
            <p className={styles.errorText} role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className={styles.hint}>
              {notice}
            </p>
          )}
          {questions?.length === 0 && <p className={styles.hint}>{tr('No published questions yet.')}</p>}
          {groupNames && !!shareable.length && !edit && (
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={allowInvites}
                onChange={(event) => {
                  setNotice('');
                  setError('');
                  setAllowInvites(event.target.checked);
                }}
              />
              <span>{tr('Let invitees to {groups} read existing questions', { groups: groupNames })}</span>
            </label>
          )}
          {allowInvites && groupNames ? (
            <>
              <p className={styles.hint}>
                {tr('A valid invite link lets people read before signing in. Access to answers stays the same.')}
              </p>
              <button
                type="button"
                className={styles.button + ' ' + styles.primaryButton}
                disabled={busy || !shareable.length}
                onClick={share}
              >
                {tr('Share questions ({count})', { count: shareable.length })}
              </button>
            </>
          ) : (
            questions?.map((question) => (
              <article key={question.id}>
                {edit?.question.id === question.id ? (
                  <>
                    <textarea
                      aria-label={tr('New wording')}
                      className="form-control"
                      rows={3}
                      value={edit.prompt}
                      disabled={busy}
                      ref={field}
                      onChange={(event) => setEdit({ question, prompt: event.target.value })}
                    />
                    {question.choices?.length ? (
                      <small className={board.choices}>{question.choices.join(' · ')}</small>
                    ) : null}
                    <span className={styles.hint}>{tr('Existing answers stay.')}</span>
                    {question.canShare && groupNames && (
                      <label>
                        <input
                          type="checkbox"
                          checked={!!edit.share}
                          disabled={busy}
                          onChange={(event) => setEdit({ ...edit, share: event.target.checked })}
                        />
                        {tr('Share this wording with invitees to {groups}', { groups: groupNames })}
                      </label>
                    )}
                    <div className={board.actions}>
                      <button
                        type="button"
                        className={styles.button + ' ' + styles.primaryButton}
                        onClick={save}
                        disabled={
                          busy ||
                          (question.canShare && !edit.share) ||
                          !edit.prompt.trim() ||
                          edit.prompt.trim() === question.prompt
                        }
                      >
                        {tr('Save wording')}
                      </button>
                      <button
                        type="button"
                        className={styles.button}
                        disabled={busy}
                        onClick={() => {
                          setEdit(null);
                          setError('');
                        }}
                      >
                        {tr('Cancel')}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className={board.wording}>
                    <strong id={'ce-wording-' + question.id}>{question.prompt || tr('Unavailable question')}</strong>
                    {question.canEdit ? (
                      <button
                        type="button"
                        className={board.iconAction}
                        aria-label={tr('Edit wording')}
                        aria-describedby={'ce-wording-' + question.id}
                        title={tr('Edit wording')}
                        disabled={busy || !!edit}
                        onClick={() => {
                          setError('');
                          setNotice('');
                          setEdit({ question, prompt: question.prompt });
                        }}
                      >
                        <FontAwesomeIcon icon={faPen} />
                      </button>
                    ) : (
                      <span className={styles.hint}>{tr('Read only')}</span>
                    )}
                  </div>
                )}
                {question.history.length > 0 && (
                  <details>
                    <summary>
                      <FontAwesomeIcon icon={faClock} /> {tr('History')}
                    </summary>
                    {question.history.map((item, index) => (
                      <div key={index} className={board.history}>
                        {item.createdAtMs > 0 && (
                          <span className={styles.hint}>{new Date(item.createdAtMs).toLocaleString()}</span>
                        )}
                        <span>{item.prompt}</span>
                      </div>
                    ))}
                  </details>
                )}
              </article>
            ))
          )}
        </>
      )}
    </div>
  );
};
