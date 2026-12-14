'use strict';

/**
 * Put the two machine points into the HVAC projects that are still running,
 * and into the saved HVAC checklist templates (owner request, 14 Dec 2026:
 * "add these two points to ongoing project leave completed project as it
 * is", and yes to the templates).
 *
 * The two points are:
 *   · Machine delivered on site as per requirement   (CLIENT signs)
 *   · Machine installation completed                 (ENGINEER signs)
 *
 * They belong immediately after "Drain piping done and water flowing by
 * gravity" and before the copper-to-machine connection, which is where the
 * standard HVAC list now carries them. New projects get them from the
 * standard list; this script is for the projects already made.
 *
 * DRY RUN BY DEFAULT. It prints what it would do and writes nothing:
 *
 *   cd /var/www/mep-new-app/backend
 *   node scripts/add-machine-points.js
 *
 * Only with --apply does it write:
 *
 *   node scripts/add-machine-points.js --apply
 *
 * IT DOES TWO PASSES. First the saved HVAC checklist templates, so that
 * every project made from here on carries the two points; then the ongoing
 * HVAC projects already made. Either pass can find nothing to do.
 *
 * WHAT IT TOUCHES, AND WHAT IT LEAVES ALONE.
 *   · Only HVAC checklist templates, and only their `items` array, by
 *     inserting the same two points after the template's own drain-piping
 *     point. A template without one, or one that already has the points, is
 *     reported and left alone. A template is only ever a starting point, so
 *     changing it cannot disturb work already done on a project.
 *   · Only HVAC projects whose status is "Ongoing". A project that is
 *     Completed or In Service is never read for writing — the owner's
 *     instruction — and nor is any Solar or MEP project.
 *   · Inside such a project, only the `checklist` array, and only by
 *     INSERTING two points. No existing point is edited, reordered or
 *     removed, so everything already ticked, remarked, dated, signed or
 *     photographed stays exactly as it is, on its own point.
 *   · A project whose checklist has no drain-piping point — a custom
 *     template, or a list somebody has rewritten — is reported and LEFT
 *     ALONE, because there is no honest place to put the two points. Add
 *     them by hand on the project with "+ Add Point" if they are wanted.
 *   · A project that already has either point is reported and left alone.
 *
 * THE ONE KNOCK-ON IT ALSO FIXES. A sales order records which checklist
 * point each payment milestone is taken at
 * (SalesOrder.paymentMilestones[i].checklistPointIndex), and that is a
 * POSITION in the project's checklist. Inserting two points above it would
 * leave it naming the wrong point on the Payments register, so for every
 * project this script changes, its order's stored positions at or after the
 * insertion are moved down by two. The LIVE link that actually releases
 * money lives on the point itself (checklist[i].releasesMilestoneIndex) and
 * moves with its point, so that one needs nothing.
 *
 * Running it twice is safe: the second run finds the points already there
 * and does nothing.
 *
 * Exit code 0 = nothing to do, or applied cleanly; 2 = a dry run that found
 * work; 1 = error.
 */

const mongoose = require('mongoose');
const { getConfig } = require('../src/config/env');
const { loadEnvFile } = require('./lib/loadEnvFile');

const APPLY = process.argv.includes('--apply');

/** The two points, exactly as the standard HVAC list now carries them. */
const NEW_POINTS = [
  { text: 'Machine delivered on site as per requirement', signResponsibility: 'CLIENT' },
  { text: 'Machine installation completed', signResponsibility: 'ENGINEER' },
];

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Is this point the drain-piping one?
 *
 * Matched on its two distinctive words rather than the whole sentence, so a
 * list somebody has retyped or lightly reworded is still recognised. A point
 * that says neither is not it.
 */
const isDrainPoint = (p) => {
  const t = norm(p && p.text);
  return t.includes('drain piping') && t.includes('gravity');
};

/** Does the checklist already carry one of the two points? */
const alreadyHas = (checklist) =>
  NEW_POINTS.some((n) => (checklist || []).some((p) => norm(p && p.text) === norm(n.text)));

/** A point as a brand-new project gets it: nothing done, nothing signed. */
const freshPoint = (t) => ({
  text: t.text,
  signResponsibility: t.signResponsibility,
  done: false,
  completedDate: null,
  pmSigned: false,
  remark: '',
  photos: [],
  targetDate: null,
  approval: null,
});

/**
 * What this script would do to one project, decided from the project alone.
 *
 * Returns { action, at, checklist, reason } where action is one of:
 *   'insert' — insert at index `at`, giving `checklist`
 *   'skip'   — leave it alone, `reason` says why
 *
 * Exported and tested against real shapes rather than trusted.
 */
function planForProject(project) {
  const p = project || {};
  if (p.division !== 'HVAC') return { action: 'skip', reason: `${p.division || 'no division'}, not HVAC` };
  if (p.status !== 'Ongoing') return { action: 'skip', reason: `status ${p.status || 'unknown'}, not Ongoing` };

  const checklist = Array.isArray(p.checklist) ? p.checklist : [];
  if (checklist.length === 0) return { action: 'skip', reason: 'no checklist at all' };
  if (alreadyHas(checklist)) return { action: 'skip', reason: 'already has the machine points' };

  const drainAt = checklist.findIndex(isDrainPoint);
  if (drainAt === -1) return { action: 'skip', reason: 'no drain piping point to put them after' };

  const at = drainAt + 1;
  return {
    action: 'insert',
    at,
    checklist: [...checklist.slice(0, at), ...NEW_POINTS.map(freshPoint), ...checklist.slice(at)],
  };
}

/**
 * What this script would do to one saved checklist template.
 *
 * The same rules as a project's checklist, minus the status and the done
 * flags: a template item is text and who signs it, nothing more.
 */
function planForTemplate(template) {
  const t = template || {};
  if (t.division !== 'HVAC') return { action: 'skip', reason: `${t.division || 'no division'}, not HVAC` };

  const items = Array.isArray(t.items) ? t.items : [];
  if (items.length === 0) return { action: 'skip', reason: 'no points in it' };
  if (alreadyHas(items)) return { action: 'skip', reason: 'already has the machine points' };

  const drainAt = items.findIndex(isDrainPoint);
  if (drainAt === -1) return { action: 'skip', reason: 'no drain piping point to put them after' };

  const at = drainAt + 1;
  return {
    action: 'insert',
    at,
    items: [
      ...items.slice(0, at),
      ...NEW_POINTS.map((p) => ({ text: p.text, signResponsibility: p.signResponsibility })),
      ...items.slice(at),
    ],
  };
}

/**
 * The order's stored milestone positions, moved down by two where they sit
 * at or after the insertion. Returns null when nothing moves, so an order
 * that needs no change is not written.
 */
function shiftMilestones(milestones, at) {
  const rows = Array.isArray(milestones) ? milestones : [];
  let moved = 0;
  const out = rows.map((m) => {
    const raw = m && m.checklistPointIndex;
    if (raw === null || raw === undefined || raw === '') return m;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < at) return m;
    moved += 1;
    return { ...m, checklistPointIndex: n + NEW_POINTS.length };
  });
  return moved ? { milestones: out, moved } : null;
}

async function main() {
  // Run by hand, with no shell that has sourced .env. Nothing from it is
  // ever printed.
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
  console.log(APPLY ? 'Mode:     APPLY — projects will be written\n' : 'Mode:     dry run — nothing will be written\n');

  const projects = mongoose.connection.db.collection('projects');
  const salesOrders = mongoose.connection.db.collection('salesorders');
  const templates = mongoose.connection.db.collection('checklistTemplates');

  /* ---- Pass one: the saved HVAC templates, so new projects get them ---- */

  const savedTemplates = await templates.find({ division: 'HVAC' }).toArray();
  console.log(`${savedTemplates.length} saved HVAC checklist template${savedTemplates.length === 1 ? '' : 's'}:\n`);
  if (savedTemplates.length === 0) {
    console.log('  (none — new projects take the standard points, which already carry them)');
  }

  const templatesToChange = [];
  for (const t of savedTemplates) {
    const plan = planForTemplate(t);
    const name = t.name || '(unnamed)';
    if (plan.action === 'insert') {
      templatesToChange.push({ template: t, plan });
      console.log(`  ${APPLY ? '->' : '  '} ${name}${t.isDefault ? ' (default)' : ''} — ${t.items.length} pts, the two go in at ${plan.at + 1} and ${plan.at + 2}`);
    } else {
      console.log(`     ${name}${t.isDefault ? ' (default)' : ''} — left alone: ${plan.reason}`);
    }
  }

  let templatesWritten = 0;
  if (APPLY) {
    for (const { template: t, plan } of templatesToChange) {
      // eslint-disable-next-line no-await-in-loop
      await templates.updateOne({ _id: t._id }, { $set: { items: plan.items } });
      templatesWritten += 1;
    }
    if (templatesWritten) console.log(`\nAdded the two points to ${templatesWritten} template(s).`);
  } else if (templatesToChange.length) {
    console.log(`\nWould add the two points to ${templatesToChange.length} template(s).`);
  }
  console.log('');

  /* ---- Pass two: the projects already running ---- */

  // Only HVAC. Completed and In Service are not even fetched.
  const candidates = await projects.find({ division: 'HVAC', status: 'Ongoing' }).toArray();
  console.log(`${candidates.length} ongoing HVAC project${candidates.length === 1 ? '' : 's'}:\n`);

  const toInsert = [];
  const skipped = [];
  for (const p of candidates) {
    const plan = planForProject(p);
    const name = p.name || '(unnamed)';
    if (plan.action === 'insert') {
      toInsert.push({ project: p, plan });
      console.log(`  ${APPLY ? '->' : '  '} ${name} — ${p.checklist.length} pts, the two go in at ${plan.at + 1} and ${plan.at + 2}`);
    } else {
      skipped.push({ name, reason: plan.reason });
      console.log(`     ${name} — left alone: ${plan.reason}`);
    }
  }

  if (toInsert.length === 0) {
    console.log('\nNo ongoing HVAC project needs the two points.');
    await mongoose.disconnect();
    // A dry run that found templates to change still has work waiting.
    process.exit(APPLY || templatesToChange.length === 0 ? 0 : 2);
  }

  let written = 0;
  let ordersMoved = 0;
  if (APPLY) {
    for (const { project: p, plan } of toInsert) {
      // eslint-disable-next-line no-await-in-loop
      await projects.updateOne({ _id: p._id }, { $set: { checklist: plan.checklist } });
      written += 1;

      // The order's record of where each payment falls, kept honest.
      if (p.salesOrderId) {
        // eslint-disable-next-line no-await-in-loop
        const so = await salesOrders.findOne({ _id: p.salesOrderId });
        const shifted = so && shiftMilestones(so.paymentMilestones, plan.at);
        if (shifted) {
          // eslint-disable-next-line no-await-in-loop
          await salesOrders.updateOne({ _id: so._id }, { $set: { paymentMilestones: shifted.milestones } });
          ordersMoved += 1;
          console.log(`     order ${so.orderNumber}: ${shifted.moved} payment milestone(s) moved down two points`);
        }
      }
    }
    console.log(`\nAdded the two points to ${written} project${written === 1 ? '' : 's'}.`);
    if (ordersMoved) console.log(`Adjusted the milestone positions on ${ordersMoved} sales order(s).`);
  } else {
    // Say what the orders would need too, so the dry run is the whole story.
    for (const { project: p, plan } of toInsert) {
      if (!p.salesOrderId) continue;
      // eslint-disable-next-line no-await-in-loop
      const so = await salesOrders.findOne({ _id: p.salesOrderId });
      const shifted = so && shiftMilestones(so.paymentMilestones, plan.at);
      if (shifted) console.log(`     order ${so.orderNumber}: ${shifted.moved} payment milestone(s) would move down two points`);
    }
    console.log(`\nWould add the two points to ${toInsert.length} project(s). Nothing was written.`);
    console.log('Run it again with --apply to write.');
  }

  if (skipped.length) {
    console.log(`\nLeft alone: ${skipped.length} project(s), for the reasons above.`);
  }

  await mongoose.disconnect();
  process.exit(APPLY ? 0 : 2);
}

module.exports = { planForProject, planForTemplate, shiftMilestones, isDrainPoint, alreadyHas, freshPoint, NEW_POINTS };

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
