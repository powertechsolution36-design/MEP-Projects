/*
 * One searchable chooser, used wherever a form needs to pick a record
 * out of a long list -- an item, a location, a person, a site. A phone
 * has no room for a <select> of nine hundred items.
 */
import { useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, Modal, FlatList, ScrollView, Dimensions, StyleSheet, Animated } from 'react-native';
import { Search, Empty } from './ui';
import { useSheetSwipe } from './forms';
import { colour, radius, type } from '../theme';

/** The closed control: a labelled button showing the current choice. */
export function Field({ label, value, placeholder = 'Choose', onPress, error }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable style={[styles.control, error && styles.controlBad]} onPress={onPress}>
        <Text style={[styles.value, !value && styles.placeholder]} numberOfLines={1}>
          {value || placeholder}
        </Text>
        <Text style={styles.caret}>▾</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/**
 * The open chooser.
 * options: [{ key, label, note }]  -- note is the dim second line.
 */
export function PickerModal({ open, title, options, value, onPick, onClose, searchable = true, header }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return options;
    return options.filter(
      (o) =>
        String(o.label || '').toLowerCase().includes(s) ||
        String(o.note || '').toLowerCase().includes(s)
    );
  }, [options, q]);

  /* Swipe it down to close -- see useSheetSwipe. A FlatList of nine
     hundred items is the one place a drag must not fight the scroll, so
     only the grabber and the title row carry the gesture here. */
  const swipe = useSheetSwipe(onClose);

  if (!open) return null;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <Animated.View style={[styles.sheet, swipe.style]}>
        <View {...swipe.handle} style={styles.dragStrip}>
          <View style={styles.grabber} />
          <View style={styles.head}>
            <Text style={styles.title}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={12}><Text style={styles.close}>Close</Text></Pressable>
          </View>
        </View>
        {searchable ? <Search value={q} onChange={setQ} placeholder="Search" /> : null}
        {header}
        <FlatList
          data={shown}
          keyExtractor={(o) => String(o.key)}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item: o }) => (
            <Pressable style={styles.row} onPress={() => { setQ(''); onPick(o.key, o); }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, o.key === value && styles.rowOn]} numberOfLines={2}>{o.label}</Text>
                {o.note ? <Text style={styles.rowNote} numberOfLines={1}>{o.note}</Text> : null}
              </View>
              {o.key === value ? <Text style={styles.tick}>✓</Text> : null}
            </Pressable>
          )}
          ListEmptyComponent={<Empty title="Nothing matches" note="Try a shorter search." />}
          contentContainerStyle={{ paddingBottom: 24 }}
        />
      </Animated.View>
    </Modal>
  );
}


/**
 * A dropdown, the way the web app's <select> behaves: tap the control,
 * the choices drop under it, tap one and it closes.
 *
 * A short list drops as a menu anchored to the control. A long one --
 * nine hundred stock items, every client -- opens the searchable sheet
 * instead, because a nine-hundred-row dropdown is not a dropdown.
 */
export function Select({ label, value, options, onChange, placeholder = 'Choose', sheetAfter = 8, disabled, error, title }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(null);
  const ref = useRef(null);

  const chosen = options.find((o) => String(o.key) === String(value));
  const asSheet = options.length > sheetAfter;

  const show = () => {
    if (disabled) return;
    if (asSheet || !ref.current) { setOpen(true); return; }
    ref.current.measureInWindow((x, y, w, h) => { setAt({ x, y, w, h }); setOpen(true); });
  };

  return (
    <View style={styles.field}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <Pressable
        ref={ref}
        onPress={show}
        style={[styles.control, error && styles.controlBad, disabled && styles.controlOff]}
      >
        <Text style={[styles.value, !chosen && styles.placeholder]} numberOfLines={1}>
          {chosen ? chosen.label : placeholder}
        </Text>
        <Text style={styles.caret}>▾</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {asSheet ? (
        <PickerModal
          open={open}
          title={title || label || 'Choose'}
          options={options}
          value={value}
          onPick={(k) => { setOpen(false); onChange(k); }}
          onClose={() => setOpen(false)}
        />
      ) : (
        <DropMenu
          open={open}
          at={at}
          options={options}
          value={value}
          onPick={(k) => { setOpen(false); onChange(k); }}
          onClose={() => setOpen(false)}
        />
      )}
    </View>
  );
}

/* The menu itself: it drops below the control, or above it when there
   is no room below, so a dropdown near the bottom of the screen does
   not open off the edge. Tapping anywhere outside it closes it.

   `minWidth` and `align` are for a control too narrow to carry its own
   menu -- the Sort button on a list says only "Sort", but its options
   read "Biggest value first". A right-aligned menu keeps its edge under
   a button that sits at the right of the screen instead of running off
   it. The default is the old behaviour: exactly the control's width,
   left-aligned. */
export function DropMenu({ open, at, options, value, onPick, onClose, minWidth = 0, align = 'left' }) {
  if (!open) return null;
  const screen = Dimensions.get('window');
  const rowH = 44;
  const wanted = Math.min(options.length * rowH + 10, 300);
  const below = at ? screen.height - (at.y + at.h) - 12 : 0;
  const dropUp = at ? below < wanted && at.y > below : false;

  /* Never wider than the screen, and never off either edge. */
  const width = at ? Math.min(Math.max(at.w, minWidth), screen.width - 24) : 0;
  const left = at
    ? Math.max(12, Math.min(align === 'right' ? at.x + at.w - width : at.x, screen.width - width - 12))
    : 0;

  const box = at
    ? {
        left,
        width,
        maxHeight: Math.max(140, dropUp ? at.y - 12 : below),
        ...(dropUp ? { bottom: screen.height - at.y + 6 } : { top: at.y + at.h + 6 }),
      }
    : { left: 24, right: 24, top: screen.height / 3 };

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <Pressable style={styles.plainBackdrop} onPress={onClose} />
      <View style={[styles.menu, box]}>
        <ScrollView bounces={false} keyboardShouldPersistTaps="handled">
          {options.map((o) => (
            <Pressable
              key={String(o.key)}
              style={[styles.menuRow, String(o.key) === String(value) && styles.menuRowOn]}
              onPress={() => onPick(o.key, o)}
            >
              <Text
                style={[styles.menuText, String(o.key) === String(value) && styles.menuTextOn]}
                numberOfLines={1}
              >
                {o.label}
              </Text>
              {String(o.key) === String(value) ? <Text style={styles.tick}>✓</Text> : null}
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  control: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12,
  },
  controlBad: { borderColor: colour.danger },
  controlOff: { backgroundColor: colour.sunken, opacity: 0.7 },
  value: { ...type.body, color: colour.text, flexShrink: 1 },
  placeholder: { color: colour.muted },
  caret: { color: colour.muted, fontSize: 11 },
  error: { ...type.tiny, color: colour.danger },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: '82%',
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 10,
  },
  /* Big enough to catch with a thumb; the bar inside it stays small. */
  dragStrip: { paddingTop: 2, paddingBottom: 6 },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 10 },
  title: { ...type.title, color: colour.text },
  close: { ...type.body, color: colour.brand, fontWeight: '600' },

  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: colour.surface, marginHorizontal: 16, marginTop: 8,
    borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12,
  },
  rowLabel: { ...type.body, color: colour.text },
  rowOn: { color: colour.brand, fontWeight: '700' },
  rowNote: { ...type.tiny, color: colour.muted, marginTop: 2 },
  tick: { color: colour.brand, fontWeight: '700' },

  plainBackdrop: { ...StyleSheet.absoluteFillObject },
  menu: {
    position: 'absolute', backgroundColor: colour.surface, borderRadius: radius.md,
    borderWidth: 1, borderColor: colour.line, paddingVertical: 5, overflow: 'hidden',
    shadowColor: '#101828', shadowOpacity: 0.18, shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 }, elevation: 8,
  },
  menuRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 10, paddingHorizontal: 13, height: 44,
  },
  menuRowOn: { backgroundColor: colour.brandTint },
  menuText: { ...type.body, color: colour.text, flexShrink: 1 },
  menuTextOn: { color: colour.brand, fontWeight: '700' },
});
