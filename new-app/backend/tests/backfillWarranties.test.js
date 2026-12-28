'use strict';

/**
 * The back-fill that gives the projects finished BEFORE 12 December 2026
 * the warranty cover they never got, because until that date a finished
 * project only became a service client when somebody pressed Approve
 * commissioning.
 *
 * The script itself talks to MongoDB, which these tests do not. What they
 * cover is the part that decides WHAT it writes — which projects it picks,
 * which it passes over, and the date each cover starts from — because a
 * warranty that starts on the wrong day ends on the wrong day, and because
 * raising one twice would put a client in the AMC list twice.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'backfill-warranties.js'), 'utf8');
const { warrantyStartFor, planBackfill, isFinished } = require('../scripts/backfill-warranties');
const { warrantyFromProject } = require('../src/services/shared/warranty');

const project = (o) => ({
  id: 'p1', companyId: 'co1', name: 'Sneh Resort', division: 'HVAC',
  status: 'Completed', capacity: '6 HP', checklist: [], stageHistory: [], ...o,
});

const TODAY = new Date('2026-12-28T00:00:00Z');
const day = (d) => new Date(d).toISOString().slice(0, 10);

/* ----------------------------------------------------------------- *
 * Which projects it picks
 * ----------------------------------------------------------------- */

test('a finished project with no cover is picked up', () => {
  const { raise } = planBackfill([project()], [], TODAY);
  assert.equal(raise.length, 1);
  assert.equal(raise[0].project.name, 'Sneh Resort');
});

test('both finished states count — Completed and In Service', () => {
  assert.equal(isFinished({ status: 'Completed' }), true);
  assert.equal(isFinished({ status: 'In Service' }), true);
  assert.equal(isFinished({ status: 'Ongoing' }), false);
  const { raise } = planBackfill(
    [project({ id: 'a', status: 'Completed' }), project({ id: 'b', status: 'In Service' })], [], TODAY
  );
  assert.equal(raise.length, 2);
});

test('a project still running is left alone', () => {
  const { raise, skipped } = planBackfill([project({ status: 'Ongoing' })], [], TODAY);
  assert.equal(raise.length, 0);
  assert.match(skipped[0].why, /not finished/);
});

test('a project that already has its cover is passed over — so running it twice is safe', () => {
  const p = project();
  const { raise, skipped } = planBackfill([p], [{ originatingProjectId: 'p1' }], TODAY);
  assert.equal(raise.length, 0);
  assert.match(skipped[0].why, /already has its cover/);
});

test('a manual AMC covers nobody, so it does not shield a project', () => {
  // A hand-registered AMC has no originatingProjectId; it must not be read
  // as "this project is covered".
  const { raise } = planBackfill([project()], [{ originatingProjectId: null }, {}], TODAY);
  assert.equal(raise.length, 1);
});

/* ----------------------------------------------------------------- *
 * The date the cover starts from
 * ----------------------------------------------------------------- */

test('the cover starts the day the last checklist point was completed', () => {
  const got = warrantyStartFor(project({
    checklist: [
      { text: 'Piping', completedDate: '2026-10-02' },
      { text: 'Handover', completedDate: '2026-11-15' },
      { text: 'Testing', completedDate: '2026-10-30' },
    ],
  }), TODAY);
  assert.equal(day(got.date), '2026-11-15', 'the latest of them, not the last in the list');
  assert.equal(got.from, 'checklist');
});

test('points never completed are ignored, and a bad date does not derail it', () => {
  const got = warrantyStartFor(project({
    checklist: [
      { text: 'A', completedDate: null },
      { text: 'B', completedDate: 'whenever' },
      { text: 'C', completedDate: '2026-09-09' },
    ],
  }), TODAY);
  assert.equal(day(got.date), '2026-09-09');
});

test('with no completed points it falls back to the last stage entered, and says so', () => {
  const got = warrantyStartFor(project({
    stageHistory: [
      { stage: 'Planning', enteredAt: '2026-06-01' },
      { stage: 'Delivered', enteredAt: '2026-08-20' },
    ],
  }), TODAY);
  assert.equal(day(got.date), '2026-08-20');
  assert.equal(got.from, 'stage', 'reported as a guess, so the report can flag it');
});

test('with nothing to go on at all it is today, and says so', () => {
  const got = warrantyStartFor(project(), TODAY);
  assert.equal(day(got.date), '2026-12-28');
  assert.equal(got.from, 'today');
});

/* ----------------------------------------------------------------- *
 * What it would write
 * ----------------------------------------------------------------- */

test('the record it writes is the one a project raises for itself', () => {
  // Not a second idea of what a warranty is: the same shared builder the
  // app uses, so a back-filled cover and a new one are the same thing.
  const start = new Date('2026-11-15T00:00:00Z');
  const w = warrantyFromProject(project(), start);
  assert.equal(w.category, 'Warranty');
  assert.equal(w.amount, 0, 'a warranty is never billed');
  assert.equal(w.amcType, 'Quarterly');
  assert.equal(w.scheduledVisits.length, 4);
  assert.equal(w.site, 'Sneh Resort');
  assert.equal(w.division, 'HVAC');
  assert.equal(w.originatingProjectId, 'p1', 'so the AMC list says where it came from');
  assert.equal(day(w.endDate), '2027-11-14', 'a year less a day');
});

/* ----------------------------------------------------------------- *
 * The script's own safety
 * ----------------------------------------------------------------- */

test('it writes nothing unless it is asked to', () => {
  assert.ok(SOURCE.includes("const APPLY = process.argv.includes('--apply');"));
  const writes = SOURCE.split('\n').filter((l) => /insertOne\(|updateOne\(|deleteOne\(|deleteMany\(/.test(l));
  assert.equal(writes.length, 1, 'one write in the whole script');
  assert.ok(SOURCE.indexOf('insertOne(') > SOURCE.indexOf('if (APPLY) {'), 'and it is behind the flag');
});

test('it touches no project and no other collection', () => {
  const collections = [...SOURCE.matchAll(/\.collection\('([a-zA-Z]+)'\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(collections)].sort(), ['contracts', 'projects']);
  // projects is read only: every write in the file is the contracts insert.
  assert.ok(!/projects\.(insertOne|updateOne|updateMany|deleteOne|deleteMany)/.test(SOURCE));
});
