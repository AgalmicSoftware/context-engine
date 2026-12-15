import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import {
  SetupContextFiles,
  SetupContextPublisher,
  usePendingContextFiles,
  type SetupGroupOption,
} from './SetupContextSources';
import {
  addContextLink,
  readContextPdf,
  uploadContextFile,
  workerReadsSessionLinks,
} from '../../../utilities/docLibrary/contextSources';
import { sessionTemplateFromDraft } from '@ce-shared/sessionTemplate.mjs';
import { SetupSuggestQuestions } from './SetupSuggestQuestions';
import type { SetupDraft } from './setupSectionTypes';

jest.mock('../../../utilities/docLibrary/contextSources', () => ({
  ...jest.requireActual<typeof import('../../../utilities/docLibrary/contextSources')>(
    '../../../utilities/docLibrary/contextSources',
  ),
  addContextLink: jest.fn(async () => ({})),
  // An older Worker unless a test says otherwise: it reads a link only when asked.
  workerReadsSessionLinks: jest.fn(async () => false),
  readContextPdf: jest.fn(async () => ({})),
  uploadContextFile: jest.fn(async ({ file }: { file: File }) => `id-${file.name}`),
}));

let latest: SetupDraft = {};
// The page holds the draft and the chosen files; the session exists once `created`,
// and from then on both list the groups Create `made`, as /new does.
const Harness = ({
  initial,
  created = false,
  suggest = false,
  groups = [],
  made = [],
  config = { slug: 'salon' },
}: {
  initial: SetupDraft;
  created?: boolean;
  suggest?: boolean;
  groups?: SetupGroupOption[];
  made?: SetupGroupOption[];
  config?: Record<string, unknown>;
}) => {
  const [draft, setDraft] = useState<SetupDraft>(initial);
  const pending = usePendingContextFiles();
  latest = draft;
  const onChange = ([key]: string[], value: unknown) => setDraft((prev) => ({ ...prev, [key]: value }));
  return (
    <>
      <SetupContextFiles
        draft={draft}
        onChange={onChange}
        pending={pending}
        groups={created ? made : groups}
        sessionConfig={created ? config : null}
      />
      {suggest && <SetupSuggestQuestions draft={draft} pending={pending} apiKey="test" onAdd={() => {}} />}
      <SetupContextPublisher
        draft={draft}
        onChange={onChange}
        pending={pending}
        sessionConfig={created ? config : null}
        sessionSlug="salon"
        account="0xadmin"
        groups={made}
      />
    </>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
});

// Opens a file's Visible to and presses one of its choices.
const choose = (index: number, label: string) => {
  const toggle = screen.getAllByLabelText('Visible to')[index];
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
  fireEvent.click(within(toggle.parentElement as HTMLElement).getByRole('button', { name: label }));
};
const shown = () => screen.getAllByLabelText('Visible to').map((toggle) => toggle.textContent);

describe('setup context files', () => {
  it('keeps chosen files for after Create, with privacy, and asks again for names alone', () => {
    render(<Harness initial={{ contextFiles: [{ name: 'brief.pdf' }] }} />);
    expect(screen.getByText('brief.pdf')).toBeInTheDocument();
    expect(screen.getByLabelText('Attach again')).toBeInTheDocument();
    const deck = new File(['%PDF'], 'deck.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [deck] } });
    expect(latest.contextFiles).toEqual([
      { name: 'brief.pdf', adminsOnly: false },
      { name: 'deck.pdf', adminsOnly: false },
    ]);
    expect(screen.getByText('Added to the session after Create.')).toBeInTheDocument();
    choose(1, 'Admins only');
    expect(latest.contextFiles).toEqual([
      { name: 'brief.pdf', adminsOnly: false },
      { name: 'deck.pdf', adminsOnly: true },
    ]);
    expect(screen.getByText('Files are added to the session once it is created.')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), {
      target: { files: [new File(['x'], 'clip.mp4', { type: 'video/mp4' })] },
    });
    expect(
      screen.getByText('Add a PDF, a Word or PowerPoint file, or a Markdown, plain text, CSV or JSON file.'),
    ).toBeInTheDocument();
    // A new session has cards off unless they are turned on here, so setup takes no image yet.
    expect(screen.getByTestId('ce-setup-context-cards')).not.toBeChecked();
    expect(screen.getByTestId('ce-setup-context-file-input').getAttribute('accept')).not.toMatch(/image|\.png/);
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), {
      target: { files: [new File(['png'], 'chart.png', { type: 'image/png' })] },
    });
    expect(
      screen.getByText('A session takes images only once Context cards are on in its settings.'),
    ).toBeInTheDocument();
    expect(latest.contextFiles).toEqual([
      { name: 'brief.pdf', adminsOnly: false },
      { name: 'deck.pdf', adminsOnly: true },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove brief.pdf' }));
    expect(latest.contextFiles).toEqual([{ name: 'deck.pdf', adminsOnly: true }]);
  });

  it('takes images once Context cards are turned on for the new session', () => {
    render(<Harness initial={{}} />);
    fireEvent.click(screen.getByTestId('ce-setup-context-cards'));
    expect(latest.contextCardsEnabled).toBe(true);
    expect(screen.getByTestId('ce-setup-context-file-input').getAttribute('accept')).toMatch(/image\/png/);
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), {
      target: { files: [new File(['png'], 'chart.png', { type: 'image/png' })] },
    });
    expect(latest.contextFiles).toEqual([{ name: 'chart.png', adminsOnly: false }]);
    // An image is read by the session's AI, as a PDF is.
    expect(screen.getByLabelText('Analyze with the session’s AI')).toBeChecked();
    fireEvent.click(screen.getByTestId('ce-setup-context-cards'));
    expect(latest.contextCardsEnabled).toBe(false);
    expect(screen.getByTestId('ce-setup-context-file-input').getAttribute('accept')).not.toMatch(/image/);
  });

  it('after Create, the session’s own setting decides on images, and the tick box is fixed', () => {
    const made = render(<Harness initial={{}} created config={{ slug: 'salon', contextCardsEnabled: true }} />);
    expect(screen.getByTestId('ce-setup-context-cards')).toBeChecked();
    expect(screen.getByTestId('ce-setup-context-cards')).toBeDisabled();
    expect(screen.getByTestId('ce-setup-context-file-input').getAttribute('accept')).toMatch(/image\/png/);
    made.unmount();
    // A draft ticked after a session was made without cards changes nothing: Settings does.
    render(<Harness initial={{ contextCardsEnabled: true }} created />);
    expect(screen.getByTestId('ce-setup-context-cards')).not.toBeChecked();
    expect(screen.getByTestId('ce-setup-context-cards')).toBeDisabled();
    expect(screen.getByTestId('ce-setup-context-file-input').getAttribute('accept')).not.toMatch(/image/);
  });

  it('lets someone opt back into reading links, and reads each URL only once', async () => {
    const link = { url: 'https://docs.example.test/report', label: 'Report' };
    render(<Harness initial={{ sessionContext: { links: [link, link] } }} created />);
    const toggle = await screen.findByLabelText('Read the linked pages for the AI');
    fireEvent.click(toggle);
    expect(screen.getByTestId('ce-setup-context-publish')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Read the linked pages for the AI'));
    await act(async () => fireEvent.click(screen.getByTestId('ce-setup-context-publish')));
    expect(addContextLink).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('ce-setup-context-publish')).not.toBeInTheDocument();
  });

  it('keeps a queued file for review if its audience changes during the preceding upload', async () => {
    render(<Harness initial={{}} created />);
    for (const name of ['first.txt', 'next.txt']) {
      fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), {
        target: { files: [new File(['text'], name, { type: 'text/plain' })] },
      });
    }
    fireEvent.click(screen.getByTestId('ce-setup-context-publish'));
    choose(1, 'Admins only');
    await screen.findByText('Context added to the session.');
    expect(uploadContextFile).toHaveBeenCalledTimes(1);
    expect(latest.contextFiles).toEqual([{ name: 'next.txt', adminsOnly: true }]);
    await act(async () => fireEvent.click(screen.getByTestId('ce-setup-context-publish')));
    expect(uploadContextFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ adminsOnly: true }),
      expect.anything(),
    );
  });

  it('keeps new and replacement files, without uploading a removed queued file', async () => {
    render(<Harness initial={{}} created />);
    const attach = (name: string, text: string) =>
      fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), {
        target: { files: [new File([text], name, { type: 'text/plain' })] },
      });
    attach('one.txt', 'original');
    attach('two.txt', 'removed');
    fireEvent.click(screen.getByTestId('ce-setup-context-publish'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove two.txt' }));
    attach('one.txt', 'replacement');
    attach('three.txt', 'added');
    await screen.findByText('Context added to the session.');
    expect(latest.contextFiles).toEqual([
      { name: 'one.txt', adminsOnly: false },
      { name: 'three.txt', adminsOnly: false },
    ]);
    expect(screen.queryByLabelText('Attach again')).not.toBeInTheDocument();
    expect(uploadContextFile).toHaveBeenCalledTimes(1);
    await act(async () => fireEvent.click(screen.getByTestId('ce-setup-context-publish')));
    expect(uploadContextFile).toHaveBeenCalledTimes(3);
    expect(latest.contextFiles).toEqual([]);
  });

  it('after Create, adds the files, reads the PDFs asked for and the links, once', async () => {
    const { rerender } = render(
      <Harness
        initial={{
          contextFiles: [],
          sessionContext: { links: [{ label: 'Essay', url: 'https://example.org/essay' }] },
        }}
      />,
    );
    const deck = new File(['%PDF'], 'deck.pdf', { type: 'application/pdf' });
    const notes = new File(['# Notes'], 'notes.md', { type: 'text/markdown' });
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [deck] } });
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [notes] } });
    choose(0, 'Admins only');
    rerender(<Harness initial={{}} created />);
    // A re-render keeps the same harness state, now with a created session. The tick shows once the Worker has
    // said it does not read links by itself.
    expect(await screen.findByLabelText('Read the linked pages for the AI')).toBeChecked();
    await act(async () => fireEvent.click(screen.getByTestId('ce-setup-context-publish')));
    expect(uploadContextFile).toHaveBeenCalledWith(
      { file: deck, adminsOnly: true },
      expect.objectContaining({ sessionSlug: 'salon', asAdmin: true }),
    );
    expect(uploadContextFile).toHaveBeenCalledWith({ file: notes, adminsOnly: false }, expect.anything());
    expect(readContextPdf).toHaveBeenCalledTimes(1);
    expect(readContextPdf).toHaveBeenCalledWith('id-deck.pdf', expect.anything());
    expect(addContextLink).toHaveBeenCalledWith(
      { url: 'https://example.org/essay', title: 'Essay' },
      expect.anything(),
    );
    expect(latest.contextFiles).toEqual([]);
    expect(screen.getByTestId('ce-setup-context-status')).toHaveTextContent('Context added to the session.');
    expect(screen.queryByTestId('ce-setup-context-publish')).not.toBeInTheDocument();
  });

  it.each(['openai', 'anthropic'])(
    'lets a host exclude a restricted file from %s suggestions when Everyday uses OpenRouter',
    async (provider) => {
      const ai = { models: { fast: { provider: 'openrouter' }, thinking: { provider } } };
      const { rerender } = render(<Harness initial={{ ai }} suggest />);
      const deck = new File(['%PDF'], 'deck.pdf', { type: 'application/pdf' });
      fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [deck] } });
      choose(0, 'Admins only');
      const analyze = screen.getByLabelText('Analyze with the session’s AI');
      expect(analyze).toBeChecked();
      expect(analyze).toHaveAccessibleDescription(/Suggest questions sends this file to your Thinking provider/);
      expect(screen.getByTestId('ce-setup-suggest-questions')).toHaveAccessibleDescription(/restricted context files/);
      fireEvent.click(analyze);
      expect(analyze).not.toBeChecked();
      expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();
      expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent(/To include a PDF/);
      expect(screen.queryByText(/restricted context files/)).not.toBeInTheDocument();
      fireEvent.click(analyze);
      expect(screen.getByTestId('ce-setup-suggest-questions')).toBeEnabled();
      rerender(<Harness initial={{}} created />);
      fireEvent.click(await screen.findByTestId('ce-setup-context-publish'));
      await screen.findByText('Context added to the session.');
      expect(uploadContextFile).toHaveBeenCalledTimes(1);
      expect(readContextPdf).not.toHaveBeenCalled();
    },
  );

  it('keeps the audience and analysis opt-out when Add file replaces a PDF with the same name', async () => {
    const { rerender } = render(<Harness initial={{}} suggest />);
    const input = screen.getByTestId('ce-setup-context-file-input');
    const original = new File(['%PDF'], 'deck.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [original] } });
    choose(0, 'Admins only');
    fireEvent.click(screen.getByLabelText('Analyze with the session’s AI'));

    const replacement = new File(['%PDF updated'], 'deck.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [replacement] } });
    expect(screen.getByLabelText('Analyze with the session’s AI')).not.toBeChecked();
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();
    expect(latest.contextFiles).toEqual([{ name: 'deck.pdf', adminsOnly: true }]);
    rerender(<Harness initial={{}} created />);
    fireEvent.click(await screen.findByTestId('ce-setup-context-publish'));
    await screen.findByText('Context added to the session.');
    expect(uploadContextFile).toHaveBeenCalledTimes(1);
    const [upload] = jest.mocked(uploadContextFile).mock.calls[0];
    expect(upload.file).toBe(replacement);
    expect(upload.adminsOnly).toBe(true);
    expect(readContextPdf).not.toHaveBeenCalled();
  });

  it('offers no AI reading of a PDF where both providers use OpenRouter, and asks for none', async () => {
    const ai = { models: { fast: { provider: 'openrouter' }, thinking: { provider: 'openrouter' } } };
    const { rerender } = render(<Harness initial={{ contextFiles: [], ai }} />);
    const deck = new File(['%PDF'], 'deck.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [deck] } });
    // The Worker would refuse the reading, so the tick is not offered and the file is added unread.
    expect(screen.queryByLabelText('Analyze with the session’s AI')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-setup-context-file-unread-0')).toHaveTextContent('only with OpenAI or Claude');
    rerender(<Harness initial={{}} created />);
    await act(async () => fireEvent.click(await screen.findByTestId('ce-setup-context-publish')));
    expect(uploadContextFile).toHaveBeenCalledTimes(1);
    expect(readContextPdf).not.toHaveBeenCalled();
  });

  it('leaves the links to a Worker that reads them by itself: no tick, and no second read from here', async () => {
    jest.mocked(workerReadsSessionLinks).mockResolvedValue(true);
    const initial = {
      contextFiles: [],
      sessionContext: { links: [{ label: 'Essay', url: 'https://example.org/essay' }] },
    };
    const { rerender, unmount } = render(<Harness initial={initial} />);
    const notes = new File(['# Notes'], 'notes.md', { type: 'text/markdown' });
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [notes] } });
    rerender(<Harness initial={{}} created />);
    // Until the Worker has answered, nothing is added: the links' fate is not known yet.
    expect(screen.getByTestId('ce-setup-context-publish')).toBeDisabled();
    expect(await screen.findByTestId('ce-setup-context-links-read-by-worker')).toHaveTextContent(
      'The session reads its linked pages for the AI by itself.',
    );
    expect(screen.queryByLabelText('Read the linked pages for the AI')).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByTestId('ce-setup-context-publish')));
    expect(uploadContextFile).toHaveBeenCalledTimes(1);
    expect(addContextLink).not.toHaveBeenCalled();
    unmount();

    // With only links, nothing is left to do from here, and the page says who reads them.
    render(<Harness initial={initial} created />);
    expect(await screen.findByTestId('ce-setup-context-links-read-by-worker')).toHaveTextContent(
      'The session reads its linked pages for the AI by itself.',
    );
    expect(screen.queryByTestId('ce-setup-context-publish')).not.toBeInTheDocument();
    expect(addContextLink).not.toHaveBeenCalled();
    jest.mocked(workerReadsSessionLinks).mockResolvedValue(false);
  });

  it('reads no link from here when the Worker could not be asked, and says so', async () => {
    // Not a "no": on a Worker that does read them, a second read from here could store a page twice.
    jest.mocked(workerReadsSessionLinks).mockResolvedValue(null);
    render(
      <Harness
        initial={{
          contextFiles: [],
          sessionContext: { links: [{ label: 'Essay', url: 'https://example.org/essay' }] },
        }}
        created
      />,
    );
    expect(await screen.findByTestId('ce-setup-context-links-read-by-worker')).toHaveTextContent(
      'could not be asked whether it reads its linked pages by itself',
    );
    expect(screen.queryByLabelText('Read the linked pages for the AI')).not.toBeInTheDocument();
    expect(addContextLink).not.toHaveBeenCalled();
    jest.mocked(workerReadsSessionLinks).mockResolvedValue(false);
  });

  it('locks a file to groups set up before Create, and keeps it with admins once none of them is', () => {
    const salon = { groupId: 'group-salon', label: 'Reverse Alignment Salon' };
    const hosts = { groupId: 'group-hosts', label: 'Hosts' };
    const { rerender } = render(
      <Harness initial={{ contextFiles: [{ name: 'brief.pdf' }] }} groups={[salon, hosts]} />,
    );
    const toggle = screen.getByLabelText('Visible to');
    fireEvent.click(toggle);
    const choices = within(toggle.parentElement as HTMLElement).getByRole('group');
    expect(
      within(choices)
        .getAllByRole('button')
        .map((choice) => choice.textContent),
    ).toEqual(['Everyone in the session', 'Admins only', 'Reverse Alignment Salon', 'Hosts']);
    choose(0, 'Reverse Alignment Salon');
    choose(0, 'Hosts');
    expect(latest.contextFiles).toEqual([
      { name: 'brief.pdf', adminsOnly: true, groupIds: ['group-salon', 'group-hosts'] },
    ]);
    expect(shown()).toEqual(['Reverse Alignment Salon, Hosts']);
    // A template keeps no groups, so the file it carries is for admins, not everyone.
    const exported = sessionTemplateFromDraft(latest);
    expect(exported.ok && exported.template.contextFiles).toEqual([{ name: 'brief.pdf', adminsOnly: true }]);
    rerender(<Harness initial={{}} groups={[hosts]} />);
    expect(shown()).toEqual(['Hosts']);
    rerender(<Harness initial={{}} groups={[]} />);
    expect(shown()).toEqual(['Admins only']);
  });

  it('after Create, adds each file for the groups Create made, or keeps it with admins if it made none of them', async () => {
    const salon = { groupId: 'group-salon', label: 'Reverse Alignment Salon' };
    const later = { groupId: 'group-later', label: 'Later' };
    const { rerender } = render(<Harness initial={{ contextFiles: [] }} groups={[salon, later]} />);
    const brief = new File(['# Brief'], 'brief.md', { type: 'text/markdown' });
    const plan = new File(['# Plan'], 'plan.md', { type: 'text/markdown' });
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [brief] } });
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [plan] } });
    choose(0, 'Reverse Alignment Salon');
    choose(0, 'Later');
    choose(1, 'Later');
    // Create made only the salon group, and the list shows where each file will go.
    rerender(<Harness initial={{}} created made={[salon]} />);
    expect(shown()).toEqual(['Reverse Alignment Salon', 'Admins only']);
    await act(async () => fireEvent.click(screen.getByTestId('ce-setup-context-publish')));
    expect(uploadContextFile).toHaveBeenCalledWith({ file: brief, groupIds: ['group-salon'] }, expect.anything());
    expect(uploadContextFile).toHaveBeenCalledWith({ file: plan, adminsOnly: true }, expect.anything());
  });
});
