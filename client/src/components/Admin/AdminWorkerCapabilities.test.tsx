import { fireEvent, render, screen } from '@testing-library/react';
import AdminWorkerCapabilities from './AdminWorkerCapabilities';
import { readWorkerCapabilities } from '../../utilities/worker/workerCapabilities';
import { planWorkerUpdate } from '../../domains/worker/workerUpdatePlan';
jest.mock('../../utilities/worker/workerCapabilities', () => ({
  ...jest.requireActual<typeof import('../../utilities/worker/workerCapabilities')>(
    '../../utilities/worker/workerCapabilities',
  ),
  readWorkerCapabilities: jest.fn(),
}));
jest.mock('../../domains/worker/workerUpdatePlan', () => ({
  ...jest.requireActual<typeof import('../../domains/worker/workerUpdatePlan')>(
    '../../domains/worker/workerUpdatePlan',
  ),
  planWorkerUpdate: jest.fn(),
}));
jest.mock('./AdminWorkerUpgradeDialog', () => ({
  __esModule: true,
  default: ({
    target,
    direction,
    onClose,
  }: {
    target: { release: string };
    direction: string;
    onClose: (done: { release: string; bundle: string } | null) => void;
  }) => (
    <button type="button" onClick={() => onClose({ release: target.release, bundle: 'new-sha' })}>
      {`dialog ${direction} ${target.release}`}
    </button>
  ),
}));
const release = (name: string) => ({
  release: name,
  bundleUrl: 'https://r.test/b.js',
  bundleManifestUrl: 'https://r.test/m.json',
});
const offer = (plan: { update?: string; back?: string }): void => {
  jest.mocked(planWorkerUpdate).mockReturnValue({
    update: plan.update ? release(plan.update) : null,
    back: plan.back ? release(plan.back) : null,
    changes: [],
    earlier: false,
  });
};
const worker = (features: string[]) =>
  jest
    .mocked(readWorkerCapabilities)
    .mockResolvedValue({ legacy: false, features, bundle: 'old-sha', release: '1.2.0', apiVersion: 1 });
const admin = { canAdminWorker: true, postSignedRequest: jest.fn() };
beforeEach(() => offer({}));
test('shows reported bundle, API and upgrade guidance', async () => {
  jest
    .mocked(readWorkerCapabilities)
    .mockResolvedValue({ legacy: false, features: [], bundle: 'fixture-sha', apiVersion: 1 });
  render(<AdminWorkerCapabilities workerUrl="https://admin-worker.test" sessionSlug="sample" />);
  expect(await screen.findByText('API version: 1')).toBeInTheDocument();
  expect(screen.getByText('Bundle: fixture-sha')).toBeInTheDocument();
  expect(screen.getByText(/Upgrade recommended/)).toBeInTheDocument();
});

test('reports a transient read failure without recommending an upgrade', async () => {
  jest.mocked(readWorkerCapabilities).mockResolvedValue({ legacy: false, features: [], unavailable: true });
  render(<AdminWorkerCapabilities workerUrl="https://unreachable.test" sessionSlug="sample" />);
  expect(await screen.findByText(/temporarily unavailable/)).toBeVisible();
  expect(screen.queryByText(/Upgrade recommended/)).not.toBeInTheDocument();
});

test('an admin is offered the update, and the card shows the new release once it is done', async () => {
  worker(['worker_self_update_v1']);
  offer({ update: '1.3.0' });
  render(<AdminWorkerCapabilities workerUrl="https://ce-sample.example.workers.dev" sessionSlug="sample" {...admin} />);
  expect(await screen.findByText('Release 1.3.0 is available.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Go back/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Update Worker…' }));
  offer({});
  fireEvent.click(await screen.findByRole('button', { name: 'dialog update 1.3.0' }));
  expect(await screen.findByText('Release: 1.3.0')).toBeInTheDocument();
  expect(screen.getByText('Bundle: new-sha')).toBeInTheDocument();
  expect(jest.mocked(planWorkerUpdate)).toHaveBeenLastCalledWith(expect.objectContaining({ workerRelease: '1.3.0' }));
  // The Worker's features are read again, past the caches, so Settings does not keep new controls locked.
  expect(jest.mocked(readWorkerCapabilities)).toHaveBeenLastCalledWith(
    'https://ce-sample.example.workers.dev',
    'sample',
    {
      fresh: true,
    },
  );
});

test('going back is offered only when the plan allows it', async () => {
  worker(['worker_self_update_v1']);
  offer({ back: '1.1.0' });
  render(<AdminWorkerCapabilities workerUrl="https://ce-sample.example.workers.dev" sessionSlug="sample" {...admin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Go back to 1.1.0…' }));
  expect(await screen.findByRole('button', { name: 'dialog back 1.1.0' })).toBeInTheDocument();
});

test('a Worker without the update route gets no update actions and visitors get no controls', async () => {
  worker([]);
  offer({ update: '1.3.0', back: '1.1.0' });
  const { unmount } = render(
    <AdminWorkerCapabilities workerUrl="https://ce-sample.example.workers.dev" sessionSlug="sample" {...admin} />,
  );
  expect(await screen.findByText(/cannot update itself yet/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Update Worker|Go back/ })).not.toBeInTheDocument();
  unmount();
  worker(['worker_self_update_v1']);
  render(<AdminWorkerCapabilities workerUrl="https://admin-worker.test" sessionSlug="sample" />);
  expect(await screen.findByText('Release 1.3.0 is available.')).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('admins choose a named, view-only or edit token without a preselected account-wide grant', async () => {
  worker(['worker_self_update_v1']);
  const { rerender } = render(
    <AdminWorkerCapabilities workerUrl="https://ce-town-hall.example.workers.dev" sessionSlug="sample" {...admin} />,
  );
  fireEvent.click(await screen.findByText('Share Cloudflare access'));
  for (const [label, action] of [
    ['Create view-only token', 'inspectWorker'],
    ['Create edit token', 'updateWorker'],
  ]) {
    const link = await screen.findByRole('link', { name: label });
    const href = link.getAttribute('href') || '';
    expect(href.startsWith('https://dash.cloudflare.com/?to=/:account/api-tokens&')).toBe(true);
    expect(href).not.toContain('workers_scripts');
    expect(new URL(href).searchParams.get('name')).toContain('contextEngine-' + action + '-ce-town-hall-');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  }
  expect(screen.getByText(/Start from scratch.*Specified Workers/)).toBeVisible();
  expect(screen.getByText('ce-town-hall')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Copy Worker name' })).toBeVisible();
  expect(screen.getByText('Editor · 7 days')).toBeVisible();
  expect(screen.getByText('Metadata Read-Only · 7 days')).toBeVisible();
  expect(screen.queryByText(/Choose Editor/)).not.toBeInTheDocument();
  const editHelp = screen.getByRole('button', { name: 'About Create edit token' });
  fireEvent.focus(editHelp);
  expect(await screen.findByText(/Choose Editor for updates/)).toBeVisible();
  fireEvent.blur(editHelp);
  fireEvent.click(screen.getByRole('button', { name: 'About Create view-only token' }));
  expect(await screen.findByText(/Choose Metadata Read-Only/)).toBeVisible();
  rerender(<AdminWorkerCapabilities workerUrl="https://ce-town-hall.example.workers.dev" sessionSlug="sample" />);
  expect(screen.queryByRole('link', { name: /token/ })).not.toBeInTheDocument();
});

test('a Worker on its own domain is not offered an update it could not make', async () => {
  worker(['worker_self_update_v1']);
  offer({ update: '1.3.0', back: '1.1.0' });
  render(<AdminWorkerCapabilities workerUrl="https://sessions.example.org" sessionSlug="sample" {...admin} />);
  expect(await screen.findByText('Release 1.3.0 is available.')).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('a helper needs session access for the backup separately from the Cloudflare edit link', async () => {
  worker(['worker_self_update_v1']);
  const account = '0x' + 'bc'.repeat(20);
  const address = '0x' + 'aa'.repeat(20);
  const onSave = jest.fn().mockResolvedValue(undefined);
  const props = {
    ...admin,
    workerUrl: 'https://sample.example.workers.dev',
    sessionSlug: 'sample',
    adminAccess: { sessionConfig: { adminAddress: account }, account, onSave },
  };
  const { rerender } = render(<AdminWorkerCapabilities {...props} />);
  fireEvent.click(await screen.findByText('Share Cloudflare access'));
  const edit = screen.getByRole('link', { name: 'Create edit token' });
  const input = await screen.findByLabelText('Context Engine address');
  expect(edit.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText(/For backups, add/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Full admins can read/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add full admin' })).toBeDisabled();
  const help = screen.getByRole('button', { name: 'About Context Engine address' });
  fireEvent.click(help);
  expect(await screen.findByText(/For backups, add/)).toBeVisible();
  fireEvent.blur(help);
  fireEvent.change(input, { target: { value: address } });
  expect(screen.getByText(/Full admins can read all answers.*signs all participants out/)).toBeVisible();
  expect(edit).toBeVisible();
  expect(edit.getAttribute('href')).not.toContain(address);
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add full admin' }));
  expect(await screen.findByText(/Full admin added/)).toBeVisible();
  expect(onSave).toHaveBeenCalledWith(address, 'full');
  expect(screen.getByRole('link', { name: 'Create edit token' })).toBeVisible();
  rerender(<AdminWorkerCapabilities {...props} sessionSlug="next" workerUrl="https://next.example.workers.dev" />);
  expect(await screen.findByLabelText('Context Engine address')).toHaveValue('');
  rerender(<AdminWorkerCapabilities {...props} canAdminWorker={false} />);
  expect(screen.queryByLabelText('Context Engine address')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /token/ })).not.toBeInTheDocument();
});
