import React, { useState } from 'react';
import {
  View, Text, TextInput, Pressable, Modal, ScrollView, StyleSheet,
  ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, fontSize, radius } from '../theme';
import { FoodMacros } from '../types';
import {
  searchFoods, scaleMacros, householdPortions, UsdaFood, MissingUsdaKeyError,
} from '../api/usda';
import { FoodAmountPicker } from './FoodAmountPicker';
import * as haptics from '../haptics';
import { toast } from '../toast';

export interface PickedFood {
  name: string;
  fdcId?: number;
  grams: number;
  servingDescription: string;
  macros: FoodMacros;
  /** Kept on the entry so the amount can be re-scaled when edited later. */
  per100: FoodMacros;
}

interface Props {
  visible: boolean;
  apiKey: string | undefined;
  onClose: () => void;
  /** Called when the user confirms a food + amount. */
  onPick: (food: PickedFood) => void;
  /** Heading shown at the top of the sheet. */
  title?: string;
  onMissingKey?: () => void;
}

/**
 * USDA food search + amount picker, presented as a modal sheet. Two steps:
 *   1. Search → tap a result.
 *   2. Choose a real-world portion ("2 eggs") → confirm. Calories/macros scale
 *      live from the per-100g values.
 */
export function FoodSearchModal({ visible, apiKey, onClose, onPick, title = 'Add food', onMissingKey }: Props) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<UsdaFood[]>([]);
  const [selected, setSelected] = useState<UsdaFood | null>(null);
  const [amount, setAmount] = useState<{ grams: number; description: string }>({ grams: 100, description: '100 g' });
  const [searched, setSearched] = useState(false);

  const reset = () => {
    setQuery(''); setResults([]); setSelected(null); setSearched(false);
    setAmount({ grams: 100, description: '100 g' });
  };
  const close = () => { reset(); onClose(); };

  const runSearch = async () => {
    if (!query.trim()) return;
    Keyboard.dismiss();
    haptics.tap();
    setLoading(true);
    setSearched(true);
    setSelected(null);
    try {
      const found = await searchFoods(query, apiKey ?? '');
      setResults(found);
      if (found.length === 0) toast.info('No matches — try a simpler term');
    } catch (err: any) {
      if (err instanceof MissingUsdaKeyError) {
        toast.error('Add a USDA API key in Goals & Settings');
        onMissingKey?.();
        close();
      } else {
        toast.error(err?.message ?? 'Search failed');
      }
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const gramsNum = amount.grams;
  const scaled = selected ? scaleMacros(selected.per100, gramsNum) : null;

  const confirm = () => {
    if (!selected || gramsNum <= 0 || !scaled) return;
    haptics.success();
    onPick({
      name: selected.description,
      fdcId: selected.fdcId,
      grams: gramsNum,
      servingDescription: amount.description,
      macros: scaled,
      per100: selected.per100,
    });
    close();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      {/* Centred rather than bottom-anchored, and lifted by the keyboard:
          docked to the bottom, the search field and the amount inputs sat
          directly under the on-screen keyboard and you couldn't see what you
          were typing. */}
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>{selected ? 'Amount' : title}</Text>
            <Pressable onPress={selected ? () => setSelected(null) : close} hitSlop={10}>
              <Ionicons name={selected ? 'arrow-back' : 'close'} size={22} color={colors.textDim} />
            </Pressable>
          </View>

          {!selected ? (
            <>
              <View style={styles.searchRow}>
                <TextInput
                  style={styles.searchInput}
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search foods — e.g. banana, chicken breast"
                  placeholderTextColor={colors.textFaint}
                  returnKeyType="search"
                  onSubmitEditing={runSearch}
                  autoFocus
                />
                <Pressable style={styles.searchBtn} onPress={runSearch}>
                  <Ionicons name="search" size={18} color="#0B0F14" />
                </Pressable>
              </View>

              {loading ? (
                <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
              ) : (
                <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
                  {results.map((f) => (
                    <Pressable
                      key={f.fdcId}
                      style={styles.resultRow}
                      onPress={() => { haptics.tick(); setSelected(f); }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultName} numberOfLines={2}>{f.description}</Text>
                        {f.brandName ? <Text style={styles.resultBrand} numberOfLines={1}>{f.brandName}</Text> : null}
                      </View>
                      <Text style={styles.resultKcal}>{f.per100.calories}<Text style={styles.per100}> /100g</Text></Text>
                    </Pressable>
                  ))}
                  {searched && !loading && results.length === 0 && (
                    <Text style={styles.empty}>No results. Try a simpler search term.</Text>
                  )}
                  {!searched && (
                    <Text style={styles.empty}>Search the USDA food database to add an item.</Text>
                  )}
                </ScrollView>
              )}
            </>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.selName}>{selected.description}</Text>
              {selected.brandName ? <Text style={styles.resultBrand}>{selected.brandName}</Text> : null}

              <FoodAmountPicker
                portions={householdPortions(selected)}
                per100={selected.per100}
                onChange={(grams, description) => setAmount({ grams, description })}
              />

              <Pressable
                style={[styles.confirmBtn, gramsNum <= 0 && { opacity: 0.5 }]}
                onPress={confirm}
                disabled={gramsNum <= 0}
              >
                <Ionicons name="add" size={18} color="#0B0F14" />
                <Text style={styles.confirmText}>Add</Text>
              </Pressable>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1, backgroundColor: '#000000AA',
    justifyContent: 'center', padding: spacing.md,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.lg,
    maxHeight: '90%',
  },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  title: { color: colors.text, fontSize: fontSize.lg, fontWeight: '800' },

  searchRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  searchInput: {
    flex: 1, backgroundColor: colors.surfaceAlt, color: colors.text,
    paddingHorizontal: spacing.md, paddingVertical: 12,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, fontSize: fontSize.md,
  },
  searchBtn: {
    width: 48, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.primary, borderRadius: radius.md,
  },
  center: { paddingVertical: spacing.xl, alignItems: 'center' },
  list: { maxHeight: 380 },
  resultRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
  },
  resultName: { color: colors.text, fontSize: fontSize.md, fontWeight: '600' },
  resultBrand: { color: colors.textDim, fontSize: fontSize.xs, marginTop: 2 },
  resultKcal: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  per100: { color: colors.textFaint, fontSize: fontSize.xs, fontWeight: '600' },
  empty: { color: colors.textDim, fontSize: fontSize.sm, textAlign: 'center', paddingVertical: spacing.lg },

  selName: { color: colors.text, fontSize: fontSize.lg, fontWeight: '700' },

  confirmBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.primary, borderRadius: radius.pill,
    paddingVertical: 14, marginTop: spacing.lg,
  },
  confirmText: { color: '#0B0F14', fontWeight: '800', fontSize: fontSize.md },
});
