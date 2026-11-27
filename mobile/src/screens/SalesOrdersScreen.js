/*
 * Sales Orders -- and "Closing Sales Orders", which is the same list
 * filtered to the ones ready to close, with the close and reopen
 * buttons on it.
 *
 * A PM sees the order without the money: that rule lives on the server
 * (it simply does not send the figures), so this screen shows whatever
 * it is given rather than deciding for itself who may see what.
 */
import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { colour, type } from '../theme';
import { money, rupees, when, toneFor, divisionTabs, textOf } from '../lib/format';

export default function SalesOrdersScreen({ route }) {
  const closing = ((route && route.params && route.params.key) || 'sos') === 'soclosing';

  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [open, setOpen] = useState(null);

  const state = useRecords(closing ? 'so-closing' : 'so-all', async () => {
    const r = await api.get(closing ? '/api/sales-orders/closing' : '/api/sales-orders');
    return (r && (r.salesOrders || r.rows)) || [];
  }, [closing]);

  const all = state.data || [];

  const rows = useMemo(() => {
    let list = all;
    if (div) list = list.filter((s) => s.division === div);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((o) =>
        String(o.projectName || '').toLowerCase().includes(s) ||
        String(o.orderNumber || '').includes(s) ||
        String(o.siteAddress || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) => (Number(b.orderNumber) || 0) - (Number(a.orderNumber) || 0));
  }, [all, div, q]);

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun={closing ? 'order to close' : 'sales order'}
        keyOf={(s) => String(s.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search project, number or site' }}
        filters={<Chips options={divisionTabs(all)} value={div} onChange={setDiv} />}
        emptyTitle={closing ? 'Nothing waiting to close' : undefined}
        emptyNote={closing ? 'An order appears here once its work is finished.' : undefined}
        renderItem={({ item: s }) => (
          <Card style={styles.row} onPress={() => setOpen(s)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{s.projectName || 'Sales order'}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {textOf(s.orderNumber ? `SO ${s.orderNumber}` : null, s.siteAddress)}
              </Text>
              <View style={styles.pills}>
                {s.division ? <Pill label={s.division} tone="brand" /> : null}
                {s.closedAt ? <Pill label="Closed" tone="ok" /> : <Pill label="Open" tone="brand" />}
                {s.totalCost ? <Pill label={money(s.totalCost)} /> : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
      />

      <OrderSheet
        order={open}
        closing={closing}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />
    </>
  );
}

function OrderSheet({ order, closing, onClose, onChanged }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!order) return null;
  const s = order;

  /* The server omits the money for a login that may not see it, so an
     absent figure means "not yours to see", not "zero". */
  const showsMoney = s.totalCost !== undefined && s.totalCost !== null;

  const act = async (what) => {
    setErr(''); setBusy(what);
    try {
      await api.post(`/api/sales-orders/${s.id}/${what}`, {});
      onChanged();
    } catch (e) { setErr((e && e.message) || 'That did not go through.'); }
    finally { setBusy(''); }
  };

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={s.projectName || 'Sales order'}
      subtitle={s.orderNumber ? `SO ${s.orderNumber}` : ''}
      pills={[
        s.division ? { label: s.division, tone: 'brand' } : null,
        s.closedAt ? { label: 'Closed', tone: 'ok' } : { label: 'Open', tone: 'brand' },
      ].filter(Boolean)}
      blocks={[
        {
          rows: [
            { label: 'Site', value: s.siteAddress || '—' },
            { label: 'Starts', value: when(s.startDate) },
            { label: 'Ends', value: when(s.endDate) },
            { label: 'Sales team', value: s.salesTeam || '—' },
            { label: 'Project team', value: s.projectTeam || '—' },
            s.crucialPoints ? { label: 'Crucial points', value: s.crucialPoints } : null,
          ],
        },
        showsMoney ? {
          heading: 'Money',
          rows: [
            { label: 'Total cost', value: rupees(s.totalCost), strong: true },
            { label: 'High side selling', value: rupees(s.highSideSelling) },
            { label: 'High side purchase', value: rupees(s.highSidePurchase) },
            { label: 'Low side cost', value: rupees(s.lowSideCost) },
            { label: 'Low side target', value: rupees(s.lowSideTargetExpense) },
            { label: 'Low side actual', value: rupees(s.lowSideActualExpense) },
          ],
        } : {
          heading: 'Money',
          rows: [],
          empty: 'The figures are not shown to your login.',
        },
        {
          heading: `Milestones${(s.milestones || []).length ? ` · ${s.milestones.length}` : ''}`,
          rows: (s.milestones || []).map((m, i) => ({
            label: m.description || `Milestone ${i + 1}`,
            value: textOf(showsMoney ? rupees(m.amount) : null, m.received ? 'received' : 'pending'),
          })),
          empty: 'No milestones on this order.',
        },
      ]}
      actions={
        closing ? (
          <>
            {err ? <Banner text={err} tone="danger" /> : null}
            {s.closedAt
              ? <Button label={busy === 'reopen' ? 'Reopening…' : 'Reopen the order'} tone="plain" onPress={() => act('reopen')} disabled={!!busy} />
              : <Button label={busy === 'close' ? 'Closing…' : 'Close the order'} onPress={() => act('close')} disabled={!!busy} />}
          </>
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  chev: { ...type.title, color: colour.muted },
});
