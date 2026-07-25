import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, fontSize, radius, spacing } from '../theme';
import { ReadinessBreakdown, readinessBand, TrendDirection } from '../readiness';
import { WellnessRing } from './WellnessRing';
import { LoadBar } from './LoadBar';
import { TypewriterText } from './TypewriterText';
import { AnimatedNumber } from './AnimatedNumber';
import { InfoModal, InfoSection, infoStyles } from './InfoModal';
import { getLoadZone } from '../load';
import * as haptics from '../haptics';

interface Props {
  readiness: ReadinessBreakdown;
  onPress?: () => void;

  // --- Optional "Today's read" section (merged from the old smart-message card)
  smartMessage?: string;
  completedPercent?: number;
  projectedPercent?: number;
}

/**
 * Combined Today-screen card: readiness ring + component breakdown + verdict,
 * plus an optional "Today's read" sub-section (smart message + big COMPLETED %
 * + LoadBar). The two sections are split by a thin divider so the card reads
 * as one composite "where am I right now" view instead of two stacked cards.
 */
export function TrainingReadinessCard({
  readiness, onPress, smartMessage, completedPercent, projectedPercent,
}: Props) {
  const [infoOpen, setInfoOpen] = useState(false);
  const band = readinessBand(readiness.score);
  const hasReadSection =
    smartMessage != null && completedPercent != null && projectedPercent != null;
  // Today's read reflects COMPLETED load — the number on the bar and its color
  // both come from the completed percentage, not the projected total.
  const loadZone = completedPercent != null ? getLoadZone(completedPercent) : null;

  const Wrapper: any = onPress ? Pressable : View;
  const wrapperProps = onPress
    ? { onPress: () => { haptics.tap(); onPress(); } }
    : {};

  // --- Build the "actual reading" strings shown under each rating label ----
  const isRhr = readiness.recoverySource === 'restingHr';
  const unit = isRhr ? 'bpm' : 'ms';
  const recoveryLabel = isRhr ? 'Rest HR Rating' : 'HRV Rating';
  const recoveryActual = readiness.recoveryRaw != null
    ? `${Math.round(readiness.recoveryRaw)}${unit}${readiness.hrvBaseline ? ` · base ${Math.round(readiness.hrvBaseline)}${unit}` : ''}`
    : 'no data';
  const sleepActual = readiness.sleepAvg3d != null
    ? `${readiness.sleepAvg3d.toFixed(1)}h${readiness.sleepQualityAvg3d != null ? ` · Q${Math.round(readiness.sleepQualityAvg3d)}` : ''} avg 3d`
    : 'no data';
  const loadActual = readiness.weeklyLoadAbsolute != null
    ? `${Math.round(readiness.weeklyLoadAbsolute)}${readiness.weeklyLoadPercent != null ? ` · ${Math.round(readiness.weeklyLoadPercent)}% of wk` : ''}`
    : '';

  return (
    <Wrapper {...wrapperProps} style={[styles.outer, { borderColor: band.color + '66' }]}>
      <LinearGradient
        colors={[band.color + '22', colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.gradient}
      >
        <View style={styles.headerRow}>
          <Text style={[styles.header, { color: band.color }]}>TRAINING READINESS</Text>
          <View style={styles.headerActions}>
            <Pressable onPress={() => { haptics.tap(); setInfoOpen(true); }} hitSlop={8}>
              <Ionicons name="information-circle-outline" size={18} color={band.color} />
            </Pressable>
            {onPress && (
              <Ionicons name="chevron-forward" size={16} color={band.color} />
            )}
          </View>
        </View>

        <View style={styles.body}>
          <WellnessRing score={readiness.score} size={110} stroke={10} />

          <View style={styles.right}>
            <Line
              label={recoveryLabel}
              value={readiness.hrv}
              trend={readiness.hrvTrend}
              actual={recoveryActual}
            />
            <Line
              label="Sleep Rating"
              value={readiness.sleep}
              trend={readiness.sleepTrend}
              actual={sleepActual}
            />
            <Line
              label="Load Rating"
              value={readiness.load}
              trend={readiness.loadTrend}
              actual={loadActual}
            />
          </View>
        </View>

        <Text style={[styles.verdict, { color: band.color }]}>
          {band.label.toUpperCase()} · {band.verdict}
        </Text>

        {/* Merged "Today's read" section */}
        {hasReadSection && loadZone && (
          <>
            <View style={styles.divider} />
            <Text style={styles.readEyebrow}>TODAY'S READ</Text>
            <TypewriterText text={smartMessage!} style={styles.smartText} speed={16} delay={200} />
            <View style={styles.bigPctRow}>
              <AnimatedNumber
                value={completedPercent!}
                style={[styles.bigPct, { color: loadZone.color }]}
                suffix="%"
                duration={900}
              />
              <Text style={styles.bigPctSuffix}>of weekly target completed</Text>
            </View>
            <View style={{ height: spacing.sm }} />
            <LoadBar
              completedPercent={completedPercent!}
              projectedPercent={projectedPercent!}
            />
          </>
        )}
      </LinearGradient>

      <InfoModal
        visible={infoOpen}
        onClose={() => setInfoOpen(false)}
        title="How readiness is scored"
        accent={band.color}
      >
        <InfoSection>
          A forward-looking <Text style={infoStyles.bold}>0–100</Text> estimate of how ready
          you are to train hard today. Each input becomes its own 0–100 rating, then they're
          blended into the final score. The "rating" is an arbitrary 0–100 scale — not the raw
          HRV/sleep/load number, which is shown beneath each rating.
        </InfoSection>
        <InfoSection heading="Weighting">
          <Text style={infoStyles.body}>
            <Text style={infoStyles.bold}>Recovery 50% · Sleep 35% · Load 15%.</Text> If an
            input is missing, it drops out and the others renormalize to fill 100%.
          </Text>
        </InfoSection>
        <InfoSection heading="How recovery is scored">
          <Text style={infoStyles.body}>
            {isRhr
              ? 'Your resting HR is compared to your own last 30 days (mean ± standard deviation). '
              : 'Your HRV is compared to your own last 30 days (log-transformed mean ± standard deviation). '}
            Today's reading becomes a <Text style={infoStyles.bold}>z-score</Text> — how unusual it is
            FOR YOU, given your normal day-to-day variability — then maps to 0–100 (at your average ≈
            88; 1 SD below ≈ 62; 2 SD below ≈ 30). A fixed "-5% = bad" rule would misread naturally
            noisy or naturally steady baselines; a personal z-score doesn't.
            {readiness.recoveryZ != null
              ? `\n\nToday: z = ${readiness.recoveryZ >= 0 ? '+' : ''}${readiness.recoveryZ.toFixed(2)}.`
              : ''}
            {readiness.rhrModifier != null && readiness.rhrModifier > 0
              ? ` Resting HR is unusually elevated → −${readiness.rhrModifier} pts (independent strain evidence even when HRV looks fine).`
              : ''}
            {'\n'}With fewer than 5 readings in 30 days it falls back to a simple baseline comparison.
          </Text>
        </InfoSection>
        <InfoSection heading="Sleep Rating">
          Average of the last 3 nights. 7–9.5h scores 100; shorter or much longer drops it.
          Blended 60/40 with your sleep-quality score when available.
        </InfoSection>
        <InfoSection heading="Load Rating">
          <Text style={infoStyles.body}>
            Your <Text style={infoStyles.bold}>EWMA ACWR</Text> (acute:chronic workload ratio, completed
            sessions only — planning a hard week doesn't lower today). 0.8–1.3 is the productive sweet
            spot (100); overreaching and spikes are penalized progressively.
            {readiness.loadAcwr != null ? ` Today's ratio: ${readiness.loadAcwr.toFixed(2)}.` : ''}
            {readiness.yesterdayKicker != null && readiness.yesterdayKicker > 0
              ? ` Yesterday was an unusually big day → −${readiness.yesterdayKicker} pts this morning (hard days cost readiness before HRV/sleep even react).`
              : ''}
          </Text>
        </InfoSection>
      </InfoModal>
    </Wrapper>
  );
}

function Line({
  label, value, trend, actual,
}: { label: string; value: number | null; trend: TrendDirection; actual: string }) {
  return (
    <View style={styles.line}>
      <View style={styles.lineLeft}>
        <Text style={styles.lineLabel}>{label}</Text>
        <Text style={styles.lineActual}>{actual}</Text>
      </View>
      <View style={styles.lineRight}>
        <TrendArrow direction={trend} />
        <Text style={[styles.lineValue, value == null && { color: colors.textFaint }]}>
          {value == null ? '—' : Math.round(value)}
        </Text>
        <Text style={styles.lineMax}>/100</Text>
      </View>
    </View>
  );
}

function TrendArrow({ direction }: { direction: TrendDirection }) {
  if (direction === 'unknown') {
    return <Ionicons name="remove" size={14} color={colors.textFaint} />;
  }
  if (direction === 'up') {
    return <Ionicons name="arrow-up" size={14} color={colors.success} />;
  }
  if (direction === 'down') {
    return <Ionicons name="arrow-down" size={14} color={colors.danger} />;
  }
  return <Ionicons name="remove" size={14} color={colors.textDim} />;
}

const styles = StyleSheet.create({
  outer: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1.5,
  },
  gradient: { padding: spacing.md, gap: 4 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  header: {
    fontSize: fontSize.xs,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  body: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  right: { flex: 1, gap: 8 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  lineLeft: { flex: 1 },
  lineLabel: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '700' },
  lineActual: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: 1 },
  lineRight: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  lineValue: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800', minWidth: 26, textAlign: 'right' },
  lineMax: { color: colors.textFaint, fontSize: fontSize.xs, fontWeight: '600' },
  verdict: {
    marginTop: spacing.md,
    fontSize: fontSize.sm,
    fontWeight: '800',
    letterSpacing: 0.5,
  },

  // --- Merged "Today's read" sub-section
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginTop: spacing.md,
    marginBottom: spacing.md,
  },
  readEyebrow: {
    color: colors.textDim,
    fontSize: fontSize.xs,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginBottom: 4,
  },
  smartText: {
    color: colors.text,
    fontSize: fontSize.md,
    lineHeight: 22,
    minHeight: 44,
  },
  bigPctRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: spacing.md,
  },
  bigPct: { fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.8 },
  bigPctSuffix: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '600' },
});
