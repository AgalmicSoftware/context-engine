import { presentFixture } from '../../../utilities/web3/web3.testUtils';
import {
  React,
  act,
  AudioSurveyGenerator,
  container,
  findGenerateQuestionsButton,
  setAudioInputValue,
  renderSubject,
  buildAiQuestions,
  mockCallAI,
  setupAudioSurveyGeneratorTestLifecycle,
} from './AudioSurveyGenerator.testUtils';
import { generateAudioDiscussionSummary, uploadMarkdownSummaryToArweave } from '../../../utilities/ai/aiClient.js';

const uploadSummaryFixture: (
  ...args: Parameters<typeof uploadMarkdownSummaryToArweave>
) => Promise<Partial<Awaited<ReturnType<typeof uploadMarkdownSummaryToArweave>>>> = uploadMarkdownSummaryToArweave;
const mockUploadSummary = jest.mocked(uploadSummaryFixture);

// An Arweave upload is public and permanent, so a transcript summary goes up only when asked, never as plain text.
describe('transcript summaries and Arweave', () => {
  setupAudioSurveyGeneratorTestLifecycle();
  const onQuestionsGenerated = jest.fn();
  beforeEach(() => {
    jest.mocked(generateAudioDiscussionSummary).mockReset();
    mockUploadSummary.mockReset();
    onQuestionsGenerated.mockClear();
    jest.mocked(generateAudioDiscussionSummary).mockResolvedValue('# Summary of the breakout');
    mockUploadSummary.mockResolvedValue({ url: 'https://arweave.net/summary' });
    mockCallAI.mockResolvedValue(JSON.stringify({ questions: buildAiQuestions(5) }));
  });

  const clickOption = (label: string) =>
    act(async () => {
      presentFixture(
        presentFixture(
          Array.from(presentFixture(container).querySelectorAll('span')).find((node) => node.textContent === label),
        ).parentElement,
      ).click();
    });
  const generateFromTranscript = async ({ upload = false, encrypt = false } = {}) => {
    await renderSubject(
      <AudioSurveyGenerator
        provider={{}}
        network={{}}
        account="0x123"
        loginComplete
        onQuestionsGenerated={onQuestionsGenerated}
      />,
    );
    setAudioInputValue('A transcript of the breakout: who decides, who benefits, and how someone could object.');
    await act(async () =>
      presentFixture(
        presentFixture(container).querySelector<HTMLDivElement>('[data-testid="transcript-mode-toggle"]'),
      ).click(),
    );
    if (upload) await clickOption('Upload Summary');
    if (encrypt) await clickOption('Encrypt Summary');
    await act(async () => presentFixture(findGenerateQuestionsButton()).click());
    expect(generateAudioDiscussionSummary).toHaveBeenCalledTimes(1);
  };

  it.each(['same', 'changed', 'other session', 'opt out', 'failed upload'])(
    'reuses only a successfully uploaded summary for the same destination on retry (%s)',
    async (mode) => {
      mockCallAI.mockRejectedValueOnce(new Error('Question generation offline.'));
      if (mode === 'failed upload') mockUploadSummary.mockRejectedValueOnce(new Error('Upload offline.'));
      await generateFromTranscript({ upload: true });
      expect(presentFixture(container).textContent).toContain('Question generation offline.');
      expect(mockUploadSummary).toHaveBeenCalledTimes(1);
      mockUploadSummary.mockResolvedValueOnce({ url: 'https://arweave.net/retry' });
      if (mode === 'changed') jest.mocked(generateAudioDiscussionSummary).mockResolvedValueOnce('# New content');
      if (mode === 'other session') {
        await renderSubject(
          <AudioSurveyGenerator
            provider={{}}
            network={{}}
            account="0x123"
            loginComplete
            activeSessionSlug="rxc"
            onQuestionsGenerated={onQuestionsGenerated}
          />,
        );
      }
      if (mode === 'opt out') await clickOption('Upload Summary');
      await act(async () => presentFixture(findGenerateQuestionsButton()).click());
      expect(mockCallAI).toHaveBeenCalledTimes(2);
      expect(mockUploadSummary).toHaveBeenCalledTimes(mode === 'same' || mode === 'opt out' ? 1 : 2);
      const expected = mode === 'same' ? 'https://arweave.net/summary' : 'https://arweave.net/retry';
      expect(onQuestionsGenerated).toHaveBeenCalledTimes(1);
      expect(onQuestionsGenerated.mock.calls[0][1]).toEqual(mode === 'opt out' ? [] : [expected]);
    },
  );

  it('keeps the summary off Arweave unless asked', async () => {
    await generateFromTranscript();
    expect(uploadMarkdownSummaryToArweave).not.toHaveBeenCalled();
  });

  it('never uploads a summary marked for encryption, because the upload would be plain text', async () => {
    await generateFromTranscript({ upload: true, encrypt: true });
    expect(uploadMarkdownSummaryToArweave).not.toHaveBeenCalled();
  });

  it('uploads the summary when asked and not marked for encryption', async () => {
    await generateFromTranscript({ upload: true });
    expect(uploadMarkdownSummaryToArweave).toHaveBeenCalledTimes(1);
    expect(mockUploadSummary.mock.calls[0][0]).toBe('# Summary of the breakout');
  });
});
