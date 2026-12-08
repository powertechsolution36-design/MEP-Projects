/*
 * Everything that is not a tab, grouped the way the work actually
 * splits up, plus the account block. The groups below are a display
 * order only -- the items themselves still come from the generated
 * menu, so a change on the website turns up here without anybody
 * editing this file. Anything the website adds that is not named in a
 * group lands in "Anything else" rather than disappearing.
 */
import { useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Alert, useWindowDimensions } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../auth/AuthContext';
import { menuForRole, ROLE_LABELS } from '../nav/menu.generated';
import { tabKeys } from '../nav/placement';
import NavIcon from '../components/NavIcon';
import { colour, radius, type, shadow } from '../theme';
import * as push from '../lib/push';

/* Which drawn icon suits which menu item. No two items inside the same
   group share one, which is the whole point -- four identical ticks in
   a row told nobody which tile was which. */
const ICON = {
  // Sales
  enquiries: 'list', quotations: 'rupee', items: 'tag', won: 'trophy',
  lost: 'cross', sos: 'doc', soclosing: 'tick',
  // Work
  projects: 'layers', service: 'wrench', myservice: 'user', pmlist: 'refresh',
  checklists: 'tick', dailyTasks: 'clock', challans: 'truck',
  // Stock
  stock: 'box', invcats: 'tag', invissue: 'out', invreturn: 'in',
  invtransfer: 'refresh', invhistory: 'clock', mymaterial: 'layers',
  // Money
  payments: 'money',
  // Company
  clients: 'bank', users: 'people', customerLogins: 'user',
  companyprofile: 'home', reports: 'chart',
  // Platform (super admin)
  dash: 'home', companies: 'bank', usage: 'chart', revenue: 'rupee',
  expiring: 'clock', locations: 'layers', subscriptions: 'refresh',
};

/* Display order. A key may appear once only. */
const GROUPS = [
  { title: 'Sales', keys: ['enquiries', 'quotations', 'items', 'won', 'lost', 'sos', 'soclosing'] },
  { title: 'Work', keys: ['projects', 'service', 'myservice', 'pmlist', 'dailyTasks', 'checklists', 'challans'] },
  { title: 'Stock', keys: ['stock', 'invcats', 'invissue', 'invreturn', 'invtransfer', 'invhistory', 'mymaterial'] },
  { title: 'Money', keys: ['payments'] },
  { title: 'Company', keys: ['clients', 'users', 'customerLogins', 'companyprofile', 'reports'] },
  { title: 'Platform', keys: ['dash', 'companies', 'usage', 'revenue', 'subscriptions', 'expiring', 'locations'] },
];

/* Three to a row, worked out from the real screen width so the third
   tile cannot be bumped onto its own line by a rounding error. */
const PAD = 16;
const GAP = 10;

export default function MoreScreen() {
  const { user, role, signOut } = useAuth();
  const nav = useNavigation();
  const { width } = useWindowDimensions();
  const tileWidth = Math.floor((width - PAD * 2 - GAP * 2) / 3);

  const onTabs = tabKeys(role);
  const rest = menuForRole(role).filter((m) => !onTabs.includes(m.key));
  const byKey = Object.fromEntries(rest.map((m) => [m.key, m]));
  const placed = new Set();

  const sections = [];
  GROUPS.forEach((g) => {
    const items = g.keys.filter((k) => byKey[k]).map((k) => { placed.add(k); return byKey[k]; });
    if (items.length) sections.push({ title: g.title, items });
  });
  const leftOver = rest.filter((m) => !placed.has(m.key));
  if (leftOver.length) sections.push({ title: 'Anything else', items: leftOver });

  const open = (m) => nav.navigate('Screen', { key: m.key, label: m.label, path: m.path });

  const [test, setTest] = useState('');
  const [testing, setTesting] = useState(false);
  const on = push.status().ok;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colour.bg }} contentContainerStyle={styles.pad}>
      <Text style={styles.screen}>More</Text>
      <Text style={styles.sub}>Everything else your login can reach</Text>

      {sections.map((s, i) => (
        <View key={s.title}>
          <Text style={[styles.section, i === 0 && { marginTop: 4 }]}>{s.title}</Text>
          <View style={styles.grid}>
            {s.items.map((m) => (
              <Pressable
                key={m.key}
                style={({ pressed }) => [styles.tile, { width: tileWidth }, pressed && { opacity: 0.7 }]}
                onPress={() => open(m)}
              >
                <NavIcon name={ICON[m.key] || 'dots'} colour={colour.text} size={22} />
                <Text style={styles.tileText} numberOfLines={2}>{m.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}

      {/*
        * Owner, 8 Dec 2026: "still don't receive notification in the
        * mobile app."
        *
        * Everything in lib/push.js is deliberately silent so that a
        * phone with notifications switched off can still sign in. The
        * cost was that nobody could see why nothing arrived. This says
        * it plainly, and the button sends one so the whole chain --
        * phone, Expo, Android -- either works or says what stopped it.
        */}
      <Text style={styles.section}>Notifications</Text>
      <View style={styles.card}>
        <Row label="Status" value={on ? 'On' : 'Off'} />
        <View style={styles.noteRow}>
          <Text style={styles.note}>{test || push.statusText()}</Text>
        </View>
        <Pressable
          style={({ pressed }) => [styles.testBtn, pressed && { opacity: 0.7 }]}
          disabled={testing}
          onPress={async () => {
            setTesting(true); setTest('Sending…');
            const r = await push.sendTest();
            setTest(r.detail);
            setTesting(false);
          }}
        >
          <Text style={styles.testText}>{testing ? 'Sending…' : 'Send a test notification'}</Text>
        </Pressable>
      </View>

      <Text style={styles.section}>Account</Text>
      <View style={styles.card}>
        <Row label="Signed in as" value={(user && user.name) || '—'} />
        <Row label="Role" value={ROLE_LABELS[role] || role || '—'} />
        <Row label="Screens on this login" value={String(menuForRole(role).length)} last />
      </View>

      <Pressable
        style={({ pressed }) => [styles.signOut, pressed && { opacity: 0.8 }]}
        onPress={() => Alert.alert('Sign out', 'Sign out of this phone?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Sign out', style: 'destructive', onPress: signOut },
        ])}
      >
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

function Row({ label, value, last }) {
  return (
    <View style={[styles.row, last && { borderBottomWidth: 0 }]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { padding: PAD, paddingBottom: 40 },
  screen: { ...type.screen, color: colour.text },
  sub: { ...type.small, color: colour.muted, marginTop: 2, marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  tile: {
    backgroundColor: colour.surface, borderRadius: radius.md,
    paddingVertical: 14, paddingHorizontal: 6, alignItems: 'center', gap: 6, ...shadow.card,
  },
  tileText: { ...type.tiny, color: colour.text, textAlign: 'center' },
  section: { ...type.small, color: colour.muted, textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 20, marginBottom: 8 },
  card: { backgroundColor: colour.surface, borderRadius: radius.md, paddingHorizontal: 13, ...shadow.card },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#f0f2f5' },
  rowLabel: { ...type.body, color: colour.muted },
  rowValue: { ...type.body, color: colour.text, fontWeight: '600' },
  signOut: { marginTop: 18, borderWidth: 1, borderColor: colour.line, borderRadius: radius.sm, paddingVertical: 12, alignItems: 'center' },
  noteRow: { paddingHorizontal: 14, paddingBottom: 12 },
  note: { ...type.tiny, color: colour.muted, lineHeight: 17 },
  testBtn: {
    borderTopWidth: 1, borderTopColor: colour.line,
    paddingVertical: 13, alignItems: 'center',
  },
  testText: { ...type.small, color: colour.brand, fontWeight: '700' },

  signOutText: { ...type.body, color: colour.brand, fontWeight: '600' },
});
