/*
 * Users -- who can sign in, as what, and switching an account off.
 *
 * Creating an account sets a password, which is the one thing that
 * should not be done standing in a corridor; the form is here anyway
 * because the alternative is waiting until somebody is at a desk.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../lib/can';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, confirmDelete } from '../components/forms';
import { colour, radius, type } from '../theme';
import { textOf } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

const ROLE_LABEL = {
  super: 'Super Admin', admin: 'Admin', sales: 'Sales',
  hvac_pm: 'HVAC Project Manager', solar_pm: 'Solar Manager', mep_pm: 'MEP Design Manager',
  engineer: 'Engineer', inventory: 'Inventory Manager',
  service_mgr: 'Service Manager', service_eng: 'Service Engineer', finance: 'Finance',
};
const ROLES = Object.keys(ROLE_LABEL).filter((r) => r !== 'super');

export default function UsersScreen() {
  /* `role` below is the list's filter; this one is who is signed in. */
  const { user, role: myRole } = useAuth();
  const mayManage = can(myRole, 'user.manage');
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);

  const state = useRecords('users', async () => {
    const r = await api.get('/api/users');
    return (r && (r.users || r.rows)) || [];
  });

  const all = state.data || [];

  const tabs = useMemo(() => {
    const c = {};
    for (const u of all) c[u.role] = (c[u.role] || 0) + 1;
    return [
      { key: '', label: 'All', count: all.length },
      ...Object.keys(ROLE_LABEL).filter((r) => c[r]).map((r) => ({ key: r, label: ROLE_LABEL[r], count: c[r] })),
    ];
  }, [all]);

  const rows = useMemo(() => {
    let list = all;
    if (role) list = list.filter((u) => u.role === role);
    const s = q.trim().toLowerCase();
    if (s) {
      list = list.filter((u) =>
        String(u.name || '').toLowerCase().includes(s) ||
        String(u.username || '').toLowerCase().includes(s));
    }
    return [...list].sort((a, b) =>
      (a.active === false ? 1 : 0) - (b.active === false ? 1 : 0) ||
      String(a.name || '').localeCompare(String(b.name || '')));
  }, [all, role, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('users', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (u) => u.name || u.username }}
        state={state}
        rows={rows}
        noun="user"
        keyOf={(u) => String(u.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search name or username' }}
        filters={<Chips options={tabs} value={role} onChange={setRole} />}
        renderItem={({ item: u }) => (
          <Card style={styles.row} onPress={() => setOpen(u)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={1}>{u.name || u.username}</Text>
              <Text style={styles.note} numberOfLines={1}>{u.username}</Text>
              <View style={styles.pills}>
                <Pill label={ROLE_LABEL[u.role] || u.role} tone="brand" />
                {u.active === false ? <Pill label="Switched off" tone="danger" /> : null}
                {user && String(user.id) === String(u.id) ? <Pill label="You" /> : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
        footer={
          mayManage ? (
            <Pressable style={styles.fab} onPress={() => setAdding(true)}>
              <Text style={styles.fabText}>Add a user</Text>
            </Pressable>
          ) : null
        }
      />

      <UserSheet
        subject={open}
        me={user}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />

      {adding ? (
        <UserForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); state.reload(true); }} />
      ) : null}
    </>
  );
}

function UserSheet({ subject, me, onClose, onChanged }) {
  const [role, setRole] = useState((subject && subject.role) || '');
  const [name, setName] = useState((subject && subject.name) || '');
  const [username, setUsername] = useState((subject && subject.username) || '');
  const [phone, setPhone] = useState((subject && subject.phone) || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!subject) return null;
  const u = subject;
  const isMe = me && String(me.id) === String(u.id);

  const patch = async (body, tag) => {
    setErr(''); setBusy(tag);
    try { await api.patch(`/api/users/${u.id}`, body); onChanged(); }
    catch (e) { setErr((e && e.message) || 'That did not go through.'); }
    finally { setBusy(''); }
  };

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={u.name || u.username}
      subtitle={u.username}
      pills={[
        { label: ROLE_LABEL[u.role] || u.role, tone: 'brand' },
        u.active === false ? { label: 'Switched off', tone: 'danger' } : { label: 'Active', tone: 'ok' },
      ]}
      blocks={[{
        rows: [
          { label: 'Name', value: u.name || '—' },
          { label: 'Username', value: u.username || '—' },
          { label: 'Phone', value: u.phone || '—' },
          { label: 'Role', value: ROLE_LABEL[u.role] || u.role },
          { label: 'Open work', value: textOf(
              u.openProjects !== undefined ? `${u.openProjects} projects` : null,
              u.openServiceCalls !== undefined ? `${u.openServiceCalls} calls` : null
            ) || '—' },
        ],
      }]}
      actions={
        isMe ? <Banner text="You cannot change your own account here." /> : (
          <>
            {err ? <Banner text={err} tone="danger" /> : null}
            <Field label="Name" value={name} onChange={setName} />
            <Field label="Username" value={username} onChange={setUsername} />
            <Field label="Phone" value={phone} onChange={setPhone} keyboard="phone-pad"
              placeholder="The client sees this on sites they run" />
            <Field label="New password" value={password} onChange={setPassword}
              placeholder="Leave blank to keep the current one" />
            <Select
              label="Role"
              value={role}
              onChange={setRole}
              options={ROLES.map((r) => ({ key: r, label: ROLE_LABEL[r] }))}
            />
            <Button
              label={busy === 'save' ? 'Saving…' : 'Save the changes'}
              onPress={() => patch({
                name: name.trim(),
                username: username.trim(),
                phone: phone.trim(),
                role,
                ...(password ? { password } : {}),
              }, 'save')}
              disabled={!!busy}
            />
            <Button
              label={busy === 'active' ? 'Saving…' : u.active === false ? 'Switch the account on' : 'Switch the account off'}
              tone="plain"
              onPress={() => patch({ active: u.active === false }, 'active')}
              disabled={!!busy}
            />
            <Button
              label={busy === 'del' ? 'Deleting…' : 'Delete this account'}
              tone="plain"
              disabled={!!busy}
              onPress={() => confirmDelete({
                what: 'this account',
                detail: `${u.name || u.username} will no longer be able to sign in. Work they recorded stays.`,
                onYes: async () => {
                  setErr(''); setBusy('del');
                  try { await api.del(`/api/users/${u.id}`); onChanged(); }
                  catch (e) { setErr((e && e.message) || 'Could not delete the account.'); }
                  finally { setBusy(''); }
                },
              })}
            />
          </>
        )
      }
    />
  );
}

function UserForm({ onClose, onDone }) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('engineer');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!name.trim()) return setErr('Give them a name.');
    if (!username.trim()) return setErr('Give them a username.');
    if (password.length < 6) return setErr('The password needs at least six characters.');
    setErr(''); setBusy(true);
    try {
      await api.post('/api/users', { name: name.trim(), username: username.trim(), phone: phone.trim(), password, role });
      onDone();
    } catch (e) { setErr((e && e.message) || 'Could not create the account.'); }
    finally { setBusy(false); }
  };

  return (
    <FormSheet title="Add a user" onClose={onClose} height="84%">
      <Field label="Name" value={name} onChange={setName} placeholder="Their full name" />
      <Field label="Username" value={username} onChange={setUsername} placeholder="What they type to sign in" />
      <Field label="Phone" value={phone} onChange={setPhone} keyboard="phone-pad"
        placeholder="The client sees this on sites they run" />
      <Field label="Password" value={password} onChange={setPassword} placeholder="At least six characters" />
      <Select label="Role" value={role} onChange={setRole} options={ROLES.map((r) => ({ key: r, label: ROLE_LABEL[r] }))} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Creating…' : 'Create the account'} onPress={save} disabled={busy} />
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
