'use strict';

/**
 * Fill the item library's AMOUNTS from the quotations already written.
 *
 * Owner, 3 Dec 2026: "in item the Item are show but not the amount and i
 * want both supply rate and install rates saved use old quotation in the
 * app to fill supply and install rates."
 *
 * WHY THE AMOUNTS ARE MISSING. Until 3 Dec 2026 the item library stored a
 * NAME and nothing else — that was the rule the model was written to. Every
 * item raised before then therefore has no rate on it, and the Items page
 * and the line-item autocomplete have nothing to offer. From now on saving a
 * quotation files the amount by itself; this script is for everything saved
 * before that.
 *
 * WHAT IT DOES. Reads every quotation, oldest first, and folds each priced
 * line's rates into its item exactly as saving the quotation would have
 * done — the same two functions the live code uses, so the result is the
 * history the app would have built had it always worked this way:
 *
 *   · the same name is one item, whatever the case or the spacing;
 *   · the same pair of rates is ONE amount, with every quotation that used
 *     it listed against it;
 *   · a different pair is a new amount, and the older ones stay;
 *   · a heading or a specification is wording, not an item;
 *   · a line priced at zero files no amount — a zero is not a price anybody
 *     chose, and every preset starts at one.
 *
 * An item named on a quotation but missing from the library is created, so
 * a library thinned out by hand comes back complete.
 *
 * DRY RUN BY DEFAULT. It prints what it would do and writes nothing:
 *
 *   cd /var/www/mep-new-app/backend
 *   node scripts/backfill-item-rates.js
 *
 * Only with --apply does it write:
 *
 *   node scripts/backfill-item-rates.js --apply
 *
 * WHAT IT TOUCHES. Only the `itemnames` collection, and on each document
 * only `rates`, `lastSupplyRate`, `lastInstallationRate` and `unit`. It
 * never changes a name, a usage count, a division or a date, and it reads
 * quotations without writing one. Nothing else is read or written.
 *
 * RUNNING IT TWICE IS SAFE. The history is rebuilt from the quotations each
 * time rather than added to, so a second run writes the same thing it wrote
 * the first time. An amount recorded by the live app since the first run is
 * kept: anything already on an item that the quotations cannot account for
 * is carried over rather than dropped.
 *
 * Exit code 0 = nothing to do or applied cleanly, 2 = a dry run that found
 * work, 1 = error.
 */

const mongoose = require('mongoose');
const { getConfig } = require('../src/config/env');
const { loadEnvFile } = require('./lib/loadEnvFile');
const { normalizeName, rateOf, foldRate } = require('../src/services/itemNameService');

const APPLY = process.argv.includes('--apply');

const money = (n) => (Number(n) || 0).toLocaleString('en-IN');
const key = (companyId, division, normalized) => `${companyId}|${division}|${normalized}`;

/**
 * The history every item should have, worked out from the quotations.
 *
 * Pure: it is handed plain quotations and returns a Map of what each item's
 * `rates` ought to be, so it can be read and tested without a database.
 *
 * Quotations are taken OLDEST FIRST so that the newest amount ends up at the
 * front of each list, which is the order the app relies on when it offers
 * "the last amount" on a new quotation.
 */
function planFromQuotations(quotations) {
  const ordered = [...quotations].sort((a, b) => {
    const at = new Date(a.date || a.createdAt || 0).getTime();
    const bt = new Date(b.date || b.createdAt || 0).getTime();
    if (at !== bt) return at - bt;
    return String(a.quotationNumber || '').localeCompare(String(b.quotationNumber || ''));
  });

  const plan = new Map();
  for (const q of ordered) {
    const companyId = String(q.companyId || '');
    const division = q.division || '';
    if (!companyId || !division) continue;
    const source = {
      quotationId: q._id || null,
      quotationNumber: q.quotationNumber || '',
      customerName: q.customerName || '',
      usedAt: q.date || q.createdAt || new Date(),
    };
    /* Which half of the document a line sits in is what makes it Equipment
       or Accessories -- the quotation keeps them in two separate arrays. */
    const lines = [
      ...(q.equipmentItems || []).map((l) => ({ ...l, section: 'Equipment' })),
      ...(q.accessoriesItems || []).map((l) => ({ ...l, section: 'Accessories' })),
    ];
    const seen = new Set();
    for (const line of lines) {
      const name = String(line.description || '').trim();
      if (!name) continue;
      const rowType = String(line.rowType || 'item');
      if (rowType === 'heading' || rowType === 'spec') continue;
      const normalized = normalizeName(name);
      /* The same name twice on one document is one item, and the first
         priced line is the amount it was quoted at there — the same rule
         the live code keeps. */
      if (seen.has(normalized)) continue;
      seen.add(normalized);

      const rate = rateOf(line, source);
      if (!rate) continue;

      const k = key(companyId, division, normalized);
      const held = plan.get(k)
        || { companyId, division, normalized, name, unit: '', defaultSection: '', rates: [] };
      held.rates = foldRate(held.rates, rate);
      if (rate.unit) held.unit = rate.unit;
      /* Oldest first, so the latest quotation has the last word on which
         section an item belongs to. */
      if (line.section) held.defaultSection = line.section;
      plan.set(k, held);
    }
  }
  return plan;
}

/**
 * Amounts already on the item that no quotation accounts for — one the live
 * app filed since the last run, or one from a quotation since deleted. They
 * are kept, at the back, so a rerun never loses anything.
 */
function keepUnaccounted(existingRates, planned) {
  const have = new Set(planned.map((r) => `${r.supplyRate}|${r.installationRate}`));
  const extra = (Array.isArray(existingRates) ? existingRates : [])
    .filter((r) => !have.has(`${Number(r.supplyRate) || 0}|${Number(r.installationRate) || 0}`));
  return [...planned, ...extra];
}

/**
 * The whole job, against two collection-like objects.
 *
 * Split out from main() so it can be run for real in a test: anything with
 * find().toArray(), insertOne() and updateOne() will do, which is how the
 * write path is exercised without a database to hand.
 */
async function runBackfill({ quotations, itemnames, apply, log, newId }) {
  const say = log || (() => {});
  const makeId = newId || ((v) => new mongoose.Types.ObjectId(v));

  const allQuotations = await quotations.find({}).toArray();
  const allItems = await itemnames.find({}).toArray();
  say(`Read ${allQuotations.length} quotation(s) and ${allItems.length} item(s).\n`);

  const plan = planFromQuotations(allQuotations);
  const byKey = new Map(
    allItems.map((i) => [key(String(i.companyId || ''), i.division || '', i.normalizedName || ''), i])
  );

  let written = 0;
  let created = 0;
  let unchanged = 0;
  const lines = [];

  for (const [k, want] of plan) {
    const existing = byKey.get(k);
    const rates = keepUnaccounted(existing && existing.rates, want.rates);
    const newest = rates[0];
    const patch = {
      rates,
      lastSupplyRate: newest ? newest.supplyRate : 0,
      lastInstallationRate: newest ? newest.installationRate : 0,
    };
    if (want.unit && (!existing || !existing.unit)) patch.unit = want.unit;

    const before = (existing && Array.isArray(existing.rates) ? existing.rates.length : 0);
    const summary = `${want.name} [${want.division}] — ${rates.length} amount(s), newest `
      + `${money(patch.lastSupplyRate)} + ${money(patch.lastInstallationRate)}`;

    if (!existing) {
      lines.push(`  ${apply ? '+>' : ' +'} ${summary}  (the item itself was missing — created)`);
      if (apply) {
        // eslint-disable-next-line no-await-in-loop
        await itemnames.insertOne({
          companyId: makeId(want.companyId),
          division: want.division,
          name: want.name,
          normalizedName: want.normalized,
          defaultSection: want.defaultSection || '',
          unit: want.unit || '',
          usageCount: rates.reduce((s, r) => s + (Number(r.count) || 1), 0),
          lastUsedAt: newest ? newest.usedAt : new Date(),
          ...patch,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }
      created += 1;
      continue;
    }

    /*
     * Already right: the same number of amounts and the same newest one.
     * The section is also filled in where the item never had one, which is
     * why that is checked here too.
     */
    const sectionOk = !want.defaultSection || existing.defaultSection;
    if (before === rates.length && before > 0 && sectionOk
      && (existing.lastSupplyRate || 0) === patch.lastSupplyRate
      && (existing.lastInstallationRate || 0) === patch.lastInstallationRate) {
      unchanged += 1;
      continue;
    }
    if (want.defaultSection && !existing.defaultSection) patch.defaultSection = want.defaultSection;

    lines.push(`  ${apply ? '->' : '  '} ${summary}  (had ${before})`);
    if (apply) {
      // eslint-disable-next-line no-await-in-loop
      await itemnames.updateOne({ _id: existing._id }, { $set: patch });
    }
    written += 1;
  }

  const untouched = allItems.filter((i) => !plan.has(
    key(String(i.companyId || ''), i.division || '', i.normalizedName || '')
  ));

  if (lines.length) {
    say(apply ? 'Written:' : 'Would write:');
    lines.forEach((l) => say(l));
    say('');
  }

  say(`${apply ? 'Filled' : 'Would fill'} ${written} item(s) with their amounts.`);
  if (created) say(`${apply ? 'Created' : 'Would create'} ${created} item(s) named on a quotation but missing from the library.`);
  if (unchanged) say(`${unchanged} item(s) already correct — left alone.`);
  if (untouched.length) {
    say(`${untouched.length} item(s) appear on no quotation, so there is no amount to give them:`);
    say(`  ${untouched.slice(0, 25).map((i) => i.name).join(', ')}${untouched.length > 25 ? ', …' : ''}`);
  }
  if (!apply && (written || created)) {
    say('\nNothing was written. Run it again with --apply to write.');
  }

  return { written, created, unchanged, untouched: untouched.length };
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
  // Writing to the wrong database is the one mistake that cannot be undone.
  // The connection string itself is never printed.
  console.log(`Database: ${mongoose.connection.name}`);
  console.log(APPLY ? 'Mode:     APPLY — the item library will be written\n'
    : 'Mode:     dry run — nothing will be written\n');

  const { written, created } = await runBackfill({
    quotations: mongoose.connection.db.collection('quotations'),
    itemnames: mongoose.connection.db.collection('itemnames'),
    apply: APPLY,
    log: (l) => console.log(l),
  });

  await mongoose.disconnect();
  process.exit(APPLY || !(written || created) ? 0 : 2);
}

module.exports = { planFromQuotations, keepUnaccounted, runBackfill };

/*
 * Run only when this file IS the command. Required as a module — which is
 * how its planning is tested against real shapes — it connects to nothing
 * and writes nothing.
 */
if (require.main === module) {
  main().catch(async (err) => {
    console.error('Failed:', err && err.message ? err.message : err);
    try { await mongoose.disconnect(); } catch (_) { /* already closed */ }
    process.exit(1);
  });
}
