import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QuestionFilter } from './QuestionFilter';
import { serializeFilterState } from '../../utilities/survey/filterStateUtils';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';

const mockSbtFilter = jest.fn((_props: any) => null);
jest.mock('../SBTs/SBTFilter', () => (props: any) => mockSbtFilter(props));
jest.mock('../Shared/AudioInput/AudioInput', () => () => null);
jest.mock('./WorkerGroupResultsFilterControls', () => () => null);

const group = {
  sessionId: '0x' + '1'.repeat(64),
  sessionSlug: 'filter-fixture',
  workerUrl: 'https://worker.example.test',
  creatorInclude: [],
  creatorExclude: [],
  responderExclude: [],
  responderInclude: [{ groupId: 'workshop', label: 'Workshop' }],
};
const savedState = { workerGroupFilter: group, topQuestions: { count: 1, by: 'responses' } };
const token = serializeFilterState(savedState);
const config = {
  slug: 'filter-fixture',
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
};

describe.each([true, false])('saved-filter loader, inline=%s', (resultsMode) => {
  it.each(['empty', 'cleared', 'active'].flatMap((state) => ['token', 'URL'].map((format) => ({ state, format }))))(
    'loads a $format with $state filters and restores Group and Top 1',
    async ({ state, format }) => {
      const onFilterStateChange = jest.fn();
      render(
        <QuestionFilter
          resultsMode={resultsMode}
          filterModalOpen
          sessionConfig={config}
          sessionSlug="filter-fixture"
          enableLocalStorage={false}
          toggleFilterModal={() => {}}
          filterState={state === 'empty' ? {} : { questionTypes: ['binary'] }}
          questions={[{ id: 'q1', type: 'binary', prompt: 'Fixture question' }]}
          questionResponses={{}}
          isQuestionCacheReady
          isSBTCacheReady
          onFilterStateChange={onFilterStateChange}
        />,
      );
      if (state !== 'empty') await screen.findByRole('button', { name: 'Remove filter: binary' });
      if (state === 'cleared') {
        fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
        await waitFor(() =>
          expect(screen.queryByRole('button', { name: 'Remove filter: binary' })).not.toBeInTheDocument(),
        );
      }
      fireEvent.click(screen.getByRole('button', { name: 'Load', expanded: false }));
      const input = screen.getByPlaceholderText('Load filter from URL/string...');
      fireEvent.change(input, {
        target: { value: format === 'token' ? token : `https://example.test/session/filter-fixture?filter=${token}` },
      });
      fireEvent.click(within(input.parentElement as HTMLElement).getByRole('button', { name: 'Load' }));
      expect(await screen.findByRole('button', { name: 'Remove filter: Top 1 by # responses' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove filter: Responder include: Workshop' })).toBeInTheDocument();
      expect(onFilterStateChange).toHaveBeenLastCalledWith(expect.objectContaining(savedState));
    },
  );
});

it('applies the question filter and responder selection together, including same-size edits and clearing', async () => {
  const questions = [
    { id: 'q1', type: 'binary', prompt: 'First' },
    { id: 'q2', type: 'freeform', prompt: 'Second' },
  ];
  const onFilter = jest.fn();
  render(
    <QuestionFilter
      resultsMode
      creatorAndResponderMode
      questionResponsesNonce={7}
      filterModalOpen
      sessionConfig={{
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
      }}
      network={{ id: 11155420 }}
      enableLocalStorage={false}
      toggleFilterModal={() => {}}
      filterState={{ questionTypes: ['binary'] }}
      questions={questions}
      questionResponses={{}}
      isQuestionCacheReady
      isSBTCacheReady
      onFilter={onFilter}
    />,
  );
  await waitFor(() => expect(mockSbtFilter).toHaveBeenCalled());
  expect(mockSbtFilter.mock.calls.at(-1)?.[0].questionResponsesNonce).toBe(7);
  const apply = mockSbtFilter.mock.calls.at(-1)?.[0].onFilter;
  const selection = { selectedSBTGroupsResponder: [{ address: '0x' + 'a'.repeat(40) }] };
  for (const value of ['Agree', 'Unsure']) {
    const q1 = [{ responder: '0x1', response: { answer: { value } } }];
    const payload = { filteredQuestions: questions, filteredResponsesByQuestion: { q1, q2: [] } };
    onFilter.mockClear();
    act(() => apply(payload, selection));
    expect(onFilter).toHaveBeenCalledTimes(1);
    expect(onFilter.mock.calls[0][0]).toMatchObject({
      filteredQuestions: [{ id: 'q1' }],
      filteredResponsesByQuestion: { q1 },
    });
  }
  act(() => apply(questions, {}));
  expect(onFilter.mock.calls.at(-1)?.[0]).toEqual([expect.objectContaining({ id: 'q1' })]);
});
