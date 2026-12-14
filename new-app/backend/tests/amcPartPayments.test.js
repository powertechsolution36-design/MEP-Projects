'use strict';

/**
 * Part payments on an AMC (owner request, 14 Dec 2026: "some of the old AMC
 * have part payment I need option to edit and add it").
 *
 * His two decisions, which these tests hold to:
 *   · the parts live on the AMC itself, not in the Payments ledger;
 *   · "the AMC letter is unlocked once AMC is added to AMC/PM list once it
 *     reaches full amount nothing will happen" — so reaching the full
 *     amount flips nothing, and the letter never waited for it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const contractService = require('../src/services/contractService');
const amcDocuments = require('../src/services/amcDocumentService');
const { createEnquiryFakeStore } = require('./enquiryFakes');

const auth = (o) => ({ userId: 'u1', companyId: 'co1', role: 'service_mgr', name: 'Israr', ...o });

const amc = (o) => ({
  id: 'c1', companyId: 'co1', division: 'HVAC', category: 'AMC',
  site: 'Sneh Resort', customer: 'Mr Patil', phone: '8605394494',
  amount: 48000, amcType: 'Quarterly',
  startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'),
  scheduledVisits: [], contacts: [], ...o,
});

const store = (o = {}) => createEnquiryFakeStore({
  companies: [{ id: 'co1', name: 'Cool Breeze', divisions: ['HVAC', 'Solar', 'MEP'] }],
  contracts: [amc()],
  ...o,
});

const parts = (c) => c.payment.parts;

/* ----------------------------------------------------------------- *
 * Adding
 * ----------------------------------------------------------------- */

test('a part payment is recorded with what was paid, when and how', async () => {
  const s = store();
  const c = await contractService.addAmcPartPayment(
    'c1', { amount: 20000, date: '2026-03-10', mode: 'UPI', reference: 'UTR-1', note: 'advance' }, auth(), s
  );
  assert.equal(parts(c).length, 1);
  assert.equal(parts(c)[0].amount, 20000);
  assert.equal(parts(c)[0].mode, 'UPI');
  assert.equal(parts(c)[0].reference, 'UTR-1');
  assert.equal(parts(c)[0].note, 'advance');
  assert.equal(parts(c)[0].recordedByUserId, 'u1', 'who entered it is kept');
});

test('several parts add up, and what is left is worked out for the screen', async () => {
  const s = store();
  await contractService.addAmcPartPayment('c1', { amount: 20000, date: '2026-03-10' }, auth(), s);
  const c = await contractService.addAmcPartPayment('c1', { amount: 12000, date: '2026-06-10' }, auth(), s);
  assert.equal(c.payment.amountPaid, 32000);
  assert.equal(c.payment.balance, 16000);
  assert.equal(new Date(c.payment.paidOn).toISOString().slice(0, 10), '2026-06-10', 'the latest of them');
});

test('an amount that is not a number, or a mode that is not one of ours, is refused', async () => {
  const s = store();
  for (const bad of [{ amount: '' }, { amount: 'lots' }, { amount: -5 }]) {
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(() => contractService.addAmcPartPayment('c1', bad, auth(), s), (e) => e.code === 'VALIDATION_ERROR');
  }
  await assert.rejects(
    () => contractService.addAmcPartPayment('c1', { amount: 100, mode: 'Barter' }, auth(), s),
    (e) => e.code === 'VALIDATION_ERROR'
  );
  await assert.rejects(
    () => contractService.addAmcPartPayment('c1', { amount: 100, date: 'whenever' }, auth(), s),
    (e) => e.code === 'VALIDATION_ERROR'
  );
});

test('only the people who may record AMC money may add one', async () => {
  const s = store();
  await assert.rejects(
    () => contractService.addAmcPartPayment('c1', { amount: 100 }, auth({ role: 'engineer' }), s),
    (e) => e.status === 403
  );
  for (const role of ['admin', 'service_mgr', 'finance']) {
    // eslint-disable-next-line no-await-in-loop
    const c = await contractService.addAmcPartPayment('c1', { amount: 100 }, auth({ role }), s);
    assert.ok(c, role);
  }
});

/* ----------------------------------------------------------------- *
 * Editing and removing
 * ----------------------------------------------------------------- */

test('one entered wrongly can be corrected, and the others are left alone', async () => {
  const s = store();
  await contractService.addAmcPartPayment('c1', { amount: 20000, date: '2026-03-10', reference: 'A' }, auth(), s);
  await contractService.addAmcPartPayment('c1', { amount: 1200, date: '2026-06-10', reference: 'B' }, auth(), s);
  const c = await contractService.editAmcPartPayment(
    'c1', 1, { amount: 12000, date: '2026-06-10', mode: 'Cheque', reference: 'B-fixed' }, auth(), s
  );
  assert.equal(parts(c).length, 2);
  assert.equal(parts(c)[0].reference, 'A', 'the first is untouched');
  assert.equal(parts(c)[1].amount, 12000);
  assert.equal(parts(c)[1].reference, 'B-fixed');
  assert.equal(c.payment.amountPaid, 32000);
});

test('correcting one keeps who first entered it', async () => {
  const s = store();
  await contractService.addAmcPartPayment('c1', { amount: 100 }, auth({ userId: 'uFinance' }), s);
  const c = await contractService.editAmcPartPayment('c1', 0, { amount: 200 }, auth({ userId: 'uAdmin' }), s);
  assert.equal(parts(c)[0].recordedByUserId, 'uFinance');
});

test('one entered by mistake can be removed', async () => {
  const s = store();
  await contractService.addAmcPartPayment('c1', { amount: 20000 }, auth(), s);
  await contractService.addAmcPartPayment('c1', { amount: 999 }, auth(), s);
  const c = await contractService.removeAmcPartPayment('c1', 1, auth(), s);
  assert.equal(parts(c).length, 1);
  assert.equal(c.payment.amountPaid, 20000);
});

test('a part that is not there is said so, rather than silently doing nothing', async () => {
  const s = store();
  await contractService.addAmcPartPayment('c1', { amount: 100 }, auth(), s);
  for (const i of [1, -1, 'x']) {
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(() => contractService.removeAmcPartPayment('c1', i, auth(), s), (e) => e.status === 404);
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(() => contractService.editAmcPartPayment('c1', i, { amount: 1 }, auth(), s), (e) => e.status === 404);
  }
});

/* ----------------------------------------------------------------- *
 * What it does NOT do
 * ----------------------------------------------------------------- */

test('paying the lot in parts flips nothing — the owner’s decision', async () => {
  const s = store();
  await contractService.addAmcPartPayment('c1', { amount: 48000 }, auth(), s);
  const c = await contractService.getContract('c1', auth(), s);
  assert.equal(c.payment.amountPaid, 48000);
  assert.equal(c.payment.balance, 0);
  assert.equal(c.payment.status, 'Pending', 'the mark is not flipped by the arithmetic');
});

test('an AMC already marked paid the old way reads exactly as it did', async () => {
  const s = store();
  await contractService.markAmcPaid('c1', { amountPaid: 48000, mode: 'UPI', reference: 'UTR9' }, auth(), s);
  const c = await contractService.getContract('c1', auth(), s);
  assert.equal(c.payment.status, 'Paid');
  assert.equal(c.payment.amountPaid, 48000);
  assert.deepEqual(c.payment.parts, [], 'no parts, and none invented');
  assert.equal(c.payment.balance, 0);
});

test('a part payment on top of an old lump sum does not lose the lump', async () => {
  // The parts become the record once there are any, which is the honest
  // reading: somebody is now entering what was really paid, piece by piece.
  const s = store();
  await contractService.markAmcPaid('c1', { amountPaid: 48000, mode: 'UPI' }, auth(), s);
  const c = await contractService.addAmcPartPayment('c1', { amount: 20000, date: '2026-03-10' }, auth(), s);
  assert.equal(c.payment.status, 'Paid', 'the old mark is still there, untouched');
  assert.equal(c.payment.amountPaid, 20000, 'but the figure now comes from the parts');
  assert.equal(c.payment.reference, '', 'and the old single-payment fields are left as they were');
});

test('the AMC letter is there whether or not anything has been paid', async () => {
  const s = store();
  const unpaid = await amcDocuments.getLetterLink('co1', 'c1', auth(), s);
  assert.match(unpaid.letterToken, /^[a-f0-9]{48}$/);
  await contractService.addAmcPartPayment('c1', { amount: 48000 }, auth(), s);
  const after = await amcDocuments.getLetterLink('co1', 'c1', auth(), s);
  assert.equal(after.letterToken, unpaid.letterToken, 'paying in full changes nothing about it');
});
