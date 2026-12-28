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

/* ----------------------------------------------------------------- *
 * Setting the plan on an AMC that already exists
 * ----------------------------------------------------------------- */

const withVisits = (n) => ({
  scheduledVisits: Array.from({ length: n }, (_, i) => ({ month: `2026-0${i + 1}`, completedDate: null })),
});

const pendingFor = async (s, id) =>
  (await s.paymentRepo.listByContract('co1', id)).sort((a, b) => a.amcInstalmentIndex - b.amcInstalmentIndex);

test('an old AMC can be told when its money is collected', async () => {
  // Owner, 14 Dec 2026, looking at an existing cover: "also need option
  // that is this payment on every service or 2 service."
  const s = store({ contracts: [amc(withVisits(4))] });
  const c = await contractService.setAmcPaymentPlan('c1', { mode: 'each', instalmentAmounts: [12000] }, auth(), s);
  assert.equal(c.amcPaymentPlan.mode, 'each');
  assert.deepEqual(c.amcPaymentPlan.instalmentAmounts, [12000]);
});

test('the two amounts of a 2-service plan are kept apart here too', async () => {
  const s = store({ contracts: [amc(withVisits(4))] });
  const c = await contractService.setAmcPaymentPlan(
    'c1', { mode: 'every2', instalmentAmounts: [30000, 18000] }, auth(), s
  );
  assert.deepEqual(c.amcPaymentPlan.instalmentAmounts, [30000, 18000]);
});

test('the plan looks forward: visits already done are not billed again', async () => {
  const s = store({
    contracts: [amc({
      scheduledVisits: [
        { month: '2026-01', completedDate: new Date('2026-01-20') },
        { month: '2026-04', completedDate: new Date('2026-04-20') },
        { month: '2026-07', completedDate: null },
        { month: '2026-10', completedDate: null },
      ],
    })],
  });
  await contractService.setAmcPaymentPlan('c1', { mode: 'each', instalmentAmounts: [12000] }, auth(), s);
  assert.equal((await pendingFor(s, 'c1')).length, 0, 'no invoices appear out of nowhere');

  // The next visit completed does raise one.
  await contractService.setVisitCompletedDate('c1', 2, new Date(), auth(), s, { siteIndex: 0 });
  const rows = await pendingFor(s, 'c1');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 12000);
  assert.equal(rows[0].amcInstalmentIndex, 2, 'the third payment, not the first');
  assert.match(rows[0].remark, /3 of 4 — after service 3/);
});

test('"the whole amount" is raised to Finance at once, and only once', async () => {
  const s = store({ contracts: [amc(withVisits(4))] });
  await contractService.setAmcPaymentPlan('c1', { mode: 'total', instalmentAmounts: [48000] }, auth(), s);
  let rows = await pendingFor(s, 'c1');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 48000);
  assert.equal(rows[0].status, 'Pending');
  assert.ok(rows[0].raisedToFinance);

  // Saving the plan again must not bill the client twice.
  await contractService.setAmcPaymentPlan('c1', { mode: 'total', instalmentAmounts: [48000] }, auth(), s);
  rows = await pendingFor(s, 'c1');
  assert.equal(rows.length, 1);
});

test('only the people who may record AMC money may set the plan', async () => {
  const s = store({ contracts: [amc(withVisits(4))] });
  await assert.rejects(
    () => contractService.setAmcPaymentPlan('c1', { mode: 'each' }, auth({ role: 'engineer' }), s),
    (e) => e.status === 403
  );
});

test('a plan sent with nothing in it is the whole amount, split from the AMC', async () => {
  const s = store({ contracts: [amc(withVisits(4))] });
  const c = await contractService.setAmcPaymentPlan('c1', {}, auth(), s);
  assert.equal(c.amcPaymentPlan.mode, 'total');
  assert.deepEqual(c.amcPaymentPlan.instalmentAmounts, [48000]);
});

test('an existing AMC can be put on an advance plan, balance after a chosen service', async () => {
  // Owner, 17 Dec 2026, on a live cover: "Need options to select advance
  // payment and after which servicing ask remaining payment."
  const s = store({ contracts: [amc(withVisits(4))] });
  const c = await contractService.setAmcPaymentPlan(
    'c1', { mode: 'advance', instalmentAmounts: [100000, 75000], balanceAfterVisit: 3 }, auth(), s
  );
  assert.equal(c.amcPaymentPlan.mode, 'advance');
  assert.equal(c.amcPaymentPlan.balanceAfterVisit, 3);

  const rows = await pendingFor(s, 'c1');
  assert.equal(rows.length, 1, 'the advance alone, raised on saving the plan');
  assert.equal(rows[0].amount, 100000);
  assert.match(rows[0].remark, /the advance/);

  await contractService.setVisitCompletedDate('c1', 0, new Date(), auth(), s, { siteIndex: 0 });
  await contractService.setVisitCompletedDate('c1', 1, new Date(), auth(), s, { siteIndex: 0 });
  assert.equal((await pendingFor(s, 'c1')).length, 1, 'two services in, the balance is not due');

  await contractService.setVisitCompletedDate('c1', 2, new Date(), auth(), s, { siteIndex: 0 });
  const after = await pendingFor(s, 'c1');
  assert.equal(after.length, 2);
  assert.equal(after[1].amount, 75000);
});

test('on a cover whose chosen service is already behind us, the balance is asked for at once', async () => {
  // Not never: the owner says "the balance after service 2" on a cover
  // whose second visit happened in March, and he means it is owed.
  const s = store({
    contracts: [amc({
      scheduledVisits: [
        { month: '2026-01', completedDate: new Date('2026-01-20') },
        { month: '2026-04', completedDate: new Date('2026-04-20') },
        { month: '2026-07', completedDate: null },
        { month: '2026-10', completedDate: null },
      ],
    })],
  });
  await contractService.setAmcPaymentPlan(
    'c1', { mode: 'advance', instalmentAmounts: [100000, 75000], balanceAfterVisit: 2 }, auth(), s
  );
  const rows = await pendingFor(s, 'c1');
  assert.equal(rows.length, 2, 'the advance and the balance together');
  assert.equal(rows[0].amount, 100000);
  assert.equal(rows[1].amount, 75000);
});

test('saving an advance plan twice does not bill either payment twice', async () => {
  const s = store({ contracts: [amc(withVisits(4))] });
  const body = { mode: 'advance', instalmentAmounts: [100000, 75000], balanceAfterVisit: 2 };
  await contractService.setAmcPaymentPlan('c1', body, auth(), s);
  await contractService.setAmcPaymentPlan('c1', body, auth(), s);
  assert.equal((await pendingFor(s, 'c1')).length, 1);
});
