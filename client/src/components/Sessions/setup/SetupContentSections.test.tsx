import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import {
  SetupBasicsSection,
  SetupContextSection,
  SetupParticipationSection,
  SetupQuestionsSection,
  describeContextProblem,
  linkUrlHelpWhenRead,
  sessionLinksReadChars,
} from './SetupContentSections';
import SetupAiPrompts from './SetupAiPrompts';
import { SetupReadOnly } from './SetupPrimitives';
import type { SetupDraft, SetupSectionProps } from './setupSectionTypes';
import { readContextHtmlPage } from '../../OnePageSession/SessionContextHtml';

let latest: SetupDraft = {};

// Holds the draft the way the page does: each section writes one top-level key.
const Harness = ({
  initial,
  Section,
}: {
  initial: SetupDraft;
  Section: (props: SetupSectionProps) => React.ReactElement | null;
}) => {
  const [draft, setDraft] = useState<SetupDraft>(initial);
  latest = draft;
  return (
    <Section
      draft={draft}
      onChange={([key], value) => setDraft((prev) => ({ ...JSON.parse(JSON.stringify(prev)), [key]: value }))}
      mode="create"
      open
      onToggle={() => {}}
      conflicts={[]}
    />
  );
};

const WorkerParticipation = (props: SetupSectionProps) => <SetupParticipationSection {...props} workerHosted />;
const ChainParticipation = (props: SetupSectionProps) => <SetupParticipationSection {...props} workerHosted={false} />;
// The prompts an admin writes sit together under AI.
const WorkerPrompts = (props: SetupSectionProps) => <SetupAiPrompts {...props} workerHosted />;
const ChainPrompts = (props: SetupSectionProps) => <SetupAiPrompts {...props} workerHosted={false} />;

describe('setup content sections', () => {
  it('makes it clear a new session can start empty and flags an unfinished question even when collapsed', () => {
    const Questions = (props: SetupSectionProps) => <SetupQuestionsSection {...props} open={false} />;
    render(<Harness initial={{}} Section={Questions} />);
    const summary = screen.getByTestId('ce-setup-summary-questions');
    expect(summary).toHaveTextContent(/Optional.*later/);
    const toggle = screen.getByTestId('ce-setup-question-json-toggle');
    fireEvent.click(toggle);
    fireEvent.change(screen.getByTestId('ce-setup-question-json-input'), { target: { value: '[' } });
    fireEvent.click(toggle);
    expect(summary).toHaveTextContent(/unfinished/i);
    expect(summary).not.toHaveTextContent(/Optional/i);
  });

  it('flags unfinished manual and JSON input even with the drawer closed', () => {
    const changed = jest.fn();
    const Questions = (props: SetupSectionProps) => <SetupQuestionsSection {...props} onUnaddedQuestion={changed} />;
    render(<Harness initial={{}} Section={Questions} />);
    fireEvent.click(
      within(screen.getByRole('group', { name: 'New question type' })).getByRole('button', {
        name: /Agree or disagree/,
      }),
    );
    fireEvent.change(screen.getByTestId('ce-setup-question-prompt'), { target: { value: 'Try it?' } });
    expect(changed).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByTestId('ce-setup-question-add'));
    expect(changed).toHaveBeenLastCalledWith(false);
    const toggle = screen.getByTestId('ce-setup-question-json-toggle');
    fireEvent.click(toggle);
    fireEvent.change(screen.getByTestId('ce-setup-question-json-input'), { target: { value: '[' } });
    fireEvent.click(toggle);
    expect(changed).toHaveBeenLastCalledWith(true);
    fireEvent.click(toggle);
    fireEvent.change(screen.getByTestId('ce-setup-question-json-input'), { target: { value: '' } });
    expect(changed).toHaveBeenLastCalledWith(false);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('offers JSON in the Questions header independently of More and keeps a half-written paste', () => {
    render(<Harness Section={(props) => <SetupQuestionsSection {...props} open={false} />} initial={{}} />);
    const header = screen.getByRole('heading', { name: 'Questions' }).parentElement!;
    const toggle = within(header).getByRole('button', { name: 'Add questions from JSON' });
    expect(screen.queryByRole('button', { name: 'Copy prompt' })).toBeNull();
    fireEvent.click(toggle);
    const panel = screen.getByRole('region', { name: 'Add questions from JSON' });
    expect(panel).toContainElement(screen.getByRole('button', { name: 'Copy prompt' }));
    expect(screen.getByTestId('ce-setup-more-questions')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.change(screen.getByLabelText('Question JSON'), { target: { value: '[{' } });
    fireEvent.click(toggle);
    expect(panel).not.toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByLabelText('Question JSON')).toHaveValue('[{');
  });

  it('shows a voice edit to an existing draft and stays collapsed for unrelated changes', () => {
    const view = (prompt: string, sessionName = '') => (
      <SetupQuestionsSection
        draft={{ questions: [{ prompt, type: 'freeform' }], sessionName }}
        mode="create"
        conflicts={[]}
        open
        onToggle={jest.fn()}
        onChange={jest.fn()}
      />
    );
    const { rerender } = render(view('What next?'));
    fireEvent.click(screen.getByRole('button', { name: /Suggested questions/ }));
    rerender(view('What next?', 'Park ideas'));
    expect(screen.getByTestId('ce-setup-question')).not.toBeVisible();
    rerender(view('What would improve the park?', 'Park ideas'));
    expect(screen.getByTestId('ce-setup-question')).toBeVisible();
  });

  it('appends imported questions to the ordinary editable draft and preserves earlier questions', () => {
    const first = { type: 'binary', prompt: 'Earlier question.' };
    const added = { type: 'freeform', prompt: 'Where next?' };
    render(<Harness Section={SetupQuestionsSection} initial={{ questions: [first], sessionName: 'Unchanged' }} />);
    const review = screen.getByRole('button', { name: /Suggested questions/ });
    expect(review).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(review);
    expect(screen.getByTestId('ce-setup-question')).not.toBeVisible();
    fireEvent.click(screen.getByTestId('ce-setup-question-json-toggle'));
    fireEvent.change(screen.getByLabelText('Question JSON'), { target: { value: JSON.stringify([added]) } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to draft' }));
    expect(latest).toEqual({ questions: [first, added], sessionName: 'Unchanged' });
    expect(review).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: /Suggested questions/ }).querySelectorAll('article')).toHaveLength(2);
    const imported = within(screen.getAllByTestId('ce-setup-question')[1]);
    fireEvent.click(imported.getByRole('button', { name: 'Edit suggested question' }));
    fireEvent.change(imported.getByRole('textbox', { name: 'Edit suggested question' }), {
      target: { value: 'Where should we start?' },
    });
    fireEvent.click(imported.getByRole('button', { name: 'Done editing' }));
    expect(latest.questions).toEqual([first, { ...added, prompt: 'Where should we start?' }]);
    fireEvent.click(imported.getByRole('button', { name: 'Remove question 2' }));
    expect(latest.questions).toEqual([first]);
  });

  it('shows a picture kept with the session as a picture with Remove, not as a link to edit', () => {
    const Basics = ({ draft, onChange }: SetupSectionProps) => <SetupBasicsSection draft={draft} onChange={onChange} />;
    const kept = 'data:image/webp;base64,a2VwdA==';
    render(<Harness initial={{ sessionHeader: kept }} Section={Basics} />);
    expect(screen.getByRole('img', { name: 'Logo' })).toHaveAttribute('src', kept);
    expect(screen.queryByRole('textbox', { name: 'Image' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));
    expect(latest.sessionHeader).toBe('');
    expect(screen.getByLabelText('Image')).toHaveValue('');
  });

  it('previews a logo given as an https link, and nothing for anything else', () => {
    const Basics = ({ draft, onChange }: SetupSectionProps) => <SetupBasicsSection draft={draft} onChange={onChange} />;
    render(<Harness initial={{ sessionHeader: '' }} Section={Basics} />);
    const field = screen.getByLabelText('Image');
    expect(screen.queryByTestId('ce-setup-header-image-preview')).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'http://example.org/logo.png' } });
    expect(screen.queryByTestId('ce-setup-header-image-preview')).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'https://example.org/logo.png' } });
    const preview = screen.getByTestId('ce-setup-header-image-preview');
    expect(preview).toHaveAttribute('src', 'https://example.org/logo.png');
    expect(preview).toHaveAttribute('alt', '');
    // A link that doesn't load shows no broken picture; the next link gets a fresh try.
    fireEvent.error(preview);
    expect(preview).not.toBeVisible();
    fireEvent.change(field, { target: { value: 'https://example.org/other.png' } });
    expect(screen.getByTestId('ce-setup-header-image-preview')).toBeVisible();
  });

  it('shows the actual question template around one editable field without including session content', () => {
    render(<Harness Section={WorkerPrompts} initial={{ sessionInfo: 'Private working notes' }} />);
    const toggle = screen.getByRole('button', { name: 'Preview Question-generation prompt' });
    const input = screen.getByLabelText('Question-generation prompt');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const before = screen.getByText(/Write survey questions for a group discussion/);
    const after = screen.getByText(/rules on privacy and grounding/);
    expect(before).toHaveTextContent('Session instructions:');
    expect(before.compareDocumentPosition(input)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(input.compareDocumentPosition(after)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after).toHaveTextContent('Return one JSON object');
    expect(after).not.toHaveTextContent('Private working notes');
    const custom = 'Focus on paths, <trees> & $&.';
    fireEvent.change(input, { target: { value: custom } });
    expect(latest.questionsGenPrompt).toBe(custom);
    fireEvent.click(toggle);
    expect(before).not.toBeInTheDocument();
    expect(input).toHaveValue(custom);
    expect(input).toBeInTheDocument();
  });

  it('keeps inactive preview buttons out of the read-only About section', () => {
    render(
      <SetupReadOnly.Provider value>
        <Harness Section={WorkerPrompts} initial={{ questionsGenPrompt: 'Ask about access.' }} />
      </SetupReadOnly.Provider>,
    );
    expect(screen.getByLabelText('Question-generation prompt')).toHaveValue('Ask about access.');
    expect(screen.queryByRole('button', { name: /^Preview / })).toBeNull();
  });

  it('shows the interviewer’s rules and the separate public note for participating agents', () => {
    render(<Harness Section={WorkerPrompts} initial={{}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview Interview steering prompt' }));
    const input = screen.getByLabelText('Interview steering prompt');
    expect(screen.getByText(/Ask one short question at a time/).compareDocumentPosition(input)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(input.compareDocumentPosition(screen.getByText(/Ask this opening question immediately/))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preview Instructions for AI agents' }));
    expect(screen.getByRole('link', { name: 'agent guide' })).toHaveAttribute('href', '/agent-guide.md');
    expect(latest).toEqual({});
  });

  it('keeps spaces and newlines while typing interview instructions in the preview', () => {
    render(<Harness Section={WorkerPrompts} initial={{}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview Interview steering prompt' }));
    const input = screen.getByLabelText<HTMLTextAreaElement>('Interview steering prompt');
    const guidance = 'Ask why.\nThen wait.';
    for (const letter of guidance) fireEvent.change(input, { target: { value: input.value + letter } });
    expect(input).toHaveValue(guidance);
    expect(latest.interviewMode).toMatchObject({ steeringPrompt: guidance });
  });

  it('takes instructions for AI agents on Worker-hosted sessions, saying they add to the site’s guide and are public', () => {
    const { unmount } = render(<Harness Section={WorkerPrompts} initial={{ interviewModeEnabled: false }} />);
    const field = screen.getByLabelText('Instructions for AI agents');
    expect(field).toHaveAttribute('maxlength', '8000');
    expect(field).toHaveAccessibleDescription(
      /add to the site’s guide for agents.*Anyone can read them without signing in/,
    );
    expect(screen.getByRole('button', { name: 'About Instructions for AI agents' })).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '# Taking part\n\nJoin the Reviewers group.' } });
    expect(latest.agentInstructions).toBe('# Taking part\n\nJoin the Reviewers group.');
    unmount();

    const { unmount: unmount2 } = render(
      <Harness Section={ChainPrompts} initial={{ interviewModeEnabled: false, agentInstructions: 'x' }} />,
    );
    expect(screen.queryByLabelText('Instructions for AI agents')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Instructions file')).not.toBeInTheDocument();
    unmount2();

    // Participation no longer repeats them, nor the steering prompt.
    render(<Harness Section={WorkerParticipation} initial={{ agentInstructions: 'x' }} />);
    expect(screen.queryByLabelText('Instructions for AI agents')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Interview steering prompt')).not.toBeInTheDocument();
  });

  it('offers AI draft text for admins only on a Session Worker that keeps it, naming why not', () => {
    const label = 'Keep AI draft text for admins';
    const { unmount } = render(<Harness Section={WorkerParticipation} initial={{ interviewModeEnabled: true }} />);
    expect(screen.getByLabelText(label)).toBeEnabled();
    expect(screen.queryByText(/^Needs a /)).not.toBeInTheDocument();
    unmount();
    const OlderWorker = (props: SetupSectionProps) => (
      <SetupParticipationSection {...props} workerHosted draftTextSupported={false} />
    );
    const older = render(<Harness Section={OlderWorker} initial={{ interviewModeEnabled: true }} />);
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.getByText('Needs a newer Session Worker (0.9.6 or later).')).toBeInTheDocument();
    older.unmount();
    render(<Harness Section={ChainParticipation} initial={{ interviewModeEnabled: true }} />);
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.getByText('Needs a session hosted on a Session Worker.')).toBeInTheDocument();
  });

  it('offers Manual input on /new only where the Worker takes it, off until ticked, and never twice in Settings', () => {
    const Takes = (props: SetupSectionProps) => (
      <SetupParticipationSection {...props} workerHosted manualInputSupported />
    );
    const { unmount } = render(<Harness Section={Takes} initial={{ interviewModeEnabled: false }} />);
    const box = screen.getByLabelText('Manual input');
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(
      'Admins can import answers from a post using a separate command-line tool. Each answer links to its source.',
    );
    expect(latest).not.toHaveProperty('manualInputEnabled');
    fireEvent.click(box);
    expect(latest.manualInputEnabled).toBe(true);
    unmount();

    // A Worker that doesn't take it: not offered. A box ticked earlier still shows, so it can be unticked.
    const older = render(<Harness Section={WorkerParticipation} initial={{ interviewModeEnabled: false }} />);
    expect(screen.queryByLabelText('Manual input')).not.toBeInTheDocument();
    older.unmount();
    const ticked = render(
      <Harness Section={WorkerParticipation} initial={{ interviewModeEnabled: false, manualInputEnabled: true }} />,
    );
    fireEvent.click(screen.getByLabelText('Manual input'));
    expect(latest.manualInputEnabled).toBe(false);
    expect(screen.queryByLabelText('Manual input')).not.toBeInTheDocument();
    ticked.unmount();

    // An on-chain session has no Session Worker setting to turn on.
    const OnChain = (props: SetupSectionProps) => (
      <SetupParticipationSection {...props} workerHosted={false} manualInputSupported />
    );
    const chain = render(<Harness Section={OnChain} initial={{ interviewModeEnabled: false }} />);
    expect(screen.queryByLabelText('Manual input')).not.toBeInTheDocument();
    chain.unmount();

    // Settings shows this section too, and has its own switch under AI agents.
    const InSettings = (props: SetupSectionProps) => (
      <SetupParticipationSection {...props} mode="edit" workerHosted manualInputSupported />
    );
    render(<Harness Section={InSettings} initial={{ interviewModeEnabled: false, manualInputEnabled: true }} />);
    expect(screen.queryByLabelText('Manual input')).not.toBeInTheDocument();
  });

  it('loads instructions for AI agents from a .md or .txt file into the box, up to 8,000 characters', async () => {
    render(<Harness Section={WorkerPrompts} initial={{ interviewModeEnabled: false, agentInstructions: 'Earlier' }} />);
    const file = screen.getByLabelText('Instructions file');
    const choose = (contents: string, name: string, type: string) =>
      fireEvent.change(file, { target: { files: [new File([contents], name, { type })] } });
    expect(file).toHaveAttribute('accept', '.md,.txt,text/markdown,text/plain');
    expect(file).toHaveAccessibleDescription(
      'A .md or .txt file of up to 8,000 characters. Its text replaces the instructions above, where you can edit it.',
    );

    choose('# Taking part\n\nJoin the Reviewers group.', 'agents.md', 'text/markdown');
    await waitFor(() =>
      expect(screen.getByLabelText('Instructions for AI agents')).toHaveValue(
        '# Taking part\n\nJoin the Reviewers group.',
      ),
    );
    choose('Focus on the budget questions.', 'agents.txt', 'text/plain');
    await waitFor(() => expect(latest.agentInstructions).toBe('Focus on the budget questions.'));

    choose('x'.repeat(8001), 'long.md', 'text/markdown');
    expect(await screen.findByRole('alert')).toHaveTextContent('The file is longer than 8,000 characters.');
    expect(latest.agentInstructions).toBe('Focus on the budget questions.');

    // 8,001 characters as saved, and 8,000 once its CRLF is one line break, as in the box.
    choose(`${'x'.repeat(3999)}\r\n${'x'.repeat(4000)}`, 'windows.txt', 'text/plain');
    await waitFor(() => expect(latest.agentInstructions).toBe(`${'x'.repeat(3999)}\n${'x'.repeat(4000)}`));
  });

  it.each([
    ['in another encoding', [0x63, 0x61, 0x66, 0xe9]],
    ['binary', [0x50, 0x4b, 0x00, 0x03]],
  ])('refuses an instructions file %s and keeps the box as it was', async (_label, bytes) => {
    render(<Harness Section={WorkerPrompts} initial={{ interviewModeEnabled: false, agentInstructions: 'Earlier' }} />);
    fireEvent.change(screen.getByLabelText('Instructions file'), {
      target: { files: [new File([new Uint8Array(bytes)], 'agents.txt', { type: 'text/plain' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('This file isn’t plain text saved as UTF-8.');
    expect(latest.agentInstructions).toBe('Earlier');
  });

  it('refuses an oversized or unreadable instructions file, and clears the picker after each try', async () => {
    const reads = jest.spyOn(FileReader.prototype, 'readAsText');
    render(<Harness Section={WorkerPrompts} initial={{ interviewModeEnabled: false, agentInstructions: 'Earlier' }} />);
    const picker = screen.getByLabelText('Instructions file');
    // A cleared picker fires again when the same file is chosen.
    const clears = jest.fn();
    Object.defineProperty(picker, 'value', { configurable: true, get: () => '', set: clears });
    const choose = (file: File) => fireEvent.change(picker, { target: { files: [file] } });

    // No character takes more than 4 bytes, so a larger file is refused unread.
    choose(new File(['x'.repeat(32001)], 'huge.md', { type: 'text/markdown' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file is longer than 8,000 characters.');
    expect(reads).not.toHaveBeenCalled();
    await waitFor(() => expect(clears).toHaveBeenCalledWith(''));

    reads.mockImplementationOnce(function (this: FileReader) {
      this.onerror?.call(this, new ProgressEvent('error') as ProgressEvent<FileReader>);
    });
    choose(new File(['Join the Reviewers group.'], 'agents.md', { type: 'text/markdown' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('This file couldn’t be read.'));
    await waitFor(() => expect(clears).toHaveBeenCalledTimes(2));
    expect(latest.agentInstructions).toBe('Earlier');
  });

  const SettingsContext = (props: SetupSectionProps) => <SetupContextSection {...props} mode="edit" />;

  it('edits the context title, paragraphs and https links in Settings, and asks for files again', () => {
    render(<Harness Section={SettingsContext} initial={{ contextFiles: [{ name: 'brief.pdf' }] }} />);
    expect(screen.getByTestId('ce-setup-summary-context')).toHaveTextContent('No context yet');
    expect(screen.getByTestId('ce-setup-context-files')).toHaveTextContent(
      'Attach these files again after setup: brief.pdf.',
    );

    // The title is offered only once there is an entry for it to name.
    expect(screen.queryByTestId('ce-setup-context-add-title')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-setup-context-add-paragraph'));
    fireEvent.change(screen.getByLabelText('Text 1'), { target: { value: 'Parks need shade.' } });
    const addTitle = screen.getByTestId('ce-setup-context-add-title');
    expect(addTitle).toHaveAccessibleDescription(
      'Names the context for screen readers, and the session’s AI reads it. It isn’t shown as a heading on the session page.',
    );
    fireEvent.click(addTitle);
    expect(screen.getByLabelText('Title')).toHaveFocus();
    expect(screen.queryByTestId('ce-setup-context-add-title')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Background' } });
    fireEvent.click(screen.getByTestId('ce-setup-context-add-link'));
    fireEvent.change(screen.getByLabelText('Link label'), { target: { value: 'Plan' } });
    fireEvent.change(screen.getByLabelText('URL 1'), { target: { value: 'http://parks.example' } });
    expect(screen.getByText('Use an https:// link.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('URL 1'), { target: { value: 'https://parks.example' } });
    expect(screen.queryByText('Use an https:// link.')).not.toBeInTheDocument();
    expect(latest.sessionContext).toEqual({
      title: 'Background',
      paragraphs: ['Parks need shade.'],
      links: [{ label: 'Plan', url: 'https://parks.example' }],
    });
    expect(screen.getByTestId('ce-setup-summary-context')).toHaveTextContent('Background: 1 paragraph, 1 link');

    expect(screen.getAllByTestId('ce-setup-context-entry')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Remove text 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove link 1' }));
    expect(latest.sessionContext).toEqual({ title: 'Background', paragraphs: [], links: [] });
  });

  const uploadHtml = (body: string, name = 'atlas.html') =>
    fireEvent.change(screen.getByTestId('ce-setup-context-html-file'), {
      target: { files: [new File([body], name, { type: 'text/html' })] },
    });

  it('says a link’s page is read by itself only where the session’s Worker does that', () => {
    const initial = { sessionContext: { links: [{ label: 'Plan', url: 'https://parks.example' }] } };
    const describedBy = () =>
      document.getElementById(screen.getByLabelText('URL 1').getAttribute('aria-describedby') || '')?.textContent;
    // An older Worker, or a session not created yet: the page is read only if someone chooses that.
    const { unmount } = render(<Harness Section={SetupContextSection} initial={initial} />);
    expect(describedBy()).toContain('Its page is read for the AI only if you choose that after Create.');
    unmount();
    const Reading = (props: SetupSectionProps) => <SetupContextSection {...props} linksReadChars={60000} />;
    render(<Harness Section={Reading} initial={initial} />);
    expect(describedBy()).toBe(linkUrlHelpWhenRead(60000));
    expect(describedBy()).toContain('After you save, the session reads the page for its AI by itself');
    expect(describedBy()).toContain('keeping up to its first 60,000 characters');
    expect(describedBy()).not.toContain('only if you choose');
    expect(describedBy()).not.toContain('unless');
    // Where the page cannot see the session's admin-only setting, it does not promise.
    expect(linkUrlHelpWhenRead(100000, false)).toContain('by itself, unless its link reading is turned off, keeping');
  });

  it('on /new, where the session does not exist yet, says the page is read either way after Create', () => {
    const initial = { sessionContext: { links: [{ label: 'Plan', url: 'https://parks.example' }] } };
    const OnNew = (props: SetupSectionProps) => <SetupContextSection {...props} fileInputId="ce-files" />;
    render(<Harness Section={OnNew} initial={initial} />);
    const help = document.getElementById(screen.getByLabelText('URL 1').getAttribute('aria-describedby') || '');
    expect(help?.textContent).toContain(
      'by the session itself where it does that, and otherwise if you choose it there',
    );
  });

  it('reads how much of a page is kept from the session’s settings, and nothing where reading is off', () => {
    expect(sessionLinksReadChars({})).toBe(100000);
    expect(sessionLinksReadChars(null)).toBe(100000);
    expect(sessionLinksReadChars({ sessionLinkReading: { pageChars: 40000 } })).toBe(40000);
    expect(sessionLinksReadChars({ sessionLinkReading: { pageChars: 900000 } })).toBe(100000);
    // Outside what the Worker accepts, it uses its default, so the help does too.
    expect(sessionLinksReadChars({ sessionLinkReading: { pageChars: 500 } })).toBe(100000);
    expect(sessionLinksReadChars({ sessionLinkReading: { pageChars: 40000.5 } })).toBe(100000);
    expect(sessionLinksReadChars({ sessionLinkReading: { pageChars: 'many' } })).toBe(100000);
    expect(sessionLinksReadChars({ sessionLinkReading: { on: false } })).toBe(0);
    expect(sessionLinksReadChars({ sessionLinkReading: { links: 0 } })).toBe(0);
  });

  it('takes an HTML file instead of text, cleaned, with a preview that says what was removed', async () => {
    render(<Harness Section={SetupContextSection} initial={{}} />);
    fireEvent.click(screen.getByTestId('ce-setup-context-add-html'));
    expect(screen.getByTestId('ce-setup-context-add-html')).toBeDisabled();
    expect(screen.queryByTestId('ce-setup-context-add-title')).not.toBeInTheDocument();

    uploadHtml('<h2>Atlas</h2><script>steal()</script><p style="color:red">Who decides?</p>');
    expect(await screen.findByTestId('ce-setup-context-html-removed')).toHaveTextContent(
      'Removed from the file: <script>.',
    );
    expect(latest.sessionContext).toEqual({
      title: '',
      paragraphs: [],
      links: [],
      html: '<h2>Atlas</h2><p style="color:red">Who decides?</p>',
    });
    // The preview renders once its sanitizer has loaded.
    await waitFor(() =>
      expect(readContextHtmlPage(screen.getByTestId('ce-setup-context-html-shown'))?.textContent).toContain(
        'Who decides?',
      ),
    );
    const shown = readContextHtmlPage(screen.getByTestId('ce-setup-context-html-shown'));
    expect(shown?.querySelector('script')).toBeNull();
    expect(screen.getByTestId('ce-setup-summary-context')).toHaveTextContent('HTML file');

    uploadHtml('<p>Clean</p>');
    await waitFor(() =>
      expect(screen.getByTestId('ce-setup-context-html-removed')).toHaveTextContent(
        'Nothing was removed from the file.',
      ),
    );
    fireEvent.click(screen.getByTestId('ce-setup-context-html-remove'));
    expect(latest.sessionContext).toEqual({ title: '', paragraphs: [], links: [] });
  });

  it('refuses a file with nothing to show, or over 1 MB, and keeps the page it had', async () => {
    render(
      <Harness
        Section={SetupContextSection}
        initial={{ sessionContext: { title: '', paragraphs: [], links: [], html: '<p>Kept</p>' } }}
      />,
    );
    uploadHtml('<script>only()</script>');
    expect(await screen.findByTestId('ce-setup-context-html-error')).toHaveTextContent(
      'Nothing in this file can be shown.',
    );
    uploadHtml('x'.repeat(1024 * 1024 + 1));
    await waitFor(() =>
      expect(screen.getByTestId('ce-setup-context-html-error')).toHaveTextContent('The file is larger than 1 MB.'),
    );
    expect(latest.sessionContext).toEqual({ title: '', paragraphs: [], links: [], html: '<p>Kept</p>' });
  });

  it('asks before Add HTML discards the text, or Add text or Add URL the HTML', () => {
    const confirm = jest.spyOn(window, 'confirm');
    try {
      render(
        <Harness
          Section={SetupContextSection}
          initial={{ sessionContext: { title: 'Notes', paragraphs: ['Typed'], links: [] } }}
        />,
      );
      const addHtml = screen.getByTestId('ce-setup-context-add-html');
      confirm.mockReturnValueOnce(false);
      fireEvent.click(addHtml);
      expect(addHtml).toBeEnabled();
      expect(screen.queryByTestId('ce-setup-context-html-file')).not.toBeInTheDocument();
      expect(latest.sessionContext).toEqual({ title: 'Notes', paragraphs: ['Typed'], links: [] });

      confirm.mockReturnValueOnce(true);
      fireEvent.click(addHtml);
      expect(addHtml).toBeDisabled();
      expect(screen.getByTestId('ce-setup-context-html-file')).toBeInTheDocument();
      expect(latest.sessionContext).toEqual({ title: 'Notes', paragraphs: [], links: [] });
      expect(confirm).toHaveBeenCalledTimes(2);

      // An HTML form with no file yet holds nothing, so going back asks nothing.
      fireEvent.click(screen.getByTestId('ce-setup-context-add-link'));
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(latest.sessionContext).toEqual({ title: 'Notes', paragraphs: [], links: [{ label: '', url: '' }] });
    } finally {
      confirm.mockRestore();
    }
  });

  it('keeps the imported title without showing a title field on /new when replacing stored HTML with text', () => {
    const confirm = jest.spyOn(window, 'confirm');
    try {
      render(
        <Harness
          Section={SetupContextSection}
          initial={{ sessionContext: { title: 'Atlas', paragraphs: [], links: [], html: '<p>Page</p>' } }}
        />,
      );
      expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
      expect(screen.getByTestId('ce-setup-context-add-html')).toBeDisabled();
      expect(screen.getByTestId('ce-setup-context-html-file')).toBeInTheDocument();
      confirm.mockReturnValueOnce(false);
      fireEvent.click(screen.getByTestId('ce-setup-context-add-paragraph'));
      expect(latest.sessionContext).toEqual({ title: 'Atlas', paragraphs: [], links: [], html: '<p>Page</p>' });
      confirm.mockReturnValueOnce(true);
      fireEvent.click(screen.getByTestId('ce-setup-context-add-paragraph'));
      expect(latest.sessionContext).toEqual({ title: 'Atlas', paragraphs: [''], links: [] });
      expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Text 1')).toBeInTheDocument();
      expect(screen.getByTestId('ce-setup-context-add-html')).toBeEnabled();
    } finally {
      confirm.mockRestore();
    }
  });

  it('shows the add row while the section is closed on /new, without offering a title after adding text', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <SetupContextSection
        draft={{}}
        onChange={onChange}
        mode="create"
        open={false}
        onToggle={() => {}}
        conflicts={[]}
      />,
    );
    const row = screen.getByRole('group', { name: 'Add to the context' });
    expect(
      within(row)
        .getAllByRole('button')
        .map((button) => button.textContent?.trim() || button.getAttribute('aria-label')),
    ).toEqual(['Add text', 'Add URL', 'Add HTML', 'About adding to the context']);
    // Nothing is left behind More on /new without files, so it has no More.
    expect(screen.queryByTestId('ce-setup-more-context')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-setup-context-format')).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Add text' }));
    expect(onChange).toHaveBeenCalledWith(['sessionContext'], { title: '', paragraphs: [''], links: [] });
    rerender(
      <SetupContextSection
        draft={{ sessionContext: { paragraphs: ['Parks'] } }}
        onChange={onChange}
        mode="create"
        open={false}
        onToggle={() => {}}
        conflicts={[]}
      />,
    );
    expect(screen.queryByTestId('ce-setup-context-add-title')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
  });

  it('keeps a stored title’s field, and its focus, while the title is cleared to retype', () => {
    render(
      <Harness Section={SettingsContext} initial={{ sessionContext: { title: 'Plan', paragraphs: ['Parks'] } }} />,
    );
    const title = screen.getByTestId('ce-setup-context-title');
    title.focus();
    fireEvent.change(title, { target: { value: '' } });
    expect(screen.getByTestId('ce-setup-context-title')).toBe(title);
    expect(title).toHaveFocus();
    fireEvent.change(title, { target: { value: 'Plans' } });
    expect(latest.sessionContext).toMatchObject({ title: 'Plans' });
  });

  it('opens the file picker from Add file, and offers it only where files are taken', () => {
    const picker = jest.fn();
    const WithFiles = (props: SetupSectionProps) => (
      <SetupContextSection
        {...props}
        fileInputId="ce-test-context-file"
        sources={<input id="ce-test-context-file" type="file" onClick={picker} />}
      />
    );
    const { unmount } = render(<Harness Section={WithFiles} initial={{}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add file' }));
    expect(picker).toHaveBeenCalledTimes(1);
    unmount();
    render(<Harness Section={SetupContextSection} initial={{}} />);
    expect(screen.queryByRole('button', { name: 'Add file' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add text' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add URL' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add HTML' })).toBeInTheDocument();
  });

  it('keeps the edit page files under More, under their own heading, with the add row above them', () => {
    const OnSettings = (props: SetupSectionProps) => <SetupContextSection {...props} sources={<p>Live files</p>} />;
    render(<Harness Section={OnSettings} initial={{ sessionContext: { title: 'Plan', html: '<p>Plan</p>' } }} />);
    expect(screen.getByRole('heading', { name: 'Files and links for the AI' })).toBeInTheDocument();
    expect(screen.getByTestId('ce-setup-more-context')).toBeInTheDocument();
    const row = screen.getByRole('group', { name: 'Add to the context' });
    expect(within(row).queryByRole('button', { name: 'Add file' })).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Add HTML' })).toBeDisabled();
  });

  it('can remove an invalid restored title without losing context on /new', () => {
    render(
      <Harness
        Section={SetupContextSection}
        initial={{ sessionContext: { title: 'x'.repeat(81), paragraphs: ['Notes'], links: [] } }}
      />,
    );
    const problem = screen.getByTestId('ce-setup-context-problems');
    fireEvent.click(within(problem).getByRole('button', { name: 'Remove' }));
    expect(describeContextProblem(latest)).toBe('');
    expect(screen.getByLabelText('Text 1')).toHaveValue('Notes');
    expect(screen.queryByLabelText('Title')).toBeNull();
  });

  it('names what set-config would refuse and stops adding past the limits', () => {
    const paragraphs = Array.from({ length: 6 }, (_, index) => `Paragraph ${index}`);
    render(
      <Harness
        Section={SettingsContext}
        initial={{ sessionContext: { title: 'x'.repeat(81), paragraphs, links: [] } }}
      />,
    );
    expect(screen.getByTestId('ce-setup-context-problems')).toHaveTextContent(
      'The context title is longer than 80 characters.',
    );
    expect(screen.getByTestId('ce-setup-context-add-paragraph')).toBeDisabled();
    expect(screen.getByLabelText('Text 1')).toHaveAttribute('maxLength', '2000');
    expect(describeContextProblem(latest)).toBe('The context title is longer than 80 characters.');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Background' } });
    expect(screen.queryByTestId('ce-setup-context-problems')).not.toBeInTheDocument();
    expect(describeContextProblem(latest)).toBe('');
    expect(describeContextProblem({ sessionContext: { links: [{ label: 'Plan', url: 'http://plan.example' }] } })).toBe(
      'Link 1 must be an https:// link.',
    );
  });

  it('shows just the endpoint values when a template omits the rating labels', () => {
    render(
      <Harness
        Section={SetupQuestionsSection}
        initial={{ questions: [{ prompt: 'How safe?', type: 'rating', scale: { min: 1, max: 5 } }] }}
      />,
    );
    const preview = within(screen.getByRole('group', { name: 'Answer preview' }));
    expect(preview.getByText('1')).toBeInTheDocument();
    expect(preview.getByText('5')).toBeInTheDocument();
  });

  it('keeps a single choice, a credit budget and the remaining preview when removing a draft in edit mode', () => {
    render(
      <Harness
        Section={SetupQuestionsSection}
        initial={{
          questions: [
            { prompt: 'Where first?', type: 'multichoice', options: ['North', 'South'], singleSelect: true },
            { prompt: 'Allocate support', type: 'quadratic', options: ['Parks', 'Paths'], voiceCredits: 9 },
          ],
        }}
      />,
    );
    const first = within(screen.getAllByTestId('ce-setup-question')[0]);
    expect(first.getByRole('group', { name: 'Pick one' })).toBeInTheDocument();
    expect(first.getByRole('checkbox', { name: 'North' })).toBeDisabled();
    fireEvent.click(first.getByRole('button', { name: 'Edit suggested question' }));
    fireEvent.click(first.getByRole('button', { name: 'Remove question 1' }));
    expect(screen.getByRole('heading', { name: 'Allocate support' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('9 credits left');
  });

  it('keeps the focused editor through cloned draft updates, voice edits and a sibling removal', () => {
    const first = { prompt: 'First?', type: 'freeform' };
    const active = { prompt: 'Typed so far', type: 'freeform' };
    const view = (sessionName: string, questions: (typeof first)[]) => (
      <SetupQuestionsSection
        draft={{ sessionName, questions: questions.map((question) => ({ ...question })) }}
        mode="create"
        conflicts={[]}
        open
        onToggle={jest.fn()}
        onChange={jest.fn()}
      />
    );
    const { rerender } = render(view('', [first, active]));
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit suggested question' })[1]);
    const input = screen.getByRole('textbox', { name: 'Edit suggested question' });
    for (const questions of [[first, active], [{ ...first, prompt: 'A voice change' }, active], [active]]) {
      rerender(view('Library', questions));
      expect(input).toHaveFocus();
      expect(input).toHaveValue('Typed so far');
    }
    rerender(view('Library', [{ ...active, prompt: 'Updated by voice' }]));
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Updated by voice');
  });

  it('keeps a second identical editor after a clone and removal of the first unedited copy', () => {
    const copy = { prompt: 'Same question?', type: 'freeform' };
    const Sections = (props: SetupSectionProps) => (
      <>
        <SetupBasicsSection {...props} />
        <SetupQuestionsSection {...props} />
      </>
    );
    render(<Harness Section={Sections} initial={{ questions: [copy, { ...copy }] }} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit suggested question' })[1]);
    const input = screen.getByRole('textbox', { name: 'Edit suggested question' });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Library' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove question 1' }));
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'New question?' } });
    expect(latest.questions).toEqual([{ ...copy, prompt: 'New question?' }]);
  });

  it.each([0, 1])('keeps editor %i when a voice change removes the other identical cloned question', (index) => {
    const view = (count: number) => (
      <SetupQuestionsSection
        draft={{ questions: Array.from({ length: count }, () => ({ prompt: 'Same question?', type: 'freeform' })) }}
        mode="create"
        conflicts={[]}
        open
        onToggle={jest.fn()}
        onChange={jest.fn()}
      />
    );
    const { rerender } = render(view(2));
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit suggested question' })[index]);
    const input = screen.getByRole('textbox', { name: 'Edit suggested question' });
    rerender(view(2));
    expect(input).toHaveFocus();
    rerender(view(1));
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Same question?');
  });

  it('does not move an explicitly removed editor to the identical sibling kept by voice', () => {
    const first = { prompt: 'Same question?', type: 'freeform' };
    const second = { ...first };
    const props = { mode: 'create' as const, conflicts: [], open: true, onToggle: jest.fn(), onChange: jest.fn() };
    const { rerender } = render(<SetupQuestionsSection {...props} draft={{ questions: [first, second] }} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit suggested question' })[0]);
    expect(screen.getByRole('textbox', { name: 'Edit suggested question' })).toHaveFocus();
    rerender(<SetupQuestionsSection {...props} draft={{ questions: [second] }} />);
    expect(screen.queryByRole('textbox', { name: 'Edit suggested question' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Same question?' })).toBeVisible();
  });

  it('rejects a duplicate Add, preserves the typed text, and flags duplicate edits until corrected', () => {
    const first = { type: 'binary', prompt: 'Open late.' };
    render(<Harness Section={SetupQuestionsSection} initial={{ questions: [first] }} />);
    const types = screen.getByRole('group', { name: 'New question type' });
    fireEvent.click(within(types).getByRole('button', { name: /Agree or disagree/ }));
    const prompt = screen.getByTestId('ce-setup-question-prompt');
    const add = screen.getByTestId('ce-setup-question-add');
    fireEvent.change(prompt, { target: { value: ' OPEN LATE. ' } });
    fireEvent.click(add);
    expect(latest.questions).toEqual([first]);
    expect(prompt).toHaveValue(' OPEN LATE. ');
    expect(screen.getByRole('alert')).toHaveTextContent('Questions 1 and 2 have the same ID.');
    fireEvent.change(prompt, { target: { value: 'Other.' } });
    fireEvent.click(add);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit suggested question' })[1]);
    const input = screen.getByRole('textbox', { name: 'Edit suggested question' });
    fireEvent.change(input, { target: { value: 'Open late.' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Questions 1 and 2 have the same ID.');
    fireEvent.change(input, { target: { value: 'Open late. Why?' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(latest.questions).toEqual([first, { type: 'binary', prompt: 'Open late. Why?', tags: [] }]);
  });

  it('keeps the same options editor when a different draft is removed', () => {
    const prompt = { prompt: 'Where first?', type: 'multichoice', options: ['North', 'South'] };
    render(<Harness Section={SetupQuestionsSection} initial={{ questions: [prompt, { ...prompt }] }} />);
    const second = within(screen.getAllByTestId('ce-setup-question')[1]);
    fireEvent.click(second.getByRole('button', { name: 'Edit suggested question' }));
    const options = second.getByLabelText('Question 2 options, one per line');
    fireEvent.change(options, { target: { value: 'North\nEast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove question 1' }));
    expect(screen.getByLabelText('Question 1 options, one per line')).toBe(options);
    expect(options).toHaveValue('North\nEast');
  });

  it('adds, edits and removes questions, asking choice questions for two options', () => {
    const scale = { min: 1, max: 5, minLabel: 'Low', maxLabel: 'High' };
    render(
      <Harness
        Section={SetupQuestionsSection}
        initial={{ questions: [{ prompt: 'How safe?', type: 'rating', scale }] }}
      />,
    );
    const preview = within(screen.getByRole('group', { name: 'Answer preview' }));
    expect(preview.getByText('1 Low')).toBeInTheDocument();
    expect(preview.getByText('5 High')).toBeInTheDocument();
    expect(screen.getByRole('slider')).toHaveAttribute('max', '5');
    // No type is chosen at first, so the new question's fields wait for one.
    const types = screen.getByRole('group', { name: 'New question type' });
    within(types)
      .getAllByRole('button')
      .forEach((tile) => expect(tile).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.queryByTestId('ce-setup-question-prompt')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-setup-question-add')).not.toBeInTheDocument();

    fireEvent.click(within(types).getByRole('button', { name: /Agree or disagree/ }));
    const add = screen.getByTestId('ce-setup-question-add');
    expect(add).toBeDisabled();
    expect(screen.queryByLabelText('Options, one per line')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('ce-setup-question-prompt'), { target: { value: ' Parks need shade. ' } });
    fireEvent.click(add);
    expect(latest.questions).toEqual([
      { prompt: 'How safe?', type: 'rating', scale },
      { prompt: 'Parks need shade.', type: 'binary', tags: [] },
    ]);
    expect(screen.getByTestId('ce-setup-summary-questions')).toHaveTextContent('2 questions');

    expect(within(types).getByRole('button', { name: /Agree or disagree/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(types).getByRole('button', { name: /Multiple choice/ }));
    expect(within(types).getByRole('button', { name: /Multiple choice/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByTestId('ce-setup-question-prompt'), { target: { value: 'Which park?' } });
    const options = screen.getByLabelText('Options, one per line');
    fireEvent.change(options, { target: { value: 'North' } });
    expect(add).toBeDisabled();
    fireEvent.change(options, { target: { value: 'North\n\n South ' } });
    fireEvent.click(add);
    expect((latest.questions as unknown[])[2]).toEqual({
      prompt: 'Which park?',
      type: 'multichoice',
      tags: [],
      options: ['North', 'South'],
    });

    const rows = screen.getAllByTestId('ce-setup-question');
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Edit suggested question' }));
    fireEvent.change(within(rows[1]).getByRole('textbox', { name: 'Edit suggested question' }), {
      target: { value: 'Parks need more shade.' },
    });
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Done editing' }));
    expect(within(rows[1]).getByRole('heading')).toHaveTextContent('Parks need more shade.');
    fireEvent.click(within(rows[2]).getByRole('button', { name: 'Edit suggested question' }));
    const choices = within(rows[2]).getByLabelText('Question 3 options, one per line');
    fireEvent.change(choices, { target: { value: 'North\nEast \n' } });
    fireEvent.blur(choices);
    fireEvent.click(screen.getByRole('button', { name: 'Remove question 1' }));
    expect(latest.questions).toEqual([
      { prompt: 'Parks need more shade.', type: 'binary', tags: [] },
      { prompt: 'Which park?', type: 'multichoice', tags: [], options: ['North', 'East'] },
    ]);
  });
});
