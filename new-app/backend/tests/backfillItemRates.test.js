'use strict';

/**
 * Filling the item library's amounts from the quotations already written
 * (owner, 3 Dec 2026: "in item the Item are show but not the amount and i
 * want both supply rate and install rates saved use old quotation in the
 * app to fill supply and install rates").
 *
 * Only the planning is tested here, which is the part that decides what
 * every item's history should be. It is pure: quotations in, a plan out,
 * no database.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { planFromQuotations, keepUnaccounted } = require('../scripts/backfill-item-rates');

const CO = '507f1f77bcf86cd799439011';

const quotation = (number, date, items, extra) => ({
  _id: `q-${number}`,
  companyId: CO,
  division: 'HVAC',
  quotationNumber: number,
  customerName: `Customer ${number}`,
  date: new Date(date),
  equipmentItems: items,
  accessoriesItems: [],
  ...(extra || {}),
});

const line = (description, supplyRate, installationRate, extra) => ({
  rowType: 'item', description, unit: 'Nos', qty: 1, supplyRate, installationRate, ...(extra || {}),
});

const only = (plan) => [...plan.values()][0];

test('an amount is taken from the quotation that used it', () => {
  const plan = planFromQuotations([
    quotation('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]),
  ]);
  assert.equal(plan.size, 1);
  const item = only(plan);
  assert.equal(item.name, '2 TR Ductable AC');
  assert.equal(item.rates.length, 1);
  assert.equal(item.rates[0].supplyRate, 40000);
  assert.equal(item.rates[0].installationRate, 10000);
  assert.equal(item.rates[0].quotations[0].quotationNumber, 'QTN-0001');
});

test('the newest amount ends up first, however the quotations are ordered', () => {
  const older = quotation('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]);
  const newer = quotation('QTN-0002', '2026-12-01', [line('2 TR Ductable AC', 44000, 11000)]);
  for (const order of [[older, newer], [newer, older]]) {
    const item = only(planFromQuotations(order));
    assert.equal(item.rates.length, 2);
    assert.equal(item.rates[0].supplyRate, 44000, 'newest first');
    assert.equal(item.rates[1].supplyRate, 40000, 'and the old one is kept');
  }
});

test('the same name is one item and the same amount is one amount', () => {
  const plan = planFromQuotations([
    quotation('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]),
    quotation('QTN-0002', '2026-11-02', [line('2 tr  DUCTABLE   ac', 40000, 10000)]),
  ]);
  assert.equal(plan.size, 1, 'one item');
  const item = only(plan);
  assert.equal(item.rates.length, 1, 'one amount');
  assert.equal(item.rates[0].count, 2);
  assert.deepEqual(
    item.rates[0].quotations.map((u) => u.quotationNumber),
    ['QTN-0002', 'QTN-0001'],
  );
});

test('headings, specifications and unpriced lines give no amount', () => {
  const plan = planFromQuotations([
    quotation('QTN-0001', '2026-11-01', [
      { rowType: 'heading', description: 'OUTDOOR UNITS' },
      { rowType: 'spec', description: 'All units R-410A.' },
      line('Free sample', 0, 0),
      line('2 TR Ductable AC', 40000, 10000),
    ]),
  ]);
  assert.deepEqual([...plan.values()].map((i) => i.name), ['2 TR Ductable AC']);
});

test('accessories are read as well as equipment', () => {
  const plan = planFromQuotations([
    quotation('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)], {
      accessoriesItems: [line('Copper piping', 400, 100, { unit: 'Rmt' })],
    }),
  ]);
  assert.equal(plan.size, 2);
  const piping = [...plan.values()].find((i) => i.name === 'Copper piping');
  assert.equal(piping.unit, 'Rmt');
  assert.equal(piping.rates[0].supplyRate, 400);
});

test('a quotation with no company or no division is skipped, not guessed at', () => {
  const plan = planFromQuotations([
    { ...quotation('QTN-0001', '2026-11-01', [line('A', 100, 0)]), companyId: '' },
    { ...quotation('QTN-0002', '2026-11-01', [line('B', 100, 0)]), division: '' },
    quotation('QTN-0003', '2026-11-01', [line('C', 100, 0)]),
  ]);
  assert.deepEqual([...plan.values()].map((i) => i.name), ['C']);
});

test('running it again writes the same history, and keeps an amount it cannot account for', () => {
  const quotations = [
    quotation('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]),
    quotation('QTN-0002', '2026-12-01', [line('2 TR Ductable AC', 44000, 11000)]),
  ];
  const first = only(planFromQuotations(quotations)).rates;
  const second = only(planFromQuotations(quotations)).rates;
  assert.deepEqual(
    second.map((r) => [r.supplyRate, r.installationRate]),
    first.map((r) => [r.supplyRate, r.installationRate]),
    'a rerun is not cumulative',
  );

  /* One the live app filed since the last run. */
  const live = [{ supplyRate: 50000, installationRate: 12000, count: 1, quotations: [] }];
  const merged = keepUnaccounted([...live, ...first], second);
  assert.equal(merged.length, 3);
  assert.equal(merged[2].supplyRate, 50000, 'kept, at the back');
});

/* ------------------------------------------------------------------ *
 * The write path, run for real against collections that behave like    *
 * Mongo's. The quotations below are shaped exactly as the server       *
 * stores them -- calculateLineTotals puts supplyAmount, totalAmount,   *
 * sNo and the rest on every line beside the rates -- so this is not a  *
 * tidied-up version of the data the script will actually meet.         *
 * ------------------------------------------------------------------ */

const { runBackfill } = require('../scripts/backfill-item-rates');
const { calculateLineTotals } = require('../src/services/quotationService');

function fakeCollection(docs) {
  const rows = docs.map((d) => ({ ...d }));
  return {
    rows,
    find() { return { toArray: async () => rows.map((r) => ({ ...r })) }; },
    async insertOne(doc) { rows.push({ _id: `new-${rows.length + 1}`, ...doc }); },
    async updateOne(filter, update) {
      const hit = rows.find((r) => String(r._id) === String(filter._id));
      if (hit) Object.assign(hit, update.$set);
    },
  };
}

/** A quotation as the server stores one, line totals and all. */
const stored = (number, date, equipment, accessories) => ({
  _id: `q-${number}`,
  companyId: CO,
  division: 'HVAC',
  quotationNumber: number,
  customerName: `Customer ${number}`,
  date: new Date(date),
  equipmentItems: calculateLineTotals(equipment || [], 'HVAC'),
  accessoriesItems: calculateLineTotals(accessories || [], 'HVAC'),
});

/** An item as the library held one BEFORE amounts were kept: no rates. */
const oldItem = (id, name, normalized, extra) => ({
  _id: id,
  companyId: CO,
  division: 'HVAC',
  name,
  normalizedName: normalized,
  defaultSection: '',
  unit: '',
  usageCount: 1,
  lastUsedAt: new Date('2026-11-01'),
  ...(extra || {}),
});

test('a dry run writes nothing at all', async () => {
  const quotations = fakeCollection([
    stored('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]),
  ]);
  const items = fakeCollection([oldItem('i1', '2 TR Ductable AC', '2 tr ductable ac')]);

  const out = await runBackfill({ quotations, itemnames: items, apply: false });

  assert.equal(out.written, 1, 'it found work');
  assert.equal(items.rows[0].rates, undefined, 'and wrote none of it');
  assert.equal(items.rows[0].lastSupplyRate, undefined);
});

test('--apply fills an existing item from the quotations, section and all', async () => {
  const quotations = fakeCollection([
    stored('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]),
    stored('QTN-0002', '2026-12-01', [line('2 TR Ductable AC', 44000, 11000)]),
  ]);
  const items = fakeCollection([oldItem('i1', '2 TR Ductable AC', '2 tr ductable ac')]);

  const out = await runBackfill({ quotations, itemnames: items, apply: true });
  assert.equal(out.written, 1);

  const item = items.rows[0];
  assert.equal(item.rates.length, 2, 'both amounts');
  assert.equal(item.rates[0].supplyRate, 44000, 'newest first');
  assert.equal(item.rates[0].installationRate, 11000);
  assert.equal(item.rates[1].supplyRate, 40000);
  assert.equal(item.lastSupplyRate, 44000, 'what a new quotation will fill in');
  assert.equal(item.lastInstallationRate, 11000);
  assert.equal(item.unit, 'Nos');
  assert.equal(item.defaultSection, 'Equipment');
  assert.equal(item.name, '2 TR Ductable AC', 'the name is never rewritten');
  assert.equal(item.usageCount, 1, 'nor the count');
});

test('an accessory is filed as an accessory', async () => {
  const quotations = fakeCollection([
    stored('QTN-0001', '2026-11-01',
      [line('2 TR Ductable AC', 40000, 10000)],
      [line('Copper piping', 400, 100, { unit: 'Rmt' })]),
  ]);
  const items = fakeCollection([]);

  await runBackfill({ quotations, itemnames: items, apply: true });

  const piping = items.rows.find((r) => r.name === 'Copper piping');
  const ac = items.rows.find((r) => r.name === '2 TR Ductable AC');
  assert.equal(piping.defaultSection, 'Accessories');
  assert.equal(ac.defaultSection, 'Equipment');
  assert.equal(piping.unit, 'Rmt');
  assert.equal(piping.rates[0].supplyRate, 400);
});

test('an item named on a quotation but missing from the library is created', async () => {
  const quotations = fakeCollection([
    stored('QTN-0001', '2026-11-01', [line('Gone missing', 1000, 200)]),
  ]);
  const items = fakeCollection([]);

  const out = await runBackfill({ quotations, itemnames: items, apply: true, newId: (v) => v });
  assert.equal(out.created, 1);
  assert.equal(items.rows.length, 1);
  assert.equal(items.rows[0].normalizedName, 'gone missing');
  assert.equal(items.rows[0].lastSupplyRate, 1000);
});

test('an item on no quotation is reported and left completely alone', async () => {
  const quotations = fakeCollection([
    stored('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]),
  ]);
  const items = fakeCollection([
    oldItem('i1', '2 TR Ductable AC', '2 tr ductable ac'),
    oldItem('i2', 'Typed once, never quoted', 'typed once, never quoted'),
  ]);

  const out = await runBackfill({ quotations, itemnames: items, apply: true });
  assert.equal(out.untouched, 1);
  const orphan = items.rows.find((r) => r._id === 'i2');
  assert.equal(orphan.rates, undefined, 'nothing invented for it');
  assert.equal(orphan.lastSupplyRate, undefined);
});

test('a second --apply run changes nothing and reports so', async () => {
  const quotations = fakeCollection([
    stored('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]),
    stored('QTN-0002', '2026-12-01', [line('2 TR Ductable AC', 44000, 11000)]),
  ]);
  const items = fakeCollection([oldItem('i1', '2 TR Ductable AC', '2 tr ductable ac')]);

  await runBackfill({ quotations, itemnames: items, apply: true });
  const after = JSON.stringify(items.rows);
  const again = await runBackfill({ quotations, itemnames: items, apply: true });

  assert.equal(again.written, 0);
  assert.equal(again.unchanged, 1);
  assert.equal(JSON.stringify(items.rows), after, 'byte for byte the same');
});

test('an amount the live app filed since the last run survives a rerun', async () => {
  const quotations = fakeCollection([
    stored('QTN-0001', '2026-11-01', [line('2 TR Ductable AC', 40000, 10000)]),
  ]);
  const items = fakeCollection([oldItem('i1', '2 TR Ductable AC', '2 tr ductable ac', {
    rates: [{ supplyRate: 60000, installationRate: 15000, count: 1, quotations: [] }],
    lastSupplyRate: 60000,
    lastInstallationRate: 15000,
  })]);

  await runBackfill({ quotations, itemnames: items, apply: true });

  const kept = items.rows[0].rates.map((r) => r.supplyRate);
  assert.ok(kept.includes(60000), 'the live amount is still there');
  assert.ok(kept.includes(40000), 'and the one from the quotation joined it');
});

test('headings, specifications and free lines put nothing in the library', async () => {
  const quotations = fakeCollection([
    stored('QTN-0001', '2026-11-01', [
      { rowType: 'heading', description: 'OUTDOOR UNITS' },
      { rowType: 'spec', description: 'All units R-410A.' },
      line('Free sample', 0, 0),
      line('2 TR Ductable AC', 40000, 10000),
    ]),
  ]);
  const items = fakeCollection([]);

  await runBackfill({ quotations, itemnames: items, apply: true });
  assert.deepEqual(items.rows.map((r) => r.name), ['2 TR Ductable AC']);
});
