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
  /** The number behind Today's Read — shown in the info modal, not the sentence. */
  readEvidence?: string;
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
  readiness, onPress, smartMessage, readEvidence, completedPercent, projectedPercent,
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
    ? `${readiness.sleepAvg3d.toFixed(1)}h${readiness.sleepQualityAvg3d != null ? ` · Q${Math.round(readiness.sleepQualityAvg3d)}` : ''} avg 3d${
      readiness.sleepDebtPenalty ? ` · −${readiness.sleepDebtPenalty} debt` : ''}`
    : 'no data';
  // The old subtitle read "{load} · {n}% of wk", which is what made the rating
  // look like it was scored from weekly projection. It never was — show the
  // values that actually drive it.
  const fatigueActual = readiness.formValue != null
    ? `form ${readiness.formValue > 0 ? '+' : ''}${readiness.formValue}`
    : 'no baseline yet';
  const rhythmActual = readiness.consecutiveTrainingDays != null
    ? `${readiness.consecutiveTrainingDays} day${readiness.consecutiveTrainingDays === 1 ? '' : 's'} on`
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
              label="Fatigue"
              value={readiness.load}
              trend={readiness.loadTrend}
              actual={fatigueActual}
            />
            {readiness.rhythm != null && (
              <Line
                label="Rhythm"
                value={readiness.rhythm}
                trend="flat"
                actual={rhythmActual}
              />
            )}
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
          A <Text style={infoStyles.bold}>0–100</Text> estimate of how much hard training you
          have capacity for today. Each input becomes its own rating, then they blend.
        </InfoSection>
        <InfoSection heading="Weighting">
          <Text style={infoStyles.body}>
            <Text style={infoStyles.bold}>Recovery 40% · Sleep 25% · Fatigue 20% · Rhythm 15%.</Text>
            {' '}A missing input drops out and the rest renormalize.
          </Text>
        </InfoSection>
        <InfoSection heading="Today's drivers">
          <Text style={infoStyles.body}>
            {isRhr ? 'Resting HR' : 'HRV'} vs your own 42-day normal
            {readiness.recoveryZ != null
              ? `: z = ${readiness.recoveryZ >= 0 ? '+' : ''}${readiness.recoveryZ.toFixed(2)}`
              : ''}
            {readiness.hrvSlope != null && readiness.hrvSlope <= -0.05
              ? `, and trending DOWN (${readiness.hrvSlope.toFixed(2)} SD/day) — direction counts, not just level`
              : readiness.hrvSlope != null && readiness.hrvSlope >= 0.05
                ? `, and trending up (+${readiness.hrvSlope.toFixed(2)} SD/day)`
                : ''}
            {'.'}
            {readiness.rhrModifier != null && readiness.rhrModifier > 0
              ? ` Resting HR unusually elevated → −${readiness.rhrModifier}.`
              : ''}
            {readiness.formValue != null
              ? `

Form ${readiness.formValue > 0 ? '+' : ''}${readiness.formValue} (fitness − fatigue).`
              : ''}
            {readiness.consecutiveTrainingDays != null
              ? ` ${readiness.consecutiveTrainingDays} consecutive training day${readiness.consecutiveTrainingDays === 1 ? '' : 's'}.`
              : ''}
            {readiness.yesterdayKicker != null && readiness.yesterdayKicker > 0
              ? ` Yesterday was unusually big → −${readiness.yesterdayKicker}.`
              : ''}
            {readiness.sleepDebtPenalty != null && readiness.sleepDebtPenalty > 0
              ? ` ${readiness.sleepDebtHours?.toFixed(1)}h of sleep debt over 7 nights → −${readiness.sleepDebtPenalty} on sleep.`
              : ''}
          </Text>
        </InfoSection>
        {readEvidence ? (
          <InfoSection heading="Behind today's read">
            <Text style={infoStyles.body}>
              The sentence at the bottom of this card is picked from every signal the app
              tracks, not just this week's volume. Today it fired on:{' '}
              <Text style={infoStyles.bold}>{readEvidence}</Text>.
            </Text>
          </InfoSection>
        ) : null}
        <InfoSection heading="Why negative Form is normal">
          <Text style={infoStyles.body}>
            The fitness chart calls −10 to −30 "Optimal" because that is where fitness is built.
            Here the same value LOWERS readiness. Both are right: it is where you adapt, and where
            you have least capacity today.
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
