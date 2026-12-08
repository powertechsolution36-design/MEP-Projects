/*
 * Checklists -- the templates a project's checklist is stamped from.
 * One per division is the default, and that is the one a new project
 * picks up, so which is default matters more than anything else here.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, confirmDelete } from '../components/forms';
import { colour, radius, type } from '../theme';
import { when, divisionTabs, textOf, DIVISIONS } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

export default function ChecklistsScreen() {
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);

  const state = useRecords('checklists', async () => {
    const r = await api.get('/api/checklist-templates');
    return (r && (r.templates || r.rows)) || [];
  });

  const all = state.data || [];

  const rows = useMemo(() => {
    let list = all;
    if (div) list = list.filter((t) => t.division === div);
    const s = q.trim().toLowerCase();
    if (s) list = list.filter((t) => String(t.name || '').toLowerCase().includes(s));
    return [...list].sort((a, b) =>
      (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) ||
      String(a.name || '').localeCompare(String(b.name || '')));
  }, [all, div, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('checklists', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (t) => t.name, date: (t) => t.createdDate }}
        state={state}
        rows={rows}
        noun="template"
        keyOf={(t) => String(t.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search templates' }}
        filters={<Chips options={divisionTabs(all)} value={div} onChange={setDiv} />}
        footer={
          <Pressable style={styles.fab} onPress={() => setAdding(true)}>
            <Text style={styles.fabText}>New template</Text>
          </Pressable>
        }
        emptyNote="A template is the list of points a new project starts with."
        renderItem={({ item: t }) => (
          <Card style={styles.row} onPress={() => setOpen(t)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{t.name || 'Template'}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {textOf(`${(t.items || []).length} points`, when(t.createdDate))}
              </Text>
              <View style={styles.pills}>
                {t.division ? <Pill label={t.division} tone="brand" /> : null}
                {t.isDefault ? <Pill label="Division default" tone="ok" /> : null}
                {!(t.items || []).length ? <Pill label="Empty" tone="warn" /> : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
      />

      <TemplateSheet
        template={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
        onStay={() => state.reload(true)}
      />

      {adding ? (
        <NewTemplateForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); state.reload(true); }} />
      ) : null}
    </>
  );
}

function TemplateSheet({ template, onClose, onChanged, onStay }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [form, setForm] = useState(null);
  if (!template) return null;
  const t = template;
  const items = t.items || [];

  const act = async (what) => {
    setErr(''); setBusy(what);
    try {
      await api.post(`/api/checklist-templates/${t.id}/${what}`, {});
      onChanged();
    } catch (e) { setErr((e && e.message) || 'That did not go through.'); }
    finally { setBusy(''); }
  };

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={t.name || 'Template'}
      subtitle={textOf(t.division, `${items.length} points`)}
      pills={[
        t.division ? { label: t.division, tone: 'brand' } : null,
        t.isDefault ? { label: 'Division default', tone: 'ok' } : null,
      ].filter(Boolean)}
      blocks={[
        {
          heading: 'Points',
          rows: items.map((i, n) => ({
            label: `${n + 1}. ${i.text}`,
            value: i.signResponsibility || '',
          })),
          empty: 'This template has no points, so a project stamped from it starts empty.',
        },
      ]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          {!t.isDefault ? (
            <Button
              label={busy === 'set-default' ? 'Setting…' : `Make it the ${t.division || ''} default`.trim()}
              onPress={() => act('set-default')}
              disabled={!!busy}
            />
          ) : null}
          <Button
            label={busy === 'duplicate' ? 'Duplicating…' : 'Duplicate it'}
            tone="plain"
            onPress={() => act('duplicate')}
            disabled={!!busy}
          />
          <Button label="Rename it" tone="plain" onPress={() => setForm({ kind: 'rename' })} disabled={!!busy} />
          <Button label="Add a point" tone="plain" onPress={() => setForm({ kind: 'addItem' })} disabled={!!busy} />
          {items.length ? (
            <Button label="Edit, move or remove a point" tone="plain" onPress={() => setForm({ kind: 'items' })} disabled={!!busy} />
          ) : null}
          <Button
            label={busy === 'del' ? 'Deleting…' : 'Delete this template'}
            tone="plain" disabled={!!busy}
            onPress={() => confirmDelete({
              what: 'this template',
              detail: `“${t.name}” will be removed. Projects already stamped from it keep their checklist.`,
              onYes: async () => {
                setErr(''); setBusy('del');
                try { await api.del(`/api/checklist-templates/${t.id}`); onChanged(); }
                catch (e) { setErr((e && e.message) || 'Could not delete it.'); }
                finally { setBusy(''); }
              },
            })}
          />
          {form ? (
            <TemplateForm
              kind={form.kind}
              template={t}
              onClose={() => setForm(null)}
              onDone={() => { setForm(null); onStay(); onClose(); }}
            />
          ) : null}
        </>
      }
    />
  );
}

const SIGN = ['ENGINEER', 'CLIENT', 'SALES', 'SERVICE'];

function NewTemplateForm({ onClose, onDone }) {
  const [name, setName] = useState('');
  const [division, setDivision] = useState('HVAC');
  const [isDefault, setDefault] = useState('no');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <FormSheet title="New checklist template" onClose={onClose} height="64%">
      <Field label="Name" value={name} onChange={setName} placeholder="HVAC standard" />
      <Select label="Division" value={division} onChange={setDivision} options={DIVISIONS.map((d) => ({ key: d, label: d }))} />
      <Select label="Use it for new projects" value={isDefault} onChange={setDefault}
        options={[{ key: 'no', label: 'No' }, { key: 'yes', label: 'Yes — make it the division default' }]} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Creating…' : 'Create it'} disabled={busy}
        onPress={async () => {
          if (!name.trim()) return setErr('Give the template a name.');
          setErr(''); setBusy(true);
          try {
            await api.post('/api/checklist-templates', {
              name: name.trim(), division, isDefault: isDefault === 'yes',
            });
            onDone();
          }
          catch (e) { setErr((e && e.message) || 'Could not create it.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

function TemplateForm({ kind, template, onClose, onDone }) {
  const items = template.items || [];
  const [name, setName] = useState(template.name || '');
  const [text, setText] = useState('');
  const [sign, setSign] = useState('ENGINEER');
  const [i, setI] = useState('0');
  const n = Number(i);
  const row = items[n] || {};
  const [editText, setEditText] = useState(row.text || '');
  const [editSign, setEditSign] = useState(row.signResponsibility || 'ENGINEER');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const base = `/api/checklist-templates/${template.id}`;
  const run = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); onDone(); }
    catch (e) { setErr((e && e.message) || fail); }
    finally { setBusy(''); }
  };

  if (kind === 'rename') {
    return (
      <FormSheet title="Rename the template" onClose={onClose} height="48%">
        <Field label="Name" value={name} onChange={setName} />
        {err ? <Banner text={err} tone="danger" /> : null}
        <Button label={busy ? 'Saving…' : 'Save the name'} disabled={!!busy}
          onPress={() => run('rename', () => api.patch(`${base}/rename`, { name: name.trim() }), 'Could not rename it.')} />
      </FormSheet>
    );
  }

  if (kind === 'addItem') {
    return (
      <FormSheet title="Add a point" onClose={onClose} height="58%">
        <Field label="What has to happen" value={text} onChange={setText} placeholder="Insulation complete" multiline />
        <Select label="Who signs it" value={sign} onChange={setSign} options={SIGN.map((x) => ({ key: x, label: x }))} />
        {err ? <Banner text={err} tone="danger" /> : null}
        <Button label={busy ? 'Adding…' : 'Add the point'} disabled={!!busy}
          onPress={() => run('add',
            () => api.post(`${base}/items`, { text: text.trim(), signResponsibility: sign }),
            'Could not add the point.')} />
      </FormSheet>
    );
  }

  return (
    <FormSheet title="Edit the points" onClose={onClose}>
      <Select label="Which point" value={i} onChange={(v) => {
        setI(v);
        const r = items[Number(v)] || {};
        setEditText(r.text || '');
        setEditSign(r.signResponsibility || 'ENGINEER');
      }}
        options={items.map((it, k) => ({ key: String(k), label: `${k + 1}. ${it.text}`, note: it.signResponsibility }))} />

      <Field label="Wording" value={editText} onChange={setEditText} multiline />
      <Select label="Who signs it" value={editSign} onChange={setEditSign} options={SIGN.map((x) => ({ key: x, label: x }))} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy === 'save' ? 'Saving…' : 'Save the point'} disabled={!!busy}
        onPress={() => run('save',
          () => api.patch(`${base}/items/${n}`, { text: editText.trim(), signResponsibility: editSign }),
          'Could not save the point.')} />

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button label="Move up" tone="plain" disabled={!!busy || n === 0}
            onPress={() => run('up', () => api.post(`${base}/items/${n}/move`, { direction: 'up' }), 'Could not move it.')} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Move down" tone="plain" disabled={!!busy || n >= items.length - 1}
            onPress={() => run('down', () => api.post(`${base}/items/${n}/move`, { direction: 'down' }), 'Could not move it.')} />
        </View>
      </View>

      <Button label={busy === 'drop' ? 'Removing…' : 'Remove this point'} tone="plain" disabled={!!busy}
        onPress={() => confirmDelete({
          what: 'this point',
          detail: `“${row.text}” will be taken out of the template.`,
          onYes: () => run('drop', () => api.del(`${base}/items/${n}`), 'Could not remove it.'),
        })} />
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
