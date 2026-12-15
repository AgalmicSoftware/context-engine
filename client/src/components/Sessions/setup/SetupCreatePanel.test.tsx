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
