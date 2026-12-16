import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SetupDirectoryLink, { useDirectoryCheck } from './SetupDirectoryLink';

const initialFetch = global.fetch;
afterEach(() => {
  global.fetch = initialFetch;
  jest.useRealTimers();
});
function Form({ initialChoice, workerStatus }: { initialChoice?: unknown; workerStatus?: string }) {
  const [slug, setSlug] = useState('open-town');
  const [choice, setChoice] = useState(initialChoice);
  const check = useDirectoryCheck(slug, choice, true, workerStatus);
  return (
    <>
      <SetupDirectoryLink check={check} slug={slug} choice={choice} setChoice={setChoice} setSlug={setSlug} />
      <button disabled={!!check.problem}>Create</button>
    </>
  );
}
test.each([undefined, 'listed'])('offers only Public link for a %s draft', (initialChoice) => {
  jest.useFakeTimers();
  global.fetch = jest.fn();
  render(<Form initialChoice={initialChoice} />);
  const link = screen.getByLabelText('Public link');
  expect(link).toBeChecked();
  expect(screen.queryByLabelText('List publicly')).toBeNull();
  fireEvent.click(link);
  expect(screen.queryByLabelText('List publicly')).toBeNull();
  expect(screen.queryByText(/\/session\/open-town/)).toBeNull();
  jest.advanceTimersByTime(500);
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(link);
  expect(link).toBeChecked();
  expect(screen.queryByLabelText('List publicly')).toBeNull();
});
test('offers a numbered alternative for a name already in use and checks it before promising it', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce({ status: 409 }).mockResolvedValueOnce({ status: 404 });
  render(<Form />);
  expect(screen.getByText('Create')).toBeDisabled();
  const offer = await screen.findByRole('button', { name: /open-town-2/ });
  expect(screen.getByText('Create')).toBeDisabled();
  expect(screen.getByTestId('ce-wizard-slug-taken')).toBeVisible();
  fireEvent.click(offer);
  expect(screen.getByText('Create')).toBeDisabled();
  const check = await screen.findByRole('img', { name: 'Available' });
  expect(check).toBeVisible();
  expect(screen.getByRole('status')).toContainElement(check);
  expect(screen.queryByText('The link is free.')).not.toBeInTheDocument();
  expect(screen.getByText(/\/session\/open-town-2$/).closest('p')).toContainElement(check);
  expect(screen.getByText('Create')).toBeEnabled();
});

test('keeps a claimed directory name unavailable even when the Worker reports it available', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce({ status: 409 });
  render(<Form workerStatus="available" />);
  expect(await screen.findByTestId('ce-wizard-slug-taken')).toHaveTextContent('That link is taken. Change the name.');
  expect(screen.getByText('Create')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Use open-town-2' })).toBeVisible();
});

test('keeps Create disabled after a failed check until Retry confirms availability', async () => {
  global.fetch = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ status: 404 });
  render(<Form />);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByText(/Could not check.*Public link.*full link/i)).toBeVisible();
  expect(screen.queryByTestId('ce-wizard-slug-available')).toBeNull();
  expect(screen.getByText('Create')).toBeDisabled();
  fireEvent.click(retry);
  expect(screen.getByText('Create')).toBeDisabled();
  expect(await screen.findByTestId('ce-wizard-slug-available')).toHaveAccessibleName('Available');
  expect(screen.getByText('Create')).toBeEnabled();
});
