'use strict';

const crypto = require('crypto');
const { ServiceError } = require('../errors');
const { bulkUpsertFromLineItems } = require('./itemNameService');
const { getEffectiveDivisions } = require('./subscriptionService');
const { PRESET_CODES } = require('./quotationPresets');
const cascade = require('./salesOrderCascade');
const { generateScheduledVisits, computeOneYearWarrantyEndDate } = require('./shared/warranty');
const amcInstalments = require('./shared/amcInstalments');

/**
 * Quotation business logic.
 *
 * Quotation is a first-class commercial document for Sales/Finance.
 *
 * Owner decision (14 Nov 2026): it is also the middle of the only route a
 * job takes. The flow is Enquiry → Quotation → Sales Order; there is no
 * longer a way to turn an enquiry straight into a sales order, so the
 * conversion cascade that used to live on the enquiry now runs from here
 * (convertQuotationToSalesOrder, below).
 */

const ROW_TYPES = ['item', 'sub', 'heading', 'spec'];
// Owner decision (14 Nov 2026): who may turn an accepted quotation into the
// sales order — the roles that could convert an enquiry before, plus the
// Solar Manager.
const CONVERT_ROLES = Object.freeze(['sales', 'admin', 'solar_pm']);

/*
 * Owner request (18 Nov 2026): "add edit option to Sales order and
 * quotation ... in Project manager login." A division Manager could see the
 * quotation their site was won on but not open the register or correct one.
 *
 * They read and edit as sales does — prices included, any status (owner's
 * decision, asked and answered) — but only within their own division, the
 * rule their Projects and Sales Orders lists already follow. Raising a new
 * quotation, duplicating one, deleting one and exporting the register stay
 * with the commercial roles; none of those was asked for.
 *
 * These lists live here, beside the rule they encode, even though the
 * quotation routes are what apply them: a permission worth reading is worth
 * finding in the service.
 */
const PM_DIVISION_FOR_ROLE = Object.freeze({ hvac_pm: 'HVAC', solar_pm: 'Solar', mep_pm: 'MEP' });
const PM_ROLES = Object.freeze(Object.keys(PM_DIVISION_FOR_ROLE));
/** Who may open the register and read a quotation. */
const VIEW_ROLES = Object.freeze(['super', 'admin', 'sales', 'finance', ...PM_ROLES]);
/** Who may change one. */
const EDIT_ROLES = Object.freeze(['super', 'admin', 'sales', 'finance', ...PM_ROLES]);
/** Who may raise, duplicate, delete or export — unchanged. */
const COMMERCIAL_ROLES = Object.freeze(['super', 'admin', 'sales', 'finance']);

/** The division a Manager is confined to, or '' for everyone else. */
function divisionScope(actorAuth) {
  return (actorAuth && PM_DIVISION_FOR_ROLE[actorAuth.role]) || '';
}

/**
 * Another division's quotation is not theirs to open or to change. 404, not
 * 403: which quotations exist elsewhere is not the business of someone who
 * may not read them — the same answer a sales order gives.
 */
function assertDivisionVisible(actorAuth, quotation) {
  const mine = divisionScope(actorAuth);
  if (!mine || !quotation || quotation.division === mine) return;
  throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);
}

/**
 * The content a quotation starting point carries (owner request, 22 Oct 2026):
 * the wording that is the same on every offer of that kind. Customer details,
 * dates, status and the quotation number are never part of it.
 */
const TEMPLATE_FIELDS = [
  'subject', 'system', 'capacity', 'siteDescription', 'summaryText',
  'solarKw', 'solarTariffPerUnit',
  'technicalDescription', 'designApproval', 'benefitsOfSystem', 'designBy',
  'systemApprovedBy', 'gstPercent', 'offerValidity', 'delivery', 'notes',
  'excludedWorks', 'paymentTerms', 'equipmentItems', 'accessoriesItems',
];

/** A heading or specification row carries text only — never a price. */
function blankRow(item, idx, rowType) {
  return {
    ...item,
    rowType,
    sNo: null,
    qty: 0,
    supplyRate: 0,
    installationRate: 0,
    supplyAmount: 0,
    installationAmount: 0,
    totalAmount: 0,
    gstPercent: null,
    gstAmount: 0,
    amountWithGst: 0,
  };
}

function calculateLineTotals(items, division) {
  let number = 0; // only 'item' rows are numbered
  return items.map((item, idx) => {
    const rowType = ROW_TYPES.includes(item.rowType) ? item.rowType : 'item';
    if (rowType === 'heading' || rowType === 'spec') return blankRow(item, idx, rowType);
    const supplyAmount = (item.qty || 0) * (item.supplyRate || 0);
    const installationAmount = (item.qty || 0) * (item.installationRate || 0);
    const totalAmount = supplyAmount + installationAmount;
    // Per-item GST: Solar's flat table carries a GST % on every line
    // (default 18%, which is what the Solar form pre-fills); other divisions
    // use one GST % on the subtotal, so their lines keep GST only if given.
    const rawGst = item.gstPercent === '' || item.gstPercent === undefined ? null : item.gstPercent;
    const itemGst = rawGst != null ? Number(rawGst) : (division === 'Solar' ? 18 : null);
    const gstAmount = itemGst != null ? Math.round(totalAmount * itemGst / 100) : 0;
    const amountWithGst = itemGst != null ? totalAmount + gstAmount : totalAmount;
    if (rowType === 'item') number += 1;
    return {
      ...item,
      rowType,
      sNo: rowType === 'item' ? number : null,
      supplyAmount,
      installationAmount,
      totalAmount,
      gstPercent: itemGst,
      gstAmount,
      amountWithGst,
    };
  });
}

/** Rows that carry money; headings and specifications never do. */
function pricedRows(items) {
  return (items || []).filter((i) => {
    const t = i.rowType || 'item';
    return t !== 'heading' && t !== 'spec';
  });
}

/** True when at least one priced row sets its own GST %. */
function usesPerItemGst(items) {
  return pricedRows(items).some((i) => i.gstPercent !== null && i.gstPercent !== undefined);
}

/** GST of one section, each row at its own % (falling back to the document's). */
function sectionGstFromItems(items, fallbackPercent) {
  return pricedRows(items).reduce((sum, i) => {
    const pct = i.gstPercent !== null && i.gstPercent !== undefined ? Number(i.gstPercent) : fallbackPercent;
    return sum + Math.round((i.totalAmount || 0) * pct / 100);
  }, 0);
}

/*
 * Owner request (3 Dec 2026): "need a option to put discount Amount not
 * percentage and the discounted amount will be from sub total not from
 * grand total or grand total with GST only sub total."
 *
 * So: the discount is a figure in rupees, it is taken off the SUBTOTAL,
 * and GST is then charged on what is left (owner's choice, 3 Dec 2026) --
 * the ordinary treatment of a discount shown on the document. Where GST
 * is worked out line by line (Solar, or per-item GST on any division) the
 * lines themselves are not touched; their GST is scaled by the same
 * proportion the discount takes off the subtotal, so the tax still
 * follows the money actually being charged.
 *
 * No discount given means discountAmount is 0 and every figure is what it
 * was before this was added.
 */
function calculateTotals(equipmentItems, accessoriesItems, gstPercent, division, discountInput) {
  const eqSupply = equipmentItems.reduce((s, i) => s + (i.supplyAmount || 0), 0);
  const eqInstall = equipmentItems.reduce((s, i) => s + (i.installationAmount || 0), 0);
  const accSupply = accessoriesItems.reduce((s, i) => s + (i.supplyAmount || 0), 0);
  const accInstall = accessoriesItems.reduce((s, i) => s + (i.installationAmount || 0), 0);
  const eqTotal = eqSupply + eqInstall;
  const accTotal = accSupply + accInstall;
  const subtotal = eqTotal + accTotal;
  const docGst = gstPercent != null ? gstPercent : 18;

  /* A discount cannot be negative and cannot be more than the offer. */
  const wanted = Math.round(Number(discountInput) || 0);
  const discountAmount = Math.min(Math.max(wanted, 0), subtotal);
  const taxableAmount = subtotal - discountAmount;
  /* What is left as a proportion of what there was, for the per-line
     branches below. A subtotal of nothing cannot be discounted. */
  const kept = subtotal > 0 ? taxableAmount / subtotal : 1;

  let gst = docGst;
  let equipmentGstAmount;
  let accessoriesGstAmount;
  let gstAmount;

  if (division === 'Solar') {
    // DECISION (owner-approved, Completion order): a Solar quotation's GST is
    // the sum of its per-item GST, so the grand total equals the sum of the
    // lines' "Amount with GST" printed on the document.
    equipmentGstAmount = pricedRows(equipmentItems).reduce((a, i) => a + (i.gstAmount || 0), 0);
    accessoriesGstAmount = pricedRows(accessoriesItems).reduce((a, i) => a + (i.gstAmount || 0), 0);
    gstAmount = equipmentGstAmount + accessoriesGstAmount;
    gst = null;
  } else if (usesPerItemGst(equipmentItems) || usesPerItemGst(accessoriesItems)) {
    // OWNER REQUEST (22 Oct 2026): GST can be set per item on the Equipment
    // (high side) section of any division, not just Solar. Rows left blank
    // fall back to the quotation's own GST %, which is why that stays set.
    equipmentGstAmount = sectionGstFromItems(equipmentItems, docGst);
    accessoriesGstAmount = sectionGstFromItems(accessoriesItems, docGst);
    gstAmount = equipmentGstAmount + accessoriesGstAmount;
  } else {
    // Unchanged: one GST % on the subtotal.
    gstAmount = Math.round(subtotal * docGst / 100);
    equipmentGstAmount = Math.round(eqTotal * docGst / 100);
    accessoriesGstAmount = Math.round(accTotal * docGst / 100);
  }

  /*
   * The section figures above stay as they always were -- gross, section by
   * section -- so every document without a discount prints exactly what it
   * printed before. The discount is a concession on the whole offer, shown
   * once at the bottom, and the GST actually charged follows the money
   * actually being charged.
   */
  if (discountAmount > 0) gstAmount = Math.round(gstAmount * kept);

  const grandTotal = taxableAmount + gstAmount;
  return {
    equipmentSupplyTotal: eqSupply,
    equipmentInstallTotal: eqInstall,
    equipmentTotal: eqTotal,
    equipmentGstAmount,
    accessoriesSupplyTotal: accSupply,
    accessoriesInstallTotal: accInstall,
    accessoriesTotal: accTotal,
    accessoriesGstAmount,
    subtotal,
    discountAmount,
    taxableAmount,
    gstPercent: gst,
    gstAmount,
    grandTotal,
  };
}

async function generateQuotationNumber(companyId, deps) {
  const seq = await deps.counterRepo.getNextSequence(companyId, 'quotation');
  // Get company prefix
  let prefix = 'QTN';
  if (deps.companyRepo) {
    const company = await deps.companyRepo.findById(companyId);
    if (company && company.quotationPrefix) prefix = company.quotationPrefix;
  }
  return `${prefix}-${String(seq).padStart(4, '0')}`;
}

async function createQuotation(companyId, data, actorId, deps) {
  if (!data.division) throw new ServiceError('Division is required.');
  if (!data.customerName) throw new ServiceError('Customer name is required.');

  // Validate division entitlement
  const divisions = await getEffectiveDivisions(companyId, deps);
  if (!divisions.includes(data.division)) {
    throw new ServiceError(
      `Division "${data.division}" is not available for this company.`,
      'DIVISION_NOT_ENTITLED',
      403
    );
  }

  // Generate quotation number
  const quotationNumber = await generateQuotationNumber(companyId, deps);

  // Calculate line item amounts
  const equipmentItems = calculateLineTotals(data.equipmentItems || [], data.division);
  const accessoriesItems = calculateLineTotals(data.accessoriesItems || [], data.division);
  const totals = calculateTotals(equipmentItems, accessoriesItems, data.gstPercent, data.division, data.discountAmount);

  // Owner decision (16 Nov 2026): a client quoted for joins the client
  // directory by itself. A side effect, never allowed to fail the save.
  await require('./clientService').rememberClient(
    {
      companyName: data.customerName,
      phone: data.customerPhone,
      email: data.customerEmail,
      address: data.customerAddress,
      gst: data.customerGst,
      source: 'quotation',
    },
    // createQuotation is given a companyId and an actor id, not an auth
    // object; rememberClient needs only the company.
    { companyId },
    deps
  );

  const quotation = await deps.quotationRepo.create({
    companyId,
    quotationNumber,
    // Owner request (14 Nov 2026): the lead this was quoted for, so the
    // chain enquiry → quotation → sales order is unbroken.
    enquiryId: data.enquiryId || null,
    // Owner request (17 Nov 2026): which client this was raised for, when
    // one was picked from the directory. Left off otherwise.
    ...(data.clientId ? { clientId: data.clientId } : {}),
    division: data.division,
    offerType: PRESET_CODES.includes(data.offerType) ? data.offerType : '',
    status: data.status || 'Draft',
    customerName: data.customerName,
    customerAddress: data.customerAddress || '',
    customerPhone: data.customerPhone || '',
    customerEmail: data.customerEmail || '',
    customerGst: data.customerGst || '',
    // Owner request (17 Nov 2026): which person at the client this offer is
    // for. Their number is already in customerPhone; these carry who it was,
    // and the PDF prints them as "Kind Attn:".
    contactName: data.contactName || '',
    contactDesignation: data.contactDesignation || '',
    subject: data.subject || '',
    system: data.system || '',
    capacity: data.capacity || '',
    siteDescription: data.siteDescription || '',
    summaryText: data.summaryText || '',
    solarKw: Number(data.solarKw) || 0,
    solarTariffPerUnit: data.solarTariffPerUnit === undefined || data.solarTariffPerUnit === null || data.solarTariffPerUnit === ''
      ? 13 : Number(data.solarTariffPerUnit) || 0,
    technicalDescription: data.technicalDescription || '',
    designApproval: data.designApproval || '',
    benefitsOfSystem: data.benefitsOfSystem || '',
    designBy: data.designBy || '',
    systemApprovedBy: data.systemApprovedBy || '',
    equipmentItems,
    accessoriesItems,
    ...totals,
    paymentTerms: Array.isArray(data.paymentTerms) ? data.paymentTerms : [],
    paymentTermTemplateId: data.paymentTermTemplateId || null,
    offerValidity: data.offerValidity || '',
    delivery: data.delivery || '',
    excludedWorks: data.excludedWorks || [],
    notes: data.notes || '',
    date: data.date || new Date(),
    createdBy: actorId,
    lastEditedBy: actorId,
  });

  // Upsert item names (save timing: only on document save)
  const allItems = [
    ...equipmentItems.map(i => ({ ...i, section: 'Equipment' })),
    ...accessoriesItems.map(i => ({ ...i, section: 'Accessories' })),
  ];
  /* Owner request (3 Dec 2026): the item library remembers the AMOUNT too,
     and which quotation it was quoted on. */
  await bulkUpsertFromLineItems(companyId, data.division, allItems, deps, {
    quotationId: quotation.id,
    quotationNumber: quotation.quotationNumber,
    customerName: quotation.customerName,
    usedAt: new Date(),
  });

  return quotation;
}

async function updateQuotation(companyId, quotationId, data, actorId, deps) {
  const existing = await deps.quotationRepo.findById(companyId, quotationId);
  if (!existing) throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);

  // If division changed, validate entitlement
  if (data.division && data.division !== existing.division) {
    const divisions = await getEffectiveDivisions(companyId, deps);
    if (!divisions.includes(data.division)) {
      throw new ServiceError(
        `Division "${data.division}" is not available for this company.`,
        'DIVISION_NOT_ENTITLED',
        403
      );
    }
  }

  const patch = {};
  const simpleFields = [
    'status', 'division', 'customerName', 'customerAddress', 'customerPhone',
    'customerEmail', 'customerGst', 'contactName', 'contactDesignation',
    'subject', 'system', 'capacity',
    'siteDescription', 'summaryText', 'technicalDescription', 'designApproval',
    'solarKw', 'solarTariffPerUnit',
    'benefitsOfSystem', 'designBy', 'systemApprovedBy', 'offerType',
    'paymentTerms', 'paymentTermTemplateId', 'offerValidity', 'delivery',
    'excludedWorks', 'notes', 'date', 'revision',
  ];
  for (const f of simpleFields) {
    if (data[f] !== undefined) {
      // Ensure array fields stay arrays (guard against string input)
      if ((f === 'paymentTerms' || f === 'excludedWorks') && !Array.isArray(data[f])) {
        patch[f] = [];
      } else {
        patch[f] = data[f];
      }
    }
  }

  // Recalculate line items if provided
  const divisionChanged = data.division && data.division !== existing.division;
  if (data.equipmentItems !== undefined || data.accessoriesItems !== undefined || divisionChanged
    || (data.gstPercent !== undefined && data.gstPercent !== existing.gstPercent)
    || (data.discountAmount !== undefined && Number(data.discountAmount) !== (existing.discountAmount || 0))) {
    const division = data.division || existing.division;
    const eqItems = calculateLineTotals(data.equipmentItems || existing.equipmentItems || [], division);
    const accItems = calculateLineTotals(data.accessoriesItems || existing.accessoriesItems || [], division);
    const totals = calculateTotals(
      eqItems,
      accItems,
      data.gstPercent != null ? data.gstPercent : existing.gstPercent,
      division,
      data.discountAmount !== undefined ? data.discountAmount : existing.discountAmount
    );
    patch.equipmentItems = eqItems;
    patch.accessoriesItems = accItems;
    Object.assign(patch, totals);

    // Upsert item names
    const allItems = [
      ...eqItems.map(i => ({ ...i, section: 'Equipment' })),
      ...accItems.map(i => ({ ...i, section: 'Accessories' })),
    ];
    await bulkUpsertFromLineItems(companyId, division, allItems, deps, {
      quotationId: existing.id,
      quotationNumber: existing.quotationNumber,
      customerName: data.customerName || existing.customerName,
      usedAt: new Date(),
    });
  }

  patch.lastEditedBy = actorId;
  return deps.quotationRepo.updateFields(companyId, quotationId, patch);
}

async function getQuotation(companyId, quotationId, deps) {
  const q = await deps.quotationRepo.findById(companyId, quotationId);
  if (!q) throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);
  /*
   * Whether accepting this one raises an AMC or a sales order (owner
   * request, 14 Dec 2026). The lead decides it, and the screen cannot see
   * the lead, so the answer is settled here — one place, so the button and
   * the endpoint can never disagree. A quotation with no lead behind it is
   * an ordinary quote.
   */
  let isAmc = false;
  let enquiryName = '';
  if (q.enquiryId && deps.enquiryRepo && deps.enquiryRepo.findById) {
    try {
      const enquiry = await deps.enquiryRepo.findById(companyId, String(q.enquiryId));
      isAmc = isAmcQuotation(enquiry);
      // What the job is called (owner, 14 Dec 2026) — the convert screen
      // pre-fills the project name from this, as the server does.
      enquiryName = (enquiry && enquiry.name) || '';
    } catch {
      /* A quotation that cannot reach its lead still opens, as an ordinary one. */
    }
  }
  return { ...q, isAmcQuotation: isAmc, enquiryName };
}

async function listQuotations(companyId, filters, deps) {
  return deps.quotationRepo.listByCompany(companyId, filters);
}

async function duplicateQuotation(companyId, quotationId, actorId, deps) {
  const source = await deps.quotationRepo.findById(companyId, quotationId);
  if (!source) throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);

  const quotationNumber = await generateQuotationNumber(companyId, deps);
  // pdfToken is dropped deliberately: it keys the client-facing link and is
  // unique per quotation. Carrying it over would either be refused by the
  // unique index or, worse, point two quotations at one link. The copy gets
  // its own token the first time someone asks for its PDF link.
  const { id, _id, quotationNumber: _qn, createdAt, updatedAt, pdfToken, ...rest } = source;
  return deps.quotationRepo.create({
    ...rest,
    quotationNumber,
    status: 'Draft',
    revision: 0,
    createdBy: actorId,
    lastEditedBy: actorId,
    date: new Date(),
  });
}

/**
 * Quotation → SalesOrder (owner decision, 14 Nov 2026).
 *
 * The one way a job becomes an order. It replaces the enquiry's own
 * Convert, which has been removed: a sales order now exists because a
 * customer accepted a quotation, and the order records which one.
 *
 * What it does, in one transaction, so it cannot half-happen:
 *   1. refuses a quotation that is Rejected or Cancelled, or one already
 *      converted (guarded again by SalesOrder's unique quotationId index);
 *   2. marks the quotation Accepted;
 *   3. where the quotation came from an enquiry, marks that enquiry Won
 *      with the same remark and follow-up line the old path wrote — and
 *      refuses if it is no longer Open, exactly as before;
 *   4. runs the shared creation cascade: the SalesOrder, its Project on the
 *      division's first stage with the division's checklist, one Payment
 *      per milestone, and the two notifications.
 *
 * The draft is seeded from the quotation — division, customer, site,
 * grand total — and anything the person typed on the sales-order form
 * wins over it, the same way the enquiry's own values used to be
 * overridable.
 */
async function convertQuotationToSalesOrder(quotationId, soOverrides, actorAuth, deps) {
  const companyId = actorAuth && actorAuth.companyId;
  if (!companyId) throw new ServiceError('No company context for this account.', 'NO_COMPANY_CONTEXT', 403);
  // The same gate the enquiry's own Convert carried, plus the Solar Manager,
  // which runs solar sales end to end.
  if (!CONVERT_ROLES.includes(actorAuth.role)) {
    throw new ServiceError(
      `Role "${actorAuth.role}" is not permitted to turn a quotation into a sales order (must be ${CONVERT_ROLES.join(', ')}).`,
      'FORBIDDEN',
      403
    );
  }

  const quotation = await deps.quotationRepo.findById(companyId, quotationId);
  if (!quotation) throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);
  if (quotation.status === 'Rejected' || quotation.status === 'Cancelled') {
    throw new ServiceError(
      `A ${quotation.status} quotation cannot become a sales order.`,
      'QUOTATION_NOT_CONVERTIBLE',
      409
    );
  }
  const already = await deps.salesOrderRepo.findByQuotationId(companyId, quotationId);
  if (already) {
    throw new ServiceError('This quotation has already become a sales order.', 'DUPLICATE_CONVERSION', 409);
  }

  const enquiryId = quotation.enquiryId ? String(quotation.enquiryId) : null;
  let enquiry = null;
  if (enquiryId) {
    enquiry = await deps.enquiryRepo.findById(companyId, enquiryId);
    // The quotation names a lead; if it is not this company's, the link is
    // broken and the order is refused rather than made without it.
    if (!enquiry) throw new ServiceError('Enquiry not found.', 'NOT_FOUND', 404);
    if (enquiry.status !== 'Open') {
      throw new ServiceError('Only an Open Enquiry can be converted to a SalesOrder.', 'ENQUIRY_NOT_OPEN', 409);
    }
    const existingSo = await deps.salesOrderRepo.findByEnquiryId(companyId, enquiryId);
    if (existingSo) {
      throw new ServiceError('This Enquiry has already been converted to a SalesOrder.', 'DUPLICATE_CONVERSION', 409);
    }
  }

  let actorName = actorAuth.name;
  if (!actorName && deps.userRepoForEnquiry) {
    const actorUser = await deps.userRepoForEnquiry.findById(actorAuth.userId);
    actorName = actorUser ? actorUser.name : '';
  }

  // What the quotation already knows, under anything the form says.
  const given = soOverrides || {};
  // The customer on the quotation fills contact 1, field by field, so a form
  // that names a different person keeps the number we already hold.
  const givenContacts = Array.isArray(given.contacts) ? given.contacts : [];
  const c0 = givenContacts[0] || {};
  const contacts = [
    {
      name: c0.name !== undefined ? c0.name : (quotation.customerName || ''),
      designation: c0.designation || '',
      phone: c0.phone !== undefined ? c0.phone : (quotation.customerPhone || ''),
      email: c0.email !== undefined ? c0.email : (quotation.customerEmail || ''),
    },
    givenContacts[1] || {},
  ];
  const overrides = {
    division: quotation.division,
    /*
     * Owner, 14 Dec 2026: "the name we type in enquiry will be the project
     * name" -- for every kind of enquiry, not only AMC -- and then, plainly:
     * "subject name is not project name site name or customer name should be
     * project name".
     *
     * So the subject is NOT in this chain at all. It is a line about the
     * offer ("VRF Air-conditioning Offer") and names no site. The lead's own
     * name is what the job is called; a quotation raised with no lead behind
     * it falls back to the customer, never to the subject.
     */
    projectName: (enquiry && enquiry.name) || quotation.customerName || '',
    siteAddress: quotation.customerAddress || '',
    totalCost: quotation.grandTotal || 0,
    /*
     * Owner, 28 Dec 2026: "the machine(equipment) installation total should
     * not be added in highside but it should go in the low side."
     *
     * The high side is the machines themselves, so it takes the equipment
     * SUPPLY total alone. Installing them is low-side work like any other,
     * so the equipment installation goes in with the accessories. The two
     * still come to the same money; it is now split where the work is.
     * Both figures are overridable by the form below.
     */
    highSideSelling: quotation.equipmentSupplyTotal || 0,
    lowSideCost: (quotation.accessoriesTotal || 0) + (quotation.equipmentInstallTotal || 0),
    ...given,
    contacts,
  };
  const draft = cascade.buildSalesOrderDraft(null, overrides, actorName);
  draft.division = (soOverrides && soOverrides.division) || quotation.division;
  cascade.validateSalesOrderDraft(draft);

  const divisions = await getEffectiveDivisions(companyId, deps);
  if (!divisions.includes(draft.division)) {
    throw new ServiceError(
      `Division "${draft.division}" is not available for this company.`,
      'DIVISION_NOT_ENTITLED',
      403
    );
  }

  return deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    const orderNumber = await txnDeps.counterRepo.getNextSequence(companyId, 'salesOrder', session);

    // The same literal strings the enquiry path wrote, so a lead's history
    // reads the same before and after this change.
    const remark = `Converted to SO-${orderNumber}`;
    const logText = `Confirmed. SO-${orderNumber} created.`;

    let wonEnquiry = null;
    if (enquiryId && enquiry) {
      wonEnquiry = await txnDeps.enquiryRepo.markWonIfOpen(
        companyId,
        enquiryId,
        { remark, logEntry: { date: new Date(), text: logText } },
        session
      );
      if (!wonEnquiry) {
        // Lost the race — somebody changed the lead's status first.
        throw new ServiceError('Only an Open Enquiry can be converted to a SalesOrder.', 'ENQUIRY_NOT_OPEN', 409);
      }
    }

    const accepted = await txnDeps.quotationRepo.updateFields(companyId, quotationId, { status: 'Accepted' });

    const { salesOrder, project, payments, notifications } = await cascade.runCreationCascade({
      draft,
      orderNumber,
      companyId,
      enquiryId,
      quotationId,
      // Owner request (17 Nov 2026): the client travels down the chain.
      clientId: quotation.clientId || null,
      session,
      deps: txnDeps,
    });

    return { quotation: accepted || quotation, enquiry: wonEnquiry, salesOrder, project, payments, notifications };
  });
}

/* ================= AMC QUOTATION -> AMC RECORD ================= */

/**
 * Is this quotation an AMC one?
 *
 * Owner decision (14 Dec 2026): the lead says so. An enquiry raised with
 * segment "AMC" is a maintenance enquiry, and the quotation against it is a
 * maintenance quote however it is worded. A quotation with no lead behind
 * it, or one against a lead for installation work, is an ordinary quote and
 * goes the sales-order way as before.
 *
 * Exported because the quotation screen asks the same question to decide
 * which button to show, and the two must never disagree.
 */
function isAmcQuotation(enquiry) {
  return Boolean(enquiry && enquiry.segment === 'AMC');
}

/** One calendar year less a day, the same term a warranty gets. */
function oneYearTerm(startDate) {
  return computeOneYearWarrantyEndDate(startDate);
}

/**
 * Accepted AMC quotation -> a cover in the AMC / PM list.
 *
 * Owner request (14 Dec 2026): "this is an amc enquiry and after the quote
 * is accepted it should directly to service in AMC/PM list."
 *
 * No sales order and no project are made — his decision, and the right one:
 * there is nothing to execute and no checklist to work through. The money
 * is tracked by the AMC's own payment, which Finance marks paid.
 *
 * The record is created at once rather than through a form (his decision),
 * so the defaults have to be ones that are safe to correct afterwards:
 * quarterly visits, starting today, for one year. Everything the quotation
 * does know — the customer, the site, the address, the phone, the contact,
 * the capacity, the amount — is carried over, and the whole record is
 * editable on the AMC screen.
 *
 * The lead is marked Won and the quotation Accepted, exactly as the
 * sales-order path does, so a maintenance lead reads the same as any other.
 */
async function convertQuotationToAmc(quotationId, input, actorAuth, deps) {
  const companyId = actorAuth && actorAuth.companyId;
  if (!companyId) throw new ServiceError('No company context for this account.', 'NO_COMPANY_CONTEXT', 403);
  // The same people who may turn a quotation into an order may turn an AMC
  // quotation into a cover: it is the same act, on the same document.
  if (!CONVERT_ROLES.includes(actorAuth.role)) {
    throw new ServiceError(
      `Role "${actorAuth.role}" is not permitted to accept a quotation (must be ${CONVERT_ROLES.join(', ')}).`,
      'FORBIDDEN',
      403
    );
  }

  const quotation = await deps.quotationRepo.findById(companyId, quotationId);
  if (!quotation) throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);
  if (quotation.status === 'Rejected' || quotation.status === 'Cancelled') {
    throw new ServiceError(
      `A ${quotation.status} quotation cannot become an AMC.`,
      'QUOTATION_NOT_CONVERTIBLE',
      409
    );
  }

  const enquiryId = quotation.enquiryId ? String(quotation.enquiryId) : null;
  const enquiry = enquiryId ? await deps.enquiryRepo.findById(companyId, enquiryId) : null;
  if (enquiryId && !enquiry) throw new ServiceError('Enquiry not found.', 'NOT_FOUND', 404);
  if (!isAmcQuotation(enquiry)) {
    throw new ServiceError(
      'This quotation is not against an AMC enquiry, so it becomes a sales order rather than an AMC.',
      'NOT_AN_AMC_QUOTATION',
      400
    );
  }
  /*
   * One quotation raises one cover. Unlike the warranty path, this IS
   * guarded: the button sits on a screen anybody may press twice. It is
   * asked BEFORE the lead's status, because a second press finds the lead
   * already Won and "only an Open Enquiry" would be a confusing way to say
   * "you have already done this".
   */
  const existing = await deps.contractRepo.listByCompany(companyId);
  const already = (existing || []).find(
    (c) => c.originatingQuotationId && String(c.originatingQuotationId) === String(quotationId)
  );
  if (already) {
    throw new ServiceError('This quotation has already become an AMC record.', 'DUPLICATE_CONVERSION', 409);
  }

  if (enquiry.status !== 'Open') {
    throw new ServiceError('Only an Open Enquiry can be accepted.', 'ENQUIRY_NOT_OPEN', 409);
  }

  const startDate = new Date();
  const contacts = quotation.customerName
    ? [{
      name: quotation.customerName || '',
      designation: '',
      phone: quotation.customerPhone || '',
      email: quotation.customerEmail || '',
    }]
    : [];

  const draft = {
    companyId,
    customer: quotation.customerName || '',
    ...(quotation.division ? { division: quotation.division } : {}),
    phone: quotation.customerPhone || '',
    contacts,
    email: quotation.customerEmail || '',
    /*
     * Owner, 14 Dec 2026: "subject name is not project name site name or
     * customer name should be project name." So the site is the lead's own
     * name — "Sneh Resort" — and never the quotation's subject, which is a
     * sentence about the offer and reads badly in a Site column. A lead
     * saved without a name falls back to the customer.
     */
    site: enquiry.name || quotation.customerName || 'AMC',
    address: quotation.customerAddress || '',
    clientId: quotation.clientId || null,
    capacity: quotation.capacity || '',
    make: '',
    equipmentModel: '',
    equipmentType: '',
    startDate,
    endDate: oneYearTerm(startDate),
    // Correct these on the AMC screen if the cover was sold differently.
    amcType: 'Quarterly',
    category: 'AMC',
    amount: quotation.grandTotal || 0,
    scheduledVisits: generateScheduledVisits(startDate, 'Quarterly'),
    extraSites: [],
    originatingProjectId: null,
    originatingQuotationId: quotationId,
  };

  /*
   * How the cover is paid for (owner request, 14 Dec 2026), chosen on the
   * accept screen. Nothing sent means the whole amount, which is how an AMC
   * is billed unless somebody says otherwise.
   */
  const plan = amcInstalments.readPlan(input && input.paymentPlan, {
    visitCount: draft.scheduledVisits.length,
    total: draft.amount,
  });
  draft.amcPaymentPlan = plan;

  return deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;

    // The same shape of words the sales-order path writes, so a lead's
    // history reads the same whichever way it was won.
    const remark = `Converted to AMC: ${draft.site}`;
    const logText = `Confirmed. AMC record created from ${quotation.quotationNumber || 'the quotation'}.`;

    const wonEnquiry = await txnDeps.enquiryRepo.markWonIfOpen(
      companyId,
      enquiryId,
      { remark, logEntry: { date: new Date(), text: logText } },
      session
    );
    if (!wonEnquiry) {
      // Lost the race — somebody changed the lead's status first.
      throw new ServiceError('Only an Open Enquiry can be accepted.', 'ENQUIRY_NOT_OPEN', 409);
    }

    const contract = await txnDeps.contractRepo.create(draft, session);
    const accepted = await txnDeps.quotationRepo.updateFields(companyId, quotationId, { status: 'Accepted' });

    await txnDeps.notificationRepo.create(
      {
        companyId,
        text: `AMC won: "${draft.site}" is now under maintenance cover — quarterly PM scheduled.`,
        date: new Date(),
        targetRoles: ['service_mgr', 'admin'],
        readByUserIds: [],
      },
      session
    );

    /*
     * Owner request (14 Dec 2026): "even AMC payment should come under
     * finance in pending payment." Paid in one go, the whole amount is
     * raised the moment the cover exists, so Finance can collect in advance
     * (his decision). The by-visit plans raise theirs as the team finishes
     * visits — see contractService.completePmVisitForContract.
     */
    /*
     * What falls due the moment the cover exists: the whole amount of a
     * "total" plan, or the advance of an "advance" one (17 Dec 2026). The
     * by-visit payments are raised as the team finishes visits -- see
     * contractService.completePmVisitForContract.
     */
    let payment = null;
    const totalDueNow = amcInstalments.amountForInstalment(plan, 0);
    if ((plan.mode === 'total' || plan.mode === 'advance') && totalDueNow > 0) {
      payment = await txnDeps.paymentRepo.create(
        {
          companyId,
          projectOrReference: `${draft.site} (AMC)`,
          personName: draft.customer,
          phone: draft.phone,
          amount: totalDueNow,
          remark: amcInstalments.instalmentRemark(plan.mode, 0, amcInstalments.instalmentCount(plan.mode), plan),
          lastCallDate: null,
          discussionNotes: '',
          nextCallDate: null,
          status: 'Pending',
          salesOrderId: null,
          milestoneIndex: null,
          contractId: contract.id,
          amcInstalmentIndex: 0,
          partPayments: [],
          // Raised, not merely pending: the owner's words are "the payment
          // will be raised to finance so they will talk to customer".
          raisedToFinance: {
            raisedByUserId: actorAuth.userId,
            raisedByRole: actorAuth.role,
            raisedDate: new Date(),
            collectByDate: null,
            priority: 'Normal',
            note: 'AMC accepted',
          },
          receivedDate: null,
        },
        session
      );
      await txnDeps.notificationRepo.create(
        {
          companyId,
          text: `AMC payment due: "${draft.site}" — ${totalDueNow} to collect.`,
          date: new Date(),
          targetRoles: ['finance', 'admin'],
          readByUserIds: [],
        },
        session
      );
    }

    return { quotation: accepted || quotation, enquiry: wonEnquiry, contract, payment };
  });
}

async function deleteQuotation(companyId, quotationId, deps) {
  const q = await deps.quotationRepo.findById(companyId, quotationId);
  if (!q) throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);
  if (q.status !== 'Draft' && q.status !== 'Cancelled') {
    throw new ServiceError('Only Draft or Cancelled quotations can be deleted.');
  }
  await deps.quotationRepo.delete(companyId, quotationId);
  return { deleted: true };
}

const PDF_TOKEN_RE = /^[a-f0-9]{48}$/;

function newPdfToken() {
  return crypto.randomBytes(24).toString('hex');
}

/**
 * The client-facing link for this quotation's PDF. Any member of the
 * quotation's company may fetch it (same tenant gate as reading it).
 * Quotations created before this feature get a token on first request.
 */
async function getPdfLink(companyId, quotationId, deps) {
  const q = await deps.quotationRepo.findById(companyId, quotationId);
  if (!q) throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);
  if (q.pdfToken) return { pdfToken: q.pdfToken };
  const updated = await deps.quotationRepo.setPdfTokenIfMissing(companyId, quotationId, newPdfToken());
  return { pdfToken: updated.pdfToken };
}

/**
 * Public (no login) PDF for the customer, addressed only by the
 * unguessable token in the link they were sent. Returns { filename, pdf }.
 */
async function renderPublicQuotation(token, deps) {
  if (typeof token !== 'string' || !PDF_TOKEN_RE.test(token)) {
    throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);
  }
  const q = await deps.quotationRepo.findByPdfToken(token);
  if (!q) throw new ServiceError('Quotation not found.', 'NOT_FOUND', 404);
  const company = (await deps.companyRepo.findById(q.companyId)) || {};
  // Loaded on demand so the rest of the Quotation module never depends on
  // the PDF library being installed.
  const { buildQuotationPdf } = require('./quotationPdf');
  const pdf = await buildQuotationPdf({ company, quotation: q });
  return { filename: `Quotation-${q.quotationNumber || 'quotation'}.pdf`, pdf };
}

async function exportQuotationsCsv(companyId, deps) {
  const quotations = await deps.quotationRepo.listByCompany(companyId, {});
  const header = 'Quotation No,Date,Division,Customer,Subject,System,Status,Equipment Total,Accessories Total,Subtotal,GST,Grand Total';
  const rows = quotations.map(q => [
    q.quotationNumber,
    q.date ? new Date(q.date).toISOString().split('T')[0] : '',
    q.division,
    `"${(q.customerName || '').replace(/"/g, '""')}"`,
    `"${(q.subject || '').replace(/"/g, '""')}"`,
    `"${(q.system || '').replace(/"/g, '""')}"`,
    q.status,
    q.equipmentTotal || 0,
    q.accessoriesTotal || 0,
    q.subtotal || 0,
    q.gstAmount || 0,
    q.grandTotal || 0,
  ].join(','));
  return [header, ...rows].join('\n');
}

module.exports = {
  convertQuotationToSalesOrder,
  convertQuotationToAmc,
  isAmcQuotation,
  TEMPLATE_FIELDS,
  VIEW_ROLES,
  EDIT_ROLES,
  COMMERCIAL_ROLES,
  PM_ROLES,
  divisionScope,
  assertDivisionVisible,
  usesPerItemGst,
  calculateLineTotals,
  calculateTotals,
  generateQuotationNumber,
  createQuotation,
  updateQuotation,
  getQuotation,
  listQuotations,
  duplicateQuotation,
  deleteQuotation,
  exportQuotationsCsv,
  getPdfLink,
  renderPublicQuotation,
};
