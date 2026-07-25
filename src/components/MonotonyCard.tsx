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

/** Where the marker sits on a 0.5 → 3.0 monotony scale. */
const MARKER_MIN = 0.5;
const MARKER_MAX = 3.0;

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
    ((monotony.monotony - MARKER_MIN) / (MARKER_MAX - MARKER_MIN)) * 100,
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
        <View style={[styles.seg, { backgroundColor: '#2FE6FF', flex: 3 }]} />
        <View style={[styles.seg, { backgroundColor: '#39FF6A', flex: 7 }]} />
        <View style={[styles.seg, { backgroundColor: '#FFE93D', flex: 5 }]} />
        <View style={[styles.seg, { backgroundColor: '#FF2D6B', flex: 10 }]} />
        <View style={[styles.marker, { left: `${markerPct}%` }]} />
      </View>
      <View style={styles.scaleLabels}>
        <Text style={styles.scaleTick}>0.8</Text>
        <Text style={styles.scaleTick}>1.5</Text>
        <Text style={styles.scaleTick}>2.0</Text>
      </View>

      <View style={styles.statRow}>
        <Stat label="Monotony" value={monotony.monotony.toFixed(2)} color={band.color} />
        <Stat label="Strain" value={monotony.strain.toLocaleString()} />
        <Stat label="Rest days" value={String(monotony.restDays)} color={monotony.restDays === 0 ? colors.warn : undefined} />
        <Stat label="Avg / day" value={monotony.meanDailyLoad.toLocaleString()} />
      </View>

      <Text style={[styles.advice, { color: band.color }]}>{band.advice}</Text>

      <InfoModal visible={infoOpen} onClose={() => setInfoOpen(false)} title="Training balance" accent={band.color}>
        <InfoSection heading="What monotony measures">
          <Text style={infoStyles.body}>
            How similar your days are: average daily load divided by how much it varies. Training the
            same amount every day scores high; a week with genuine hard days and genuine easy days
            scores low. Under <Text style={infoStyles.bold}>1.5</Text> is good contrast,{' '}
            <Text style={infoStyles.bold}>2.0+</Text> means you're grinding one stimulus.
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
            {monotony.restDays > 0
              ? ` and ${monotony.restDays} rest ${monotony.restDays === 1 ? 'day' : 'days'}.`
              : ' and no full rest day.'}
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
  scaleLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -4, paddingHorizontal: '10%' },
  scaleTick: { color: colors.textFaint, fontSize: fontSize.xs },

  statRow: { flexDirection: 'row', justifyContent: 'space-between' },
  stat: { alignItems: 'center', flex: 1 },
  statVal: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  statLabel: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },

  advice: { fontSize: fontSize.sm, fontWeight: '700', lineHeight: 18 },
});
