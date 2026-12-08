/*
 * Subscriptions -- which plan each company is on, what it covers, and
 * when it runs out. Changing a plan is a billing decision, so this
 * screen shows the state and leaves the change to the website.
 */
import { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Banner, Button } from '../components/ui';
import { Select } from '../components/Picker';
import { FormSheet, Field, Rows, DateField } from '../components/forms';
import { colour, radius, type } from '../theme';
import { rupees, when, due, isOverdue, textOf, DIVISIONS } from '../lib/format';
import { useSort, modesFor } from '../components/sort';

const TONE = { Active: 'ok', Trial: 'warn', Suspended: 'danger', Expired: 'danger' };

export default function SubscriptionsScreen() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);
  const [plansOpen, setPlansOpen] = useState(false);

  const state = useRecords('subscriptions', async () => {
    const [c, p] = await Promise.all([
      api.get('/api/companies'),
      api.get('/api/subscriptions/plans').catch(() => null),
    ]);
    return {
      companies: (c && (c.companies || c.rows)) || [],
      plans: (p && (p.plans || p.rows)) || [],
    };
  });

  const companies = (state.data && state.data.companies) || [];
  const plans = (state.data && state.data.plans) || [];
  const planByCode = useMemo(() => {
    const m = {};
    for (const p of plans) m[p.code] = p;
    return m;
  }, [plans]);

  const tabs = useMemo(() => {
    const c = {};
    for (const x of companies) c[x.status] = (c[x.status] || 0) + 1;
    return [
      { key: '', label: 'All', count: companies.length },
      ...['Active', 'Trial', 'Suspended'].filter((s) => c[s]).map((s) => ({ key: s, label: s, count: c[s] })),
    ];
  }, [companies]);

  const rows = useMemo(() => {
    let list = companies;
    if (status) list = list.filter((c) => c.status === status);
    const s = q.trim().toLowerCase();
    if (s) list = list.filter((c) => String(c.name || '').toLowerCase().includes(s));
    return [...list].sort((a, b) => new Date(a.subscriptionEnd || 0) - new Date(b.subscriptionEnd || 0));
  }, [companies, status, q]);

  /* Sorting, the same four orders as the website plus the ones that
     suit this list -- see components/sort.js. */
  const sortModes = modesFor({ due: true });
  const [sort, setSort] = useSort('subscriptions', sortModes);

  return (
    <>
      <RecordList
        sort={{ value: sort, onChange: setSort, modes: sortModes }}
        sortBy={{ name: (c) => c.name, due: (c) => c.subscriptionEnd }}
        state={state}
        rows={rows}
        noun="subscription"
        keyOf={(c) => String(c.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search company' }}
        filters={<Chips options={tabs} value={status} onChange={setStatus} />}
        countSuffix={plans.length ? ` · ${plans.length} plans` : ''}
        footer={
          <Pressable style={styles.fab} onPress={() => setPlansOpen(true)}>
            <Text style={styles.fabText}>Manage the plans</Text>
          </Pressable>
        }
        renderItem={({ item: c }) => (
          <Card style={styles.row} onPress={() => setOpen(c)}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.name} numberOfLines={2}>{c.name}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {textOf(c.planCode ? (planByCode[c.planCode] || {}).name || c.planCode : 'No plan recorded', c.city)}
              </Text>
              <View style={styles.pills}>
                <Pill label={c.status || '—'} tone={TONE[c.status] || 'muted'} />
                {c.subscriptionEnd ? (
                  <Pill
                    label={`Ends ${due(c.subscriptionEnd)}`}
                    tone={isOverdue(c.subscriptionEnd) ? 'danger' : 'muted'}
                  />
                ) : null}
              </View>
            </View>
            <Text style={styles.chev}>›</Text>
          </Card>
        )}
      />

      <SubscriptionSheet
        company={open}
        plans={planByCode}
        planList={plans}
        onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); state.reload(true); }}
      />

      {plansOpen ? (
        <PlansForm plans={plans} onClose={() => setPlansOpen(false)} onDone={() => { setPlansOpen(false); state.reload(true); }} />
      ) : null}
    </>
  );
}

function SubscriptionSheet({ company, plans, planList, onClose, onChanged }) {
  const [assigning, setAssigning] = useState(false);

  const state = useRecords(
    company ? `sub-${company.id}` : 'sub-none',
    async () => {
      if (!company) return null;
      const r = await api.get(`/api/subscriptions/company/${company.id}`);
      return (r && (r.subscription || r)) || null;
    },
    [company && company.id]
  );

  if (!company) return null;
  const c = company;
  const s = state.data || {};
  const plan = plans[s.planCode || c.planCode] || s.planSnapshot || {};

  return (
    <DetailSheet
      open
      onClose={onClose}
      title={c.name}
      subtitle={textOf(c.city, plan.name || s.planCode)}
      pills={[
        { label: s.status || c.status || '—', tone: TONE[s.status || c.status] || 'muted' },
        s.billingStatus ? { label: s.billingStatus } : null,
      ].filter(Boolean)}
      blocks={[
        {
          rows: [
            { label: 'Plan', value: plan.name || s.planCode || '—', strong: true },
            { label: 'Price', value: rupees(plan.price || plan.amount) },
            { label: 'Billing', value: s.billingCycle || '—' },
            { label: 'Auto renew', value: s.autoRenew === undefined ? '—' : s.autoRenew ? 'Yes' : 'No' },
            { label: 'Runs', value: `${when(s.startDate, { year: 'numeric' })} — ${when(s.endDate || c.subscriptionEnd, { year: 'numeric' })}` },
            { label: 'Ends', value: due(s.endDate || c.subscriptionEnd) || '—', strong: true },
            s.trialEndsAt ? { label: 'Trial ends', value: when(s.trialEndsAt, { year: 'numeric' }) } : null,
          ],
        },
        {
          heading: 'Divisions bought',
          rows: (s.purchasedDivisions || []).map((d) => ({ label: d, value: 'included' })),
          empty: 'No divisions recorded against this subscription.',
        },
        (s.addOns || []).length ? {
          heading: 'Add-ons',
          rows: (s.addOns || []).map((a, i) => ({
            label: a.name || a.code || `Add-on ${i + 1}`,
            value: rupees(a.price),
          })),
        } : null,
        {
          heading: 'History',
          rows: (s.auditLog || []).slice().reverse().slice(0, 8).map((e) => ({
            label: when(e.performedAt),
            value: textOf(e.action, e.performedBy),
          })),
          empty: 'Nothing recorded against this subscription yet.',
        },
      ]}
      actions={
        <>
          <Button label="Change their plan" onPress={() => setAssigning(true)} />
          {assigning ? (
            <AssignPlanForm
              company={c}
              current={s}
              plans={planList || []}
              onClose={() => setAssigning(false)}
              onDone={() => { setAssigning(false); onChanged(); }}
            />
          ) : null}
        </>
      }
    />
  );
}

function AssignPlanForm({ company, current, plans, onClose, onDone }) {
  const [planCode, setPlanCode] = useState((current && current.planCode) || (plans[0] && plans[0].code) || '');
  const [divisions, setDivisions] = useState((current && current.purchasedDivisions) || ['HVAC']);
  const [billingCycle, setCycle] = useState((current && current.billingCycle) || 'Annual');
  const [autoRenew, setAuto] = useState(current && current.autoRenew === false ? 'no' : 'yes');
  const [startDate, setStart] = useState(current && current.startDate ? String(current.startDate).slice(0, 10) : '');
  const [endDate, setEnd] = useState(current && current.endDate ? String(current.endDate).slice(0, 10) : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const plan = plans.find((p) => p.code === planCode);
  const allowed = (plan && plan.availableDivisions) || DIVISIONS;
  const toggle = (d) => setDivisions((v) => (v.includes(d) ? v.filter((x) => x !== d) : [...v, d]));

  return (
    <FormSheet title={`Plan for ${company.name}`} onClose={onClose}>
      <Select label="Plan" value={planCode} onChange={setPlanCode}
        options={plans.map((p) => ({ key: p.code, label: p.name || p.code, note: rupees(p.price) }))} />
      <Text style={styles.label}>Divisions bought</Text>
      {allowed.map((d) => {
        const on = divisions.includes(d);
        return (
          <Pressable key={d} style={styles.pick} onPress={() => toggle(d)}>
            <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.boxTick}>✓</Text> : null}</View>
            <Text style={styles.pickText}>{d}</Text>
          </Pressable>
        );
      })}
      <Select label="Billing" value={billingCycle} onChange={setCycle}
        options={[{ key: 'Monthly', label: 'Monthly' }, { key: 'Annual', label: 'Annual' }]} />
      <Select label="Auto renew" value={autoRenew} onChange={setAuto}
        options={[{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }]} />
      <DateField label="Starts" value={startDate} onChange={setStart} />
      <DateField label="Ends" value={endDate} onChange={setEnd} />
      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy ? 'Saving…' : 'Save the subscription'} disabled={busy}
        onPress={async () => {
          if (!divisions.length) return setErr('At least one division has to be bought.');
          setErr(''); setBusy(true);
          try {
            await api.post(`/api/subscriptions/company/${company.id}`, {
              planCode, purchasedDivisions: divisions, billingCycle,
              autoRenew: autoRenew === 'yes',
              startDate: startDate.trim() || undefined,
              endDate: endDate.trim() || undefined,
            });
            onDone();
          } catch (e) { setErr((e && e.message) || 'Could not save the subscription.'); }
          finally { setBusy(false); }
        }} />
    </FormSheet>
  );
}

function PlansForm({ plans, onClose, onDone }) {
  const [mode, setMode] = useState(plans.length ? 'edit' : 'new');
  const [code, setCode] = useState((plans[0] && plans[0].code) || '');
  const chosen = plans.find((p) => p.code === code) || {};
  const [name, setName] = useState(chosen.name || '');
  const [price, setPrice] = useState(chosen.price !== undefined ? String(chosen.price) : '');
  const [divisions, setDivisions] = useState(chosen.availableDivisions || ['HVAC']);
  const [newCode, setNewCode] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const toggle = (d) => setDivisions((v) => (v.includes(d) ? v.filter((x) => x !== d) : [...v, d]));
  const run = async (tag, fn, fail) => {
    setErr(''); setBusy(tag);
    try { await fn(); onDone(); }
    catch (e) { setErr((e && e.message) || fail); }
    finally { setBusy(''); }
  };

  return (
    <FormSheet title="Subscription plans" onClose={onClose}>
      <Select label="What to do" value={mode} onChange={setMode}
        options={[{ key: 'edit', label: 'Change an existing plan' }, { key: 'new', label: 'Add a plan' }]} />

      {mode === 'edit' ? (
        <Select label="Plan" value={code} onChange={(v) => {
          setCode(v);
          const p = plans.find((x) => x.code === v) || {};
          setName(p.name || ''); setPrice(p.price !== undefined ? String(p.price) : '');
          setDivisions(p.availableDivisions || ['HVAC']);
        }} options={plans.map((p) => ({ key: p.code, label: p.name || p.code, note: p.code }))} />
      ) : (
        <Field label="Plan code" value={newCode} onChange={setNewCode} placeholder="pro" hint="Short, lowercase, never changes." />
      )}

      <Field label="Name" value={name} onChange={setName} placeholder="Professional" />
      <Field label="Price" value={price} onChange={setPrice} keyboard="numeric" />
      <Text style={styles.label}>Divisions this plan may sell</Text>
      {DIVISIONS.map((d) => {
        const on = divisions.includes(d);
        return (
          <Pressable key={d} style={styles.pick} onPress={() => toggle(d)}>
            <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.boxTick}>✓</Text> : null}</View>
            <Text style={styles.pickText}>{d}</Text>
          </Pressable>
        );
      })}

      {err ? <Banner text={err} tone="danger" /> : null}
      <Button label={busy === 'save' ? 'Saving…' : mode === 'new' ? 'Add the plan' : 'Save the plan'} disabled={!!busy}
        onPress={() => run('save', () => (mode === 'new'
          ? api.post('/api/subscriptions/plans', {
              code: newCode.trim(), name: name.trim(),
              price: Number(price) || 0, availableDivisions: divisions,
            })
          : api.patch(`/api/subscriptions/plans/${code}`, {
              name: name.trim(), price: Number(price) || 0, availableDivisions: divisions,
            })), 'Could not save the plan.')} />

      <Button label={busy === 'seed' ? 'Setting up…' : 'Set up the standard plans'} tone="plain" disabled={!!busy}
        onPress={() => run('seed', () => api.post('/api/subscriptions/plans/seed', {}), 'Could not set them up.')} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { ...type.body, color: colour.text, fontWeight: '600' },
  note: { ...type.tiny, color: colour.muted },
  pills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  chev: { ...type.title, color: colour.muted },
  label: { ...type.small, color: colour.muted, fontWeight: '600' },
  pick: { flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: colour.surface, borderRadius: radius.md, padding: 13 },
  pickText: { ...type.body, color: colour.text },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colour.line, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colour.ok, borderColor: colour.ok },
  boxTick: { color: '#fff', fontSize: 13, fontWeight: '800' },
  fab: {
    position: 'absolute', left: 16, right: 16, bottom: 18,
    backgroundColor: colour.brand, borderRadius: radius.pill, paddingVertical: 15, alignItems: 'center',
    shadowColor: '#101828', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4,
  },
  fabText: { ...type.body, color: colour.onInk, fontWeight: '700' },
});
