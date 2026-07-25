import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, fontSize, radius } from '../theme';
import { LoadForm } from '../load-form';
import { InfoModal, InfoSection, infoStyles } from './InfoModal';
import * as haptics from '../haptics';

interface Props {
  loadForm: LoadForm;
  /** Card title — callers distinguish "this week" (as-of week-end) vs "last 7 days" (rolling). */
  title: string;
  /** Completed load to plot against the adaptive optimal band. Omit to hide the band bar. */
  weekLoad?: number;
}

// Gauge geometry: the EWMA ratio plotted across the ACWR bands, 0 → 2.2.
const GAUGE_MAX = 2.2;
const GAUGE_SEGMENTS: Array<{ to: number; color: string }> = [
  { to: 0.8, color: '#22D3EE' },   // fresh
  { to: 1.3, color: '#34D399' },   // optimal
  { to: 1.5, color: '#FFD23F' },   // high
  { to: 2.0, color: '#F59E0B' },   // overreach
  { to: GAUGE_MAX, color: '#EF4444' }, // spike
];

/**
 * Load form (ACWR) card — EWMA acute:chronic ratio on a color-banded gauge,
 * plus the adaptive "optimal weekly load" band (chronic × 0.8–1.3) with this
 * week's progress. Shared by TodayScreen and WeekScreen (both variants).
 */
export function AcwrCard({ loadForm, title, weekLoad }: Props) {
  const [infoOpen, setInfoOpen] = useState(false);
  const hasBaseline = loadForm.band !== 'unknown';
  const r = loadForm.adjustedRatio > 0 ? loadForm.adjustedRatio : loadForm.ratio;
  const markerPct = Math.max(0, Math.min(1, r / GAUGE_MAX)) * 100;

  // Optimal-band bar scale: 0 → high × 1.25 so overshoot stays visible.
  const bandScale = loadForm.optimalWeekHigh > 0 ? loadForm.optimalWeekHigh * 1.25 : 0;
  const pct = (v: number) => (bandScale > 0 ? Math.max(0, Math.min(100, (v / bandScale) * 100)) : 0);
  const inBand = weekLoad != null && weekLoad >= loadForm.optimalWeekLow && weekLoad <= loadForm.optimalWeekHigh;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{title}</Text>
          <Pressable onPress={() => { haptics.tap(); setInfoOpen(true); }} hitSlop={8}>
            <Ionicons name="information-circle-outline" size={17} color={colors.textDim} />
          </Pressable>
        </View>
        <Text style={[styles.band, { color: loadForm.bandColor }]}>{loadForm.bandLabel}</Text>
      </View>

      {/* Ratio gauge across the ACWR bands */}
      {hasBaseline ? (
        <View style={styles.gaugeWrap}>
          <View style={styles.gaugeTrack}>
            {GAUGE_SEGMENTS.map((seg, i) => {
              const from = i === 0 ? 0 : GAUGE_SEGMENTS[i - 1].to;
              return (
                <View
                  key={seg.to}
                  style={{
                    flexGrow: seg.to - from,
                    flexBasis: 0,
                    backgroundColor: seg.color + '55',
                  }}
                />
              );
            })}
            <View style={[styles.gaugeMarker, { left: `${markerPct}%`, backgroundColor: loadForm.bandColor }]} />
          </View>
          <View style={styles.gaugeLabels}>
            {[0.8, 1.3, 1.5, 2.0].map((v) => (
              <Text
                key={v}
                style={[styles.gaugeLabel, { left: `${(v / GAUGE_MAX) * 100}%` }]}
              >
                {v.toFixed(1)}
              </Text>
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.row}>
        <Stat label="Acute /wk" value={loadForm.acuteEwma} />
        <Stat label="Chronic /wk" value={loadForm.chronicEwma} />
        <Stat label="Ratio" value={loadForm.ratio > 0 ? loadForm.ratio.toFixed(2) : '—'} />
        {loadForm.recoveryPenaltyPct > 0 && (
          <Stat label="Adjusted" value={loadForm.adjustedRatio.toFixed(2)} />
        )}
      </View>

      {/* Adaptive optimal weekly band + this week's progress */}
      {weekLoad != null && hasBaseline && bandScale > 0 && (
        <View style={styles.bandWrap}>
          <View style={styles.bandTrack}>
            <View
              style={[styles.bandRegion, {
                left: `${pct(loadForm.optimalWeekLow)}%`,
                width: `${pct(loadForm.optimalWeekHigh) - pct(loadForm.optimalWeekLow)}%`,
              }]}
            />
            <View style={[styles.bandFill, {
              width: `${pct(weekLoad)}%`,
              backgroundColor: inBand ? '#34D399' : weekLoad > loadForm.optimalWeekHigh ? '#F59E0B' : '#22D3EE',
            }]} />
          </View>
          <Text style={styles.bandText}>
            Optimal this week: <Text style={styles.bandRange}>
              {loadForm.optimalWeekLow.toLocaleString()} – {loadForm.optimalWeekHigh.toLocaleString()}
            </Text> pts · done {weekLoad.toLocaleString()}
          </Text>
        </View>
      )}

      <Text style={[styles.verdict, { color: loadForm.bandColor }]}>{loadForm.verdict}</Text>
      {loadForm.recoveryPenaltyPct > 0 && (
        <Text style={styles.footnote}>
          +{loadForm.recoveryPenaltyPct}% recovery penalty: HRV / sleep below baseline.
        </Text>
      )}

      <InfoModal visible={infoOpen} onClose={() => setInfoOpen(false)} title={title} accent={loadForm.bandColor}>
        <InfoSection>
          <Text style={infoStyles.body}>
            <Text style={infoStyles.bold}>ACWR</Text> = acute:chronic workload ratio — recent training
            load vs what your body is adapted to. Computed with{' '}
            <Text style={infoStyles.bold}>exponentially-weighted averages</Text> (EWMA, ~7-day acute vs
            ~28-day chronic): recent days count more, which research (Williams et al.) shows catches
            dangerous spikes faster than simple rolling sums.
          </Text>
        </InfoSection>
        <InfoSection heading="The gauge">
          {'Your ratio on the band scale: < 0.8 fresh · 0.8–1.3 optimal sweet spot · 1.3–1.5 high · 1.5–2.0 overreaching · > 2.0 spike (injury-risk).'}
        </InfoSection>
        <InfoSection heading="Optimal weekly band">
          <Text style={infoStyles.body}>
            The adaptive target: your chronic (fitness) load × 0.8–1.3. Unlike a fixed weekly goal, it
            moves with you — build fitness and the band climbs; detrain and it drops. Landing inside it
            is productive overload.
          </Text>
        </InfoSection>
        <InfoSection heading="Adjusted ratio">
          When HRV / sleep run below baseline, acute load is nudged up before the ratio — the same
          physical load costs more when you're under-recovered.
        </InfoSection>
      </InfoModal>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statVal}>{value}</Text>
      <Text style={styles.statLbl}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
  },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: spacing.sm,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '800', flexShrink: 1 },
  band: { fontSize: fontSize.sm, fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase' },

  gaugeWrap: { marginBottom: spacing.sm },
  gaugeTrack: {
    flexDirection: 'row', height: 10, borderRadius: radius.pill,
    overflow: 'hidden', backgroundColor: colors.surfaceAlt,
  },
  gaugeMarker: {
    position: 'absolute', top: -2, bottom: -2, width: 3,
    borderRadius: 2, marginLeft: -1.5,
  },
  gaugeLabels: { height: 13, marginTop: 2 },
  gaugeLabel: {
    position: 'absolute', color: colors.textFaint, fontSize: 9, fontWeight: '600',
    marginLeft: -8, // ~center the 3-char label on its boundary tick
  },

  row: {
    flexDirection: 'row', justifyContent: 'space-between',
    marginTop: spacing.xs, marginBottom: spacing.sm,
  },
  stat: { alignItems: 'center', minWidth: 60 },
  statVal: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  statLbl: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2, letterSpacing: 0.4 },

  bandWrap: { marginBottom: spacing.sm },
  bandTrack: {
    height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt,
    overflow: 'hidden',
  },
  bandRegion: {
    position: 'absolute', top: 0, bottom: 0,
    backgroundColor: '#34D39926',
    borderLeftWidth: 1, borderRightWidth: 1, borderColor: '#34D39980',
  },
  bandFill: { position: 'absolute', left: 0, top: 2, bottom: 2, borderRadius: radius.pill },
  bandText: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 4 },
  bandRange: { color: colors.text, fontWeight: '800' },

  verdict: { fontSize: fontSize.sm, fontWeight: '700', marginTop: spacing.xs },
  footnote: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: spacing.xs },
});
