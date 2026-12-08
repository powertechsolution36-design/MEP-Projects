/*
 * Quotations -- the register, the document, and the builder.
 *
 * Copied from the website's five quotation pages so the two cannot say
 * different things: QuotationList, QuotationCreate, QuotationDetail,
 * QuotationConvert and LineItemsEditor. Every field, every starting
 * point, every role gate and every action is the same here as there.
 *
 * A quotation is reached three ways, exactly as on the website:
 *   - the Quotations register, for the roles whose menu carries it
 *     (the HVAC and MEP Managers and finance);
 *   - from the lead it was raised against (Enquiries -> Quote this);
 *   - from the client's own record, or the project it was won on.
 */
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, Linking, StyleSheet } from 'react-native';
import { api, baseUrl } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, Rows, confirmDelete, DateField } from '../components/forms';
import { colour, radius, type } from '../theme';
import { money, rupees, when, toneFor, divisionTabs, textOf, DIVISIONS } from '../lib/format';
import { useAuth } from '../auth/AuthContext';
import { can } from '../lib/can';
import { whatsappUrl, displayNumber } from '../lib/whatsapp';
import { useSort, modesFor } from '../components/sort';
import { openDocument } from '../lib/openDoc';
import {
  quotationTotals, quotationProblem, lineTotal, priced,
  GST_RATES, ROW_TYPES, ROW_LABEL, EMPTY_LINE,
} from '../lib/quotationTotals';

/* QuotationList / QuotationDetail STATUS_OPTIONS, word for word. */
const STATUSES = ['Draft', 'Sent', 'Accepted', 'Rejected', 'Revised', 'Cancelled'];

/* The website's own role gates (QuotationDetail lines 52-60). */
const EDIT_ROLES = ['admin', 'sales', 'finance', 'hvac_pm', 'solar_pm', 'mep_pm'];
const COMMERCIAL_ROLES = ['admin', 'sales', 'finance'];
const CONVERT_ROLES = ['admin', 'sales', 'solar_pm'];

const today = () => new Date().toISOString().slice(0, 10);

export default function QuotationsScreen({ route, navigation }) {
  const { role } = useAuth();
  const params = (route && route.params) || {};
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState(null);   // { mode:'new'|'edit', quotation, enquiryId }

  const state = useRecords('quotations', async () => {
    const r = await api.get('/api/quotations');
    return (r && (r.quotations || r.rows)) || [];
  });

  const all = state.data || [];

  /* Arriving from a lead, a client or a project: open that quotation, or
     start one against that lead. Done once -- the parameter is a door, not
     a setting, so reopening the screen later shows the register. */
  const [consumed, setConsumed] = useState(false);
  useEffect(() => {
    if (consumed) return;
    if (params.newForEnquiry) {
      setConsumed(true);
      setForm({ mode: 'new', quotation: null, enquiryId: String(params.newForEnquiry) });
      return;
    }
    if (params.openId) {
      setConsumed(true);
      setOpen({ id: String(params.openId) });
    }
  }, [params.openId, params.newForEnquiry, consumed]);

  const rows = useMemo(() => {
    let list = all;
    if (div) list = list.filter((x) => x.division === div);
    if (status) list = list.filter((x) => x.status === status);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((x) =>
        String(x.quotationNumber || '').toLowerCase().includes(s) ||
        String(x.customerName || '').toLowerCase().includes(s) ||
        String(x.subject || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  }, [all, div, status, q]);

  const statusTabs = useMemo(() => {
    const c = {};
    for (const x of all) c[x.status] = (c[x.status] || 0) + 1;
    return [
      { key: '', label: 'Any status', count: all.length },
      ...STATUSES.filter((s) => c[s]).map((s) => ({ key: s, label: s, count: c[s] })),
    ];
  }, [all]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({ money: true });
  const [sort, setSort] = useSort('quotations', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (x) => x.customerName, date: (x) => x.date, money: (x) => x.grandTotal }}
        state={state}
        rows={rows}
        noun="quotation"
        keyOf={(x) => String(x.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search number, customer or subject' }}
        filters={(
          <>
            <Chips options={divisionTabs(all)} value={div} onChange={setDiv} />
            <Chips options={statusTabs} value={status} onChange={setStatus} />
          </>
        )}
        renderItem={({ item: x }) => (
          <Card style={styles.row} onPress={() => setOpen(x)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.no}>{x.quotationNumber || 'Quotation'}{x.revision ? ` Rev ${x.revision}` : ''}</Text>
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
            <Pressable style={styles.fab} onPress={() => setForm({ mode: 'new', quotation: null, enquiryId: '' })}>
              <Text style={styles.fabText}>New quotation</Text>
            </Pressable>
          ) : null
        }
      />

      {open ? (
        <QuotationSheet
          id={open.id}
          seed={open}
          role={role}
          navigation={navigation}
          onClose={() => setOpen(null)}
          onEdit={(x) => { setOpen(null); setForm({ mode: 'edit', quotation: x, enquiryId: '' }); }}
          onChanged={() => { setOpen(null); state.reload(true); }}
        />
      ) : null}

      {form ? (
        <QuotationForm
          mode={form.mode}
          quotation={form.quotation}
          enquiryId={form.enquiryId}
          onClose={() => setForm(null)}
          onDone={(saved) => { setForm(null); state.reload(true); if (saved) setOpen(saved); }}
        />
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The document                                                        */
/* ------------------------------------------------------------------ */

function QuotationSheet({ id, seed, role, navigation, onClose, onEdit, onChanged }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [converting, setConverting] = useState(false);
  const [naming, setNaming] = useState(false);
  const [restatus, setRestatus] = useState(false);
  const [company, setCompany] = useState(null);
  const [pdfUrl, setPdfUrl] = useState('');

  /* The row in the register is trimmed; the document is the whole thing,
     so it is fetched, exactly as QuotationDetail does. */
  const full = useRecords(`quotation-${id}`, async () => {
    const r = await api.get(`/api/quotations/${id}`);
    return (r && r.quotation) || null;
  }, [id]);

  useEffect(() => {
    let alive = true;
    api.get(`/api/quotations/${id}/pdf-link`)
      .then((r) => { if (alive) setPdfUrl(linkOf(r)); })
      .catch(() => {});
    api.get('/api/companies/my-profile')
      .then((r) => { if (alive) setCompany((r && (r.company || r.profile)) || null); })
      .catch(() => {});
    return () => { alive = false; };
  }, [id]);

  const x = full.data || seed || null;
  if (!x) {
    return (
      <DetailSheet open onClose={onClose} title="Quotation" subtitle="Opening…"
        blocks={[{ rows: [], empty: full.error ? String(full.error) : 'Loading the quotation…' }]} />
    );
  }

  const canEdit = EDIT_ROLES.includes(role);
  const canCommercial = COMMERCIAL_ROLES.includes(role);
  const canConvert = CONVERT_ROLES.includes(role);
  const canDelete = role === 'admin';

  const equipment = x.equipmentItems || [];
  const accessories = x.accessoriesItems || [];
  const totals = quotationTotals(equipment, accessories, x.gstPercent, x.division);

  const companyName = (company && (company.name || company.companyName)) || '';
  const companyWa = (company && (company.whatsappNumber || company.phone)) || '';
  /* The same message the website sends, word for word. */
  const waLink = pdfUrl
    ? whatsappUrl(
        x.customerPhone,
        `Dear ${x.customerName || 'Sir/Madam'},\n\nPlease find our quotation ${x.quotationNumber || ''}`
        + `${x.subject ? ` for ${x.subject}` : ''}:\n${pdfUrl}`
        + `${companyName ? `\n\nRegards,\n${companyName}` : ''}`
      )
    : null;

  const run = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); onChanged(); }
    catch (e) { setErr((e && e.message) || fail); }
    finally { setBusy(''); }
  };

  const openPdf = async () => {
    setErr(''); setBusy('pdf');
    try {
      const link = pdfUrl || linkOf(await api.get(`/api/quotations/${x.id}/pdf-link`));
      if (!link) throw new Error('The server did not return a link.');
      await openDocument(link);
    } catch (e) { setErr((e && e.message) || 'Could not open the PDF.'); }
    finally { setBusy(''); }
  };

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={`Quotation ${x.quotationNumber || ''}`.trim()}
      subtitle={textOf(x.customerName, when(x.date))}
      pills={[
        x.division ? { label: x.division, tone: 'brand' } : null,
        x.status ? { label: x.status, tone: toneFor(x.status) } : null,
        x.revision ? { label: `Rev ${x.revision}` } : null,
        x.offerType ? { label: x.offerType } : null,
      ].filter(Boolean)}
      blocks={[
        {
          rows: [
            { label: 'Grand total', value: rupees(totals.grandTotal), strong: true },
            { label: 'Equipment', value: rupees(totals.eqTotal) },
            x.division === 'Solar' ? null : { label: 'Accessories', value: rupees(totals.accTotal) },
            { label: 'Subtotal', value: rupees(totals.subtotal) },
            {
              label: totals.perItemGst ? 'GST (per item)' : `GST ${totals.gstPercent}%`,
              value: rupees(totals.gstAmount),
            },
          ].filter(Boolean),
        },
        {
          heading: 'The offer',
          rows: [
            { label: 'Subject', value: x.subject || '—' },
            { label: 'System', value: textOf(x.system, x.capacity) || '—' },
            { label: 'Kind attn', value: textOf(x.contactName, x.contactDesignation) || '—' },
            { label: 'Phone', value: x.customerPhone || '—' },
            { label: 'Email', value: x.customerEmail || '—' },
            { label: 'Address', value: x.customerAddress || '—' },
            { label: 'Customer GST', value: x.customerGst || '—' },
          ],
        },
        {
          heading: 'Technical details',
          rows: [
            x.siteDescription ? { label: 'Site', value: x.siteDescription } : null,
            x.technicalDescription ? { label: 'Technical', value: x.technicalDescription } : null,
            x.designApproval ? { label: 'Design approval', value: x.designApproval } : null,
            x.benefitsOfSystem ? { label: 'Benefits', value: x.benefitsOfSystem } : null,
            x.designBy ? { label: 'Design by', value: x.designBy } : null,
            x.systemApprovedBy ? { label: 'System approved by', value: x.systemApprovedBy } : null,
          ].filter(Boolean),
          empty: 'Nothing technical was written on this offer.',
        },
        itemBlock('Equipment', equipment),
        x.division === 'Solar' ? null : itemBlock('Accessories', accessories),
        {
          heading: 'Payment terms',
          rows: (x.paymentTerms || []).map((t) => ({
            label: t.label || t.triggerEvent || '—',
            value: textOf(t.percentage ? `${t.percentage}%` : null, t.wording),
          })),
          empty: 'No payment terms recorded.',
        },
        {
          heading: 'Commercial terms',
          rows: [
            { label: 'Validity', value: x.offerValidity || '—' },
            { label: 'Delivery', value: x.delivery || '—' },
            x.notes ? { label: 'Notes', value: x.notes } : null,
          ].filter(Boolean),
        },
        {
          heading: 'Excluded works',
          rows: (x.excludedWorks || []).map((w, i) => ({ label: String(i + 1), value: w })),
          empty: 'Nothing is listed as excluded.',
        },
      ]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          <Button label={busy === 'pdf' ? 'Opening…' : 'Preview / print'} onPress={openPdf} disabled={!!busy} />
          {waLink ? (
            <Button
              label={companyWa ? `WhatsApp it (from ${displayNumber(companyWa)})` : 'WhatsApp it'}
              tone="plain"
              disabled={!!busy}
              onPress={() => Linking.openURL(waLink)}
            />
          ) : null}
          {canConvert && x.status !== 'Rejected' && x.status !== 'Cancelled' ? (
            <Button label="Accepted → create the sales order" tone="plain" disabled={!!busy}
              onPress={() => setConverting(true)} />
          ) : null}
          {canEdit ? (
            <Button label="Edit this quotation" tone="plain" onPress={() => onEdit(x)} disabled={!!busy} />
          ) : null}
          {canEdit ? (
            <Button label="Change the status" tone="plain" onPress={() => setRestatus(true)} disabled={!!busy} />
          ) : null}
          {canCommercial ? (
            <Button label={busy === 'dup' ? 'Duplicating…' : 'Duplicate it'} tone="plain" disabled={!!busy}
              onPress={() => run('dup', () => api.post(`/api/quotations/${x.id}/duplicate`, {}), 'Could not duplicate it.')} />
          ) : null}
          {canCommercial ? (
            <Button label="Save as a starting point" tone="plain" disabled={!!busy}
              onPress={() => setNaming(true)} />
          ) : null}
          {canDelete && (x.status === 'Draft' || x.status === 'Cancelled') ? (
            <Button label={busy === 'del' ? 'Deleting…' : 'Delete this quotation'} tone="plain" disabled={!!busy}
              onPress={() => confirmDelete({
                what: 'this quotation',
                detail: `${x.quotationNumber || 'It'} will be removed.`,
                onYes: () => run('del', () => api.del(`/api/quotations/${x.id}`), 'Could not delete it.'),
              })} />
          ) : null}
          {converting ? (
            <ConvertForm quotation={x} onClose={() => setConverting(false)}
              onDone={() => { setConverting(false); onChanged(); }} />
          ) : null}
          {naming ? (
            <StartingPointForm quotation={x} onClose={() => setNaming(false)}
              onDone={() => { setNaming(false); setErr(''); }} />
          ) : null}
          {restatus ? (
            <StatusForm quotation={x} onClose={() => setRestatus(false)}
              onDone={() => { setRestatus(false); onChanged(); }} />
          ) : null}
        </>
      }
    />
  );
}

/* The server hands back a one-off token; the document itself lives at the
   public address, exactly as the website builds it
   (QuotationDetail: `${origin}/api/public/quotations/${pdfToken}`). */
function linkOf(r) {
  if (!r) return '';
  if (r.pdfToken) return `${baseUrl}/api/public/quotations/${r.pdfToken}`;
  const link = r.url || r.link || r.pdfUrl;
  if (!link) return '';
  return String(link).startsWith('http') ? String(link) : baseUrl + link;
}

/* The table as the document prints it: headings in their place, the
   numbered rows numbered, specifications carrying no price. */
function itemBlock(heading, items) {
  let n = 0;
  return {
    heading: `${heading}${priced(items).length ? ` · ${priced(items).length}` : ''}`,
    rows: (items || []).map((i) => {
      const t = i.rowType || 'item';
      if (t === 'item') n += 1;
      const label = t === 'item' ? `${n}. ${i.description || '—'}`
        : t === 'sub' ? `· ${i.description || '—'}`
        : `${ROW_LABEL[t]}: ${i.description || '—'}`;
      if (t === 'heading' || t === 'spec') return { label, value: '' };
      return {
        label,
        value: textOf(i.qty ? `${i.qty} ${i.unit || ''}`.trim() : null, rupees(lineTotal(i))),
      };
    }),
    empty: 'No line items on this quotation.',
  };
}

/* ------------------------------------------------------------------ */
/* Change the status                                                   */
/* ------------------------------------------------------------------ */

function StatusForm({ quotation, onClose, onDone }) {
  const [status, setStatus] = useState(quotation.status || 'Draft');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <FormSheet title="Change the status" onClose={onClose} height="60%">
      <Text style={styles.hint}>
        The same six the website offers. Accepted is normally set by creating
        the sales order, not by hand.
      </Text>
      <Select label="Status" value={status} onChange={setStatus}
        options={STATUSES.map((s) => ({ key: s, label: s }))} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save the status'} disabled={busy}
        onPress={async () => {
          setErr(''); setBusy(true);
          try { await api.patch(`/api/quotations/${quotation.id}`, { status }); onDone(); }
          catch (e) { setErr((e && e.message) || 'Could not change the status.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

/* ------------------------------------------------------------------ */
/* Save as a starting point                                            */
/* ------------------------------------------------------------------ */

function StartingPointForm({ quotation, onClose, onDone }) {
  const q = quotation;
  const [name, setName] = useState(q.system || q.subject || '');
  const [isDefault, setIsDefault] = useState('no');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');

  const save = async () => {
    if (!name.trim()) return setErr('Give the starting point a name.');
    setErr(''); setBusy(true);
    try {
      await api.post('/api/quotation-templates', {
        name: name.trim(),
        division: q.division,
        isDefault: isDefault === 'yes',
        subject: q.subject, system: q.system, capacity: q.capacity,
        siteDescription: q.siteDescription, summaryText: q.summaryText,
        technicalDescription: q.technicalDescription, designApproval: q.designApproval,
        benefitsOfSystem: q.benefitsOfSystem, designBy: q.designBy,
        systemApprovedBy: q.systemApprovedBy, gstPercent: q.gstPercent,
        offerValidity: q.offerValidity, delivery: q.delivery, notes: q.notes,
        excludedWorks: q.excludedWorks || [],
        paymentTerms: q.paymentTerms || [],
        /* Descriptions, units, quantities and the GST % carry over; the
           rates are left blank on purpose, so a new offer is always
           priced deliberately -- the website does exactly this. */
        equipmentItems: (q.equipmentItems || []).map(stripRates),
        accessoriesItems: (q.accessoriesItems || []).map(stripRates),
      });
      setDone('Saved. It will be offered under "Start from" on the next new quotation.');
    } catch (e) { setErr((e && e.message) || 'Could not save it.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Save as a starting point" onClose={onClose} height="70%">
      <Text style={styles.hint}>
        The wording, the line descriptions and the terms are kept. The rates
        are not — a new offer is always priced from scratch.
      </Text>
      <Field label="Name it" value={name} onChange={setName} placeholder="Ductable AC offer" />
      <Select label={`Use it automatically for every new ${q.division || ''} quotation?`}
        value={isDefault} onChange={setIsDefault}
        options={[
          { key: 'no', label: 'No — I will pick it from the list', note: 'It stays under "Start from".' },
          { key: 'yes', label: 'Yes — fill it in on its own', note: 'Applied when that division is chosen.' },
        ]} />
      {err ? <Banner text={err} tone="danger" /> : null}
      {done ? <Text style={styles.hint}>{done}</Text> : null}
      <Button label={busy ? 'Saving…' : done ? 'Close' : 'Save the starting point'} disabled={busy}
        onPress={done ? onDone : save} />
    </FormSheet>
  );
}

function stripRates(i) {
  return {
    rowType: i.rowType || 'item',
    description: i.description || '',
    unit: i.unit || 'Nos',
    qty: i.qty || 0,
    supplyRate: 0,
    installationRate: 0,
    gstPercent: i.gstPercent === undefined ? null : i.gstPercent,
  };
}

/* ------------------------------------------------------------------ */
/* Quotation -> sales order                                            */
/* ------------------------------------------------------------------ */

const DEFAULT_TERMS =
  '1) Fabrication not in our scope. 2) Civil and interior work not in our scope. 3) Mathadi not in our scope.';

function ConvertForm({ quotation, onClose, onDone }) {
  const q = quotation;
  const team = useRecords('so-team-candidates', async () => {
    const r = await api.get('/api/sales-orders/team-candidates');
    return r || { sales: [], project: [] };
  });
  const me = useRecords('me', async () => {
    const r = await api.get('/api/auth/me');
    return (r && r.user) || null;
  });

  const [division, setDivision] = useState(q.division || '');
  const [projectName, setProjectName] = useState(q.subject || q.customerName || '');
  const [startDate, setStart] = useState(today());
  const [endDate, setEnd] = useState('');
  const [siteAddress, setSite] = useState(q.customerAddress || '');
  const [contacts, setContacts] = useState([
    { name: q.customerName || '', designation: '', phone: q.customerPhone || '', email: q.customerEmail || '' },
    { name: '', designation: '', phone: '', email: '' },
  ]);
  const [salesTeam, setSalesTeam] = useState('');
  const [projectTeam, setProjectTeam] = useState('');
  const [crucialPoints, setCrucial] = useState('');
  const [totalCost, setTotal] = useState(String(q.grandTotal || 0));
  const [highSideSelling, setHss] = useState('0');
  const [highSidePurchase, setHsp] = useState('0');
  const [lowSideCost, setLsc] = useState('0');
  const [lowSideTargetExpense, setLst] = useState('0');
  const [lowSideActualExpense, setLsa] = useState('0');
  const [termsAndConditions, setTerms] = useState(DEFAULT_TERMS);
  const [milestones, setMilestones] = useState([{ description: '', amount: '' }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  /* The website defaults the sales team to whoever is signed in. */
  useEffect(() => {
    if (!salesTeam && me.data && me.data.name) setSalesTeam(me.data.name);
  }, [me.data]);

  const setContact = (i, key) => (v) =>
    setContacts((prev) => prev.map((c, n) => (n === i ? { ...c, [key]: v } : c)));

  const salesNames = ((team.data && team.data.sales) || []).map((o) => ({ key: o.name, label: o.name, note: o.role }));
  const projectNames = ((team.data && team.data.project) || []).map((o) => ({ key: o.name, label: o.name, note: o.role }));

  /* The order carries WHO the project belongs to, not just a name --
     the website's managerIdForName. */
  const MANAGER_ROLES = ['hvac_pm', 'solar_pm', 'mep_pm'];
  const managerId = () => {
    const hit = ((team.data && team.data.project) || [])
      .find((o) => o.name === projectTeam && MANAGER_ROLES.includes(o.role));
    return hit ? String(hit.id) : undefined;
  };

  const save = async () => {
    if (!projectName.trim()) return setErr('Project name is required.');
    if (!division) return setErr('Division is required.');
    setErr(''); setBusy(true);
    try {
      await api.post(`/api/quotations/${q.id}/convert`, {
        division,
        projectName: projectName.trim(),
        startDate: startDate.trim() || undefined,
        endDate: endDate.trim() || undefined,
        siteAddress: siteAddress.trim(),
        contacts,
        salesTeam: salesTeam.trim(),
        projectTeam: projectTeam.trim(),
        projectManagerUserId: managerId(),
        crucialPoints: crucialPoints.trim(),
        termsAndConditions: termsAndConditions.trim(),
        totalCost: Number(totalCost) || 0,
        highSideSelling: Number(highSideSelling) || 0,
        highSidePurchase: Number(highSidePurchase) || 0,
        lowSideCost: Number(lowSideCost) || 0,
        lowSideTargetExpense: Number(lowSideTargetExpense) || 0,
        lowSideActualExpense: Number(lowSideActualExpense) || 0,
        paymentMilestones: milestones
          .filter((m) => (m.description || '').trim() && String(m.amount || '').trim())
          .map((m) => ({ description: m.description.trim(), amount: Number(m.amount) || 0 })),
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not convert it.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Accepted → create the sales order" onClose={onClose}>
      <Text style={styles.hint}>
        The customer said yes. This raises the order, its project with the
        division's checklist, and one payment per milestone — and marks the
        lead behind it Won. {rupees(q.grandTotal)} came from the quotation.
      </Text>
      <Select label="Division" value={division} onChange={setDivision}
        options={DIVISIONS.map((d) => ({ key: d, label: d }))} />
      <Field label="Project name" value={projectName} onChange={setProjectName} />
      <DateField label="Starts" value={startDate} onChange={setStart} />
      <DateField label="Ends" value={endDate} onChange={setEnd} />
      <Field label="Site address" value={siteAddress} onChange={setSite} multiline />

      <Text style={styles.group}>Contact 1</Text>
      <Field label="Name" value={contacts[0].name} onChange={setContact(0, 'name')} />
      <Field label="Designation" value={contacts[0].designation} onChange={setContact(0, 'designation')} />
      <Field label="Phone" value={contacts[0].phone} onChange={setContact(0, 'phone')} keyboard="phone-pad" />
      <Field label="Email" value={contacts[0].email} onChange={setContact(0, 'email')} keyboard="email-address" />

      <Text style={styles.group}>Contact 2</Text>
      <Field label="Name" value={contacts[1].name} onChange={setContact(1, 'name')} />
      <Field label="Designation" value={contacts[1].designation} onChange={setContact(1, 'designation')} />
      <Field label="Phone" value={contacts[1].phone} onChange={setContact(1, 'phone')} keyboard="phone-pad" />
      <Field label="Email" value={contacts[1].email} onChange={setContact(1, 'email')} keyboard="email-address" />

      <Select label="Sales team" value={salesTeam} onChange={setSalesTeam}
        placeholder={team.loading ? 'Loading…' : 'Choose'}
        options={salesNames.length ? salesNames : [{ key: salesTeam, label: salesTeam || '—' }]} />
      <Select label="Project team" value={projectTeam} onChange={setProjectTeam}
        placeholder={team.loading ? 'Loading…' : 'Choose'}
        options={projectNames} />

      <Field label="Crucial points" value={crucialPoints} onChange={setCrucial} multiline />

      <Field label="Total cost" value={totalCost} onChange={setTotal} keyboard="numeric" />
      <Field label="Equipment selling" value={highSideSelling} onChange={setHss} keyboard="numeric" />
      <Field label="Equipment purchase" value={highSidePurchase} onChange={setHsp} keyboard="numeric" />
      <Field label="Accessories cost" value={lowSideCost} onChange={setLsc} keyboard="numeric" />
      <Field label="Accessories target expense" value={lowSideTargetExpense} onChange={setLst} keyboard="numeric" />
      <Field label="Accessories actual expense" value={lowSideActualExpense} onChange={setLsa} keyboard="numeric" />

      <Field label="Terms and conditions" value={termsAndConditions} onChange={setTerms} multiline />

      <Rows label="Payment milestones" rows={milestones} onChange={(next) => setMilestones(next.slice(0, 5))}
        blank={{ description: '', amount: '' }} addLabel="Add a milestone"
        render={(row, set) => (
          <>
            <Field label="Stage" value={row.description} onChange={set('description')} />
            <Field label="Amount" value={row.amount} onChange={set('amount')} keyboard="numeric" />
          </>
        )} />
      <Text style={styles.hint}>Five milestones at most, as on the website.</Text>

      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Creating…' : 'Create the sales order'} disabled={busy} onPress={save} />
    </FormSheet>
  );
}

/* ------------------------------------------------------------------ */
/* The builder                                                         */
/* ------------------------------------------------------------------ */

const BLANK_TERM = { sequence: 0, section: '', label: '', percentage: 0, triggerEvent: '', wording: '' };

function QuotationForm({ mode, quotation, enquiryId: enquiryParam, onClose, onDone }) {
  const { role } = useAuth();
  const maySeeEnquiries = can(role, 'enquiry.view');
  const q0 = quotation || {};

  const [division, setDivision] = useState(q0.division || '');
  const [offerType, setOfferType] = useState(q0.offerType || '');
  const [date, setDate] = useState(q0.date ? String(q0.date).slice(0, 10) : today());
  const [clientId, setClientId] = useState(q0.clientId ? String(q0.clientId) : '');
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
  const [summaryText, setSummary] = useState(q0.summaryText || '');
  const [technicalDescription, setTechnical] = useState(q0.technicalDescription || '');
  const [designApproval, setDesignApproval] = useState(q0.designApproval || '');
  const [benefitsOfSystem, setBenefits] = useState(q0.benefitsOfSystem || '');
  const [designBy, setDesignBy] = useState(q0.designBy || '');
  const [systemApprovedBy, setApprovedBy] = useState(q0.systemApprovedBy || '');
  const [gstPercent, setGstPercent] = useState(q0.gstPercent === undefined || q0.gstPercent === null ? 18 : q0.gstPercent);
  const [offerValidity, setOfferValidity] = useState(q0.offerValidity || '');
  const [delivery, setDelivery] = useState(q0.delivery || '');
  const [notes, setNotes] = useState(q0.notes || '');
  const [excluded, setExcluded] = useState((q0.excludedWorks || []).map((t) => ({ text: t })));
  const [enquiryId, setEnquiryId] = useState(
    enquiryParam ? String(enquiryParam) : (q0.enquiryId ? String(q0.enquiryId) : '')
  );
  const [paymentTermTemplateId, setTermTpl] = useState(q0.paymentTermTemplateId ? String(q0.paymentTermTemplateId) : '');
  const [equipment, setEquipment] = useState(
    (q0.equipmentItems || []).length ? (q0.equipmentItems || []).map(toRow) : [{ ...EMPTY_LINE }]
  );
  const [accessories, setAccessories] = useState((q0.accessoriesItems || []).map(toRow));
  const [terms, setTerms] = useState((q0.paymentTerms || []).map((t, i) => ({ ...BLANK_TERM, ...t, sequence: t.sequence || i + 1 })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [amcPick, setAmcPick] = useState('');
  const [appliedPreset, setAppliedPreset] = useState('');
  const [appliedStart, setAppliedStart] = useState('');
  const [systemTyped, setSystemTyped] = useState(false);

  const isSolar = division === 'Solar';

  /* Everything the website fetches for this form. */
  const enquiries = useRecords('q-enquiries', async () => {
    if (!maySeeEnquiries) return [];
    const r = await api.get('/api/enquiries');
    return (r && r.enquiries) || [];
  }, [maySeeEnquiries]);
  const termTemplates = useRecords('q-term-templates', async () => {
    const r = await api.get('/api/payment-term-templates?documentType=quotation');
    return (r && (r.templates || r.rows)) || [];
  });
  const startingPoints = useRecords('q-starting-points', async () => {
    const r = await api.get('/api/quotation-templates');
    return (r && r.templates) || [];
  });
  const presets = useRecords('q-presets', async () => {
    const r = await api.get('/api/quotation-templates/presets');
    return (r && r.presets) || [];
  });
  const amcClients = useRecords('q-amc-clients', async () => {
    const r = await api.get('/api/contracts');
    return (r && r.contracts) || [];
  });
  const clients = useRecords('q-clients', async () => {
    const r = await api.get('/api/clients');
    return (r && (r.clients || r.rows)) || [];
  });

  /* Raising the offer against a lead fills what a lead actually knows --
     QuotationCreate's own prefill, for the ?enquiryId= route. */
  useEffect(() => {
    if (mode !== 'new' || !enquiryParam) return;
    let alive = true;
    api.get(`/api/enquiries/${enquiryParam}`)
      .then((d) => {
        const e = d && d.enquiry;
        if (!alive || !e) return;
        setDivision((p) => p || (e.segment === 'AMC' ? 'HVAC' : (e.segment || '')));
        setCustomerName((p) => p || e.name || '');
        setCustomerPhone((p) => p || e.phone || '');
        setSubject((p) => p || e.name || '');
        setCapacity((p) => p || e.capacity || '');
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [mode, enquiryParam]);

  /* The automatic starting point for a division, applied only while the
     form is still untouched -- switching division halfway never wipes
     work already typed in (QuotationCreate.formIsUntouched). */
  const untouched = () => {
    const typed = [customerName, subject, system, capacity, summaryText, technicalDescription]
      .some((v) => String(v || '').trim());
    const items = [...equipment, ...accessories].some((i) => String(i.description || '').trim());
    return !typed && !items;
  };

  const chooseDivision = (d) => {
    setDivision(d);
    if (!d || mode !== 'new') return;
    const auto = (startingPoints.data || []).find((t) => t.division === d && t.isDefault);
    if (auto && untouched()) applyStartingPoint(auto.id, d);
  };

  function applyPreset(code) {
    setAppliedPreset(code);
    setAppliedStart('');
    if (!code) {
      setOfferType(''); setSubject(''); setSystem(''); setSiteDescription('');
      setBenefits(''); setGstPercent(18); setOfferValidity(''); setDelivery(''); setNotes('');
      setEquipment([{ ...EMPTY_LINE }]); setAccessories([]); setTerms([]);
      setExcluded([]); setAmcPick('');
      return;
    }
    const p = (presets.data || []).find((x) => x.code === code);
    if (!p) return;
    setDivision(p.division || division);
    setOfferType(p.code);
    setSubject(p.subject || '');
    setSystem(p.system || '');
    setSiteDescription(p.siteDescription || '');
    setBenefits(p.benefitsOfSystem || '');
    setGstPercent(p.gstPercent != null ? p.gstPercent : 18);
    setOfferValidity(p.offerValidity || '');
    setDelivery(p.delivery || '');
    setNotes(p.notes || '');
    setEquipment((p.equipmentItems || []).length ? p.equipmentItems.map((i) => ({ ...EMPTY_LINE, ...i })) : [{ ...EMPTY_LINE }]);
    setAccessories((p.accessoriesItems || []).map((i) => ({ ...EMPTY_LINE, ...i })));
    setTerms((p.paymentTerms || []).map((r, i) => ({ ...BLANK_TERM, ...r, sequence: r.sequence || i + 1 })));
    setExcluded((p.excludedWorks || []).map((t) => ({ text: t })));
  }

  function applyStartingPoint(id, divisionOverride) {
    setAppliedPreset('');
    setAppliedStart(id);
    if (!id) return;
    const t = (startingPoints.data || []).find((x) => String(x.id) === String(id));
    if (!t) return;
    setDivision(divisionOverride || t.division || division);
    setSubject(t.subject || '');
    setSystem(t.system || '');
    setCapacity(t.capacity || '');
    setSiteDescription(t.siteDescription || '');
    setSummary(t.summaryText || '');
    setTechnical(t.technicalDescription || '');
    setDesignApproval(t.designApproval || '');
    setBenefits(t.benefitsOfSystem || '');
    setDesignBy(t.designBy || '');
    setApprovedBy(t.systemApprovedBy || '');
    setGstPercent(t.gstPercent != null ? t.gstPercent : 18);
    setOfferValidity(t.offerValidity || '');
    setDelivery(t.delivery || '');
    setNotes(t.notes || '');
    setEquipment((t.equipmentItems || []).length ? t.equipmentItems.map((i) => ({ ...EMPTY_LINE, ...i })) : [{ ...EMPTY_LINE }]);
    setAccessories((t.accessoriesItems || []).map((i) => ({ ...EMPTY_LINE, ...i })));
    setTerms((t.paymentTerms || []).map((r, i) => ({ ...BLANK_TERM, ...r, sequence: r.sequence || i + 1 })));
    setExcluded((t.excludedWorks || []).map((w) => ({ text: w })));
  }

  const autocomplete = async (text) => {
    if (!division || String(text || '').length < 2) return [];
    try {
      const r = await api.get(
        `/api/item-names/autocomplete?division=${encodeURIComponent(division)}&q=${encodeURIComponent(text)}&limit=8`
      );
      return (r && r.items) || [];
    } catch { return []; }
  };

  const systemOptions = [...new Set((presets.data || []).map((p) => p.system).filter(Boolean))];
  const systemIsOwn = systemTyped
    || Boolean(system && systemOptions.length > 0 && !systemOptions.includes(system));

  const totals = quotationTotals(equipment, accessories, gstPercent, division);

  const clean = (list) => (list || [])
    .filter((i) => String(i.description || '').trim())
    .map((i) => ({
      rowType: i.rowType || 'item',
      description: String(i.description).trim(),
      unit: String(i.unit || '').trim() || 'Nos',
      qty: Number(i.qty) || 0,
      supplyRate: Number(i.supplyRate) || 0,
      installationRate: Number(i.installationRate) || 0,
      gstPercent: i.gstPercent === '' || i.gstPercent === undefined || i.gstPercent === null
        ? null : Number(i.gstPercent),
    }));

  const save = async () => {
    const problem = quotationProblem({ division, customerName });
    if (problem) return setErr(problem);
    setErr(''); setBusy(true);
    const body = {
      division,
      offerType,
      date,
      clientId: clientId || undefined,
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
      summaryText: summaryText.trim(),
      technicalDescription: technicalDescription.trim(),
      designApproval: designApproval.trim(),
      benefitsOfSystem: benefitsOfSystem.trim(),
      designBy: designBy.trim(),
      systemApprovedBy: systemApprovedBy.trim(),
      gstPercent: gstPercent === '' || gstPercent === null ? 18 : Number(gstPercent),
      offerValidity: offerValidity.trim(),
      delivery: delivery.trim(),
      notes: notes.trim(),
      excludedWorks: excluded.map((x) => String(x.text || '').trim()).filter(Boolean),
      enquiryId: enquiryId || undefined,
      paymentTermTemplateId: paymentTermTemplateId || undefined,
      equipmentItems: clean(equipment),
      accessoriesItems: isSolar ? [] : clean(accessories),
      paymentTerms: terms
        .filter((t) => String(t.label || '').trim() || String(t.wording || '').trim())
        .map((t, i) => ({
          sequence: t.sequence || i + 1,
          section: t.section || '',
          label: String(t.label || '').trim(),
          percentage: Number(t.percentage) || 0,
          triggerEvent: t.triggerEvent || '',
          wording: String(t.wording || '').trim(),
        })),
    };
    try {
      /* The website lands on the document it just saved
         (QuotationCreate: navigate(`/quotations/${data.quotation.id}`)),
         so the saved record is handed back and opened here too. */
      const r = mode === 'new'
        ? await api.post('/api/quotations', body)
        : await api.patch(`/api/quotations/${q0.id}`, body);
      onDone((r && r.quotation) || null);
    } catch (e) { setErr((e && e.message) || 'Could not save the quotation.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet
      title={mode === 'new' ? 'New quotation' : `Edit ${q0.quotationNumber || 'quotation'}`}
      onClose={onClose}
      footer={
        <View style={styles.totalBar}>
          <View style={{ flex: 1 }}>
            <Text style={styles.totalLabel}>
              {totals.perItemGst ? 'GST is set per line on this offer' : `Subtotal + ${totals.gstPercent}% GST`}
            </Text>
            <Text style={styles.totalValue}>{rupees(totals.grandTotal)}</Text>
          </View>
          <Text style={styles.totalSub}>{rupees(totals.subtotal)} + {rupees(totals.gstAmount)} GST</Text>
        </View>
      }
    >
      {mode === 'new' && (presets.data || []).length ? (
        <>
          <Text style={styles.group}>What kind of offer is this?</Text>
          <Select label="Offer type" value={appliedPreset} onChange={applyPreset}
            placeholder={presets.loading ? 'Loading…' : 'Start from blank'}
            options={[
              { key: '', label: 'Start from blank', note: 'Type every line yourself.' },
              ...(presets.data || []).map((p) => ({ key: p.code, label: p.name, note: p.description })),
            ]} />
          {appliedPreset ? (
            <Text style={styles.hint}>
              The descriptions below come from your own offer sheet. Fill in the
              capacities, quantities and prices — every rate starts at 0, nothing
              is carried over from another quotation. Change or remove any line
              you do not need.
            </Text>
          ) : null}
        </>
      ) : null}

      {mode === 'new' && appliedPreset.startsWith('amc') ? (
        <>
          <Select label="Which AMC client is this quote for?" value={amcPick}
            onChange={(id) => {
              setAmcPick(id);
              const c = (amcClients.data || []).find((x) => String(x.id) === String(id));
              if (!c) return;
              setClientId((p) => (c.clientId ? String(c.clientId) : p));
              setCustomerName((p) => c.customer || p);
              setCustomerPhone((p) => c.phone || p);
              setCustomerEmail((p) => c.email || p);
              setCustomerAddress((p) => p || c.site || '');
              setCapacity((p) => c.capacity || p);
            }}
            placeholder={amcClients.loading ? 'Loading…' : '— New client, I will type the details —'}
            options={[
              { key: '', label: '— New client, I will type the details —' },
              ...(amcClients.data || []).map((c) => ({
                key: String(c.id),
                label: [c.customer, c.site].filter(Boolean).join(' · ') || 'Contract',
                note: c.capacity || '',
              })),
            ]} />
          <Text style={styles.hint}>
            {(amcClients.data || []).length === 0
              ? 'No AMC or PM contracts on file yet — type the client details below.'
              : 'Picking one fills in their name, number and site. Anything can be changed below.'}
          </Text>
        </>
      ) : null}

      {mode === 'new' && (startingPoints.data || []).length ? (
        <>
          <Select label="Start from" value={appliedStart} onChange={(id) => applyStartingPoint(id)}
            placeholder="Blank quotation"
            options={[
              { key: '', label: 'Blank quotation' },
              ...(startingPoints.data || []).map((t) => ({
                key: String(t.id),
                label: t.name,
                note: `${t.division || ''}${t.isDefault ? ' · used automatically' : ''}`.trim(),
              })),
            ]} />
          <Text style={styles.hint}>
            Fills in the usual wording for that kind of offer. You can change
            anything afterwards.
          </Text>
        </>
      ) : null}

      <Text style={styles.group}>Quotation details</Text>
      <Select label="Division" value={division} onChange={chooseDivision}
        options={DIVISIONS.map((d) => ({ key: d, label: d }))} />
      <DateField label="Date" value={date} onChange={setDate} />
      {maySeeEnquiries ? (
        <Select label="Against which enquiry" value={enquiryId}
          onChange={(v) => {
            setEnquiryId(v);
            const e = (enquiries.data || []).find((x) => String(x.id) === String(v));
            if (!e) return;
            setCustomerName((p) => p || e.name || '');
            setCustomerPhone((p) => p || e.phone || '');
            setSubject((p) => p || e.name || '');
            setCapacity((p) => p || e.capacity || '');
          }}
          placeholder={enquiries.loading ? 'Loading enquiries…' : 'Not against one'}
          options={[{ key: '', label: 'Not against an enquiry' },
            ...(enquiries.data || []).map((e) => ({ key: String(e.id), label: e.name, note: e.status }))]} />
      ) : null}
      <Select label="Pick a client we already have" value={clientId}
        onChange={(id) => {
          setClientId(id);
          const c = (clients.data || []).find((x) => String(x.id) === String(id));
          if (!c) return;
          setCustomerName(c.companyName || c.clientName || customerName);
          setCustomerPhone((p) => p || c.phone || '');
          setCustomerEmail((p) => p || c.email || '');
          setCustomerAddress((p) => p || c.address || '');
          setCustomerGst((p) => p || c.gst || '');
        }}
        placeholder={clients.loading ? 'Loading…' : 'Or type a new one below'}
        options={[{ key: '', label: 'A new customer — type it below' },
          ...(clients.data || []).map((c) => ({
            key: String(c.id), label: c.companyName || c.clientName || 'Client', note: c.phone || '',
          }))]} />
      <ContactPick client={(clients.data || []).find((c) => String(c.id) === String(clientId))} onPick={(p) => {
        setContactName(p ? p.name || '' : '');
        setContactDesignation(p ? p.designation || '' : '');
        if (p && p.phone) setCustomerPhone(p.phone);
      }} picked={contactName} />
      <Field label="Customer" value={customerName} onChange={setCustomerName} placeholder="The firm" />
      <Field label="Customer address" value={customerAddress} onChange={setCustomerAddress} multiline />
      <Field label="Customer phone" value={customerPhone} onChange={setCustomerPhone} keyboard="phone-pad" />
      <Field label="Customer email" value={customerEmail} onChange={setCustomerEmail} keyboard="email-address" />
      <Field label="Customer GST" value={customerGst} onChange={setCustomerGst} />
      <Field label="Kind attn" value={contactName} onChange={setContactName} placeholder="Who it is addressed to" />
      <Field label="Their designation" value={contactDesignation} onChange={setContactDesignation} />
      <Field label="Subject" value={subject} onChange={setSubject} placeholder="Supply and installation of ..." />
      {systemOptions.length ? (
        <Select label="System" value={systemIsOwn ? '__own' : (system || '')}
          onChange={(v) => {
            if (v === '__own') { setSystemTyped(true); return; }
            setSystemTyped(false);
            setSystem(v);
          }}
          placeholder="— none —"
          options={[{ key: '', label: '— none —' },
            ...systemOptions.map((s) => ({ key: s, label: s })),
            { key: '__own', label: 'Type my own…' }]} />
      ) : null}
      {systemIsOwn || !systemOptions.length ? (
        <Field label={systemOptions.length ? 'Type the system' : 'System'} value={system} onChange={setSystem}
          placeholder="DAIKIN VRV System." />
      ) : null}
      <Field label="Capacity" value={capacity} onChange={setCapacity} placeholder="180 TR, 80 kW" />

      <Text style={styles.group}>Technical details</Text>
      <Field label="Site description" value={siteDescription} onChange={setSiteDescription} multiline />
      <Field label="Summary" value={summaryText} onChange={setSummary} multiline />
      <Field label="Technical description" value={technicalDescription} onChange={setTechnical} multiline />
      <Field label="Design approval" value={designApproval} onChange={setDesignApproval} multiline />
      <Field label="Benefits of system" value={benefitsOfSystem} onChange={setBenefits} multiline />
      <Field label="Design by" value={designBy} onChange={setDesignBy} />
      <Field label="System approved by" value={systemApprovedBy} onChange={setApprovedBy} />

      <LineItems label={isSolar ? 'Solar equipment' : 'Equipment'} items={equipment} setItems={setEquipment}
        isSolar={isSolar} onAutocomplete={autocomplete} />
      {isSolar ? null : (
        <LineItems label="Accessories" items={accessories} setItems={setAccessories}
          isSolar={false} onAutocomplete={autocomplete} />
      )}

      <Text style={styles.group}>Totals</Text>
      <View style={styles.totalsBox}>
        <TotalRow label="Equipment total" value={rupees(totals.eqTotal)} />
        {isSolar ? null : <TotalRow label="Accessories total" value={rupees(totals.accTotal)} />}
        <TotalRow label="Subtotal" value={rupees(totals.subtotal)} />
        <TotalRow label="GST amount" value={rupees(totals.gstAmount)} />
        <TotalRow label="Grand total" value={rupees(totals.grandTotal)} strong />
      </View>
      <Select label="GST % on the subtotal" value={String(gstPercent)} onChange={(v) => setGstPercent(Number(v))}
        options={GST_RATES.map((r) => ({ key: String(r), label: r === 0 ? 'No GST' : `${r}%` }))} />

      <Text style={styles.group}>Payment terms</Text>
      <Select label="Apply a template" value={paymentTermTemplateId}
        onChange={(v) => {
          setTermTpl(v);
          const t = (termTemplates.data || []).find((x) => String(x.id) === String(v));
          if (!t || !(t.rows || []).length) return;
          setTerms(t.rows.map((r, i) => ({ ...BLANK_TERM, ...r, sequence: r.sequence || i + 1 })));
        }}
        placeholder={termTemplates.loading ? 'Loading…' : 'Type them below'}
        options={[{ key: '', label: 'Type them below' },
          ...(termTemplates.data || []).map((t) => ({ key: String(t.id), label: t.name, note: `${(t.rows || []).length} stages` }))]} />
      <Rows label="" rows={terms} onChange={setTerms} blank={BLANK_TERM} addLabel="Add a term"
        render={(row, set) => (
          <>
            <Field label="Label" value={row.label} onChange={set('label')} placeholder="Advance with the order" />
            <Field label="Percent" value={String(row.percentage ?? '')} onChange={(v) => set('percentage')(Number(v) || 0)} keyboard="numeric" />
            <Field label="Wording" value={row.wording} onChange={set('wording')}
              placeholder="As it should read on the offer" multiline />
          </>
        )} />

      <Text style={styles.group}>Commercial terms</Text>
      <Field label="Offer validity" value={offerValidity} onChange={setOfferValidity} placeholder="15 days" />
      <Field label="Delivery" value={delivery} onChange={setDelivery} placeholder="4-6 weeks" />
      <Field label="Notes" value={notes} onChange={setNotes} multiline />
      <Rows label="Excluded works" rows={excluded} onChange={setExcluded} blank={{ text: '' }} addLabel="Add an excluded work"
        render={(row, set) => (
          <Field label="" value={row.text} onChange={set('text')} placeholder="Excluded work item" />
        )} />

      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : mode === 'new' ? 'Create the quotation' : 'Save the changes'}
        onPress={save} disabled={busy} />
    </FormSheet>
  );
}

function toRow(i) {
  return {
    rowType: i.rowType || 'item',
    description: i.description || '',
    unit: i.unit || 'Nos',
    qty: i.qty === undefined || i.qty === null ? 1 : i.qty,
    supplyRate: i.supplyRate || 0,
    installationRate: i.installationRate || 0,
    gstPercent: i.gstPercent === undefined ? null : i.gstPercent,
  };
}

function TotalRow({ label, value, strong }) {
  return (
    <View style={styles.totalRow}>
      <Text style={styles.totalRowLabel}>{label}</Text>
      <Text style={[styles.totalRowValue, strong && { fontWeight: '800' }]}>{value}</Text>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Who at the client this offer is for (the website's ContactPick)     */
/* ------------------------------------------------------------------ */

/** The people on a client record, main person first -- the website's peopleOf. */
function peopleOf(client) {
  if (!client) return [];
  const out = [];
  const seen = new Set();
  const add = (name, designation, phone, main) => {
    const n = String(name || '').trim();
    const ph = String(phone || '').trim();
    if (!n && !ph) return;
    const key = `${n.toLowerCase()}|${ph}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name: n, designation: String(designation || '').trim(), phone: ph, main: Boolean(main) });
  };
  add(client.clientName || client.customer, client.designation, client.phone, true);
  for (const c of client.contacts || []) add(c.name, c.designation, c.phone, false);
  return out;
}

function ContactPick({ client, picked, onPick }) {
  const people = peopleOf(client);
  if (!people.length) return null;
  return (
    <Select label="Kind attn — who at the client?" value={picked || ''}
      onChange={(name) => onPick(people.find((p) => p.name === name) || null)}
      placeholder="Nobody in particular"
      options={[{ key: '', label: 'Nobody in particular' },
        ...people.map((p) => ({
          key: p.name, label: `${p.name || '—'}${p.main ? ' · main contact' : ''}`,
          note: textOf(p.designation, p.phone),
        }))]} />
  );
}

/* ------------------------------------------------------------------ */
/* The line-item editor (the website's LineItemsEditor)                */
/* ------------------------------------------------------------------ */

function LineItems({ label, items, setItems, isSolar, onAutocomplete }) {
  const setField = (idx, key) => (value) =>
    setItems(items.map((it, i) => (i === idx ? { ...it, [key]: value } : it)));
  const addRow = (rowType) =>
    setItems([...items, {
      ...EMPTY_LINE,
      rowType,
      qty: rowType === 'heading' || rowType === 'spec' ? 0 : 1,
      gstPercent: isSolar && (rowType === 'item' || rowType === 'sub') ? 18 : null,
    }]);
  const removeRow = (idx) => setItems(items.filter((_, i) => i !== idx));
  const move = (idx, by) => {
    const to = idx + by;
    if (to < 0 || to >= items.length) return;
    const c = items.slice();
    const t = c[idx]; c[idx] = c[to]; c[to] = t;
    setItems(c);
  };

  let number = 0;

  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.group}>{label} items</Text>
      {items.length === 0 ? <Text style={styles.hint}>No items yet. Add a row below.</Text> : null}
      {items.map((item, idx) => {
        const rowType = item.rowType || 'item';
        const isText = rowType === 'heading' || rowType === 'spec';
        if (rowType === 'item') number += 1;
        const supplyAmt = (Number(item.qty) || 0) * (Number(item.supplyRate) || 0);
        const installAmt = (Number(item.qty) || 0) * (Number(item.installationRate) || 0);
        const basicAmt = isSolar ? supplyAmt : supplyAmt + installAmt;
        const gstPct = item.gstPercent != null ? Number(item.gstPercent) : 18;
        return (
          <View key={idx} style={[styles.itemBox, rowType === 'heading' && styles.itemHeadingBox]}>
            <View style={styles.itemHead}>
              <Text style={styles.itemNo}>
                {rowType === 'item' ? `${number}.` : ROW_LABEL[rowType]}
              </Text>
              <View style={styles.itemBtns}>
                <Pressable onPress={() => move(idx, -1)} hitSlop={8}><Text style={styles.itemBtn}>↑</Text></Pressable>
                <Pressable onPress={() => move(idx, 1)} hitSlop={8}><Text style={styles.itemBtn}>↓</Text></Pressable>
                <Pressable onPress={() => removeRow(idx)} hitSlop={8}><Text style={styles.itemDrop}>Remove</Text></Pressable>
              </View>
            </View>
            {isText ? (
              <Field
                label=""
                value={item.description}
                onChange={setField(idx, 'description')}
                multiline={rowType === 'spec'}
                placeholder={rowType === 'heading' ? 'OUTDOOR UNITS' : 'Specification text — printed with no price'}
              />
            ) : (
              <>
                <ItemDescription value={item.description} onChange={setField(idx, 'description')}
                  onAutocomplete={onAutocomplete} onUnit={setField(idx, 'unit')} />
                <View style={styles.pair}>
                  <View style={{ flex: 1 }}>
                    <Field label="Qty" value={String(item.qty ?? '')} onChange={(v) => setField(idx, 'qty')(v === '' ? 0 : Number(v) || 0)} keyboard="numeric" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Field label="Unit" value={item.unit} onChange={setField(idx, 'unit')} placeholder="Nos" />
                  </View>
                </View>
                <View style={styles.pair}>
                  <View style={{ flex: 1 }}>
                    <Field label="Supply rate" value={String(item.supplyRate ?? '')} onChange={(v) => setField(idx, 'supplyRate')(v === '' ? 0 : Number(v) || 0)} keyboard="numeric" />
                  </View>
                  {isSolar ? null : (
                    <View style={{ flex: 1 }}>
                      <Field label="Install rate" value={String(item.installationRate ?? '')} onChange={(v) => setField(idx, 'installationRate')(v === '' ? 0 : Number(v) || 0)} keyboard="numeric" />
                    </View>
                  )}
                </View>
                <Select
                  label="GST % for this line"
                  value={item.gstPercent === null || item.gstPercent === undefined ? '' : String(item.gstPercent)}
                  onChange={(v) => setField(idx, 'gstPercent')(v === '' ? null : Number(v))}
                  placeholder={isSolar ? '18% (default)' : "The quotation's %"}
                  options={[
                    { key: '', label: isSolar ? '18% (default)' : "The quotation's %" },
                    ...GST_RATES.map((r) => ({ key: String(r), label: `${r}%` })),
                  ]} />
                <Text style={styles.lineTotal}>
                  {rupees(basicAmt)}{isSolar ? ` · with GST ${rupees(Math.round(basicAmt * (1 + gstPct / 100)))}` : ''}
                </Text>
              </>
            )}
          </View>
        );
      })}
      <View style={styles.addRow}>
        {ROW_TYPES.map((t) => (
          <Pressable key={t.key} style={styles.addBtn} onPress={() => addRow(t.key)}>
            <Text style={styles.addBtnText}>+ {t.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/* The description box with the item-name library behind it, as on the
   website: type two letters and the names already on file are offered. */
function ItemDescription({ value, onChange, onAutocomplete, onUnit }) {
  const [hits, setHits] = useState([]);
  return (
    <View style={{ gap: 6 }}>
      <Field
        label="Description"
        value={value}
        onChange={async (v) => {
          onChange(v);
          if (!onAutocomplete) return;
          const found = String(v || '').length >= 2 ? await onAutocomplete(v) : [];
          setHits(found || []);
        }}
        placeholder="Samsung VRF outdoor unit 18 HP"
        multiline
      />
      {hits.length ? (
        <View style={styles.hits}>
          {hits.map((h, i) => (
            <Pressable key={i} style={styles.hit} onPress={() => {
              onChange(h.name);
              if (h.unit && onUnit) onUnit(h.unit);
              setHits([]);
            }}>
              <Text style={styles.hitText}>{h.name}{h.unit ? ` (${h.unit})` : ''}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  no: { ...type.small, color: colour.brand, fontWeight: '700' },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  total: { ...type.body, color: colour.text, fontWeight: '700' },
  hint: { ...type.small, color: colour.muted, lineHeight: 19 },
  group: { ...type.small, color: colour.muted, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 6 },
  lineTotal: { ...type.small, color: colour.text, fontWeight: '700', textAlign: 'right' },
  pair: { flexDirection: 'row', gap: 10 },

  itemBox: { backgroundColor: colour.sunken, borderRadius: radius.md, padding: 12, gap: 10 },
  itemHeadingBox: { borderLeftWidth: 3, borderLeftColor: colour.brand },
  itemHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  itemNo: { ...type.small, color: colour.muted, fontWeight: '700' },
  itemBtns: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  itemBtn: { ...type.body, color: colour.brand, fontWeight: '700' },
  itemDrop: { ...type.small, color: colour.danger, fontWeight: '700' },
  addRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  addBtn: {
    borderWidth: 1, borderColor: colour.line, borderRadius: radius.pill,
    paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colour.surface,
  },
  addBtnText: { ...type.small, color: colour.brand, fontWeight: '700' },

  hits: { backgroundColor: colour.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colour.line },
  hit: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colour.line },
  hitText: { ...type.small, color: colour.text },

  totalsBox: { backgroundColor: colour.sunken, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 4 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, gap: 12 },
  totalRowLabel: { ...type.small, color: colour.muted },
  totalRowValue: { ...type.small, color: colour.text, fontWeight: '700' },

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
