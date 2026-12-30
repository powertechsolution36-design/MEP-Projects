'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * Enquiry → Quotation → Sales Order (owner decision, 14 Nov 2026).
 *
 * The enquiry's own Convert is gone. These are the same guarantees the old
 * suite held — the cascade, the Won transition with its exact remark and
 * log line, the duplicate guards, the rollback, the role gate and the
 * checklist fallbacks — now driven through the quotation, which is the only
 * way a lead becomes an order.
 */
const service = require('../src/services/quotationService');
const enquiryService = require('../src/services/enquiryService');
const { createEnquiryFakeStore } = require('./enquiryFakes');

function auth(overrides) {
  return { userId: 'u1', companyId: 'co1', role: 'sales', name: 'Priya Sales', ...overrides };
}

function baseEnquiry(overrides) {
  return {
    id: 'enq1',
    companyId: 'co1',
    name: 'Sneh Resort AC',
    segment: 'AMC', // exercises the AMC -> HVAC transform
    phone: '8605394494',
    estimatedValue: 200000,
    status: 'Open',
    followUpLog: [],
    ...overrides,
  };
}

/** A quotation raised against that lead, as the Quote this button makes. */
function baseQuotation(overrides) {
  return {
    id: 'qt1',
    companyId: 'co1',
    quotationNumber: 'QTN-0001',
    enquiryId: 'enq1',
    division: 'HVAC', // the lead's AMC segment is quoted as HVAC
    status: 'Sent',
    customerName: 'Sneh Resort AC',
    customerPhone: '8605394494',
    customerAddress: '',
    subject: 'Sneh Resort AC',
    grandTotal: 200000,
    equipmentItems: [],
    accessoriesItems: [],
    paymentTerms: [],
    excludedWorks: [],
    ...overrides,
  };
}

/** The store every test here needs: a lead, its quotation, and a company. */
function storeWith({ enquiries, quotations, ...rest } = {}) {
  return createEnquiryFakeStore({
    companies: [{ id: 'co1', name: 'Cool Breeze', divisions: ['HVAC', 'Solar', 'MEP'] }],
    enquiries: enquiries || [baseEnquiry()],
    quotations: quotations || [baseQuotation()],
    ...rest,
  });
}

/** Convert the quotation, the way the screen does. */
function convert(store, overrides, actor) {
  return service.convertQuotationToSalesOrder('qt1', overrides, actor || auth(), store);
}

test('quotation → sales order — full cascade: field copy/transform/default, enquiryId population, project, payments, checklist, notifications, Won+remark+log', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry()],
    checklistTemplates: [
      { id: 'tpl1', companyId: 'co1', division: 'HVAC', name: 'Standard HVAC', isDefault: true, items: [{ text: 'Site survey', signResponsibility: 'ENGINEER' }, { text: 'Client sign-off', signResponsibility: 'CLIENT' }] },
      { id: 'tpl2', companyId: 'co1', division: 'HVAC', name: 'Alt HVAC', isDefault: false, items: [] },
    ],
    users: [{ id: 'u1', name: 'Priya Sales', role: 'sales', companyId: 'co1' }],
  });

  const result = await service.convertQuotationToSalesOrder(
    'qt1',
    {
      contacts: [{ name: 'Yuvraj', designation: 'Owner' }],
      paymentMilestones: [
        { description: 'Advance', amount: 100000 },
        { description: 'Balance', amount: 100000 },
      ],
    },
    auth(),
    store
  );

  // --- SalesOrder: exact copy/transform/default behavior ---
  assert.equal(result.salesOrder.division, 'HVAC'); // AMC -> HVAC transform
  assert.equal(result.salesOrder.projectName, 'Sneh Resort AC'); // copied from Enquiry.name
  assert.equal(result.salesOrder.totalCost, 200000); // copied from Enquiry.estimatedValue
  assert.equal(result.salesOrder.contacts[0].phone, '8605394494'); // copied from Enquiry.phone
  assert.equal(result.salesOrder.contacts[0].name, 'Yuvraj'); // from override (not derivable from Enquiry)
  assert.equal(result.salesOrder.salesTeam, 'Priya Sales'); // defaulted to converting user's name
  assert.match(result.salesOrder.termsAndConditions, /Fabrication not in our scope/); // fixed boilerplate default
  assert.ok(result.salesOrder.startDate);
  assert.equal(typeof result.salesOrder.orderNumber, 'number');

  // --- #20=D: enquiryId set automatically, never client-editable ---
  assert.equal(result.salesOrder.enquiryId, 'enq1');

  // --- Project: division's first stage, checklist from default template, customer from contact ---
  assert.equal(result.project.division, 'HVAC');
  assert.equal(result.project.stage, 'Planning'); // PROJECT_STAGES_BY_DIVISION.HVAC[0]
  assert.equal(result.project.customer, 'Yuvraj');
  assert.equal(result.project.siteType, '');
  assert.equal(result.project.capacity, '');
  assert.equal(result.project.checklistTemplateName, 'Standard HVAC'); // isDefault=true one, not the other
  assert.equal(result.project.checklist.length, 2);
  assert.equal(result.project.checklist[0].text, 'Site survey');
  assert.equal(result.project.checklist[0].done, false);
  assert.equal(result.project.salesOrderId, result.salesOrder.id);

  // --- Payments: one per milestone, all unreceived, exact field mapping ---
  assert.equal(result.payments.length, 2);
  assert.equal(result.payments[0].personName, 'Yuvraj');
  assert.equal(result.payments[0].phone, '8605394494');
  assert.equal(result.payments[0].amount, 100000);
  assert.equal(result.payments[0].status, 'Pending');
  assert.match(result.payments[0].remark, new RegExp(`SO ${result.salesOrder.orderNumber} milestone 1: Advance`));
  assert.equal(result.payments[1].milestoneIndex, 1);
  assert.equal(result.payments[0].salesOrderId, result.salesOrder.id);

  // --- Notifications: exact literal text, exact target roles ---
  assert.equal(result.notifications.length, 2);
  const soNotif = result.notifications.find((n) => n.targetRoles.includes('hvac_pm'));
  assert.ok(soNotif);
  assert.deepEqual(soNotif.targetRoles.sort(), ['admin', 'hvac_pm'].sort());
  assert.match(soNotif.text, /Project created — assign engineer/);
  const financeNotif = result.notifications.find((n) => n.targetRoles.includes('finance'));
  assert.ok(financeNotif);
  assert.match(financeNotif.text, /payment terms added to pending payment list/);

  // --- Enquiry: Won + remark overwrite + followUpLog entry ---
  assert.equal(result.enquiry.status, 'Won');
  assert.match(result.enquiry.remark, new RegExp(`Converted to SO-${result.salesOrder.orderNumber}`));
  assert.equal(result.enquiry.followUpLog.length, 1);
  assert.match(result.enquiry.followUpLog[0].text, new RegExp(`Confirmed\\. SO-${result.salesOrder.orderNumber} created\\.`));
});

test('quotation → sales order — #19=B: rejects conversion of a non-Open Enquiry', async () => {
  const store = storeWith({ enquiries: [baseEnquiry({ status: 'Lost' })] });
  await assert.rejects(
    () => service.convertQuotationToSalesOrder('qt1', {}, auth(), store),
    (err) => err.code === 'ENQUIRY_NOT_OPEN' && err.status === 409
  );
  assert.equal(store.state.salesOrders.length, 0); // nothing created
});

test('quotation → sales order — #19=B: rejects a second conversion of an already-Won Enquiry (pre-check)', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry({ status: 'Won' })],
    salesOrders: [{ id: 'so-existing', companyId: 'co1', enquiryId: 'enq1', orderNumber: 1 }],
  });
  await assert.rejects(
    () => service.convertQuotationToSalesOrder('qt1', {}, auth(), store),
    (err) => err.status === 409
  );
});

test('quotation → sales order — #20=D duplicate-key guard: a race that gets past the pre-check is still rejected atomically', async () => {
  const store = storeWith({ enquiries: [baseEnquiry()] });

  // Simulate two concurrent conversions racing past the pre-check by
  // directly inserting a competing SalesOrder for this Enquiry right before
  // the real create() call would run, exercising the repo's own duplicate
  // detection (the fake's analogue of the real unique index / 11000 error).
  const originalCreate = store.salesOrderRepo.create;
  let firstCall = true;
  store.salesOrderRepo.create = async (data, session) => {
    if (firstCall) {
      firstCall = false;
      store.state.salesOrders.push({ id: 'so-raced-in', companyId: data.companyId, enquiryId: data.enquiryId, orderNumber: 999 });
    }
    return originalCreate(data, session);
  };

  await assert.rejects(
    () => service.convertQuotationToSalesOrder('qt1', {}, auth(), store),
    (err) => err.code === 'DUPLICATE_CONVERSION'
  );
});

test('quotation → sales order — transactional cascade cannot partially succeed: a downstream failure rolls back everything, including the Enquiry Won transition', async () => {
  const store = storeWith({ enquiries: [baseEnquiry()] });

  // Force the Payment step to fail after the Enquiry has already been
  // marked Won and the SalesOrder + Project already created within the same
  // transaction attempt — asserting the whole cascade rolls back together.
  store.paymentRepo.create = async () => {
    throw new Error('simulated downstream failure');
  };

  await assert.rejects(
    () =>
      service.convertQuotationToSalesOrder(
        'qt1',
        { paymentMilestones: [{ description: 'Advance', amount: 50000 }] },
        auth(),
        store
      ),
    /simulated downstream failure/
  );

  // Nothing partially committed — rolled back to the pre-transaction snapshot.
  assert.equal(store.state.salesOrders.length, 0);
  assert.equal(store.state.projects.length, 0);
  assert.equal(store.state.notifications.length, 0);
  const enquiry = await store.enquiryRepo.findById('co1', 'enq1');
  assert.equal(enquiry.status, 'Open'); // NOT left as Won from the rolled-back attempt
  assert.equal(enquiry.followUpLog.length, 0);
  // And the quotation is not left marked Accepted for an order that does not exist.
  const quotation = await store.quotationRepo.findById('co1', 'qt1');
  assert.equal(quotation.status, 'Sent');
});

test('quotation → sales order — with zero payment milestones still creates the SO/Project and both notifications (PWA does the finance notify unconditionally)', async () => {
  const store = storeWith({ enquiries: [baseEnquiry()] });
  const result = await service.convertQuotationToSalesOrder('qt1', {}, auth(), store);
  assert.equal(result.payments.length, 0);
  assert.equal(result.notifications.length, 2);
});

test('quotation → sales order — role/tenant enforcement: admin may convert, other roles and other companies may not', async () => {
  const store = storeWith({ enquiries: [baseEnquiry()] });
  const resultAsAdmin = await service.convertQuotationToSalesOrder('qt1', {}, auth({ role: 'admin' }), store);
  assert.ok(resultAsAdmin.salesOrder);

  const store2 = storeWith({ enquiries: [baseEnquiry()] });
  await assert.rejects(
    () => service.convertQuotationToSalesOrder('qt1', {}, auth({ role: 'engineer' }), store2),
    (err) => err.code === 'FORBIDDEN'
  );

  const store3 = storeWith({ enquiries: [baseEnquiry({ companyId: 'other-co' })] });
  await assert.rejects(
    () => service.convertQuotationToSalesOrder('qt1', {}, auth({ companyId: 'co1' }), store3),
    /not found/i
  );
});

test('quotation → sales order — falls back to any division template when none is marked isDefault', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry()],
    checklistTemplates: [{ id: 'tpl1', companyId: 'co1', division: 'HVAC', name: 'Only One', isDefault: false, items: [{ text: 'Step', signResponsibility: 'ENGINEER' }] }],
  });
  const result = await service.convertQuotationToSalesOrder('qt1', {}, auth(), store);
  assert.equal(result.project.checklistTemplateName, 'Only One');
  assert.equal(result.project.checklist.length, 1);
});

test('quotation → sales order — with no ChecklistTemplate at all, falls back to the legacy hardcoded checklist (locked decision "Checklist fallback = A"), not an empty list', async () => {
  const store = storeWith({ enquiries: [baseEnquiry()] }); // segment "AMC" -> division "HVAC"
  const result = await service.convertQuotationToSalesOrder('qt1', {}, auth(), store);
  // Blank template name (PWA FACT: `chkName:cl?cl.name:""` — the legacy
  // fallback is not a named ChecklistTemplate), but a NON-empty checklist
  // taken from the legacy HVAC_CHK list (15 points since 14 Dec 2026).
  assert.equal(result.project.checklistTemplateName, '');
  assert.equal(result.project.checklist.length, 15);
  assert.equal(result.project.checklist[0].text, 'Site takeover with all details and requirements from Sales Team');
  assert.equal(result.project.checklist[0].signResponsibility, 'SALES');
  assert.equal(result.project.checklist[0].done, false);
});

/*
 * Owner request (14 Dec 2026): the order should start from the quotation's own
 * section totals -- the equipment section total as the equipment selling
 * figure, the accessories section total as the accessories cost -- instead of
 * both starting at zero. The convert screen pre-fills the same two boxes; this
 * covers the API path, and that whatever is typed on the screen still wins.
 */
/*
 * CHANGED 28 Dec 2026, owner's decision: "the machine(equipment)
 * installation total should not be added in highside but it should go in
 * the low side." This test held that the whole equipment section filled
 * the high side; it now holds the split that replaced it — the machines on
 * the high side, the work of installing them on the low.
 */
test('quotation → sales order — the machines fill the high side; installing them joins the accessories on the low', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry()],
    quotations: [baseQuotation({
      equipmentSupplyTotal: 300000,
      equipmentInstallTotal: 40000,
      equipmentTotal: 340000,
      accessoriesTotal: 85000,
    })],
  });
  const result = await convert(store, {});
  assert.equal(result.salesOrder.highSideSelling, 300000, 'the machines alone');
  assert.equal(result.salesOrder.lowSideCost, 125000, '85,000 accessories + 40,000 to install the machines');
  // The money has not changed, only where it sits.
  assert.equal(result.salesOrder.highSideSelling + result.salesOrder.lowSideCost, 425000);
  // Untouched by this change: the equipment purchase figure still starts at 0.
  assert.equal(result.salesOrder.highSidePurchase, 0);
  // Knock-on, and intended: the accessories target expense fills itself from
  // the accessories cost less 35% (owner request, 20 Nov 2026), so it follows
  // the larger low side.
  assert.equal(result.salesOrder.lowSideTargetExpense, 81250); // 125000 - 35%
});

test('quotation → sales order — a quotation with no installation priced puts the lot on the high side', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry()],
    quotations: [baseQuotation({
      equipmentSupplyTotal: 340000, equipmentInstallTotal: 0, equipmentTotal: 340000, accessoriesTotal: 85000,
    })],
  });
  const result = await convert(store, {});
  assert.equal(result.salesOrder.highSideSelling, 340000);
  assert.equal(result.salesOrder.lowSideCost, 85000);
});

test('quotation → sales order — figures typed on the convert screen override the quotation totals', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry()],
    quotations: [baseQuotation({ equipmentTotal: 340000, accessoriesTotal: 85000 })],
  });
  const result = await convert(store, { highSideSelling: 300000, lowSideCost: 60000 });
  assert.equal(result.salesOrder.highSideSelling, 300000);
  assert.equal(result.salesOrder.lowSideCost, 60000);
});

test('quotation → sales order — a quotation with no section totals still converts, with both figures at 0', async () => {
  const store = storeWith({ enquiries: [baseEnquiry()] }); // baseQuotation has no section totals
  const result = await convert(store, {});
  assert.equal(result.salesOrder.highSideSelling, 0);
  assert.equal(result.salesOrder.lowSideCost, 0);
});

/*
 * Owner, 14 Dec 2026: "the name we type in enquiry will be the project name"
 * — and then, asked whether that was only for AMC: "not only for AMC but for
 * all types of enquries". The quotation's subject is a line about the offer
 * ("VRF Air-conditioning Offer") and was becoming the project's name.
 */
test('quotation → sales order — the project is named after the lead, not the quotation subject', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry({ name: 'Sneh Resort' })],
    quotations: [baseQuotation({ subject: 'VRF Air-conditioning Offer' })],
  });
  const result = await convert(store, {});
  assert.equal(result.salesOrder.projectName, 'Sneh Resort');
  assert.equal(result.project.name, 'Sneh Resort');
});

test('quotation → sales order — a name typed on the convert screen still wins', async () => {
  const store = storeWith({ enquiries: [baseEnquiry({ name: 'Sneh Resort' })] });
  const result = await convert(store, { projectName: 'Sneh Resort — Phase 2' });
  assert.equal(result.salesOrder.projectName, 'Sneh Resort — Phase 2');
});

test('quotation → sales order — with no lead it falls back to the customer, never the subject', async () => {
  // Owner, 14 Dec 2026: "subject name is not project name site name or
  // customer name should be project name."
  const store = storeWith({
    quotations: [baseQuotation({ enquiryId: null, subject: 'Ducted Offer', customerName: 'Rishab Showroom' })],
  });
  const result = await convert(store, {});
  assert.equal(result.salesOrder.projectName, 'Rishab Showroom');
});

test('the convert screen is told the lead’s name, so it pre-fills what the server would', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry({ name: 'Sneh Resort' })],
    quotations: [baseQuotation({ subject: 'VRF Air-conditioning Offer' })],
  });
  const q = await service.getQuotation('co1', 'qt1', store);
  assert.equal(q.enquiryName, 'Sneh Resort');
});

/*
 * Owner, 30 Dec 2026: "when i click accepted created sales order in
 * quotation i don't have checklist select option need that option." The
 * standalone Sales Order screen has always let a payment say which
 * checklist point earns it; the convert screen did not, so an order raised
 * from a quotation — which is every order — could not carry the links at
 * all. The screen now offers them; these hold that the server keeps them.
 */
test('quotation → sales order — a payment says which checklist point earns it', async () => {
  const store = storeWith({
    enquiries: [baseEnquiry()],
    checklistTemplates: [{
      id: 'tpl1', companyId: 'co1', division: 'HVAC', name: 'Standard HVAC', isDefault: true,
      items: [
        { text: 'Site survey', signResponsibility: 'ENGINEER' },
        { text: 'Piping done', signResponsibility: 'ENGINEER' },
        { text: 'Client sign-off', signResponsibility: 'CLIENT' },
      ],
    }],
  });
  const result = await convert(store, {
    paymentMilestones: [
      { description: 'Advance', amount: 100000, checklistPointIndex: null },
      { description: 'On piping', amount: 60000, checklistPointIndex: 1 },
      { description: 'On handover', amount: 40000, checklistPointIndex: 2 },
    ],
  });

  // The order records what it agreed...
  const ms = result.salesOrder.paymentMilestones;
  assert.equal(ms[0].checklistPointIndex, null, 'the advance is taken on the order itself');
  assert.equal(ms[1].checklistPointIndex, 1);
  assert.equal(ms[2].checklistPointIndex, 2);

  // ...and the project's own points carry the live link, which is what
  // releases the money when the point is signed off.
  assert.equal(result.project.checklist[1].releasesMilestoneIndex, 1);
  assert.equal(result.project.checklist[2].releasesMilestoneIndex, 2);
  assert.equal(result.project.checklist[0].releasesMilestoneIndex ?? null, null);
});

test('quotation → sales order — payments with no point named still convert', async () => {
  const store = storeWith({ enquiries: [baseEnquiry()] });
  const result = await convert(store, {
    paymentMilestones: [{ description: 'Advance', amount: 100000 }, { description: 'Balance', amount: 100000 }],
  });
  assert.equal(result.payments.length, 2);
  assert.equal(result.salesOrder.paymentMilestones[1].checklistPointIndex ?? null, null);
});
