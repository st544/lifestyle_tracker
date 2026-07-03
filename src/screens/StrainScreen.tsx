import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { LinearGradient } from 'expo-linear-gradient';
import { format, subDays } from 'date-fns';

import { colors, spacing, fontSize, radius } from '../theme';
import { StrainDay, Settings, DEFAULT_SETTINGS } from '../types';
import { getStrainDays, getSettings } from '../storage';
import { strainBand, zoneTable, FULL_SCALE_LOAD_MIN } from '../strain';
import { toDateString, parseDateString } from '../dates';
import { Section, Card } from '../components/Section';
import { LineChart, LineSeries } from '../components/LineChart';
import { RootStackParamList } from '../navigation';
import * as haptics from '../haptics';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Strain'>;

const RANGES = [14, 30, 60, 90] as const;
type Range = typeof RANGES[number];

interface DayEntry {
  date: string;
  label: string;
  strain: number | null;
  avgHr: number | null;
  maxHr: number | null;
  minHr: number | null;
}

export default function StrainScreen() {
  const nav = useNavigation<Nav>();
  const [strainDays, setStrainDays] = useState<StrainDay[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [range, setRange] = useState<Range>(30);

  const load = useCallback(async () => {
    const [days, st] = await Promise.all([getStrainDays(), getSettings()]);
    setStrainDays(days);
    setSettings(st);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const byDate = useMemo(() => {
    const m = new Map<string, StrainDay>();
    for (const d of strainDays) m.set(d.date, d);
    return m;
  }, [strainDays]);

  // One entry per day in the range, oldest → newest (null where no data).
  const series: DayEntry[] = useMemo(() => {
    const now = new Date();
    const out: DayEntry[] = [];
    for (let i = range - 1; i >= 0; i--) {
      const d = subDays(now, i);
      const dateStr = toDateString(d);
      const rec = byDate.get(dateStr);
      out.push({
        date: dateStr,
        label: format(d, 'M/d'),
        strain: rec != null && rec.strain > 0 ? rec.strain : null,
        avgHr: rec?.avgHr ?? null,
        maxHr: rec?.maxHr ?? null,
        minHr: rec?.minHr ?? null,
      });
    }
    return out;
  }, [byDate, range]);

  const todayStr = toDateString(new Date());
  const todayRec = byDate.get(todayStr);
  const todayStrain = todayRec?.strain;
  const hasToday = todayStrain != null && todayStrain > 0;
  const todayBand = strainBand(hasToday ? todayStrain! : 0);
  const hasHr = series.some((s) => s.avgHr != null);

  const stats = useMemo(() => {
    const vals = series.map((s) => s.strain).filter((v): v is number => v != null);
    if (vals.length === 0) return { avg: 0, max: 0, min: 0, n: 0 };
    return {
      avg: vals.reduce((a, b) => a + b, 0) / vals.length,
      max: Math.max(...vals),
      min: Math.min(...vals),
      n: vals.length,
    };
  }, [series]);

  const lineSeries: LineSeries[] = [
    {
      name: 'Strain',
      color: strainBand(14).color,
      data: series.map((s) => ({ label: s.label, value: s.strain })),
      yAxis: 'left',
      format: (v) => v.toFixed(1),
    },
    // Overlay the underlying daily average HR (right axis, bpm) so you can see
    // the heart-rate data each strain score was derived from.
    ...(hasHr ? [{
      name: 'Avg HR',
      color: colors.danger,
      data: series.map((s) => ({ label: s.label, value: s.avgHr })),
      yAxis: 'right' as const,
      format: (v: number) => `${Math.round(v)} bpm`,
    }] : []),
  ];

  const zones = zoneTable(settings.maxHeartRate ?? 190, settings.restingHeartRate ?? 60);
  const dayListItems = series.slice().reverse().filter((d) => d.strain != null).slice(0, 14);

  const pct = hasToday ? Math.min(100, (todayStrain! / 21) * 100) : 0;

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      {/* Hero: today's strain */}
      <View style={[styles.heroWrap, { borderColor: todayBand.color + '66' }]}>
        <LinearGradient
          colors={[todayBand.color + '22', colors.surface]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroGradient}
        >
          <Text style={styles.eyebrow}>TODAY · STRAIN</Text>
          <View style={styles.heroValueRow}>
            <Text style={[styles.heroValue, { color: hasToday ? todayBand.color : colors.textFaint }]}>
              {hasToday ? todayStrain!.toFixed(1) : '—'}
            </Text>
            <Text style={styles.heroSuffix}>/21</Text>
            <Text style={[styles.heroBand, { color: hasToday ? todayBand.color : colors.textFaint }]}>
              {todayBand.label.toUpperCase()}
            </Text>
          </View>
          <View style={styles.barTrack}>
            <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: todayBand.color }]} />
          </View>

          {todayRec?.avgHr != null && (
            <View style={styles.hrRow}>
              <HrStat label="Avg HR" value={`${todayRec.avgHr}`} unit="bpm" />
              <HrStat label="Peak HR" value={`${todayRec.maxHr ?? '—'}`} unit="bpm" />
              <HrStat label="Low HR" value={`${todayRec.minHr ?? '—'}`} unit="bpm" />
              <HrStat label="Samples" value={`${todayRec.hrSampleCount ?? '—'}`} unit="" />
            </View>
          )}

          <Text style={styles.heroFootnote}>
            All-day cardiovascular load from continuous heart rate. Independent of training
            load and readiness.
          </Text>
        </LinearGradient>
      </View>

      {/* History */}
      <Section
        title="Strain over time"
        subtitle={hasHr ? 'Strain (left) with daily avg HR overlaid (right) · tap for values' : 'Tap the chart to see a day’s value'}
      >
        <View style={styles.rangeRow}>
          {RANGES.map((r) => {
            const active = range === r;
            return (
              <Pressable
                key={r}
                style={[styles.rangeBtn, active && styles.rangeBtnActive]}
                onPress={() => { haptics.tap(); setRange(r); }}
              >
                <Text style={[styles.rangeText, active && styles.rangeTextActive]}>{r}d</Text>
              </Pressable>
            );
          })}
        </View>
        <LineChart
          title="Daily strain"
          subtitle={stats.n > 0
            ? `Avg ${stats.avg.toFixed(1)} · range ${stats.min.toFixed(1)}–${stats.max.toFixed(1)} · ${stats.n} days`
            : 'No strain logged in this range'}
          series={lineSeries}
          height={220}
          emptyMessage="No strain yet — needs continuous HR from Garmin → Health Connect."
        />
      </Section>

      {/* How it's calculated */}
      <Section title="How the number is generated" subtitle="From your Health Connect heart-rate data">
        <Card>
          <Text style={styles.body}>
            Each day's continuous heart-rate samples are split into 5 zones using your
            max ({settings.maxHeartRate ?? 190}) and resting ({settings.restingHeartRate ?? 60}) HR.
            Time in each zone is weighted — higher zones count far more — then run through a
            log curve so a very hard day lands in the high teens with diminishing returns
            toward the 21 ceiling.
          </Text>

          <View style={styles.zoneTable}>
            <View style={styles.zoneHeaderRow}>
              <Text style={[styles.zoneCell, styles.zoneName]}>Zone</Text>
              <Text style={[styles.zoneCell, styles.zoneRange]}>Heart rate</Text>
              <Text style={[styles.zoneCell, styles.zoneWeight]}>Weight</Text>
            </View>
            {zones.map((z, i) => {
              const next = zones[i + 1];
              const rangeStr = next ? `${z.minBpm}–${next.minBpm - 1}` : `${z.minBpm}+`;
              return (
                <View key={z.zone} style={styles.zoneRow}>
                  <Text style={[styles.zoneCell, styles.zoneName]}>Z{z.zone} {z.label}</Text>
                  <Text style={[styles.zoneCell, styles.zoneRange]}>{rangeStr} bpm</Text>
                  <Text style={[styles.zoneCell, styles.zoneWeight]}>×{z.weight}</Text>
                </View>
              );
            })}
          </View>

          <Text style={styles.bodyDim}>
            ~{FULL_SCALE_LOAD_MIN} weighted zone-minutes maps to a full 21. Overnight gaps are
            capped so they can't inflate the number. The 0–21 total plus a daily HR summary
            (avg / peak / low / sample count) are stored — the raw per-second samples aren't kept.
          </Text>
        </Card>
      </Section>

      {/* Recent days */}
      {dayListItems.length > 0 && (
        <Section title="Recent days">
          {dayListItems.map((d) => {
            const band = strainBand(d.strain!);
            return (
              <View key={d.date} style={styles.dayRow}>
                <View style={styles.dayLeft}>
                  <Text style={styles.dayDate}>{format(parseDateString(d.date), 'EEE MMM d')}</Text>
                  <Text style={styles.dayHr}>
                    {d.avgHr != null
                      ? `avg ${d.avgHr} · peak ${d.maxHr} bpm`
                      : 'no HR detail'}
                  </Text>
                </View>
                <View style={styles.dayRight}>
                  <Text style={[styles.dayBand, { color: band.color }]}>{band.label}</Text>
                  <Text style={[styles.dayScore, { color: band.color }]}>{d.strain!.toFixed(1)}</Text>
                  <View style={styles.miniBar}>
                    <View
                      style={[
                        styles.miniBarFill,
                        { width: `${Math.min(100, (d.strain! / 21) * 100)}%`, backgroundColor: band.color },
                      ]}
                    />
                  </View>
                </View>
              </View>
            );
          })}
        </Section>
      )}

      <Pressable style={styles.doneBtn} onPress={() => nav.goBack()}>
        <Text style={styles.doneBtnText}>Done</Text>
      </Pressable>
      <View style={{ height: spacing.xxl }} />
    </ScrollView>
  );
}

function HrStat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <View style={styles.hrStat}>
      <Text style={styles.hrStatValue}>
        {value}{unit ? <Text style={styles.hrStatUnit}> {unit}</Text> : null}
      </Text>
      <Text style={styles.hrStatLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg, gap: spacing.md },

  heroWrap: { borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1.5 },
  heroGradient: { padding: spacing.md, gap: spacing.sm },
  eyebrow: { color: colors.textDim, fontSize: 10, fontWeight: '800', letterSpacing: 1.5 },
  heroValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  heroValue: { fontSize: fontSize.display, fontWeight: '900', letterSpacing: -1 },
  heroSuffix: { color: colors.textDim, fontSize: fontSize.lg, fontWeight: '700' },
  heroBand: { fontSize: fontSize.sm, fontWeight: '800', letterSpacing: 0.8, marginLeft: spacing.sm },
  barTrack: {
    height: 8, backgroundColor: colors.surfaceAlt, borderRadius: radius.pill,
    overflow: 'hidden', marginTop: 2,
  },
  barFill: { height: '100%', borderRadius: radius.pill },
  heroFootnote: { color: colors.textFaint, fontSize: fontSize.xs, lineHeight: 16 },

  hrRow: {
    flexDirection: 'row', justifyContent: 'space-between',
    marginTop: spacing.xs, paddingTop: spacing.sm,
    borderTopWidth: 1, borderTopColor: colors.border,
  },
  hrStat: { alignItems: 'center', flex: 1 },
  hrStatValue: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  hrStatUnit: { color: colors.textFaint, fontSize: fontSize.xs, fontWeight: '600' },
  hrStatLabel: { color: colors.textDim, fontSize: 10, fontWeight: '600', marginTop: 1 },

  rangeRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  rangeBtn: {
    paddingHorizontal: spacing.md, paddingVertical: 8,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rangeBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  rangeText: { color: colors.text, fontWeight: '700', fontSize: fontSize.sm },
  rangeTextActive: { color: '#0B0F14' },

  body: { color: colors.textDim, fontSize: fontSize.sm, lineHeight: 20 },
  bodyDim: { color: colors.textFaint, fontSize: fontSize.xs, lineHeight: 17, marginTop: spacing.sm },

  zoneTable: { marginTop: spacing.md, gap: 2 },
  zoneHeaderRow: {
    flexDirection: 'row', paddingBottom: 4,
    borderBottomWidth: 1, borderBottomColor: colors.border, marginBottom: 4,
  },
  zoneRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 3 },
  zoneCell: { fontSize: fontSize.sm },
  zoneName: { flex: 1.4, color: colors.text, fontWeight: '700' },
  zoneRange: { flex: 1, color: colors.textDim, textAlign: 'center' },
  zoneWeight: { flex: 0.6, color: colors.textDim, textAlign: 'right', fontWeight: '700' },

  dayRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
  },
  dayLeft: { flex: 1 },
  dayDate: { color: colors.text, fontSize: fontSize.md, fontWeight: '700' },
  dayHr: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: 1 },
  dayRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minWidth: 150, justifyContent: 'flex-end' },
  dayBand: { fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 0.4 },
  dayScore: { fontSize: fontSize.lg, fontWeight: '800', minWidth: 38, textAlign: 'right' },
  miniBar: { width: 56, height: 5, borderRadius: 3, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  miniBarFill: { height: '100%' },

  doneBtn: {
    paddingVertical: 14, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface, borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.border, marginTop: spacing.md,
  },
  doneBtnText: { color: colors.text, fontWeight: '700' },
});
