import React, { useEffect } from 'react';
import { Modal, View, Text, StyleSheet, Pressable } from 'react-native';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, withSpring, withSequence, withDelay, Easing, withRepeat,
  interpolate,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, G, Line, RadialGradient, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontSize, radius, spacing, zelda } from '../theme';
import { TriforceIcon } from './TriforceIcon';
import { TriforceBurst } from './TriforceBurst';
import * as haptics from '../haptics';

interface Props {
  visible: boolean;
  onDismiss: () => void;
  /** Big headline, e.g. "BJJ — 4 WEEK STREAK" */
  headline: string;
  /** Smaller line under the headline. */
  subline?: string;
  /** Optional icon name to show below the triforce. */
  icon?: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
}

const CARD_WIDTH = 258; // modest shrink from 300 (owner request), not a redesign

/**
 * Zelda "item get" style overlay. Used for streak milestones
 * (4w / 12w / 52w) and big personal records.
 *
 * All animation is transform/opacity on small views (spring-in card, slow
 * ray-burst rotation, one-shot shine sweep) — nothing layout-affecting, so
 * it stays 60fps. Tap to dismiss.
 */
export function CelebrationOverlay({
  visible, onDismiss, headline, subline, icon, iconColor,
}: Props) {
  const scale = useSharedValue(0.6);
  const op = useSharedValue(0);
  const glowSpin = useSharedValue(0);
  const shine = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      haptics.success();
      op.value = withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) });
      scale.value = withSequence(
        withSpring(1.05, { damping: 8, stiffness: 120 }),
        withSpring(1.0, { damping: 12, stiffness: 140 }),
      );
      glowSpin.value = 0;
      glowSpin.value = withRepeat(withTiming(1, { duration: 9000, easing: Easing.linear }), -1);
      // One-shot diagonal shine sweep once the card has landed.
      shine.value = 0;
      shine.value = withDelay(420, withTiming(1, { duration: 850, easing: Easing.inOut(Easing.quad) }));
    } else {
      op.value = withTiming(0, { duration: 200 });
      scale.value = withTiming(0.6, { duration: 200 });
    }
  }, [visible, op, scale, glowSpin, shine]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: op.value * 0.88 }));
  const cardStyle = useAnimatedStyle(() => ({
    opacity: op.value,
    transform: [{ scale: scale.value }],
  }));
  const raysStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${glowSpin.value * 360}deg` }],
  }));
  const shineStyle = useAnimatedStyle(() => ({
    opacity: interpolate(shine.value, [0, 0.15, 0.85, 1], [0, 1, 1, 0]),
    transform: [
      { translateX: interpolate(shine.value, [0, 1], [-CARD_WIDTH * 0.8, CARD_WIDTH * 1.1]) },
      { rotate: '18deg' },
    ],
  }));

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onDismiss}>
      <Pressable style={styles.root} onPress={onDismiss}>
        <Animated.View style={[styles.backdrop, backdropStyle]} />
        <Animated.View style={[styles.cardShadow, cardStyle]}>
          {/* Hairline gold gradient frame around a deep-surface gradient card */}
          <LinearGradient
            colors={[zelda.triforceGold, '#8A6A1F', zelda.triforceGold]}
            start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={styles.frame}
          >
            <LinearGradient
              colors={['#1D2430', '#141A22', '#10141B']}
              start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 1 }}
              style={styles.card}
            >
              <View style={styles.iconWrap}>
                {/* Slow-rotating gold ray-burst + static soft glow behind the triforce */}
                <Animated.View style={[StyleSheet.absoluteFill, styles.center, raysStyle]}>
                  <Svg width={144} height={144} viewBox="0 0 144 144">
                    <Defs>
                      <RadialGradient id="celGlow" cx="50%" cy="50%" r="50%">
                        <Stop offset="0" stopColor={zelda.triforceGold} stopOpacity="0.32" />
                        <Stop offset="0.65" stopColor={zelda.triforceGold} stopOpacity="0.08" />
                        <Stop offset="1" stopColor={zelda.triforceGold} stopOpacity="0" />
                      </RadialGradient>
                    </Defs>
                    <Circle cx="72" cy="72" r="68" fill="url(#celGlow)" />
                    <G stroke={zelda.triforceGold} strokeLinecap="round">
                      {Array.from({ length: 12 }, (_, i) => {
                        const a = (i * Math.PI) / 6;
                        const long = i % 2 === 0;
                        const r1 = long ? 44 : 50;
                        const r2 = long ? 68 : 60;
                        return (
                          <Line
                            key={i}
                            x1={72 + Math.cos(a) * r1} y1={72 + Math.sin(a) * r1}
                            x2={72 + Math.cos(a) * r2} y2={72 + Math.sin(a) * r2}
                            strokeWidth={long ? 2.1 : 1.2}
                            opacity={long ? 0.5 : 0.28}
                          />
                        );
                      })}
                    </G>
                  </Svg>
                </Animated.View>
                <TriforceIcon size={78} glow />
              </View>

              {/* ── ★ ACHIEVEMENT UNLOCKED ★ ── */}
              <View style={styles.eyebrowRow}>
                <LinearGradient
                  colors={['transparent', zelda.triforceGold]}
                  start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}
                  style={styles.eyebrowRule}
                />
                <Text style={styles.eyebrow}>★ ACHIEVEMENT UNLOCKED ★</Text>
                <LinearGradient
                  colors={[zelda.triforceGold, 'transparent']}
                  start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}
                  style={styles.eyebrowRule}
                />
              </View>

              <Text style={styles.headline}>{headline}</Text>
              {subline ? <Text style={styles.subline}>{subline}</Text> : null}

              {icon ? (
                <View style={[styles.iconBadge, { borderColor: (iconColor ?? zelda.triforceGold) + '66' }]}>
                  <Ionicons name={icon} size={19} color={iconColor ?? zelda.triforceGold} />
                </View>
              ) : null}

              <LinearGradient
                colors={['transparent', zelda.triforceGold + '88', 'transparent']}
                start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}
                style={styles.divider}
              />
              <Text style={styles.dismiss}>tap anywhere to continue</Text>

              {/* One-shot diagonal shine sweep */}
              <Animated.View pointerEvents="none" style={[styles.shine, shineStyle]}>
                <LinearGradient
                  colors={['transparent', 'rgba(255,244,214,0.14)', 'rgba(255,255,255,0.20)', 'rgba(255,244,214,0.14)', 'transparent']}
                  start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>

              <TriforceBurst trigger={visible ? 'open' : 'closed'} count={26} radius={146} durationMs={1100} />
            </LinearGradient>
          </LinearGradient>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#05070B',
  },
  cardShadow: {
    borderRadius: radius.xl + 2,
    shadowColor: zelda.triforceGold,
    shadowOpacity: 0.55,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
    elevation: 12,
  },
  frame: {
    borderRadius: radius.xl + 2,
    padding: 1.5, // hairline gradient border
  },
  card: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
    borderRadius: radius.xl,
    alignItems: 'center',
    width: CARD_WIDTH,
    overflow: 'hidden', // clips the shine sweep + burst to the card
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  iconWrap: {
    alignItems: 'center', justifyContent: 'center',
    width: 144, height: 128,
    marginBottom: spacing.sm,
  },
  eyebrowRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    alignSelf: 'stretch',
    marginBottom: spacing.sm,
  },
  eyebrowRule: { flex: 1, height: StyleSheet.hairlineWidth * 2, opacity: 0.7 },
  eyebrow: {
    color: zelda.triforceGold,
    fontSize: 10,
    letterSpacing: 2,
    fontWeight: '800',
  },
  headline: {
    color: colors.text,
    fontSize: fontSize.xl,
    fontWeight: '900',
    letterSpacing: 0.8,
    textAlign: 'center',
    textShadowColor: zelda.triforceGold + '55',
    textShadowRadius: 10,
    textShadowOffset: { width: 0, height: 0 },
  },
  subline: {
    color: colors.textDim,
    fontSize: fontSize.sm,
    marginTop: spacing.xs,
    textAlign: 'center',
    letterSpacing: 0.3,
  },
  iconBadge: {
    marginTop: spacing.md,
    width: 38, height: 38, borderRadius: 19,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5,
    backgroundColor: colors.surfaceAlt,
  },
  divider: {
    alignSelf: 'stretch',
    height: StyleSheet.hairlineWidth * 2,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  dismiss: {
    color: colors.textFaint,
    fontSize: 10,
    letterSpacing: 1.5,
  },
  shine: {
    position: 'absolute',
    top: -34, bottom: -34,
    width: 78,
    left: 0,
  },
});
