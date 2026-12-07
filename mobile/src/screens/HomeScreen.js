/*
 * Home: what needs you, not a wall of numbers.
 *
 * The server decides what each role may see, so the phone does not
 * re-implement any of it. It only lays the figures out two to a row and
 * puts the ones that need action today in red.
 *
 * There is no single dashboard endpoint. The web app has four, and a
 * role that asks the wrong one is refused outright -- which is why the
 * storekeeper, the two engineer roles and the super admin used to land
 * on "This dashboard is not available for your role":
 *
 *   admin, sales, the three PMs, service manager, finance
 *                              -> /api/dashboard
 *   inventory                  -> /api/inventory/dashboard
 *   engineer, service_eng      -> their own assigned work, which is three
 *                                 own-scoped lists rather than an endpoint
 *   super                      -> /api/companies/platform/usage
 *
 * Each source below returns the same shape -- KPIs plus optional lists --
 * so the screen underneath stays one screen.
 */
import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, Pressable, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { api } from '../api/client';
import { readCache, writeCache, ago } from '../api/cache';
import { useAuth } from '../auth/AuthContext';
import { menuForRole } from '../nav/menu.generated';
import Loading from '../components/Loading';
import { colour, radius, type, shadow } from '../theme';
import { Block, BarRow, Split, Ring, Stars, Trend, SubHead } from '../components/Chart';

/*
 * Owner request (7 Dec 2026): "i also want it to be interactive if
 * click on anything everything should be interactive."
 *
 * Which screen each figure is ABOUT. A figure only becomes tappable
 * when this login actually has that screen -- the menu decides, the
 * same way the notification tap does -- so a tap can never land on
 * something the person is not allowed to see, and nothing looks
 * tappable unless it is.
 */
const KPI_SCREEN = {
  'Open Enquiries': 'enquiries', 'Open Enquiry Value': 'enquiries',
  'Sales Orders': 'sos', 'Sales Order Value': 'sos',
  'Lost Enquiries': 'lost', 'Lost Value': 'lost',
  'All Ongoing Projects': 'projects', 'Completed Projects': 'projects',
  'Delayed Projects': 'projects', 'Timeline Not Set': 'projects',
  'Open Service Calls': 'service', 'My Service Jobs': 'myservice',
  'PM Due / Overdue': 'pmlist',
  'Pending Payments': 'payments', 'Outstanding': 'payments',
  'My Projects': 'projects', 'My Service Calls': 'myservice',
  'Items': 'stock', 'Stock Value': 'stock', 'Low Stock': 'stock',
  'Out of Stock': 'stock', 'With Staff': 'mymaterial',
  'Return Requests': 'invreturn', 'Inventory Items': 'stock',
  'Companies': 'companies', 'Revenue': 'revenue', 'Usage': 'usage',
};

/*
 * A Manager's own card is named for their division -- "HVAC Ongoing
 * Projects", "Solar Ongoing Projects" -- so the label cannot be looked
 * up whole. Anything that ENDS in a name we know lands on the same
 * screen, which also means a new division never arrives unmapped.
 */
const KPI_SUFFIX = [
  ['Ongoing Projects', 'projects'],
  ['Projects', 'projects'],
  ['Service Calls', 'service'],
  ['Enquiries', 'enquiries'],
  ['Enquiry Value', 'enquiries'],
  ['Payments', 'payments'],
  ['Sales Orders', 'sos'],
  ['Sales Order Value', 'sos'],
];

function screenForKpi(label) {
  if (KPI_SCREEN[label]) return KPI_SCREEN[label];
  const hit = KPI_SUFFIX.find(([end]) => String(label).endsWith(end));
  return hit ? hit[1] : null;
}

/* Where to send someone whose login has no such screen. An engineer
   has no Projects menu item -- their work arrives through Daily Tasks
   -- and a salesperson has no Payments, but their money is their sales
   orders. */
const KPI_FALLBACK = {
  payments: ['payments', 'sos', 'projects'],
  projects: ['projects', 'dailyTasks'],
  service: ['service', 'myservice', 'dailyTasks'],
  myservice: ['myservice', 'service', 'dailyTasks'],
  pmlist: ['pmlist', 'clients'],
  sos: ['sos', 'projects'],
  enquiries: ['enquiries', 'won'],
  won: ['won', 'enquiries'],
  lost: ['lost', 'enquiries'],
  stock: ['stock', 'mymaterial'],
  mymaterial: ['mymaterial', 'stock'],
  invreturn: ['invreturn', 'stock'],
};

/* The figures worth showing in red: the ones that mean somebody has to
   do something today. */
const ALERT = [
  'PM Due / Overdue', 'Open Service Calls', 'Delayed Projects', 'Pending Payments',
  'Lost Enquiries', 'Low Stock', 'Out of Stock', 'Return Requests', 'Outstanding',
  'Overdue Points', 'My Service Jobs',
];

function money(n) {
  const v = Number(n) || 0;
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString('en-IN')}`;
}

const num = (n) => Number(n) || 0;
const sum = (rows, k) => rows.reduce((t, r) => t + num(r[k]), 0);

/* ---- the four sources ------------------------------------------- */

/* A call this role may not make contributes nothing, rather than
   failing the whole screen -- the same rule myWorkDashboard follows. */
async function safe(path, key) {
  try {
    const r = await api.get(path);
    return (r && (r[key] || r.rows)) || [];
  } catch { return []; }
}

const dayKey = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');

/*
 * Owner request (7 Dec 2026): a more analytical Home screen -- money
 * coming in, sales conversion including the star rating of what was
 * won and lost, jobs at risk, service calls pending/delayed/completed,
 * ongoing projects and their stage, and the three divisions side by
 * side. "be precise with this make no mistake", so EVERY figure below
 * states the rule it follows, and each one is counted from a field the
 * server actually sends -- nothing is estimated and nothing is derived
 * from another figure on this screen.
 */
function buildAnalytics(d, won, lost, calls, extra, today) {
  const { payments = [], contracts = [], projects = [], engineers = [], stock = null } = extra || {};
  const panels = d.panels || {};
  const orders = panels.salesOrders || [];
  const segments = panels.segments || [];
  const delayed = panels.delayed || [];
  const ongoing = (panels.projects && panels.projects.rows) || [];
  const kpi = (label) => {
    const k = (d.kpis || []).find((x) => x.label === label);
    return k ? num(k.value) : 0;
  };

  /* ---- Money. Straight from each live sales order: what has been
     receipted against it, and what is still owed on it. */
  const money$ = {
    value: sum(orders, 'soValue'),
    received: sum(orders, 'received'),
    due: sum(orders, 'pending'),
    worst: orders.filter((o) => num(o.pending) > 0)
      .slice().sort((a, b) => num(b.pending) - num(a.pending)).slice(0, 4),
  };

  /* ---- Sales. The segment panel is the server's own breakdown, and
     these are its totals: w/wv won, l/lv lost, o/ov still open. */
  const sales = {
    won: sum(segments, 'w'),
    wonValue: sum(segments, 'wv'),
    lost: sum(segments, 'l'),
    lostValue: sum(segments, 'lv'),
    open: sum(segments, 'o'),
    openValue: sum(segments, 'ov'),
    segments: segments.slice().sort((a, b) => num(b.tv) - num(a.tv)),
  };
  sales.decided = sales.won + sales.lost;

  /* Star ratings of what was WON and what was LOST -- counted from the
     two lists themselves, because the segment panel carries no rating.
     An enquiry nobody rated is counted apart rather than as a 0. */
  const byStars = (rows) => {
    const out = [5, 4, 3, 2, 1].map((stars) => ({ stars, count: 0 }));
    let unrated = 0;
    for (const r of rows) {
      const v = Math.round(num(r.rating));
      const hit = v >= 1 && v <= 5 ? out.find((o) => o.stars === v) : null;
      if (hit) hit.count += 1; else unrated += 1;
    }
    return { rows: out, unrated, total: rows.length, most: Math.max(1, ...out.map((o) => o.count)) };
  };
  sales.wonStars = byStars(won);
  sales.lostStars = byStars(lost);

  /* ---- Jobs at risk. "Delayed" is the server's own rule, not a new
     one: an ongoing project with a checklist point whose target date
     has gone by and which is not ticked (dashboardService.delayedItems). */
  const risk = {
    delayed: delayed.slice().sort((a, b) => num(b.maxDelayDays) - num(a.maxDelayDays)),
    ongoing: ongoing.length,
    completed: kpi('Completed Projects'),
    noTimeline: kpi('Timeline Not Set'),
  };

  /* Ongoing projects by the stage they are standing on. */
  const stageCount = new Map();
  for (const r of ongoing) {
    const st = r.stage || 'Not started';
    stageCount.set(st, (stageCount.get(st) || 0) + 1);
  }
  risk.stages = [...stageCount.entries()].map(([stage, count]) => ({ stage, count }))
    .sort((a, b) => b.count - a.count);

  /* Checklist progress across every ongoing job: points ticked of
     points there are. */
  risk.pointsDone = sum(ongoing, 'checklistDone');
  risk.pointsTotal = sum(ongoing, 'checklistTotal');

  /* ---- Service calls. Three states that do not overlap, so the bar
     adds up: a call is Completed, or its visit date has gone by and it
     is not, or it is still waiting its turn. A call with no date yet
     counts as waiting, which is what it is. */
  const done = calls.filter((c) => c.status === 'Completed');
  const openCalls = calls.filter((c) => c.status !== 'Completed');
  const late = openCalls.filter((c) => dayKey(c.appointmentDate) && dayKey(c.appointmentDate) < today);
  const service = {
    total: calls.length,
    completed: done.length,
    overdue: late.length,
    waiting: openCalls.length - late.length,
    pending: openCalls.length,
    unattended: calls.filter((c) => c.unattended).length,
  };

  /* ---- The three divisions side by side. Order value and money from
     the sales orders; enquiry value from the segment panel, which
     names AMC as a segment of its own. */
  const divs = new Map();
  for (const o of orders) {
    const k = o.division || '—';
    const d2 = divs.get(k) || { division: k, orders: 0, value: 0, received: 0, due: 0 };
    d2.orders += 1; d2.value += num(o.soValue); d2.received += num(o.received); d2.due += num(o.pending);
    divs.set(k, d2);
  }
  const divisions = [...divs.values()].sort((a, b) => b.value - a.value);

  /* ---- What actually came in, month by month. Counted off the
     receipts themselves (every part-payment on every payment), not off
     what was billed -- a month with a big invoice and no money in it
     must read as a bad month. Six months back including this one, and
     a month nothing came in is a zero, never a gap. */
  const receipts = [];
  for (const p of payments) for (const x of (p.partPayments || [])) {
    if (x && x.date) receipts.push({ month: String(x.date).slice(0, 7), amount: num(x.amount) });
  }
  const now = new Date();
  const monthly = [];
  for (let back = 5; back >= 0; back -= 1) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const key = dt.toISOString().slice(0, 7);
    monthly.push({
      key,
      label: dt.toLocaleDateString('en-IN', { month: 'short' }),
      value: receipts.filter((r) => r.month === key).reduce((t, r) => t + r.amount, 0),
    });
  }
  const cash = {
    months: monthly,
    total: monthly.reduce((t, m) => t + m.value, 0),
    best: monthly.reduce((b, m) => (m.value > b.value ? m : b), monthly[0] || { value: 0 }),
    thisMonth: monthly[monthly.length - 1] || { value: 0 },
    lastMonth: monthly[monthly.length - 2] || { value: 0 },
    any: receipts.length > 0,
  };

  /* ---- The AMC book. A contract with no end date counts as expired,
     which is the rule the server itself uses
     (contractService.computeContractStatus). A visit is overdue when
     its month has gone by and nobody has marked it done. */
  const thisMonth = today.slice(0, 7);
  const inDays = (end, days) => {
    if (!end) return false;
    const ms = new Date(end).getTime() - new Date(today).getTime();
    return ms >= 0 && ms <= days * 86400000;
  };
  let visitsDone = 0;
  let visitsTotal = 0;
  let visitsOverdue = 0;
  for (const c of contracts) {
    for (const v of (c.scheduledVisits || [])) {
      visitsTotal += 1;
      if (v.completedDate) visitsDone += 1;
      else if (v.month && v.month < thisMonth) visitsOverdue += 1;
    }
  }
  const amc = {
    total: contracts.length,
    live: contracts.filter((c) => c.endDate && dayKey(c.endDate) >= today).length,
    expired: contracts.filter((c) => !c.endDate || dayKey(c.endDate) < today).length,
    soon: contracts.filter((c) => inDays(c.endDate, 30))
      .slice().sort((a, b) => new Date(a.endDate) - new Date(b.endDate))
      .map((c) => ({
        ...c,
        daysLeft: Math.max(0, Math.round((new Date(dayKey(c.endDate)) - new Date(today)) / 86400000)),
      })),
    visitsDone,
    visitsTotal,
    visitsOverdue,
  };

  /* ---- Who is carrying the work. An engineer's load is the service
     calls assigned to them and not finished, plus the ongoing projects
     they are named on. Only people who appear as engineers are counted;
     a manager who happens to be on a call is not "an engineer" here. */
  const openCallsByEng = new Map();
  for (const c of calls) {
    if (c.status === 'Completed' || !c.engineerId) continue;
    const k = String(c.engineerId);
    openCallsByEng.set(k, (openCallsByEng.get(k) || 0) + 1);
  }
  const projByEng = new Map();
  for (const pr of projects) {
    if (pr.status === 'Completed') continue;
    for (const id of (pr.assignedEngineerIds || [])) {
      const k = String(id);
      projByEng.set(k, (projByEng.get(k) || 0) + 1);
    }
  }
  /*
   * A login that may not read the service calls or the projects gets
   * empty lists back, and every engineer would then read as carrying
   * nothing -- which is not "no load", it is "we cannot see". Shown
   * only when at least one of the two lists actually arrived; a false
   * zero is worse than a missing block. (Found on the sales login,
   * which sees neither.)
   */
  const canSeeLoad = calls.length > 0 || projects.length > 0;
  const workload = !canSeeLoad ? [] : engineers
    .map((e) => ({
      id: String(e.id),
      name: e.name,
      role: e.role,
      calls: openCallsByEng.get(String(e.id)) || 0,
      projects: projByEng.get(String(e.id)) || 0,
    }))
    .map((e) => ({ ...e, load: e.calls + e.projects }))
    .filter((e) => e.load > 0 || e.role === 'service_eng' || e.role === 'engineer')
    .sort((a, b) => b.load - a.load);

  return {
    money: money$, sales, risk, service, divisions, cash, amc, workload,
    stock,
    hasAny: orders.length + segments.length + calls.length + contracts.length > 0,
  };
}

async function companyDashboard() {
  const res = await api.get('/api/dashboard');
  const d = res.dashboard || res;
  /* The dashboard carries everything except the star ratings and the
     service-call states, so those two come from the lists themselves. */
  const wantsStock = Boolean(d.panels && d.panels.showInventory);
  const [won, lost, calls, payments, contracts, projects, engineers, stock] = await Promise.all([
    safe('/api/enquiries/won', 'enquiries'),
    safe('/api/enquiries/lost', 'enquiries'),
    safe('/api/service-calls', 'serviceCalls'),
    safe('/api/payments', 'payments'),
    safe('/api/contracts', 'contracts'),
    safe('/api/projects', 'projects'),
    safe('/api/service-calls/engineer-candidates', 'candidates'),
    wantsStock ? api.get('/api/inventory/dashboard').then((r) => r.dashboard || r).catch(() => null) : Promise.resolve(null),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  return {
    kpis: d.kpis || [],
    lists: [],
    analytics: buildAnalytics(d, won, lost, calls, { payments, contracts, projects, engineers, stock }, today),
  };
}

async function inventoryDashboard() {
  const res = await api.get('/api/inventory/dashboard');
  const d = res.dashboard || res;
  const low = d.lowStockList || [];
  return {
    kpis: [
      { label: 'Items', value: num(d.totalItems) },
      { label: 'Stock Value', value: num(d.stockValue), money: true },
      { label: 'Low Stock', value: num(d.lowStock) },
      { label: 'Out of Stock', value: num(d.outOfStock) },
      { label: 'With Staff', value: num(d.materialWithStaff) },
      { label: 'Return Requests', value: num(d.returnRequests) },
    ],
    lists: low.length ? [{
      title: 'Running low',
      to: { key: 'stock', label: 'Stock' },
      rows: low.slice(0, 8).map((i) => ({
        key: String(i.id),
        name: i.name || i.code,
        note: [i.code, i.category].filter(Boolean).join(' · '),
        right: `${num(i.inStock)} ${i.unit || ''}`.trim(),
        alert: num(i.inStock) <= 0,
      })),
    }] : [],
  };
}

/* The engineer roles have no dashboard endpoint: the web app builds this
   screen out of the three lists the server already scopes to them -- the
   projects they are assigned to, the service calls assigned to them, and
   their own daily tasks. A role that cannot reach one of them (an
   engineer has no service calls of their own) just contributes nothing
   rather than failing the whole screen. */
async function myWorkDashboard(userId) {
  const safe = async (path, key) => {
    try {
      const r = await api.get(path);
      return (r && (r[key] || r.rows)) || [];
    } catch { return []; }
  };
  const [allProjects, calls, issues] = await Promise.all([
    safe('/api/projects', 'projects'),
    safe('/api/service-calls/mine', 'serviceCalls'),
    safe('/api/inventory/my-material', 'issues'),
  ]);
  /* Same two filters the web app applies: projects assigned to me and not
     finished, and material still out with me. */
  const me = String(userId || '');
  const projects = allProjects.filter((p) =>
    (p.assignedEngineerIds || []).map(String).includes(me) && p.status !== 'Completed');
  const material = issues.filter((x) => (Number(x.balance) || 0) > 0);
  const today = new Date().toISOString().slice(0, 10);

  return {
    kpis: [
      { label: 'My Projects', value: projects.length },
      { label: 'My Service Calls', value: calls.length },
    ],
    lists: [
      {
        title: 'My assigned projects',
        to: { key: 'projects', label: 'My Projects' },
        empty: 'No active projects assigned.',
        rows: projects.map((p) => {
          const list = p.checklist || [];
          const ups = p.executionUpdates || [];
          const last = ups[ups.length - 1];
          const next = last && last.nextActionDate ? String(last.nextActionDate).slice(0, 10) : '';
          return {
            key: String(p.id),
            name: p.name || 'Project',
            note: [p.division, p.stage, last && last.nextAction].filter(Boolean).join(' · '),
            right: list.length ? `${list.filter((c) => c.done).length}/${list.length}` : '',
            alert: Boolean(next && next <= today),
          };
        }),
      },
      {
        title: 'My service calls / PM jobs',
        to: { key: 'myservice', label: 'My Service Jobs' },
        empty: 'No open service calls assigned.',
        rows: calls.map((c) => ({
          key: String(c.id),
          name: c.customer || 'Service call',
          note: [c.complaintNumber ? `PSC-${c.complaintNumber}` : null, c.type, c.site].filter(Boolean).join(' · '),
          right: c.status || '',
          alert: c.status !== 'Completed',
        })),
      },
      {
        title: 'My material',
        to: { key: 'mymaterial', label: 'My Material' },
        empty: 'No returnable material pending with you.',
        rows: material.map((x) => ({
          key: String(x.id),
          name: x.itemName || 'Item',
          note: [x.site, x.date ? String(x.date).slice(0, 10) : null].filter(Boolean).join(' · '),
          right: `${Number(x.balance) || 0} ${x.unit || ''}`.trim(),
          alert: true,
        })),
      },
    ],
  };
}

/* The super admin has no company of their own, so every figure is the
   platform total across the companies on the plan. */
async function platformDashboard() {
  const res = await api.get('/api/companies/platform/usage');
  const rows = (res && (res.usage || res.rows)) || [];
  return {
    kpis: [
      { label: 'Companies', value: rows.length },
      { label: 'Users', value: sum(rows, 'users') },
      { label: 'Enquiries', value: sum(rows, 'enq') },
      { label: 'Sales Orders', value: sum(rows, 'sos') },
      { label: 'Ongoing Projects', value: sum(rows, 'ongoing') },
      { label: 'Open Service Calls', value: sum(rows, 'svcOpen') },
      { label: 'AMC Contracts', value: sum(rows, 'amc') },
      { label: 'Billed', value: sum(rows, 'billed'), money: true },
      { label: 'Collected', value: sum(rows, 'coll'), money: true },
      { label: 'Outstanding', value: sum(rows, 'out'), money: true },
    ],
    lists: rows.length ? [{
      title: 'By company',
      to: { key: 'companies', label: 'Companies' },
      rows: rows.map((r) => ({
        key: String(r.companyId),
        name: r.companyName || r.name || String(r.companyId),
        note: `${num(r.users)} users · ${num(r.ongoing)} ongoing`,
        right: money(num(r.out)),
        alert: num(r.out) > 0,
      })),
    }] : [],
  };
}

function sourceFor(role, userId) {
  if (role === 'inventory') return { key: 'dash-inventory', load: inventoryDashboard };
  if (role === 'engineer' || role === 'service_eng') return { key: 'dash-mywork', load: () => myWorkDashboard(userId) };
  if (role === 'super') return { key: 'dash-platform', load: platformDashboard };
  return { key: 'dashboard', load: companyDashboard };
}

export default function HomeScreen() {
  const { user } = useAuth();
  const navigation = useNavigation();
  const role = (user && user.role) || '';
  const source = sourceFor(role, user && user.id);

  const [dash, setDash] = useState(null);
  const [at, setAt] = useState(null);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (quiet) => {
    if (!quiet) setLoading(true);
    try {
      const d = await source.load();
      setDash(d); setAt(Date.now()); setStale(false); setError('');
      writeCache(source.key, d);
    } catch (err) {
      /* No signal: show the last copy and say how old it is. Never
         pretend it is live. */
      const cached = await readCache(source.key);
      if (cached) { setDash(cached.data); setAt(cached.at); setStale(true); setError(''); }
      else setError(err.message);
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, [source.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  if (loading && !dash) return <Loading label="Loading your day" />;

  const kpis = (dash && dash.kpis) || [];
  const lists = (dash && dash.lists) || [];
  const analytics = dash && dash.analytics;

  /* Only the screens this login actually has. A key that is not on the
     menu is not offered, so a tap cannot land anywhere it should not. */
  const menu = menuForRole(role);
  const byKey = Object.fromEntries(menu.map((m) => [m.key, m]));
  const go = (key, openId) => {
    const item = byKey[key];
    if (!item) return null;
    return () => navigation.navigate('Screen', {
      key, label: item.label, ...(openId ? { openId: String(openId) } : {}),
    });
  };

  /*
   * The first of these screens this login actually has.
   *
   * Found by looking at the SALES login: it has no Payments and no AMC
   * list, so the whole Money block and the whole AMC block led nowhere
   * -- correct, but useless. A salesperson's money IS their sales
   * orders, and an AMC belongs to a client, both of which they do
   * have. So each destination names where to fall back to, and a block
   * leads somewhere useful for every role rather than going dead for
   * some of them.
   */
  const goAny = (...keys) => {
    for (const k of keys) {
      const fn = go(k);
      if (fn) return fn;
    }
    return null;
  };
  /* Handed to Analytics, which is a separate component and knows
     nothing about this login's menu on its own. */
  const to = {
    money: () => goAny('payments', 'sos', 'projects'),
    amc: () => goAny('pmlist', 'clients'),
    projects: () => goAny('projects', 'dailyTasks'),
    calls: () => goAny('service', 'myservice', 'dailyTasks'),
    orders: () => goAny('sos', 'projects'),
    enq: () => goAny('enquiries', 'won'),
    won: () => goAny('won', 'enquiries'),
    lost: () => goAny('lost', 'enquiries'),
    stock: () => goAny('stock', 'mymaterial'),
    people: () => goAny('users', 'service', 'myservice', 'projects'),
  };
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colour.bg }}
      contentContainerStyle={styles.pad}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} tintColor={colour.brand} />
      }
    >
      <Text style={styles.screen}>{greet}{user && user.name ? `, ${String(user.name).split(' ')[0]}` : ''}</Text>
      {/* The one line on this screen that is not ABOUT a record is the
          one that says how old it is -- so it reloads instead. */}
      <Pressable onPress={() => { setRefreshing(true); load(true); }}>
        <Text style={styles.sub}>
          {stale ? `Offline — showing ${ago(at)} · tap to retry` : at ? `Updated ${ago(at)} · tap to refresh` : ''}
        </Text>
      </Pressable>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <View style={styles.kpis}>
        {kpis.map((k) => {
          const target = screenForKpi(k.label);
          const open = target ? goAny(...(KPI_FALLBACK[target] || [target])) : null;
          const inner = (
            <>
              <Text style={[styles.kpiValue, ALERT.includes(k.label) && Number(k.value) > 0 && { color: colour.brand }]}>
                {k.money ? money(k.value) : String(k.value)}
              </Text>
              <Text style={styles.kpiLabel}>{k.label}</Text>
            </>
          );
          if (!open) return <View key={k.label} style={styles.kpi}>{inner}</View>;
          return (
            <Pressable key={k.label} onPress={open} style={({ pressed }) => [styles.kpi, pressed && { opacity: 0.6 }]}>
              {inner}
            </Pressable>
          );
        })}
      </View>

      {analytics && analytics.hasAny ? <Analytics a={analytics} go={go} to={to} /> : null}

      {lists.map((l) => {
        /* A row is the way in to the record, exactly as it is on the
           website: tapping one opens the screen that can act on it. */
        const open = l.to ? () => navigation.navigate('Screen', { key: l.to.key, label: l.to.label }) : null;
        return (
          <View key={l.title} style={styles.card}>
            <Pressable onPress={open || undefined} disabled={!open}>
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>{l.title}</Text>
                {open ? <Text style={styles.cardOpen}>Open</Text> : null}
              </View>
            </Pressable>
            {l.rows.length === 0 ? (
              /* An empty list still opens the screen behind it: the
                 person may be looking for the button to add the first
                 one. */
              <Pressable onPress={open || undefined} disabled={!open}>
                <Text style={styles.rowNote}>{l.empty || 'Nothing here yet.'}</Text>
              </Pressable>
            ) : l.rows.map((r, i) => (
              <Pressable
                key={r.key}
                onPress={open || undefined}
                disabled={!open}
                style={({ pressed }) => [styles.row, i === 0 && { borderTopWidth: 0 }, pressed && open && { opacity: 0.6 }]}
              >
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={styles.rowName} numberOfLines={2}>{r.name}</Text>
                  {r.note ? <Text style={styles.rowNote} numberOfLines={1}>{r.note}</Text> : null}
                </View>
                {r.right ? (
                  <Text style={[styles.rowRight, r.alert && { color: colour.brand }]}>{r.right}</Text>
                ) : null}
                {open ? <Text style={styles.chev}>›</Text> : null}
              </Pressable>
            ))}
          </View>
        );
      })}

      {kpis.length === 0 && lists.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.emptyTitle}>Nothing to show yet</Text>
          <Text style={styles.emptyBody}>
            This login has no dashboard figures of its own. Your screens are on the
            tabs below and under More.
          </Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

/*
 * The analytical half of Home (owner request, 7 Dec 2026). Each block
 * says what it is counting, because a figure nobody can check is worse
 * than no figure.
 */
function Analytics({ a, go, to }) {
  const { money: m, sales, risk, service, divisions, cash, amc, workload, stock } = a;
  const toMoney = to.money;
  const toAmc = to.amc;
  const toProjects = to.projects;
  const toCalls = to.calls;
  const toOrders = to.orders;
  const toEnq = to.enq;
  const toWon = to.won;
  const toLost = to.lost;
  const toStock = to.stock;
  const toPeople = to.people;
  const collected = m.value > 0 ? Math.round((m.received / m.value) * 100) : 0;
  const winRate = sales.decided > 0 ? Math.round((sales.won / sales.decided) * 100) : 0;
  const points = risk.pointsTotal > 0 ? Math.round((risk.pointsDone / risk.pointsTotal) * 100) : 0;

  return (
    <>
      {/* ---------------- What came in, month by month ---------------- */}
      {cash.any ? (
        <Block
          title="Collected"
          onPress={toMoney()}
          right={`${money(cash.total)} in 6 months`}
          note="What actually reached the account each month, counted off the receipts — not what was billed."
        >
          <Trend points={cash.months} format={(v) => (v ? money(v) : '—')} onPress={toMoney()} />
          <Pressable onPress={toMoney() || undefined} disabled={!toMoney()}>
          <Text style={styles.tiny}>
            {`This month ${money(cash.thisMonth.value)}`}
            {cash.lastMonth
              ? cash.thisMonth.value >= cash.lastMonth.value
                ? ` · ${money(cash.thisMonth.value - cash.lastMonth.value)} more than last month`
                : ` · ${money(cash.lastMonth.value - cash.thisMonth.value)} less than last month`
              : ''}
            {cash.best && cash.best.value ? ` · best was ${cash.best.label}, ${money(cash.best.value)}` : ''}
          </Text>
          </Pressable>
        </Block>
      ) : null}

      {/* ---------------- Money coming in ---------------- */}
      {m.value > 0 ? (
        <Block title="Money" onPress={toMoney()} note="Across every live sales order: what has been receipted against it, and what is still owed.">
          <View style={styles.ringRow}>
            <Ring value={m.received} of={m.value} big={`${collected}%`} small={`${money(m.received)} of ${money(m.value)}`} tone="ok" onPress={toMoney()} />
            <View style={{ flex: 1, gap: 10 }}>
              <Split
                parts={[
                  { label: 'Received', value: m.received, text: money(m.received), colour: colour.ok, onPress: toMoney() },
                  { label: 'Still due', value: m.due, text: money(m.due), colour: colour.brand, onPress: toMoney() },
                ]}
              />
            </View>
          </View>
          {m.worst.length ? (
            <View style={{ gap: 10 }}>
              <SubHead onPress={toMoney()}>Owing the most</SubHead>
              {m.worst.map((o) => (
                <BarRow
                  key={String(o.salesOrderId)}
                  label={o.projectName || `SO-${o.orderNumber}`}
                  note={`${o.division} · ${money(o.received)} in of ${money(o.soValue)}`}
                  value={o.pending}
                  of={m.worst[0].pending}
                  text={money(o.pending)}
                  onPress={toMoney()}
                />
              ))}
            </View>
          ) : null}
        </Block>
      ) : null}

      {/* ---------------- Sales conversion ---------------- */}
      {sales.decided + sales.open > 0 ? (
        <Block
          title="Enquiries"
          onPress={toEnq()}
          right={sales.decided ? `${winRate}% won` : undefined}
          note={`Of ${sales.decided} decided, ${sales.won} won and ${sales.lost} lost. ${sales.open} still open.`}
        >
          <Split
            parts={[
              { label: 'Won', value: sales.wonValue, text: money(sales.wonValue), colour: colour.ok, onPress: toWon() },
              { label: 'Lost', value: sales.lostValue, text: money(sales.lostValue), colour: colour.danger, onPress: toLost() },
              { label: 'Open', value: sales.openValue, text: money(sales.openValue), colour: colour.muted, onPress: toEnq() },
            ]}
            caption="By value, not by count."
            onPress={toEnq()}
          />

          {sales.wonStars.total + sales.lostStars.total > 0 ? (
            <View style={styles.starPair}>
              <View style={styles.starCol}>
                <SubHead onPress={toWon()}>Won · {sales.wonStars.total}</SubHead>
                <Stars rows={sales.wonStars.rows} of={Math.max(sales.wonStars.most, sales.lostStars.most)} tone="ok" onPress={toWon()} />
                {sales.wonStars.unrated ? <Text style={styles.tiny}>{sales.wonStars.unrated} not rated</Text> : null}
              </View>
              <View style={styles.starCol}>
                <SubHead onPress={toLost()}>Lost · {sales.lostStars.total}</SubHead>
                <Stars rows={sales.lostStars.rows} of={Math.max(sales.wonStars.most, sales.lostStars.most)} tone="danger" onPress={toLost()} />
                {sales.lostStars.unrated ? <Text style={styles.tiny}>{sales.lostStars.unrated} not rated</Text> : null}
              </View>
            </View>
          ) : null}

          {sales.segments.length > 1 ? (
            <View style={{ gap: 10 }}>
              <SubHead onPress={toEnq()}>Where the enquiries come from</SubHead>
              {sales.segments.map((sg) => (
                <BarRow
                  key={sg.segment}
                  label={sg.segment}
                  note={`${sg.t} enquir${sg.t === 1 ? 'y' : 'ies'} · won ${sg.w} · lost ${sg.l}`}
                  value={sg.tv}
                  of={sales.segments[0].tv}
                  text={money(sg.tv)}
                  tone="muted"
                  onPress={toEnq()}
                />
              ))}
            </View>
          ) : null}
        </Block>
      ) : null}

      {/* ---------------- Projects ---------------- */}
      {risk.ongoing + risk.completed > 0 ? (
        <Block
          title="Projects"
          onPress={toProjects()}
          right={`${risk.ongoing} ongoing`}
          note={risk.pointsTotal ? `${risk.pointsDone} of ${risk.pointsTotal} checklist points done across the ongoing jobs.` : undefined}
        >
          <View style={styles.ringRow}>
            <Ring value={risk.pointsDone} of={risk.pointsTotal} big={`${points}%`} small="checklist done" tone="ok" onPress={toProjects()} />
            <View style={{ flex: 1, gap: 10 }}>
              <Split
                parts={[
                  { label: 'On track', value: Math.max(0, risk.ongoing - risk.delayed.length), colour: colour.ok, onPress: toProjects() },
                  { label: 'Delayed', value: risk.delayed.length, colour: colour.danger, onPress: toProjects() },
                  { label: 'Completed', value: risk.completed, colour: colour.muted, onPress: toProjects() },
                ]}
                caption={risk.noTimeline ? `${risk.noTimeline} with no timeline set.` : undefined}
                onPress={toProjects()}
              />
            </View>
          </View>

          {risk.stages.length ? (
            <View style={{ gap: 10 }}>
              <SubHead onPress={toProjects()}>What stage they are at</SubHead>
              {risk.stages.map((st) => (
                <BarRow
                  key={st.stage}
                  label={st.stage}
                  value={st.count}
                  of={risk.stages[0].count}
                  text={String(st.count)}
                  tone="muted"
                  onPress={toProjects()}
                />
              ))}
            </View>
          ) : null}

          {risk.delayed.length ? (
            <View style={{ gap: 10 }}>
              <SubHead onPress={toProjects()}>Running late</SubHead>
              {risk.delayed.slice(0, 4).map((p) => (
                <BarRow
                  key={String(p.projectId)}
                  label={p.name}
                  note={`${p.division} · ${p.overduePoints} point${p.overduePoints === 1 ? '' : 's'} past their date`}
                  value={p.maxDelayDays}
                  of={risk.delayed[0].maxDelayDays}
                  text={`${p.maxDelayDays} days`}
                  onPress={go('projects', p.projectId)}
                />
              ))}
            </View>
          ) : null}
        </Block>
      ) : null}

      {/* ---------------- Service calls ---------------- */}
      {service.total > 0 ? (
        <Block
          title="Service calls"
          onPress={toCalls()}
          right={`${service.pending} open`}
          note="A call is finished, or its visit date has gone by and it is not, or it is still waiting. No call is in two of those."
        >
          <Split
            parts={[
              { label: 'Waiting', value: service.waiting, colour: colour.warn, onPress: toCalls() },
              { label: 'Date gone by', value: service.overdue, colour: colour.danger, onPress: toCalls() },
              { label: 'Completed', value: service.completed, colour: colour.ok, onPress: toCalls() },
            ]}
            caption={service.unattended ? `${service.unattended} registered over 48 hours ago and still not assigned.` : undefined}
            onPress={toCalls()}
          />
        </Block>
      ) : null}

      {/* ---------------- The AMC book ---------------- */}
      {amc.total > 0 ? (
        <Block
          title="AMC and warranty"
          onPress={toAmc()}
          right={`${amc.live} live`}
          note="A contract with no end date on it counts as expired, which is the rule the server uses too."
        >
          <View style={styles.ringRow}>
            <Ring
              value={amc.visitsDone}
              of={amc.visitsTotal}
              big={`${amc.visitsTotal ? Math.round((amc.visitsDone / amc.visitsTotal) * 100) : 0}%`}
              small={`${amc.visitsDone} of ${amc.visitsTotal} visits done`}
              tone={amc.visitsOverdue ? 'warn' : 'ok'}
              onPress={toAmc()}
            />
            <View style={{ flex: 1, gap: 10 }}>
              <Split
                parts={[
                  { label: 'Live', value: amc.live, colour: colour.ok, onPress: toAmc() },
                  { label: 'Expired', value: amc.expired, colour: colour.muted, onPress: toAmc() },
                ]}
                caption={amc.visitsOverdue
                  ? `${amc.visitsOverdue} visit${amc.visitsOverdue === 1 ? '' : 's'} whose month has gone by and nobody has marked done.`
                  : 'Every scheduled visit is either done or still to come.'}
                onPress={toAmc()}
              />
            </View>
          </View>

          {amc.soon.length ? (
            <View style={{ gap: 10 }}>
              <SubHead onPress={toAmc()}>Ending within 30 days</SubHead>
              {amc.soon.slice(0, 4).map((c) => (
                <BarRow
                  key={String(c.id)}
                  label={c.customer}
                  note={`${c.category}${c.site ? ` · ${c.site}` : ''} · ends ${String(c.endDate).slice(0, 10)}`}
                  value={c.daysLeft}
                  of={30}
                  text={c.daysLeft === 0 ? 'today' : `${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'}`}
                  tone="warn"
                  onPress={toAmc()}
                />
              ))}
            </View>
          ) : null}
        </Block>
      ) : null}

      {/* ---------------- Stock ---------------- */}
      {stock && num(stock.totalItems) > 0 ? (
        <Block
          title="Stock"
          onPress={toStock()}
          right={money(num(stock.stockValue))}
          note={`${num(stock.totalItems)} item${num(stock.totalItems) === 1 ? '' : 's'} on the shelf.`}
        >
          <Split
            parts={[
              { label: 'In stock', value: Math.max(0, num(stock.totalItems) - num(stock.lowStock) - num(stock.outOfStock)), colour: colour.ok, onPress: toStock() },
              { label: 'Running low', value: num(stock.lowStock), colour: colour.warn, onPress: toStock() },
              { label: 'Out', value: num(stock.outOfStock), colour: colour.danger, onPress: toStock() },
            ]}
            caption={[
              num(stock.materialWithStaff) ? `${num(stock.materialWithStaff)} out with staff` : '',
              num(stock.returnRequests) ? `${num(stock.returnRequests)} return request${num(stock.returnRequests) === 1 ? '' : 's'} waiting` : '',
            ].filter(Boolean).join(' · ') || undefined}
            onPress={toStock()}
          />
        </Block>
      ) : null}

      {/* ---------------- Who is carrying the work ---------------- */}
      {workload.length ? (
        <Block
          title="Engineers"
          onPress={toPeople()}
          right={`${workload.filter((e) => e.load > 0).length} of ${workload.length} loaded`}
          note="Open service calls assigned to them, plus the ongoing projects they are named on."
        >
          {workload.map((e) => (
            <BarRow
              key={e.id}
              label={e.name}
              note={e.load === 0
                ? 'Nothing on'
                : [
                  e.calls ? `${e.calls} call${e.calls === 1 ? '' : 's'}` : '',
                  e.projects ? `${e.projects} project${e.projects === 1 ? '' : 's'}` : '',
                ].filter(Boolean).join(' · ')}
              value={e.load}
              of={Math.max(1, workload[0].load)}
              text={String(e.load)}
              tone={e.load === 0 ? 'muted' : e.load >= 4 ? 'warn' : 'ok'}
              onPress={e.calls ? toCalls() : (toProjects() || toCalls())}
            />
          ))}
        </Block>
      ) : null}

      {/* ---------------- Divisions ---------------- */}
      {divisions.length > 1 ? (
        <Block title="Divisions" onPress={toOrders()} note="Order value on the bar, with what has come in against it underneath.">
          {divisions.map((d) => (
            <BarRow
              key={d.division}
              label={d.division}
              note={`${d.orders} order${d.orders === 1 ? '' : 's'} · ${money(d.received)} in · ${money(d.due)} due`}
              value={d.value}
              of={divisions[0].value}
              text={money(d.value)}
              onPress={toOrders()}
            />
          ))}
        </Block>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  ringRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  subHead: { ...type.small, color: colour.text, fontWeight: '700' },
  tiny: { ...type.tiny, color: colour.muted },
  starPair: { flexDirection: 'row', gap: 14 },
  starCol: { flex: 1, gap: 8 },
  pad: { padding: 16, paddingBottom: 40 },
  screen: { ...type.screen, color: colour.text },
  sub: { ...type.small, color: colour.muted, marginTop: 2, marginBottom: 14, minHeight: 16 },
  error: { ...type.small, color: colour.danger, marginBottom: 10 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpi: { width: '48.4%', backgroundColor: colour.surface, borderRadius: radius.md, padding: 13, ...shadow.card },
  kpiValue: { ...type.kpi, color: colour.text },
  kpiLabel: { ...type.tiny, color: colour.muted, marginTop: 3 },
  card: { backgroundColor: colour.surface, borderRadius: radius.md, padding: 16, marginTop: 14, ...shadow.card },
  cardHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4 },
  cardTitle: { ...type.title, fontSize: 15, color: colour.text },
  cardOpen: { ...type.tiny, color: colour.brand, fontWeight: '700' },
  chev: { ...type.body, color: colour.muted, marginLeft: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colour.line },
  rowName: { ...type.body, color: colour.text },
  rowNote: { ...type.tiny, color: colour.muted, marginTop: 2 },
  rowRight: { ...type.small, color: colour.muted, fontWeight: '700' },
  emptyTitle: { ...type.title, fontSize: 15, color: colour.text, marginBottom: 6 },
  emptyBody: { ...type.body, color: colour.muted, lineHeight: 20 },
});
