/*
 * Home: what needs you, not a wall of numbers.
 *
 * The server already decides what each role may see -- /api/dashboard
 * returns that role's own KPIs -- so the phone does not re-implement
 * any of it. It just lays them out two to a row and puts the ones that
 * need action in red.
 */
import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { readCache, writeCache, ago } from '../api/cache';
import { useAuth } from '../auth/AuthContext';
import Loading from '../components/Loading';
import { colour, radius, type, shadow } from '../theme';

/* The figures worth showing in red: the ones that mean somebody has to
   do something today. */
const ALERT = ['PM Due / Overdue', 'Open Service Calls', 'Delayed Projects', 'Pending Payments', 'Lost Enquiries'];

function money(n) {
  const v = Number(n) || 0;
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString('en-IN')}`;
}

export default function HomeScreen() {
  const { user } = useAuth();
  const [dash, setDash] = useState(null);
  const [at, setAt] = useState(null);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (quiet) => {
    if (!quiet) setLoading(true);
    try {
      const res = await api.get('/api/dashboard');
      const d = res.dashboard || res;
      setDash(d); setAt(Date.now()); setStale(false); setError('');
      writeCache('dashboard', d);
    } catch (err) {
      /* No signal: show the last copy and say how old it is. Never
         pretend it is live. */
      const cached = await readCache('dashboard');
      if (cached) { setDash(cached.data); setAt(cached.at); setStale(true); setError(''); }
      else setError(err.message);
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading && !dash) return <Loading label="Loading your day" />;

  const kpis = (dash && dash.kpis) || [];
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colour.bg }}
      contentContainerStyle={styles.pad}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} tintColor={colour.brand} />
      }
    >
      <Text style={styles.screen}>{greet}{user && user.name ? `, ${String(user.name).split(' ')[0]}` : ''}</Text>
      <Text style={styles.sub}>
        {stale ? `Offline — showing ${ago(at)}` : at ? `Updated ${ago(at)}` : ''}
      </Text>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <View style={styles.kpis}>
        {kpis.map((k) => (
          <View key={k.label} style={styles.kpi}>
            <Text style={[styles.kpiValue, ALERT.includes(k.label) && Number(k.value) > 0 && { color: colour.brand }]}>
              {k.money ? money(k.value) : String(k.value)}
            </Text>
            <Text style={styles.kpiLabel}>{k.label}</Text>
          </View>
        ))}
      </View>

      {kpis.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.emptyTitle}>Nothing to show yet</Text>
          <Text style={styles.emptyBody}>
            This login has no dashboard figures of its own. Your screens are on the
            tabs below and under More.
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pad: { padding: 16, paddingBottom: 40 },
  screen: { ...type.screen, color: colour.text },
  sub: { ...type.small, color: colour.muted, marginTop: 2, marginBottom: 14, minHeight: 16 },
  error: { ...type.small, color: colour.danger, marginBottom: 10 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpi: { width: '48.4%', backgroundColor: colour.surface, borderRadius: radius.md, padding: 13, ...shadow.card },
  kpiValue: { ...type.kpi, color: colour.text },
  kpiLabel: { ...type.tiny, color: colour.muted, marginTop: 3 },
  card: { backgroundColor: colour.surface, borderRadius: radius.md, padding: 16, marginTop: 14, ...shadow.card },
  emptyTitle: { ...type.title, fontSize: 15, color: colour.text, marginBottom: 6 },
  emptyBody: { ...type.body, color: colour.muted, lineHeight: 20 },
});
