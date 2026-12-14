'use strict';

const { Schema, model } = require('mongoose');

/**
 * payments — CRITICAL: full Accounts/Finance structure.
 * See DATABASE_SCHEMA.md §8 and the dedicated
 * "Accounts / Finance Functional Relationship Map" section.
 *
 * Every PWA field is preserved (mapped in the schema doc's 3rd column):
 *   co, project, person, phone, amount, remark, lastCall, disc, nextCall,
 *   status, soNo, mi, paid[], raised{}, rcvDate.
 * Part-payment ledger fields: amt, date, mode, ref, remark, inv, by,
 * editedBy, editedOn — none omitted.
 *
 * status is DERIVED (Pending/Received) from the partPayments sum vs amount —
 * this schema stores it as a field (mirroring the PWA, which also stores a
 * derived value) but the recomputation itself is service-layer logic, not
 * implemented here (see project instructions: reconciliation logic belongs
 * in services, not schema validators).
 */

const partPaymentSchema = new Schema(
  {
    amount: { type: Number, required: true }, // PWA `amt`
    date: { type: Date, required: true }, // PWA `date`
    mode: {
      type: String,
      enum: ['Bank Transfer/NEFT', 'Cheque', 'UPI', 'Cash', 'RTGS'],
      required: true,
    }, // PWA `mode`
    reference: { type: String }, // PWA `ref`
    remark: { type: String }, // PWA `remark`
    invoiceIssued: { type: Boolean, default: false }, // PWA `inv`
    // PWA `by` (name) -> NEW BACKEND DESIGN (durable ref).
    recordedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    // PWA `editedBy` (name) -> NEW BACKEND DESIGN (durable ref).
    editedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    editedOn: { type: Date, default: null }, // PWA `editedOn`
  },
  { _id: true }
);

const raisedToFinanceSchema = new Schema(
  {
    raisedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true }, // PWA `raised.by` (name) -> durable ref
    raisedByRole: { type: String },
    raisedDate: { type: Date, required: true },
    collectByDate: { type: Date },
    priority: { type: String, enum: ['Normal', 'Urgent'], default: 'Normal' },
    note: { type: String },
  },
  { _id: false }
);

const paymentSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true }, // PWA `co`
    projectOrReference: { type: String, required: true }, // PWA `project`
    // PWA `person` -- NOT required: the PWA creates milestone payments with
    // `person:(so.contacts[0]||{}).n||""` (index.html:2026, 2286) and the
    // manual payment form only requires project + amount (index.html:3910),
    // so a blank contact name is valid PWA data.
    personName: { type: String, default: '' },
    phone: { type: String }, // PWA `phone`
    amount: { type: Number, required: true }, // PWA `amount`
    remark: { type: String }, // PWA `remark`
    lastCallDate: { type: Date }, // PWA `lastCall`
    discussionNotes: { type: String }, // PWA `disc`
    nextCallDate: { type: Date }, // PWA `nextCall`
    /*
     * Owner request (20 Nov 2026): "Add payment lost option below Mark
     * Recived. And that payment get out from this list. Make another lost
     * payment list." Money written off — the client will not pay, the job
     * fell through — is neither pending nor received, and leaving it in
     * the pending pile makes finance chase a debt nobody is collecting.
     */
    status: { type: String, enum: ['Pending', 'Received', 'Lost'], required: true, default: 'Pending' }, // PWA `status`, derived
    lostReason: { type: String, default: '' },
    lostDate: { type: Date, default: null },
    // PWA `soNo` (display no.) -> NEW BACKEND DESIGN (durable ref instead of string match).
    salesOrderId: { type: Schema.Types.ObjectId, ref: 'SalesOrder', default: null },
    milestoneIndex: { type: Number, default: null }, // PWA `mi`
    /*
     * An AMC instalment (owner request, 14 Dec 2026), the maintenance
     * counterpart of salesOrderId/milestoneIndex above: which cover it
     * belongs to, and which of that cover's payments it is. Null on every
     * other payment. The pair is what stops a visit completed twice, or a
     * retried request, raising the same instalment twice.
     */
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', default: null },
    amcInstalmentIndex: { type: Number, default: null },
    partPayments: { type: [partPaymentSchema], default: [] }, // PWA `paid[]`
    raisedToFinance: { type: raisedToFinanceSchema, default: null }, // PWA `raised{}`
    receivedDate: { type: Date, default: null }, // PWA `rcvDate`
  },
  { timestamps: true, collection: 'payments' }
);

paymentSchema.index({ companyId: 1, status: 1 });
paymentSchema.index({ companyId: 1, contractId: 1 });
// One Payment per AMC instalment, for the same reason and in the same shape
// as the SalesOrder milestone index below: partial, so it keys only the rows
// that actually belong to a cover.
paymentSchema.index(
  { companyId: 1, contractId: 1, amcInstalmentIndex: 1 },
  { unique: true, partialFilterExpression: { contractId: { $type: 'objectId' } } }
);
// One Payment per SalesOrder milestone — but ONLY for SO-linked payments.
// This was `sparse: true`, which does not do that: a compound sparse index
// omits a document only when EVERY indexed field is missing, and `companyId`
// is always present (salesOrderId/milestoneIndex are `default: null`, so they
// are present-and-null, not missing). Every manual payment therefore indexed
// as (companyId, null, null) and the company's SECOND manual payment was
// rejected as a duplicate. A partial index keys only the SO-linked rows,
// matching the pattern already used for letterToken/pdfToken/reportToken.
paymentSchema.index(
  { companyId: 1, salesOrderId: 1, milestoneIndex: 1 },
  { unique: true, partialFilterExpression: { salesOrderId: { $type: 'objectId' } } }
);
paymentSchema.index({ companyId: 1, nextCallDate: 1 });
paymentSchema.index({ companyId: 1, 'raisedToFinance.raisedDate': -1 }, { sparse: true });

module.exports = model('Payment', paymentSchema);
