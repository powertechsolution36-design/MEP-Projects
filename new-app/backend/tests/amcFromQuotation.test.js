'use strict';

/**
 * An AMC enquiry's quotation, once accepted, goes straight into the AMC /
 * PM list (owner request, 14 Dec 2026: "this is an amc enquiry and after
 * the quote is accepted it should directly to service in AMC/PM list"),
 * and every cover carries how its service calls stand ("how many calls are
 * registered under them how many are completed how many are assigned and
 * how many are scheduled").
 *
 * His three decisions, which these tests hold to:
 *   · which quotations are AMC ones — the lead's segment says so;
 *   · the record is created at once with defaults, edited afterwards;
 *   · no sales order and no project are raised alongside it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const service = require('../src/services/quotationService');
const contractService = require('../src/services/contractService');
const { createEnquiryFakeStore } = require('./enquiryFakes');

function auth(overrides) {
  return { userId: 'u1', companyId: 'co1', role: 'sales', name: 'Priya Sales', ...overrides };
}

const amcEnquiry = (overrides) => ({
  id: 'enq1',
  companyId: 'co1',
  name: 'Sneh Resort',
  segment: 'AMC',
  phone: '8605394494',
  status: 'Open',
  followUpLog: [],
  ...overrides,
});

const quotation = (overrides) => ({
  id: 'qt1',
  companyId: 'co1',
  quotationNumber: 'QTN-0010',
  enquiryId: 'enq1',
  division: 'HVAC',
  status: 'Sent',
  customerName: 'Sneh Resort',
  customerPhone: '8605394494',
  customerEmail: 'office@sneh.example',
  customerAddress: 'Lavasa Road, Pune',
  subject: 'Comprehensive Maintenance Contract for your Air Conditioning System.',
  capacity: '6 HP',
  grandTotal: 48000,
  equipmentItems: [],
  accessoriesItems: [],
  paymentTerms: [],
  excludedWorks: [],
  ...overrides,
});

function storeWith({ enquiries, quotations, ...rest } = {}) {
  return createEnquiryFakeStore({
    companies: [{ id: 'co1', name: 'Cool Breeze', divisions: ['HVAC', 'Solar', 'MEP'] }],
    enquiries: enquiries || [amcEnquiry()],
    quotations: quotations || [quotation()],
    ...rest,
  });
}

/* ----------------------------------------------------------------- *
 * Which quotations are AMC ones
 * ----------------------------------------------------------------- */

test('the lead’s segment is what makes a quotation an AMC one', () => {
  assert.equal(service.isAmcQuotation({ segment: 'AMC' }), true);
  assert.equal(service.isAmcQuotation({ segment: 'HVAC' }), false);
  assert.equal(service.isAmcQuotation(null), false, 'a quotation with no lead is an ordinary quote');
});

test('the quotation itself says which button to show, so the screen cannot get it wrong', async () => {
  const store = storeWith();
  const amc = await service.getQuotation('co1', 'qt1', store);
  assert.equal(amc.isAmcQuotation, true);

  const plain = storeWith({ enquiries: [amcEnquiry({ segment: 'HVAC' })] });
  assert.equal((await service.getQuotation('co1', 'qt1', plain)).isAmcQuotation, false);
});

test('an ordinary quotation is refused by the AMC route rather than quietly made into one', async () => {
  const store = storeWith({ enquiries: [amcEnquiry({ segment: 'HVAC' })] });
  await assert.rejects(
    () => service.convertQuotationToAmc('qt1', {}, auth(), store),
    (err) => err.code === 'NOT_AN_AMC_QUOTATION'
  );
});

/* ----------------------------------------------------------------- *
 * What accepting it creates
 * ----------------------------------------------------------------- */

test('accepting an AMC quotation makes the cover, with everything the quotation knew', async () => {
  const store = storeWith();
  const { contract } = await service.convertQuotationToAmc('qt1', {}, auth(), store);

  assert.equal(contract.category, 'AMC');
  assert.equal(contract.division, 'HVAC');
  assert.equal(contract.customer, 'Sneh Resort');
  // Owner, 14 Dec 2026: "the name we type in enquiry will be the project
  // name" — not the quotation's subject, which is a sentence about the offer.
  assert.equal(contract.site, 'Sneh Resort');
  assert.equal(contract.address, 'Lavasa Road, Pune');
  assert.equal(contract.phone, '8605394494');
  assert.equal(contract.email, 'office@sneh.example');
  assert.equal(contract.capacity, '6 HP');
  assert.equal(contract.amount, 48000, 'the quoted grand total');
  assert.equal(contract.contacts[0].name, 'Sneh Resort');
  assert.equal(contract.originatingQuotationId, 'qt1', 'it says where it came from');
  assert.equal(contract.originatingProjectId, null, 'and it is not a warranty');
});

test('the defaults are quarterly, from today, for one year — the ones meant to be corrected', async () => {
  const store = storeWith();
  const { contract } = await service.convertQuotationToAmc('qt1', {}, auth(), store);

  assert.equal(contract.amcType, 'Quarterly');
  assert.equal(contract.scheduledVisits.length, 4);
  assert.ok(contract.scheduledVisits.every((v) => v.completedDate === null), 'no visit is done yet');

  const start = new Date(contract.startDate);
  const end = new Date(contract.endDate);
  const expected = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate() - 1));
  assert.equal(end.toISOString().slice(0, 10), expected.toISOString().slice(0, 10), 'a year less a day');
});

test('no sales order and no project are raised — his decision', async () => {
  const store = storeWith();
  const result = await service.convertQuotationToAmc('qt1', {}, auth(), store);
  assert.equal(result.salesOrder, undefined);
  assert.equal(result.project, undefined);
  assert.equal((await store.salesOrderRepo.listByCompany('co1')).length, 0);
  assert.equal((await store.projectRepo.listByCompany('co1')).length, 0);
});

test('the lead is Won and the quotation Accepted, the same as any other win', async () => {
  const store = storeWith();
  const { quotation: q, enquiry } = await service.convertQuotationToAmc('qt1', {}, auth(), store);
  assert.equal(q.status, 'Accepted');
  assert.equal(enquiry.status, 'Won');
  assert.match(enquiry.followUpLog[enquiry.followUpLog.length - 1].text, /AMC record created from QTN-0010/);
  assert.equal(enquiry.remark, 'Converted to AMC: Sneh Resort', 'the lead names the site it became');
});

test('service is told, because the visits are theirs to make', async () => {
  const store = storeWith();
  await service.convertQuotationToAmc('qt1', {}, auth(), store);
  const notes = await store.notificationRepo.listForRole('co1', 'service_mgr', {});
  const mine = notes.filter((n) => /AMC won/.test(n.text));
  assert.equal(mine.length, 1, 'the service manager is told');
  assert.deepEqual(mine[0].targetRoles, ['service_mgr', 'admin']);
  const engineer = await store.notificationRepo.listForRole('co1', 'engineer', {});
  assert.equal(engineer.filter((n) => /AMC won/.test(n.text)).length, 0, 'and nobody else is');
});

/* ----------------------------------------------------------------- *
 * What it refuses
 * ----------------------------------------------------------------- */

test('one quotation raises one cover, however many times the button is pressed', async () => {
  const store = storeWith();
  await service.convertQuotationToAmc('qt1', {}, auth(), store);
  await assert.rejects(
    () => service.convertQuotationToAmc('qt1', {}, auth(), store),
    (err) => err.code === 'DUPLICATE_CONVERSION'
  );
  assert.equal((await store.contractRepo.listByCompany('co1')).length, 1);
});

test('a rejected or cancelled quotation cannot be accepted', async () => {
  for (const status of ['Rejected', 'Cancelled']) {
    const store = storeWith({ quotations: [quotation({ status })] });
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(
      () => service.convertQuotationToAmc('qt1', {}, auth(), store),
      (err) => err.code === 'QUOTATION_NOT_CONVERTIBLE',
      status
    );
  }
});

test('a lead that is no longer Open cannot be won twice', async () => {
  const store = storeWith({ enquiries: [amcEnquiry({ status: 'Won' })] });
  await assert.rejects(
    () => service.convertQuotationToAmc('qt1', {}, auth(), store),
    (err) => err.code === 'ENQUIRY_NOT_OPEN'
  );
});

test('a role that may not convert may not do this either', async () => {
  const store = storeWith();
  await assert.rejects(
    () => service.convertQuotationToAmc('qt1', {}, auth({ role: 'engineer' }), store),
    (err) => err.status === 403
  );
  assert.equal((await store.contractRepo.listByCompany('co1')).length, 0, 'and nothing was created');
});

/* ----------------------------------------------------------------- *
 * Where the record says it came from
 * ----------------------------------------------------------------- */

test('the AMC list says the cover was won on a quotation', async () => {
  const store = storeWith();
  await service.convertQuotationToAmc('qt1', {}, auth(), store);
  const rows = await contractService.listContracts(auth({ role: 'admin' }), {}, store);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'quotation');
  assert.equal(rows[0].sourceLabel, 'Won on a quotation');
  assert.equal(rows[0].sourceQuotationId, 'qt1');
});

/* ----------------------------------------------------------------- *
 * How the service calls under each cover stand
 * ----------------------------------------------------------------- */

test('the four counts are the four statuses, counted per cover', () => {
  const got = contractService.tallyCallsByContract([
    { contractId: 'c1', status: 'Registered' },
    { contractId: 'c1', status: 'Registered' },
    { contractId: 'c1', status: 'Assigned' },
    { contractId: 'c1', status: 'Scheduled' },
    { contractId: 'c1', status: 'Completed' },
    { contractId: 'c2', status: 'Completed' },
  ]);
  assert.deepEqual(got.get('c1'), { total: 5, Registered: 2, Assigned: 1, Scheduled: 1, Completed: 1 });
  assert.deepEqual(got.get('c2'), { total: 1, Registered: 0, Assigned: 0, Scheduled: 0, Completed: 1 });
});

test('a call under no cover is counted against no cover', () => {
  const got = contractService.tallyCallsByContract([
    { contractId: null, status: 'Registered' },
    { status: 'Completed' },
  ]);
  assert.equal(got.size, 0);
});

test('every row in the AMC list carries its counts, zeroes included', async () => {
  const store = storeWith();
  const { contract } = await service.convertQuotationToAmc('qt1', {}, auth(), store);
  await store.serviceCallRepo.create({ companyId: 'co1', contractId: contract.id, status: 'Registered', type: 'Complaint' });
  await store.serviceCallRepo.create({ companyId: 'co1', contractId: contract.id, status: 'Assigned', type: 'Complaint' });
  await store.serviceCallRepo.create({ companyId: 'co1', contractId: contract.id, status: 'Completed', type: 'PM' });

  const [row] = await contractService.listContracts(auth({ role: 'admin' }), {}, store);
  assert.deepEqual(row.calls, { total: 3, Registered: 1, Assigned: 1, Scheduled: 0, Completed: 1 });
});

test('a cover with no calls reads as four zeroes rather than nothing at all', async () => {
  const store = storeWith();
  await service.convertQuotationToAmc('qt1', {}, auth(), store);
  const [row] = await contractService.listContracts(auth({ role: 'admin' }), {}, store);
  assert.deepEqual(row.calls, { total: 0, Registered: 0, Assigned: 0, Scheduled: 0, Completed: 0 });
});

test('the cover’s own history page counts them by name too', async () => {
  const store = storeWith();
  const { contract } = await service.convertQuotationToAmc('qt1', {}, auth(), store);
  for (const status of ['Registered', 'Assigned', 'Assigned', 'Scheduled', 'Completed']) {
    // eslint-disable-next-line no-await-in-loop
    await store.serviceCallRepo.create({
      companyId: 'co1', contractId: contract.id, status, type: 'Complaint', registeredDate: new Date(),
    });
  }
  const { stats } = await contractService.getClientHistory(contract.id, auth({ role: 'admin' }), store);
  assert.equal(stats.totalCalls, 5);
  assert.equal(stats.registered, 1);
  assert.equal(stats.assigned, 2);
  assert.equal(stats.scheduled, 1);
  assert.equal(stats.completed, 1);
  assert.equal(stats.completedCalls, 1, 'the older figures still say what they always said');
  assert.equal(stats.openCalls, 4);
});

test('a lead saved without a name falls back to the customer, never to the subject', () => {
  // Owner, 14 Dec 2026: "subject name is not project name site name or
  // customer name should be project name." The subject is out of the chain.
  return (async () => {
    const noName = storeWith({ enquiries: [amcEnquiry({ name: '' })] });
    const { contract } = await service.convertQuotationToAmc('qt1', {}, auth(), noName);
    assert.equal(contract.site, 'Sneh Resort', 'the customer, not the subject line');
    assert.doesNotMatch(contract.site, /Comprehensive Maintenance Contract/);
  })();
});
