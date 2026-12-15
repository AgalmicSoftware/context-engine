import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { WorkerGroupRemovalAuth } from '../../domains/worker/workerGroupPorts';
import { WORKER_GROUP_ADMINS_MAX } from '@ce-shared/workerGroupAdmins.mjs';
import { readCompactImageClipboard } from './compactImageClipboard';
import WorkerGroupCreateForm from './WorkerGroupCreateForm';

jest.mock('./compactImageClipboard', () => ({
  readCompactImageClipboard: jest.fn(),
}));

const mockReadCompactImageClipboard = readCompactImageClipboard as jest.MockedFunction<
  typeof readCompactImageClipboard
>;

const Harness = ({
  memberLimitMax = 1000,
  deferImageUpload = false,
  onImageFileUpload = async () => 'https://demo-sh-worker.example/storage/read?id=cf_group_image',
  onSubmit = () => {},
  submitLabel,
  initialAdmins = [],
  initialDeadline = '',
  fixedAdminAddress,
  offersGroupAdmins,
  editableAdmins = true,
}: {
  memberLimitMax?: number;
  deferImageUpload?: boolean;
  onImageFileUpload?: (file: Blob) => Promise<string>;
  onSubmit?: (preparedImageUrl?: string) => void;
  submitLabel?: string;
  initialAdmins?: string[];
  initialDeadline?: string;
  fixedAdminAddress?: string;
  offersGroupAdmins?: boolean;
  editableAdmins?: boolean;
}) => {
  const [imageUrl, setImageUrl] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [documentURLs, setDocumentURLs] = useState<string[]>([]);
  const [memberLimit, setMemberLimit] = useState('');
  const [joinEndsAt, setJoinEndsAt] = useState(initialDeadline);
  const [adminAddresses, setAdminAddresses] = useState<string[]>(initialAdmins);
  return (
    <WorkerGroupCreateForm
      busy={false}
      description=""
      descriptionTestId="description"
      deferImageUpload={deferImageUpload}
      imageTestId="image"
      imageUrl={imageUrl}
      tags={tags}
      documentURLs={documentURLs}
      memberLimit={memberLimit}
      memberLimitMax={memberLimitMax}
      joinEndsAt={joinEndsAt}
      adminAddresses={adminAddresses}
      fixedAdminAddress={fixedAdminAddress}
      offersGroupAdmins={offersGroupAdmins}
      label=""
      labelTestId="label"
      sessionName="Demo Session"
      sessionSlug="demo-sh"
      submitTestId="submit"
      submitLabel={submitLabel}
      onDescriptionChange={() => {}}
      onDocumentURLsChange={setDocumentURLs}
      onImageFileUpload={onImageFileUpload}
      onImageUrlChange={setImageUrl}
      onJoinEndsAtChange={setJoinEndsAt}
      onLabelChange={() => {}}
      onMemberLimitChange={setMemberLimit}
      onAdminAddressesChange={editableAdmins ? setAdminAddresses : undefined}
      onTagsChange={setTags}
      onReset={() => {
        setImageUrl('');
        setTags([]);
        setDocumentURLs([]);
        setMemberLimit('');
        setJoinEndsAt('');
        setAdminAddresses(initialAdmins);
      }}
      onSubmit={onSubmit}
    />
  );
};

it('shows a cached offset deadline in local time and accepts local edits or clearing', () => {
  const deadline = '2099-07-15T09:30:00+05:30';
  render(<Harness initialDeadline={deadline} />);
  const input = screen.getByLabelText<HTMLInputElement>('Join deadline');
  expect(new Date(input.value).getTime()).toBe(Date.parse(deadline));
  fireEvent.change(input, { target: { value: '2099-08-15T12:05' } });
  expect(input).toHaveValue('2099-08-15T12:05');
  fireEvent.change(input, { target: { value: '' } });
  expect(input).toHaveValue('');
});

describe('WorkerGroupCreateForm image chooser', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('offers URL, Paste, and Upload modes while preserving the HTTPS metadata limit', () => {
    render(<Harness />);

    expect(screen.getByRole('button', { name: 'URL' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Paste' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload image' })).toBeInTheDocument();
    expect(screen.getByLabelText('Image URL')).toHaveAttribute('type', 'url');
    expect(screen.getByLabelText('Image URL')).toHaveAttribute('maxlength', '2048');

    fireEvent.change(screen.getByLabelText('Image URL'), {
      target: { value: 'http://images.example/group.png' },
    });
    expect(screen.getByText('Use a public HTTPS image URL.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create Group' })).toBeDisabled();
  });

  it('uploads a selected image before enabling group creation and retains the resulting URL', async () => {
    let finishUpload: (value: string) => void = () => {};
    const onImageFileUpload = jest.fn(
      (_file: Blob) =>
        new Promise<string>((resolve) => {
          finishUpload = resolve;
        }),
    );
    render(<Harness onImageFileUpload={onImageFileUpload} />);
    const file = new File(['image'], 'group.png', { type: 'image/png' });

    fireEvent.change(screen.getByTestId('image-file'), {
      target: { files: [file] },
    });

    expect(onImageFileUpload).toHaveBeenCalledWith(file);
    expect(screen.getByRole('button', { name: 'Uploading image…' })).toBeDisabled();

    finishUpload('https://demo-sh-worker.example/storage/read?id=cf_group_image');
    expect(await screen.findByText('Image uploaded.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'URL' }));
    expect(screen.getByLabelText('Image URL')).toHaveValue(
      'https://demo-sh-worker.example/storage/read?id=cf_group_image',
    );
    expect(screen.getByRole('button', { name: 'Create Group' })).toBeEnabled();
  });

  it('keeps a selected image local until the final sign-in action', () => {
    const onImageFileUpload = jest.fn(async () => 'https://demo-sh-worker.example/storage/read?id=unused');
    const onSubmit = jest.fn();
    render(
      <Harness
        deferImageUpload={true}
        onImageFileUpload={onImageFileUpload}
        onSubmit={onSubmit}
        submitLabel="Sign in & create"
      />,
    );
    const file = new File(['image'], 'group.png', { type: 'image/png' });

    fireEvent.change(screen.getByTestId('image-file'), {
      target: { files: [file] },
    });

    expect(onImageFileUpload).not.toHaveBeenCalled();
    expect(screen.getByText('Image ready. It will upload after you sign in.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in & create' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]).toEqual([]);
  });

  it('pastes an HTTPS URL into URL mode and rejects an HTTP clipboard URL', async () => {
    mockReadCompactImageClipboard.mockResolvedValueOnce({
      kind: 'text',
      text: 'https://images.example/group.png',
    });
    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    await waitFor(() => expect(screen.getByLabelText('Image URL')).toHaveValue('https://images.example/group.png'));

    mockReadCompactImageClipboard.mockResolvedValueOnce({
      kind: 'text',
      text: 'http://images.example/group.png',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    expect(await screen.findByText('Use a public HTTPS image URL.')).toBeInTheDocument();
    expect(screen.getByLabelText('Image URL')).toHaveValue('https://images.example/group.png');
  });

  it('reuses the SBT-style metadata and limit controls with Worker-native labels', () => {
    render(<Harness />);

    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'reviewers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(screen.getByText('reviewers')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Reference URL'), {
      target: { value: 'https://docs.example.test/brief' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add reference URL' }));
    expect(screen.getByText('https://docs.example.test/brief')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Member limit'), { target: { value: '1001' } });
    expect(screen.getByRole('button', { name: 'Create Group' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Member limit'), { target: { value: '25' } });
    expect(screen.getByRole('button', { name: 'Create Group' })).toBeEnabled();
    // An address typed but not added holds the form, so no one is left out by mistake.
    fireEvent.change(screen.getByLabelText('Admin address'), { target: { value: 'not-an-address' } });
    expect(screen.getByText('Enter a whole 0x address.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add admin' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Create Group' })).toBeDisabled();
  });

  describe('admins', () => {
    const MAKER = '0x00000000000000000000000000000000000000a1';
    const OTHER = '0x00000000000000000000000000000000000000B2';
    const addAdmin = (address: string) => {
      fireEvent.change(screen.getByLabelText('Admin address'), { target: { value: address } });
      fireEvent.click(screen.getByRole('button', { name: 'Add admin' }));
    };

    it('names several admins when the Worker takes them, once each, and keeps whoever makes the group', () => {
      render(<Harness offersGroupAdmins initialAdmins={[MAKER]} fixedAdminAddress={MAKER} />);
      expect(screen.getByRole('button', { name: 'About group admins' })).toBeInTheDocument();
      expect(screen.getByText(/\(you\)/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: `Remove admin ${MAKER}` })).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Admin address'), { target: { value: OTHER } });
      expect(screen.getByText('Add it with +, or clear it.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create Group' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Add admin' }));
      expect(screen.getByLabelText('Admin address')).toHaveValue('');
      expect(screen.getByRole('button', { name: 'Create Group' })).toBeEnabled();
      // The same address in other letters is the same admin.
      addAdmin(OTHER.toLowerCase());
      addAdmin(MAKER.toUpperCase().replace('0X', '0x'));
      expect(screen.getAllByRole('button', { name: /^Remove admin / })).toHaveLength(1);

      fireEvent.click(screen.getByRole('button', { name: `Remove admin ${OTHER}` }));
      expect(screen.queryByRole('button', { name: /^Remove admin / })).not.toBeInTheDocument();
      expect(screen.getByText(/\(you\)/)).toBeInTheDocument();
    });

    it('stops taking addresses at the shared most admins a group has', () => {
      const admins = Array.from(
        { length: WORKER_GROUP_ADMINS_MAX - 1 },
        (_, index) => `0x${(index + 1).toString(16).padStart(40, '0')}`,
      );
      render(<Harness offersGroupAdmins initialAdmins={admins} />);
      addAdmin(OTHER);
      expect(screen.getAllByRole('button', { name: /^Remove admin / })).toHaveLength(WORKER_GROUP_ADMINS_MAX);
      expect(screen.queryByLabelText('Admin address')).not.toBeInTheDocument();
    });

    it('takes one admin for a Worker from before groups had several', () => {
      render(<Harness />);
      addAdmin(OTHER);
      expect(screen.queryByLabelText('Admin address')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: `Remove admin ${OTHER}` }));
      expect(screen.getByLabelText('Admin address')).toBeInTheDocument();
    });

    it('shows only the admins it is given when they can’t be changed here, and no row when there are none', () => {
      const { unmount } = render(<Harness editableAdmins={false} initialAdmins={[MAKER]} fixedAdminAddress={MAKER} />);
      expect(screen.getByText(/\(you\)/)).toBeInTheDocument();
      expect(screen.queryByLabelText('Admin address')).not.toBeInTheDocument();
      unmount();
      render(<Harness editableAdmins={false} />);
      expect(screen.queryByRole('button', { name: 'About group admins' })).not.toBeInTheDocument();
    });
  });

  it("bounds the member limit by the session's most members in a group, and says so when blank", () => {
    render(<Harness memberLimitMax={5000} />);
    const limit = screen.getByLabelText('Member limit');
    expect(limit).toHaveAttribute('placeholder', 'Up to 5,000');
    fireEvent.change(limit, { target: { value: '2000' } });
    expect(screen.getByRole('button', { name: 'Create Group' })).toBeEnabled();
    fireEvent.change(limit, { target: { value: '5001' } });
    expect(screen.getByRole('button', { name: 'Create Group' })).toBeDisabled();
  });

  it('lets admins and participants choose who can remove members, explained behind a "?"', async () => {
    const onRemovalAuthChange = jest.fn();
    const renderForm = (participantDefaults: boolean, removalAuth?: WorkerGroupRemovalAuth) => (
      <WorkerGroupCreateForm
        busy={false}
        description=""
        descriptionTestId="description"
        imageTestId="image"
        imageUrl=""
        label=""
        labelTestId="label"
        memberLimitMax={1000}
        participantDefaults={participantDefaults}
        removalAuth={removalAuth}
        sessionSlug="demo-sh"
        submitTestId="submit"
        onDescriptionChange={() => {}}
        onImageUrlChange={() => {}}
        onLabelChange={() => {}}
        onRemovalAuthChange={onRemovalAuthChange}
        onReset={() => {}}
        onSubmit={() => {}}
      />
    );
    const { rerender } = render(renderForm(false));

    const select = screen.getByLabelText('Who can remove members');
    expect(select).toHaveValue('both');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Admins and the member', 'Admins only', 'The member only', 'No one']);
    fireEvent.change(select, { target: { value: 'neither' } });
    expect(onRemovalAuthChange).toHaveBeenLastCalledWith('neither');

    rerender(renderForm(true, 'member_only'));
    expect(screen.getByText('Open to participants')).toBeInTheDocument();
    expect(screen.getByLabelText('Who can remove members')).toHaveValue('member_only');
    fireEvent.change(screen.getByLabelText('Who can remove members'), { target: { value: 'admin_only' } });
    expect(onRemovalAuthChange).toHaveBeenLastCalledWith('admin_only');

    const help = screen.getByRole('button', { name: 'About who can remove members' });
    fireEvent.click(help);
    await waitFor(() => expect(help).toHaveFocus());
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('Admins and the member: Members can leave, and admins can remove them.');
    expect(tooltip).toHaveTextContent('Admins only: Admins can remove members. Members can’t leave.');
    expect(tooltip).toHaveTextContent('The member only: Members can leave. Admins can’t remove them.');
    expect(tooltip).toHaveTextContent('No one: Memberships last until the group is deleted.');
  });
});
