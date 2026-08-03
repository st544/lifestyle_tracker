import React, { useCallback, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, Pressable, Alert, Modal, TextInput,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { format } from 'date-fns';

import { colors, spacing, fontSize, radius, typeColors, typeIcons } from '../theme';
import {
  Session, Settings, SessionType, WeeklyTemplate, WeeklyTemplateSlot, DEFAULT_SETTINGS,
} from '../types';
import {
  addSession, getSessions, getSettings, getWeeklyTemplates,
  upsertWeeklyTemplate, deleteWeeklyTemplate,
} from '../storage';
import { ALL_TYPES, TYPE_DEFAULTS } from '../defaults';
import { calculateWeeklyLoad, getLoadZone } from '../load';
import { LoadBar } from '../components/LoadBar';
import { isInRange, parseDateString, todayString } from '../dates';
import {
  MAX_WEEKLY_TEMPLATES, TEMPLATE_DAY_LABELS, applyTemplateToWeek, describeTemplate,
  emptyTemplateDays, targetWeek, templateDaysFromWeek, templateSessionCount,
  weekDates, weekOffsetLabel,
} from '../weekly-template';
import { Section, Card } from '../components/Section';
import { toast } from '../toast';
import * as haptics from '../haptics';

/**
 * Planning Mode — save the week you actually train and stamp it onto a week in
 * one tap.
 *
 * The two rules that matter live in `src/weekly-template.ts`: which week is
 * targeted by default (first three days of the week → this week, after that →
 * next week) and the fact that applying only ever ADDS Planned sessions. This
 * screen's job is to make the target week impossible to mistake — it is named,
 * dated, and switchable before anything is written.
 */
export default function PlanningScreen() {
  const [templates, setTemplates] = useState<WeeklyTemplate[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [offsetWeeks, setOffsetWeeks] = useState(0);
  const [editing, setEditing] = useState<WeeklyTemplate | null>(null);

  const load = useCallback(async () => {
    const [t, s, cfg] = await Promise.all([getWeeklyTemplates(), getSessions(), getSettings()]);
    setTemplates(t);
    setSessions(s);
    setSettings(cfg);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const week = useMemo(
    () => targetWeek(new Date(), settings?.weekStartsOn ?? 'sunday', offsetWeeks),
    [settings?.weekStartsOn, offsetWeeks],
  );

  const weekSessions = useMemo(
    () => sessions.filter((s) => isInRange(s.date, week.weekStart, week.weekEnd)),
    [sessions, week.weekStart, week.weekEnd],
  );

  /**
   * What the displayed week actually adds up to — the point of a planning
   * screen is to see the consequence of a template BEFORE the week starts, and
   * a grid of type chips does not tell you whether you have built a 3,000-point
   * week or a 6,000-point one. Uses the same `calculateWeeklyLoad` as This
   * Week, so the projection here and the bar there cannot disagree.
   */
  const preview = useMemo(() => {
    const w = calculateWeeklyLoad(
      weekSessions,
      settings?.defaultWeeklyTargetLoad ?? DEFAULT_SETTINGS.defaultWeeklyTargetLoad,
      settings?.bodyWeightKg,
    );
    const days = new Set(
      weekSessions.filter((x) => x.type !== 'Rest').map((x) => x.date),
    ).size;
    return { weekly: w, days, zone: getLoadZone(w.percentProjected) };
  }, [weekSessions, settings]);

  const onApply = (tpl: WeeklyTemplate) => {
    const { toCreate, skipped } = applyTemplateToWeek(tpl, week.weekStart, weekSessions);
    if (toCreate.length === 0) {
      Alert.alert(
        'Nothing to add',
        skipped.length > 0
          ? 'Every day in this template already has a session of that type.'
          : 'This template has no activities, or the week is already in the past.',
      );
      return;
    }
    const label = `${format(parseDateString(week.weekStart), 'MMM d')} – ${format(parseDateString(week.weekEnd), 'MMM d')}`;
    Alert.alert(
      `Apply “${tpl.name}”?`,
      `Adds ${toCreate.length} planned session${toCreate.length === 1 ? '' : 's'} to ${label}`
      + `${skipped.length ? `, skipping ${skipped.length} day-slot${skipped.length === 1 ? '' : 's'} you already have.` : '.'}`
      + '\n\nNothing already logged is changed.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Add',
          onPress: async () => {
            for (const input of toCreate) await addSession(input);
            haptics.tap();
            toast.success(`${toCreate.length} sessions planned`);
            load();
          },
        },
      ],
    );
  };

  const onSaveCurrentWeek = () => {
    if (templates.length >= MAX_WEEKLY_TEMPLATES) {
      Alert.alert('Template limit reached', `Delete one of your ${MAX_WEEKLY_TEMPLATES} saved templates first.`);
      return;
    }
    const days = templateDaysFromWeek(weekSessions, week.weekStart);
    const count = days.reduce((a, d) => a + d.length, 0);
    if (count === 0) {
      Alert.alert('Nothing to save', 'This week has no sessions to turn into a template.');
      return;
    }
    setEditing({
      id: `wt_${Date.now().toString(36)}`,
      name: `Week of ${format(parseDateString(week.weekStart), 'MMM d')}`,
      days,
      createdAt: '',
      updatedAt: '',
    });
  };

  const onNewTemplate = () => {
    if (templates.length >= MAX_WEEKLY_TEMPLATES) {
      Alert.alert('Template limit reached', `Delete one of your ${MAX_WEEKLY_TEMPLATES} saved templates first.`);
      return;
    }
    setEditing({
      id: `wt_${Date.now().toString(36)}`,
      name: 'My week',
      days: emptyTemplateDays(),
      createdAt: '',
      updatedAt: '',
    });
  };

  const onDelete = (tpl: WeeklyTemplate) => {
    Alert.alert('Delete template?', tpl.name, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => { await deleteWeeklyTemplate(tpl.id); load(); },
      },
    ]);
  };

  const dates = weekDates(week.weekStart);
  const today = todayString();

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container}>
      <Section
        title="Planning for"
        subtitle={weekOffsetLabel(week.weekStart, new Date(), settings?.weekStartsOn ?? 'sunday')}
      >
        <Card>
          <View style={styles.weekNav}>
            <Pressable onPress={() => { haptics.tap(); setOffsetWeeks((o) => o - 1); }} hitSlop={10}>
              <Ionicons name="chevron-back" size={20} color={colors.textDim} />
            </Pressable>
            <Text style={styles.weekLabel}>
              {format(parseDateString(week.weekStart), 'MMM d')} – {format(parseDateString(week.weekEnd), 'MMM d')}
            </Text>
            <Pressable onPress={() => { haptics.tap(); setOffsetWeeks((o) => o + 1); }} hitSlop={10}>
              <Ionicons name="chevron-forward" size={20} color={colors.textDim} />
            </Pressable>
          </View>

          {/* Projected total for the week on screen, live as templates apply */}
          <View style={styles.previewRow}>
            <View>
              <Text style={styles.previewValue}>
                {Math.round(preview.weekly.totalProjected).toLocaleString()}
                <Text style={styles.previewUnit}>
                  {'  '}/ {Math.round(preview.weekly.totalProjected > 0
                    ? (settings?.defaultWeeklyTargetLoad ?? DEFAULT_SETTINGS.defaultWeeklyTargetLoad)
                    : 0).toLocaleString()} pts
                </Text>
              </Text>
              <Text style={styles.previewLabel}>projected for this week</Text>
            </View>
            <View style={styles.previewRight}>
              <Text style={[styles.previewPct, { color: preview.zone.color }]}>
                {Math.round(preview.weekly.percentProjected)}%
              </Text>
              <Text style={styles.previewLabel}>
                {preview.days} day{preview.days === 1 ? '' : 's'} ·{' '}
                {preview.weekly.sessionsPlanned + preview.weekly.sessionsCompleted} sessions
              </Text>
            </View>
          </View>
          <LoadBar
            completedPercent={preview.weekly.percentCompleted}
            projectedPercent={preview.weekly.percentProjected}
          />

          {dates.map((d) => {
            const forDay = weekSessions.filter((s) => s.date === d);
            return (
              <View key={d} style={[styles.dayRow, d === today && styles.dayRowToday]}>
                <Text style={[styles.dayName, d === today && { color: colors.primary }]}>
                  {format(parseDateString(d), 'EEE d')}
                </Text>
                <View style={styles.chipWrap}>
                  {forDay.length === 0
                    ? <Text style={styles.empty}>—</Text>
                    : forDay.map((s) => (
                      <View
                        key={s.id}
                        style={[
                          styles.chip,
                          { borderColor: typeColors[s.type] },
                          s.status === 'Planned' && styles.chipPlanned,
                        ]}
                      >
                        <Ionicons name={typeIcons[s.type] as any} size={11} color={typeColors[s.type]} />
                        <Text style={styles.chipText}>{s.type}</Text>
                      </View>
                    ))}
                </View>
              </View>
            );
          })}
        </Card>
      </Section>

      <Section
        title="Weekly templates"
        subtitle={`${templates.length} of ${MAX_WEEKLY_TEMPLATES} saved · applying only adds planned sessions`}
      >
        {templates.map((tpl) => (
          <Card key={tpl.id}>
            <View style={styles.tplHead}>
              <Text style={styles.tplName}>{tpl.name}</Text>
              <Text style={styles.tplCount}>{templateSessionCount(tpl)} sessions</Text>
            </View>
            <Text style={styles.tplDays}>{describeTemplate(tpl)}</Text>
            <View style={styles.tplActions}>
              <Pressable style={[styles.btn, styles.btnPrimary]} onPress={() => onApply(tpl)}>
                <Ionicons name="calendar-outline" size={15} color="#0B0F14" />
                <Text style={styles.btnPrimaryText}>Apply to week</Text>
              </Pressable>
              <Pressable style={styles.btn} onPress={() => { haptics.tap(); setEditing(tpl); }}>
                <Ionicons name="create-outline" size={15} color={colors.text} />
                <Text style={styles.btnText}>Edit</Text>
              </Pressable>
              <Pressable style={styles.trash} onPress={() => onDelete(tpl)}>
                <Ionicons name="trash-outline" size={16} color={colors.danger} />
              </Pressable>
            </View>
          </Card>
        ))}

        <Pressable style={styles.wideBtn} onPress={onNewTemplate}>
          <Ionicons name="add" size={18} color={colors.text} />
          <Text style={styles.btnText}>New template</Text>
        </Pressable>
        <Pressable style={styles.wideBtn} onPress={onSaveCurrentWeek}>
          <Ionicons name="bookmark-outline" size={16} color={colors.text} />
          <Text style={styles.btnText}>Save this week as a template</Text>
        </Pressable>
      </Section>

      <View style={{ height: spacing.xxl }} />

      <TemplateEditor
        template={editing}
        onClose={() => setEditing(null)}
        onSave={async (tpl) => {
          await upsertWeeklyTemplate({ id: tpl.id, name: tpl.name.trim() || 'Untitled', days: tpl.days });
          setEditing(null);
          toast.success('Template saved');
          load();
        }}
      />
    </ScrollView>
  );
}

/**
 * Full-screen editor. Days are Monday-first here because the TEMPLATE is
 * Monday-first — deliberately not the user's week-start setting, so a saved
 * routine never rotates when that setting changes.
 */
function TemplateEditor({
  template, onClose, onSave,
}: {
  template: WeeklyTemplate | null;
  onClose: () => void;
  onSave: (t: WeeklyTemplate) => void;
}) {
  const [draft, setDraft] = useState<WeeklyTemplate | null>(template);
  const [pickerDay, setPickerDay] = useState<number | null>(null);
  // A bare <Modal> draws from y=0, UNDER the status bar / notch — Save was
  // sitting behind the notification banner. The stack's own screens get this
  // from the navigator; a raw Modal has to ask for it.
  const insets = useSafeAreaInsets();

  // Re-seed whenever a different template is opened.
  React.useEffect(() => { setDraft(template); setPickerDay(null); }, [template]);

  if (!draft) return null;

  const setDays = (fn: (days: WeeklyTemplateSlot[][]) => WeeklyTemplateSlot[][]) =>
    setDraft((d) => (d ? { ...d, days: fn(d.days) } : d));

  const addSlot = (dayIdx: number, type: SessionType) => {
    haptics.tap();
    setDays((days) => days.map((slots, i) => (
      i === dayIdx && !slots.some((s) => s.type === type) ? [...slots, { type }] : slots
    )));
    setPickerDay(null);
  };

  const removeSlot = (dayIdx: number, type: SessionType) => {
    haptics.tap();
    setDays((days) => days.map((slots, i) => (
      i === dayIdx ? slots.filter((s) => s.type !== type) : slots
    )));
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} transparent={false}>
      <View style={[styles.editor, { paddingTop: insets.top }]}>
        <View style={styles.editorHead}>
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={styles.editorCancel}>Cancel</Text>
          </Pressable>
          <Text style={styles.editorTitle}>Weekly template</Text>
          <Pressable onPress={() => onSave(draft)} hitSlop={10}>
            <Text style={styles.editorSave}>Save</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={[
          styles.editorBody,
          { paddingBottom: spacing.xl + insets.bottom },
        ]}>
          <TextInput
            value={draft.name}
            onChangeText={(name) => setDraft((d) => (d ? { ...d, name } : d))}
            placeholder="Template name"
            placeholderTextColor={colors.textFaint}
            style={styles.nameInput}
          />

          {TEMPLATE_DAY_LABELS.map((label, i) => (
            <View key={label} style={styles.editRow}>
              <Text style={styles.editDay}>{label}</Text>
              <View style={styles.chipWrap}>
                {draft.days[i].map((slot) => (
                  <Pressable
                    key={slot.type}
                    style={[styles.chip, { borderColor: typeColors[slot.type] }]}
                    onPress={() => removeSlot(i, slot.type)}
                  >
                    <Ionicons name={typeIcons[slot.type] as any} size={11} color={typeColors[slot.type]} />
                    <Text style={styles.chipText}>{slot.type}</Text>
                    <Ionicons name="close" size={11} color={colors.textDim} />
                  </Pressable>
                ))}
                <Pressable
                  style={styles.addChip}
                  onPress={() => { haptics.tap(); setPickerDay(pickerDay === i ? null : i); }}
                >
                  <Ionicons name="add" size={13} color={colors.textDim} />
                </Pressable>
              </View>

              {pickerDay === i && (
                <View style={styles.picker}>
                  {ALL_TYPES.map((t) => (
                    <Pressable key={t} style={styles.pickerItem} onPress={() => addSlot(i, t)}>
                      <Ionicons name={typeIcons[t] as any} size={13} color={typeColors[t]} />
                      <Text style={styles.pickerText}>{t}</Text>
                      <Text style={styles.pickerMeta}>{TYPE_DEFAULTS[t].durationMinutes}m</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ))}

          <Text style={styles.editorNote}>
            Applying uses each type's default duration and RPE, as Planned sessions. Days that
            already have that activity are left untouched.
          </Text>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scroll: { backgroundColor: colors.bg },
  container: { padding: spacing.lg },

  previewRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end',
    marginBottom: spacing.sm,
  },
  previewRight: { alignItems: 'flex-end' },
  previewValue: { color: colors.text, fontSize: fontSize.xl, fontWeight: '900' },
  previewUnit: { color: colors.textFaint, fontSize: fontSize.xs, fontWeight: '700' },
  previewPct: { fontSize: fontSize.xl, fontWeight: '900' },
  previewLabel: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 1 },
  weekNav: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  weekLabel: { color: colors.text, fontWeight: '800', fontSize: fontSize.md },

  dayRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.border,
  },
  dayRowToday: { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm },
  dayName: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '700', width: 62 },
  empty: { color: colors.textFaint, fontSize: fontSize.sm },

  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, flex: 1, alignItems: 'center' },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderWidth: 1, borderRadius: radius.pill,
    paddingHorizontal: 8, paddingVertical: 3,
  },
  chipPlanned: { borderStyle: 'dashed' },
  chipText: { color: colors.text, fontSize: fontSize.xs, fontWeight: '700' },
  addChip: {
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill,
    paddingHorizontal: 8, paddingVertical: 3,
  },

  tplHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  tplName: { color: colors.text, fontWeight: '800', fontSize: fontSize.md },
  tplCount: { color: colors.textFaint, fontSize: fontSize.xs },
  tplDays: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 4 },
  tplActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },

  btn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill,
    paddingHorizontal: 12, paddingVertical: 7,
  },
  btnText: { color: colors.text, fontWeight: '700', fontSize: fontSize.sm },
  btnPrimary: { backgroundColor: colors.primary, borderColor: colors.primary },
  btnPrimaryText: { color: '#0B0F14', fontWeight: '800', fontSize: fontSize.sm },
  trash: { padding: 6, marginLeft: 'auto' },

  wideBtn: {
    flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface, borderRadius: radius.pill,
    paddingVertical: 12, borderWidth: 1, borderColor: colors.border,
  },

  editor: { flex: 1, backgroundColor: colors.bg },
  editorHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  editorTitle: { color: colors.text, fontWeight: '800', fontSize: fontSize.md },
  editorCancel: { color: colors.textDim, fontSize: fontSize.md },
  editorSave: { color: colors.primary, fontWeight: '800', fontSize: fontSize.md },
  editorBody: { padding: spacing.lg, gap: spacing.sm },
  nameInput: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 10,
    color: colors.text, fontSize: fontSize.md, marginBottom: spacing.sm,
  },
  editRow: {
    borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm,
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm,
  },
  editDay: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '800', width: 38 },
  picker: {
    width: '100%', backgroundColor: colors.surface, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.border, padding: spacing.sm, gap: 2,
  },
  pickerItem: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7 },
  pickerText: { color: colors.text, fontSize: fontSize.sm, flex: 1 },
  pickerMeta: { color: colors.textFaint, fontSize: fontSize.xs },
  editorNote: { color: colors.textFaint, fontSize: fontSize.xs, marginTop: spacing.md },
});
