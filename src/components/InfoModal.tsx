import React from 'react';
import {
  Modal, View, Text, Pressable, StyleSheet, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, fontSize, radius } from '../theme';

interface Props {
  visible: boolean;
  onClose: () => void;
  title: string;
  /** Accent color for the title + icon. Defaults to primary. */
  accent?: string;
  children: React.ReactNode;
}

/**
 * Lightweight centered info popup over a dim backdrop. Used to explain how a
 * score / metric is calculated. Tapping the backdrop or the close button
 * dismisses it. Content is scrollable for longer explanations.
 */
export function InfoModal({ visible, onClose, title, accent = colors.primary, children }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        {/*
          Tap-outside-to-dismiss is a SIBLING behind the card, not an ancestor
          of it. Wrapping the card in a Pressable (the old shape) makes that
          Pressable claim the touch responder on Android, so the ScrollView
          below it never scrolls — the info panel looked cut off with a dead
          scrollbar. Nothing above a scrollable may be a Pressable.
        */}
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <Ionicons name="information-circle" size={20} color={accent} />
              <Text style={[styles.title, { color: accent }]}>{title}</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.textDim} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator
            persistentScrollbar
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** A titled paragraph block for use inside InfoModal. */
export function InfoSection({ heading, children }: { heading?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      {heading ? <Text style={styles.heading}>{heading}</Text> : null}
      <Text style={styles.body}>{children}</Text>
    </View>
  );
}

export const infoStyles = StyleSheet.create({
  body: { color: colors.textDim, fontSize: fontSize.sm, lineHeight: 20 },
  bold: { color: colors.text, fontWeight: '700' },
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#000000AA',
    justifyContent: 'center',
    alignItems: 'center',
    // NO padding here: the dismiss Pressable is absolutely positioned, and an
    // absolute child is laid out inside the parent's padding box — padding here
    // would leave a dead ring around the sheet that ignores taps. The inset
    // lives on the sheet instead.
  },
  card: {
    // Percentage width, NOT width:100% + margins — the parent centres this and
    // margins on a full-width child overflow. The gap at the screen edge is
    // part of the dismiss target now, so it has to come from the width.
    width: '90%',
    maxWidth: 420,
    maxHeight: '80%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  title: { fontSize: fontSize.lg, fontWeight: '800' },
  // flexShrink, NOT maxHeight: '100%'. A percentage max-height gives the
  // ScrollView no bounded height inside the card's own maxHeight, so it grew
  // past the card and was silently clipped by `overflow: hidden` — content
  // below the fold was unreachable with no scrollbar. Shrinking inside the
  // flex column is what actually bounds it and turns scrolling on.
  scroll: { flexShrink: 1 },
  scrollContent: { padding: spacing.md, gap: spacing.md },
  section: { gap: 4 },
  heading: { color: colors.text, fontSize: fontSize.md, fontWeight: '800' },
  body: { color: colors.textDim, fontSize: fontSize.sm, lineHeight: 20 },
});
