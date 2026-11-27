/*
 * One searchable chooser, used wherever a form needs to pick a record
 * out of a long list -- an item, a location, a person, a site. A phone
 * has no room for a <select> of nine hundred items.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, FlatList, StyleSheet } from 'react-native';
import { Search, Empty } from './ui';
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

  if (!open) return null;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.grabber} />
        <View style={styles.head}>
          <Text style={styles.title}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={12}><Text style={styles.close}>Close</Text></Pressable>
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
  value: { ...type.body, color: colour.text, flexShrink: 1 },
  placeholder: { color: colour.muted },
  caret: { color: colour.muted, fontSize: 11 },
  error: { ...type.tiny, color: colour.danger },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: '82%',
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 10,
  },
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
});
