/*
 * The logo, drawn rather than shipped as a picture, so the gears can
 * turn independently of the bulb.
 *
 * The three gears are separate <Path> groups spun about their own
 * centres; everything else -- bulb, circuit spurs, dots -- stays still.
 * Geometry matches the owner's mark: 10 teeth top-left, 10 bottom-right,
 * 12 in the middle, the sizes measured off the artwork on 27 Nov 2026.
 */
import { useEffect, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { G, Path, Circle } from 'react-native-svg';
import { colour } from '../theme';

const AnimatedG = Animated.createAnimatedComponent(G);

/* One gear: `teeth` teeth, outer radius r, drawn as a stroked outline
   with a hub, in the same line weight as the rest of the mark. */
function gearPath(r, teeth, depth = 0.26, width = 0.5) {
  const ri = r * (1 - depth);
  const step = (Math.PI * 2) / teeth;
  const half = (step * width) / 2;
  const pts = [];
  for (let i = 0; i < teeth; i += 1) {
    const a = i * step;
    pts.push(['L', ri * Math.cos(a - step / 2 + half / 2), ri * Math.sin(a - step / 2 + half / 2)]);
    pts.push(['L', r * Math.cos(a - half), r * Math.sin(a - half)]);
    pts.push(['L', r * Math.cos(a + half), r * Math.sin(a + half)]);
    pts.push(['L', ri * Math.cos(a + step / 2 - half / 2), ri * Math.sin(a + step / 2 - half / 2)]);
  }
  return `M ${pts[0][1]} ${pts[0][2]} ` + pts.slice(1).map((p) => `L ${p[1]} ${p[2]}`).join(' ') + ' Z';
}

function Gear({ cx, cy, r, teeth, hub, spin, stroke }) {
  return (
    <AnimatedG x={cx} y={cy} style={{ transform: [{ rotate: spin }] }}>
      <Path d={gearPath(r, teeth)} fill="none" stroke={stroke} strokeWidth={r * 0.15} strokeLinejoin="round" />
      <Circle cx={0} cy={0} r={hub} fill="none" stroke={stroke} strokeWidth={r * 0.15} />
    </AnimatedG>
  );
}

/**
 * @param size   px
 * @param spinning  true = gears turn for ever (loading); false = still
 * @param speed  seconds for one full turn of the centre gear
 */
export default function BrandMark({ size = 96, spinning = false, speed = 7, colour: ink = colour.brand }) {
  const t = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!spinning) { t.stopAnimation(); return undefined; }
    t.setValue(0);
    const loop = Animated.loop(
      Animated.timing(t, { toValue: 1, duration: speed * 1000, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [spinning, speed, t]);

  /* Meshing gears turn opposite ways: the big one clockwise, the two
     outer ones against it. */
  const cw = t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const ccw = t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-360deg'] });

  const S = 100; /* viewBox units */
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox={`0 0 ${S} ${S}`}>
        {/* bulb */}
        <Path
          d="M50 20 a21 21 0 0 1 12 38 l0 7 l-24 0 l0 -7 a21 21 0 0 1 12 -38 Z"
          fill="none" stroke={ink} strokeWidth="2.6" strokeLinejoin="round"
        />
        <Path d="M40 69 h20 M40 74 h20 M44 79 h12" fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />
        {/* a few circuit spurs, the quiet part of the mark */}
        <Path
          d="M24 34 l-8 -5 M20 44 l-9 -1 M22 54 l-8 4 M76 34 l8 -5 M80 44 l9 -1 M78 54 l8 4 M50 18 l0 -9"
          stroke={ink} strokeWidth="1.8" strokeLinecap="round" fill="none"
        />
        <Circle cx="16" cy="29" r="1.8" fill={ink} />
        <Circle cx="84" cy="29" r="1.8" fill={ink} />
        <Circle cx="50" cy="9" r="1.8" fill={ink} />
        {/* the three gears */}
        <Gear cx={28} cy={24} r={9} teeth={10} hub={3.4} spin={ccw} stroke={ink} />
        <Gear cx={74} cy={64} r={8} teeth={10} hub={3} spin={ccw} stroke={ink} />
        <Gear cx={50} cy={40} r={14} teeth={12} hub={4.6} spin={cw} stroke={ink} />
      </Svg>
    </View>
  );
}
