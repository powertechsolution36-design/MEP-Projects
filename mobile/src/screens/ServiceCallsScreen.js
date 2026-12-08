/*
 * Service Calls -- the office list, and the engineer's own list, which
 * is the same screen pointed at /mine.
 *
 * An engineer standing in front of the machine can complete the call
 * from here: what was wrong, what was done, parts, gas, and the
 * customer's remark.
 */
import { useMemo, useState } from 'react';
import { useEffect } from 'react';
import { View, Text, Pressable, Linking, StyleSheet } from 'react-native';
import { api, baseUrl } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { useAuth } from '../auth/AuthContext';
import { can } from '../lib/can';
import { Card, Pill, Chips, Button, Banner, Segments } from '../components/ui';
import { Select, PickerModal, Field as PickField } from '../components/Picker';
import { FormSheet, Field, Rows, confirmDelete, confirmAction, DateField, TimeField } from '../components/forms';
import SignaturePad from '../components/SignaturePad';
import { colour, radius, type } from '../theme';
import { rupees, when, due, isOverdue, toneFor, divisionTabs, textOf, DIVISIONS } from '../lib/format';
import { useSort, modesFor } from '../components/sort';
import { openDocument } from '../lib/openDoc';

const STATUSES = ['Registered', 'Assigned', 'Scheduled', 'Completed'];
/* The server checks the gas against this list. */
const GAS_TYPES = ['R22', 'R32', 'R410A', 'R407C', 'R134a', 'R290', 'Other'];

/* The service report, exactly as the website and the server define it.
   The six checks are a fixed set -- the server rejects any other key --
   and a call cannot be completed until every one of them is answered. */
const REPORT_CHECKS = ['Cooling Testing', 'Gas Pressure', 'Filter Clean', 'Indoor Coil', 'Outdoor Coil', 'Body Cleaning'];
const CHECK_DONE = 'Done';
const CHECK_NOT_DONE = 'Not done';
const SERVICE_TYPES = ['Installation', 'Warranty', 'AMC', 'Chargeable'];

/* What the Service Type starts at, copied from the website. */
function defaultServiceType(call) {
  if (!call) return 'Chargeable';
  if (call.type === 'PM') return 'AMC';
  if (call.coverage === 'AMC') return 'AMC';
  if (call.coverage === 'Warranty') return 'Warranty';
  return 'Chargeable';
}

export default function ServiceCallsScreen({ route }) {
  const { role } = useAuth();
  const mayManage = can(role, 'service.manage');
  const params = (route && route.params) || {};
  const mine = (params.key || 'service') === 'myservice';

  const [q, setQ] = useState('');
  const [status, setStatus] = useState(mine ? '' : '');
  const [open, setOpen] = useState(null);
  const [raising, setRaising] = useState('');   // 'complaint' | 'pm'

  const state = useRecords(mine ? 'svc-mine' : 'svc-all', async () => {
    const r = await api.get(mine ? '/api/service-calls/mine' : '/api/service-calls');
    return (r && (r.serviceCalls || r.rows)) || [];
  }, [mine]);

  const all = state.data || [];

  /* Arriving from Daily Tasks, which lists a person's service calls
     alongside everything else they have been given: open that one call. */
  const [consumed, setConsumed] = useState(false);
  useEffect(() => {
    if (consumed || !params.openId) return;
    const hit = all.find((c) => String(c.id) === String(params.openId));
    if (!hit) return;
    setConsumed(true);
    setOpen(hit);
  }, [params.openId, all, consumed]);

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

  const toSend = useReportsToSend(!mine && mayManage);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({ due: true });
  const [sort, setSort] = useSort(`serviceCalls-${mine ? 'mine' : 'all'}`, sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (x) => x.customer, due: (x) => x.appointmentDate }}
        state={state}
        rows={rows}
        noun={mine ? 'task' : 'service call'}
        keyOf={(x) => String(x.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search customer, site, number or phone' }}
        filters={(
          <>
            <Chips options={tabs} value={status} onChange={setStatus} />
            {toSend.length ? (
              <Card style={styles.queue}>
                <Text style={styles.queueTitle}>Reports to send ({toSend.length})</Text>
                <Text style={styles.queueNote}>
                  Completed by the engineer — open each one and send the report to the client on WhatsApp.
                </Text>
                {toSend.map((c) => (
                  <Pressable key={String(c.id)} style={styles.queueRow} onPress={() => setOpen(c)}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.queueWho} numberOfLines={2}>
                        {c.complaintNumber ? `PSC-${c.complaintNumber} ` : ''}{c.customer || 'Service call'}
                      </Text>
                      <Text style={styles.queueWhen} numberOfLines={1}>
                        {textOf(c.site, c.engineer ? `by ${c.engineer}` : '', c.completedAt ? when(c.completedAt) : '')}
                      </Text>
                    </View>
                    <Text style={styles.queueGo}>Send report</Text>
                  </Pressable>
                ))}
              </Card>
            ) : null}
          </>
        )}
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
        footer={
          mine || !mayManage ? null : (
            <View style={styles.fabRow}>
              <Pressable style={[styles.fab, { flex: 1 }]} onPress={() => setRaising('complaint')}>
                <Text style={styles.fabText}>New complaint</Text>
              </Pressable>
              <Pressable style={[styles.fab, styles.fabPlain, { flex: 1 }]} onPress={() => setRaising('pm')}>
                <Text style={[styles.fabText, { color: colour.brand }]}>PM visit</Text>
              </Pressable>
            </View>
          )
        }
      />

      {raising === 'complaint' ? (
        <ComplaintForm onClose={() => setRaising('')} onDone={() => { setRaising(''); state.reload(true); }} />
      ) : null}
      {raising === 'pm' ? (
        <PmForm onClose={() => setRaising('')} onDone={() => { setRaising(''); state.reload(true); }} />
      ) : null}

      <CallSheet
        call={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />
    </>
  );
}

/* A call carries only engineerId; the name lives in the engineer list,
   so the sheet resolves it the same way the assign form does. A role that
   may not read that list simply leaves the row unnamed rather than
   failing the whole sheet. */
function useEngineerName(call) {
  const id = call && call.engineerId ? String(call.engineerId) : '';
  const [name, setName] = useState('');
  useEffect(() => {
    let live = true;
    if (!id) { setName(''); return undefined; }
    (async () => {
      try {
        const r = await api.get('/api/service-calls/engineer-candidates');
        const list = (r && (r.candidates || r.engineers)) || [];
        const hit = list.find((e) => String(e.id) === id);
        if (live) setName((hit && hit.name) || '');
      } catch { /* not permitted to read the list: leave it unnamed */ }
    })();
    return () => { live = false; };
  }, [id]);
  return name;
}

/* The office's WhatsApp queue, copied from the website's service call list:
   calls the engineer has finished whose report has not been sent to the
   client yet. The website shows it to admin / service_mgr / solar_pm only,
   which is the same set as service.manage. */
function useReportsToSend(enabled) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    if (!enabled) { setRows([]); return; }
    let live = true;
    api.get('/api/service-calls/reports-to-send')
      .then((r) => { if (live) setRows((r && (r.serviceCalls || r.rows)) || []); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [enabled]);
  return rows;
}

function CallSheet({ call, onClose, onChanged }) {
  const { user, role } = useAuth();
  const [form, setForm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const engineerName = useEngineerName(call);

  /*
   * Owner report (4 Dec 2026): "in service report the information that
   * comes filled from the AMC record like it does in the web app does
   * not show in the app."
   *
   * It could not. The list endpoint returns the call without the
   * client's machine; only GET /api/service-calls/:id adds it
   * (serviceCallService.getServiceCall -> amcEquipment, owner request
   * 19 Nov 2026). The phone was opening the sheet straight from the
   * row it already had, so amcEquipment was never fetched and the
   * report form had nothing to fill from. The website fetches the one
   * call; so does this now.
   */
  const detail = useRecords(`service-call-${call ? call.id : 'none'}`, async () => {
    if (!call) return null;
    const res = await api.get(`/api/service-calls/${call.id}`);
    return (res && (res.serviceCall || res)) || null;
  }, [call ? call.id : '']);

  if (!call) return null;
  /* The row is what was already on screen; the fetched record adds the
     AMC machine and any field the list trims. Offline, the row stands. */
  const x = { ...call, ...(detail.data || {}) };
  const r = x.report || {};

  /* The website's own gates (ServiceCallDetail lines 204-206, and the
     server beside them). An engineer works the call he was sent to; he
     does not hand it to somebody else, change the client's details or
     delete it -- the server refuses all three, so offering them was
     only ever a button that produced an error. */
  const mayManage = can(role, 'service.manage');
  const isAssignedEngineer = Boolean(
    x.engineerId && user && String(x.engineerId) === String(user.id)
  );
  const mayWorkOnIt = mayManage || isAssignedEngineer;
  const mayDelete = role === 'admin';

  const openReport = async () => {
    setErr(''); setBusy(true);
    try {
      const res = await api.get(`/api/service-calls/${x.id}/report-link`);
      /* The server hands back a one-off token; the report itself lives at
         the public address, as the website builds it. */
      const token = res && (res.reportToken || res.token);
      const link = token
        ? `${baseUrl}/api/public/service-reports/${token}`
        : (res && (res.url || res.link));
      if (!link) throw new Error('The server did not return a link.');
      await openDocument(link.startsWith('http') ? link : baseUrl + link);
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
              { label: 'Engineer', value: x.engineerName || engineerName || 'Nobody yet' },
              { label: 'Contact', value: textOf(x.contactName, x.contactDesignation) || '—' },
              { label: 'Phone', value: x.phone || '—' },
              { label: 'Address', value: x.site || '—' },
            ],
          },
          x.status === 'Completed' ? {
            heading: 'What was done',
            rows: [
              { label: 'Service', value: r.serviceDescription || '—' },
              { label: 'Make', value: r.make || '—' },
              { label: 'Type', value: r.model || '—' },
              { label: 'Capacity', value: r.capacity || '—' },
              { label: 'System', value: r.type || '—' },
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
            {x.status !== 'Completed' ? (
              <>
                {mayWorkOnIt ? (
                  <Button label="Complete this call" onPress={() => setForm('complete')} />
                ) : null}
                {mayManage ? (
                  <Button label="Assign the engineer" tone="plain" onPress={() => setForm('assign')} />
                ) : null}
                {/* Owner request (4 Dec 2026): move a visit that is already
                    set, without going through Assign -- which would rewrite
                    the engineer. Only shown once there is a date to move. */}
                {mayManage && x.appointmentDate ? (
                  <Button label="Move the visit" tone="plain" onPress={() => setForm('reschedule')} />
                ) : null}
              </>
            ) : (
              <>
                <Button label={busy ? 'Opening…' : 'Open the service report'} onPress={openReport} disabled={busy} />
                {mayWorkOnIt ? (
                  <Button label="Correct the report" tone="plain" onPress={() => setForm('report')} />
                ) : null}
                {mayManage && x.reportSendStatus !== 'Sent' ? (
                  <Button
                    label={busy ? 'Saving…' : 'Mark the report sent'}
                    tone="plain"
                    disabled={busy}
                    onPress={async () => {
                      setErr(''); setBusy(true);
                      try { await api.post(`/api/service-calls/${x.id}/report-sent`, {}); onChanged(); }
                      catch (e) { setErr((e && e.message) || 'Could not mark it sent.'); }
                      finally { setBusy(false); }
                    }}
                  />
                ) : null}
              </>
            )}
            {mayManage ? (
              <Button label="Correct the customer details" tone="plain" onPress={() => setForm('client')} />
            ) : null}
            {x.phone ? (
              <Button label={`Call ${x.phone}`} tone="plain" onPress={() => Linking.openURL(`tel:${x.phone}`)} />
            ) : null}
            {mayDelete ? (
            <Button
              label={busy ? 'Deleting…' : 'Delete this call'}
              tone="plain"
              disabled={busy}
              onPress={() => confirmDelete({
                what: 'this service call',
                detail: `${x.customer || 'The call'} will be removed, with its report.`,
                onYes: async () => {
                  setErr(''); setBusy(true);
                  try { await api.del(`/api/service-calls/${x.id}`); onChanged(); }
                  catch (e) { setErr((e && e.message) || 'Could not delete the call.'); }
                  finally { setBusy(false); }
                },
              })}
            />
            ) : null}
          </>
        }
      />

      {form === 'complete' ? (
        <CompleteForm call={x} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'assign' ? (
        <AssignForm call={x} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'reschedule' ? (
        <RescheduleForm call={x} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'client' ? (
        <ClientDetailsForm call={x} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
      {form === 'report' ? (
        <CompleteForm call={x} editing onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />
      ) : null}
    </>
  );
}

function CompleteForm({ call, editing, onClose, onDone }) {
  const r0 = (call && call.report) || {};
  /* Owner request (19 Nov 2026): "Use detail from AMC/PM list of AMC
     client to Automatically fill service report make, model and
     capacity." The server sends the client's own machine with the call
     (amcEquipment); it fills these four where the report has nothing
     yet, and whatever the engineer types wins over it. Same four
     fields, same order of preference, as the website. */
  const amc = (call && call.amcEquipment) || {};
  const [make, setMake] = useState(r0.make || amc.make || '');
  const [model, setModel] = useState(r0.model || amc.model || '');
  const [capacity, setCapacity] = useState(r0.capacity || amc.capacity || '');
  const [equipType, setEquipType] = useState(r0.type || amc.type || '');
  const [material, setMaterial] = useState(r0.materialUsed || '');
  const [serviceType, setServiceType] = useState(r0.serviceType || defaultServiceType(call));
  const [amount, setAmount] = useState(r0.amount ? String(r0.amount) : '');
  const [service, setService] = useState(r0.serviceDescription || '');
  const [checks, setChecks] = useState(() => {
    const seed = {};
    REPORT_CHECKS.forEach((k) => { seed[k] = (r0.checklistResults && r0.checklistResults[k]) || ''; });
    return seed;
  });
  const [gas, setGas] = useState(r0.gasFilled ? 'yes' : 'no');
  const [gasType, setGasType] = useState(r0.gasType || '');
  const [gasQty, setGasQty] = useState(r0.gasQtyKg ? String(r0.gasQtyKg) : '');
  const [engineerRemark, setEngineerRemark] = useState(r0.engineerRemark || '');
  const [customerRemark, setCustomerRemark] = useState(r0.customerRemark || '');
  const [parts, setParts] = useState(r0.partsWork || []);
  const [signature, setSignature] = useState(call.clientSignatureImage || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  /* What the website says is still needed before the call can be
     completed, and what the server refuses it for: the description, an
     answer to every one of the six checks, and Repaired or Replaced
     against every part that was written down. */
  const missing = [];
  if (!service.trim()) missing.push('What was done');
  REPORT_CHECKS.forEach((k) => {
    if (checks[k] !== CHECK_DONE && checks[k] !== CHECK_NOT_DONE) missing.push(k);
  });
  (parts || []).forEach((x) => {
    const name = String(x.part || '').trim();
    if (name && x.action !== 'Repaired' && x.action !== 'Replaced') {
      missing.push(`Repaired or replaced for “${name}”`);
    }
  });

  const payload = () => ({
    make: make.trim() || undefined,
    model: model.trim() || undefined,
    capacity: capacity.trim() || undefined,
    type: equipType.trim() || undefined,
    materialUsed: material.trim() || undefined,
    serviceDescription: service.trim(),
    checklistResults: checks,
    serviceType,
    amount: amount ? Number(amount) : 0,
    engineerRemark: engineerRemark.trim() || undefined,
    customerRemark: customerRemark.trim() || undefined,
    partsWork: (parts || [])
      .filter((x) => (x.part || '').trim())
      .map((x) => ({ part: x.part.trim(), action: x.action || 'Repaired', remark: (x.remark || '').trim() })),
    gasFilled: gas === 'yes',
    gasType: gas === 'yes' ? gasType : '',
    gasQtyKg: gas === 'yes' && gasQty ? Number(gasQty) : 0,
  });

  const send = async (fn) => {
    setErr(''); setBusy(true);
    try { await fn(); onDone(); }
    catch (e) { setErr((e && e.message) || 'Could not save the report.'); }
    finally { setBusy(false); }
  };

  /* Correcting the report saves whatever is there; completing is the
     one-way step, so it waits for the whole report and the client's
     signature, and asks first. */
  const saveDraft = () => send(() => api.put(`/api/service-calls/${call.id}/report`, payload()));
  const complete = () => {
    if (missing.length) return setErr(`Fill the report first. Still needed: ${missing.join(', ')}.`);
    if (!signature) return setErr('Client signature is required to complete.');
    return confirmAction({
      title: 'Complete this service call?',
      detail: 'This cannot be undone.',
      yes: 'Complete it',
      onYes: () => send(() => api.post(`/api/service-calls/${call.id}/complete`, {
        clientSignatureImage: signature,
        ...payload(),
      })),
    });
  };

  return (
    <FormSheet title={editing ? 'Correct the report' : 'Complete the call'} onClose={onClose}>
      {/* Owner request (20 Nov 2026): "In Service Record change the name
          of Model to Type and Type to System." The stored names stay --
          renaming report.model would break every report already written
          -- so these are labels only, matching the printed report and
          the website field for field. */}
      <Field label="Make" value={make} onChange={setMake} placeholder="Samsung" />
      {/* Owner, 4 Dec 2026: "type = split, cassette, ductable, system =
          VRF system, Split AC System or Ductable System ... if not filled
          then the engineer will fill on site." The hints are his words, so
          an engineer filling a blank one types the right kind of thing.
          The website has no hint on these four; nothing else differs. */}
      <Field label="Type" value={model} onChange={setModel} placeholder="Split, cassette, ductable" />
      <Field label="Capacity" value={capacity} onChange={setCapacity} placeholder="2.0 TR" />
      <Field label="System" value={equipType} onChange={setEquipType} placeholder="VRF System, Split AC System, Ductable System" />
      <Field label="Material used" value={material} onChange={setMaterial} placeholder="Optional" />
      <Select label="Service type" value={serviceType} onChange={setServiceType}
        options={SERVICE_TYPES.map((t) => ({ key: t, label: t }))} />
      <Field label="Chargeable amount" value={amount} onChange={setAmount} placeholder="0" keyboard="numeric" />

      <Field label="What was done" value={service} onChange={setService}
        placeholder="Cleaned the filters, replaced the capacitor" multiline />

      <Text style={styles.heading}>SERVICE CHECKLIST</Text>
      {REPORT_CHECKS.map((k) => (
        <View key={k} style={styles.checkRow}>
          <Text style={styles.checkLabel}>{k}</Text>
          <Segments
            options={[{ key: CHECK_DONE, label: 'Done' }, { key: CHECK_NOT_DONE, label: 'Not done' }]}
            value={checks[k]}
            onChange={(v) => setChecks((c) => ({ ...c, [k]: c[k] === v ? '' : v }))}
          />
        </View>
      ))}

      <Select label="Gas filled" value={gas} onChange={setGas}
        options={[{ key: 'no', label: 'No' }, { key: 'yes', label: 'Yes' }]} />
      {gas === 'yes' ? (
        <>
          <Select label="Gas type" value={gasType || 'R410A'} onChange={setGasType}
            options={GAS_TYPES.map((g) => ({ key: g, label: g }))} />
          <Field label="Quantity (kg)" value={gasQty} onChange={setGasQty} placeholder="0" keyboard="numeric" />
        </>
      ) : null}

      <Rows
        label="Parts repaired or replaced"
        rows={parts}
        onChange={setParts}
        blank={{ part: '', action: 'Repaired', remark: '' }}
        addLabel="Add a part"
        render={(row, set) => (
          <>
            <Field label="Part" value={row.part} onChange={set('part')} placeholder="Indoor PCB" />
            <Select label="What was done" value={row.action || 'Repaired'} onChange={set('action')}
              options={[{ key: 'Repaired', label: 'Repaired' }, { key: 'Replaced', label: 'Replaced' }]} />
            <Field label="Remark" value={row.remark} onChange={set('remark')} placeholder="Optional" />
          </>
        )}
      />

      <Field label="Engineer's remark" value={engineerRemark} onChange={setEngineerRemark} placeholder="Optional" multiline />
      <Field label="Customer's remark" value={customerRemark} onChange={setCustomerRemark} placeholder="Optional" multiline />

      <SignaturePad value={signature} onChange={setSignature} />

      {missing.length ? <Banner text={`Still needed: ${missing.join(', ')}.`} /> : null}
      {err ? <Banner text={err} tone="danger" /> : null}

      {editing ? (
        <Button label={busy ? 'Saving…' : 'Save the report'} onPress={saveDraft} disabled={busy} />
      ) : (
        <>
          <Button label={busy ? 'Completing…' : 'Complete the call'} onPress={complete}
            disabled={busy || missing.length > 0 || !signature} />
          <Button label={busy ? 'Saving…' : 'Save the report without completing'} tone="plain"
            onPress={saveDraft} disabled={busy} />
        </>
      )}
    </FormSheet>
  );
}

function useLookup(key, path, pick) {
  return useRecords(key, async () => {
    const r = await api.get(path);
    return pick(r) || [];
  });
}

function ComplaintForm({ onClose, onDone }) {
  /* The AMC list is what tells the server whether this is covered or
     chargeable, so picking the client is the first question, not an
     afterthought. */
  const contracts = useLookup('svc-contracts', '/api/contracts', (r) => r && (r.contracts || r.rows));
  const [contractId, setContractId] = useState('');
  const [customer, setCustomer] = useState('');
  const [site, setSite] = useState('');
  const [phone, setPhone] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactDesignation, setContactDesignation] = useState('');
  const [division, setDivision] = useState('');
  const [complaint, setComplaint] = useState('');
  const [appointmentDate, setApptDate] = useState('');
  const [appointmentTime, setApptTime] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const list = contracts.data || [];
  const chosen = list.find((c) => String(c.id) === String(contractId));

  /* Picking the AMC fills in what it already knows; anything typed
     after that wins, which is why these only pre-fill when empty. */
  useEffect(() => {
    if (!chosen) return;
    setCustomer((v) => v || chosen.customer || '');
    setSite((v) => v || chosen.site || '');
    setPhone((v) => v || chosen.phone || '');
    setDivision((v) => v || chosen.division || '');
  }, [chosen]);

  const save = async () => {
    if (!customer.trim()) return setErr('Say who the customer is.');
    if (!complaint.trim()) return setErr('Say what the complaint is.');
    setErr(''); setBusy(true);
    try {
      await api.post('/api/service-calls/complaints', {
        contractId: contractId || undefined,
        customer: customer.trim(),
        site: site.trim() || undefined,
        phone: phone.trim() || undefined,
        clientId: chosen && chosen.clientId ? chosen.clientId : undefined,
        contactName: contactName.trim() || undefined,
        contactDesignation: contactDesignation.trim() || undefined,
        division: division || undefined,
        complaintDescription: complaint.trim(),
        appointmentDate: appointmentDate.trim() || undefined,
        appointmentTime: appointmentTime.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not register the complaint.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Register a complaint" onClose={onClose}>
      <Select
        label="AMC or warranty client"
        value={contractId}
        onChange={setContractId}
        placeholder={contracts.loading ? 'Loading contracts…' : 'None — this is chargeable'}
        options={[
          { key: '', label: 'None — chargeable' },
          ...list.map((c) => ({
            key: String(c.id),
            label: c.customer || 'Contract',
            note: textOf(c.site, c.amcType, c.status),
          })),
        ]}
      />
      {chosen ? <Banner text={`Covered as ${chosen.amcType || 'AMC'} — ${chosen.status}.`} /> : null}

      <Field label="Customer" value={customer} onChange={setCustomer} placeholder="Who is complaining" />
      <Field label="Site" value={site} onChange={setSite} placeholder="Where the machine is" />
      <Field label="Phone" value={phone} onChange={setPhone} placeholder="10 digits" keyboard="phone-pad" />
      <Field label="Contact person" value={contactName} onChange={setContactName} placeholder="Who to ask for" />
      <Field label="Their designation" value={contactDesignation} onChange={setContactDesignation} placeholder="Facility Head" />
      <Select
        label="Division"
        value={division}
        onChange={setDivision}
        placeholder="Not set"
        options={[{ key: '', label: 'Not set' }, ...DIVISIONS.map((d) => ({ key: d, label: d }))]}
      />
      <Field label="The complaint" value={complaint} onChange={setComplaint}
        placeholder="What is wrong, in the customer's words" multiline />
      <DateField label="Appointment date" value={appointmentDate} onChange={setApptDate} />
      <TimeField label="Time" value={appointmentTime} onChange={setApptTime} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Registering…' : 'Register the complaint'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

function PmForm({ onClose, onDone }) {
  const contracts = useLookup('svc-contracts', '/api/contracts', (r) => r && (r.contracts || r.rows));
  const [contractId, setContractId] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [visitMonth, setVisitMonth] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const list = contracts.data || [];
  const chosen = list.find((c) => String(c.id) === String(contractId));
  const visits = (chosen && chosen.scheduledVisits) || [];

  const save = async () => {
    if (!contractId) return setErr('Choose the contract the visit is under.');
    setErr(''); setBusy(true);
    try {
      await api.post(`/api/service-calls/pm/${contractId}`, {
        appointmentDate: date.trim() || undefined,
        appointmentTime: time.trim() || undefined,
        visitMonth: visitMonth || undefined,
        complaintDescription: note.trim() || 'Preventive maintenance visit',
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not raise the PM visit.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Raise a PM visit" onClose={onClose} height="76%">
      <Select
        label="Under which contract"
        value={contractId}
        onChange={setContractId}
        placeholder={contracts.loading ? 'Loading contracts…' : 'Choose'}
        options={list.map((c) => ({
          key: String(c.id),
          label: c.customer || 'Contract',
          note: textOf(c.site, c.amcType, c.status),
        }))}
      />
      {chosen ? (
        <Banner text={`${chosen.site || 'Site'} — ${chosen.division || 'no division'}. The customer and phone come from the contract.`} />
      ) : null}
      {visits.length ? (
        <Select label="Which scheduled visit" value={visitMonth} onChange={setVisitMonth}
          placeholder="Not tied to one"
          options={[{ key: '', label: 'Not tied to one' },
            ...visits.map((v) => ({
              key: v.month || '',
              label: v.month || 'Visit',
              note: v.completedDate ? 'already done' : 'due',
            }))]} />
      ) : null}
      <DateField label="Visit date" value={date} onChange={setDate} />
      <TimeField label="Time" value={time} onChange={setTime} />
      <Field label="What the visit is for" value={note} onChange={setNote}
        placeholder="Preventive maintenance visit" multiline />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Raising…' : 'Raise the PM visit'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

function AssignForm({ call, onClose, onDone }) {
  const engineers = useLookup('svc-engineers', '/api/service-calls/engineer-candidates',
    (r) => r && (r.candidates || r.engineers));
  const [engineerId, setEngineerId] = useState(call.engineerId ? String(call.engineerId) : '');
  const [date, setDate] = useState(call.appointmentDate ? String(call.appointmentDate).slice(0, 10) : '');
  const [time, setTime] = useState(call.appointmentTime || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const list = engineers.data || [];

  const save = async () => {
    if (!engineerId) return setErr('Choose the engineer.');
    setErr(''); setBusy(true);
    try {
      await api.put(`/api/service-calls/${call.id}/assign`, {
        engineerId,
        date: date.trim() || undefined,
        time: time.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not assign the call.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Assign the engineer" onClose={onClose} height="72%">
      <Select
        label="Engineer"
        value={engineerId}
        onChange={setEngineerId}
        placeholder={engineers.loading ? 'Loading engineers…' : 'Choose'}
        options={list.map((e) => ({ key: String(e.id), label: e.name, note: e.role }))}
      />
      <DateField label="Appointment date" value={date} onChange={setDate} />
      <TimeField label="Time" value={time} onChange={setTime} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Assigning…' : 'Assign the call'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

/*
 * Moving a visit (owner request, 4 Dec 2026). A separate call from
 * Assign on purpose: /assign rewrites the engineer, this one sends the
 * date alone and the server leaves the engineer where it is.
 */
function RescheduleForm({ call, onClose, onDone }) {
  const dayOf = (v) => String(v).slice(0, 10);
  const daysOn = (n) => {
    const from = call.appointmentDate ? new Date(call.appointmentDate) : new Date();
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const [date, setDate] = useState(daysOn(1));
  const [time, setTime] = useState(call.appointmentTime || '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!date.trim()) return setErr('Give the new date.');
    setErr(''); setBusy(true);
    try {
      await api.put(`/api/service-calls/${call.id}/reschedule`, {
        appointmentDate: date.trim(),
        appointmentTime: time.trim(),
        reason: reason.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not move the visit.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Move the visit" onClose={onClose} height="72%">
      <Text style={{ ...type.small, color: colour.muted, marginBottom: 10 }}>
        Now on {textOf(when(call.appointmentDate), call.appointmentTime) || '—'}. The engineer stays on the call.
      </Text>
      <Chips
        options={[
          { key: daysOn(1), label: 'Tomorrow' },
          { key: daysOn(2), label: '+2 days' },
          { key: daysOn(7), label: 'Next week' },
        ]}
        value={date}
        onChange={setDate}
      />
      <DateField label="New date" value={date} onChange={setDate} />
      <TimeField label="Time" value={time} onChange={setTime} />
      <Field label="Reason (optional)" value={reason} onChange={setReason} placeholder="Client asked for another day" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Moving…' : 'Move the visit'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

function ClientDetailsForm({ call, onClose, onDone }) {
  const [customer, setCustomer] = useState(call.customer || '');
  const [site, setSite] = useState(call.site || '');
  const [phone, setPhone] = useState(call.phone || '');
  const [contactName, setContactName] = useState(call.contactName || '');
  const [contactDesignation, setContactDesignation] = useState(call.contactDesignation || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!customer.trim()) return setErr('The customer name cannot be empty.');
    setErr(''); setBusy(true);
    try {
      await api.put(`/api/service-calls/${call.id}/client`, {
        customer: customer.trim(),
        site: site.trim(),
        phone: phone.trim(),
        contactName: contactName.trim(),
        contactDesignation: contactDesignation.trim(),
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the details.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Correct the customer details" onClose={onClose} height="80%">
      <Field label="Customer" value={customer} onChange={setCustomer} />
      <Field label="Site" value={site} onChange={setSite} />
      <Field label="Phone" value={phone} onChange={setPhone} keyboard="phone-pad" />
      <Field label="Contact person" value={contactName} onChange={setContactName} />
      <Field label="Their designation" value={contactDesignation} onChange={setContactDesignation} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save the details'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  checkRow: { gap: 6, marginTop: 4 },
  checkLabel: { ...type.small, color: colour.muted, fontWeight: '600' },
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  queue: { borderLeftWidth: 4, borderLeftColor: colour.danger, gap: 6 },
  queueTitle: { ...type.title },
  queueNote: { ...type.small, color: colour.muted },
  queueRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colour.line },
  queueWho: { ...type.body, fontWeight: '700' },
  queueWhen: { ...type.small, color: colour.muted },
  queueGo: { ...type.small, color: colour.brand, fontWeight: '700' },
  chev: { ...type.title, color: colour.muted },
  fabRow: { position: 'absolute', left: 16, right: 16, bottom: 18, flexDirection: 'row', gap: 10 },
  fab: {
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabPlain: { backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
});
