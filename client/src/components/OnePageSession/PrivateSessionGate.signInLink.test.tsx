// A sign-in link signs the visitor in and saves the Worker sign-in in the same step. The gate then has a
// signed-in account the page was not read with, so it must read the session again by itself.
import { act, render, screen, waitFor } from '@testing-library/react';
import { Provider, connect } from 'react-redux';

import Gate from './PrivateSessionGate';
import store from '../../store';
import { changeAccount } from '../../actions/accountActions.js';
import { enterAgentLinkAccount } from '../../utilities/session/agentSignInAccount';
import { clearAllTokenCaches, heldSessionToken } from '../../utilities/worker/workerAuthTokenCache';

const mockGetWorkerSessionToken = jest.fn();
jest.mock('../../utilities/worker/workerAuth', () => ({
  ...jest.requireActual<typeof import('../../utilities/worker/workerAuth')>('../../utilities/worker/workerAuth'),
  getWorkerSessionToken: (...args: unknown[]) => mockGetWorkerSessionToken(...args),
}));

const worker = 'https://salon.example.workers.dev';
const sessionId = `0x${'2a'.repeat(16)}`;
const target = { workerUrl: worker, sessionSlug: 'salon', sessionId };
const reply = {
  token: 'worker-token-from-link',
  exp: Math.floor(Date.now() / 1000) + 3600,
  address: '0x00000000000000000000000000000000000000ab',
  via: 'agent_link' as const,
  passkey: '',
  agentAccess: 'active' as const,
};
const mapState = (state: { profile?: { account?: string; provider?: string } }) => ({
  account: state.profile?.account || '',
  provider: state.profile?.provider,
});

describe('PrivateSessionGate after a sign-in link', () => {
  it('reads the session again once a sign-in link has signed the visitor in', async () => {
    changeAccount({})(store.dispatch);
    clearAllTokenCaches();
    localStorage.clear();
    sessionStorage.clear();
    mockGetWorkerSessionToken.mockReset().mockResolvedValue('worker-token-from-link');
    const reread = jest.fn();
    const Connected = connect(mapState)((props: { account: string; provider?: string }) => (
      <Gate
        sessionSlug="salon"
        sessionId={sessionId}
        workerUrl={worker}
        shell="invite_required"
        sessionConfig={{ slug: 'salon' }}
        account={props.account}
        provider={props.provider}
        reread={reread}
      />
    ));
    render(
      <Provider store={store}>
        <Connected />
      </Provider>,
    );
    expect(screen.getByText('Open it from your invite link.')).toBeInTheDocument();
    // Keep the store updates and token write in one turn, as in the link exchange.
    act(() => {
      expect(enterAgentLinkAccount(target, reply)).not.toBeNull();
      expect(heldSessionToken(worker, 'salon')).toBe('worker-token-from-link');
    });
    await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  });
});
