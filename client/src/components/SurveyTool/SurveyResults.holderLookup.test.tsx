import React from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import contractScripts from '../../utilities/web3/chainGateway';
import { downloadSessionResultsHtmlReport } from '../../utilities/sessionResultsExport';
import {
  OP_NETWORK,
  RESPONDER_ONE,
  RESPONDER_TWO,
  SURVEY_ID,
  WALLET_ACCOUNT,
  cacheStore,
  cacheStoreKey,
  clickExportDownload,
  createDeferred,
  getDownloadReportButton,
  installBrowserDownloadCapture,
  mountSurveyResults,
  openExportArea,
  openHtmlReportModal,
  readBlobText,
  resetSurveyResultsExportControlsHarness,
  seedQuestionsCache,
  selectExportType,
} from './SurveyResults.exportControlsHarness';

jest.mock(
  '../SBTs/SBTSelector',
  () =>
    ({ selectedSBTs, onRemoveSBT }: { selectedSBTs?: { address: string }[]; onRemoveSBT: (address: string) => void }) =>
      selectedSBTs?.length ? (
        <button type="button" onClick={() => onRemoveSBT(selectedSBTs[0].address)}>
          Remove exclusion
        </button>
      ) : null,
);
jest.mock('../Shared/AudioInput/AudioInput', () => () => null);
jest.mock('../PolisReport/PolisReport', () => () => null);
jest.mock('./SingleQuestionResponse', () => () => null);
jest.mock('../../utilities/sessionResultsExport', () => ({
  ...jest.requireActual<typeof import('../../utilities/sessionResultsExport')>('../../utilities/sessionResultsExport'),
  downloadSessionResultsHtmlReport: jest.fn(),
  downloadSessionResultsPdfReport: jest.fn(),
}));
jest.mock('../../utilities/ai/aiClient.js', () => ({ callAI: jest.fn() }));
// The Group filter's members as the Worker would give them: none chosen, unless a test says otherwise.
const NO_GROUP_FILTER = { active: false, status: 'ready', message: '', selection: null, members: {} };
const mockGroupFilter = { cohort: NO_GROUP_FILTER as Record<string, unknown>, refresh: jest.fn() };
jest.mock('../../domains/worker/useWorkerGroupResultsFilter', () => ({
  useWorkerGroupResultsFilter: () => ({
    ...mockGroupFilter,
    groups: [],
    remembered: false,
    scope: null,
    enabled: true,
  }),
}));

const slug = 'holder-test';
const selection = {
  excludedSBTGroupsResponder: [{ address: '0x' + 'a'.repeat(40), sessionSlug: slug, chainId: OP_NETWORK.id }],
};
const answer = (value: string) => ({ questionID: 'q1', type: 'freeform', answer: { value } });
const responses = { [RESPONDER_ONE]: answer('Excluded text'), [RESPONDER_TWO]: answer('Retained text') };
const download = async () => {
  openExportArea();
  selectExportType('JSON: Questions + Responses');
  const capture = installBrowserDownloadCapture();
  try {
    clickExportDownload();
    expect(capture.blobs).toHaveLength(1);
  } finally {
    capture.restore();
  }
  return JSON.parse(await readBlobText(capture.blobs[0]));
};

describe('Results with a saved holder exclusion', () => {
  beforeEach(() => {
    resetSurveyResultsExportControlsHarness();
    mockGroupFilter.cohort = NO_GROUP_FILTER;
    seedQuestionsCache({
      slug,
      questions: { q1: { id: 'q1', type: 'freeform', prompt: 'Comment?' } },
      questionResponses: { q1: responses },
    });
    cacheStore.set(cacheStoreKey('surveysCache', slug), {
      [OP_NETWORK.id]: {
        surveys: { [SURVEY_ID]: { questionIDs: ['q1'], title: 'Survey' } },
        surveyResponses: {
          [SURVEY_ID]: Object.fromEntries(
            Object.entries(responses).map(([address, row]) => [address, { responses: [row] }]),
          ),
        },
      },
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(['questions', 'survey'] as const)(
    'withholds %s exports through lazy mount, failure and retry',
    async (viewMode) => {
      const request = createDeferred<Awaited<ReturnType<typeof contractScripts.getSbtMintBurnCountsByAddress>>>();
      const scan = jest
        .spyOn(contractScripts, 'getSbtMintBurnCountsByAddress')
        .mockReturnValueOnce(request.promise)
        .mockResolvedValue({ ok: true, mintedCountByAddress: { [RESPONDER_ONE]: 1 }, burnedCountByAddress: {} });
      mountSurveyResults({
        network: OP_NETWORK,
        account: WALLET_ACCOUNT,
        loginComplete: true,
        sessionSlug: slug,
        sessionConfig: {
          slug,
          networkChainId: OP_NETWORK.id,
          __registry: { chainId: OP_NETWORK.id, sessionIdHex: '0x00112233445566778899aabbccddeeff' },
        },
        viewMode,
        surveyId: viewMode === 'survey' ? SURVEY_ID : '',
        filterState: { sbtFilter: selection },
      });
      const blocked = () => {
        expect(screen.queryByRole('button', { name: 'Export Data' })).toBeNull();
        expect(screen.queryByTestId('ce-surveyresults-export-html-report')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
      };
      blocked();
      await waitFor(() => expect(scan).toHaveBeenCalled());
      blocked();
      await act(async () => {
        request.reject(new Error('Temporarily unavailable'));
      });
      expect(await screen.findByText(/Could not check badge holders/)).toBeInTheDocument();
      blocked();
      if (viewMode === 'questions') {
        fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
        fireEvent.click(screen.getByTestId('ce-question-filter-section-sbt'));
      }
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await screen.findByRole('button', { name: 'Export Data' });
      const filtered = await download();
      expect(filtered.filteredQuestionResponses.q1.map((row: { responder: string }) => row.responder)).toEqual([
        RESPONDER_TWO,
      ]);
      await openHtmlReportModal();
      fireEvent.click(getDownloadReportButton());
      await waitFor(() => expect(downloadSessionResultsHtmlReport).toHaveBeenCalledTimes(1));
      const html = jest.mocked(downloadSessionResultsHtmlReport).mock.calls[0][0];
      expect(html).toContain('Retained text');
      expect(html).not.toContain('Excluded text');
      if (viewMode === 'survey') fireEvent.click(await screen.findByRole('button', { name: 'Filter' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Remove exclusion' }));
      await waitFor(() =>
        expect(document.querySelector('.filterSummaryText')).not.toHaveTextContent(/Responses: 2.*Filtered: 1/),
      );
      const cleared = await download();
      expect(cleared.filteredQuestionResponses.q1).toHaveLength(2);
    },
  );
  // A Worker group's members come from the session's Worker. Until they are known the page shows no rows,
  // and an export then would be a file with none in it that reads as a result.
  it('withholds exports while a Group filter’s members load or can’t be read, then exports that Group’s rows', async () => {
    const scope = {
      sessionId: '0x00112233445566778899aabbccddeeff',
      sessionSlug: slug,
      workerUrl: 'https://worker.example',
    };
    const pending = (status: 'loading' | 'error', message: string) => ({
      active: true,
      status,
      message,
      selection: null,
      members: {},
    });
    mockGroupFilter.cohort = pending('loading', 'Loading Group members…');
    const view = mountSurveyResults({
      network: OP_NETWORK,
      account: WALLET_ACCOUNT,
      loginComplete: true,
      sessionSlug: slug,
    });
    const again = () => act(() => view.rerenderSurveyResults({}));
    const blocked = () => {
      expect(screen.queryByRole('button', { name: 'Export Data' })).toBeNull();
      expect(screen.queryByTestId('ce-surveyresults-export-html-report')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    };
    expect(screen.getAllByText('Loading Group members…').length).toBeGreaterThan(0);
    blocked();
    mockGroupFilter.cohort = pending('error', 'Group members could not be loaded. Retry or clear the Group filter.');
    again();
    expect(screen.getByRole('button', { name: 'Retry Group filter' })).toBeInTheDocument();
    blocked();
    mockGroupFilter.cohort = {
      active: true,
      status: 'ready',
      message: '',
      selection: {
        ...scope,
        creatorInclude: [],
        creatorExclude: [],
        responderInclude: [{ groupId: 'table-1', label: 'Table 1' }],
        responderExclude: [],
      },
      members: { 'table-1': new Set([RESPONDER_TWO]) },
    };
    again();
    await screen.findByRole('button', { name: 'Export Data' });
    const filtered = await download();
    expect(filtered.filteredQuestionResponses.q1.map((row: { responder: string }) => row.responder)).toEqual([
      RESPONDER_TWO,
    ]);
    // The report dialog closes with the members: one opened before they went can't download either.
    await openHtmlReportModal();
    mockGroupFilter.cohort = pending('loading', 'Loading Group members…');
    again();
    blocked();
  });
});
