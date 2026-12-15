import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import RecoveryKeyDialog from './RecoveryKeyDialog';
import { useRecoveryKeyCustody } from '../Sessions/useRecoveryKeyCustody';
const value = {
  recoveryKey: 'a'.repeat(64),
  fingerprint: 'b'.repeat(64),
  slug: 'fixture',
  workerUrl: 'https://worker.test',
  createdAt: '2026-10-26T00:00:00Z',
};

test.each(["I've saved it", 'Skip, I understand the risk'])(
  'masks the key and continues with %s without browser storage',
  (choice) => {
    const storage = jest.spyOn(Storage.prototype, 'setItem');
    const onContinue = jest.fn();
    render(<RecoveryKeyDialog value={value} onContinue={onContinue} />);
    expect(screen.getByLabelText('Recovery key', { selector: 'input' })).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Recovery key', { selector: 'input' })).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reveal key' }));
    expect(screen.getByLabelText('Recovery key', { selector: 'input' })).toBeVisible();
    expect(screen.getByLabelText('Recovery key', { selector: 'input' })).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: choice }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(storage).not.toHaveBeenCalled();
    storage.mockRestore();
  },
);

test('downloads the key, identity, fingerprint and restore instructions', async () => {
  let downloaded: Blob | undefined;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: jest.fn((blob: Blob) => {
      downloaded = blob;
      return 'blob:key';
    }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const onContinue = jest.fn();
  render(<RecoveryKeyDialog value={value} onContinue={onContinue} />);
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Recovery key');
  expect(screen.getByRole('dialog')).toHaveTextContent(/key and a separate session backup.*restore/i);
  const [first] = screen.getAllByRole('button');
  expect(first).toHaveAccessibleName('Download recovery key');
  fireEvent.click(first);
  expect(onContinue).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Recovery key', { selector: 'input' })).toHaveAttribute('type', 'password');
  fireEvent.click(screen.getByRole('button', { name: "I've saved it" }));
  expect(onContinue).toHaveBeenCalledTimes(1);
  expect(click.mock.instances[0]).toHaveAttribute('download', 'fixture-recovery-key.txt');
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(downloaded!);
  });
  for (const field of Object.values(value)) expect(text).toContain(field);
  expect(text).toContain('3. Use the same session slug');
  click.mockRestore();
});

test('a failed download offers a private fallback and clears the error on retry', () => {
  const revoke = jest.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: jest
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('Download unavailable');
      })
      .mockReturnValue('blob:retry'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const onContinue = jest.fn();
  render(<RecoveryKeyDialog value={value} onContinue={onContinue} />);
  const download = screen.getByRole('button', { name: 'Download recovery key' });
  fireEvent.click(download);
  expect(screen.getByRole('alert')).toHaveTextContent('Reveal it and save a private copy');
  fireEvent.click(download);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Recovery key', { selector: 'input' })).not.toBeVisible();
  expect(onContinue).not.toHaveBeenCalled();
  click.mockRestore();
});

test('a lost display explains the admin recovery path', () => {
  render(<RecoveryKeyDialog value={{ ...value, recoveryKey: undefined }} onContinue={() => {}} />);
  expect(screen.getByRole('status')).toHaveTextContent('Show recovery key in Backup & restore');
});

test('context changes discard key material and reject an in-flight display', async () => {
  const { result, rerender } = renderHook(({ identity }) => useRecoveryKeyCustody(identity), {
    initialProps: { identity: 'first' },
  });
  let pending: Promise<void> | undefined;
  act(() => {
    pending = result.current.presentRecoveryKey(value);
  });
  const rejected = expect(pending).rejects.toThrow(/context changed/);
  rerender({ identity: 'second' });
  await rejected;
  await waitFor(() => expect(result.current.recoveryDisplay).toBeNull());
});

test.each([false, true])('identifies whether the displayed key was supplied (%s)', (supplied) => {
  render(<RecoveryKeyDialog value={{ ...value, supplied }} onContinue={() => {}} />);
  expect(screen.getByRole('status')).toHaveTextContent(supplied ? 'supplied recovery key' : 'generated recovery key');
});

test.each([value.fingerprint, ''])('identifies a preserved key and gives honest custody advice (%s)', (fingerprint) => {
  render(
    <RecoveryKeyDialog
      value={{ ...value, recoveryKey: undefined, keyPreserved: true, fingerprint }}
      onContinue={() => {}}
    />,
  );
  expect(screen.getByRole('status')).toHaveTextContent('The Worker kept its existing recovery key');
  expect(screen.getByRole('status')).toHaveTextContent(
    fingerprint ? 'matching the fingerprint below' : 'fingerprint was not recorded',
  );
  expect(screen.queryByLabelText('Recovery key', { selector: 'input' })).not.toBeInTheDocument();
  expect(screen.queryByText(/supplied recovery key is installed/)).not.toBeInTheDocument();
});
