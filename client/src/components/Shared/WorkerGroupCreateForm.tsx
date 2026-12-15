import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEraser, faPlus, faTimes } from '@fortawesome/free-solid-svg-icons';
import type {
  WorkerGroupJoinMode,
  WorkerGroupMemberVisibility,
  WorkerGroupRemovalAuth,
} from '../../domains/worker/workerGroupPorts';
import {
  MAX_WORKER_GROUP_IMAGE_BYTES,
  validateWorkerGroupImageFile,
} from '../../domains/worker/workerGroupImageUpload';
import createStyles from '../SBTs/CreateSBTGroup.module.scss';
import CompactImageChooser from './CompactImageChooser';
import { readCompactImageClipboard } from './compactImageClipboard';
import WorkerGroupRemovalAuthHelp, { WorkerGroupRemovalAuthOptions } from './WorkerGroupRemovalAuthHelp';
import {
  BASIC_WORKER_GROUP_JOIN_MODES,
  WorkerGroupAdminsHelp,
  WorkerGroupJoinDeadlineHelp,
  WorkerGroupJoinModeHelp,
  WorkerGroupJoinModeOptions,
  WorkerGroupListedHelp,
  WorkerGroupMemberLimitHelp,
} from './WorkerGroupJoinChoiceHelp';
import { generateWorkerGroupPassphrase } from '../SBTs/createSbtGroupPasswordHelpers';
import { workerGroupPasswordProblem } from '../../../../shared/workerGroupJoin.mjs';
import { WORKER_GROUP_ADMINS_MAX } from '../../../../shared/workerGroupAdmins.mjs';
import { getShortenedAddress } from '../../utilities/ui/displayHelpers.js';
import styles from './WorkerGroupCreateForm.module.scss';
import { displayLocale, tr } from '../../utilities/i18n/translate';

type WorkerGroupCreateFormProps = {
  busy: boolean;
  description: string;
  embedded?: boolean;
  deferredImageStatusText?: string;
  imageFile?: Blob | null;
  imageUrl: string;
  label: string;
  tags?: string[];
  documentURLs?: string[];
  memberLimit?: string;
  joinEndsAt?: string;
  /** The group's admins, in order. */
  adminAddresses?: string[];
  /** One of them who stays: the participant making the group. */
  fixedAdminAddress?: string;
  /** The session's Worker keeps several admins per group and lets them run it; one before keeps one. */
  offersGroupAdmins?: boolean;
  sessionName?: string;
  sessionSlug: string;
  status?: string;
  submitTestId: string;
  labelTestId: string;
  /** Makes the field ids unique where several forms share one page; defaults to the test ids. */
  idPrefix?: string;
  descriptionTestId: string;
  imageTestId: string;
  joinMode?: WorkerGroupJoinMode;
  joinModeTestId?: string;
  /** The choices this Worker offers; older Workers only the basic two. */
  joinModes?: WorkerGroupJoinMode[];
  /** Shown in the group list; offered only with onListedChange, for groups that aren't Public URL. */
  listed?: boolean;
  onListedChange?: (value: boolean) => void;
  /** A Group Password group's password; offered only with onGroupPasswordChange. */
  groupPassword?: string;
  onGroupPasswordChange?: (value: string) => void;
  /** The session's most members in a group. */
  // The session's "Most members in a group": the largest limit, and what a blank limit means.
  memberLimitMax: number;
  memberVisibility?: WorkerGroupMemberVisibility;
  memberVisibilityTestId?: string;
  removalAuth?: WorkerGroupRemovalAuth;
  removalAuthTestId?: string;
  participantDefaults?: boolean;
  onDescriptionChange: (value: string) => void;
  onDocumentURLsChange?: (value: string[]) => void;
  onImageFileChange?: (value: Blob | null) => void;
  onImageFileUpload?: (file: Blob) => Promise<string>;
  onImageUrlChange: (value: string) => void;
  onJoinEndsAtChange?: (value: string) => void;
  onJoinModeChange?: (value: WorkerGroupJoinMode) => void;
  onLabelChange: (value: string) => void;
  onMemberLimitChange?: (value: string) => void;
  onMemberVisibilityChange?: (value: WorkerGroupMemberVisibility) => void;
  onRemovalAuthChange?: (value: WorkerGroupRemovalAuth) => void;
  onAdminAddressesChange?: (value: string[]) => void;
  onTagsChange?: (value: string[]) => void;
  onReset: () => void;
  onSubmit: (preparedImageUrl?: string) => void;
  deferImageUpload?: boolean;
  submitDisabled?: boolean;
  submitLabel?: string;
  rootTestId?: string;
};

const sameAddress = (left: string, right: string): boolean =>
  !!left.trim() && left.trim().toLowerCase() === right.trim().toLowerCase();

type WorkerGroupCreateMessageProps = {
  actionLabel?: string;
  children: React.ReactNode;
  onAction?: () => void;
  sessionName?: string;
  sessionSlug: string;
  testId?: string;
};

const ActiveSessionContext = ({ sessionName, sessionSlug }: { sessionName?: string; sessionSlug: string }) => (
  <div className={styles.sessionContext} data-testid="ce-session-worker-group-create-active-session">
    <div className={styles.sessionContextCopy}>
      <span className={styles.sessionContextLabel}>{tr('Active session')}</span>
      <span className={styles.sessionContextName}>{sessionName || sessionSlug}</span>
    </div>
    <span className={styles.sessionContextSlug}>/{sessionSlug}</span>
  </div>
);

export const WorkerGroupCreateMessage = ({
  actionLabel,
  children,
  onAction,
  sessionName,
  sessionSlug,
  testId = 'ce-session-worker-group-create-message',
}: WorkerGroupCreateMessageProps) => (
  <section className={createStyles.createGroupExpanded} data-testid={testId}>
    <div className={createStyles.headerContainer}>
      <div className={createStyles.titleCluster}>
        <h1 className={createStyles.createGroupTitle}>{tr('Create Group')}</h1>
      </div>
    </div>
    <ActiveSessionContext sessionName={sessionName} sessionSlug={sessionSlug} />
    <div className={styles.messageBody}>
      <p>{children}</p>
      {actionLabel && onAction ? (
        <button type="button" className={styles.messageAction} onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  </section>
);

const WorkerGroupCreateForm = ({
  busy,
  deferredImageStatusText = tr('Image ready. It will upload after you sign in.'),
  description,
  descriptionTestId,
  deferImageUpload = false,
  embedded = false,
  imageFile,
  imageTestId,
  imageUrl,
  tags = [],
  documentURLs = [],
  memberLimit = '',
  joinEndsAt = '',
  adminAddresses = [],
  fixedAdminAddress = '',
  offersGroupAdmins = false,
  joinMode = 'open',
  joinModeTestId,
  joinModes = BASIC_WORKER_GROUP_JOIN_MODES,
  listed = true,
  onListedChange,
  groupPassword = '',
  onGroupPasswordChange,
  memberLimitMax,
  label,
  labelTestId,
  idPrefix = '',
  memberVisibility = 'session',
  memberVisibilityTestId,
  removalAuth = 'both',
  removalAuthTestId,
  onDescriptionChange,
  onDocumentURLsChange,
  onImageFileChange,
  onImageFileUpload,
  onImageUrlChange,
  onJoinEndsAtChange,
  onJoinModeChange,
  onLabelChange,
  onMemberLimitChange,
  onMemberVisibilityChange,
  onRemovalAuthChange,
  onAdminAddressesChange,
  onTagsChange,
  onReset,
  onSubmit,
  participantDefaults = false,
  sessionName,
  sessionSlug,
  status = '',
  submitDisabled = false,
  submitLabel = tr('Create Group'),
  submitTestId,
  rootTestId = 'ce-session-worker-group-create',
}: WorkerGroupCreateFormProps) => {
  const [useImageUrl, setUseImageUrl] = useState(true);
  const [internalImageFile, setInternalImageFile] = useState<Blob | null>(null);
  const [imageStatus, setImageStatus] = useState('');
  const [imageStatusTone, setImageStatusTone] = useState<'default' | 'loading' | 'error'>('default');
  const [imageUploadBusy, setImageUploadBusy] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [documentUrlInput, setDocumentUrlInput] = useState('');
  const [adminInput, setAdminInput] = useState('');
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
  const imageRequestIdRef = useRef(0);
  const previousImageUrlRef = useRef(imageUrl);
  const preserveSelectedFileOnUrlClearRef = useRef(false);
  const selectedImageFile = imageFile === undefined ? internalImageFile : imageFile;
  const setSelectedImageFile = useCallback(
    (nextFile: Blob | null) => {
      if (imageFile === undefined) setInternalImageFile(nextFile);
      onImageFileChange?.(nextFile);
    },
    [imageFile, onImageFileChange],
  );

  const resetImage = () => {
    imageRequestIdRef.current += 1;
    setUseImageUrl(true);
    setSelectedImageFile(null);
    setImageStatus('');
    setImageStatusTone('default');
    setImageUploadBusy(false);
    setTagInput('');
    setDocumentUrlInput('');
    if (imageFileInputRef.current) imageFileInputRef.current.value = '';
    onImageUrlChange('');
  };

  useEffect(() => {
    imageRequestIdRef.current += 1;
    setUseImageUrl(true);
    setInternalImageFile(null);
    setImageStatus('');
    setImageStatusTone('default');
    setImageUploadBusy(false);
    setTagInput('');
    setDocumentUrlInput('');
    if (imageFileInputRef.current) imageFileInputRef.current.value = '';
  }, [sessionSlug]);

  useEffect(() => {
    if (!imageUrl && previousImageUrlRef.current) {
      if (preserveSelectedFileOnUrlClearRef.current) {
        preserveSelectedFileOnUrlClearRef.current = false;
      } else {
        setSelectedImageFile(null);
        setImageStatus('');
        setImageStatusTone('default');
        if (imageFileInputRef.current) imageFileInputRef.current.value = '';
      }
    }
    previousImageUrlRef.current = imageUrl;
  }, [imageUrl, setSelectedImageFile]);

  useEffect(() => {
    if (!imageFile) return;
    setUseImageUrl(false);
    if (deferImageUpload) {
      setImageStatus(deferredImageStatusText);
      setImageStatusTone('default');
    }
  }, [deferImageUpload, deferredImageStatusText, imageFile]);

  const uploadImageFile = async (file: Blob | null | undefined): Promise<string> => {
    const validationError = validateWorkerGroupImageFile(file);
    if (validationError) {
      setImageStatus(validationError);
      setImageStatusTone('error');
      return '';
    }
    if (!file) return '';

    imageRequestIdRef.current += 1;
    setUseImageUrl(false);
    setSelectedImageFile(file);
    setImageUploadBusy(false);
    if (imageUrl) {
      preserveSelectedFileOnUrlClearRef.current = true;
      onImageUrlChange('');
    }
    if (deferImageUpload) {
      setImageStatus(deferredImageStatusText);
      setImageStatusTone('default');
      return '';
    }
    if (!onImageFileUpload) {
      setImageStatus(tr('Image upload is unavailable for this session.'));
      setImageStatusTone('error');
      return '';
    }

    const requestId = imageRequestIdRef.current + 1;
    imageRequestIdRef.current = requestId;
    setImageStatus(tr('Uploading image…'));
    setImageStatusTone('loading');
    setImageUploadBusy(true);
    try {
      const uploadedImageUrl = String(await onImageFileUpload(file)).trim();
      if (imageRequestIdRef.current !== requestId) return '';
      if (!/^https:\/\//i.test(uploadedImageUrl)) {
        throw new Error(tr('Image upload did not return a public HTTPS URL.'));
      }
      onImageUrlChange(uploadedImageUrl);
      setImageStatus(tr('Image uploaded.'));
      setImageStatusTone('default');
      return uploadedImageUrl;
    } catch (error) {
      if (imageRequestIdRef.current !== requestId) return '';
      setImageStatus(error instanceof Error ? error.message : tr('Image upload failed.'));
      setImageStatusTone('error');
      return '';
    } finally {
      if (imageRequestIdRef.current === requestId) setImageUploadBusy(false);
    }
  };

  const pasteImage = async () => {
    const clipboardResult = await readCompactImageClipboard({
      fileNamePrefix: 'clipboard-worker-group-image',
    });
    if (clipboardResult.kind === 'file' && clipboardResult.file) {
      await uploadImageFile(clipboardResult.file);
      return;
    }
    if (clipboardResult.kind === 'text') {
      const pastedUrl = String(clipboardResult.text || '').trim();
      if (!/^https:\/\//i.test(pastedUrl)) {
        setImageStatus(tr('Use a public HTTPS image URL.'));
        setImageStatusTone('error');
        return;
      }
      imageRequestIdRef.current += 1;
      setUseImageUrl(true);
      setSelectedImageFile(null);
      setImageStatus('');
      setImageStatusTone('default');
      onImageUrlChange(pastedUrl);
      return;
    }
    setImageStatus(clipboardResult.error || tr('Clipboard does not contain a supported image or URL.'));
    setImageStatusTone('error');
  };

  const updateImageUrl = (value: string) => {
    imageRequestIdRef.current += 1;
    setUseImageUrl(true);
    setSelectedImageFile(null);
    setImageUploadBusy(false);
    if (value && !/^https:\/\//i.test(value.trim())) {
      setImageStatus(tr('Use a public HTTPS image URL.'));
      setImageStatusTone('error');
    } else {
      setImageStatus('');
      setImageStatusTone('default');
    }
    onImageUrlChange(value);
  };

  const addTag = () => {
    const next = tagInput.trim();
    if (!next || next.length > 64 || tags.length >= 20) return;
    if (!tags.some((tag) => tag.toLowerCase() === next.toLowerCase())) onTagsChange?.([...tags, next]);
    setTagInput('');
  };

  const addDocumentUrl = () => {
    const next = documentUrlInput.trim();
    if (!/^https:\/\//i.test(next) || documentURLs.length >= 10) return;
    if (!documentURLs.includes(next)) onDocumentURLsChange?.([...documentURLs, next]);
    setDocumentUrlInput('');
  };

  const hasDraft = Boolean(
    label ||
    description ||
    imageUrl ||
    selectedImageFile ||
    tags.length ||
    documentURLs.length ||
    memberLimit ||
    joinEndsAt ||
    adminAddresses.some((address) => !sameAddress(address, fixedAdminAddress)),
  );
  const imageUrlInvalid = Boolean(imageUrl.trim() && !/^https:\/\//i.test(imageUrl.trim()));
  const imageSelectionPending = Boolean(selectedImageFile && !imageUrl.trim());
  const memberLimitNumber = Number(memberLimit);
  const memberLimitInvalid = Boolean(
    memberLimit.trim() &&
    (!Number.isSafeInteger(memberLimitNumber) || memberLimitNumber < 1 || memberLimitNumber > memberLimitMax),
  );
  const deadline = new Date(joinEndsAt);
  const validDeadline = Number.isFinite(deadline.getTime());
  const joinEndsAtInvalid = Boolean(joinEndsAt && (!validDeadline || deadline.getTime() <= Date.now()));
  // Cached drafts can include an offset. Show that instant in the browser's zone without rewriting the draft.
  const localDeadline = validDeadline
    ? new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60_000).toISOString().slice(0, 19)
    : '';
  // An address typed but not yet added holds the form back, so no one is left out by mistake.
  const pendingAdmin = adminInput.trim();
  const pendingAdminValid = /^0x[0-9a-fA-F]{40}$/.test(pendingAdmin);
  const adminsFull = adminAddresses.length >= (offersGroupAdmins ? WORKER_GROUP_ADMINS_MAX : 1);
  const addAdmin = () => {
    if (!pendingAdminValid || adminsFull) return;
    if (!adminAddresses.some((address) => sameAddress(address, pendingAdmin))) {
      onAdminAddressesChange?.([...adminAddresses, pendingAdmin]);
    }
    setAdminInput('');
  };
  const fieldId = idPrefix || labelTestId;
  const descriptionId = idPrefix ? `${idPrefix}-description-input` : `${descriptionTestId}-input`;
  const asksPassword = joinMode === 'group_password' && !!onGroupPasswordChange;
  const passwordProblem = asksPassword ? workerGroupPasswordProblem(groupPassword) : '';
  const passwordInvalid = Boolean(passwordProblem);
  // Choosing Group Password starts the field with a generated one, the strong default;
  // it is selected on focus so the admin can type their own over it.
  const generatedPasswordRef = useRef('');
  const generatePassword = () => {
    generatedPasswordRef.current = generateWorkerGroupPassphrase();
    onGroupPasswordChange?.(generatedPasswordRef.current);
  };
  useEffect(() => {
    if (asksPassword && !groupPassword) generatePassword();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Only as the field opens, so clearing it to type stays empty.
  }, [asksPassword]);
  const submitForm = async () => {
    if (selectedImageFile && !imageUrl.trim()) {
      if (deferImageUpload) {
        onSubmit();
        return;
      }
      const uploadedImageUrl = await uploadImageFile(selectedImageFile);
      if (!uploadedImageUrl) return;
      onSubmit(uploadedImageUrl);
      return;
    }
    onSubmit(imageUrl.trim() || undefined);
  };

  return (
    <section
      className={embedded ? styles.embeddedDraftForm : createStyles.createGroupExpanded}
      data-testid={rootTestId}
    >
      {!embedded ? (
        <div className={createStyles.headerContainer}>
          <div className={createStyles.titleCluster}>
            <h1 className={createStyles.createGroupTitle}>{tr('Create Group')}</h1>
          </div>
          {hasDraft ? (
            <button
              type="button"
              className={createStyles.clearFormButton}
              disabled={busy || imageUploadBusy}
              onClick={() => {
                resetImage();
                onReset();
              }}
            >
              <FontAwesomeIcon icon={faEraser} /> {tr('Clear')}
            </button>
          ) : null}
        </div>
      ) : null}

      {!embedded ? <ActiveSessionContext sessionName={sessionName} sessionSlug={sessionSlug} /> : null}

      <div className={createStyles.collapsibleSection}>
        <div className={createStyles.inputColumn}>
          <h2 className={styles.sectionHeading}>{tr('Info')}</h2>
          <div className={styles.infoGrid}>
            <div className={styles.fieldStack}>
              <div className={styles.field}>
                <label htmlFor={`${fieldId}-input`}>{tr('Group name')}</label>
                <input
                  id={`${fieldId}-input`}
                  type="text"
                  value={label}
                  maxLength={120}
                  placeholder={tr('Name')}
                  data-testid={labelTestId}
                  onChange={(event) => onLabelChange(event.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor={descriptionId}>{tr('Description')}</label>
                <textarea
                  id={descriptionId}
                  value={description}
                  maxLength={500}
                  rows={4}
                  placeholder={tr('Event / Group Description')}
                  data-testid={descriptionTestId}
                  onChange={(event) => onDescriptionChange(event.target.value)}
                />
              </div>
            </div>

            <div className={styles.imageColumn}>
              <span className={styles.imageLabel}>{tr('Image')}</span>
              <CompactImageChooser
                rootTestId={`${imageTestId}-chooser`}
                isUrlMode={useImageUrl}
                isUploadMode={!useImageUrl}
                showUrlInput={useImageUrl}
                urlValue={imageUrl}
                urlInputName="workerGroupImageUrl"
                urlInputType="url"
                urlMaxLength={2048}
                onUrlChange={(event) => updateImageUrl(event.target.value)}
                onToggleUrlMode={() => {
                  imageRequestIdRef.current += 1;
                  setUseImageUrl(true);
                  setSelectedImageFile(null);
                  setImageStatus('');
                  setImageStatusTone('default');
                }}
                onPaste={() => void pasteImage()}
                onUploadClick={() => {
                  setUseImageUrl(false);
                  setImageStatus('');
                  setImageStatusTone('default');
                  imageFileInputRef.current?.click();
                }}
                onFileChange={(event) => {
                  const file = event.target.files?.[0] || null;
                  void uploadImageFile(file);
                }}
                fileInputRef={imageFileInputRef}
                fileInputTestId={`${imageTestId}-file`}
                pasteButtonTestId={`${imageTestId}-paste`}
                uploadButtonTestId={`${imageTestId}-upload`}
                urlButtonTestId={`${imageTestId}-url-mode`}
                urlInputTestId={imageTestId}
                urlPlaceholder={tr('Paste image URL')}
                urlInputAriaLabel={tr('Image URL')}
                selectedFileLabel={
                  selectedImageFile ? String((selectedImageFile as File).name || tr('Pasted image')) : ''
                }
                previewFile={selectedImageFile}
                previewSrc={selectedImageFile ? '' : imageUrl}
                previewAlt={tr('Group artwork preview')}
                onClear={resetImage}
                statusText={imageStatus}
                statusTone={imageStatusTone}
                helpText={tr(
                  'Paste a public HTTPS URL, paste an image, or upload a PNG, JPEG, GIF, or WebP file up to {size}.',
                  { size: `${MAX_WORKER_GROUP_IMAGE_BYTES / (1024 * 1024)} MB` },
                )}
                disabled={busy || imageUploadBusy}
              />
            </div>
          </div>
          <div className={styles.metadataGrid}>
            <div className={styles.metadataCard}>
              <label htmlFor={`${fieldId}-document-url`}>{tr('Reference URLs')}</label>
              <div className={styles.inlineInputRow}>
                <input
                  id={`${fieldId}-document-url`}
                  type="url"
                  value={documentUrlInput}
                  maxLength={2048}
                  placeholder="https://…"
                  aria-label={tr('Reference URL')}
                  onChange={(event) => setDocumentUrlInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addDocumentUrl();
                    }
                  }}
                />
                <button
                  type="button"
                  aria-label={tr('Add reference URL')}
                  disabled={!/^https:\/\//i.test(documentUrlInput.trim()) || documentURLs.length >= 10}
                  onClick={addDocumentUrl}
                >
                  <FontAwesomeIcon icon={faPlus} />
                </button>
              </div>
              <div className={styles.pillList}>
                {documentURLs.map((url) => (
                  <span key={url} className={styles.urlPill}>
                    <span>{url}</span>
                    <button
                      type="button"
                      aria-label={tr('Remove {url}', { url })}
                      onClick={() => onDocumentURLsChange?.(documentURLs.filter((candidate) => candidate !== url))}
                    >
                      <FontAwesomeIcon icon={faTimes} />
                    </button>
                  </span>
                ))}
              </div>
              <span className={styles.formHelp}>{tr('Add up to 10 public HTTPS references.')}</span>
            </div>

            <div className={styles.metadataCard}>
              <label htmlFor={`${fieldId}-tag`}>{tr('Tags')}</label>
              <div className={styles.inlineInputRow}>
                <input
                  id={`${fieldId}-tag`}
                  type="text"
                  value={tagInput}
                  maxLength={64}
                  placeholder={tr('Add tag…')}
                  aria-label={tr('Tag')}
                  onChange={(event) => setTagInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addTag();
                    }
                  }}
                />
                <button
                  type="button"
                  aria-label={tr('Add tag')}
                  disabled={!tagInput.trim() || tags.length >= 20}
                  onClick={addTag}
                >
                  <FontAwesomeIcon icon={faPlus} />
                </button>
              </div>
              <div className={styles.pillList}>
                {tags.map((tag) => (
                  <span key={tag} className={styles.tagPill}>
                    {tag}
                    <button
                      type="button"
                      aria-label={tr('Remove {tag}', { tag })}
                      onClick={() => onTagsChange?.(tags.filter((candidate) => candidate !== tag))}
                    >
                      <FontAwesomeIcon icon={faTimes} />
                    </button>
                  </span>
                ))}
              </div>
              <span className={styles.formHelp}>{tr('Add up to 20 tags.')}</span>
            </div>
          </div>
        </div>
      </div>

      <div className={createStyles.collapsibleSection}>
        <div>
          <h2 className={styles.sectionHeading}>{tr('Membership options')}</h2>
          <div className={styles.accessStack}>
            <div className={styles.accessRow}>
              <div className={styles.accessCopy}>
                <span className={styles.accessLabel}>
                  {tr('Member limit')}
                  <WorkerGroupMemberLimitHelp />
                </span>
              </div>
              <input
                className={styles.accessInput}
                type="number"
                min="1"
                max={memberLimitMax}
                step="1"
                value={memberLimit}
                placeholder={tr('Up to {limit}', { limit: memberLimitMax.toLocaleString(displayLocale('en-US')) })}
                aria-label={tr('Member limit')}
                onChange={(event) => onMemberLimitChange?.(event.target.value)}
              />
            </div>

            <div className={styles.accessRow}>
              <div className={styles.accessCopy}>
                <span className={styles.accessLabel}>
                  {tr('Join deadline')}
                  <WorkerGroupJoinDeadlineHelp />
                </span>
              </div>
              <input
                className={styles.accessInput}
                type="datetime-local"
                value={localDeadline}
                aria-label={tr('Join deadline')}
                onChange={(event) => onJoinEndsAtChange?.(event.target.value)}
              />
            </div>

            {adminAddresses.length || onAdminAddressesChange ? (
              <div className={styles.accessRow}>
                <div className={styles.accessCopy}>
                  <span className={styles.accessLabel}>
                    {tr('Admins')}
                    <WorkerGroupAdminsHelp runGroup={offersGroupAdmins || embedded} />
                  </span>
                  {embedded && !adminAddresses.length && !pendingAdmin ? (
                    <span className={styles.accessHelp}>{tr('You are the group admin.')}</span>
                  ) : null}
                  {pendingAdmin ? (
                    <span className={styles.accessHelp}>
                      {pendingAdminValid ? tr('Add it with +, or clear it.') : tr('Enter a whole 0x address.')}
                    </span>
                  ) : null}
                </div>
                <div className={styles.adminsControl}>
                  <div className={styles.pillList}>
                    {adminAddresses.map((address) => (
                      <span key={address.toLowerCase()} className={styles.tagPill} title={address}>
                        {getShortenedAddress(address, false)}
                        {sameAddress(address, fixedAdminAddress) ? (
                          tr(' (you)')
                        ) : (
                          <button
                            type="button"
                            aria-label={tr('Remove admin {address}', { address })}
                            onClick={() =>
                              onAdminAddressesChange?.(adminAddresses.filter((candidate) => candidate !== address))
                            }
                          >
                            <FontAwesomeIcon icon={faTimes} />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  {adminsFull || !onAdminAddressesChange ? null : (
                    <div className={styles.inlineInputRow}>
                      <input
                        id={`${fieldId}-admin`}
                        type="text"
                        value={adminInput}
                        maxLength={42}
                        placeholder="0x…"
                        aria-label={tr('Admin address')}
                        onChange={(event) => setAdminInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            addAdmin();
                          }
                        }}
                      />
                      <button
                        type="button"
                        aria-label={tr('Add admin')}
                        disabled={!pendingAdminValid}
                        onClick={addAdmin}
                      >
                        <FontAwesomeIcon icon={faPlus} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            <div className={styles.accessRow}>
              <div className={styles.accessCopy}>
                <span className={styles.accessLabel}>
                  {tr('Who can join')}
                  {participantDefaults ? null : <WorkerGroupJoinModeHelp modes={joinModes} />}
                </span>
                {embedded && joinMode === 'one_use' ? (
                  <span className={styles.accessHelp}>{tr('Create invite links in Admin after setup.')}</span>
                ) : null}
                {embedded && joinMode === 'group_password' ? (
                  <span className={styles.accessHelp}>{tr('Set the password in Admin after setup.')}</span>
                ) : null}
                {participantDefaults ? (
                  <span className={styles.accessHelp}>
                    {tr('Participant-created groups use this session’s configured open-join behavior.')}
                  </span>
                ) : null}
              </div>
              {participantDefaults ? (
                <span className={styles.fixedValue}>{tr('Open to participants')}</span>
              ) : (
                <select
                  className={styles.accessSelect}
                  value={joinMode}
                  aria-label={tr('Who can join')}
                  data-testid={joinModeTestId}
                  onChange={(event) => onJoinModeChange?.(event.target.value as WorkerGroupJoinMode)}
                >
                  <WorkerGroupJoinModeOptions modes={joinModes} />
                </select>
              )}
            </div>

            {asksPassword ? (
              <div className={styles.accessRow}>
                <div className={styles.accessCopy}>
                  <span className={styles.accessLabel}>{tr('Group password')}</span>
                  {passwordInvalid && groupPassword ? (
                    <span className={styles.accessHelp}>{passwordProblem}</span>
                  ) : null}
                </div>
                <span className={styles.passwordRow}>
                  <input
                    className={styles.accessInput}
                    type="text"
                    value={groupPassword}
                    placeholder={tr('Enter the group password')}
                    aria-label={tr('Group password')}
                    autoComplete="off"
                    spellCheck={false}
                    onFocus={(event) => {
                      if (groupPassword && groupPassword === generatedPasswordRef.current) event.target.select();
                    }}
                    onChange={(event) => onGroupPasswordChange?.(event.target.value)}
                  />
                  <button type="button" className={styles.messageAction} onClick={generatePassword}>
                    {tr('Generate new')}
                  </button>
                </span>
              </div>
            ) : null}

            {onListedChange && joinMode !== 'open' ? (
              <div className={styles.accessRow}>
                <div className={styles.accessCopy}>
                  <span className={styles.accessLabel}>
                    {tr('Show in the group list')}
                    <WorkerGroupListedHelp />
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={listed}
                  aria-label={tr('Show in the group list')}
                  onChange={(event) => onListedChange(event.target.checked)}
                />
              </div>
            ) : null}

            <div className={styles.accessRow}>
              <div className={styles.accessCopy}>
                <span className={styles.accessLabel}>{tr('Who can see members')}</span>
                <span className={styles.accessHelp}>
                  {participantDefaults
                    ? tr('Participant-created groups are visible to authenticated session participants.')
                    : tr('Choose the audience that can view this group’s membership.')}
                </span>
              </div>
              {participantDefaults ? (
                <span className={styles.fixedValue}>{tr('Session participants')}</span>
              ) : (
                <select
                  className={styles.accessSelect}
                  value={memberVisibility}
                  aria-label={tr('Who can see members')}
                  data-testid={memberVisibilityTestId}
                  onChange={(event) => onMemberVisibilityChange?.(event.target.value as WorkerGroupMemberVisibility)}
                >
                  <option value="admin_only">{tr('Admins only')}</option>
                  <option value="members">{tr('Group members')}</option>
                  <option value="session">{tr('All session members')}</option>
                </select>
              )}
            </div>

            <div className={styles.accessRow}>
              <div className={styles.accessCopy}>
                <span className={styles.accessLabel}>
                  {tr('Who can remove members')}
                  <WorkerGroupRemovalAuthHelp />
                </span>
              </div>
              <select
                className={styles.accessSelect}
                value={removalAuth}
                aria-label={tr('Who can remove members')}
                data-testid={removalAuthTestId}
                onChange={(event) => onRemovalAuthChange?.(event.target.value as WorkerGroupRemovalAuth)}
              >
                <WorkerGroupRemovalAuthOptions />
              </select>
            </div>
          </div>
        </div>
      </div>

      {!embedded ? (
        <div className={createStyles.mintingSteps}>
          <button
            type="button"
            className={createStyles.primaryCreateButton}
            data-testid={submitTestId}
            disabled={
              busy ||
              imageUploadBusy ||
              imageUrlInvalid ||
              (imageSelectionPending && !deferImageUpload && !onImageFileUpload) ||
              memberLimitInvalid ||
              joinEndsAtInvalid ||
              Boolean(pendingAdmin) ||
              passwordInvalid ||
              submitDisabled
            }
            onClick={() => void submitForm()}
          >
            <span className={createStyles.primaryCreateButtonContent}>
              {imageUploadBusy ? tr('Uploading image…') : busy ? tr('Creating…') : submitLabel}
            </span>
          </button>
        </div>
      ) : null}

      {status ? (
        <div role="status" className={styles.status}>
          {status}
        </div>
      ) : null}
    </section>
  );
};

export default WorkerGroupCreateForm;
