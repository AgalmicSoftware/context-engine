import React, { useMemo, useState } from 'react';
import * as d3 from 'd3';
import { CHART_SERIES_COLORS } from '../../../utilities/ui/chartColors';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp, faInfoCircle, faTags } from '@fortawesome/free-solid-svg-icons';
import { buildComparisonReportRows } from '../../../utilities/demo/demoAnalysisMath.js';
import BeeswarmPlot, { type BeeswarmPoint as SharedBeeswarmPoint } from '../../Shared/BeeswarmPlot/BeeswarmPlot';
import styles from './ComparisonReport.module.scss';
import { tr, trPlural } from '../../../utilities/i18n/translate';

type ComparisonGroup = {
  segmentKey?: string;
  name: string;
};

type Question = {
  id: string | number;
  text: string;
};

type FlatResponse = {
  questionId: string | number;
  responseText: string;
  segmentKey: string;
  rate?: number;
  totalVotes?: number;
  participantCount?: number;
};

type QuestionTag = {
  tagID: string;
  tagName: string;
};

type GroupRate = {
  groupName: string;
  segmentKey?: string;
  rate: number;
  color?: string;
};

type AnalysisRow = {
  questionId: string;
  questionText: string;
  responseText: string;
  consensus: number | null;
  divergence: number | null;
  divisiveness: number | null;
  groupRates: GroupRate[];
  tags: QuestionTag[];
};

type ComparisonBeeswarmPoint = SharedBeeswarmPoint &
  AnalysisRow & {
    index: number;
    value: number;
    primaryTag: QuestionTag | null;
  };

type QuestionTagsById = Record<string, QuestionTag[]>;

type ColorScale = (value: string | number) => string;

type CollapseProps = {
  isOpen: boolean;
  children: React.ReactNode;
};

type ComparisonLegendProps = {
  groups: ComparisonGroup[];
  colorScale: ColorScale;
};

type TagLegendProps = {
  selectedTags: QuestionTag[];
  colorScale: ColorScale;
};

type DistributionDataset = {
  groupName: string;
  segmentKey?: string;
  meta: string;
  rows: Array<{
    responseText: string;
    rate: number;
  }>;
};

type BinaryResponseTone = 'agree' | 'unsure' | 'disagree';

type ComparisonReportProps = {
  flatResponses?: FlatResponse[];
  questions?: Question[];
  comparisonGroups?: ComparisonGroup[];
  questionTagsData?: QuestionTagsById;
  selectedTagIDs?: string[];
  onSelectedTagIDsChange?: (tagIDs: string[]) => void;
};

const Collapse = ({ isOpen, children }: CollapseProps) => (isOpen ? <div>{children}</div> : null);

const BINARY_RESPONSE_TONE_BY_LABEL: Record<string, BinaryResponseTone> = {
  agree: 'agree',
  unsure: 'unsure',
  disagree: 'disagree',
};

const RESPONSE_ORDER = ['Agree', 'Unsure', 'Disagree'];

const getBinaryResponseTone = (responseText = ''): BinaryResponseTone | null => {
  const normalized = String(responseText || '')
    .trim()
    .toLowerCase();
  return BINARY_RESPONSE_TONE_BY_LABEL[normalized] || null;
};

const getResponsePillToneClassName = (tone: BinaryResponseTone) => {
  if (tone === 'agree') return styles.responsePillAgree;
  if (tone === 'disagree') return styles.responsePillDisagree;
  return styles.responsePillUnsure;
};

const getCandlestickSegmentClassName = (responseText = '') => {
  const tone = getBinaryResponseTone(responseText);
  if (tone === 'agree') return styles.analysisCandleSegmentAgree;
  if (tone === 'disagree') return styles.analysisCandleSegmentDisagree;
  if (tone === 'unsure') return styles.analysisCandleSegmentUnsure;
  return styles.analysisCandleSegmentOther;
};

const getOrderedResponseTexts = (rows: FlatResponse[] = [], preferredResponseText = '') => {
  const responseSet = new Set(rows.map((row) => String(row?.responseText || '').trim()).filter(Boolean));
  const preferred = String(preferredResponseText || '').trim();
  if (preferred) responseSet.add(preferred);

  return [
    ...RESPONSE_ORDER.filter((responseText) => responseSet.has(responseText)),
    ...Array.from(responseSet)
      .filter((responseText) => !RESPONSE_ORDER.includes(responseText))
      .sort((left, right) => left.localeCompare(right)),
  ];
};

const formatDistributionMeta = (rows: FlatResponse[] = []) => {
  const modeledResponseCount = rows.reduce((max, row) => Math.max(max, Number(row?.totalVotes || 0)), 0);
  const participantCount = rows.reduce((max, row) => Math.max(max, Number(row?.participantCount || 0)), 0);

  if (modeledResponseCount > 0 && participantCount > 0) {
    return trPlural(
      participantCount,
      '{count} persona · {responses} modeled responses',
      '{count} personas · {responses} modeled responses',
      { count: participantCount, responses: modeledResponseCount },
    );
  }
  if (modeledResponseCount > 0) {
    return trPlural(modeledResponseCount, '{count} modeled response', '{count} modeled responses', {
      count: modeledResponseCount,
    });
  }
  if (participantCount > 0) {
    return trPlural(participantCount, '{count} response', '{count} responses', { count: participantCount });
  }
  return '';
};

const dedupeAnalysisItemsByQuestion = (items: AnalysisRow[] = []) => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const questionId = String(item?.questionId || '');
    if (!questionId || seen.has(questionId)) return false;
    seen.add(questionId);
    return true;
  });
};

type ResponseLineProps = {
  responseText: string;
  context?: 'card' | 'tooltip';
};

const ResponseLine = ({ responseText, context = 'card' }: ResponseLineProps) => {
  const tone = getBinaryResponseTone(responseText);
  const Wrapper = context === 'tooltip' ? 'p' : 'div';
  const baseClassName = context === 'tooltip' ? styles.tooltipResponse : styles.responseText;

  if (!tone) {
    return <Wrapper className={baseClassName}>{tr('Response: "{response}"', { response: responseText })}</Wrapper>;
  }

  return (
    <Wrapper className={`${baseClassName} ${styles.responseTextPillRow}`}>
      <span className={styles.responseTextPillLabel}>{tr('Response:')}</span>
      <span
        className={`${styles.responsePill} ${getResponsePillToneClassName(tone)}`}
        data-testid={`ce-demo-analysis-response-pill-${context}-${tone}`}
      >
        {responseText}
      </span>
    </Wrapper>
  );
};

const ComparisonLegend = ({ groups, colorScale }: ComparisonLegendProps) => (
  <div className={styles.legendContainer}>
    <span className={styles.legendTitle}>{tr('Comparing Groups:')}</span>
    <div className={styles.legendPills}>
      {groups.map((group, index) => (
        <span
          key={group.segmentKey || group.name}
          className={styles.legendPill}
          style={{ backgroundColor: colorScale(index) }}
        >
          {group.name}
        </span>
      ))}
    </div>
  </div>
);

const TagLegend = ({ selectedTags, colorScale }: TagLegendProps) => {
  if (!selectedTags || selectedTags.length === 0) {
    return null;
  }

  return (
    <div className={styles.tagLegendContainer}>
      <span className={styles.legendTitle}>{tr('Filtering by Tags:')}</span>
      <div className={styles.legendPills}>
        {selectedTags.map((tag) => (
          <span key={tag.tagID} className={styles.legendPill} style={{ backgroundColor: colorScale(tag.tagID) }}>
            {tag.tagName}
          </span>
        ))}
      </div>
    </div>
  );
};

const DistributionCandlesticks = ({ datasets }: { datasets: DistributionDataset[] }) => (
  <div className={styles.analysisDistributionList}>
    {datasets.map((dataset) => (
      <div key={dataset.segmentKey || dataset.groupName} className={styles.analysisDistributionDataset}>
        <div className={styles.analysisDistributionHeader}>
          <span className={styles.analysisDistributionTitle}>{dataset.groupName}</span>
          {dataset.meta ? <span className={styles.analysisDistributionMeta}>{dataset.meta}</span> : null}
        </div>
        <div
          className={styles.analysisCandlestick}
          data-testid={`ce-demo-analysis-card-candlestick-${dataset.segmentKey || dataset.groupName}`}
          aria-label={tr('{group} response distribution: {rates}.', {
            group: dataset.groupName,
            rates: dataset.rows.map((row) => `${row.responseText} ${(row.rate * 100).toFixed(0)}%`).join(', '),
          })}
        >
          {dataset.rows.map((row) => (
            <span
              key={`${dataset.segmentKey || dataset.groupName}:${row.responseText}`}
              className={`${styles.analysisCandleSegment} ${getCandlestickSegmentClassName(row.responseText)}`}
              style={{ width: `${Math.max(0, Math.min(100, row.rate * 100))}%` }}
              title={`${row.responseText}: ${(row.rate * 100).toFixed(0)}%`}
            />
          ))}
        </div>
        <div className={styles.analysisDistributionLegend}>
          {dataset.rows.map((row) => (
            <span
              key={`${dataset.segmentKey || dataset.groupName}:${row.responseText}:legend`}
              className={styles.analysisDistributionLegendItem}
            >
              <span
                className={`${styles.analysisDistributionDot} ${getCandlestickSegmentClassName(row.responseText)}`}
              />
              {row.responseText} {(row.rate * 100).toFixed(0)}%
            </span>
          ))}
        </div>
      </div>
    ))}
  </div>
);

const ComparisonReport = ({
  flatResponses = [],
  questions = [],
  comparisonGroups = [],
  questionTagsData = {},
  selectedTagIDs: selectedTagIDsProp,
  onSelectedTagIDsChange,
}: ComparisonReportProps) => {
  const [consensusOpen, setConsensusOpen] = useState(true);
  const [divergenceOpen, setDivergenceOpen] = useState(true);
  const [beeswarmOpen, setBeeswarmOpen] = useState(true);
  const [reportOpen, setReportOpen] = useState(true);
  const [showAllTags, setShowAllTags] = useState(false);
  const [internalSelectedTagIDs, setInternalSelectedTagIDs] = useState<Set<string>>(new Set());

  const analysisRows = useMemo<AnalysisRow[]>(
    () =>
      (
        buildComparisonReportRows as (input: {
          flatResponses: FlatResponse[];
          questions: Question[];
          comparisonGroups: ComparisonGroup[];
          questionTagsData: QuestionTagsById;
        }) => AnalysisRow[]
      )({
        flatResponses,
        questions,
        comparisonGroups,
        questionTagsData,
      }),
    [comparisonGroups, flatResponses, questionTagsData, questions],
  );

  const tagInfo = useMemo(() => {
    const tagCounts: Record<string, number> = {};
    const uniqueTags = new Map<string, QuestionTag>();
    analysisRows.forEach((row) => {
      row.tags.forEach((tag) => {
        if (!tag?.tagID) return;
        if (!uniqueTags.has(tag.tagID)) {
          uniqueTags.set(tag.tagID, tag);
        }
        tagCounts[tag.tagID] = Number(tagCounts[tag.tagID] || 0) + 1;
      });
    });

    const displayTags = Array.from(uniqueTags.values())
      .filter((tag) => tagCounts[tag.tagID] > 0)
      .sort((left, right) => tagCounts[right.tagID] - tagCounts[left.tagID]);

    return { tagCounts, displayTags };
  }, [analysisRows]);

  const groupColorScale = useMemo<ColorScale>(() => d3.scaleOrdinal<string | number, string>(CHART_SERIES_COLORS), []);
  const tagColorScale = useMemo(() => {
    const tagIDs = tagInfo.displayTags.map((tag) => tag.tagID);
    return d3.scaleOrdinal<string | number, string>(CHART_SERIES_COLORS).domain(tagIDs);
  }, [tagInfo.displayTags]);

  const selectedTagIDs = useMemo(
    () => new Set(Array.isArray(selectedTagIDsProp) ? selectedTagIDsProp : Array.from(internalSelectedTagIDs)),
    [internalSelectedTagIDs, selectedTagIDsProp],
  );

  const filteredRows = useMemo(() => {
    if (selectedTagIDs.size === 0) return analysisRows;
    return analysisRows.filter((row) => row.tags.some((tag) => selectedTagIDs.has(tag.tagID)));
  }, [analysisRows, selectedTagIDs]);

  const analysisResults = useMemo(
    () => ({
      topConsensus: filteredRows
        .filter((row) => row.consensus !== null)
        .sort((left, right) => Number(right.consensus || 0) - Number(left.consensus || 0))
        .slice(0, 20),
      topDivergence: filteredRows
        .filter((row) => row.divergence !== null)
        .sort((left, right) => Number(right.divergence || 0) - Number(left.divergence || 0))
        .slice(0, 20),
      beeswarmData: filteredRows
        .filter((row) => row.divisiveness !== null)
        .map((row, index) => ({
          ...row,
          index,
          key: `${row.questionId}:${row.responseText}`,
          value: Number(row.divisiveness),
          label: `${row.questionText}: ${row.responseText}`,
          primaryTag: row.tags.length > 0 ? row.tags[0] : null,
        })),
    }),
    [filteredRows],
  );

  const selectedTagsForLegend = useMemo(
    () => tagInfo.displayTags.filter((tag) => selectedTagIDs.has(tag.tagID)),
    [selectedTagIDs, tagInfo.displayTags],
  );

  const handleTagChange = (tagID: string) => {
    const next = new Set(selectedTagIDs);
    if (next.has(tagID)) {
      next.delete(tagID);
    } else {
      next.add(tagID);
    }

    if (onSelectedTagIDsChange) {
      onSelectedTagIDsChange(Array.from(next));
      return;
    }

    setInternalSelectedTagIDs(next);
  };

  const buildDistributionDatasets = (item: AnalysisRow): DistributionDataset[] => {
    const questionRows = flatResponses.filter((row) => String(row.questionId) === String(item.questionId));
    const responseTexts = getOrderedResponseTexts(questionRows, item.responseText);

    return comparisonGroups.map((group) => {
      const groupRows = questionRows.filter((row) => row.segmentKey === group.segmentKey);
      return {
        groupName: group.name,
        segmentKey: group.segmentKey,
        meta: formatDistributionMeta(groupRows),
        rows: responseTexts.map((responseText) => {
          const matchingRow = groupRows.find((row) => row.responseText === responseText);
          return {
            responseText,
            rate: Math.max(0, Math.min(1, Number(matchingRow?.rate || 0))),
          };
        }),
      };
    });
  };

  const renderBeeswarmPlot = () => {
    if (comparisonGroups.length < 2) {
      return <p className={styles.noData}>{tr('Please select at least two demographic groups to compare.')}</p>;
    }
    if (!analysisResults.beeswarmData || analysisResults.beeswarmData.length === 0) {
      return (
        <p className={styles.noData}>{tr('No data available to generate a beeswarm plot for the current filter.')}</p>
      );
    }

    const tooltipForPoint = (point: ComparisonBeeswarmPoint) => (
      <div className={styles.tooltipContent}>
        <p className={styles.tooltipQuestion}>{point.questionText}</p>
        <ResponseLine responseText={point.responseText} context="tooltip" />
        {point.tags.length > 0 && (
          <p className={styles.tooltipTags}>
            {tr('Tags: {tags}', { tags: point.tags.map((tag) => tag.tagName).join(', ') })}
          </p>
        )}
        <ul className={styles.tooltipBreakdown}>
          {point.groupRates.map((group, index) => (
            <li key={group.groupName}>
              <span className={styles.tooltipDot} style={{ backgroundColor: groupColorScale(index) }} />
              <span className={styles.tooltipGroupName}>{group.groupName}</span>
              <span className={styles.tooltipGroupRate}>{(group.rate * 100).toFixed(0)}%</span>
            </li>
          ))}
        </ul>
      </div>
    );

    return (
      <BeeswarmPlot
        points={analysisResults.beeswarmData}
        className={styles.comparisonBeeswarm}
        width={700}
        height={220}
        layoutStrategy="stacked"
        domain={[0, 1]}
        xPadding={20}
        axisXPadding={20}
        axisBottomPadding={44}
        centerY={98}
        layoutYRange={[24, 167]}
        collisionRadius={6}
        pointRadius={5}
        axisLabels={[tr('More Similarity'), tr('More Difference')]}
        ariaLabel={tr('Similarity and difference spectrum')}
        testIdPrefix="demo-analysis-beeswarm"
        responsesAvailable={analysisResults.beeswarmData.length > 0}
        showIdleSummary={false}
        tooltipPortal
        renderTooltip={(point) => tooltipForPoint(point as ComparisonBeeswarmPoint)}
        getPointStyle={(point) => {
          const comparisonPoint = point as ComparisonBeeswarmPoint;
          const circleFill =
            selectedTagIDs.size > 0 && comparisonPoint.primaryTag
              ? tagColorScale(comparisonPoint.primaryTag.tagID)
              : null;
          return circleFill ? ({ '--ce-beeswarm-point-color': circleFill } as React.CSSProperties) : undefined;
        }}
      />
    );
  };

  const renderAnalysisList = (items: AnalysisRow[], type: 'Consensus' | 'Divergence') => {
    if (comparisonGroups.length < 2) {
      return <p className={styles.noData}>{tr('Please select at least two demographic groups to compare.')}</p>;
    }
    if (items.length === 0) {
      return <p className={styles.noData}>{tr('No significant items found for this selection.')}</p>;
    }

    return (
      <ul className={styles.analysisList}>
        {dedupeAnalysisItemsByQuestion(items).map((item) => (
          <li key={`${type}:${item.questionId}`} className={styles.analysisListItem}>
            <div className={styles.reportAnalysisContent}>
              <div className={styles.questionText}>{item.questionText}</div>
              <DistributionCandlesticks datasets={buildDistributionDatasets(item)} />
            </div>
          </li>
        ))}
      </ul>
    );
  };

  if (comparisonGroups.length < 2) {
    return (
      <div className={styles.polisReportContainer} data-testid="demo-analysis-empty-state">
        <div style={{ textAlign: 'center', padding: '2rem' }}>
          <FontAwesomeIcon
            icon={faInfoCircle}
            size="2x"
            style={{ color: 'var(--ce-text-muted)', marginBottom: '1rem' }}
          />
          <h4 style={{ color: 'var(--ce-text)' }}>{tr('Comparison Report')}</h4>
          <p className={styles.noData}>
            {tr('Select two or more demographic groups from the filters above to see a detailed comparison report.')}
          </p>
        </div>
      </div>
    );
  }

  const tagsToDisplay = showAllTags ? tagInfo.displayTags : tagInfo.displayTags.slice(0, 10);
  const comparisonSummary = tr('Comparing {groups}', {
    groups: comparisonGroups.map((group) => group.name).join(', '),
  });

  return (
    <div className={styles.polisReportContainer} data-testid="demo-analysis-comparison-report">
      <button
        type="button"
        className={styles.reportCollapseHeader}
        aria-expanded={reportOpen}
        aria-controls="demo-analysis-comparison-report-body"
        data-testid="demo-analysis-comparison-report-toggle"
        onClick={() => setReportOpen((value) => !value)}
      >
        <span className={styles.reportCollapseCopy}>
          <span className={styles.mainReportTitle}>{tr('Comparison Report')}</span>
          <span className={styles.reportSummaryText} data-testid="demo-analysis-report-summary">
            {comparisonSummary}
          </span>
        </span>
        <FontAwesomeIcon className={styles.reportCollapseIcon} icon={reportOpen ? faCaretUp : faCaretDown} />
      </button>

      <Collapse isOpen={reportOpen}>
        <div
          id="demo-analysis-comparison-report-body"
          className={styles.reportCollapseBody}
          data-testid="demo-analysis-comparison-report-body"
        >
          <ComparisonLegend groups={comparisonGroups} colorScale={groupColorScale} />
          <TagLegend selectedTags={selectedTagsForLegend} colorScale={tagColorScale} />

          <div className={styles.sectionCollapse}>
            <h5 className={styles.sectionTitle}>
              <button
                type="button"
                className={styles.sectionHeaderRow}
                onClick={() => setBeeswarmOpen((value) => !value)}
                aria-expanded={beeswarmOpen}
              >
                <FontAwesomeIcon icon={beeswarmOpen ? faCaretUp : faCaretDown} />
                {tr('Similarity & Difference Spectrum')}
              </button>
            </h5>
            <Collapse isOpen={beeswarmOpen}>
              {tagInfo.displayTags.length > 0 && (
                <div className={styles.reportTagFilter}>
                  <h6 className={styles.reportTagFilterHeader}>
                    <FontAwesomeIcon icon={faTags} />
                    {tr('Filter by Tag')}
                  </h6>
                  <div className={styles.reportTagFilterCheckboxes}>
                    {tagsToDisplay.map((tag) => (
                      <label key={tag.tagID} className={styles.reportTagFilterCheckboxItem}>
                        <input
                          type="checkbox"
                          checked={selectedTagIDs.has(tag.tagID)}
                          onChange={() => handleTagChange(tag.tagID)}
                        />
                        {tag.tagName} ({tagInfo.tagCounts[tag.tagID]})
                      </label>
                    ))}
                  </div>
                  {tagInfo.displayTags.length > 10 && (
                    <div className={styles.viewMoreContainer}>
                      <button
                        type="button"
                        onClick={() => setShowAllTags((value) => !value)}
                        className={styles.viewMoreButton}
                      >
                        {showAllTags
                          ? tr('Show Less')
                          : tr('Show {count} More Tags', { count: tagInfo.displayTags.length - 10 })}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {renderBeeswarmPlot()}
            </Collapse>
          </div>

          <div className={styles.sectionCollapse}>
            <h5 className={styles.sectionTitle}>
              <button
                type="button"
                className={styles.sectionHeaderRow}
                onClick={() => setConsensusOpen((value) => !value)}
                aria-expanded={consensusOpen}
              >
                <FontAwesomeIcon icon={consensusOpen ? faCaretUp : faCaretDown} />
                {tr('Top Similar Items')}
              </button>
            </h5>
            <Collapse isOpen={consensusOpen}>
              {renderAnalysisList(analysisResults.topConsensus.slice(0, 5), 'Consensus')}
            </Collapse>
          </div>

          <div className={styles.sectionCollapse}>
            <h5 className={styles.sectionTitle}>
              <button
                type="button"
                className={styles.sectionHeaderRow}
                onClick={() => setDivergenceOpen((value) => !value)}
                aria-expanded={divergenceOpen}
              >
                <FontAwesomeIcon icon={divergenceOpen ? faCaretUp : faCaretDown} />
                {tr('Top Divergent Items')}
              </button>
            </h5>
            <Collapse isOpen={divergenceOpen}>
              {renderAnalysisList(analysisResults.topDivergence.slice(0, 5), 'Divergence')}
            </Collapse>
          </div>
        </div>
      </Collapse>
    </div>
  );
};

export default ComparisonReport;
