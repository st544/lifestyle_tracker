import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors, fontSize } from '../theme';

interface Props {
  label: string;
  /** Grams. Renders "—" when absent. */
  value?: number;
}

/**
 * One macro readout (value + caption) for a protein/carbs/fat row.
 *
 * Three screens had grown their own identical copy of this — Nutrition, the
 * recipe builder, and the food amount picker — so they now share one.
 */
export function MacroStat({ label, value }: Props) {
  return (
    <View style={styles.macro}>
      <Text style={styles.value}>{value != null ? `${value}g` : '—'}</Text>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  macro: { alignItems: 'center' },
  value: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  label: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },
});
