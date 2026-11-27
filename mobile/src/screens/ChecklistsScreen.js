/*
 * Checklists -- the templates a project's checklist is stamped from.
 * One per division is the default, and that is the one a new project
 * picks up, so which is default matters more than anything else here.
 */
import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { colour, type } from '../theme';
import { when, divisionTabs, textOf } from '../lib/format';

export default function ChecklistsScreen() {
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [open, setOpen] = useState(null);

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

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="template"
        keyOf={(t) => String(t.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search templates' }}
        filters={<Chips options={divisionTabs(all)} value={div} onChange={setDiv} />}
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
      />
    </>
  );
}

function TemplateSheet({ template, onClose, onChanged }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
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
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  chev: { ...type.title, color: colour.muted },
});
