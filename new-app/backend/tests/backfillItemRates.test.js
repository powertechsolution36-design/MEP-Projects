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
