'use strict';

/**
 * Android notifications reach the right phones (owner request, 4 Dec 2026):
 *
 *   "now add notifications so i would get notify if anything new is added or
 *   edited or which stage of project is completed, or what work is done by
 *   engineer." ... "i need a notification like all android app have"
 *   ... recipients: "Keep each role's own area".
 *
 * The delivery side already existed (owner decision 21 Oct 2026); what was
 * missing was the phone registering a token, which the mobile app now does
 * in mobile/src/lib/push.js. These tests pin the server's half of the
 * bargain, because the whole feature rests on it:
 *
 *   - a notification aimed at a role reaches every active user of that role,
 *     and nobody else -- which is what "keep each role's own area" means;
 *   - a user who has been deactivated stops receiving, even with a phone
 *     still registered;
 *   - an "everyone" notification pushes to nobody unless the creating code
 *     names the person, so the in-app bell stays noisy and the phone does not;
 *   - the message carries the channel the app creates and the path the app
 *     routes on, so a tap opens the right screen;
 *   - a phone that uninstalled the app is forgotten rather than retried.
 *
 * Nothing leaves this machine: fetch is stubbed.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnquiryFakeStore } = require('./enquiryFakes');
const push = require('../src/services/pushService');

const COMPANY = 'company_demo';
const USERS = [
  { id: 'u_admin', name: 'Admin', role: 'admin', companyId: COMPANY, active: true },
  { id: 'u_admin2', name: 'Admin Two', role: 'admin', companyId: COMPANY, active: true },
  { id: 'u_eng', name: 'Eng', role: 'engineer', companyId: COMPANY, active: true },
  { id: 'u_gone', name: 'Left the company', role: 'admin', companyId: COMPANY, active: false },
];

const TOKENS = {
  u_admin: 'ExponentPushToken[adminphone0001]',
  u_admin2: 'ExponentPushToken[adminphone0002]',
  u_eng: 'ExponentPushToken[engphone000001]',
  u_gone: 'ExponentPushToken[oldphone000001]',
};

async function setup() {
  const store = createEnquiryFakeStore();
  const deps = {
    pushDeviceRepo: store.pushDeviceRepo,
    userRepoForEnquiry: {
      listByCompany: async () => USERS,
      findById: async (id) => USERS.find((u) => u.id === id) || null,
    },
  };
  for (const u of USERS) {
    // exactly what the phone does: POST /api/push-devices
    await push.registerDevice(
      { token: TOKENS[u.id], platform: 'android' },
      { companyId: COMPANY, userId: u.id },
      deps
    );
  }
  return deps;
}

function recorder() {
  const sent = [];
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    sent.push({ url, body });
    return { ok: true, status: 200, json: async () => ({ data: body.map(() => ({ status: 'ok' })) }) };
  };
  return { sent, fetchImpl, quiet: { fetchImpl, logger: { warn() {} } } };
}

const recipients = (sent) => sent.flatMap((s) => s.body.map((m) => m.to)).sort();

test('a notification aimed at a role reaches that role, and only that role', async () => {
  const deps = await setup();
  const r = recorder();
  await push.deliverNotification(
    { companyId: COMPANY, id: 'n1', text: '"Site A" stage: Execution -> Completed', targetRoles: ['admin'] },
    null, deps, r.quiet
  );
  assert.deepEqual(recipients(r.sent), [TOKENS.u_admin, TOKENS.u_admin2].sort());
});

test('a user who has left stops receiving, phone registered or not', async () => {
  const deps = await setup();
  const r = recorder();
  await push.deliverNotification(
    { companyId: COMPANY, id: 'n2', text: 'anything', targetRoles: ['admin'] },
    null, deps, r.quiet
  );
  assert.ok(!recipients(r.sent).includes(TOKENS.u_gone));
});

test('two roles on one notification reach both', async () => {
  const deps = await setup();
  const r = recorder();
  await push.deliverNotification(
    { companyId: COMPANY, id: 'n3', text: 'Checklist point approved', targetRoles: ['admin', 'engineer'] },
    null, deps, r.quiet
  );
  assert.deepEqual(recipients(r.sent), [TOKENS.u_admin, TOKENS.u_admin2, TOKENS.u_eng].sort());
});

test('an "everyone" notification pushes only to the person it names', async () => {
  const deps = await setup();
  const r = recorder();
  await push.deliverNotification(
    { companyId: COMPANY, id: 'n4', text: 'Engineer assigned to project', targetRoles: ['*'] },
    { userIds: ['u_eng'], path: '/projects/p1' }, deps, r.quiet
  );
  assert.deepEqual(recipients(r.sent), [TOKENS.u_eng]);
});

test('an "everyone" notification naming nobody pushes to nobody', async () => {
  const deps = await setup();
  const r = recorder();
  const res = await push.deliverNotification(
    { companyId: COMPANY, id: 'n5', text: 'FYI', targetRoles: ['*'] },
    null, deps, r.quiet
  );
  assert.equal(res.sent, 0);
  assert.deepEqual(r.sent, []);
});

test('a role with no phones sends nothing at all', async () => {
  const deps = await setup();
  const r = recorder();
  const res = await push.deliverNotification(
    { companyId: COMPANY, id: 'n6', text: 'Payment due', targetRoles: ['finance'] },
    null, deps, r.quiet
  );
  assert.equal(res.sent, 0);
  assert.deepEqual(r.sent, []);
});

test('the message carries what the app needs to show it and route the tap', async () => {
  const deps = await setup();
  const r = recorder();
  await push.deliverNotification(
    { companyId: COMPANY, id: 'n7', text: 'All checklist points completed for "Site A".', targetRoles: ['admin'] },
    { path: '/projects/p1' }, deps, r.quiet
  );
  assert.equal(r.sent[0].url, push.EXPO_PUSH_URL);
  const m = r.sent[0].body[0];
  assert.equal(m.title, 'MEP PROJECTS');
  assert.equal(m.body, 'All checklist points completed for "Site A".');
  assert.equal(m.data.path, '/projects/p1');
  assert.equal(m.data.notificationId, 'n7');
  // mobile/app.json and mobile/src/lib/push.js create exactly this channel
  assert.equal(m.channelId, 'default');
  assert.equal(m.priority, 'high');
  assert.equal(m.sound, 'default');
});

test('a notification with no path of its own still routes somewhere', async () => {
  const deps = await setup();
  const r = recorder();
  await push.deliverNotification(
    { companyId: COMPANY, id: 'n8', text: 'x', targetRoles: ['admin'] },
    null, deps, r.quiet
  );
  assert.equal(r.sent[0].body[0].data.path, '/notifications');
});

test('a phone that uninstalled the app is forgotten, not retried', async () => {
  const deps = await setup();
  const dead = async (url, opts) => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: JSON.parse(opts.body).map(() => ({ status: 'error', details: { error: 'DeviceNotRegistered' } })),
    }),
  });
  const res = await push.deliverNotification(
    { companyId: COMPANY, id: 'n9', text: 'x', targetRoles: ['admin'] },
    null, deps, { fetchImpl: dead, logger: { warn() {} } }
  );
  assert.equal(res.removed, 2);
  const after = recorder();
  await push.deliverNotification(
    { companyId: COMPANY, id: 'n10', text: 'x', targetRoles: ['admin'] },
    null, deps, after.quiet
  );
  assert.deepEqual(recipients(after.sent), []);
});

test('the Expo push service being unreachable never throws', async () => {
  const deps = await setup();
  const res = await push.deliverNotification(
    { companyId: COMPANY, id: 'n11', text: 'x', targetRoles: ['admin'] },
    null, deps,
    { fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND exp.host'); }, logger: { warn() {} } }
  );
  assert.equal(res.sent, 0);
});

test('a rubbish token is refused at registration', async () => {
  const deps = await setup();
  await assert.rejects(
    () => push.registerDevice({ token: 'not-a-token' }, { companyId: COMPANY, userId: 'u_admin' }, deps),
    /Invalid push token/
  );
});

test('signing out removes only that phone', async () => {
  const deps = await setup();
  await push.unregisterDevice({ token: TOKENS.u_admin }, { companyId: COMPANY, userId: 'u_admin' }, deps);
  const r = recorder();
  await push.deliverNotification(
    { companyId: COMPANY, id: 'n12', text: 'x', targetRoles: ['admin'] },
    null, deps, r.quiet
  );
  assert.deepEqual(recipients(r.sent), [TOKENS.u_admin2]);
});
