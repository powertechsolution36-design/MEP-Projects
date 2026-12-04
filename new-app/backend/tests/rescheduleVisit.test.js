'use strict';

/**
 * Moving a scheduled visit (owner request, 4 Dec 2026):
 *
 *   "in service call i want option for scheduled visit to rescheduled to
 *   next date."
 *
 * Owner decisions the same day:
 *   - the old date is NOT kept, the visit simply moves;
 *   - the new date is picked, with quick choices worked out in the browser;
 *   - managers only.
 *
 * The point of a separate call is that assignEngineer rewrites engineerId
 * unconditionally, so moving a date through it could take the engineer off
 * the job. The first test below is the one that matters.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const service = require('../src/services/serviceCallService');
const { createEnquiryFakeStore } = require('./enquiryFakes');

function auth(overrides) {
  return { userId: 'u1', companyId: 'co1', role: 'admin', name: 'Admin One', ...overrides };
}

function store() {
  return createEnquiryFakeStore({
    companies: [{ id: 'co1', name: 'Cool Breeze Systems', phone: '9876543210' }],
    users: [{ id: 'eng1', companyId: 'co1', name: 'Suresh Engineer', role: 'service_eng' }],
  });
}

/** A complaint already scheduled on 1 May with an engineer on it. */
async function scheduled(s, over = {}) {
  const { serviceCall } = await service.registerComplaint(
    { customer: 'Priya', phone: '9998887776', site: 'Flat 4B' }, auth(), s
  );
  return service.assignEngineer(
    serviceCall.id,
    { engineerId: 'eng1', date: '2026-05-01', time: '02:00 PM', ...over },
    auth({ role: 'service_mgr' }),
    s
  );
}

const dayOf = (d) => new Date(d).toISOString().slice(0, 10);

test('the visit moves and the engineer stays on it', async () => {
  const s = store();
  const call = await scheduled(s);
  const moved = await service.rescheduleVisit(call.id, { appointmentDate: '2026-05-02' }, auth(), s);

  assert.equal(dayOf(moved.appointmentDate), '2026-05-02');
  assert.equal(String(moved.engineerId), 'eng1');   // the whole reason this exists
  assert.equal(moved.status, 'Scheduled');
});

test('the time is kept when only the day is moved', async () => {
  const s = store();
  const call = await scheduled(s);
  const moved = await service.rescheduleVisit(call.id, { appointmentDate: '2026-05-08' }, auth(), s);
  assert.equal(moved.appointmentTime, '02:00 PM');
});

test('a new time given is used, and a blank one clears it', async () => {
  const s = store();
  const call = await scheduled(s);
  const a = await service.rescheduleVisit(call.id, { appointmentDate: '2026-05-08', appointmentTime: '10:30 AM' }, auth(), s);
  assert.equal(a.appointmentTime, '10:30 AM');
  const b = await service.rescheduleVisit(call.id, { appointmentDate: '2026-05-09', appointmentTime: '' }, auth(), s);
  assert.equal(b.appointmentTime, '');
});

test('nothing else about the call is touched', async () => {
  const s = store();
  const call = await scheduled(s);
  const moved = await service.rescheduleVisit(call.id, { appointmentDate: '2026-05-02' }, auth(), s);
  assert.equal(moved.customer, 'Priya');
  assert.equal(moved.phone, '9998887776');
  assert.equal(moved.site, 'Flat 4B');
  assert.equal(moved.complaintNumber, call.complaintNumber);
  assert.equal(moved.type, 'Complaint');
});

test('the office is told, and the engineer whose day changed is pushed', async () => {
  const s = store();
  const call = await scheduled(s);
  await service.rescheduleVisit(call.id, { appointmentDate: '2026-05-02', appointmentTime: '09:00 AM' }, auth(), s);

  const n = s.state.notifications.find((x) => x.text.startsWith('Visit moved:'));
  assert.ok(n, 'no notification was written');
  assert.match(n.text, /PSC-\d+ \(Priya\) 2026-05-01 -> 2026-05-02 09:00 AM/);
  assert.deepEqual(n.targetRoles, ['admin', 'service_mgr']);
  assert.deepEqual(n.push.userIds, ['eng1']);
  assert.equal(n.push.path, `/service-calls/${call.id}`);
});

test('a reason, when given, is on the notification', async () => {
  const s = store();
  const call = await scheduled(s);
  await service.rescheduleVisit(call.id, { appointmentDate: '2026-05-02', reason: 'Client asked for Tuesday' }, auth(), s);
  const n = s.state.notifications.find((x) => x.text.startsWith('Visit moved:'));
  assert.match(n.text, /— Client asked for Tuesday$/);
});

test('a call with no engineer yet moves, and names nobody to push', async () => {
  const s = store();
  const { serviceCall } = await service.registerComplaint({ customer: 'Walk-in' }, auth(), s);
  // a date without an engineer: assignEngineer leaves the status alone
  await service.assignEngineer(serviceCall.id, { date: '2026-06-01' }, auth(), s);
  const moved = await service.rescheduleVisit(serviceCall.id, { appointmentDate: '2026-06-03' }, auth(), s);
  assert.equal(dayOf(moved.appointmentDate), '2026-06-03');
  const n = s.state.notifications.find((x) => x.text.startsWith('Visit moved:'));
  assert.equal(n.push.userIds, undefined);
  assert.deepEqual(n.push.roles, ['admin', 'service_mgr']);
});

/* ---- what must be refused ---- */

test('only a manager may move a visit', async () => {
  const s = store();
  const call = await scheduled(s);
  for (const role of ['service_eng', 'engineer', 'sales', 'finance', 'inventory', 'hvac_pm']) {
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(
      () => service.rescheduleVisit(call.id, { appointmentDate: '2026-05-02' }, auth({ role, userId: 'eng1' }), s),
      /not permitted/i,
      `${role} was allowed to reschedule`
    );
  }
  await assert.doesNotReject(() => service.rescheduleVisit(call.id, { appointmentDate: '2026-05-02' }, auth({ role: 'service_mgr' }), s));
});

test('a completed visit cannot be moved', async () => {
  const s = store();
  const call = await scheduled(s);
  await service.completeServiceCall(call.id, {
    serviceDescription: 'Serviced unit',
    checklistResults: Object.fromEntries(service.CHECKLIST_KEYS.map((k) => [k, 'Done'])),
    signature: 'data:image/png;base64,AAA',
  }, auth(), s);
  await assert.rejects(
    () => service.rescheduleVisit(call.id, { appointmentDate: '2026-05-02' }, auth(), s),
    /Completed Service Call cannot be rescheduled/
  );
});

test('a call with no date yet is being scheduled, not rescheduled', async () => {
  const s = store();
  const { serviceCall } = await service.registerComplaint({ customer: 'Nobody' }, auth(), s);
  await assert.rejects(
    () => service.rescheduleVisit(serviceCall.id, { appointmentDate: '2026-05-02' }, auth(), s),
    /no visit date yet/i
  );
});

test('a missing or rubbish date is refused', async () => {
  const s = store();
  const call = await scheduled(s);
  await assert.rejects(() => service.rescheduleVisit(call.id, {}, auth(), s), /new visit date is required/i);
  await assert.rejects(() => service.rescheduleVisit(call.id, { appointmentDate: 'next tuesday' }, auth(), s), /not a date/i);
});

test('moving a visit to the day it is already on is refused', async () => {
  const s = store();
  const call = await scheduled(s);
  await assert.rejects(
    () => service.rescheduleVisit(call.id, { appointmentDate: '2026-05-01', appointmentTime: '02:00 PM' }, auth(), s),
    /already on/i
  );
  // same day, different time, is a real change
  await assert.doesNotReject(
    () => service.rescheduleVisit(call.id, { appointmentDate: '2026-05-01', appointmentTime: '04:00 PM' }, auth(), s)
  );
});

test('a call from another company is not found', async () => {
  const s = store();
  const call = await scheduled(s);
  await assert.rejects(
    () => service.rescheduleVisit(call.id, { appointmentDate: '2026-05-02' }, auth({ companyId: 'co2' }), s),
    /not found/i
  );
});

test('a date in the past is allowed — a visit can be moved to a day it should have happened', async () => {
  const s = store();
  const call = await scheduled(s);
  const moved = await service.rescheduleVisit(call.id, { appointmentDate: '2026-04-20' }, auth(), s);
  assert.equal(dayOf(moved.appointmentDate), '2026-04-20');
});
