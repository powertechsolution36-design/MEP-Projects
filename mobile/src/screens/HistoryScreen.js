/*
 * Inventory Log -- every movement, newest first. Append-only on the
 * server, so this screen only ever reads.
 */
import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips } from '../components/ui';
import { colour, type } from '../theme';
import { useSort, modesFor } from '../components/sort';

const TYPES = ['Opening Stock', 'Purchase In', 'Issue', 'Return', 'Transfer', 'Damage / Write-off', 'Adjustment'];

const TONE = {
  'Purchase In': 'ok',
  'Opening Stock': 'muted',
  Issue: 'brand',
  Return: 'ok',
  Transfer: 'muted',
  'Damage / Write-off': 'danger',
  Adjustment: 'warn',
};

function when(d) {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function HistoryScreen() {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState(null);

  const state = useRecords('invhistory', async () => {
    const r = await api.get('/api/inventory/transactions');
    return (r && r.transactions) || [];
  });

  const all = state.data || [];

  const tabs = useMemo(() => {
    const c = {};
    for (const t of all) c[t.type] = (c[t.type] || 0) + 1;
    return [{ key: '', label: 'All', count: all.length },
            ...TYPES.filter((t) => c[t]).map((t) => ({ key: t, label: t, count: c[t] }))];
  }, [all]);

  const rows = useMemo(() => {
    let list = all;
    if (kind) list = list.filter((t) => t.type === kind);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((t) =>
        String(t.itemName || '').toLowerCase().includes(s) ||
        String(t.referenceText || '').toLowerCase().includes(s) ||
        String(t.recordedByName || '').toLowerCase().includes(s));
    }
    return list;
  }, [all, kind, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('stockHistory', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (t) => t.itemName, date: (t) => t.date }}
        state={state}
        rows={rows}
        noun="movement"
        keyOf={(t) => String(t.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search item, reference or person' }}
        filters={<Chips options={tabs} value={kind} onChange={setKind} />}
        emptyNote="Every stock movement is recorded here and cannot be edited."
        renderItem={({ item: t }) => (
          <Card style={styles.row} onPress={() => setOpen(t)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{t.itemName || 'Item'}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {t.fromLocationName || '—'}  →  {t.toLocationName || '—'}
              </Text>
              <View style={styles.pills}>
                <Pill label={t.type} tone={TONE[t.type] || 'muted'} />
                <Pill label={when(t.date)} />
              </View>
            </View>
            <Text style={styles.qty}>{t.quantity}</Text>
          </Card>
        )}
      />

      <DetailSheet
        open={!!open}
        onClose={() => setOpen(null)}
        title={(open && open.itemName) || ''}
        subtitle={open ? when(open.date) : ''}
        pills={open ? [{ label: open.type, tone: TONE[open.type] || 'muted' }] : []}
        blocks={open ? [{
          rows: [
            { label: 'Quantity', value: String(open.quantity), strong: true },
            { label: 'From', value: open.fromLocationName || '—' },
            { label: 'To', value: open.toLocationName || '—' },
            { label: 'Recorded by', value: open.recordedByName || '—' },
            open.referenceText ? { label: 'Reference', value: open.referenceText } : null,
            open.remark ? { label: 'Remark', value: open.remark } : null,
          ],
        }] : []}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  qty: { ...type.kpi, color: colour.text },
});
