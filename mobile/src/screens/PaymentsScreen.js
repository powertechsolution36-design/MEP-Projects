/*
 * Payments -- what is owed, what has come in, and recording a part
 * payment or a follow-up call from wherever you happen to be.
 *
 * Pending first and oldest next-call first: this screen is a chase
 * list, so the thing most overdue has to be at the top.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { useAuth } from '../auth/AuthContext';
import { can } from '../lib/can';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, Rows, confirmDelete, confirmAction } from '../components/forms';
import { colour, radius, type } from '../theme';
import { money, rupees, when, due, isOverdue, toneFor, textOf } from '../lib/format';

const MODES = ['Bank Transfer/NEFT', 'Cheque', 'UPI', 'Cash', 'RTGS'];

function paid(p) {
  return (p.partPayments || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
}
function outstanding(p) {
  return Math.max(0, (Number(p.amount) || 0) - paid(p));
}

export default function PaymentsScreen() {
  const { role } = useAuth();
  const mayEdit = can(role, 'payment.ledger');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('Pending');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  /*
   * Owner report (7 Dec 2026): "in my mobile app i can still see the
   * payment without completing milestone."
   *
   * The payments themselves are right: salesOrderCascade writes one
   * Pending payment per milestone the day the order is made, and tells
   * finance so. The website then shows them the way the office reads
   * them -- Pending split into what was added here and what came off a
   * sales order, one collapsed line per order, and a mark on any
   * milestone a project manager has raised. The phone showed a flat
   * list instead, so one job appeared three times and every stage
   * looked due today.
   *
   * This is the website's own arrangement, with one addition the owner
   * asked for the same day: a stage nobody has raised says so.
   */
  const [pendingTab, setPendingTab] = useState('manual');   // the website's default
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const toggleGroup = (key) => setOpenGroups((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const state = useRecords('payments', async () => {
    const r = await api.get('/api/payments');
    return (r && (r.payments || r.rows)) || [];
  });

  const everything = state.data || [];
  /* Owner decision (7 Dec 2026): "it should only be seen after the
     checklist milestone is completed." A milestone taken at a checklist
     point is left out until that point is ticked and signed off -- the
     moment the app raises it to Finance by itself. The server marks
     those `awaitingMilestone`; the records stay in the payload, so the
     outstanding figure still counts the money that is coming. */
  const waiting = useMemo(() => everything.filter((p) => p.awaitingMilestone), [everything]);
  const all = useMemo(() => everything.filter((p) => !p.awaitingMilestone), [everything]);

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

  /* A payment belongs to a sales order when it came off one of its
     milestones; everything else was raised on this screen. The website
     splits the pending pile the same way, and only the pending pile. */
  const onPending = status === 'Pending';
  const pendingManual = useMemo(() => (onPending ? rows.filter((p) => !p.salesOrderId) : []), [rows, onPending]);
  const pendingOrders = useMemo(() => (onPending ? rows.filter((p) => p.salesOrderId) : []), [rows, onPending]);
  const shownPending = pendingTab === 'orders' ? pendingOrders : pendingManual;

  /* One line per sales order, its stages underneath when it is opened.
     A job with three stages was three rows of the same name. */
  const orderGroups = useMemo(() => {
    const byOrder = new Map();
    for (const p of shownPending) {
      const key = String(p.salesOrderId || p.id);
      if (!byOrder.has(key)) {
        byOrder.set(key, {
          key, name: p.projectOrReference, orderNumber: p.orderNumber,
          person: p.personName, phone: p.phone, rows: [],
        });
      }
      byOrder.get(key).rows.push(p);
    }
    const out = [];
    for (const g of byOrder.values()) {
      g.amount = g.rows.reduce((a, p) => a + (p.amount || 0), 0);
      g.received = g.rows.reduce((a, p) => a + paid(p), 0);
      g.balance = g.rows.reduce((a, p) => a + outstanding(p), 0);
      g.raised = g.rows.some((x) => x.raisedToFinance);
      out.push(g);
    }
    return out;
  }, [shownPending]);

  /* What the list actually draws. Off the Pending tab nothing is
     grouped -- the website does not group there either. */
  const display = useMemo(() => {
    if (!onPending) return rows.map((p) => ({ type: 'row', p }));
    if (pendingTab !== 'orders') return shownPending.map((p) => ({ type: 'row', p }));
    return orderGroups.flatMap((g) => [
      { type: 'group', g },
      ...(openGroups.has(g.key) ? g.rows.map((p) => ({ type: 'row', p, inGroup: true })) : []),
    ]);
  }, [onPending, rows, pendingTab, shownPending, orderGroups, openGroups]);

  /* The website puts a banner above the table so a collection request
     cannot be missed. */
  const raised = useMemo(
    () => all.filter((p) => p.status === 'Pending' && p.raisedToFinance),
    [all]
  );

  const owed = useMemo(
    () => (onPending ? shownPending : rows)
      .filter((p) => p.status === 'Pending')
      .reduce((s, p) => s + outstanding(p), 0),
    [rows, shownPending, onPending]
  );

  return (
    <>
      <RecordList
        state={state}
        rows={display}
        count={onPending && pendingTab === 'orders' ? orderGroups.length : (onPending ? shownPending.length : rows.length)}
        noun={onPending && pendingTab === 'orders' ? 'sales order' : 'payment'}
        plural={onPending && pendingTab === 'orders' ? 'sales orders' : 'payments'}
        keyOf={(e) => (e.type === 'group' ? `g-${e.g.key}` : String(e.p.id))}
        search={{ value: q, onChange: setQ, placeholder: 'Search reference, person or phone' }}
        emptyTitle={
          onPending
            ? (pendingTab === 'orders'
              ? 'No sales order payment is pending.'
              : 'Nothing pending here. Excellent!')
            : undefined
        }
        filters={
          <>
            <Chips options={tabs} value={status} onChange={setStatus} />
            {onPending ? (
              <Chips
                options={[
                  { key: 'manual', label: 'Added here', count: pendingManual.length },
                  { key: 'orders', label: 'Sales Order', count: pendingOrders.length },
                ]}
                value={pendingTab}
                onChange={setPendingTab}
                style={{ marginTop: 8 }}
              />
            ) : null}
            {onPending && waiting.length ? (
              <Banner
                text={`${waiting.length} milestone${waiting.length === 1 ? '' : 's'} not shown — the checklist point each is taken at has not been signed off yet.`}
              />
            ) : null}
            {onPending && raised.length ? (
              <Banner
                tone="danger"
                text={`${raised.length} stage${raised.length === 1 ? '' : 's'} raised by a project manager — collection requested`}
              />
            ) : null}
          </>
        }
        countSuffix={owed ? ` · ${money(owed)} outstanding` : ''}
        footer={
          mayEdit ? (
            <Pressable style={styles.fab} onPress={() => setAdding(true)}>
              <Text style={styles.fabText}>Raise a payment</Text>
            </Pressable>
          ) : null
        }
        renderItem={({ item: entry }) => {
          /* One line for the whole sales order; its stages appear under
             it when it is opened, as the website does. */
          if (entry.type === 'group') {
            const g = entry.g;
            const isOpen = openGroups.has(g.key);
            return (
              <Card style={styles.row} onPress={() => toggleGroup(g.key)}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.name} numberOfLines={2}>
                    {isOpen ? '▾ ' : '▸ '}{g.name || 'Sales order'}
                  </Text>
                  <Text style={styles.note} numberOfLines={1}>
                    {textOf(g.orderNumber ? `SO-${g.orderNumber}` : null, g.person, g.phone)}
                  </Text>
                  <View style={styles.pills}>
                    <Pill label={`${g.rows.length} stage${g.rows.length === 1 ? '' : 's'} pending`} tone="muted" />
                    {g.raised ? <Pill label="Raised to finance" tone="danger" /> : null}
                    {g.received ? <Pill label={`${money(g.received)} in`} tone="ok" /> : null}
                  </View>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.amount}>{money(g.balance)}</Text>
                  <Text style={styles.unit}>due</Text>
                </View>
              </Card>
            );
          }

          const p = entry.p;
          const left = outstanding(p);
          const r = p.raisedToFinance;
          return (
            <Card style={[styles.row, entry.inGroup && styles.stage]} onPress={() => setOpen(p)}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={2}>
                  {entry.inGroup ? (p.remark || 'Stage') : (p.projectOrReference || 'Payment')}
                </Text>
                <Text style={styles.note} numberOfLines={1}>
                  {entry.inGroup
                    ? (r
                      ? `Raised by ${r.raisedByName || r.raisedByRole || '—'}${r.collectByDate ? ` · collect by ${when(r.collectByDate)}` : ''}`
                      : '')
                    : textOf(p.personName, p.phone)}
                </Text>
                <View style={styles.pills}>
                  {!entry.inGroup ? <Pill label={p.status || 'Pending'} tone={toneFor(p.status)} /> : null}
                  {/* A stage whose point is not signed off is not drawn at
                      all (owner decision, 7 Dec 2026), so the only mark
                      left to make is on one that HAS been raised. */}
                  {p.status === 'Pending' && p.salesOrderId && r ? (
                    <Pill label={r.priority === 'Urgent' ? 'Raised · URGENT' : 'Raised to finance'} tone="danger" />
                  ) : null}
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
        mayEdit={mayEdit}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />

      {adding ? (
        <NewPaymentForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); state.reload(true); }} />
      ) : null}
    </>
  );
}

function PaymentSheet({ payment, mayEdit, onClose, onChanged }) {
  const [form, setForm] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!payment) return null;
  const p = payment;

  const run = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); onChanged(); }
    catch (e) { setErr((e && e.message) || fail); }
    finally { setBusy(''); }
  };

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
          !mayEdit ? <Banner text="Only Finance and Admin can change the ledger." /> : (
          <>
            {err ? <Banner text={err} tone="danger" /> : null}
            {/* The website's one-tap "Mark Received" (PaymentLedger's
                handleMarkFullyReceived): a receipt for the whole balance,
                which settles the milestone. Offered only while something is
                still outstanding -- there is nothing to settle on a payment
                that is already in full. */}
            {outstanding(p) > 0 ? (
              <Button
                label={busy === 'settle' ? 'Recording…' : `Mark ${rupees(outstanding(p))} received in full`}
                disabled={!!busy}
                onPress={() => confirmAction({
                  title: `Mark ${rupees(outstanding(p))} received in full?`,
                  detail: `This records a receipt for the whole balance on "${p.projectOrReference || 'this payment'}" and settles the milestone.`,
                  yes: 'Record it',
                  onYes: () => run('settle', () => api.post(`/api/payments/${p.id}/part-payments`, {
                    amount: outstanding(p),
                    date: new Date().toISOString().slice(0, 10),
                    mode: 'Bank Transfer/NEFT',
                    remark: 'Marked fully received',
                    invoiceIssued: false,
                  }), 'Could not record it.'),
                })}
              />
            ) : null}
            <Button label="Record a part payment" tone="plain" onPress={() => setForm('part')} disabled={!!busy} />
            <Button label="Log a follow-up call" tone="plain" onPress={() => setForm('call')} disabled={!!busy} />
            <Button label="Edit this payment" tone="plain" onPress={() => setForm('edit')} disabled={!!busy} />
            {/* Received is not a setting: the website shows it as a
                read-only field because the server recomputes it from the
                money in (paymentService.syncPayStatus). Taking the part
                payment off puts the payment -- and the sales-order
                milestone behind it -- straight back to Pending. */}
            {p.status === 'Received' ? (
              <Text style={styles.statusNote}>
                Marked Received because the whole amount is in. If that was a mistake, remove the
                part payment below and it goes back to Pending, along with its sales-order milestone.
              </Text>
            ) : null}
            {(p.partPayments || []).length ? (
              <Button
                label={p.status === 'Received' ? 'Not received? Edit or remove a part payment' : 'Edit or remove a part payment'}
                tone="plain" onPress={() => setForm('parts')} disabled={!!busy} />
            ) : null}
            {p.status === 'Lost' ? (
              <Button
                label={busy === 'restore' ? 'Restoring…' : 'Put it back on the ledger'}
                tone="plain" disabled={!!busy}
                onPress={() => run('restore', () => api.post(`/api/payments/${p.id}/restore`, {}), 'Could not restore it.')}
              />
            ) : p.status !== 'Received' ? (
              <Button label="Write it off as lost" tone="plain" onPress={() => setForm('lost')} disabled={!!busy} />
            ) : null}
            <Button
              label={busy === 'del' ? 'Deleting…' : 'Delete this payment'}
              tone="plain" disabled={!!busy}
              onPress={() => confirmDelete({
                what: 'this payment',
                detail: `${p.projectOrReference || 'It'} will be removed from the ledger, with its part payments.`,
                onYes: () => run('del', () => api.del(`/api/payments/${p.id}`), 'Could not delete it.'),
              })}
            />
          </>
          )
        }
      />

      {form === 'part' ? (
        <PartPaymentForm payment={p} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'call' ? (
        <FollowUpForm payment={p} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'edit' ? (
        <EditPaymentForm payment={p} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'parts' ? (
        <PartsForm payment={p} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'lost' ? (
        <LostForm payment={p} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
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
  const [date, setDate] = useState('');
  const [invoiceIssued, setInvoiced] = useState('no');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const over = Number(amount) > left;

  const save = async () => {
    const v = Number(amount);
    if (!(v > 0)) return setErr('Enter an amount greater than zero.');
    setErr(''); setBusy(true);
    try {
      await api.post(`/api/payments/${payment.id}/part-payments`, {
        amount: v,
        mode,
        date: date.trim() || undefined,
        reference: reference.trim() || undefined,
        remark: remark.trim() || undefined,
        invoiceIssued: invoiceIssued === 'yes',
        /* More than the balance is usually a typo, so the server asks.
           Tapping save on a form that already warns you is the answer. */
        confirmOverpayment: over,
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
      <Field label="Received on" value={date} onChange={setDate} placeholder="Leave blank for today (YYYY-MM-DD)" />
      <Field label="Reference" value={reference} onChange={setReference} placeholder="UTR, cheque number" />
      <Select label="Invoice raised" value={invoiceIssued} onChange={setInvoiced}
        options={[{ key: 'no', label: 'Not yet' }, { key: 'yes', label: 'Yes' }]} />
      <Field label="Remark" value={remark} onChange={setRemark} placeholder="Optional" />
      {over ? <Banner text={`That is more than the ${rupees(left)} outstanding.`} /> : null}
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

function NewPaymentForm({ onClose, onDone }) {
  const [projectOrReference, setRef] = useState('');
  const [amount, setAmount] = useState('');
  const [personName, setPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!projectOrReference.trim()) return setErr('Say what the payment is for.');
    if (!(Number(amount) > 0)) return setErr('Enter an amount greater than zero.');
    setErr(''); setBusy(true);
    try {
      await api.post('/api/payments', {
        projectOrReference: projectOrReference.trim(),
        amount: Number(amount),
        personName: personName.trim(),
        phone: phone.trim(),
        remark: remark.trim(),
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not raise the payment.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Raise a payment" onClose={onClose} height="80%">
      <Field label="What it is for" value={projectOrReference} onChange={setRef} placeholder="KP87 milestone 2" />
      <Field label="Amount" value={amount} onChange={setAmount} keyboard="numeric" placeholder="0" />
      <Field label="Who to chase" value={personName} onChange={setPerson} placeholder="Their accounts person" />
      <Field label="Phone" value={phone} onChange={setPhone} keyboard="phone-pad" />
      <Field label="Remark" value={remark} onChange={setRemark} multiline />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Raising…' : 'Raise it'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

function EditPaymentForm({ payment, onClose, onDone }) {
  /* The same control the website's Edit Payment Record carries. Received
     is not a stored setting -- the server recomputes it from the money in
     (paymentService.syncPayStatus) -- so choosing "Not received" takes the
     part payments off, which is what actually moves the payment, and the
     sales-order milestone behind it, back to Pending. */
  const parts = payment.partPayments || [];
  const [status, setStatus] = useState('Received');
  const undoing = payment.status === 'Received' && status === 'Not received';
  const [projectOrReference, setRef] = useState(payment.projectOrReference || '');
  const [amount, setAmount] = useState(payment.amount !== undefined ? String(payment.amount) : '');
  const [personName, setPerson] = useState(payment.personName || '');
  const [phone, setPhone] = useState(payment.phone || '');
  const [remark, setRemark] = useState(payment.remark || '');
  const [lastCallDate, setLast] = useState(payment.lastCallDate ? String(payment.lastCallDate).slice(0, 10) : '');
  const [nextCallDate, setNext] = useState(payment.nextCallDate ? String(payment.nextCallDate).slice(0, 10) : '');
  const [discussionNotes, setNotes] = useState(payment.discussionNotes || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const send = async () => {
    setErr(''); setBusy(true);
    try {
      /* The entries go first: while they stand, the server will not let the
         amount be set below them. */
      if (undoing) {
        for (const part of parts) {
          // eslint-disable-next-line no-await-in-loop
          await api.del(`/api/payments/${payment.id}/part-payments/${part.id}`);
        }
      }
      await api.patch(`/api/payments/${payment.id}/milestone`, {
        projectOrReference: projectOrReference.trim(),
        amount: Number(amount) || 0,
        personName: personName.trim(),
        phone: phone.trim(),
        remark: remark.trim(),
        lastCallDate: lastCallDate.trim() || undefined,
        nextCallDate: nextCallDate.trim() || undefined,
        discussionNotes: discussionNotes.trim(),
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the payment.'); }
    finally { setBusy(false); }
  };

  const save = () => {
    if (!undoing) return send();
    return confirmAction({
      title: 'Mark this as not received?',
      detail: `The ${parts.length} payment ${parts.length === 1 ? 'entry' : 'entries'} recorded against it, `
        + `${rupees(paid(payment))} in all, will be removed. The payment goes back to Pending Payments, `
        + 'and so does its sales order milestone.',
      yes: 'Mark it not received',
      onYes: send,
    });
  };

  return (
    <FormSheet title="Edit this payment" onClose={onClose}>
      <Field label="What it is for" value={projectOrReference} onChange={setRef} />
      <Field label="Amount" value={amount} onChange={setAmount} keyboard="numeric" />
      <Field label="Who to chase" value={personName} onChange={setPerson} />
      <Field label="Phone" value={phone} onChange={setPhone} keyboard="phone-pad" />
      <Field label="Last call" value={lastCallDate} onChange={setLast} placeholder="YYYY-MM-DD" />
      <Field label="Next call" value={nextCallDate} onChange={setNext} placeholder="YYYY-MM-DD" />
      <Field label="Notes" value={discussionNotes} onChange={setNotes} multiline />
      <Field label="Remark" value={remark} onChange={setRemark} multiline />

      {payment.status === 'Received' ? (
        <>
          <Select label="Status" value={status} onChange={setStatus}
            options={[{ key: 'Received', label: 'Received' }, { key: 'Not received', label: 'Not received' }]} />
          {undoing ? (
            <Banner
              tone="danger"
              text={`Saving removes the ${parts.length} ${parts.length === 1 ? 'entry' : 'entries'} recorded against this payment, `
                + `${rupees(paid(payment))} in all, and puts it back on Pending Payments along with its sales order milestone.`}
            />
          ) : null}
        </>
      ) : null}

      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save the payment'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

function PartsForm({ payment, onClose, onDone }) {
  const list = payment.partPayments || [];
  const [i, setI] = useState('0');
  const n = Number(i);
  const row = list[n] || {};
  const [amount, setAmount] = useState(row.amount !== undefined ? String(row.amount) : '');
  const [date, setDate] = useState(row.date ? String(row.date).slice(0, 10) : '');
  const [mode, setMode] = useState(row.mode || MODES[0]);
  const [reference, setReference] = useState(row.reference || '');
  const [remark, setRemark] = useState(row.remark || '');
  const [invoiced, setInvoiced] = useState(row.invoiceIssued ? 'yes' : 'no');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const id = row.id || row._id;
  const base = `/api/payments/${payment.id}/part-payments/${id}`;

  const run = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); onDone(); }
    catch (e) { setErr((e && e.message) || fail); }
    finally { setBusy(''); }
  };

  return (
    <FormSheet title="Part payments" onClose={onClose}>
      <Select label="Which one" value={i} onChange={(v) => {
        setI(v);
        const r = list[Number(v)] || {};
        setAmount(r.amount !== undefined ? String(r.amount) : '');
        setDate(r.date ? String(r.date).slice(0, 10) : '');
        setMode(r.mode || MODES[0]);
        setReference(r.reference || '');
        setRemark(r.remark || '');
        setInvoiced(r.invoiceIssued ? 'yes' : 'no');
      }}
        options={list.map((r, k) => ({ key: String(k), label: `${rupees(r.amount)} — ${when(r.date)}`, note: r.reference }))} />

      <Field label="Amount" value={amount} onChange={setAmount} keyboard="numeric" />
      <Field label="Date" value={date} onChange={setDate} placeholder="YYYY-MM-DD" />
      <Select label="How it came in" value={mode} onChange={setMode} options={MODES.map((m) => ({ key: m, label: m }))} />
      <Field label="Reference" value={reference} onChange={setReference} />
      <Field label="Remark" value={remark} onChange={setRemark} />
      <Select label="Invoice raised" value={invoiced} onChange={setInvoiced}
        options={[{ key: 'no', label: 'Not yet' }, { key: 'yes', label: 'Yes' }]} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy === 'save' ? 'Saving…' : 'Save this part payment'} disabled={!!busy}
        onPress={() => run('save', () => api.patch(base, {
          amount: Number(amount) || 0,
          date: date.trim() || undefined,
          mode,
          reference: reference.trim(),
          remark: remark.trim(),
          invoiceIssued: invoiced === 'yes',
        }), 'Could not save it.')} />
      <Button label={busy === 'del' ? 'Removing…' : 'Remove this part payment'} tone="plain" disabled={!!busy}
        onPress={() => confirmDelete({
          what: 'this part payment',
          detail: `${rupees(row.amount)} received on ${when(row.date)} will be removed, and the outstanding goes back up.`,
          onYes: () => run('del', () => api.del(base), 'Could not remove it.'),
        })} />
    </FormSheet>
  );
}

function LostForm({ payment, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <FormSheet title="Write it off as lost" onClose={onClose} height="56%">
      <Banner text="Only a payment with nothing received against it can be written off." />
      <Field label="Why" value={reason} onChange={setReason} placeholder="The reason, for the record" multiline />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Write it off'} disabled={busy}
        onPress={async () => {
          if (!reason.trim()) return setErr('Give a reason.');
          setErr(''); setBusy(true);
          try { await api.post(`/api/payments/${payment.id}/lost`, { reason: reason.trim() }); onDone(); }
          catch (e) { setErr((e && e.message) || 'Could not write it off.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  statusNote: { ...type.small, color: colour.muted, lineHeight: 19, paddingHorizontal: 2, paddingBottom: 2 },
  /* A stage sits inset under its sales order, so the eye can see it
     belongs to the line above. */
  stage: { marginLeft: 16 },
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  amount: { ...type.body, color: colour.text, fontWeight: '700' },
  unit: { ...type.tiny, color: colour.muted },
  hint: { ...type.small, color: colour.muted },
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
});
