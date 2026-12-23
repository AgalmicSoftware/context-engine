import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AdminAdminsPanel, { adminRolePatch, listConsoleAdmins } from './AdminAdminsPanel';

const ORIGINAL = '0x00000000000000000000000000000000000000aa';
const FULL = '0x00000000000000000000000000000000000000Bb';
const RESULTS = '0x00000000000000000000000000000000000000cc';
const config = {
  slug: 'town-hall',
  adminAddress: ORIGINAL,
  adminAddresses: [FULL],
  resultsAdminAddresses: [RESULTS, FULL],
  sessionModeProfile: { authority: { mode: 'worker_canonical' } },
};
const show = (props: Partial<Parameters<typeof AdminAdminsPanel>[0]> = {}) => {
  const onSave = jest.fn<Promise<void>, [string, string]>(async () => undefined);
  render(
    <AdminAdminsPanel
      sessionConfig={config}
      account={ORIGINAL}
      canChange
      takesResultsAdmins
      onSave={onSave}
      {...props}
    />,
  );
  return onSave;
};
const openRow = (index: number) => fireEvent.click(screen.getAllByTestId('ce-admin-admin-row')[index]);

test('lists the full admins, then those who only build results, each once', () => {
  expect(listConsoleAdmins(config)).toEqual([
    { address: ORIGINAL, role: 'original' },
    { address: FULL, role: 'full' },
    { address: RESULTS, role: 'results' },
  ]);
});

test('granting access keeps co-admins from older Worker list formats', () => {
  const other = '0x' + 'cb'.repeat(20);
  const helper = '0x' + 'ef'.repeat(20);
  const old = (adminAddresses: unknown) => ({ ...config, adminAddresses, resultsAdminAddresses: [] });
  for (const entries of [[FULL, [other]], { addresses: FULL, members: [other] }]) {
    expect(listConsoleAdmins(old(entries)).map((admin) => admin.address)).toEqual([ORIGINAL, FULL, other]);
    expect(adminRolePatch(old(entries), helper, 'full')).toEqual({
      adminAddresses: [FULL.toLowerCase(), other, helper],
    });
  }
  expect(adminRolePatch(old(FULL), helper, 'full')).toEqual({ adminAddresses: [FULL.toLowerCase(), helper] });
});

test('a role change names only the lists it changes', () => {
  const full = FULL.toLowerCase();
  expect(adminRolePatch(config, RESULTS, 'full')).toEqual({
    adminAddresses: [full, RESULTS],
    resultsAdminAddresses: [full],
  });
  expect(adminRolePatch(config, RESULTS, 'none')).toEqual({ resultsAdminAddresses: [full] });
  // The role someone already has changes nothing, whichever lists name them.
  expect(adminRolePatch(config, RESULTS, 'results')).toEqual({});
  expect(adminRolePatch(config, FULL, 'full')).toEqual({});
  expect(adminRolePatch(config, '0x00000000000000000000000000000000000000dd', 'none')).toEqual({});
  expect(adminRolePatch({ ...config, resultsAdminAddresses: [] }, FULL, 'results')).toEqual({
    adminAddresses: [],
    resultsAdminAddresses: [full],
  });
});

test('shows each admin’s role and what it allows', () => {
  show();
  const rows = screen.getAllByTestId('ce-admin-admin-row');
  expect(rows).toHaveLength(3);
  expect(rows[0]).toHaveTextContent(/You.*Original admin.*Everything/);
  expect(rows[1]).toHaveTextContent(/Full admin.*Everything/);
  expect(rows[2]).toHaveTextContent(/Results admin.*Results only/);
});

test('a full admin moves another admin to results only, warned that everyone is signed out', async () => {
  const onSave = show();
  openRow(1);
  const dialog = within(await screen.findByTestId('ce-admin-role-dialog'));
  expect(dialog.getByRole('radio', { name: /^Full admin/ })).toBeChecked();
  // Nothing to save until the role differs.
  expect(dialog.getByTestId('ce-admin-role-save')).toBeDisabled();
  expect(dialog.queryByTestId('ce-admin-role-signs-out')).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('radio', { name: /^Results admin/ }));
  expect(dialog.getByTestId('ce-admin-role-signs-out')).toHaveTextContent(/signs every participant out/);
  fireEvent.click(dialog.getByRole('button', { name: 'Save and sign participants out' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(FULL, 'results'));
  await waitFor(() => expect(screen.queryByTestId('ce-admin-role-dialog')).not.toBeInTheDocument());
});

test('removing a results admin signs nobody out, and a refusal stays in the dialog', async () => {
  const onSave = show();
  onSave.mockRejectedValueOnce(new Error('The Worker refused it.'));
  openRow(2);
  const dialog = within(await screen.findByTestId('ce-admin-role-dialog'));
  expect(dialog.getByRole('radio', { name: /^Results admin/ })).toBeChecked();
  fireEvent.click(dialog.getByRole('radio', { name: /^Not an admin/ }));
  expect(dialog.queryByTestId('ce-admin-role-signs-out')).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('The Worker refused it.');
  expect(onSave).toHaveBeenCalledWith(RESULTS, 'none');
  expect(screen.getByTestId('ce-admin-role-dialog')).toBeInTheDocument();
});

test('offers no results role on a Worker that keeps no such list', async () => {
  show({ takesResultsAdmins: false });
  openRow(1);
  const dialog = within(await screen.findByTestId('ce-admin-role-dialog'));
  expect(dialog.getAllByRole('radio')).toHaveLength(2);
  expect(dialog.queryByRole('radio', { name: /^Results admin/ })).not.toBeInTheDocument();
});

test.each([
  ['the original admin', {}, 0, /stays with them/],
  ['one’s own role', { account: FULL }, 1, /can’t change your own role/],
  ['anyone, for an admin who may not change admins', { canChange: false }, 2, /Only a full admin/],
])('says why it will not change %s', async (_, props, row, reason) => {
  const onSave = show(props);
  openRow(row);
  const dialog = within(await screen.findByTestId('ce-admin-role-dialog'));
  expect(dialog.getByText(reason)).toBeInTheDocument();
  expect(dialog.queryByRole('radio')).not.toBeInTheDocument();
  expect(dialog.queryByTestId('ce-admin-role-save')).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
  expect(onSave).not.toHaveBeenCalled();
});

test('opens a person from the button on their address, named with their role', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: `${RESULTS}: Results admin` }));
  expect(await screen.findByTestId('ce-admin-role-dialog')).toHaveTextContent(RESULTS);
});

test('only explicitly adds a new public address, after showing the enduring full role', async () => {
  const save = show();
  fireEvent.click(screen.getByText('Add an admin'));
  const entry = screen.getByLabelText('Context Engine address');
  for (const address of [
    '',
    'not an address',
    '0x' + '0'.repeat(40),
    ORIGINAL,
    FULL.toLowerCase(),
    '0x' + 'Aa'.repeat(20),
  ]) {
    fireEvent.change(entry, { target: { value: address } });
    const submit = screen.queryByRole('button', { name: 'Add full admin' });
    if (submit) expect(submit).toBeDisabled();
    else expect(screen.getByText('Already a full admin.')).toBeVisible();
  }
  const next = '0x' + 'ab'.repeat(20);
  fireEvent.change(entry, { target: { value: '  ' + next + '  ' } });
  const add = screen.getByRole('button', { name: 'Add full admin' });
  expect(add).toBeEnabled();
  expect(screen.getByText(/all answers.*settings.*admins/i)).toBeVisible();
  expect(screen.getByText(/sign.*out/i)).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(add);
  expect(await screen.findByText(/Full admin added/)).toBeVisible();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(next, 'full');
});

test('makes an unsuccessful grant retryable and hides adding from non-admins', async () => {
  const save = jest.fn().mockRejectedValueOnce(new Error('Session changed')).mockResolvedValue(undefined);
  const { rerender } = render(
    <AdminAdminsPanel sessionConfig={config} account={ORIGINAL} canChange takesResultsAdmins onSave={save} />,
  );
  fireEvent.click(screen.getByText('Add an admin'));
  const entry = screen.getByLabelText('Context Engine address');
  fireEvent.change(entry, { target: { value: RESULTS } });
  const add = screen.getByRole('button', { name: 'Add full admin' });
  fireEvent.click(add);
  expect(await screen.findByRole('alert')).toHaveTextContent('Session changed');
  expect(entry).toHaveValue(RESULTS);
  fireEvent.click(add);
  expect(await screen.findByText(/Full admin added/)).toBeVisible();
  expect(save).toHaveBeenLastCalledWith(RESULTS, 'full');
  rerender(
    <AdminAdminsPanel sessionConfig={config} account={RESULTS} canChange={false} takesResultsAdmins onSave={save} />,
  );
  expect(screen.queryByText('Add an admin')).not.toBeInTheDocument();
});
