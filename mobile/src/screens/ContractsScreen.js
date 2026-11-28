/*
 * AMC / PM List -- the contracts, when each one expires, and the
 * preventive-maintenance visits due under it.
 *
 * Expiring Soon is the whole point of this list, so the status the
 * server derives (expired / within 45 days / active) drives both the
 * sort and the colour.
 */
import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field } from './EnquiriesScreen';
import { colour, type } from '../theme';
import { money, rupees, when, due, toneFor, divisionTabs, textOf } from '../lib/format';

const MODES = ['Bank Transfer/NEFT', 'Cheque', 'UPI', 'Cash', 'RTGS'];
const ORDER = { Expired: 0, 'Expiring Soon': 1, Active: 2 };

export default function ContractsScreen() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);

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

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="contract"
        keyOf={(x) => String(x.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search customer, site or phone' }}
        filters={<Chips options={tabs} value={status} onChange={setStatus} />}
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

      <ContractSheet
        contract={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />
    </>
  );
}

function ContractSheet({ contract, onClose, onChanged }) {
  const [form, setForm] = useState(null);
  if (!contract) return null;
  const x = contract;
  const visits = x.scheduledVisits || [];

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
            <Button label="Record the payment" onPress={() => setForm('pay')} />
            {visits.some((v) => !v.completedDate)
              ? <Button label="Mark a PM visit done" tone="plain" onPress={() => setForm('visit')} />
              : null}
          </>
        }
      />

      {form === 'pay' ? (
        <PaymentForm contract={x} onClose={() => setForm(null)} onDone={() => { setForm(null); onChanged(); }} />
      ) : null}
      {form === 'visit' ? (
        <VisitForm contract={x} onClose={() => setForm(null)} onDone={() => { setForm(null); onChanged(); }} />
      ) : null}
    </>
  );
}

function PaymentForm({ contract, onClose, onDone }) {
  const [amount, setAmount] = useState(String(contract.amount || ''));
  const [mode, setMode] = useState(MODES[0]);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    const v = Number(amount);
    if (!(v > 0)) return setErr('Enter an amount greater than zero.');
    setErr(''); setBusy(true);
    try {
      await api.post(`/api/contracts/${contract.id}/payment`, {
        status: 'Paid', amountPaid: v, mode, reference: reference.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not record the payment.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Record the AMC payment" onClose={onClose} height="76%">
      <Field label="Amount paid" value={amount} onChange={setAmount} placeholder="0" keyboard="numeric" />
      <Select label="How it came in" value={mode} onChange={setMode} options={MODES.map((m) => ({ key: m, label: m }))} />
      <Field label="Reference" value={reference} onChange={setReference} placeholder="UTR, cheque number" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Record it'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

function VisitForm({ contract, onClose, onDone }) {
  const visits = contract.scheduledVisits || [];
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
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the visit.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Mark a PM visit done" onClose={onClose} height="66%">
      <Select
        label="Which visit"
        value={idx}
        onChange={setIdx}
        options={open.map((x) => ({ key: String(x.i), label: x.v.month || `Visit ${x.i + 1}` }))}
      />
      <Field label="Done on" value={date} onChange={setDate} placeholder="Leave blank for today (YYYY-MM-DD)" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Mark it done'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  end: { ...type.small, color: colour.text, fontWeight: '700' },
  unit: { ...type.tiny, color: colour.muted },
});
