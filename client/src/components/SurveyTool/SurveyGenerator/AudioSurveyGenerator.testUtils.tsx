import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

type AiClient = typeof import('../../../utilities/ai/aiClient');
type ChainGateway = typeof import('../../../utilities/web3/chainGateway');
type DocUploads = typeof import('../../../utilities/docLibrary/uploads');
type PartialUpload<T extends (...args: never[]) => Promise<unknown>> = (
  ...args: Parameters<T>
) => Promise<Partial<Awaited<ReturnType<T>>>>;
type AudioInputProps = React.ComponentProps<typeof import('../../Shared/AudioInput/AudioInput').default>;
type DocumentLibraryPanelProps = React.ComponentProps<
  typeof import('../../DocumentLibrary/DocumentLibraryPanel').default
>;

const testGlobal: typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean } = globalThis;

const mockCallAI: jest.MockedFunction<AiClient['callAI']> = jest.fn();
type SourcesResult = Awaited<ReturnType<AiClient['processAdditionalSources']>>;
type SourcesFixture = Omit<SourcesResult, 'skipped'> & { skipped: Partial<SourcesResult['skipped'][number]>[] };
const mockProcessAdditionalSources: jest.MockedFunction<
  (...args: Parameters<AiClient['processAdditionalSources']>) => Promise<SourcesFixture>
> = jest.fn();
const mockFetchContentFromURL: jest.MockedFunction<AiClient['fetchContentFromURL']> = jest.fn();
const mockAnalyzePhotoForQuestionGeneration: jest.MockedFunction<
  (
    ...args: Parameters<AiClient['analyzePhotoForQuestionGeneration']>
  ) => Promise<string | Partial<Awaited<ReturnType<AiClient['analyzePhotoForQuestionGeneration']>>>>
> = jest.fn();
const mockGetAllSessionSlugs: jest.MockedFunction<ChainGateway['getAllSessionSlugs']> = jest.fn();
const mockGetSessionConfigBySlug: jest.MockedFunction<ChainGateway['getSessionConfigBySlug']> = jest.fn();
const mockDocumentLibraryPanel: jest.MockedFunction<(props: DocumentLibraryPanelProps) => void> = jest.fn();
const mockCorpusViewer = jest.fn();
const mockAudioInput: jest.MockedFunction<(props: AudioInputProps) => void> = jest.fn();
const mockUploadDocLibraryFile: jest.MockedFunction<PartialUpload<DocUploads['uploadDocLibraryFile']>> = jest.fn();
const mockUploadDocLibraryUrlRecord: jest.MockedFunction<PartialUpload<DocUploads['uploadDocLibraryUrlRecord']>> =
  jest.fn();
const mockFetchImageFromURL: jest.MockedFunction<
  (typeof import('../../../utilities/ui/imageFetchClient'))['fetchImageFromURL']
> = jest.fn();
const mockReadCompactImageClipboard: jest.MockedFunction<
  (typeof import('../../Shared/compactImageClipboard'))['readCompactImageClipboard']
> = jest.fn();
let mockCorpusViewerModuleLoadCount = 0;
let originalCreateObjectURL: typeof URL.createObjectURL | undefined;
let originalRevokeObjectURL: typeof URL.revokeObjectURL | undefined;
let previewUrlCounter = 0;

jest.mock('../../../utilities/ai/aiClient.js', () => ({
  callAI: (...args: Parameters<typeof mockCallAI>) => mockCallAI(...args),
  transcribeAudio: jest.fn(),
  generateAudioDiscussionSummary: jest.fn(),
  uploadMarkdownSummaryToArweave: jest.fn(),
  processAdditionalSources: (...args: Parameters<typeof mockProcessAdditionalSources>) =>
    mockProcessAdditionalSources(...args),
  fetchContentFromURL: (...args: Parameters<typeof mockFetchContentFromURL>) => mockFetchContentFromURL(...args),
  analyzePhotoForQuestionGeneration: (...args: Parameters<typeof mockAnalyzePhotoForQuestionGeneration>) =>
    mockAnalyzePhotoForQuestionGeneration(...args),
}));

jest.mock('../../../utilities/ui/imageFetchClient.js', () => ({
  fetchImageFromURL: (...args: Parameters<typeof mockFetchImageFromURL>) => mockFetchImageFromURL(...args),
}));

jest.mock('../../Shared/compactImageClipboard.js', () => ({
  readCompactImageClipboard: (...args: Parameters<typeof mockReadCompactImageClipboard>) =>
    mockReadCompactImageClipboard(...args),
}));

jest.mock('../../../utilities/web3/chainGateway.js', () => ({
  __esModule: true,
  getAllSessionSlugs: (...args: Parameters<typeof mockGetAllSessionSlugs>) => mockGetAllSessionSlugs(...args),
  getSessionConfigBySlug: (...args: Parameters<typeof mockGetSessionConfigBySlug>) =>
    mockGetSessionConfigBySlug(...args),
}));

jest.mock('../../../utilities/session/sessionCatalog', () => ({
  readKnownSessionCatalog: () => [],
}));

jest.mock('../../../utilities/docLibrary/uploads.js', () => {
  const actual = jest.requireActual<DocUploads>('../../../utilities/docLibrary/uploads.js');
  return {
    __esModule: true,
    ...actual,
    uploadDocLibraryFile: (...args: Parameters<typeof mockUploadDocLibraryFile>) => mockUploadDocLibraryFile(...args),
    uploadDocLibraryUrlRecord: (...args: Parameters<typeof mockUploadDocLibraryUrlRecord>) =>
      mockUploadDocLibraryUrlRecord(...args),
  };
});

import AudioSurveyGenerator from './SurveyGenerator';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';

jest.mock('../../Shared/AudioInput/AudioInput', () => (props: AudioInputProps) => {
  mockAudioInput(props);
  return (
    <textarea
      data-testid="audio-input"
      data-enable-downloads={String(!!props.enableDownloads)}
      placeholder={props.placeholder}
      value={props.value ? String(props.value) : ''}
      onChange={(event) => props.updateFunction?.(event.target.value)}
    />
  );
});

jest.mock('../CreateQuestionsAndSurveys', () => () => <div data-testid="create-questions-and-surveys" />);

jest.mock('../../DocumentLibrary/DocumentLibraryPanel', () => ({
  __esModule: true,
  default: (props: DocumentLibraryPanelProps) => {
    mockDocumentLibraryPanel(props);
    return <div data-testid="mock-document-library-panel" />;
  },
}));

jest.mock('../../DemoViews/CorpusViewer', () => ({
  __esModule: true,
  default: (() => {
    mockCorpusViewerModuleLoadCount += 1;
    return () => {
      mockCorpusViewer();
      return <div data-testid="mock-corpus-viewer" />;
    };
  })(),
}));

export let container: HTMLDivElement | null;
export let root: Root | null;
let previousActEnvironment: boolean | undefined;
export const findGenerateQuestionsButton = () =>
  Array.from(container!.querySelectorAll('button')).find((node) => node.textContent!.includes('Generate Questions'));
export const getPhotoCards = () =>
  Array.from(container!.querySelectorAll<HTMLElement>(`[data-testid="${E2E_TESTIDS.DATABASE_PHOTO_SOURCE_CARD}"]`));
export const getPhotoCardByName = (name: string) => getPhotoCards().find((node) => node.textContent!.includes(name));
export const getPhotoSourceId = (node: Element | null | undefined) => node?.getAttribute('data-ce-source-id') || '';
export const getPhotoAnalysisToggleBySourceId = (sourceId: string) =>
  container!.querySelector<HTMLElement>(
    `[data-testid="${E2E_TESTIDS.DATABASE_PHOTO_SOURCE_ANALYSIS_TOGGLE}"][data-ce-source-id="${sourceId}"]`,
  );
export const getPhotoAnalysisBodyBySourceId = (sourceId: string) =>
  container!.querySelector<HTMLElement>(
    `[data-testid="${E2E_TESTIDS.DATABASE_PHOTO_SOURCE_ANALYSIS_BODY}"][data-ce-source-id="${sourceId}"]`,
  );
export const toggleCheckbox = (element: HTMLElement) => {
  act(() => {
    element.click();
  });
};
export const setInputValue = (selector: string, value: string) => {
  const input = container!.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  const proto =
    input instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setValue = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (!setValue) throw new Error('Expected a native input value setter.');
  act(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
export const setAudioInputValue = (value: string) => {
  setInputValue('textarea[data-testid="audio-input"]', value);
};
export const addAdditionalUrl = async (value = 'https://example.com/article') => {
  setInputValue('input[placeholder="Add URL"]', value);
  const addUrlButton = container!.querySelector('button[title="Add URL"]')!;
  await act(async () => {
    addUrlButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};
export const addAdditionalFile = (file = new File(['file-source'], 'notes.txt', { type: 'text/plain' })) => {
  const fileInput = container!.querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_IMAGE_FILE_INPUT}"]`);
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [file],
  });
  act(() => {
    fileInput!.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return file;
};
export const addAdditionalPhoto = (
  files: File | File[] = [new File(['photo-source'], 'memo.png', { type: 'image/png' })],
) => {
  const normalizedFiles = Array.isArray(files) ? files : [files];
  const fileInput = container!.querySelector(`[data-testid="${E2E_TESTIDS.DATABASE_IMAGE_FILE_INPUT}"]`);
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: normalizedFiles,
  });
  act(() => {
    fileInput!.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return normalizedFiles;
};
export const renderSubject = async (node: React.ReactNode) => {
  await act(async () => {
    root!.render(node);
  });
};
export const makeSessionConfig = ({
  slug = 'edge',
  sessionName = 'Edge Session',
  sessionIdHex = `0x${'2'.repeat(32)}`,
  sessionId = '',
  corsWorkerUrl = '',
  lit = undefined,
  docUploadsGate = {
    lookupStatus: 'ok',
    sbtAddresses: ['0x00000000000000000000000000000000000000aa'],
    chainId: 84532,
    mode: 0,
  },
}: {
  slug?: string;
  sessionName?: string;
  sessionIdHex?: string;
  sessionId?: string;
  corsWorkerUrl?: string;
  lit?: Record<string, unknown>;
  docUploadsGate?: { lookupStatus: string; sbtAddresses: string[]; chainId: number; mode: number } | null;
} = {}) => ({
  slug,
  sessionName,
  ...(corsWorkerUrl ? { corsWorkerUrl } : {}),
  ...(lit ? { lit } : {}),
  __registry: {
    ...(sessionId ? { sessionId } : {}),
    ...(sessionIdHex ? { sessionIdHex } : {}),
    gatesByResource: {
      ...(docUploadsGate ? { docUploads: docUploadsGate } : {}),
    },
  },
});
export const buildAiQuestions = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    prompt: `Generated question ${index + 1}?`,
    questionType: 'binary',
    tags: ['generated'],
  }));

export const getMockCorpusViewerModuleLoadCount = () => mockCorpusViewerModuleLoadCount;

export const setupAudioSurveyGeneratorTestLifecycle = () => {
  beforeAll(() => {
    previousActEnvironment = testGlobal.IS_REACT_ACT_ENVIRONMENT;
    testGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: jest.fn((file?: File) => {
        previewUrlCounter += 1;
        return `blob:audio-survey-${previewUrlCounter}-${file?.name || 'preview'}`;
      }),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: jest.fn(),
    });
  });

  beforeEach(() => {
    previewUrlCounter = 0;
    jest.mocked(URL.createObjectURL).mockClear();
    jest.mocked(URL.revokeObjectURL).mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.__litHooks = {
      saveKey: jest.fn(async () => ({ ciphertext: 'ciphertext', dataToEncryptHash: 'hash' })),
      getKey: jest.fn(async () => new Uint8Array(32).fill(7)),
    };
    mockCallAI.mockReset();
    mockProcessAdditionalSources.mockReset();
    mockFetchContentFromURL.mockReset();
    mockAnalyzePhotoForQuestionGeneration.mockReset();
    mockGetAllSessionSlugs.mockReset();
    mockGetSessionConfigBySlug.mockReset();
    mockDocumentLibraryPanel.mockReset();
    mockCorpusViewer.mockReset();
    mockAudioInput.mockReset();
    mockUploadDocLibraryFile.mockReset();
    mockUploadDocLibraryUrlRecord.mockReset();
    mockFetchImageFromURL.mockReset();
    mockReadCompactImageClipboard.mockReset();
    mockGetAllSessionSlugs.mockReturnValue(['edge', 'rxc']);
    mockGetSessionConfigBySlug.mockImplementation((slug) => {
      const normalized = String(slug || '');
      if (normalized === 'edge') {
        return makeSessionConfig({
          slug: 'edge',
          sessionName: 'Edge Session',
          sessionIdHex: `0x${'2'.repeat(32)}`,
        });
      }
      if (normalized === 'rxc') {
        return makeSessionConfig({
          slug: 'rxc',
          sessionName: 'Debate Session',
          sessionIdHex: `0x${'3'.repeat(32)}`,
        });
      }
      return {};
    });
    mockUploadDocLibraryUrlRecord.mockResolvedValue({
      txId: 'A'.repeat(43),
      url: `https://example.com/${'A'.repeat(43)}`,
      storage: 'lit-arweave',
      kind: 'link',
      tagMap: {},
      data: { size: null, type: 'application/json' },
    });
    mockUploadDocLibraryFile.mockResolvedValue({
      txId: 'B'.repeat(43),
      url: `https://example.com/${'B'.repeat(43)}`,
      storage: 'lit-arweave',
      kind: 'file',
      tagMap: {},
      data: { size: null, type: 'application/json' },
    });
    mockFetchImageFromURL.mockRejectedValue(new Error('Invalid image type'));
    mockReadCompactImageClipboard.mockResolvedValue({ error: 'Clipboard does not contain a supported image or URL.' });
  });

  afterEach(() => {
    delete window.__litHooks;
    delete window.litHooks;
    if (root) {
      const mountedRoot = root;
      act(() => {
        mountedRoot.unmount();
      });
      root = null;
    }
    container!.remove();
    container = null;
  });

  afterAll(() => {
    if (typeof originalCreateObjectURL === 'function') {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: originalCreateObjectURL,
      });
    } else {
      Reflect.deleteProperty(URL, 'createObjectURL');
    }
    if (typeof originalRevokeObjectURL === 'function') {
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: originalRevokeObjectURL,
      });
    } else {
      Reflect.deleteProperty(URL, 'revokeObjectURL');
    }
    if (typeof previousActEnvironment === 'undefined') {
      delete testGlobal.IS_REACT_ACT_ENVIRONMENT;
      return;
    }
    testGlobal.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  });
};

export {
  React,
  act,
  AudioSurveyGenerator,
  E2E_TESTIDS,
  mockCallAI,
  mockProcessAdditionalSources,
  mockFetchContentFromURL,
  mockAnalyzePhotoForQuestionGeneration,
  mockGetAllSessionSlugs,
  mockGetSessionConfigBySlug,
  mockDocumentLibraryPanel,
  mockCorpusViewer,
  mockAudioInput,
  mockUploadDocLibraryFile,
  mockUploadDocLibraryUrlRecord,
  mockFetchImageFromURL,
  mockReadCompactImageClipboard,
};
