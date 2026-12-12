/*
 * Team Work -- who is doing what.
 *
 * Owner request, 12 Dec 2026: "I want to see all my engineer, Project
 * manager and manager, what is assigned to them and what they have
 * completed and what is pending work or AMC call or projects."
 *
 * The website puts this in a wide table so the columns can be read down.
 * A phone has no room for ten columns, so each person is a card carrying
 * the same figures as chips, and tapping one lists the actual jobs.
 *
 * Every number comes from the server (teamService) -- the same counts the
 * website shows, so the two cannot disagree.
 */
import { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Banner } from '../components/ui';
import { colour, type } from '../theme';
import { when, textOf } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

const ROLE_LABEL = {
  hvac_pm: 'HVAC Manager',
  solar_pm: 'Solar Manager',
  mep_pm: 'MEP Manager',
  service_mgr: 'Service Manager',
  engineer: 'Engineer',
  service_eng: 'Service Engineer',
};

const GROUPS = [
  { key: '', label: 'Everyone' },
  { key: 'managers', label: 'Managers' },
  { key: 'engineers', label: 'Engineers' },
];
const IS_MANAGER = ['hvac_pm', 'solar_pm', 'mep_pm', 'service_mgr'];

export default function TeamScreen() {
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [open, setOpen] = useState(null);

  const state = useRecords('team', async () => {
    const r = await api.get('/api/team/workload');
    return (r && r.people) || [];
  });
  const all = state.data || [];

  const rows = all.filter((p) => {
    if (group === 'managers' && !IS_MANAGER.includes(p.role)) return false;
    if (group === 'engineers' && IS_MANAGER.includes(p.role)) return false;
    const s = q.trim().toLowerCase();
    if (s && !String(p.name || '').toLowerCase().includes(s)) return false;
    return true;
  });

  const sortModes = modesFor({});
  const [sort, setSort] = useSort('team', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (p) => p.name }}
        state={state}
        rows={rows}
        noun="person"
        plural="people"
        keyOf={(p) => String(p.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search a name' }}
        filters={(
          <Chips
            options={GROUPS.map((g) => ({
              ...g,
              count: g.key === '' ? all.length
                : all.filter((p) => IS_MANAGER.includes(p.role) === (g.key === 'managers')).length,
            }))}
            value={group}
            onChange={setGroup}
          />
        )}
        renderItem={({ item: p }) => (
          <Card style={styles.row} onPress={() => setOpen(p)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {textOf(ROLE_LABEL[p.role] || p.role, p.division)}
              </Text>
              <View style={styles.pills}>
                {/* Only what they actually carry: a row of zeroes says
                    nothing and crowds out what does. */}
                {p.projects.running ? <Pill label={`${p.projects.running} running`} tone="brand" /> : null}
                {p.projects.overdue ? <Pill label={`${p.projects.overdue} late`} tone="danger" /> : null}
                {p.calls.open ? <Pill label={`${p.calls.open} call${p.calls.open === 1 ? '' : 's'}`} tone="warn" /> : null}
                {p.calls.amcOpen ? <Pill label={`${p.calls.amcOpen} AMC`} tone="warn" /> : null}
                {p.tasks.assigned ? <Pill label={`${p.tasks.assigned} task${p.tasks.assigned === 1 ? '' : 's'}`} tone="muted" /> : null}
                {p.tasks.awaitingReview ? <Pill label={`${p.tasks.awaitingReview} to review`} tone="warn" /> : null}
                {p.projects.running || p.projects.overdue || p.calls.open
                  || p.tasks.assigned || p.tasks.awaitingReview
                  ? null : <Pill label="Nothing in hand" tone="ok" />}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
      />
      {open ? <PersonSheet person={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function PersonSheet({ person, onClose }) {
  const state = useRecords(`team-${person.id}`, async () => {
    const r = await api.get(`/api/team/workload/${person.id}`);
    return r && r.person ? [r.person] : [];
  });
  const full = (state.data || [])[0];

  const lines = (rows, render) => (rows || []).slice(0, 25).map((r, i) => (
    <View key={i} style={styles.item}>{render(r)}</View>
  ));

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={person.name}
      subtitle={textOf(ROLE_LABEL[person.role] || person.role, person.division, person.phone)}
      pills={[
        { label: `${person.projects.running} running`, tone: 'brand' },
        { label: `${person.projects.finished} done`, tone: 'ok' },
        ...(person.amcScope
          ? [{ label: `${person.amcVisitsDue} AMC visits due${person.amcScope === 'all' ? '' : ' in their division'}`, tone: 'warn' }]
          : []),
      ]}
      blocks={[{
        rows: [
          { label: 'Projects running', value: String(person.projects.running) },
          { label: 'Projects done', value: String(person.projects.finished) },
          { label: 'Projects late', value: String(person.projects.overdue) },
          { label: 'Calls open', value: String(person.calls.open) },
          { label: 'AMC calls open', value: String(person.calls.amcOpen) },
          { label: 'Calls done', value: String(person.calls.done) },
          { label: 'Tasks to do', value: String(person.tasks.assigned) },
          { label: 'Tasks to review', value: String(person.tasks.awaitingReview) },
          /* Nobody is named on a scheduled visit, so there is no figure
             for one person -- only for the division they answer for. */
          {
            label: 'AMC visits due',
            value: person.amcScope
              ? `${person.amcVisitsDue}${person.amcScope === 'all' ? ' (all divisions)' : ' (their division)'}`
              : 'not theirs to carry',
          },
        ],
      }]}
      actions={
        !full ? <Banner text="Loading their work…" /> : (
          <>
            <Text style={styles.head}>PROJECTS</Text>
            {full.projectList.length === 0
              ? <Text style={styles.empty}>Nothing on them.</Text>
              : lines(full.projectList, (p) => (
                <>
                  <Text style={styles.itemName} numberOfLines={2}>{p.name}</Text>
                  <Text style={styles.itemNote} numberOfLines={1}>
                    {textOf(p.asManager ? 'as Manager' : 'on site', p.stage, p.status,
                      p.overdue ? `${p.overdue} late` : null)}
                  </Text>
                </>
              ))}

            <Text style={styles.head}>SERVICE CALLS</Text>
            {full.callList.length === 0
              ? <Text style={styles.empty}>None assigned to them.</Text>
              : lines(full.callList, (c) => (
                <>
                  <Text style={styles.itemName} numberOfLines={2}>{c.customer || c.site || 'Service call'}</Text>
                  <Text style={styles.itemNote} numberOfLines={1}>
                    {textOf(c.type === 'PM' ? 'AMC / PM visit' : 'Complaint', c.status, when(c.date))}
                  </Text>
                </>
              ))}

            <Text style={styles.head}>DAILY TASKS</Text>
            {full.taskList.length === 0
              ? <Text style={styles.empty}>None.</Text>
              : lines(full.taskList, (t) => (
                <>
                  <Text style={styles.itemName} numberOfLines={2}>{t.title}</Text>
                  <Text style={styles.itemNote} numberOfLines={1}>{textOf(t.status, when(t.taskDate))}</Text>
                </>
              ))}
          </>
        )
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
  head: { ...type.tiny, color: colour.muted, fontWeight: '700', letterSpacing: 1, marginTop: 14, marginBottom: 4 },
  item: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colour.line },
  itemName: { ...type.body, color: colour.text },
  itemNote: { ...type.tiny, color: colour.muted, marginTop: 2 },
  empty: { ...type.tiny, color: colour.muted },
});
