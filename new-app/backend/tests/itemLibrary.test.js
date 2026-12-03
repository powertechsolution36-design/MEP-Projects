'use strict';

/**
 * The item library remembers AMOUNTS (owner request, 3 Dec 2026).
 *
 * "when we add item and their amount it should be used again both the item
 * name and amount for new quotation ... record is new a new item or their
 * amount it should automatically be saved under item section and if we put
 * old item with new amount all the old amount and the new amount should be
 * saved to that item and no duplicates."
 *
 * So the rules under test are:
 *   - saving a quotation files its items by itself, no typing anywhere else;
 *   - the same name twice is ONE item, whatever the case or spacing;
 *   - the same pair of rates twice is ONE amount, with both quotations
 *     listed against it;
 *   - a new amount for an item already on file joins the list and the older
 *     amounts stay;
 *   - headings and specifications are wording, not items;
 *   - a line with no price files the name but no amount.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { createDevApp, createDevRepositories } = require('../src/devServer');
const { hashPassword } = require('../src/auth/passwordHasher');

async function harness() {
  const deps = createDevRepositories();
  const { state } = deps.store;
  state.companies.length = 0;
  state.users.length = 0;
  state.companies.push({
    id: 'coA', name: 'Alpha', divisions: ['HVAC', 'Solar', 'MEP'], status: 'Active',
    subscriptionRate: 1, subscriptionCycle: 'Monthly',
    subscriptionStart: new Date('2026-01-01'), subscriptionEnd: new Date('2030-01-01'), since: new Date('2026-01-01'),
  });
  const pw = await hashPassword('pw-123456');
  state.users.push({ id: 'uSales', companyId: 'coA', username: 'sales', name: 'Sales', role: 'sales', passwordHash: pw, active: true });

  const app = createDevApp(deps, { authTokenSecret: 'item-library-test', authTokenExpiry: '1h', port: 0 });
  const server = await new Promise((r) => { const sv = app.listen(0, '127.0.0.1', () => r(sv)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = (await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'sales', password: 'pw-123456' }),
  })).json()).token;

  const get = async (path) => (await (await fetch(base + path, {
    headers: { authorization: `Bearer ${token}` },
  })).json());
  const quote = async (customerName, equipmentItems) => (await (await fetch(`${base}/api/quotations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ division: 'HVAC', customerName, gstPercent: 18, equipmentItems }),
  })).json()).quotation;
  const edit = async (id, body) => (await (await fetch(`${base}/api/quotations/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })).json()).quotation;
  const register = async () => (await get('/api/item-names/register?division=HVAC')).items || [];
  const byName = async (name) => (await register()).find((i) => i.name === name);

  return { server, get, quote, edit, register, byName };
}

const line = (description, supplyRate, installationRate, extra) => ({
  rowType: 'item', description, unit: 'Nos', qty: 1, supplyRate, installationRate, ...(extra || {}),
});

test('an item and its amount are filed by saving the quotation, nothing else', async (t) => {
  const h = await harness();
  t.after(() => h.server.close());

  const q = await h.quote('Alpha', [line('2 TR Ductable AC', 40000, 10000)]);
  const item = await h.byName('2 TR Ductable AC');

  assert.ok(item, 'the item is on the register');
  assert.equal(item.usageCount, 1);
  assert.equal(item.unit, 'Nos');
  assert.equal(item.lastSupplyRate, 40000);
  assert.equal(item.lastInstallationRate, 10000);
  assert.equal(item.rates.length, 1);
  assert.equal(item.rates[0].supplyRate, 40000);
  assert.equal(item.rates[0].installationRate, 10000);
  assert.equal(item.rates[0].quotations[0].quotationNumber, q.quotationNumber);
});

test('the same name again is one item, whatever the case or the spacing', async (t) => {
  const h = await harness();
  t.after(() => h.server.close());

  await h.quote('Alpha', [line('2 TR Ductable AC', 40000, 10000)]);
  await h.quote('Beta', [line('2 tr  DUCTABLE   ac', 40000, 10000)]);

  const all = await h.register();
  assert.equal(all.length, 1, 'one item, not two');
  assert.equal(all[0].usageCount, 2);
});

test('the same amount again is one amount, and both quotations are listed on it', async (t) => {
  const h = await harness();
  t.after(() => h.server.close());

  const q1 = await h.quote('Alpha', [line('2 TR Ductable AC', 40000, 10000)]);
  const q2 = await h.quote('Beta', [line('2 TR Ductable AC', 40000, 10000)]);

  const item = await h.byName('2 TR Ductable AC');
  assert.equal(item.rates.length, 1, 'the amount is not duplicated');
  assert.equal(item.rates[0].count, 2);
  const numbers = item.rates[0].quotations.map((u) => u.quotationNumber);
  assert.deepEqual(numbers, [q2.quotationNumber, q1.quotationNumber], 'newest first');
});

test('an old item at a new amount keeps both amounts, newest first', async (t) => {
  const h = await harness();
  t.after(() => h.server.close());

  const q1 = await h.quote('Alpha', [line('2 TR Ductable AC', 40000, 10000)]);
  const q2 = await h.quote('Beta', [line('2 TR Ductable AC', 44000, 11000)]);

  const item = await h.byName('2 TR Ductable AC');
  assert.equal(item.rates.length, 2);
  assert.equal(item.rates[0].supplyRate, 44000);
  assert.equal(item.rates[0].quotations[0].quotationNumber, q2.quotationNumber);
  assert.equal(item.rates[1].supplyRate, 40000, 'the old amount is still there');
  assert.equal(item.rates[1].quotations[0].quotationNumber, q1.quotationNumber);
  assert.equal(item.lastSupplyRate, 44000, 'the latest is what gets offered first');
  assert.equal(item.lowestAmount, 50000);
  assert.equal(item.highestAmount, 55000);
});

test('the amounts come back on autocomplete, so a new quotation can reuse them', async (t) => {
  const h = await harness();
  t.after(() => h.server.close());

  await h.quote('Alpha', [line('2 TR Ductable AC', 40000, 10000)]);
  await h.quote('Beta', [line('2 TR Ductable AC', 44000, 11000)]);

  const found = (await h.get('/api/item-names/autocomplete?division=HVAC&q=ductable')).items || [];
  assert.equal(found.length, 1);
  assert.equal(found[0].lastSupplyRate, 44000);
  assert.equal(found[0].lastInstallationRate, 11000);
  assert.equal(found[0].rates.length, 2, 'the older amount is offered too');
});

test('a heading or a specification is wording, not an item', async (t) => {
  const h = await harness();
  t.after(() => h.server.close());

  await h.quote('Alpha', [
    { rowType: 'heading', description: 'OUTDOOR UNITS' },
    { rowType: 'spec', description: 'All units to be R-410A.' },
    line('2 TR Ductable AC', 40000, 10000),
  ]);

  const names = (await h.register()).map((i) => i.name);
  assert.deepEqual(names, ['2 TR Ductable AC']);
});

test('a line with no price files the name but no amount', async (t) => {
  const h = await harness();
  t.after(() => h.server.close());

  await h.quote('Alpha', [line('Free sample', 0, 0)]);

  const item = await h.byName('Free sample');
  assert.ok(item, 'the name is still worth keeping');
  assert.deepEqual(item.rates, [], 'but a zero is not a price anybody chose');
  assert.equal(item.lastSupplyRate, 0);
});

test('editing a quotation files the amount it was changed to', async (t) => {
  const h = await harness();
  t.after(() => h.server.close());

  const q = await h.quote('Alpha', [line('2 TR Ductable AC', 40000, 10000)]);
  await h.edit(q.id, { equipmentItems: [line('2 TR Ductable AC', 46000, 12000)] });

  const item = await h.byName('2 TR Ductable AC');
  assert.equal(item.rates.length, 2, 'the amount it was changed to joins the old one');
  assert.equal(item.rates[0].supplyRate, 46000);
  assert.equal(item.rates[0].quotations[0].quotationNumber, q.quotationNumber);
  assert.equal(item.rates[1].supplyRate, 40000);
  assert.equal(item.lastSupplyRate, 46000);
});
