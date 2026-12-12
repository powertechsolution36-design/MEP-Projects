/*
 * AMC / PM List -- the contracts, when each one expires, and the
 * preventive-maintenance visits due under it.
 *
 * Expiring Soon is the whole point of this list, so the status the
 * server derives (expired / within 45 days / active) drives both the
 * sort and the colour.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, Share, Platform, Linking, StyleSheet } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { api, baseUrl } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { useAuth } from '../auth/AuthContext';
import { can } from '../lib/can';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, Rows, confirmDelete, DateField } from '../components/forms';
import { colour, radius, type } from '../theme';
import { money, rupees, when, due, toneFor, divisionTabs, textOf, DIVISIONS } from '../lib/format';
import { useSort, modesFor } from '../components/sort';
import { openDocument } from '../lib/openDoc';

const MODES = ['Bank Transfer/NEFT', 'Cheque', 'UPI', 'Cash', 'RTGS'];
/* The three papers the website can produce for a contract
   (AmcDocument.jsx TEMPLATE_TYPES). */
const AMC_DOCS = [
  { key: 'comprehensive', label: 'Comprehensive AMC' },
  { key: 'non-comprehensive', label: 'Non-Comprehensive AMC' },
  { key: 'amc-letter', label: 'AMC Letter' },
];
const ORDER = { Expired: 0, 'Expiring Soon': 1, Active: 2 };

export default function ContractsScreen() {
  const { role } = useAuth();
  const mayManage = can(role, 'contract.manage');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const [fromProject, setFromProject] = useState(false);

  const state = useRecords('contracts', async () => {
    const r = await api.get('/api/contracts');
    return (r && (r.contracts || r.rows)) || [];
  });

  const all = state.data || [];

  const tabs = useMemo(() => {
    const c = {};
    for (const x of all) c[x.status] = (c[x.status] || 0) + 1;
    return [
      { key: '', label: 'All', count: all.length },
      ...['Expiring Soon', 'Active', 'Expired'].filter((s) => c[s]).map((s) => ({ key: s, label: s, count: c[s] })),
    ];
  }, [all]);

  const rows = useMemo(() => {
    let list = all;
    if (status) list = list.filter((x) => x.status === status);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((x) =>
        String(x.customer || '').toLowerCase().includes(s) ||
        String(x.site || '').toLowerCase().includes(s) ||
        String(x.phone || '').includes(s));
    }
    return [...list].sort((a, b) =>
      (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) ||
      new Date(a.endDate || 0) - new Date(b.endDate || 0));
  }, [all, status, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({ money: true, due: true });
  const [sort, setSort] = useSort('contracts', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (x) => x.customer, money: (x) => x.payment, due: (x) => x.endDate }}
        state={state}
        rows={rows}
        noun="contract"
        keyOf={(x) => String(x.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search customer, site or phone' }}
        filters={<Chips options={tabs} value={status} onChange={setStatus} />}
        footer={
          !mayManage ? null : (
          <View style={styles.fabRow}>
            <Pressable style={[styles.fab, styles.fabIn]} onPress={() => setAdding(true)}>
              <Text style={styles.fabText}>New AMC</Text>
            </Pressable>
            <Pressable style={[styles.fab, styles.fabIn, styles.fabPlain]} onPress={() => setFromProject(true)}>
              <Text style={[styles.fabText, { color: colour.brand }]}>From a project</Text>
            </Pressable>
          </View>
          )
        }
        renderItem={({ item: x }) => {
          const visits = x.scheduledVisits || [];
          const left = visits.filter((v) => !v.completedDate).length;
          return (
            <Card style={styles.row} onPress={() => setOpen(x)}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={2}>{x.customer || 'Contract'}</Text>
                <Text style={styles.note} numberOfLines={1}>{textOf(x.site, x.amcType, x.capacity)}</Text>
                <View style={styles.pills}>
                  <Pill label={x.status || '—'} tone={toneFor(x.status)} />
                  {/* Where the record came from, on the row itself
                      (owner, 12 Dec 2026). */}
                  {x.source === 'project' ? <Pill label="From project" tone="muted" /> : null}
                  {x.division ? <Pill label={x.division} tone="brand" /> : null}
                  {left ? <Pill label={`${left} PM due`} tone="warn" /> : null}
                  {x.payment && x.payment.status === 'Pending' ? <Pill label="Unpaid" tone="warn" /> : null}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.end}>{when(x.endDate)}</Text>
                <Text style={styles.unit}>{x.endDate ? due(x.endDate) : ''}</Text>
              </View>
            </Card>
          );
        }}
      />

      {fromProject ? (
        <FromProjectForm onClose={() => setFromProject(false)} onDone={() => { setFromProject(false); state.reload(true); }} />
      ) : null}

      {adding ? (
        <ContractForm mode="new" onClose={() => setAdding(false)} onDone={() => { setAdding(false); state.reload(true); }} />
      ) : null}

      <ContractSheet
        contract={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />
    </>
  );
}

function ContractSheet({ contract, onClose, onChanged }) {
  const { token } = useAuth();
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!contract) return null;
  const x = contract;
  const visits = x.scheduledVisits || [];

  /* The AMC letter is a tokenised public link, exactly as on the website
     (ContractDetail asks for it only once the payment reads Paid), so it
     opens in the browser and can be sent on from there. */
  const openLetter = async () => {
    setErr(''); setBusy('letter');
    try {
      const r = await api.get(`/api/contracts/${x.id}/letter-link`);
      const t = r && r.letterToken;
      if (!t) throw new Error('No letter is available for this contract yet.');
      await openDocument(`${baseUrl}/api/public/amc-letters/${t}`);
    } catch (e) { setErr((e && e.message) || 'Could not open the letter.'); }
    finally { setBusy(''); }
  };

  /* The offer documents are served as a PDF from behind the login, so they
     are fetched with the token and handed on, the way the CSV exports are. */
  const openDoc = async (type) => {
    setErr(''); setBusy('doc');
    try {
      const to = `${FileSystem.cacheDirectory}${type}-amc.pdf`;
      const res = await FileSystem.downloadAsync(
        `${baseUrl}/api/amc-documents/generate/${x.id}/${type}/pdf`, to,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} }
      );
      if (res.status !== 200) throw new Error(`The server answered ${res.status}.`);
      if (Platform.OS !== 'web') await Share.share({ url: res.uri, title: 'AMC document' });
      setForm(null);
    } catch (e) { setErr((e && e.message) || 'Could not fetch the document.'); }
    finally { setBusy(''); }
  };

  return (
    <>
      <DetailSheet
        open
        onClose={onClose}
        title={x.customer || 'Contract'}
        subtitle={textOf(x.site, x.address)}
        pills={[
          { label: x.status || '—', tone: toneFor(x.status) },
          x.division ? { label: x.division, tone: 'brand' } : null,
          x.amcType ? { label: x.amcType } : null,
        ].filter(Boolean)}
        blocks={[
          {
            rows: [
              { label: 'Runs', value: `${when(x.startDate)} — ${when(x.endDate)}` },
              { label: 'Expires', value: x.endDate ? due(x.endDate) : '—', strong: true },
              { label: 'Value', value: rupees(x.amount) },
              { label: 'Category', value: x.category || '—' },
              { label: 'Equipment', value: textOf(x.make, x.equipmentModel, x.equipmentType) || '—' },
              { label: 'Capacity', value: x.capacity || '—' },
              { label: 'Phone', value: x.phone || '—' },
              { label: 'Email', value: x.email || '—' },
              /* Owner request (12 Dec 2026): "I should know from where
                 this AMC record came." A warranty a finished project
                 raised names it; anything else was typed in. */
              { label: 'Source', value: x.sourceLabel || 'Added by hand' },
            ],
          },
          {
            heading: 'Payment',
            rows: x.payment ? [
              { label: 'Status', value: x.payment.status || 'Pending', strong: true },
              { label: 'Paid', value: rupees(x.payment.amountPaid) },
              { label: 'On', value: when(x.payment.paidOn) },
              { label: 'Mode', value: x.payment.mode || '—' },
              { label: 'Reference', value: x.payment.reference || '—' },
            ] : [],
            empty: 'Nothing recorded against this contract.',
          },
          {
            heading: `PM visits${visits.length ? ` · ${visits.filter((v) => v.completedDate).length}/${visits.length} done` : ''}`,
            rows: visits.map((v, i) => ({
              label: v.month || `Visit ${i + 1}`,
              value: v.completedDate ? `done ${when(v.completedDate)}` : 'due',
              strong: !v.completedDate,
            })),
            empty: 'No visits scheduled.',
          },
          (x.extraSites || []).length ? {
            heading: 'Other sites',
            rows: (x.extraSites || []).map((s, i) => ({ label: s.site || `Site ${i + 1}`, value: s.address || '' })),
          } : null,
        ]}
        actions={
          <>
            {err ? <Banner text={err} tone="danger" /> : null}
            <Button label="Record the payment" onPress={() => setForm('pay')} disabled={!!busy} />
            {x.payment && x.payment.status === 'Paid' ? (
              <Button label={busy === 'letter' ? 'Opening…' : 'Open the AMC letter'}
                tone="plain" disabled={!!busy} onPress={openLetter} />
            ) : null}
            <Button label={busy === 'doc' ? 'Fetching…' : 'AMC documents'}
              tone="plain" disabled={!!busy} onPress={() => setForm('doc')} />
            {visits.some((v) => !v.completedDate)
              ? <Button label="Mark a PM visit done" tone="plain" onPress={() => setForm('visit')} disabled={!!busy} />
              : null}
            <Button label="Edit this contract" tone="plain" onPress={() => setForm('edit')} disabled={!!busy} />
            <Button label="Renew it" tone="plain" onPress={() => setForm('renew')} disabled={!!busy} />
            <Button
              label={busy === 'del' ? 'Deleting…' : 'Delete this contract'}
              tone="plain" disabled={!!busy}
              onPress={() => confirmDelete({
                what: 'this AMC contract',
                detail: `${x.customer || 'It'} — ${x.site || ''} will be removed, with its visits and payment.`,
                onYes: async () => {
                  setErr(''); setBusy('del');
                  try { await api.del(`/api/contracts/${x.id}`); onChanged(); }
                  catch (e) { setErr((e && e.message) || 'Could not delete it.'); }
                  finally { setBusy(''); }
                },
              })}
            />
          </>
        }
      />

      {form === 'doc' ? (
        <FormSheet title="AMC documents" onClose={() => setForm(null)} height="52%">
          <Text style={styles.docNote}>Each one is the paper the website prints for this contract.</Text>
          {AMC_DOCS.map((d) => (
            <Button key={d.key} label={busy === 'doc' ? 'Fetching…' : d.label}
              tone="plain" disabled={!!busy} onPress={() => openDoc(d.key)} />
          ))}
          {err ? <Banner text={err} tone="danger" /> : null}
        </FormSheet>
      ) : null}
      {form === 'pay' ? (
        <PaymentForm contract={x} onClose={() => setForm(null)} onDone={() => { setForm(null); onChanged(); }} />
      ) : null}
      {form === 'visit' ? (
        <VisitForm contract={x} onClose={() => setForm(null)} onDone={() => { setForm(null); onChanged(); }} />
      ) : null}
      {form === 'edit' ? (
        <ContractForm mode="edit" contract={x} onClose={() => setForm(null)} onDone={() => { setForm(null); onChanged(); }} />
      ) : null}
      {form === 'renew' ? (
        <RenewForm contract={x} onClose={() => setForm(null)} onDone={() => { setForm(null); onChanged(); }} />
      ) : null}
    </>
  );
}

function PaymentForm({ contract, onClose, onDone }) {
  const [amount, setAmount] = useState(String(contract.amount || ''));
  const [mode, setMode] = useState(MODES[0]);
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    const v = Number(amount);
    if (!(v > 0)) return setErr('Enter an amount greater than zero.');
    setErr(''); setBusy(true);
    try {
      /* The server sets the status itself; what it wants is the amount,
         the mode, the date and the reference. */
      await api.post(`/api/contracts/${contract.id}/payment`, {
        amountPaid: v, mode, paidOn: paidOn.trim() || undefined, reference: reference.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not record the payment.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Record the AMC payment" onClose={onClose} height="76%">
      <Field label="Amount paid" value={amount} onChange={setAmount} placeholder="0" keyboard="numeric" />
      <Select label="How it came in" value={mode} onChange={setMode} options={MODES.map((m) => ({ key: m, label: m }))} />
      <DateField label="Paid on" value={paidOn} onChange={setPaidOn} placeholder="Today" />
      <Field label="Reference" value={reference} onChange={setReference} placeholder="UTR, cheque number" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Record it'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

function VisitForm({ contract, onClose, onDone }) {
  /* A contract can cover more than one site, and each site has its own
     visit calendar. siteIndex 0 is the contract's own site. */
  const extra = contract.extraSites || [];
  const [siteIndex, setSiteIndex] = useState('0');
  const si = Number(siteIndex);
  const visits = si === 0
    ? (contract.scheduledVisits || [])
    : ((extra[si - 1] && extra[si - 1].scheduledVisits) || []);
  const open = visits.map((v, i) => ({ v, i })).filter((x) => !x.v.completedDate);
  const [idx, setIdx] = useState(String(open[0] ? open[0].i : ''));
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (idx === '') return setErr('Choose the visit.');
    setErr(''); setBusy(true);
    try {
      await api.patch(`/api/contracts/${contract.id}/visits/${idx}`, {
        completedDate: date.trim() || new Date().toISOString().slice(0, 10),
        siteIndex: si,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the visit.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Mark a PM visit done" onClose={onClose} height="72%">
      {extra.length ? (
        <Select label="Which site" value={siteIndex} onChange={(v) => { setSiteIndex(v); setIdx('0'); }}
          options={[
            { key: '0', label: contract.site || 'Main site' },
            ...extra.map((x, k) => ({ key: String(k + 1), label: x.site || x.address || `Site ${k + 2}` })),
          ]} />
      ) : null}
      <Select
        label="Which visit"
        value={idx}
        onChange={setIdx}
        options={open.map((x) => ({ key: String(x.i), label: x.v.month || `Visit ${x.i + 1}` }))}
      />
      <DateField label="Done on" value={date} onChange={setDate} placeholder="Today" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Mark it done'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

const AMC_TYPES = ['Comprehensive', 'Non-comprehensive'];
const CATEGORIES = ['AMC', 'Warranty'];

function FromProjectForm({ onClose, onDone }) {
  const projects = useRecords('amc-projects', async () => {
    const r = await api.get('/api/projects');
    return (r && (r.projects || r.rows)) || [];
  });
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const list = (projects.data || []).filter((p) => p.stage === 'Completed' || p.status === 'Completed' || true);

  return (
    <FormSheet title="Create an AMC from a project" onClose={onClose} height="62%">
      <Text style={styles.hint}>
        The customer, site, equipment and division come straight off the project,
        so the contract starts with what was actually installed.
      </Text>
      <Select label="Project" value={id} onChange={setId}
        placeholder={projects.loading ? 'Loading projects…' : 'Choose'}
        options={list.map((p) => ({ key: String(p.id), label: p.name, note: textOf(p.customer || p.customerName, p.division, p.stage) }))} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Creating…' : 'Create the contract'} disabled={busy || !id}
        onPress={async () => {
          setErr(''); setBusy(true);
          try { await api.post(`/api/contracts/from-project/${id}`, {}); onDone(); }
          catch (e) { setErr((e && e.message) || 'Could not create it.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

function ContractForm({ mode, contract, onClose, onDone }) {
  const c = contract || {};
  const [customer, setCustomer] = useState(c.customer || '');
  const [site, setSite] = useState(c.site || '');
  const [address, setAddress] = useState(c.address || '');
  const [phone, setPhone] = useState(c.phone || '');
  const [email, setEmail] = useState(c.email || '');
  const [division, setDivision] = useState(c.division || 'HVAC');
  const [category, setCategory] = useState(c.category || 'AMC');
  const [amcType, setAmcType] = useState(c.amcType || AMC_TYPES[0]);
  const [capacity, setCapacity] = useState(c.capacity || '');
  const [make, setMake] = useState(c.make || '');
  const [equipmentModel, setModel] = useState(c.equipmentModel || '');
  const [equipmentType, setEquipType] = useState(c.equipmentType || '');
  const [start, setStart] = useState(c.startDate ? String(c.startDate).slice(0, 10) : '');
  const [end, setEnd] = useState(c.endDate ? String(c.endDate).slice(0, 10) : '');
  const [amount, setAmount] = useState(c.amount !== undefined ? String(c.amount) : '');
  const [clientId, setClientId] = useState(c.clientId ? String(c.clientId) : '');
  const [contacts, setContacts] = useState(c.contacts || []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const clients = useRecords('contract-clients', async () => {
    const r = await api.get('/api/clients');
    return (r && r.clients) || [];
  });

  const save = async () => {
    if (!site.trim()) return setErr('A contract needs a site name.');
    if (!customer.trim()) return setErr('A contract needs a customer.');
    setErr(''); setBusy(true);
    const body = {
      customer: customer.trim(), site: site.trim(), address: address.trim(),
      phone: phone.trim(), email: email.trim(), division, category, amcType,
      capacity: capacity.trim(), make: make.trim(),
      equipmentModel: equipmentModel.trim(), equipmentType: equipmentType.trim(),
      amount: Number(amount) || 0,
      clientId: clientId || undefined,
      contacts: contacts
        .filter((x) => (x.name || '').trim())
        .map((x) => ({ name: x.name.trim(), designation: (x.designation || '').trim(), phone: (x.phone || '').trim() })),
    };
    try {
      if (mode === 'new') {
        await api.post('/api/contracts', { ...body, start: start.trim() || undefined, end: end.trim() || undefined });
      } else {
        await api.patch(`/api/contracts/${c.id}`, {
          ...body, startDate: start.trim() || undefined, endDate: end.trim() || undefined,
        });
      }
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the contract.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title={mode === 'new' ? 'New AMC contract' : 'Edit the contract'} onClose={onClose}>
      <Select label="Client on file" value={clientId} onChange={(v) => {
        setClientId(v);
        const cl = (clients.data || []).find((x) => String(x.id) === String(v));
        if (cl) {
          setCustomer((p) => p || cl.companyName || cl.clientName || '');
          setPhone((p) => p || cl.phone || '');
          setEmail((p) => p || cl.email || '');
          setAddress((p) => p || cl.address || '');
        }
      }}
        placeholder={clients.loading ? 'Loading clients…' : 'Not linked'}
        options={[{ key: '', label: 'Not linked to a client' },
          ...(clients.data || []).map((cl) => ({
            key: String(cl.id), label: cl.companyName || cl.clientName || 'Client', note: cl.phone,
          }))]} />
      <Field label="Customer" value={customer} onChange={setCustomer} placeholder="The firm" />
      <Field label="Site" value={site} onChange={setSite} placeholder="Which premises" />
      <Field label="Address" value={address} onChange={setAddress} multiline />
      <Field label="Phone" value={phone} onChange={setPhone} keyboard="phone-pad" />
      <Field label="Email" value={email} onChange={setEmail} keyboard="email-address" />
      <Select label="Division" value={division} onChange={setDivision} options={DIVISIONS.map((d) => ({ key: d, label: d }))} />
      <Select label="Category" value={category} onChange={setCategory} options={CATEGORIES.map((d) => ({ key: d, label: d }))} />
      <Select label="Type" value={amcType} onChange={setAmcType} options={AMC_TYPES.map((d) => ({ key: d, label: d }))} />
      <Field label="Capacity" value={capacity} onChange={setCapacity} placeholder="180 TR" />
      <Field label="Make" value={make} onChange={setMake} placeholder="Samsung" />
      <Field label="Model" value={equipmentModel} onChange={setModel} />
      <Field label="Equipment type" value={equipmentType} onChange={setEquipType} placeholder="VRF, chiller, split" />
      <DateField label="Starts" value={start} onChange={setStart} />
      <DateField label="Ends" value={end} onChange={setEnd} />
      <Field label="Value" value={amount} onChange={setAmount} keyboard="numeric" />
      <Rows label="People" rows={contacts} onChange={setContacts}
        blank={{ name: '', designation: '', phone: '' }} addLabel="Add a person"
        render={(row, set) => (
          <>
            <Field label="Name" value={row.name} onChange={set('name')} />
            <Field label="Designation" value={row.designation} onChange={set('designation')} />
            <Field label="Phone" value={row.phone} onChange={set('phone')} keyboard="phone-pad" />
          </>
        )} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : mode === 'new' ? 'Create the contract' : 'Save the changes'}
        onPress={save} disabled={busy} />
    </FormSheet>
  );
}

function RenewForm({ contract, onClose, onDone }) {
  /* A renewal starts the day after the old one ends unless somebody
     says otherwise -- that is how they are written on paper. */
  const nextStart = (() => {
    const e = contract.endDate ? new Date(contract.endDate) : null;
    if (!e || Number.isNaN(e.getTime())) return '';
    e.setDate(e.getDate() + 1);
    return e.toISOString().slice(0, 10);
  })();
  const nextEnd = (() => {
    if (!nextStart) return '';
    const d = new Date(nextStart);
    d.setFullYear(d.getFullYear() + 1);
    d.setDate(d.getDate() - 1);
    return d.toISOString().slice(0, 10);
  })();

  const [startDate, setStart] = useState(nextStart);
  const [endDate, setEnd] = useState(nextEnd);
  const [amount, setAmount] = useState(contract.amount !== undefined ? String(contract.amount) : '');
  const [amcType, setAmcType] = useState(contract.amcType || AMC_TYPES[0]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  return (
    <FormSheet title="Renew the contract" onClose={onClose} height="72%">
      <Banner text={`The current one ends ${when(contract.endDate, { year: 'numeric' })}.`} />
      <DateField label="New start" value={startDate} onChange={setStart} />
      <DateField label="New end" value={endDate} onChange={setEnd} />
      <Field label="Value" value={amount} onChange={setAmount} keyboard="numeric" />
      <Select label="Type" value={amcType} onChange={setAmcType} options={AMC_TYPES.map((t) => ({ key: t, label: t }))} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Renewing…' : 'Renew it'} disabled={busy}
        onPress={async () => {
          setErr(''); setBusy(true);
          try {
            await api.post(`/api/contracts/${contract.id}/renew`, {
              startDate: startDate.trim(), endDate: endDate.trim(),
              amount: Number(amount) || 0, amcType,
            });
            onDone();
          } catch (e) { setErr((e && e.message) || 'Could not renew it.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  docNote: { ...type.small, color: colour.muted, paddingBottom: 4 },
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  end: { ...type.small, color: colour.text, fontWeight: '700' },
  unit: { ...type.tiny, color: colour.muted },
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
  fabRow: { position: 'absolute', left: 16, right: 16, bottom: 18, flexDirection: 'row', gap: 10 },
  fabIn: { position: 'relative', left: 0, right: 0, bottom: 0, flex: 1 },
  fabPlain: { backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line },
  hint: { ...type.small, color: colour.muted, lineHeight: 19 },
});
