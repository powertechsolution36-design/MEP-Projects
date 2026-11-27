/*
 * The Stock rules, kept identical to the web app's InventoryStock.jsx.
 * If a rule changes there it must change here -- these are the owner's
 * decisions, not presentation.
 */
export const ITEM_DIVISIONS = ['HVAC', 'Solar', 'MEP'];
export const ITEM_GROUPS = ['Machines', 'Piping & Refnuts', 'PCB', 'Permanent Stock'];
export const UNSORTED = 'Not sorted yet';
export const UNSHELVED = 'Not shelved yet';

export const SUB_TABS_BY_GROUP = {
  Machines: ['Indoor', 'Outdoor', 'Panels', 'Remote', 'Split'],
  'Piping & Refnuts': ['Copper Piping', 'Refnuts', 'Joints', 'Drain', 'Other'],
};

/* A login tied to one division works in that division only. */
export const PM_DIVISION = { hvac_pm: 'HVAC', solar_pm: 'Solar', mep_pm: 'MEP' };

/* Blank division means nobody has said yet; those items show under every
   division rather than vanishing. "Common" is the deliberate version. */
export function inDivision(item, division) {
  const d = (item && item.division) || '';
  return !d || d === 'Common' || d === division;
}

export function groupOf(item) {
  return ITEM_GROUPS.includes(item && item.group) ? item.group : UNSORTED;
}

export function subTabOf(item, group) {
  const sg = (item && item.subGroup) || '';
  if (sg === 'Split Indoor' || sg === 'Split Outdoor') return 'Split';
  return (SUB_TABS_BY_GROUP[group] || []).includes(sg) ? sg : UNSHELVED;
}

export function totQty(item) {
  const s = item && item.stockByLocation;
  if (!s) return 0;
  return Object.values(s).reduce((a, v) => a + (Number(v) || 0), 0);
}

/* "Show low stock when anything is below 5 quantity" (26 Nov 2026). An
   item's own minimum still counts, and still wins when it is higher. */
export const LOW_STOCK_FLOOR = 5;

export function stockState(item) {
  const t = totQty(item);
  if (t <= 0) return { label: 'Out of Stock', tone: 'danger' };
  const min = Math.max(Number(item && item.minimumStockLevel) || 0, LOW_STOCK_FLOOR - 1);
  if (t <= min) return { label: 'Low Stock', tone: 'warn' };
  return { label: 'In Stock', tone: 'ok' };
}

/* Piping is read by size, so sort by the number in the name rather than
   alphabetically, which puts 10 mm before 6 mm. */
function sizeKey(name) {
  const m = String(name || '').match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : Number.POSITIVE_INFINITY;
}

export const SORTS = [
  { key: 'name', label: 'Name (A–Z)' },
  { key: 'code', label: 'Code' },
  { key: 'qtyLow', label: 'Quantity (low first)' },
  { key: 'qtyHigh', label: 'Quantity (high first)' },
  { key: 'size', label: 'Size' },
];

export function sortItems(list, how) {
  const a = [...list];
  const byName = (x, y) => String(x.name || '').localeCompare(String(y.name || ''));
  if (how === 'code') a.sort((x, y) => String(x.code || '').localeCompare(String(y.code || '')) || byName(x, y));
  else if (how === 'qtyLow') a.sort((x, y) => totQty(x) - totQty(y) || byName(x, y));
  else if (how === 'qtyHigh') a.sort((x, y) => totQty(y) - totQty(x) || byName(x, y));
  else if (how === 'size') a.sort((x, y) => sizeKey(x.name) - sizeKey(y.name) || byName(x, y));
  else a.sort(byName);
  return a;
}

export const LEVELS = [
  { key: '', label: 'All stock' },
  { key: 'In Stock', label: 'In stock' },
  { key: 'Low Stock', label: 'Low stock' },
  { key: 'Out of Stock', label: 'Out of stock' },
];

export function matchesSearch(item, q) {
  if (!q) return true;
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return (
    String(item.name || '').toLowerCase().includes(s) ||
    String(item.code || '').toLowerCase().includes(s)
  );
}
