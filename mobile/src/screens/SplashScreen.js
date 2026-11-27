/*
 * The opening: the mark settles, the ring draws itself closed, the
 * wordmark rises. About 1.7 seconds.
 *
 * It plays on a cold start only. Coming back to an app that is still in
 * memory should be instant -- an animation you have to sit through twice
 * is a delay, not a welcome.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, View, Text, StyleSheet } from 'react-native';
import BrandMark from '../components/BrandMark';
import { Ring } from '../components/Loading';
import { colour } from '../theme';

const MARK = 150;

export default function SplashScreen({ onDone }) {
  const mark = useRef(new Animated.Value(0)).current;   // fade + settle
  const ring = useRef(new Animated.Value(0)).current;   // draws round
  const word = useRef(new Animated.Value(0)).current;   // rises
  /* Stroke length cannot run on the native driver, so the ring's
     progress is mirrored into state. It is one shape for half a
     second; the cost is nothing. */
  const [drawn, setDrawn] = useState(0);

  useEffect(() => {
    const id = ring.addListener(({ value }) => setDrawn(value));
    return () => ring.removeListener(id);
  }, [ring]);

  useEffect(() => {
    const run = Animated.sequence([
      Animated.timing(mark, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.parallel([
        Animated.timing(ring, { toValue: 1, duration: 620, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
        Animated.sequence([
          Animated.delay(240),
          Animated.timing(word, { toValue: 1, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        ]),
      ]),
      Animated.delay(220),
    ]);
    run.start(({ finished }) => { if (finished && onDone) onDone(); });
    return () => run.stop();
  }, [mark, ring, word, onDone]);

  return (
    <View style={styles.wrap}>
      <Animated.View
        style={{
          opacity: mark,
          transform: [{ scale: mark.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }) }],
        }}
      >
        <View style={styles.markWrap}>
          <View style={[StyleSheet.absoluteFill, styles.centre]}>
            <Ring size={MARK + 46} progress={drawn} spinning={false} />
          </View>
          <BrandMark size={MARK} spinning speed={9} />
        </View>
      </Animated.View>

      <Animated.View
        style={{
          opacity: word,
          marginTop: 30,
          transform: [{ translateY: word.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
        }}
      >
        <Text style={styles.mep}>MEP</Text>
        <Text style={styles.projects}>P R O J E C T S</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colour.bg, alignItems: 'center', justifyContent: 'center' },
  markWrap: { width: MARK + 46, height: MARK + 46, alignItems: 'center', justifyContent: 'center' },
  centre: { alignItems: 'center', justifyContent: 'center' },
  mep: { fontSize: 40, fontWeight: '800', color: colour.brand, textAlign: 'center', letterSpacing: 0.5 },
  projects: { fontSize: 11, letterSpacing: 7, color: colour.muted, textAlign: 'center', marginTop: 4 },
});
