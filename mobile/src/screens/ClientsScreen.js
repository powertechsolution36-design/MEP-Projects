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
import { View, Text, Pressable, Modal, ScrollView, Linking, StyleSheet, Animated } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList } from '../components/RecordList';
import { Card, Pill, Chips, Empty, Banner, Button } from '../components/ui';
import { FormSheet, Field, Rows, confirmDelete, useSheetLift, useSheetSwipe } from '../components/forms';
import { useAuth } from '../auth/AuthContext';
import Loading from '../components/Loading';
import { colour, radius, type } from '../theme';
import { Select } from '../components/Picker';
import { useSort, modesFor } from '../components/sort';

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

export default function ClientsScreen({ navigation }) {
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState(null);   // { mode:'new'|'edit', client }
  const [importing, setImporting] = useState(false);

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

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('clients', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (c) => c.companyName || c.clientName }}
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
        footer={
          <View style={styles.fabRow}>
            <Pressable style={[styles.fab, styles.fabIn]} onPress={() => setForm({ mode: 'new', client: null })}>
              <Text style={styles.fabText}>New client</Text>
            </Pressable>
            <Pressable style={[styles.fab, styles.fabIn, styles.fabPlain]} onPress={() => setImporting(true)}>
              <Text style={[styles.fabText, { color: colour.brand }]}>Import from AMC</Text>
            </Pressable>
          </View>
        }
      />

      {open ? (
        <ClientSheet
          client={open}
          navigation={navigation}
          onClose={() => setOpen(null)}
          onEdit={(c) => { setOpen(null); setForm({ mode: 'edit', client: c }); }}
          onDeleted={() => { setOpen(null); state.reload(true); }}
        />
      ) : null}

      {importing ? (
        <ImportForm onClose={() => setImporting(false)} onDone={() => { setImporting(false); state.reload(true); }} />
      ) : null}

      {form ? (
        <ClientForm
          mode={form.mode}
          client={form.client}
          onClose={() => setForm(null)}
          onDone={() => { setForm(null); state.reload(true); }}
        />
      ) : null}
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

function ClientSheet({ client, navigation, onClose, onEdit, onDeleted }) {
  const { role } = useAuth();
  const [err2, setErr2] = useState('');
  const [busy, setBusy] = useState(false);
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

  /* Lifted clear of the soft keyboard -- see useSheetLift. */
  const lift = useSheetLift('90%');
  /* Swipe it down to close -- see useSheetSwipe. */
  const swipe = useSheetSwipe(onClose);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <Animated.View style={[styles.sheet, lift, swipe.style]}>
        {/* The drag strip: a thumb-tall band across the top of the sheet,
            not just the 4pt bar, or it would be unmissable to look at and
            impossible to catch. */}
        <View {...swipe.handle} style={styles.dragStrip}>
          <View style={styles.grabber} />
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 28 }}
        >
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
                    /* The website's ClientDetail opens the quotation from
                       this very row (clickable-row -> /quotations/:id). */
                    const go = s.key === 'quotations' && navigation
                      ? () => {
                          onClose();
                          navigation.navigate('Screen', {
                            key: 'quotations', label: 'Quotations', openId: String(r.id),
                          });
                        }
                      : null;
                    return <Line key={i} label={a || '—'} value={b || ''} onPress={go} />;
                  })}
                </View>
              </View>
            );
          }) : null}

          {records && SECTIONS.every((s) => !records[s.key] || !records[s.key].length) ? (
            <Empty title="No work on file" note="Nothing has been raised against this client yet." />
          ) : null}

          {err2 ? <View style={{ marginTop: 14 }}><Banner text={err2} tone="danger" /></View> : null}
          <View style={{ marginTop: 20, gap: 10 }}>
            <Button label="Edit this client" onPress={() => onEdit(c)} disabled={busy} />
            {/* Only an admin throws a client away; everyone else edits but
                cannot erase, which is the rule the website shows and the
                server enforces. */}
            {role !== 'admin' ? null : (
            <Button
              label={busy ? 'Deleting…' : 'Delete this client'}
              tone="plain"
              disabled={busy}
              onPress={() => confirmDelete({
                what: 'this client',
                detail: `“${titleOf(c)}” will be removed from the directory. Work already raised against them is not touched.`,
                onYes: async () => {
                  setErr2(''); setBusy(true);
                  try { await api.del(`/api/clients/${c.id}`); onDeleted(); }
                  catch (e) { setErr2((e && e.message) || 'Could not delete the client.'); }
                  finally { setBusy(false); }
                },
              })}
            />
            )}
          </View>
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const DIVISION_CHOICES = [
  { key: '', label: 'Not set — visible to everyone' },
  { key: 'HVAC', label: 'HVAC' },
  { key: 'Solar', label: 'Solar' },
  { key: 'MEP', label: 'MEP' },
];

function ImportForm({ onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  return (
    <FormSheet title="Import from the AMC list" onClose={onClose} height="54%">
      <Text style={styles.importNote}>
        Every AMC and warranty contract is checked, and any customer not already
        in the directory is added. Clients you already have are left alone.
      </Text>
      {result ? (
        <Banner text={`${result.added} added, ${result.alreadyKnown} already here, out of ${result.seen} contracts.`} />
      ) : null}
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Importing…' : result ? 'Done' : 'Import them'} disabled={busy}
        onPress={async () => {
          if (result) return onDone();
          setErr(''); setBusy(true);
          try {
            const r = await api.post('/api/clients/import/amc', {});
            setResult({ added: (r && r.added) || 0, alreadyKnown: (r && r.alreadyKnown) || 0, seen: (r && r.seen) || 0 });
          } catch (e) { setErr((e && e.message) || 'Could not import.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

function ClientForm({ mode, client, onClose, onDone }) {
  const c = client || {};
  const [companyName, setCompanyName] = useState(c.companyName || '');
  const [clientName, setClientName] = useState(c.clientName || '');
  const [phone, setPhone] = useState(c.phone || '');
  const [email, setEmail] = useState(c.email || '');
  const [address, setAddress] = useState(c.address || '');
  const [gst, setGst] = useState(c.gst || '');
  /* The server holds divisions as a list, but in practice a client is
     tagged to one or to none -- and none means everyone sees them. */
  const [division, setDivision] = useState((c.divisions || [])[0] || '');
  const [contacts, setContacts] = useState(c.contacts || []);
  const [addresses, setAddresses] = useState(c.otherAddresses || []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!companyName.trim() && !clientName.trim()) {
      return setErr('A client needs a company name or a person\u2019s name.');
    }
    setErr(''); setBusy(true);
    const body = {
      companyName: companyName.trim(),
      clientName: clientName.trim(),
      phone: phone.trim(),
      email: email.trim(),
      address: address.trim(),
      gst: gst.trim(),
      divisions: division ? [division] : [],
      contacts: contacts
        .filter((x) => (x.name || '').trim())
        .map((x) => ({ name: x.name.trim(), designation: (x.designation || '').trim(), phone: (x.phone || '').trim() })),
      otherAddresses: addresses
        .filter((x) => (x.address || '').trim())
        .map((x) => ({ address: x.address.trim(), label: (x.label || '').trim() })),
    };
    try {
      if (mode === 'new') await api.post('/api/clients', body);
      else await api.patch(`/api/clients/${c.id}`, body);
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the client.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title={mode === 'new' ? 'New client' : 'Edit client'} onClose={onClose}>
      <Field label="Company name" value={companyName} onChange={setCompanyName} placeholder="The firm" />
      <Field label="Person's name" value={clientName} onChange={setClientName} placeholder="Who you deal with"
        hint="One of the two is enough." />
      <Field label="Phone" value={phone} onChange={setPhone} placeholder="10 digits" keyboard="phone-pad" />
      <Field label="Email" value={email} onChange={setEmail} placeholder="name@firm.com" keyboard="email-address" />
      <Field label="Address" value={address} onChange={setAddress} placeholder="Where they are" multiline />
      <Field label="GST" value={gst} onChange={setGst} placeholder="GSTIN, or the registered address" />
      <Select label="Division" value={division} onChange={setDivision} options={DIVISION_CHOICES}
        placeholder="Not set" />

      <Rows
        label="People"
        rows={contacts}
        onChange={setContacts}
        blank={{ name: '', designation: '', phone: '' }}
        addLabel="Add a person"
        render={(row, set) => (
          <>
            <Field label="Name" value={row.name} onChange={set('name')} placeholder="Their name" />
            <Field label="Designation" value={row.designation} onChange={set('designation')} placeholder="Facility Head" />
            <Field label="Phone" value={row.phone} onChange={set('phone')} placeholder="10 digits" keyboard="phone-pad" />
          </>
        )}
      />

      <Rows
        label="Other addresses"
        rows={addresses}
        onChange={setAddresses}
        blank={{ label: '', address: '' }}
        addLabel="Add an address"
        render={(row, set) => (
          <>
            <Field label="Label" value={row.label} onChange={set('label')} placeholder="Nana Peth" />
            <Field label="Address" value={row.address} onChange={set('address')} placeholder="The place" multiline />
          </>
        )}
      />

      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving\u2026' : mode === 'new' ? 'Create the client' : 'Save the changes'}
        onPress={save} disabled={busy} />
    </FormSheet>
  );
}

function Line({ label, value, tel, mail, onPress }) {
  const press = onPress || (tel ? () => Linking.openURL(`tel:${tel}`) : mail ? () => Linking.openURL(`mailto:${mail}`) : null);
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
    position: 'absolute', left: 0, right: 0,
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 16, paddingTop: 10,
  },
  /* Big enough to catch with a thumb; the bar inside it stays small. */
  dragStrip: { paddingTop: 2, paddingBottom: 6 },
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
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
  fabRow: { position: 'absolute', left: 16, right: 16, bottom: 18, flexDirection: 'row', gap: 10 },
  fabIn: { position: 'relative', left: 0, right: 0, bottom: 0, flex: 1 },
  fabPlain: { backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line },
  importNote: { ...type.small, color: colour.muted, lineHeight: 19 },
});
