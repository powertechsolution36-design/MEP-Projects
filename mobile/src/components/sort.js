/*
 * One sort control, the same on every list in the app.
 *
 * Owner, 8 Dec 2026: "add sort everywhere in the mobile app."
 *
 * The website got this on 23 Nov 2026 -- "add Sort according to A-z or
 * Z-A, new latest or old", and "if I use sort, keep the sort permanent
 * till I change it to other sort". Those four orders are the base here
 * too, so the phone and the website agree, with two extra orders on the
 * lists where he asked for them: biggest money first where a row carries
 * an amount, and most overdue first where a row carries a due date.
 *
 * A list keeps its own natural order until somebody chooses otherwise.
 * Several of these lists are deliberately newest-first or due-first
 * already, and quietly re-sorting them on open would take that away.
 *
 * Sorting happens here, on rows the screen already has: it costs no
 * request, and it never changes WHICH rows are shown, only their order.
 */
import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/* The four the website has, in the same words. */
export const BASE_MODES = [
  ['', 'Default order'],
  ['az', 'Name A – Z'],
  ['za', 'Name Z – A'],
  ['new', 'Newest first'],
  ['old', 'Oldest first'],
];

/* The extras, added to a list only when its rows carry the figure. */
export const MONEY_MODES = [
  ['high', 'Biggest value first'],
  ['low', 'Smallest value first'],
];
/* Earliest due date first puts the most overdue at the top and, once
   the overdue ones are past, the soonest; the other way round is the
   furthest-away first. Two orders, not three -- "most overdue" and
   "due soonest" are the same list read from the same end. */
export const DUE_MODES = [
  ['late', 'Most overdue first'],
  ['far', 'Furthest away first'],
];

/**
 * The orders one list offers.
 *   money  true when its rows carry an amount
 *   due    true when its rows carry a date something is due on
 */
export function modesFor({ money = false, due = false } = {}) {
  return [...BASE_MODES, ...(money ? MONEY_MODES : []), ...(due ? DUE_MODES : [])];
}

export function labelOf(modes, value) {
  const hit = modes.find(([mode]) => mode === value);
  return hit ? hit[1] : 'Default order';
}

/**
 * The chosen order, remembered per list until it is changed -- the same
 * promise the website makes. It is a convenience, not a record: if the
 * phone's storage will not answer, the list simply opens in its default
 * order, so every read and write is wrapped.
 */
/**
 * The same remembering, for a list that already had orders of its own.
 * The stock list is the one: name, code, quantity and size say more
 * about stock than A-Z and Newest do, so it keeps them and only gains
 * the memory.
 */
export function useRememberedSort(key, fallback = '') {
  const storageKey = `mep_sort_${key}`;
  const [value, setValue] = useState(fallback);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(storageKey);
        if (alive && saved) setValue(saved);
      } catch {
        /* opens on the fallback order */
      }
    })();
    return () => { alive = false; };
  }, [storageKey]);

  return [value, (next) => {
    setValue(next);
    AsyncStorage.setItem(storageKey, next || '').catch(() => {});
  }];
}

export function useSort(key, modes = BASE_MODES) {
  const storageKey = `mep_sort_${key}`;
  const [value, setValue] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(storageKey);
        if (alive && modes.some(([mode]) => mode === saved)) setValue(saved);
      } catch {
        /* opens on the default order; nothing else depends on this */
      }
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const choose = (next) => {
    setValue(next || '');
    AsyncStorage.setItem(storageKey, next || '').catch(() => {});
  };

  return [value, choose];
}

/* ---------------------------------------------------------------- */

const text = (v) => String(v === undefined || v === null ? '' : v).trim().toLowerCase();

function timeOf(raw) {
  if (!raw) return null;
  const t = new Date(raw).getTime();
  return Number.isNaN(t) ? null : t;
}

function numberOf(raw) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/* A row missing the thing being sorted on goes to the END, whichever
   way round the order is, so a blank never leads the list. */
function compareBy(read, dir) {
  return (a, b) => {
    const x = read(a);
    const y = read(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    if (typeof x === 'string') {
      if (!x && !y) return 0;
      if (!x) return 1;
      if (!y) return -1;
      return dir * x.localeCompare(y);
    }
    return dir * (x - y);
  };
}

/**
 * Put rows in the chosen order. The array is copied, never sorted in
 * place.
 *
 *   name   what the list calls a row -- a client's firm, a project's
 *          name, an item's description
 *   date   what "newest" means for it; falls back to createdAt
 *   money  the amount "biggest value" refers to
 *   due    the date "most overdue" refers to
 */
export function sortRows(rows, mode, { name, date, money, due } = {}) {
  const list = Array.isArray(rows) ? [...rows] : [];
  if (!mode) return list;

  const nameOf = (r) => text(name ? name(r) : r && r.name);
  const dateOf = (r) => timeOf((date ? date(r) : null) || (r && (r.createdAt || r.updatedAt)));
  const moneyOf = (r) => (money ? numberOf(money(r)) : null);
  const dueOf = (r) => timeOf(due ? due(r) : null);

  switch (mode) {
    case 'az': return list.sort(compareBy(nameOf, 1));
    case 'za': return list.sort(compareBy(nameOf, -1));
    case 'new': return list.sort(compareBy(dateOf, -1));
    case 'old': return list.sort(compareBy(dateOf, 1));
    case 'high': return list.sort(compareBy(moneyOf, -1));
    case 'low': return list.sort(compareBy(moneyOf, 1));
    case 'late': return list.sort(compareBy(dueOf, 1));   // earliest due date leads
    case 'far': return list.sort(compareBy(dueOf, -1));
    default: return list;
  }
}
