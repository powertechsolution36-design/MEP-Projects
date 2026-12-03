'use strict';

const { Schema, model } = require('mongoose');
const { DIVISIONS } = require('./shared/enums');

/**
 * quotations — first-class commercial document for Sales/Finance.
 *
 * Supports Equipment + Accessories sections (NOT "High Side" / "Low Side").
 * Line items carry per-document pricing — no permanent price memory.
 * Layout varies by division (HVAC columns differ from Solar).
 */

const lineItemSchema = new Schema(
  {
    // 'item'    a priced line, numbered 1,2,3… within its section
    // 'sub'     a priced line with no number, sitting under a group heading
    //           (Ducted/VRF "24 G", "22 G", "Canvas Connection" …)
    // 'heading' a bold sub-heading inside a section (OUTDOOR UNITS, INDOOR
    //           UNITS, "Supply & Installation of Ducting & Accessories" …)
    // 'spec'    a specification paragraph that carries no price
    // Ducted and VRF offers need all four; a Split offer uses only 'item'.
    rowType: { type: String, enum: ['item', 'sub', 'heading', 'spec'], default: 'item' },
    // Set by the server: the running number of 'item' rows; null on the rest.
    sNo: { type: Number, default: null },
    description: { type: String, required: true },
    unit: { type: String, default: 'Nos' },
    qty: { type: Number, default: 0, min: 0 },
    supplyRate: { type: Number, default: 0 },
    installationRate: { type: Number, default: 0 },
    supplyAmount: { type: Number, default: 0 },
    installationAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, default: 0 },
    // Per-item GST (used by Solar — flat table with per-item GST%)
    gstPercent: { type: Number, default: null },
    gstAmount: { type: Number, default: 0 },
    amountWithGst: { type: Number, default: 0 },
  },
  { _id: false }
);

const paymentTermRowSchema = new Schema(
  {
    sequence: { type: Number, required: true },
    section: { type: String, default: '' }, // 'Equipment', 'Accessories', or ''
    label: { type: String, default: '' },
    percentage: { type: String, default: '' }, // may be text like "100%" or descriptive
    triggerEvent: { type: String, default: '' },
    wording: { type: String, default: '' },
  },
  { _id: false }
);

const quotationSchema = new Schema(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
    },
    // Owner request (14 Nov 2026): the lead this quotation was raised from,
    // so the chain enquiry -> quotation -> sales order is unbroken. Null for
    // a quotation typed up without a lead behind it. Not unique: one lead
    // may be quoted more than once.
    enquiryId: { type: Schema.Types.ObjectId, ref: 'Enquiry', default: null },
    // Owner request (17 Nov 2026): a quotation raised after picking a client
    // from the directory records which client it is for, so their history is
    // exact rather than matched on a typed name. Absent on everything older,
    // which is matched by name and number instead (clientService).
    clientId: { type: Schema.Types.ObjectId, ref: 'Client' },
    quotationNumber: { type: String, required: true },
    revision: { type: Number, default: 0 },
    division: {
      type: String,
      enum: DIVISIONS,
      required: true,
    },
    // Which kind of offer this is — 'split' | 'ducted' | 'vrf' | 'solar', or
    // '' for one started from scratch (owner request, 23 Oct 2026). It records
    // the built-in starting point the document was opened from; it changes
    // nothing about how the quotation prices or prints.
    offerType: { type: String, default: '' },
    status: {
      type: String,
      enum: ['Draft', 'Sent', 'Accepted', 'Rejected', 'Revised', 'Cancelled'],
      default: 'Draft',
    },

    // Customer details
    customerName: { type: String, default: '' },
    customerAddress: { type: String, default: '' },
    customerPhone: { type: String, default: '' },
    customerEmail: { type: String, default: '' },
    customerGst: { type: String, default: '' },
    // Owner request (17 Nov 2026): WHICH person at the client this offer is
    // for, chosen from the people on their record rather than typed. Their
    // number goes in customerPhone, which is the field the team already
    // dials; these two are what the document says in its "Kind Attn:" line.
    // Blank on a quotation raised without picking anyone, and the line is
    // simply not printed then.
    contactName: { type: String, default: '' },
    contactDesignation: { type: String, default: '' },

    // Project/Subject
    subject: { type: String, default: '' },
    system: { type: String, default: '' },
    capacity: { type: String, default: '' },
    siteDescription: { type: String, default: '' },
    summaryText: { type: String, default: '' },
    technicalDescription: { type: String, default: '' },
    designApproval: { type: String, default: '' },
    benefitsOfSystem: { type: String, default: '' },

    /*
     * Solar sizing (owner decision, 30 Oct 2026).
     *
     * The Solar workbook's cover page carries a block of figures computed
     * from two numbers: the system size and the electricity tariff. Every
     * other figure on that page — rooftop area, monthly and yearly
     * generation, the payback period — follows from them, so only these two
     * are stored and the rest is computed at render time. Nothing is typed
     * twice, and nothing can disagree with itself.
     *
     * Ignored for an HVAC quotation.
     */
    solarKw: { type: Number, default: 0, min: 0 },
    // ₹ per unit. The workbook types 13; staff change it when the tariff does.
    solarTariffPerUnit: { type: Number, default: 13, min: 0 },
    designBy: { type: String, default: '' },
    systemApprovedBy: { type: String, default: '' },

    // Line items
    equipmentItems: { type: [lineItemSchema], default: [] },
    accessoriesItems: { type: [lineItemSchema], default: [] },

    // Totals
    equipmentSupplyTotal: { type: Number, default: 0 },
    equipmentInstallTotal: { type: Number, default: 0 },
    equipmentTotal: { type: Number, default: 0 },
    equipmentGstAmount: { type: Number, default: 0 },
    accessoriesSupplyTotal: { type: Number, default: 0 },
    accessoriesInstallTotal: { type: Number, default: 0 },
    accessoriesTotal: { type: Number, default: 0 },
    accessoriesGstAmount: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 },
    // Owner request (3 Dec 2026): a discount is an AMOUNT, not a percentage,
    // and it comes off the subtotal -- so GST is charged on what is left,
    // which is how a discount shown on the document has to work. Zero means
    // no discount was given, and nothing about one is printed.
    discountAmount: { type: Number, default: 0 },
    // The subtotal after the discount: what GST is worked out on.
    taxableAmount: { type: Number, default: 0 },
    gstPercent: { type: Number, default: 18 },
    gstAmount: { type: Number, default: 0 },
    grandTotal: { type: Number, default: 0 },

    // Payment terms
    paymentTerms: { type: [paymentTermRowSchema], default: [] },
    paymentTermTemplateId: { type: Schema.Types.ObjectId, ref: 'PaymentTermTemplate', default: null },

    // Commercial terms
    offerValidity: { type: String, default: '' },
    delivery: { type: String, default: '' },
    excludedWorks: { type: [String], default: [] },

    // Notes
    notes: { type: String, default: '' },

    // Meta
    date: { type: Date, default: () => new Date() },
    createdBy: { type: String },
    lastEditedBy: { type: String },

    // Unguessable key for the client-facing PDF link (see services/quotationPdf.js).
    pdfToken: { type: String },
  },
  { timestamps: true, collection: 'quotations' }
);

quotationSchema.index({ companyId: 1, quotationNumber: 1 }, { unique: true });
quotationSchema.index({ companyId: 1, status: 1 });
quotationSchema.index({ companyId: 1, division: 1 });
quotationSchema.index({ companyId: 1, customerName: 1 });
quotationSchema.index(
  { pdfToken: 1 },
  { unique: true, partialFilterExpression: { pdfToken: { $type: 'string' } } }
);

module.exports = model('Quotation', quotationSchema);
