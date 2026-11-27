/*
 * Reports -- the CSV exports, with the same role rules as the web app:
 * each export is offered only to the logins the server will serve it
 * to, so nobody taps a button that is going to be refused.
 *
 * A phone cannot usefully open a CSV, so each one is shared out --
 * mail it, WhatsApp it, drop it in Drive -- which is what people do
 * with these anyway.
 */
import { useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Share, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { baseUrl } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Banner } from '../components/ui';
import { colour, radius, type } from '../theme';

/* Straight from the web app's Reports page -- same lists, same roles. */
const EXPORTS = [
  { group: 'Sales', items: [
    { label: 'Enquiries', path: '/api/enquiries/export.csv', roles: ['admin', 'sales'] },
    { label: 'Sales orders', path: '/api/sales-orders/export.csv', roles: ['admin', 'sales', 'hvac_pm', 'solar_pm', 'mep_pm', 'finance'] },
  ] },
  { group: 'Projects', items: [
    { label: 'Projects', path: '/api/projects/export.csv', roles: ['admin', 'hvac_pm', 'solar_pm', 'mep_pm'] },
  ] },
  { group: 'Service', items: [
    { label: 'Service calls', path: '/api/service-calls/export.csv', roles: ['admin', 'service_mgr'] },
    { label: 'AMC contracts', path: '/api/contracts/export.csv', roles: ['admin', 'service_mgr'] },
  ] },
  { group: 'Money', items: [
    { label: 'Pending payments', path: '/api/payments/export/pending.csv', roles: ['admin', 'finance'] },
    { label: 'Receipts', path: '/api/payments/export/receipts.csv', roles: ['admin', 'finance'] },
  ] },
  { group: 'Inventory', items: [
    { label: 'Stock', path: '/api/inventory/reports/stock.csv', roles: ['admin', 'inventory'] },
    { label: 'Issued material', path: '/api/inventory/reports/issued.csv', roles: ['admin', 'inventory'] },
    { label: 'Material returns', path: '/api/inventory/reports/returns.csv', roles: ['admin', 'inventory'] },
    { label: 'Inventory transactions', path: '/api/inventory/reports/transactions.csv', roles: ['admin', 'inventory'] },
    { label: 'My material', path: '/api/inventory/reports/my-material.csv', roles: ['admin', 'inventory', 'engineer', 'service_eng'] },
  ] },
];

export default function ReportsScreen() {
  const { role, token } = useAuth();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const groups = EXPORTS
    .map((g) => ({ ...g, items: g.items.filter((i) => i.roles.includes(role)) }))
    .filter((g) => g.items.length);

  const take = async (item) => {
    setErr(''); setNote(''); setBusy(item.path);
    try {
      const name = item.path.split('/').pop();
      const to = `${FileSystem.cacheDirectory}${name}`;
      const res = await FileSystem.downloadAsync(baseUrl + item.path, to, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.status !== 200) throw new Error(`The server answered ${res.status}.`);
      if (Platform.OS === 'web') {
        setNote(`${item.label} downloaded.`);
      } else {
        await Share.share({ url: res.uri, title: `${item.label} CSV` });
      }
    } catch (e) {
      setErr((e && e.message) || 'Could not fetch that export.');
    } finally { setBusy(''); }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 8 }}>
      <Text style={styles.lead}>
        Each export is a CSV. Tap one and it is fetched, then handed to whatever
        you want to send it with.
      </Text>

      {err ? <Banner text={err} tone="danger" /> : null}
      {note ? <Banner text={note} /> : null}

      {groups.map((g) => (
        <View key={g.group}>
          <Text style={styles.heading}>{g.group.toUpperCase()}</Text>
          <View style={styles.block}>
            {g.items.map((i, n) => (
              <Pressable
                key={i.path}
                onPress={() => take(i)}
                disabled={!!busy}
                style={({ pressed }) => [styles.item, n && styles.divider, pressed && { opacity: 0.6 }]}
              >
                <Text style={styles.itemText}>{i.label}</Text>
                <Text style={styles.itemHint}>{busy === i.path ? 'Fetching…' : 'CSV'}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}

      {!groups.length ? (
        <Banner text="Your login has no exports of its own." />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.bg },
  lead: { ...type.small, color: colour.muted, lineHeight: 19 },
  heading: {
    ...type.small, color: colour.muted, fontWeight: '700', marginTop: 14, marginBottom: 6,
    letterSpacing: 0.6,
  },
  block: { backgroundColor: colour.surface, borderRadius: radius.md, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 14 },
  divider: { borderTopWidth: 1, borderTopColor: colour.lineSoft },
  itemText: { ...type.body, color: colour.text },
  itemHint: { ...type.tiny, color: colour.muted, fontWeight: '700' },
});
