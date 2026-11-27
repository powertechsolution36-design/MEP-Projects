/*
 * Payments -- what is owed, what has come in, and recording a part
 * payment or a follow-up call from wherever you happen to be.
 *
 * Pending first and oldest next-call first: this screen is a chase
 * list, so the thing most overdue has to be at the top.
 */
import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field } from './EnquiriesScreen';
import { colour, type } from '../theme';
import { money, rupees, when, due, isOverdue, toneFor, textOf } from '../lib/format';

const MODES = ['Bank Transfer/NEFT', 'Cheque', 'UPI', 'Cash', 'RTGS'];

function paid(p) {
  return (p.partPayments || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
}
function outstanding(p) {
  return Math.max(0, (Number(p.amount) || 0) - paid(p));
}

export default function PaymentsScreen() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('Pending');
  const [open, setOpen] = useState(null);

  const state = useRecords('payments', async () => {
    const r = await api.get('/api/payments');
    return (r && (r.payments || r.rows)) || [];
  });

  const all = state.data || [];

  const tabs = useMemo(() => {
    const c = {};
    for (const p of all) c[p.status] = (c[p.status] || 0) + 1;
    return [
      { key: '', label: 'All', count: all.length },
      ...['Pending', 'Received', 'Lost'].filter((s) => c[s]).map((s) => ({ key: s, label: s, count: c[s] })),
    ];
  }, [all]);

  const rows = useMemo(() => {
    let list = all;
    if (status) list = list.filter((p) => p.status === status);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((p) =>
        String(p.projectOrReference || '').toLowerCase().includes(s) ||
        String(p.personName || '').toLowerCase().includes(s) ||
        String(p.phone || '').includes(s));
    }
    return [...list].sort((a, b) => {
      const x = a.nextCallDate ? new Date(a.nextCallDate).getTime() : Infinity;
      const y = b.nextCallDate ? new Date(b.nextCallDate).getTime() : Infinity;
      return x - y;
    });
  }, [all, status, q]);

  const owed = useMemo(
    () => rows.filter((p) => p.status === 'Pending').reduce((s, p) => s + outstanding(p), 0),
    [rows]
  );

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="payment"
        keyOf={(p) => String(p.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search reference, person or phone' }}
        filters={<Chips options={tabs} value={status} onChange={setStatus} />}
        countSuffix={owed ? ` · ${money(owed)} outstanding` : ''}
        renderItem={({ item: p }) => {
          const left = outstanding(p);
          return (
            <Card style={styles.row} onPress={() => setOpen(p)}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={2}>{p.projectOrReference || 'Payment'}</Text>
                <Text style={styles.note} numberOfLines={1}>{textOf(p.personName, p.phone)}</Text>
                <View style={styles.pills}>
                  <Pill label={p.status || 'Pending'} tone={toneFor(p.status)} />
                  {p.nextCallDate && p.status === 'Pending' ? (
                    <Pill label={`Call ${due(p.nextCallDate)}`} tone={isOverdue(p.nextCallDate) ? 'danger' : 'muted'} />
                  ) : null}
                  {paid(p) ? <Pill label={`${money(paid(p))} in`} tone="ok" /> : null}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.amount}>{money(p.status === 'Pending' ? left : p.amount)}</Text>
                <Text style={styles.unit}>{p.status === 'Pending' ? 'due' : ''}</Text>
              </View>
            </Card>
          );
        }}
      />

      <PaymentSheet
        payment={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />
    </>
  );
}

function PaymentSheet({ payment, onClose, onChanged }) {
  const [form, setForm] = useState('');
  if (!payment) return null;
  const p = payment;

  return (
    <>
      <DetailSheet
        open
        onClose={onClose}
        title={p.projectOrReference || 'Payment'}
        subtitle={textOf(p.personName, p.phone)}
        pills={[{ label: p.status || 'Pending', tone: toneFor(p.status) }]}
        blocks={[
          {
            rows: [
              { label: 'Amount', value: rupees(p.amount), strong: true },
              { label: 'Received so far', value: rupees(paid(p)) },
              { label: 'Outstanding', value: rupees(outstanding(p)), strong: true },
              { label: 'Received on', value: when(p.receivedDate) },
              { label: 'Last call', value: when(p.lastCallDate) },
              { label: 'Next call', value: `${when(p.nextCallDate)}${p.nextCallDate ? ` (${due(p.nextCallDate)})` : ''}` },
              p.discussionNotes ? { label: 'Notes', value: p.discussionNotes } : null,
              p.remark ? { label: 'Remark', value: p.remark } : null,
            ],
          },
          {
            heading: `Part payments${(p.partPayments || []).length ? ` · ${p.partPayments.length}` : ''}`,
            rows: (p.partPayments || []).map((x) => ({
              label: when(x.date),
              value: textOf(rupees(x.amount), x.reference, x.invoiceIssued ? 'invoiced' : null),
            })),
            empty: 'Nothing received against this yet.',
          },
          p.status === 'Lost' ? {
            heading: 'Written off',
            rows: [
              { label: 'Reason', value: p.lostReason || '—' },
              { label: 'On', value: when(p.lostDate) },
            ],
          } : null,
        ]}
        actions={
          <>
            <Button label="Record a part payment" onPress={() => setForm('part')} />
            <Button label="Log a follow-up call" tone="plain" onPress={() => setForm('call')} />
          </>
        }
      />

      {form === 'part' ? (
        <PartPaymentForm payment={p} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'call' ? (
        <FollowUpForm payment={p} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
    </>
  );
}

function PartPaymentForm({ payment, onClose, onDone }) {
  const left = outstanding(payment);
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState(MODES[0]);
  const [reference, setReference] = useState('');
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    const v = Number(amount);
    if (!(v > 0)) return setErr('Enter an amount greater than zero.');
    setErr(''); setBusy(true);
    try {
      await api.post(`/api/payments/${payment.id}/part-payments`, {
        amount: v, mode, reference: reference.trim() || undefined, remark: remark.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not record that.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Record a part payment" onClose={onClose} height="82%">
      <Text style={styles.hint}>{rupees(left)} outstanding on {payment.projectOrReference || 'this payment'}.</Text>
      <Field label="Amount received" value={amount} onChange={setAmount} placeholder="0" keyboard="numeric" />
      <Select label="How it came in" value={mode} onChange={setMode} options={MODES.map((m) => ({ key: m, label: m }))} />
      <Field label="Reference" value={reference} onChange={setReference} placeholder="UTR, cheque number" />
      <Field label="Remark" value={remark} onChange={setRemark} placeholder="Optional" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Record it'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

function FollowUpForm({ payment, onClose, onDone }) {
  const [notes, setNotes] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!notes.trim()) return setErr('Say what was discussed.');
    setErr(''); setBusy(true);
    try {
      await api.post(`/api/payments/${payment.id}/follow-up`, {
        discussionNotes: notes.trim(),
        nextCallDate: nextDate.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the call.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Log a follow-up call" onClose={onClose} height="72%">
      <Field label="What was discussed" value={notes} onChange={setNotes} placeholder="Spoke to accounts, cheque next week" multiline />
      <Field label="Call again on (optional)" value={nextDate} onChange={setNextDate} placeholder="YYYY-MM-DD" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save the call'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  amount: { ...type.body, color: colour.text, fontWeight: '700' },
  unit: { ...type.tiny, color: colour.muted },
  hint: { ...type.small, color: colour.muted },
});
