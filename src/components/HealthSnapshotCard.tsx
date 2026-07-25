import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontSize, radius, spacing } from '../theme';
import { DailyLog, Session } from '../types';
import { bodyBattery, batteryBand, sleepDebt, DEFAULT_SLEEP_NEED_H } from '../health';
import { rhrStats } from '../hrv';
import { isCompletedSession } from '../load';
import { InfoModal, InfoSection, infoStyles } from './InfoModal';
import * as haptics from '../haptics';

interface Props {
  date: string;              // today (YYYY-MM-DD)
  log: DailyLog | undefined; // today's daily log
  dailyLogs: DailyLog[];
  sessions: Session[];
  /** Nightly sleep need (Settings). Defaults to 8 h. */
  sleepNeedHours?: number;
}

/**
 * Health Snapshot — today's biometrics at a glance: a body-battery-style
 * intraday drain ring (modeled from sleep + recovery + training load; see
 * src/health.ts) beside a fixed 2×3 grid of RHR / kcal burned / steps /
 * VO2max / SpO2 / sleep debt. The grid NEVER reflows on missing data (renders
 * "—") so the card reads identically every day. Sits on Today between the
 * daily log row and the load-form card.
 */
export function HealthSnapshotCard({ date, log, dailyLogs, sessions, sleepNeedHours }: Props) {
  const need = sleepNeedHours && sleepNeedHours > 0 ? sleepNeedHours : DEFAULT_SLEEP_NEED_H;
  const [infoOpen, setInfoOpen] = useState(false);

  const battery = useMemo(() => bodyBattery(dailyLogs, sessions, date), [dailyLogs, sessions, date]);
  const debt = useMemo(() => sleepDebt(dailyLogs, date, need), [dailyLogs, date, need]);
  const rStats = useMemo(() => rhrStats(dailyLogs, date), [dailyLogs, date]);

  const band = batteryBand(battery.value);

  const kcalBurned = Math.round(
    sessions
      .filter((s) => s.date === date && isCompletedSession(s))
      .reduce((a, s) => a + (s.activeCalories ?? 0), 0),
  );

  // Latest VO2max within 60 days (Garmin only re-estimates it after qualifying runs).
  const vo2 = useMemo(() => {
    if (log?.vo2max != null && log.vo2max > 0) return log.vo2max;
    const sorted = dailyLogs
      .filter((l) => l.date <= date && typeof l.vo2max === 'number' && l.vo2max! > 0)
      .sort((a, b) => b.date.localeCompare(a.date));
    return sorted[0]?.vo2max;
  }, [dailyLogs, log, date]);

  const rhr = log?.restingHr;
  const rhrDelta = rhr != null && rStats ? rhr - rStats.displayMean : undefined;

  const debtColor = debt.hours <= 1 ? colors.success : debt.hours <= 4 ? colors.warn : colors.danger;
  const spo2 = log?.spo2;
  const spo2Color = spo2 == null ? colors.text : spo2 < 90 ? colors.danger : spo2 < 95 ? colors.warn : colors.text;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Health snapshot</Text>
          <Pressable onPress={() => { haptics.tap(); setInfoOpen(true); }} hitSlop={8}>
            <Ionicons name="information-circle-outline" size={17} color={colors.textDim} />
          </Pressable>
        </View>
        <Text style={[styles.bandChip, { color: band.color }]}>{band.label.toUpperCase()}</Text>
      </View>

      <View style={styles.body}>
        {/* Body battery ring */}
        <View style={styles.batteryCol}>
          <BatteryRing value={battery.value} color={band.color} />
          <Text style={styles.batteryLabel}>BODY BATTERY</Text>
        </View>

        {/* 2×3 biometric grid — fixed slots, never reflows */}
        <View style={styles.grid}>
          <Stat
            label="Resting HR"
            value={rhr != null ? `${rhr}` : '—'}
            unit={rhr != null ? 'bpm' : ''}
            accent={
              rhrDelta == null ? undefined : rhrDelta <= 0
                ? { icon: 'arrow-down', color: colors.success }
                : { icon: 'arrow-up', color: rhrDelta > 3 ? colors.danger : colors.warn }
            }
          />
          <Stat label="Burned" value={kcalBurned > 0 ? kcalBurned.toLocaleString() : '—'} unit={kcalBurned > 0 ? 'kcal' : ''} />
          <Stat label="Steps" value={log?.steps != null ? log.steps.toLocaleString() : '—'} unit="" />
          <Stat label="VO2max" value={vo2 != null ? vo2.toFixed(1) : '—'} unit={vo2 != null ? 'est.' : ''} />
          <Stat label="SpO2" value={spo2 != null ? `${spo2}%` : '—'} unit="" valueColor={spo2Color} />
          <Stat
            label="Sleep debt"
            value={debt.nightsLogged > 0 ? `${debt.hours.toFixed(1)}h` : '—'}
            unit=""
            valueColor={debt.nightsLogged > 0 ? debtColor : colors.text}
          />
        </View>
      </View>

      {/* Drain bar: morning charge → now */}
      <View style={styles.drainTrack}>
        <View style={[styles.drainMorning, { width: `${battery.morning}%`, backgroundColor: band.color + '33' }]} />
        <View style={[styles.drainNow, { width: `${battery.value}%`, backgroundColor: band.color }]} />
      </View>
      <Text style={styles.drainCaption}>
        Started {battery.morning}
        {battery.trainingDrain > 0 ? ` · training −${battery.trainingDrain}` : ''}
        {battery.awakeDrain > 0 ? ` · awake −${battery.awakeDrain}` : ''}
      </Text>

      <InfoModal visible={infoOpen} onClose={() => setInfoOpen(false)} title="Health snapshot" accent={band.color}>
        <InfoSection heading="Body battery">
          <Text style={infoStyles.body}>
            {battery.measured
              ? 'Garmin’s own measured Body Battery for this morning, drained through the day by your waking hours and completed training.'
              : 'Modeled — not measured. You start the day charged by last night’s sleep (60%) and recovery (40%, HRV vs your own 60-day normal), then drain ~2 points per waking hour plus your completed training load (≈1 point per 25 load). Calibrated against real Garmin Body Battery readings, which it tracks closely (r = 0.96) but cannot replace — there is no continuous heart-rate stream behind it.'}
          </Text>
        </InfoSection>
        <InfoSection heading="Resting HR">
          <Text style={infoStyles.body}>
            From Garmin via intervals.icu. The arrow compares today to your 60-day average — below
            average (green) usually means good recovery; several bpm above is a strain signal that also
            trims the readiness score.
          </Text>
        </InfoSection>
        <InfoSection heading="Sleep debt">
          <Text style={infoStyles.body}>
            Accumulated shortfall vs an {need}h/night need over the last 7 nights. A long night
            repays up to 1h. Under 1h is noise; 4h+ measurably drags recovery.
          </Text>
        </InfoSection>
        <InfoSection heading="VO2max · SpO2 · steps">
          <Text style={infoStyles.body}>
            Garmin daily values synced through intervals.icu. VO2max is Garmin's running estimate (shows
            the latest within 60 days). SpO2 under 95% is flagged amber, under 90% red. Steps are the
            watch's daily count — context, not load (training load is scored separately).
          </Text>
        </InfoSection>
      </InfoModal>
    </View>
  );
}

function BatteryRing({ value, color }: { value: number; color: string }) {
  const size = 76;
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, value / 100));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.surfaceAlt} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2} cy={size / 2} r={r}
          stroke={color} strokeWidth={stroke} fill="none"
          strokeDasharray={`${c * frac} ${c * (1 - frac)}`}
          strokeLinecap="round"
        />
      </Svg>
      <Text style={[styles.batteryValue, { color }]}>{value}</Text>
    </View>
  );
}

function Stat({
  label, value, unit, accent, valueColor,
}: {
  label: string; value: string; unit: string;
  accent?: { icon: string; color: string };
  valueColor?: string;
}) {
  return (
    <View style={styles.stat}>
      <View style={styles.statValueRow}>
        <Text style={[styles.statValue, valueColor ? { color: valueColor } : null]} numberOfLines={1}>
          {value}
        </Text>
        {unit ? <Text style={styles.statUnit}>{unit}</Text> : null}
        {accent ? <Ionicons name={accent.icon as any} size={11} color={accent.color} /> : null}
      </View>
      <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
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
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  bandChip: { fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 0.6 },

  body: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  batteryCol: { alignItems: 'center', gap: 4 },
  batteryValue: { fontSize: fontSize.xl, fontWeight: '900' },
  batteryLabel: { color: colors.textDim, fontSize: 9, fontWeight: '800', letterSpacing: 1 },

  grid: {
    flex: 1,
    flexDirection: 'row', flexWrap: 'wrap',
  },
  stat: { width: '33.33%', paddingVertical: 5 },
  statValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  statValue: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  statUnit: { color: colors.textFaint, fontSize: 9, fontWeight: '700' },
  statLabel: { color: colors.textDim, fontSize: 10, letterSpacing: 0.3, marginTop: 1 },

  drainTrack: {
    height: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt,
    marginTop: spacing.sm, overflow: 'hidden',
  },
  drainMorning: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: radius.pill },
  drainNow: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: radius.pill },
  drainCaption: { color: colors.textFaint, fontSize: 10, marginTop: 4 },
});
