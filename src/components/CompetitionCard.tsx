import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontSize, radius, spacing } from '../theme';
import { CompetitionPhase, CompetitionRetrospective, phaseWeeklyTarget } from '../training-plan';
import { InfoModal, InfoSection, infoStyles } from './InfoModal';
import * as haptics from '../haptics';

interface Props {
  phase: CompetitionPhase;
  competitionName?: string;
  /** Chronic weekly load (EWMA × 7) — what the athlete is currently adapted to. */
  chronicWeeklyLoad: number;
  /** Completed load so far this week. */
  weekLoad: number;
  /** Block summary — supplied once the competition date has passed. */
  retrospective?: CompetitionRetrospective;
  onPress?: () => void;
}

/**
 * Competition countdown + training phase.
 *
 * The point of this card is that "how much should I train this week" has a
 * different answer eight weeks out than it does eight days out, and the app
 * otherwise has no idea a competition exists. The suggested weekly load is
 * derived from the athlete's own chronic rate rather than a fixed target, so
 * it scales with the shape they're actually in.
 */
export function CompetitionCard({
  phase, competitionName, chronicWeeklyLoad, weekLoad, retrospective, onPress,
}: Props) {
  const [infoOpen, setInfoOpen] = useState(false);
  const suggested = phaseWeeklyTarget(phase, chronicWeeklyLoad);
  const pct = suggested && suggested > 0
    ? Math.min(140, Math.round((weekLoad / suggested) * 100))
    : undefined;

  const countLabel = phase.daysOut > 0
    ? `${phase.daysOut} ${phase.daysOut === 1 ? 'day' : 'days'} out`
    : phase.daysOut === 0 ? 'Today' : `${Math.abs(phase.daysOut)} days ago`;

  return (
    <Pressable onPress={() => { if (onPress) { haptics.tap(); onPress(); } }}>
      <View style={[styles.card, { borderColor: phase.color + '55' }]}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Ionicons name="trophy" size={15} color={phase.color} />
            <Text style={styles.title} numberOfLines={1}>
              {competitionName?.trim() || 'Competition'}
            </Text>
            <Pressable onPress={() => { haptics.tap(); setInfoOpen(true); }} hitSlop={8}>
              <Ionicons name="information-circle-outline" size={16} color={colors.textDim} />
            </Pressable>
          </View>
          <Text style={[styles.phaseChip, { color: phase.color, borderColor: phase.color + '66' }]}>
            {phase.label.toUpperCase()}
          </Text>
        </View>

        <View style={styles.countRow}>
          <Text style={[styles.count, { color: phase.color }]}>{countLabel}</Text>
          {suggested != null && (
            <Text style={styles.suggested}>
              target <Text style={styles.suggestedVal}>{suggested.toLocaleString()}</Text> pts/wk
            </Text>
          )}
        </View>

        {retrospective ? (
          <View style={styles.retro}>
            <View style={styles.retroRow}>
              <RetroStat label="Block load" value={retrospective.totalLoad.toLocaleString()} />
              <RetroStat label="Peak week" value={retrospective.peakWeekLoad.toLocaleString()} />
              <RetroStat
                label="Taper"
                value={`${Math.round(retrospective.taperRatio * 100)}%`}
                color={retrospective.taperRatio > 0.9 ? colors.warn : colors.success}
              />
              {retrospective.raceWeekReadiness != null && (
                <RetroStat
                  label="Race-wk ready"
                  value={String(retrospective.raceWeekReadiness)}
                  color={
                    retrospective.blockReadiness != null &&
                    retrospective.raceWeekReadiness >= retrospective.blockReadiness
                      ? colors.success : colors.warn
                  }
                />
              )}
            </View>
            <Text style={styles.retroVerdict}>{retrospective.verdict}</Text>
          </View>
        ) : pct != null && (
          <>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${Math.min(100, pct)}%`, backgroundColor: phase.color }]} />
              {pct > 100 && <View style={[styles.over, { width: `${Math.min(40, pct - 100)}%` }]} />}
            </View>
            <Text style={styles.trackCaption}>
              {weekLoad.toLocaleString()} done · {pct}% of this phase's target
            </Text>
          </>
        )}

        <Text style={styles.focus}>{phase.focus}</Text>

        <InfoModal
          visible={infoOpen}
          onClose={() => setInfoOpen(false)}
          title="Competition phase"
          accent={phase.color}
        >
          <InfoSection heading={`${phase.label} · ${countLabel}`}>
            <Text style={infoStyles.body}>{phase.focus}</Text>
          </InfoSection>
          <InfoSection heading="How the target is set">
            <Text style={infoStyles.body}>
              Your chronic load — the weekly volume your body is currently adapted to — is{' '}
              <Text style={infoStyles.bold}>{Math.round(chronicWeeklyLoad).toLocaleString()}</Text> points.
              This phase asks for <Text style={infoStyles.bold}>×{phase.loadMultiplier.toFixed(2)}</Text>
              {' '}of that, so{' '}
              <Text style={infoStyles.bold}>{suggested?.toLocaleString() ?? '—'}</Text> points this week.
              It moves with your fitness rather than sitting at a fixed number.
            </Text>
          </InfoSection>
          <InfoSection heading="The phases">
            <Text style={infoStyles.body}>
              <Text style={infoStyles.bold}>Base</Text> (12+ weeks out) — volume and consistency.{'\n'}
              <Text style={infoStyles.bold}>Build</Text> (7–12 weeks) — progressive overload.{'\n'}
              <Text style={infoStyles.bold}>Peak</Text> (3–7 weeks) — highest specific load of the cycle.{'\n'}
              <Text style={infoStyles.bold}>Taper</Text> (1–3 weeks) — volume down, intensity kept.{'\n'}
              <Text style={infoStyles.bold}>Race week</Text> — short, sharp, fresh.
            </Text>
          </InfoSection>
          <InfoSection heading="Why the taper keeps intensity">
            <Text style={infoStyles.body}>
              Cutting volume is what lets accumulated fatigue clear; cutting intensity as well is what
              makes athletes turn up flat. Fewer hard rounds, not easier ones.
            </Text>
          </InfoSection>
        </InfoModal>
      </View>
    </Pressable>
  );
}

function RetroStat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={styles.retroStat}>
      <Text style={[styles.retroVal, color ? { color } : null]}>{value}</Text>
      <Text style={styles.retroLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, padding: spacing.md, gap: spacing.sm,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '800', flexShrink: 1 },
  phaseChip: {
    fontSize: fontSize.xs, fontWeight: '900', letterSpacing: 0.6,
    borderWidth: 1, borderRadius: radius.pill,
    paddingHorizontal: 8, paddingVertical: 2,
  },
  countRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  count: { fontSize: fontSize.xl, fontWeight: '900' },
  suggested: { color: colors.textDim, fontSize: fontSize.sm },
  suggestedVal: { color: colors.text, fontWeight: '800' },

  track: {
    flexDirection: 'row', height: 8, borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt, overflow: 'hidden',
  },
  fill: { height: '100%' },
  over: { height: '100%', backgroundColor: colors.danger },
  trackCaption: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: -2 },

  focus: { color: colors.textDim, fontSize: fontSize.sm, lineHeight: 18 },

  retro: { gap: spacing.sm },
  retroRow: { flexDirection: 'row', justifyContent: 'space-between' },
  retroStat: { alignItems: 'center', flex: 1 },
  retroVal: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  retroLabel: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },
  retroVerdict: { color: colors.text, fontSize: fontSize.sm, lineHeight: 18, fontWeight: '600' },
});
