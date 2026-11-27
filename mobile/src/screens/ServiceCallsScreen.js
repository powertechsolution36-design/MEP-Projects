/*
 * Service Calls -- the office list, and the engineer's own list, which
 * is the same screen pointed at /mine.
 *
 * An engineer standing in front of the machine can complete the call
 * from here: what was wrong, what was done, parts, gas, and the
 * customer's remark.
 */
import { useMemo, useState } from 'react';
import { View, Text, Linking, StyleSheet } from 'react-native';
import { api, baseUrl } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field } from './EnquiriesScreen';
import { colour, type } from '../theme';
import { rupees, when, due, isOverdue, toneFor, divisionTabs, textOf } from '../lib/format';

const STATUSES = ['Registered', 'Assigned', 'Scheduled', 'Completed'];

export default function ServiceCallsScreen({ route }) {
  const mine = ((route && route.params && route.params.key) || 'service') === 'myservice';

  const [q, setQ] = useState('');
  const [status, setStatus] = useState(mine ? '' : '');
  const [open, setOpen] = useState(null);

  const state = useRecords(mine ? 'svc-mine' : 'svc-all', async () => {
    const r = await api.get(mine ? '/api/service-calls/mine' : '/api/service-calls');
    return (r && (r.serviceCalls || r.rows)) || [];
  }, [mine]);

  const all = state.data || [];

  const tabs = useMemo(() => {
    const c = {};
    for (const x of all) c[x.status] = (c[x.status] || 0) + 1;
    return [
      { key: '', label: 'All', count: all.length },
      ...STATUSES.filter((s) => c[s]).map((s) => ({ key: s, label: s, count: c[s] })),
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
        String(x.complaintNumber || '').includes(s) ||
        String(x.phone || '').includes(s));
    }
    /* Open calls first, then by appointment -- this is a day's work list. */
    return [...list].sort((a, b) => {
      const ao = a.status === 'Completed' ? 1 : 0;
      const bo = b.status === 'Completed' ? 1 : 0;
      if (ao !== bo) return ao - bo;
      return new Date(a.appointmentDate || a.registeredDate || 0) - new Date(b.appointmentDate || b.registeredDate || 0);
    });
  }, [all, status, q]);

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun={mine ? 'task' : 'service call'}
        keyOf={(x) => String(x.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search customer, site, number or phone' }}
        filters={<Chips options={tabs} value={status} onChange={setStatus} />}
        emptyTitle={mine ? 'Nothing assigned to you' : undefined}
        emptyNote={mine ? 'Calls given to you will show here.' : undefined}
        renderItem={({ item: x }) => (
          <Card style={styles.row} onPress={() => setOpen(x)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{x.customer || 'Service call'}</Text>
              <Text style={styles.note} numberOfLines={1}>{textOf(x.site, x.complaintDescription)}</Text>
              <View style={styles.pills}>
                <Pill label={x.status || 'Registered'} tone={toneFor(x.status)} />
                {x.type ? <Pill label={x.type} /> : null}
                {x.division ? <Pill label={x.division} tone="brand" /> : null}
                {x.appointmentDate && x.status !== 'Completed' ? (
                  <Pill label={due(x.appointmentDate)} tone={isOverdue(x.appointmentDate) ? 'danger' : 'muted'} />
                ) : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
      />

      <CallSheet
        call={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />
    </>
  );
}

function CallSheet({ call, onClose, onChanged }) {
  const [form, setForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!call) return null;
  const x = call;
  const r = x.report || {};

  const openReport = async () => {
    setErr(''); setBusy(true);
    try {
      const res = await api.get(`/api/service-calls/${x.id}/report-link`);
      const link = res && (res.url || res.link);
      if (!link) throw new Error('The server did not return a link.');
      await Linking.openURL(link.startsWith('http') ? link : baseUrl + link);
    } catch (e) { setErr((e && e.message) || 'Could not open the report.'); }
    finally { setBusy(false); }
  };

  return (
    <>
      <DetailSheet
        open
        onClose={onClose}
        title={x.customer || 'Service call'}
        subtitle={textOf(x.complaintNumber ? `#${x.complaintNumber}` : null, x.site)}
        pills={[
          { label: x.status || 'Registered', tone: toneFor(x.status) },
          x.type ? { label: x.type } : null,
          x.division ? { label: x.division, tone: 'brand' } : null,
          x.unattended ? { label: 'Unattended', tone: 'danger' } : null,
        ].filter(Boolean)}
        blocks={[
          {
            rows: [
              { label: 'Complaint', value: x.complaintDescription || '—' },
              { label: 'Registered', value: when(x.registeredDate) },
              { label: 'Appointment', value: textOf(when(x.appointmentDate), x.appointmentTime) || '—' },
              { label: 'Engineer', value: x.engineerName || 'Nobody yet' },
              { label: 'Contact', value: textOf(x.contactName, x.contactDesignation) || '—' },
              { label: 'Phone', value: x.phone || '—' },
              { label: 'Address', value: x.site || '—' },
            ],
          },
          x.status === 'Completed' ? {
            heading: 'What was done',
            rows: [
              { label: 'Service', value: r.serviceDescription || '—' },
              { label: 'Make / model', value: textOf(r.make, r.model, r.capacity) || '—' },
              { label: 'Material used', value: r.materialUsed || '—' },
              r.gasFilled ? { label: 'Gas filled', value: textOf(r.gasType, r.gasQtyKg ? `${r.gasQtyKg} kg` : null) } : null,
              r.amount ? { label: 'Amount', value: rupees(r.amount) } : null,
              r.engineerRemark ? { label: 'Engineer', value: r.engineerRemark } : null,
              r.customerRemark ? { label: 'Customer', value: r.customerRemark } : null,
            ],
          } : null,
          x.status === 'Completed' && (r.partsWork || []).length ? {
            heading: 'Parts',
            rows: (r.partsWork || []).map((p) => ({
              label: p.part || '—',
              value: textOf(p.action, p.remark),
            })),
          } : null,
        ]}
        actions={
          <>
            {err ? <Banner text={err} tone="danger" /> : null}
            {x.status !== 'Completed'
              ? <Button label="Complete this call" onPress={() => setForm(true)} />
              : <Button label={busy ? 'Opening…' : 'Open the service report'} onPress={openReport} disabled={busy} />}
            {x.phone ? (
              <Button label={`Call ${x.phone}`} tone="plain" onPress={() => Linking.openURL(`tel:${x.phone}`)} />
            ) : null}
          </>
        }
      />

      {form ? (
        <CompleteForm call={x} onClose={() => setForm(false)} onDone={() => { setForm(false); onChanged(); }} />
      ) : null}
    </>
  );
}

function CompleteForm({ call, onClose, onDone }) {
  const [service, setService] = useState('');
  const [material, setMaterial] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [gas, setGas] = useState('no');
  const [gasType, setGasType] = useState('');
  const [gasQty, setGasQty] = useState('');
  const [amount, setAmount] = useState('');
  const [engineerRemark, setEngineerRemark] = useState('');
  const [customerRemark, setCustomerRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!service.trim()) return setErr('Say what was done.');
    setErr(''); setBusy(true);
    try {
      await api.post(`/api/service-calls/${call.id}/complete`, {
        serviceDescription: service.trim(),
        materialUsed: material.trim() || undefined,
        make: make.trim() || undefined,
        model: model.trim() || undefined,
        gasFilled: gas === 'yes',
        gasType: gas === 'yes' ? (gasType.trim() || undefined) : undefined,
        gasQtyKg: gas === 'yes' && gasQty ? Number(gasQty) : undefined,
        amount: amount ? Number(amount) : undefined,
        engineerRemark: engineerRemark.trim() || undefined,
        customerRemark: customerRemark.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not complete the call.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Complete the call" onClose={onClose}>
      <Field label="What was done" value={service} onChange={setService} placeholder="Cleaned the filters, replaced the capacitor" multiline />
      <Field label="Material used" value={material} onChange={setMaterial} placeholder="Optional" />
      <Field label="Make" value={make} onChange={setMake} placeholder="Samsung" />
      <Field label="Model" value={model} onChange={setModel} placeholder="AM056TNQDKH/TL" />
      <Select label="Gas filled" value={gas} onChange={setGas}
        options={[{ key: 'no', label: 'No' }, { key: 'yes', label: 'Yes' }]} />
      {gas === 'yes' ? (
        <>
          <Field label="Gas type" value={gasType} onChange={setGasType} placeholder="R410A" />
          <Field label="Quantity (kg)" value={gasQty} onChange={setGasQty} placeholder="0" keyboard="numeric" />
        </>
      ) : null}
      <Field label="Chargeable amount" value={amount} onChange={setAmount} placeholder="0" keyboard="numeric" />
      <Field label="Engineer's remark" value={engineerRemark} onChange={setEngineerRemark} placeholder="Optional" multiline />
      <Field label="Customer's remark" value={customerRemark} onChange={setCustomerRemark} placeholder="Optional" multiline />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Complete the call'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  chev: { ...type.title, color: colour.muted },
});
