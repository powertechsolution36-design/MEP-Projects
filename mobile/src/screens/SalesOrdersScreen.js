/*
 * Sales Orders -- and "Closing Sales Orders", which is the same list
 * filtered to the ones ready to close, with the close and reopen
 * buttons on it.
 *
 * A PM sees the order without the money: that rule lives on the server
 * (it simply does not send the figures), so this screen shows whatever
 * it is given rather than deciding for itself who may see what.
 */
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { useAuth } from '../auth/AuthContext';
import { can } from '../lib/can';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, Rows, confirmDelete, DateField } from '../components/forms';
import { colour, radius, type } from '../theme';
import { money, rupees, when, toneFor, divisionTabs, textOf, DIVISIONS } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

export default function SalesOrdersScreen({ route }) {
  const { role } = useAuth();
  const params = (route && route.params) || {};
  const closing = (params.key || 'sos') === 'soclosing';

  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState(null);

  /* Arriving from a lead (Enquiries -> Create sales order): the order is
     raised against it, which is what marks the lead Won when it saves. */
  const [consumed, setConsumed] = useState(false);
  useEffect(() => {
    if (consumed || !params.newForEnquiry) return;
    setConsumed(true);
    setForm({ mode: 'new', enquiryId: String(params.newForEnquiry) });
  }, [params.newForEnquiry, consumed]);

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

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({ money: true });
  const [sort, setSort] = useSort(`salesOrders-${closing ? 'closing' : 'all'}`, sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (s) => s.projectName, date: (s) => s.closedAt, money: (s) => s.totalCost }}
        state={state}
        rows={rows}
        noun={closing ? 'order to close' : 'sales order'}
        plural={closing ? 'orders to close' : 'sales orders'}
        keyOf={(s) => String(s.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search project, number or site' }}
        filters={<Chips options={divisionTabs(all)} value={div} onChange={setDiv} />}
        footer={
          closing || !can(role, 'salesOrder.create') ? null : (
            <Pressable style={styles.fab} onPress={() => setForm({ mode: 'new' })}>
              <Text style={styles.fabText}>New sales order</Text>
            </Pressable>
          )
        }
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
        role={role}
        closing={closing}
        onClose={() => setOpen(null)}
        onEdit={(o) => { setOpen(null); setForm({ mode: 'edit', order: o }); }}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />

      {form ? (
        <OrderForm
          mode={form.mode}
          order={form.order}
          enquiryId={form.enquiryId}
          onClose={() => setForm(null)}
          onDone={() => { setForm(null); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

function OrderSheet({ order, role, closing, onClose, onEdit, onChanged }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [raising, setRaising] = useState(null);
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
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          {can(role, 'salesOrder.close') ? (
            s.closedAt
              ? <Button label={busy === 'reopen' ? 'Reopening…' : 'Reopen the order'} tone="plain" onPress={() => act('reopen')} disabled={!!busy} />
              : <Button label={busy === 'close' ? 'Closing…' : 'Close the order'} onPress={() => act('close')} disabled={!!busy} />
          ) : null}
          {can(role, 'salesOrder.edit') ? (
            <Button label="Edit this order" tone="plain" onPress={() => onEdit(s)} disabled={!!busy} />
          ) : null}
          {(s.milestones || s.paymentMilestones || []).length && can(role, 'payment.raise') ? (
            <Button label="Raise a milestone to finance" tone="plain" onPress={() => setRaising(s)} disabled={!!busy} />
          ) : null}
          {can(role, 'salesOrder.create') ? (
          <Button
            label={busy === 'del' ? 'Deleting…' : 'Delete this order'}
            tone="plain" disabled={!!busy}
            onPress={() => confirmDelete({
              what: 'this sales order',
              detail: `${s.projectName || 'It'} will be removed.`,
              onYes: async () => {
                setErr(''); setBusy('del');
                try { await api.del(`/api/sales-orders/${s.id}`); onChanged(); }
                catch (e) { setErr((e && e.message) || 'Could not delete it.'); }
                finally { setBusy(''); }
              },
            })}
          />
          ) : null}
          {raising ? (
            <RaiseForm order={raising} onClose={() => setRaising(null)} onDone={() => { setRaising(null); onChanged(); }} />
          ) : null}
        </>
      }
    />
  );
}

function RaiseForm({ order, onClose, onDone }) {
  const list = order.milestones || order.paymentMilestones || [];
  const [i, setI] = useState('0');
  const [note, setNote] = useState('');
  const [dueByDate, setDue] = useState('');
  const [priority, setPriority] = useState('Normal');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  return (
    <FormSheet title="Raise a milestone to finance" onClose={onClose} height="72%">
      <Select label="Which milestone" value={i} onChange={setI}
        options={list.map((m, k) => ({
          key: String(k),
          label: m.description || `Milestone ${k + 1}`,
          note: textOf(rupees(m.amount), m.received ? 'already received' : null),
        }))} />
      <DateField label="Collect by" value={dueByDate} onChange={setDue} />
      <Select label="Priority" value={priority} onChange={setPriority}
        options={[{ key: 'Normal', label: 'Normal' }, { key: 'Urgent', label: 'Urgent' }]} />
      <Field label="Note for finance" value={note} onChange={setNote} multiline />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Raising…' : 'Raise it'} disabled={busy}
        onPress={async () => {
          setErr(''); setBusy(true);
          try {
            await api.post(`/api/sales-orders/${order.id}/milestones/${i}/raise`, {
              note: note.trim() || undefined,
              dueByDate: dueByDate.trim() || undefined,
              priority,
            });
            onDone();
          } catch (e) { setErr((e && e.message) || 'Could not raise it.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

function OrderForm({ mode, order, enquiryId, onClose, onDone }) {
  const { role } = useAuth();
  const o = order || {};
  /* Only admin and sales may list Managers; for anyone else the call
     is refused, so it is not made and the field is not offered. */
  const mayPickManager = can(role, 'project.managers');
  const managers = useRecords(`so-managers-${o.division || ''}`, async () => {
    if (!mayPickManager) return [];
    const r = await api.get(`/api/projects/managers?division=${encodeURIComponent(o.division || '')}`);
    return (r && (r.managers || r.candidates)) || [];
  }, [o.division]);
  const [projectName, setName] = useState(o.projectName || '');
  const [division, setDivision] = useState(o.division || 'HVAC');
  const [siteAddress, setSite] = useState(o.siteAddress || '');
  const [startDate, setStart] = useState(o.startDate ? String(o.startDate).slice(0, 10) : '');
  const [endDate, setEnd] = useState(o.endDate ? String(o.endDate).slice(0, 10) : '');
  const [salesTeam, setSales] = useState(o.salesTeam || '');
  const [projectTeam, setTeam] = useState(o.projectTeam || '');
  const [totalCost, setTotal] = useState(o.totalCost !== undefined ? String(o.totalCost) : '');
  const [highSideSelling, setHss] = useState(o.highSideSelling !== undefined ? String(o.highSideSelling) : '');
  const [highSidePurchase, setHsp] = useState(o.highSidePurchase !== undefined ? String(o.highSidePurchase) : '');
  const [lowSideCost, setLsc] = useState(o.lowSideCost !== undefined ? String(o.lowSideCost) : '');
  const [lowSideTargetExpense, setLst] = useState(o.lowSideTargetExpense !== undefined ? String(o.lowSideTargetExpense) : '');
  const [lowSideActualExpense, setLsa] = useState(o.lowSideActualExpense !== undefined ? String(o.lowSideActualExpense) : '');
  const [projectManagerUserId, setPm] = useState(o.projectManagerUserId ? String(o.projectManagerUserId) : '');
  const [crucialPoints, setCrucial] = useState(o.crucialPoints || '');
  const [termsAndConditions, setTerms] = useState(o.termsAndConditions || '');
  const [milestones, setMilestones] = useState(
    (o.milestones || o.paymentMilestones || []).map((m) => ({
      description: m.description || '', amount: m.amount !== undefined ? String(m.amount) : '',
      /* Owner request (18 Nov 2026), on the website since: "on which
         checklists the each remaining payment will be taken it should be
         as a dropdown option in sales order." The phone was dropping this
         on the floor -- it sent description and amount only, so an order
         raised from the phone tied none of its money to the work. */
      checklistPointIndex: m.checklistPointIndex === undefined ? null : m.checklistPointIndex,
    }))
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [fromLead, setFromLead] = useState('');

  /* The checklist a project of this division will be created with --
     the division's template if it has one, the standard points
     otherwise. No project exists yet, which is why the form asks the
     server rather than reading one. Refetched when the division
     changes, as on the website. */
  const checklist = useRecords(`so-points-${division || ''}`, async () => {
    if (!division) return [];
    const r = await api.get(`/api/checklist-templates/standard?division=${encodeURIComponent(division)}`);
    return (r && r.points && r.points.items) || [];
  }, [division]);
  const points = checklist.data || [];

  /* Raised from a lead: fill what the lead knows, exactly as the website's
     SalesOrderCreate does with ?enquiryId=. */
  useEffect(() => {
    if (mode !== 'new' || !enquiryId) return;
    let alive = true;
    api.get(`/api/enquiries/${enquiryId}`)
      .then((d) => {
        const e = d && d.enquiry;
        if (!alive || !e) return;
        setFromLead(e.name || '');
        if (e.segment && e.segment !== 'AMC') setDivision(e.segment);
        setName((p) => p || e.name || '');
        setSite((p) => p || e.siteAddress || '');
        setTotal((p) => p || (e.estimatedValue ? String(e.estimatedValue) : ''));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [mode, enquiryId]);

  const save = async () => {
    if (!projectName.trim()) return setErr('Give the order a project name.');
    setErr(''); setBusy(true);
    const body = {
      projectName: projectName.trim(), division, siteAddress: siteAddress.trim(),
      startDate: startDate.trim() || undefined, endDate: endDate.trim() || undefined,
      salesTeam: salesTeam.trim(), projectTeam: projectTeam.trim(),
      totalCost: Number(totalCost) || 0,
      highSideSelling: Number(highSideSelling) || 0,
      highSidePurchase: Number(highSidePurchase) || 0,
      lowSideCost: Number(lowSideCost) || 0,
      lowSideTargetExpense: Number(lowSideTargetExpense) || 0,
      lowSideActualExpense: Number(lowSideActualExpense) || 0,
      projectManagerUserId: projectManagerUserId || undefined,
      crucialPoints: crucialPoints.trim(),
      termsAndConditions: termsAndConditions.trim(),
      paymentMilestones: milestones
        .filter((m) => (m.description || '').trim())
        .map((m, i) => ({
          description: m.description.trim(),
          amount: Number(m.amount) || 0,
          /* The advance is taken against the order itself, never a point
             of work -- the website sends null for the first one too. */
          checklistPointIndex: i === 0 ? null
            : (m.checklistPointIndex === '' || m.checklistPointIndex === undefined ? null : m.checklistPointIndex),
        })),
    };
    /* The lead this order came from, so the server can mark it Won. */
    if (mode === 'new' && enquiryId) body.enquiryId = enquiryId;
    try {
      if (mode === 'new') await api.post('/api/sales-orders', body);
      else await api.patch(`/api/sales-orders/${o.id}`, body);
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the order.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title={mode === 'new' ? 'New sales order' : 'Edit the order'} onClose={onClose}>
      {fromLead ? (
        <Text style={styles.leadNote}>
          Against the lead “{fromLead}”. Saving this marks it Won.
        </Text>
      ) : null}
      <Field label="Project name" value={projectName} onChange={setName} />
      <Select label="Division" value={division} onChange={setDivision} options={DIVISIONS.map((d) => ({ key: d, label: d }))} />
      <Field label="Site address" value={siteAddress} onChange={setSite} multiline />
      <DateField label="Starts" value={startDate} onChange={setStart} />
      <DateField label="Ends" value={endDate} onChange={setEnd} />
      <Field label="Sales team" value={salesTeam} onChange={setSales} />
      <Field label="Project team" value={projectTeam} onChange={setTeam} />
      <Field label="Total cost" value={totalCost} onChange={setTotal} keyboard="numeric" />
      <Field label="High side selling" value={highSideSelling} onChange={setHss} keyboard="numeric" />
      <Field label="High side purchase" value={highSidePurchase} onChange={setHsp} keyboard="numeric" />
      <Field label="Low side cost" value={lowSideCost} onChange={setLsc} keyboard="numeric" />
      <Field label="Low side target expense" value={lowSideTargetExpense} onChange={setLst} keyboard="numeric" />
      <Field label="Low side actual expense" value={lowSideActualExpense} onChange={setLsa} keyboard="numeric" />
      {mayPickManager ? (
        <Select label="Project manager" value={projectManagerUserId} onChange={setPm}
          placeholder={managers.loading ? 'Loading…' : 'Not set'}
          options={[{ key: '', label: 'Not set' },
            ...(managers.data || []).map((m) => ({ key: String(m.id), label: m.name, note: m.role }))]} />
      ) : null}
      <Rows label="Payment milestones" rows={milestones} onChange={setMilestones}
        blank={{ description: '', amount: '' }} addLabel="Add a milestone"
        render={(row, set, i) => (
          <>
            <Field label="Stage" value={row.description} onChange={set('description')} placeholder="Advance with the order" />
            <Field label="Amount" value={row.amount} onChange={set('amount')} keyboard="numeric" />
            {i === 0 ? (
              <Text style={styles.pointNote}>Taken on the order itself, not at a point of work.</Text>
            ) : (
              <Select
                label="Taken at"
                value={row.checklistPointIndex === null || row.checklistPointIndex === undefined
                  ? '' : String(row.checklistPointIndex)}
                onChange={(v) => set('checklistPointIndex')(v === '' ? null : Number(v))}
                placeholder={
                  !division ? 'Choose a division first'
                    : checklist.loading ? 'Loading the checklist…'
                      : points.length ? 'Not tied to a point' : 'This division has no checklist'
                }
                options={[
                  { key: '', label: 'Not tied to a point' },
                  ...points.map((pt) => ({ key: String(pt.index), label: `${pt.index + 1}. ${pt.text}` })),
                ]}
              />
            )}
          </>
        )} />
      <Text style={styles.pointNote}>
        {division
          ? `Tick and sign off that point on the project and the money goes to Finance by itself. ${points.length} point${points.length === 1 ? '' : 's'} to choose from.`
          : 'Choose a division and the checklist points appear here.'}
      </Text>
      <Field label="Crucial points" value={crucialPoints} onChange={setCrucial} multiline />
      <Field label="Terms and conditions" value={termsAndConditions} onChange={setTerms} multiline />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : mode === 'new' ? 'Create the order' : 'Save the changes'}
        onPress={save} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  leadNote: { ...type.small, color: colour.muted, lineHeight: 19 },
  pointNote: { ...type.tiny, color: colour.muted, lineHeight: 17 },
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  chev: { ...type.title, color: colour.muted },
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
});
