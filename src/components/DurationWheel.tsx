import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, Pressable, Modal, ScrollView, StyleSheet,
  NativeSyntheticEvent, NativeScrollEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, fontSize, radius } from '../theme';
import { splitDuration, pad2 } from '../dates';
import * as haptics from '../haptics';

interface Props {
  /** Current duration in minutes (may be fractional — seconds are preserved). */
  valueMinutes: number;
  /** Called with the new duration in minutes, fractional to the second. */
  onChange: (minutes: number) => void;
  /** Largest hour option (inclusive). Default 12. */
  maxHours?: number;
  /** Accent color for the selected value (defaults to brand primary). */
  color?: string;
}

const ITEM_H = 44;
/** Rows of blank space above/below the list so the selected row sits centred. */
const PAD_ROWS = 2;

/**
 * Strava-style hours : minutes : seconds picker — three scroll wheels that snap
 * to the value under the centre band.
 *
 * Exists because running duration entered in whole minutes makes pace wrong:
 * a 5-mile run logged as 40 min instead of 39:30 shifts pace by 6 s/mi, which
 * is enough to flip the inferred run subtype. Built on plain ScrollViews (no
 * native picker dependency, so it stays Expo Go safe).
 */
export function DurationWheel({ valueMinutes, onChange, maxHours = 12, color = colors.primary }: Props) {
  const [open, setOpen] = useState(false);

  const { h, m, s } = splitDuration(valueMinutes);

  // Draft values while the sheet is open — committed on "Done" so a mid-scroll
  // state never writes a half-picked duration back to the form.
  const [draft, setDraft] = useState({ h, m, s });
  useEffect(() => {
    if (open) setDraft({ h, m, s });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const hourOptions = useMemo(() => Array.from({ length: maxHours + 1 }, (_, i) => i), [maxHours]);
  const minuteOptions = useMemo(() => Array.from({ length: 60 }, (_, i) => i), []);
  const secondOptions = minuteOptions;

  const commit = () => {
    haptics.tick();
    onChange(Math.round((draft.h * 3600 + draft.m * 60 + draft.s) / 60 * 100) / 100);
    setOpen(false);
  };

  return (
    <>
      <Pressable
        style={styles.display}
        onPress={() => { haptics.tap(); setOpen(true); }}
      >
        <Ionicons name="stopwatch-outline" size={18} color={colors.textDim} />
        <Text style={styles.displayValue}>
          {h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`}
        </Text>
        <Text style={styles.displayUnit}>{h > 0 ? 'h:m:s' : 'min:sec'}</Text>
        <Ionicons name="chevron-down" size={16} color={colors.textDim} style={styles.chev} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          {/*
            The dismiss target is a SIBLING behind the sheet. It used to wrap
            the sheet, and on Android that Pressable won the touch responder
            before the wheels' ScrollViews did — every wheel was frozen: hours,
            minutes and seconds all unscrollable. Never put a Pressable above a
            scrollable.
          */}
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Duration</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={10}>
                <Ionicons name="close" size={20} color={colors.textDim} />
              </Pressable>
            </View>

            <View style={styles.wheels}>
              {/* Centre highlight band, behind the wheels. */}
              <View pointerEvents="none" style={[styles.band, { borderColor: color + '66', backgroundColor: color + '14' }]} />
              <Wheel
                options={hourOptions}
                value={draft.h}
                onChange={(v) => setDraft((d) => ({ ...d, h: v }))}
                label="hr"
                color={color}
              />
              <Wheel
                options={minuteOptions}
                value={draft.m}
                onChange={(v) => setDraft((d) => ({ ...d, m: v }))}
                label="min"
                color={color}
                padded
              />
              <Wheel
                options={secondOptions}
                value={draft.s}
                onChange={(v) => setDraft((d) => ({ ...d, s: v }))}
                label="sec"
                color={color}
                padded
              />
            </View>

            <Text style={styles.hint}>Scroll or tap a number</Text>

            <Pressable style={[styles.doneBtn, { backgroundColor: color }]} onPress={commit}>
              <Ionicons name="checkmark" size={18} color="#0B0F14" />
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

function Wheel({
  options, value, onChange, label, color, padded,
}: {
  options: number[];
  value: number;
  onChange: (v: number) => void;
  label: string;
  color: string;
  padded?: boolean;
}) {
  const ref = useRef<ScrollView>(null);
  // Scroll to the current value whenever the sheet (re)opens.
  useEffect(() => {
    const i = options.indexOf(value);
    if (i >= 0) ref.current?.scrollTo({ y: i * ITEM_H, animated: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSettle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.y / ITEM_H);
    const next = options[Math.max(0, Math.min(options.length - 1, i))];
    if (next !== value) { haptics.tick(); onChange(next); }
  };

  return (
    <View style={styles.wheelCol}>
      <ScrollView
        ref={ref}
        style={styles.wheel}
        contentContainerStyle={{ paddingVertical: ITEM_H * PAD_ROWS }}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_H}
        decelerationRate="fast"
        onMomentumScrollEnd={onSettle}
        onScrollEndDrag={onSettle}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        {options.map((opt, i) => (
          // TAPPABLE as well as scrollable. Scrolling is the primary gesture,
          // but it is the fragile one — a stray responder-claiming ancestor
          // silently freezes every wheel, which is exactly how this component
          // shipped broken. A tap is a second, independent way in.
          <Pressable
            key={opt}
            style={styles.item}
            onPress={() => {
              haptics.tick();
              ref.current?.scrollTo({ y: i * ITEM_H, animated: true });
              if (opt !== value) onChange(opt);
            }}
          >
            <Text style={[styles.itemText, opt === value && { color, fontWeight: '900' }]}>
              {padded ? pad2(opt) : String(opt)}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      <Text style={styles.wheelLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  display: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.md, paddingVertical: 12,
  },
  displayValue: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },
  displayUnit: { color: colors.textDim, fontSize: fontSize.sm, fontWeight: '600' },
  chev: { marginLeft: 'auto' },

  backdrop: {
    flex: 1, backgroundColor: '#000000AA', justifyContent: 'center',
    // NO padding here: the dismiss Pressable is absolutely positioned, and an
    // absolute child is laid out inside the parent's padding box — padding here
    // would leave a dead ring around the sheet that ignores taps. The inset
    // lives on the sheet instead.
  },
  sheet: {
    marginHorizontal: spacing.xl,
    backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, overflow: 'hidden',
  },
  sheetHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  sheetTitle: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },

  wheels: {
    flexDirection: 'row', justifyContent: 'center',
    paddingVertical: spacing.md, gap: spacing.lg,
  },
  band: {
    position: 'absolute', left: spacing.lg, right: spacing.lg,
    top: spacing.md + ITEM_H * PAD_ROWS, height: ITEM_H,
    borderRadius: radius.md, borderWidth: 1,
  },
  wheelCol: { alignItems: 'center', gap: 4 },
  wheel: { height: ITEM_H * (PAD_ROWS * 2 + 1), width: 68 },
  item: { height: ITEM_H, alignItems: 'center', justifyContent: 'center' },
  itemText: { color: colors.textDim, fontSize: fontSize.xl, fontWeight: '700' },
  wheelLabel: {
    color: colors.textDim, fontSize: fontSize.xs, fontWeight: '700',
    textTransform: 'uppercase', letterSpacing: 0.5,
  },

  hint: {
    color: colors.textFaint, fontSize: fontSize.xs, textAlign: 'center', marginTop: -4,
  },
  doneBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingVertical: 14, margin: spacing.md, borderRadius: radius.pill,
  },
  doneText: { color: '#0B0F14', fontWeight: '800', fontSize: fontSize.md },
});
