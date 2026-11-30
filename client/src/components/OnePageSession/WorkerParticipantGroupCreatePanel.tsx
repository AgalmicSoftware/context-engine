import { useEffect, useMemo, useRef, useState } from 'react';
import { workerOffersGroupAdmins } from '@ce-shared/workerGroupAdmins.mjs';
import { readWorkerGroupMemberCeiling } from '@ce-shared/workerGroupJoin.mjs';
import { uploadWorkerGroupImage } from '../../domains/worker/workerGroupImageUpload';
import {
  createWorkerGroupAsParticipant,
  normalizeWorkerGroupDefaultTags,
  type WorkerGroup,
  type WorkerGroupRemovalAuth,
} from '../../domains/worker/workerGroupPorts';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext.js';
import { normalizeWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery.js';
import { normalizeWorkerUrl } from '../../utilities/worker/workerUrl.js';
import WorkerGroupCreateForm from '../Shared/WorkerGroupCreateForm';
import { withRemovalAuthNotice } from '../Shared/WorkerGroupRemovalAuthHelp';
import { tr } from '../../utilities/i18n/translate';

export type WorkerParticipantGroupCreatePanelProps = {
  sessionId: string;
  sessionConfig?: unknown;
  sessionSlug: string;
  sessionName?: string;
  participantAddress?: string;
  workerToken: string;
  workerUrl: string;
  authenticationRequired?: boolean;
  authenticationBusy?: boolean;
  fetchImpl?: typeof fetch;
  onGroupsChanged?: () => void;
  onRequestAuthentication?: () => void;
};

const WorkerParticipantGroupCreatePanel = ({
  sessionId,
  sessionConfig,
  sessionSlug,
  sessionName,
  participantAddress = '',
  workerToken,
  workerUrl,
  authenticationRequired = false,
  authenticationBusy = false,
  fetchImpl = fetch,
  onGroupsChanged,
  onRequestAuthentication,
}: WorkerParticipantGroupCreatePanelProps) => {
  const normalizedSessionId = normalizeWorkerCanonicalSessionIdHex(sessionId);
  const normalizedSessionSlug = canonicalizeSessionSlug(sessionSlug);
  const normalizedWorkerUrl = normalizeWorkerUrl(workerUrl);
  const defaultTagsKey = JSON.stringify(normalizeWorkerGroupDefaultTags(sessionConfig));
  const defaultTags = useMemo(() => JSON.parse(defaultTagsKey) as string[], [defaultTagsKey]);
  const defaultTagsRef = useRef(defaultTags);
  defaultTagsRef.current = defaultTags;
  const tagsEditedRef = useRef(false);
  const draftTargetKey = `${normalizedSessionId}\n${normalizedSessionSlug}\n${normalizedWorkerUrl}`;
  const requestTargetKey = `${draftTargetKey}\n${workerToken}\n${participantAddress.toLowerCase()}`;
  const requestTargetKeyRef = useRef(requestTargetKey);
  requestTargetKeyRef.current = requestTargetKey;
  const requestIdRef = useRef(0);
  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [tags, setTags] = useState<string[]>(defaultTags);
  const [documentURLs, setDocumentURLs] = useState<string[]>([]);
  const [memberLimit, setMemberLimit] = useState('');
  const [joinEndsAt, setJoinEndsAt] = useState('');
  const [removalAuth, setRemovalAuth] = useState<WorkerGroupRemovalAuth>('both');
  const [otherAdmins, setOtherAdmins] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  // Whoever makes the group is one of its admins; a Worker from before groups had several takes no others.
  const offersGroupAdmins = workerOffersGroupAdmins(sessionConfig);
  const creator = participantAddress.trim();
  const extraAdmins = offersGroupAdmins
    ? otherAdmins.filter((address) => address.toLowerCase() !== creator.toLowerCase())
    : [];
  const adminAddresses = [creator, ...extraAdmins].filter(Boolean);

  useEffect(() => {
    requestIdRef.current += 1;
    setLabel('');
    setDescription('');
    setImageUrl('');
    tagsEditedRef.current = false;
    setTags(defaultTagsRef.current);
    setDocumentURLs([]);
    setMemberLimit('');
    setJoinEndsAt('');
    setRemovalAuth('both');
    setOtherAdmins([]);
    setBusy(false);
    setStatus('');
  }, [draftTargetKey]); // The draft survives config and authentication changes within one session.

  useEffect(() => {
    if (!tagsEditedRef.current) setTags(defaultTags);
  }, [defaultTags]);

  useEffect(() => {
    requestIdRef.current += 1;
    setBusy(false);
    setStatus('');
  }, [requestTargetKey]);

  const createGroup = async (preparedImageUrl?: string) => {
    const nextLabel = label.trim();
    if (!nextLabel) {
      setStatus(tr('Group label is required.'));
      return;
    }
    if (authenticationRequired || !workerToken) {
      setStatus(tr('Sign in to create this group. Your draft will stay here.'));
      onRequestAuthentication?.();
      return;
    }
    const activeRequestTargetKey = requestTargetKey;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setBusy(true);
    setStatus('');
    try {
      const result = await createWorkerGroupAsParticipant({
        workerUrl: normalizedWorkerUrl,
        credentialToken: workerToken,
        sessionId: normalizedSessionId,
        sessionSlug: normalizedSessionSlug,
        group: {
          label: nextLabel,
          description: description.trim(),
          imageUrl: String(preparedImageUrl || imageUrl).trim(),
          tags,
          documentURLs,
          memberLimit: memberLimit.trim() ? Number(memberLimit) : undefined,
          joinEndsAt: joinEndsAt ? new Date(joinEndsAt).toISOString() : undefined,
          adminAddresses: extraAdmins.length ? extraAdmins : undefined,
          removalAuth,
        },
        fetchImpl,
      });
      if (requestTargetKeyRef.current !== activeRequestTargetKey || requestIdRef.current !== requestId) return;
      setLabel('');
      setDescription('');
      setImageUrl('');
      tagsEditedRef.current = false;
      setTags(defaultTags);
      setDocumentURLs([]);
      setMemberLimit('');
      setJoinEndsAt('');
      setRemovalAuth('both');
      setOtherAdmins([]);
      setStatus(
        withRemovalAuthNotice(
          tr('Group created. It is open to session participants.'),
          removalAuth,
          (result.group as WorkerGroup).removalAuth,
        ),
      );
      onGroupsChanged?.();
    } catch (error) {
      if (requestTargetKeyRef.current !== activeRequestTargetKey || requestIdRef.current !== requestId) return;
      setStatus(error instanceof Error ? error.message : tr('Worker group request failed.'));
    } finally {
      if (requestTargetKeyRef.current === activeRequestTargetKey && requestIdRef.current === requestId) setBusy(false);
    }
  };

  return (
    <div data-testid={E2E_TESTIDS.SESSION_WORKER_PARTICIPANT_GROUP_CREATE}>
      <WorkerGroupCreateForm
        busy={busy}
        description={description}
        descriptionTestId="ce-session-worker-participant-group-description"
        imageTestId="ce-session-worker-participant-group-image"
        imageUrl={imageUrl}
        tags={tags}
        documentURLs={documentURLs}
        memberLimit={memberLimit}
        memberLimitMax={readWorkerGroupMemberCeiling(sessionConfig)}
        joinEndsAt={joinEndsAt}
        adminAddresses={adminAddresses}
        fixedAdminAddress={creator}
        offersGroupAdmins={offersGroupAdmins}
        label={label}
        labelTestId={E2E_TESTIDS.SESSION_WORKER_PARTICIPANT_GROUP_LABEL}
        participantDefaults={true}
        removalAuth={removalAuth}
        removalAuthTestId="ce-session-worker-participant-group-removal-auth"
        sessionName={sessionName}
        sessionSlug={normalizedSessionSlug}
        status={status}
        deferImageUpload={authenticationRequired}
        submitDisabled={!normalizedSessionId || !normalizedSessionSlug || !normalizedWorkerUrl || authenticationBusy}
        submitLabel={
          authenticationBusy
            ? tr('Authenticating…')
            : authenticationRequired
              ? tr('Sign in & create')
              : tr('Create Group')
        }
        submitTestId={E2E_TESTIDS.SESSION_WORKER_PARTICIPANT_GROUP_SUBMIT}
        onDescriptionChange={setDescription}
        onDocumentURLsChange={setDocumentURLs}
        onImageFileUpload={
          workerToken
            ? (file) =>
                uploadWorkerGroupImage({
                  file,
                  sessionSlug: normalizedSessionSlug,
                  sessionConfig,
                  workerUrl: normalizedWorkerUrl,
                  credentialToken: workerToken,
                  fetchImpl,
                })
            : undefined
        }
        onImageUrlChange={setImageUrl}
        onJoinEndsAtChange={setJoinEndsAt}
        onLabelChange={setLabel}
        onMemberLimitChange={setMemberLimit}
        onRemovalAuthChange={setRemovalAuth}
        onAdminAddressesChange={offersGroupAdmins ? setOtherAdmins : undefined}
        onTagsChange={(nextTags) => {
          tagsEditedRef.current = true;
          setTags(nextTags);
        }}
        onReset={() => {
          setLabel('');
          setDescription('');
          setImageUrl('');
          tagsEditedRef.current = false;
          setTags(defaultTags);
          setDocumentURLs([]);
          setMemberLimit('');
          setJoinEndsAt('');
          setRemovalAuth('both');
          setOtherAdmins([]);
          setStatus('');
        }}
        onSubmit={(preparedImageUrl) => void createGroup(preparedImageUrl)}
      />
    </div>
  );
};

export default WorkerParticipantGroupCreatePanel;
