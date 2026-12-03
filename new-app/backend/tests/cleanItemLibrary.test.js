'use strict';

/**
 * Taking the document wording out of the item library.
 *
 * Until 3 Dec 2026 every row with a description went into the library, so
 * the headings and the specification paragraphs went in beside the real
 * items. These tests hold the removal to exactly what is provably wording
 * and provably unpriced — nothing is removed because it merely looks like
 * a heading.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { planCleanup, runCleanup } = require('../scripts/clean-item-library');

const CO = '507f1f77bcf86cd799439011';

const q = (number, lines, division = 'HVAC') => ({
  _id: `q-${number}`, companyId: CO, division, quotationNumber: number,
  date: new Date('2026-11-01'), equipmentItems: lines, accessoriesItems: [],
});
const item = (desc, s, i) => ({ rowType: 'item', description: desc, unit: 'Nos', qty: 1, supplyRate: s, installationRate: i });
const heading = (desc) => ({ rowType: 'heading', description: desc });
const spec = (desc) => ({ rowType: 'spec', description: desc });

const row = (id, name, extra) => ({
  _id: id, companyId: CO, division: 'HVAC', name, normalizedName: name.toLowerCase().trim().replace(/\s+/g, ' '),
  ...(extra || {}),
});

function fakeCollection(docs) {
  const rows = docs.map((d) => ({ ...d }));
  return {
    rows,
    find() { return { toArray: async () => rows.map((r) => ({ ...r })) }; },
    async deleteOne(filter) {
      const at = rows.findIndex((r) => String(r._id) === String(filter._id));
      if (at !== -1) rows.splice(at, 1);
    },
  };
}

test('a heading that was never a priced line is wording, and goes', () => {
  const { remove, keep } = planCleanup(
    [q('QTN-0001', [heading('OUTDOOR UNITS'), item('2 TR Ductable AC', 40000, 10000)])],
    [row('i1', 'OUTDOOR UNITS'), row('i2', '2 TR Ductable AC')],
  );
  assert.deepEqual(remove.map((r) => r.name), ['OUTDOOR UNITS']);
  assert.deepEqual(keep.map((r) => r.name), ['2 TR Ductable AC']);
});

test('a specification paragraph goes the same way', () => {
  const { remove } = planCleanup(
    [q('QTN-0001', [spec('Supply of VRF Outdoor machines for air conditioning system…')])],
    [row('i1', 'Supply of VRF Outdoor machines for air conditioning system…')],
  );
  assert.equal(remove.length, 1);
});

test('a name used as a heading on one quotation but PRICED on another stays', () => {
  const { remove, keep } = planCleanup(
    [
      q('QTN-0001', [heading('Canvas Connection')]),
      q('QTN-0002', [item('Canvas Connection', 2800, 250)]),
    ],
    [row('i1', 'Canvas Connection')],
  );
  assert.equal(remove.length, 0, 'it earns its place by having been priced');
  assert.equal(keep.length, 1);
});

test('an item on no quotation at all is left alone, not guessed at', () => {
  const { remove, keep } = planCleanup(
    [q('QTN-0001', [item('2 TR Ductable AC', 40000, 10000)])],
    [row('i1', 'Typed once, never quoted'), row('i2', '2 TR Ductable AC')],
  );
  assert.equal(remove.length, 0);
  assert.equal(keep.length, 2, 'somebody may have meant to type it');
});

test('the same wording in another division is matched per division', () => {
  const hvacOnly = planCleanup(
    [q('QTN-0001', [heading('OUTDOOR UNITS')], 'HVAC')],
    [row('i1', 'OUTDOOR UNITS'), { ...row('i2', 'OUTDOOR UNITS'), division: 'Solar' }],
  );
  assert.deepEqual(hvacOnly.remove.map((r) => r.division), ['HVAC']);
  assert.equal(hvacOnly.keep.length, 1, 'the Solar one is not touched by an HVAC quotation');
});

test('a dry run deletes nothing; --apply deletes exactly the wording', async () => {
  const quotations = fakeCollection([q('QTN-0001', [heading('OUTDOOR UNITS'), item('2 TR Ductable AC', 40000, 10000)])]);
  const items = fakeCollection([row('i1', 'OUTDOOR UNITS'), row('i2', '2 TR Ductable AC', { rates: [{ supplyRate: 40000, installationRate: 10000 }] })]);

  const dry = await runCleanup({ quotations, itemnames: items, apply: false });
  assert.equal(dry.removed, 1);
  assert.equal(items.rows.length, 2, 'a dry run removes nothing');

  const wet = await runCleanup({ quotations, itemnames: items, apply: true });
  assert.equal(wet.removed, 1);
  assert.deepEqual(items.rows.map((r) => r.name), ['2 TR Ductable AC']);
});

test('running it a second time finds nothing left to do', async () => {
  const quotations = fakeCollection([q('QTN-0001', [heading('OUTDOOR UNITS'), item('2 TR Ductable AC', 40000, 10000)])]);
  const items = fakeCollection([row('i1', 'OUTDOOR UNITS'), row('i2', '2 TR Ductable AC')]);

  await runCleanup({ quotations, itemnames: items, apply: true });
  const again = await runCleanup({ quotations, itemnames: items, apply: true });
  assert.equal(again.removed, 0);
  assert.equal(items.rows.length, 1);
});
