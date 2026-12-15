import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SessionWorkerGroupDraftsPanel from './SessionWorkerGroupDraftsPanel';
import { createPendingWorkerGroupDraft } from './sessionWizardPendingWorkerGroups';

describe('SessionWorkerGroupDraftsPanel', () => {
  it('asks Create group for an empty group', () => {
    const onAdd = jest.fn();
    render(
      <SessionWorkerGroupDraftsPanel
        memberCeiling={1000}
        drafts={[]}
        onAdd={onAdd}
        onRemove={jest.fn()}
        onUpdate={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));

    expect(onAdd).toHaveBeenCalledWith('');
    expect(screen.getByRole('button', { name: 'Create group' })).toHaveAccessibleDescription(
      'Each group is made after this session’s Worker is deployed and verified. You can also add groups later.',
    );
  });

  it.each(['one_use', 'group_password'] as const)('offers %s and leaves invite setup for Admin', (joinMode) => {
    const draft = createPendingWorkerGroupDraft('Orchard', { joinMode });
    render(
      <SessionWorkerGroupDraftsPanel
        memberCeiling={1000}
        drafts={[draft]}
        onAdd={jest.fn()}
        onRemove={jest.fn()}
        onUpdate={jest.fn()}
      />,
    );
    expect(screen.getByLabelText('Who can join')).toHaveValue(joinMode);
    expect(screen.getByText('You are the group admin.')).toBeVisible();
    expect(
      screen.getByText(
        joinMode === 'one_use' ? 'Create invite links in Admin after setup.' : 'Set the password in Admin after setup.',
      ),
    ).toBeVisible();
    expect(screen.queryByLabelText('Group password')).not.toBeInTheDocument();
  });

  it('offers the normal Worker Group metadata and image controls for queued drafts', () => {
    const draft = createPendingWorkerGroupDraft('Research team', { groupId: 'research-team' });
    const onUpdate = jest.fn();
    render(
      <SessionWorkerGroupDraftsPanel
        memberCeiling={1000}
        drafts={[draft]}
        onAdd={jest.fn()}
        onRemove={jest.fn()}
        onUpdate={onUpdate}
      />,
    );

    expect(screen.getByLabelText('Image URL')).toBeInTheDocument();
    expect(screen.getByTestId('ce-new-worker-group-draft-image-upload')).toBeInTheDocument();
    expect(screen.getByLabelText('Reference URL')).toBeInTheDocument();
    expect(screen.getByLabelText('Tag')).toBeInTheDocument();
    expect(screen.getByLabelText('Member limit')).toBeInTheDocument();
    expect(screen.getByLabelText('Join deadline')).toBeInTheDocument();
    // The session's Worker is yet to be made, so a queued group names one admin, kept as the draft's.
    fireEvent.change(screen.getByLabelText('Admin address'), {
      target: { value: '0x00000000000000000000000000000000000000aa' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }));
    expect(onUpdate).toHaveBeenCalledWith('research-team', {
      adminAddress: '0x00000000000000000000000000000000000000aa',
    });

    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'research' } });
    fireEvent.click(screen.getByLabelText('Add tag'));
    expect(onUpdate).toHaveBeenCalledWith('research-team', { tags: ['research'] });

    fireEvent.change(screen.getByLabelText('Reference URL'), {
      target: { value: 'https://docs.example.test/brief' },
    });
    fireEvent.click(screen.getByLabelText('Add reference URL'));
    expect(onUpdate).toHaveBeenCalledWith('research-team', {
      documentURLs: ['https://docs.example.test/brief'],
    });
  });

  it('collapses queued groups without losing edited draft fields', () => {
    const Harness = () => {
      const [drafts, setDrafts] = useState([
        createPendingWorkerGroupDraft('Research team', {
          groupId: 'research-team',
          description: 'Initial notes',
        }),
      ]);
      return (
        <SessionWorkerGroupDraftsPanel
          memberCeiling={1000}
          drafts={drafts}
          onAdd={jest.fn()}
          onRemove={jest.fn()}
          onUpdate={(groupId, patch) =>
            setDrafts((current) => current.map((entry) => (entry.groupId === groupId ? { ...entry, ...patch } : entry)))
          }
        />
      );
    };

    render(<Harness />);

    const collapseButton = screen.getByRole('button', { name: 'Collapse Group 1: Research team' });
    const body = screen.getByTestId('ce-new-worker-group-draft-form').parentElement;
    expect(collapseButton).toHaveAttribute('aria-expanded', 'true');
    expect(body).not.toHaveAttribute('hidden');

    fireEvent.change(screen.getByTestId('ce-new-worker-group-draft-description'), {
      target: { value: 'Updated notes' },
    });
    expect(screen.getByTestId('ce-new-worker-group-draft-description')).toHaveValue('Updated notes');

    fireEvent.click(collapseButton);
    expect(screen.getByRole('button', { name: 'Expand Group 1: Research team' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(body).toHaveAttribute('hidden');
    expect(screen.getByRole('button', { name: 'Remove Research team' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand Group 1: Research team' }));
    expect(body).not.toHaveAttribute('hidden');
    expect(screen.getByTestId('ce-new-worker-group-draft-description')).toHaveValue('Updated notes');
  });

  it('keeps collapse state keyed by stable group id when drafts reorder', () => {
    const alpha = createPendingWorkerGroupDraft('Alpha team', { groupId: 'alpha' });
    const beta = createPendingWorkerGroupDraft('Beta team', { groupId: 'beta' });
    const onRemove = jest.fn();
    const { rerender } = render(
      <SessionWorkerGroupDraftsPanel
        memberCeiling={1000}
        drafts={[alpha, beta]}
        onAdd={jest.fn()}
        onRemove={onRemove}
        onUpdate={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Collapse Group 2: Beta team' }));
    rerender(
      <SessionWorkerGroupDraftsPanel
        memberCeiling={1000}
        drafts={[beta, alpha]}
        onAdd={jest.fn()}
        onRemove={onRemove}
        onUpdate={jest.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Expand Group 1: Beta team' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Collapse Group 2: Alpha team' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove Beta team' }));
    expect(onRemove).toHaveBeenCalledWith('beta');
  });

  it("sets each queued group's removal setting, with its own help for every draft", () => {
    const drafts = [
      createPendingWorkerGroupDraft('Research team', { groupId: 'research-team' }),
      createPendingWorkerGroupDraft('Attendance', { groupId: 'attendance', removalAuth: 'neither' }),
    ];
    const onUpdate = jest.fn();
    render(
      <SessionWorkerGroupDraftsPanel
        memberCeiling={1000}
        drafts={drafts}
        onAdd={jest.fn()}
        onRemove={jest.fn()}
        onUpdate={onUpdate}
      />,
    );

    const selects = screen.getAllByLabelText('Who can remove members');
    expect(selects.map((select) => (select as HTMLSelectElement).value)).toEqual(['both', 'neither']);
    fireEvent.change(selects[0], { target: { value: 'admin_only' } });
    expect(onUpdate).toHaveBeenCalledWith('research-team', { removalAuth: 'admin_only' });

    const helpIds = screen
      .getAllByRole('button', { name: 'About who can remove members' })
      .map((button) => button.getAttribute('id'));
    expect(helpIds).toHaveLength(2);
    expect(new Set(helpIds).size).toBe(2);
  });

  it('opens each new group at its own name field, with ids no other group shares', () => {
    const Queue = () => {
      const [drafts, setDrafts] = useState<ReturnType<typeof createPendingWorkerGroupDraft>[]>([]);
      return (
        <SessionWorkerGroupDraftsPanel
          memberCeiling={1000}
          drafts={drafts}
          onAdd={(label) => setDrafts((current) => [...current, createPendingWorkerGroupDraft(label)])}
          onRemove={jest.fn()}
          onUpdate={(groupId, patch) =>
            setDrafts((current) => current.map((draft) => (draft.groupId === groupId ? { ...draft, ...patch } : draft)))
          }
        />
      );
    };
    render(<Queue />);
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));
    const names = screen.getAllByLabelText('Group name');
    expect(names).toHaveLength(2);
    expect(names[1]).toHaveFocus();
    expect(new Set(names.map((name) => name.id)).size).toBe(2);
    fireEvent.change(names[1], { target: { value: 'Organisers' } });
    expect(screen.getByRole('heading', { name: 'Group 2: Organisers' })).toBeInTheDocument();
  });
});
