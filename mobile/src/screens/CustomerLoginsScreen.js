/*
 * Customer Logins -- the client-side accounts for the customer portal:
 * who has asked for one, who is approved, and what each is allowed to
 * see (their projects, their AMC, or both).
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Button, Banner } from '../components/ui';
import { FormSheet, Field, confirmDelete } from '../components/forms';
import { Select } from '../components/Picker';
import { colour, radius, type } from '../theme';
import { when, textOf } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

/* What a portal login can see is two things, and the server keeps them
   separately: the AMC contract it is tied to, and the list of projects
   linked to it. There is no "both" flag -- having both is simply
   having a contract and some projects. */

export default function CustomerLoginsScreen() {
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('');
  const [open, setOpen] = useState(null);
  const [inviting, setInviting] = useState(false);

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

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({});
  const [sort, setSort] = useSort('customerLogins', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (a) => a.name || a.clientName }}
        state={state}
        rows={rows}
        noun="customer login"
        keyOf={(a) => String(a.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search name, email or client' }}
        filters={<Chips options={tabs} value={tab} onChange={setTab} />}
        footer={
          <Pressable style={styles.fab} onPress={() => setInviting(true)}>
            <Text style={styles.fabText}>Invite a customer</Text>
          </Pressable>
        }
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
                {a.contractId ? <Pill label="AMC" tone="brand" /> : null}
                {(a.projectIds || []).length ? <Pill label={`${a.projectIds.length} projects`} /> : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
      />

      {inviting ? (
        <InviteForm onClose={() => setInviting(false)} onDone={() => { setInviting(false); state.reload(true); }} />
      ) : null}

      <AccountSheet
        account={open}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />
    </>
  );
}

function AccountSheet({ account, onClose, onChanged }) {
  const contracts = useRecords('ca-contracts', async () => {
    const r = await api.get('/api/contracts');
    return (r && (r.contracts || r.rows)) || [];
  });
  const [contractId, setContractId] = useState((account && account.contractId) ? String(account.contractId) : '');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [linking, setLinking] = useState(false);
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
          { label: 'AMC contract', value: a.contractName || (a.contractId ? 'Linked' : 'None') },
          { label: 'Projects linked', value: String((a.projectIds || []).length) },
        ],
      }]}
      actions={
        <>
          {err ? <Banner text={err} tone="danger" /> : null}
          <Select
            label="AMC contract they can see"
            value={contractId}
            onChange={setContractId}
            placeholder={contracts.loading ? 'Loading contracts…' : 'None'}
            options={[
              { key: '', label: 'None — projects only' },
              ...(contracts.data || []).map((c) => ({
                key: String(c.id), label: c.customer || 'Contract', note: textOf(c.site, c.amcType),
              })),
            ]}
          />
          {String(contractId) !== String(a.contractId || '') ? (
            <Button
              label={busy === 'cover' ? 'Saving…' : 'Save the contract'}
              onPress={() => run('cover', () => api.put(`/api/customer-accounts/${a.id}/cover`, { contractId }))}
              disabled={!!busy}
            />
          ) : null}
          <Button label="Choose which projects they see" tone="plain"
            onPress={() => setLinking(true)} disabled={!!busy} />
          {a.status !== 'Approved' ? (
            <Button
              label={busy === 'approve' ? 'Approving…' : 'Approve this login'}
              onPress={() => run('approve', () => api.post(`/api/customer-accounts/${a.id}/approve`, { contractId }))}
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
          {linking ? (
            <LinkProjectsForm
              account={a}
              onClose={() => setLinking(false)}
              onDone={() => { setLinking(false); onChanged(); }}
            />
          ) : null}
        </>
      }
    />
  );
}

function LinkProjectsForm({ account, onClose, onDone }) {
  const candidates = useRecords(`ca-projects-${account.id}`, async () => {
    const r = await api.get(`/api/customer-accounts/${account.id}/project-candidates`);
    return (r && (r.projects || r.candidates)) || [];
  }, [account.id]);
  const [picked, setPicked] = useState((account.projectIds || []).map(String));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const list = candidates.data || [];
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <FormSheet title="Which projects they see" onClose={onClose}>
      <Text style={styles.hint}>Tap to add or remove. They see only what is ticked.</Text>
      {candidates.loading ? <Text style={styles.hint}>Loading projects…</Text> : null}
      {list.map((pr) => {
        const on = picked.includes(String(pr.id));
        return (
          <Pressable key={pr.id} style={styles.pick} onPress={() => toggle(String(pr.id))}>
            <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.boxTick}>✓</Text> : null}</View>
            <View style={{ flex: 1 }}>
              <Text style={styles.pickText} numberOfLines={2}>{pr.name}</Text>
              <Text style={styles.hint}>{textOf(pr.division, pr.stage)}</Text>
            </View>
          </Pressable>
        );
      })}
      {!candidates.loading && !list.length ? <Banner text="This client has no projects on file." /> : null}
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save what they can see'} disabled={busy}
        onPress={async () => {
          setErr(''); setBusy(true);
          try { await api.put(`/api/customer-accounts/${account.id}/projects`, { projectIds: picked }); onDone(); }
          catch (e) { setErr((e && e.message) || 'Could not save it.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

function InviteForm({ onClose, onDone }) {
  const invites = useRecords('ca-invites', async () => {
    const r = await api.get('/api/customer-accounts/invites');
    return (r && (r.invites || r.rows)) || [];
  });
  const contracts = useRecords('inv-contracts', async () => {
    const r = await api.get('/api/contracts');
    return (r && (r.contracts || r.rows)) || [];
  });
  const projects = useRecords('inv-projects', async () => {
    const r = await api.get('/api/projects');
    return (r && (r.projects || r.rows)) || [];
  });
  const [contractId, setContractId] = useState('');
  const [projectIds, setProjectIds] = useState([]);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const list = invites.data || [];
  const toggle = (id) => setProjectIds((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));

  const run = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); invites.reload(true); }
    catch (e) { setErr((e && e.message) || fail); }
    finally { setBusy(''); }
  };

  return (
    <FormSheet title="Invite a customer" onClose={onClose}>
      <Text style={styles.hint}>
        An invitation is a link you send the customer yourself. It has to be for
        their AMC contract, some of their projects, or both.
      </Text>
      <Select label="AMC contract" value={contractId} onChange={setContractId}
        placeholder={contracts.loading ? 'Loading…' : 'None'}
        options={[{ key: '', label: 'None' },
          ...(contracts.data || []).map((c) => ({ key: String(c.id), label: c.customer || 'Contract', note: textOf(c.site, c.amcType) }))]} />

      <Text style={styles.heading}>PROJECTS</Text>
      {(projects.data || []).map((pr) => {
        const on = projectIds.includes(String(pr.id));
        return (
          <Pressable key={pr.id} style={styles.pick} onPress={() => toggle(String(pr.id))}>
            <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.boxTick}>✓</Text> : null}</View>
            <View style={{ flex: 1 }}>
              <Text style={styles.pickText} numberOfLines={2}>{pr.name}</Text>
              <Text style={styles.hint}>{textOf(pr.customer || pr.customerName, pr.division)}</Text>
            </View>
          </Pressable>
        );
      })}

      {link ? <Banner text={`Link ready — share it with them: ${link}`} /> : null}
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy === 'send' ? 'Creating…' : 'Create the link'} disabled={!!busy}
        onPress={() => {
          if (!contractId && !projectIds.length) return setErr('Choose the AMC contract or at least one project.');
          run('send', async () => {
            const r = await api.post('/api/customer-accounts/invites', {
              contractId: contractId || undefined,
              projectIds,
            });
            setLink((r && (r.invite && (r.invite.url || r.invite.link))) || 'created');
            setContractId(''); setProjectIds([]);
          }, 'Could not create the link.');
        }} />

      <Text style={styles.heading}>INVITATIONS SENT</Text>
      {list.length ? list.map((v) => (
        <View key={v.id} style={styles.inviteRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.pickText} numberOfLines={1}>{v.customerName || v.site || 'Invitation'}</Text>
            <Text style={styles.hint}>{textOf(v.site, v.status, when(v.createdAt))}</Text>
          </View>
          {v.status !== 'Revoked' ? (
            <Pressable onPress={() => confirmDelete({
              what: 'this invitation',
              detail: `${v.customerName || 'The customer'} will no longer be able to use the link.`,
              onYes: () => run('rev', () => api.post(`/api/customer-accounts/invites/${v.id}/revoke`, {}), 'Could not revoke it.'),
            })}>
              <Text style={styles.revoke}>Revoke</Text>
            </Pressable>
          ) : null}
        </View>
      )) : <Text style={styles.hint}>None sent yet.</Text>}

      <Button label="Done" tone="plain" onPress={onDone} disabled={!!busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  chev: { ...type.title, color: colour.muted },
  hint: { ...type.tiny, color: colour.muted },
  heading: { ...type.small, color: colour.muted, fontWeight: '700', letterSpacing: 0.6, marginTop: 8 },
  pick: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', backgroundColor: colour.surface, borderRadius: radius.md, padding: 13 },
  pickText: { ...type.body, color: colour.text },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colour.line, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  boxOn: { backgroundColor: colour.ok, borderColor: colour.ok },
  boxTick: { color: '#fff', fontSize: 13, fontWeight: '800' },
  inviteRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colour.surface, borderRadius: radius.md, padding: 13 },
  revoke: { ...type.small, color: colour.danger, fontWeight: '700' },
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
});
