/*
 * Home: what needs you, not a wall of numbers.
 *
 * The server decides what each role may see, so the phone does not
 * re-implement any of it. It only lays the figures out two to a row and
 * puts the ones that need action today in red.
 *
 * There is no single dashboard endpoint. The web app has four, and a
 * role that asks the wrong one is refused outright -- which is why the
 * storekeeper, the two engineer roles and the super admin used to land
 * on "This dashboard is not available for your role":
 *
 *   admin, sales, the three PMs, service manager, finance
 *                              -> /api/dashboard
 *   inventory                  -> /api/inventory/dashboard
 *   engineer, service_eng      -> their own assigned work, which is three
 *                                 own-scoped lists rather than an endpoint
 *   super                      -> /api/companies/platform/usage
 *
 * Each source below returns the same shape -- KPIs plus optional lists --
 * so the screen underneath stays one screen.
 */
import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, Pressable, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { api } from '../api/client';
import { readCache, writeCache, ago } from '../api/cache';
import { useAuth } from '../auth/AuthContext';
import Loading from '../components/Loading';
import { colour, radius, type, shadow } from '../theme';

/* The figures worth showing in red: the ones that mean somebody has to
   do something today. */
const ALERT = [
  'PM Due / Overdue', 'Open Service Calls', 'Delayed Projects', 'Pending Payments',
  'Lost Enquiries', 'Low Stock', 'Out of Stock', 'Return Requests', 'Outstanding',
  'Overdue Points', 'My Service Jobs',
];

function money(n) {
  const v = Number(n) || 0;
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString('en-IN')}`;
}

const num = (n) => Number(n) || 0;
const sum = (rows, k) => rows.reduce((t, r) => t + num(r[k]), 0);

/* ---- the four sources ------------------------------------------- */

async function companyDashboard() {
  const res = await api.get('/api/dashboard');
  const d = res.dashboard || res;
  return { kpis: d.kpis || [], lists: [] };
}

async function inventoryDashboard() {
  const res = await api.get('/api/inventory/dashboard');
  const d = res.dashboard || res;
  const low = d.lowStockList || [];
  return {
    kpis: [
      { label: 'Items', value: num(d.totalItems) },
      { label: 'Stock Value', value: num(d.stockValue), money: true },
      { label: 'Low Stock', value: num(d.lowStock) },
      { label: 'Out of Stock', value: num(d.outOfStock) },
      { label: 'With Staff', value: num(d.materialWithStaff) },
      { label: 'Return Requests', value: num(d.returnRequests) },
    ],
    lists: low.length ? [{
      title: 'Running low',
      to: { key: 'stock', label: 'Stock' },
      rows: low.slice(0, 8).map((i) => ({
        key: String(i.id),
        name: i.name || i.code,
        note: [i.code, i.category].filter(Boolean).join(' · '),
        right: `${num(i.inStock)} ${i.unit || ''}`.trim(),
        alert: num(i.inStock) <= 0,
      })),
    }] : [],
  };
}

/* The engineer roles have no dashboard endpoint: the web app builds this
   screen out of the three lists the server already scopes to them -- the
   projects they are assigned to, the service calls assigned to them, and
   their own daily tasks. A role that cannot reach one of them (an
   engineer has no service calls of their own) just contributes nothing
   rather than failing the whole screen. */
async function myWorkDashboard(userId) {
  const safe = async (path, key) => {
    try {
      const r = await api.get(path);
      return (r && (r[key] || r.rows)) || [];
    } catch { return []; }
  };
  const [allProjects, calls, issues] = await Promise.all([
    safe('/api/projects', 'projects'),
    safe('/api/service-calls/mine', 'serviceCalls'),
    safe('/api/inventory/my-material', 'issues'),
  ]);
  /* Same two filters the web app applies: projects assigned to me and not
     finished, and material still out with me. */
  const me = String(userId || '');
  const projects = allProjects.filter((p) =>
    (p.assignedEngineerIds || []).map(String).includes(me) && p.status !== 'Completed');
  const material = issues.filter((x) => (Number(x.balance) || 0) > 0);
  const today = new Date().toISOString().slice(0, 10);

  return {
    kpis: [
      { label: 'My Projects', value: projects.length },
      { label: 'My Service Calls', value: calls.length },
    ],
    lists: [
      {
        title: 'My assigned projects',
        to: { key: 'projects', label: 'My Projects' },
        empty: 'No active projects assigned.',
        rows: projects.map((p) => {
          const list = p.checklist || [];
          const ups = p.executionUpdates || [];
          const last = ups[ups.length - 1];
          const next = last && last.nextActionDate ? String(last.nextActionDate).slice(0, 10) : '';
          return {
            key: String(p.id),
            name: p.name || 'Project',
            note: [p.division, p.stage, last && last.nextAction].filter(Boolean).join(' · '),
            right: list.length ? `${list.filter((c) => c.done).length}/${list.length}` : '',
            alert: Boolean(next && next <= today),
          };
        }),
      },
      {
        title: 'My service calls / PM jobs',
        to: { key: 'myservice', label: 'My Service Jobs' },
        empty: 'No open service calls assigned.',
        rows: calls.map((c) => ({
          key: String(c.id),
          name: c.customer || 'Service call',
          note: [c.complaintNumber ? `PSC-${c.complaintNumber}` : null, c.type, c.site].filter(Boolean).join(' · '),
          right: c.status || '',
          alert: c.status !== 'Completed',
        })),
      },
      {
        title: 'My material',
        to: { key: 'mymaterial', label: 'My Material' },
        empty: 'No returnable material pending with you.',
        rows: material.map((x) => ({
          key: String(x.id),
          name: x.itemName || 'Item',
          note: [x.site, x.date ? String(x.date).slice(0, 10) : null].filter(Boolean).join(' · '),
          right: `${Number(x.balance) || 0} ${x.unit || ''}`.trim(),
          alert: true,
        })),
      },
    ],
  };
}

/* The super admin has no company of their own, so every figure is the
   platform total across the companies on the plan. */
async function platformDashboard() {
  const res = await api.get('/api/companies/platform/usage');
  const rows = (res && (res.usage || res.rows)) || [];
  return {
    kpis: [
      { label: 'Companies', value: rows.length },
      { label: 'Users', value: sum(rows, 'users') },
      { label: 'Enquiries', value: sum(rows, 'enq') },
      { label: 'Sales Orders', value: sum(rows, 'sos') },
      { label: 'Ongoing Projects', value: sum(rows, 'ongoing') },
      { label: 'Open Service Calls', value: sum(rows, 'svcOpen') },
      { label: 'AMC Contracts', value: sum(rows, 'amc') },
      { label: 'Billed', value: sum(rows, 'billed'), money: true },
      { label: 'Collected', value: sum(rows, 'coll'), money: true },
      { label: 'Outstanding', value: sum(rows, 'out'), money: true },
    ],
    lists: rows.length ? [{
      title: 'By company',
      to: { key: 'companies', label: 'Companies' },
      rows: rows.map((r) => ({
        key: String(r.companyId),
        name: r.companyName || r.name || String(r.companyId),
        note: `${num(r.users)} users · ${num(r.ongoing)} ongoing`,
        right: money(num(r.out)),
        alert: num(r.out) > 0,
      })),
    }] : [],
  };
}

function sourceFor(role, userId) {
  if (role === 'inventory') return { key: 'dash-inventory', load: inventoryDashboard };
  if (role === 'engineer' || role === 'service_eng') return { key: 'dash-mywork', load: () => myWorkDashboard(userId) };
  if (role === 'super') return { key: 'dash-platform', load: platformDashboard };
  return { key: 'dashboard', load: companyDashboard };
}

export default function HomeScreen() {
  const { user } = useAuth();
  const navigation = useNavigation();
  const role = (user && user.role) || '';
  const source = sourceFor(role, user && user.id);

  const [dash, setDash] = useState(null);
  const [at, setAt] = useState(null);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (quiet) => {
    if (!quiet) setLoading(true);
    try {
      const d = await source.load();
      setDash(d); setAt(Date.now()); setStale(false); setError('');
      writeCache(source.key, d);
    } catch (err) {
      /* No signal: show the last copy and say how old it is. Never
         pretend it is live. */
      const cached = await readCache(source.key);
      if (cached) { setDash(cached.data); setAt(cached.at); setStale(true); setError(''); }
      else setError(err.message);
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, [source.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  if (loading && !dash) return <Loading label="Loading your day" />;

  const kpis = (dash && dash.kpis) || [];
  const lists = (dash && dash.lists) || [];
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

      {lists.map((l) => {
        /* A row is the way in to the record, exactly as it is on the
           website: tapping one opens the screen that can act on it. */
        const open = l.to ? () => navigation.navigate('Screen', { key: l.to.key, label: l.to.label }) : null;
        return (
          <View key={l.title} style={styles.card}>
            <Pressable onPress={open || undefined} disabled={!open}>
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>{l.title}</Text>
                {open ? <Text style={styles.cardOpen}>Open</Text> : null}
              </View>
            </Pressable>
            {l.rows.length === 0 ? (
              <Text style={styles.rowNote}>{l.empty || 'Nothing here yet.'}</Text>
            ) : l.rows.map((r, i) => (
              <Pressable
                key={r.key}
                onPress={open || undefined}
                disabled={!open}
                style={({ pressed }) => [styles.row, i === 0 && { borderTopWidth: 0 }, pressed && open && { opacity: 0.6 }]}
              >
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.rowName} numberOfLines={2}>{r.name}</Text>
                  {r.note ? <Text style={styles.rowNote} numberOfLines={1}>{r.note}</Text> : null}
                </View>
                {r.right ? (
                  <Text style={[styles.rowRight, r.alert && { color: colour.brand }]}>{r.right}</Text>
                ) : null}
                {open ? <Text style={styles.chev}>›</Text> : null}
              </Pressable>
            ))}
          </View>
        );
      })}

      {kpis.length === 0 && lists.length === 0 ? (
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
  cardHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4 },
  cardTitle: { ...type.title, fontSize: 15, color: colour.text },
  cardOpen: { ...type.tiny, color: colour.brand, fontWeight: '700' },
  chev: { ...type.body, color: colour.muted, marginLeft: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colour.line },
  rowName: { ...type.body, color: colour.text },
  rowNote: { ...type.tiny, color: colour.muted, marginTop: 2 },
  rowRight: { ...type.small, color: colour.muted, fontWeight: '700' },
  emptyTitle: { ...type.title, fontSize: 15, color: colour.text, marginBottom: 6 },
  emptyBody: { ...type.body, color: colour.muted, lineHeight: 20 },
});
