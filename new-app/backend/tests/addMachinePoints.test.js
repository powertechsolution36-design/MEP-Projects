'use strict';

/**
 * The backfill script that puts the two machine points into the HVAC
 * projects already running (owner request, 14 Dec 2026: "add these two
 * points to ongoing project leave completed project as it is").
 *
 * The script itself talks to MongoDB, which these tests do not. What they
 * cover is the part that decides WHAT it writes — which projects it picks,
 * where the two points land, what it refuses to touch, and the milestone
 * positions it moves with them — because those are what could damage real
 * work if they were wrong.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'add-machine-points.js');
const SOURCE = fs.readFileSync(SCRIPT, 'utf8');
const { planForProject, planForTemplate, shiftMilestones, NEW_POINTS } = require('../scripts/add-machine-points');
const { LEGACY_CHECKLIST_FALLBACK } = require('../src/models/shared/legacyChecklists');

/** A point as it sits on a real project, with work recorded against it. */
const pt = (text, extra) => ({
  text,
  signResponsibility: 'ENGINEER',
  done: false,
  completedDate: null,
  pmSigned: false,
  remark: '',
  photos: [],
  targetDate: null,
  approval: null,
  ...extra,
});

/**
 * The list a project made BEFORE 14 Dec 2026 is carrying: the standard HVAC
 * list as it was, without the two machine points. That is what this script
 * exists for, so it is what the fixture is built from.
 */
const OLD_HVAC = LEGACY_CHECKLIST_FALLBACK.HVAC.filter(
  (p) => !/^Machine (delivered on site|installation completed)/.test(p.text)
);

/** An ongoing HVAC project carrying that older list. */
const project = (overrides) => ({
  name: 'Site A',
  division: 'HVAC',
  status: 'Ongoing',
  checklist: OLD_HVAC.map((p) => pt(p.text, { signResponsibility: p.signResponsibility })),
  ...overrides,
});

/* ----------------------------------------------------------------- *
 * Which projects it touches
 * ----------------------------------------------------------------- */

test('a completed project is left alone — the owner’s instruction', () => {
  for (const status of ['Completed', 'In Service']) {
    const plan = planForProject(project({ status }));
    assert.equal(plan.action, 'skip', status);
    assert.match(plan.reason, /not Ongoing/);
  }
});

test('Solar and MEP are left alone — the two points are HVAC work', () => {
  for (const division of ['Solar', 'MEP', undefined]) {
    assert.equal(planForProject(project({ division })).action, 'skip', String(division));
  }
});

test('an ongoing HVAC project made before the change gets them', () => {
  const plan = planForProject(project());
  assert.equal(plan.action, 'insert');
  assert.equal(plan.at, 7, 'straight after the drain piping point');
  assert.equal(plan.checklist.length, 15);
  assert.equal(plan.checklist[7].text, 'Machine delivered on site as per requirement');
  assert.equal(plan.checklist[7].signResponsibility, 'CLIENT');
  assert.equal(plan.checklist[8].text, 'Machine installation completed');
  assert.equal(plan.checklist[8].signResponsibility, 'ENGINEER');
});

test('they go in after the drain piping and before the copper-to-machine connection', () => {
  const { checklist } = planForProject(project());
  assert.match(checklist[6].text, /Drain piping/);
  assert.match(checklist[9].text, /Copper pipe connection to M\/c/);
});

/* ----------------------------------------------------------------- *
 * What it must not disturb
 * ----------------------------------------------------------------- */

test('work already recorded on the other points is carried over untouched', () => {
  const done = project();
  done.checklist[6] = pt('Drain piping done and water flowing by gravity', {
    done: true, completedDate: '2026-12-01', pmSigned: true, remark: 'Checked on site', photos: ['a.jpg'],
  });
  done.checklist[7] = pt('Copper pipe connection to M/c done, nitrogen pressure held 650 PSI for 48 hrs, no leakage', {
    targetDate: '2026-12-20', releasesMilestoneIndex: 1,
  });
  const { checklist } = planForProject(done);
  // The ticked drain point is the same object, with everything on it.
  assert.deepEqual(checklist[6], done.checklist[6]);
  // The one that was below it has moved down two, with its link intact.
  assert.deepEqual(checklist[9], done.checklist[7]);
  assert.equal(checklist[9].releasesMilestoneIndex, 1);
});

test('the two new points arrive with nothing done, signed or dated', () => {
  const { checklist } = planForProject(project());
  for (const p of [checklist[7], checklist[8]]) {
    assert.equal(p.done, false);
    assert.equal(p.pmSigned, false);
    assert.equal(p.completedDate, null);
    assert.equal(p.targetDate, null);
    assert.equal(p.remark, '');
    assert.deepEqual(p.photos, []);
    assert.equal(p.approval, null);
  }
});

test('running it twice changes nothing the second time', () => {
  const first = planForProject(project());
  const second = planForProject(project({ checklist: first.checklist }));
  assert.equal(second.action, 'skip');
  assert.match(second.reason, /already has/);
});

test('a project with just one of the two is left alone rather than half-filled', () => {
  const one = project();
  one.checklist.splice(7, 0, pt('Machine installation completed'));
  const plan = planForProject(one);
  assert.equal(plan.action, 'skip');
  assert.match(plan.reason, /already has/);
});

test('a rewritten checklist with no drain piping point is reported, not guessed at', () => {
  const custom = project({ checklist: [pt('Scaffolding up'), pt('Client sign-off')] });
  const plan = planForProject(custom);
  assert.equal(plan.action, 'skip');
  assert.match(plan.reason, /no drain piping point/);
});

test('an empty checklist is left to the other script', () => {
  assert.match(planForProject(project({ checklist: [] })).reason, /no checklist/);
  assert.match(planForProject(project({ checklist: undefined })).reason, /no checklist/);
});

test('a reworded drain point is still recognised', () => {
  const reworded = project({
    checklist: [pt('Drain piping is done and the water flows by gravity'), pt('Next thing')],
  });
  const plan = planForProject(reworded);
  assert.equal(plan.action, 'insert');
  assert.equal(plan.at, 1);
});

/* ----------------------------------------------------------------- *
 * The order's record of where each payment falls
 * ----------------------------------------------------------------- */

test('milestone positions at or after the insertion move down two; the ones above do not', () => {
  const got = shiftMilestones(
    [
      { description: 'Advance', checklistPointIndex: 0 },
      { description: 'On piping', checklistPointIndex: 6 },
      { description: 'On commissioning', checklistPointIndex: 10 },
    ],
    7
  );
  assert.equal(got.moved, 1);
  assert.equal(got.milestones[0].checklistPointIndex, 0);
  assert.equal(got.milestones[1].checklistPointIndex, 6);
  assert.equal(got.milestones[2].checklistPointIndex, 12);
});

test('a milestone taken at the point the two land on moves down too', () => {
  const got = shiftMilestones([{ checklistPointIndex: 7 }], 7);
  assert.equal(got.milestones[0].checklistPointIndex, 9);
});

test('a milestone with no point is left exactly as it is', () => {
  for (const raw of [null, undefined, '']) {
    const got = shiftMilestones([{ description: 'Advance', checklistPointIndex: raw }], 0);
    assert.equal(got, null, 'nothing moved, so the order is not written');
  }
});

test('an order with nothing to move is not written at all', () => {
  assert.equal(shiftMilestones([], 7), null);
  assert.equal(shiftMilestones(undefined, 7), null);
  assert.equal(shiftMilestones([{ checklistPointIndex: 2 }], 7), null);
});

/* ----------------------------------------------------------------- *
 * The script's own safety
 * ----------------------------------------------------------------- */

test('it writes nothing unless it is asked to', () => {
  assert.ok(SOURCE.includes("const APPLY = process.argv.includes('--apply');"));
  const lines = SOURCE.split('\n');
  const writes = lines
    .map((l, i) => (l.includes('updateOne(') ? i : -1))
    .filter((i) => i >= 0);
  assert.equal(writes.length, 3, 'the template, the project and its order, and nothing else');
  // Each one has an `if (APPLY) {` above it, and no `else` between the two
  // — that is what puts it behind the flag.
  for (const i of writes) {
    const above = lines.slice(0, i).map((l) => l.trim());
    const apply = above.lastIndexOf('if (APPLY) {');
    assert.ok(apply >= 0, `the write on line ${i + 1} has an APPLY branch above it`);
    const between = above.slice(apply);
    assert.ok(!between.some((l) => l.startsWith('} else')), `nothing leaves that branch before line ${i + 1}`);
  }
});

test('it reads only the three collections it is meant to', () => {
  const collections = [...SOURCE.matchAll(/\.collection\('([a-zA-Z]+)'\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(collections)].sort(), ['checklistTemplates', 'projects', 'salesorders']);
});

/* ----------------------------------------------------------------- *
 * The saved checklist templates — so new projects get them too
 * ----------------------------------------------------------------- */

const template = (overrides) => ({
  name: 'Standard HVAC Checklist',
  division: 'HVAC',
  isDefault: true,
  items: OLD_HVAC.map((p) => ({ text: p.text, signResponsibility: p.signResponsibility })),
  ...overrides,
});

test('a saved HVAC template gets the two points in the same place', () => {
  const plan = planForTemplate(template());
  assert.equal(plan.action, 'insert');
  assert.equal(plan.at, 7);
  assert.equal(plan.items.length, 15);
  assert.deepEqual(plan.items[7], { text: 'Machine delivered on site as per requirement', signResponsibility: 'CLIENT' });
  assert.deepEqual(plan.items[8], { text: 'Machine installation completed', signResponsibility: 'ENGINEER' });
  // A template item is text and who signs it, and nothing else is added.
  assert.deepEqual(Object.keys(plan.items[7]).sort(), ['signResponsibility', 'text']);
});

test('a template keeps every other point exactly as it was', () => {
  const t = template();
  const plan = planForTemplate(t);
  assert.deepEqual(plan.items.slice(0, 7), t.items.slice(0, 7));
  assert.deepEqual(plan.items.slice(9), t.items.slice(7));
});

test('a Solar or MEP template is left alone', () => {
  for (const division of ['Solar', 'MEP']) {
    assert.equal(planForTemplate(template({ division })).action, 'skip', division);
  }
});

test('a template with no drain point, an empty one, or one already done is left alone', () => {
  assert.match(planForTemplate(template({ items: [{ text: 'Scaffolding up', signResponsibility: 'PM' }] })).reason, /no drain piping/);
  assert.match(planForTemplate(template({ items: [] })).reason, /no points/);
  const once = planForTemplate(template());
  assert.match(planForTemplate(template({ items: once.items })).reason, /already has/);
});

test('completed projects are not even fetched', () => {
  assert.ok(SOURCE.includes("find({ division: 'HVAC', status: 'Ongoing' })"));
});

test('the points it writes are the ones the standard list carries', () => {
  const standard = LEGACY_CHECKLIST_FALLBACK.HVAC;
  const drainAt = standard.findIndex((p) => /Drain piping/.test(p.text));
  assert.equal(standard[drainAt + 1].text, NEW_POINTS[0].text);
  assert.equal(standard[drainAt + 1].signResponsibility, NEW_POINTS[0].signResponsibility);
  assert.equal(standard[drainAt + 2].text, NEW_POINTS[1].text);
  assert.equal(standard[drainAt + 2].signResponsibility, NEW_POINTS[1].signResponsibility);
});
