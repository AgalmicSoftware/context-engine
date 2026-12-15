import React from 'react';
import { Button, Label } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faFilter, faTimes } from '@fortawesome/free-solid-svg-icons';

import SBTFilter from '../SBTs/SBTFilter';
import { buildSbtFilterStateSignature, hasActiveSbtFilterState } from '../SBTs/sbtFilterSelectionHelpers';
import QuestionFilter from './QuestionFilter';
import type { QuestionFilterHandle } from './QuestionFilter';
import SurveyResultsExportControls from './SurveyResultsExportControls';
import type {
  SurveyResultsCacheFilterInput,
  SurveyResultsCacheFilterState,
} from './surveyResultsCacheControllerSnapshot';
import { tr } from '../../utilities/i18n/translate';

type SurveyResultsQuestionFilterCallback = (
  filteredQuestionsOrCombined: unknown,
  filterState: SurveyResultsCacheFilterState,
) => void;
type SurveyResultsSbtFilterCallback = (filteredResponses: unknown, sbtFilterState?: unknown) => void;

type SurveyResultsFilterExportControlsCacheProps = Pick<
  SurveyResultsCacheFilterInput,
  | 'activeSessionSlug'
  | 'currentSurveyIdForUrl'
  | 'currentViewModeForUrl'
  | 'filterState'
  | 'isQuestionCacheReady'
  | 'isSBTCacheReady'
  | 'questionResponsesNonce'
  | 'questionsCacheNonce'
  | 'sbtCacheRevision'
  | 'showQuestionFilter'
  | 'storageKeyPrefix'
>;

type SurveyResultsFilterExportControlsProps = SurveyResultsFilterExportControlsCacheProps & {
  aggregateQuestionResponses: unknown;
  defaultTags?: unknown;
  ensureLightSbtUniverse?: unknown;
  exportControlsDisplay: {
    exportAreaOpen?: boolean;
    exportOptions: readonly { label: string; value: string }[];
    exportTypeLabel?: string;
  };
  /** A Worker group filter is chosen and its members aren't known: still loading, or the load failed. */
  groupMembersPending?: boolean;
  isFilterActive: boolean;
  network?: unknown;
  onClearFilters: React.MouseEventHandler<HTMLElement>;
  onDownload: () => void;
  onExportHtmlReport: () => void;
  onExportTypeChange: (value: string) => void;
  onFilterActivityChange: (active: unknown) => void;
  onQuestionFilter: SurveyResultsQuestionFilterCallback;
  onQuestionFilterCountUpdate: (count: unknown) => void;
  onSbtFilter: SurveyResultsSbtFilterCallback;
  onSetFilterLoading: (loading: unknown) => void;
  onToggleExportArea: () => void;
  onToggleQuestionFilter: () => void;
  provider?: unknown;
  questionFilterQuestions: unknown;
  workerGroupAllowedQuestionIds?: unknown;
  questionFilterRef: React.Ref<QuestionFilterHandle>;
  questionResponses: unknown;
  responses: unknown;
  sessionConfig?: unknown;
  sessionSlug?: unknown;
  styleMap: Record<string, string>;
  surveyViewMode: unknown;
  viewMode: unknown;
};

export const renderSurveyResultsFilterExportControls = (props: SurveyResultsFilterExportControlsProps) => (
  <FilterExportControls
    key={JSON.stringify([props.viewMode, props.sessionSlug ?? props.activeSessionSlug, props.currentSurveyIdForUrl])}
    {...props}
  />
);

const FilterExportControls = (props: SurveyResultsFilterExportControlsProps) => {
  const [lookupPending, setHolderLookupPending] = React.useState(false);
  const [resolvedSelection, setResolvedSelection] = React.useState('');
  const aiOverrideActive =
    props.viewMode === 'questions' &&
    typeof props.filterState?.aiFilter === 'string' &&
    props.filterState.aiFilter.trim() !== '' &&
    props.filterState?.aiCombine !== true;
  const sbtFilter = aiOverrideActive ? null : props.filterState.sbtFilter;
  const currentSelection = hasActiveSbtFilterState(sbtFilter) ? buildSbtFilterStateSignature(sbtFilter) : '';
  // Discard a previous selection on external changes, even when switching back to it later.
  React.useLayoutEffect(() => {
    if (resolvedSelection && resolvedSelection !== currentSelection) setResolvedSelection('');
  }, [currentSelection, resolvedSelection]);
  // Saved selections must wait from the very first render, before the lazy Questions filter mounts. So does a
  // Worker group filter whose members aren't known: until they are, the page shows no rows, and an export
  // would be an empty file that looks like a result.
  const holderLookupPending =
    !!props.groupMembersPending ||
    lookupPending ||
    (!!currentSelection && (!props.isQuestionCacheReady || resolvedSelection !== currentSelection));
  return renderControls({
    ...props,
    holderLookupPending,
    setHolderLookupPending,
    onSbtFilter: (...args) => {
      setResolvedSelection(buildSbtFilterStateSignature(args[1]));
      props.onSbtFilter(...args);
    },
    onQuestionFilter: (...args) => {
      const [payload, filterState] = args;
      // A question-only callback cannot prove which responders were selected.
      const { filteredQuestions, filteredResponsesByQuestion } = (payload || {}) as {
        filteredQuestions?: unknown;
        filteredResponsesByQuestion?: unknown;
      };
      const combined =
        Array.isArray(filteredQuestions) &&
        filteredResponsesByQuestion &&
        typeof filteredResponsesByQuestion === 'object' &&
        !Array.isArray(filteredResponsesByQuestion);
      setResolvedSelection(combined ? buildSbtFilterStateSignature(filterState?.sbtFilter) : '');
      props.onQuestionFilter(...args);
    },
  });
};

const renderControls = ({
  holderLookupPending,
  setHolderLookupPending,
  activeSessionSlug,
  aggregateQuestionResponses,
  currentSurveyIdForUrl,
  currentViewModeForUrl,
  defaultTags,
  ensureLightSbtUniverse,
  exportControlsDisplay,
  filterState,
  isFilterActive,
  isQuestionCacheReady,
  isSBTCacheReady,
  network,
  onClearFilters,
  onDownload,
  onExportHtmlReport,
  onExportTypeChange,
  onFilterActivityChange,
  onQuestionFilter,
  onQuestionFilterCountUpdate,
  onSbtFilter,
  onSetFilterLoading,
  onToggleExportArea,
  onToggleQuestionFilter,
  provider,
  questionFilterQuestions,
  workerGroupAllowedQuestionIds,
  questionFilterRef,
  questionResponses,
  questionResponsesNonce,
  questionsCacheNonce,
  responses,
  sbtCacheRevision,
  sessionConfig,
  sessionSlug,
  showQuestionFilter,
  storageKeyPrefix,
  styleMap,
  surveyViewMode,
  viewMode,
}: SurveyResultsFilterExportControlsProps & {
  holderLookupPending: boolean;
  setHolderLookupPending: (pending: boolean) => void;
}): React.ReactElement => (
  <>
    <div className={styleMap.exportAndFilterContainer}>
      <div className={styleMap.filterBox}>
        {viewMode === 'survey' && surveyViewMode === 'individuals' && (
          <Label className={styleMap.filterBoxLabel}>{/* Filter (Survey Individuals): */}</Label>
        )}
        {viewMode === 'survey' && surveyViewMode === 'aggregate' && (
          <Label className={styleMap.filterBoxLabel}>{/* Filter (Survey Aggregate): */}</Label>
        )}
        {viewMode === 'questions' && (
          <Label className={styleMap.filterBoxLabel}>{/* Filter Questions & Responses: */}</Label>
        )}

        {viewMode === 'survey' && (
          <SBTFilter
            items={surveyViewMode === 'individuals' ? responses : aggregateQuestionResponses}
            mode="responder"
            provider={provider}
            network={network}
            onFilter={onSbtFilter}
            setHolderLookupPending={setHolderLookupPending}
            setFilterLoading={onSetFilterLoading}
            autoExpand={false}
            buttonSurface="light"
            hideLoadingOverlay={true}
            externalSBTFilterState={filterState.sbtFilter}
            isQuestionCacheReady={isQuestionCacheReady}
            // Survey Results discards responder callbacks until the question cache is ready.
            isSBTCacheReady={isSBTCacheReady && isQuestionCacheReady}
            sbtCacheRevision={sbtCacheRevision}
            sessionSlug={sessionSlug ?? activeSessionSlug}
            activeSessionSlug={activeSessionSlug}
            sessionConfig={sessionConfig}
            ensureLightSbtUniverse={ensureLightSbtUniverse}
          />
        )}
        {viewMode === 'questions' && (
          <>
            <Button className={styleMap.questionFilterButton} onClick={onToggleQuestionFilter}>
              {tr('Filter')}
              <FontAwesomeIcon icon={faFilter} className={styleMap.questionFilterIcon} />
              {isFilterActive && (
                <span className={styleMap.clearFilterIcon} onClick={onClearFilters}>
                  <FontAwesomeIcon icon={faTimes} />
                </span>
              )}
            </Button>

            <QuestionFilter
              ref={questionFilterRef}
              onFilterActivityChange={onFilterActivityChange}
              resultsMode={true}
              filterModalOpen={showQuestionFilter}
              toggleFilterModal={onToggleQuestionFilter}
              questions={questionFilterQuestions}
              workerGroupAllowedQuestionIds={workerGroupAllowedQuestionIds}
              questionResponses={questionResponses}
              provider={provider}
              network={network}
              onFilter={onQuestionFilter}
              onCountUpdate={onQuestionFilterCountUpdate}
              filterState={filterState}
              setFilterLoading={onSetFilterLoading}
              setHolderLookupPending={setHolderLookupPending}
              creatorAndResponderMode={true}
              currentViewModeForUrl={currentViewModeForUrl}
              currentSurveyIdForUrl={currentSurveyIdForUrl}
              questionResponsesNonce={questionResponsesNonce}
              questionsCacheNonce={questionsCacheNonce}
              isQuestionCacheReady={isQuestionCacheReady}
              isSBTCacheReady={isSBTCacheReady}
              sbtCacheRevision={sbtCacheRevision}
              defaultTags={defaultTags}
              activeSessionSlug={activeSessionSlug}
              sessionSlug={sessionSlug ?? activeSessionSlug}
              sessionConfig={sessionConfig}
              ensureLightSbtUniverse={ensureLightSbtUniverse}
              storageKeyPrefix={storageKeyPrefix}
            />
          </>
        )}
      </div>

      {!holderLookupPending && (
        <SurveyResultsExportControls
          exportAreaOpen={exportControlsDisplay.exportAreaOpen}
          exportOptions={exportControlsDisplay.exportOptions}
          exportTypeLabel={exportControlsDisplay.exportTypeLabel}
          onDownload={onDownload}
          onExportHtmlReport={onExportHtmlReport}
          onExportTypeChange={onExportTypeChange}
          onToggleExportArea={onToggleExportArea}
          styleMap={styleMap}
        />
      )}
    </div>
  </>
);
