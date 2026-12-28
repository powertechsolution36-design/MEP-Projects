'use strict';

/**
 * Installation rates on a preset come from the last quotation that used
 * the item (owner request, 28 Dec 2026: "keep all installation amount pre
 * filled, reference the amount that was used for previous quotation").
 *
 * A preset carries the rates it was written with. What a job costs to
 * install moves; what the item was last quoted at is the better guide. The
 * supply rates are NOT touched — the owner settled on 14 Dec 2026 that the
 * accessories' supply rates "are fixed and are not going to change".
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { withLastInstallRates, lastInstallRatesByName } = require('../src/services/itemNameService');

const line = (description, supplyRate, installationRate) =>
  ({ rowType: 'item', description, unit: 'Nos', qty: 0, supplyRate, installationRate });

test('an item quoted before takes its last installation rate', () => {
  const byName = new Map([['copper piping', 220]]);
  const [row] = withLastInstallRates([line('Copper Piping', 550, 150)], byName);
  assert.equal(row.installationRate, 220, 'what it was last quoted at');
  assert.equal(row.supplyRate, 550, 'the supply rate is the preset’s, untouched');
});

test('an item never quoted keeps the preset’s own rate', () => {
  const [row] = withLastInstallRates([line('Jet Nozzle', 2000, 250)], new Map([['copper piping', 220]]));
  assert.equal(row.installationRate, 250);
});

test('spacing and capitals do not decide whether a rate is found', () => {
  const byName = new Map([['copper piping', 220]]);
  const [row] = withLastInstallRates([line('  COPPER   Piping ', 550, 150)], byName);
  assert.equal(row.installationRate, 220);
});

test('headings and spec lines, which have no description to match, pass through', () => {
  const rows = withLastInstallRates(
    [{ rowType: 'heading', description: '' }, null, line('Copper Piping', 550, 150)],
    new Map([['copper piping', 220]])
  );
  assert.equal(rows[0].rowType, 'heading');
  assert.equal(rows[1], null);
  assert.equal(rows[2].installationRate, 220);
});

test('with nothing in the library the preset is handed back unchanged', () => {
  const lines = [line('Copper Piping', 550, 150)];
  assert.equal(withLastInstallRates(lines, new Map()), lines);
  assert.equal(withLastInstallRates(lines, null), lines);
});

test('the rows are copied, not edited — a preset is shared by every company', () => {
  const lines = [line('Copper Piping', 550, 150)];
  const out = withLastInstallRates(lines, new Map([['copper piping', 220]]));
  assert.equal(lines[0].installationRate, 150, 'the original is untouched');
  assert.notEqual(out[0], lines[0]);
});

/* ----------------------------------------------------------------- *
 * Reading the library
 * ----------------------------------------------------------------- */

const repo = (items) => ({ itemNameRepo: { listByCompanyDivision: async () => items } });

test('only rates actually quoted are offered — a zero is not a rate', async () => {
  const got = await lastInstallRatesByName('co1', 'HVAC', repo([
    { name: 'Copper Piping', lastInstallationRate: 220 },
    { name: 'Drain Piping', lastInstallationRate: 0 },
    { name: 'Insulation' },
  ]));
  assert.equal(got.get('copper piping'), 220);
  assert.equal(got.has('drain piping'), false, 'nothing quoted is not the same as quoted at nothing');
  assert.equal(got.has('insulation'), false);
});

test('a library that cannot be read leaves the presets alone', async () => {
  const got = await lastInstallRatesByName('co1', 'HVAC', {});
  assert.equal(got.size, 0);
});
