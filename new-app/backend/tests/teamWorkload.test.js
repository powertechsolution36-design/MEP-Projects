'use strict';

/**
 * Who is doing what (owner request, 12 Dec 2026):
 *
 *   "I want to see all my engineer, Project manager and manager, what is
 *    assigned to them and what they have completed and what is pending
 *    work or AMC call or projects."
 *
 * The numbers are the point of the screen, so what is tested is that they
 * are the RIGHT numbers: a project counts for the Manager it was handed to
 * and for every engineer on it, a finished one stops being pending, and the
 * AMC figure -- which is a division's, because nobody is named on a visit
 * -- is reported only against the people who answer for a division.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const service = require('../src/services/teamService');
const { createEnquiryFakeStore } = require('./enquiryFakes');

const auth = (o) => ({ userId: 'uAdm', companyId: 'co1', role: 'admin', name: 'Suhas', ...o });

function store() {
  return createEnquiryFakeStore({
    companies: [{ id: 'co1', name: 'MEP Powertech', divisions: ['HVAC', 'Solar', 'MEP'] }],
    users: [
      { id: 'uAdm', companyId: 'co1', name: 'Suhas', role: 'admin', username: 'admin' },
      { id: 'uPm', companyId: 'co1', name: 'Amol Patil', role: 'hvac_pm', username: 'amol' },
      { id: 'uSolar', companyId: 'co1', name: 'Amit Chile', role: 'solar_pm', username: 'amit' },
      { id: 'uSvc', companyId: 'co1', name: 'Israr Shaikh', role: 'service_mgr', username: 'israr' },
      { id: 'uEng', companyId: 'co1', name: 'Vinod Jadhav', role: 'engineer', username: 'vinod' },
      { id: 'uSales', companyId: 'co1', name: 'Akshay', role: 'sales', username: 'akshay' },
    ],
    projects: [
      { id: 'p1', companyId: 'co1', name: 'Running job', division: 'HVAC', status: 'Ongoing',
        projectManagerUserId: 'uPm', assignedEngineerIds: ['uEng'], checklist: [] },
      { id: 'p2', companyId: 'co1', name: 'Done job', division: 'HVAC', status: 'Completed',
        projectManagerUserId: 'uPm', assignedEngineerIds: [], checklist: [] },
      { id: 'p3', companyId: 'co1', name: 'Late job', division: 'HVAC', status: 'Ongoing',
        projectManagerUserId: 'uPm', assignedEngineerIds: ['uEng'],
        checklist: [{ text: 'Late point', done: false, targetDate: new Date('2020-01-01') }] },
      { id: 'p4', companyId: 'co1', name: 'Nobody’s job', division: 'Solar', status: 'Ongoing',
        projectManagerUserId: null, assignedEngineerIds: [], checklist: [] },
    ],
    serviceCalls: [
      { id: 's1', companyId: 'co1', engineerId: 'uEng', status: 'Assigned', type: 'Complaint', customer: 'A' },
      { id: 's2', companyId: 'co1', engineerId: 'uEng', status: 'Completed', type: 'Complaint', customer: 'B' },
      { id: 's3', companyId: 'co1', engineerId: 'uEng', status: 'Scheduled', type: 'PM', customer: 'C' },
      { id: 's4', companyId: 'co1', engineerId: null, status: 'Registered', type: 'Complaint', customer: 'D' },
    ],
    contracts: [
      { id: 'k1', companyId: 'co1', division: 'HVAC', customer: 'Gastro', site: 'Pimple',
        scheduledVisits: [{ month: '2020-01', completedDate: null }, { month: '2020-02', completedDate: new Date('2020-02-10') }] },
      { id: 'k2', companyId: 'co1', division: 'Solar', customer: 'Moto', site: 'Navapeth',
        scheduledVisits: [{ month: '2020-03', completedDate: null }] },
    ],
  });
}

const who = (people, name) => people.find((p) => p.name === name);

test('every person who carries work is listed, and nobody else', async () => {
  const s = store();
  const { people } = await service.listTeamWorkload(auth(), s);
  const names = people.map((p) => p.name);
  assert.ok(!names.includes('Suhas'), 'an admin is not somebody work is handed to');
  assert.ok(!names.includes('Akshay'), 'nor is sales');
  assert.deepEqual(names, ['Amol Patil', 'Amit Chile', 'Israr Shaikh', 'Vinod Jadhav'],
    'managers first, then engineers, each A–Z');
});

test('a project counts for the Manager it was handed to AND for every engineer on it', async () => {
  const s = store();
  const { people } = await service.listTeamWorkload(auth(), s);

  const pm = who(people, 'Amol Patil');
  assert.equal(pm.projects.running, 2, 'two of his three are still running');
  assert.equal(pm.projects.finished, 1, 'the finished one is no longer pending');
  assert.equal(pm.projects.overdue, 1, 'one has a point past its target date');

  const eng = who(people, 'Vinod Jadhav');
  assert.equal(eng.projects.running, 2, 'the same two jobs are on him as the engineer');
  assert.equal(eng.projects.finished, 0);

  /* A project nobody has been given is nobody's figure -- it is not
     quietly counted against the division's Manager. */
  assert.equal(who(people, 'Amit Chile').projects.running, 0);
});

test("an engineer's calls split into open, done and the AMC ones", async () => {
  const s = store();
  const { people } = await service.listTeamWorkload(auth(), s);
  const eng = who(people, 'Vinod Jadhav');
  assert.equal(eng.calls.open, 2, 'assigned and scheduled are both still open');
  assert.equal(eng.calls.done, 1);
  assert.equal(eng.calls.amcOpen, 1, 'the PM visit, counted again on its own');
  /* A call nobody has been given does not land on somebody. */
  assert.equal(people.reduce((n, p) => n + p.calls.open + p.calls.done, 0), 3);
});

test('the AMC figure is the division’s, and only the people who answer for one carry it', async () => {
  const s = store();
  const { people } = await service.listTeamWorkload(auth(), s);

  assert.equal(who(people, 'Amol Patil').amcVisitsDue, 1, 'HVAC: one visit still not done');
  assert.equal(who(people, 'Amol Patil').amcScope, 'division');
  assert.equal(who(people, 'Amit Chile').amcVisitsDue, 1, 'Solar: its own one');
  assert.equal(who(people, 'Israr Shaikh').amcVisitsDue, 2, 'the service manager answers for all of them');
  assert.equal(who(people, 'Israr Shaikh').amcScope, 'all');

  const eng = who(people, 'Vinod Jadhav');
  assert.equal(eng.amcVisitsDue, null, 'an engineer answers for no division');
  assert.equal(eng.amcScope, null, 'so the screen leaves it empty rather than showing somebody else’s number');
});

test('opening a person lists the jobs behind the numbers', async () => {
  const s = store();
  const person = await service.getPersonWorkload('uPm', auth(), s);
  assert.equal(person.name, 'Amol Patil');
  assert.deepEqual(person.projectList.map((p) => p.name).sort(),
    ['Done job', 'Late job', 'Running job']);
  assert.ok(person.projectList.every((p) => p.asManager), 'all three are his as the Manager');
  assert.equal(person.projectList.find((p) => p.name === 'Late job').overdue, 1);
  assert.equal(person.callList.length, 0, 'nothing is assigned to him as an engineer');
});

test('admin only', async () => {
  const s = store();
  for (const role of ['hvac_pm', 'service_mgr', 'engineer', 'sales', 'finance']) {
    await assert.rejects(
      () => service.listTeamWorkload(auth({ role }), s),
      /is not permitted to see the team's work/,
      `${role} must not see it`
    );
  }
  await assert.rejects(
    () => service.getPersonWorkload('uPm', auth({ role: 'engineer' }), s),
    /is not permitted/
  );
});

test('another company’s person is not found', async () => {
  const s = store();
  await assert.rejects(
    () => service.getPersonWorkload('uPm', auth({ companyId: 'co2' }), s),
    (err) => err.code === 'NOT_FOUND'
  );
});
