import {
  fetchRuntime,
  presentFixture,
  fixtureRecord,
  fixtureString,
  type FetchFixture,
} from '../../utilities/web3/web3.testUtils';
import {
  E2E_TESTIDS,
  TEST_ADMIN_ADDRESS,
  fireEvent,
  openSetupSection,
  renderSessionWizard,
  resetSessionWizardWorkerPanelTestState,
  screen,
  waitFor,
  within,
} from './SessionWizard.workerPanel.testUtils';

const OPENAI_RESPONSES = 'https://api.openai.com/v1/responses';
const OPENROUTER_CHAT = 'https://openrouter.ai/api/v1/chat/completions';
const drafts = [
  { prompt: 'Branches should share one catalogue.', questionType: 'binary', options: [], voiceCredits: null, tags: [] },
  {
    prompt: 'Which should come first?',
    questionType: 'multichoice',
    options: ['Longer hours', 'More books'],
    voiceCredits: null,
    tags: [],
  },
];

describe('SessionWizard Suggest questions', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    resetSessionWizardWorkerPanelTestState();
    window.history.replaceState({}, '', '/new');
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('drafts questions from the page’s context with the typed OpenAI key and adds them to the list', async () => {
    const fetchMock: jest.MockedFunction<FetchFixture> = jest.fn(async (url) =>
      String(url) === OPENAI_RESPONSES
        ? { ok: true, status: 200, json: async () => ({ output_text: JSON.stringify({ questions: drafts }) }) }
        : { ok: true, status: 200, json: async () => ({ ok: true }) },
    );
    fetchRuntime.fetch = fetchMock;
    renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true, toggleLoginModal: jest.fn() });
    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Library' } });

    openSetupSection('questions');
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();
    expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent('Add a key for OpenAI under AI.');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'sk-suggest' } });
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();

    openSetupSection('context');
    fireEvent.click(screen.getByTestId('ce-setup-context-add-paragraph'));
    expect(screen.getByLabelText('AI analyze')).not.toBeChecked();
    fireEvent.change(screen.getByLabelText('Text 1'), { target: { value: 'cool' } });
    const suggest = screen.getByRole('button', { name: 'From context' });
    expect(suggest).toBeEnabled();
    expect(suggest).toHaveAccessibleDescription(/OpenAI · gpt-6\.1-sol/);
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === OPENAI_RESPONSES)).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /Agree or disagree/ }));
    fireEvent.change(screen.getByTestId('ce-setup-question-prompt'), { target: { value: 'Open on Sundays.' } });
    fireEvent.click(screen.getByTestId('ce-setup-question-add'));
    expect(suggest).toBeEnabled();

    fireEvent.click(suggest);
    fireEvent.click(screen.getByRole('button', { name: 'Edit suggested question' }));
    const active = screen.getByRole('textbox', { name: 'Edit suggested question' });
    fireEvent.change(active, { target: { value: 'Open on Sunday mornings.' } });
    await waitFor(() => expect(screen.getAllByTestId('ce-setup-question')).toHaveLength(3));
    const [manual, binary, choice] = screen.getAllByTestId('ce-setup-question');
    expect(active).toHaveFocus();
    fireEvent.click(within(manual).getByRole('button', { name: 'Done editing' }));
    expect(within(manual).getByRole('heading')).toHaveTextContent('Open on Sunday mornings.');
    expect(within(binary).getByRole('heading')).toHaveTextContent('Branches should share one catalogue.');
    expect(within(binary).getByRole('radio', { name: 'Agree' })).toBeDisabled();
    expect(within(choice).getByRole('heading')).toHaveTextContent('Which should come first?');
    expect(within(choice).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(choice).getByRole('checkbox', { name: 'More books' })).toBeDisabled();
    fireEvent.click(within(choice).getByRole('button', { name: 'Edit suggested question' }));
    expect(within(choice).queryByRole('group', { name: 'Answer preview' })).not.toBeInTheDocument();
    const options = within(choice).getByLabelText('Question 3 options, one per line');
    expect(options).toHaveValue('Longer hours\nMore books');
    fireEvent.change(options, { target: { value: 'Longer hours\nStudy rooms' } });
    fireEvent.blur(options);
    fireEvent.click(within(choice).getByRole('button', { name: 'Done editing' }));
    expect(within(choice).getByRole('checkbox', { name: 'Study rooms' })).toBeDisabled();
    expect(screen.getByTestId('ce-setup-suggest-status')).toHaveTextContent('Added 2 drafts.');

    const calls = fetchMock.mock.calls.filter(([url]) => String(url) === OPENAI_RESPONSES);
    expect(calls).toHaveLength(1);
    expect(fixtureRecord(presentFixture(calls[0][1]).headers).authorization).toBe('Bearer sk-suggest');
    const prompt = JSON.parse(fixtureString(presentFixture(calls[0][1]).body)).input[0].content.at(-1).text;
    expect(prompt).toContain('"notes":["cool"]');
    expect(prompt).toContain('- Open on Sundays.');
  }, 20000);

  it.each(['ce-setup-ai-provider', 'ce-setup-ai-thinking-provider'])(
    'uses only the OpenRouter Thinking key after %s changes, even with an OpenAI voice key',
    async (select) => {
      const fetchMock: jest.MockedFunction<FetchFixture> = jest.fn(async (url) => ({
        ok: true,
        status: 200,
        json: async () =>
          String(url) === OPENROUTER_CHAT
            ? { choices: [{ message: { content: JSON.stringify({ questions: drafts }) } }] }
            : { ok: true },
      }));
      fetchRuntime.fetch = fetchMock;
      const aiCalls = () =>
        fetchMock.mock.calls.filter(([url]) =>
          /^https:\/\/(?:api\.openai\.com|openrouter\.ai|api\.anthropic\.com)\//.test(String(url)),
        );
      renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true, toggleLoginModal: jest.fn() });
      await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      openSetupSection('context');
      openSetupSection('questions');
      fireEvent.click(screen.getByTestId('ce-setup-context-add-paragraph'));
      fireEvent.change(screen.getByLabelText('Text 1'), { target: { value: 'Members want longer hours.' } });
      fireEvent.change(screen.getByTestId(select), { target: { value: 'openrouter' } });
      expect(screen.getByTestId('ce-setup-ai-thinking-provider')).toHaveValue('openrouter');
      expect(screen.getByTestId('ce-setup-voice-openai-note')).toBeInTheDocument();
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'test-voice' } });
      const suggest = screen.getByRole('button', { name: 'From context' });
      expect(suggest).toHaveAccessibleDescription(/OpenRouter · z-ai\/glm-5\.4/);
      expect(suggest).toHaveAccessibleDescription(/Add a key for OpenRouter under AI\./);
      expect(suggest).toBeDisabled();
      expect(screen.queryByTestId('ce-setup-suggest-from-link')).not.toBeInTheDocument();
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENROUTER_KEY), {
        target: { value: 'test-router' },
      });
      expect(aiCalls()).toHaveLength(0);
      fireEvent.click(screen.getByTestId('ce-setup-suggest-questions'));
      await waitFor(() => expect(screen.getAllByTestId('ce-setup-question')).toHaveLength(2));
      const calls = aiCalls();
      expect(calls.map(([url]) => String(url))).toEqual([OPENROUTER_CHAT]);
      const init = presentFixture(calls[0][1]);
      expect(fixtureRecord(init.headers).authorization).toBe('Bearer test-router');
      expect(JSON.parse(fixtureString(init.body)).model).toBe('z-ai/glm-5.4');
      expect(JSON.stringify(init)).not.toContain('test-voice');
    },
    20000,
  );

  it('stops using a previously picked file after a template clears the context file list', async () => {
    renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true, toggleLoginModal: jest.fn() });
    await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
    openSetupSection('questions');
    openSetupSection('context');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'test-key' } });
    const file = new File(['Earlier context'], 'earlier.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByTestId('ce-setup-context-file-input'), { target: { files: [file] } });
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeEnabled();
    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.change(screen.getByTestId('ce-template-paste'), {
      target: { value: JSON.stringify({ format: 'ce.session-template/v1', contextFiles: [] }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    fireEvent.click(screen.getByTestId('ce-template-import-apply'));
    expect(screen.queryByText('earlier.txt')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();
  }, 20000);

  it('drafts from a file picked under From a file without adding it to the context', async () => {
    const fetchMock: jest.MockedFunction<FetchFixture> = jest.fn(async (url) =>
      String(url) === OPENAI_RESPONSES
        ? { ok: true, status: 200, json: async () => ({ output_text: JSON.stringify({ questions: drafts }) }) }
        : { ok: true, status: 200, json: async () => ({ ok: true }) },
    );
    fetchRuntime.fetch = fetchMock;
    renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true, toggleLoginModal: jest.fn() });
    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Library' } });
    openSetupSection('questions');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'sk-suggest' } });
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();

    const input = screen.getByTestId('ce-setup-suggest-file-input');
    expect(input).toHaveAttribute('accept', expect.stringContaining('.pdf'));
    expect(input).not.toHaveAttribute('accept', expect.stringContaining('.png'));
    const notes = new File(['Readers ask for a quiet room.'], 'notes.txt', { type: 'text/plain' });
    const plan = new File(['%PDF-1.4 plan'], 'plan.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [notes, plan] } });
    expect(screen.getByTestId('ce-setup-suggest-files')).toHaveTextContent('notes.txt');
    expect(screen.getByTestId('ce-setup-suggest-questions')).toBeDisabled();
    const suggest = screen.getByRole('button', { name: 'Generate questions' });
    expect(suggest).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove plan.pdf' }));
    expect(screen.getByTestId('ce-setup-suggest-files')).not.toHaveTextContent('plan.pdf');
    fireEvent.change(input, { target: { files: [plan] } });
    fireEvent.click(suggest);
    await waitFor(() => expect(screen.getAllByTestId('ce-setup-question')).toHaveLength(2));

    const calls = fetchMock.mock.calls.filter(([url]) => String(url) === OPENAI_RESPONSES);
    expect(calls).toHaveLength(1);
    const content = JSON.parse(fixtureString(presentFixture(calls[0][1]).body)).input[0].content;
    expect(content[0]).toMatchObject({ type: 'input_file', filename: 'plan.pdf' });
    expect(content.at(-1).text).toContain('Readers ask for a quiet room.');
    // The files fed only the drafts: none joined the session's context.
    openSetupSection('context');
    expect(screen.queryAllByTestId('ce-setup-context-file')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Remove notes.txt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove plan.pdf' }));
    expect(screen.queryByTestId('ce-setup-suggest-files')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-setup-suggest-generate')).not.toBeInTheDocument();
  }, 20000);
});
