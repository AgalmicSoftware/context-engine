import { render, screen } from '@testing-library/react';

import SetupCreatePanel from './SetupCreatePanel';

const panel = (waitingForSignInLimit: boolean) => (
  <SetupCreatePanel
    missing={[]}
    conflicts={[]}
    stage="publish"
    busy
    completed={false}
    waitingForSignInLimit={waitingForSignInLimit}
    onCreate={() => {}}
    onCancel={() => {}}
  />
);

describe('SetupCreatePanel', () => {
  it('keeps Create disabled and labels unfinished question uploads', () => {
    render(
      <SetupCreatePanel
        missing={[]}
        conflicts={[]}
        stage="idle"
        busy={false}
        completed
        questionsPending
        onCreate={jest.fn()}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Question upload unfinished' })).toBeDisabled();
    expect(screen.queryByText('Session created')).toBeNull();
  });
  it('says why Create stands still while a step waits out the Worker’s sign-in limit', () => {
    const { rerender } = render(panel(false));
    expect(screen.queryByTestId('ce-setup-sign-in-limit-wait')).toBeNull();
    rerender(panel(true));
    expect(screen.getByTestId('ce-setup-sign-in-limit-wait')).toHaveTextContent(
      'The Session Worker takes five sign-ins a minute. Waiting a minute, then carrying on…',
    );
    rerender(panel(false));
    expect(screen.queryByTestId('ce-setup-sign-in-limit-wait')).toBeNull();
  });
});
