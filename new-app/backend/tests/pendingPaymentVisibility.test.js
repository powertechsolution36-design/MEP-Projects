'use strict';

/**
 * A payment is not shown until the work that earns it is signed off, and
 * the advance is never shown at all (owner decisions, 7 Dec 2026):
 *
 *   "the first stage is always paid so don't raise it to finance"
 *
 *
 *   "can i select on which milestone the payment will go to finance and it
 *   should only be seen after the checklist milestone is completed."
 *   ... on the website and the phone both.
 *
 * A milestone that NAMES a checklist point is earned by that point being
 * ticked and signed off, and projectService.releaseLinkedMilestones then
 * raises it to Finance by itself. So "the point is not signed off" and
 * "nobody has raised it" are the same statement, and the rule needs no
 * project read.
 *
 * The advance is collected with the order, so Finance never chases it.
 *
 * What must NEVER be hidden:
 *   - a milestone left untied, which has to be raised by hand;
 *   - anything part-paid, received or written off -- money that has moved.
 *
 * The flag only hides a ROW. The record stays in the payload, so Billed,
 * Collected and Outstanding are unchanged.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const paymentService = require('../src/services/paymentService');
const { createEnquiryFakeStore } = require('./enquiryFakes');

const auth = (o) => ({ userId: 'u1', companyId: 'co1', role: 'admin', name: 'Admin One', ...o });

/** An order whose advance names no point and whose other two do. */
function seed() {
  const store = createEnquiryFakeStore();
  store.state.salesOrders.push({
    id: 'so1', companyId: 'co1', orderNumber: 1, projectName: 'Amar Jarkar House',
    paymentMilestones: [
      { description: 'Advance', amount: 300000, checklistPointIndex: null },
      { description: 'After material delivery', amount: 80000, checklistPointIndex: 8 },
      { description: 'After commissioning', amount: 40549, checklistPointIndex: 11 },
    ],
  });
  const add = (over) => {
    const p = {
      id: `pay${store.state.payments.length + 1}`, companyId: 'co1',
      projectOrReference: 'Amar Jarkar House', personName: 'Ashlesha Jagtap', phone: '9420482496',
      amount: 0, status: 'Pending', salesOrderId: 'so1', partPayments: [],
      raisedToFinance: null, receivedDate: null, ...over,
    };
    store.state.payments.push(p);
    return p;
  };
  add({ amount: 300000, milestoneIndex: 0, remark: 'SO 1 milestone 1: Advance' });
  add({ amount: 80000, milestoneIndex: 1, remark: 'SO 1 milestone 2: After material delivery' });
  add({ amount: 40549, milestoneIndex: 2, remark: 'SO 1 milestone 3: After commissioning' });
  return store;
}

const byRemark = (rows, text) => rows.find((r) => String(r.remark || '').includes(text));
const list = (store) => paymentService.listPayments(auth(), {}, store);

test('the advance is held because it is paid with the order; a staged milestone because its point is not signed off', async () => {
  const rows = await list(seed());
  assert.equal(byRemark(rows, 'Advance').heldFromPending, 'advance');
  assert.equal(byRemark(rows, 'After material delivery').heldFromPending, 'milestone');
  assert.equal(byRemark(rows, 'After commissioning').heldFromPending, 'milestone');
});

test('money on the advance brings it straight back into the list', async () => {
  const store = seed();
  store.state.payments[0].partPayments = [{ amount: 50000, date: '2026-12-07', mode: 'UPI' }];
  const rows = await list(store);
  assert.equal(byRemark(rows, 'Advance').heldFromPending, null);
});

test('an advance marked Received is shown', async () => {
  const store = seed();
  store.state.payments[0].status = 'Received';
  const rows = await list(store);
  assert.equal(byRemark(rows, 'Advance').heldFromPending, null);
});

test('once it has been raised it is shown', async () => {
  const store = seed();
  store.state.payments[1].raisedToFinance = {
    raisedByUserId: 'u1', raisedByRole: 'admin', raisedDate: '2026-12-07', priority: 'Normal',
  };
  const rows = await list(store);
  assert.equal(byRemark(rows, 'After material delivery').heldFromPending, null);
  assert.equal(byRemark(rows, 'After commissioning').heldFromPending, 'milestone');
});

test('a milestone left untied is shown — nobody could ever release it', async () => {
  const store = seed();
  store.state.salesOrders[0].paymentMilestones[1].checklistPointIndex = null;
  const rows = await list(store);
  assert.equal(byRemark(rows, 'After material delivery').heldFromPending, null);
});

test('money that has moved is never hidden', async () => {
  const store = seed();
  store.state.payments[2].partPayments = [{ amount: 10000, date: '2026-12-07', mode: 'UPI' }];
  const rows = await list(store);
  assert.equal(byRemark(rows, 'After commissioning').heldFromPending, null);
});

test('a received or written-off milestone is never hidden', async () => {
  for (const status of ['Received', 'Lost']) {
    const store = seed();
    store.state.payments[1].status = status;
    // eslint-disable-next-line no-await-in-loop
    const rows = await list(store);
    assert.equal(byRemark(rows, 'After material delivery').heldFromPending, null, status);
  }
});

test('a payment typed in on the ledger has no order and never waits', async () => {
  const store = seed();
  store.state.payments.push({
    id: 'pay9', companyId: 'co1', projectOrReference: 'Office rent', personName: '', phone: '',
    amount: 5000, status: 'Pending', salesOrderId: null, partPayments: [],
    raisedToFinance: null, receivedDate: null, remark: 'typed in',
  });
  const rows = await list(store);
  assert.equal(byRemark(rows, 'typed in').heldFromPending, null);
});

test('hiding a row does not change what the books say', async () => {
  const rows = await list(seed());
  const billed = rows.reduce((a, p) => a + (p.amount || 0), 0);
  assert.equal(billed, 300000 + 80000 + 40549);
  assert.equal(rows.length, 3, 'the records are all still returned');
});
