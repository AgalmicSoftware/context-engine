import React from 'react';
import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';

import SessionFactsButton from './SessionFactsButton';

jest.mock('../Sessions/settings/SessionSettingsPage', () => ({
  SessionFactsCard: ({ description, account }: { description?: React.ReactNode; account?: string }) => (
    <div data-testid="facts-card">
      <p>{description}</p>
      <a href="/next">{account ? 'Open console' : 'Open page'}</a>
    </div>
  ),
}));

// jsdom has no PointerEvent, so the pointer's kind is set by hand; React reads enter and leave from over and out.
const pointer = (kind: 'pointerOver' | 'pointerOut', target: Element, pointerType = 'mouse') => {
  const event = createEvent[kind](target);
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  fireEvent(target, event);
};

const ADMIN = '0x00000000000000000000000000000000000000aa';
const OTHER = '0x00000000000000000000000000000000000000bb';
const config = { slug: 'town-hall', adminAddress: ADMIN, sessionInfo: 'How should the library open?' };

const renderButton = (account = '') =>
  render(
    <div>
      <h2>Town hall</h2>
      <SessionFactsButton
        id="facts"
        sessionSlug="town-hall"
        sessionConfig={config}
        account={account}
        description="How should the library open?"
      />
      <button type="button">Elsewhere</button>
    </div>,
  );

describe('SessionFactsButton', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows everyone an "i", and an admin the cog in its place', () => {
    const { unmount } = renderButton();
    expect(screen.getByRole('button', { name: 'About this session' })).toHaveAttribute('data-role', 'participant');
    unmount();
    renderButton(OTHER);
    expect(screen.getByRole('button', { name: 'About this session' })).toBeInTheDocument();
    unmount();
  });

  it('shows an admin the cog, named Admin', () => {
    renderButton(ADMIN);
    expect(screen.getByRole('button', { name: 'Admin' })).toHaveAttribute('data-role', 'admin');
    expect(screen.queryByRole('button', { name: 'About this session' })).not.toBeInTheDocument();
  });

  it('opens on a click, moves focus into the card, and Escape returns focus to the icon', async () => {
    renderButton();
    const button = screen.getByRole('button', { name: 'About this session' });
    fireEvent.click(button);
    const card = await screen.findByRole('dialog', { name: 'About this session' });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-controls', card.id);
    await screen.findByTestId('facts-card');
    // Outside the button's parent: drawn in a portal, so a clipping row can't cut it off.
    expect(button.parentElement).not.toContainElement(card);
    await waitFor(() => expect(card).toHaveFocus());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });

  it('closes on a second click, on its close button, and on a click outside', async () => {
    renderButton();
    const button = screen.getByRole('button', { name: 'About this session' });
    fireEvent.click(button);
    await screen.findByRole('dialog');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    fireEvent.click(button);
    await screen.findByRole('dialog');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens on a mouse hover without moving focus, and closes when the pointer leaves both', async () => {
    jest.useFakeTimers();
    renderButton();
    const button = screen.getByRole('button', { name: 'About this session' });
    pointer('pointerOver', button);
    const card = await screen.findByRole('dialog');
    expect(card).not.toHaveFocus();
    // Moving onto the card keeps it open.
    pointer('pointerOut', button);
    pointer('pointerOver', card);
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    pointer('pointerOut', card);
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes on Escape from elsewhere on the page without taking focus from it', async () => {
    renderButton();
    pointer('pointerOver', screen.getByRole('button', { name: 'About this session' }));
    await screen.findByRole('dialog');
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    fireEvent.keyDown(elsewhere, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(elsewhere).toHaveFocus();
  });

  it('stays open after the pointer leaves when a click opened it', async () => {
    jest.useFakeTimers();
    renderButton();
    const button = screen.getByRole('button', { name: 'About this session' });
    pointer('pointerOver', button);
    fireEvent.click(button);
    pointer('pointerOut', button);
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('ignores touch hovers: a tap opens it as a click does', async () => {
    renderButton();
    const button = screen.getByRole('button', { name: 'About this session' });
    pointer('pointerOver', button, 'touch');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('closes when focus moves past the card', async () => {
    renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'About this session' }));
    const card = await screen.findByRole('dialog');
    fireEvent.blur(card, { relatedTarget: screen.getByRole('button', { name: 'Elsewhere' }) });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
