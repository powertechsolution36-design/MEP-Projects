/*
 * Enquiries -- and the same screen serves Won and Lost, because they
 * are the same records at a different stage and the menu lists them
 * separately only as shortcuts.
 *
 * Which one you get comes from the menu key, so Admin's "Enquiries",
 * "Won Enquiries" and "Lost Enquiries" are one screen with one set of
 * behaviour rather than three that can drift apart.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, ScrollView, TextInput, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { useAuth } from '../auth/AuthContext';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, confirmDelete, DateField } from '../components/forms';
import { colour, radius, type } from '../theme';
import { money, rupees, when, due, isOverdue, toneFor, divisionTabs, textOf } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

/*
 * Two different lists, which is easy to get wrong and I did: the
 * SEGMENT is which part of the business the lead belongs to, and the
 * server requires it. The SITE TYPE is what kind of building it is.
 * Sending the building type as the segment is refused outright.
 */
const SEGMENTS = ['HVAC', 'Solar', 'MEP', 'AMC'];
const SITE_TYPES = ['Residential', 'Commercial', 'Factory', 'Banquet Hall', 'Hospital', 'Office'];

const MODES = {
  enquiries: { path: '/api/enquiries', key: 'enquiries', noun: 'enquiry', plural: 'enquiries', statusTabs: true },
  won: { path: '/api/enquiries/won', key: 'won', noun: 'won enquiry', plural: 'won enquiries' },
  lost: { path: '/api/enquiries/lost', key: 'lost', noun: 'lost enquiry', plural: 'lost enquiries' },
};

export default function EnquiriesScreen({ route, navigation }) {
  const { role } = useAuth();
  /* The website offers New Enquiry to sales and admin only. */
  const mayAdd = role === 'sales' || role === 'admin';
  const which = (route && route.params && route.params.key) || 'enquiries';
  const mode = MODES[which] || MODES.enquiries;

  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);

  const state = useRecords(`enq-${mode.key}`, async () => {
    const r = await api.get(mode.path);
    return (r && r.enquiries) || [];
  }, [mode.key]);

  const all = state.data || [];

  const tabs = useMemo(() => {
    if (!mode.statusTabs) return null;
    const c = {};
    for (const e of all) c[e.status] = (c[e.status] || 0) + 1;
    return [
      { key: '', label: 'All', count: all.length },
      ...['Open', 'Won', 'Lost'].filter((s) => c[s]).map((s) => ({ key: s, label: s, count: c[s] })),
    ];
  }, [all, mode.statusTabs]);

  const rows = useMemo(() => {
    let list = all;
    if (status) list = list.filter((e) => e.status === status);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((e) =>
        String(e.name || '').toLowerCase().includes(s) ||
        String(e.phone || '').includes(s) ||
        String(e.segment || '').toLowerCase().includes(s) ||
        String(e.siteType || '').toLowerCase().includes(s));
    }
    /* Soonest next action first -- an enquiry list is a to-do list. */
    return [...list].sort((a, b) => {
      const x = a.nextActionDate ? new Date(a.nextActionDate).getTime() : Infinity;
      const y = b.nextActionDate ? new Date(b.nextActionDate).getTime() : Infinity;
      return x - y;
    });
  }, [all, status, q]);

  const refresh = () => state.reload(true);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({ money: true, due: true });
  const [sort, setSort] = useSort(`enquiries-${mode.noun}`, sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (e) => e.name, money: (e) => e.estimatedValue, due: (e) => e.nextActionDate }}
        state={state}
        rows={rows}
        noun={mode.noun}
        plural={mode.plural}
        keyOf={(e) => String(e.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search name, phone or segment' }}
        filters={tabs ? <Chips options={tabs} value={status} onChange={setStatus} /> : null}
        emptyNote={`Nothing in ${mode.plural} yet.`}
        renderItem={({ item: e }) => (
          <Card style={styles.row} onPress={() => setOpen(e)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{e.name || 'Enquiry'}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {textOf(e.segment, e.capacity, e.phone)}
              </Text>
              <View style={styles.pills}>
                <Pill label={e.status || 'Open'} tone={toneFor(e.status)} />
                {e.estimatedValue ? <Pill label={money(e.estimatedValue)} /> : null}
                {e.nextActionDate ? (
                  <Pill
                    label={`Next ${due(e.nextActionDate)}`}
                    tone={isOverdue(e.nextActionDate) && e.status === 'Open' ? 'danger' : 'muted'}
                  />
                ) : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
        footer={
          mode.key === 'enquiries' && mayAdd ? (
            <Pressable style={styles.fab} onPress={() => setAdding(true)}>
              <Text style={styles.fabText}>New enquiry</Text>
            </Pressable>
          ) : null
        }
      />

      <EnquirySheet
        enquiry={open}
        navigation={navigation}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); refresh(); }}
      />

      {adding ? (
        <EnquiryForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); refresh(); }} />
      ) : null}
    </>
  );
}

function EnquirySheet({ enquiry, navigation, onClose, onChanged }) {
  const { role } = useAuth();
  /* The website offers the sales actions to sales and admin only, and
     allocating a lead to admin alone (enquiryService ALLOCATE_ROLES). */
  const canManage = role === 'sales' || role === 'admin';
  const canAllocate = role === 'admin';
  /* The website gives Delete to admin alone (EnquiryDetail: user?.role
     === 'admin'); sales may edit a lead but not remove it. */
  const canDeleteEnquiry = role === 'admin';
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [follow, setFollow] = useState(false);
  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [losing, setLosing] = useState(false);

  /* The row in the list is trimmed. The lead's own record carries the
     quotations raised from it (enquiryService: quotationsForEnquiry), so
     it is fetched, exactly as the website's EnquiryDetail does. */
  const detail = useRecords(`enquiry-${enquiry ? enquiry.id : 'none'}`, async () => {
    if (!enquiry) return null;
    const r = await api.get(`/api/enquiries/${enquiry.id}`);
    return (r && r.enquiry) || null;
  }, [enquiry ? enquiry.id : '']);

  if (!enquiry) return null;
  const e = { ...enquiry, ...(detail.data || {}) };
  const log = e.followUpLog || [];
  const quotes = e.quotations || [];

  const openQuotation = (id) => {
    onClose();
    navigation.navigate('Screen', { key: 'quotations', label: 'Quotations', openId: String(id) });
  };

  const act = async (what) => {
    setErr(''); setBusy(what);
    try {
      await api.post(`/api/enquiries/${e.id}/reopen`, {});
      onChanged();
    } catch (x) { setErr((x && x.message) || 'That did not go through.'); }
    finally { setBusy(''); }
  };

  return (
    <>
      <DetailSheet
        open
        onClose={onClose}
        title={e.name || 'Enquiry'}
        subtitle={textOf(e.segment, e.siteType, e.capacity)}
        pills={[
          { label: e.status || 'Open', tone: toneFor(e.status) },
          e.rating ? { label: `Rating ${e.rating}` } : null,
        ].filter(Boolean)}
        blocks={[
          {
            rows: [
              { label: 'Estimated value', value: rupees(e.estimatedValue), strong: true },
              { label: 'Phone', value: e.phone || '—' },
              { label: 'Source', value: e.referenceSource || '—' },
              { label: 'Raised', value: when(e.date) },
              { label: 'Last reviewed', value: when(e.lastReviewDate) },
              { label: 'With', value: e.assignedSalesName || 'Nobody yet' },
              e.remark ? { label: 'Remark', value: e.remark } : null,
            ],
          },
          {
            heading: 'Next action',
            rows: e.nextActionDescription || e.nextActionDate ? [
              { label: 'What', value: e.nextActionDescription || '—' },
              { label: 'When', value: `${when(e.nextActionDate)}${e.nextActionDate ? ` (${due(e.nextActionDate)})` : ''}` },
              e.lastActionDone ? { label: 'Last done', value: e.lastActionDone } : null,
            ] : [],
            empty: 'No next action set.',
          },
          e.status === 'Lost' ? {
            heading: 'Why it was lost',
            rows: [
              { label: 'Reason', value: e.lostReason || '—' },
              { label: 'On', value: when(e.lostDate) },
            ],
          } : null,
          {
            heading: `Follow-ups${log.length ? ` · ${log.length}` : ''}`,
            rows: log.map((f) => ({ label: when(f.date), value: textOf(f.actionDone, f.nextAction) })),
            empty: 'Nobody has logged a follow-up yet.',
          },
          /* Owner request (21 Nov 2026): "All quotation need to belong to
             enquiries only." The lead is where its quotations are found --
             every one raised from it, each opening the document. */
          {
            heading: `Quotations${quotes.length ? ` · ${quotes.length}` : ''}`,
            rows: quotes.map((qt) => ({
              label: `${qt.quotationNumber || '—'} · ${when(qt.date)}`,
              value: textOf(qt.division, qt.status, qt.grandTotal == null ? null : rupees(qt.grandTotal)),
              onPress: () => openQuotation(qt.id),
            })),
            empty: canManage && e.status === 'Open'
              ? 'No quotation raised from this enquiry yet. Use "Quote this" below to raise one.'
              : 'No quotation raised from this enquiry yet.',
          },
        ]}
        actions={
          <>
            {err ? <Banner text={err} tone="danger" /> : null}
            {canManage ? (
              <>
                <Button label="Log a follow-up" onPress={() => setFollow(true)} disabled={!!busy} />
                <Button label="Edit this enquiry" tone="plain" onPress={() => setEditing(true)} disabled={!!busy} />
              </>
            ) : null}
            {canAllocate ? (
              <Button label="Give it to a salesperson" tone="plain" onPress={() => setAssigning(true)} disabled={!!busy} />
            ) : null}
            {!canManage ? (
              <Text style={styles.readOnlyNote}>This login can read enquiries; sales and admin work on them.</Text>
            ) : null}
            {canManage && e.status === 'Open' ? (
              <>
                {/* Owner decision (14 Nov 2026): a lead is quoted before it
                    becomes an order, and the order is made from the
                    quotation once the customer accepts it. */}
                <Button label="Quote this" onPress={() => {
                  onClose();
                  navigation.navigate('Screen', {
                    key: 'quotations', label: 'Quotations', newForEnquiry: String(e.id),
                  });
                }} disabled={!!busy} />
                {/* Owner request (20 Nov 2026): "Their no option for sales
                    order." An order can be raised straight from the lead,
                    which marks it Won when it saves. */}
                <Button label="Create sales order" onPress={() => {
                  onClose();
                  navigation.navigate('Screen', {
                    key: 'sos', label: 'Sales Orders', newForEnquiry: String(e.id),
                  });
                }} disabled={!!busy} />
              </>
            ) : null}
            {canManage && e.status === 'Open' ? (
              <Button label="Mark as lost" tone="plain" onPress={() => setLosing(true)} disabled={!!busy} />
            ) : canManage && e.status === 'Lost' ? (
              <Button label={busy === 'reopen' ? 'Reopening…' : 'Reopen it'} tone="plain" onPress={() => act('reopen')} disabled={!!busy} />
            ) : null}
            {canDeleteEnquiry ? (
            <Button
              label={busy === 'del' ? 'Deleting…' : 'Delete this enquiry'}
              tone="plain" disabled={!!busy}
              onPress={() => confirmDelete({
                what: 'this enquiry',
                detail: `${e.name || 'It'} will be removed, with its follow-ups.`,
                onYes: async () => {
                  setErr(''); setBusy('del');
                  try { await api.del(`/api/enquiries/${e.id}`); onChanged(); }
                  catch (x) { setErr((x && x.message) || 'Could not delete it.'); }
                  finally { setBusy(''); }
                },
              })}
            />
            ) : null}
          </>
        }
      />

      {follow ? (
        <FollowUpForm enquiry={e} onClose={() => setFollow(false)} onDone={() => { setFollow(false); onChanged(); }} />
      ) : null}
      {editing ? (
        <EnquiryForm enquiry={e} onClose={() => setEditing(false)} onDone={() => { setEditing(false); onChanged(); }} />
      ) : null}
      {assigning ? (
        <SalesForm enquiry={e} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); onChanged(); }} />
      ) : null}
      {losing ? (
        <LostEnquiryForm enquiry={e} onClose={() => setLosing(false)} onDone={() => { setLosing(false); onChanged(); }} />
      ) : null}
    </>
  );
}

function FollowUpForm({ enquiry, onClose, onDone }) {
  const [done, setDone] = useState('');
  const [next, setNext] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!done.trim()) return setErr('Say what was done.');
    setErr(''); setBusy(true);
    try {
      /* The server reads nextActionDescription; "nextAction" is silently
         ignored, which is how a follow-up ends up with no next step. */
      await api.post(`/api/enquiries/${enquiry.id}/follow-ups`, {
        actionDone: done.trim(),
        nextActionDescription: next.trim() || undefined,
        nextActionDate: nextDate.trim() || undefined,
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the follow-up.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Log a follow-up" onClose={onClose}>
      <Field label="What was done" value={done} onChange={setDone} placeholder="Called, sent the revised offer" />
      <Field label="Next action (optional)" value={next} onChange={setNext} placeholder="Site visit" />
      <DateField label="Next action date (optional)" value={nextDate} onChange={setNextDate} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save follow-up'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

function EnquiryForm({ enquiry, onClose, onDone }) {
  const e0 = enquiry || {};
  const editing = !!enquiry;
  const [name, setName] = useState(e0.name || '');
  const [phone, setPhone] = useState(e0.phone || '');
  const [segment, setSegment] = useState(e0.segment || 'HVAC');
  const [siteType, setSiteType] = useState(e0.siteType || 'Commercial');
  const [capacity, setCapacity] = useState(e0.capacity || '');
  const [value, setValue] = useState(e0.estimatedValue !== undefined ? String(e0.estimatedValue) : '');
  const [source, setSource] = useState(e0.referenceSource || '');
  const [rating, setRating] = useState(e0.rating !== undefined && e0.rating !== null ? String(e0.rating) : '');
  const [remark, setRemark] = useState(e0.remark || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!name.trim()) return setErr('Give the enquiry a name.');
    setErr(''); setBusy(true);
    const body = {
        name: name.trim(),
        phone: phone.trim() || undefined,
        segment,
        capacity: capacity.trim() || undefined,
        estimatedValue: value ? Number(value) : undefined,
        referenceSource: source.trim() || undefined,
      remark: remark.trim() || undefined,
      rating: rating === '' ? undefined : Number(rating),
    };
    try {
      if (editing) await api.patch(`/api/enquiries/${e0.id}`, body);
      else await api.post('/api/enquiries', body);
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the enquiry.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title={editing ? 'Edit the enquiry' : 'New enquiry'} onClose={onClose}>
      <Field label="Name" value={name} onChange={setName} placeholder="Who, or which site" />
      <Field label="Phone" value={phone} onChange={setPhone} placeholder="10 digits" keyboard="phone-pad" />
      <Select label="Segment" value={segment} onChange={setSegment}
        options={SEGMENTS.map((s) => ({ key: s, label: s }))} />
      <Select label="Site type" value={siteType} onChange={setSiteType}
        options={[{ key: '', label: 'Not set' }, ...SITE_TYPES.map((s) => ({ key: s, label: s }))]} />
      <Select label="Site type" value={siteType} onChange={setSiteType}
        options={SITE_TYPES.map((s) => ({ key: s, label: s }))} />
      <Field label="Capacity" value={capacity} onChange={setCapacity} placeholder="12 TR, 50 kW" />
      <Field label="Estimated value" value={value} onChange={setValue} placeholder="0" keyboard="numeric" />
      <Field label="Where it came from" value={source} onChange={setSource} placeholder="Reference, site visit, BNI" />
      <Select label="Rating" value={rating} onChange={setRating}
        options={[{ key: '', label: 'Not rated' }, ...[1, 2, 3, 4, 5].map((n) => ({ key: String(n), label: `${n}` }))]} />
      <Field label="Remark" value={remark} onChange={setRemark} placeholder="Anything worth recording" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : editing ? 'Save the changes' : 'Save enquiry'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
    </FormSheet>
  );
}

const LOST_REASONS = ['Price', 'Competitor', 'Postponed', 'No budget', 'No response', 'Other'];

function LostEnquiryForm({ enquiry, onClose, onDone }) {
  const [reason, setReason] = useState(LOST_REASONS[0]);
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <FormSheet title="Mark the enquiry lost" onClose={onClose} height="60%">
      <Select label="Why" value={reason} onChange={setReason}
        options={LOST_REASONS.map((r) => ({ key: r, label: r }))} />
      <Field label="Anything to add" value={remark} onChange={setRemark} multiline />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Mark it lost'} disabled={busy}
        onPress={async () => {
          setErr(''); setBusy(true);
          try {
            await api.post(`/api/enquiries/${enquiry.id}/mark-lost`, { reason, remark: remark.trim() });
            onDone();
          } catch (e) { setErr((e && e.message) || 'Could not mark it lost.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

function SalesForm({ enquiry, onClose, onDone }) {
  const people = useRecords('enq-sales', async () => {
    const r = await api.get('/api/enquiries/sales-candidates');
    return (r && (r.candidates || r.users)) || [];
  });
  const [who, setWho] = useState(enquiry.assignedSalesUserId ? String(enquiry.assignedSalesUserId) : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const list = people.data || [];

  return (
    <FormSheet title="Give it to a salesperson" onClose={onClose} height="56%">
      <Select label="Salesperson" value={who} onChange={setWho}
        placeholder={people.loading ? 'Loading…' : 'Choose'}
        options={[{ key: '', label: 'Nobody — take it back' }, ...list.map((u) => ({ key: String(u.id), label: u.name, note: u.role }))]} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save'} disabled={busy}
        onPress={async () => {
          setErr(''); setBusy(true);
          try {
            await api.patch(`/api/enquiries/${enquiry.id}/sales`, { assignedSalesUserId: who || null });
            onDone();
          } catch (e) { setErr((e && e.message) || 'Could not assign it.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  readOnlyNote: { ...type.small, color: colour.muted, paddingHorizontal: 4, paddingTop: 4 },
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

  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,24,40,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: colour.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    paddingHorizontal: 16, paddingTop: 10,
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colour.line, marginBottom: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 8 },
  sheetTitle: { ...type.title, color: colour.text },
  close: { ...type.body, color: colour.brand, fontWeight: '600' },
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  input: {
    backgroundColor: colour.surface, borderWidth: 1, borderColor: colour.line,
    borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 12, ...type.body, color: colour.text,
  },
});
