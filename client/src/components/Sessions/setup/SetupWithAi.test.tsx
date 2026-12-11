import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { SetupWithAi } from './SetupWithAi';
import { buildSessionSetupKickoff } from './sessionSetupKickoff';

const SETUP_URL = 'https://contextengine.sh/new';
const prompt = buildSessionSetupKickoff({ setupUrl: SETUP_URL });

// The dialog opens only once "Set up with AI" is pressed.
const renderOpen = () => {
  render(<SetupWithAi setupUrl={SETUP_URL} />);
  fireEvent.click(screen.getByRole('button', { name: 'Set up with AI' }));
};

describe('Set up with AI', () => {
  const writeText = jest.fn();
  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  it('is one button until pressed, then a dialog with two routes, closed by its Close button', async () => {
    render(<SetupWithAi setupUrl={SETUP_URL} />);
    const opener = screen.getByTestId('ce-setup-with-ai-open');
    expect(opener).toHaveAccessibleName('Set up with AI');
    expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.queryByTestId('ce-setup-with-ai-copy')).not.toBeInTheDocument();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Set up with AI' });
    const own = within(dialog).getByRole('region', { name: 'Use your own AI' });
    expect(own).toContainElement(screen.getByTestId('ce-setup-with-ai-copy'));
    expect(within(own).getByRole('button', { name: 'Show prompt' })).toBeInTheDocument();
    expect(within(own).getByRole('button', { name: 'About setting up with your AI' })).toBeInTheDocument();
    // Talking it through is not built yet: shown as coming, with its one line behind a "?".
    const talk = within(dialog).getByRole('region', { name: 'Talk it through' });
    expect(within(talk).getByRole('button', { name: 'Coming soon' })).toBeDisabled();
    expect(within(talk).getByRole('button', { name: 'Coming soon' })).toHaveAccessibleDescription(
      /Not available yet\.$/,
    );
    expect(within(talk).getByRole('button', { name: 'About Talk it through' })).toBeInTheDocument();
    // No key field where the page asks for none.
    expect(within(dialog).queryByLabelText('OpenAI key')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('holds the page’s OpenAI key, shown as it is and handed back as typed', async () => {
    const onChange = jest.fn();
    const field = { value: 'sk-page', onChange, help: 'Your OpenAI API key.' };
    const { rerender } = render(<SetupWithAi setupUrl={SETUP_URL} openaiKey={field} />);
    fireEvent.click(screen.getByTestId('ce-setup-with-ai-open'));
    const key = await screen.findByLabelText('OpenAI key');
    expect(key).toHaveAttribute('type', 'password');
    expect(key).toHaveValue('sk-page');
    expect(key).toHaveAccessibleDescription(/Your OpenAI API key\. The same key as under AI\./);
    fireEvent.change(key, { target: { value: 'sk-typed' } });
    expect(onChange).toHaveBeenCalledWith('sk-typed');
    rerender(<SetupWithAi setupUrl={SETUP_URL} openaiKey={{ ...field, disabled: true }} />);
    expect(screen.getByLabelText('OpenAI key')).toBeDisabled();
  });

  it('copies the setup prompt, whose link comes back to this page', async () => {
    renderOpen();
    fireEvent.click(screen.getByTestId('ce-setup-with-ai-copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(prompt));
    expect(prompt).toContain(`${SETUP_URL}#setup=`);
    expect(await screen.findByRole('status')).toHaveTextContent('Prompt copied.');
  });

  it('opens ChatGPT or Claude with the prompt in a new tab, and copies it in case the site drops it', async () => {
    renderOpen();
    for (const [name, origin] of [
      ['ChatGPT', 'https://chatgpt.com'],
      ['Claude', 'https://claude.ai'],
    ]) {
      const link = screen.getByRole('link', { name: `Open in ${name}` });
      expect(link).toHaveAttribute('data-ce-control-appearance', 'raised');
      const url = new URL(link.getAttribute('href') || '');
      expect(url.origin).toBe(origin);
      expect(url.searchParams.get('q')).toBe(prompt);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      fireEvent.click(link);
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(`If ${name} opens without it, paste it`),
      );
    }
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("shows the prompt to read with a stand-in for this page's address", () => {
    renderOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Show prompt' }));
    const box = document.getElementById('ce-setup-ai-prompt');
    expect(box).toHaveTextContent('Variables: <SetupLink>');
    expect(box).toHaveTextContent('<SetupLink>#setup=');
    expect(box).not.toHaveTextContent(SETUP_URL);
    // The box's own button copies the prompt itself, address included.
    fireEvent.click(screen.getByRole('button', { name: 'Copy AI prompt' }));
    expect(writeText).toHaveBeenCalledWith(prompt);
  });

  it('swaps the shown prompt for selectable text when its own copy button is refused', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    renderOpen();
    fireEvent.click(screen.getByRole('button', { name: 'Show prompt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy AI prompt' }));
    const field = (await screen.findByLabelText('Setup prompt')) as HTMLTextAreaElement;
    expect(field).toHaveValue(prompt);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, prompt.length]);
    expect(screen.queryByRole('button', { name: 'Copy AI prompt' })).not.toBeInTheDocument();
  });

  it('shows the prompt to copy by hand when the clipboard is unavailable', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    renderOpen();
    expect(screen.queryByLabelText('Setup prompt')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-setup-with-ai-copy'));
    expect(await screen.findByRole('status')).toHaveTextContent(
      "Copying isn't allowed here, so the prompt is selected. Copy it yourself.",
    );
    const field = screen.getByLabelText('Setup prompt') as HTMLTextAreaElement;
    expect(field).toHaveValue(prompt);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, prompt.length]);
  });
});
