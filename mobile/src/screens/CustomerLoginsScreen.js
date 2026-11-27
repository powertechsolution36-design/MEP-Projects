/*
 * Customer Logins -- the client-side accounts for the customer portal:
 * who has asked for one, who is approved, and what each is allowed to
 * see (their projects, their AMC, or both).
 */
import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { colour, type } from '../theme';
import { when, textOf } from '../lib/format';

const COVERS = [
  { key: 'projects', label: 'Their projects only' },
  { key: 'amc', label: 'Their AMC only' },
  { key: 'both', label: 'Projects and AMC' },
];

export default function CustomerLoginsScreen() {
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('');
  const [open, setOpen] = useState(null);

  const state = useRecords('customeraccounts', async () => {
    const r = await api.get('/api/customer-accounts');
    return (r && (r.accounts || r.rows)) || [];
  });

  const all = state.data || [];

  const tabs = useMemo(() => {
    const c = {};
    for (const a of all) c[a.status] = (c[a.status] || 0) + 1;
    return [
      { key: '', label: 'All', count: all.length },
      ...Object.keys(c).map((s) => ({ key: s, label: s, count: c[s] })),
    ];
  }, [all]);

  const rows = useMemo(() => {
    let list = all;
    if (tab) list = list.filter((a) => a.status === tab);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((a) =>
        String(a.name || '').toLowerCase().includes(s) ||
        String(a.email || '').toLowerCase().includes(s) ||
        String(a.clientName || '').toLowerCase().includes(s));
    }
    return list;
  }, [all, tab, q]);

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="customer login"
        keyOf={(a) => String(a.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search name, email or client' }}
        filters={<Chips options={tabs} value={tab} onChange={setTab} />}
        emptyNote="When a client signs up for the portal they wait here for approval."
        renderItem={({ item: a }) => (
          <Card style={styles.row} onPress={() => setOpen(a)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={1}>{a.name || a.email || 'Account'}</Text>
              <Text style={styles.note} numberOfLines={1}>{textOf(a.email, a.clientName)}</Text>
              <View style={styles.pills}>
                <Pill
                  label={a.status || 'Pending'}
                  tone={a.status === 'Approved' ? 'ok' : a.status === 'Suspended' ? 'danger' : 'warn'}
                />
                {a.cover ? <Pill label={(COVERS.find((c) => c.key === a.cover) || {}).label || a.cover} /> : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
      />

      <AccountSheet
        account={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />
    </>
  );
}

function AccountSheet({ account, onClose, onChanged }) {
  const [cover, setCover] = useState((account && account.cover) || 'projects');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!account) return null;
  const a = account;

  const run = async (tag, fn) => {
    setErr(''); setBusy(tag);
    try { await fn(); onChanged(); }
    catch (e) { setErr((e && e.message) || 'That did not go through.'); }
    finally { setBusy(''); }
  };

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={a.name || a.email || 'Customer login'}
      subtitle={a.email}
      pills={[{
        label: a.status || 'Pending',
        tone: a.status === 'Approved' ? 'ok' : a.status === 'Suspended' ? 'danger' : 'warn',
      }]}
      blocks={[{
        rows: [
          { label: 'Client', value: a.clientName || '—' },
          { label: 'Phone', value: a.phone || '—' },
          { label: 'Signed up', value: when(a.createdAt) },
          { label: 'Can see', value: (COVERS.find((c) => c.key === a.cover) || {}).label || '—' },
          { label: 'Projects linked', value: String((a.projectIds || []).length) },
        ],
      }]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          <Select label="What they can see" value={cover} onChange={setCover} options={COVERS} />
          {cover !== a.cover ? (
            <Button
              label={busy === 'cover' ? 'Saving…' : 'Save what they can see'}
              onPress={() => run('cover', () => api.put(`/api/customer-accounts/${a.id}/cover`, { cover }))}
              disabled={!!busy}
            />
          ) : null}
          {a.status !== 'Approved' ? (
            <Button
              label={busy === 'approve' ? 'Approving…' : 'Approve this login'}
              onPress={() => run('approve', () => api.post(`/api/customer-accounts/${a.id}/approve`, { cover }))}
              disabled={!!busy}
            />
          ) : (
            <Button
              label={busy === 'status' ? 'Saving…' : 'Suspend this login'}
              tone="plain"
              onPress={() => run('status', () => api.post(`/api/customer-accounts/${a.id}/status`, { status: 'Suspended' }))}
              disabled={!!busy}
            />
          )}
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
