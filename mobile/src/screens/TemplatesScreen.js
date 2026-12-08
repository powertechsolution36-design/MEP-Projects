/*
 * Templates -- the presets a quotation is built from: the quotation
 * templates themselves, the payment-term sets, and the AMC letter
 * wording.
 *
 * These are rarely changed but they decide what every document says,
 * so getting at them from a phone matters when something reads wrong
 * in front of a client.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, Rows, confirmDelete } from '../components/forms';
import { colour, radius, type } from '../theme';
import { when, textOf, DIVISIONS } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

const KINDS = [
  { key: 'quotation', label: 'Quotation' },
  { key: 'terms', label: 'Payment terms' },
  { key: 'amc', label: 'AMC letters' },
];

export default function TemplatesScreen() {
  const [kind, setKind] = useState('quotation');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);

  const state = useRecords('templates', async () => {
    const [qt, pt, amc] = await Promise.all([
      api.get('/api/quotation-templates').catch(() => null),
      api.get('/api/payment-term-templates').catch(() => null),
      api.get('/api/amc-documents/templates').catch(() => null),
    ]);
    return {
      quotation: (qt && (qt.templates || qt.rows)) || [],
      terms: (pt && (pt.templates || pt.rows)) || [],
      amc: (amc && (amc.templates || amc.rows)) || [],
    };
  });

  const data = state.data || { quotation: [], terms: [], amc: [] };
  const list = data[kind] || [];

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? list.filter((t) => String(t.name || t.title || t.type || '').toLowerCase().includes(s)) : list;
  }, [list, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort(`templates-${kind}`, sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (t) => t.name || t.title || t.subject }}
        state={state}
        rows={rows}
        noun="template"
        keyOf={(t, i) => String(t.id || t._id || t.code || t.type || i)}
        search={{ value: q, onChange: setQ, placeholder: 'Search templates' }}
        filters={
          <Chips
            options={KINDS.map((k) => ({ ...k, count: (data[k.key] || []).length }))}
            value={kind}
            onChange={(k) => { setKind(k); setQ(''); }}
          />
        }
        emptyNote={
          kind === 'quotation' ? 'A quotation template fills a new offer with your usual wording and items.'
          : kind === 'terms' ? 'A payment-term set is the stage-by-stage wording on an offer.'
          : 'The AMC letter wording, section by section.'
        }
        renderItem={({ item: t }) => (
          <Card style={styles.row} onPress={() => setOpen(t)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{t.name || t.title || t.type || 'Template'}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {kind === 'quotation'
                  ? textOf(t.division, t.subject, `${(t.equipmentItems || []).length} items`)
                  : kind === 'terms'
                    ? textOf(t.division, t.documentType, `${(t.rows || []).length} stages`)
                    : textOf(t.type, `${(t.sections || []).length} sections`)}
              </Text>
              <View style={styles.pills}>
                {t.division ? <Pill label={t.division} tone="brand" /> : null}
                {t.isDefault ? <Pill label="Default" tone="ok" /> : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
        footer={
          kind === 'amc' ? null : (
            <Pressable style={styles.fab} onPress={() => setAdding(true)}>
              <Text style={styles.fabText}>
                New {kind === 'quotation' ? 'quotation template' : 'payment-term set'}
              </Text>
            </Pressable>
          )
        }
      />

      {open ? (
        <TemplateSheet
          kind={kind}
          template={open}
          onClose={() => setOpen(null)}
          onChanged={() => { setOpen(null); state.reload(true); }}
        />
      ) : null}

      {adding ? (
        <TemplateForm
          kind={kind}
          mode="new"
          onClose={() => setAdding(false)}
          onDone={() => { setAdding(false); state.reload(true); }}
        />
      ) : null}
    </>
  );
}

function TemplateSheet({ kind, template, onClose, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const t = template;
  const id = t.id || t._id || t.code;

  const base = kind === 'quotation' ? '/api/quotation-templates' : '/api/payment-term-templates';

  return (
    <>
      <DetailSheet
        open
        onClose={onClose}
        title={t.name || t.title || t.type || 'Template'}
        subtitle={textOf(t.division, t.documentType)}
        pills={[
          t.division ? { label: t.division, tone: 'brand' } : null,
          t.isDefault ? { label: 'Default', tone: 'ok' } : null,
        ].filter(Boolean)}
        blocks={
          kind === 'quotation' ? [
            { rows: [
              { label: 'Subject', value: t.subject || '—' },
              { label: 'System', value: textOf(t.system, t.capacity) || '—' },
              { label: 'GST', value: t.gstPercent ? `${t.gstPercent}%` : '—' },
              { label: 'Validity', value: t.offerValidity || '—' },
              { label: 'Delivery', value: t.delivery || '—' },
            ] },
            { heading: 'Equipment', rows: (t.equipmentItems || []).map((i) => ({ label: i.description || '—', value: `${i.qty || 0} ${i.unit || ''}` })), empty: 'No items.' },
            { heading: 'Accessories', rows: (t.accessoriesItems || []).map((i) => ({ label: i.description || '—', value: `${i.qty || 0} ${i.unit || ''}` })), empty: 'No items.' },
            { heading: 'Payment terms', rows: (t.paymentTerms || []).map((r) => ({ label: r.label || '—', value: r.percentage ? `${r.percentage}%` : '' })), empty: 'None.' },
          ] : kind === 'terms' ? [
            { heading: 'Stages', rows: (t.rows || []).map((r) => ({ label: r.label || r.triggerEvent || '—', value: r.percentage ? `${r.percentage}%` : '' })), empty: 'No stages.' },
          ] : [
            { heading: 'Sections', rows: (t.sections || []).map((s) => ({ label: s.title || s.key || '—', value: String(s.content || '').slice(0, 60) })), empty: 'No sections.' },
          ]
        }
        actions={
          <>
            {err ? <Banner text={err} tone="danger" /> : null}
            <Button label="Edit this template" onPress={() => setEditing(true)} disabled={busy} />
            {kind !== 'amc' ? (
              <Button
                label={busy ? 'Deleting…' : 'Delete this template'}
                tone="plain" disabled={busy}
                onPress={() => confirmDelete({
                  what: 'this template',
                  detail: `“${t.name || 'It'}” will be removed. Offers already made from it are not touched.`,
                  onYes: async () => {
                    setErr(''); setBusy(true);
                    try { await api.del(`${base}/${id}`); onChanged(); }
                    catch (e) { setErr((e && e.message) || 'Could not delete it.'); }
                    finally { setBusy(false); }
                  },
                })}
              />
            ) : null}
          </>
        }
      />

      {editing ? (
        <TemplateForm
          kind={kind}
          mode="edit"
          template={t}
          onClose={() => setEditing(false)}
          onDone={() => { setEditing(false); onChanged(); }}
        />
      ) : null}
    </>
  );
}

function TemplateForm({ kind, mode, template, onClose, onDone }) {
  const t = template || {};
  const [name, setName] = useState(t.name || '');
  const [division, setDivision] = useState(t.division || 'HVAC');
  const [subject, setSubject] = useState(t.subject || '');
  const [system, setSystem] = useState(t.system || '');
  const [gstPercent, setGst] = useState(String(t.gstPercent ?? 18));
  const [offerValidity, setValidity] = useState(t.offerValidity || '30 days');
  const [delivery, setDelivery] = useState(t.delivery || '');
  const [notes, setNotes] = useState(t.notes || '');
  const [capacity, setCapacity] = useState(t.capacity || '');
  const [siteDescription, setSite] = useState(t.siteDescription || '');
  const [summaryText, setSummary] = useState(t.summaryText || '');
  const [technicalDescription, setTech] = useState(t.technicalDescription || '');
  const [designApproval, setDesignApproval] = useState(t.designApproval || '');
  const [benefitsOfSystem, setBenefits] = useState(t.benefitsOfSystem || '');
  const [designBy, setDesignBy] = useState(t.designBy || '');
  const [systemApprovedBy, setApprovedBy] = useState(t.systemApprovedBy || '');
  const [excludedWorks, setExcluded] = useState((t.excludedWorks || []).join('\n'));
  const [isDefault, setDefault] = useState(t.isDefault ? 'yes' : 'no');
  const [documentType, setDocType] = useState(t.documentType || 'quotation');
  const [rows, setRows] = useState(
    (t.rows || t.paymentTerms || []).map((r) => ({
      label: r.label || '', percentage: String(r.percentage ?? ''), wording: r.wording || '',
    }))
  );
  const [sections, setSections] = useState(
    (t.sections || []).map((s) => ({ title: s.title || s.key || '', content: s.content || '' }))
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const id = t.id || t._id || t.code;

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      if (kind === 'amc') {
        await api.put('/api/amc-documents/templates', {
          type: t.type || 'letter',
          name: name.trim() || t.name,
          sections: sections
            .filter((s) => (s.title || '').trim())
            .map((s, i) => ({ key: s.title.trim().toLowerCase().replace(/\s+/g, '-'), title: s.title.trim(), content: s.content, order: i })),
        });
      } else if (kind === 'terms') {
        if (!name.trim()) { setErr('Give the set a name.'); setBusy(false); return; }
        if (!rows.length) { setErr('A payment-term set needs at least one stage.'); setBusy(false); return; }
        const body = {
          name: name.trim(),
          division: division === 'any' ? '' : division,
          documentType,
          isDefault: isDefault === 'yes',
          rows: rows
            .filter((r) => (r.label || '').trim())
            .map((r, i) => ({
              sequence: i, label: r.label.trim(),
              percentage: r.percentage.trim(), wording: (r.wording || '').trim(),
            })),
        };
        if (mode === 'new') await api.post('/api/payment-term-templates', body);
        else await api.patch(`/api/payment-term-templates/${id}`, body);
      } else {
        if (!name.trim()) { setErr('Give the template a name.'); setBusy(false); return; }
        const body = {
          name: name.trim(), division, subject: subject.trim(), system: system.trim(),
          capacity: capacity.trim(), siteDescription: siteDescription.trim(),
          summaryText: summaryText.trim(), technicalDescription: technicalDescription.trim(),
          designApproval: designApproval.trim(), benefitsOfSystem: benefitsOfSystem.trim(),
          designBy: designBy.trim(), systemApprovedBy: systemApprovedBy.trim(),
          excludedWorks: excludedWorks.split('\n').map((x) => x.trim()).filter(Boolean),
          /* A template keeps its own item lists; they are edited on the
             website, so they are sent back untouched rather than wiped. */
          equipmentItems: t.equipmentItems || [],
          accessoriesItems: t.accessoriesItems || [],
          gstPercent: Number(gstPercent) || 0,
          offerValidity: offerValidity.trim(), delivery: delivery.trim(), notes: notes.trim(),
          isDefault: isDefault === 'yes',
          paymentTerms: rows
            .filter((r) => (r.label || '').trim())
            .map((r, i) => ({ sequence: i, label: r.label.trim(), percentage: r.percentage.trim(), wording: (r.wording || '').trim() })),
        };
        if (mode === 'new') await api.post('/api/quotation-templates', body);
        else await api.patch(`/api/quotation-templates/${id}`, body);
      }
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not save the template.'); }
    finally { setBusy(false); }
  };

  const title = mode === 'new'
    ? (kind === 'terms' ? 'New payment-term set' : 'New quotation template')
    : `Edit ${t.name || t.type || 'template'}`;

  return (
    <FormSheet title={title} onClose={onClose}>
      <Field label="Name" value={name} onChange={setName} />

      {kind !== 'amc' ? (
        <>
          <Select label="Division" value={division} onChange={setDivision}
            options={[{ key: 'any', label: 'Any division' }, ...DIVISIONS.map((d) => ({ key: d, label: d }))]} />
          <Select label="Use it by default" value={isDefault} onChange={setDefault}
            options={[{ key: 'no', label: 'No' }, { key: 'yes', label: 'Yes' }]} />
        </>
      ) : null}

      {kind === 'quotation' ? (
        <>
          <Field label="Subject" value={subject} onChange={setSubject} />
          <Field label="System" value={system} onChange={setSystem} />
          <Field label="Capacity" value={capacity} onChange={setCapacity} />
          <Field label="Site description" value={siteDescription} onChange={setSite} multiline />
          <Field label="Summary" value={summaryText} onChange={setSummary} multiline />
          <Field label="Technical description" value={technicalDescription} onChange={setTech} multiline />
          <Field label="Design approval" value={designApproval} onChange={setDesignApproval} multiline />
          <Field label="Benefits of the system" value={benefitsOfSystem} onChange={setBenefits} multiline />
          <Field label="Designed by" value={designBy} onChange={setDesignBy} />
          <Field label="System approved by" value={systemApprovedBy} onChange={setApprovedBy} />
          <Field label="Excluded works" value={excludedWorks} onChange={setExcluded} multiline hint="One per line." />
          <Field label="GST percent" value={gstPercent} onChange={setGst} keyboard="numeric" />
          <Field label="Offer validity" value={offerValidity} onChange={setValidity} />
          <Field label="Delivery" value={delivery} onChange={setDelivery} />
          <Field label="Notes" value={notes} onChange={setNotes} multiline />
        </>
      ) : null}

      {kind === 'terms' ? (
        <Select label="Used on" value={documentType} onChange={setDocType}
          options={[{ key: 'quotation', label: 'Quotations' }, { key: 'salesOrder', label: 'Sales orders' }]} />
      ) : null}

      {kind !== 'amc' ? (
        <Rows label="Payment stages" rows={rows} onChange={setRows}
          blank={{ label: '', percentage: '', wording: '' }} addLabel="Add a stage"
          render={(row, set) => (
            <>
              <Field label="Stage" value={row.label} onChange={set('label')} placeholder="Advance with the order" />
              <Field label="Percent" value={row.percentage} onChange={set('percentage')} keyboard="numeric" />
              <Field label="Wording" value={row.wording} onChange={set('wording')} multiline />
            </>
          )} />
      ) : (
        <Rows label="Sections" rows={sections} onChange={setSections}
          blank={{ title: '', content: '' }} addLabel="Add a section"
          render={(row, set) => (
            <>
              <Field label="Heading" value={row.title} onChange={set('title')} />
              <Field label="Wording" value={row.content} onChange={set('content')} multiline />
            </>
          )} />
      )}

      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save the template'} onPress={save} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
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
