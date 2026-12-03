'use strict';

/**
 * The discount on a quotation (owner request, 3 Dec 2026).
 *
 * "need a option to put discount Amount not percentage and the discounted
 * amount will be from sub total not from grand total or grand total with
 * GST only sub total ... the discount line will only be seen in the
 * quotation if i have filled the discount, if not filled nothing related
 * to discount will be seen in the quotation pdf."
 *
 * So the rules under test are:
 *   - the discount is a figure in rupees, never a percentage;
 *   - it comes off the SUBTOTAL, and GST is charged on what is left
 *     (owner's choice, 3 Dec 2026);
 *   - no discount means every figure, and the whole document, is exactly
 *     what it was before the discount existed.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateLineTotals, calculateTotals } = require('../src/services/quotationService');
const { buildQuotationPdf, discountRows } = require('../src/services/quotationPdf');

const COMPANY = {
  id: 'co1',
  name: 'MEP Powertech PVT. LTD.',
  address: 'Pune',
  phone: '020-0000000',
  email: 'info@example.com',
  gstNumber: '27AAAAA0000A1Z5',
  divisions: ['HVAC', 'Solar', 'MEP'],
  bankDetails: { bankName: 'Demo Bank', accountNumber: '1234', ifscCode: 'DEMO0001', accountHolderName: 'MEP Powertech' },
  authorizedPerson: { name: 'Suhas', designation: 'Director' },
};

/** One equipment line worth exactly 1,00,000 before tax. */
function lines(gstPercent = null, division = 'HVAC') {
  return calculateLineTotals(
    [{ rowType: 'item', description: 'Ductable Split AC', unit: 'Nos', qty: 2, supplyRate: 40000, installationRate: 10000, gstPercent }],
    division
  );
}

function quotationWith(totals, extra = {}) {
  return {
    id: 'q1',
    companyId: 'co1',
    quotationNumber: 'QTN-0001',
    revision: 0,
    division: 'HVAC',
    status: 'Draft',
    customerName: 'Regal Elegance LLP',
    subject: 'Supply and installation',
    system: 'Ductable Split',
    date: new Date('2026-12-03'),
    accessoriesItems: [],
    paymentTerms: [{ sequence: 1, section: '', label: 'Advance', percentage: '100', triggerEvent: '', wording: '' }],
    excludedWorks: ['Civil work'],
    offerValidity: '15 days',
    ...totals,
    ...extra,
  };
}

test('the owner\'s own example: 1,00,000 less 10,000, GST on the 90,000', () => {
  const t = calculateTotals(lines(), [], 18, 'HVAC', 10000);
  assert.equal(t.subtotal, 100000);
  assert.equal(t.discountAmount, 10000);
  assert.equal(t.taxableAmount, 90000);
  assert.equal(t.gstAmount, 16200);
  assert.equal(t.grandTotal, 106200);
});

test('no discount leaves every figure exactly as it was', () => {
  const before = calculateTotals(lines(), [], 18, 'HVAC');
  for (const nothing of [undefined, null, 0, '', '0']) {
    const after = calculateTotals(lines(), [], 18, 'HVAC', nothing);
    assert.equal(after.discountAmount, 0, `"${nothing}" should mean no discount`);
    assert.equal(after.subtotal, before.subtotal);
    assert.equal(after.taxableAmount, before.subtotal);
    assert.equal(after.gstAmount, before.gstAmount);
    assert.equal(after.grandTotal, before.grandTotal);
  }
});

test('the discount is an amount, not a percentage', () => {
  /* 10 means ten rupees, not ten per cent. */
  const t = calculateTotals(lines(), [], 18, 'HVAC', 10);
  assert.equal(t.discountAmount, 10);
  assert.equal(t.taxableAmount, 99990);
});

test('a discount cannot be negative, and cannot be more than the offer', () => {
  assert.equal(calculateTotals(lines(), [], 18, 'HVAC', -5000).discountAmount, 0);
  const all = calculateTotals(lines(), [], 18, 'HVAC', 999999);
  assert.equal(all.discountAmount, 100000);
  assert.equal(all.taxableAmount, 0);
  assert.equal(all.gstAmount, 0);
  assert.equal(all.grandTotal, 0);
});

test('per-item GST follows the discounted money too', () => {
  const t = calculateTotals(lines(5), [], 18, 'HVAC', 10000);
  /* 5% of 1,00,000 is 5,000; nine tenths of the offer is charged, so 4,500. */
  assert.equal(t.gstAmount, 4500);
  assert.equal(t.grandTotal, 94500);
  /* The section figure stays gross, so a document without a discount
     prints what it always printed. */
  assert.equal(t.equipmentGstAmount, 5000);
});

test('a Solar quotation discounts the same way', () => {
  const t = calculateTotals(lines(18, 'Solar'), [], null, 'Solar', 10000);
  assert.equal(t.taxableAmount, 90000);
  assert.equal(t.gstAmount, 16200);
  assert.equal(t.grandTotal, 106200);
});

test('no discount puts no discount row on the document', () => {
  for (const nothing of [undefined, null, 0, '', '0', -500]) {
    const totals = calculateTotals(lines(), [], 18, 'HVAC', nothing);
    assert.deepEqual(discountRows(totals), [], `"${nothing}" should print no discount row`);
  }
  /* And a quotation saved before the discount existed carries no field
     at all, which must also print nothing. */
  assert.deepEqual(discountRows({ subtotal: 100000 }), []);
  assert.deepEqual(discountRows({}), []);
  assert.deepEqual(discountRows(null), []);
});

test('a discount puts exactly two rows on the document, in order', () => {
  const totals = calculateTotals(lines(), [], 18, 'HVAC', 10000);
  const rows = discountRows(totals);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].label, 'LESS: DISCOUNT');
  assert.ok(rows[0].value.startsWith('- '), `expected a deduction, got ${rows[0].value}`);
  assert.ok(rows[0].value.includes('10,000'), rows[0].value);
  assert.equal(rows[1].label, 'TOTAL AFTER DISCOUNT');
  assert.ok(rows[1].value.includes('90,000'), rows[1].value);
});

test('the document still renders, with a discount and without', async () => {
  for (const discount of [0, 10000]) {
    const totals = calculateTotals(lines(), [], 18, 'HVAC', discount);
    const pdf = await buildQuotationPdf({
      company: COMPANY,
      quotation: quotationWith({ ...totals, equipmentItems: lines() }),
    });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdf.length > 2000, `PDF looks empty (${pdf.length} bytes)`);
  }
});
