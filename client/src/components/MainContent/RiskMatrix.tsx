/** @file RiskMatrix.tsx */

import React, { Component } from 'react';
import { Modal } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowRight,
  faCaretDown,
  faCaretUp,
  faExclamationTriangle,
  faExternalLinkAlt,
  faNetworkWired,
  faSeedling,
  faTimes,
} from '@fortawesome/free-solid-svg-icons';

import styles from './RiskMatrix.module.scss';
import RiskMatrixDetail, { riskCellFill } from './RiskMatrixDetail';
import { findAtlasTopicForQuestions, type RiskMatrixAtlasTopic } from '../../domains/riskMatrix/riskMatrixAtlasTopic';
import RiskMatrixGeneratedSeverity, {
  type RiskMatrixSeverityAssessment,
  type RiskMatrixSeverityAxes,
  type RiskSeverityLevel,
} from './RiskMatrixGeneratedSeverity';
import {
  getRiskMatrixAtlasScenarioCountForCell,
  getRiskMatrixAtlasScenariosForCell,
} from '../../variables/demo/riskMatrixAtlasScenarioData';
import seedComments from '../../variables/demo/riskMatrixSeedComments.json';
import {
  enrichRiskMatrixCommentRecord,
  getRiskMatrixCorpusSourceCitationItems,
  type RiskMatrixCorpusRef,
  type RiskMatrixHistoricalFigure,
} from '../../variables/demo/riskMatrixCommentContext';
import { buildAtlasNodeRoute, buildPublicUrlPath, readWindowLocationPath } from '../../utilities/ui/publicUrl.js';
import { getHistoricalFigureAvatarByName } from '../../utilities/ui/historicalFigureAvatars.js';
import { tr, trPlural } from '../../utilities/i18n/translate';

export type RiskValence = 'opportunity' | 'risk';

export type RiskCommentRecord = {
  cell: string;
  comment: string;
  valence: RiskValence;
  intensity: number;
  historicalFigure?: RiskMatrixHistoricalFigure | null;
  corpusRefs?: RiskMatrixCorpusRef[];
  /** How many participants hold the note, where the caller counted them. */
  participantCount?: number;
  /** The stored ids of the questions the note rests on, where its build kept them. */
  questionIds?: string[];
};

export type RiskMatrixRestoreState = {
  comments?: RiskCommentRecord[];
  modal?: boolean;
  selectedCellId?: string;
  comment?: string;
  valence?: RiskValence;
  intensity?: number;
  activeCategoryX?: string | null;
  activeCategoryY?: string | null;
  activeSubcategoryX?: string | null;
  activeSubcategoryY?: string | null;
};

export type RiskCategory = {
  name: string;
  subcategories: string[];
};

type RiskMatrixProps = {
  /** A built atlas's topics: a note whose questions one holds links to it, through onOpenAtlasNode. */
  atlasTopics?: RiskMatrixAtlasTopic[] | null;
  categories?: RiskCategory[] | null;
  commentEyebrow?: string;
  embedded?: boolean;
  generatedSeverityAssessments?: RiskMatrixSeverityAssessment[] | null;
  generatedSeverityAxes?: RiskMatrixSeverityAxes | null;
  initialComments?: RiskCommentRecord[] | null;
  onOpenAtlasNode?: ((nodeId: string, restoreState?: RiskMatrixRestoreState) => void) | null;
  readOnly?: boolean;
  restoreState?: RiskMatrixRestoreState | null;
  onRestoreApplied?: (() => void) | null;
};

type RiskMatrixState = {
  comments: RiskCommentRecord[];
  modal: boolean;
  selectedCellId: string;
  existingComments: RiskCommentRecord[];
  valence: RiskValence;
  comment: string;
  intensity: number;
  heatmap: Record<string, number>;
  activeCategoryX: string | null;
  activeCategoryY: string | null;
  activeSubcategoryX: string | null;
  activeSubcategoryY: string | null;
  hoveredRowIndex: number | null;
  hoveredColIndex: number | null;
  openCommentGroups: Record<RiskValence, boolean>;
};

type RiskMatrixAtlasScenario = {
  id: string;
  riskMatrixCell: string;
  atlasNodeId: string;
  atlasNodeLabel: string;
  title: string;
  shortTitle?: string;
  summary: string;
  valence: 'risk' | 'opportunity' | 'mixed';
  intensity: number;
  confidence: string;
  timeHorizon: string;
  primaryMechanism: string;
  riskClaim?: string;
  opportunityClaim?: string;
  counterpoint?: string;
  image?: string | null;
  imageAlt?: string;
  historicalAnchors?: Array<{
    name: string;
    avatar: string;
    role?: string;
  }>;
};

// The names are the demo's data, not interface text: they build the cell ids its seeded notes and atlas scenarios
// are filed under, and a built matrix names its own areas.
export const RISK_MATRIX_CATEGORIES: RiskCategory[] = [
  // i18n-ignore: area names are cell ids (see above)
  { name: 'Safety', subcategories: ['Alignment', 'Evaluations', 'Red Teaming', 'Containment'] },
  { name: 'Capabilities', subcategories: ['Scaling', 'Agents', 'Reasoning', 'Multimodal'] },
  { name: 'Governance', subcategories: ['Regulation', 'Licensing', 'International', 'Liability'] },
  // i18n-ignore: area names are cell ids (see above)
  { name: 'Open Source', subcategories: ['Weight Release', 'Democratization', 'Safety Tradeoffs'] },
  { name: 'Labor', subcategories: ['Automation', 'Productivity', 'Inequality', 'Retraining'] },
  // i18n-ignore: area names are cell ids (see above)
  { name: 'Security', subcategories: ['Cyber Offense', 'Biosecurity', 'Surveillance', 'Deepfakes'] },
  // i18n-ignore: area names are cell ids (see above)
  { name: 'Military', subcategories: ['Autonomous Weapons', 'Escalation', 'Arms Control'] },
  // i18n-ignore: area names are cell ids (see above)
  { name: 'Infra', subcategories: ['Compute', 'Energy', 'Data Centers', 'Supply Chain'] },
  { name: 'Discourse', subcategories: ['Media', 'Narratives', 'Trust', 'Misinformation'] },
  // i18n-ignore: area names are cell ids (see above)
  { name: 'Crypto', subcategories: ['ZK Proofs', 'Trustless Agreements', 'Post-Quantum', 'Key Management'] },
];

const DEFAULT_VALENCE: RiskValence = 'opportunity';
const DEFAULT_INTENSITY = 5;
const VALID_VALENCES = new Set(['opportunity', 'risk']);
const SEVERITY_LEVELS: RiskSeverityLevel[] = ['low', 'medium', 'high'];
const INTENSITY_STEPS = Array.from({ length: 10 }, (_, index) => index);

// Each kind carries its icon and word as well as its colour.
const KINDS = {
  opportunity: {
    word: tr('Opportunity'),
    signal: tr('Opportunity signal'),
    title: tr('Opportunities'),
    icon: faSeedling,
    empty: tr('No opportunities here.'),
  },
  risk: {
    word: tr('Risk'),
    signal: tr('Risk signal'),
    title: tr('Risks'),
    icon: faExclamationTriangle,
    empty: tr('No risks here.'),
  },
};

const clsx = (...args: Array<string | false | null | undefined>) => args.filter(Boolean).join(' ');

const toTestIdFragment = (value = '') =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const isAggregateCellId = (cellId = '') => cellId.includes('_vs_');

const isCanonicalCellId = (cell = '') => {
  const parts = String(cell).split('.');
  return parts.length === 4 && parts.every(Boolean);
};

const normalizeCommentRecord = (entry: RiskCommentRecord): RiskCommentRecord => ({
  cell: entry.cell.trim(),
  comment: entry.comment.trim(),
  valence: entry.valence,
  intensity: Number(entry.intensity),
  historicalFigure: entry.historicalFigure || null,
  corpusRefs: Array.isArray(entry.corpusRefs) ? entry.corpusRefs : [],
  ...(Number(entry.participantCount) > 0 ? { participantCount: Number(entry.participantCount) } : {}),
  ...(Array.isArray(entry.questionIds) && entry.questionIds.length ? { questionIds: entry.questionIds } : {}),
});

const isValidCommentRecord = (entry: unknown): entry is RiskCommentRecord => {
  if (!entry || typeof entry !== 'object') return false;
  const candidate = entry as Partial<RiskCommentRecord>;
  if (!isCanonicalCellId(candidate.cell)) return false;
  if (typeof candidate.comment !== 'string' || !candidate.comment.trim()) return false;
  if (!VALID_VALENCES.has(String(candidate.valence))) return false;

  const intensity = Number(candidate.intensity);
  return Number.isFinite(intensity) && intensity > 0;
};

// Notes a caller gives, AI Views' or a built matrix's, are shown as given; only
// the demo's own notes get its historical figures, sources and atlas scenarios.
const normalizeRiskMatrixComments = (comments: unknown, demo: boolean): RiskCommentRecord[] =>
  Array.isArray(comments)
    ? comments
        .filter(isValidCommentRecord)
        .map(normalizeCommentRecord)
        .map((entry) => (demo ? enrichRiskMatrixCommentRecord(entry) : entry))
    : [];

const INITIAL_COMMENTS: RiskCommentRecord[] = normalizeRiskMatrixComments(seedComments, true);

export const buildHeatmapFromComments = (comments: RiskCommentRecord[] = []) => {
  const heatmap: Record<string, number> = {};

  comments.forEach((commentData) => {
    if (!isValidCommentRecord(commentData)) return;

    const [catX, , catY] = commentData.cell.split('.');
    const key = `${catY}_${catX}`;
    const signedValue = (commentData.valence === 'risk' ? -1 : 1) * Number(commentData.intensity);

    heatmap[key] = (heatmap[key] || 0) + signedValue;
  });

  return heatmap;
};

export const formatRiskMatrixValue = (value: number) => (value > 0 ? `+${value}` : `${value}`);

const formatCellPath = (cellId = '') => {
  const parts = cellId.split('.');
  if (parts.length !== 4) return cellId;
  return `${parts[0]} / ${parts[1]} -> ${parts[2]} / ${parts[3]}`;
};

const formatSelectionTitle = (cellId = '') => {
  if (!cellId) return tr('Interaction detail');

  if (isAggregateCellId(cellId)) {
    const [columnArea, rowArea] = cellId.split('_vs_');
    return tr('Interaction: {columnArea} vs {rowArea}', { columnArea, rowArea });
  }

  const [columnArea, columnSubarea, rowArea, rowSubarea] = cellId.split('.');
  return tr('{columnArea} / {columnSubarea} vs {rowArea} / {rowSubarea}', {
    columnArea,
    columnSubarea,
    rowArea,
    rowSubarea,
  });
};

const parseSelectionStateFromCell = (cellId = '') => {
  if (isAggregateCellId(cellId)) {
    const [activeCategoryX, activeCategoryY] = cellId.split('_vs_');
    if (!activeCategoryX || !activeCategoryY) return null;

    return {
      activeCategoryX,
      activeCategoryY,
      activeSubcategoryX: null,
      activeSubcategoryY: null,
    };
  }

  if (!isCanonicalCellId(cellId)) return null;

  const [activeCategoryX, activeSubcategoryX, activeCategoryY, activeSubcategoryY] = cellId.split('.');
  return {
    activeCategoryX,
    activeCategoryY,
    activeSubcategoryX,
    activeSubcategoryY,
  };
};

const getCommentsForCellRecords = (cellId: string, comments: RiskCommentRecord[] = []): RiskCommentRecord[] => {
  if (typeof cellId !== 'string' || !cellId) return [];

  if (isAggregateCellId(cellId)) {
    const [catX, catY] = cellId.split('_vs_');
    if (!catX || !catY) return [];

    // By position, as the heatmap sums them: a subarea may share another area's name.
    return comments.filter((entry) => {
      const [fromArea, , toArea] = entry.cell.split('.');
      return isCanonicalCellId(entry.cell) && fromArea === catX && toArea === catY;
    });
  }

  return comments.filter((entry) => entry.cell === cellId);
};

const hasRestoreState = (restoreState: RiskMatrixRestoreState | null | undefined) =>
  Boolean(restoreState && typeof restoreState === 'object' && Object.keys(restoreState).length > 0);

const buildInitialRiskMatrixState = (
  restoreState: RiskMatrixRestoreState | null | undefined,
  initialComments: RiskCommentRecord[] | null | undefined = null,
): RiskMatrixState => {
  const demo = !Array.isArray(initialComments);
  const nextComments = Array.isArray(restoreState?.comments)
    ? normalizeRiskMatrixComments(restoreState.comments, demo)
    : demo
      ? INITIAL_COMMENTS
      : normalizeRiskMatrixComments(initialComments, false);
  const rawSelectedCellId = String(restoreState?.selectedCellId || '').trim();
  const selectedCellId =
    isAggregateCellId(rawSelectedCellId) || isCanonicalCellId(rawSelectedCellId) ? rawSelectedCellId : '';
  const derivedSelectionState = parseSelectionStateFromCell(selectedCellId);
  const nextValence = VALID_VALENCES.has(String(restoreState?.valence || ''))
    ? (restoreState?.valence as RiskValence)
    : DEFAULT_VALENCE;
  const parsedIntensity = Number(restoreState?.intensity);
  const nextIntensity = Number.isFinite(parsedIntensity) && parsedIntensity > 0 ? parsedIntensity : DEFAULT_INTENSITY;
  const modal = Boolean(restoreState?.modal && selectedCellId);

  return {
    comments: nextComments,
    modal,
    selectedCellId: modal ? selectedCellId : '',
    existingComments: modal ? getCommentsForCellRecords(selectedCellId, nextComments) : [],
    comment: typeof restoreState?.comment === 'string' ? restoreState.comment : '',
    valence: nextValence,
    intensity: nextIntensity,
    heatmap: buildHeatmapFromComments(nextComments),
    activeCategoryX: restoreState?.activeCategoryX ?? derivedSelectionState?.activeCategoryX ?? null,
    activeCategoryY: restoreState?.activeCategoryY ?? derivedSelectionState?.activeCategoryY ?? null,
    activeSubcategoryX: restoreState?.activeSubcategoryX ?? derivedSelectionState?.activeSubcategoryX ?? null,
    activeSubcategoryY: restoreState?.activeSubcategoryY ?? derivedSelectionState?.activeSubcategoryY ?? null,
    hoveredRowIndex: null,
    hoveredColIndex: null,
    openCommentGroups: {
      opportunity: true,
      risk: true,
    },
  };
};

const resolveAtlasAssetPath = (value = '') => {
  const normalizedValue = String(value || '').trim();
  if (!normalizedValue) return '';
  return normalizedValue.startsWith('/') ? buildPublicUrlPath(normalizedValue) : normalizedValue;
};

class RiskMatrix extends Component<RiskMatrixProps, RiskMatrixState> {
  constructor(props: RiskMatrixProps) {
    super(props);

    this.state = buildInitialRiskMatrixState(props.restoreState, props.initialComments);
  }

  componentDidMount() {
    const { onRestoreApplied = null, restoreState = null } = this.props;
    if (typeof onRestoreApplied === 'function' && hasRestoreState(restoreState)) {
      onRestoreApplied();
    }
  }

  componentDidUpdate(prevProps: RiskMatrixProps) {
    if (prevProps.initialComments === this.props.initialComments || hasRestoreState(this.props.restoreState)) return;
    const comments = normalizeRiskMatrixComments(this.props.initialComments, false);
    if (comments.length === 0 && !Array.isArray(this.props.initialComments)) return;
    this.setState({
      comments,
      heatmap: buildHeatmapFromComments(comments),
      existingComments: this.getCommentsForCell(this.state.selectedCellId, comments),
    });
  }

  // The demo's own matrix, with its seeded notes and atlas scenarios.
  isDemo = () => !Array.isArray(this.props.initialComments);

  getCategories = (): RiskCategory[] =>
    Array.isArray(this.props.categories) ? this.props.categories : RISK_MATRIX_CATEGORIES;

  getGeneratedSeverityAssessments = (): RiskMatrixSeverityAssessment[] =>
    Array.isArray(this.props.generatedSeverityAssessments)
      ? this.props.generatedSeverityAssessments.filter(
          (entry) =>
            entry &&
            typeof entry === 'object' &&
            ((typeof entry.xLevelId === 'string' &&
              entry.xLevelId.trim() &&
              typeof entry.yLevelId === 'string' &&
              entry.yLevelId.trim()) ||
              (SEVERITY_LEVELS.includes(entry.likelihood as RiskSeverityLevel) &&
                SEVERITY_LEVELS.includes(entry.impact as RiskSeverityLevel))) &&
            typeof entry.summary === 'string' &&
            entry.summary.trim(),
        )
      : [];

  // The grid of sub-sections under the main one, and whether the window now closing should scroll to it.
  detailRef = React.createRef<HTMLElement>();
  scrollToDetailOnClosed = false;

  // A square of the main grid opens its notes in the window and its sub-sections' grid below, which the window
  // hides. Closing that window brings the grid below into view; a sub-section's own window leaves the page still.
  closeModal = () => {
    this.scrollToDetailOnClosed = isAggregateCellId(this.state.selectedCellId);
    this.setState({
      modal: false,
      selectedCellId: '',
      existingComments: [],
      comment: '',
      valence: DEFAULT_VALENCE,
      intensity: DEFAULT_INTENSITY,
    });
  };

  // After the window has gone and focus is back on the square that opened it, which may itself scroll the page.
  handleModalClosed = () => {
    if (!this.scrollToDetailOnClosed) return;
    this.scrollToDetailOnClosed = false;
    window.requestAnimationFrame(() => {
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      this.detailRef.current?.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    });
  };

  toggleCommentGroup = (valence: RiskValence) => {
    this.setState((previous) => ({
      openCommentGroups: {
        ...previous.openCommentGroups,
        [valence]: !previous.openCommentGroups[valence],
      },
    }));
  };

  getCellValue = (catY: string, catX: string) => this.state.heatmap[`${catY}_${catX}`] || 0;

  getCommentsForCell = (cellId: string, comments: RiskCommentRecord[] = this.state.comments): RiskCommentRecord[] =>
    getCommentsForCellRecords(cellId, comments);

  getRestoreState = (): RiskMatrixRestoreState => ({
    comments: this.state.comments,
    modal: this.state.modal,
    selectedCellId: this.state.selectedCellId,
    comment: this.state.comment,
    valence: this.state.valence,
    intensity: this.state.intensity,
    activeCategoryX: this.state.activeCategoryX,
    activeCategoryY: this.state.activeCategoryY,
    activeSubcategoryX: this.state.activeSubcategoryX,
    activeSubcategoryY: this.state.activeSubcategoryY,
  });

  getHeatmapMaxMagnitude = () => Math.max(6, ...Object.values(this.state.heatmap).map((value) => Math.abs(value)));

  getCellAriaLabel = (columnArea: string, rowArea: string, value: number) => {
    const values = { place: tr('{columnArea} versus {rowArea}', { columnArea, rowArea }) };
    if (value === 0) {
      return this.isDemo()
        ? tr('{place}, no seeded signal yet. Open aggregated notes.', values)
        : tr('{place}, no notes. Open aggregated notes.', values);
    }

    const balance = { ...values, balance: formatRiskMatrixValue(value) };
    return value > 0
      ? tr('{place}, opportunity balance {balance}. Open aggregated notes.', balance)
      : tr('{place}, risk balance {balance}. Open aggregated notes.', balance);
  };

  getSubCellAriaLabel = (catX: string, subX: string, catY: string, subY: string, value: number, notes: number) => {
    const place = tr('{columnArea} {columnSubarea} versus {rowArea} {rowSubarea}', {
      columnArea: catX,
      columnSubarea: subX,
      rowArea: catY,
      rowSubarea: subY,
    });
    if (notes === 0) {
      return this.isDemo()
        ? tr('{place}, no seeded signal yet. Open detailed notes.', { place })
        : tr('{place}, no notes. Open detailed notes.', { place });
    }

    const values = { place, balance: formatRiskMatrixValue(value), count: notes };
    if (value > 0) {
      return trPlural(
        notes,
        '{place}, opportunity balance {balance}, {count} note. Open detailed notes.',
        '{place}, opportunity balance {balance}, {count} notes. Open detailed notes.',
        values,
      );
    }
    if (value < 0) {
      return trPlural(
        notes,
        '{place}, risk balance {balance}, {count} note. Open detailed notes.',
        '{place}, risk balance {balance}, {count} notes. Open detailed notes.',
        values,
      );
    }
    return trPlural(
      notes,
      '{place}, even balance {balance}, {count} note. Open detailed notes.',
      '{place}, even balance {balance}, {count} notes. Open detailed notes.',
      values,
    );
  };

  openModalForCell = (selectedCellId: string, statePatch: Partial<RiskMatrixState> = {}) => {
    const existingComments = this.getCommentsForCell(selectedCellId);

    this.setState({
      ...statePatch,
      modal: true,
      selectedCellId,
      existingComments,
      comment: '',
      valence: DEFAULT_VALENCE,
      intensity: DEFAULT_INTENSITY,
    } as Pick<RiskMatrixState, keyof RiskMatrixState>);
  };

  handleKeyActivate = (event: React.KeyboardEvent<HTMLElement>, callback: () => void) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      callback();
    }
  };

  handleCategoryXClick = (categoryXName: string) => {
    this.setState((prevState) => ({
      activeCategoryX: prevState.activeCategoryX === categoryXName ? null : categoryXName,
      activeSubcategoryX: null,
    }));
  };

  handleCategoryYClick = (categoryYName: string) => {
    this.setState((prevState) => ({
      activeCategoryY: prevState.activeCategoryY === categoryYName ? null : categoryYName,
      activeSubcategoryY: null,
    }));
  };

  handleSubcategoryXClick = (subcategoryXName: string | null) => {
    this.setState((prevState) => ({
      activeSubcategoryX: prevState.activeSubcategoryX === subcategoryXName ? null : subcategoryXName,
    }));
  };

  handleSubcategoryYClick = (subcategoryYName: string | null) => {
    this.setState((prevState) => ({
      activeSubcategoryY: prevState.activeSubcategoryY === subcategoryYName ? null : subcategoryYName,
    }));
  };

  handleCellClick = (catY: string, catX: string) => {
    const selectedCellId = `${catX}_vs_${catY}`;

    this.openModalForCell(selectedCellId, {
      activeCategoryX: catX,
      activeCategoryY: catY,
      activeSubcategoryX: null,
      activeSubcategoryY: null,
    });
  };

  handleSubCellClick = (subY: string, subX: string) => {
    const { activeCategoryX, activeCategoryY } = this.state;
    if (!activeCategoryX || !activeCategoryY) return;

    const selectedCellId = `${activeCategoryX}.${subX}.${activeCategoryY}.${subY}`;

    this.openModalForCell(selectedCellId, {
      activeSubcategoryX: subX,
      activeSubcategoryY: subY,
    });
  };

  handleSaveComment = () => {
    const { comment, intensity, selectedCellId, valence } = this.state;

    if (isAggregateCellId(selectedCellId)) return;

    const trimmedComment = comment.trim();
    if (!selectedCellId || !trimmedComment) return;

    const record: RiskCommentRecord = {
      cell: selectedCellId,
      comment: trimmedComment,
      valence,
      intensity: Number(intensity),
    };
    const newComment = this.isDemo() ? enrichRiskMatrixCommentRecord(record) : record;

    this.setState((prevState) => {
      const comments = [...prevState.comments, newComment];

      return {
        comments,
        heatmap: buildHeatmapFromComments(comments),
        existingComments: this.getCommentsForCell(selectedCellId, comments),
        comment: '',
        valence: DEFAULT_VALENCE,
        intensity: DEFAULT_INTENSITY,
      };
    });
  };

  handleValenceChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextValence = event.target.value === 'risk' ? 'risk' : 'opportunity';
    this.setState({ valence: nextValence });
  };
  handleCommentChange = (event: React.ChangeEvent<HTMLTextAreaElement>) =>
    this.setState({ comment: event.target.value });
  handleIntensityChange = (event: React.ChangeEvent<HTMLInputElement>) =>
    this.setState({ intensity: Number(event.target.value) });

  handleCellMouseEnter = (rowIndex: number, colIndex: number) =>
    this.setState({
      hoveredRowIndex: rowIndex,
      hoveredColIndex: colIndex,
    });

  handleCellMouseLeave = () =>
    this.setState({
      hoveredRowIndex: null,
      hoveredColIndex: null,
    });

  // A note's link to its atlas topic leaves the matrix for the atlas, so the window shuts first.
  openAtlasTopic = (nodeId: string) => {
    this.closeModal();
    this.scrollToDetailOnClosed = false;
    this.props.onOpenAtlasNode?.(nodeId);
  };

  renderMainGrid = () => {
    const { activeCategoryX, activeCategoryY, hoveredColIndex, hoveredRowIndex } = this.state;
    const categories = this.getCategories();
    const numCategories = categories.length;
    const demo = this.isDemo();

    return (
      <section className={styles.sectionCard}>
        <div className={`${styles.gridScroll} ${styles.pinnedScroll}`}>
          <div
            className={styles.gridContainer}
            style={{
              gridTemplateColumns: `122px repeat(${numCategories}, minmax(104px, 1fr))`,
              // At least its columns' least widths, so a pinned label travels the whole scroll.
              minWidth: `max(980px, ${122 + numCategories * (104 + 8)}px)`,
              gridTemplateRows: `auto repeat(${numCategories}, minmax(78px, auto))`,
            }}
          >
            <div
              className={clsx(styles.cell, styles.cornerCell, styles.axisTop, styles.axisLeft)}
              style={{ gridColumn: 1, gridRow: 1 }}
            >
              <span>Y / X</span>
            </div>

            {categories.map((catX, index) => (
              <button
                key={`header-x-${catX.name}`}
                type="button"
                className={clsx(
                  styles.cell,
                  styles.headerCell,
                  styles.axisTop,
                  activeCategoryX === catX.name && styles.activeHeaderCell,
                )}
                style={{ gridColumn: index + 2, gridRow: 1 }}
                data-testid={`ce-risk-matrix-header-x-${toTestIdFragment(catX.name)}`}
                aria-pressed={activeCategoryX === catX.name}
                onClick={() => this.handleCategoryXClick(catX.name)}
                onKeyDown={(event) => this.handleKeyActivate(event, () => this.handleCategoryXClick(catX.name))}
              >
                {catX.name}
              </button>
            ))}

            {categories.map((catY, rowIndex) => (
              <React.Fragment key={`row-${catY.name}`}>
                <button
                  type="button"
                  className={clsx(
                    styles.cell,
                    styles.headerCell,
                    styles.axisLeft,
                    activeCategoryY === catY.name && styles.activeHeaderCell,
                  )}
                  style={{ gridColumn: 1, gridRow: rowIndex + 2 }}
                  data-testid={`ce-risk-matrix-header-y-${toTestIdFragment(catY.name)}`}
                  aria-pressed={activeCategoryY === catY.name}
                  onClick={() => this.handleCategoryYClick(catY.name)}
                  onKeyDown={(event) => this.handleKeyActivate(event, () => this.handleCategoryYClick(catY.name))}
                >
                  {catY.name}
                </button>

                {categories.map((catX, colIndex) => {
                  const isDiagonal = rowIndex === colIndex;
                  const cellValue = isDiagonal ? 0 : this.getCellValue(catY.name, catX.name);
                  const selectedCellId = `${catX.name}_vs_${catY.name}`;
                  const hasValue = cellValue !== 0;
                  const atlasScenarioCount =
                    isDiagonal || !demo ? 0 : getRiskMatrixAtlasScenarioCountForCell(selectedCellId);
                  const isHovered = rowIndex === hoveredRowIndex && colIndex === hoveredColIndex;
                  const isHighlighted = !isDiagonal && (catY.name === activeCategoryY || catX.name === activeCategoryX);

                  if (isDiagonal) {
                    return (
                      <div
                        key={`cell-${rowIndex}-${colIndex}`}
                        className={clsx(styles.cell, styles.diagonalCell)}
                        style={{ gridColumn: colIndex + 2, gridRow: rowIndex + 2 }}
                      >
                        {/* i18n-ignore: a bullet sign, not words */}
                        &bull;
                      </div>
                    );
                  }

                  return (
                    <button
                      key={`cell-${rowIndex}-${colIndex}`}
                      type="button"
                      className={clsx(
                        styles.cell,
                        styles.gridCell,
                        !hasValue && styles.emptyCell,
                        atlasScenarioCount > 0 && styles.gridCellLinked,
                        isHighlighted && styles.highlighted,
                        isHovered && hasValue && styles.popOutEffect,
                      )}
                      style={{
                        gridColumn: colIndex + 2,
                        gridRow: rowIndex + 2,
                        backgroundColor: riskCellFill(cellValue, this.getHeatmapMaxMagnitude()),
                      }}
                      data-testid={`ce-risk-matrix-cell-${toTestIdFragment(catX.name)}-vs-${toTestIdFragment(catY.name)}`}
                      aria-label={this.getCellAriaLabel(catX.name, catY.name, cellValue)}
                      onMouseEnter={() => this.handleCellMouseEnter(rowIndex, colIndex)}
                      onMouseLeave={this.handleCellMouseLeave}
                      onFocus={() => this.handleCellMouseEnter(rowIndex, colIndex)}
                      onBlur={this.handleCellMouseLeave}
                      onClick={() => this.handleCellClick(catY.name, catX.name)}
                    >
                      {hasValue && <span className={styles.cellValue}>{formatRiskMatrixValue(cellValue)}</span>}
                    </button>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      </section>
    );
  };

  renderSubGrid = () => {
    const { activeCategoryX, activeCategoryY, activeSubcategoryX, activeSubcategoryY } = this.state;
    const categories = this.getCategories();
    const categoryX = categories.find((cat) => cat.name === activeCategoryX);
    const categoryY = categories.find((cat) => cat.name === activeCategoryY);
    if (!categoryX || !categoryY) return null;

    return (
      <RiskMatrixDetail
        sectionRef={this.detailRef}
        columns={categoryX}
        rows={categoryY}
        highlightedColumn={activeSubcategoryX}
        highlightedRow={activeSubcategoryY}
        demo={this.isDemo()}
        notesFor={(cellId) => this.getCommentsForCell(cellId)}
        atlasCountFor={getRiskMatrixAtlasScenarioCountForCell}
        cellLabel={(subX, subY, value, notes) =>
          this.getSubCellAriaLabel(categoryX.name, subX, categoryY.name, subY, value, notes)
        }
        onHighlightColumn={this.handleSubcategoryXClick}
        onHighlightRow={this.handleSubcategoryYClick}
        onOpenCell={this.handleSubCellClick}
      />
    );
  };

  renderCommentComposer = () => {
    const { comment, intensity, selectedCellId, valence } = this.state;
    const { readOnly = false } = this.props;

    if (readOnly || isAggregateCellId(selectedCellId)) return null;

    return (
      <div className={styles.modalComposer}>
        <div className={styles.modalInputGroup}>
          <label className={styles.modalLabel} htmlFor="risk-matrix-comment-input">
            {tr('Comment')}
          </label>
          <textarea
            id="risk-matrix-comment-input"
            className={styles.commentInput}
            data-testid="ce-risk-matrix-comment-input"
            placeholder={tr('Add a concrete note.')}
            value={comment}
            onChange={this.handleCommentChange}
            rows={4}
          />
        </div>

        <fieldset className={styles.modalFieldset}>
          <legend className={styles.modalLegend}>{tr('Signal type')}</legend>
          <label className={styles.radioOption} htmlFor="risk-matrix-opportunity">
            <input
              id="risk-matrix-opportunity"
              checked={valence === 'opportunity'}
              name="risk-matrix-valence"
              type="radio"
              value="opportunity"
              onChange={this.handleValenceChange}
            />
            {KINDS.opportunity.word}
          </label>
          <label className={styles.radioOption} htmlFor="risk-matrix-risk">
            <input
              id="risk-matrix-risk"
              checked={valence === 'risk'}
              name="risk-matrix-valence"
              type="radio"
              value="risk"
              onChange={this.handleValenceChange}
            />
            {KINDS.risk.word}
          </label>
        </fieldset>

        <div className={styles.modalInputGroup}>
          <label className={styles.modalLabel} htmlFor="risk-matrix-intensity">
            {tr('Intensity')}
            <span className={styles.intensityValue}>{intensity}</span>
          </label>
          <input
            id="risk-matrix-intensity"
            className={styles.intensityInput}
            data-testid="ce-risk-matrix-intensity-input"
            max="10"
            min="1"
            name="intensity"
            step="1"
            type="range"
            value={intensity}
            onChange={this.handleIntensityChange}
          />
        </div>

        <button
          type="button"
          className={styles.modalButton}
          data-testid="ce-risk-matrix-save-comment"
          disabled={!comment.trim()}
          onClick={this.handleSaveComment}
        >
          {tr('Save')}
        </button>
      </div>
    );
  };

  renderAtlasScenarioCards = (scenarios: RiskMatrixAtlasScenario[]) => {
    if (!Array.isArray(scenarios) || scenarios.length === 0) return null;
    const { onOpenAtlasNode = null } = this.props;

    return (
      <section aria-label={tr('Related atlas scenario visualizations')}>
        <div className={styles.atlasScenarioGrid}>
          {scenarios.map((scenario) => {
            const atlasHref = buildAtlasNodeRoute(scenario.atlasNodeId, {
              demo: true,
              returnTo: readWindowLocationPath(),
            });
            const atlasLinkLabel = scenario.atlasNodeLabel;
            const atlasLinkAriaLabel = tr('Open atlas node {node}', { node: scenario.atlasNodeLabel });
            const atlasLinkTestId = `ce-risk-matrix-atlas-link-${toTestIdFragment(scenario.id)}`;

            return (
              <article
                key={scenario.id}
                className={styles.atlasScenarioCard}
                data-testid="ce-risk-matrix-atlas-scenario-card"
              >
                <div className={styles.atlasScenarioContent}>
                  <div className={styles.atlasScenarioHeader}>
                    <div className={styles.atlasScenarioHeaderMain}>
                      {scenario.image ? (
                        <img
                          className={styles.atlasScenarioImage}
                          src={resolveAtlasAssetPath(scenario.image)}
                          alt={scenario.imageAlt || tr('{title} visualization', { title: scenario.title })}
                        />
                      ) : (
                        <div className={styles.atlasScenarioImageFallback} aria-hidden="true">
                          <span>{scenario.atlasNodeLabel}</span>
                        </div>
                      )}
                      <div className={styles.atlasScenarioTitleBlock}>
                        <span className={styles.atlasScenarioNodeLabel}>{scenario.atlasNodeLabel}</span>
                        <h4 className={styles.atlasScenarioTitle}>{scenario.title}</h4>
                        <p className={styles.atlasScenarioSummary}>{scenario.summary}</p>
                        <div
                          className={styles.atlasScenarioMetaLine}
                          aria-label={tr('{level} confidence, {timeHorizon}', {
                            level: scenario.confidence,
                            timeHorizon: scenario.timeHorizon,
                          })}
                        >
                          <span className={styles.atlasScenarioMetaPill}>
                            {tr('{level} confidence', { level: scenario.confidence })}
                          </span>
                          <span className={styles.atlasScenarioMetaPill}>{scenario.timeHorizon}</span>
                        </div>
                      </div>
                    </div>
                    <span className={clsx(styles.kindPill, styles.atlasScenarioValence, styles[scenario.valence])}>
                      {scenario.valence}
                    </span>
                  </div>
                  <div className={styles.atlasScenarioMechanism}>
                    <span>{tr('Why it matters')}</span>
                    <p>{scenario.primaryMechanism}</p>
                  </div>
                  {Array.isArray(scenario.historicalAnchors) && scenario.historicalAnchors.length > 0 && (
                    <div className={styles.atlasScenarioAnchors} aria-label={tr('Historical anchors')}>
                      {scenario.historicalAnchors.map((anchor) => (
                        <div key={`${scenario.id}-${anchor.name}`} className={styles.atlasScenarioAnchorChip}>
                          <img
                            className={styles.atlasScenarioAnchorAvatar}
                            src={resolveAtlasAssetPath(anchor.avatar)}
                            alt={anchor.name}
                          />
                          <div className={styles.atlasScenarioAnchorCopy}>
                            <span className={styles.atlasScenarioAnchorName}>{anchor.name}</span>
                            {anchor.role && <span className={styles.atlasScenarioAnchorRole}>{anchor.role}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {typeof onOpenAtlasNode === 'function' ? (
                    <button
                      type="button"
                      className={styles.atlasScenarioLink}
                      aria-label={atlasLinkAriaLabel}
                      data-testid={atlasLinkTestId}
                      onClick={() => onOpenAtlasNode(scenario.atlasNodeId, this.getRestoreState())}
                    >
                      <FontAwesomeIcon icon={faNetworkWired} className={styles.atlasScenarioLinkIcon} />
                      <span className={styles.atlasScenarioLinkLabel}>{atlasLinkLabel}</span>
                      <FontAwesomeIcon icon={faExternalLinkAlt} className={styles.atlasScenarioLinkIconTrailing} />
                    </button>
                  ) : (
                    <a
                      className={styles.atlasScenarioLink}
                      aria-label={atlasLinkAriaLabel}
                      data-testid={atlasLinkTestId}
                      href={atlasHref}
                    >
                      <FontAwesomeIcon icon={faNetworkWired} className={styles.atlasScenarioLinkIcon} />
                      <span className={styles.atlasScenarioLinkLabel}>{atlasLinkLabel}</span>
                      <FontAwesomeIcon icon={faExternalLinkAlt} className={styles.atlasScenarioLinkIconTrailing} />
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    );
  };

  renderNote = (entry: RiskCommentRecord, key: string, isAggregateSelection: boolean) => {
    const { atlasTopics = null, commentEyebrow, onOpenAtlasNode = null } = this.props;
    const kind = KINDS[entry.valence];
    const topic =
      typeof onOpenAtlasNode === 'function' ? findAtlasTopicForQuestions(entry.questionIds, atlasTopics || []) : null;
    const figureName = String(entry.historicalFigure?.name || '').trim();
    const figureAvatar = figureName ? getHistoricalFigureAvatarByName(figureName) : '';
    const corpusRefs = Array.isArray(entry.corpusRefs) ? entry.corpusRefs.filter(Boolean) : [];
    const sourceCitations = getRiskMatrixCorpusSourceCitationItems(corpusRefs).slice(0, 2);

    return (
      <li key={key} className={styles.noteCard} data-testid="ce-risk-matrix-note">
        <div className={styles.noteTop}>
          <span className={styles.kindPill}>
            <FontAwesomeIcon icon={kind.icon} aria-hidden="true" /> {kind.word}
          </span>
          <span className={styles.noteEyebrow}>
            {isAggregateSelection ? tr('Sub-overlap') : commentEyebrow || tr('Seeded note')}
          </span>
          {/* The meter is drawn for the eye; the words say the same. */}
          <span className={styles.noteIntensity}>
            <span className={styles.meter} aria-hidden="true">
              {INTENSITY_STEPS.map((step) => (
                <span key={step} className={step < Math.round(entry.intensity) ? styles.meterOn : undefined} />
              ))}
            </span>
            {tr('Intensity {intensity}', { intensity: entry.intensity })}
          </span>
        </div>
        <h5 className={styles.noteTitle}>{isAggregateSelection ? formatCellPath(entry.cell) : kind.signal}</h5>
        <p className={styles.noteText}>{entry.comment}</p>
        {entry.participantCount ? (
          <p className={styles.noteMuted}>
            {trPlural(entry.participantCount, 'From {count} participant', 'From {count} participants', {
              count: entry.participantCount,
            })}
          </p>
        ) : null}

        {figureName && (
          <div className={styles.commentFigureRow}>
            {figureAvatar ? (
              <img className={styles.commentFigureAvatar} src={figureAvatar} alt={figureName} />
            ) : (
              <div className={styles.commentFigureAvatarFallback} aria-hidden="true">
                {figureName.charAt(0)}
              </div>
            )}
            <div className={styles.commentFigureCopy}>
              <span className={styles.commentFigureName}>{figureName}</span>
              {entry.historicalFigure?.role && <span className={styles.noteMuted}>{entry.historicalFigure.role}</span>}
            </div>
          </div>
        )}

        {sourceCitations.length > 0 && (
          <div className={styles.noteMuted}>
            {sourceCitations.length > 1 ? tr('Sources:') : tr('Source:')}{' '}
            {sourceCitations.map((citation, citationIndex) => (
              <React.Fragment key={`${citation.label}-${citation.url || citationIndex}`}>
                {citationIndex > 0 && <span aria-hidden="true"> • </span>}
                {citation.url ? (
                  <a className={styles.noteLink} href={citation.url} target="_blank" rel="noopener noreferrer">
                    {citation.label}
                  </a>
                ) : (
                  <span>{citation.label}</span>
                )}
              </React.Fragment>
            ))}
          </div>
        )}

        {topic ? (
          <button
            type="button"
            className={clsx(styles.noteLink, styles.noteAtlasLink)}
            data-ce-control-appearance="frameless"
            data-testid="ce-risk-matrix-note-atlas-link"
            onClick={() => this.openAtlasTopic(topic.nodeId)}
          >
            {tr('Open in the atlas: {topic}', { topic: topic.label })}
            <FontAwesomeIcon icon={faArrowRight} aria-hidden="true" />
          </button>
        ) : null}
      </li>
    );
  };

  // One column per kind, under a band of its colour that folds its notes away.
  renderNoteColumn = (valence: RiskValence, entries: RiskCommentRecord[], isAggregateSelection: boolean) => {
    const kind = KINDS[valence];
    const isOpen = this.state.openCommentGroups[valence] !== false;
    const listId = `ce-risk-matrix-comment-list-${valence}`;

    return (
      <section className={clsx(styles.noteColumn, styles[valence])}>
        <h4 className={styles.noteBandHeading}>
          <button
            type="button"
            className={styles.noteBand}
            data-ce-control-appearance="frameless"
            aria-expanded={isOpen}
            aria-controls={listId}
            aria-label={trPlural(entries.length, '{kind}, {count} note', '{kind}, {count} notes', {
              kind: kind.title,
              count: entries.length,
            })}
            onClick={() => this.toggleCommentGroup(valence)}
          >
            <FontAwesomeIcon icon={kind.icon} aria-hidden="true" />
            <span className={styles.noteBandTitle}>{kind.title}</span>
            <span className={styles.noteBandCount}>{entries.length}</span>
            <FontAwesomeIcon icon={isOpen ? faCaretUp : faCaretDown} aria-hidden="true" />
          </button>
        </h4>
        {!isOpen ? null : entries.length === 0 ? (
          <p id={listId} className={styles.emptyState}>
            {kind.empty}
          </p>
        ) : (
          <ul id={listId} className={styles.noteList} data-testid={listId}>
            {entries.map((entry, index) => this.renderNote(entry, `${entry.cell}-${index}`, isAggregateSelection))}
          </ul>
        )}
      </section>
    );
  };

  renderModal = () => {
    const { existingComments, modal, selectedCellId } = this.state;

    const isAggregateSelection = isAggregateCellId(selectedCellId);
    const atlasScenarios = (
      this.isDemo() ? getRiskMatrixAtlasScenariosForCell(selectedCellId) : []
    ) as RiskMatrixAtlasScenario[];
    const opportunityComments = existingComments.filter((entry) => entry.valence === 'opportunity');
    const riskComments = existingComments.filter((entry) => entry.valence === 'risk');
    const notes = existingComments.length;
    const notesLabel = trPlural(notes, '{count} note', '{count} notes', { count: notes });
    const opportunities = opportunityComments.length;
    const risks = riskComments.length;
    const modalMeta = [
      existingComments.length > 0
        ? tr('{notes}: {opportunities}, {risks}', {
            notes: notesLabel,
            opportunities: trPlural(opportunities, '{count} opportunity', '{count} opportunities', {
              count: opportunities,
            }),
            risks: trPlural(risks, '{count} risk', '{count} risks', { count: risks }),
          })
        : notesLabel,
      atlasScenarios.length > 0
        ? trPlural(atlasScenarios.length, '{count} linked atlas overlap', '{count} linked atlas overlaps', {
            count: atlasScenarios.length,
          })
        : '',
    ]
      .filter(Boolean)
      .join(' • ');

    return (
      <Modal
        isOpen={modal}
        toggle={this.closeModal}
        onClosed={this.handleModalClosed}
        fade={false}
        size="lg"
        centered
        labelledBy="ce-risk-matrix-modal-title"
        modalClassName={styles.riskMatrixCommentModal}
        backdropClassName={styles.riskMatrixBackdrop}
        contentClassName={styles.riskMatrixModalContent}
      >
        <div className={styles.modalSurface} data-testid="ce-risk-matrix-modal">
          <header className={styles.modalHeader}>
            <div>
              <h3 id="ce-risk-matrix-modal-title" className={styles.modalTitle}>
                {formatSelectionTitle(selectedCellId)}
              </h3>
              <p className={styles.modalMeta}>{modalMeta}</p>
            </div>
            <button
              type="button"
              className={styles.modalCloseButton}
              data-ce-control-appearance="frameless"
              aria-label={tr('Close')}
              onClick={this.closeModal}
            >
              <FontAwesomeIcon icon={faTimes} aria-hidden="true" />
            </button>
          </header>

          {this.renderAtlasScenarioCards(atlasScenarios)}

          {existingComments.length > 0 ? (
            <div className={styles.noteColumns} data-testid="ce-risk-matrix-comment-list">
              {this.renderNoteColumn('opportunity', opportunityComments, isAggregateSelection)}
              {this.renderNoteColumn('risk', riskComments, isAggregateSelection)}
            </div>
          ) : (
            <p className={styles.emptyState}>{tr('No notes yet.')}</p>
          )}

          {this.renderCommentComposer()}
        </div>
      </Modal>
    );
  };

  render() {
    const { activeCategoryX, activeCategoryY } = this.state;
    const { embedded = false } = this.props;
    const generatedSeverityAssessments = this.getGeneratedSeverityAssessments();

    return (
      <div className={clsx(styles.container, embedded && styles.embedded)} data-testid="ce-risk-matrix">
        <div className={styles.shell}>
          {generatedSeverityAssessments.length > 0 ? (
            <RiskMatrixGeneratedSeverity
              assessments={generatedSeverityAssessments}
              axes={this.props.generatedSeverityAxes || null}
            />
          ) : (
            <>
              {this.renderMainGrid()}
              {activeCategoryX && activeCategoryY && this.renderSubGrid()}
            </>
          )}
        </div>

        {generatedSeverityAssessments.length === 0 && this.renderModal()}
      </div>
    );
  }
}

export default RiskMatrix;
