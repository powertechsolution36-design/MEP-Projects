/*
 * The waiting state: the mark with its gears turning, and the red arc
 * running round it -- the same ring that closes on the opening screen.
 *
 * Deliberately one idea in two speeds, so somebody who has seen the
 * app open recognises the loader without being told.
 */
import { useEffect, useRef } from 'react';
import { Animated, Easing, View, Text, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import BrandMark from './BrandMark';
import { colour, type } from '../theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export function Ring({ size, width = 3, colour: ink = colour.brand, spinning = true, progress }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!spinning) return undefined;
    t.setValue(0);
    const loop = Animated.loop(
      Animated.timing(t, { toValue: 1, duration: 1600, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [spinning, t]);

  const r = (size - width) / 2;
  const c = 2 * Math.PI * r;
  const rotate = t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  /* `progress` 0..1 draws the ring instead of running it -- that is the
     opening screen; without it the arc runs for ever. */
  const dash = progress === undefined ? c * 0.3 : c * progress;

  return (
    <Animated.View style={{ width: size, height: size, transform: [{ rotate: progress === undefined ? rotate : '0deg' }] }}>
      <Svg width={size} height={size}>
        <AnimatedCircle
          cx={size / 2} cy={size / 2} r={r}
          stroke={ink} strokeWidth={width} fill="none" strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          /* start the arc at twelve o'clock, like a clock hand */
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
    </Animated.View>
  );
}

/** Full-screen wait, for a screen that has nothing to show yet. */
export default function Loading({ label, size = 92 }) {
  return (
    <View style={styles.wrap}>
      <View style={{ width: size + 40, height: size + 40, alignItems: 'center', justifyContent: 'center' }}>
        <View style={StyleSheet.absoluteFill}>
          <Ring size={size + 40} />
        </View>
        <BrandMark size={size} spinning speed={6} />
      </View>
      {label ? <Text style={styles.label}>{label}</Text> : null}
    </View>
  );
}

/** The small one, for a button or a list footer. */
export function Spinner({ size = 24 }) {
  return <Ring size={size} width={2.5} />;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colour.bg, gap: 16 },
  label: { ...type.small, color: colour.muted },
});
