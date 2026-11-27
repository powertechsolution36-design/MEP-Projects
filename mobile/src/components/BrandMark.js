/*
 * The real company logo, split into four layers so the gears can turn.
 * The artwork is cropped to the ink, so `size` is the logo you see --
 * not a box with a wide empty margin inside it.
 * mark-base.png is the bulb and the circuitry with the three gears cut
 * out; each gear is its own square image placed back exactly where it
 * came from, so rotating it turns it about its own centre.
 *
 * The offsets below are fractions of the original 1024x1024 artwork, so
 * the mark is resolution-independent: give it a size and it lays out.
 */
import { useEffect, useRef } from 'react';
import { View, Image, Animated, Easing, StyleSheet } from 'react-native';

const GEARS = [
  { key: 'top', src: require('../../assets/gear-top.png'), x: 0.074022, y: 0.002793, size: 0.282123, secs: 7.5, dir: -1 },
  { key: 'mid', src: require('../../assets/gear-mid.png'), x: 0.312849, y: 0.255587, size: 0.388268, secs: 5.0, dir:  1 },
  { key: 'bot', src: require('../../assets/gear-bot.png'), x: 0.677374, y: 0.597765, size: 0.256983, secs: 6.2, dir: -1 },
];

function Gear({ spec, box, spinning }) {
  const t = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!spinning) { t.stopAnimation(); return undefined; }
    const loop = Animated.loop(
      Animated.timing(t, {
        toValue: 1,
        duration: spec.secs * 1000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [spinning, spec.secs, t]);

  const spin = t.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', `${spec.dir * 360}deg`],
  });

  return (
    <Animated.Image
      source={spec.src}
      resizeMode="contain"
      style={{
        position: 'absolute',
        left: spec.x * box,
        top: spec.y * box,
        width: spec.size * box,
        height: spec.size * box,
        transform: [{ rotate: spin }],
      }}
    />
  );
}

/* size: the square the whole mark fits in. spinning: turn the gears. */
export default function BrandMark({ size = 120, spinning = false, style }) {
  return (
    <View style={[{ width: size, height: size }, style]}>
      <Image
        source={require('../../assets/mark-base.png')}
        resizeMode="contain"
        style={[StyleSheet.absoluteFill, { width: size, height: size }]}
      />
      {GEARS.map((g) => (
        <Gear key={g.key} spec={g} box={size} spinning={spinning} />
      ))}
    </View>
  );
}
