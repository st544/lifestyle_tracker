import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, {
  Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Stop,
} from 'react-native-svg';
import Animated, {
  useSharedValue, useAnimatedProps, withRepeat, withTiming, Easing,
} from 'react-native-reanimated';

const AnimatedG = Animated.createAnimatedComponent(G);

/**
 * Holy Moonlight Sword — pure-vector emblem (no bitmap). Design was iterated
 * visually against rasterized renders:
 * a LUMINOUS translucent greatsword blade (bright graded leading edge, soft
 * trailing edge, fuller groove for structure), compact crescent guard whose
 * moon gem spills light into the blade base, wrapped two-handed grip, and a
 * star-flared tip — wrapped in a layered breathing aura with frost motes.
 *
 * Performance contract: all geometry is static; THREE animated groups, all on
 * the UI thread — the aura breathes and the core light counter-shimmers off one
 * 2.2s timing, and a single glint sweeps the blade on a second 3.6s timing
 * (one translateX + one opacity). That is the budget. Nothing re-rasterizes and
 * no path is recomputed per frame; do not add a fourth.
 *
 * The breathe was widened from 0.45-0.80 to 0.22-1.00 and sped up from 2.6s to
 * 1.9s, and a second larger aura swells in ANTIPHASE beneath it, because at the
 * old settings the motion was real but too subtle to notice — the emblem read
 * as a static image. The glow is blue-GREEN now (cyan core, teal mid, moonlight
 * falloff), still weighted to the blue side so it belongs to the app palette.
 */

// Leading (top) edge — shared by the body, rim, and bloom so every light
// layer hugs the same curve.
const TOP_EDGE = 'M60 23.2 C140 19 210 21 262 26.5 C285 29 300 31.5 309 34.2';
const BOTTOM_EDGE = 'M309 34.2 C300 37 285 39.5 262 42 C210 46.8 140 48.8 60 46.4';
const BLADE =
  'M60 23.2 C140 19 210 21 262 26.5 C285 29 300 31.5 309 34.2 ' +
  'C300 37 285 39.5 262 42 C210 46.8 140 48.8 60 46.4 C57.6 42.6 57.6 27.4 60 23.2 Z';
const CORE_LINE = 'M66 29.6 C150 27 214 27.8 270 32.6';
const TIP_STAR = 'M306 27 L307.9 32.4 L313.5 34.2 L307.9 36 L306 41.4 L304.1 36 L298.5 34.2 L304.1 32.4 Z';

interface Props {
  style?: any;
}

export function HolyMoonlightSword({ style }: Props) {
  const t = useSharedValue(0);
  const glint = useSharedValue(0);

  useEffect(() => {
    t.value = withRepeat(
      withTiming(1, { duration: 1900, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    // Sweep, then hold off-blade for the rest of the cycle. Runs edge-to-edge in
    // the first 45% of each period so the glint reads as a pass, not a pendulum.
    glint.value = withRepeat(
      withTiming(1, { duration: 3600, easing: Easing.linear }),
      -1,
      false,
    );
  }, [t, glint]);

  const auraProps = useAnimatedProps(() => ({ opacity: 0.22 + t.value * 0.78 }));
  // Deliberately out of step with the inner aura: at the bottom of the cycle the
  // swell is still fading up, so the glow never flattens to a single dim state.
  const swellProps = useAnimatedProps(() => ({ opacity: 0.1 + (1 - t.value) * 0.42 }));
  const shimmerProps = useAnimatedProps(() => ({ opacity: 1 - t.value * 0.55 }));
  const glintProps = useAnimatedProps(() => {
    const p = Math.min(1, glint.value / 0.45);          // sweep phase
    const gone = glint.value > 0.45;
    return {
      translateX: -60 + p * 320,
      // Fade in and out at the ends so it never pops at the hilt or the tip.
      opacity: gone ? 0 : Math.sin(p * Math.PI) * 0.9,
    };
  });

  return (
    <View style={[styles.wrap, style]} pointerEvents="none">
      <Svg width="100%" height="100%" viewBox="0 0 320 70" preserveAspectRatio="xMidYMid meet">
        <Defs>
          {/*
            Blue-GREEN aura, weighted to the blue side: the hot centre keeps a
            cyan cast (#6FE4FF), the mid stop leans teal (#3FBFE0) and the
            falloff returns to the app's moonlight blue so the emblem still sits
            in the same palette as everything else on the screen.
          */}
          <RadialGradient id="hmsAura" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#6FE4FF" stopOpacity="0.72" />
            <Stop offset="0.5" stopColor="#3FBFE0" stopOpacity="0.3" />
            <Stop offset="1" stopColor="#2E86C8" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="hmsGemHalo" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#C8FBFF" stopOpacity="0.9" />
            <Stop offset="1" stopColor="#4FD0E8" stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id="hmsBlade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#BFF3FF" stopOpacity="0.66" />
            <Stop offset="0.45" stopColor="#4FB6DC" stopOpacity="0.42" />
            <Stop offset="1" stopColor="#3488C4" stopOpacity="0.3" />
          </LinearGradient>
          <RadialGradient id="hmsGem" cx="40%" cy="35%" r="70%">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="1" />
            <Stop offset="0.45" stopColor="#A5E3FF" stopOpacity="0.95" />
            <Stop offset="1" stopColor="#2F7FD1" stopOpacity="0.95" />
          </RadialGradient>
          <RadialGradient id="hmsTip" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
            <Stop offset="0.5" stopColor="#A5E3FF" stopOpacity="0.4" />
            <Stop offset="1" stopColor="#A5E3FF" stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id="hmsGuard" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#6E8098" />
            <Stop offset="0.5" stopColor="#48586C" />
            <Stop offset="1" stopColor="#2C3844" />
          </LinearGradient>
          <LinearGradient id="hmsGlint" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
            <Stop offset="0.5" stopColor="#FFFFFF" stopOpacity="0.85" />
            <Stop offset="1" stopColor="#CFF0FF" stopOpacity="0" />
          </LinearGradient>
          <LinearGradient id="hmsGrip" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#39414F" />
            <Stop offset="0.5" stopColor="#252C37" />
            <Stop offset="1" stopColor="#171C24" />
          </LinearGradient>
        </Defs>

        {/* ======== Breathing glow stack: aura + gem halo + frost motes ======== */}
        {/* Outer swell — bigger, slower-feeling layer under the main aura. Two
            stacked layers at different sizes make the breathe read as the whole
            emblem inhaling rather than one ellipse changing opacity. */}
        <AnimatedG animatedProps={swellProps}>
          <Ellipse cx="186" cy="35" rx="150" ry="31" fill="url(#hmsAura)" />
        </AnimatedG>
        <AnimatedG animatedProps={auraProps}>
          <Ellipse cx="190" cy="35" rx="126" ry="25" fill="url(#hmsAura)" />
          <Ellipse cx="182" cy="34" rx="92" ry="15" fill="url(#hmsAura)" opacity="0.7" />
          <Circle cx="55" cy="35" r="11" fill="url(#hmsGemHalo)" />
          <Circle cx="140" cy="13" r="1.2" fill="#CFF0FF" opacity="0.85" />
          <Circle cx="185" cy="10.5" r="0.9" fill="#BFE9FF" opacity="0.6" />
          <Circle cx="228" cy="13.5" r="1.3" fill="#E2F7FF" opacity="0.8" />
          <Circle cx="264" cy="19" r="0.9" fill="#BFE9FF" opacity="0.55" />
          <Circle cx="292" cy="25" r="1.1" fill="#CFF0FF" opacity="0.7" />
          <Circle cx="168" cy="56.5" r="0.9" fill="#9FDBFF" opacity="0.5" />
        </AnimatedG>
        {/* Static bloom above the leading edge (keeps the blade lit at the
            bottom of the breathe cycle) */}
        <Path d={TOP_EDGE} stroke="#6FD8F0" strokeWidth="7" strokeOpacity="0.16" fill="none" />

        {/* ======== Luminous blade ======== */}
        <Path d={BLADE} fill="url(#hmsBlade)" />
        {/* Gem light spilling into the blade base */}
        <Ellipse cx="76" cy="32.5" rx="23" ry="10" fill="url(#hmsGemHalo)" opacity="0.4" />
        {/* Fuller groove — structure without a dark hole */}
        <Path d="M70 36.6 C150 35.6 220 35.8 278 35.4" stroke="#25507F" strokeWidth="2" strokeOpacity="0.5" fill="none" />
        <Path d="M70 37.9 C150 37.2 215 37.2 268 36.7" stroke="#8FC6F2" strokeWidth="0.7" strokeOpacity="0.35" fill="none" />
        {/* Graded rim: hot leading edge, whispered trailing edge */}
        <Path d={TOP_EDGE} stroke="#EAFBFF" strokeWidth="1.5" strokeOpacity="0.95" fill="none" />
        <Path d={BOTTOM_EDGE} stroke="#A9D6F5" strokeWidth="0.8" strokeOpacity="0.55" fill="none" />

        {/* ======== Counter-shimmering core light + tip ======== */}
        <AnimatedG animatedProps={shimmerProps}>
          <Path d={CORE_LINE} stroke="#A6EFFF" strokeWidth="3.8" strokeOpacity="0.38" fill="none" />
          <Path d={CORE_LINE} stroke="#F2FCFF" strokeWidth="1.3" strokeOpacity="0.95" fill="none" />
          <Circle cx="306" cy="34.2" r="7.5" fill="url(#hmsTip)" />
          <Path d={TIP_STAR} fill="#F2FCFF" opacity="0.95" />
        </AnimatedG>

        {/* ======== Travelling glint ======== */}
        <AnimatedG animatedProps={glintProps}>
          <Path
            d="M60 24.5 C64 28 64 41 60 45.5 C70 44.5 74 39 74 34.8 C74 30.6 70 25.4 60 24.5 Z"
            fill="url(#hmsGlint)"
          />
        </AnimatedG>

        {/* ======== Hilt (drawn over the blade base to hide the junction) ======== */}
        <Circle cx="8.5" cy="35" r="5.6" fill="url(#hmsGuard)" stroke="#8FA6C0" strokeWidth="0.7" />
        <Circle cx="8.5" cy="35" r="2.4" fill="#141A22" />
        <Path d="M12 30.8 L44 30.2 L44 39.8 L12 39.2 C10.4 36.6 10.4 33.4 12 30.8 Z" fill="url(#hmsGrip)" stroke="#3E4859" strokeWidth="0.6" />
        <Path
          d="M16 31 L21.5 39 M21.5 31 L16 39 M25 31 L30.5 39 M30.5 31 L25 39 M34 31 L39.5 39 M39.5 31 L34 39"
          stroke="#10141B" strokeWidth="1" opacity="0.9"
        />
        <Path d="M13 31.5 L43 30.9" stroke="#4A5568" strokeWidth="0.6" opacity="0.8" />

        {/* Compact crescent horns sweeping toward the blade */}
        <Path
          d="M50 27.2 C53 21.5 58.5 16.8 66.5 14.8 C61.5 19.5 58.8 24.5 57.9 28.9 C55 27.8 52.4 27.2 50 27.2 Z"
          fill="url(#hmsGuard)" stroke="#93A9C4" strokeWidth="0.7"
        />
        <Path
          d="M50 42.8 C53 48.5 58.5 53.2 66.5 55.2 C61.5 50.5 58.8 45.5 57.9 41.1 C55 42.2 52.4 42.8 50 42.8 Z"
          fill="url(#hmsGuard)" stroke="#93A9C4" strokeWidth="0.7"
        />
        {/* Central boss + moon gem */}
        <Path
          d="M46.5 28.5 C51.5 26.6 57.5 26.6 62 29.2 C64.4 31.2 65.6 33 66 35 C65.6 37 64.4 38.8 62 40.8 C57.5 43.4 51.5 43.4 46.5 41.5 C43.8 38.6 43.8 31.4 46.5 28.5 Z"
          fill="url(#hmsGuard)" stroke="#93A9C4" strokeWidth="0.8"
        />
        <Circle cx="55" cy="35" r="4.6" fill="url(#hmsGem)" stroke="#DFF4FF" strokeWidth="0.8" />
        <Circle cx="53.5" cy="33.2" r="1.3" fill="#FFFFFF" opacity="0.95" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    height: 62,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
});
