/*
 * A date field and a time field that open the phone's own calendar and
 * clock instead of asking the user to type "2026-12-08" and "10:00" on
 * a keyboard.
 *
 * Owner, 8 Dec 2026: "put calendar and clock everywhere there is date
 * and time."
 *
 * The value going in and coming out is still the plain string the rest
 * of the app and the server already use -- 'YYYY-MM-DD' for a date,
 * 'HH:MM' (24 hour) for a time -- so nothing downstream had to change.
 * An empty string means "not set", and an optional field can be put
 * back to empty with Clear.
 *
 * There is a .web.js beside this file: the picker is an Android/iOS
 * native dialog with no web build, and the web export is how these
 * screens get checked before a build is spent.
 */
import { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import Svg, { Path, Circle } from 'react-native-svg';
import { colour, radius, type } from '../theme';

/* ---------- the two little drawings, same 24 grid as NavIcon ---------- */

function CalendarGlyph({ ink }) {
  return (
    <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
      <Path
        d="M5.4 6.4h13.2a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5.4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1ZM4.4 10.4h15.2M8.6 4.4v4M15.4 4.4v4"
        stroke={ink} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      />
    </Svg>
  );
}

function ClockGlyph({ ink }) {
  return (
    <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="7.4" stroke={ink} strokeWidth="1.7" />
      <Path d="M12 7.8v4.4l3 1.8" stroke={ink} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/* ---------- string <-> Date, without ever going through UTC ---------- */

const pad = (n) => String(n).padStart(2, '0');

export function toDateString(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function toTimeString(d) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* A Date to open the picker on. Today, or 10:00, when nothing is set. */
function seedDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!m) return new Date();
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}
function seedTime(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  const d = new Date();
  d.setHours(m ? Math.min(23, Number(m[1])) : 10, m ? Math.min(59, Number(m[2])) : 0, 0, 0);
  return d;
}

/* How a set value is shown: "Mon, 8 Dec 2026" and "10:00 am" read
   better on a form than the stored string does. */
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function showDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
export function showTime(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return '';
  const h = Number(m[1]);
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

/* ---------- the shared shell ---------- */

function Shell({ label, hint, shown, placeholder, onOpen, onClear, glyph }) {
  const empty = !shown;
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <Pressable style={styles.box} onPress={onOpen} accessibilityRole="button">
        <Text style={[styles.value, empty && styles.placeholder]} numberOfLines={1}>
          {shown || placeholder}
        </Text>
        {!empty && onClear ? (
          <Pressable onPress={onClear} hitSlop={10} style={styles.clear}>
            <Text style={styles.clearText}>Clear</Text>
          </Pressable>
        ) : null}
        {glyph}
      </Pressable>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/* ---------- the two fields ---------- */

export function DateField({ label, value, onChange, placeholder = 'Pick a date', hint, clearable = true }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Shell
        label={label}
        hint={hint}
        shown={showDate(value)}
        placeholder={placeholder}
        onOpen={() => setOpen(true)}
        onClear={clearable ? () => onChange('') : null}
        glyph={<CalendarGlyph ink={colour.muted} />}
      />
      {open ? (
        <DateTimePicker
          mode="date"
          display="calendar"
          value={seedDate(value)}
          onChange={(event, picked) => {
            setOpen(false);
            if (event.type === 'dismissed' || !picked) return;
            onChange(toDateString(picked));
          }}
        />
      ) : null}
    </>
  );
}

export function TimeField({ label, value, onChange, placeholder = 'Pick a time', hint, clearable = true }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Shell
        label={label}
        hint={hint}
        shown={showTime(value)}
        placeholder={placeholder}
        onOpen={() => setOpen(true)}
        onClear={clearable ? () => onChange('') : null}
        glyph={<ClockGlyph ink={colour.muted} />}
      />
      {open ? (
        <DateTimePicker
          mode="time"
          display="clock"
          is24Hour
          value={seedTime(value)}
          onChange={(event, picked) => {
            setOpen(false);
            if (event.type === 'dismissed' || !picked) return;
            onChange(toTimeString(picked));
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  hint: { ...type.tiny, color: colour.muted },
  box: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12, minHeight: 46,
  },
  value: { ...type.body, color: colour.text, flex: 1 },
  placeholder: { color: colour.muted },
  clear: { paddingHorizontal: 6, paddingVertical: 2 },
  clearText: { ...type.tiny, color: colour.brand, fontWeight: '700' },
});
