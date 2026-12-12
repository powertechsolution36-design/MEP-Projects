import { useState } from 'react';

/**
 * One sort control, the same on every register.
 *
 * Owner request (23 Nov 2026): "add Sort according to A-z or Z-A, new
 * latest or old — keep this on right side as a drop down."
 *
 * The four he asked for and no more. Sorting is done here, on the rows the
 * screen already has, so it costs no request and it never changes which
 * rows are shown — only their order. A list keeps its own natural order
 * until somebody chooses otherwise: several of these registers are
 * deliberately newest-first or due-first already, and quietly re-sorting
 * them on load would take that away.
 */
export const SORT_MODES = [
  ['', 'Default order'],
  ['az', 'Name A – Z'],
  ['za', 'Name Z – A'],
  ['new', 'Newest first'],
  ['old', 'Oldest first'],
];

/*
 * Owner request (9 Dec 2026): "in sort add division also."
 *
 * Offered on a register whose rows carry a division, which turns out to
 * be every register that has this control. It is a fifth order, not a
 * filter: the rows all stay, they are grouped.
 */
export const DIVISION_MODE = ['div', 'Division'];

/*
 * Owner request (12 Dec 2026): "I should know from where this AMC record
 * came." Only the AMC / PM list carries a source, so only that register
 * asks for this mode.
 */
export const SOURCE_MODE = ['src', 'Where it came from'];

export function modesFor({ division = false, source = false } = {}) {
  return [
    ...SORT_MODES,
    ...(division ? [DIVISION_MODE] : []),
    ...(source ? [SOURCE_MODE] : []),
  ];
}

/*
 * The company's own order, the one the header chips and the whole app
 * use -- not alphabetical, which would put MEP second. Anything else a
 * row carries (an enquiry's "AMC" segment, a stock item's "Common")
 * follows those three, alphabetically among themselves, and a row with
 * no division at all sorts last rather than first.
 */
const DIVISION_ORDER = ['hvac', 'solar', 'mep'];

/**
 * A record that carries SEVERAL divisions -- a client works across them
 * -- is sorted by the first one in the company's order, so a client in
 * Solar and HVAC files under HVAC rather than under whichever happened
 * to be ticked first.
 */
export function divisionOf(list) {
  const all = (Array.isArray(list) ? list : [list]).filter(Boolean).map(String);
  if (!all.length) return '';
  const ranked = all.slice().sort((a, b) => {
    const x = DIVISION_ORDER.indexOf(a.trim().toLowerCase());
    const y = DIVISION_ORDER.indexOf(b.trim().toLowerCase());
    return (x < 0 ? DIVISION_ORDER.length : x) - (y < 0 ? DIVISION_ORDER.length : y);
  });
  return ranked[0];
}

function divisionRank(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (!v) return null;
  const i = DIVISION_ORDER.indexOf(v);
  return i >= 0 ? [i, ''] : [DIVISION_ORDER.length, v];
}

/**
 * The chosen order, remembered.
 *
 * Owner request (23 Nov 2026): "if I use sort, keep the sort permanent
 * till I change it to other sort." So the choice outlives the page: it is
 * kept per register, in this browser, and read back when the screen opens
 * again — until he picks something else, Default order included.
 *
 * It is a convenience, not a record: a browser with storage blocked, or a
 * private window, simply opens on the default order, which is why every
 * read and write here is wrapped. Nothing else depends on it.
 */
export function useSort(key, modes = SORT_MODES) {
  const storageKey = `mep_sort_${key}`;
  const [value, setValue] = useState(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return modes.some(([mode]) => mode === saved) ? saved : '';
    } catch {
      return '';
    }
  });
  const choose = (next) => {
    setValue(next);
    try {
      window.localStorage.setItem(storageKey, next || '');
    } catch {
      /* the screen still sorts; it just will not remember next time */
    }
  };
  return [value, choose];
}

export default function SortSelect({ value, onChange, label = 'Sort', modes = SORT_MODES }) {
  return (
    <label className="sort-select">
      <span className="sort-select-label">{label}</span>
      <select value={value || ''} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {modes.map(([mode, text]) => <option key={mode} value={mode}>{text}</option>)}
      </select>
    </label>
  );
}

/**
 * Put rows in the chosen order.
 *
 * `name` reads whatever the register calls a row — a client's firm, a
 * project's name, a lead's site — and `date` reads what "new" means for
 * it, falling back to when the record was created. A row missing either
 * sorts to the end rather than to the top, so a blank name never leads the
 * list. The array is copied, never sorted in place.
 */
export function sortRows(rows, mode, { name, date, division, source } = {}) {
  const list = Array.isArray(rows) ? [...rows] : [];
  if (!mode) return list;

  const nameOf = (r) => String((name ? name(r) : r && r.name) || '').trim().toLowerCase();
  const timeOf = (r) => {
    const raw = (date ? date(r) : null) || (r && (r.createdAt || r.updatedAt)) || null;
    const t = raw ? new Date(raw).getTime() : NaN;
    return Number.isNaN(t) ? null : t;
  };

  if (mode === 'az' || mode === 'za') {
    const dir = mode === 'az' ? 1 : -1;
    return list.sort((a, b) => {
      const x = nameOf(a);
      const y = nameOf(b);
      if (!x && !y) return 0;
      if (!x) return 1;   // nameless rows go last, whichever way round it is
      if (!y) return -1;
      return dir * x.localeCompare(y);
    });
  }

  /* The records a project raised, then the ones somebody typed in, each
     group A – Z inside itself. A row with no source at all sorts last. */
  if (mode === 'src') {
    const srcOf = (r) => String((source ? source(r) : r && r.source) || '').trim().toLowerCase();
    return list.sort((a, b) => {
      const x = srcOf(a);
      const y = srcOf(b);
      if (!x && !y) return nameOf(a).localeCompare(nameOf(b));
      if (!x) return 1;
      if (!y) return -1;
      return x.localeCompare(y) || nameOf(a).localeCompare(nameOf(b));
    });
  }

  if (mode === 'div') {
    const rankOf = (r) => divisionRank(division ? division(r) : r && r.division);
    return list.sort((a, b) => {
      const x = rankOf(a);
      const y = rankOf(b);
      if (x === null && y === null) return nameOf(a).localeCompare(nameOf(b));
      if (x === null) return 1;   // no division: last, whichever way round
      if (y === null) return -1;
      // Inside one division the rows read A – Z, so the grouping is
      // stable and two runs of the same list come out the same.
      return (x[0] - y[0]) || x[1].localeCompare(y[1]) || nameOf(a).localeCompare(nameOf(b));
    });
  }

  const dir = mode === 'new' ? -1 : 1;
  return list.sort((a, b) => {
    const x = timeOf(a);
    const y = timeOf(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return dir * (x - y);
  });
}
