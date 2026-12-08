/*
 * The Super Admin screens -- Companies, Client Business, Revenue,
 * Expiring Soon and Locations -- are five readings of the same two
 * calls: the company list and the platform usage roll-up.
 *
 * One screen with five modes, rather than five files that would drift
 * apart. Which one you get comes from the menu key.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { FormSheet, Field, confirmDelete } from '../components/forms';
import { Select } from '../components/Picker';
import { colour, radius, type } from '../theme';
import { money, rupees, when, due, isOverdue, textOf } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

const MODES = {
  companies: { noun: 'company', title: 'Companies' },
  usage: { noun: 'company', title: 'Client Business' },
  revenue: { noun: 'company', title: 'Revenue' },
  expiring: { noun: 'company', title: 'Expiring Soon' },
  locations: { noun: 'city', title: 'Locations' },
  subscriptions: { noun: 'company', title: 'Subscriptions' },
};

const STATUS_TONE = { Active: 'ok', Trial: 'warn', Suspended: 'danger' };
const EXPIRY_WINDOW_DAYS = 45;

export default function PlatformScreen({ route }) {
  const which = (route && route.params && route.params.key) || 'companies';
  const mode = MODES[which] || MODES.companies;

  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);

  const state = useRecords('platform', async () => {
    const [c, u] = await Promise.all([
      api.get('/api/companies'),
      api.get('/api/companies/platform/usage').catch(() => null),
    ]);
    return {
      companies: (c && (c.companies || c.rows)) || [],
      usage: (u && (u.usage || u.rows)) || [],
    };
  });

  const companies = (state.data && state.data.companies) || [];
  const usage = (state.data && state.data.usage) || [];

  const usageById = useMemo(() => {
    const m = {};
    for (const u of usage) m[String(u.companyId)] = u;
    return m;
  }, [usage]);

  /* Expiring Soon uses the same 45-day window the AMC list does, so
     "soon" means one thing across the whole product. */
  const expiringSoon = (c) => {
    if (!c.subscriptionEnd) return false;
    const end = new Date(c.subscriptionEnd);
    if (Number.isNaN(end.getTime())) return false;
    const days = Math.round((end - new Date()) / 86400000);
    return days <= EXPIRY_WINDOW_DAYS;
  };

  const tabs = useMemo(() => {
    if (which === 'locations') return null;
    const c = {};
    for (const x of companies) c[x.status] = (c[x.status] || 0) + 1;
    return [
      { key: '', label: 'All', count: companies.length },
      ...['Active', 'Trial', 'Suspended'].filter((s) => c[s]).map((s) => ({ key: s, label: s, count: c[s] })),
    ];
  }, [companies, which]);

  /* Locations is the company list rolled up by city. */
  const cities = useMemo(() => {
    const m = {};
    for (const c of companies) {
      const key = c.city || 'No city recorded';
      (m[key] = m[key] || { city: key, companies: [] }).companies.push(c);
    }
    return Object.values(m).sort((a, b) => b.companies.length - a.companies.length);
  }, [companies]);

  const rows = useMemo(() => {
    /* Sorting, the same four orders as the website -- see
     components/sort.js. Both lists on this screen share it, under
     their own keys so the choice on one does not move the other. */
  const sortModes = modesFor({ due: which === 'expiring' });
  const [sort, setSort] = useSort(`platform-${which}`, sortModes);

  if (which === 'locations') {
      const s = q.trim().toLowerCase();
      return s ? cities.filter((c) => c.city.toLowerCase().includes(s)) : cities;
    }
    let list = companies;
    if (which === 'expiring') list = list.filter(expiringSoon);
    if (status) list = list.filter((c) => c.status === status);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((c) =>
        String(c.name || '').toLowerCase().includes(s) ||
        String(c.city || '').toLowerCase().includes(s));
    }
    if (which === 'revenue' || which === 'usage') {
      return [...list].sort((a, b) => {
        const x = usageById[String(a.id)] || {};
        const y = usageById[String(b.id)] || {};
        return (which === 'revenue' ? (y.sales || 0) - (x.sales || 0) : (y.prj || 0) - (x.prj || 0));
      });
    }
    if (which === 'expiring') {
      return [...list].sort((a, b) => new Date(a.subscriptionEnd || 0) - new Date(b.subscriptionEnd || 0));
    }
    return [...list].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [which, companies, cities, status, q, usageById]);

  const totals = useMemo(() => {
    if (which !== 'revenue') return null;
    const sales = usage.reduce((s, u) => s + (u.sales || 0), 0);
    const out = usage.reduce((s, u) => s + (u.out || 0), 0);
    return { sales, out };
  }, [which, usage]);

  if (which === 'locations') {
    return (
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (c) => c.city }}
        state={state}
        rows={rows}
        noun="city"
        keyOf={(c) => c.city}
        search={{ value: q, onChange: setQ, placeholder: 'Search cities' }}
        renderItem={({ item: c }) => (
          <Card style={styles.row}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name}>{c.city}</Text>
              <Text style={styles.note} numberOfLines={2}>
                {c.companies.map((x) => x.name).join(', ')}
              </Text>
            </View>
            <Text style={styles.big}>{c.companies.length}</Text>
          </Card>
        )}
      />
    );
  }

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (c) => c.name, due: (c) => c.subscriptionEnd }}
        state={state}
        rows={rows}
        noun={mode.noun}
        keyOf={(c) => String(c.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search company or city' }}
        filters={tabs ? <Chips options={tabs} value={status} onChange={setStatus} /> : null}
        countSuffix={totals ? ` · ${money(totals.sales)} booked` : ''}
        footer={
          which === 'companies' ? (
            <Pressable style={styles.fab} onPress={() => setAdding(true)}>
              <Text style={styles.fabText}>New company</Text>
            </Pressable>
          ) : null
        }
        emptyTitle={which === 'expiring' ? 'Nothing expiring' : undefined}
        emptyNote={which === 'expiring' ? `No subscription ends within ${EXPIRY_WINDOW_DAYS} days.` : undefined}
        renderItem={({ item: c }) => {
          const u = usageById[String(c.id)] || {};
          return (
            <Card style={styles.row} onPress={() => setOpen({ company: c, usage: u })}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={2}>{c.name}</Text>
                <Text style={styles.note} numberOfLines={1}>
                  {which === 'usage'
                    ? textOf(`${u.prj || 0} projects`, `${u.enqOpen || 0} open enquiries`, `${u.users || 0} users`)
                    : textOf(c.city, c.phone)}
                </Text>
                <View style={styles.pills}>
                  <Pill label={c.status || '—'} tone={STATUS_TONE[c.status] || 'muted'} />
                  {c.subscriptionEnd ? (
                    <Pill
                      label={`Ends ${due(c.subscriptionEnd)}`}
                      tone={isOverdue(c.subscriptionEnd) ? 'danger' : expiringSoon(c) ? 'warn' : 'muted'}
                    />
                  ) : null}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                {which === 'revenue' ? (
                  <>
                    <Text style={styles.big}>{money(u.sales)}</Text>
                    <Text style={styles.unit}>{u.out ? `${money(u.out)} out` : 'booked'}</Text>
                  </>
                ) : (
                  <Text style={styles.chev}>›</Text>
                )}
              </View>
            </Card>
          );
        }}
      />

      <CompanySheet
        entry={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />

      {adding ? (
        <CompanyForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); state.reload(true); }} />
      ) : null}
    </>
  );
}

function CompanySheet({ entry, onClose, onChanged }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!entry) return null;
  const { company: c, usage: u } = entry;

  const run = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); onChanged(); }
    catch (e) { setErr((e && e.message) || fail); }
    finally { setBusy(''); }
  };
  return (
    <DetailSheet
      open
      onClose={onClose}
      title={c.name}
      subtitle={textOf(c.city, c.phone)}
      pills={[{ label: c.status || '—', tone: STATUS_TONE[c.status] || 'muted' }]}
      blocks={[
        {
          rows: [
            { label: 'With us since', value: when(c.since, { year: 'numeric' }) },
            { label: 'Subscription ends', value: `${when(c.subscriptionEnd, { year: 'numeric' })}${c.subscriptionEnd ? ` (${due(c.subscriptionEnd)})` : ''}`, strong: true },
            c.trialEnd ? { label: 'Trial ends', value: when(c.trialEnd, { year: 'numeric' }) } : null,
            { label: 'Email', value: c.email || '—' },
            { label: 'Address', value: c.address || '—' },
            { label: 'GST', value: c.gstNumber || '—' },
          ],
        },
        {
          heading: 'What they are doing',
          rows: [
            { label: 'Users', value: String(u.users ?? '—') },
            { label: 'Enquiries', value: textOf(String(u.enq ?? 0), u.enqOpen ? `${u.enqOpen} open` : null) },
            { label: 'Enquiry value', value: rupees(u.enqVal) },
            { label: 'Sales orders', value: String(u.sos ?? 0) },
            { label: 'Booked', value: rupees(u.sales), strong: true },
            { label: 'Outstanding', value: rupees(u.out) },
            { label: 'Projects', value: textOf(String(u.prj ?? 0), u.ongoing ? `${u.ongoing} ongoing` : null) },
            { label: 'By division', value: textOf(
                u.hvac ? `HVAC ${u.hvac}` : null,
                u.solar ? `Solar ${u.solar}` : null,
                u.mep ? `MEP ${u.mep}` : null) || '—' },
            { label: 'Service calls', value: textOf(String(u.svc ?? 0), u.svcOpen ? `${u.svcOpen} open` : null) },
            { label: 'AMC contracts', value: String(u.amc ?? 0) },
          ],
          empty: 'No usage figures for this company.',
        },
      ]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          {['Trial', 'Suspended'].includes(c.status) ? (
            <Button label={busy === 'on' ? 'Saving…' : 'Make them Active'} disabled={!!busy}
              onPress={() => run('on', () => api.post(`/api/companies/${c.id}/status`, { status: 'Active' }), 'Could not change the status.')} />
          ) : null}
          {c.status !== 'Suspended' ? (
            <Button label={busy === 'off' ? 'Saving…' : 'Suspend them'} tone="plain" disabled={!!busy}
              onPress={() => run('off', () => api.post(`/api/companies/${c.id}/status`, { status: 'Suspended' }), 'Could not suspend them.')} />
          ) : null}
          <Button
            label={busy === 'del' ? 'Deleting…' : 'Delete this company'}
            tone="plain" disabled={!!busy}
            onPress={() => confirmDelete({
              what: 'this company',
              detail: `${c.name} and everything in their account goes. This cannot be undone.`,
              onYes: () => run('del', () => api.del(`/api/companies/${c.id}`), 'Could not delete them.'),
            })}
          />
        </>
      }
    />
  );
}

function CompanyForm({ onClose, onDone }) {
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [gstNumber, setGst] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  return (
    <FormSheet title="New company" onClose={onClose}>
      <Text style={styles.hint}>
        A company starts on trial, with one admin login so somebody can get in.
      </Text>
      <Field label="Company name" value={name} onChange={setName} />
      <Field label="City" value={city} onChange={setCity} />
      <Field label="Phone" value={phone} onChange={setPhone} keyboard="phone-pad" />
      <Field label="Email" value={email} onChange={setEmail} keyboard="email-address" />
      <Field label="Address" value={address} onChange={setAddress} multiline />
      <Field label="GST number" value={gstNumber} onChange={setGst} />
      <Text style={styles.heading}>THEIR ADMIN LOGIN</Text>
      <Field label="Name" value={adminName} onChange={setAdminName} />
      <Field label="Username" value={adminUsername} onChange={setAdminUsername} />
      <Field label="Password" value={adminPassword} onChange={setAdminPassword} hint="At least six characters." />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Creating…' : 'Create the company'} disabled={busy}
        onPress={async () => {
          if (!name.trim()) return setErr('Give the company a name.');
          if (!adminUsername.trim() || adminPassword.length < 6) {
            return setErr('The admin needs a username and a password of at least six characters.');
          }
          setErr(''); setBusy(true);
          try {
            await api.post('/api/companies', {
              company: {
                name: name.trim(), city: city.trim(), phone: phone.trim(),
                email: email.trim(), address: address.trim(), gstNumber: gstNumber.trim(),
              },
              admin: { name: adminName.trim() || name.trim(), username: adminUsername.trim(), password: adminPassword },
            });
            onDone();
          } catch (e) { setErr((e && e.message) || 'Could not create the company.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  big: { ...type.body, color: colour.text, fontWeight: '700' },
  unit: { ...type.tiny, color: colour.muted },
  chev: { ...type.title, color: colour.muted },
  hint: { ...type.small, color: colour.muted, lineHeight: 19 },
  heading: { ...type.small, color: colour.muted, fontWeight: '700', letterSpacing: 0.6, marginTop: 8 },
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
});
