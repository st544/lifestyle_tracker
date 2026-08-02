import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Svg, { Circle, G, Line, Rect, Text as SvgText } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontSize, radius, spacing } from '../theme';
import { DailyLog, Session } from '../types';
import {
  bodyBattery, batteryBand, sleepDebt, DEFAULT_SLEEP_NEED_H,
  bodyBatteryHistory, overnightCharge,
} from '../health';
import { rhrStats } from '../hrv';
import { isCompletedSession } from '../load';
import { parseDateString, toDateString } from '../dates';
import { InfoModal, InfoSection, infoStyles } from './InfoModal';
import { FadeInView } from './FadeInView';
import * as haptics from '../haptics';
import { format, subDays, addDays } from 'date-fns';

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
 *
 * Tapping the card expands it into the day's full battery arc (overnight charge
 * → morning → training drain → awake drain → now), a 7-day high/low trend, and
 * a ‹ › stepper for reviewing previous days. The displayed date is local state
 * seeded from `date`, following DayDetailScreen — the parent still only ever
 * passes today.
 */
export function HealthSnapshotCard({ date, log, dailyLogs, sessions, sleepNeedHours }: Props) {
  const need = sleepNeedHours && sleepNeedHours > 0 ? sleepNeedHours : DEFAULT_SLEEP_NEED_H;
  const [infoOpen, setInfoOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [viewDate, setViewDate] = useState(date);

  // The `log` prop is today's; any other day is looked up. Collapsing back to
  // today resets the stepper so the card never reopens on a stale date.
  const viewLog = viewDate === date ? log : dailyLogs.find((l) => l.date === viewDate);
  const isToday = viewDate === date;

  const battery = useMemo(
    () => bodyBattery(dailyLogs, sessions, viewDate),
    [dailyLogs, sessions, viewDate],
  );
  const debt = useMemo(() => sleepDebt(dailyLogs, viewDate, need), [dailyLogs, viewDate, need]);
  const rStats = useMemo(() => rhrStats(dailyLogs, viewDate), [dailyLogs, viewDate]);
  const charge = useMemo(
    () => overnightCharge(dailyLogs, sessions, viewDate),
    [dailyLogs, sessions, viewDate],
  );
  const history = useMemo(
    () => (expanded ? bodyBatteryHistory(dailyLogs, sessions, viewDate, 7) : []),
    [expanded, dailyLogs, sessions, viewDate],
  );

  const step = (delta: number) => {
    const next = toDateString(
      delta < 0 ? subDays(parseDateString(viewDate), 1) : addDays(parseDateString(viewDate), 1),
    );
    if (next > date) return;          // never step into the future
    haptics.tap();
    setViewDate(next);
  };

  const toggle = () => {
    haptics.tap();
    if (expanded) setViewDate(date);  // collapse always returns to today
    setExpanded((v) => !v);
  };

  const band = batteryBand(battery.value);

  const kcalBurned = Math.round(
    sessions
      .filter((s) => s.date === viewDate && isCompletedSession(s))
      .reduce((a, s) => a + (s.activeCalories ?? 0), 0),
  );

  // Latest VO2max within 60 days (Garmin only re-estimates it after qualifying runs).
  const vo2 = useMemo(() => {
    if (viewLog?.vo2max != null && viewLog.vo2max > 0) return viewLog.vo2max;
    const sorted = dailyLogs
      .filter((l) => l.date <= viewDate && typeof l.vo2max === 'number' && l.vo2max! > 0)
      .sort((a, b) => b.date.localeCompare(a.date));
    return sorted[0]?.vo2max;
  }, [dailyLogs, viewLog, viewDate]);

  const rhr = viewLog?.restingHr;
  const rhrDelta = rhr != null && rStats ? rhr - rStats.displayMean : undefined;

  const debtColor = debt.hours <= 1 ? colors.success : debt.hours <= 4 ? colors.warn : colors.danger;
  const spo2 = viewLog?.spo2;
  const spo2Color = spo2 == null ? colors.text : spo2 < 90 ? colors.danger : spo2 < 95 ? colors.warn : colors.text;

  return (
    <View style={styles.card}>
      <Pressable style={styles.header} onPress={toggle}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Health snapshot</Text>
          <Pressable onPress={() => { haptics.tap(); setInfoOpen(true); }} hitSlop={8}>
            <Ionicons name="information-circle-outline" size={17} color={colors.textDim} />
          </Pressable>
        </View>
        <View style={styles.titleRow}>
          <Text style={[styles.bandChip, { color: band.color }]}>{band.label.toUpperCase()}</Text>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={15} color={colors.textDim}
          />
        </View>
      </Pressable>

      {expanded && (
        <View style={styles.dayNav}>
          <Pressable onPress={() => step(-1)} hitSlop={10}>
            <Ionicons name="chevron-back" size={18} color={colors.textDim} />
          </Pressable>
          <Text style={styles.dayNavLabel}>
            {isToday ? 'Today' : format(parseDateString(viewDate), 'EEE, MMM d')}
          </Text>
          <Pressable onPress={() => step(1)} hitSlop={10} disabled={isToday}>
            <Ionicons name="chevron-forward" size={18} color={isToday ? colors.surfaceAlt : colors.textDim} />
          </Pressable>
        </View>
      )}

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
          <Stat label="Steps" value={viewLog?.steps != null ? viewLog.steps.toLocaleString() : '—'} unit="" />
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

      {expanded && (
        <FadeInView fromY={6} duration={260} style={styles.expanded}>
          <Text style={styles.sectionLabel}>THE DAY'S ARC</Text>
          <ArcRow
            label="Overnight charge"
            value={charge != null ? `+${charge}` : '—'}
            color={charge != null ? colors.success : colors.textFaint}
            note={battery.measured ? 'from Garmin' : 'modeled'}
          />
          <ArcRow label="Woke at" value={`${battery.morning}`} color={colors.text} />
          <ArcRow
            label="Training"
            value={battery.trainingDrain > 0 ? `−${battery.trainingDrain}` : '0'}
            color={battery.trainingDrain > 0 ? colors.danger : colors.textFaint}
          />
          <ArcRow
            label="Awake"
            value={battery.awakeDrain > 0 ? `−${battery.awakeDrain}` : '0'}
            color={battery.awakeDrain > 0 ? colors.warn : colors.textFaint}
          />
          <ArcRow label={isToday ? 'Now' : 'Ended at'} value={`${battery.value}`} color={band.color} bold />

          <Text style={[styles.sectionLabel, { marginTop: spacing.md }]}>7-DAY HIGH / LOW</Text>
          <RangeChart data={history} />
          <Text style={styles.drainCaption}>
            Each bar spans that day's peak (on waking) down to its trough. Bottoming out
            repeatedly matters more than any single low day.
          </Text>
        </FadeInView>
      )}

      <InfoModal visible={infoOpen} onClose={() => setInfoOpen(false)} title="Health snapshot" accent={band.color}>
        <InfoSection heading="Body battery">
          <Text style={infoStyles.body}>
            {battery.measured
              ? 'Garmin’s own measured Body Battery for this morning, drained through the day by your waking hours and completed training.'
              : 'Modeled — not measured. You start the day charged by last night’s sleep (60%) and recovery (40%, HRV vs your own 42-day normal), then drain 3 points per waking hour plus your completed training load (≈1 point per 25 load). Both rates are fitted to three weeks of Garmin’s own daily high-to-low trajectories. It cannot replace Garmin — there is no continuous heart-rate stream behind it — but it does count training Garmin misses, which is most of your lifting and any session on a separate strap.'}
          </Text>
          <Text style={infoStyles.body}>
            {'\n'}Tap the card to open the day's arc — overnight charge, where you woke, what
            training and waking hours took, and where you are now — plus a 7-day high/low
            trend and a ‹ › stepper for previous days. The overnight charge is the one value
            directly comparable to Garmin's: its sleep screen reports the gain during the
            night, not the level you woke at.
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

/** One line of the day's battery arc: label on the left, signed value right. */
function ArcRow({
  label, value, color, note, bold,
}: { label: string; value: string; color: string; note?: string; bold?: boolean }) {
  return (
    <View style={styles.arcRow}>
      <Text style={styles.arcLabel}>
        {label}
        {note ? <Text style={styles.arcNote}>{`  ${note}`}</Text> : null}
      </Text>
      <Text style={[styles.arcValue, { color }, bold ? { fontWeight: '900' } : null]}>{value}</Text>
    </View>
  );
}

/**
 * Floating-bar chart of each day's battery high and low — Garmin's own Body
 * Battery view in miniature. A range needs a bar per day that starts somewhere
 * other than zero, which `BarChart` cannot draw, so this is local SVG rather
 * than a reuse.
 */
function RangeChart({ data }: { data: Array<{ date: string; high: number; low: number; logged: boolean }> }) {
  const [w, setW] = useState(0);
  const height = 96;
  const padB = 16;
  const innerH = height - padB - 4;
  const n = data.length;
  const gap = 8;
  const barW = n > 0 && w > 0 ? Math.max(6, (w - gap * (n - 1)) / n) : 0;
  const y = (v: number) => 4 + innerH * (1 - Math.max(0, Math.min(100, v)) / 100);

  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ width: '100%', height }}>
      {w > 0 && (
        <Svg width={w} height={height}>
          {[0, 50, 100].map((g) => (
            <Line key={g} x1={0} x2={w} y1={y(g)} y2={y(g)} stroke={colors.surfaceAlt} strokeWidth={1} />
          ))}
          {data.map((d, i) => {
            const x = i * (barW + gap);
            const top = y(d.high);
            const h = Math.max(3, y(d.low) - top);
            const c = batteryBand(d.low).color;
            return (
              <G key={d.date}>
                <Rect
                  x={x} y={top} width={barW} height={h} rx={barW / 2}
                  fill={c} opacity={d.logged ? 0.9 : 0.3}
                />
                <SvgText
                  x={x + barW / 2} y={height - 4}
                  fontSize={9} fill={colors.textFaint} textAnchor="middle"
                >
                  {format(parseDateString(d.date), 'EEEEE')}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      )}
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

  dayNav: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing.md, marginBottom: spacing.sm,
  },
  dayNavLabel: {
    color: colors.textDim, fontSize: fontSize.xs, fontWeight: '800',
    letterSpacing: 0.4, minWidth: 110, textAlign: 'center',
  },

  expanded: { marginTop: spacing.md, gap: 2 },
  sectionLabel: {
    color: colors.textFaint, fontSize: 9, fontWeight: '800',
    letterSpacing: 1, marginBottom: 4,
  },
  arcRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  arcLabel: { color: colors.textDim, fontSize: fontSize.sm },
  arcNote: { color: colors.textFaint, fontSize: 9 },
  arcValue: { fontSize: fontSize.sm, fontWeight: '800' },
});
