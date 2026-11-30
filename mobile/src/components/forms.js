/*
 * The form pieces the write screens share: the sheet, a text field, a
 * confirm-before-destroying helper, and a repeating-row editor for the
 * lists that live inside a record (a quotation's line items, a
 * client's contacts).
 */
import { View, Text, TextInput, Pressable, Modal, ScrollView, Alert, StyleSheet } from 'react-native';
import { colour, radius, type } from '../theme';

export function FormSheet({ title, onClose, children, height = '92%', footer }) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { maxHeight: height }]}>
        <View style={styles.grabber} />
        <View style={styles.head}>
          <Text style={styles.title}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={12}><Text style={styles.close}>Cancel</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 28, gap: 14 }} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
        {footer}
      </View>
    </Modal>
  );
}

export function Field({ label, value, onChange, placeholder, keyboard, multiline, hint }) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput
        value={value === undefined || value === null ? '' : String(value)}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colour.muted}
        keyboardType={keyboard || 'default'}
        multiline={!!multiline}
        style={[styles.input, multiline && { minHeight: 84, textAlignVertical: 'top' }]}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** Two or three short fields on one line, for things like qty + rate. */
export function Line({ children }) {
  return <View style={styles.line}>{children.map((c, i) => <View key={i} style={{ flex: 1 }}>{c}</View>)}</View>;
}

/**
 * Deleting is the one thing that cannot be undone by tapping again, so
 * it always asks, and always says what will go.
 */
/* The same two-button question for anything one-way that is not a
   deletion -- completing a service call, for one. */
export function confirmAction({ title, detail, yes = 'Yes', onYes }) {
  Alert.alert(
    title,
    detail || 'This cannot be undone.',
    [
      { text: 'Not yet', style: 'cancel' },
      { text: yes, onPress: onYes },
    ]
  );
}

export function confirmDelete({ what, detail, onYes }) {
  Alert.alert(
    `Delete ${what}?`,
    detail || 'This cannot be undone.',
    [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: onYes },
    ]
  );
}

/**
 * A list of sub-records inside a form.
 *   rows      the array
 *   onChange  hands back the new array
 *   render    (row, set) => the fields for one row; `set(key)(value)`
 */
export function Rows({ label, rows, onChange, render, blank, addLabel = 'Add another' }) {
  const setRow = (i) => (key) => (value) => {
    const next = rows.slice();
    next[i] = { ...next[i], [key]: value };
    onChange(next);
  };
  const remove = (i) => () => onChange(rows.filter((_, n) => n !== i));

  return (
    <View style={{ gap: 10 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      {rows.map((row, i) => (
        <View key={i} style={styles.rowBox}>
          <View style={styles.rowHead}>
            <Text style={styles.rowNo}>{i + 1}</Text>
            <Pressable onPress={remove(i)} hitSlop={10}>
              <Text style={styles.rowDrop}>Remove</Text>
            </Pressable>
          </View>
          {render(row, setRow(i), i)}
        </View>
      ))}
      <Pressable style={styles.add} onPress={() => onChange([...rows, { ...blank }])}>
        <Text style={styles.addText}>+  {addLabel}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 16, paddingTop: 10,
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 8 },
  title: { ...type.title, color: colour.text, flexShrink: 1 },
  close: { ...type.body, color: colour.brand, fontWeight: '600' },

  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  hint: { ...type.tiny, color: colour.muted },
  input: {
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12, ...type.body, color: colour.text,
  },
  line: { flexDirection: 'row', gap: 10 },

  rowBox: { backgroundColor: colour.sunken, borderRadius: radius.md, padding: 12, gap: 10 },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowNo: { ...type.small, color: colour.muted, fontWeight: '700' },
  rowDrop: { ...type.small, color: colour.danger, fontWeight: '700' },
  add: {
    borderWidth: 1, borderColor: colour.line, borderStyle: 'dashed', borderRadius: radius.md,
    paddingVertical: 13, alignItems: 'center', backgroundColor: colour.surface,
  },
  addText: { ...type.small, color: colour.brand, fontWeight: '700' },
});
