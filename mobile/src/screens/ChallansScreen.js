/*
 * Delivery Challans -- the register, newest first, with what is still
 * out on a returnable line. Reading only on the phone for now: a
 * challan is raised against a project, which is a longer form that
 * belongs on the website.
 */
import { useCallback, useEffect, useState } from 'react';
import { View, Text, FlatList, RefreshControl, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { readCache, writeCache, ago } from '../api/cache';
import Loading from '../components/Loading';
import { Card, Pill, Banner, Empty, Search } from '../components/ui';
import { colour, type } from '../theme';
import { useSort, modesFor, sortRows } from '../components/sort';
import { SortControl } from '../components/SortControl';

function when(d) {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function ChallansScreen() {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState('');
  const [error, setError] = useState('');
  const [q, setQ] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const r = await api.get('/api/projects/delivery-challans/all');
      const rows = (r && (r.challans || r.deliveryChallans)) || [];
      setList(rows); setStale(''); setError('');
      writeCache('challans', rows);
    } catch (err) {
      const c = await readCache('challans');
      if (c) { setList(c.data || []); setStale(`Offline — showing challans from ${ago(c.at)}`); }
      else setError(err.message || 'Could not load the challan register.');
    } finally {
      if (!quiet) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  /* Sorting, the same orders as every other list -- see
     components/sort.js. This screen draws its own FlatList, so it
     puts the control on its count line itself. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('challans', sortModes);

  /* The hooks are above this guard on purpose: React counts them
     every render, and the first render of this screen is the
     loading one. */
  if (loading) return <Loading label="Loading challans" />;

  const s = q.trim().toLowerCase();
  const shown = !s ? list : list.filter((c) =>
    String(c.challanNumber || '').toLowerCase().includes(s) ||
    String(c.projectName || '').toLowerCase().includes(s) ||
    String(c.clientName || '').toLowerCase().includes(s)
  );


  /* The list draws the sorted copy. */
  const ordered = sortRows(shown, sort, { name: (c) => c.projectName || c.clientName, date: (c) => c.date });

  return (
    <View style={styles.screen}>
      <FlatList
        data={ordered}
        keyExtractor={(c, i) => String(c.challanNumber || i)}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }}
            tintColor={colour.brand} colors={[colour.brand]} />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            {stale ? <Banner text={stale} /> : null}
            {error ? <Banner text={error} tone="danger" /> : null}
            <Search value={q} onChange={setQ} placeholder="Search challan, project or client" />
            <View style={styles.countLine}>
              <Text style={styles.count}>{shown.length} {shown.length === 1 ? 'challan' : 'challans'}</Text>
              <SortControl sort={{ value: sort, onChange: setSort, modes: sortModes }} />
            </View>
          </View>
        }
        renderItem={({ item: c }) => {
          const out = Number(c.outstandingReturn) || 0;
          return (
            <Card style={styles.row}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.no}>{c.challanNumber || 'Challan'}</Text>
                <Text style={styles.project} numberOfLines={2}>{c.projectName || '—'}</Text>
                {c.clientName ? <Text style={styles.client} numberOfLines={1}>{c.clientName}</Text> : null}
                <View style={styles.pills}>
                  <Pill label={`${c.lines || 0} ${c.lines === 1 ? 'line' : 'lines'}`} />
                  {c.returnableLines ? <Pill label={`${c.returnableLines} returnable`} tone="brand" /> : null}
                  {out > 0 ? <Pill label={`${out} still out`} tone="warn" /> : null}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.qty}>{c.totalQuantity || 0}</Text>
                <Text style={styles.date}>{when(c.date)}</Text>
              </View>
            </Card>
          );
        }}
        ListEmptyComponent={
          <Empty
            title={s ? 'Nothing matches' : 'No challans yet'}
            note={s ? 'Try a shorter search.' : 'A delivery challan raised against a project appears here.'}
          />
        }
        contentContainerStyle={{ paddingBottom: 28 }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.bg },
  header: { paddingTop: 12, gap: 10 },
  countLine: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 10, paddingHorizontal: 16, paddingTop: 2,
  },
  count: { ...type.small, color: colour.muted, flexShrink: 1 },
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', gap: 12 },
  no: { ...type.body, color: colour.brand, fontWeight: '700' },
  project: { ...type.body, color: colour.text, fontWeight: '600' },
  client: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  qty: { ...type.kpi, color: colour.text },
  date: { ...type.tiny, color: colour.muted, marginTop: 2 },
});
