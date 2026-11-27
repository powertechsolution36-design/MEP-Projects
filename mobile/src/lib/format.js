/* Shared formatting, so every screen says a date or an amount the same way. */

export function money(n, { blank = '—' } = {}) {
  const v = Number(n);
  if (!Number.isFinite(v) || v === 0) return blank;
  if (Math.abs(v) >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (Math.abs(v) >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString('en-IN')}`;
}

/** The exact rupee figure, for a detail pane where rounding would mislead. */
export function rupees(n, { blank = '—' } = {}) {
  const v = Number(n);
  if (!Number.isFinite(v)) return blank;
  return `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function when(d, { blank = '—', year = '2-digit' } = {}) {
  if (!d) return blank;
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return String(d);
  return t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year });
}

export function longDate(d, opts) {
  return when(d, { ...opts, year: 'numeric' });
}

/** "in 12 days" / "9 days ago" -- for anything with a due date. */
export function due(d) {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  const days = Math.round((t.setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days overdue`;
}

export function isOverdue(d) {
  if (!d) return false;
  const t = new Date(d);
  return !Number.isNaN(t.getTime()) && t.setHours(0, 0, 0, 0) < new Date().setHours(0, 0, 0, 0);
}

/* The status colours, in one table, so the same word is never green on
   one screen and amber on another. */
const TONES = {
  Open: 'brand', Won: 'ok', Lost: 'danger',
  Pending: 'warn', Received: 'ok',
  Active: 'ok', 'Expiring Soon': 'warn', Expired: 'danger',
  Registered: 'warn', Assigned: 'brand', Scheduled: 'brand', Completed: 'ok',
  Ongoing: 'brand', 'In Service': 'muted',
  Assigned_task: 'brand', AwaitingReview: 'warn', Approved: 'ok',
  Paid: 'ok', Draft: 'muted', Sent: 'brand',
};
export function toneFor(status) {
  return TONES[status] || 'muted';
}

export const DIVISIONS = ['HVAC', 'Solar', 'MEP'];

/** Division chips with counts, the filter nearly every list wants. */
export function divisionTabs(rows, all = 'All') {
  const c = {};
  for (const r of rows) if (r && r.division) c[r.division] = (c[r.division] || 0) + 1;
  return [
    { key: '', label: all, count: rows.length },
    ...DIVISIONS.filter((d) => c[d]).map((d) => ({ key: d, label: d, count: c[d] })),
  ];
}

export function textOf(...parts) {
  return parts.filter((p) => p !== null && p !== undefined && p !== '').join(' · ');
}
