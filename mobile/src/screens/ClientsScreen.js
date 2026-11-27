/*
 * Clients -- the directory, and behind each one everything the company
 * holds on them: enquiries, quotations, sales orders, projects, AMC
 * contracts, service calls and payments.
 *
 * A client with no division shows to everybody. That is deliberate on
 * the server (19 Nov: confining records to one division emptied whole
 * lists overnight) and the phone must not re-introduce the filter.
 */
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, ScrollView, Linking, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList } from '../components/RecordList';
import { Card, Pill, Chips, Empty, Banner } from '../components/ui';
import Loading from '../components/Loading';
import { colour, radius, type } from '../theme';

const DIVISIONS = ['HVAC', 'Solar', 'MEP'];

function money(n) {
  const v = Number(n) || 0;
  if (!v) return '—';
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString('en-IN')}`;
}
function when(d) {
  if (!d) return '—';
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? String(d) : t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });
}
function titleOf(c) {
  return c.companyName || c.clientName || 'Client';
}

export default function ClientsScreen() {
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [open, setOpen] = useState(null);

  const state = useRecords('clients', async () => {
    const r = await api.get('/api/clients');
    return (r && r.clients) || [];
  });

  const all = state.data || [];

  const counts = useMemo(() => {
    const c = {};
    for (const x of all) for (const d of (x.divisions || [])) c[d] = (c[d] || 0) + 1;
    return c;
  }, [all]);

  const rows = useMemo(() => {
    let list = all;
    /* Untagged clients stay visible under every division filter. */
    if (div) list = list.filter((c) => !(c.divisions || []).length || (c.divisions || []).includes(div));
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((c) =>
        String(c.companyName || '').toLowerCase().includes(s) ||
        String(c.clientName || '').toLowerCase().includes(s) ||
        String(c.phone || '').includes(s) ||
        String(c.email || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  }, [all, div, q]);

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="client"
        keyOf={(c) => String(c.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search name, phone or email' }}
        filters={
          <Chips
            options={[
              { key: '', label: 'All', count: all.length },
              ...DIVISIONS.map((d) => ({ key: d, label: d, count: counts[d] || 0 })),
            ]}
            value={div}
            onChange={setDiv}
          />
        }
        renderItem={({ item: c }) => (
          <Card style={styles.row} onPress={() => setOpen(c)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{titleOf(c)}</Text>
              {c.companyName && c.clientName ? (
                <Text style={styles.note} numberOfLines={1}>{c.clientName}</Text>
              ) : null}
              <View style={styles.pills}>
                {(c.divisions || []).length
                  ? (c.divisions || []).map((d) => <Pill key={d} label={d} tone="brand" />)
                  : <Pill label="No division yet" />}
                {c.phone ? <Pill label={c.phone} /> : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
      />

      {open ? <ClientSheet client={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

const SECTIONS = [
  { key: 'enquiries', title: 'Enquiries', line: (r) => [r.name, `${r.status || ''} · ${money(r.estimatedValue)}`] },
  { key: 'quotations', title: 'Quotations', line: (r) => [r.quotationNumber || 'Quotation', `${r.status || ''} · ${money(r.grandTotal)} · ${when(r.date)}`] },
  { key: 'salesOrders', title: 'Sales orders', line: (r) => [r.orderNumber || 'Order', `${r.projectName || ''} · ${money(r.totalCost)}`] },
  { key: 'projects', title: 'Projects', line: (r) => [r.name, `${r.stage || r.status || ''} · ${r.division || ''}`] },
  { key: 'contracts', title: 'AMC contracts', line: (r) => [r.site || 'Contract', `${r.amcType || ''} · ${r.status || ''} · ${when(r.endDate)}`] },
  { key: 'serviceCalls', title: 'Service calls', line: (r) => [r.complaintNumber || r.type || 'Call', `${r.status || ''} · ${when(r.registeredDate)}`] },
  { key: 'payments', title: 'Payments', line: (r) => [r.projectOrReference || 'Payment', `${r.status || ''} · ${money(r.amount)}`] },
];

function ClientSheet({ client, onClose }) {
  const [records, setRecords] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await api.get(`/api/clients/${client.id}/records`);
        if (alive) setRecords(r || {});
      } catch (e) {
        if (alive) setErr((e && e.message) || 'Could not load their records.');
      }
    })();
    return () => { alive = false; };
  }, [client.id]);

  const c = (records && records.client) || client;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.grabber} />
        <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
          <Text style={styles.sheetTitle}>{titleOf(c)}</Text>
          {c.clientName && c.companyName ? <Text style={styles.sheetNote}>{c.clientName}</Text> : null}

          <View style={styles.pills}>
            {(c.divisions || []).map((d) => <Pill key={d} label={d} tone="brand" />)}
          </View>

          <View style={styles.block}>
            <Line label="Phone" value={c.phone} tel={c.phone} />
            <Line label="Email" value={c.email} mail={c.email} />
            <Line label="Address" value={c.address} />
            {c.gst ? <Line label="GST" value={c.gst} /> : null}
          </View>

          {(c.contacts || []).length ? (
            <>
              <Text style={styles.heading}>People</Text>
              <View style={styles.block}>
                {(c.contacts || []).map((p, i) => (
                  <Line key={i} label={p.name || 'Contact'} value={[p.designation, p.phone].filter(Boolean).join(' · ')} tel={p.phone} />
                ))}
              </View>
            </>
          ) : null}

          {(c.otherAddresses || []).length ? (
            <>
              <Text style={styles.heading}>Other addresses</Text>
              <View style={styles.block}>
                {(c.otherAddresses || []).map((a, i) => (
                  <Line key={i} label={a.label || 'Address'} value={a.address} />
                ))}
              </View>
            </>
          ) : null}

          {err ? <View style={{ marginTop: 14 }}><Banner text={err} tone="danger" /></View> : null}

          {!records && !err ? (
            <View style={{ height: 190 }}><Loading label="Loading their records" /></View>
          ) : null}

          {records ? SECTIONS.map((s) => {
            const list = records[s.key];
            /* null means this login is not allowed to see that section --
               say so rather than showing an empty list that reads as "none". */
            if (list === null) {
              return (
                <View key={s.key}>
                  <Text style={styles.heading}>{s.title}</Text>
                  <View style={styles.block}><Text style={styles.none}>Not visible to your login.</Text></View>
                </View>
              );
            }
            if (!list || !list.length) return null;
            return (
              <View key={s.key}>
                <Text style={styles.heading}>{s.title} · {list.length}</Text>
                <View style={styles.block}>
                  {list.map((r, i) => {
                    const [a, b] = s.line(r);
                    return <Line key={i} label={a || '—'} value={b || ''} />;
                  })}
                </View>
              </View>
            );
          }) : null}

          {records && SECTIONS.every((s) => !records[s.key] || !records[s.key].length) ? (
            <Empty title="No work on file" note="Nothing has been raised against this client yet." />
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Line({ label, value, tel, mail }) {
  const press = tel ? () => Linking.openURL(`tel:${tel}`) : mail ? () => Linking.openURL(`mailto:${mail}`) : null;
  const Box = press ? Pressable : View;
  return (
    <Box onPress={press || undefined} style={styles.line}>
      <Text style={styles.lineLabel} numberOfLines={2}>{label}</Text>
      <Text style={[styles.lineValue, press && { color: colour.brand }]} numberOfLines={2}>
        {value || '—'}
      </Text>
    </Box>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 8 },
  chev: { ...type.title, color: colour.muted },

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '90%',
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 16, paddingTop: 10,
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 12 },
  sheetTitle: { ...type.title, color: colour.text },
  sheetNote: { ...type.small, color: colour.muted, marginTop: 2 },
  heading: {
    ...type.small, color: colour.muted, fontWeight: '700', marginTop: 16,
    textTransform: 'uppercase', letterSpacing: 0.6,
  },
  block: { backgroundColor: colour.surface, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 4, marginTop: 8 },
  none: { ...type.small, color: colour.muted, paddingVertical: 12 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 9 },
  lineLabel: { ...type.small, color: colour.muted, flexShrink: 1 },
  lineValue: { ...type.small, color: colour.text, flexShrink: 1, textAlign: 'right', maxWidth: '62%' },
});
