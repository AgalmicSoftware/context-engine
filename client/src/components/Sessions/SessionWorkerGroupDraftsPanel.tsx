import { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretRight, faCaretUp, faPen, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons';
import { ALL_WORKER_GROUP_JOIN_MODES, WORKER_GROUP_JOIN_LABELS } from '../Shared/WorkerGroupJoinChoiceHelp';
import WorkerGroupCreateForm from '../Shared/WorkerGroupCreateForm';
import styles from './SessionWizard.module.scss';
import { SetupHelp, setupHelpId } from './setup/SetupPrimitives';
import { MAX_PENDING_WORKER_GROUP_DRAFTS, type PendingWorkerGroupDraft } from './sessionWizardPendingWorkerGroups';
import { tr, trPlural } from '../../utilities/i18n/translate';

const GROUPS_HELP = tr(
  'Each group is made after this session’s Worker is deployed and verified. You can also add groups later.',
);

type SessionWorkerGroupDraftsPanelProps = {
  drafts?: PendingWorkerGroupDraft[];
  memberCeiling: number;
  /** Adds an empty group, named in its own form. */
  onAdd: (label: string, category?: string) => void;
  onRemove: (groupId: string) => void;
  onUpdate: (groupId: string, patch: Partial<PendingWorkerGroupDraft>) => void;
};

const getDraftTitle = (draft: PendingWorkerGroupDraft, index: number): string =>
  draft.label.trim()
    ? tr('Group {number}: {name}', { number: index + 1, name: draft.label.trim() })
    : tr('Group {number}', { number: index + 1 });

const getDraftDomId = (groupId: string, index: number): string => {
  const safeGroupId = groupId.replace(/[^a-zA-Z0-9_-]/g, '-');
  return `ce-new-worker-group-draft-${safeGroupId || index + 1}`;
};

const CATEGORY_HELP = tr(
  'For example, add a Region category with groups for Africa, Asia and Europe. Each group has its own joining rules.',
);
const SessionWorkerGroupDraftsPanel = ({
  drafts = [],
  memberCeiling,
  onAdd,
  onRemove,
  onUpdate,
}: SessionWorkerGroupDraftsPanelProps) => {
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const activeGroupIds = new Set(drafts.map((draft) => draft.groupId));
    setCollapsedGroupIds((current) => {
      const next = new Set([...current].filter((groupId) => activeGroupIds.has(groupId)));
      return next.size === current.size ? current : next;
    });
  }, [drafts]);

  // After Create group, the new group's name, so the next step is where focus lands.
  const [focusNewest, setFocusNewest] = useState(false);
  useEffect(() => {
    if (!focusNewest || !drafts.length) return;
    setFocusNewest(false);
    const newest = drafts.length - 1;
    document.getElementById(`${getDraftDomId(drafts[newest].groupId, newest)}-input`)?.focus();
  }, [drafts, focusNewest]);

  const full = drafts.length >= MAX_PENDING_WORKER_GROUP_DRAFTS;
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const editor = useRef<HTMLInputElement>(null);
  const addCategory = useRef<HTMLButtonElement>(null);
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const categories = new Map<string, string>();
  drafts.forEach(({ category }) => {
    if (category && !categories.has(category.toLowerCase())) categories.set(category.toLowerCase(), category);
  });
  const categoryNames = [...categories.values()];
  const inCategory = (draft: PendingWorkerGroupDraft, category: string) =>
    draft.category?.toLowerCase() === category.toLowerCase();
  const startEditing = (category: string) => {
    setName(category);
    setEditing(category);
  };
  useEffect(() => {
    if (editing !== null) {
      editor.current?.focus();
      editor.current?.select();
    }
  }, [editing]);
  const open = (category: string) => {
    setClosed((previous) => {
      const next = new Set(previous);
      next.delete(category);
      return next;
    });
  };
  const append = (category: string) => {
    if (full) return;
    open(category);
    onAdd('', category);
    setFocusNewest(true);
  };
  const finish = () => {
    setEditing(null);
    addCategory.current?.focus();
  };
  const saveCategory = (category: string) => {
    if (editing) {
      drafts.filter((d) => inCategory(d, editing)).forEach((d) => onUpdate(d.groupId, { category }));
      open(category);
    } else if (category) append(category);
    finish();
  };
  const taken = categories.has(name.trim().toLowerCase()) && name.trim().toLowerCase() !== editing?.toLowerCase();
  const canSave = name.trim() && !taken && (editing || !full);
  const categoryEditor = (
    <div className={styles.groupCategoryEditor}>
      <label>
        {tr('Group category')}
        <input
          ref={editor}
          type="text"
          maxLength={64}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              if (canSave) saveCategory(name.trim());
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              finish();
            }
          }}
        />
      </label>
      <button type="button" disabled={!canSave} onClick={() => saveCategory(name.trim())}>
        {editing ? tr('Save') : tr('Add group')}
      </button>
      <button type="button" onClick={finish}>
        {tr('Cancel')}
      </button>
      {editing ? (
        <button type="button" onClick={() => saveCategory('')}>
          {tr('Remove category')}
        </button>
      ) : null}
      {taken ? <span role="status">{tr('That category already exists.')}</span> : null}
    </div>
  );
  const toggleDraftCollapsed = (groupId: string) => {
    setCollapsedGroupIds((current) => {
      const next = new Set(current);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  };

  const renderGroup = (draft: PendingWorkerGroupDraft, index: number) => {
    const title = getDraftTitle(draft, index);
    const draftDomId = getDraftDomId(draft.groupId, index);
    const titleId = `${draftDomId}-title`;
    const bodyId = `${draftDomId}-body`;
    const collapsed = collapsedGroupIds.has(draft.groupId);
    return (
      <article
        key={draft.groupId}
        className={styles.pendingWorkerGroupCard}
        data-testid="ce-new-worker-group-draft"
        data-ce-group-index={index}
        data-collapsed={collapsed}
        aria-labelledby={titleId}
      >
        <div className={styles.pendingWorkerGroupCardHeader}>
          <div className={styles.pendingWorkerGroupCardTitleWrap}>
            <h4 id={titleId}>{collapsed && draft.label.trim() ? draft.label.trim() : title}</h4>
            {collapsed ? (
              <span>
                {draft.joinMode === 'open'
                  ? tr('Open')
                  : draft.joinMode === 'one_use'
                    ? tr('Invite link')
                    : WORKER_GROUP_JOIN_LABELS[draft.joinMode]}
              </span>
            ) : null}
          </div>
          <div className={styles.pendingWorkerGroupCardActions}>
            <button
              type="button"
              className={styles.pendingWorkerGroupIconButton}
              onClick={() => toggleDraftCollapsed(draft.groupId)}
              aria-expanded={!collapsed}
              aria-controls={bodyId}
              aria-label={collapsed ? tr('Expand {title}', { title }) : tr('Collapse {title}', { title })}
              data-ce-control-appearance="frameless"
            >
              <FontAwesomeIcon icon={collapsed ? faPen : faCaretUp} />
            </button>
            <button
              type="button"
              className={styles.pendingWorkerGroupIconButton}
              onClick={() => onRemove(draft.groupId)}
              aria-label={tr('Remove {group}', {
                group: draft.label || tr('Group {number}', { number: index + 1 }),
              })}
              data-ce-control-appearance="frameless"
            >
              <FontAwesomeIcon icon={faTrash} />
            </button>
          </div>
        </div>
        <div id={bodyId} className={styles.pendingWorkerGroupCardBody} hidden={collapsed}>
          {categoryNames.length ? (
            <label className={styles.groupCategoryField}>
              {tr('Group category')}
              <select
                aria-label={tr('Group category for {name}', { name: draft.label || title })}
                value={categories.get(draft.category?.toLowerCase() || '') || ''}
                onChange={(event) => onUpdate(draft.groupId, { category: event.target.value })}
              >
                <option value="">{tr('None')}</option>
                {categoryNames.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <WorkerGroupCreateForm
            embedded={true}
            busy={false}
            description={draft.description}
            descriptionTestId="ce-new-worker-group-draft-description"
            imageFile={draft.imageFile || null}
            imageTestId="ce-new-worker-group-draft-image"
            imageUrl={draft.imageUrl}
            tags={draft.tags}
            documentURLs={draft.documentURLs}
            memberLimit={draft.memberLimit}
            memberLimitMax={memberCeiling}
            joinEndsAt={draft.joinEndsAt}
            adminAddresses={draft.adminAddress ? [draft.adminAddress] : []}
            joinModes={ALL_WORKER_GROUP_JOIN_MODES}
            joinMode={draft.joinMode}
            joinModeTestId="ce-new-worker-group-draft-join-mode"
            label={draft.label}
            labelTestId="ce-new-worker-group-draft-label"
            idPrefix={draftDomId}
            memberVisibility={draft.memberVisibility}
            memberVisibilityTestId="ce-new-worker-group-draft-visibility"
            removalAuth={draft.removalAuth}
            removalAuthTestId="ce-new-worker-group-draft-removal-auth"
            rootTestId="ce-new-worker-group-draft-form"
            sessionSlug="pending-session"
            submitTestId="ce-new-worker-group-draft-submit"
            deferImageUpload={true}
            deferredImageStatusText={tr(
              'Image ready in this tab. It will upload after the session Worker is deployed.',
            )}
            onDescriptionChange={(description) => onUpdate(draft.groupId, { description })}
            onDocumentURLsChange={(documentURLs) => onUpdate(draft.groupId, { documentURLs })}
            onImageFileChange={(imageFile) => onUpdate(draft.groupId, { imageFile })}
            onImageUrlChange={(imageUrl) => onUpdate(draft.groupId, { imageUrl })}
            onJoinEndsAtChange={(joinEndsAt) => onUpdate(draft.groupId, { joinEndsAt })}
            onJoinModeChange={(joinMode) => onUpdate(draft.groupId, { joinMode })}
            onLabelChange={(label) => onUpdate(draft.groupId, { label })}
            onMemberLimitChange={(memberLimit) => onUpdate(draft.groupId, { memberLimit })}
            onMemberVisibilityChange={(memberVisibility) => onUpdate(draft.groupId, { memberVisibility })}
            onRemovalAuthChange={(removalAuth) => onUpdate(draft.groupId, { removalAuth })}
            onAdminAddressesChange={(admins) => onUpdate(draft.groupId, { adminAddress: admins[0] || '' })}
            onTagsChange={(tags) => onUpdate(draft.groupId, { tags })}
            onReset={() => undefined}
            onSubmit={() => undefined}
          />
        </div>
      </article>
    );
  };
  return (
    <div className={styles.pendingWorkerGroups} data-testid="ce-new-worker-group-drafts">
      <div className={styles.pendingWorkerGroupsHeader}>
        <div>
          <span className={styles.pendingWorkerGroupsTitle}>
            <strong>{tr('Groups to create')}</strong>
            <SetupHelp id="ce-new-worker-groups" label={tr('Groups to create')} help={GROUPS_HELP} />
          </span>
          <span>
            {drafts.length
              ? trPlural(drafts.length, '{count} queued', '{count} queued', { count: drafts.length })
              : tr('Optional')}
          </span>
        </div>
      </div>

      <div className={styles.pendingWorkerGroupAddRow}>
        <button
          type="button"
          onClick={() => {
            onAdd('');
            setFocusNewest(true);
          }}
          disabled={full}
          aria-describedby={setupHelpId('ce-new-worker-groups')}
          data-testid="ce-new-worker-group-add"
        >
          <FontAwesomeIcon icon={faPlus} aria-hidden="true" /> {tr('Add group')}
        </button>
        <span className={styles.pendingWorkerGroupsTitle}>
          <button
            type="button"
            ref={addCategory}
            onClick={() => startEditing('')}
            aria-expanded={editing === ''}
            aria-describedby={setupHelpId('ce-new-group-category')}
            disabled={full}
            data-testid="ce-new-group-category"
          >
            <FontAwesomeIcon icon={faPlus} aria-hidden="true" /> {tr('Add group category')}
          </button>
          <SetupHelp id="ce-new-group-category" label={tr('Group category')} help={CATEGORY_HELP} />
        </span>
      </div>
      {editing === '' ? categoryEditor : null}
      {categoryNames.map((category) => {
        const rows = drafts.filter((d) => inCategory(d, category));
        const collapsed = closed.has(category);
        return (
          <div className={styles.groupCategory} key={category}>
            <div className={styles.groupCategoryHeader}>
              <button
                type="button"
                aria-expanded={!collapsed}
                onClick={() => (collapsed ? open(category) : setClosed(new Set([...closed, category])))}
              >
                <FontAwesomeIcon icon={collapsed ? faCaretRight : faCaretDown} aria-hidden="true" />
                <strong>{category}</strong>
                <span>{trPlural(rows.length, '{count} group', '{count} groups', { count: rows.length })}</span>
              </button>
              <button
                type="button"
                aria-label={tr('Rename {name}', { name: category })}
                onClick={() => startEditing(category)}
              >
                <FontAwesomeIcon icon={faPen} aria-hidden="true" />
              </button>
            </div>
            {editing === category ? categoryEditor : null}
            <div className={styles.pendingWorkerGroupList} hidden={collapsed}>
              {rows.map((d) => renderGroup(d, drafts.indexOf(d)))}
              <button
                type="button"
                disabled={full}
                aria-label={tr('Add group to {name}', { name: category })}
                onClick={() => append(category)}
              >
                <FontAwesomeIcon icon={faPlus} aria-hidden="true" /> {tr('Add group')}
              </button>
            </div>
          </div>
        );
      })}
      {drafts.some((d) => !d.category) ? (
        <div className={styles.pendingWorkerGroupList}>
          {drafts.map((draft, index) => (draft.category ? null : renderGroup(draft, index)))}
        </div>
      ) : null}
    </div>
  );
};

export default SessionWorkerGroupDraftsPanel;
