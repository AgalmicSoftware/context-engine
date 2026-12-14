import React from 'react';
import { hasActiveSbtFilterState } from '../SBTs/sbtFilterSelectionHelpers';
import { Button, FormGroup, Input, Label } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBookmark,
  faCheck,
  faChevronDown,
  faClipboard,
  faFilter,
  faFolderOpen,
  faQuestionCircle,
  faRobot,
  faSpinner,
  faStar,
  faTimes,
} from '@fortawesome/free-solid-svg-icons';

import AudioInput from '../Shared/AudioInput/AudioInput';
import CETooltip from '../Shared/CETooltip';
import LazyFallback from '../Shared/LazyFallback';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { lazyWithRetry } from '../../utilities/ui/lazyImportRetry.js';
import {
  QUESTION_FILTER_DISABLED_TEXT_SPACING_STYLE,
  QUESTION_FILTER_SBT_SPINNER_STYLE,
  buildQuestionFilterAiCombineRowClassName,
  buildQuestionFilterSectionIconClassName,
  buildQuestionFilterTagBubbleClassName,
  buildQuestionFilterTypeButtonClassName,
  buildQuestionFilterTypePillClassName,
  resolveQuestionFilterSectionBodyStyle,
  resolveQuestionFilterSectionHeaderStyle,
} from './questionFilterDisplayHelpers';

import QuadraticTypePreview from './QuadraticTypePreview';
import styles from './QuestionFilter.module.scss';
import { tr } from '../../utilities/i18n/translate';
import { trRich } from '../../utilities/i18n/translateRich';

// Only on-chain SBT sessions render this (shouldEnableQuestionFilterSbt), so Hosted pages skip its SBT code.
const SBTFilter = lazyWithRetry(() => import('../SBTs/SBTFilter'));

type FilterSummaryItem = {
  label: string;
  onRemove: () => void;
  type: string;
};

type FilterInputChangeEvent = {
  target: {
    value: unknown;
  };
};

type CollapsibleSectionProps = {
  title: React.ReactNode;
  sectionKey: string;
  icon: React.ComponentProps<typeof FontAwesomeIcon>['icon'];
  content: React.ReactNode;
  expandedSections: Record<string, unknown>;
  onToggleSection: (section: string) => void;
  disabled?: boolean;
  headerTestId?: string;
};

export function QuestionFilterCollapsibleSection({
  title,
  sectionKey,
  icon,
  content,
  expandedSections,
  onToggleSection,
  disabled = false,
  headerTestId = '',
}: CollapsibleSectionProps): JSX.Element {
  const isOpen = !!expandedSections[sectionKey];
  const clickable = !disabled;

  return (
    <div className={styles.filterSection}>
      <div
        className={styles.sectionHeader}
        data-testid={headerTestId || undefined}
        onClick={() => {
          if (clickable) {
            onToggleSection(sectionKey);
          }
        }}
        style={resolveQuestionFilterSectionHeaderStyle({ clickable, disabled })}
      >
        <h3>
          <FontAwesomeIcon icon={icon} className="me-2" />
          {title}
        </h3>
        <FontAwesomeIcon icon={faChevronDown} className={buildQuestionFilterSectionIconClassName(styles, isOpen)} />
      </div>
      <div style={resolveQuestionFilterSectionBodyStyle(isOpen, disabled)}>
        <div className={styles.sectionContent}>{content}</div>
      </div>
    </div>
  );
}

type TopQuestionsSectionProps = {
  expandedSections: Record<string, unknown>;
  pendingShowTopQuestions: boolean;
  pendingShowTopQuestionsByResponses: boolean;
  pendingTopQuestionsCount: string | number | readonly string[] | undefined;
  onToggleSection: (section: string) => void;
  onToggleShowTopQuestions: (byResponses?: boolean) => void;
  onTopQuestionsCountChange: (value: unknown) => void;
};

export function QuestionFilterTopQuestionsSection({
  expandedSections,
  pendingShowTopQuestions,
  pendingShowTopQuestionsByResponses,
  pendingTopQuestionsCount,
  onToggleSection,
  onToggleShowTopQuestions,
  onTopQuestionsCountChange,
}: TopQuestionsSectionProps): JSX.Element {
  const countDisabled = !pendingShowTopQuestions && !pendingShowTopQuestionsByResponses;
  const countInput = (
    <Input
      type="number"
      min="1"
      value={pendingTopQuestionsCount}
      onChange={(event: React.ChangeEvent<HTMLInputElement>) => onTopQuestionsCountChange(event.target.value)}
      disabled={countDisabled}
      id={styles.topQuestionsCountInput}
    />
  );

  return (
    <QuestionFilterCollapsibleSection
      title={tr('Most Popular')}
      sectionKey="popular"
      icon={faStar}
      expandedSections={expandedSections}
      onToggleSection={onToggleSection}
      content={
        <div>
          <FormGroup>
            <Label className={styles.filterOption}>
              <Input
                type="checkbox"
                checked={pendingShowTopQuestions}
                onChange={() => onToggleShowTopQuestions(false)}
                disabled={false}
              />
              {trRich('Show top{countInput}questions (by total importance)', { countInput })}
            </Label>
          </FormGroup>

          <FormGroup>
            <Label className={styles.filterOption}>
              <Input
                type="checkbox"
                checked={pendingShowTopQuestionsByResponses}
                onChange={() => onToggleShowTopQuestions(true)}
              />
              {trRich('Show top{countInput}questions (by # of responses)', { countInput })}
            </Label>
          </FormGroup>
          {(pendingShowTopQuestions || pendingShowTopQuestionsByResponses) && (
            <small className="text-muted">{tr('This overrides other filters (type, tag, etc.)')}</small>
          )}
        </div>
      }
    />
  );
}

type TagsSectionProps = {
  allTagsCount: number;
  disabled: boolean;
  disabledReason: string;
  expandedSections: Record<string, unknown>;
  onTagSelection: (tag: string) => void;
  onToggleSection: (section: string) => void;
  onToggleShowAllTags: () => void;
  selectedTags: string[];
  showAllTags: boolean;
  tagsToDisplay: string[];
  tooltipId: string;
};

export function QuestionFilterTagsSection({
  allTagsCount,
  disabled,
  disabledReason,
  expandedSections,
  onTagSelection,
  onToggleSection,
  onToggleShowAllTags,
  selectedTags,
  showAllTags,
  tagsToDisplay,
  tooltipId,
}: TagsSectionProps): JSX.Element {
  return (
    <QuestionFilterCollapsibleSection
      title={
        <>
          {tr('Tags')}
          <FontAwesomeIcon
            icon={faQuestionCircle}
            className={styles.tooltip}
            id={tooltipId}
            onClick={(event: React.MouseEvent<SVGSVGElement>) => event.stopPropagation()}
          />
          <CETooltip placement="right" trigger="hover focus click" target={tooltipId} className={styles.tooltipBubble}>
            {tr(
              'Tags are for user filtering/search. Session default tag suggestions are fed into the AI tagger and do not hide questions.',
            )}
          </CETooltip>
        </>
      }
      sectionKey="tags"
      headerTestId={E2E_TESTIDS.QUESTION_FILTER_SECTION_TAGS}
      icon={faFilter}
      expandedSections={expandedSections}
      onToggleSection={onToggleSection}
      disabled={disabled}
      content={
        disabled ? (
          <p className={styles.disabledText}>{disabledReason}</p>
        ) : tagsToDisplay.length ? (
          <>
            <div className={styles.tagsContainer}>
              {tagsToDisplay.map((tag) => {
                const isSelected = selectedTags.includes(tag);
                return (
                  <button
                    type="button"
                    key={tag}
                    className={buildQuestionFilterTagBubbleClassName(styles, isSelected)}
                    aria-pressed={isSelected}
                    onClick={() => onTagSelection(tag)}
                    data-testid={E2E_TESTIDS.QUESTION_FILTER_TAG}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
            {allTagsCount > 10 && (
              <Button
                color="link"
                onClick={onToggleShowAllTags}
                className={styles.showMoreTagsButton}
                data-testid={E2E_TESTIDS.QUESTION_FILTER_TAGS_SHOW_MORE}
              >
                {showAllTags ? tr('Show Less') : tr('Show More')}
              </Button>
            )}
          </>
        ) : (
          <p>{tr('No tags found in current questions.')}</p>
        )
      }
    />
  );
}

type QuestionTypeSectionProps = {
  disabled: boolean;
  expandedSections: Record<string, unknown>;
  onToggleSection: (section: string) => void;
  onTypeSelection: (type: string) => void;
  pendingSelectedTypes: unknown[];
};

export function QuestionFilterQuestionTypesSection({
  disabled,
  expandedSections,
  onToggleSection,
  onTypeSelection,
  pendingSelectedTypes,
}: QuestionTypeSectionProps): JSX.Element {
  return (
    <QuestionFilterCollapsibleSection
      title={tr('Question Types')}
      sectionKey="types"
      icon={faFilter}
      expandedSections={expandedSections}
      onToggleSection={onToggleSection}
      disabled={disabled}
      content={
        <div className={styles.questionTypeGrid}>
          <button
            type="button"
            className={buildQuestionFilterTypeButtonClassName(styles, pendingSelectedTypes.includes('binary'))}
            onClick={() => onTypeSelection('binary')}
            disabled={disabled}
            aria-pressed={pendingSelectedTypes.includes('binary')}
          >
            <div className={styles.typeTitle}>{tr('Binary')}</div>
            <div className={styles.typePreviewRow}>
              <span className={buildQuestionFilterTypePillClassName(styles, 'agree')}>{tr('Agree')}</span>
              <span className={buildQuestionFilterTypePillClassName(styles, 'unsure')}>{tr('Unsure')}</span>
              <span className={buildQuestionFilterTypePillClassName(styles, 'disagree')}>{tr('Disagree')}</span>
            </div>
          </button>

          <button
            type="button"
            className={buildQuestionFilterTypeButtonClassName(styles, pendingSelectedTypes.includes('multichoice'))}
            onClick={() => onTypeSelection('multichoice')}
            disabled={disabled}
            aria-pressed={pendingSelectedTypes.includes('multichoice')}
          >
            <div className={styles.typeTitle}>{tr('Multichoice')}</div>
            <div className={styles.typePreviewRow}>
              <span className={styles.typePill}>{tr('Opt 1')}</span>
              <span className={styles.typePill}>{tr('Opt 2')}</span>
              <span className={styles.typePill}>{tr('Opt 3')}</span>
            </div>
          </button>

          <button
            type="button"
            className={buildQuestionFilterTypeButtonClassName(styles, pendingSelectedTypes.includes('quadratic'))}
            onClick={() => onTypeSelection('quadratic')}
            aria-pressed={pendingSelectedTypes.includes('quadratic')}
          >
            <div className={styles.typeTitle}>{tr('Quadratic allocation')}</div>
            <div className={`${styles.typePreviewRow} ${styles.typePreviewInk}`}>
              <QuadraticTypePreview plain />
            </div>
          </button>
          <button
            type="button"
            className={buildQuestionFilterTypeButtonClassName(styles, pendingSelectedTypes.includes('rating'))}
            onClick={() => onTypeSelection('rating')}
            disabled={disabled}
            aria-pressed={pendingSelectedTypes.includes('rating')}
          >
            <div className={styles.typeTitle}>{tr('Rating')}</div>
            <div className={styles.ratingPreview} aria-hidden="true">
              <span className={styles.ratingPreviewEndpoint}>1</span>
              <span className={styles.ratingPreviewWrap}>
                <span className={styles.ratingPreviewFill} />
                <span className={styles.ratingPreviewHandle} />
              </span>
              <span className={styles.ratingPreviewEndpoint}>10</span>
            </div>
          </button>

          <button
            type="button"
            className={buildQuestionFilterTypeButtonClassName(styles, pendingSelectedTypes.includes('freeform'))}
            onClick={() => onTypeSelection('freeform')}
            disabled={disabled}
            aria-pressed={pendingSelectedTypes.includes('freeform')}
          >
            <div className={styles.typeTitle}>{tr('Freeform')}</div>
            <div className={styles.freeformPreview} aria-hidden="true">
              {tr('Write an answer...')}
            </div>
          </button>
        </div>
      }
    />
  );
}

type ResponseStatusSectionProps = {
  disabled: boolean;
  expandedSections: Record<string, unknown>;
  hasConnectedAccount: boolean;
  onRespondedToggle: () => void;
  onNotRespondedToggle: () => void;
  onToggleSection: (section: string) => void;
  filterByResponded: boolean;
  filterByNotResponded: boolean;
};

export function QuestionFilterResponseStatusSection({
  disabled,
  expandedSections,
  hasConnectedAccount,
  onRespondedToggle,
  onNotRespondedToggle,
  onToggleSection,
  filterByResponded,
  filterByNotResponded,
}: ResponseStatusSectionProps): JSX.Element | null {
  if (!hasConnectedAccount) return null;

  return (
    <QuestionFilterCollapsibleSection
      title={tr('Response Status')}
      sectionKey="responseStatus"
      icon={faCheck}
      expandedSections={expandedSections}
      onToggleSection={onToggleSection}
      disabled={disabled}
      content={
        <FormGroup>
          <Label className={styles.filterOption}>
            <Input type="checkbox" checked={filterByResponded} onChange={onRespondedToggle} disabled={disabled} />
            {tr('Responded')}
          </Label>
          <Label className={styles.filterOption}>
            <Input type="checkbox" checked={filterByNotResponded} onChange={onNotRespondedToggle} disabled={disabled} />
            {tr('Not responded')}
          </Label>
        </FormGroup>
      }
    />
  );
}

type SbtSectionProps = {
  creatorAndResponderMode?: unknown;
  defaultFeaturedSBTs?: unknown;
  disabled: boolean;
  disabledReason: string;
  ensureLightSbtUniverse?: unknown;
  expandedSections: Record<string, unknown>;
  isQuestionCacheReady?: unknown;
  isSBTCacheReady?: unknown;
  isSurveyCacheReady?: unknown;
  items: unknown;
  network?: unknown;
  onFilter: (filtered: unknown, newSbtFilterLocalState: unknown) => void;
  onToggleSection: (section: string) => void;
  provider?: unknown;
  questionResponsesNonce?: unknown;
  sbtCacheRevision?: unknown;
  sbtFilterLocalState: unknown;
  sessionConfig: unknown;
  sessionSlug: string;
  setFilterLoading: (loading: unknown) => void;
  setHolderLookupPending?: (pending: boolean) => void;
};

export function QuestionFilterSbtSection({
  creatorAndResponderMode,
  defaultFeaturedSBTs,
  disabled,
  disabledReason,
  ensureLightSbtUniverse,
  expandedSections,
  isQuestionCacheReady,
  isSBTCacheReady,
  isSurveyCacheReady,
  items,
  network,
  onFilter,
  onToggleSection,
  provider,
  questionResponsesNonce,
  sbtCacheRevision,
  sbtFilterLocalState,
  sessionConfig,
  sessionSlug,
  setFilterLoading,
  setHolderLookupPending,
}: SbtSectionProps): JSX.Element {
  return (
    <QuestionFilterCollapsibleSection
      title={
        <>
          {creatorAndResponderMode
            ? tr('Group(s) of Question Creator / Responder')
            : tr('Group(s) of Question Creator')}
          {!isSBTCacheReady && (
            <span className={styles.sbtSectionLoadingStatus}>
              <FontAwesomeIcon icon={faSpinner} spin style={QUESTION_FILTER_SBT_SPINNER_STYLE} />
              <span>{tr('Loading groups')}</span>
            </span>
          )}
        </>
      }
      sectionKey="sbts"
      icon={faStar}
      expandedSections={expandedSections}
      onToggleSection={onToggleSection}
      disabled={disabled || !isSBTCacheReady}
      headerTestId={E2E_TESTIDS.QUESTION_FILTER_SECTION_SBT}
      content={
        disabled && !hasActiveSbtFilterState(sbtFilterLocalState) ? (
          <p className={styles.disabledText}>{disabledReason}</p>
        ) : (
          <React.Suspense fallback={<LazyFallback label={tr('Loading groups...')} minHeight="160px" />}>
            <SBTFilter
              items={items}
              provider={provider}
              network={network}
              mode={creatorAndResponderMode ? 'creatorAndResponder' : 'creator'}
              onFilter={onFilter}
              setFilterLoading={setFilterLoading}
              setHolderLookupPending={setHolderLookupPending}
              autoExpand={true}
              externalSBTFilterState={sbtFilterLocalState}
              defaultFeaturedSBTs={defaultFeaturedSBTs}
              isQuestionCacheReady={isQuestionCacheReady}
              isSurveyCacheReady={isSurveyCacheReady}
              isSBTCacheReady={isSBTCacheReady}
              questionResponsesNonce={questionResponsesNonce}
              sbtCacheRevision={sbtCacheRevision}
              sessionSlug={sessionSlug}
              activeSessionSlug={sessionSlug}
              sessionConfig={sessionConfig}
              ensureLightSbtUniverse={ensureLightSbtUniverse}
            />
          </React.Suspense>
        )
      }
    />
  );
}

type AiSectionProps = {
  activeAiTopN: number;
  aiAccessEnabled: boolean;
  aiAccessNeedsSignIn?: boolean;
  aiApplyButtonLabel: string;
  aiApplyError: string;
  aiApplying: boolean;
  aiCombineWithOtherFilters: boolean;
  aiControlsDisabled: boolean;
  aiDraftQuery: string | number | null | undefined;
  aiRankingCount: string | number | readonly string[] | undefined;
  aiSearchQuery: string;
  aiSectionDisabled: boolean;
  expandedSections: Record<string, unknown>;
  isAiFilterApplied: boolean;
  isTopQuestionsModeActive: boolean;
  onAiCombineWithFiltersChange: (event: { target?: { checked?: unknown } | null }) => void;
  onAiDraftQueryChange: (nextValue: unknown) => void;
  onAiTopNChange: (event: { target?: { value?: unknown } | null }) => void;
  onApplyAiFilter: () => void;
  onToggleSection: (section: string) => void;
};

export function QuestionFilterAiSection({
  activeAiTopN,
  aiAccessEnabled,
  aiAccessNeedsSignIn = false,
  aiApplyButtonLabel,
  aiApplyError,
  aiApplying,
  aiCombineWithOtherFilters,
  aiControlsDisabled,
  aiDraftQuery,
  aiRankingCount,
  aiSearchQuery,
  aiSectionDisabled,
  expandedSections,
  isAiFilterApplied,
  isTopQuestionsModeActive,
  onAiCombineWithFiltersChange,
  onAiDraftQueryChange,
  onAiTopNChange,
  onApplyAiFilter,
  onToggleSection,
}: AiSectionProps): JSX.Element {
  const hasAiSearchQuery = aiSearchQuery.trim() !== '';

  return (
    <QuestionFilterCollapsibleSection
      title={tr('AI Filter')}
      sectionKey="ai"
      icon={faRobot}
      expandedSections={expandedSections}
      onToggleSection={onToggleSection}
      disabled={aiSectionDisabled}
      headerTestId={E2E_TESTIDS.QUESTION_FILTER_SECTION_AI}
      content={
        <FormGroup>
          {!aiAccessEnabled && (
            <p className={styles.disabledText} style={QUESTION_FILTER_DISABLED_TEXT_SPACING_STYLE}>
              {aiAccessNeedsSignIn
                ? tr('Sign in to use the AI filter.')
                : tr('AI filter unavailable. Configure AI access for this session or add a local API key.')}
            </p>
          )}
          {isTopQuestionsModeActive && (
            <p className={styles.disabledText} style={QUESTION_FILTER_DISABLED_TEXT_SPACING_STYLE}>
              {tr('Disabled by “Top X questions” selection.')}
            </p>
          )}
          <div className={styles.aiFilterInputWrap}>
            <AudioInput
              hideEncryption={true}
              disableEncryption={true}
              enableAiRewrite={false}
              placeholder={tr('Describe what you want to find...')}
              value={aiDraftQuery}
              updateFunction={onAiDraftQueryChange}
              dataTestId={E2E_TESTIDS.QUESTION_FILTER_AI_QUERY}
              disabled={aiControlsDisabled}
            />
            <div className={styles.aiActionCard}>
              <div className={styles.aiActionRow}>
                <div className={styles.aiCountControl}>
                  <Label className={styles.aiCountLabel} for={E2E_TESTIDS.QUESTION_FILTER_AI_TOP_N}>
                    {tr('Questions')}
                  </Label>
                  <Input
                    id={E2E_TESTIDS.QUESTION_FILTER_AI_TOP_N}
                    className={styles.aiCountInput}
                    type="number"
                    data-testid={E2E_TESTIDS.QUESTION_FILTER_AI_TOP_N}
                    min="1"
                    value={aiRankingCount}
                    onChange={onAiTopNChange}
                    disabled={aiControlsDisabled}
                  />
                </div>
                <Button
                  color="info"
                  className={styles.aiApplyButton}
                  data-testid={E2E_TESTIDS.QUESTION_FILTER_AI_APPLY}
                  disabled={aiControlsDisabled}
                  onClick={onApplyAiFilter}
                >
                  {aiApplying && <FontAwesomeIcon icon={faSpinner} spin className={styles.aiApplySpinner} />}
                  <span>{aiApplyButtonLabel}</span>
                </Button>
                <FormGroup check className={styles.aiCombineGroup}>
                  <Label check className={buildQuestionFilterAiCombineRowClassName(styles)}>
                    <Input
                      type="checkbox"
                      checked={aiCombineWithOtherFilters}
                      onChange={onAiCombineWithFiltersChange}
                      disabled={aiControlsDisabled}
                    />
                    {tr('Combine with other filters')}
                  </Label>
                </FormGroup>
              </div>
              {isAiFilterApplied && hasAiSearchQuery && !aiApplyError && (
                <p className={styles.aiStatusText}>
                  {tr('Active: "{query}" • Top {count} • {mode}', {
                    query: aiSearchQuery,
                    count: activeAiTopN,
                    mode: aiCombineWithOtherFilters ? tr('Combined') : tr('Override'),
                  })}
                </p>
              )}
              {isAiFilterApplied && hasAiSearchQuery && !aiCombineWithOtherFilters && !aiApplyError && (
                <p className={styles.aiHintText}>
                  {tr(
                    'AI Top-N override mode is active. Enable "Combine with other filters" to intersect with type/tag/SBT filters.',
                  )}
                </p>
              )}
              {!!aiApplyError && <p className={styles.aiErrorText}>{aiApplyError}</p>}
            </div>
          </div>
        </FormGroup>
      }
    />
  );
}

type FilterActionsProps = {
  copiedUrlSuccess: boolean;
  filterBookmarkedFeedback: boolean;
  isCurrentFilterBookmarked: boolean;
  isDefault: boolean;
  onBookmarkCurrentFilter: () => void;
  onClearFilters: () => void;
  onCopyFilterUrl: () => void;
  onToggleLoadInput: () => void;
  showLoadInput: boolean;
};

function QuestionFilterActions({
  copiedUrlSuccess,
  filterBookmarkedFeedback,
  isCurrentFilterBookmarked,
  isDefault,
  onBookmarkCurrentFilter,
  onClearFilters,
  onCopyFilterUrl,
  onToggleLoadInput,
  showLoadInput,
}: FilterActionsProps): JSX.Element {
  const isBookmarked = isCurrentFilterBookmarked || filterBookmarkedFeedback;
  return (
    <div className={styles.filterSummaryActions}>
      <button
        type="button"
        className={styles.filterAction}
        data-testid={E2E_TESTIDS.QUESTION_FILTER_CLEAR_ALL}
        disabled={isDefault}
        onClick={onClearFilters}
        title={isDefault ? tr('No filters to clear') : tr('Clear current filters')}
      >
        <FontAwesomeIcon icon={faTimes} className={styles.clearActionIcon} />
        {tr('Clear')}
      </button>
      <button
        type="button"
        className={styles.filterAction}
        disabled={isDefault}
        onClick={copiedUrlSuccess ? undefined : onCopyFilterUrl}
        title={
          isDefault ? tr('No custom filters to copy') : copiedUrlSuccess ? tr('URL Copied!') : tr('Copy Filter URL')
        }
      >
        <FontAwesomeIcon
          icon={copiedUrlSuccess ? faCheck : faClipboard}
          className={copiedUrlSuccess ? styles.copiedActionIcon : undefined}
        />
        {copiedUrlSuccess ? tr('Copied') : tr('Copy')}
      </button>
      <button
        type="button"
        className={styles.filterAction}
        disabled={isDefault}
        onClick={onBookmarkCurrentFilter}
        title={isDefault ? tr('No custom filters to bookmark') : tr('Bookmark Current Filter')}
      >
        <FontAwesomeIcon icon={faBookmark} className={isBookmarked ? styles.bookmarkedActionIcon : undefined} />
        {tr('Bookmark')}
      </button>
      <button
        type="button"
        className={styles.filterAction}
        aria-expanded={showLoadInput}
        onClick={onToggleLoadInput}
        title={tr('Load a saved filter')}
      >
        <FontAwesomeIcon icon={faFolderOpen} />
        {tr('Load')}
      </button>
    </div>
  );
}

type LoadFilterControlsProps = {
  filterUrlInput: string;
  onFilterUrlInputChange: (event: FilterInputChangeEvent) => void;
  onLoadFilter: () => void;
};

function QuestionFilterLoadFilterControls({
  filterUrlInput,
  onFilterUrlInputChange,
  onLoadFilter,
}: LoadFilterControlsProps): JSX.Element {
  return (
    <div className={styles.filterControlsRow}>
      <div className={styles.loadFilterContainer}>
        <Input
          type="text"
          bsSize="sm"
          value={filterUrlInput}
          onChange={onFilterUrlInputChange}
          placeholder={tr('Load filter from URL/string...')}
          className={styles.loadFilterInput}
        />
        <Button size="sm" onClick={onLoadFilter} disabled={!filterUrlInput} className={styles.loadFilterButton}>
          {tr('Load')}
        </Button>
      </div>
    </div>
  );
}

type FilterSummaryControlsProps = FilterActionsProps &
  LoadFilterControlsProps & {
    summaryItems: FilterSummaryItem[];
  };

export function QuestionFilterSummaryControls({
  filterUrlInput,
  onFilterUrlInputChange,
  onLoadFilter,
  summaryItems,
  ...actionProps
}: FilterSummaryControlsProps): JSX.Element {
  return (
    <div className={styles.filterSummaryContainer}>
      <div className={styles.filterSummaryLabel}>
        <span>
          {tr('Current Filters:')}
          {actionProps.filterBookmarkedFeedback && !actionProps.copiedUrlSuccess && (
            <span className={styles.bookmarkFeedback}>{tr('Filter Bookmarked!')}</span>
          )}
        </span>
        <QuestionFilterActions {...actionProps} />
      </div>

      {summaryItems.length > 0 && (
        <div className={styles.summaryItemsRow}>
          {summaryItems.map((item, index) => (
            <button
              key={index}
              type="button"
              className={styles.filterBubble}
              onClick={item.onRemove}
              aria-label={tr('Remove filter: {label}', { label: item.label })}
            >
              <span>{item.label}</span>
              <FontAwesomeIcon icon={faTimes} className={styles.removeIcon} />
            </button>
          ))}
        </div>
      )}

      {actionProps.showLoadInput && (
        <QuestionFilterLoadFilterControls
          filterUrlInput={filterUrlInput}
          onFilterUrlInputChange={onFilterUrlInputChange}
          onLoadFilter={onLoadFilter}
        />
      )}
    </div>
  );
}
