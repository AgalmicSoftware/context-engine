import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './BeeswarmPlot.module.scss';
import { layoutBeeswarmPoints, type BeeswarmLayoutDomain, type BeeswarmLayoutStrategy } from './beeswarmLayout';
import BeeswarmTooltip, {
  resolveTooltipLayout,
  TOOLTIP_MARGIN,
  TOOLTIP_OFFSET,
  type TooltipLayout,
} from './BeeswarmTooltip';
import { tr } from '../../../utilities/i18n/translate';
export {
  buildBeeswarmTooltipSegmentClassName,
  buildBeeswarmTooltipStatClassName,
  normalizeTooltipVoteBreakdown,
  resolveTooltipLayout,
  resolveTooltipPositionStyle,
  resolveTooltipResponseSegmentStyle,
} from './BeeswarmTooltip';

const AXIS_BOTTOM_PADDING = 28;
const POINT_RADIUS = 8;

export type BeeswarmPoint = {
  questionId?: string;
  index?: string | number;
  key?: string | number;
  label?: string;
  x?: number;
  y?: number;
  agrees?: number;
  disagrees?: number;
  unsure?: number;
  total?: number;
  value?: number;
  [key: string]: unknown;
};

type BeeswarmTooltipEvent = {
  clientX?: number;
  clientY?: number;
  currentTarget?: {
    getBoundingClientRect?: () => Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
  };
} | null;

type BeeswarmPointKey = string | number;

type BeeswarmTooltipAnchor = {
  x: number;
  y: number;
  offset: number;
};

type BeeswarmTooltipAnchorInput = {
  wrapperRect: Pick<DOMRect, 'left' | 'top'>;
  targetRect?: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> | null;
  eventX?: number;
  eventY?: number;
  point?: BeeswarmPoint | null;
  pointRadius?: number;
};

export type BeeswarmPlotProps = {
  points?: BeeswarmPoint[];
  className?: string;
  width?: number;
  height?: number;
  minPlotWidth?: number;
  layoutStrategy?: BeeswarmLayoutStrategy;
  domain?: BeeswarmLayoutDomain;
  xPadding?: number;
  axisXPadding?: number;
  axisBottomPadding?: number;
  centerY?: number;
  layoutYRange?: readonly [number, number];
  collisionRadius?: number;
  pointRadius?: number;
  axisLabels?: readonly [string, string];
  ariaLabel?: string;
  testIdPrefix?: string;
  emptyStateText?: string;
  noResponsesText?: string;
  responsesAvailable?: boolean;
  tooltipsEnabled?: boolean;
  tooltipPortal?: boolean;
  renderTooltip?: (point: BeeswarmPoint) => React.ReactNode;
  renderPointLabel?: (point: BeeswarmPoint, index: number) => React.ReactNode;
  getPointStyle?: (point: BeeswarmPoint, index: number) => React.CSSProperties | undefined;
  pointClassName?: string;
  activePointClassName?: string;
  scrollContainerRef?: React.Ref<HTMLDivElement>;
  onHover?: (point: BeeswarmPoint | null) => void;
  onClick?: (point: BeeswarmPoint) => void;
  showIdleSummary?: boolean;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const resolveBeeswarmPointKey = (point: BeeswarmPoint, fallback: number): BeeswarmPointKey => {
  const candidate = [point.key, point.questionId, point.index].find(
    (value) => value !== null && value !== undefined && String(value).trim() !== '',
  );
  return (candidate ?? fallback) as BeeswarmPointKey;
};

const normalizePointPosition = (
  point: BeeswarmPoint = {},
  index: number,
  width: number,
  height: number,
  pointRadius: number,
  axisY: number,
): BeeswarmPoint => {
  const fallbackX = width / 2;
  const fallbackY = height / 2;
  const pointX = Number.isFinite(point?.x) ? Number(point.x) : fallbackX;
  const pointY = Number.isFinite(point?.y)
    ? clamp(Number(point.y), pointRadius + 4, axisY - pointRadius - 4)
    : fallbackY;
  return {
    ...point,
    x: pointX,
    y: pointY,
    key: resolveBeeswarmPointKey(point, index),
  };
};

const normalizeBinaryVoteCount = (value: unknown) => {
  const numericValue = Number(value || 0);
  return Number.isFinite(numericValue) ? numericValue : 0;
};

export const resolveBeeswarmTooltipAnchor = ({
  wrapperRect,
  targetRect,
  eventX,
  eventY,
  point,
  pointRadius = POINT_RADIUS,
}: BeeswarmTooltipAnchorInput): BeeswarmTooltipAnchor => {
  if (targetRect && targetRect.width > 0 && targetRect.height > 0) {
    return {
      x: targetRect.left - wrapperRect.left + targetRect.width / 2,
      y: targetRect.top - wrapperRect.top + targetRect.height / 2,
      offset: Math.max(targetRect.width, targetRect.height) / 2 + TOOLTIP_OFFSET,
    };
  }

  if (Number.isFinite(eventX) && Number.isFinite(eventY)) {
    return {
      x: Number(eventX) - wrapperRect.left,
      y: Number(eventY) - wrapperRect.top,
      offset: pointRadius + TOOLTIP_OFFSET,
    };
  }

  return {
    x: Number(point?.x || 0),
    y: Number(point?.y || 0),
    offset: pointRadius + TOOLTIP_OFFSET,
  };
};

export default function BeeswarmPlot({
  points = [],
  className = '',
  width = 700,
  height = 200,
  minPlotWidth,
  layoutStrategy = 'force',
  domain = 'extent',
  xPadding = 40,
  axisXPadding = 24,
  axisBottomPadding = AXIS_BOTTOM_PADDING,
  centerY,
  layoutYRange,
  collisionRadius = 7,
  pointRadius = POINT_RADIUS,
  axisLabels = [tr('Consensus'), tr('Difference')],
  ariaLabel = tr('Question beeswarm plot'),
  testIdPrefix = 'ce-beeswarm',
  emptyStateText = tr('No questions yet'),
  noResponsesText = tr('No responses yet'),
  responsesAvailable,
  tooltipsEnabled = true,
  tooltipPortal = false,
  renderTooltip,
  renderPointLabel,
  getPointStyle,
  pointClassName = '',
  activePointClassName = '',
  scrollContainerRef,
  onHover,
  onClick,
  showIdleSummary = true,
}: BeeswarmPlotProps) {
  const [hoveredKey, setHoveredKey] = useState<BeeswarmPointKey | null>(null);
  const [pinnedKey, setPinnedKey] = useState<BeeswarmPointKey | null>(null);
  const [singlePointDeselected, setSinglePointDeselected] = useState(false);
  const [tooltipAnchor, setTooltipAnchor] = useState<BeeswarmTooltipAnchor>({
    x: 0,
    y: 0,
    offset: pointRadius + TOOLTIP_OFFSET,
  });
  const [tooltipLayout, setTooltipLayout] = useState<TooltipLayout>({
    left: TOOLTIP_MARGIN,
    top: TOOLTIP_MARGIN,
    horizontal: 'right',
    vertical: 'bottom',
  });
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const hasQuestions = Array.isArray(points) && points.length > 0;
  const hasResponses =
    hasQuestions &&
    (typeof responsesAvailable === 'boolean'
      ? responsesAvailable
      : points.some((point) => normalizeBinaryVoteCount(point?.total) > 0));
  const axisY = height - axisBottomPadding;
  const resolvedCenterY = centerY ?? height / 2;
  const minLayoutY = layoutYRange?.[0] ?? pointRadius + 4;
  const maxLayoutY = layoutYRange?.[1] ?? axisY - pointRadius - 4;

  const positionedPoints = useMemo(() => {
    if (!hasQuestions) return [];
    if (points.length === 1) {
      return [
        normalizePointPosition(
          { ...points[0], x: width / 2, y: resolvedCenterY },
          0,
          width,
          height,
          pointRadius,
          axisY,
        ),
      ];
    }

    return layoutBeeswarmPoints(points, {
      width,
      height,
      strategy: layoutStrategy,
      domain,
      xPadding,
      centerY: resolvedCenterY,
      minY: minLayoutY,
      maxY: maxLayoutY,
      collisionRadius,
    }).map((point, index) => normalizePointPosition(point, index, width, height, pointRadius, axisY));
  }, [
    axisY,
    collisionRadius,
    domain,
    hasQuestions,
    height,
    layoutStrategy,
    maxLayoutY,
    minLayoutY,
    pointRadius,
    points,
    resolvedCenterY,
    width,
    xPadding,
  ]);

  const allowSinglePointAutoPreview = !!showIdleSummary;
  const activeKey = hoveredKey ?? pinnedKey;
  const activeIndex = activeKey == null ? -1 : positionedPoints.findIndex((point) => point.key === activeKey);
  const activePoint =
    activeIndex >= 0
      ? positionedPoints[activeIndex] || null
      : activeKey == null && positionedPoints.length === 1 && !singlePointDeselected && allowSinglePointAutoPreview
        ? positionedPoints[0]
        : null;
  const activePointIsPinned = pinnedKey != null && activePoint?.key === pinnedKey;

  const updateTooltipPosition = (event: BeeswarmTooltipEvent, point: BeeswarmPoint | null = null) => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const wrapperRect = wrapper.getBoundingClientRect();

    const targetRect =
      typeof event?.currentTarget?.getBoundingClientRect === 'function'
        ? event.currentTarget.getBoundingClientRect()
        : null;
    setTooltipAnchor(
      resolveBeeswarmTooltipAnchor({
        wrapperRect,
        targetRect,
        eventX: event?.clientX,
        eventY: event?.clientY,
        point,
        pointRadius,
      }),
    );
  };

  useLayoutEffect(() => {
    if (!activePoint) return;
    const wrapper = wrapperRef.current;
    const tooltip = tooltipRef.current;
    if (!wrapper || !tooltip) return;

    const position = () => {
      const rect = wrapper.getBoundingClientRect();
      const nextLayout = resolveTooltipLayout({
        anchorX: tooltipAnchor.x + (tooltipPortal ? rect.left : 0),
        anchorY: tooltipAnchor.y + (tooltipPortal ? rect.top : 0),
        wrapperWidth: tooltipPortal ? document.documentElement.clientWidth : wrapper.clientWidth || width,
        wrapperHeight: tooltipPortal ? window.innerHeight : wrapper.clientHeight || height,
        tooltipWidth: tooltip.offsetWidth || 0,
        tooltipHeight: tooltip.offsetHeight || 0,
        offset: tooltipAnchor.offset,
      });
      // Plot-local tooltips may extend past the chart; a body portal must stay
      // inside the viewport, with long content scrolling within the popup.
      if (tooltipPortal)
        nextLayout.top = clamp(
          nextLayout.top,
          TOOLTIP_MARGIN,
          Math.max(TOOLTIP_MARGIN, window.innerHeight - tooltip.offsetHeight - TOOLTIP_MARGIN),
        );
      setTooltipLayout((prev) =>
        prev.left === nextLayout.left &&
        prev.top === nextLayout.top &&
        prev.horizontal === nextLayout.horizontal &&
        prev.vertical === nextLayout.vertical
          ? prev
          : nextLayout,
      );
    };
    position();
    if (!tooltipPortal) return;
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [activePoint, height, tooltipAnchor.offset, tooltipAnchor.x, tooltipAnchor.y, tooltipPortal, width]);

  const handleHover = (point: BeeswarmPoint, index: number, event: BeeswarmTooltipEvent = null) => {
    setSinglePointDeselected(false);
    setHoveredKey((point.key ?? index) as BeeswarmPointKey);
    updateTooltipPosition(event, point);
    if (typeof onHover === 'function') onHover(point);
  };

  const clearHover = () => {
    setHoveredKey(null);
    setSinglePointDeselected(false);
    if (typeof onHover === 'function') {
      onHover(pinnedKey == null ? null : positionedPoints.find((point) => point.key === pinnedKey) || null);
    }
  };

  const clearPinnedPoint = () => {
    setPinnedKey(null);
    setHoveredKey(null);
    setSinglePointDeselected(positionedPoints.length === 1);
    if (typeof onHover === 'function') onHover(null);
  };

  const handlePointClick = (point: BeeswarmPoint, index: number, event: BeeswarmTooltipEvent = null) => {
    if (typeof onClick === 'function') {
      onClick(point);
      return;
    }

    const pointKey = (point.key ?? index) as BeeswarmPointKey;
    const isDeselecting = pinnedKey === pointKey;
    setPinnedKey(isDeselecting ? null : pointKey);
    setSinglePointDeselected(positionedPoints.length === 1 && isDeselecting);
    if (!isDeselecting) updateTooltipPosition(event, point);
    if (typeof onHover === 'function') {
      onHover(isDeselecting ? null : point);
    }
  };

  if (!hasQuestions) {
    return (
      <div className={styles.emptyState} data-testid={`${testIdPrefix}-empty`}>
        {emptyStateText}
      </div>
    );
  }

  if (!hasResponses) {
    return (
      <div className={styles.emptyState} data-testid={`${testIdPrefix}-no-responses`}>
        {noResponsesText}
      </div>
    );
  }

  const tooltip =
    activePoint && tooltipsEnabled ? (
      <BeeswarmTooltip
        point={activePoint}
        pinned={activePointIsPinned}
        portal={tooltipPortal}
        layout={tooltipLayout}
        testIdPrefix={testIdPrefix}
        tooltipRef={tooltipRef}
        renderTooltip={renderTooltip}
        onClose={clearPinnedPoint}
      />
    ) : null;

  return (
    <div
      ref={wrapperRef}
      className={[styles.wrapper, className].filter(Boolean).join(' ')}
      data-testid={`${testIdPrefix}-plot`}
      onMouseLeave={clearHover}
    >
      {tooltip ? (
        tooltipPortal ? (
          createPortal(tooltip, document.body)
        ) : (
          tooltip
        )
      ) : showIdleSummary ? (
        <div className={styles.hoverPanel} data-testid={`${testIdPrefix}-hover`}>
          <p className={styles.hoverLabel}>{tr('Hover a question to inspect the split.')}</p>
          <p className={styles.hoverMeta}>{tr('Consensus sits on the left. Difference grows to the right.')}</p>
        </div>
      ) : null}

      <div className={styles.svgShell} ref={scrollContainerRef}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className={styles.beeswarmSvg}
          style={minPlotWidth ? { minWidth: minPlotWidth } : undefined}
          role="img"
          aria-label={ariaLabel}
        >
          <line x1={axisXPadding} y1={axisY} x2={width - axisXPadding} y2={axisY} className={styles.axisLine} />
          <text x={axisXPadding} y={height - 6} className={styles.axisLabel}>
            {axisLabels[0]}
          </text>
          <text x={width - axisXPadding} y={height - 6} textAnchor="end" className={styles.axisLabel}>
            {axisLabels[1]}
          </text>

          {positionedPoints.map((point, index) => {
            const isActive =
              activePoint?.key === point.key ||
              (activeKey == null && positionedPoints.length === 1 && !singlePointDeselected);
            return (
              <g key={point.key}>
                <circle
                  cx={point.x}
                  cy={point.y}
                  r={pointRadius}
                  className={[
                    styles.point,
                    pointClassName,
                    isActive ? styles.pointActive : '',
                    isActive ? activePointClassName : '',
                    styles.pointInteractive,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={getPointStyle?.(point, index)}
                  data-testid={`${testIdPrefix}-point-${index}`}
                  role="button"
                  aria-label={point.label || tr('Point {number}', { number: index + 1 })}
                  aria-pressed={pinnedKey === point.key}
                  onMouseEnter={(event) => handleHover(point, index, event)}
                  onMouseMove={(event) => updateTooltipPosition(event, point)}
                  onFocus={(event) => handleHover(point, index, event)}
                  onBlur={clearHover}
                  onClick={(event) => handlePointClick(point, index, event)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      clearPinnedPoint();
                    } else if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handlePointClick(point, index, event);
                    }
                  }}
                  tabIndex={0}
                />
                {renderPointLabel?.(point, index)}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
