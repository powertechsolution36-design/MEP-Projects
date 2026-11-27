/*
 * Everything that is not a tab, in the web app's own order, plus the
 * account block. The grid is built from the generated menu, so a change
 * on the website turns up here without anybody editing this file.
 */
import { View, Text, ScrollView, Pressable, StyleSheet, Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../auth/AuthContext';
import { menuForRole, ROLE_LABELS } from '../nav/menu.generated';
import { tabKeys } from '../nav/placement';
import NavIcon from '../components/NavIcon';
import { colour, radius, type, shadow } from '../theme';

/* Which drawn icon suits which menu item. Anything unlisted gets a
   neutral one rather than nothing. */
const ICON = {
  enquiries: 'list', won: 'tick', lost: 'list', sos: 'money', soclosing: 'tick',
  payments: 'money', challans: 'truck', invissue: 'out', invreturn: 'out',
  invtransfer: 'refresh', invhistory: 'list', invcats: 'box', stock: 'box',
  dailyTasks: 'tick', checklists: 'tick', users: 'user', customerLogins: 'user',
  companyprofile: 'bank', clients: 'user', projects: 'layers', service: 'wrench',
  pmlist: 'refresh', quotations: 'list', myservice: 'wrench', mymaterial: 'box',
  dash: 'home', companies: 'bank', usage: 'chart', revenue: 'money',
  expiring: 'clock', locations: 'bank', reports: 'chart', subscriptions: 'money',
};

export default function MoreScreen() {
  const { user, role, signOut } = useAuth();
  const nav = useNavigation();
  const onTabs = tabKeys(role);
  const rest = menuForRole(role).filter((m) => !onTabs.includes(m.key));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colour.bg }} contentContainerStyle={styles.pad}>
      <Text style={styles.screen}>More</Text>
      <Text style={styles.sub}>Everything else your login can reach</Text>

      <View style={styles.grid}>
        {rest.map((m) => (
          <Pressable
            key={m.key}
            style={({ pressed }) => [styles.tile, pressed && { opacity: 0.7 }]}
            onPress={() => nav.navigate('Screen', { key: m.key, label: m.label, path: m.path })}
          >
            <NavIcon name={ICON[m.key] || 'list'} colour={colour.text} size={22} />
            <Text style={styles.tileText} numberOfLines={2}>{m.label}</Text>
          </Pressable>
        ))}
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
  pad: { padding: 16, paddingBottom: 40 },
  screen: { ...type.screen, color: colour.text },
  sub: { ...type.small, color: colour.muted, marginTop: 2, marginBottom: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    width: '31.5%', backgroundColor: colour.surface, borderRadius: radius.md,
    paddingVertical: 14, paddingHorizontal: 8, alignItems: 'center', gap: 6, ...shadow.card,
  },
  tileText: { ...type.tiny, color: colour.text, textAlign: 'center' },
  section: { ...type.small, color: colour.muted, textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 22, marginBottom: 8 },
  card: { backgroundColor: colour.surface, borderRadius: radius.md, paddingHorizontal: 13, ...shadow.card },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#f0f2f5' },
  rowLabel: { ...type.body, color: colour.muted },
  rowValue: { ...type.body, color: colour.text, fontWeight: '600' },
  signOut: { marginTop: 18, borderWidth: 1, borderColor: colour.line, borderRadius: radius.sm, paddingVertical: 12, alignItems: 'center' },
  signOutText: { ...type.body, color: colour.brand, fontWeight: '600' },
});
