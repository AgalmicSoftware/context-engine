import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import ContextSourcesPanel, { describeContextSource } from './ContextSourcesPanel';
import { AGENT_MARK_LABEL } from '../../Shared/AgentMark';
import {
  addContextLink,
  readContextPdf,
  removeContextSource,
  uploadContextFile,
  workerSupportsContextSources,
  type ContextSource,
} from '../../../utilities/docLibrary/contextSources';
import type { SessionContextSourcesState } from '../../../utilities/docLibrary/useSessionContextSources';
import { getWorkerSessionToken } from '../../../utilities/worker/workerAuth.js';

let mockGroups: Array<{ groupId: string; label: string }> = [];
jest.mock('../../../utilities/docLibrary/useContextGroups', () => ({ useContextGroups: () => mockGroups }));
jest.mock('../../../utilities/docLibrary/contextSources', () => ({
  ...jest.requireActual<typeof import('../../../utilities/docLibrary/contextSources')>(
    '../../../utilities/docLibrary/contextSources',
  ),
  addContextLink: jest.fn(async () => ({})),
  readContextPdf: jest.fn(async () => ({})),
  removeContextSource: jest.fn(async () => undefined),
  uploadContextFile: jest.fn(async () => 'new-pdf'),
  workerSupportsContextSources: jest.fn(async () => true),
}));

jest.mock('../../../utilities/worker/workerAuth.js', () => ({
  ...jest.requireActual<typeof import('../../../utilities/worker/workerAuth.js')>(
    '../../../utilities/worker/workerAuth.js',
  ),
  getWorkerSessionToken: jest.fn(async () => 'token'),
}));

// The panel's own list, where a test sets one; otherwise the real hook.
let mockOwnList: SessionContextSourcesState | null = null;
jest.mock('../../../utilities/docLibrary/useSessionContextSources', () => {
  const actual = jest.requireActual<typeof import('../../../utilities/docLibrary/useSessionContextSources')>(
    '../../../utilities/docLibrary/useSessionContextSources',
  );
  return {
    ...actual,
    useSessionContextSources: (input: Parameters<typeof actual.useSessionContextSources>[0]) =>
      mockOwnList || actual.useSessionContextSources(input),
  };
});

const source = (overrides: Partial<ContextSource>): ContextSource => ({
  id: 'id',
  kind: 'file',
  title: 'Untitled',
  url: '',
  mime: 'text/plain',
  size: 1,
  createdAt: '2026-10-31T10:00:00.000Z',
  adminsOnly: false,
  lockedGroupIds: [],
  addedBy: '',
  addedByAgent: false,
  adderName: '',
  fetchedAt: '',
  reading: null,
  ...overrides,
});
const essay = source({
  id: 'link-1',
  kind: 'link',
  title: 'Essay',
  url: 'https://example.org/essay',
  mime: 'application/json',
  fetchedAt: '2026-10-30T09:00:00.000Z',
});
const deck = source({
  id: 'pdf-1',
  title: 'deck.pdf',
  mime: 'application/pdf',
  adminsOnly: true,
  reading: { id: 't', model: 'claude-sonnet-5-5', at: '2026-10-31T11:00:00.000Z' },
});
const unread = source({ id: 'pdf-2', title: 'unread.pdf', mime: 'application/pdf' });

const list = (overrides: Partial<SessionContextSourcesState> = {}): SessionContextSourcesState => ({
  sources: [essay, deck, unread],
  loading: false,
  error: '',
  signInNeeded: false,
  supported: true,
  isAdmin: true,
  participantsCanAdd: false,
  signInToAdd: false,
  participantsCanAddLinks: false,
  groupFilesHidden: false,
  cardsSupported: false,
  postLinksSupported: false,
  reload: jest.fn(),
  ...overrides,
});
const renderPanel = (state = list()) =>
  render(<ContextSourcesPanel sessionSlug="salon" sessionConfig={{ slug: 'salon' }} account="0xadmin" list={state} />);
const options = expect.objectContaining({ sessionSlug: 'salon', asAdmin: true });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('context sources panel', () => {
  it('keeps the next link typed while the Worker saves the previous one', async () => {
    renderPanel();
    const link = await screen.findByTestId('ce-context-link-url');
    fireEvent.change(link, { target: { value: 'https://docs.example.test/first' } });
    fireEvent.click(screen.getByTestId('ce-context-add-link'));
    fireEvent.change(link, { target: { value: 'https://docs.example.test/next' } });
    fireEvent.change(screen.getByLabelText('Link title'), { target: { value: 'Next' } });
    await screen.findByText('Link added.');
    expect(link).toHaveValue('https://docs.example.test/next');
    expect(screen.getByLabelText('Link title')).toHaveValue('Next');
  });

  it('lists each source with who may read it and what the AI has of it', async () => {
    renderPanel();
    const rows = await screen.findAllByTestId('ce-context-source');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Essay');
    expect(rows[0]).toHaveTextContent('https://example.org/essay');
    expect(describeContextSource(deck)).toMatch(/^Admins only · Read by AI \(claude-sonnet-5-5, /);
    expect(describeContextSource(unread)).toBe('Everyone in the session · Not read by AI');
    expect(within(rows[0]).getByRole('button', { name: 'Refresh Essay' })).toBeInTheDocument();
    expect(within(rows[1]).getByRole('button', { name: /Read again with the session’s AI/ })).toBeInTheDocument();
    expect(within(rows[2]).getByRole('button', { name: /^Read with the session’s AI/ })).toBeInTheDocument();
  });

  it('offers a sign-in where its own quiet list could not sign in, and says when that fails', async () => {
    const needsSignIn = list({ sources: [], error: 'Sign in to see this.', signInNeeded: true });
    // A list the session page passes in leaves the line, and its button, to the page.
    const { unmount } = renderPanel(needsSignIn);
    expect(screen.queryByTestId('ce-context-sources-sign-in')).toBeNull();
    expect(screen.queryByText(/Sign in to see this\./)).toBeNull();
    unmount();
    mockOwnList = needsSignIn;
    try {
      render(<ContextSourcesPanel sessionSlug="salon" sessionConfig={{ slug: 'salon' }} account="0xadmin" />);
      expect(screen.getByText(/Sign in to see this\./)).toBeInTheDocument();
      jest.mocked(getWorkerSessionToken).mockRejectedValueOnce(new Error('The passkey prompt was dismissed.'));
      await act(async () => fireEvent.click(screen.getByTestId('ce-context-sources-sign-in')));
      expect(getWorkerSessionToken).toHaveBeenCalledWith({
        sessionSlug: 'salon',
        sessionConfig: { slug: 'salon' },
        context: { account: '0xadmin' },
      });
      expect(await screen.findByText('The passkey prompt was dismissed.')).toBeInTheDocument();
    } finally {
      mockOwnList = null;
    }
  });

  it('names what an agent added by the name it goes by, marked as an agent’s', async () => {
    const agentLink = source({
      ...essay,
      id: 'link-2',
      addedBy: `0x${'2'.repeat(40)}`,
      addedByAgent: true,
      adderName: 'Test Kami',
    });
    renderPanel(list({ sources: [agentLink] }));
    const [row] = await screen.findAllByTestId('ce-context-source');
    // The robot follows the adder's name, which the agent chose; the line's text carries no word for it.
    expect(row).toHaveTextContent('Everyone in the session · Added by Test Kami · Read');
    expect(within(row).getByRole('button', { name: AGENT_MARK_LABEL }).previousSibling?.textContent).toBe(
      'Added by Test Kami',
    );
    expect(describeContextSource(agentLink, { adder: 'Test Kami' })).toMatch(
      /^Everyone in the session · Added by Test Kami · Read /,
    );
  });

  it('adds a link with its privacy, refreshes one, reads a PDF and removes after asking', async () => {
    const state = list();
    renderPanel(state);
    await screen.findAllByTestId('ce-context-source');
    fireEvent.change(screen.getByTestId('ce-context-link-url'), { target: { value: ' https://example.org/post ' } });
    fireEvent.change(screen.getByLabelText('Link title'), { target: { value: 'RxC post' } });
    // One audience choice serves links and files; a link takes everyone or admins only.
    fireEvent.click(screen.getByTestId('ce-context-file-access'));
    fireEvent.click(screen.getByRole('button', { name: 'Admins only' }));
    await act(async () => fireEvent.click(screen.getByTestId('ce-context-add-link')));
    expect(addContextLink).toHaveBeenCalledWith(
      { url: 'https://example.org/post', title: 'RxC post', adminsOnly: true },
      options,
    );
    expect(await screen.findByTestId('ce-context-sources-status')).toHaveTextContent('Link added.');
    expect(state.reload).toHaveBeenCalled();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh Essay' })));
    expect(addContextLink).toHaveBeenLastCalledWith({ url: 'https://example.org/essay', replaces: 'link-1' }, options);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Read with the session’s AI/ })));
    expect(readContextPdf).toHaveBeenCalledWith('pdf-2', options);

    jest.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Remove deck.pdf' }));
    expect(removeContextSource).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove deck.pdf' })));
    expect(removeContextSource).toHaveBeenCalledWith(deck, options);
  });

  it('says who may read a file and who added it, and uploads with the chosen access', async () => {
    mockGroups = [
      { groupId: 'salon', label: 'Salon' },
      { groupId: 'hosts', label: 'Hosts' },
    ];
    expect(
      describeContextSource(source({ lockedGroupIds: ['salon', 'hosts'] }), { groups: mockGroups, adder: 'an admin' }),
    ).toBe('Salon, Hosts · Added by an admin · Text file');
    expect(describeContextSource(source({ lockedGroupIds: ['salon', 'gone'] }), { groups: mockGroups })).toBe(
      'Salon and one other group · Text file',
    );
    expect(describeContextSource(source({ lockedGroupIds: ['gone'] }))).toBe('One group · Text file');
    renderPanel(list({ sources: [] }));
    const input = await screen.findByTestId('ce-context-file');
    const notes = new File(['notes'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [notes] } });
    fireEvent.click(screen.getByTestId('ce-context-file-access'));
    fireEvent.click(screen.getByRole('button', { name: 'Hosts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salon' }));
    await act(async () => fireEvent.click(screen.getByTestId('ce-context-add-file')));
    expect(uploadContextFile).toHaveBeenLastCalledWith({ file: notes, groupIds: ['hosts', 'salon'] }, options);
    fireEvent.change(screen.getByTestId('ce-context-file'), { target: { files: [notes] } });
    // Uploading is an outside click. Open the picker again for the next file.
    fireEvent.click(screen.getByTestId('ce-context-file-access'));
    fireEvent.click(screen.getByRole('button', { name: 'Admins only' }));
    await act(async () => fireEvent.click(screen.getByTestId('ce-context-add-file')));
    expect(uploadContextFile).toHaveBeenLastCalledWith({ file: notes, adminsOnly: true }, options);
  });

  it('adds a link from one row: typed or pasted, by + or Enter, for everyone unless Visible to says admins', async () => {
    mockGroups = [
      { groupId: 'hosts', label: 'Hosts' },
      { groupId: 'salon', label: 'Salon' },
    ];
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    renderPanel(list({ sources: [] }));
    const url = await screen.findByTestId('ce-context-link-url');
    // The title is asked for only once there is a link to name.
    expect(screen.queryByLabelText('Link title')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-context-add-link')).toBeDisabled();
    expect(screen.queryByTestId('ce-context-add-file')).not.toBeInTheDocument();
    fireEvent.change(url, { target: { value: 'https://example.org/a' } });
    expect(screen.getByLabelText('Link title')).toBeInTheDocument();
    await act(async () => fireEvent.keyDown(url, { key: 'Enter' }));
    expect(addContextLink).toHaveBeenLastCalledWith(
      { url: 'https://example.org/a', title: '', adminsOnly: false },
      options,
    );
    expect(url).toHaveValue('');

    // Paste puts the clipboard's text in the box; it adds nothing by itself.
    const readText = jest.fn(async () => ' https://example.org/pasted ');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Paste' })));
    expect(url).toHaveValue('https://example.org/pasted');
    expect(addContextLink).toHaveBeenCalledTimes(1);
    readText.mockRejectedValueOnce(new Error('denied'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Paste' })));
    expect(screen.getByTestId('ce-context-sources-status')).toHaveTextContent('Pasting isn’t allowed here.');

    // Groups are for files: a link waits until Visible to is everyone or admins only.
    fireEvent.click(screen.getByTestId('ce-context-file-access'));
    fireEvent.click(screen.getByRole('button', { name: 'Hosts' }));
    expect(screen.getByTestId('ce-context-link-audience-hint')).toBeInTheDocument();
    expect(screen.getByTestId('ce-context-add-link')).toBeDisabled();
    await act(async () => fireEvent.keyDown(url, { key: 'Enter' }));
    expect(addContextLink).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Hosts' }));
    expect(screen.queryByTestId('ce-context-link-audience-hint')).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByTestId('ce-context-add-link')));
    expect(addContextLink).toHaveBeenLastCalledWith(
      { url: 'https://example.org/pasted', title: '', adminsOnly: false },
      options,
    );
    // A browser without a clipboard says so instead of failing.
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Paste' })));
    expect(screen.getByTestId('ce-context-sources-status')).toHaveTextContent('Pasting isn’t allowed here.');
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('says on each Add who it is for, since one Visible to choice serves links and files', async () => {
    mockGroups = [{ groupId: 'hosts', label: 'Hosts' }];
    renderPanel(list({ sources: [] }));
    const notes = new File(['notes'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(await screen.findByTestId('ce-context-file'), { target: { files: [notes] } });
    expect(screen.getByTestId('ce-context-add-file')).toHaveTextContent('Add file for everyone in the session');
    fireEvent.click(screen.getByTestId('ce-context-file-access'));
    fireEvent.click(screen.getByRole('button', { name: 'Hosts' }));
    expect(screen.getByTestId('ce-context-add-file')).toHaveTextContent('Add file for Hosts');
    // A choice changed to add a link shows on the waiting file's button before it is pressed.
    fireEvent.change(screen.getByTestId('ce-context-link-url'), { target: { value: 'https://example.org/a' } });
    fireEvent.click(screen.getByRole('button', { name: 'Admins only' }));
    expect(screen.getByTestId('ce-context-link-audience')).toHaveTextContent('This link will be for admins only.');
    expect(screen.getByTestId('ce-context-add-link')).toHaveAccessibleName('Add link for admins only');
    expect(screen.getByTestId('ce-context-add-file')).toHaveTextContent('Add file for admins only');
    await act(async () => fireEvent.click(screen.getByTestId('ce-context-add-file')));
    expect(uploadContextFile).toHaveBeenLastCalledWith({ file: notes, adminsOnly: true }, options);
  });

  it('shows a chosen file with Add file and Cancel, and adds nothing until Add file is pressed', async () => {
    renderPanel(list({ sources: [] }));
    const notes = new File(['notes'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(await screen.findByTestId('ce-context-file'), { target: { files: [notes] } });
    expect(screen.getByTestId('ce-context-chosen-file')).toHaveTextContent('notes.txt');
    expect(uploadContextFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('ce-context-chosen-file')).not.toBeInTheDocument();
    expect(uploadContextFile).not.toHaveBeenCalled();
  });

  it('uploads a file and has the session’s AI read a PDF only when Analyze is ticked', async () => {
    renderPanel(list({ sources: [], cardsSupported: true }));
    const input = await screen.findByTestId('ce-context-file');
    const pdf = new File(['%PDF'], 'deck.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [pdf] } });
    expect(screen.getByTestId('ce-context-file-analyze')).toBeChecked();
    await act(async () => fireEvent.click(screen.getByTestId('ce-context-add-file')));
    expect(uploadContextFile).toHaveBeenCalledWith({ file: pdf }, options);
    expect(readContextPdf).toHaveBeenCalledWith('new-pdf', options);
    expect(screen.getByTestId('ce-context-sources-status')).toHaveTextContent(
      'File added and read by the session’s AI.',
    );

    fireEvent.change(screen.getByTestId('ce-context-file'), { target: { files: [pdf] } });
    fireEvent.click(screen.getByTestId('ce-context-file-analyze'));
    await act(async () => fireEvent.click(screen.getByTestId('ce-context-add-file')));
    expect(readContextPdf).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId('ce-context-file'), {
      target: { files: [new File(['x'], 'slides.ppt', { type: 'application/vnd.ms-powerpoint' })] },
    });
    expect(
      screen.getByText(/Add a PDF, a Word or PowerPoint file, a PNG, JPEG or WebP image, or a Markdown/),
    ).toBeInTheDocument();
    expect(screen.getByTestId('ce-context-add-file')).toBeDisabled();

    // With cards on, an image is read as a PDF is: Analyze is offered (unticked above), and the reading follows the upload.
    const chart = new File(['png'], 'chart.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('ce-context-file'), { target: { files: [chart] } });
    fireEvent.click(screen.getByTestId('ce-context-file-analyze'));
    expect(screen.getByTestId('ce-context-file-analyze')).toBeChecked();
    await act(async () => fireEvent.click(screen.getByTestId('ce-context-add-file')));
    expect(uploadContextFile).toHaveBeenLastCalledWith({ file: chart }, options);
    expect(readContextPdf).toHaveBeenCalledTimes(2);
  });

  it('takes no image where the session has cards off', async () => {
    renderPanel(list({ sources: [] }));
    const input = await screen.findByTestId('ce-context-file');
    expect(input.getAttribute('accept')).not.toMatch(/image|\.png/);
    fireEvent.change(input, { target: { files: [new File(['png'], 'chart.png', { type: 'image/png' })] } });
    expect(
      screen.getByText('A session takes images only once Context cards are on in its settings.'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('ce-context-add-file')).toBeDisabled();
    expect(uploadContextFile).not.toHaveBeenCalled();
  });

  it('shows the page’s own box first and not its own, where the page gives one', async () => {
    render(
      <ContextSourcesPanel
        sessionSlug="salon"
        sessionConfig={{ slug: 'salon' }}
        account="0xadmin"
        list={list()}
        addBox={<p data-testid="page-box">The page’s box</p>}
      />,
    );
    const rows = await screen.findAllByTestId('ce-context-source');
    expect(screen.queryByTestId('ce-context-add-box')).not.toBeInTheDocument();
    const pageBox = screen.getByTestId('page-box');
    expect(pageBox.compareDocumentPosition(rows[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The list is still managed here.
    expect(within(rows[0]).getByRole('button', { name: /^Remove/ })).toBeInTheDocument();
  });

  it('offers no button to read the session page’s links, and explains when sources cannot be added', async () => {
    // The page's links are read without a press where the session's Worker does that; here they are added by hand.
    const { unmount } = renderPanel(list({ sources: [essay] }));
    await screen.findAllByTestId('ce-context-source');
    expect(screen.queryByTestId('ce-context-read-page-links')).not.toBeInTheDocument();
    expect(screen.queryByText(/Read the session’s/)).not.toBeInTheDocument();
    unmount();

    renderPanel(list({ supported: false }));
    expect(screen.getByTestId('ce-context-sources-unsupported')).toBeInTheDocument();
    jest.mocked(workerSupportsContextSources).mockResolvedValueOnce(false);
    renderPanel(list());
    await waitFor(() => expect(screen.getByTestId('ce-context-sources-update-worker')).toBeInTheDocument());
  });
});
