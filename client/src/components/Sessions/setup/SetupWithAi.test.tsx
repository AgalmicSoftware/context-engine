import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { SetupWithAi } from './SetupWithAi';
import { SetupSection } from './SetupPrimitives';
import { buildSessionSetupKickoff } from './sessionSetupKickoff';

const SETUP_URL = 'https://contextengine.sh/new';
const prompt = buildSessionSetupKickoff({ setupUrl: SETUP_URL });

// The dialog opens only once "Set up with AI" is pressed.
const renderOpen = () => {
  render(<SetupWithAi setupUrl={SETUP_URL} onTalk={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Set up with AI' }));
};

describe('Set up with AI', () => {
  const writeText = jest.fn();
  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  it('is one button until pressed, then a dialog with two routes, closed by its Close button', async () => {
    render(<SetupWithAi setupUrl={SETUP_URL} onTalk={jest.fn()} />);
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
    // Talking it through needs the page's OpenAI key; where the page asks for none, it says so.
    const talk = within(dialog).getByRole('region', { name: 'Talk it through' });
    expect(within(talk).getByRole('button', { name: 'About Talk it through' })).toBeInTheDocument();
    expect(talk).toHaveTextContent('This kind of session asks for no OpenAI key, which a call needs.');
    expect(within(dialog).queryByLabelText('OpenAI key')).not.toBeInTheDocument();
    expect(within(talk).queryByRole('button', { name: 'Start talking' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps its own name beside the page’s AI section, whose heading has an id of its own', async () => {
    render(
      <>
        <SetupSection sectionKey="ai" title="AI" summary="" />
        <SetupWithAi setupUrl={SETUP_URL} onTalk={jest.fn()} />
      </>,
    );
    fireEvent.click(screen.getByTestId('ce-setup-with-ai-open'));
    expect(await screen.findByRole('dialog', { name: 'Set up with AI' })).toBeInTheDocument();
  });

  it('holds the page’s OpenAI key, shown as it is and handed back as typed', async () => {
    const onChange = jest.fn();
    const field = { value: 'sk-page', onChange, help: 'Your OpenAI API key.' };
    const { rerender } = render(<SetupWithAi setupUrl={SETUP_URL} openaiKey={field} onTalk={jest.fn()} />);
    fireEvent.click(screen.getByTestId('ce-setup-with-ai-open'));
    const key = await screen.findByLabelText('OpenAI key');
    expect(key).toHaveAttribute('type', 'password');
    expect(key).toHaveValue('sk-page');
    expect(key).toHaveAccessibleDescription(/Your OpenAI API key\. The same key as under AI\./);
    fireEvent.change(key, { target: { value: 'sk-typed' } });
    expect(onChange).toHaveBeenCalledWith('sk-typed');
    rerender(<SetupWithAi setupUrl={SETUP_URL} openaiKey={{ ...field, disabled: true }} onTalk={jest.fn()} />);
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

  describe('Talk it through', () => {
    const fetchMock = jest.fn();
    beforeEach(() => {
      fetchMock.mockReset();
      global.fetch = fetchMock as unknown as typeof fetch;
    });
    const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
    const openWithKey = (value: string, onTalk = jest.fn()) => {
      const field = { value, onChange: jest.fn(), help: 'Your OpenAI API key.' };
      const view = render(<SetupWithAi setupUrl={SETUP_URL} openaiKey={field} onTalk={onTalk} />);
      fireEvent.click(screen.getByTestId('ce-setup-with-ai-open'));
      const rerender = (next: string) =>
        view.rerender(<SetupWithAi setupUrl={SETUP_URL} openaiKey={{ ...field, value: next }} onTalk={onTalk} />);
      return { onTalk, rerender };
    };

    it('waits for a key and its check, and says in its "?" what a call costs and where the key goes', () => {
      openWithKey('');
      const start = screen.getByRole('button', { name: 'Start talking' });
      expect(start).toBeDisabled();
      expect(start).toHaveAccessibleDescription(
        /used only in this browser and sent only to OpenAI\..*\$0\.05 a minute.*read 11 December 2026\.$/,
      );
      expect(screen.getByRole('button', { name: 'Verify key' })).toBeDisabled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('verifies the key at OpenAI only, then hands the call to the page and closes', async () => {
      fetchMock.mockResolvedValue(answer(200, { data: [{ id: 'gpt-realtime-2.1' }, { id: 'gpt-live-1.1' }] }));
      const { onTalk } = openWithKey(' sk-test-voice ');
      fireEvent.click(screen.getByRole('button', { name: 'Verify key' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Key verified. The call uses gpt-live-1.1.');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith('https://api.openai.com/v1/models', {
        headers: { authorization: 'Bearer sk-test-voice' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Start talking' }));
      expect(onTalk).toHaveBeenCalledWith('gpt-live-1.1');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('shows OpenAI’s error for a bad key, and asks for a new check once the key changes', async () => {
      fetchMock.mockResolvedValueOnce(
        answer(401, { error: { message: 'Incorrect API key provided: sk-bad***key.', code: 'invalid_api_key' } }),
      );
      const { rerender } = openWithKey('sk-bad-key');
      fireEvent.click(screen.getByRole('button', { name: 'Verify key' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'OpenAI didn’t accept the key: Incorrect API key provided: ….',
      );
      expect(screen.getByRole('button', { name: 'Start talking' })).toBeDisabled();
      fetchMock.mockResolvedValueOnce(answer(200, { data: [{ id: 'gpt-realtime-2.1' }] }));
      rerender('sk-good-key');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Verify key' }));
      expect(await screen.findByRole('status')).toHaveTextContent('The call uses gpt-realtime-2.1.');
      expect(screen.getByRole('button', { name: 'Start talking' })).toBeEnabled();
      rerender('sk-other-key');
      expect(screen.getByRole('button', { name: 'Start talking' })).toBeDisabled();
    });
  });
});
