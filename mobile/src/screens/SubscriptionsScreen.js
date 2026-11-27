/*
 * Subscriptions -- which plan each company is on, what it covers, and
 * when it runs out. Changing a plan is a billing decision, so this
 * screen shows the state and leaves the change to the website.
 */
import { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { api } from '../api/client';
import { useRecords, RecordList, DetailSheet } from '../components/RecordList';
import { Card, Pill, Chips, Banner } from '../components/ui';
import { colour, type } from '../theme';
import { rupees, when, due, isOverdue, textOf } from '../lib/format';

const TONE = { Active: 'ok', Trial: 'warn', Suspended: 'danger', Expired: 'danger' };

export default function SubscriptionsScreen() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);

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

  return (
    <>
      <RecordList
        state={state}
        rows={rows}
        noun="subscription"
        keyOf={(c) => String(c.id)}
        search={{ value: q, onChange: setQ, placeholder: 'Search company' }}
        filters={<Chips options={tabs} value={status} onChange={setStatus} />}
        countSuffix={plans.length ? ` · ${plans.length} plans` : ''}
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

      <SubscriptionSheet company={open} plans={planByCode} onClose={() => setOpen(null)} />
    </>
  );
}

function SubscriptionSheet({ company, plans, onClose }) {
  const [sub, setSub] = useState(undefined);
  const [err, setErr] = useState('');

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
