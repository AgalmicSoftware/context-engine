import { getCorsProxyUrlOrThrow } from '../../utilities/worker/corsProxy';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SessionJoinPanel from './SessionJoinPanel';
import { buildExternalInterviewKickoff } from '../SurveyTool/sessionInterview';
import {
  InterviewCatalogSignInError,
  readInterviewKickoffCatalog,
} from '../SurveyTool/sessionInterviewCatalogValidation';

jest.mock('../SurveyTool/sessionInterviewCatalogValidation', () => ({
  ...jest.requireActual<object>('../SurveyTool/sessionInterviewCatalogValidation'),
  readInterviewKickoffCatalog: jest.fn(),
}));
jest.mock('../../utilities/worker/corsProxy.js', () => ({ getCorsProxyUrlOrThrow: jest.fn() }));
jest.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, level }: { value: string; level?: string }) => (
    <svg data-testid="qr" data-value={value} data-level={level} />
  ),
}));
const verify = jest.mocked(readInterviewKickoffCatalog);
// The catalog as anyone may read it: its ids go into the shared prompt.
const catalog = {
  type: 'context-engine.interview-question-catalog',
  version: 1,
  sessionSlug: 'workshop',
  questionSetHash: 'sha256:fixture',
  prefillPromptVersion: 'ce-interview-brief-v6',
  questions: [
    { id: '0xq1', type: 'binary', options: ['Agree', 'Unsure', 'Disagree'] },
    { id: '0xq2', type: 'freeform' },
  ],
};
const sessionUrl =
  'https://site.example/session/workshop?worker=https%3A%2F%2Fworker.example&token=do-not-share#private';
const cleanUrl = 'https://site.example/session/workshop?worker=https%3A%2F%2Fworker.example';
const writeText = jest.fn().mockResolvedValue(undefined);
beforeEach(() => {
  jest.clearAllMocks();
  verify.mockResolvedValue({ ticket: '', catalog });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

it('shares the voice link and the existing AI prompt without private query or fragment material', async () => {
  render(<SessionJoinPanel sessionUrl={sessionUrl} />);
  expect(verify).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Interview & share' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Copy AI prompt' })).toBeEnabled());
  expect(screen.getByTestId('qr')).toHaveAttribute('data-value', `${cleanUrl}&mode=voice`);
  // Level M survives a projected screen's glare better than the default L.
  expect(screen.getByTestId('qr')).toHaveAttribute('data-level', 'M');
  fireEvent.click(screen.getByRole('button', { name: 'Copy voice link' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${cleanUrl}&mode=voice`));
  fireEvent.click(screen.getByRole('button', { name: 'Copy AI prompt' }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      buildExternalInterviewKickoff({
        workerUrl: 'https://worker.example',
        sessionSlug: 'workshop',
        sessionUrl: cleanUrl,
        catalog,
      }),
    ),
  );
  expect(verify).toHaveBeenCalledWith({
    workerUrl: 'https://worker.example',
    sessionSlug: 'workshop',
    sessionUrl: cleanUrl,
  });
  // The shared prompt carries the ids of the catalog anyone may read, so a summary of it is enough for an AI.
  expect(writeText.mock.calls.at(-1)?.[0]).toContain('Question ids: 1 0xq1 binary, 2 0xq2 freeform');
  expect(writeText.mock.calls.at(-1)?.[0]).not.toMatch(/paste what it shows/);
});

it('says it is loading until the session’s questions are read, and never copies a prompt without their ids', async () => {
  let served: (value: { ticket: string; catalog: Record<string, unknown> }) => void = () => {};
  verify.mockReturnValueOnce(new Promise((resolve) => (served = resolve)));
  render(<SessionJoinPanel sessionUrl={sessionUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Interview & share' }));
  // The button is named by what it shows.
  const copyButton = screen.getByRole('button', { name: 'Loading questions…' });
  expect(copyButton).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Loading the session’s questions…');
  fireEvent.click(copyButton);
  expect(writeText).not.toHaveBeenCalled();
  await act(async () => served({ ticket: '', catalog }));
  expect(copyButton).toBeEnabled();
  expect(copyButton).toHaveAccessibleName('Copy AI prompt');
  fireEvent.click(copyButton);
  await waitFor(() =>
    expect(writeText.mock.calls.at(-1)?.[0]).toContain('Question ids: 1 0xq1 binary, 2 0xq2 freeform'),
  );
});

it('keeps the prompt unavailable when the catalog is incompatible and supports retry', async () => {
  verify.mockRejectedValueOnce(new Error('The session needs an updated catalog.'));
  render(<SessionJoinPanel sessionUrl={sessionUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Interview & share' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('updated catalog');
  expect(screen.getByRole('button', { name: 'Copy AI prompt' })).toBeDisabled();
  // An error is not a loading state: the button names what it would copy, and Retry is beside it.
  expect(screen.queryByRole('button', { name: 'Loading questions…' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Copy AI prompt' })).toBeEnabled());
});

it('says each person copies their own prompt when the session’s questions need a sign-in', async () => {
  verify.mockRejectedValueOnce(new InterviewCatalogSignInError());
  render(<SessionJoinPanel sessionUrl={sessionUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Interview & share' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'each person copies their own prompt from the session page once signed in',
  );
  expect(screen.getByRole('button', { name: 'Copy AI prompt' })).toBeDisabled();
  // A prompt copied to share is checked, and copied, without anyone's ticket.
  expect(verify.mock.calls[0][0]).not.toHaveProperty('ticket');
});

it('offers selectable text if clipboard access fails', async () => {
  writeText.mockRejectedValueOnce(new Error('denied'));
  render(<SessionJoinPanel sessionUrl={sessionUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Interview & share' }));
  fireEvent.click(screen.getByRole('button', { name: 'Copy voice link' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    "Copying isn't allowed here, so the text below is selected. Copy it yourself.",
  );
  const field = screen.getByLabelText('Text to copy') as HTMLTextAreaElement;
  expect(field).toHaveValue(`${cleanUrl}&mode=voice`);
  expect(field).toHaveFocus();
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
});

it.each([
  ['registry', 'registry', 'https://site.example/session/workshop'],
  ['Worker canonical', 'worker_canonical', cleanUrl],
])('keeps %s routing authority in voice and AI join links', async (_, mode, expected) => {
  render(
    <SessionJoinPanel
      sessionUrl="https://site.example/session/workshop?token=private"
      workerUrl="https://worker.example/"
      sessionConfig={{ sessionModeProfile: { authority: { mode } } }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Interview & share' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Copy AI prompt' })).toBeEnabled());
  const voice = `${expected}${expected.includes('?') ? '&' : '?'}mode=voice`;
  expect(screen.getByRole('link', { name: 'Open voice interview' })).toHaveAttribute('href', voice);
  expect(screen.getByTestId('qr')).toHaveAttribute('data-value', voice);
  expect(verify).toHaveBeenCalledWith({
    workerUrl: 'https://worker.example',
    sessionSlug: 'workshop',
    sessionUrl: expected,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Copy AI prompt' }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      buildExternalInterviewKickoff({
        workerUrl: 'https://worker.example',
        sessionSlug: 'workshop',
        sessionUrl: expected,
        catalog,
      }),
    ),
  );
});

it.each(['not a URL', 'https://wrong.example/path', `https://fixture:credential${'@'}wrong.example`])(
  'uses the resolved Worker when the admin field is invalid: %s',
  async (workerUrl) => {
    jest.mocked(getCorsProxyUrlOrThrow).mockResolvedValue('https://worker.example');
    render(<SessionJoinPanel sessionUrl="https://site.example/session/workshop" workerUrl={workerUrl} />);
    fireEvent.click(screen.getByRole('button', { name: 'Interview & share' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy AI prompt' })).toBeEnabled());
    expect(getCorsProxyUrlOrThrow).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith({
      workerUrl: 'https://worker.example',
      sessionSlug: 'workshop',
      sessionUrl: 'https://site.example/session/workshop',
    });
    expect(screen.queryByText('Checking session compatibility…')).not.toBeInTheDocument();
  },
);

it.each([
  ['Worker canonical', 'worker_canonical', `${cleanUrl}&mode=groupRecording`],
  ['registry', 'registry', 'https://site.example/session/workshop?mode=groupRecording'],
])('gives admins the group recorder link, with the Worker pin a %s session needs', async (_, mode, expected) => {
  const props = {
    sessionUrl: 'https://site.example/session/workshop?mode=recordGroup&token=private',
    workerUrl: 'https://worker.example/',
    sessionConfig: { sessionModeProfile: { authority: { mode } } },
  };
  const { rerender } = render(<SessionJoinPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Interview & share' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Copy AI prompt' })).toBeEnabled());
  // Participants only join; the recorder link is for whoever runs a room.
  expect(screen.queryByTestId('ce-join-group-recorder-link')).not.toBeInTheDocument();
  rerender(<SessionJoinPanel {...props} isAdmin />);
  fireEvent.click(screen.getByTestId('ce-join-group-recorder-link'));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(expected));
  expect(await screen.findByRole('status')).toHaveTextContent('Copied.');
});

it('lays the links out as rows on a page, each with the same Copy button, beside the code', async () => {
  render(
    <SessionJoinPanel
      layout="page"
      isAdmin
      sessionUrl="https://site.example/session/workshop?token=private"
      workerUrl="https://worker.example/"
      sessionConfig={{ sessionModeProfile: { authority: { mode: 'worker_canonical' } } }}
    />,
  );
  expect(screen.getByText('Scan to open the voice interview on your device.')).toBeInTheDocument();
  // Nothing to unfold: the page shows its links at once.
  expect(screen.queryByRole('button', { name: 'Interview & share' })).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Copy AI prompt' })).toBeEnabled());
  expect(
    screen.getByRole('link', { name: 'site.example/session/workshop?worker=https%3A%2F%2Fworker.example' }),
  ).toHaveAttribute('href', cleanUrl);
  const open = screen.getByRole('link', { name: 'Open' });
  expect(open).toHaveAttribute('href', `${cleanUrl}&mode=voice`);
  expect(open).toHaveAttribute('target', '_blank');
  expect(screen.getByTestId('qr')).toHaveAttribute('data-value', `${cleanUrl}&mode=voice`);
  const copies = ['Copy join link', 'Copy voice link', 'Copy AI prompt', 'Copy group recorder link'].map((name) =>
    screen.getByRole('button', { name }),
  );
  // One look for every copy button: the same word, the same icon, no class of its own.
  expect(copies.map((button) => button.textContent?.trim())).toEqual(['Copy', 'Copy', 'Copy', 'Copy']);
  expect(new Set(copies.map((button) => button.className)).size).toBe(1);
  fireEvent.click(copies[1]);
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${cleanUrl}&mode=voice`));
  fireEvent.click(copies[3]);
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${cleanUrl}&mode=groupRecording`));
});
