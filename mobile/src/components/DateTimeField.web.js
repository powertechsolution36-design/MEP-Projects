/*
 * The web stand-in for DateTimeField.
 *
 * @react-native-community/datetimepicker is an Android/iOS native
 * dialog with no web build, and the web export is how these screens
 * get looked at before a build is spent. So on web the same two
 * fields fall back to the browser's own <input type="date"> and
 * <input type="time">, which produce exactly the same strings the
 * native pickers do -- 'YYYY-MM-DD' and 'HH:MM'.
 *
 * Nothing in this file ships to the phone. Metro picks the .web.js
 * only for the web platform.
 */
import { View, Text, StyleSheet } from 'react-native';
import { colour, radius, type } from '../theme';

export { toDateString, toTimeString, showDate, showTime } from './DateTimeField';

function Native({ kind, value, onChange }) {
  /* react-native-web renders an unknown tag straight through, so the
     browser's own picker is reachable without pulling in a shim. */
  const Input = 'input';
  return (
    <Input
      type={kind}
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      style={{
        flex: 1, border: 'none', outline: 'none', background: 'transparent',
        font: 'inherit', fontSize: 15, color: colour.text,
      }}
    />
  );
}

function Shell({ label, hint, kind, value, onChange }) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.box}>
        <Native kind={kind} value={value} onChange={onChange} />
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function DateField({ label, value, onChange, hint }) {
  return <Shell label={label} hint={hint} kind="date" value={value} onChange={onChange} />;
}

export function TimeField({ label, value, onChange, hint }) {
  return <Shell label={label} hint={hint} kind="time" value={value} onChange={onChange} />;
}

const styles = StyleSheet.create({
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  hint: { ...type.tiny, color: colour.muted },
  box: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12, minHeight: 46,
  },
});
