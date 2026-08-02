import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontSize, radius, spacing } from '../theme';
import { InfoModal, InfoSection, infoStyles } from './InfoModal';
import { displayHrZones, isTypicalHrProfile, HrLoadImpact } from '../load';
import * as haptics from '../haptics';

interface Props {
  avgHr?: number;
  maxHr?: number;
  hrZoneTimes?: number[];
  /** Zone upper bounds in bpm from intervals.icu, when the import carried them. */
  hrZoneBounds?: number[];
  /** The user's own max HR (Settings) — the fallback when no bounds were stored. */
  userMaxHr?: number;
  /** What this HR profile did to the session's load, when the activity uses it. */
  impact?: HrLoadImpact;
  /** Activity name, for the info copy ("a typical Run session…"). */
  activityLabel?: string;
}

// Z1 → Z5 cool→hot ramp; other zone counts sample it by position.
const ZONE_RAMP = ['#4F8CFF', '#2FE6FF', '#34D399', '#F59E0B', '#EF4444'];
const ZONE_NAMES = ['Easy / recovery', 'Steady aerobic', 'Tempo', 'Threshold', 'Max effort'];
const zoneColor = (i: number, n: number) =>
  ZONE_RAMP[Math.min(ZONE_RAMP.length - 1, Math.round((i / Math.max(1, n - 1)) * (ZONE_RAMP.length - 1)))];

/**
 * Read-only heart-rate summary for an imported session: avg/max bpm + a
 * stacked time-in-zone bar with legend. Rendered in AddSessionScreen when the
 * opened session carries HR data (intervals.icu imports).
 */
export function HrSummaryCard({
  avgHr, maxHr, hrZoneTimes, hrZoneBounds, userMaxHr, impact, activityLabel,
}: Props) {
  const [infoOpen, setInfoOpen] = useState(false);

  // FIVE zones, always. intervals.icu reports Friel's seven, whose top three are
  // Z5a/Z5b/Z5c — sub-bands of Zone 5, not a "Z6" and "Z7" the watch never shows.
  const display = displayHrZones(hrZoneTimes, hrZoneBounds, userMaxHr ?? 190);
  const zones = display?.times ?? [];
  const hasZones = display != null;
  if (avgHr == null && maxHr == null && !hasZones) return null;

  const ranges = display?.ranges ?? [];

  const fmtMin = (sec: number) => {
    const m = Math.round(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m}m`;
  };

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Ionicons name="heart" size={15} color="#EF4444" />
          <Text style={styles.title}>Heart rate</Text>
          <Pressable onPress={() => { haptics.tap(); setInfoOpen(true); }} hitSlop={8}>
            <Ionicons name="information-circle-outline" size={16} color={colors.textDim} />
          </Pressable>
        </View>
        <Text style={styles.stats}>
          {avgHr != null ? `Avg ${avgHr}` : ''}
          {avgHr != null && maxHr != null ? ' · ' : ''}
          {maxHr != null ? `Max ${maxHr}` : ''}
          {(avgHr != null || maxHr != null) ? ' bpm' : ''}
        </Text>
      </View>

      {hasZones && (
        <>
          <View style={styles.zoneBar}>
            {zones.map((t, i) =>
              t > 0 ? (
                <View
                  key={i}
                  style={{ flexGrow: t, flexBasis: 0, backgroundColor: zoneColor(i, zones.length) }}
                />
              ) : null,
            )}
          </View>
          <View style={styles.legend}>
            {zones.map((t, i) =>
              t > 0 ? (
                <View key={i} style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: zoneColor(i, zones.length) }]} />
                  <Text style={styles.legendText}>Z{i + 1} {fmtMin(t)}</Text>
                </View>
              ) : null,
            )}
          </View>
        </>
      )}

      {impact && (
        <View style={styles.impactRow}>
          <Text style={styles.impactLabel}>Effect on load</Text>
          <Text style={[
            styles.impactValue,
            { color: isTypicalHrProfile(impact) ? colors.textDim : impact.deltaLoad > 0 ? '#39FF6A' : '#FF9A2E' },
          ]}>
            {isTypicalHrProfile(impact)
              ? `typical · ${impact.actualLoad} pts`
              : `${impact.deltaLoad > 0 ? '+' : '−'}${Math.abs(impact.deltaLoad)} pts`}
            <Text style={styles.impactMult}>{`  ×${impact.multiplier.toFixed(2)}`}</Text>
          </Text>
        </View>
      )}

      <InfoModal visible={infoOpen} onClose={() => setInfoOpen(false)} title="Heart rate" accent="#EF4444">
        <InfoSection>
          <Text style={infoStyles.body}>
            Recorded by your watch and synced through intervals.icu/Garmin. Zones are bands of heart
            rate: the higher the zone, the harder your heart was working. Time in each zone is a much
            better record of how hard a session actually was than calories or a 1–10 effort rating,
            because it is measured continuously rather than estimated once at the end.
          </Text>
        </InfoSection>

        <InfoSection heading={hrZoneBounds?.length
          ? 'Your zones (from intervals.icu)'
          : `Your zones (max HR ${userMaxHr ?? 190} bpm)`}>
          {ranges.map((r, i) => (
            <View key={i} style={styles.zoneInfoRow}>
              <View style={[styles.legendDot, styles.zoneInfoDot, { backgroundColor: zoneColor(i, ranges.length) }]} />
              <Text style={[infoStyles.body, styles.zoneInfoText]}>
                <Text style={infoStyles.bold}>Z{i + 1}</Text>
                {`  ${r.lo}–${r.hi} bpm  ·  ${ZONE_NAMES[i] ?? ''}`}
              </Text>
            </View>
          ))}
          <Text style={[infoStyles.body, styles.zoneNote]}>
            {hrZoneBounds?.length
              ? 'These are the exact bands intervals.icu used for this activity. It splits Zone 5 into three '
                + 'sub-bands internally (Friel Z5a/b/c); they are shown here merged, the way your watch shows them.'
              : 'Estimated from your max HR — change it in Settings and these bands move with it.'}
          </Text>
        </InfoSection>

        {impact ? (
          <>
            <InfoSection heading="What this session's HR did to your load">
              <Text style={infoStyles.body}>
                {`A typical ${activityLabel ?? 'session'} burning these calories scores `}
                <Text style={infoStyles.bold}>{impact.baselineLoad}</Text>
                {' points. Your time in the zones above reads '}
                <Text style={infoStyles.bold}>×{impact.multiplier.toFixed(2)}</Text>
                {isTypicalHrProfile(impact)
                  ? ` — about average for this activity — so the load stays at ${impact.actualLoad}.`
                  : `, so this session is worth ${impact.actualLoad} — ${impact.deltaLoad > 0 ? 'up' : 'down'} ${Math.abs(impact.deltaLoad)} points.`}
              </Text>
            </InfoSection>
            <InfoSection heading="How far it can move">
              <Text style={infoStyles.body}>
                Heart rate can raise a session by up to 30% or cut it by 20%, and nothing else in the
                calculation comes close. RPE, by contrast, moved this one by just{' '}
                <Text style={infoStyles.bold}>
                  {impact.rpeDeltaLoad >= 0 ? '+' : '−'}{Math.abs(impact.rpeDeltaLoad)}
                </Text>
                {' points — it is derived from this same HR data, so giving it real weight would count '}
                the same effort twice.
              </Text>
            </InfoSection>
          </>
        ) : (
          <InfoSection heading="Effect on load">
            <Text style={infoStyles.body}>
              For imported <Text style={infoStyles.bold}>Runs and BJJ</Text>, this zone breakdown sets
              the session's load directly. Other activities record HR but score from calories and
              effort instead.
            </Text>
          </InfoSection>
        )}

        <InfoSection heading="Why a normal class isn't 'easy'">
          <Text style={infoStyles.body}>
            Each activity is judged against its own normal. Much of a BJJ class is drilling and
            standing around in Z1, so an ordinary class reads as neutral rather than light; a run is
            judged against steady Z2–Z3 instead. Only the parts that are genuinely harder or easier
            than normal for that sport move the number.
          </Text>
        </InfoSection>
      </InfoModal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  stats: { color: colors.text, fontSize: fontSize.sm, fontWeight: '700' },

  zoneBar: {
    flexDirection: 'row', height: 14, borderRadius: radius.pill,
    overflow: 'hidden', backgroundColor: colors.surfaceAlt,
  },
  impactRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border,
    paddingTop: spacing.sm, marginTop: 2,
  },
  impactLabel: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '600' },
  impactValue: { fontSize: fontSize.md, fontWeight: '800' },
  impactMult: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '700' },

  // `alignItems: 'center'` + an unbounded Text made a long zone line overflow
  // its row and collide with the next one. flex-start + flex:1 lets it wrap.
  zoneInfoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 6 },
  zoneInfoText: { flex: 1 },
  zoneNote: { marginTop: 6 },

  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  // Same dot, nudged down to sit on the first line of a WRAPPING info row.
  zoneInfoDot: { marginTop: 6 },
  legendText: { color: colors.textDim, fontSize: fontSize.xs, fontWeight: '600' },
});
