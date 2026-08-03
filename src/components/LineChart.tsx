import React, { useState } from 'react';
import { View, Text, StyleSheet, LayoutChangeEvent, Pressable } from 'react-native';
import Svg, {
  Polyline, Polygon, Circle, Line, Text as SvgText, G, Rect, Defs, LinearGradient, Stop,
} from 'react-native-svg';
import { colors, fontSize, radius, spacing } from '../theme';

export interface LinePoint {
  label: string;
  /** null = no data for this x; the line skips that point. */
  value: number | null;
}

export interface LineSeries {
  name: string;
  color: string;
  data: LinePoint[];
  /** "left" or "right" — for dual-axis overlay (default "left"). */
  yAxis?: 'left' | 'right';
  /** Format the value for the tooltip + axis label. */
  format?: (v: number) => string;
  /**
   * Optional second line in the tooltip, e.g. the Friel zone a Form value sits
   * in. A number alone ("−14") does not say whether that is good.
   */
  describe?: (v: number) => { label: string; color: string } | undefined;
  /** Fill the band between the line and the baseline. For single-series charts. */
  area?: boolean;
  /**
   * Draw each point as a ring with a translucent centre rather than a solid
   * dot. This is the DEFAULT for sparse series; pass false to force plain dots.
   */
  hollowDots?: boolean;
  /** Dashed stroke — for a reference/derived series that shouldn't compete. */
  dashed?: boolean;
  /** Line weight. Defaults to 2.4 for the primary series feel. */
  width?: number;
}

interface Props {
  title?: string;
  subtitle?: string;
  series: LineSeries[];
  height?: number;
  /** Optional dashed horizontal target line on the LEFT axis. */
  targetLeft?: number;
  /** Optional dashed horizontal target line on the RIGHT axis. */
  targetRight?: number;
  /**
   * Show each series' most recent value as a coloured readout in the header's
   * top-right — the number people actually came for, without tapping.
   */
  showLatest?: boolean;
  /**
   * Shaded reference bands on the LEFT axis, drawn behind everything. Lets a
   * chart interpret itself instead of showing a bare line (Friel's Form zones
   * are the motivating case).
   */
  bandsLeft?: Array<{ from: number; to: number; color: string; opacity?: number }>;
  emptyMessage?: string;
}

/**
 * Multi-series line chart with:
 *   - Optional dual y-axis (overlay two metrics with very different scales)
 *   - Tap-to-show tooltip — tap anywhere on the chart, get a vertical guide
 *     line snapping to the nearest x-index and a labeled value for every
 *     active series at that x.
 *   - Null-tolerant: gaps in data render as gaps in the line.
 *
 * Built on react-native-svg + Pressable. No gesture-handler dependency.
 */
export function LineChart({
  title, subtitle, series, height = 220, targetLeft, targetRight, bandsLeft, showLatest,
  emptyMessage,
}: Props) {
  const [w, setW] = useState(0);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const onLayout = (e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width);

  // All series share the same x-axis (same length). Use the first series'
  // labels for axis ticks.
  const xLen = Math.max(0, ...series.map((s) => s.data.length));
  const labels = series[0]?.data.map((d) => d.label) ?? [];

  // Compute padding based on whether we have right-axis series
  const hasRight = series.some((s) => s.yAxis === 'right');
  const padL = 36;
  const padR = hasRight ? 36 : 8;
  const padT = 12;
  const padB = 26;
  const innerW = Math.max(0, w - padL - padR);
  const innerH = Math.max(0, height - padT - padB);
  // Headroom so a point at the axis max doesn't render its dot above the top
  // gridline (which looks like it's escaping the chart).
  const TOP_INSET = 6;
  const plotH = Math.max(0, innerH - TOP_INSET);

  // Independent scale per axis
  const leftValues = series
    .filter((s) => (s.yAxis ?? 'left') === 'left')
    .flatMap((s) => s.data.map((d) => d.value).filter((v): v is number => typeof v === 'number'));
  const rightValues = series
    .filter((s) => s.yAxis === 'right')
    .flatMap((s) => s.data.map((d) => d.value).filter((v): v is number => typeof v === 'number'));

  const leftMax = niceMax(Math.max(1, ...leftValues, targetLeft ?? 0));
  const rightMax = niceMax(Math.max(1, ...rightValues, targetRight ?? 0));
  /**
   * The left axis used to run 0 → max, which silently drew any NEGATIVE point
   * below the plot rect — the Form series (fitness − fatigue) is negative most
   * of the time, so most of that chart escaped downward. `leftMin` is 0 for
   * every non-negative series, so those charts render exactly as before.
   */
  // DATA drives the axis; bands are decoration clipped into whatever range the
  // data asks for. Letting a band's outer edge widen the axis pushed the floor
  // to -100 for a series that never went below -28, wasting half the chart.
  const leftMin = Math.min(0, ...leftValues);
  const leftFloor = leftMin < 0 ? -niceMax(-leftMin) : 0;
  const leftSpan = Math.max(1e-6, leftMax - leftFloor);

  // X position for a given index
  const xAt = (i: number) => {
    if (xLen <= 1) return padL + innerW / 2;
    return padL + (i / (xLen - 1)) * innerW;
  };
  const yAt = (v: number, axis: 'left' | 'right' = 'left') => {
    if (axis === 'right') {
      if (rightMax <= 0) return padT + innerH;
      return padT + TOP_INSET + plotH * (1 - v / rightMax);
    }
    return padT + TOP_INSET + plotH * (1 - (v - leftFloor) / leftSpan);
  };

  const handlePress = (e: any) => {
    const x = e.nativeEvent.locationX;
    if (xLen <= 0) return;
    const ratio = Math.max(0, Math.min(1, (x - padL) / innerW));
    const idx = Math.round(ratio * (xLen - 1));
    setActiveIdx(idx === activeIdx ? null : idx);
  };

  const allEmpty = series.every((s) => s.data.every((d) => d.value == null));
  // Point radius from series density — see the dot block below.
  const dotR = xLen <= 16 ? 3.8 : xLen <= 30 ? 2.6 : xLen <= 60 ? 1.8 : 0;

  // Build polyline `points` strings — split into runs separated by nulls so
  // gaps show as breaks in the line instead of straight lines across.
  const seriesRuns = (s: LineSeries) => {
    const runs: { x: number; y: number }[][] = [];
    let current: { x: number; y: number }[] = [];
    s.data.forEach((d, i) => {
      if (d.value == null) {
        if (current.length > 0) { runs.push(current); current = []; }
      } else {
        current.push({ x: xAt(i), y: yAt(d.value, s.yAxis ?? 'left') });
      }
    });
    if (current.length > 0) runs.push(current);
    return runs;
  };

  // Tooltip position + content
  const tooltip = (() => {
    if (activeIdx == null) return null;
    const x = xAt(activeIdx);
    const lines = series.map((s) => {
      const d = s.data[activeIdx];
      const fmt = s.format ?? ((v: number) => String(Math.round(v)));
      const valStr = d?.value == null ? '—' : fmt(d.value);
      const note = d?.value != null ? s.describe?.(d.value) : undefined;
      return { name: s.name, color: s.color, valStr, note };
    });
    const dateLabel = labels[activeIdx] ?? '';
    // Tooltip box dimensions
    const lineH = 16;
    const headerH = 18;
    const padding = 8;
    const noteLines = lines.filter((l) => l.note).length;
    const tooltipW = 150;
    const tooltipH = headerH + (lines.length + noteLines) * lineH + padding;
    // Position: prefer right of guide, flip to left if it would overflow
    let tx = x + 8;
    if (tx + tooltipW > w - 4) tx = x - tooltipW - 8;
    if (tx < 4) tx = 4;
    const ty = padT + 4;
    return { x, tx, ty, tooltipW, tooltipH, lineH, headerH, padding, lines, dateLabel };
  })();

  return (
    <View style={styles.card}>
      {title ? (
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.title}>{title}</Text>
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
          {/*
            With `showLatest` the legend doubles as a readout: name over the most
            recent value, in the series colour. The current number is what the
            chart is usually consulted for, and tapping to find it is a poor
            trade for a line you can already see.
          */}
          <View style={showLatest ? styles.readout : styles.legend}>
            {showLatest ? series.map((s) => {
              const last = [...s.data].reverse().find((d) => d.value != null);
              const fmt = s.format ?? ((v: number) => String(Math.round(v)));
              return (
                <View key={s.name} style={styles.readoutItem}>
                  <Text style={[styles.readoutLabel, s.dashed ? { color: colors.textFaint } : null]}>
                    {s.name}
                  </Text>
                  <Text style={[styles.readoutValue, { color: s.color }]}>
                    {last?.value != null ? fmt(last.value) : '—'}
                  </Text>
                </View>
              );
            }) : series.map((s) => (
              <View key={s.name} style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: s.color }]} />
                <Text style={styles.legendText}>{s.name}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Measure the INNER content width — the padded card's border-box width
          is padding-wider than the content and overflowed the SVG right. */}
      <View onLayout={onLayout}>
      {w > 0 && (
        <Pressable onPress={handlePress}>
          <Svg width={w} height={height}>
            <Defs>
              {series.filter((s) => s.area).map((s) => (
                <LinearGradient key={s.name} id={`area-${slug(s.name)}`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={s.color} stopOpacity="0.28" />
                  <Stop offset="1" stopColor={s.color} stopOpacity="0.02" />
                </LinearGradient>
              ))}
            </Defs>
            {/* Reference bands (left axis), behind the grid and the lines */}
            {bandsLeft?.map((b) => {
              const y1 = yAt(Math.max(b.from, b.to), 'left');
              const y2 = yAt(Math.min(b.from, b.to), 'left');
              const top = Math.max(padT + TOP_INSET, Math.min(y1, y2));
              const bottom = Math.min(padT + innerH, Math.max(y1, y2));
              if (bottom <= top) return null;
              return (
                <Rect
                  key={`band-${b.from}-${b.to}`}
                  x={padL} y={top} width={innerW} height={bottom - top}
                  fill={b.color} opacity={b.opacity ?? 0.13}
                />
              );
            })}

            {/* Zero line, only when the axis actually crosses zero */}
            {leftFloor < 0 && (
              <Line
                x1={padL} x2={padL + innerW}
                y1={yAt(0, 'left')} y2={yAt(0, 'left')}
                stroke={colors.textFaint} strokeWidth={1} strokeDasharray="4,4"
              />
            )}

            {/* Horizontal grid + left y-axis labels (min, mid, max) */}
            {[0, 0.5, 1].map((frac) => {
              const y = padT + TOP_INSET + plotH * (1 - frac);
              const leftVal = leftFloor + leftSpan * frac;
              return (
                <G key={`grid-${frac}`}>
                  <Line x1={padL} y1={y} x2={padL + innerW} y2={y}
                    stroke={colors.border} strokeWidth={1}
                    strokeDasharray={frac === 0 ? undefined : '3,4'} />
                  <SvgText x={padL - 4} y={y + 4}
                    fill={colors.textFaint} fontSize={10} textAnchor="end">
                    {formatAxis(leftVal, leftMax)}
                  </SvgText>
                  {hasRight && (
                    <SvgText x={padL + innerW + 4} y={y + 4}
                      fill={colors.textFaint} fontSize={10} textAnchor="start">
                      {formatAxis(rightMax * frac, rightMax)}
                    </SvgText>
                  )}
                </G>
              );
            })}

            {/* Target lines */}
            {targetLeft != null && targetLeft > 0 && (
              <Line
                x1={padL} x2={padL + innerW}
                y1={yAt(targetLeft, 'left')} y2={yAt(targetLeft, 'left')}
                stroke={colors.warn} strokeWidth={1.2} strokeDasharray="6,4" opacity={0.7}
              />
            )}
            {targetRight != null && targetRight > 0 && hasRight && (
              <Line
                x1={padL} x2={padL + innerW}
                y1={yAt(targetRight, 'right')} y2={yAt(targetRight, 'right')}
                stroke={colors.warn} strokeWidth={1.2} strokeDasharray="6,4" opacity={0.5}
              />
            )}

            {/* Series lines */}
            {series.map((s) => {
              const runs = seriesRuns(s);
              const baseY = yAt(Math.max(0, leftFloor), s.yAxis ?? 'left');
              return (
                <G key={s.name}>
                  {/* Area fill under the curve, drawn first so the line sits on top */}
                  {s.area && runs.map((run, ri) => (
                    run.length < 2 ? null : (
                      <Polygon
                        key={`${s.name}-area-${ri}`}
                        points={[
                          `${run[0].x},${baseY}`,
                          ...run.map((p) => `${p.x},${p.y}`),
                          `${run[run.length - 1].x},${baseY}`,
                        ].join(' ')}
                        fill={`url(#area-${slug(s.name)})`}
                        stroke="none"
                      />
                    )
                  ))}
                  {runs.map((run, ri) => (
                    <Polyline
                      key={`${s.name}-${ri}`}
                      points={run.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={s.width ?? (s.dashed ? 1.6 : 2.4)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray={s.dashed ? '5,4' : undefined}
                      strokeOpacity={s.dashed ? 0.75 : 1}
                    />
                  ))}
                  {/*
                    Dots are RINGS by default and sized by density: generous on a
                    weekly series where each point is a real reading you might
                    tap, shrinking to a marker on a 56-point daily series where
                    big dots would bead the line into unreadability. A dashed
                    reference series gets none at all — it is context, not data
                    you interrogate.
                  */}
                  {!s.dashed && dotR > 0 && s.data.map((d, i) => {
                    if (d.value == null) return null;
                    const active = activeIdx === i;
                    return s.hollowDots === false ? (
                      <Circle
                        key={`${s.name}-pt-${i}`}
                        cx={xAt(i)} cy={yAt(d.value, s.yAxis ?? 'left')}
                        r={active ? dotR + 1.5 : dotR}
                        fill={s.color}
                      />
                    ) : (
                      <Circle
                        key={`${s.name}-pt-${i}`}
                        cx={xAt(i)} cy={yAt(d.value, s.yAxis ?? 'left')}
                        r={active ? dotR + 1.4 : dotR}
                        fill={active ? s.color : colors.bg}
                        fillOpacity={active ? 0.95 : 0.9}
                        stroke={s.color} strokeWidth={active ? 2.2 : 1.8}
                      />
                    );
                  })}
                </G>
              );
            })}

            {/* X-axis labels — show first, last, and a few in between */}
            {labels.map((lbl, i) => {
              if (xLen <= 8 || i === 0 || i === xLen - 1 || i % Math.ceil(xLen / 6) === 0) {
                return (
                  <SvgText
                    key={`xlbl-${i}`}
                    x={xAt(i)} y={padT + innerH + 16}
                    fill={colors.textFaint} fontSize={9} textAnchor="middle"
                  >
                    {lbl}
                  </SvgText>
                );
              }
              return null;
            })}

            {/* Tooltip guide line + box */}
            {tooltip && (
              <G>
                <Line
                  x1={tooltip.x} x2={tooltip.x}
                  y1={padT} y2={padT + innerH}
                  stroke={colors.text} strokeWidth={1} strokeDasharray="4,4" opacity={0.55}
                />
                <Rect
                  x={tooltip.tx} y={tooltip.ty}
                  width={tooltip.tooltipW} height={tooltip.tooltipH}
                  rx={6} ry={6}
                  fill={colors.bg} stroke={colors.border} strokeWidth={1} opacity={0.97}
                />
                <SvgText
                  x={tooltip.tx + tooltip.padding} y={tooltip.ty + 13}
                  fill={colors.textDim} fontSize={10} fontWeight="700"
                >
                  {tooltip.dateLabel}
                </SvgText>
                {/* Rows are laid out cumulatively because a `describe` note
                    adds a second line under its series. */}
                {tooltip.lines.map((line, i) => {
                  const row = tooltip.lines
                    .slice(0, i)
                    .reduce((a, l) => a + (l.note ? 2 : 1), 0);
                  const baseY = tooltip.ty + tooltip.headerH + row * tooltip.lineH;
                  return (
                    <G key={line.name}>
                      <Circle
                        cx={tooltip.tx + tooltip.padding + 4}
                        cy={baseY + 4}
                        r={3} fill={line.color}
                      />
                      <SvgText
                        x={tooltip.tx + tooltip.padding + 12}
                        y={baseY + 7}
                        fill={colors.textDim} fontSize={10}
                      >
                        {line.name}
                      </SvgText>
                      <SvgText
                        x={tooltip.tx + tooltip.tooltipW - tooltip.padding}
                        y={baseY + 7}
                        fill={colors.text} fontSize={11} fontWeight="700" textAnchor="end"
                      >
                        {line.valStr}
                      </SvgText>
                      {line.note && (
                        <SvgText
                          x={tooltip.tx + tooltip.tooltipW - tooltip.padding}
                          y={baseY + tooltip.lineH + 6}
                          fill={line.note.color} fontSize={10} fontWeight="800" textAnchor="end"
                        >
                          {line.note.label}
                        </SvgText>
                      )}
                    </G>
                  );
                })}
              </G>
            )}
          </Svg>
        </Pressable>
      )}
      </View>

      {allEmpty && emptyMessage && (
        <Text style={styles.empty}>{emptyMessage}</Text>
      )}
      {!allEmpty && activeIdx == null && (
        <Text style={styles.hint}>Tap the chart to see exact values for a day.</Text>
      )}
    </View>
  );
}

/**
 * Round up to a readable axis maximum.
 *
 * The old ladder was [1, 2, 2.5, 5, 10], which jumps far too coarsely at the
 * top: a weekly load peaking at 6,000 got a 10,000 axis and a fatigue series
 * peaking at 181 got 200, so between a third and a half of every chart was
 * empty. This ladder keeps at most ~15% headroom above the data.
 */
/** SVG ids must be stable and safe — series names are free text. */
function slug(name: string): string {
  return name.replace(/[^a-zA-Z0-9]/g, '') || 'series';
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const ladder = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 9, 10];
  const nice = ladder.find((x) => n <= x + 1e-9) ?? 10;
  return nice * pow;
}

function formatAxis(v: number, max: number): string {
  if (max >= 100) return String(Math.round(v));
  if (max >= 10) return v.toFixed(0);
  return v.toFixed(1);
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
  },
  header: {
    flexDirection: 'row', justifyContent: 'space-between',
    alignItems: 'flex-start', marginBottom: spacing.sm, gap: spacing.md,
  },
  // flexShrink lets a long subtitle wrap instead of shoving the legend past
  // the card edge; the legend keeps its intrinsic width.
  headerText: { flexShrink: 1, flexGrow: 1 },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '700' },
  subtitle: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },
  legend: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 8,
    justifyContent: 'flex-end', flexShrink: 0,
  },
  readout: { flexDirection: 'row', gap: spacing.md, flexShrink: 0 },
  readoutItem: { alignItems: 'flex-end' },
  readoutLabel: {
    color: colors.textFaint, fontSize: 9, fontWeight: '700',
    letterSpacing: 0.5, textTransform: 'uppercase',
  },
  readoutValue: { fontSize: fontSize.md, fontWeight: '800', marginTop: 1 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: colors.textDim, fontSize: 10, fontWeight: '600' },
  empty: { color: colors.textDim, fontSize: fontSize.sm, textAlign: 'center', paddingVertical: spacing.md },
  hint: { color: colors.textFaint, fontSize: 10, textAlign: 'center', marginTop: 4 },
});
