import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { colors, spacing, fontSize, radius } from '../theme';
import { Settings, DEFAULT_SETTINGS } from '../types';
import { getSettings, saveSettings, exportAllAsJson } from '../storage';
import { todayString } from '../dates';
import { DEFAULT_RESTING_KCAL_PER_DAY } from '../health';
import * as haptics from '../haptics';
import { toast } from '../toast';
import { syncMorningReadinessReminder, notificationsAvailable } from '../notifications';
import { Section, Card } from '../components/Section';
import { RootStackParamList } from '../navigation';
import { pushCloudSync } from '../api/cloud-sync';
import { syncIntervalsIcu } from '../api/intervals-icu-sync';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Settings'>;

/**
 * Device / integration settings — distinct from Goals (which holds the user's
 * self-set targets). Week start, heart rate, body weight, integrations, exports,
 * and API keys live here.
 */
export default function SettingsScreen() {
  const nav = useNavigation<Nav>();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [maxHr, setMaxHr] = useState<string>(String(DEFAULT_SETTINGS.maxHeartRate ?? 190));
  const [sleepNeed, setSleepNeed] = useState<string>('8');
  const [restingKcal, setRestingKcal] = useState<string>(String(DEFAULT_RESTING_KCAL_PER_DAY));
  const [compDate, setCompDate] = useState<string>('');
  const [compName, setCompName] = useState<string>('');
  const [remindOn, setRemindOn] = useState(false);
  const [remindHour, setRemindHour] = useState<string>('7');
  const [restingHr, setRestingHr] = useState<string>(String(DEFAULT_SETTINGS.restingHeartRate ?? 60));
  const [bodyWeightLb, setBodyWeightLb] = useState<string>(
    String(Math.round((DEFAULT_SETTINGS.bodyWeightKg ?? 80) * 2.2046)),
  );
  const [usdaKey, setUsdaKey] = useState<string>('');
  const [showUsdaKey, setShowUsdaKey] = useState(false);
  const [apiKey, setApiKey] = useState<string>('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [icuEnabled, setIcuEnabled] = useState(false);
  const [icuApiKey, setIcuApiKey] = useState<string>('');
  const [showIcuKey, setShowIcuKey] = useState(false);
  const [icuSyncing, setIcuSyncing] = useState(false);
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(false);
  const [cloudSyncUrl, setCloudSyncUrl] = useState<string>('');
  const [cloudSyncToken, setCloudSyncToken] = useState<string>('');
  const [showCloudToken, setShowCloudToken] = useState(false);
  const [pushingNow, setPushingNow] = useState(false);

  useEffect(() => {
    getSettings().then((s) => {
      setSettings(s);
      setMaxHr(String(s.maxHeartRate ?? 190));
      setSleepNeed(String(s.sleepNeedHours ?? 8));
      setRestingKcal(String(s.restingCaloriesPerDay ?? DEFAULT_RESTING_KCAL_PER_DAY));
      setCompDate(s.competitionDate ?? '');
      setCompName(s.competitionName ?? '');
      setRemindOn(!!s.morningReadinessReminder);
      setRemindHour(String(s.morningReminderHour ?? 7));
      setRestingHr(String(s.restingHeartRate ?? 60));
      if (typeof s.bodyWeightKg === 'number') setBodyWeightLb(String(Math.round(s.bodyWeightKg * 2.2046)));
      setUsdaKey(s.usdaApiKey ?? '');
      setApiKey(s.anthropicApiKey ?? '');
      setIcuEnabled(!!s.intervalsIcuEnabled);
      setIcuApiKey(s.intervalsIcuApiKey ?? '');
      setCloudSyncEnabled(!!s.cloudSyncEnabled);
      setCloudSyncUrl(s.cloudSyncUrl ?? '');
      setCloudSyncToken(s.cloudSyncToken ?? '');
    });
  }, []);

  const toggleWeekStart = (val: 'sunday' | 'monday') => {
    setSettings((prev) => ({ ...prev, weekStartsOn: val }));
  };

  const exportData = async () => {
    try {
      haptics.tap();
      const json = await exportAllAsJson();
      const filename = `training-export-${todayString()}.json`;
      const file = new File(Paths.cache, filename);
      if (file.exists) file.delete();
      file.create();
      file.write(json);
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Export training data' });
        haptics.success();
        toast.success('Exported training data');
      } else {
        Alert.alert('Sharing unavailable', `File written to ${file.uri}`);
      }
    } catch (err: any) {
      haptics.error();
      toast.error(`Export failed: ${err?.message ?? 'unknown'}`);
    }
  };

  /** Builds the settings object from current field state (shared by Save and Push now). */
  const buildSettings = (): Settings => {
    const lb = parseFloat(bodyWeightLb);
    return {
      ...settings,
      maxHeartRate: parseInt(maxHr, 10) || DEFAULT_SETTINGS.maxHeartRate,
      restingHeartRate: parseInt(restingHr, 10) || DEFAULT_SETTINGS.restingHeartRate,
      bodyWeightKg: lb > 0 ? +(lb / 2.2046).toFixed(1) : DEFAULT_SETTINGS.bodyWeightKg,
      sleepNeedHours: (() => { const n = parseFloat(sleepNeed); return n >= 4 && n <= 12 ? n : undefined; })(),
      restingCaloriesPerDay: (() => { const n = parseInt(restingKcal, 10); return n >= 800 && n <= 5000 ? n : undefined; })(),
      competitionDate: /^\d{4}-\d{2}-\d{2}$/.test(compDate.trim()) ? compDate.trim() : undefined,
      competitionName: compName.trim() || undefined,
      morningReadinessReminder: remindOn,
      morningReminderHour: (() => { const n = parseInt(remindHour, 10); return n >= 0 && n <= 23 ? n : 7; })(),
      usdaApiKey: usdaKey.trim() || undefined,
      anthropicApiKey: apiKey.trim() || undefined,
      intervalsIcuEnabled: icuEnabled,
      intervalsIcuApiKey: icuApiKey.trim() || undefined,
      cloudSyncEnabled,
      cloudSyncUrl: cloudSyncUrl.trim() || undefined,
      cloudSyncToken: cloudSyncToken.trim() || undefined,
    };
  };

  const syncIcuNow = async () => {
    haptics.tap();
    setIcuSyncing(true);
    try {
      // Persist the current field values first — syncIntervalsIcu reads
      // settings from storage, not from this screen's in-memory state.
      const next = buildSettings();
      await saveSettings(next);
      setSettings(next);
      if (!next.intervalsIcuEnabled || !next.intervalsIcuApiKey) {
        toast.warn('Enable intervals.icu sync and paste your API key first');
        return;
      }
      const r = await syncIntervalsIcu(true);
      haptics.success();
      toast.success(
        `intervals.icu: ${r.importedSessions} ${r.importedSessions === 1 ? 'activity' : 'activities'}` +
        ` · ${r.importedWellness} wellness ${r.importedWellness === 1 ? 'day' : 'days'}` +
        (r.errored ? ` · ${r.errored} errored` : ''),
      );
    } catch (err: any) {
      haptics.error();
      toast.error(`intervals.icu sync failed: ${err?.message ?? 'unknown'}`);
    } finally {
      setIcuSyncing(false);
    }
  };

  const pushNow = async () => {
    haptics.tap();
    setPushingNow(true);
    try {
      // Persist the current field values first — pushCloudSync reads settings
      // from storage, not from this screen's in-memory state.
      const next = buildSettings();
      await saveSettings(next);
      setSettings(next);
      const result = await pushCloudSync(true);
      if (result.pushed) {
        haptics.success();
        toast.success(`Pushed to web dashboard (rev ${result.rev})`);
      } else {
        toast.warn('Enable cloud sync and set a URL + token first');
      }
    } catch (err: any) {
      haptics.error();
      toast.error(`Push failed: ${err?.message ?? 'unknown'}`);
    } finally {
      setPushingNow(false);
    }
  };

  const save = async () => {
    const next: Settings = buildSettings();
    await saveSettings(next);
    // Reschedule (or cancel) the daily reminder to match what was just saved.
    // Fails soft — in Expo Go, or with permission denied, this is a no-op.
    const scheduled = await syncMorningReadinessReminder(
      !!next.morningReadinessReminder, next.morningReminderHour,
    );
    if (next.morningReadinessReminder && !scheduled) {
      toast.warn(
        notificationsAvailable()
          ? 'Settings saved — reminder needs notification permission'
          : 'Settings saved — reminder starts after the next app rebuild',
      );
    } else {
      toast.success('Settings saved');
    }
    nav.goBack();
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Section title="Week starts on">
        <Card>
          <View style={styles.weekBtns}>
            {(['sunday', 'monday'] as const).map((d) => {
              const active = settings.weekStartsOn === d;
              return (
                <Pressable
                  key={d}
                  style={[styles.weekBtn, active && { backgroundColor: colors.primary, borderColor: colors.primary }]}
                  onPress={() => toggleWeekStart(d)}
                >
                  <Text style={[styles.weekBtnText, active && { color: '#0B0F14' }]}>
                    {d === 'sunday' ? 'Sunday' : 'Monday'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>
      </Section>

      <Section title="Heart rate" subtitle="Used to estimate RPE from imported activities.">
        <Card>
          <View style={styles.twoColRow}>
            <View style={styles.col}>
              <Text style={styles.hrLabel}>Max HR</Text>
              <TextInput
                style={styles.textInput} value={maxHr} onChangeText={setMaxHr}
                keyboardType="number-pad" placeholder="190" placeholderTextColor={colors.textFaint}
              />
            </View>
            <View style={styles.col}>
              <Text style={styles.hrLabel}>Resting HR</Text>
              <TextInput
                style={styles.textInput} value={restingHr} onChangeText={setRestingHr}
                keyboardType="number-pad" placeholder="60" placeholderTextColor={colors.textFaint}
              />
            </View>
          </View>
          <Text style={styles.hint}>Default 190 / 60. If you don't know your max, 220 - age is a rough estimate.</Text>
        </Card>
      </Section>

      <Section title="Body weight" subtitle="Used to estimate calories (and load) for lifting, climbing, and hikes without a calorie reading.">
        <Card>
          <View style={styles.twoColRow}>
            <View style={styles.col}>
              <Text style={styles.hrLabel}>Weight (lb)</Text>
              <TextInput
                style={styles.textInput} value={bodyWeightLb} onChangeText={setBodyWeightLb}
                keyboardType="decimal-pad" placeholder="176" placeholderTextColor={colors.textFaint}
              />
            </View>
            <View style={styles.col}>
              <Text style={styles.hrLabel}>Resting kcal / day</Text>
              <TextInput
                style={styles.textInput} value={restingKcal} onChangeText={setRestingKcal}
                keyboardType="number-pad" placeholder={String(DEFAULT_RESTING_KCAL_PER_DAY)}
                placeholderTextColor={colors.textFaint}
              />
            </View>
          </View>
          <Text style={styles.hint}>
            Resting burn is what your body uses doing nothing. Garmin knows it, but intervals.icu
            does not publish it, so it is entered here. It feeds "Burned" on Today and in Nutrition,
            along with your sessions and your step count.
          </Text>
        </Card>
      </Section>

      <Section
        title="Sleep need & resting burn"
        subtitle="Your own nightly target. Sleep debt is measured against this — leaving it at 8 h when you habitually sleep less pins the debt at its cap where it can never tell you anything."
      >
        <Card>
          <View style={styles.twoColRow}>
            <View style={styles.col}>
              <Text style={styles.hrLabel}>Hours / night</Text>
              <TextInput
                style={styles.textInput} value={sleepNeed} onChangeText={setSleepNeed}
                keyboardType="decimal-pad" placeholder="8" placeholderTextColor={colors.textFaint}
              />
            </View>
            <View style={styles.col} />
          </View>
        </Card>
      </Section>

      <Section
        title="Competition"
        subtitle="Set a target date and Today shows your phase — base, build, peak, taper, race week — with a weekly load target scaled to the fitness you've actually built."
      >
        <Card>
          <Text style={styles.hrLabel}>Event name</Text>
          <TextInput
            style={styles.textInput} value={compName} onChangeText={setCompName}
            placeholder="e.g. IBJJF Open" placeholderTextColor={colors.textFaint}
          />
          <Text style={[styles.hrLabel, { marginTop: spacing.md }]}>Date (YYYY-MM-DD)</Text>
          <TextInput
            style={styles.textInput} value={compDate} onChangeText={setCompDate}
            placeholder="2026-10-18" placeholderTextColor={colors.textFaint}
            keyboardType="numbers-and-punctuation"
          />
          <Text style={styles.hint}>Leave the date blank to hide the competition card.</Text>
        </Card>
      </Section>

      <Section
        title="Morning reminder"
        subtitle="A daily nudge to check readiness before you plan training. Tapping it opens the app, which computes the live score — the notification itself can't carry it, since overnight HRV lands only minutes before."
      >
        <Card>
          <Pressable style={styles.toggleRow} onPress={() => setRemindOn((v) => !v)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle}>Morning readiness reminder</Text>
              <Text style={styles.toggleSub}>
                {notificationsAvailable()
                  ? 'Fires daily at the hour below.'
                  : 'Unavailable on this build — needs an EAS rebuild to install the notification module. The setting is saved and will start working after that.'}
              </Text>
            </View>
            <View style={[styles.toggle, remindOn && { backgroundColor: colors.success + '33', borderColor: colors.success }]}>
              <Ionicons
                name={remindOn ? 'notifications' : 'notifications-off-outline'}
                size={18}
                color={remindOn ? colors.success : colors.textDim}
              />
            </View>
          </Pressable>
          <Text style={[styles.hrLabel, { marginTop: spacing.md }]}>Hour (0-23)</Text>
          <TextInput
            style={styles.textInput} value={remindHour} onChangeText={setRemindHour}
            keyboardType="number-pad" placeholder="7" placeholderTextColor={colors.textFaint}
          />
        </Card>
      </Section>

      <Section
        title="intervals.icu sync"
        subtitle="The only automatic data source: activities AND wellness (HRV, resting HR, sleep, sleep quality) from Garmin via intervals.icu (free). One-time setup: connect Garmin at intervals.icu → Settings, then paste your API key here."
      >
        <Card>
          <Pressable style={styles.toggleRow} onPress={() => setIcuEnabled((v) => !v)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle}>Sync enabled</Text>
              <Text style={styles.toggleSub}>Runs automatically on app open (best-effort) and gates "Sync now".</Text>
            </View>
            <View style={[styles.toggle, icuEnabled && { backgroundColor: colors.success + '33', borderColor: colors.success }]}>
              <Ionicons
                name={icuEnabled ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={icuEnabled ? colors.success : colors.textDim}
              />
              <Text style={[styles.toggleState, icuEnabled && { color: colors.success }]}>
                {icuEnabled ? 'On' : 'Off'}
              </Text>
            </View>
          </Pressable>

          <Text style={[styles.hrLabel, { marginTop: spacing.md }]}>API key</Text>
          <View style={styles.apiKeyRow}>
            <TextInput
              style={[styles.textInput, { flex: 1 }]}
              placeholder="From intervals.icu → Settings → Developer"
              placeholderTextColor={colors.textFaint}
              value={icuApiKey} onChangeText={setIcuApiKey}
              secureTextEntry={!showIcuKey} autoCapitalize="none" autoCorrect={false}
            />
            <Pressable onPress={() => setShowIcuKey((v) => !v)} style={styles.eyeBtn}>
              <Ionicons name={showIcuKey ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.textDim} />
            </Pressable>
          </View>

          <Pressable
            style={[styles.icuBtn, icuSyncing && { opacity: 0.6 }]}
            onPress={syncIcuNow}
            disabled={icuSyncing}
          >
            <Ionicons name="sync-outline" size={16} color="#0B0F14" />
            <Text style={styles.darkBtnText}>{icuSyncing ? 'Syncing…' : 'Sync now'}</Text>
          </Pressable>
          <Text style={styles.hint}>Saves the fields above, then syncs immediately. The first sync (or the first after this feature shipped) pulls your entire intervals.icu history, not just the last 30 days. HRV, resting HR, sleep, and sleep quality are ground truth from intervals.icu — they always overwrite whatever's logged.</Text>
        </Card>
      </Section>

      <Section title="Import HRV / sleep CSV" subtitle="Backfill from Garmin Connect, Whoop, Oura, or a hand-rolled spreadsheet.">
        <Pressable style={styles.csvBtn} onPress={() => nav.navigate('CsvImport')}>
          <Ionicons name="cloud-upload-outline" size={16} color="#0B0F14" />
          <Text style={styles.darkBtnText}>Import CSV</Text>
        </Pressable>
      </Section>

      <Section title="Cloud sync" subtitle="Push a snapshot to the companion web dashboard. The phone stays the source of truth — this just mirrors it.">
        <Card>
          <Pressable style={styles.toggleRow} onPress={() => setCloudSyncEnabled((v) => !v)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle}>Sync enabled</Text>
              <Text style={styles.toggleSub}>Pushes on app open (best-effort, like intervals.icu sync) and gates "Push now". No background service.</Text>
            </View>
            <View style={[styles.toggle, cloudSyncEnabled && { backgroundColor: colors.success + '33', borderColor: colors.success }]}>
              <Ionicons
                name={cloudSyncEnabled ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={cloudSyncEnabled ? colors.success : colors.textDim}
              />
              <Text style={[styles.toggleState, cloudSyncEnabled && { color: colors.success }]}>
                {cloudSyncEnabled ? 'On' : 'Off'}
              </Text>
            </View>
          </Pressable>

          <Text style={[styles.hrLabel, { marginTop: spacing.md }]}>Service URL</Text>
          <TextInput
            style={styles.textInput}
            placeholder="https://ltw-sync.<subdomain>.workers.dev"
            placeholderTextColor={colors.textFaint}
            value={cloudSyncUrl} onChangeText={setCloudSyncUrl}
            autoCapitalize="none" autoCorrect={false} keyboardType="url"
          />

          <Text style={[styles.hrLabel, { marginTop: spacing.md }]}>Sync token</Text>
          <View style={styles.apiKeyRow}>
            <TextInput
              style={[styles.textInput, { flex: 1 }]}
              placeholder="Bearer token from wrangler secret put SYNC_TOKEN"
              placeholderTextColor={colors.textFaint}
              value={cloudSyncToken} onChangeText={setCloudSyncToken}
              secureTextEntry={!showCloudToken} autoCapitalize="none" autoCorrect={false}
            />
            <Pressable onPress={() => setShowCloudToken((v) => !v)} style={styles.eyeBtn}>
              <Ionicons name={showCloudToken ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.textDim} />
            </Pressable>
          </View>

          <Pressable
            style={[styles.cloudSyncBtn, pushingNow && { opacity: 0.6 }]}
            onPress={pushNow}
            disabled={pushingNow}
          >
            <Ionicons name="cloud-upload-outline" size={16} color="#0B0F14" />
            <Text style={styles.darkBtnText}>{pushingNow ? 'Pushing…' : 'Push now'}</Text>
          </Pressable>
          <Text style={styles.hint}>Saves the fields above, then pushes immediately — separate from the "Save settings" button below.</Text>
        </Card>
      </Section>

      <Section title="Export data" subtitle="JSON dump of all sessions, daily logs, templates, food, and insights. API keys are stripped.">
        <Pressable style={styles.exportBtn} onPress={exportData}>
          <Ionicons name="download-outline" size={16} color="#0B0F14" />
          <Text style={styles.darkBtnText}>Export all data as JSON</Text>
        </Pressable>
      </Section>

      <Section title="Restore data" subtitle="Import a JSON export from another install (e.g. your old Expo Go app).">
        <Pressable style={styles.restoreBtn} onPress={() => nav.navigate('JsonImport')}>
          <Ionicons name="cloud-download-outline" size={16} color="#0B0F14" />
          <Text style={styles.darkBtnText}>Restore from JSON</Text>
        </Pressable>
      </Section>

      <Section title="USDA food database" subtitle="Free API key for nutrition food search.">
        <Card>
          <View style={styles.apiKeyRow}>
            <TextInput
              style={[styles.textInput, { flex: 1 }]}
              placeholder="USDA FoodData Central key"
              placeholderTextColor={colors.textFaint}
              value={usdaKey} onChangeText={setUsdaKey}
              secureTextEntry={!showUsdaKey} autoCapitalize="none" autoCorrect={false}
            />
            <Pressable onPress={() => setShowUsdaKey((v) => !v)} style={styles.eyeBtn}>
              <Ionicons name={showUsdaKey ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.textDim} />
            </Pressable>
          </View>
          <Text style={styles.hint}>Get a free key at fdc.nal.usda.gov/api-key-signup.html. Stored only on this device.</Text>
        </Card>
      </Section>

      <Section title="Daily AI insight" subtitle="Anthropic API key — used to call Claude once per day for tomorrow's recommendation. Stored only on this device.">
        <Card>
          <View style={styles.apiKeyRow}>
            <TextInput
              style={[styles.textInput, { flex: 1 }]}
              placeholder="sk-ant-..."
              placeholderTextColor={colors.textFaint}
              value={apiKey} onChangeText={setApiKey}
              secureTextEntry={!showApiKey} autoCapitalize="none" autoCorrect={false}
            />
            <Pressable onPress={() => setShowApiKey((v) => !v)} style={styles.eyeBtn}>
              <Ionicons name={showApiKey ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.textDim} />
            </Pressable>
          </View>
          <Text style={styles.hint}>Get a key at console.anthropic.com. Cost is roughly $0.005 per insight ({'<'}$2/year at one call/day).</Text>
        </Card>
      </Section>

      <Pressable style={styles.saveBtn} onPress={save}>
        <Ionicons name="checkmark" size={18} color="#0B0F14" />
        <Text style={styles.saveBtnText}>Save settings</Text>
      </Pressable>
      <View style={{ height: spacing.xxl }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg, gap: spacing.md },
  textInput: {
    backgroundColor: colors.surfaceAlt, color: colors.text,
    paddingHorizontal: spacing.md, paddingVertical: 12,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, fontSize: fontSize.md,
  },
  weekBtns: { flexDirection: 'row', gap: spacing.sm },
  weekBtn: {
    flex: 1, alignItems: 'center', paddingVertical: 12,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt,
  },
  weekBtnText: { color: colors.text, fontWeight: '700' },
  saveBtn: {
    backgroundColor: colors.primary, borderRadius: radius.pill,
    paddingVertical: 14, alignItems: 'center', justifyContent: 'center',
    flexDirection: 'row', gap: 6, marginTop: spacing.md,
  },
  saveBtnText: { color: '#0B0F14', fontWeight: '800', fontSize: fontSize.md },
  twoColRow: { flexDirection: 'row', gap: spacing.md },
  col: { flex: 1 },
  hrLabel: {
    color: colors.textDim, fontSize: fontSize.xs, fontWeight: '700',
    textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4,
  },
  csvBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: '#6FDDD9', paddingVertical: 14, borderRadius: radius.pill,
  },
  exportBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: '#34D399', paddingVertical: 14, borderRadius: radius.pill,
  },
  restoreBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: '#A78BFA', paddingVertical: 14, borderRadius: radius.pill,
  },
  cloudSyncBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: '#4F8CFF', paddingVertical: 14, borderRadius: radius.pill, marginTop: spacing.md,
  },
  icuBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: '#7DD3FC', paddingVertical: 14, borderRadius: radius.pill, marginTop: spacing.md,
  },
  darkBtnText: { color: '#0B0F14', fontWeight: '800', fontSize: fontSize.md },
  toggleRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
  },
  toggleTitle: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  toggleSub: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },
  toggle: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing.md, paddingVertical: 8,
    borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
  },
  toggleState: { color: colors.textDim, fontWeight: '800', fontSize: fontSize.sm },
  apiKeyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  eyeBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border,
  },
  hint: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: spacing.sm, lineHeight: 16 },
});
