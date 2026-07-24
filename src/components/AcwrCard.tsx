import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, fontSize, radius } from '../theme';
import { LoadForm } from '../load-form';
import { InfoModal, InfoSection, infoStyles } from './InfoModal';
import * as haptics from '../haptics';

interface Props {
  loadForm: LoadForm;
  /** Card title — callers distinguish "this week" (as-of week-end) vs "last 7 days" (rolling through today). */
  title: string;
}

/**
 * Load form (ACWR) card — shared between WeekScreen (two variants: as-of the
 * displayed week's end, and a rolling last-7-days reading) and TodayScreen
 * (the rolling today reading, in place of the removed Strain card).
 */
export function AcwrCard({ loadForm, title }: Props) {
  const [infoOpen, setInfoOpen] = useState(false);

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
      <View style={styles.row}>
        <Stat label="Acute (7d)" value={loadForm.acuteLoad} />
        <Stat label="Chronic (avg)" value={loadForm.chronicLoad} />
        <Stat label="Ratio" value={loadForm.ratio > 0 ? loadForm.ratio.toFixed(2) : '—'} />
        {loadForm.recoveryPenaltyPct > 0 && (
          <Stat label="Adjusted" value={loadForm.adjustedRatio.toFixed(2)} />
        )}
      </View>
      <Text style={[styles.verdict, { color: loadForm.bandColor }]}>{loadForm.verdict}</Text>
      {loadForm.recoveryPenaltyPct > 0 && (
        <Text style={styles.footnote}>
          +{loadForm.recoveryPenaltyPct}% recovery penalty: HRV / sleep below baseline.
        </Text>
      )}

      <InfoModal visible={infoOpen} onClose={() => setInfoOpen(false)} title={title} accent={loadForm.bandColor}>
        <InfoSection>
          <Text style={infoStyles.body}>
            <Text style={infoStyles.bold}>ACWR</Text> = acute:chronic workload ratio — your recent
            training load vs what you're accustomed to. It flags whether you're ramping up too
            fast, holding steady, or detraining.
          </Text>
        </InfoSection>
        <InfoSection heading="Acute & Chronic">
          <Text style={infoStyles.body}>
            <Text style={infoStyles.bold}>Acute</Text> = last 7 days of load points.{' '}
            <Text style={infoStyles.bold}>Chronic</Text> = your ~28-day average per week (the
            baseline your body has adapted to).
          </Text>
        </InfoSection>
        <InfoSection heading="Ratio bands">
          {'< 0.8 fresh / detrained · 0.8–1.3 optimal "sweet spot" · 1.3–1.5 high · 1.5–2.0 overreaching · > 2.0 spike (injury-risk).'}
        </InfoSection>
        <InfoSection heading="Adjusted ratio">
          When HRV / sleep are below baseline, the acute load is nudged up before computing the
          ratio — the same physical load feels heavier when you're under-recovered.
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
  row: {
    flexDirection: 'row', justifyContent: 'space-between',
    marginTop: spacing.xs, marginBottom: spacing.sm,
  },
  stat: { alignItems: 'center', minWidth: 60 },
  statVal: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  statLbl: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2, letterSpacing: 0.4 },
  verdict: { fontSize: fontSize.sm, fontWeight: '700', marginTop: spacing.xs },
  footnote: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: spacing.xs },
});
