/*
 * The sort control, as it appears on a phone.
 *
 * Owner, 8 Dec 2026, asked for a small button that opens a sheet rather
 * than another row of chips: most of these lists already carry a search
 * box and a band of filter chips, and a second band of chips beside the
 * filters would both eat the screen and read like more filters.
 *
 * So: one short button on the count line saying what order the list is
 * in, and a sheet of the orders that list offers. The chosen one is
 * ticked. Nothing here decides the orders -- sort.js does.
 */
import { useState } from 'react';
import { View, Text, Pressable, Modal, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { BASE_MODES, labelOf } from './sort';
import { colour, radius, type } from '../theme';

/* Two short bars over three, the usual mark for "order these". */
function SortGlyph({ ink }) {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Path d="M4 7h11M4 12h7M4 17h4M17 6.5v11M17 17.5l3-3M17 17.5l-3-3"
        stroke={ink} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function SortControl({ sort }) {
  const [open, setOpen] = useState(false);
  const modes = (sort && sort.modes) || BASE_MODES;
  const chosen = (sort && sort.value) || '';
  const on = !!chosen;

  return (
    <>
      <Pressable
        style={[styles.button, on && styles.buttonOn]}
        onPress={() => setOpen(true)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Sort: ${labelOf(modes, chosen)}`}
      >
        <SortGlyph ink={on ? colour.brand : colour.muted} />
        <Text style={[styles.buttonText, on && styles.buttonTextOn]} numberOfLines={1}>
          {on ? labelOf(modes, chosen) : 'Sort'}
        </Text>
      </Pressable>

      {open ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)}>
          <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
          <View style={styles.sheet}>
            <View style={styles.grabber} />
            <Text style={styles.title}>Sort by</Text>
            {modes.map(([mode, label]) => {
              const picked = mode === chosen;
              return (
                <Pressable
                  key={mode || 'default'}
                  style={[styles.option, picked && styles.optionOn]}
                  onPress={() => { sort.onChange(mode); setOpen(false); }}
                >
                  <Text style={[styles.optionText, picked && styles.optionTextOn]}>{label}</Text>
                  {picked ? <Text style={styles.tick}>✓</Text> : null}
                </Pressable>
              );
            })}
            {/* The choice outlives the screen, so it is worth saying so
                once rather than leaving him to wonder. */}
            <Text style={styles.note}>This list stays in the order you pick.</Text>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 999, borderWidth: 1, borderColor: colour.line, backgroundColor: colour.surface,
    maxWidth: 190,
  },
  buttonOn: { borderColor: colour.brand, backgroundColor: colour.brandTint },
  buttonText: { ...type.tiny, color: colour.muted, fontWeight: '700', flexShrink: 1 },
  buttonTextOn: { color: colour.brand },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 16, paddingTop: 10, paddingBottom: 26, gap: 6,
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 8 },
  title: { ...type.title, color: colour.text, paddingBottom: 4 },
  option: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 13,
  },
  optionOn: { borderColor: colour.brand, backgroundColor: colour.brandTint },
  optionText: { ...type.body, color: colour.text },
  optionTextOn: { color: colour.brand, fontWeight: '700' },
  tick: { ...type.body, color: colour.brand, fontWeight: '700' },
  note: { ...type.tiny, color: colour.muted, paddingTop: 6, textAlign: 'center' },
});
