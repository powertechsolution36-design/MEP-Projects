/*
 * The sort control, as it appears on a phone.
 *
 * Owner, 8 Dec 2026, asked for a small button rather than another row of
 * chips: most of these lists already carry a search box and a band of
 * filter chips, and a second band beside the filters would both eat the
 * screen and read like more filters.
 *
 * Owner again, 9 Dec 2026: "if I open sort it should look like dropdown
 * and should fallout if i touch anywhere on the screen." So it is no
 * longer a sheet rising from the bottom -- it is the same dropdown the
 * rest of the app already uses (Picker.js DropMenu, which the stock
 * filters open): the menu drops directly under the button, flips above
 * it when there is no room below, and a tap anywhere outside closes it
 * without choosing anything.
 *
 * The button is narrow and sits at the right of the count line, so the
 * menu is right-aligned under it and given a minimum width -- "Biggest
 * value first" does not fit in a button that says "Sort".
 */
import { useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { DropMenu } from './Picker';
import { BASE_MODES, labelOf } from './sort';
import { colour, type } from '../theme';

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
  const [at, setAt] = useState(null);
  const ref = useRef(null);

  const modes = (sort && sort.modes) || BASE_MODES;
  const chosen = (sort && sort.value) || '';
  const on = !!chosen;

  /* Where the button is on screen, measured at the moment it is pressed
     -- the list may have been scrolled since it was drawn. */
  const show = () => {
    if (!ref.current) { setOpen(true); return; }
    ref.current.measureInWindow((x, y, w, h) => { setAt({ x, y, w, h }); setOpen(true); });
  };

  return (
    <View>
      <Pressable
        ref={ref}
        style={[styles.button, on && styles.buttonOn]}
        onPress={show}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Sort: ${labelOf(modes, chosen)}`}
      >
        <SortGlyph ink={on ? colour.brand : colour.muted} />
        <Text style={[styles.buttonText, on && styles.buttonTextOn]} numberOfLines={1}>
          {on ? labelOf(modes, chosen) : 'Sort'}
        </Text>
        <Text style={[styles.caret, on && styles.buttonTextOn]}>▾</Text>
      </Pressable>

      <DropMenu
        open={open}
        at={at}
        align="right"
        minWidth={212}
        options={modes.map(([mode, label]) => ({ key: mode, label }))}
        value={chosen}
        onPick={(mode) => { setOpen(false); sort.onChange(mode); }}
        onClose={() => setOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 999, borderWidth: 1, borderColor: colour.line, backgroundColor: colour.surface,
    maxWidth: 200,
  },
  buttonOn: { borderColor: colour.brand, backgroundColor: colour.brandTint },
  buttonText: { ...type.tiny, color: colour.muted, fontWeight: '700', flexShrink: 1 },
  buttonTextOn: { color: colour.brand },
  caret: { color: colour.muted, fontSize: 10 },
});
