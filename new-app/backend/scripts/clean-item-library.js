'use strict';

/**
 * Take the document wording out of the item library.
 *
 * WHAT WENT IN AND WHY. A quotation's line table holds four kinds of row:
 * a priced item, a priced sub-row, a bold HEADING, and a SPECIFICATION
 * paragraph. Until 3 Dec 2026 the library was filled from every row with a
 * description, so the headings and the specification paragraphs went in
 * beside the real items — which is why the Items page shows rows like
 * "OUTDOOR UNITS", "24 G", and whole paragraphs beginning "Supply of VRF
 * Outdoor machines for air conditioning system…". None of them is a thing
 * anybody would pick again, and none can ever carry an amount.
 *
 * The live code no longer files them. This is for the ones already there.
 *
 * WHAT IT REMOVES, AND ONLY THIS. An item is removed when BOTH hold:
 *   · its name matches a heading or a specification row on some quotation
 *     of the same company and division — so it is provably wording, not a
 *     guess from the look of it; and
 *   · it appears as a PRICED line on no quotation at all, so nothing is
 *     lost by removing it.
 * Anything else is left exactly as it is, including an item nobody has
 * quoted yet — someone may have typed that name deliberately.
 *
 * DRY RUN BY DEFAULT. It prints what it would remove and writes nothing:
 *
 *   cd /var/www/mep-new-app/backend
 *   node scripts/clean-item-library.js
 *
 * Only with --apply does it delete:
 *
 *   node scripts/clean-item-library.js --apply
 *
 * It reads quotations and touches only the itemnames collection, removing
 * whole documents and changing none. Running it twice is safe: the second
 * run finds nothing, because what it removed is gone.
 *
 * Exit code 0 = nothing to do or applied cleanly, 2 = a dry run that found
 * work, 1 = error.
 */

const mongoose = require('mongoose');
const { getConfig } = require('../src/config/env');
const { loadEnvFile } = require('./lib/loadEnvFile');
const { normalizeName } = require('../src/services/itemNameService');

const APPLY = process.argv.includes('--apply');

const key = (companyId, division, normalized) => `${companyId}|${division}|${normalized}`;

/**
 * Which items are document wording and which are real, worked out from the
 * quotations themselves.
 *
 * Pure: plain quotations and plain items in, two lists out, so it can be
 * read and tested without a database.
 */
function planCleanup(quotations, items) {
  const wording = new Set();   // seen as a heading or a specification
  const priced = new Set();    // seen as a priced line, ever

  for (const q of quotations) {
    const companyId = String(q.companyId || '');
    const division = q.division || '';
    if (!companyId || !division) continue;
    for (const line of [...(q.equipmentItems || []), ...(q.accessoriesItems || [])]) {
      const name = String(line.description || '').trim();
      if (!name) continue;
      const k = key(companyId, division, normalizeName(name));
      const t = String(line.rowType || 'item');
      if (t === 'heading' || t === 'spec') wording.add(k);
      else priced.add(k);
    }
  }

  const remove = [];
  const keep = [];
  for (const i of items) {
    const k = key(String(i.companyId || ''), i.division || '', i.normalizedName || '');
    /* Wording somewhere, and a priced line nowhere. */
    if (wording.has(k) && !priced.has(k)) remove.push(i);
    else keep.push(i);
  }
  return { remove, keep, wording: wording.size, priced: priced.size };
}

/** The job, against collection-like objects, so it can be run in a test. */
async function runCleanup({ quotations, itemnames, apply, log }) {
  const say = log || (() => {});
  const allQuotations = await quotations.find({}).toArray();
  const allItems = await itemnames.find({}).toArray();
  say(`Read ${allQuotations.length} quotation(s) and ${allItems.length} item(s).\n`);

  const { remove, keep } = planCleanup(allQuotations, allItems);

  if (!remove.length) {
    say('No document wording found in the library. Nothing to remove.');
    return { removed: 0, kept: keep.length };
  }

  say(apply ? 'Removed:' : 'Would remove:');
  for (const i of remove) {
    const short = i.name.length > 110 ? `${i.name.slice(0, 110)}…` : i.name;
    say(`  ${apply ? '-x' : '  '} [${i.division}] ${short}`);
    if (apply) {
      // eslint-disable-next-line no-await-in-loop
      await itemnames.deleteOne({ _id: i._id });
    }
  }

  say('');
  const withAmount = keep.filter((i) => (i.rates || []).length > 0).length;
  say(`${apply ? 'Removed' : 'Would remove'} ${remove.length} row(s) that are document wording, not items.`);
  say(`${keep.length} item(s) stay, ${withAmount} of them with an amount on file.`);
  if (!apply) say('\nNothing was written. Run it again with --apply to remove them.');
  return { removed: remove.length, kept: keep.length };
}

async function main() {
  // Reads backend/.env only to find the database. Nothing from it is printed.
  loadEnvFile();
  const { mongoUri, dbName } = getConfig();
  if (!mongoUri) {
    console.error('MONGODB_URI is not set, and backend/.env does not supply it.');
    console.error('Run this from the backend directory of the installed application.');
    process.exit(1);
  }

  await mongoose.connect(mongoUri, { dbName });
  console.log(`Database: ${mongoose.connection.name}`);
  console.log(APPLY ? 'Mode:     APPLY — the rows below will be removed\n'
    : 'Mode:     dry run — nothing will be removed\n');

  const { removed } = await runCleanup({
    quotations: mongoose.connection.db.collection('quotations'),
    itemnames: mongoose.connection.db.collection('itemnames'),
    apply: APPLY,
    log: (l) => console.log(l),
  });

  await mongoose.disconnect();
  process.exit(APPLY || !removed ? 0 : 2);
}

module.exports = { planCleanup, runCleanup };

if (require.main === module) {
  main().catch(async (err) => {
    console.error('Failed:', err && err.message ? err.message : err);
    try { await mongoose.disconnect(); } catch (_) { /* already closed */ }
    process.exit(1);
  });
}
