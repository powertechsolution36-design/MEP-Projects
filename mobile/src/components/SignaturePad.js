/*
 * The customer's signature, on a completed service call and on a
 * checklist point the client signs off.
 *
 * Owner request (1 Dec 2026): signing happens on the whole screen. A
 * 160-pixel strip inside a scrolling form is not something anybody can
 * sign their name on, so the strip is now only the place the signature
 * is shown; tapping it opens the pad full screen.
 *
 * Owner request (3 Dec 2026): "the signature should not be taken in
 * portrait it should be in landscape." A name is written along its long
 * axis, and the report prints it in a wide box, so a tall pad both
 * cramps the hand and distorts what is printed. The pad is therefore a
 * LANDSCAPE surface -- as wide as the phone is tall -- turned a quarter
 * turn so it fills the screen. The person holds the phone sideways and
 * signs along the long edge; the PNG that is captured is the unturned
 * landscape surface, which is exactly the shape the PDF expects.
 *
 * The app itself stays locked to portrait (app.json), so nothing is
 * rotated by the system and no other screen is affected -- the turn is
 * this pad's own, and it needs no native module.
 *
 * The website signs on a canvas and sends a PNG data URL; the report PDF
 * embeds that. So this has to produce a PNG too -- the finger draws an
 * SVG path, and the view is captured to PNG when it is kept. Anything
 * else would print as a blank box.
 */
import { useRef, useState } from 'react';
import {
  View, Text, Image, Pressable, Modal, PanResponder, StyleSheet, useWindowDimensions,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { colour, radius, type } from '../theme';

const STRIP = 96;
const HEAD = 104;   /* the dark bar at the top */
const FOOT = 92;    /* Clear / Use this signature */
const GUTTER = 12;

export default function SignaturePad({ label = 'Customer signature', onChange, value }) {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [paths, setPaths] = useState([]);
  const [current, setCurrent] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const boxRef = useRef(null);

  /* The pad's own surface, in its own (landscape) coordinates: as wide
     as the space down the screen, as tall as the space across it. */
  const padW = Math.max(240, screenH - HEAD - FOOT - GUTTER * 2);
  const padH = Math.max(160, screenW - GUTTER * 2);

  /*
   * Reading the finger.
   *
   * The touch is taken on the STAGE, which is not turned, so its
   * locationX / locationY are plain offsets inside a plain box on both
   * Android and the web preview -- nothing has to guess how a platform
   * reports a touch on a turned view. The stage's size comes from its
   * own onLayout, and the pad sits turned a quarter in the middle of it,
   * so the rest is arithmetic:
   *
   *   a quarter turn clockwise puts the pad's own (x, y) on the glass at
   *   (-y, x) measured from the centre, so going back the other way a
   *   finger (sx, sy) from the centre is at (padW/2 + sy, padH/2 - sx)
   *   on the pad.
   */
  const stage = useRef({ w: 0, h: 0 });
  const onStage = (e) => {
    const { width, height } = e.nativeEvent.layout;
    stage.current = { w: width, h: height };
  };

  const toPad = (ax, ay) => {
    const sx = ax - stage.current.w / 2;
    const sy = ay - stage.current.h / 2;
    const x = Math.min(padW, Math.max(0, padW / 2 + sy));
    const y = Math.min(padH, Math.max(0, padH / 2 - sx));
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        const { locationX, locationY } = e.nativeEvent;
        setCurrent(`M${toPad(locationX, locationY)}`);
      },
      onPanResponderMove: (e) => {
        const { locationX, locationY } = e.nativeEvent;
        setCurrent((c) => `${c} L${toPad(locationX, locationY)}`);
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
      /* The inner box is NOT turned -- only its wrapper is -- so what is
         captured is the plain landscape surface the PDF wants. */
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
        {value ? 'Signed. Tap it to sign again.' : 'The pad opens sideways, on the whole screen.'}
      </Text>

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={styles.screen}>
          <View style={styles.head}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headTitle}>{label}</Text>
              <Text style={styles.headNote}>Turn the phone sideways and sign along the line.</Text>
            </View>
            <Pressable onPress={() => setOpen(false)} hitSlop={12}>
              <Text style={styles.close}>Cancel</Text>
            </Pressable>
          </View>

          {/* The stage is upright; the wrapper inside it carries the
              quarter turn, and the box inside THAT stays square to its
              own coordinates, which is what gets captured. */}
          <View style={styles.stage} onLayout={onStage} {...pan.panHandlers}>
            <View
              style={{ width: padW, height: padH, transform: [{ rotate: '90deg' }] }}
              pointerEvents="none"
            >
              <View ref={boxRef} collapsable={false} style={[styles.pad, { width: padW, height: padH }]}>
                <Svg width={padW} height={padH}>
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
            </View>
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
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingTop: 54, paddingBottom: 12, backgroundColor: colour.ink,
  },
  headTitle: { ...type.title, fontSize: 17, color: colour.onInk },
  headNote: { ...type.tiny, color: '#aab3c0', marginTop: 2 },
  close: { ...type.body, color: colour.brand, fontWeight: '700' },

  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', margin: GUTTER },
  pad: { backgroundColor: '#ffffff', borderRadius: radius.md, overflow: 'hidden' },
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
