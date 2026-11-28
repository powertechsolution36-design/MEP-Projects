/*
 * Quotations -- the list, the figures behind each one, and the PDF.
 *
 * Building a quotation is a long form with line items, presets and
 * payment terms; that stays on the website. What the phone is for is
 * looking one up in front of a client and sending the PDF.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, Linking, StyleSheet } from 'react-native';
import { api, baseUrl } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, Rows, confirmDelete } from '../components/forms';
import { colour, radius, type } from '../theme';
import { money, rupees, when, toneFor, divisionTabs, textOf, DIVISIONS } from '../lib/format';
import { useAuth } from '../auth/AuthContext';
import { can } from '../lib/can';

export default function QuotationsScreen() {
  const { role } = useAuth();
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState(null);   // { mode:'new'|'edit', quotation }

  const state = useRecords('quotations', async () => {
    const r = await api.get('/api/quotations');
    return (r && (r.quotations || r.rows)) || [];
  });

  const all = state.data || [];

  const rows = useMemo(() => {
    let list = all;
    if (div) list = list.filter((x) => x.division === div);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((x) =>
        String(x.quotationNumber || '').toLowerCase().includes(s) ||
        String(x.customerName || '').toLowerCase().includes(s) ||
        String(x.subject || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  }, [all, div, q]);

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="quotation"
        keyOf={(x) => String(x.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search number, customer or subject' }}
        filters={<Chips options={divisionTabs(all)} value={div} onChange={setDiv} />}
        renderItem={({ item: x }) => (
          <Card style={styles.row} onPress={() => setOpen(x)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.no}>{x.quotationNumber || 'Quotation'}{x.revision ? ` r${x.revision}` : ''}</Text>
              <Text style={styles.name} numberOfLines={2}>{x.customerName || '—'}</Text>
              <Text style={styles.note} numberOfLines={1}>{textOf(x.subject, when(x.date))}</Text>
              <View style={styles.pills}>
                {x.division ? <Pill label={x.division} tone="brand" /> : null}
                {x.status ? <Pill label={x.status} tone={toneFor(x.status)} /> : null}
              </View>
            </View>
            <Text style={styles.total}>{money(x.grandTotal)}</Text>
          </Card>
        )}
        footer={
          can(role, 'quotation.create') ? (
            <Pressable style={styles.fab} onPress={() => setForm({ mode: 'new', quotation: null })}>
              <Text style={styles.fabText}>New quotation</Text>
            </Pressable>
          ) : null
        }
      />

      <QuotationSheet
        quotation={open}
        role={role}
        onClose={() => setOpen(null)}
        onEdit={(x) => { setOpen(null); setForm({ mode: 'edit', quotation: x }); }}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />

      {form ? (
        <QuotationForm
          mode={form.mode}
          quotation={form.quotation}
          onClose={() => setForm(null)}
          onDone={() => { setForm(null); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

function QuotationSheet({ quotation, role, onClose, onEdit, onChanged }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [converting, setConverting] = useState(false);
  if (!quotation) return null;
  const x = quotation;

  const items = [...(x.equipmentItems || []), ...(x.accessoriesItems || [])];

  const openPdf = async () => {
    setErr(''); setBusy('pdf');
    try {
      const r = await api.get(`/api/quotations/${x.id}/pdf-link`);
      const link = r && (r.url || r.link);
      if (!link) throw new Error('The server did not return a link.');
      await Linking.openURL(link.startsWith('http') ? link : baseUrl + link);
    } catch (e) { setErr((e && e.message) || 'Could not open the PDF.'); }
    finally { setBusy(''); }
  };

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
      title={x.quotationNumber || 'Quotation'}
      subtitle={textOf(x.customerName, when(x.date))}
      pills={[
        x.division ? { label: x.division, tone: 'brand' } : null,
        x.status ? { label: x.status, tone: toneFor(x.status) } : null,
        x.offerType ? { label: x.offerType } : null,
      ].filter(Boolean)}
      blocks={[
        {
          rows: [
            { label: 'Grand total', value: rupees(x.grandTotal), strong: true },
            { label: 'Subtotal', value: rupees(x.subtotal) },
            { label: `GST${x.gstPercent ? ` ${x.gstPercent}%` : ''}`, value: rupees(x.gstAmount) },
            { label: 'Subject', value: x.subject || '—' },
            { label: 'System', value: textOf(x.system, x.capacity) || '—' },
            { label: 'For the attention of', value: textOf(x.contactName, x.contactDesignation) || '—' },
            { label: 'Validity', value: x.offerValidity || '—' },
            { label: 'Delivery', value: x.delivery || '—' },
          ],
        },
        {
          heading: `Items${items.length ? ` · ${items.length}` : ''}`,
          rows: items.map((i) => ({
            label: i.description || '—',
            value: textOf(i.qty ? `${i.qty} ${i.unit || ''}`.trim() : null, rupees(i.totalAmount)),
          })),
          empty: 'No line items on this quotation.',
        },
        {
          heading: 'Payment terms',
          rows: (x.paymentTerms || []).map((t) => ({
            label: t.label || t.triggerEvent || '—',
            value: textOf(t.percentage ? `${t.percentage}%` : null, t.wording),
          })),
          empty: 'No payment terms recorded.',
        },
      ]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          <Button label={busy === 'pdf' ? 'Opening…' : 'Open the PDF'} onPress={openPdf} disabled={!!busy} />
          <Button label="Edit this quotation" tone="plain" onPress={() => onEdit(x)} disabled={!!busy} />
          <Button
            label={busy === 'dup' ? 'Duplicating…' : 'Duplicate it'}
            tone="plain"
            disabled={!!busy}
            onPress={() => run('dup', () => api.post(`/api/quotations/${x.id}/duplicate`, {}), 'Could not duplicate it.')}
          />
          <Button
            label="Convert to a sales order"
            tone="plain"
            disabled={!!busy}
            onPress={() => setConverting(true)}
          />
          {can(role, 'quotation.delete') ? (
          <Button
            label={busy === 'del' ? 'Deleting…' : 'Delete this quotation'}
            tone="plain"
            disabled={!!busy}
            onPress={() => confirmDelete({
              what: 'this quotation',
              detail: `${x.quotationNumber || 'It'} will be removed.`,
              onYes: () => run('del', () => api.del(`/api/quotations/${x.id}`), 'Could not delete it.'),
            })}
          />
          ) : null}
          {converting ? (
            <ConvertForm
              quotation={x}
              onClose={() => setConverting(false)}
              onDone={() => { setConverting(false); onChanged(); }}
            />
          ) : null}
        </>
      }
    />
  );
}

/*
 * Converting is not a button, it is a short form: the order needs the
 * cost split and a manager, and the website asks for both. Sending an
 * empty body would create an order with no figures on it.
 */
function ConvertForm({ quotation, onClose, onDone }) {
  const { role } = useAuth();
  /* Only admin and sales may list Managers; for anyone else the call
     is refused, so it is not made and the field is not offered. */
  const mayPickManager = can(role, 'project.managers');
  const managers = useRecords(`q-managers-${quotation.division || ''}`, async () => {
    if (!mayPickManager) return [];
    const r = await api.get(`/api/projects/managers?division=${encodeURIComponent(quotation.division || '')}`);
    return (r && (r.managers || r.candidates)) || [];
  }, [quotation.division]);

  const [totalCost, setTotal] = useState(String(quotation.grandTotal || ''));
  const [highSideSelling, setHss] = useState('');
  const [highSidePurchase, setHsp] = useState('');
  const [lowSideCost, setLsc] = useState('');
  const [lowSideTargetExpense, setLst] = useState('');
  const [lowSideActualExpense, setLsa] = useState('');
  const [projectManagerUserId, setPm] = useState('');
  const [milestones, setMilestones] = useState(
    (quotation.paymentTerms || []).map((t) => ({
      description: t.label || t.triggerEvent || '',
      amount: t.percentage
        ? String(Math.round(((Number(quotation.grandTotal) || 0) * Number(t.percentage)) / 100))
        : '',
    }))
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  return (
    <FormSheet title="Convert to a sales order" onClose={onClose}>
      <Text style={styles.hint}>
        The milestones come from this quotation's payment terms, worked out
        against {rupees(quotation.grandTotal)}. Change anything that is wrong.
      </Text>
      <Field label="Total cost" value={totalCost} onChange={setTotal} keyboard="numeric" />
      <Field label="High side selling" value={highSideSelling} onChange={setHss} keyboard="numeric" />
      <Field label="High side purchase" value={highSidePurchase} onChange={setHsp} keyboard="numeric" />
      <Field label="Low side cost" value={lowSideCost} onChange={setLsc} keyboard="numeric" />
      <Field label="Low side target expense" value={lowSideTargetExpense} onChange={setLst} keyboard="numeric" />
      <Field label="Low side actual expense" value={lowSideActualExpense} onChange={setLsa} keyboard="numeric" />
      {mayPickManager ? (
        <Select label="Project manager" value={projectManagerUserId} onChange={setPm}
          placeholder={managers.loading ? 'Loading…' : 'Choose'}
          options={(managers.data || []).map((m) => ({ key: String(m.id), label: m.name, note: m.role }))} />
      ) : null}
      <Rows label="Payment milestones" rows={milestones} onChange={setMilestones}
        blank={{ description: '', amount: '' }} addLabel="Add a milestone"
        render={(row, set) => (
          <>
            <Field label="Stage" value={row.description} onChange={set('description')} />
            <Field label="Amount" value={row.amount} onChange={set('amount')} keyboard="numeric" />
          </>
        )} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Converting…' : 'Create the sales order'} disabled={busy}
        onPress={async () => {
          setErr(''); setBusy(true);
          try {
            await api.post(`/api/quotations/${quotation.id}/convert`, {
              totalCost: Number(totalCost) || 0,
              highSideSelling: Number(highSideSelling) || 0,
              highSidePurchase: Number(highSidePurchase) || 0,
              lowSideCost: Number(lowSideCost) || 0,
              lowSideTargetExpense: Number(lowSideTargetExpense) || 0,
              lowSideActualExpense: Number(lowSideActualExpense) || 0,
              projectManagerUserId: projectManagerUserId || undefined,
              paymentMilestones: milestones
                .filter((m) => (m.description || '').trim())
                .map((m) => ({ description: m.description.trim(), amount: Number(m.amount) || 0 })),
            });
            onDone();
          } catch (e) { setErr((e && e.message) || 'Could not convert it.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

/*
 * The quotation builder.
 *
 * Only the division and the customer are required -- the server works
 * out the line totals, the GST and the grand total from the rates, so
 * the phone never calculates money and can never disagree with the
 * document that gets printed. The running total shown here is a
 * preview of the same sum, labelled as such.
 */
const BLANK_ITEM = { description: '', unit: 'Nos', qty: '1', supplyRate: '', installationRate: '' };
const BLANK_TERM = { label: '', percentage: '', wording: '' };

function lineTotal(i) {
  const q = Number(i.qty) || 0;
  return q * ((Number(i.supplyRate) || 0) + (Number(i.installationRate) || 0));
}

function QuotationForm({ mode, quotation, onClose, onDone }) {
  const { role } = useAuth();
  const maySeeEnquiries = can(role, 'enquiry.view');
  const q0 = quotation || {};
  const [division, setDivision] = useState(q0.division || 'HVAC');
  const [customerName, setCustomerName] = useState(q0.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(q0.customerPhone || '');
  const [customerEmail, setCustomerEmail] = useState(q0.customerEmail || '');
  const [customerAddress, setCustomerAddress] = useState(q0.customerAddress || '');
  const [customerGst, setCustomerGst] = useState(q0.customerGst || '');
  const [contactName, setContactName] = useState(q0.contactName || '');
  const [contactDesignation, setContactDesignation] = useState(q0.contactDesignation || '');
  const [subject, setSubject] = useState(q0.subject || '');
  const [system, setSystem] = useState(q0.system || '');
  const [capacity, setCapacity] = useState(q0.capacity || '');
  const [siteDescription, setSiteDescription] = useState(q0.siteDescription || '');
  const [gstPercent, setGstPercent] = useState(String(q0.gstPercent ?? 18));
  const [offerValidity, setOfferValidity] = useState(q0.offerValidity || '30 days');
  const [delivery, setDelivery] = useState(q0.delivery || '');
  const [notes, setNotes] = useState(q0.notes || '');
  const [excludedWorks, setExcluded] = useState((q0.excludedWorks || []).join('\n'));
  const [enquiryId, setEnquiryId] = useState(q0.enquiryId ? String(q0.enquiryId) : '');
  const [paymentTermTemplateId, setTermTpl] = useState(q0.paymentTermTemplateId ? String(q0.paymentTermTemplateId) : '');

  /* Raising the offer against the lead is what moves that lead to Won
     when the order follows, so it is asked for here, not inferred. */
  const enquiries = useRecords('q-enquiries', async () => {
    /* A Manager is not allowed to list enquiries at all, so asking
       would only produce a 403 and an error banner on a form that is
       otherwise fine. */
    if (!maySeeEnquiries) return [];
    const r = await api.get('/api/enquiries');
    return (r && r.enquiries) || [];
  }, [maySeeEnquiries]);
  const termTemplates = useRecords('q-term-templates', async () => {
    const r = await api.get('/api/payment-term-templates?documentType=quotation');
    return (r && (r.templates || r.rows)) || [];
  });
  const [equipment, setEquipment] = useState(
    (q0.equipmentItems || []).map((i) => ({
      description: i.description || '', unit: i.unit || 'Nos',
      qty: String(i.qty ?? ''), supplyRate: String(i.supplyRate ?? ''),
      installationRate: String(i.installationRate ?? ''),
    }))
  );
  const [accessories, setAccessories] = useState(
    (q0.accessoriesItems || []).map((i) => ({
      description: i.description || '', unit: i.unit || 'Nos',
      qty: String(i.qty ?? ''), supplyRate: String(i.supplyRate ?? ''),
      installationRate: String(i.installationRate ?? ''),
    }))
  );
  const [terms, setTerms] = useState(
    (q0.paymentTerms || []).map((t) => ({
      label: t.label || '', percentage: String(t.percentage ?? ''), wording: t.wording || '',
    }))
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const sub = [...equipment, ...accessories].reduce((a, i) => a + lineTotal(i), 0);
  const gst = sub * ((Number(gstPercent) || 0) / 100);

  const clean = (list) => list
    .filter((i) => (i.description || '').trim())
    .map((i) => ({
      description: i.description.trim(),
      unit: (i.unit || '').trim() || 'Nos',
      qty: Number(i.qty) || 0,
      supplyRate: Number(i.supplyRate) || 0,
      installationRate: Number(i.installationRate) || 0,
    }));

  const save = async () => {
    if (!customerName.trim()) return setErr('The customer name is required.');
    if (!division) return setErr('Choose the division.');
    setErr(''); setBusy(true);
    const body = {
      division,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      customerEmail: customerEmail.trim(),
      customerAddress: customerAddress.trim(),
      customerGst: customerGst.trim(),
      contactName: contactName.trim(),
      contactDesignation: contactDesignation.trim(),
      subject: subject.trim(),
      system: system.trim(),
      capacity: capacity.trim(),
      siteDescription: siteDescription.trim(),
      gstPercent: Number(gstPercent) || 0,
      offerValidity: offerValidity.trim(),
      delivery: delivery.trim(),
      notes: notes.trim(),
      /* One per line on the phone; a list on the wire, as the site sends it. */
      excludedWorks: excludedWorks.split('\n').map((x) => x.trim()).filter(Boolean),
      enquiryId: enquiryId || undefined,
      paymentTermTemplateId: paymentTermTemplateId || undefined,
      equipmentItems: clean(equipment),
      accessoriesItems: clean(accessories),
      paymentTerms: terms
        .filter((t) => (t.label || '').trim() || (t.percentage || '').trim())
        .map((t) => ({
          label: (t.label || '').trim(),
          percentage: (t.percentage || '').trim(),
          wording: (t.wording || '').trim(),
        })),
    };
    try {
      if (mode === 'new') await api.post('/api/quotations', body);
      else await api.patch(`/api/quotations/${q0.id}`, body);
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the quotation.'); }
    finally { setBusy(false); }
  };

  const itemFields = (row, set) => (
    <>
      <Field label="Description" value={row.description} onChange={set('description')}
        placeholder="Samsung VRF outdoor unit 18 HP" multiline />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="Qty" value={row.qty} onChange={set('qty')} keyboard="numeric" /></View>
        <View style={{ flex: 1 }}><Field label="Unit" value={row.unit} onChange={set('unit')} placeholder="Nos" /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="Supply rate" value={row.supplyRate} onChange={set('supplyRate')} keyboard="numeric" /></View>
        <View style={{ flex: 1 }}><Field label="Install rate" value={row.installationRate} onChange={set('installationRate')} keyboard="numeric" /></View>
      </View>
      <Text style={styles.lineTotal}>{rupees(lineTotal(row))}</Text>
    </>
  );

  return (
    <FormSheet
      title={mode === 'new' ? 'New quotation' : `Edit ${q0.quotationNumber || 'quotation'}`}
      onClose={onClose}
      footer={
        <View style={styles.totalBar}>
          <View>
            <Text style={styles.totalLabel}>Running total (the server does the final sum)</Text>
            <Text style={styles.totalValue}>{rupees(sub + gst)}</Text>
          </View>
          <Text style={styles.totalSub}>{rupees(sub)} + {rupees(gst)} GST</Text>
        </View>
      }
    >
      <Select label="Division" value={division} onChange={setDivision}
        options={DIVISIONS.map((d) => ({ key: d, label: d }))} />
      {maySeeEnquiries ? (
      <Select label="Against which enquiry" value={enquiryId} onChange={(v) => {
        setEnquiryId(v);
        const e = (enquiries.data || []).find((x) => String(x.id) === String(v));
        if (e) {
          setCustomerName((p) => p || e.name || '');
          setCustomerPhone((p) => p || e.phone || '');
          setCapacity((p) => p || e.capacity || '');
        }
      }}
        placeholder={enquiries.loading ? 'Loading enquiries…' : 'Not against one'}
        options={[{ key: '', label: 'Not against an enquiry' },
          ...(enquiries.data || []).map((e) => ({ key: String(e.id), label: e.name, note: e.status }))]} />
      ) : null}
      <Field label="Customer" value={customerName} onChange={setCustomerName} placeholder="The firm" />
      <Field label="Phone" value={customerPhone} onChange={setCustomerPhone} keyboard="phone-pad" />
      <Field label="Email" value={customerEmail} onChange={setCustomerEmail} keyboard="email-address" />
      <Field label="Address" value={customerAddress} onChange={setCustomerAddress} multiline />
      <Field label="Customer GST" value={customerGst} onChange={setCustomerGst} />
      <Field label="Kind attention" value={contactName} onChange={setContactName} placeholder="Who it is addressed to" />
      <Field label="Their designation" value={contactDesignation} onChange={setContactDesignation} />
      <Field label="Subject" value={subject} onChange={setSubject} placeholder="Supply and installation of ..." />
      <Field label="System" value={system} onChange={setSystem} placeholder="VRF, water-cooled chiller, rooftop solar" />
      <Field label="Capacity" value={capacity} onChange={setCapacity} placeholder="180 TR, 80 kW" />
      <Field label="Site" value={siteDescription} onChange={setSiteDescription} multiline />

      <Rows label="Equipment" rows={equipment} onChange={setEquipment} blank={BLANK_ITEM}
        addLabel="Add an equipment line" render={itemFields} />
      <Rows label="Accessories" rows={accessories} onChange={setAccessories} blank={BLANK_ITEM}
        addLabel="Add an accessory line" render={itemFields} />

      <Field label="GST percent" value={gstPercent} onChange={setGstPercent} keyboard="numeric" />

      <Select label="Payment-term set" value={paymentTermTemplateId} onChange={(v) => {
        setTermTpl(v);
        const t = (termTemplates.data || []).find((x) => String(x.id) === String(v));
        if (t && (t.rows || []).length) {
          setTerms(t.rows.map((r) => ({
            label: r.label || '', percentage: String(r.percentage ?? ''), wording: r.wording || '',
          })));
        }
      }}
        placeholder={termTemplates.loading ? 'Loading…' : 'Type them below'}
        options={[{ key: '', label: 'Type them below' },
          ...(termTemplates.data || []).map((t) => ({ key: String(t.id), label: t.name, note: `${(t.rows || []).length} stages` }))]} />
      <Rows label="Payment terms" rows={terms} onChange={setTerms} blank={BLANK_TERM}
        addLabel="Add a term"
        render={(row, set) => (
          <>
            <Field label="Stage" value={row.label} onChange={set('label')} placeholder="Advance with the order" />
            <Field label="Percent" value={row.percentage} onChange={set('percentage')} keyboard="numeric" />
            <Field label="Wording" value={row.wording} onChange={set('wording')} placeholder="As it should read on the offer" multiline />
          </>
        )}
      />

      <Field label="Offer validity" value={offerValidity} onChange={setOfferValidity} placeholder="30 days" />
      <Field label="Delivery" value={delivery} onChange={setDelivery} placeholder="8 weeks from the order" />
      <Field label="Excluded works" value={excludedWorks} onChange={setExcluded} multiline
        hint="One per line." />
      <Field label="Notes" value={notes} onChange={setNotes} multiline />

      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : mode === 'new' ? 'Create the quotation' : 'Save the changes'}
        onPress={save} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  no: { ...type.small, color: colour.brand, fontWeight: '700' },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  total: { ...type.body, color: colour.text, fontWeight: '700' },
  lineTotal: { ...type.small, color: colour.text, fontWeight: '700', textAlign: 'right' },
  hint: { ...type.small, color: colour.muted, lineHeight: 19 },
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
  totalBar: {
    borderTopWidth: 1, borderTopColor: colour.line, paddingVertical: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
  },
  totalLabel: { ...type.tiny, color: colour.muted },
  totalValue: { ...type.title, color: colour.text },
  totalSub: { ...type.tiny, color: colour.muted, textAlign: 'right', flexShrink: 1 },
});
