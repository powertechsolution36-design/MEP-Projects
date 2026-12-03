/*
 * The small pieces every screen is built from. One place, so the phone
 * stays consistent and a screen is a short file.
 */
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet } from 'react-native';
import { colour, radius, type, shadow } from '../theme';

export function Card({ children, style, onPress }) {
  const Box = onPress ? Pressable : View;
  return (
    <Box
      onPress={onPress}
      /* A plain View ignores a function style -- only Pressable calls it --
         so a Card with nothing to tap would lose its background. */
      style={onPress
        ? ({ pressed } = {}) => [styles.card, shadow.card, pressed && styles.pressed, style]
        : [styles.card, shadow.card, style]}
    >
      {children}
    </Box>
  );
}

export function Pill({ label, tone = 'muted' }) {
  const t = {
    ok: [colour.okTint, colour.ok],
    warn: [colour.warnTint, colour.warn],
    danger: [colour.dangerTint, colour.danger],
    brand: [colour.brandTint, colour.brand],
    muted: [colour.sunken, colour.muted],
  }[tone] || [colour.sunken, colour.muted];
  return (
    <View style={[styles.pill, { backgroundColor: t[0] }]}>
      <Text style={[styles.pillText, { color: t[1] }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

/** A row of choices that scrolls sideways when there are too many. */
export function Chips({ options, value, onChange, style }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.chipRow, style]}
      keyboardShouldPersistTaps="handled"
    >
      {options.map((o) => {
        const key = typeof o === 'string' ? o : o.key;
        const label = typeof o === 'string' ? o : o.label;
        const count = typeof o === 'string' ? undefined : o.count;
        const on = key === value;
        return (
          <Pressable
            key={key}
            onPress={() => onChange(key)}
            style={[styles.chip, on && styles.chipOn]}
          >
            <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>
              {label}{count === undefined ? '' : `  ${count}`}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** The big equal-width choice, for two to four options (the divisions). */
export function Segments({ options, value, onChange }) {
  return (
    <View style={styles.segWrap}>
      {options.map((o) => {
        const key = typeof o === 'string' ? o : o.key;
        const label = typeof o === 'string' ? o : o.label;
        const on = key === value;
        return (
          <Pressable key={key} onPress={() => onChange(key)} style={[styles.seg, on && styles.segOn]}>
            <Text style={[styles.segText, on && styles.segTextOn]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Search({ value, onChange, placeholder = 'Search' }) {
  return (
    <View style={styles.search}>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colour.muted}
        style={styles.searchInput}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      {value ? (
        <Pressable onPress={() => onChange('')} hitSlop={10} style={styles.clear}>
          <Text style={styles.clearText}>✕</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Empty({ title, note }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {note ? <Text style={styles.emptyNote}>{note}</Text> : null}
    </View>
  );
}

export function Banner({ text, tone = 'warn' }) {
  const bg = tone === 'danger' ? colour.dangerTint : colour.warnTint;
  const fg = tone === 'danger' ? colour.danger : colour.warn;
  return (
    <View style={[styles.banner, { backgroundColor: bg }]}>
      <Text style={[styles.bannerText, { color: fg }]}>{text}</Text>
    </View>
  );
}

export function Button({ label, onPress, tone = 'brand', disabled }) {
  const brand = tone === 'brand';
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      style={({ pressed }) => [
        styles.btn,
        brand ? styles.btnBrand : styles.btnPlain,
        pressed && !disabled && styles.pressed,
        disabled && { opacity: 0.5 },
      ]}
    >
      <Text style={[styles.btnText, brand ? { color: colour.onInk } : { color: colour.text }]}>{label}</Text>
    </Pressable>
  );
}

/** label / value line, the shape most detail panes are made of. */
export function Row({ label, value, strong, onPress }) {
  /* A row that opens something -- a quotation on a lead, say -- is a
     Pressable with a chevron, so it reads as a way in rather than a fact. */
  const Box = onPress ? Pressable : View;
  return (
    <Box onPress={onPress} style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, strong && { fontWeight: '700' }]} numberOfLines={2}>{value}</Text>
      {onPress ? <Text style={styles.rowGo}>›</Text> : null}
    </Box>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colour.surface, borderRadius: radius.md, padding: 14 },
  rowGo: { ...type.body, color: colour.muted, marginLeft: 6 },
  pressed: { opacity: 0.72 },

  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.pill, alignSelf: 'flex-start' },
  pillText: { ...type.tiny, fontWeight: '700' },

  chipRow: { gap: 8, paddingHorizontal: 16, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 13, paddingVertical: 8, borderRadius: radius.pill,
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
  },
  chipOn: { backgroundColor: colour.ink, borderColor: colour.ink },
  chipText: { ...type.small, color: colour.muted, fontWeight: '600' },
  chipTextOn: { color: colour.onInk },

  segWrap: {
    flexDirection: 'row', backgroundColor: colour.surface, borderRadius: radius.md,
    borderWidth: 1, borderColor: colour.line, padding: 3, marginHorizontal: 16, gap: 3,
  },
  seg: { flex: 1, paddingVertical: 9, borderRadius: radius.sm, alignItems: 'center' },
  segOn: { backgroundColor: colour.brand },
  segText: { ...type.body, color: colour.muted, fontWeight: '700' },
  segTextOn: { color: colour.onInk },

  search: {
    marginHorizontal: 16, backgroundColor: colour.surface, borderRadius: radius.md,
    borderWidth: 1, borderColor: colour.line, flexDirection: 'row', alignItems: 'center',
  },
  searchInput: { flex: 1, paddingHorizontal: 13, paddingVertical: 10, ...type.body, color: colour.text },
  clear: { paddingHorizontal: 12 },
  clearText: { color: colour.muted, fontSize: 13 },

  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 32, gap: 6 },
  emptyTitle: { ...type.title, color: colour.text, textAlign: 'center' },
  emptyNote: { ...type.small, color: colour.muted, textAlign: 'center', lineHeight: 19 },

  banner: { marginHorizontal: 16, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 8 },
  bannerText: { ...type.small, fontWeight: '600' },

  btn: { paddingVertical: 13, borderRadius: radius.md, alignItems: 'center' },
  btnBrand: { backgroundColor: colour.brand },
  btnPlain: { backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line },
  btnText: { ...type.body, fontWeight: '700' },

  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 9 },
  rowLabel: { ...type.small, color: colour.muted },
  rowValue: { ...type.small, color: colour.text, flexShrink: 1, textAlign: 'right' },
});
