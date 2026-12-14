import { htmlFixture } from './AudioSurveyGenerator.dom.testUtils';
import {
  React,
  act,
  AudioSurveyGenerator,
  E2E_TESTIDS,
  container,
  addAdditionalUrl,
  addAdditionalPhoto,
  setInputValue,
  renderSubject,
  mockUploadDocLibraryUrlRecord,
  mockUploadDocLibraryFile,
  mockAnalyzePhotoForQuestionGeneration,
  setupAudioSurveyGeneratorTestLifecycle,
  mockCallAI,
  mockProcessAdditionalSources,
  toggleCheckbox,
} from './AudioSurveyGenerator.testUtils';

const mount = (
  slug = 'demo-sh',
  account = '0x123',
  worker = 'https://worker.example',
  onQuestionsGenerated = jest.fn(),
) =>
  renderSubject(
    <AudioSurveyGenerator
      provider={{ request: jest.fn() }}
      network={{ id: 84532 }}
      account={account}
      loginComplete
      onQuestionsGenerated={onQuestionsGenerated}
      activeSessionSlug={slug}
      sessionConfig={{
        slug,
        sessionName: 'Demo Session',
        corsWorkerUrl: worker,
        sessionModeProfile: {
          authority: { mode: 'worker_canonical' },
          storage: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
        },
      }}
    />,
  );
const control = (testId: string) => htmlFixture(container?.querySelector(`[data-testid="${testId}"]`));
const save = () =>
  act(async () => {
    control(E2E_TESTIDS.DATABASE_ADD_LIBRARY_BUTTON).click();
  });
const generate = () =>
  act(async () => {
    htmlFixture(container?.querySelector('form')).dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
  });
const first = 'https://example.test/first';
const next = 'https://example.test/next';
const input = 'input[placeholder="Add URL"]';
const receipt = {
  txId: 'cf_link_01',
  storage: 'cloudflare',
  kind: 'link',
  url: '/storage/read?id=cf_link_01',
} as const;
const links = () => mockUploadDocLibraryUrlRecord.mock.calls.map(([args]) => args?.url);

describe('Explorer source upload retries', () => {
  setupAudioSurveyGeneratorTestLifecycle();

  it.each([
    { change: 'nothing', expected: [first, next, next] },
    { change: 'account', expected: [first, next, first, next] },
    { change: 'session', expected: [first, next, first, next] },
    { change: 'worker', expected: [first, next, first, next] },
  ])('reuses only successful uploads for the same target after changing $change', async ({ change, expected }) => {
    await mount();
    await addAdditionalUrl(first);
    await addAdditionalUrl(next);
    mockUploadDocLibraryUrlRecord.mockResolvedValueOnce(receipt).mockRejectedValueOnce(new Error('Unreachable'));
    await save();
    expect(container?.textContent).toContain('Unreachable');
    if (change === 'account') await mount('demo-sh', '0x456');
    if (change === 'session') await mount('elsewhere');
    if (change === 'worker') await mount('demo-sh', '0x123', 'https://other.example');
    await save();
    expect(links()).toEqual(expected);
  });

  it('retries a failed analysis attachment without uploading the photo again', async () => {
    await mount();
    const [photo] = addAdditionalPhoto();
    mockAnalyzePhotoForQuestionGeneration.mockResolvedValue({ text: 'Photo analysis' });
    mockUploadDocLibraryFile
      .mockResolvedValueOnce({ txId: 'cf_photo_01', kind: 'file', storage: 'cloudflare' })
      .mockRejectedValueOnce(new Error('Attachment failed'));
    await save();
    expect(container?.textContent).toContain('Attachment failed');
    await save();
    const files = mockUploadDocLibraryFile.mock.calls.map(([arg]) => arg?.file);
    expect(files).toEqual([
      photo,
      expect.objectContaining({ type: 'text/markdown' }),
      expect.objectContaining({ type: 'text/markdown' }),
    ]);
  });

  it('keeps the next URL typed during a pending save and submits it alone', async () => {
    await mount();
    setInputValue(input, first);
    let finish!: (value: typeof receipt) => void;
    mockUploadDocLibraryUrlRecord.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await save();
    setInputValue(input, next);
    await act(async () => {
      finish(receipt);
    });
    expect(container?.querySelector<HTMLInputElement>(input)?.value).toBe(next);
    await save();
    expect(links()).toEqual([first, next]);
  });

  it('attaches the original receipt after an AI failure and keeps a new URL typed while retrying', async () => {
    const onGenerated = jest.fn();
    await mount('demo-sh', '0x123', 'https://worker.example', onGenerated);
    setInputValue(input, first);
    toggleCheckbox(control(E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE));
    mockUploadDocLibraryUrlRecord.mockResolvedValue(receipt);
    mockProcessAdditionalSources.mockResolvedValue({
      text: 'Source text long enough to drive the question generation on its own.',
      extractedCharacters: 68,
      skipped: [],
    });
    let finish!: (value: string) => void;
    mockCallAI.mockRejectedValueOnce(new Error('Provider unavailable')).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await generate();
    await generate();
    setInputValue(input, next);
    await act(async () => {
      finish(
        JSON.stringify({
          surveyTitle: 'Review',
          questions: [{ prompt: 'Should we publish?', questionType: 'binary', tags: ['docs'] }],
        }),
      );
    });
    expect(links()).toEqual([first]);
    expect(onGenerated).toHaveBeenCalledWith(
      expect.any(Array),
      [expect.stringContaining('/session/demo-sh/docs?__ceDocTx=cf_link_01')],
      'Review',
    );
    expect(container?.querySelector<HTMLInputElement>(input)?.value).toBe(next);
  });

  it('keeps the receipt for a typed URL after AI failure, then uploads the replacement URL', async () => {
    await mount();
    setInputValue(input, first);
    toggleCheckbox(control(E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE));
    mockUploadDocLibraryUrlRecord.mockResolvedValue(receipt);
    mockProcessAdditionalSources.mockResolvedValue({
      text: 'Source text long enough to drive the question generation on its own.',
      extractedCharacters: 68,
      skipped: [],
    });
    mockCallAI.mockRejectedValue(new Error('Provider unavailable'));
    await generate();
    await generate();
    setInputValue(input, next);
    await generate();
    expect(mockCallAI).toHaveBeenCalledTimes(3);
    expect(links()).toEqual([first, next]);
  });
});
