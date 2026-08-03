import React, { useState } from 'react';
import { View, Text, StyleSheet, LayoutChangeEvent, Pressable } from 'react-native';
import Svg, { Rect, Line, Text as SvgText, G } from 'react-native-svg';
import { colors, fontSize, radius, spacing } from '../theme';

export interface BarPoint {
  /** Short axis label, e.g. the narrow weekday letter. */
  label: string;
  value: number;
  /**
   * Fuller label for the tooltip, e.g. "Saturday" where the axis only has room
   * for "S". Falls back to `label`.
   */
  tooltipLabel?: string;
}

interface Props {
  title: string;
  subtitle?: string;
  data: BarPoint[];
  color?: string;
  height?: number;
  /** Format y-axis / tooltip values. Default rounds to int. */
  format?: (v: number) => string;
  /** Value for the dashed target line. Optional. */
  target?: number;
  emptyMessage?: string;
  /** Hide the Total stat (e.g. sleep hours — a summed total is meaningless). */
  showTotal?: boolean;
  /** Widest a single bar may be drawn, px. Slots keep their spacing regardless. */
  maxBarWidth?: number;
}

export function BarChart({
  title, subtitle, data, color = colors.primary,
  height = 150, format, target, emptyMessage, showTotal = true, maxBarWidth = 18,
}: Props) {
  const [w, setW] = useState(0);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const onLayout = (e: LayoutChangeEvent) => {
    setW(e.nativeEvent.layout.width);
  };

  const fmt = format ?? ((v: number) => String(Math.round(v)));
  const padL = 32;
  const padR = 8;
  const padT = 8;
  const padB = 22;
  const innerW = Math.max(0, w - padL - padR);
  const innerH = Math.max(0, height - padT - padB);

  // Scale y-axis to actual data only — don't let a high target inflate the axis.
  // The target line is drawn only when it falls within the visible range.
  const max = Math.max(1, ...data.map((d) => d.value));
  const niceMax = niceCeil(max);

  const allZero = data.every((d) => d.value === 0);

  // Cap the bar width. With seven days across a full-width card the bars came
  // out ~40px each and read as a solid block; the slot stays the same so the
  // x-positions are unchanged, the drawn bar is just narrower inside it.
  const barGap = 2;   // tighter: the bars are capped narrow, so wide gaps read as holes
  const slotW = data.length > 0
    ? Math.max(2, (innerW - barGap * Math.max(0, data.length - 1)) / data.length)
    : 0;
  const barW = Math.min(slotW, maxBarWidth);
  const barInset = (slotW - barW) / 2;

  const total = data.reduce((sum, d) => sum + d.value, 0);
  const avg = data.length > 0 ? total / data.length : 0;
  const latest = data.length > 0 ? data[data.length - 1].value : 0;

  const handlePress = (e: any) => {
    if (data.length === 0) return;
    const x = e.nativeEvent.locationX;
    if (x < padL || x > padL + innerW) {
      setActiveIdx(null);
      return;
    }
    // Each SLOT (bar + its trailing gap) is the hit region — the drawn bar may
    // be narrower than its slot, but tapping anywhere in the column should work.
    const step = slotW + barGap;
    const idx = Math.max(0, Math.min(data.length - 1, Math.floor((x - padL) / step)));
    setActiveIdx(idx === activeIdx ? null : idx);
  };

  // Tooltip geometry
  const tooltip = (() => {
    if (activeIdx == null || !data[activeIdx]) return null;
    const x = padL + activeIdx * (slotW + barGap) + slotW / 2;
    const valStr = fmt(data[activeIdx].value);
    const label = data[activeIdx].tooltipLabel ?? data[activeIdx].label;
    const tooltipW = 128;
    const tooltipH = 38;
    let tx = x + 8;
    if (tx + tooltipW > w - 4) tx = x - tooltipW - 8;
    if (tx < 4) tx = 4;
    const ty = padT + 4;
    return { x, tx, ty, tooltipW, tooltipH, valStr, label };
  })();

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        {/* flexShrink on the title block, flexShrink:0 on the stats — without
            it a long subtitle pushed Latest/Avg/Total off the right edge. */}
        <View style={styles.headerText}>
          <Text style={styles.title}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        <View style={styles.stats}>
          <Stat label="Latest" value={fmt(latest)} />
          <Stat label="Avg" value={fmt(avg)} />
          {showTotal ? <Stat label="Total" value={fmt(total)} /> : null}
        </View>
      </View>

      {/* Measure the INNER content width here — measuring the padded card
          (styles.card) returns the border-box width, which is padding-wider
          than the content and made the SVG overflow off the right edge. */}
      <View onLayout={onLayout}>
      {w > 0 && (
        <Pressable onPress={handlePress}>
          <Svg width={w} height={height}>
            {/* horizontal grid + y labels: 0, mid, max */}
            {[0, 0.5, 1].map((frac) => {
              const y = padT + innerH * (1 - frac);
              return (
                <G key={frac}>
                  <Line
                    x1={padL} y1={y} x2={padL + innerW} y2={y}
                    stroke={colors.border} strokeWidth={1} strokeDasharray={frac === 0 ? undefined : '3,4'}
                  />
                  <SvgText
                    x={padL - 4} y={y + 4}
                    fill={colors.textFaint} fontSize={10} textAnchor="end"
                  >
                    {fmt(niceMax * frac)}
                  </SvgText>
                </G>
              );
            })}

            {/* target line — only when it fits within the data range */}
            {target && target > 0 && target <= niceMax && (
              <Line
                x1={padL} x2={padL + innerW}
                y1={padT + innerH * (1 - target / niceMax)}
                y2={padT + innerH * (1 - target / niceMax)}
                stroke={colors.warn} strokeWidth={1.5} strokeDasharray="6,4"
              />
            )}

            {/* bars */}
            {data.map((d, i) => {
              const slotX = padL + i * (slotW + barGap);
              const x = slotX + barInset;
              const h = niceMax === 0 ? 0 : innerH * (d.value / niceMax);
              const y = padT + innerH - h;
              const isLast = i === data.length - 1;
              const isActive = activeIdx === i;
              return (
                <G key={i}>
                  <Rect
                    x={x} y={y} width={barW} height={Math.max(0, h)}
                    rx={Math.min(3, barW / 4)}
                    fill={isActive ? color : (isLast ? color : color + 'AA')}
                    opacity={activeIdx != null && !isActive ? 0.5 : 1}
                  />
                  {/* x label every other for dense series */}
                  {(data.length <= 8 || i % 2 === 0 || isLast) && (
                    <SvgText
                      x={slotX + slotW / 2} y={padT + innerH + 14}
                      fill={colors.textFaint} fontSize={9} textAnchor="middle"
                    >
                      {d.label}
                    </SvgText>
                  )}
                </G>
              );
            })}

            {/* Tooltip overlay */}
            {tooltip && (
              <G>
                {/* highlight bar with a darker outline already handled above */}
                <Line
                  x1={tooltip.x} x2={tooltip.x}
                  y1={padT} y2={padT + innerH}
                  stroke={colors.text} strokeWidth={1} strokeDasharray="4,4" opacity={0.4}
                />
                <Rect
                  x={tooltip.tx} y={tooltip.ty}
                  width={tooltip.tooltipW} height={tooltip.tooltipH}
                  rx={6} ry={6}
                  fill={colors.bg} stroke={colors.border} strokeWidth={1} opacity={0.97}
                />
                <SvgText
                  x={tooltip.tx + 8} y={tooltip.ty + 14}
                  fill={colors.textDim} fontSize={10} fontWeight="700"
                >
                  {tooltip.label}
                </SvgText>
                <SvgText
                  x={tooltip.tx + tooltip.tooltipW - 8} y={tooltip.ty + 30}
                  fill={color} fontSize={13} fontWeight="800" textAnchor="end"
                >
                  {tooltip.valStr}
                </SvgText>
              </G>
            )}
          </Svg>
        </Pressable>
      )}
      </View>

      {allZero && emptyMessage && (
        <Text style={styles.empty}>{emptyMessage}</Text>
      )}
      {!allZero && activeIdx == null && data.length > 0 && (
        <Text style={styles.hint}>Tap a bar to see its value.</Text>
      )}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function niceCeil(v: number): number {
  if (v <= 0) return 1;
  // Round up to 2 significant figures — at most ~10% overhead above actual max.
  // Avoids the old coarse [1,2,5,10] steps that jump e.g. 10001→20000.
  const magnitude = Math.pow(10, Math.floor(Math.log10(v)) - 1);
  return Math.ceil(v / magnitude) * magnitude;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.sm,
  },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '700' },
  subtitle: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },
  headerText: { flex: 1, flexShrink: 1, paddingRight: spacing.sm },
  stats: { flexDirection: 'row', gap: spacing.md, flexShrink: 0 },
  stat: { alignItems: 'flex-end' },
  statValue: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  statLabel: { color: colors.textFaint, fontSize: fontSize.xs, letterSpacing: 0.4 },
  empty: { color: colors.textDim, fontSize: fontSize.sm, textAlign: 'center', paddingVertical: spacing.md },
  hint: { color: colors.textFaint, fontSize: 10, textAlign: 'center', marginTop: 4 },
});
