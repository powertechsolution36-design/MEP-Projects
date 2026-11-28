/*
 * The customer's signature on a completed service call.
 *
 * The website signs on a canvas and sends a PNG data URL; the report
 * PDF embeds that. So this has to produce a PNG too, not an SVG --
 * the finger draws an SVG path, and the view is captured to PNG at the
 * end. Anything else would print as a blank box.
 */
import { useRef, useState } from 'react';
import { View, Text, Pressable, PanResponder, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { colour, radius, type } from '../theme';

const HEIGHT = 160;

export default function SignaturePad({ label = 'Customer signature', onChange, value }) {
  const [paths, setPaths] = useState([]);
  const [current, setCurrent] = useState('');
  const [saved, setSaved] = useState(!!value);
  const [err, setErr] = useState('');
  const boxRef = useRef(null);

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        const { locationX, locationY } = e.nativeEvent;
        setCurrent(`M${locationX.toFixed(1)},${locationY.toFixed(1)}`);
      },
      onPanResponderMove: (e) => {
        const { locationX, locationY } = e.nativeEvent;
        setCurrent((c) => `${c} L${locationX.toFixed(1)},${locationY.toFixed(1)}`);
      },
      onPanResponderRelease: () => {
        setCurrent((c) => {
          if (c) setPaths((p) => [...p, c]);
          return '';
        });
        setSaved(false);
      },
    })
  ).current;

  const clear = () => { setPaths([]); setCurrent(''); setSaved(false); onChange(''); };

  const keep = async () => {
    setErr('');
    try {
      const uri = await captureRef(boxRef, { format: 'png', quality: 0.9, result: 'data-uri' });
      onChange(uri);
      setSaved(true);
    } catch (e) {
      setErr('The signature could not be saved. Try again.');
    }
  };

  const empty = !paths.length && !current;

  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.label}>{label}</Text>
      <View ref={boxRef} collapsable={false} style={styles.pad} {...pan.panHandlers}>
        <Svg width="100%" height={HEIGHT}>
          {paths.map((d, i) => (
            <Path key={i} d={d} stroke={colour.text} strokeWidth={2} fill="none"
              strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {current ? (
            <Path d={current} stroke={colour.text} strokeWidth={2} fill="none"
              strokeLinecap="round" strokeLinejoin="round" />
          ) : null}
        </Svg>
        {empty ? <Text style={styles.ghost}>Sign here</Text> : null}
      </View>

      <View style={styles.buttons}>
        <Pressable style={styles.btn} onPress={clear}>
          <Text style={styles.btnText}>Clear</Text>
        </Pressable>
        <Pressable style={[styles.btn, saved && styles.btnDone]} onPress={keep} disabled={empty}>
          <Text style={[styles.btnText, saved && { color: colour.ok }]}>
            {saved ? 'Signature kept' : 'Keep this signature'}
          </Text>
        </Pressable>
      </View>
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  pad: {
    height: HEIGHT, backgroundColor: '#ffffff', borderRadius: radius.md,
    borderWidth: 1, borderColor: colour.line, overflow: 'hidden', justifyContent: 'center',
  },
  ghost: { position: 'absolute', alignSelf: 'center', ...type.small, color: colour.line },
  buttons: { flexDirection: 'row', gap: 10 },
  btn: {
    flex: 1, backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingVertical: 11, alignItems: 'center',
  },
  btnDone: { borderColor: colour.ok, backgroundColor: colour.okTint },
  btnText: { ...type.small, color: colour.brand, fontWeight: '700' },
  err: { ...type.tiny, color: colour.danger },
});
