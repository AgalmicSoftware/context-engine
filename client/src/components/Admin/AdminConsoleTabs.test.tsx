import { fireEvent, render, screen } from '@testing-library/react';
import AdminConsoleTabs, { readConsoleOpen, readConsolePart } from './AdminConsoleTabs';

afterEach(() => window.history.replaceState({}, '', '/'));

test('reads the part and what to open from the address, falling back to Overview', () => {
  expect(readConsolePart()).toBe('overview');
  expect(readConsoleOpen()).toBe('');
  window.history.replaceState({}, '', '/admin?part=hosting&open=backup');
  expect(readConsolePart()).toBe('hosting');
  expect(readConsoleOpen()).toBe('backup');
  // A part the console no longer has opens Overview.
  window.history.replaceState({}, '', '/admin?part=advanced');
  expect(readConsolePart()).toBe('overview');
});

test('marks a part that has something to see to, in words as well as by the mark', () => {
  const onShow = jest.fn();
  render(<AdminConsoleTabs part="share" onShow={onShow} notices={{ hosting: 'A Worker update is available.' }} />);
  const hosting = screen.getByRole('tab', { name: /Hosting/ });
  expect(screen.getByTestId('ce-admin-part-hosting-notice')).toBeInTheDocument();
  expect(hosting).toHaveAccessibleName(/A Worker update is available\./);
  expect(screen.queryByTestId('ce-admin-part-share-notice')).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Share' })).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(hosting);
  expect(onShow).toHaveBeenCalledWith('hosting');
});
