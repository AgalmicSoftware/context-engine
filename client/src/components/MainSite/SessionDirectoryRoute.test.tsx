import React from 'react';
import { render, screen } from '@testing-library/react';
import SessionDirectoryRoute from './SessionDirectoryRoute';
import { sessionRegistryReadsPort } from '../../domains/sessions/registry/sessionRegistryReadPorts';
const previous = global.fetch;
const env = process.env.REACT_APP_CE_SESSION_DIRECTORY;
beforeEach(() => {
  process.env.REACT_APP_CE_SESSION_DIRECTORY = 'true';
});
afterEach(() => {
  if (env === undefined) delete process.env.REACT_APP_CE_SESSION_DIRECTORY;
  else process.env.REACT_APP_CE_SESSION_DIRECTORY = env;
  global.fetch = previous;
  jest.restoreAllMocks();
});
test('does not remount a running room when a join query is removed', async () => {
  global.fetch = jest.fn().mockResolvedValue({
    status: 200,
    json: async () => ({ worker: 'https://ce-fair.team.workers.dev', sessionId: '0x' + 'ab'.repeat(16) }),
  });
  const app = (search: string) => (
    <SessionDirectoryRoute path="/session/market-town" search={search}>
      <input aria-label="Answer" />
    </SessionDirectoryRoute>
  );
  const view = render(app('?joinGroup=guest'));
  const input = await screen.findByLabelText('Answer');
  view.rerender(app(''));
  expect(screen.getByLabelText('Answer')).toBe(input);
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('an existing registry session works offline without querying the directory', () => {
  jest.spyOn(sessionRegistryReadsPort, 'getSessionConfig').mockReturnValue({ slug: 'existing' });
  global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
  render(
    <SessionDirectoryRoute path="/session/existing">
      <input aria-label="Answer" />
    </SessionDirectoryRoute>,
  );
  expect(screen.getByLabelText('Answer')).toBeVisible();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('group admin links without a Worker find the named directory session', async () => {
  global.fetch = jest.fn().mockResolvedValue({
    status: 200,
    json: async () => ({ worker: 'https://town.team.workers.dev', sessionId: '0x' + '45'.repeat(16) }),
  });
  render(
    <SessionDirectoryRoute path="/group/volunteers/admin" search="?sessionSlug=registered-town">
      <span>Group tools</span>
    </SessionDirectoryRoute>,
  );
  expect(await screen.findByText('Group tools')).toBeVisible();
  expect(global.fetch).toHaveBeenCalledWith(
    '/session-directory/v1/sessions/registered-town',
    expect.objectContaining({ method: 'GET' }),
  );
});
