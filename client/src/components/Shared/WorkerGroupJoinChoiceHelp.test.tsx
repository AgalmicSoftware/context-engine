import React from 'react';
import { render, screen } from '@testing-library/react';
import { WorkerGroupAdminsHelp, WorkerGroupJoinModeHelp } from './WorkerGroupJoinChoiceHelp';

jest.mock('reactstrap', () => ({
  UncontrolledTooltip: ({ children }: { children: React.ReactNode }) => <div data-testid="tooltip">{children}</div>,
}));

describe('WorkerGroupJoinModeHelp', () => {
  // The Worker lets anyone signed in join an open group, from the list or by its id.
  it('says a Public URL group is open to anyone signed in, not only to whoever has the link', () => {
    render(<WorkerGroupJoinModeHelp modes={['open']} />);
    expect(screen.getByTestId('tooltip')).toHaveTextContent('Public URL: Anyone signed in can join');
    expect(screen.getByTestId('tooltip')).not.toHaveTextContent('Anyone with the link');
  });
});

describe('WorkerGroupAdminsHelp', () => {
  it('says each admin runs the group where the Worker lets them, and that the session’s admins do otherwise', () => {
    const { unmount } = render(<WorkerGroupAdminsHelp runGroup={true} />);
    expect(screen.getByTestId('tooltip')).toHaveTextContent('Each admin runs this group as a session admin can');
    expect(screen.getByTestId('tooltip')).toHaveTextContent('A group keeps at least one admin.');
    unmount();
    render(<WorkerGroupAdminsHelp runGroup={false} />);
    expect(screen.getByTestId('tooltip')).toHaveTextContent('The session’s admins manage it.');
  });
});
