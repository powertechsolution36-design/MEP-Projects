'use strict';

const { Schema, model } = require('mongoose');
const { DIVISIONS } = require('./shared/enums');

/**
 * itemnames — permanent reusable item-name library.
 *
 * This is NOT InventoryItem. This is a commercial-document convenience:
 * a user types an item name once, and it becomes permanently reusable
 * across quotations, delivery challans, and other document line items.
 *
 * Owner request (3 Dec 2026) REVERSES the old "name only, no price" rule:
 * "when we add item and their amount it should be used again both the item
 * name and amount for new quotation ... if we put old item with new amount
 * all the old amount and the new amount should be saved to that item and no
 * duplicates." So an item now carries every amount it has ever been quoted
 * at, each one knowing which quotation it came from. The item itself is
 * still one row per name per division; the AMOUNTS are the list.
 *
 * Nothing here is an automatic price. A quotation still takes its rates
 * from whoever is writing it -- this only offers back what was used before.
 *
 * Company + division + normalizedName must be unique. Case/spacing
 * variations should not create duplicates.
 */

/*
 * One amount this item has been quoted at, and where it was quoted.
 * `_id: false` because these are values, not records of their own.
 */
const itemRateSchema = new Schema(
  {
    supplyRate: { type: Number, default: 0 },
    installationRate: { type: Number, default: 0 },
    unit: { type: String, default: '' },
    /* How many times this exact pair of rates has been used. */
    count: { type: Number, default: 1 },
    usedAt: { type: Date, default: () => new Date() },
    /* The quotation it was last used on, so the register can say where
       each amount came from. */
    quotationId: { type: Schema.Types.ObjectId, ref: 'Quotation', default: null },
    quotationNumber: { type: String, default: '' },
    customerName: { type: String, default: '' },
    /*
     * Every quotation this amount has been used on, newest first. The
     * AMOUNT is not duplicated when it is used again -- this list is how
     * the register answers "which quotations was it used in".
     */
    quotations: {
      type: [new Schema({
        quotationId: { type: Schema.Types.ObjectId, ref: 'Quotation', default: null },
        quotationNumber: { type: String, default: '' },
        customerName: { type: String, default: '' },
        usedAt: { type: Date, default: () => new Date() },
      }, { _id: false })],
      default: [],
    },
  },
  { _id: false }
);

const itemNameSchema = new Schema(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
    },
    division: {
      type: String,
      enum: DIVISIONS,
      required: true,
    },
    name: { type: String, required: true, trim: true }, // original case
    normalizedName: { type: String, required: true }, // lowercase, trimmed, collapsed spaces
    defaultSection: {
      type: String,
      enum: ['Equipment', 'Accessories', ''],
      default: '',
    }, // convenience only, overridable per document line
    unit: { type: String, default: '' }, // default unit suggestion, overridable
    usageCount: { type: Number, default: 1 },
    lastUsedAt: { type: Date, default: () => new Date() },

    /*
     * Every amount this item has been quoted at, newest first. One row per
     * DISTINCT pair of rates: quoting the same amounts again only bumps
     * that row's count and its date, so the list never fills with copies
     * of the same figure. A new amount is a new row, and the old ones stay.
     */
    rates: { type: [itemRateSchema], default: [] },
    /* The most recent amounts, kept flat so the line-item editor can fill
       them in without reading the whole history. */
    lastSupplyRate: { type: Number, default: 0 },
    lastInstallationRate: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'itemnames' }
);

// Uniqueness: one canonical name per company per division
itemNameSchema.index({ companyId: 1, division: 1, normalizedName: 1 }, { unique: true });
// Autocomplete performance
itemNameSchema.index({ companyId: 1, division: 1, normalizedName: 'text' });
itemNameSchema.index({ companyId: 1, division: 1, usageCount: -1 });

module.exports = model('ItemName', itemNameSchema);
