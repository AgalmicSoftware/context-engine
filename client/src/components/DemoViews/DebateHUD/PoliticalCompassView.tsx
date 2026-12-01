import React, { useEffect, useRef, useState } from 'react';

import { debateData, voterProfiles } from '../../../variables/demo/debateData';
import { ThemeContext, darkTheme, soften, useTheme } from './debateHudTheme';
import { getDemoAvatarByName } from '../../../utilities/ui/demoAvatars.js';
import { generateBlockieDataUrl } from '../../../utilities/ui/blockieAvatars.js';
import { buildPublicRoute } from '../../../utilities/ui/publicUrl.js';
import { compassLayoutFor, layoutPointLabels } from './compassNarrowLayout';
import { CompassEdgeLabels, CompassPointLabel } from './CompassNarrowLabels';
import { tr } from '../../../utilities/i18n/translate';

type CompassPoint = {
  name: string;
  x: number;
  y: number;
  color?: string;
  type?: string;
  comment?: string;
  profileUsername?: string;
  profileUrl?: string;
  // A participant's own avatar; demo figures find theirs by name.
  avatarUrl?: string;
};

type LegendEntry = { label: string; shape: 'circle' | 'diamond' | 'square' | 'ring' };

type Compass = {
  xAxis: {
    label?: string;
    left: string;
    right: string;
  };
  yAxis: {
    top: string;
    bottom: string;
  };
  points: CompassPoint[];
  // What the markers stand for; the demo's figures when not given, none when empty.
  legend?: LegendEntry[];
};

const DEMO_LEGEND: LegendEntry[] = [
  { label: tr('Debater'), shape: 'circle' },
  { label: tr('Tweeter'), shape: 'diamond' },
  { label: tr('Insider / Historical'), shape: 'square' },
];

const LegendMarker = ({ shape }: { shape: LegendEntry['shape'] }) => {
  const marker = { fill: 'var(--ce-text-muted)', stroke: 'var(--ce-document-canvas)', strokeWidth: 1 };
  return (
    <svg width="12" height="12" aria-hidden="true">
      {shape === 'diamond' ? (
        <polygon points="6,1 11,6 6,11 1,6" {...marker} />
      ) : shape === 'square' ? (
        <rect x="1" y="1" width="10" height="10" rx="1.5" {...marker} />
      ) : shape === 'ring' ? (
        <circle cx="6" cy="6" r="4.5" fill="none" stroke="var(--ce-text-muted)" strokeWidth="2" />
      ) : (
        <circle cx="6" cy="6" r="5" {...marker} />
      )}
    </svg>
  );
};

type VoterProfile = {
  affiliation?: string;
  role?: string;
  keyClaims?: string[];
  policyPositions?: Array<{
    topic: string;
    position: string;
  }>;
  themes?: string[];
};

type CompassQuote = {
  type?: string;
  text: string;
  url?: string;
  source?: string;
};

type TooltipState = {
  name: string;
  comment: string;
  color: string;
  left: number;
  top: number;
};

type PoliticalCompassProps = {
  compass: Compass;
  compact?: boolean;
};

type FullscreenIconProps = {
  expand: boolean;
};

type PoliticalCompassViewProps = {
  selectedDebateId?: number;
};

type StandalonePoliticalCompassProps = PoliticalCompassProps & {
  theme?: typeof darkTheme;
};

const compassQuotes: Record<string, CompassQuote[]> = {};
const voterProfileMap = voterProfiles as Record<string, VoterProfile | undefined>;

const getCompassPointProfileHref = (point?: CompassPoint | null): string => {
  const profileUrl = String(point?.profileUrl || '').trim();
  if (profileUrl) {
    return profileUrl.startsWith('/') ? buildPublicRoute(profileUrl) : profileUrl;
  }

  const profileUsername = String(point?.profileUsername || '').trim();
  if (!profileUsername) return '';
  return buildPublicRoute(`/su/${encodeURIComponent(profileUsername)}`);
};

const PoliticalCompass = ({ compass, compact = true }: PoliticalCompassProps) => {
  const T = useTheme();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const [hoveredPoint, setHoveredPoint] = useState<string | null>(null);
  const [selectedPoint, setSelectedPoint] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [tooltipState, setTooltipState] = useState<TooltipState | null>(null);

  useEffect(() => {
    setSelectedPoint(null);
    setHoveredPoint(null);
    setTooltipState(null);
  }, [compass]);

  useEffect(() => {
    if (!isFullscreen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isFullscreen]);

  // The chart is laid out for the width it is drawn at: narrow, as on a phone, it has its own geometry, and at
  // every width its text is sized to stay readable once the drawing is scaled. Full screen draws it anew.
  const [drawnWidth, setDrawnWidth] = useState(0);
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || typeof ResizeObserver === 'undefined') return undefined;
    const read = () => {
      const width = Math.round(wrapper.querySelector('svg')?.getBoundingClientRect().width || 0);
      if (width > 0) setDrawnWidth(width);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [isFullscreen]);
  const { narrow, geometry, pointFontPx } = compassLayoutFor(drawnWidth);
  const { svgW, svgH, padX, padY, edgeFontPx } = geometry;
  const cW = svgW - 2 * padX;
  const cH = svgH - 2 * padY;
  const cx = padX + cW / 2;
  const cy = padY + cH / 2;
  const edgeLabelStyle: React.CSSProperties = {
    fontSize: `${edgeFontPx}px`,
    fontWeight: 800,
    fill: 'var(--ce-document-text)',
  };
  const getPointComment = (point?: CompassPoint | null) =>
    typeof point?.comment === 'string' ? point.comment.trim() : '';
  const getPointSlug = (pointName?: string) =>
    String(pointName || 'point')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const getPointTestId = (pointName?: string) => `ce-political-compass-point-${getPointSlug(pointName)}`;

  const updateTooltipPosition = (
    event: React.MouseEvent<SVGGElement>,
    point: CompassPoint,
    pointComment = getPointComment(point),
  ) => {
    if (!pointComment) {
      setTooltipState(null);
      return;
    }

    const wrapper = wrapperRef.current;
    if (!wrapper || typeof event?.clientX !== 'number' || typeof event?.clientY !== 'number') {
      return;
    }

    const wrapperRect = wrapper.getBoundingClientRect();
    const tooltipEl = tooltipRef.current;
    const offset = 16;
    const cursorLeft = event.clientX - wrapperRect.left;
    const cursorTop = event.clientY - wrapperRect.top;
    let left = cursorLeft + offset;
    let top = cursorTop + offset;

    if (tooltipEl) {
      const tooltipWidth = tooltipEl.offsetWidth || 250;
      const tooltipHeight = tooltipEl.offsetHeight || 0;
      const preferredTop = cursorTop - tooltipHeight - offset;

      top = preferredTop >= 8 ? preferredTop : cursorTop + offset;

      if (wrapperRect.width > 0) {
        const maxLeft = wrapperRect.width - tooltipWidth - 8;
        left = Math.min(Math.max(left, 8), Math.max(maxLeft, 8));
      } else {
        left = Math.max(left, 8);
      }

      if (wrapperRect.height > 0) {
        const maxTop = wrapperRect.height - tooltipHeight - 8;
        top = Math.min(Math.max(top, 8), Math.max(maxTop, 8));
      } else {
        top = Math.max(top, 8);
      }
    } else {
      left = Math.max(left, 8);
      top = Math.max(top, 8);
    }

    setTooltipState({
      name: point.name,
      comment: pointComment,
      color: point.color || T.accent,
      left,
      top,
    });
  };

  const handlePointMouseEnter = (event: React.MouseEvent<SVGGElement>, point: CompassPoint, pointComment: string) => {
    setHoveredPoint(point.name);

    if (pointComment) {
      updateTooltipPosition(event, point, pointComment);
      return;
    }

    setTooltipState(null);
  };

  const handlePointMouseLeave = () => {
    setHoveredPoint(null);
    setTooltipState(null);
  };

  // The four quadrants in the arrangement people know from the familiar four-colour picture: red and blue above,
  // green and yellow below, bright, under a fine grid. The colours are each theme's own, chosen to carry the
  // document's text colour: the axes, the dots and the names' outlines are drawn in it.
  const quadColors = {
    topLeft: 'var(--ce-chart-quadrant-top-left)',
    topRight: 'var(--ce-chart-quadrant-top-right)',
    bottomLeft: 'var(--ce-chart-quadrant-bottom-left)',
    bottomRight: 'var(--ce-chart-quadrant-bottom-right)',
  };
  const gridLines = Array.from({ length: 19 }, (_, index) => (index + 1) / 20).filter((share) => share !== 0.5);
  const getAvatarBaseRadius = (point: CompassPoint) => {
    if (point?.type === 'historical') return 16;
    if (point?.type === 'debater') return 13;
    return 11;
  };

  const pointLayouts = compass.points.map((point) => {
    const px = padX + point.x * cW;
    const py = padY + cH - point.y * cH;
    const pointComment = getPointComment(point);
    const isHovered = hoveredPoint === point.name;
    const isSelected = selectedPoint === point.name;
    const isActive = isHovered || isSelected;
    const showInlineLabel = point.type === 'debater' || isSelected || (isHovered && !pointComment);
    const size = point.type === 'debater' ? 10 : 7;
    const activeSize = size + 3;
    const avatarInfo = point.avatarUrl
      ? { url: point.avatarUrl, fallbackSeed: point.name }
      : getDemoAvatarByName(point.name);
    const avatarRadius = getAvatarBaseRadius(point) + (isActive ? 3 : 0);

    return {
      point,
      px,
      py,
      pointComment,
      isSelected,
      isActive,
      showInlineLabel,
      size,
      activeSize,
      avatarInfo,
      avatarRadius,
    };
  });

  const avatarPointLayouts = pointLayouts.filter(
    (
      layout,
    ): layout is typeof layout & {
      avatarInfo: NonNullable<typeof layout.avatarInfo>;
    } => Boolean(layout.avatarInfo?.url),
  );

  // Names that always show are placed first, so one shown on hover never moves them.
  const labelFontPx = (point: CompassPoint) => pointFontPx + (point.type === 'debater' ? 1 : 0);
  const labelBoxes = layoutPointLabels(
    pointLayouts
      .filter((layout) => layout.showInlineLabel)
      .sort((a, b) => Number(b.point.type === 'debater') - Number(a.point.type === 'debater'))
      .map(({ point, px, py, size }) => ({
        key: point.name,
        name: point.name,
        px,
        py,
        size,
        fontPx: labelFontPx(point),
      })),
    pointLayouts,
    { left: padX, top: padY, right: padX + cW, bottom: padY + cH },
    narrow ? 0.55 : 0.45,
  );

  const getShape = (point: CompassPoint, px: number, py: number, size: number) => {
    if (point.type === 'participant') {
      // Under an avatar, or alone when there is none: the ring the legend shows.
      return (
        <circle cx={px} cy={py} r={size} fill="var(--ce-document-canvas)" stroke={point.color} strokeWidth={2.5} />
      );
    }
    if (point.type === 'tweeter') {
      const d = size * 0.9;
      return <polygon points={`${px},${py - d} ${px + d},${py} ${px},${py + d} ${px - d},${py}`} />;
    } else if (point.type === 'insider' || point.type === 'historical') {
      const s = size * 1.4;
      return <rect x={px - s / 2} y={py - s / 2} width={s} height={s} rx={2} />;
    }
    return <circle cx={px} cy={py} r={size} />;
  };

  const FullscreenIcon = ({ expand }: FullscreenIconProps) => (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {expand ? (
        <>
          <polyline points="1,5 1,1 5,1" />
          <polyline points="11,1 15,1 15,5" />
          <polyline points="15,11 15,15 11,15" />
          <polyline points="5,15 1,15 1,11" />
        </>
      ) : (
        <>
          <polyline points="5,1 5,5 1,5" />
          <polyline points="11,5 15,5 15,1" />
          <polyline points="11,15 11,11 15,11" />
          <polyline points="1,11 5,11 5,15" />
        </>
      )}
    </svg>
  );

  const compassContent = (
    <>
      <div style={{ textAlign: 'center', marginBottom: isFullscreen ? 20 : compact ? 12 : 6, position: 'relative' }}>
        <div
          style={{
            fontSize: isFullscreen ? 22 : 16,
            fontWeight: 700,
            color: T.text,
            letterSpacing: '-0.01em',
          }}
        >
          {compass.xAxis.label || tr('Where everyone stands')}
        </div>
      </div>

      {selectedPoint &&
        (() => {
          const profile = voterProfileMap[selectedPoint];
          const quotes = compassQuotes[selectedPoint] || [];
          const sp = compass.points.find((p) => p.name === selectedPoint);
          const pointComment = getPointComment(sp);
          const profileHref = getCompassPointProfileHref(sp);
          // Text keeps the panel's own colour; a point's colour marks it only as
          // a border and tint, since a marker colour need not read as text here.
          // A profile link is underlined, so it reads as one in the panel's own colour.
          const selectedPointTitleStyle: React.CSSProperties = {
            color: T.text,
            textDecoration: profileHref ? 'underline' : 'none',
            fontWeight: 700,
            fontSize: 15,
          };
          const selectedPointCitationStyle: React.CSSProperties = {
            color: T.text,
            textDecoration: profileHref ? 'underline' : 'none',
          };
          const qLabel = sp
            ? (sp.y > 0.5 ? compass.yAxis.top : compass.yAxis.bottom) +
              ' / ' +
              (sp.x > 0.5 ? compass.xAxis.right : compass.xAxis.left)
            : '';

          return (
            <div
              style={{
                background: T.surface,
                padding: isFullscreen ? 20 : 16,
                borderRadius: T.radius,
                border: `1px solid ${T.border}`,
                fontSize: 12,
                color: T.text,
                textAlign: 'left',
                marginTop: 8,
                boxShadow: T.shadow,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 10,
                }}
              >
                <div>
                  {profileHref ? (
                    <a href={profileHref} style={selectedPointTitleStyle} target="_blank" rel="noopener noreferrer">
                      {selectedPoint}
                    </a>
                  ) : (
                    <span style={selectedPointTitleStyle}>{selectedPoint}</span>
                  )}
                  {profile && (
                    <span style={{ fontSize: 11, color: T.textMuted, marginLeft: 8 }}>
                      {profile.affiliation}
                      {profile.role ? ` · ${profile.role}` : ''}
                    </span>
                  )}
                </div>
                {qLabel && (
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 8px',
                      borderRadius: 10,
                      background: soften((sp && sp.color) || T.accent, 0.1),
                      color: T.text,
                      fontWeight: 600,
                    }}
                  >
                    {qLabel}
                  </span>
                )}
              </div>

              {pointComment ? (
                <div
                  style={{
                    fontSize: 13,
                    fontStyle: 'italic',
                    color: T.text,
                    padding: 12,
                    background: soften((sp && sp.color) || T.accent, 0.08),
                    borderRadius: T.radiusSm,
                    borderLeft: `3px solid ${(sp && sp.color) || T.accent}`,
                    lineHeight: 1.6,
                  }}
                >
                  {/* A participant's comment is the AI's reading of them, not a quotation. */}
                  <div style={{ marginBottom: 8 }}>
                    {/* i18n-ignore: quotation marks around quoted text */}
                    {sp?.type === 'participant' ? pointComment : <>&quot;{pointComment}&quot;</>}
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      fontStyle: 'normal',
                      fontWeight: 700,
                      color: T.text,
                    }}
                  >
                    {profileHref ? (
                      <a
                        href={profileHref}
                        style={selectedPointCitationStyle}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        — {selectedPoint}
                      </a>
                    ) : (
                      <span style={selectedPointCitationStyle}>— {selectedPoint}</span>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {profile && profile.keyClaims && profile.keyClaims.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <div
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          color: T.textMuted,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          marginBottom: 6,
                        }}
                      >
                        {tr('Why this quadrant')}
                      </div>
                      {profile.keyClaims.slice(0, 3).map((c, i) => (
                        <div
                          key={i}
                          style={{
                            fontSize: 12,
                            color: T.text,
                            padding: '4px 0',
                            borderBottom:
                              i < Math.min(profile.keyClaims?.length || 0, 3) - 1
                                ? `1px solid ${T.borderLight}`
                                : 'none',
                            lineHeight: 1.5,
                          }}
                        >
                          <span style={{ color: (sp && sp.color) || T.accent, marginRight: 6, fontWeight: 700 }}>
                            →
                          </span>
                          {c}
                        </div>
                      ))}
                    </div>
                  )}

                  {quotes.length > 0 && (
                    <div
                      style={{
                        marginBottom: profile && profile.policyPositions && profile.policyPositions.length ? 12 : 0,
                      }}
                    >
                      <div
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          color: T.textMuted,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          marginBottom: 6,
                        }}
                      >
                        {quotes[0].type === 'tweet' ? tr('From their posts') : tr('From interviews')}
                      </div>
                      {quotes.map((q, i) => (
                        <div
                          key={i}
                          style={{
                            fontSize: 11,
                            color: T.textLight,
                            padding: 10,
                            background: soften(T.accent, 0.03),
                            borderRadius: T.radiusSm,
                            marginBottom: 6,
                            lineHeight: 1.5,
                            borderLeft: `3px solid ${soften((sp && sp.color) || T.accent, 0.4)}`,
                          }}
                        >
                          <div style={{ fontStyle: 'italic', marginBottom: q.url || q.source ? 4 : 0 }}>
                            {/* i18n-ignore: quotation marks around quoted text */}
                            &quot;{q.text}
                            {/* i18n-ignore: quotation marks around quoted text */}
                            {q.text.length >= 158 ? '…' : ''}&quot;
                          </div>
                          {q.url && (
                            <a
                              href={q.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                fontSize: 10,
                                color: T.accent,
                                textDecoration: 'none',
                              }}
                            >
                              {tr('View original →')}
                            </a>
                          )}
                          {q.source && !q.url && <span style={{ fontSize: 10, color: T.textMuted }}>— {q.source}</span>}
                        </div>
                      ))}
                    </div>
                  )}

                  {profile && profile.policyPositions && profile.policyPositions.length > 0 && (
                    <div>
                      <div
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          color: T.textMuted,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          marginBottom: 6,
                        }}
                      >
                        {tr('Policy positions')}
                      </div>
                      {profile.policyPositions.slice(0, 2).map((p, i) => (
                        <div key={i} style={{ fontSize: 11, padding: '3px 0', lineHeight: 1.5 }}>
                          <span style={{ fontWeight: 600, color: (sp && sp.color) || T.accent }}>{p.topic}:</span>{' '}
                          <span style={{ color: T.textLight }}>{p.position}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {profile && profile.themes && profile.themes.length > 0 && (
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 10 }}>
                      {profile.themes.map((t, i) => (
                        <span
                          key={i}
                          style={{
                            fontSize: 9,
                            padding: '2px 7px',
                            borderRadius: 10,
                            background: T.bg,
                            border: `1px solid ${T.borderLight}`,
                            color: T.textMuted,
                          }}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })()}

      <div ref={wrapperRef} data-testid="ce-political-compass-chart-wrapper" style={{ position: 'relative' }}>
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          style={{
            width: '100%',
            maxWidth: isFullscreen ? 'min(90vh, 90vw)' : compact ? 600 : 'none',
            height: 'auto',
            display: 'block',
            margin: isFullscreen ? '0 auto 24px' : '0 auto 16px',
            background: 'var(--ce-document-surface)',
            border: `1px solid ${T.border}`,
            borderRadius: T.radiusSm,
          }}
        >
          <rect x={padX} y={padY} width={cW / 2} height={cH / 2} fill={quadColors.topLeft} />
          <rect x={cx} y={padY} width={cW / 2} height={cH / 2} fill={quadColors.topRight} />
          <rect x={padX} y={cy} width={cW / 2} height={cH / 2} fill={quadColors.bottomLeft} />
          <rect x={cx} y={cy} width={cW / 2} height={cH / 2} fill={quadColors.bottomRight} />
          <g stroke="var(--ce-document-canvas)" strokeWidth="1" opacity="0.55" data-testid="ce-political-compass-grid">
            {gridLines.map((share) => (
              <React.Fragment key={share}>
                <line x1={padX + share * cW} y1={padY} x2={padX + share * cW} y2={padY + cH} />
                <line x1={padX} y1={padY + share * cH} x2={padX + cW} y2={padY + share * cH} />
              </React.Fragment>
            ))}
          </g>

          <line x1={padX} y1={cy} x2={padX + cW} y2={cy} stroke="var(--ce-document-text)" strokeWidth="2.5" />
          <line x1={cx} y1={padY} x2={cx} y2={padY + cH} stroke="var(--ce-document-text)" strokeWidth="2.5" />

          <rect x={padX} y={padY} width={cW} height={cH} fill="none" stroke="var(--ce-document-text)" strokeWidth="2" />

          <CompassEdgeLabels
            xAxis={compass.xAxis}
            yAxis={compass.yAxis}
            geometry={geometry}
            narrow={narrow}
            style={edgeLabelStyle}
          />

          {pointLayouts.map(
            ({ point, px, py, pointComment, isSelected, isActive, showInlineLabel, size, activeSize }) => {
              const labelBox = labelBoxes.get(point.name);
              return (
                <g
                  key={point.name}
                  data-testid={getPointTestId(point.name)}
                  onMouseEnter={(event) => handlePointMouseEnter(event, point, pointComment)}
                  onMouseMove={(event) => {
                    if (pointComment) {
                      updateTooltipPosition(event, point, pointComment);
                    }
                  }}
                  onMouseLeave={handlePointMouseLeave}
                  onClick={() => setSelectedPoint(isSelected ? null : point.name)}
                  style={{ cursor: 'pointer' }}
                >
                  {isActive && <circle cx={px} cy={py} r={activeSize + 6} fill={point.color} opacity={0.2} />}

                  {/* Always render the original shape as a base layer / broken-image fallback */}
                  <g fill={point.color} stroke="var(--ce-document-canvas)" strokeWidth={isActive ? 2.5 : 1.5}>
                    {getShape(point, px, py, isActive ? activeSize : size)}
                  </g>

                  {showInlineLabel && labelBox && (
                    <CompassPointLabel
                      box={labelBox}
                      color={point.color}
                      bold={point.type === 'debater'}
                      fontPx={labelFontPx(point)}
                    />
                  )}
                </g>
              );
            },
          )}
        </svg>
        {avatarPointLayouts.map(({ point, px, py, isActive, avatarInfo, avatarRadius }) => (
          <img
            key={`${point.name}-avatar`}
            data-testid={`${getPointTestId(point.name)}-avatar`}
            src={avatarInfo.url}
            alt=""
            aria-hidden="true"
            onError={(event) => {
              const fallbackSrc = generateBlockieDataUrl(
                avatarInfo?.fallbackSeed || `demo-avatar:${getPointSlug(point.name)}`,
                8,
                4,
              );
              if (!fallbackSrc || event.currentTarget.src === fallbackSrc) return;
              event.currentTarget.src = fallbackSrc;
            }}
            style={{
              position: 'absolute',
              left: `${(px / svgW) * 100}%`,
              top: `${(py / svgH) * 100}%`,
              width: `${((avatarRadius * 2) / svgW) * 100}%`,
              aspectRatio: '1 / 1',
              transform: 'translate(-50%, -50%)',
              borderRadius: '50%',
              objectFit: 'cover',
              background: 'var(--ce-document-canvas)',
              border: `${isActive ? 2.5 : 1.5}px solid var(--ce-document-canvas)`,
              boxShadow: `0 0 0 ${isActive ? 2 : 1}px ${point.color}`,
              pointerEvents: 'none',
            }}
          />
        ))}

        {tooltipState && (
          <div
            ref={tooltipRef}
            data-testid="ce-political-compass-tooltip"
            style={{
              position: 'absolute',
              left: `${tooltipState.left}px`,
              top: `${tooltipState.top}px`,
              maxWidth: 250,
              padding: '10px 12px',
              borderRadius: 12,
              background: 'var(--ce-tooltip-bg)',
              color: 'var(--ce-tooltip-text)',
              boxShadow: 'var(--ce-shadow-raised)',
              border: `1px solid ${soften(tooltipState.color || T.accent, 0.22)}`,
              fontFamily: 'var(--ce-font-mono)',
              lineHeight: 1.5,
              pointerEvents: 'none',
              zIndex: 4,
            }}
          >
            {/* The name keeps the tooltip's own text colour: a point's colour marks it only
                as the border, since a marker colour need not read on the tooltip. */}
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: 'var(--ce-tooltip-text)',
                marginBottom: 6,
              }}
            >
              {tooltipState.name}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ce-tooltip-text)' }}>{tooltipState.comment}</div>
          </div>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          gap: 20,
          justifyContent: 'center',
          fontSize: 11,
          color: T.textMuted,
          marginBottom: 8,
        }}
      >
        {(compass.legend ?? DEMO_LEGEND).map((entry) => (
          <span key={entry.label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <LegendMarker shape={entry.shape} /> {entry.label}
          </span>
        ))}
      </div>
    </>
  );

  return isFullscreen ? (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'color-mix(in srgb, var(--ce-document-canvas) 97%, transparent)',
        zIndex: 200,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 32,
        overflow: 'auto',
      }}
    >
      <button
        onClick={() => setIsFullscreen(false)}
        title={tr('Exit fullscreen')}
        style={{
          position: 'absolute',
          top: 16,
          right: 16,
          width: 36,
          height: 36,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: '50%',
          border: `1px solid ${T.border}`,
          background: T.surface,
          cursor: 'pointer',
          color: T.textMuted,
          opacity: 0.3,
          transition: 'opacity 0.15s ease',
          zIndex: 201,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.opacity = '1';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.opacity = '0.3';
        }}
      >
        <FullscreenIcon expand={false} />
      </button>
      <div style={{ width: '100%', maxWidth: 'min(90vh, 900px)' }}>{compassContent}</div>
    </div>
  ) : (
    <div
      style={{
        width: compact ? 'auto' : '100%',
        background: compact ? T.surface : 'transparent',
        border: compact ? `1px solid ${T.border}` : 'none',
        borderRadius: compact ? T.radius : 0,
        padding: compact ? 24 : 8,
        marginBottom: 16,
        boxShadow: compact ? T.shadow : 'none',
        position: 'relative',
      }}
    >
      <button
        onClick={() => setIsFullscreen(true)}
        title={tr('Fullscreen')}
        style={{
          position: 'absolute',
          top: compact ? 12 : 8,
          right: compact ? 12 : 8,
          width: 30,
          height: 30,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 6,
          border: 'none',
          background: 'transparent',
          cursor: 'pointer',
          color: T.textMuted,
          opacity: 0.3,
          transition: 'opacity 0.15s ease',
          zIndex: 2,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.opacity = '1';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.opacity = '0.3';
        }}
      >
        <FullscreenIcon expand={true} />
      </button>
      {compassContent}
    </div>
  );
};

const PoliticalCompassView = ({ selectedDebateId }: PoliticalCompassViewProps) => {
  useTheme();
  const debate = debateData.find((item) => item.id === selectedDebateId) || debateData[0];

  if (!debate || !debate.compass) return null;

  return (
    <div style={{ maxWidth: 900 }}>
      <PoliticalCompass compass={debate.compass} />
    </div>
  );
};

const StandalonePoliticalCompass = ({
  compass,
  theme = darkTheme,
  compact = false,
}: StandalonePoliticalCompassProps) => (
  <ThemeContext.Provider value={theme || darkTheme}>
    <PoliticalCompass compass={compass} compact={compact} />
  </ThemeContext.Provider>
);

export { PoliticalCompass, StandalonePoliticalCompass };
export default PoliticalCompassView;
