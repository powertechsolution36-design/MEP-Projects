/*
 * Daily Tasks -- what somebody has been asked to do today, submitted
 * when it is done, approved by whoever asked.
 *
 * An engineer sees their own and submits; a manager sees everybody's
 * and approves. The server decides which, so the screen shows the
 * approve button only on what it is actually allowed to approve.
 */
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, DateField } from '../components/forms';
import { colour, radius, type } from '../theme';
import { when, due, isOverdue, toneFor, textOf } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

const TONE = { Assigned: 'brand', AwaitingReview: 'warn', Approved: 'ok' };
const LABEL = { Assigned: 'To do', AwaitingReview: 'Waiting for review', Approved: 'Approved' };
const CAN_ASSIGN = ['admin', 'super', 'hvac_pm', 'solar_pm', 'mep_pm', 'service_mgr'];

export default function DailyTasksScreen({ navigation }) {
  const { role } = useAuth();
  const canAssign = CAN_ASSIGN.includes(role);

  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);

  const state = useRecords('dailytasks', async () => {
    const r = await api.get('/api/daily-tasks');
    return (r && (r.tasks || r.rows)) || [];
  });

  /*
   * Owner request (3 Dec 2026): "what is assigned to each engineer are
   * their daily task -- the service calls and anything assigned to them
   * all fall under their daily tasks." So the calls this login has been
   * sent to sit in this list too, beside the tasks handed out by hand.
   * GET /api/service-calls/mine answers for whoever is asking, whatever
   * their role, so a Manager sent to a call sees it here as well.
   */
  const mineCalls = useRecords('dailytasks-calls', async () => {
    const r = await api.get('/api/service-calls/mine');
    return (r && (r.serviceCalls || r.rows)) || [];
  });

  const all = useMemo(() => {
    const tasks = (state.data || []).map((t) => ({ ...t, kind: 'task' }));
    const calls = (mineCalls.data || []).map((c) => ({
      ...c,
      kind: 'call',
      id: `call-${c.id}`,
      callId: c.id,
      title: c.customer || 'Service call',
      taskDate: c.appointmentDate || c.registeredDate,
    }));
    return [...tasks, ...calls];
  }, [state.data, mineCalls.data]);

  const tabs = useMemo(() => {
    const c = {};
    for (const t of all) if (t.kind === 'task') c[t.status] = (c[t.status] || 0) + 1;
    const calls = all.filter((t) => t.kind === 'call').length;
    return [
      { key: '', label: 'All', count: all.length },
      ...['Assigned', 'AwaitingReview', 'Approved']
        .filter((s) => c[s])
        .map((s) => ({ key: s, label: LABEL[s], count: c[s] })),
      ...(calls ? [{ key: 'call', label: 'Service calls', count: calls }] : []),
    ];
  }, [all]);

  const rows = useMemo(() => {
    let list = all;
    if (status === 'call') list = list.filter((t) => t.kind === 'call');
    else if (status) list = list.filter((t) => t.kind === 'task' && t.status === status);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((t) =>
        String(t.title || '').toLowerCase().includes(s) ||
        String(t.site || '').toLowerCase().includes(s) ||
        String(t.assigneeName || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) => new Date(b.taskDate || 0) - new Date(a.taskDate || 0));
  }, [all, status, q]);

  const openCall = (t) => {
    if (!navigation) return;
    navigation.navigate('Screen', {
      key: 'myservice', label: 'My Service Jobs', openId: String(t.callId),
    });
  };

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({ due: true });
  const [sort, setSort] = useSort('dailyTasks', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (t) => t.title, date: (t) => t.taskDate, due: (t) => t.taskDate }}
        state={state}
        rows={rows}
        noun="task"
        keyOf={(t) => String(t.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search task or person' }}
        filters={<Chips options={tabs} value={status} onChange={setStatus} />}
        emptyNote="Work handed out for a particular day, and the service calls you have been sent to, show here."
        renderItem={({ item: t }) => (
          <Card
            style={styles.row}
            onPress={() => (t.kind === 'call' ? openCall(t) : setOpen(t))}
          >
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{t.title || 'Task'}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {t.kind === 'call'
                  ? textOf(
                      t.complaintNumber ? `PSC-${t.complaintNumber}` : null,
                      t.site,
                      t.complaintDescription
                    )
                  : textOf(t.assigneeName, t.assignedByName ? `from ${t.assignedByName}` : null)}
              </Text>
              <View style={styles.pills}>
                {t.kind === 'call' ? (
                  <>
                    <Pill label="Service call" tone="brand" />
                    <Pill label={t.status || 'Registered'} tone={toneFor(t.status)} />
                  </>
                ) : (
                  <Pill label={LABEL[t.status] || t.status} tone={TONE[t.status] || 'muted'} />
                )}
                <Pill
                  label={when(t.taskDate)}
                  tone={t.status !== 'Approved' && isOverdue(t.taskDate) ? 'danger' : 'muted'}
                />
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
        footer={
          canAssign ? (
            <Pressable style={styles.fab} onPress={() => setAdding(true)}>
              <Text style={styles.fabText}>Assign a task</Text>
            </Pressable>
          ) : null
        }
      />

      <TaskSheet
        task={open}
        onClose={() => setOpen(null)}
        canApprove={canAssign}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />

      {adding ? (
        <AssignForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); state.reload(true); }} />
      ) : null}
    </>
  );
}

function TaskSheet({ task, onClose, canApprove, onChanged }) {
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!task) return null;
  const t = task;

  const act = async (what) => {
    setErr(''); setBusy(what);
    try {
      await api.post(`/api/daily-tasks/${t.id}/${what}`, {});
      onChanged();
    } catch (e) { setErr((e && e.message) || 'That did not go through.'); }
    finally { setBusy(''); }
  };

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={t.title || 'Task'}
      subtitle={when(t.taskDate, { year: 'numeric' })}
      pills={[{ label: LABEL[t.status] || t.status, tone: TONE[t.status] || 'muted' }]}
      blocks={[{
        rows: [
          { label: 'For', value: textOf(t.assigneeName, t.assigneeRole) || '—' },
          { label: 'Given by', value: t.assignedByName || '—' },
          { label: 'Due', value: `${when(t.taskDate)}${t.taskDate ? ` (${due(t.taskDate)})` : ''}` },
          t.description ? { label: 'Detail', value: t.description } : null,
          t.submittedAt ? { label: 'Submitted', value: when(t.submittedAt) } : null,
          t.approvedAt ? { label: 'Approved', value: `${when(t.approvedAt)} by ${t.approvedByName || '—'}` } : null,
        ],
      }]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          {t.status === 'Assigned' ? (
            <Button label={busy === 'submit' ? 'Submitting…' : 'Mark it done'} onPress={() => act('submit')} disabled={!!busy} />
          ) : null}
          {t.status === 'AwaitingReview' && canApprove ? (
            <Button label={busy === 'approve' ? 'Approving…' : 'Approve it'} onPress={() => act('approve')} disabled={!!busy} />
          ) : null}
        </>
      }
    />
  );
}

function AssignForm({ onClose, onDone }) {
  const [people, setPeople] = useState(null);
  const [assignee, setAssignee] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useRecords('task-assignees', async () => {
    const r = await api.get('/api/daily-tasks/assignees');
    return (r && (r.assignees || r.candidates)) || [];
  });
  const list = load.data || [];

  const save = async () => {
    if (!assignee) return setErr('Choose who it is for.');
    if (!title.trim()) return setErr('Give the task a title.');
    setErr(''); setBusy(true);
    try {
      await api.post('/api/daily-tasks', {
        assigneeUserId: assignee,
        title: title.trim(),
        description: description.trim() || undefined,
        taskDate: date.trim() || new Date().toISOString().slice(0, 10),
      });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not assign the task.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Assign a task" onClose={onClose} height="82%">
      <Select
        label="Who it is for"
        value={assignee}
        onChange={setAssignee}
        options={list.map((p) => ({ key: String(p.id), label: p.name, note: p.role }))}
        placeholder={load.loading ? 'Loading people…' : 'Choose'}
      />
      <Field label="Task" value={title} onChange={setTitle} placeholder="What has to be done" />
      <Field label="Detail" value={description} onChange={setDescription} placeholder="Optional" multiline />
      <DateField label="For which day" value={date} onChange={setDate} placeholder="Today" />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Assigning…' : 'Assign it'} onPress={save} disabled={busy} />
      <Button label="Cancel" tone="plain" onPress={onClose} disabled={busy} />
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
