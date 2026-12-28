'use strict';

/**
 * Raise the warranty cover that the projects finished BEFORE 12 December
 * 2026 never got.
 *
 * WHY THEY HAVE NONE. Until 12 Dec 2026 a finished project became a service
 * client only when somebody pressed Approve commissioning. From that date a
 * project raises its own warranty the moment it is completed
 * (projectService.raiseWarrantyForCompletedProject). The projects that
 * finished before the change were never carried over: the work is done, the
 * year of free service is owed, and there is no record of it in the AMC / PM
 * list.
 *
 * DRY RUN BY DEFAULT. It prints what it would do and writes nothing:
 *
 *   cd /var/www/mep-new-app/backend
 *   node scripts/backfill-warranties.js
 *
 * Only with --apply does it write:
 *
 *   node scripts/backfill-warranties.js --apply
 *
 * WHAT IT TOUCHES. It creates contracts. It changes NO project and no other
 * collection: a project already marked In Service stays In Service, one
 * marked Completed stays Completed. Nothing is deleted or overwritten.
 *
 * WHICH PROJECTS. Those whose status is Completed or In Service and which
 * have no contract naming them already. A project that was converted by
 * hand, or that has had its warranty since the change, is passed over --
 * which is also what makes this safe to run twice.
 *
 * THE DATE IT STARTS FROM. A project does not record when it finished, so
 * the start is taken, in this order, from: the latest completed checklist
 * point; the last stage it entered; and, failing both, today. The report
 * says which was used for every project, because a warranty that starts on
 * the wrong day ends on the wrong day, and that is the one thing here worth
 * checking by eye before applying.
 *
 * Exit code 0 = nothing to do, or applied cleanly; 2 = a dry run that found
 * work; 1 = error.
 */

const mongoose = require('mongoose');
const { getConfig } = require('../src/config/env');
const { loadEnvFile } = require('./lib/loadEnvFile');
const { warrantyFromProject } = require('../src/services/shared/warranty');

const APPLY = process.argv.includes('--apply');

/** The statuses that mean the work is over. */
const FINISHED = ['Completed', 'In Service'];

/**
 * When a project's warranty should start, and where that date came from.
 *
 * Returns { date, from } where `from` is 'checklist', 'stage' or 'today'.
 * Exported and tested against real shapes rather than trusted, because
 * every end date in the AMC list depends on it.
 */
function warrantyStartFor(project, today = new Date()) {
  const points = Array.isArray(project && project.checklist) ? project.checklist : [];
  let latest = null;
  for (const p of points) {
    if (!p || !p.completedDate) continue;
    const at = new Date(p.completedDate);
    if (Number.isNaN(at.getTime())) continue;
    if (!latest || at > latest) latest = at;
  }
  if (latest) return { date: latest, from: 'checklist' };

  const history = Array.isArray(project && project.stageHistory) ? project.stageHistory : [];
  let entered = null;
  for (const h of history) {
    if (!h || !h.enteredAt) continue;
    const at = new Date(h.enteredAt);
    if (Number.isNaN(at.getTime())) continue;
    if (!entered || at > entered) entered = at;
  }
  if (entered) return { date: entered, from: 'stage' };

  return { date: today, from: 'today' };
}

/** Is the work over? */
const isFinished = (p) => FINISHED.includes(p && p.status);

/**
 * What the script would do, decided from the projects and the contracts
 * alone. Returns { raise: [{project, start}], skipped: [{name, why}] }.
 */
function planBackfill(projects, contracts, today = new Date()) {
  const covered = new Set(
    (contracts || [])
      .filter((c) => c && c.originatingProjectId)
      .map((c) => String(c.originatingProjectId))
  );
  const raise = [];
  const skipped = [];
  for (const p of projects || []) {
    const name = p.name || '(unnamed)';
    if (!isFinished(p)) { skipped.push({ name, why: `status ${p.status || 'unknown'}, not finished` }); continue; }
    if (covered.has(String(p.id || p._id))) { skipped.push({ name, why: 'already has its cover' }); continue; }
    raise.push({ project: p, start: warrantyStartFor(p, today) });
  }
  return { raise, skipped };
}

const day = (d) => new Date(d).toISOString().slice(0, 10);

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
  console.log(`Database: ${mongoose.connection.name}`);
  console.log(APPLY ? 'Mode:     APPLY — warranties will be created\n' : 'Mode:     dry run — nothing will be written\n');

  const projects = mongoose.connection.db.collection('projects');
  const contracts = mongoose.connection.db.collection('contracts');

  const finished = await projects.find({ status: { $in: FINISHED } }).toArray();
  // Only the covers that name a project; a manual AMC names none.
  const raised = await contracts.find({ originatingProjectId: { $ne: null } }).toArray();

  const { raise, skipped } = planBackfill(
    finished.map((p) => ({ ...p, id: p._id })),
    raised
  );

  console.log(`${finished.length} finished project${finished.length === 1 ? '' : 's'}, `
    + `${raised.length} of them already covered.\n`);

  if (!raise.length) {
    console.log('Every finished project has its warranty. Nothing to do.');
    await mongoose.disconnect();
    process.exit(0);
  }

  console.log(`${raise.length} without one:\n`);
  const guessed = [];
  for (const { project, start } of raise) {
    const name = project.name || '(unnamed)';
    const note = start.from === 'checklist' ? 'last point completed'
      : start.from === 'stage' ? 'last stage entered — CHECK THIS'
        : 'nothing to go on, so today — CHECK THIS';
    if (start.from !== 'checklist') guessed.push(name);
    console.log(`  ${APPLY ? '->' : '  '} ${name} [${project.division || 'no division'}] — `
      + `cover from ${day(start.date)} (${note})`);
  }

  let written = 0;
  if (APPLY) {
    for (const { project, start } of raise) {
      // eslint-disable-next-line no-await-in-loop
      await contracts.insertOne({
        companyId: project.companyId,
        /* The same record a project raises for itself when it is completed
           — see services/shared/warranty.js. */
        ...warrantyFromProject({ ...project, id: project._id }, start.date),
        contacts: [],
        phone: '',
        email: '',
        address: '',
        extraSites: [],
        payment: { status: 'Pending', amountPaid: 0, paidOn: null, mode: '', reference: '', parts: [] },
        renewals: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      written += 1;
    }
    console.log(`\nRaised ${written} warranty record${written === 1 ? '' : 's'}.`);
  } else {
    console.log(`\nWould raise ${raise.length} warranty record(s). Nothing was written.`);
    console.log('Run it again with --apply to write.');
  }

  if (guessed.length) {
    console.log(`\nThe start date was guessed for: ${guessed.join(', ')}.`);
    console.log('Correct the dates on the AMC screen afterwards if they are wrong.');
  }
  if (skipped.length) {
    console.log(`\nPassed over: ${skipped.length} project(s) — already covered, or not finished.`);
  }

  await mongoose.disconnect();
  process.exit(APPLY ? 0 : 2);
}

module.exports = { warrantyStartFor, planBackfill, isFinished, FINISHED };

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
