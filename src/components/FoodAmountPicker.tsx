import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, fontSize, radius } from '../theme';
import { FoodMacros } from '../types';
import { Portion, describePortion, scaleMacros } from '../api/usda';
import { MacroStat } from './MacroStat';
import * as haptics from '../haptics';

interface Props {
  /** Portion options for this food, best guess first (see householdPortions). */
  portions: Portion[];
  /** Per-100g macros, used for the live nutrition readout. */
  per100: FoodMacros;
  /** Starting amount in grams (edit mode); defaults to one of the first portion. */
  initialGrams?: number;
  /** Fires whenever the amount changes, with the grams and a human label. */
  onChange: (grams: number, description: string) => void;
}

/** Quantity steps offered as chips — halves for foods you split, whole otherwise. */
const QTY_STEPS = [0.5, 1, 2, 3];

/**
 * Amount picker for a food: choose a real-world portion ("egg", "slice",
 * "serving") and how many, with grams as an escape hatch rather than the
 * primary control.
 *
 * Shared by the search flow and the edit-an-existing-entry flow so both read
 * and behave identically.
 */
export function FoodAmountPicker({ portions, per100, initialGrams, onChange }: Props) {
  // Pick the portion whose single unit is closest to the starting grams, so
  // editing "2 eggs" reopens as 2 eggs rather than 100 g.
  const initial = useMemo(() => {
    if (initialGrams == null) return { portion: portions[0], qty: 1 };
    let best = portions[0];
    let bestQty = initialGrams / portions[0].grams;
    for (const p of portions) {
      const q = initialGrams / p.grams;
      // Prefer the portion that lands on the tidiest quantity.
      const tidiness = Math.abs(q - Math.round(q * 2) / 2);
      const bestTidiness = Math.abs(bestQty - Math.round(bestQty * 2) / 2);
      if (tidiness < bestTidiness) { best = p; bestQty = q; }
    }
    return { portion: best, qty: Math.round(bestQty * 100) / 100 };
  }, [portions, initialGrams]);

  const [portion, setPortion] = useState<Portion>(initial.portion);
  const [qty, setQty] = useState<number>(initial.qty);
  const [gramsOverride, setGramsOverride] = useState<string>('');

  const grams = gramsOverride.trim() !== ''
    ? Math.max(0, parseFloat(gramsOverride) || 0)
    : Math.round(portion.grams * qty);

  const description = gramsOverride.trim() !== ''
    ? `${Math.round(grams)} g`
    : describePortion(portion, qty);

  const scaled = scaleMacros(per100, grams);

  // Push every change up immediately — the parent owns the confirm button.
  React.useEffect(() => {
    onChange(grams, description);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grams, description]);

  const setQtyAndClear = (q: number) => {
    haptics.tick();
    setGramsOverride('');
    setQty(Math.max(0.5, Math.round(q * 100) / 100));
  };

  return (
    <View style={styles.wrap}>
      {portions.length > 1 && (
        <>
          <Text style={styles.label}>Measure in</Text>
          <View style={styles.chipRow}>
            {portions.map((p) => {
              const active = p.label === portion.label && p.grams === portion.grams;
              return (
                <Pressable
                  key={`${p.label}-${p.grams}`}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => { haptics.tick(); setGramsOverride(''); setPortion(p); }}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {p.label === '100 g' ? 'grams' : `${p.label} · ${p.grams} g`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}

      <Text style={styles.label}>How much</Text>
      <View style={styles.stepRow}>
        <Pressable style={styles.stepBtn} onPress={() => setQtyAndClear(qty - 0.5)}>
          <Ionicons name="remove" size={20} color={colors.text} />
        </Pressable>
        <View style={styles.amountBox}>
          <Text style={styles.amountValue}>{description}</Text>
        </View>
        <Pressable style={styles.stepBtn} onPress={() => setQtyAndClear(qty + 0.5)}>
          <Ionicons name="add" size={20} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.chipRow}>
        {QTY_STEPS.map((q) => (
          <Pressable key={q} style={styles.chip} onPress={() => setQtyAndClear(q)}>
            <Text style={styles.chipText}>{describePortion(portion, q)}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>Or exact grams</Text>
      <TextInput
        style={styles.gramsInput}
        value={gramsOverride}
        onChangeText={setGramsOverride}
        keyboardType="decimal-pad"
        placeholder={String(Math.round(portion.grams * qty))}
        placeholderTextColor={colors.textFaint}
      />

      <View style={styles.macroCard}>
        <Text style={styles.macroKcal}>{scaled.calories} <Text style={styles.macroKcalUnit}>kcal</Text></Text>
        <View style={styles.macroRow}>
          <MacroStat label="Protein" value={scaled.proteinG} />
          <MacroStat label="Carbs" value={scaled.carbsG} />
          <MacroStat label="Fat" value={scaled.fatG} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 2 },
  label: {
    color: colors.textDim, fontSize: fontSize.sm, fontWeight: '700',
    marginTop: spacing.md, marginBottom: spacing.xs,
    textTransform: 'uppercase', letterSpacing: 0.5,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  chip: {
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.pill,
  },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.primary + '22' },
  chipText: { color: colors.text, fontWeight: '700', fontSize: fontSize.sm },
  chipTextActive: { color: colors.primary },

  stepRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepBtn: {
    width: 46, height: 46, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border,
    borderRadius: radius.md,
  },
  amountBox: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border,
    borderRadius: radius.md, paddingVertical: 12,
  },
  amountValue: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },

  gramsInput: {
    backgroundColor: colors.surfaceAlt, color: colors.text,
    paddingHorizontal: spacing.md, paddingVertical: 10,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    fontSize: fontSize.md, fontWeight: '700',
  },

  macroCard: {
    backgroundColor: colors.surfaceAlt, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, marginTop: spacing.md, alignItems: 'center',
  },
  macroKcal: { color: colors.text, fontSize: fontSize.xxl, fontWeight: '900' },
  macroKcalUnit: { color: colors.textDim, fontSize: fontSize.md, fontWeight: '700' },
  macroRow: { flexDirection: 'row', gap: spacing.xl, marginTop: spacing.sm },
});
