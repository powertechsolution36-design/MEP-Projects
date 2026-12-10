'use strict';

/**
 * The no-login project link (owner request, 10 Dec 2026).
 *
 *   "the link which we are creating to send client, remove the register...
 *    customer don't have to login and when we send them the link it will
 *    open this page for client, they can also see the photo of the site if
 *    they are uploaded by the manager"
 *
 * A plain link is the authority, so almost everything worth testing is a
 * negative. What has to hold:
 *
 *   · the token authorises ONE project, and the request chooses nothing;
 *   · the payload is the SAME allowlist the signed-in portal uses -- the
 *     vendor, the engineers, the challans and the internal next action are
 *     not in it;
 *   · every photograph on the project is shown, which is the one thing the
 *     owner deliberately changed, while the WORDS of an update still follow
 *     the manager's share tick;
 *   · a revoked link is dead, and a register link does not open the page;
 *   · a view link cannot be used to register an account or to greet anybody
 *     by name on the register screen;
 *   · a photo id from another project is refused even with a good token.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { createDevApp, createDevRepositories } = require('../src/devServer');
const { hashPassword } = require('../src/auth/passwordHasher');
const { resetRateLimits } = require('../src/services/portalAuthService');

const PW = 'pw-123456';

/* Every key the client's page is allowed to carry. */
const PAGE_KEYS = [
  'capacity', 'completedDate', 'contact', 'division', 'finished', 'id',
  'lastUpdateAt', 'name', 'photos', 'progressPercent', 'siteType', 'stage',
  'stages', 'startDate', 'status', 'updateCount', 'updates',
].sort();

async function harness() {
  resetRateLimits();
  const deps = createDevRepositories();
  const { state } = deps.store;
  state.companies.length = 0;
  state.users.length = 0;

  const mk = (id, name) => ({
    id, name, divisions: ['HVAC', 'Solar', 'MEP'], status: 'Active',
    serviceNumber: '7447333377', whatsappNumber: '', phone: '02012345678',
    subscriptionRate: 1, subscriptionCycle: 'Monthly',
    subscriptionStart: new Date('2026-01-01'), subscriptionEnd: new Date('2030-01-01'), since: new Date('2026-01-01'),
  });
  state.companies.push(mk('coA', 'Alpha'), mk('coB', 'Beta'));

  const pw = await hashPassword(PW);
  state.users.push(
    { id: 'uMgr', companyId: 'coA', username: 'mgr', name: 'Rahul Manager', role: 'service_mgr', passwordHash: pw, active: true },
    { id: 'uPm', companyId: 'coA', username: 'pm', name: 'Amol Patil', role: 'hvac_pm', phone: '9822011223', passwordHash: pw, active: true },
    { id: 'uMgrB', companyId: 'coB', username: 'mgrb', name: 'Beta Mgr', role: 'service_mgr', passwordHash: pw, active: true }
  );

  state.projects.push({
    id: 'prjA1', companyId: 'coA', salesOrderId: 'soA1', division: 'HVAC',
    name: 'Gastro Hub kitchen ventilation', siteType: 'Restaurant', capacity: '40 TR',
    customer: 'Gastro Hub', stage: 'Installation', status: 'Ongoing',
    startDate: new Date('2026-05-01'),
    projectManagerUserId: 'uPm',
    /* Everything a client must never be shown. */
    vendor: 'Sharma Fabricators',
    assignedEngineerIds: ['uMgr'],
    totalCost: 1850000,
    deliveryChallans: [{ challanNumber: '1', date: new Date('2026-06-01'), materialName: 'Ducting', quantity: 20, unit: 'm', returnable: false }],
    checklist: [
      { text: 'Got SO and details from sales team', done: true, completedDate: new Date('2026-05-02') },
      { text: 'Fabrication design done', done: false },
    ],
    executionUpdates: [
      { date: new Date('2026-05-10'), actionDone: 'Site survey done', nextAction: 'Chase Sharma for duct quote', sharedWithCustomer: false, customerNote: '' },
      { date: new Date('2026-06-02'), actionDone: 'Ducting delivered', nextAction: 'Start hanging', sharedWithCustomer: true, customerNote: 'Material has reached your site.' },
    ],
    stageHistory: [], timelineSet: false, revision: 0,
  });
  state.projects.push({
    id: 'prjB1', companyId: 'coB', salesOrderId: 'soB1', division: 'MEP',
    name: 'Beta design package', customer: 'Beta Client', stage: 'Client Review', status: 'Ongoing',
    startDate: new Date('2026-02-01'), checklist: [], executionUpdates: [], deliveryChallans: [], stageHistory: [], revision: 0,
  });

  /* One photograph on the SHARED update and one on the PRIVATE update, so
     the "every photo" decision is actually exercised. */
  state.projectPhotos.push(
    { id: 'ph1', companyId: 'coA', projectId: 'prjA1', updateIndex: 1, caption: 'Ducting on site', contentType: 'image/jpeg', filename: 'a.jpg', data: Buffer.from([0xff, 0xd8, 0xff]) },
    { id: 'ph2', companyId: 'coA', projectId: 'prjA1', updateIndex: 0, caption: 'Survey', contentType: 'image/jpeg', filename: 'b.jpg', data: Buffer.from([0xff, 0xd8, 0xff]) },
    { id: 'phB', companyId: 'coB', projectId: 'prjB1', updateIndex: 0, caption: 'Other company', contentType: 'image/jpeg', filename: 'c.jpg', data: Buffer.from([0xff, 0xd8, 0xff]) }
  );

  const app = createDevApp(deps, { authTokenSecret: 'public-link-secret', authTokenExpiry: '1h', port: 0 });
  const server = await new Promise((r) => { const sv = app.listen(0, '127.0.0.1', () => r(sv)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, path, { token, body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let json = null;
    const text = await res.text();
    if (text) { try { json = JSON.parse(text); } catch { json = { raw: text }; } }
    return { status: res.status, json, text };
  };
  const staffToken = async (u) => (await call('POST', '/api/auth/login', { body: { username: u, password: PW } })).json.token;

  /** Mint the link the way the screens do. */
  const mintLink = async (projectIds = ['prjA1'], who = 'mgr') => {
    const t = await staffToken(who);
    const res = await call('POST', '/api/customer-accounts/invites', { token: t, body: { projectIds } });
    return res;
  };

  return { deps, state, call, staffToken, mintLink, server };
}

const tokenOf = (invite) => String(invite.path || '').split('/').pop();

/* ---------------- it opens, and it opens the right thing ---------------- */

test('public link: a project link is a view link and opens the page with no account', async () => {
  const h = await harness();
  try {
    const made = await h.mintLink();
    assert.equal(made.status, 201);
    assert.equal(made.json.invite.kind, 'view', 'a project link no longer sends anyone to register');
    assert.match(made.json.invite.path, /^\/project\/[0-9a-f]{48}$/);

    const res = await h.call('GET', `/api/public/projects/${tokenOf(made.json.invite)}`);
    assert.equal(res.status, 200);
    const p = res.json.project;
    assert.equal(p.name, 'Gastro Hub kitchen ventilation');
    assert.equal(p.stage, 'Installation');
    assert.deepEqual(Object.keys(p).sort(), PAGE_KEYS, 'the payload is the allowlist, nothing more');
  } finally { h.server.close(); }
});

test('public link: nothing internal rides along', async () => {
  const h = await harness();
  try {
    const made = await h.mintLink();
    const res = await h.call('GET', `/api/public/projects/${tokenOf(made.json.invite)}`);
    const body = res.text;
    for (const secret of ['Sharma Fabricators', '1850000', 'Chase Sharma', 'Ducting delivered', 'uMgr', 'soA1']) {
      assert.ok(!body.includes(secret), `"${secret}" must not reach a link holder`);
    }
    /* The client wording of a shared update IS allowed -- that is its job. */
    assert.ok(body.includes('Material has reached your site.'));
  } finally { h.server.close(); }
});

test('public link: the progress is the checklist, and the number is the manager\'s own', async () => {
  const h = await harness();
  try {
    const made = await h.mintLink();
    const { json } = await h.call('GET', `/api/public/projects/${tokenOf(made.json.invite)}`);
    const p = json.project;
    assert.deepEqual(p.stages.map((s) => s.stage), ['Got SO and details from sales team', 'Fabrication design done']);
    assert.equal(p.stages[0].reached, true);
    assert.equal(p.stages[1].reached, false);
    assert.equal(p.contact.companyName, 'Alpha');
    assert.equal(p.contact.managerName, 'Amol Patil');
    /*
     * OWNER DECISION 10 Dec 2026: "7447333377 is the office number not
     * Project manager number". The client rings the person running their
     * site, and that number lives on the manager's own login.
     */
    assert.equal(p.contact.phone, '9822011223');
  } finally { h.server.close(); }
});

test('public link: with no number against the manager, the office line still answers', async () => {
  const h = await harness();
  try {
    const pm = h.state.users.find((u) => u.id === 'uPm');
    pm.phone = '';
    const made = await h.mintLink();
    const { json } = await h.call('GET', `/api/public/projects/${tokenOf(made.json.invite)}`);
    assert.equal(json.project.contact.managerName, 'Amol Patil');
    assert.equal(json.project.contact.phone, '7447333377');
  } finally { h.server.close(); }
});

/* ---------------- photographs: the owner's one deliberate change ---------------- */

test('public link: EVERY photograph is shown, shared update or not', async () => {
  const h = await harness();
  try {
    const made = await h.mintLink();
    const { json } = await h.call('GET', `/api/public/projects/${tokenOf(made.json.invite)}`);
    assert.deepEqual(json.project.photos.map((p) => p.id).sort(), ['ph1', 'ph2'],
      'owner decision, 10 Dec 2026: the pictures are all of them');
    /* But the WORDS still follow the share tick. */
    assert.equal(json.project.updates.length, 1);
    assert.equal(json.project.updates[0].note, 'Material has reached your site.');
  } finally { h.server.close(); }
});

test('public link: a photograph comes back as an image, and only from this project', async () => {
  const h = await harness();
  try {
    const t = tokenOf((await h.mintLink()).json.invite);
    const ok = await h.call('GET', `/api/public/projects/${t}/photos/ph2`);
    assert.equal(ok.status, 200);

    const other = await h.call('GET', `/api/public/projects/${t}/photos/phB`);
    assert.equal(other.status, 404, "another company's photograph is not reachable with a good token");

    const nonsense = await h.call('GET', `/api/public/projects/${t}/photos/nope`);
    assert.equal(nonsense.status, 404);
  } finally { h.server.close(); }
});

/* ---------------- the negatives ---------------- */

test('public link: a revoked link is dead', async () => {
  const h = await harness();
  try {
    const made = await h.mintLink();
    const t = tokenOf(made.json.invite);
    assert.equal((await h.call('GET', `/api/public/projects/${t}`)).status, 200);

    const mgr = await h.staffToken('mgr');
    const off = await h.call('POST', `/api/customer-accounts/invites/${made.json.invite.id}/revoke`, { token: mgr, body: {} });
    assert.equal(off.status, 200);

    assert.equal((await h.call('GET', `/api/public/projects/${t}`)).status, 404);
    assert.equal((await h.call('GET', `/api/public/projects/${t}/photos/ph2`)).status, 404);
  } finally { h.server.close(); }
});

test('public link: an unknown token tells a stranger nothing', async () => {
  const h = await harness();
  try {
    const res = await h.call('GET', `/api/public/projects/${'a'.repeat(48)}`);
    assert.equal(res.status, 404);
    assert.ok(!res.text.includes('Gastro'));
  } finally { h.server.close(); }
});

test('public link: a view link cannot register an account, nor name the client on the register screen', async () => {
  const h = await harness();
  try {
    const t = tokenOf((await h.mintLink()).json.invite);

    const look = await h.call('GET', `/api/portal/invites/${t}`);
    assert.equal(look.json.usable, false, 'the register screen must not greet anybody from a view link');

    const reg = await h.call('POST', '/api/portal/auth/register', {
      body: { name: 'Someone', phone: '9999900000', password: 'client-password-1', invite: t },
    });
    /* It must not be accepted AS the invited client. Either it is refused
       outright, or it falls through to ordinary number matching -- which
       for an unknown number grants nothing. */
    if (reg.status === 200 || reg.status === 201) {
      const mgr = await h.staffToken('mgr');
      const list = await h.call('GET', '/api/customer-accounts', { token: mgr });
      const acct = (list.json.accounts || []).find((a) => a.phone === '9999900000');
      if (acct) {
        assert.deepEqual(acct.linkedProjectIds || [], [], 'a view link grants no project to an account');
      }
    }
  } finally { h.server.close(); }
});

test('public link: an AMC link is still a register link', async () => {
  const h = await harness();
  try {
    h.state.contracts.push({
      id: 'ctrA1', companyId: 'coA', customer: 'Gastro Hub', phone: '9422011111', site: 'Pimple Saudagar',
      category: 'AMC', amcType: 'Quarterly', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31'),
      amount: 150000, scheduledVisits: [],
    });
    const mgr = await h.staffToken('mgr');
    const made = await h.call('POST', '/api/customer-accounts/invites', { token: mgr, body: { contractId: 'ctrA1' } });
    assert.equal(made.status, 201);
    assert.equal(made.json.invite.kind, 'register');
    assert.match(made.json.invite.path, /^\/portal\/register\?invite=/);
  } finally { h.server.close(); }
});
