/*
 * The quotation totals, exactly as the server computes them
 * (backend/src/services/quotationService.js -> calculateTotals) and as the
 * website computes them (pages/quotations/quotationTotals.js). Copied rather
 * than approximated, so the figure on the phone is the figure that gets
 * saved and printed.
 *
 * GST follows three rules, in this order:
 *   Solar                   every line carries its own GST % (18% if blank)
 *   any line sets a GST %   each line at its own %, blank lines at the
 *                           quotation's own %
 *   otherwise               one GST % on the subtotal
 *
 * Heading and specification lines carry no money and are skipped.
 */

export const GST_RATES = [0, 5, 12, 18, 28];

export const ROW_TYPES = [
  { key: 'item', label: 'Row', note: 'A priced line, numbered 1, 2, 3 …' },
  { key: 'sub', label: 'Sub-row', note: 'A priced line with no number, under a heading' },
  { key: 'heading', label: 'Heading', note: 'A bold sub-heading, e.g. OUTDOOR UNITS' },
  { key: 'spec', label: 'Specification', note: 'A paragraph with no price' },
];

export const ROW_LABEL = { heading: 'Heading', spec: 'Specification', sub: 'Sub-row' };

export const EMPTY_LINE = {
  rowType: 'item', description: '', unit: 'Nos', qty: 1, supplyRate: 0, installationRate: 0, gstPercent: null,
};

export function priced(items) {
  return (items || []).filter((i) => {
    const t = i.rowType || 'item';
    return t !== 'heading' && t !== 'spec';
  });
}

export function lineTotal(i) {
  return (Number(i.qty) || 0) * ((Number(i.supplyRate) || 0) + (Number(i.installationRate) || 0));
}

function hasOwnGst(items) {
  return priced(items).some((i) => i.gstPercent !== null && i.gstPercent !== undefined);
}

function gstOf(items, fallbackPercent) {
  return priced(items).reduce((sum, i) => {
    const pct = i.gstPercent !== null && i.gstPercent !== undefined ? Number(i.gstPercent) : fallbackPercent;
    return sum + Math.round((lineTotal(i) * pct) / 100);
  }, 0);
}

export function quotationTotals(equipmentItems, accessoriesItems, gstPercentInput, division) {
  const eqTotal = priced(equipmentItems).reduce((s, i) => s + lineTotal(i), 0);
  const accTotal = priced(accessoriesItems).reduce((s, i) => s + lineTotal(i), 0);
  const subtotal = eqTotal + accTotal;
  const docGst = gstPercentInput === '' || gstPercentInput == null ? 18 : Number(gstPercentInput);

  let eqGst;
  let accGst;
  let gstAmount;
  if (division === 'Solar') {
    eqGst = gstOf(equipmentItems, 18);
    accGst = gstOf(accessoriesItems, 18);
    gstAmount = eqGst + accGst;
  } else if (hasOwnGst(equipmentItems) || hasOwnGst(accessoriesItems)) {
    eqGst = gstOf(equipmentItems, docGst);
    accGst = gstOf(accessoriesItems, docGst);
    gstAmount = eqGst + accGst;
  } else {
    gstAmount = Math.round((subtotal * docGst) / 100);
    eqGst = Math.round((eqTotal * docGst) / 100);
    accGst = Math.round((accTotal * docGst) / 100);
  }

  return {
    eqTotal,
    accTotal,
    subtotal,
    gstPercent: division === 'Solar' ? null : docGst,
    perItemGst: division === 'Solar' || hasOwnGst(equipmentItems) || hasOwnGst(accessoriesItems),
    equipmentGstAmount: eqGst,
    accessoriesGstAmount: accGst,
    gstAmount,
    grandTotal: subtotal + gstAmount,
  };
}

/* What stops a quotation being saved, in words the person can act on --
   the website's quotationValidation.js, word for word. */
export function quotationProblem(form) {
  const f = form || {};
  if (!String(f.division || '').trim()) return 'Choose a division before saving.';
  if (!String(f.customerName || '').trim()) return 'Enter the customer name before saving.';
  return '';
}
