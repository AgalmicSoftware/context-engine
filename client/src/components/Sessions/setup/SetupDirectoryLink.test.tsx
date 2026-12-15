import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SetupDirectoryLink, { useDirectoryCheck } from './SetupDirectoryLink';

const initialFetch = global.fetch;
afterEach(() => {
  global.fetch = initialFetch;
});
function Form() {
  const [slug, setSlug] = useState('open-town');
  const [choice, setChoice] = useState<unknown>();
  const check = useDirectoryCheck(slug, choice, true);
  return (
    <>
      <SetupDirectoryLink check={check} slug={slug} choice={choice} setChoice={setChoice} setSlug={setSlug} />
      <button disabled={!!check.problem}>Create</button>
    </>
  );
}
test('only the link starts on, and turning it off withdraws listing and cancels the pending lookup', async () => {
  global.fetch = jest.fn();
  render(<Form />);
  const link = screen.getByLabelText('Public link');
  expect(link).toBeChecked();
  const list = screen.getByLabelText('List publicly');
  expect(list).not.toBeChecked();
  fireEvent.click(list);
  expect(list).toBeChecked();
  fireEvent.click(link);
  expect(screen.queryByLabelText('List publicly')).toBeNull();
  expect(screen.queryByText(/\/session\/open-town/)).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(link);
  expect(screen.getByLabelText('List publicly')).not.toBeChecked();
});
test('offers a numbered alternative for a name already in use and checks it before promising it', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce({ status: 409 }).mockResolvedValueOnce({ status: 404 });
  render(<Form />);
  expect(screen.getByText('Create')).toBeDisabled();
  const offer = await screen.findByRole('button', { name: /open-town-2/ });
  expect(screen.getByText('Create')).toBeDisabled();
  fireEvent.click(offer);
  expect(screen.getByText('Create')).toBeDisabled();
  expect(await screen.findByText('The link is free.')).toBeVisible();
  expect(screen.getByText(/\/session\/open-town-2$/)).toBeVisible();
  expect(screen.getByText('Create')).toBeEnabled();
});
