import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, fontSize, radius } from '../theme';
import { strainBand } from '../strain';
import * as haptics from '../haptics';

interface Props {
  /** Today's strain (0-21), or undefined if no HR data. */
  strain?: number;
  /** 7-day average strain, if available. */
  avg7?: number;
  onPress?: () => void;
}

/**
 * Today card for the independent daily Strain metric (all-day cardiovascular
 * load from Health Connect HR, 0-21). Separate from training load / readiness.
 */
export function StrainCard({ strain, avg7, onPress }: Props) {
  const has = strain != null && strain > 0;
  const band = strainBand(has ? strain! : 0);
  const pct = has ? Math.min(100, (strain! / 21) * 100) : 0;

  const Wrapper: any = onPress ? Pressable : View;
  const wrapProps = onPress ? { onPress: () => { haptics.tap(); onPress(); } } : {};

  return (
    <Wrapper {...wrapProps} style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Ionicons name="pulse" size={16} color={band.color} />
          <Text style={styles.title}>Strain</Text>
        </View>
        {onPress && <Ionicons name="chevron-forward" size={16} color={colors.textDim} />}
      </View>

      <View style={styles.body}>
        <View style={styles.valueRow}>
          <Text style={[styles.value, { color: has ? band.color : colors.textFaint }]}>
            {has ? strain!.toFixed(1) : '—'}
          </Text>
          <Text style={styles.suffix}>/21</Text>
          <Text style={[styles.band, { color: has ? band.color : colors.textFaint }]}>
            {band.label.toUpperCase()}
          </Text>
        </View>
        {avg7 != null && (
          <Text style={styles.avg}>7-day avg {avg7.toFixed(1)}/21</Text>
        )}
      </View>

      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: band.color }]} />
      </View>

      <Text style={styles.footnote}>
        {has
          ? 'All-day cardiovascular load (independent of training load).'
          : 'All-day cardio load — needs continuous heart rate from Garmin → Health Connect.'}
      </Text>
    </Wrapper>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  body: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: spacing.sm },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  value: { fontSize: fontSize.display, fontWeight: '900', letterSpacing: -1 },
  suffix: { color: colors.textDim, fontSize: fontSize.md, fontWeight: '700' },
  band: { fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 0.8, marginLeft: spacing.sm },
  avg: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '600' },
  barTrack: {
    height: 7, backgroundColor: colors.surfaceAlt, borderRadius: radius.pill,
    overflow: 'hidden', marginTop: spacing.sm,
  },
  barFill: { height: '100%', borderRadius: radius.pill },
  footnote: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: spacing.sm, lineHeight: 15 },
});
