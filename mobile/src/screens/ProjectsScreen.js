/*
 * Projects -- the list, and behind each one the checklist, which is
 * the part that belongs on a phone: an engineer standing on site ticks
 * a point, writes a remark, and it is done.
 *
 * Stages differ by division (HVAC pipes, Solar wires, MEP designs), so
 * the stage list comes from the division rather than from one list
 * that would be wrong for two thirds of the work.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner, Empty } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field } from './EnquiriesScreen';
import Loading from '../components/Loading';
import { colour, radius, type } from '../theme';
import { when, due, isOverdue, toneFor, divisionTabs, textOf } from '../lib/format';

const STAGES = {
  HVAC: ['Planning', 'Piping', 'Installation', 'Testing', 'Finishing', 'Completed'],
  Solar: ['Planning', 'Fabrication', 'Installation', 'Wiring', 'Net Metering', 'Completed'],
  MEP: ['Concept', 'Design In Progress', 'Internal Review', 'Client Review', 'Delivered'],
};

export default function ProjectsScreen() {
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('');
  const [openId, setOpenId] = useState(null);

  const state = useRecords('projects', async () => {
    const r = await api.get('/api/projects');
    return (r && (r.projects || r.rows)) || [];
  });

  const all = state.data || [];

  const rows = useMemo(() => {
    let list = all;
    if (div) list = list.filter((p) => p.division === div);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((p) =>
        String(p.name || '').toLowerCase().includes(s) ||
        String(p.customer || p.customerName || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) => new Date(b.startDate || 0) - new Date(a.startDate || 0));
  }, [all, div, q]);

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="project"
        keyOf={(p) => String(p.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search project or customer' }}
        filters={<Chips options={divisionTabs(all)} value={div} onChange={setDiv} />}
        renderItem={({ item: p }) => {
          const list = p.checklist || [];
          const done = list.filter((c) => c.done).length;
          return (
            <Card style={styles.row} onPress={() => setOpenId(p.id)}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name} numberOfLines={2}>{p.name || 'Project'}</Text>
                <Text style={styles.note} numberOfLines={1}>
                  {textOf(p.customer || p.customerName, p.capacity)}
                </Text>
                <View style={styles.pills}>
                  {p.division ? <Pill label={p.division} tone="brand" /> : null}
                  {p.stage ? <Pill label={p.stage} tone={p.stage === 'Completed' ? 'ok' : 'muted'} /> : null}
                  {list.length ? <Pill label={`${done}/${list.length} done`} tone={done === list.length ? 'ok' : 'muted'} /> : null}
                  {p.endDate && p.stage !== 'Completed' && isOverdue(p.endDate)
                    ? <Pill label={`Due ${due(p.endDate)}`} tone="danger" /> : null}
                </View>
              </View>
              <Text style={styles.chev}>›</Text>
            </Card>
          );
        }}
      />

      {openId ? (
        <ProjectSheet
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={() => state.reload(true)}
        />
      ) : null}
    </>
  );
}

function ProjectSheet({ id, onClose, onChanged }) {
  const [ticking, setTicking] = useState(null);

  const state = useRecords(`project-${id}`, async () => {
    const r = await api.get(`/api/projects/${id}`);
    return (r && (r.project || r)) || null;
  }, [id]);

  const p = state.data;

  if (state.loading) {
    return (
      <DetailSheet open onClose={onClose} title="Loading" blocks={[]} />
    );
  }
  if (!p) {
    return <DetailSheet open onClose={onClose} title="Project" blocks={[{ rows: [], empty: state.error || 'Could not load it.' }]} />;
  }

  const list = p.checklist || [];
  const done = list.filter((c) => c.done).length;
  const stages = STAGES[p.division] || [];

  return (
    <>
      <DetailSheet
        open
        onClose={onClose}
        title={p.name || 'Project'}
        subtitle={textOf(p.customer || p.customerName, p.siteType, p.capacity)}
        pills={[
          p.division ? { label: p.division, tone: 'brand' } : null,
          p.stage ? { label: p.stage, tone: p.stage === 'Completed' ? 'ok' : 'muted' } : null,
          { label: `${done}/${list.length} checklist`, tone: list.length && done === list.length ? 'ok' : 'muted' },
        ].filter(Boolean)}
        blocks={[
          {
            rows: [
              { label: 'Starts', value: when(p.startDate) },
              { label: 'Ends', value: `${when(p.endDate)}${p.endDate ? ` (${due(p.endDate)})` : ''}` },
              { label: 'Manager', value: p.projectManagerName || '—' },
              { label: 'Engineers', value: (p.assignedEngineerNames || []).join(', ') || '—' },
              { label: 'Vendor', value: p.vendor || '—' },
              { label: 'Checklist used', value: p.checklistTemplateName || '—' },
            ],
          },
          {
            heading: `Stage${stages.length ? '' : ''}`,
            rows: stages.map((s, i) => ({
              label: s,
              value: s === p.stage ? 'current' : (stages.indexOf(p.stage) > i ? 'passed' : '—'),
              strong: s === p.stage,
            })),
            empty: 'No stages for this division.',
          },
          {
            heading: `Updates${(p.executionUpdates || []).length ? ` · ${p.executionUpdates.length}` : ''}`,
            rows: (p.executionUpdates || []).slice().reverse().slice(0, 8).map((u) => ({
              label: when(u.date),
              value: textOf(u.stage, u.customerNote || u.remark),
            })),
            empty: 'Nothing recorded on site yet.',
          },
        ]}
        actions={
          list.length ? (
            <View style={{ gap: 8 }}>
              <Text style={styles.heading}>CHECKLIST</Text>
              {list.map((c, i) => (
                <Pressable key={i} style={styles.check} onPress={() => setTicking({ index: i, point: c })}>
                  <View style={[styles.box, c.done && styles.boxOn]}>
                    {c.done ? <Text style={styles.boxTick}>✓</Text> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.checkText, c.done && styles.checkDone]} numberOfLines={3}>
                      {c.text}
                    </Text>
                    <Text style={styles.checkNote}>
                      {textOf(
                        c.signResponsibility,
                        c.done ? `done ${when(c.completedDate)}` : c.targetDate ? `target ${when(c.targetDate)}` : null,
                        c.remark
                      ) || 'Not done yet'}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null
        }
      />

      {ticking ? (
        <TickSheet
          projectId={id}
          index={ticking.index}
          point={ticking.point}
          onClose={() => setTicking(null)}
          onDone={() => { setTicking(null); state.reload(true); onChanged(); }}
        />
      ) : null}
    </>
  );
}

function TickSheet({ projectId, index, point, onClose, onDone }) {
  const [remark, setRemark] = useState(point.remark || '');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const run = async (what) => {
    setErr(''); setBusy(what);
    try {
      if (what === 'remark') {
        await api.patch(`/api/projects/${projectId}/checklist/${index}/remark`, { remark });
      } else {
        await api.post(`/api/projects/${projectId}/checklist/${index}/tick`, { done: !point.done });
      }
      onDone();
    } catch (e) { setErr((e && e.message) || 'That did not go through.'); }
    finally { setBusy(''); }
  };

  return (
    <FormSheet title={point.done ? 'Checklist point' : 'Mark this done'} onClose={onClose} height="70%">
      <Text style={styles.pointText}>{point.text}</Text>
      <Text style={styles.checkNote}>
        {textOf(point.signResponsibility, point.targetDate ? `target ${when(point.targetDate)}` : null)}
      </Text>
      <Field label="Remark" value={remark} onChange={setRemark} placeholder="What was done, or what is holding it up" multiline />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button
        label={busy === 'tick' ? 'Saving…' : point.done ? 'Mark it not done' : 'Mark it done'}
        onPress={() => run('tick')}
        disabled={!!busy}
      />
      <Button label={busy === 'remark' ? 'Saving…' : 'Save the remark'} tone="plain" onPress={() => run('remark')} disabled={!!busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  chev: { ...type.title, color: colour.muted },

  heading: { ...type.small, color: colour.muted, fontWeight: '700', letterSpacing: 0.6 },
  check: {
    flexDirection: 'row', gap: 12, alignItems: 'flex-start',
    backgroundColor: colour.surface, borderRadius: radius.md, padding: 13,
  },
  box: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colour.line,
    alignItems: 'center', justifyContent: 'center', marginTop: 1,
  },
  boxOn: { backgroundColor: colour.ok, borderColor: colour.ok },
  boxTick: { color: '#fff', fontSize: 13, fontWeight: '800' },
  checkText: { ...type.body, color: colour.text },
  checkDone: { color: colour.muted, textDecorationLine: 'line-through' },
  checkNote: { ...type.tiny, color: colour.muted, marginTop: 3 },
  pointText: { ...type.body, color: colour.text, fontWeight: '600' },
});
