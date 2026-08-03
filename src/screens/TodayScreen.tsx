import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, RefreshControl, Pressable, LayoutChangeEvent, Alert,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { format } from 'date-fns';
import Animated, {
  useSharedValue, useAnimatedStyle, useAnimatedScrollHandler,
  withTiming,
} from 'react-native-reanimated';

import { colors, spacing, fontSize, radius, zelda } from '../theme';
import { Session, SessionType, Settings, DEFAULT_SETTINGS, DailyLog, DailyInsight, FoodEntry } from '../types';
import { ALL_TYPES } from '../defaults';
import { calculateStreak } from '../streaks';
import { WeekDaysRing } from '../components/WeekDaysRing';
import { HolyMoonlightSword } from '../components/HolyMoonlightSword';
import { AcwrCard } from '../components/AcwrCard';
import { HealthSnapshotCard } from '../components/HealthSnapshotCard';
import { bodyBattery, dailyEnergyBurn } from '../health';
import { CompetitionCard } from '../components/CompetitionCard';
import { MonotonyCard } from '../components/MonotonyCard';
import {
  calculateMonotony, competitionPhase, competitionRetrospective, deriveRoutine,
} from '../training-plan';
import { PlannedSessionModal } from '../components/PlannedSessionModal';
import {
  getSessions, getSettings, seedDefaultsIfEmpty, updateSession, deleteSession,
  getLastSeenWeeklyPercent, saveLastSeenWeeklyPercent,
  getDailyLogs, upsertDailyLog, getDailyInsight,
  migrateSleepQualityIfNeeded, migrateLoadScoresIfNeeded,
  getFoodEntriesForDate,
} from '../storage';
import { calculateWeeklyLoad, isCompletedSession } from '../load';
import { calculateLoadForm } from '../load-form';
import { calculateFitnessSeries, currentFitness } from '../fitness';
import { readinessBand } from '../readiness';
import { weekRange, isInRange, todayString, parseDateString } from '../dates';
import { generateSmartMessage, generateTodaysRead } from '../messages';
import { calculateWellness } from '../wellness';
import { calculateReadiness } from '../readiness';
import { generateDailyInsight } from '../api/insights';
import { syncIntervalsIcu } from '../api/intervals-icu-sync';
import { pullCloudSync, pushCloudSync } from '../api/cloud-sync';
import { addDays, subDays } from 'date-fns';
import { toDateString } from '../dates';
import { QuickAddBar } from '../components/QuickAddBar';
// (LoadBar now lives inside TrainingReadinessCard)
import { SessionCard } from '../components/SessionCard';
import { Section, Card } from '../components/Section';
// (AnimatedNumber moved into TrainingReadinessCard for the big projected % display)
import { PulseNumber } from '../components/PulseNumber';
import { FadeInView } from '../components/FadeInView';
// (TypewriterText moved into TrainingReadinessCard for the smart message)
import { TriforceBurst } from '../components/TriforceBurst';
import { DailyLogRow } from '../components/DailyLogRow';
import { DailyInsightCard } from '../components/DailyInsightCard';
import { TrainingReadinessCard } from '../components/TrainingReadinessCard';
import * as haptics from '../haptics';
import { toast } from '../toast';
import { RootStackParamList } from '../navigation';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export default function TodayScreen() {
  const nav = useNavigation<Nav>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [dailyLogs, setDailyLogs] = useState<DailyLog[]>([]);
  const [foodEntries, setFoodEntries] = useState<FoodEntry[]>([]);
  const [actionSession, setActionSession] = useState<Session | null>(null);
  const [insight, setInsight] = useState<DailyInsight | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const [smartMessage, setSmartMessage] = useState('');
  const firstLoadRef = useRef(true);

  // Sticky-banner scroll state. We capture the bottom Y of the readiness card
  // via onLayout, then animate a thin banner in once scrollY passes it.
  const scrollY = useSharedValue(0);
  const cardBottomY = useSharedValue(360);  // sensible default before measure
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (e) => { scrollY.value = e.contentOffset.y; },
  });
  const onCardLayout = (e: LayoutChangeEvent) => {
    // The card sits below the hero (date row). Use its y + height.
    cardBottomY.value = e.nativeEvent.layout.y + e.nativeEvent.layout.height - 20;
  };
  const bannerStyle = useAnimatedStyle(() => {
    const past = scrollY.value > cardBottomY.value;
    return {
      opacity: withTiming(past ? 1 : 0, { duration: 180 }),
      transform: [{ translateY: withTiming(past ? 0 : -60, { duration: 180 }) }],
    };
  });

  const load = useCallback(async (isRefresh = false) => {
    await seedDefaultsIfEmpty();
    await migrateSleepQualityIfNeeded();
    await migrateLoadScoresIfNeeded();

    // Best-effort intervals.icu sync — the app's ONLY automatic data source
    // (activities + HRV/resting-HR/sleep/sleep-quality wellness). No-ops
    // when unconfigured/disabled; debounced inside. Runs BEFORE the data
    // fetch below so imports render this pass.
    try {
      const icu = await syncIntervalsIcu();
      if (icu.importedSessions > 0 || icu.importedWellness > 0) {
        toast.success(
          `intervals.icu: ${icu.importedSessions} ${icu.importedSessions === 1 ? 'activity' : 'activities'}` +
          (icu.importedWellness > 0 ? `, ${icu.importedWellness} wellness ${icu.importedWellness === 1 ? 'day' : 'days'}` : ''),
        );
      }
    } catch (err) {
      console.warn('intervals.icu sync failed:', err);
    }

    let [s, st, logs, food] = await Promise.all([
      getSessions(), getSettings(), getDailyLogs(), getFoodEntriesForDate(todayString()),
    ]);

    // Best-effort cloud pull-merge (Phase 3) — BEFORE the push, so any
    // web-created/edited sessions or logs are folded in and pushed back out
    // as part of the same round-trip. Re-fetch afterward so freshly-merged
    // records render now.
    try {
      const pull = await pullCloudSync();
      if (pull.pulled) {
        [s, logs] = await Promise.all([getSessions(), getDailyLogs()]);
      }
    } catch (err) {
      console.warn('Cloud sync pull failed:', err);
    }

    // Best-effort cloud sync push (any platform — not Android-gated). No-ops
    // silently when unconfigured/disabled; debounced inside. Deliberately NOT
    // awaited — it snapshots storage itself, nothing below depends on it, and
    // RN fetch has no timeout, so awaiting would let a stalled network hold up
    // the whole screen render.
    pushCloudSync().catch((err) => console.warn('Cloud sync push failed:', err));

    setSessions(s);
    setSettings(st);
    setDailyLogs(logs);
    setFoodEntries(food);

    const { startStr, endStr } = weekRange(new Date(), st.weekStartsOn);
    const weekSessions = s.filter((x) => isInRange(x.date, startStr, endStr));
    const weekly = calculateWeeklyLoad(weekSessions, st.defaultWeeklyTargetLoad, st.bodyWeightKg);
    const newMsg = generateSmartMessage(weekly, s);
    setSmartMessage(newMsg);

    // Load cached insight for tomorrow
    const tomorrow = toDateString(addDays(new Date(), 1));
    const cached = await getDailyInsight(tomorrow);
    setInsight(cached ?? null);

    // Celebration: pulled-to-refresh AND projected weekly % went up since last open
    const lastSeen = await getLastSeenWeeklyPercent();
    if (isRefresh && weekly.percentProjected > lastSeen + 4) {
      haptics.success();
      setBurstKey((k) => k + 1);
    }
    await saveLastSeenWeeklyPercent(weekly.percentProjected);

    firstLoadRef.current = false;
  }, []);

  useFocusEffect(useCallback(() => { load(false); }, [load]));

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  }, [load]);

  const today = todayString();
  const todayLog = dailyLogs.find((l) => l.date === today);
  const todaySessions = sessions.filter((s) => s.date === today);
  const planned = todaySessions.filter((s) => s.status === 'Planned');
  const done = todaySessions.filter(isCompletedSession);

  // Nutrition summary (today)
  const calConsumed = Math.round(foodEntries.reduce((a, e) => a + (e.calories || 0), 0));
  // TOTAL burn — resting + sessions + everyday steps, not just sessions. On a
  // rest day the old figure was 0, which made "Net" meaningless.
  const energy = dailyEnergyBurn(dailyLogs, sessions, today, {
    restingKcalPerDay: settings.restingCaloriesPerDay,
    bodyWeightKg: settings.bodyWeightKg,
  });
  const calBurned = energy.totalKcal;
  const proteinSum = Math.round(foodEntries.reduce((a, e) => a + (e.proteinG || 0), 0));
  const carbsSum = Math.round(foodEntries.reduce((a, e) => a + (e.carbsG || 0), 0));
  const fatSum = Math.round(foodEntries.reduce((a, e) => a + (e.fatG || 0), 0));
  const calGoal = settings.dailyCalorieGoal;
  const calPct = calGoal && calGoal > 0 ? Math.min(100, (calConsumed / calGoal) * 100) : 0;

  // Today's rolling ACWR (last 7 days through today) — replaces the removed Strain card.
  const loadFormToday = calculateLoadForm(sessions, dailyLogs, new Date());
  // Athlete feedback: how varied the last 7 days were, and where the athlete
  // sits relative to a target competition (both no-op without the data).
  const monotony = calculateMonotony(sessions, new Date());
  const phase = competitionPhase(settings.competitionDate, today);
  // Once the event is behind you the card becomes a block report instead of a
  // countdown — the taper is the part worth reviewing afterwards.
  const retro = phase?.key === 'past' && settings.competitionDate
    ? competitionRetrospective(
        sessions, settings.competitionDate, 12,
        (d) => calculateReadiness(
          d, dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
          settings.sleepNeedHours,
        ).score,
      )
    : undefined;

  const { startStr, endStr } = weekRange(new Date(), settings.weekStartsOn);
  const weekSessions = sessions.filter((s) => isInRange(s.date, startStr, endStr));
  const weekly = calculateWeeklyLoad(weekSessions, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg);

  // Longest active streak across all goal types (for the flame chip).
  const bestStreak = ALL_TYPES.reduce((best, t) => {
    const goal = settings.goals[t];
    if (!goal) return best;
    const { weeks } = calculateStreak(sessions, t, goal, settings.weekStartsOn);
    return Math.max(best, weeks);
  }, 0);

  // Distinct days trained this week (any completed/partial non-Rest session).
  const daysTrained = new Set(
    weekSessions
      .filter((s) => isCompletedSession(s) && s.type !== 'Rest')
      .map((s) => s.date),
  ).size;
  const wellness = calculateWellness(
    today, todayLog, dailyLogs, sessions,
    settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
  );
  const readiness = calculateReadiness(
    today, dailyLogs, sessions,
    settings.defaultWeeklyTargetLoad, settings.weekStartsOn, settings.sleepNeedHours,
  );

  /*
   * TODAY'S READ. Assembled here because every input is already on this screen
   * — readiness, form, monotony, the ACWR, the battery, the routine. The old
   * message saw only `weekly.percentCompleted` and spent the card's most
   * prominent sentence restating the progress bar underneath it.
   */
  const todaysRead = useMemo(() => {
    const fitnessNow = currentFitness(calculateFitnessSeries(sessions));
    const routine = deriveRoutine(sessions, new Date());
    const weekdayRate = routine?.byWeekday
      .find((d) => d.weekday === parseDateString(today).getDay())?.trainingRate;
    const recentBattery = [3, 2, 1, 0].map((n) => {
      const d = toDateString(subDays(parseDateString(today), n));
      return bodyBattery(dailyLogs, sessions, d).value;
    });
    return generateTodaysRead({
      date: today,
      weekly,
      sessions,
      readiness,
      fitness: fitnessNow ? { form: fitnessNow.form, zone: fitnessNow.zone } : undefined,
      loadForm: loadFormToday,
      monotony,
      lastNightSleep: todayLog?.sleepHours,
      sleepNeedHours: settings.sleepNeedHours,
      phase,
      recentBattery,
      weekdayTrainingRate: weekdayRate,
      hour: new Date().getHours(),
    });
    // `weekly`/`readiness` are derived from these same inputs each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, sessions, dailyLogs, settings, readiness.score, monotony, phase, loadFormToday]);

  const onQuickAdd = (type: SessionType) => {
    nav.navigate('AddSession', { type, date: today, startStatus: 'Completed' });
  };

  const onDeletePlanned = (id: string) => {
    Alert.alert('Delete session?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => { await deleteSession(id); toast.info('Session deleted'); load(false); },
      },
    ]);
  };

  const updateLog = async (patch: Partial<DailyLog>) => {
    const updated = await upsertDailyLog({ date: today, ...patch });
    setDailyLogs((prev) => {
      const idx = prev.findIndex((l) => l.date === today);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = updated;
        return next;
      }
      return [...prev, updated];
    });
  };

  const refreshInsight = async () => {
    setInsightLoading(true);
    setInsightError(null);
    try {
      const result = await generateDailyInsight({ force: true });
      setInsight(result);
      haptics.success();
      toast.success('Insight updated');
    } catch (err: any) {
      const msg = err?.message ?? 'Failed to generate insight';
      setInsightError(msg);
      haptics.error();
      toast.error(msg);
    } finally {
      setInsightLoading(false);
    }
  };

  const band = readinessBand(readiness.score);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Animated.ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        onScroll={scrollHandler}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl tintColor={colors.text} refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        <FadeInView delay={0} spring>
          {/*
            TWO rows, not two columns. Row 1 is the date against the streak
            indicators; row 2 puts the sword on the SAME baseline as the Goals /
            settings buttons, which is what makes the block read as one header
            rather than two stacks of different heights. The date gets the whole
            left half now that Backfill is gone, so "August 2" never wraps —
            which is what the old ", 2026" line actually was.
          */}
          <View style={styles.heroTop}>
            <View style={styles.heroDate}>
              <Text style={styles.weekday}>{format(parseDateString(today), 'EEEE')}</Text>
              <View style={styles.dateRow}>
                <Text style={styles.h1} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {format(parseDateString(today), 'MMMM d')}
                </Text>
                <Text style={styles.year}>{format(parseDateString(today), 'yyyy')}</Text>
              </View>
            </View>
            <View style={styles.heroIndicators}>
              <Pressable
                style={styles.streakChip}
                onPress={() => { haptics.tap(); nav.navigate('Tabs', { screen: 'Calendar' } as any); }}
              >
                <Ionicons
                  name="flame"
                  size={15}
                  color={bestStreak > 0 ? '#FF8A3D' : colors.textFaint}
                />
                <Text style={[styles.streakText, { color: bestStreak > 0 ? '#FF8A3D' : colors.textDim }]}>
                  {bestStreak}w
                </Text>
              </Pressable>
              <Pressable onPress={() => { haptics.tap(); nav.navigate('Tabs', { screen: 'Week' } as any); }}>
                <WeekDaysRing value={daysTrained} max={7} size={38} color={zelda.skyTeal} />
              </Pressable>
            </View>
          </View>

          <View style={styles.heroBottom}>
            <HolyMoonlightSword style={styles.sword} />
            <View style={styles.heroBtns}>
              <Pressable style={styles.iconBtn} onPress={() => { haptics.tap(); nav.navigate('Goals'); }}>
                <Ionicons name="flag-outline" size={16} color={colors.text} />
                <Text style={styles.iconBtnText}>Goals</Text>
              </Pressable>
              <Pressable style={styles.iconBtn} onPress={() => { haptics.tap(); nav.navigate('Settings'); }}>
                <Ionicons name="settings-outline" size={16} color={colors.text} />
                <Text style={styles.iconBtnText}>Settings</Text>
              </Pressable>
            </View>
          </View>
        </FadeInView>

        <FadeInView delay={60}>
          <View onLayout={onCardLayout}>
            <TrainingReadinessCard
              readiness={readiness}
              onPress={() => nav.navigate('Readiness')}
              smartMessage={todaysRead || smartMessage}
              completedPercent={weekly.percentCompleted}
              projectedPercent={weekly.percentProjected}
            />
          </View>
        </FadeInView>

        <FadeInView delay={140}>
          <DailyLogRow
            log={todayLog}
            wellness={wellness.score}
            onChange={updateLog}
            onOpenFull={() => nav.navigate('DailyLog', { date: today })}
            onOpenWellness={() => nav.navigate('Wellness')}
          />
        </FadeInView>

        <FadeInView delay={170}>
          <HealthSnapshotCard
            date={today}
            log={todayLog}
            dailyLogs={dailyLogs}
            sessions={sessions}
            restingCaloriesPerDay={settings.restingCaloriesPerDay}
            bodyWeightKg={settings.bodyWeightKg}
            sleepNeedHours={settings.sleepNeedHours}
          />
        </FadeInView>

        {phase && (
          <FadeInView delay={185}>
            <CompetitionCard
              phase={phase}
              competitionName={settings.competitionName}
              chronicWeeklyLoad={loadFormToday.chronicEwma}
              weekLoad={weekly.completedLoad}
              retrospective={retro}
              onPress={() => nav.navigate('Settings')}
            />
          </FadeInView>
        )}

        <FadeInView delay={200}>
          <AcwrCard
            loadForm={loadFormToday}
            title="Load form (ACWR) — last 7 days"
            weekLoad={weekly.completedLoad}
          />
        </FadeInView>

        {monotony && (
          <FadeInView delay={215}>
            <MonotonyCard monotony={monotony} />
          </FadeInView>
        )}

        <FadeInView delay={230}>
          <DailyInsightCard
            insight={insight}
            loading={insightLoading}
            error={insightError}
            onRefresh={refreshInsight}
            onOpenSettings={() => nav.navigate('Goals')}
          />
        </FadeInView>

        <FadeInView delay={260}>
          <Section title="Quick add">
            <QuickAddBar onPick={onQuickAdd} />
          </Section>
        </FadeInView>

        {planned.length > 0 && (
          <FadeInView delay={320}>
            <Section title="Planned today">
              {planned.map((s, i) => (
                <FadeInView key={s.id} delay={360 + i * 60}>
                  <SessionCard
                    session={s}
                    onPress={() => { haptics.tap(); setActionSession(s); }}
                  />
                </FadeInView>
              ))}
            </Section>
          </FadeInView>
        )}

        <FadeInView delay={400}>
          <Section title={done.length > 0 ? 'Completed today' : 'Nothing logged today'}>
            {done.length > 0 ? (
              done.map((s, i) => (
                <FadeInView key={s.id} delay={440 + i * 60}>
                  <SessionCard
                    session={s}
                    onPress={() => nav.navigate('AddSession', { sessionId: s.id })}
                  />
                </FadeInView>
              ))
            ) : (
              <Card>
                <Text style={styles.dim}>Tap a quick-add above to log a session in under 30 seconds.</Text>
              </Card>
            )}
          </Section>
        </FadeInView>

        <FadeInView delay={460}>
          <Section title="This week so far">
            <Card>
              <View style={styles.weekRow}>
                <WeekStat label="BJJ" value={weekly.byType.BJJ ?? 0} />
                <WeekStat label="Lift" value={weekly.byType.Lift ?? 0} />
                <WeekStat label="Run" value={weekly.byType.Run ?? 0} />
                <WeekStat label="Climb" value={weekly.byType['Rock Climb'] ?? 0} />
                <WeekStat label="Sauna" value={(weekly.byType.Sauna ?? 0) + (weekly.byType['Sauna + Cold Plunge'] ?? 0)} />
                <WeekStat label="Plunge" value={(weekly.byType['Cold Plunge'] ?? 0) + (weekly.byType['Sauna + Cold Plunge'] ?? 0)} />
                <WeekStat label="Rest" value={weekly.byType.Rest ?? 0} />
              </View>
              <View style={{ height: spacing.sm }} />
              <Text style={styles.dim}>
                {weekly.sessionsCompleted} completed · {weekly.sessionsPlanned} planned · target {settings.defaultWeeklyTargetLoad}
              </Text>
            </Card>
          </Section>
        </FadeInView>

        <FadeInView delay={520}>
          <Section title="Nutrition">
            <Pressable onPress={() => { haptics.tap(); nav.navigate('Nutrition', {}); }}>
              <Card>
                <View style={styles.nutHeader}>
                  <View style={styles.nutTitleRow}>
                    <Ionicons name="restaurant" size={16} color={colors.success} />
                    <Text style={styles.nutTitle}>Food today</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.textDim} />
                </View>

                <View style={styles.nutBody}>
                  <View style={styles.nutMain}>
                    <Text style={styles.nutKcal}>
                      {calConsumed}
                      {calGoal ? <Text style={styles.nutKcalGoal}> / {calGoal}</Text> : null}
                    </Text>
                    <Text style={styles.nutKcalLabel}>kcal eaten{calGoal ? '' : ' today'}</Text>
                  </View>
                  <View style={styles.nutSideStats}>
                    <View style={styles.nutSideStat}>
                      <Text style={styles.nutSideVal}>{calBurned > 0 ? calBurned : '—'}</Text>
                      <Text style={styles.nutSideLbl}>Burned</Text>
                    </View>
                    {calGoal ? (
                      <View style={styles.nutSideStat}>
                        <Text style={[styles.nutSideVal, { color: calGoal - calConsumed >= 0 ? colors.success : colors.danger }]}>
                          {Math.abs(calGoal - calConsumed)}
                        </Text>
                        <Text style={styles.nutSideLbl}>{calGoal - calConsumed >= 0 ? 'Left' : 'Over'}</Text>
                      </View>
                    ) : (
                      <View style={styles.nutSideStat}>
                        <Text style={styles.nutSideVal}>{calConsumed - calBurned}</Text>
                        <Text style={styles.nutSideLbl}>Net</Text>
                      </View>
                    )}
                  </View>
                </View>

                {calGoal ? (
                  <View style={styles.nutBarTrack}>
                    <View style={[styles.nutBarFill, { width: `${calPct}%`, backgroundColor: calPct >= 100 ? colors.warn : colors.success }]} />
                  </View>
                ) : null}

                <View style={styles.nutMacros}>
                  <Text style={styles.nutMacro}>P <Text style={styles.nutMacroVal}>{proteinSum}g</Text></Text>
                  <Text style={styles.nutMacro}>C <Text style={styles.nutMacroVal}>{carbsSum}g</Text></Text>
                  <Text style={styles.nutMacro}>F <Text style={styles.nutMacroVal}>{fatSum}g</Text></Text>
                  <Text style={styles.nutHint}>
                    {foodEntries.length === 0 ? 'Tap to log food' : `${foodEntries.length} item${foodEntries.length === 1 ? '' : 's'} · tap for detail`}
                  </Text>
                </View>
              </Card>
            </Pressable>
          </Section>
        </FadeInView>

        <View style={{ height: spacing.xxl }} />
      </Animated.ScrollView>

      {/* Sticky banner — appears when user scrolls past the readiness card */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.stickyBanner,
          { borderBottomColor: band.color + '66', backgroundColor: colors.bg + 'F2' },
          bannerStyle,
        ]}
      >
        <Text style={[styles.stickyLabel, { color: band.color }]}>READINESS</Text>
        <Text style={[styles.stickyScore, { color: band.color }]}>{readiness.score}</Text>
        <Text style={[styles.stickyBand, { color: band.color }]}>
          {' · '}{band.label.toUpperCase()}
        </Text>
      </Animated.View>

      {burstKey > 0 && (
        <View pointerEvents="none" style={styles.burstLayer}>
          <TriforceBurst trigger={burstKey} count={22} radius={140} />
        </View>
      )}

      {actionSession && (
        <PlannedSessionModal
          session={actionSession}
          allSessions={sessions}
          settings={settings}
          onClose={() => setActionSession(null)}
          onCompleted={async () => {
            await updateSession(actionSession.id, { status: 'Completed' });
            toast.success('Marked completed');
            setActionSession(null);
            load(false);
          }}
          onEdit={() => { const id = actionSession.id; setActionSession(null); nav.navigate('AddSession', { sessionId: id }); }}
          onMove={() => { const id = actionSession.id; setActionSession(null); nav.navigate('AddSession', { sessionId: id }); }}
          onSkip={async () => {
            await updateSession(actionSession.id, { status: 'Skipped' });
            toast.info('Skipped');
            setActionSession(null);
            load(false);
          }}
          onDelete={() => { const id = actionSession.id; setActionSession(null); onDeletePlanned(id); }}
        />
      )}
    </View>
  );
}

function WeekStat({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.weekStat}>
      <PulseNumber value={value} style={styles.weekStatValue} />
      <Text style={styles.weekStatLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colors.bg },
  container: { padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  heroDate: { flex: 1, minWidth: 0 },
  weekday: { color: colors.textDim, fontSize: fontSize.md, fontWeight: '500' },
  heroBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginTop: 2,
    marginBottom: -spacing.xs,
  },
  // Sits in the bottom hero row beside the buttons, so it shares their
  // baseline. Taller than before to balance the two-line date above it.
  sword: { flex: 1, height: 64 },
  heroIndicators: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  streakChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#FF8A3D55',
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  streakText: { fontWeight: '800', fontSize: fontSize.sm },
  heroBtns: {
    flexDirection: 'row',
    gap: spacing.sm,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    flexShrink: 1,
  },
  /*
   * The year rides at CAP HEIGHT beside the date rather than on its baseline —
   * RN has no vertical-align, so it is a sibling in a flex-start row nudged down
   * by marginTop instead of a nested Text (which would bottom-align it).
   *
   * It costs a flat 36px at this size, measured across every month. "September
   * 30" is the worst case and leaves only ~7px before the streak chip on a
   * narrow phone, which is why `adjustsFontSizeToFit` stays on the date: on the
   * few longest dates of the year it shrinks a few percent instead of colliding.
   */
  dateRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 5 },
  h1: {
    flexShrink: 1,
    color: colors.text, fontSize: fontSize.display, fontWeight: '800', letterSpacing: -0.5,
  },
  year: {
    color: colors.textDim, fontSize: fontSize.md, fontWeight: '700',
    marginTop: 5, flexShrink: 0,
  },
  dim: { color: colors.textDim, fontSize: fontSize.md },
  iconBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1,
    paddingHorizontal: spacing.md, paddingVertical: 8,
    borderRadius: radius.pill,
  },
  iconBtnText: { color: colors.text, fontWeight: '600', fontSize: fontSize.sm },

  // Sticky readiness banner — thin one-line ticker that slides in from the
  // top once the user scrolls past the training readiness card. Sits just
  // below the tab navigator header, so it does NOT need to pad for a status
  // bar — keep it minimal.
  stickyBanner: {
    position: 'absolute',
    top: 0, left: 0, right: 0,
    paddingVertical: 4,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    borderBottomWidth: 1,
    zIndex: 50,
  },
  stickyLabel: {
    fontSize: 9, fontWeight: '800', letterSpacing: 1.2,
    marginRight: 6,
  },
  stickyScore: { fontSize: fontSize.sm, fontWeight: '900' },
  stickyBand: { fontSize: 10, fontWeight: '700', letterSpacing: 0.4 },

  // Nutrition summary panel
  nutHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  nutTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nutTitle: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  nutBody: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: spacing.sm },
  nutMain: {},
  nutKcal: { color: colors.text, fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.5 },
  nutKcalGoal: { color: colors.textDim, fontSize: fontSize.lg, fontWeight: '700' },
  nutKcalLabel: { color: colors.textDim, fontSize: fontSize.xs, marginTop: -2 },
  nutSideStats: { flexDirection: 'row', gap: spacing.lg },
  nutSideStat: { alignItems: 'flex-end' },
  nutSideVal: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  nutSideLbl: { color: colors.textDim, fontSize: fontSize.xs, letterSpacing: 0.4 },
  nutBarTrack: {
    height: 7, backgroundColor: colors.surfaceAlt, borderRadius: radius.pill,
    overflow: 'hidden', marginTop: spacing.sm,
  },
  nutBarFill: { height: '100%', borderRadius: radius.pill },
  nutMacros: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm },
  nutMacro: { color: colors.textDim, fontSize: fontSize.xs, fontWeight: '700' },
  nutMacroVal: { color: colors.text, fontWeight: '800' },
  nutHint: { color: colors.textFaint, fontSize: fontSize.xs, marginLeft: 'auto' },

  weekRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, justifyContent: 'space-between' },
  weekStat: { alignItems: 'center', minWidth: 44 },
  weekStatValue: { color: colors.text, fontSize: fontSize.xl, fontWeight: '800' },
  weekStatLabel: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2, letterSpacing: 0.4 },

  burstLayer: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
