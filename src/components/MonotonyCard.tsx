import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontSize, radius, spacing } from '../theme';
import { TrainingMonotony } from '../training-plan';
import { InfoModal, InfoSection, infoStyles } from './InfoModal';
import * as haptics from '../haptics';

interface Props {
  monotony: TrainingMonotony;
  /** Label for the window, e.g. "last 7 days" or "this week". */
  windowLabel?: string;
}

/**
 * The gauge plots the monotony INDEX, not raw monotony — raw monotony mostly
 * measures how many days you train (a flat 6-day week scores 2.45 whatever the
 * loads), so a fixed scale condemns any high-frequency athlete. The index is
 * actual / flat-week-equivalent, so 1.0 always means "as flat as this many
 * training days can be", whether that's 4 days or 7.
 */
const MARKER_MIN = 0.4;
const MARKER_MAX = 1.3;

/**
 * Training monotony + strain (Foster).
 *
 * Complements the ACWR card rather than duplicating it: ACWR asks "is your
 * total volume jumping?", this asks "does your week have any easy days in it?".
 * A consistent athlete can sit at a perfect ACWR for months while grinding an
 * identical load every single day, which is the pattern that precedes illness
 * and stagnation.
 */
export function MonotonyCard({ monotony, windowLabel = 'last 7 days' }: Props) {
  const [infoOpen, setInfoOpen] = useState(false);
  const { band } = monotony;

  const markerPct = Math.max(0, Math.min(100,
    ((monotony.monotonyIndex - MARKER_MIN) / (MARKER_MAX - MARKER_MIN)) * 100,
  ));

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Training balance</Text>
          <Pressable onPress={() => { haptics.tap(); setInfoOpen(true); }} hitSlop={8}>
            <Ionicons name="information-circle-outline" size={16} color={colors.textDim} />
          </Pressable>
          <Text style={styles.window}>· {windowLabel}</Text>
        </View>
        <Text style={[styles.bandChip, { color: band.color }]}>{band.label.toUpperCase()}</Text>
      </View>

      {/* Monotony scale: low (varied) → high (grinding) */}
      <View style={styles.scale}>
        <View style={[styles.seg, { backgroundColor: '#2FE6FF', flex: 30 }]} />
        <View style={[styles.seg, { backgroundColor: '#39FF6A', flex: 20 }]} />
        <View style={[styles.seg, { backgroundColor: '#FFE93D', flex: 10 }]} />
        <View style={[styles.seg, { backgroundColor: '#FF2D6B', flex: 30 }]} />
        <View style={[styles.marker, { left: `${markerPct}%` }]} />
      </View>
      {/* Ticks are positioned to land exactly on the band boundaries — the
          segment flexes (30/20/10/30 of 90) put them at 33.3%, 55.6%, 66.7%.
          space-between would scatter them at 0/50/100% and mislabel the gauge. */}
      <View style={styles.scaleLabels}>
        <Text style={[styles.scaleTick, { left: '33.3%' }]}>0.7</Text>
        <Text style={[styles.scaleTick, { left: '55.6%' }]}>0.9</Text>
        <Text style={[styles.scaleTick, { left: '66.7%' }]}>1.0</Text>
      </View>

      <View style={styles.statRow}>
        <Stat label="Variety" value={monotony.monotonyIndex.toFixed(2)} color={band.color} />
        <Stat label="Training" value={`${monotony.trainingDays}d`} />
        <Stat
          label="Recovery"
          value={`${monotony.restDays + monotony.activeRecoveryDays}d`}
          color={monotony.restDays + monotony.activeRecoveryDays === 0 ? colors.warn : undefined}
        />
        <Stat label="Avg / day" value={monotony.meanDailyLoad.toLocaleString()} />
      </View>

      <Text style={[styles.advice, { color: band.color }]}>{band.advice}</Text>

      <InfoModal visible={infoOpen} onClose={() => setInfoOpen(false)} title="Training balance" accent={band.color}>
        <InfoSection heading="What monotony measures">
          <Text style={infoStyles.body}>
            Raw monotony mostly measures how OFTEN you train, not how much you vary: a flat six-day
            week scores 2.45 no matter what the loads are. So this shows the{' '}
            <Text style={infoStyles.bold}>ratio</Text> of your actual monotony to what a completely
            flat week of the same {monotony.trainingDays} training days would score
            ({monotony.expectedMonotony.toFixed(2)}). Under{' '}
            <Text style={infoStyles.bold}>0.9</Text> means real hard/easy contrast;{' '}
            <Text style={infoStyles.bold}>1.0</Text> means as flat as it gets.
          </Text>
        </InfoSection>
        <InfoSection heading="Why it matters more than volume">
          <Text style={infoStyles.body}>
            Two athletes can train identical weekly totals with identical acute:chronic ratios — one
            spreading it evenly across seven days, the other concentrating it into three hard sessions
            with real recovery between. Only the second one adapts well. Foster's research tied illness
            and stagnation to monotony and strain rather than to how much work was done.
          </Text>
        </InfoSection>
        <InfoSection heading="Strain">
          <Text style={infoStyles.body}>
            Total load × monotony ={' '}
            <Text style={infoStyles.bold}>{monotony.strain.toLocaleString()}</Text>. It's the number that
            captures "a lot of work, all of it the same" — the combination that actually breaks people.
            Watch its trend rather than any single value.
          </Text>
        </InfoSection>
        <InfoSection heading="This window">
          <Text style={infoStyles.body}>
            {monotony.totalLoad.toLocaleString()} points over 7 days, averaging{' '}
            {monotony.meanDailyLoad.toLocaleString()}/day with a spread of ±{monotony.sdDailyLoad.toLocaleString()}
            {` across ${monotony.trainingDays} training ${monotony.trainingDays === 1 ? 'day' : 'days'}`}
            {monotony.activeRecoveryDays > 0 ? `, ${monotony.activeRecoveryDays} active recovery` : ''}
            {monotony.restDays > 0 ? `, ${monotony.restDays} full rest.` : monotony.activeRecoveryDays > 0 ? '.' : ', no recovery day.'}
          </Text>
        </InfoSection>
      </InfoModal>
    </View>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statVal, color ? { color } : null]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, gap: spacing.sm,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  window: { color: colors.textFaint, fontSize: fontSize.xs },
  bandChip: { fontSize: fontSize.xs, fontWeight: '900', letterSpacing: 0.6 },

  scale: { flexDirection: 'row', height: 10, borderRadius: radius.pill, overflow: 'hidden', position: 'relative' },
  seg: { height: '100%' },
  marker: {
    position: 'absolute', top: -3, width: 3, height: 16,
    backgroundColor: colors.text, borderRadius: 2, marginLeft: -1.5,
  },
  scaleLabels: { height: 14, marginTop: -2, position: 'relative' },
  scaleTick: {
    position: 'absolute', color: colors.textFaint, fontSize: fontSize.xs,
    marginLeft: -8, width: 16, textAlign: 'center',
  },

  statRow: { flexDirection: 'row', justifyContent: 'space-between' },
  stat: { alignItems: 'center', flex: 1 },
  statVal: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  statLabel: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },

  advice: { fontSize: fontSize.sm, fontWeight: '700', lineHeight: 18 },
});
