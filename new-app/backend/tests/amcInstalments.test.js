'use strict';

/**
 * How an AMC is paid for, and when Finance is told (owner request, 14 Dec
 * 2026): "even AMC payment should come under finance in pending payment ...
 * need option that this payment is after each service after 2 service or
 * total payment ... after every PM visit completed by the team the payment
 * will automatically go to Finance ... so they will talk to customer and
 * ask for payment."
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const plan = require('../src/services/shared/amcInstalments');
const quotationService = require('../src/services/quotationService');
const contractService = require('../src/services/contractService');
const { createEnquiryFakeStore } = require('./enquiryFakes');

function auth(overrides) {
  return { userId: 'u1', companyId: 'co1', role: 'sales', name: 'Priya Sales', ...overrides };
}

/* ----------------------------------------------------------------- *
 * The rules, on their own
 * ----------------------------------------------------------------- */

test('how many payments each plan makes over a quarterly year', () => {
  assert.equal(plan.instalmentCount('each', 4), 4);
  assert.equal(plan.instalmentCount('every2', 4), 2);
  assert.equal(plan.instalmentCount('total', 4), 1);
});

test('an odd number of visits keeps its last, shorter payment', () => {
  // Five visits paid every two is three payments: the fifth visit is still
  // work done and is not given away.
  assert.equal(plan.instalmentCount('every2', 5), 3);
  assert.equal(plan.instalmentCount('each', 5), 5);
});

test('the suggested amount splits the AMC evenly', () => {
  assert.equal(plan.suggestedInstalmentAmount('each', 4, 48000), 12000);
  assert.equal(plan.suggestedInstalmentAmount('every2', 4, 48000), 24000);
  assert.equal(plan.suggestedInstalmentAmount('total', 4, 48000), 48000);
  assert.equal(plan.suggestedInstalmentAmount('each', 0, 48000), 0, 'nothing scheduled, nothing suggested');
});

test('what the completed visits have earned', () => {
  assert.equal(plan.instalmentsDueAfter('each', 0, 4), 0);
  assert.equal(plan.instalmentsDueAfter('each', 3, 4), 3);
  assert.equal(plan.instalmentsDueAfter('every2', 1, 4), 0, 'one visit of two earns nothing yet');
  assert.equal(plan.instalmentsDueAfter('every2', 2, 4), 1);
  assert.equal(plan.instalmentsDueAfter('every2', 3, 4), 1);
  assert.equal(plan.instalmentsDueAfter('every2', 4, 4), 2);
});

test('a visit beyond the plan earns nothing more', () => {
  assert.equal(plan.instalmentsDueAfter('each', 9, 4), 4, 'never more than the plan has');
});

test('"total" is never earned by visits — it was raised at the start', () => {
  assert.equal(plan.instalmentsDueAfter('total', 4, 4), 0);
});

test('the amount typed in wins over the suggestion, and a blank falls back to it', () => {
  assert.deepEqual(
    plan.readPlan({ mode: 'each', instalmentAmounts: [9000] }, { visitCount: 4, total: 48000 }),
    { mode: 'each', instalmentAmounts: [9000] }
  );
  assert.deepEqual(
    plan.readPlan({ mode: 'each', instalmentAmounts: [''] }, { visitCount: 4, total: 48000 }),
    { mode: 'each', instalmentAmounts: [12000] }
  );
  assert.equal(plan.readPlan({ mode: 'nonsense' }, { visitCount: 4, total: 48000 }).mode, 'total',
    'anything unrecognised is the whole amount, not a silent instalment plan');
  assert.equal(plan.readPlan(undefined, { visitCount: 4, total: 48000 }).mode, 'total');
});

/* ----------------------------------------------------------------- *
 * "after every 2 service the they should have 2 different amount"
 * ----------------------------------------------------------------- */

test('paid after each service the amount is one fixed figure', () => {
  const got = plan.readPlan({ mode: 'each', instalmentAmounts: [12000] }, { visitCount: 4, total: 48000 });
  assert.deepEqual(got.instalmentAmounts, [12000], 'one figure, not four');
  assert.equal(plan.hasPerInstalmentAmounts('each'), false);
  // and it stands for every one of the four payments
  for (let i = 0; i < 4; i += 1) assert.equal(plan.amountForInstalment(got, i), 12000);
});

test('paid after every 2 services the two payments are set apart', () => {
  const got = plan.readPlan(
    { mode: 'every2', instalmentAmounts: [30000, 18000] }, { visitCount: 4, total: 48000 }
  );
  assert.equal(plan.hasPerInstalmentAmounts('every2'), true);
  assert.deepEqual(got.instalmentAmounts, [30000, 18000]);
  assert.equal(plan.amountForInstalment(got, 0), 30000);
  assert.equal(plan.amountForInstalment(got, 1), 18000);
});

test('an unset second amount falls back to the even split, not to nothing', () => {
  const got = plan.readPlan({ mode: 'every2', instalmentAmounts: [30000] }, { visitCount: 4, total: 48000 });
  assert.deepEqual(got.instalmentAmounts, [30000, 24000]);
});

test('a plan sent with no amounts at all is split evenly, one figure per payment', () => {
  assert.deepEqual(
    plan.readPlan({ mode: 'every2' }, { visitCount: 4, total: 48000 }).instalmentAmounts,
    [24000, 24000]
  );
});

test('what Finance reads on each payment', () => {
  assert.equal(plan.instalmentRemark('total', 0, 1), 'AMC payment — the full amount');
  assert.equal(plan.instalmentRemark('each', 2, 4), 'AMC payment 3 of 4 — after service 3');
  assert.equal(plan.instalmentRemark('every2', 1, 2), 'AMC payment 2 of 2 — after 4 services');
});

/* ----------------------------------------------------------------- *
 * End to end: accepting the quotation, then doing the visits
 * ----------------------------------------------------------------- */

const amcEnquiry = (o) => ({
  id: 'enq1', companyId: 'co1', name: 'Sneh Resort', segment: 'AMC',
  phone: '8605394494', status: 'Open', followUpLog: [], ...o,
});
const quotation = (o) => ({
  id: 'qt1', companyId: 'co1', quotationNumber: 'QTN-0010', enquiryId: 'enq1',
  division: 'HVAC', status: 'Sent', customerName: 'Sneh Resort', customerPhone: '8605394494',
  customerAddress: 'Lavasa Road', subject: 'AMC offer', capacity: '6 HP', grandTotal: 48000,
  equipmentItems: [], accessoriesItems: [], paymentTerms: [], excludedWorks: [], ...o,
});
const storeWith = (o = {}) => createEnquiryFakeStore({
  companies: [{ id: 'co1', name: 'Cool Breeze', divisions: ['HVAC', 'Solar', 'MEP'] }],
  enquiries: [amcEnquiry()],
  quotations: [quotation()],
  ...o,
});

const pendingFor = async (store, contractId) =>
  (await store.paymentRepo.listByContract('co1', contractId)).sort(
    (a, b) => a.amcInstalmentIndex - b.amcInstalmentIndex
  );

/**
 * Tick off PM visit number `i` on the cover's calendar.
 *
 * The by-hand path on the AMC screen rather than the service-call one,
 * because a service call only ever completes the visit that is DUE — a
 * visit whose month has arrived — and these tests need to walk a whole
 * year's four visits in one go. Both paths raise the instalments through
 * the same function, which is the thing under test.
 */
const doVisit = (store, contractId, i, actor) =>
  contractService.setVisitCompletedDate(
    contractId, i, new Date(), actor || auth({ role: 'service_mgr' }), store, { siteIndex: 0 }
  );

test('paid in one go, the whole amount reaches Finance the moment the AMC is made', async () => {
  const store = storeWith();
  const { contract, payment } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'total', instalmentAmounts: [48000] } }, auth(), store
  );
  assert.equal(contract.amcPaymentPlan.mode, 'total');
  assert.ok(payment, 'the payment exists');
  assert.equal(payment.amount, 48000);
  assert.equal(payment.status, 'Pending');
  assert.equal(payment.remark, 'AMC payment — the full amount');
  assert.equal(payment.projectOrReference, 'Sneh Resort (AMC)');
  assert.equal(payment.personName, 'Sneh Resort');
  assert.ok(payment.raisedToFinance, 'raised, not merely sitting there');
  assert.equal(payment.contractId, contract.id);
});

test('paid in one go, the visits raise nothing further', async () => {
  const store = storeWith();
  const { contract } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'total' } }, auth(), store
  );
  await doVisit(store, contract.id, 0);
  await doVisit(store, contract.id, 1);
  assert.equal((await pendingFor(store, contract.id)).length, 1, 'still the one raised at the start');
});

test('paid after each service, nothing is raised until a visit is done', async () => {
  const store = storeWith();
  const { contract, payment } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'each', instalmentAmounts: [12000] } }, auth(), store
  );
  assert.equal(payment, null, 'nothing is owed before any work');
  assert.equal((await pendingFor(store, contract.id)).length, 0);
});

test('paid after each service, every completed visit raises one payment', async () => {
  const store = storeWith();
  const { contract } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'each', instalmentAmounts: [12000] } }, auth(), store
  );
  await doVisit(store, contract.id, 0);
  let rows = await pendingFor(store, contract.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 12000);
  assert.equal(rows[0].status, 'Pending');
  assert.equal(rows[0].remark, 'AMC payment 1 of 4 — after service 1');
  assert.ok(rows[0].raisedToFinance, 'Finance is told, so they can ring the client');

  await doVisit(store, contract.id, 1);
  rows = await pendingFor(store, contract.id);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].remark, 'AMC payment 2 of 4 — after service 2');
});

test('the two payments of a 2-service plan are raised at their own amounts', async () => {
  const store = storeWith();
  const { contract } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'every2', instalmentAmounts: [30000, 18000] } }, auth(), store
  );
  assert.deepEqual(contract.amcPaymentPlan.instalmentAmounts, [30000, 18000]);
  await doVisit(store, contract.id, 0);
  await doVisit(store, contract.id, 1);
  let rows = await pendingFor(store, contract.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 30000, 'the first agreed figure');

  await doVisit(store, contract.id, 2);
  await doVisit(store, contract.id, 3);
  rows = await pendingFor(store, contract.id);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].amount, 18000, 'the second, which is not the same');
  assert.equal(rows.reduce((n, r) => n + r.amount, 0), 48000);
});

test('paid after every 2 services, the first visit raises nothing and the second raises one', async () => {
  const store = storeWith();
  const { contract } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'every2', instalmentAmounts: [24000, 24000] } }, auth(), store
  );
  await doVisit(store, contract.id, 0);
  assert.equal((await pendingFor(store, contract.id)).length, 0, 'one service is half the instalment');

  await doVisit(store, contract.id, 1);
  const rows = await pendingFor(store, contract.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 24000);
  assert.equal(rows[0].remark, 'AMC payment 1 of 2 — after 2 services');

  await doVisit(store, contract.id, 2);
  assert.equal((await pendingFor(store, contract.id)).length, 1, 'the third earns nothing on its own');
  await doVisit(store, contract.id, 3);
  assert.equal((await pendingFor(store, contract.id)).length, 2, 'the fourth completes the second pair');
});

test('the whole year comes to the AMC amount, whichever plan is chosen', async () => {
  for (const [mode, amounts] of [['each', [12000]], ['every2', [24000, 24000]]]) {
    const store = storeWith();
    // eslint-disable-next-line no-await-in-loop
    const { contract } = await quotationService.convertQuotationToAmc(
      'qt1', { paymentPlan: { mode, instalmentAmounts: amounts } }, auth(), store
    );
    for (let i = 0; i < 4; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await doVisit(store, contract.id, i);
    }
    // eslint-disable-next-line no-await-in-loop
    const rows = await pendingFor(store, contract.id);
    assert.equal(rows.reduce((n, r) => n + r.amount, 0), 48000, mode);
  }
});

test('the same visit completed twice does not raise the same payment twice', async () => {
  const store = storeWith();
  const { contract } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'each', instalmentAmounts: [12000] } }, auth(), store
  );
  await doVisit(store, contract.id, 0);
  // A second completion with no visit left due is a no-op in the PM logic;
  // the instalment count must not move either.
  await contractService.raiseInstalmentsEarned(
    await store.contractRepo.findById('co1', contract.id), auth({ role: 'service_mgr' }), store
  );
  assert.equal((await pendingFor(store, contract.id)).length, 1);
});

test('a warranty, which has no plan, raises nothing at all', async () => {
  const store = storeWith();
  const warranty = await store.contractRepo.create({
    companyId: 'co1', site: 'TOR.Ai', customer: 'Girija', category: 'Warranty',
    amcType: 'Quarterly', amount: 0, startDate: new Date(), endDate: null,
    scheduledVisits: [{ month: '2026-12', completedDate: null }], contacts: [],
  });
  await doVisit(store, warranty.id, 0, auth({ role: 'admin' }));
  assert.equal((await pendingFor(store, warranty.id)).length, 0);
});

test('an AMC amount that does not divide evenly is left to the person to set', () => {
  // 50,000 over three is 16,666.67; the suggestion rounds and does not try
  // to be clever about the last rupee, which is why the box is editable.
  assert.equal(plan.suggestedInstalmentAmount('every2', 5, 50000), 16667);
});

test('the engineer finishing a PM visit on a service call is what raises it', async () => {
  // The path the owner described — "after every PM visit completed by the
  // team" — goes through completePmVisitForContract, which is what
  // serviceCallService calls when a PM call is completed. The first visit
  // of a cover falls in its start month, so it is due today.
  const store = storeWith();
  const { contract } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'each', instalmentAmounts: [12000] } }, auth(), store
  );
  await contractService.completePmVisitForContract(
    contract.id, auth({ role: 'service_mgr' }), store, {}
  );
  const rows = await pendingFor(store, contract.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 12000);
  assert.equal(rows[0].remark, 'AMC payment 1 of 4 — after service 1');
});

test('Finance is notified, and only Finance', async () => {
  const store = storeWith();
  const { contract } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'each', instalmentAmounts: [12000] } }, auth(), store
  );
  await doVisit(store, contract.id, 0);
  const forFinance = await store.notificationRepo.listForRole('co1', 'finance', {});
  assert.equal(forFinance.filter((n) => /AMC payment due/.test(n.text)).length, 1);
  const forEngineer = await store.notificationRepo.listForRole('co1', 'engineer', {});
  assert.equal(forEngineer.filter((n) => /AMC payment due/.test(n.text)).length, 0);
});

/* ----------------------------------------------------------------- *
 * An advance, then the balance after a service of his choosing
 * ----------------------------------------------------------------- */

/*
 * Owner request, 17 Dec 2026: "Need options to select advance payment and
 * after which servicing ask remaining payment."
 */

test('an advance plan is two payments, and the service is remembered', () => {
  const got = plan.readPlan(
    { mode: 'advance', instalmentAmounts: [100000, 75000], balanceAfterVisit: 3 },
    { visitCount: 4, total: 175000 }
  );
  assert.deepEqual(got.instalmentAmounts, [100000, 75000]);
  assert.equal(got.balanceAfterVisit, 3);
  assert.equal(plan.instalmentCount('advance', 4), 2);
});

test('with no service named the balance falls after the second', () => {
  const got = plan.readPlan({ mode: 'advance' }, { visitCount: 4, total: 175000 });
  assert.equal(got.balanceAfterVisit, 2);
  assert.deepEqual(got.instalmentAmounts, [87500, 87500], 'split evenly to start from');
});

test('the balance cannot be owed after a service the cover does not have', () => {
  // Half-yearly is two visits; "after service 9" would never fall due.
  assert.equal(plan.balanceAfterVisitOf({ balanceAfterVisit: 9 }, 2), 2);
  assert.equal(plan.balanceAfterVisitOf({ balanceAfterVisit: 0 }, 4), 2, 'nor before the first');
  assert.equal(plan.balanceAfterVisitOf({ balanceAfterVisit: 'x' }, 4), 2);
});

test('the advance is owed at once; the balance waits for its service', () => {
  const p = { mode: 'advance', balanceAfterVisit: 3 };
  assert.equal(plan.instalmentsDue(p, 0, 4), 1, 'the advance, before any visit');
  assert.equal(plan.instalmentsDue(p, 2, 4), 1, 'still just the advance');
  assert.equal(plan.instalmentsDue(p, 3, 4), 2, 'the third service releases the balance');
  assert.equal(plan.instalmentsDue(p, 4, 4), 2, 'and no more than two, ever');
});

test('only the advance is raised up front', () => {
  const p = { mode: 'advance' };
  assert.equal(plan.isRaisedUpFront(p, 0), true);
  assert.equal(plan.isRaisedUpFront(p, 1), false);
  assert.equal(plan.isRaisedUpFront({ mode: 'total' }, 0), true);
  assert.equal(plan.isRaisedUpFront({ mode: 'each' }, 0), false, 'every each-service payment is earned');
});

test('Finance is told which is which', () => {
  const p = { mode: 'advance', balanceAfterVisit: 3 };
  assert.equal(plan.instalmentRemark('advance', 0, 2, p), 'AMC payment 1 of 2 — the advance');
  assert.equal(plan.instalmentRemark('advance', 1, 2, p), 'AMC payment 2 of 2 — the balance, after service 3');
});

test('end to end: the advance goes to Finance when the AMC is made, the balance when its service is done', async () => {
  const store = storeWith();
  const { contract, payment } = await quotationService.convertQuotationToAmc(
    'qt1',
    { paymentPlan: { mode: 'advance', instalmentAmounts: [30000, 18000], balanceAfterVisit: 3 } },
    auth(), store
  );
  assert.equal(contract.amcPaymentPlan.mode, 'advance');
  assert.equal(contract.amcPaymentPlan.balanceAfterVisit, 3);
  assert.ok(payment, 'the advance is raised with the cover');
  assert.equal(payment.amount, 30000);
  assert.equal(payment.remark, 'AMC payment 1 of 2 — the advance');

  await doVisit(store, contract.id, 0);
  await doVisit(store, contract.id, 1);
  assert.equal((await pendingFor(store, contract.id)).length, 1, 'two services in, still just the advance');

  await doVisit(store, contract.id, 2);
  const rows = await pendingFor(store, contract.id);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].amount, 18000);
  assert.equal(rows[1].remark, 'AMC payment 2 of 2 — the balance, after service 3');
  assert.ok(rows[1].raisedToFinance, 'and Finance is told to collect it');

  await doVisit(store, contract.id, 3);
  assert.equal((await pendingFor(store, contract.id)).length, 2, 'the fourth adds nothing');
});

test('the advance is never raised twice, however the visits go', async () => {
  const store = storeWith();
  const { contract } = await quotationService.convertQuotationToAmc(
    'qt1', { paymentPlan: { mode: 'advance', instalmentAmounts: [30000, 18000], balanceAfterVisit: 1 } },
    auth(), store
  );
  await doVisit(store, contract.id, 0);
  await doVisit(store, contract.id, 1);
  const rows = await pendingFor(store, contract.id);
  assert.equal(rows.length, 2);
  assert.equal(rows.filter((r) => /the advance/.test(r.remark)).length, 1);
});
