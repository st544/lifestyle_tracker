import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, Pressable, TextInput, Alert, Platform,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { TriforceBurst } from '../components/TriforceBurst';
import { SaveCheckmark } from '../components/SaveCheckmark';
import * as haptics from '../haptics';
import { toast } from '../toast';

import { colors, spacing, fontSize, radius, typeColors } from '../theme';
import {
  Session, SessionStatus, SessionType, Settings, DEFAULT_SETTINGS, HikingDifficulty,
} from '../types';
import {
  addSession, updateSession, deleteSession, deleteSessionPermanently,
  getSessions, getSettings, addTemplate,
} from '../storage';
import { TYPE_DEFAULTS, ALL_TYPES, HIKING_DIFFICULTIES, DEFAULT_HIKING_DIFFICULTY } from '../defaults';
import {
  calculateLoadScore, calculateWeeklyLoad, classifyHikingDifficulty, hrLoadImpact,
  isTypicalHrProfile, HrLoadImpact,
} from '../load';
import { InfoModal, InfoSection, infoStyles } from '../components/InfoModal';
import { HrSummaryCard } from '../components/HrSummaryCard';
import {
  todayString, parseDateString, toDateString, formatLong, parseTime, timeFromDate,
  weekRange, isInRange, formatTime, formatDuration, pad2,
} from '../dates';
import { projectedMessage } from '../messages';
import { Pill } from '../components/Pill';
import { DurationDropdown } from '../components/DurationDropdown';
import { DurationWheel } from '../components/DurationWheel';
import { Section, Card } from '../components/Section';
import { RootStackParamList } from '../navigation';

type Nav = NativeStackNavigationProp<RootStackParamList, 'AddSession'>;
type R = RouteProp<RootStackParamList, 'AddSession'>;

const STATUSES: SessionStatus[] = ['Planned', 'Completed', 'Partial', 'Skipped', 'Moved'];

export default function AddSessionScreen() {
  const nav = useNavigation<Nav>();
  const route = useRoute<R>();
  const params = route.params ?? {};

  const initialType: SessionType = params.type ?? 'BJJ';
  const initialDefaults = TYPE_DEFAULTS[initialType];

  // Form state
  const [type, setType] = useState<SessionType>(initialType);
  const [date, setDate] = useState<string>(params.date ?? todayString());
  const [startTime, setStartTime] = useState<string | undefined>(undefined);
  const [duration, setDuration] = useState<number>(initialDefaults.durationMinutes);
  const [status, setStatus] = useState<SessionStatus>(params.startStatus ?? 'Completed');
  const [intensity, setIntensity] = useState<number>(initialDefaults.intensity);
  const [subtype, setSubtype] = useState<string | undefined>(undefined);
  const [location, setLocation] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [saunaMin, setSaunaMin] = useState<number | undefined>(undefined);
  const [plungeMin, setPlungeMin] = useState<number | undefined>(undefined);
  const [miles, setMiles] = useState<string>('');
  const [activeCalories, setActiveCalories] = useState<string>('');
  const [elevationGain, setElevationGain] = useState<string>('');
  const [packWeight, setPackWeight] = useState<string>('');
  const [trailName, setTrailName] = useState<string>('');
  const [hikingDifficulty, setHikingDifficulty] = useState<HikingDifficulty>(DEFAULT_HIKING_DIFFICULTY);
  const [steps, setSteps] = useState<string>('');

  const [showDate, setShowDate] = useState(false);
  const [showLoadInfo, setShowLoadInfo] = useState(false);
  const [showTime, setShowTime] = useState(false);

  const [editingId] = useState<string | undefined>(params.sessionId);
  // Read-only HR data carried by imported sessions (intervals.icu) — shown in
  // the HR summary card; preserved through edits (updateSession merges).
  const [hrData, setHrData] = useState<
    { avgHr?: number; maxHr?: number; hrZoneTimes?: number[]; hrZoneBounds?: number[] } | null
  >(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [allSessions, setAllSessions] = useState<Session[]>([]);
  const [saveBurst, setSaveBurst] = useState(0);
  const [saving, setSaving] = useState(false);

  // Load settings + sessions
  useEffect(() => {
    (async () => {
      const [st, ss] = await Promise.all([getSettings(), getSessions()]);
      setSettings(st);
      setAllSessions(ss);

      if (params.sessionId) {
        const existing = ss.find((s) => s.id === params.sessionId);
        if (existing) {
          setType(existing.type);
          setDate(existing.date);
          setStartTime(existing.startTime);
          setDuration(existing.durationMinutes);
          setStatus(existing.status);
          setIntensity(existing.intensity ?? 0);
          setSubtype(existing.subtype);
          setLocation(existing.location ?? '');
          setNotes(existing.notes ?? '');
          setSaunaMin(existing.saunaMinutes);
          setPlungeMin(existing.coldPlungeMinutes);
          setMiles(existing.miles !== undefined ? String(existing.miles) : '');
          setActiveCalories(existing.activeCalories !== undefined ? String(existing.activeCalories) : '');
          setElevationGain(existing.elevationGainFeet !== undefined ? String(existing.elevationGainFeet) : '');
          setPackWeight(existing.packWeightLbs !== undefined ? String(existing.packWeightLbs) : '');
          setTrailName(existing.trailName ?? '');
          setHikingDifficulty(existing.hikingDifficulty ?? DEFAULT_HIKING_DIFFICULTY);
          setSteps(existing.steps !== undefined ? String(existing.steps) : '');
          if (existing.avgHr != null || existing.maxHr != null || existing.hrZoneTimes?.length) {
            setHrData({
              avgHr: existing.avgHr, maxHr: existing.maxHr,
              hrZoneTimes: existing.hrZoneTimes, hrZoneBounds: existing.hrZoneBounds,
            });
          }
        }
      }
    })();
  }, [params.sessionId]);

  // When type changes (and not editing), apply that type's defaults
  const applyTypeDefaults = useCallback((nextType: SessionType) => {
    const d = TYPE_DEFAULTS[nextType];
    setDuration(d.durationMinutes);
    setIntensity(d.intensity);
    setSubtype(undefined);
    if (nextType !== 'Sauna + Cold Plunge') {
      setSaunaMin(undefined);
      setPlungeMin(undefined);
    } else {
      setSaunaMin(40);
      setPlungeMin(5);
    }
    // Clear activity-specific optional fields that don't apply to the new type.
    if (nextType !== 'Run' && nextType !== 'Hiking') setMiles('');
    setActiveCalories('');
    if (nextType !== 'Hiking') {
      setElevationGain('');
      setPackWeight('');
      setTrailName('');
      setSteps('');
    }
    setHikingDifficulty(DEFAULT_HIKING_DIFFICULTY);
  }, []);

  const onTypeChange = (next: SessionType) => {
    setType(next);
    if (!editingId) applyTypeDefaults(next);
  };

  // Parsed numeric optionals (shared by the load preview and the save payload)
  const caloriesNum = activeCalories.trim() !== '' ? Math.max(0, Math.round(parseFloat(activeCalories))) : undefined;
  const milesNum = miles.trim() !== '' ? parseFloat(miles) : undefined;
  const elevationNum = elevationGain.trim() !== '' ? Math.max(0, Math.round(parseFloat(elevationGain))) : undefined;
  const packNum = packWeight.trim() !== '' ? Math.max(0, parseFloat(packWeight)) : undefined;
  const stepsNum = steps.trim() !== '' ? Math.max(0, Math.round(parseFloat(steps))) : undefined;

  // Auto-classify hiking difficulty when both distance + elevation are known.
  const autoDifficulty = type === 'Hiking' ? classifyHikingDifficulty(elevationNum, milesNum) : undefined;
  const effectiveDifficulty: HikingDifficulty = autoDifficulty ?? hikingDifficulty;

  // The exact input the load model sees. MUST include hrZoneTimes: without it
  // an imported Run/BJJ silently scores on the manual RPE path here while
  // storage scores it on the HR path, so the preview and the saved session
  // disagreed — and RPE appeared to swing the load far more than it really does.
  const loadInput = useMemo(
    () => ({
      type, subtype, durationMinutes: duration, intensity,
      activeCalories: caloriesNum,
      miles: (type === 'Run' || type === 'Hiking') ? milesNum : undefined,
      hikingDifficulty: type === 'Hiking' ? effectiveDifficulty : undefined,
      packWeightLbs: type === 'Hiking' ? packNum : undefined,
      elevationGainFeet: type === 'Hiking' ? elevationNum : undefined,
      hrZoneTimes: hrData?.hrZoneTimes,
    }),
    [type, subtype, duration, intensity, caloriesNum, milesNum, effectiveDifficulty, packNum, elevationNum, hrData],
  );

  // Live load preview
  const loadScore = useMemo(
    () => calculateLoadScore(loadInput, settings.bodyWeightKg),
    [loadInput, settings.bodyWeightKg],
  );

  // What the HR data itself contributed (imported Run/BJJ only).
  const hrImpact = useMemo(
    () => hrLoadImpact(loadInput, settings.bodyWeightKg),
    [loadInput, settings.bodyWeightKg],
  );

  const { startStr, endStr } = weekRange(parseDateString(date), settings.weekStartsOn);
  const weekSessionsExceptThis = allSessions.filter(
    (s) => isInRange(s.date, startStr, endStr) && s.id !== editingId
  );
  const currentWeekly = calculateWeeklyLoad(weekSessionsExceptThis, settings.defaultWeeklyTargetLoad, settings.bodyWeightKg);
  const newWeekly = calculateWeeklyLoad(
    [
      ...weekSessionsExceptThis,
      // synthesize as if this session existed
      {
        id: 'preview', date, durationMinutes: duration, type, subtype,
        intensity, status, createdAt: '', updatedAt: '',
        loadScore,
      } as Session,
    ],
    settings.defaultWeeklyTargetLoad,
    settings.bodyWeightKg,
  );
  const additionMsg = projectedMessage(currentWeekly.percentProjected, newWeekly.percentProjected);

  const subtypeOptions = TYPE_DEFAULTS[type].subtypes;
  const locationOptions = TYPE_DEFAULTS[type].locations ?? [];

  // --- Activity-specific field visibility ---
  const showRpe = ['BJJ', 'Lift', 'Run', 'Rock Climb', 'Hiking', 'Mobility / Recovery'].includes(type);
  const showCalories = ['BJJ', 'Lift', 'Run', 'Rock Climb', 'Hiking'].includes(type);
  const showDistance = type === 'Run' || type === 'Hiking';
  const isHiking = type === 'Hiking';
  const isRun = type === 'Run';

  // Pace (min/mi) shown for runs when both distance + duration are present.
  const pace = type === 'Run' && milesNum && milesNum > 0
    ? duration / milesNum
    : undefined;

  const onSave = async () => {
    const payload = {
      type, date,
      startTime,
      durationMinutes: duration,
      status,
      intensity: intensity || 0,
      subtype,
      location: location.trim() || undefined,
      notes: notes.trim() || undefined,
      saunaMinutes: type === 'Sauna + Cold Plunge' ? saunaMin : undefined,
      coldPlungeMinutes: type === 'Sauna + Cold Plunge' ? plungeMin : undefined,
      // Distance applies to both Run and Hiking.
      miles: showDistance ? milesNum : undefined,
      activeCalories: showCalories ? caloriesNum : undefined,
      // Hiking-only context.
      elevationGainFeet: isHiking ? elevationNum : undefined,
      hikingDifficulty: isHiking ? effectiveDifficulty : undefined,
      packWeightLbs: isHiking ? packNum : undefined,
      trailName: isHiking && trailName.trim() !== '' ? trailName.trim() : undefined,
      steps: isHiking ? stepsNum : undefined,
      loadScore,
    };

    setSaving(true);
    setSaveBurst((k) => k + 1);
    haptics.success();

    if (editingId) {
      await updateSession(editingId, payload);
      toast.success('Session updated');
    } else {
      await addSession(payload);
      toast.success(`${type} session saved`);
    }
    // Give the user ~700ms to enjoy the burst before navigating away
    setTimeout(() => {
      setSaving(false);
      nav.goBack();
    }, 700);
  };

  const onDelete = () => {
    if (!editingId) return;
    Alert.alert('Delete session?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          await deleteSession(editingId);
          toast.info('Session deleted');
          nav.goBack();
        },
      },
    ]);
  };

  const onDeletePermanently = () => {
    if (!editingId) return;
    Alert.alert(
      'Delete permanently?',
      'This deletes the session and stops intervals.icu from ever re-importing this exact activity ' +
      '(same date, start time, type, duration, distance, and elevation). Use this for activities ' +
      'you never want back.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete permanently', style: 'destructive',
          onPress: async () => {
            await deleteSessionPermanently(editingId);
            toast.info('Deleted — intervals.icu won’t re-import this activity');
            nav.goBack();
          },
        },
      ],
    );
  };

  const onSaveAsTemplate = async () => {
    Alert.prompt
      ? Alert.prompt('Template name', 'Save this as a reusable template?', async (name) => {
          if (!name) return;
          await addTemplate({
            name, type, subtype,
            durationMinutes: duration,
            intensity, location: location.trim() || undefined,
            startTime, notes: notes.trim() || undefined,
          });
          Alert.alert('Saved', `Template "${name}" saved.`);
        })
      : Alert.alert('Tip', 'Save-as-template prompt is iOS-only. Edit later from a future Templates screen.');
  };

  const intensityRow = (
    <View style={styles.intensityRow}>
      {Array.from({ length: 11 }).map((_, i) => {
        const active = intensity === i;
        return (
          <Pressable
            key={i}
            onPress={() => setIntensity(i)}
            style={[
              styles.intDot,
              { backgroundColor: active ? typeColors[type] : colors.surfaceAlt, borderColor: active ? typeColors[type] : colors.border },
            ]}
          >
            <Text style={[styles.intText, active && { color: '#0B0F14' }]}>{i}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Section title={editingId ? 'Edit session' : 'New session'} subtitle={formatLong(date)}>
        <Card>
          {/* Type */}
          <Text style={styles.label}>Type</Text>
          <View style={styles.chipRow}>
            {ALL_TYPES.map((t) => (
              <Pill
                key={t}
                label={t}
                selected={type === t}
                color={typeColors[t]}
                onPress={() => onTypeChange(t)}
              />
            ))}
          </View>

          {/* Status */}
          <Text style={styles.label}>Status</Text>
          <View style={styles.chipRow}>
            {STATUSES.map((s) => (
              <Pill
                key={s}
                label={s}
                selected={status === s}
                onPress={() => setStatus(s)}
              />
            ))}
          </View>

          {/* Date + time */}
          <View style={styles.twoCol}>
            <View style={styles.col}>
              <Text style={styles.label}>Date</Text>
              <Pressable style={styles.input} onPress={() => setShowDate(true)}>
                <Ionicons name="calendar-outline" size={16} color={colors.textDim} />
                {/* flexShrink + ellipsis: a long date used to run right up to
                    the box edge, leaving no padding on the right. */}
                <Text style={styles.inputText} numberOfLines={1}>{formatLong(date)}</Text>
              </Pressable>
            </View>
            <View style={styles.col}>
              <Text style={styles.label}>Start time</Text>
              <Pressable style={styles.input} onPress={() => setShowTime(true)}>
                <Ionicons name="time-outline" size={16} color={colors.textDim} />
                <Text style={styles.inputText}>
                  {startTime ? formatTime(startTime) : 'Optional'}
                </Text>
              </Pressable>
            </View>
          </View>

          {showDate && (
            <DateTimePicker
              value={parseDateString(date)}
              mode="date"
              display={Platform.OS === 'ios' ? 'inline' : 'default'}
              onChange={(_, d) => {
                setShowDate(Platform.OS === 'ios');
                if (d) setDate(toDateString(d));
              }}
            />
          )}
          {showTime && (
            <DateTimePicker
              value={parseTime(startTime)}
              mode="time"
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={(_, d) => {
                setShowTime(Platform.OS === 'ios');
                if (d) setStartTime(timeFromDate(d));
              }}
            />
          )}

          {/* Duration — h:m:s wheel for runs (pace needs seconds to be right),
              hours+minutes dropdown for hikes, which span a wide range;
              +/- stepper for everything else where it's quicker. */}
          <Text style={styles.label}>
            Duration · {formatDuration(duration)}
          </Text>
          {isRun ? (
            <DurationWheel
              valueMinutes={duration}
              onChange={setDuration}
              color={typeColors[type]}
            />
          ) : isHiking ? (
            <DurationDropdown
              valueMinutes={duration}
              onChange={setDuration}
              color={typeColors[type]}
            />
          ) : (
            <View style={styles.stepRow}>
              <StepBtn label="-15" onPress={() => setDuration((d) => Math.max(0, d - 15))} />
              <StepBtn label="-5" onPress={() => setDuration((d) => Math.max(0, d - 5))} />
              <View style={styles.durBubble}>
                <Text style={styles.durValue}>{duration}</Text>
                <Text style={styles.durUnit}>min</Text>
              </View>
              <StepBtn label="+5" onPress={() => setDuration((d) => d + 5)} />
              <StepBtn label="+15" onPress={() => setDuration((d) => d + 15)} />
            </View>
          )}

          {/* Intensity (RPE) — for activities where effort drives load */}
          {showRpe && (
            <>
              <Text style={styles.label}>
                Intensity · RPE {intensity}
                {hrImpact
                  ? ` · from HR · ×${hrImpact.rpeMultiplier.toFixed(2)} on load`
                  : (type === 'Run' || type === 'Hiking') ? ' (used if no calories)' : ''}
              </Text>
              {intensityRow}
            </>
          )}

          {/* Hiking difficulty — auto-locked when distance + elevation are both known */}
          {isHiking && (
            <>
              <View style={styles.labelRow}>
                <Text style={styles.label}>Difficulty</Text>
                {autoDifficulty ? (
                  <View style={styles.autoBadge}>
                    <Text style={styles.autoBadgeText}>auto</Text>
                  </View>
                ) : null}
              </View>
              {autoDifficulty ? (
                <View style={[styles.chipRow]}>
                  <View style={[styles.pill, { borderColor: typeColors[type], backgroundColor: typeColors[type] + '22' }]}>
                    <Text style={[styles.pillText, { color: typeColors[type] }]}>{autoDifficulty}</Text>
                  </View>
                </View>
              ) : (
                <View style={styles.chipRow}>
                  {HIKING_DIFFICULTIES.map((d) => (
                    <Pill
                      key={d}
                      label={d}
                      selected={hikingDifficulty === d}
                      color={typeColors[type]}
                      onPress={() => setHikingDifficulty(d)}
                    />
                  ))}
                </View>
              )}
            </>
          )}

          {/* Subtype */}
          {subtypeOptions.length > 0 && (
            <>
              <Text style={styles.label}>Subtype</Text>
              <View style={styles.chipRow}>
                {subtypeOptions.map((opt) => (
                  <Pill
                    key={opt}
                    label={opt}
                    selected={subtype === opt}
                    color={typeColors[type]}
                    onPress={() => setSubtype(subtype === opt ? undefined : opt)}
                  />
                ))}
              </View>
            </>
          )}

          {/* Distance (Run + Hiking) */}
          {showDistance && (
            <>
              <Text style={styles.label}>
                Distance · miles{pace ? `  ·  ${formatPace(pace)} /mi` : ''}
              </Text>
              <TextInput
                style={styles.textInput}
                placeholder="Optional · e.g. 3.2"
                placeholderTextColor={colors.textFaint}
                keyboardType="decimal-pad"
                value={miles}
                onChangeText={setMiles}
              />
            </>
          )}

          {/* Hiking-specific context */}
          {isHiking && (
            <>
              <Text style={styles.label}>Elevation gain · ft</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Optional · e.g. 1200"
                placeholderTextColor={colors.textFaint}
                keyboardType="number-pad"
                value={elevationGain}
                onChangeText={setElevationGain}
              />
              <Text style={styles.label}>Pack weight · lb</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Optional · 0 if none"
                placeholderTextColor={colors.textFaint}
                keyboardType="decimal-pad"
                value={packWeight}
                onChangeText={setPackWeight}
              />
              <Text style={styles.label}>Trail name</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Optional"
                placeholderTextColor={colors.textFaint}
                value={trailName}
                onChangeText={setTrailName}
              />
              <Text style={styles.label}>Steps</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Optional · e.g. 24000"
                placeholderTextColor={colors.textFaint}
                keyboardType="number-pad"
                value={steps}
                onChangeText={setSteps}
              />
            </>
          )}

          {/* Active calories (the preferred load base when known) */}
          {showCalories && (
            <>
              <Text style={styles.label}>Active calories</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Optional · from your watch"
                placeholderTextColor={colors.textFaint}
                keyboardType="number-pad"
                value={activeCalories}
                onChangeText={setActiveCalories}
              />
            </>
          )}

          {/* Sauna + Cold components */}
          {type === 'Sauna + Cold Plunge' && (
            <>
              <Text style={styles.label}>Sauna · {saunaMin ?? 0} min</Text>
              <View style={styles.stepRow}>
                <StepBtn label="-5" onPress={() => setSaunaMin((m) => Math.max(0, (m ?? 0) - 5))} />
                <View style={styles.durBubbleSm}><Text style={styles.durValue}>{saunaMin ?? 0}</Text></View>
                <StepBtn label="+5" onPress={() => setSaunaMin((m) => (m ?? 0) + 5)} />
              </View>
              <Text style={styles.label}>Cold Plunge · {plungeMin ?? 0} min</Text>
              <View style={styles.stepRow}>
                <StepBtn label="-1" onPress={() => setPlungeMin((m) => Math.max(0, (m ?? 0) - 1))} />
                <View style={styles.durBubbleSm}><Text style={styles.durValue}>{plungeMin ?? 0}</Text></View>
                <StepBtn label="+1" onPress={() => setPlungeMin((m) => (m ?? 0) + 1)} />
              </View>
            </>
          )}

          {/* Location */}
          {(locationOptions.length > 0 || type !== 'Rest') && (
            <>
              <Text style={styles.label}>Location</Text>
              {locationOptions.length > 0 && (
                <View style={styles.chipRow}>
                  {locationOptions.map((l) => (
                    <Pill
                      key={l}
                      label={l}
                      selected={location === l}
                      onPress={() => setLocation(location === l ? '' : l)}
                    />
                  ))}
                </View>
              )}
              <TextInput
                // Spaced off the option chips above — without it the chip row's
                // wrap gap collapsed against the box and the two overlapped.
                style={[styles.textInput, locationOptions.length > 0 && styles.inputSpaced]}
                placeholder="Optional location"
                placeholderTextColor={colors.textFaint}
                value={location}
                onChangeText={setLocation}
              />
            </>
          )}

          {/* Notes */}
          <Text style={styles.label}>Notes</Text>
          <TextInput
            style={[styles.textInput, styles.textArea]}
            placeholder="Optional notes"
            placeholderTextColor={colors.textFaint}
            value={notes}
            onChangeText={setNotes}
            multiline
          />
        </Card>
      </Section>

      {hrData && (
        <Section title="Heart rate" subtitle="From your watch via intervals.icu">
          <HrSummaryCard
            avgHr={hrData.avgHr}
            maxHr={hrData.maxHr}
            hrZoneTimes={hrData.hrZoneTimes}
            hrZoneBounds={hrData.hrZoneBounds}
            userMaxHr={settings.maxHeartRate ?? DEFAULT_SETTINGS.maxHeartRate}
            impact={hrImpact}
            activityLabel={type}
          />
        </Section>
      )}

      <Section title="Load preview">
        <Card>
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>This session load</Text>
            <View style={styles.previewValueRow}>
              <Text style={[styles.previewValue, { color: typeColors[type] }]}>{loadScore}</Text>
              <Pressable onPress={() => setShowLoadInfo(true)} hitSlop={10}>
                <Ionicons name="information-circle-outline" size={18} color={colors.textDim} />
              </Pressable>
            </View>
          </View>
          <View style={styles.previewRow}>
            <Text style={styles.previewLabel}>Projected weekly</Text>
            <Text style={styles.previewValue}>
              {Math.round(newWeekly.percentProjected)}%
            </Text>
          </View>
          <Text style={[styles.previewMsg, { color: toneColor(additionMsg.tone) }]}>
            {additionMsg.label} · brings week to {Math.round(newWeekly.percentProjected)}% of target
          </Text>
          {hrImpact && (
            <View style={styles.hrImpactRow}>
              <Text style={styles.previewLabel}>From heart rate</Text>
              <Text style={[
                styles.hrImpactValue,
                { color: isTypicalHrProfile(hrImpact) ? colors.textDim : hrImpact.deltaLoad > 0 ? colors.success : colors.warn },
              ]}>
                {isTypicalHrProfile(hrImpact)
                  ? 'typical'
                  : `${hrImpact.deltaLoad > 0 ? '+' : '−'}${Math.abs(hrImpact.deltaLoad)} pts`}
                <Text style={styles.hrImpactMult}>{`  ×${hrImpact.multiplier.toFixed(2)}`}</Text>
              </Text>
            </View>
          )}
          {hrImpact && (
            <Text style={styles.previewNote}>
              {isTypicalHrProfile(hrImpact)
                ? `Your zone distribution is about average for a ${type} session, so load sits at the ${hrImpact.baselineLoad}-pt baseline. `
                : `A typical ${type} session at this calorie burn scores ${hrImpact.baselineLoad}; your zones ${hrImpact.deltaLoad > 0 ? 'raised' : 'lowered'} it to ${hrImpact.actualLoad}. `}
              {`RPE moved it ${hrImpact.rpeDeltaLoad >= 0 ? '+' : '−'}${Math.abs(hrImpact.rpeDeltaLoad)} pts.`}
            </Text>
          )}
          {showCalories && !hrImpact && (
            <Text style={styles.previewNote}>
              {isHiking
                ? autoDifficulty
                  ? caloriesNum !== undefined
                    ? 'Method 1: calories (guarded by work-model) × structural premium × intensity.'
                    : 'Method 2: distance + elevation work-model × structural premium × intensity.'
                  : 'Method 3: difficulty-proxy elevation × work-model × structural premium × intensity.'
                : caloriesNum !== undefined
                  ? 'Load from active calories × activity multiplier.'
                  : 'No calories entered — load estimated from MET × body weight × duration.'}
            </Text>
          )}
        </Card>
      </Section>

      <InfoModal
        visible={showLoadInfo}
        onClose={() => setShowLoadInfo(false)}
        title="How load is calculated"
        accent={typeColors[type]}
      >
        {buildLoadInfoContent(type, {
          caloriesNum, milesNum, elevationNum, packNum,
          duration, intensity, autoDifficulty, effectiveDifficulty,
          bodyWeightKg: settings.bodyWeightKg ?? 80,
          loadScore,
          hrImpact,
        })}
      </InfoModal>

      <View style={styles.actions}>
        <View style={styles.saveWrap}>
          <Pressable style={styles.saveBtn} onPress={onSave} disabled={saving}>
            {saving ? (
              <SaveCheckmark size={28} trigger={saveBurst} />
            ) : (
              <>
                <Ionicons name="checkmark" size={18} color="#0B0F14" />
                <Text style={styles.saveText}>{editingId ? 'Save changes' : 'Save session'}</Text>
              </>
            )}
          </Pressable>
          {saveBurst > 0 && (
            <View pointerEvents="none" style={styles.burstLayer}>
              <TriforceBurst trigger={saveBurst} count={24} radius={130} color={typeColors[type]} />
            </View>
          )}
        </View>
        <Pressable style={styles.secondaryBtn} onPress={onSaveAsTemplate}>
          <Ionicons name="bookmark-outline" size={16} color={colors.text} />
          <Text style={styles.secondaryText}>Save as template</Text>
        </Pressable>
        {editingId && (
          <Pressable style={[styles.secondaryBtn, { borderColor: colors.danger }]} onPress={onDelete}>
            <Ionicons name="trash-outline" size={16} color={colors.danger} />
            <Text style={[styles.secondaryText, { color: colors.danger }]}>Delete</Text>
          </Pressable>
        )}
        {editingId && (
          <Pressable
            style={[styles.secondaryBtn, { borderColor: colors.danger, backgroundColor: colors.danger + '18' }]}
            onPress={onDeletePermanently}
          >
            <Ionicons name="ban-outline" size={16} color={colors.danger} />
            <Text style={[styles.secondaryText, { color: colors.danger }]}>Delete Permanently</Text>
          </Pressable>
        )}
      </View>
      <View style={{ height: spacing.xxl }} />
    </ScrollView>
  );
}

function StepBtn({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable style={styles.stepBtn} onPress={onPress}>
      <Text style={styles.stepBtnText}>{label}</Text>
    </Pressable>
  );
}

function toneColor(tone: 'light' | 'moderate' | 'heavy'): string {
  if (tone === 'light') return colors.success;
  if (tone === 'moderate') return colors.warn;
  return colors.danger;
}

interface LoadInfoParams {
  caloriesNum?: number; milesNum?: number; elevationNum?: number; packNum?: number;
  duration: number; intensity: number;
  autoDifficulty?: HikingDifficulty; effectiveDifficulty: HikingDifficulty;
  bodyWeightKg: number; loadScore: number;
  hrImpact?: HrLoadImpact;
}

function buildLoadInfoContent(type: SessionType, p: LoadInfoParams): React.ReactNode {
  const E_DIST = 0.6, E_ELEV = 0.0095;
  const STRUCT_MAX = 1.5, STRUCT_ELEV_WT = 3, VOL_HALF = 18, STRUCT_P = 1.3;
  const CAL_GUARD_LO = 0.6, CAL_GUARD_HI = 1.6;
  const DIFF_PROXY: Record<HikingDifficulty, number> = { 'Easy / flat': 330, 'Moderate': 1000, 'Hilly': 1500, 'Hard / steep': 2000, 'Very hard / mountain': 3300 };

  if (type === 'Hiking') {
    const massKg = p.bodyWeightKg + (p.packNum ?? 0) / 2.205;
    const hasObjective = (p.milesNum ?? 0) > 0 && (p.elevationNum ?? 0) > 0;
    const distMi = p.milesNum ?? 0;
    const gainFt = hasObjective ? (p.elevationNum as number) : DIFF_PROXY[p.effectiveDifficulty];
    const workKcal = massKg * (E_DIST * distMi * 1.609 + E_ELEV * gainFt * 0.3048);
    const vol = distMi + STRUCT_ELEV_WT * (gainFt / 1000);
    const x = Math.pow(vol / VOL_HALF, STRUCT_P);
    const sm = 1 + STRUCT_MAX * (x / (1 + x));
    const wRpe = hasObjective ? 0.02 : 0.04;
    const intensMult = Math.max(hasObjective ? 0.90 : 0.80, Math.min(hasObjective ? 1.10 : 1.20, 1 + (p.intensity - 5) * wRpe));
    const method = !hasObjective ? '3 (difficulty proxy)' : p.caloriesNum !== undefined ? '1 (calories + objective)' : '2 (objective, no calories)';
    const energyBase = p.caloriesNum != null
      ? Math.max(CAL_GUARD_LO * workKcal, Math.min(CAL_GUARD_HI * workKcal, p.caloriesNum))
      : workKcal;

    return (
      <>
        <InfoSection heading="Method">
          <Text style={infoStyles.body}>{method}</Text>
        </InfoSection>
        <InfoSection heading="Energy base">
          <Text style={infoStyles.body}>
            {p.caloriesNum != null
              ? `Watch calories: ${p.caloriesNum} kcal (guarded to ${Math.round(CAL_GUARD_LO * workKcal)}–${Math.round(CAL_GUARD_HI * workKcal)}) → `
              : hasObjective
                ? `Work-model (${massKg.toFixed(1)} kg × dist/elev) → `
                : `Difficulty proxy ${gainFt} ft gain → `}
            <Text style={infoStyles.bold}>{Math.round(energyBase)} kcal</Text>
          </Text>
        </InfoSection>
        <InfoSection heading="Structural premium">
          <Text style={infoStyles.body}>
            {'vol = '}
            <Text style={infoStyles.bold}>{vol.toFixed(1)}</Text>
            {` (${distMi} mi + 3×${(gainFt / 1000).toFixed(2)} kft) → ×`}
            <Text style={infoStyles.bold}>{sm.toFixed(2)}</Text>
          </Text>
        </InfoSection>
        <InfoSection heading="Intensity modifier">
          <Text style={infoStyles.body}>
            {'RPE '}
            <Text style={infoStyles.bold}>{p.intensity}</Text>
            {' → ×'}
            <Text style={infoStyles.bold}>{intensMult.toFixed(2)}</Text>
          </Text>
        </InfoSection>
        <InfoSection heading="Result">
          <Text style={infoStyles.body}>
            {`${Math.round(energyBase)} × ${sm.toFixed(2)} × ${intensMult.toFixed(2)} = `}
            <Text style={infoStyles.bold}>{p.loadScore}</Text>
          </Text>
        </InfoSection>
      </>
    );
  }

  // Generic formula summary for other types
  const formulas: Record<string, string> = {
    'Run': 'Calories (or MET × weight × hours) × terrain multiplier × your HR-zone multiplier. Without HR data, the pace-based subtype multiplier and RPE stand in for it.',
    'BJJ': 'Calories (or duration × RPE × 0.85) × subtype multiplier × your HR-zone multiplier. Without HR data, RPE stands in for it.',
    'Lift': 'MET × body weight × hours × (subtype base + RPE adjustment), capped 1.45.',
    'Rock Climb': 'Calories (or MET × weight × hours) × (subtype base 1.00–1.35 + RPE adjustment), clamped 0.85–1.45.',
    'Sauna': 'MET 3.0 × body weight × hours × 0.85 — sauna holds heart rate around 100–130 bpm, so it is scored as real Zone-1/2 cardiovascular work, not as rest.',
    'Cold Plunge': 'MET 2.0 × body weight × hours × 0.80 (small because it is brief, but not free).',
    'Sauna + Cold Plunge': 'MET 3.0 × body weight × hours × 0.90.',
    'Mobility / Recovery': 'MET × body weight × hours × 1.00.',
    'Rest': 'Always 0.',
  };
  if (p.hrImpact) {
    const i = p.hrImpact;
    return (
      <>
        <InfoSection heading={type}>
          <Text style={infoStyles.body}>{formulas[type]}</Text>
        </InfoSection>
        <InfoSection heading="What your heart rate did">
          <Text style={infoStyles.body}>
            {'A typical '}{type}{' session scores '}
            <Text style={infoStyles.bold}>{i.baselineLoad}</Text>
            {' points at this calorie burn. Yours spent enough time in the higher zones to read '}
            <Text style={infoStyles.bold}>×{i.multiplier.toFixed(2)}</Text>
            {', so the load is '}
            <Text style={infoStyles.bold}>{i.actualLoad}</Text>
            {` — ${i.deltaLoad >= 0 ? 'up' : 'down'} ${Math.abs(i.deltaLoad)} points.`}
          </Text>
        </InfoSection>
        <InfoSection heading="What RPE did">
          <Text style={infoStyles.body}>
            {'RPE '}<Text style={infoStyles.bold}>{p.intensity}</Text>
            {` moved it ${i.rpeDeltaLoad >= 0 ? '+' : '−'}${Math.abs(i.rpeDeltaLoad)} points. `}
            {'Your heart rate is the real measurement here, and RPE is derived from it, so letting RPE ' +
             'swing the score too would count the same effort twice. Only RPE 1 and 10 carry real weight.'}
          </Text>
        </InfoSection>
        <InfoSection heading="Result">
          <Text style={infoStyles.body}>
            {'Load: '}<Text style={infoStyles.bold}>{p.loadScore}</Text>
          </Text>
        </InfoSection>
      </>
    );
  }
  return (
    <>
      <InfoSection heading={type}>
        <Text style={infoStyles.body}>{formulas[type] ?? 'Standard calorie/MET model.'}</Text>
      </InfoSection>
      <InfoSection heading="Result">
        <Text style={infoStyles.body}>
          {'Load: '}
          <Text style={infoStyles.bold}>{p.loadScore}</Text>
        </Text>
      </InfoSection>
      <InfoSection heading="About load points">
        <Text style={infoStyles.body}>Load points are relative training-stress units — not calories. They're calibrated so 4,000/week is a solid training week.</Text>
      </InfoSection>
    </>
  );
}

/** Format a pace in decimal minutes-per-mile as M:SS. */
function formatPace(minPerMile: number): string {
  if (!isFinite(minPerMile) || minPerMile <= 0) return '—';
  const mins = Math.floor(minPerMile);
  const secs = Math.round((minPerMile - mins) * 60);
  // Handle rounding 60s up to the next minute.
  const m = secs === 60 ? mins + 1 : mins;
  const s = secs === 60 ? 0 : secs;
  return `${m}:${pad2(s)}`;
}

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg, gap: spacing.md },
  label: {
    color: colors.textDim,
    fontSize: fontSize.sm,
    fontWeight: '700',
    marginTop: spacing.md,
    marginBottom: spacing.xs,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  twoCol: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm },
  col: { flex: 1 },
  input: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: spacing.md, paddingVertical: 12,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
  },
  inputText: { color: colors.text, fontSize: fontSize.md, flexShrink: 1 },
  inputSpaced: { marginTop: spacing.sm },
  textInput: {
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    paddingHorizontal: spacing.md, paddingVertical: 12,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    fontSize: fontSize.md,
  },
  textArea: { minHeight: 80, textAlignVertical: 'top' },

  stepRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, justifyContent: 'space-between' },
  stepBtn: {
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: radius.md,
  },
  stepBtnText: { color: colors.text, fontWeight: '700' },
  durBubble: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surfaceAlt, borderRadius: radius.md, paddingVertical: 10,
    borderWidth: 1, borderColor: colors.border, flexDirection: 'row', gap: 4,
  },
  durBubbleSm: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surfaceAlt, borderRadius: radius.md, paddingVertical: 10,
    borderWidth: 1, borderColor: colors.border,
  },
  durValue: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  durUnit: { color: colors.textDim, fontSize: fontSize.sm },

  intensityRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  intDot: {
    width: 28, height: 28, borderRadius: 14,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1,
  },
  intText: { color: colors.text, fontSize: fontSize.xs, fontWeight: '700' },

  previewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  previewLabel: { color: colors.textDim, fontSize: fontSize.md },
  previewValue: { color: colors.text, fontSize: fontSize.xl, fontWeight: '800' },
  previewValueRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  previewMsg: { marginTop: spacing.sm, fontSize: fontSize.sm, fontWeight: '700' },
  hrImpactRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 4, marginTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.sm,
  },
  hrImpactValue: { fontSize: fontSize.md, fontWeight: '800' },
  hrImpactMult: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '700' },
  previewNote: { marginTop: spacing.xs, fontSize: fontSize.xs, color: colors.textFaint, lineHeight: 15 },

  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: spacing.md, marginBottom: spacing.xs },
  autoBadge: {
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm,
    backgroundColor: colors.primary + '33', borderWidth: 1, borderColor: colors.primary,
  },
  autoBadgeText: { color: colors.primary, fontSize: fontSize.xs, fontWeight: '800', textTransform: 'uppercase' },
  pill: {
    paddingHorizontal: spacing.md, paddingVertical: 8,
    borderRadius: radius.pill, borderWidth: 1.5,
  },
  pillText: { fontSize: fontSize.sm, fontWeight: '700' },

  actions: { gap: spacing.sm, marginTop: spacing.md },
  saveWrap: { position: 'relative' },
  burstLayer: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center',
  },
  saveBtn: {
    backgroundColor: colors.primary, borderRadius: radius.pill,
    paddingVertical: 14, alignItems: 'center', justifyContent: 'center',
    flexDirection: 'row', gap: 6,
    minHeight: 52,
  },
  saveText: { color: '#0B0F14', fontWeight: '800', fontSize: fontSize.md },
  secondaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.surface, borderRadius: radius.pill,
    paddingVertical: 12, borderWidth: 1, borderColor: colors.border,
  },
  secondaryText: { color: colors.text, fontWeight: '700' },
});
