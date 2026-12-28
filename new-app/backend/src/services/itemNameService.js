'use strict';

const { ServiceError } = require('../errors');

/**
 * Normalize an item name for uniqueness checking.
 * Lowercase, trim, collapse multiple spaces.
 */
function normalizeName(name) {
  return (name || '').toLowerCase().trim().replace(/\s+/g, ' ');
}

/* At most this many distinct amounts are kept per item; the oldest fall
   off the end so one item cannot grow without limit. */
const MAX_RATES = 50;
/* And at most this many quotations remembered against one amount. */
const MAX_USES = 25;

/**
 * The amount a line was quoted at, or null when there is no amount to
 * remember -- a heading, a specification, or a line still priced at zero
 * (every preset starts at zero, and a zero is not a price anyone chose).
 */
function rateOf(item, source) {
  const t = String((item && item.rowType) || 'item');
  if (t === 'heading' || t === 'spec') return null;
  const supplyRate = Number(item.supplyRate) || 0;
  const installationRate = Number(item.installationRate) || 0;
  if (supplyRate <= 0 && installationRate <= 0) return null;
  const from = source || {};
  const usedAt = from.usedAt || new Date();
  const use = {
    quotationId: from.quotationId || null,
    quotationNumber: from.quotationNumber || '',
    customerName: from.customerName || '',
    usedAt,
  };
  return {
    supplyRate,
    installationRate,
    unit: (item.unit || '').trim(),
    count: 1,
    usedAt,
    quotationId: use.quotationId,
    quotationNumber: use.quotationNumber,
    customerName: use.customerName,
    quotations: use.quotationNumber || use.quotationId ? [use] : [],
  };
}

/**
 * Fold one amount into an item's history.
 *
 * Owner request (3 Dec 2026): "if we put old item with new amount all the
 * old amount and the new amount should be saved to that item and no
 * duplicates." So the same pair of rates used again is the SAME amount --
 * its count and date move on, and it comes to the front. A different pair
 * is a new amount and joins the list without disturbing the old ones.
 */
function foldRate(existingRates, rate) {
  const list = Array.isArray(existingRates) ? existingRates.map((r) => ({ ...r })) : [];
  if (!rate) return list;
  const at = list.findIndex((r) => (
    (Number(r.supplyRate) || 0) === rate.supplyRate
    && (Number(r.installationRate) || 0) === rate.installationRate
  ));
  if (at === -1) {
    return [rate, ...list].slice(0, MAX_RATES);
  }
  const [same] = list.splice(at, 1);
  /* The same quotation saved twice is one use of this amount, not two. */
  const before = (Array.isArray(same.quotations) ? same.quotations : [])
    .filter((u) => String(u.quotationId || u.quotationNumber || '')
      !== String(rate.quotationId || rate.quotationNumber || ''));
  const uses = [...(rate.quotations || []), ...before].slice(0, MAX_USES);
  return [{
    ...same,
    count: uses.length || (Number(same.count) || 1) + 1,
    usedAt: rate.usedAt,
    unit: rate.unit || same.unit,
    quotationId: rate.quotationId || same.quotationId,
    quotationNumber: rate.quotationNumber || same.quotationNumber,
    customerName: rate.customerName || same.customerName,
    quotations: uses,
  }, ...list].slice(0, MAX_RATES);
}

/**
 * Upsert an item name — called when a document (quotation, DC) is saved.
 * If already existing, increments usageCount and updates lastUsedAt, and
 * folds in the amount it was used at.
 * Does NOT save merely because the user typed it — only on document save.
 */
async function upsertItemName(companyId, division, name, extraFields, deps, source) {
  if (!name || !name.trim()) return null;
  const normalizedName = normalizeName(name);
  const trimmedName = name.trim();
  const rate = rateOf(extraFields || {}, source);

  const existing = await deps.itemNameRepo.findByNormalized(companyId, division, normalizedName);
  if (existing) {
    if (!rate) return deps.itemNameRepo.incrementUsage(existing.id);
    const rates = foldRate(existing.rates, rate);
    return deps.itemNameRepo.recordUse(existing.id, {
      rates,
      lastSupplyRate: rate.supplyRate,
      lastInstallationRate: rate.installationRate,
      unit: rate.unit || existing.unit || '',
      /* Owner request (3 Dec 2026): the Items register is arranged by
         Equipment and Accessories, so which half of the document the item
         was last written in has to stay current -- it was only ever set
         when the item was first created. */
      defaultSection: (extraFields && extraFields.defaultSection) || existing.defaultSection || '',
    });
  }

  return deps.itemNameRepo.create({
    companyId,
    division,
    name: trimmedName,
    normalizedName,
    defaultSection: (extraFields && extraFields.defaultSection) || '',
    unit: (extraFields && extraFields.unit) || '',
    usageCount: 1,
    lastUsedAt: new Date(),
    rates: rate ? [rate] : [],
    lastSupplyRate: rate ? rate.supplyRate : 0,
    lastInstallationRate: rate ? rate.installationRate : 0,
  });
}

/**
 * Bulk upsert item names from a document's line items.
 * Called when a quotation or DC is saved.
 */
async function bulkUpsertFromLineItems(companyId, division, lineItems, deps, source) {
  const results = [];
  const seen = new Set();
  for (const item of lineItems) {
    if (!item.description || !item.description.trim()) continue;
    /* A heading or a specification paragraph is wording on the document,
       not an item anybody would pick again -- it does not belong in the
       library, and would only be noise in the Items register. */
    const rowType = String(item.rowType || 'item');
    if (rowType === 'heading' || rowType === 'spec') continue;
    const normalized = normalizeName(item.description);
    /* The same name twice on one document is one item, and the first
       priced line is the amount it was quoted at here. */
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const result = await upsertItemName(companyId, division, item.description, {
      defaultSection: item.section || '',
      unit: item.unit || '',
      rowType: item.rowType,
      supplyRate: item.supplyRate,
      installationRate: item.installationRate,
    }, deps, source);
    if (result) results.push(result);
  }
  return results;
}

/**
 * Autocomplete search — prefix + substring, case-insensitive.
 * Returns up to `limit` suggestions sorted by usageCount desc.
 */
async function autocomplete(companyId, division, query, limit, deps) {
  if (!query || query.trim().length === 0) {
    // Return most-used items
    return deps.itemNameRepo.listByCompanyDivision(companyId, division, limit || 20);
  }
  return deps.itemNameRepo.search(companyId, division, query.trim(), limit || 20);
}

/**
 * List all items for a company/division.
 */
/**
 * The installation rate each item was last quoted at, by name.
 *
 * Owner request (28 Dec 2026): "keep all installation amount pre filled,
 * reference the amount that was used for previous quotation." A preset
 * carries the rates it was written with; what a job actually costs to
 * install moves, and the last quotation is the better guide.
 *
 * Only the INSTALLATION rate: the owner settled on 14 Dec 2026 that the
 * accessories' supply rates "are fixed and are not going to change", so
 * those stay exactly as the preset has them.
 *
 * Keyed by the same normalised name the library matches on, so spacing and
 * capitals do not decide whether a rate is found.
 */
async function lastInstallRatesByName(companyId, division, deps) {
  const out = new Map();
  if (!deps.itemNameRepo || !deps.itemNameRepo.listByCompanyDivision) return out;
  const items = await deps.itemNameRepo.listByCompanyDivision(companyId, division, 2000);
  for (const i of items || []) {
    const rate = Number(i.lastInstallationRate) || 0;
    if (rate > 0) out.set(normalizeName(i.name), rate);
  }
  return out;
}

/**
 * A preset's lines with each installation rate replaced by the one that
 * item was last quoted at, where there is one. Pure: it is handed the
 * rates and returns new rows, which is what makes it testable.
 */
function withLastInstallRates(lines, byName) {
  if (!byName || !byName.size) return lines;
  return (lines || []).map((line) => {
    if (!line || !line.description) return line;
    const rate = byName.get(normalizeName(line.description));
    if (!rate) return line;
    return { ...line, installationRate: rate };
  });
}

async function listItems(companyId, division, deps) {
  return deps.itemNameRepo.listByCompanyDivision(companyId, division, 500);
}

/**
 * The Items register (owner request, 3 Dec 2026): every item of a
 * division with every amount it has been quoted at, and the quotation each
 * amount came from. Newest-used item first.
 */
async function itemRegister(companyId, division, deps) {
  const items = await deps.itemNameRepo.listByCompanyDivision(companyId, division, 2000);
  return items.map((i) => {
    const rates = Array.isArray(i.rates) ? i.rates : [];
    const figures = rates.map((r) => (Number(r.supplyRate) || 0) + (Number(r.installationRate) || 0));
    return {
      ...i,
      rates,
      rateCount: rates.length,
      lowestAmount: figures.length ? Math.min(...figures) : null,
      highestAmount: figures.length ? Math.max(...figures) : null,
    };
  });
}

/**
 * Correct an item by hand (owner request, 3 Dec 2026: "give edit and
 * delete to each item").
 *
 * Only the three things a person can be wrong about are editable: the
 * name as it reads, the unit it is quoted in, and which section it
 * belongs to. The AMOUNTS are not editable here — they are a record of
 * what was actually quoted, and the quotations are where that is changed.
 *
 * Renaming keeps the library's one rule: one name per company per
 * division. A rename onto a name already in use is refused, naming it,
 * rather than quietly leaving two rows the autocomplete would offer side
 * by side.
 */
async function updateItemName(companyId, itemId, fields, deps) {
  const item = await deps.itemNameRepo.findById(companyId, itemId);
  if (!item) throw new ServiceError('Item name not found.', 'NOT_FOUND', 404);

  const patch = {};

  if (fields.name !== undefined) {
    const name = String(fields.name || '').trim();
    if (!name) throw new ServiceError('An item needs a name.', 'VALIDATION', 400);
    const normalizedName = normalizeName(name);
    if (normalizedName !== item.normalizedName) {
      const clash = await deps.itemNameRepo.findByNormalized(companyId, item.division, normalizedName);
      if (clash && String(clash.id) !== String(item.id)) {
        throw new ServiceError(
          `"${clash.name}" is already in the ${item.division} list. Two items cannot share a name.`,
          'DUPLICATE_NAME',
          409
        );
      }
    }
    patch.name = name;
    patch.normalizedName = normalizedName;
  }

  if (fields.unit !== undefined) patch.unit = String(fields.unit || '').trim();

  if (fields.defaultSection !== undefined) {
    const section = String(fields.defaultSection || '').trim();
    if (!['Equipment', 'Accessories', ''].includes(section)) {
      throw new ServiceError(
        'An item sits under Equipment or Accessories, or neither.',
        'VALIDATION',
        400
      );
    }
    patch.defaultSection = section;
  }

  if (!Object.keys(patch).length) return item;
  return deps.itemNameRepo.updateFields(companyId, itemId, patch);
}

/**
 * Delete an item name (admin only).
 */
async function deleteItemName(companyId, itemId, deps) {
  const item = await deps.itemNameRepo.findById(companyId, itemId);
  if (!item) throw new ServiceError('Item name not found.', 'NOT_FOUND', 404);
  await deps.itemNameRepo.delete(companyId, itemId);
  return { deleted: true };
}

module.exports = {
  lastInstallRatesByName,
  withLastInstallRates,
  normalizeName,
  upsertItemName,
  bulkUpsertFromLineItems,
  autocomplete,
  listItems,
  itemRegister,
  updateItemName,
  deleteItemName,
  foldRate,
  rateOf,
};
