/*
 * The customer's signature, on a completed service call and on a
 * checklist point the client signs off.
 *
 * Owner request (1 Dec 2026): signing happens on the whole screen. A
 * 160-pixel strip inside a scrolling form is not something anybody can
 * sign their name on, so the strip is now only the place the signature
 * is shown; tapping it opens the pad full screen, where the finger has
 * the whole phone to work with.
 *
 * The website signs on a canvas and sends a PNG data URL; the report PDF
 * embeds that. So this has to produce a PNG too -- the finger draws an
 * SVG path, and the view is captured to PNG when it is kept. Anything
 * else would print as a blank box.
 */
import { useRef, useState } from 'react';
import { View, Text, Image, Pressable, Modal, PanResponder, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { colour, radius, type } from '../theme';

const STRIP = 96;

export default function SignaturePad({ label = 'Customer signature', onChange, value }) {
  const [open, setOpen] = useState(false);
  const [paths, setPaths] = useState([]);
  const [current, setCurrent] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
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
      },
    })
  ).current;

  const startOver = () => { setPaths([]); setCurrent(''); setErr(''); };

  const begin = () => { startOver(); setOpen(true); };

  const keep = async () => {
    setErr('');
    setBusy(true);
    try {
      const uri = await captureRef(boxRef, { format: 'png', quality: 0.9, result: 'data-uri' });
      onChange(uri);
      setOpen(false);
    } catch (e) {
      setErr('The signature could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const empty = !paths.length && !current;

  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.label}>{label}</Text>

      {/* What the form shows: the signature once it is given, or an
          invitation to sign. Either way, tapping it opens the pad. */}
      <Pressable onPress={begin} style={styles.strip}>
        {value ? (
          <Image source={{ uri: value }} style={styles.shot} resizeMode="contain" />
        ) : (
          <Text style={styles.ghost}>Tap to sign</Text>
        )}
      </Pressable>
      <Text style={styles.hint}>
        {value ? 'Signed. Tap it to sign again.' : 'The pad opens on the whole screen.'}
      </Text>

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={styles.screen}>
          <View style={styles.head}>
            <Text style={styles.headTitle}>{label}</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={12}>
              <Text style={styles.close}>Cancel</Text>
            </Pressable>
          </View>

          <View ref={boxRef} collapsable={false} style={styles.pad} {...pan.panHandlers}>
            <Svg width="100%" height="100%">
              {paths.map((d, i) => (
                <Path key={i} d={d} stroke={colour.text} strokeWidth={3} fill="none"
                  strokeLinecap="round" strokeLinejoin="round" />
              ))}
              {current ? (
                <Path d={current} stroke={colour.text} strokeWidth={3} fill="none"
                  strokeLinecap="round" strokeLinejoin="round" />
              ) : null}
            </Svg>
            {empty ? (
              <View style={styles.padGhost} pointerEvents="none">
                <Text style={styles.padGhostText}>Sign here</Text>
                <View style={styles.rule} />
              </View>
            ) : null}
          </View>

          {err ? <Text style={styles.err}>{err}</Text> : null}

          <View style={styles.foot}>
            <Pressable style={[styles.btn, styles.btnPlain]} onPress={startOver} disabled={busy}>
              <Text style={[styles.btnText, { color: colour.brand }]}>Clear</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.btnMain, (empty || busy) && { opacity: 0.5 }]}
              onPress={keep}
              disabled={empty || busy}
            >
              <Text style={[styles.btnText, { color: colour.onInk }]}>
                {busy ? 'Saving…' : 'Use this signature'}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  strip: {
    height: STRIP, backgroundColor: '#ffffff', borderRadius: radius.md,
    borderWidth: 1, borderColor: colour.line, borderStyle: 'dashed',
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  shot: { width: '100%', height: '100%' },
  ghost: { ...type.body, color: colour.muted },
  hint: { ...type.tiny, color: colour.muted },

  screen: { flex: 1, backgroundColor: colour.bg },
  head: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingTop: 54, paddingBottom: 12, backgroundColor: colour.ink,
  },
  headTitle: { ...type.title, fontSize: 17, color: colour.onInk },
  close: { ...type.body, color: colour.brand, fontWeight: '700' },

  pad: { flex: 1, margin: 12, backgroundColor: '#ffffff', borderRadius: radius.md, overflow: 'hidden' },
  padGhost: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: 14 },
  padGhostText: { ...type.screen, color: '#e7eaef' },
  rule: { width: '72%', height: 1, backgroundColor: '#e7eaef' },

  err: { ...type.small, color: colour.danger, paddingHorizontal: 16, paddingBottom: 6 },
  foot: { flexDirection: 'row', gap: 12, paddingHorizontal: 12, paddingBottom: 28 },
  btn: { flex: 1, height: 52, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  btnMain: { backgroundColor: colour.brand },
  btnPlain: { backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line },
  btnText: { ...type.body, fontWeight: '700' },
});
