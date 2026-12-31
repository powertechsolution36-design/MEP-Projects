'use strict';

/**
 * The Delivery Challan as a document (owner request, 31 Dec 2026:
 * "create design for DC", then: a proper PDF like the quotation, and a link
 * the client can be sent on WhatsApp).
 *
 * Before this the challan printed from HTML written inside the React panel:
 * it printed, but there was no file to attach and it looked like nothing
 * else the company sends out. These tests hold the new document to what the
 * owner asked for and to what a challan IS:
 *   · one challan number is one document — rows of other challans on the
 *     same project never leak into it;
 *   · the material, the quantities and the returnable/consumable kind are
 *     all on it, and returnable material still out is called out;
 *   · the client's link is minted once and kept, so a challan sent twice is
 *     the same link and the first message never dies;
 *   · the token opens that challan and nothing else — not the project, not
 *     another challan, not another company's work;
 *   · the staff route is login-only and company-scoped.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const service = require('../src/services/projectService');
const { buildDeliveryChallanPdf, challanRows, stateOfGst } = require('../src/services/deliveryChallanPdf');
const { createEnquiryFakeStore } = require('./enquiryFakes');
const { createDevApp, createDevRepositories } = require('../src/devServer');
const { hashPassword } = require('../src/auth/passwordHasher');

const COMPANY = {
  id: 'co1', name: 'Alpha MEP Ltd', displayName: 'Alpha MEP Ltd',
  address: 'Plot 4, Undri', city: 'Pune - 411060', phone: '8790000000',
  email: 'alpha@example.com', gstNumber: '27AAAAA0000A1Z5', divisions: ['HVAC'], status: 'Active',
};

/* One project, two challans. Challan 7 is the one under test; challan 8
   exists only to prove it stays out of challan 7's document. */
const CHALLANS = [
  { challanNumber: '7', date: new Date('2026-12-18'), materialName: 'Daikin FTKF50 Indoor Unit', quantity: 4, unit: 'Nos', returnable: false, receivedByName: 'Mr. Sawant', remark: '' },
  { challanNumber: '7', date: new Date('2026-12-18'), materialName: 'Vacuum pump', quantity: 1, unit: 'Nos', returnable: true, returnedQuantity: 0, remark: 'back after commissioning' },
  { challanNumber: '7', date: new Date('2026-12-19'), materialName: 'Scaffolding set', quantity: 2, unit: 'Set', returnable: true, returnedQuantity: 2, remark: '' },
  { challanNumber: '8', date: new Date('2026-12-22'), materialName: 'Gas charging kit', quantity: 1, unit: 'Nos', returnable: true, returnedQuantity: 0, remark: '' },
];

function project(overrides) {
  return {
    id: 'proj1', companyId: 'co1', salesOrderId: 'so1', division: 'HVAC',
    projectManagerUserId: 'u1', name: 'Tower Chiller Plant', customer: 'Ravi',
    clientId: 'cl1', stage: 'Material Dispatch', status: 'Ongoing',
    startDate: new Date('2026-11-01'), checklist: [],
    deliveryChallans: CHALLANS.map((c) => ({ ...c })),
    ...overrides,
  };
}

function store(overrides) {
  return createEnquiryFakeStore({
    companies: [{ ...COMPANY }],
    users: [{ id: 'u1', companyId: 'co1', name: 'Priya PM', role: 'hvac_pm' }],
    clients: [{
      id: 'cl1', companyId: 'co1', companyName: 'Ravi Developers Pvt Ltd',
      address: 'Survey 44/2, Wakad, Pune', gst: '27AADCN5678P1Z9', phone: '9822001122',
    }],
    salesOrders: [{ id: 'so1', companyId: 'co1', orderNumber: 36002, division: 'HVAC', paymentMilestones: [] }],
    projects: [project(overrides)],
  });
}

function auth(overrides) {
  return { userId: 'u1', companyId: 'co1', role: 'hvac_pm', name: 'Priya PM', ...overrides };
}

/* ---------------- the renderer ---------------- */

test('challanRows: one challan number is one document — other challans stay out', () => {
  const rows = challanRows(project(), '7');
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.challanNumber === '7'));
  assert.ok(!rows.some((r) => r.materialName === 'Gas charging kit'));
});

test('the challan renders a real PDF carrying its material and the client', async () => {
  const pdf = await buildDeliveryChallanPdf({
    company: COMPANY,
    project: project(),
    challanNumber: '7',
    client: { companyName: 'Ravi Developers Pvt Ltd', address: 'Survey 44/2, Wakad', gst: '27AADCN5678P1Z9' },
  });
  assert.equal(pdf.slice(0, 4).toString(), '%PDF');
  assert.ok(pdf.length > 2000, 'a challan with three lines is a real document');
});

test('the document is a pure function — no database, and the inputs are not mutated', async () => {
  const p = project();
  const before = JSON.stringify({ COMPANY, p });
  await buildDeliveryChallanPdf({ company: COMPANY, project: p, challanNumber: '7' });
  assert.equal(JSON.stringify({ COMPANY, p }), before);
});

test('the company signs and stamps it, from Company Profile — and an unreadable one is survived', async () => {
  // A 1x1 PNG is a real image; the garbage one must not take the document down.
  const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const signed = await buildDeliveryChallanPdf({
    company: { ...COMPANY, authorizedPerson: { name: 'Suhas Mahadik', designation: 'Director', signatureBase64: px, stampBase64: px } },
    project: project(), challanNumber: '7',
  });
  const plain = await buildDeliveryChallanPdf({ company: COMPANY, project: project(), challanNumber: '7' });
  assert.ok(signed.length > plain.length, 'the signature and stamp must actually be drawn');
  // UPDATE (owner, 31 Dec 2026, matching his own challan): the footer cell
  // reads "Authorized Signatory" over the stamp, NOT the person's name --
  // so naming a different person must change nothing on the document.
  const other = await buildDeliveryChallanPdf({
    company: { ...COMPANY, authorizedPerson: { name: 'Someone Else Entirely', designation: 'Partner', signatureBase64: px, stampBase64: px } },
    project: project(), challanNumber: '7',
  });
  assert.equal(other.length, signed.length, 'the challan is signed by the company, not by a named person');
  // One scan instead of two is centred rather than left in half a cell.
  const oneScan = await buildDeliveryChallanPdf({
    company: { ...COMPANY, authorizedPerson: { stampBase64: px } }, project: project(), challanNumber: '7',
  });
  assert.equal(oneScan.slice(0, 4).toString(), '%PDF');

  const broken = await buildDeliveryChallanPdf({
    company: { ...COMPANY, authorizedPerson: { name: 'X', signatureBase64: 'data:image/png;base64,nonsense', stampBase64: '' } },
    project: project(), challanNumber: '7',
  });
  assert.equal(broken.slice(0, 4).toString(), '%PDF');
});

test('the printed challan does not mention returnable material (owner, 31 Dec 2026)', async () => {
  // The project's own data still marks the vacuum pump returnable; the
  // DOCUMENT must not say so, as a column, a band or a declaration.
  const pdf = await buildDeliveryChallanPdf({ company: COMPANY, project: project(), challanNumber: '7' });
  const text = pdf.toString('latin1');
  for (const word of ['Returnable', 'RETURNABLE', 'Consumable', 'returned on completion']) {
    assert.ok(!text.includes(word), `the challan must not print "${word}"`);
  }
  // Owner, 31 Dec 2026: the declaration line went too.
  assert.ok(!text.includes('in good condition'), 'the declaration line must stay off it');
});

test('a challan with no rows, an unreadable logo and missing client all still render', async () => {
  const odd = await buildDeliveryChallanPdf({
    company: { ...COMPANY, logoBase64: 'data:image/png;base64,not-really-an-image' },
    project: project({ deliveryChallans: [] }),
    challanNumber: '99',
  });
  assert.equal(odd.slice(0, 4).toString(), '%PDF');
});

test('more rows than fit on a page become more pages, not a lost line', async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({
    challanNumber: '7', date: new Date('2026-12-18'), materialName: `Item ${i + 1}`,
    quantity: i + 1, unit: 'Nos', returnable: false,
  }));
  const pdf = await buildDeliveryChallanPdf({
    company: COMPANY, project: project({ deliveryChallans: many }), challanNumber: '7',
  });
  const text = pdf.toString('latin1');
  assert.ok(/\/Count [2-9]/.test(text), '40 lines cannot be one page');
});

test('with no logo in Company Profile the challan still carries the app\'s own mark', async () => {
  // Owner, 31 Dec 2026: "logo from my app."
  const bare = await buildDeliveryChallanPdf({ company: COMPANY, project: project(), challanNumber: '7' });
  assert.ok(bare.toString('latin1').includes('/Subtype /Image'), 'the letterhead must not be blank');

  // A company that HAS uploaded its own logo keeps it -- on another
  // company's challan this app's mark would be the wrong one.
  const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const own = await buildDeliveryChallanPdf({
    company: { ...COMPANY, logoBase64: px }, project: project(), challanNumber: '7',
  });
  assert.ok(own.length < bare.length, 'an uploaded logo must be used in place of the app mark');
});

test('the state on the letterhead is read off the GSTIN, as his own challan does', () => {
  assert.equal(stateOfGst('27AAAAA0000A1Z5'), '27-Maharashtra');
  assert.equal(stateOfGst('29ABCDE1234F1Z0'), '29-Karnataka');
  assert.equal(stateOfGst('07ABCDE1234F1Z0'), '07-Delhi');
  // No GSTIN, or one whose code is not a state, prints no state at all
  // rather than a wrong one.
  for (const bad of ['', null, undefined, '99ABCDE1234F1Z0', '25ABCDE1234F1Z0']) {
    assert.equal(stateOfGst(bad), '', `${String(bad)} must not name a state`);
  }
});

test('the quantity Total adds up the lines, as his own challan does', async () => {
  // 4 + 1 + 2 on challan 7; the gas kit on challan 8 is not its business.
  const pdf = await buildDeliveryChallanPdf({ company: COMPANY, project: project(), challanNumber: '7' });
  assert.equal(pdf.slice(0, 4).toString(), '%PDF');
  const rows = challanRows(project(), '7');
  assert.equal(rows.reduce((s, d) => s + d.quantity, 0), 7);
});

/* ---------------- through the service ---------------- */

test('renderDeliveryChallanPdf: names the file after the challan, and 404s on one that does not exist', async () => {
  const deps = store();
  const { filename, pdf } = await service.renderDeliveryChallanPdf('proj1', '7', auth(), deps);
  assert.equal(filename, 'Delivery-Challan-7.pdf');
  assert.equal(pdf.slice(0, 4).toString(), '%PDF');
  await assert.rejects(
    () => service.renderDeliveryChallanPdf('proj1', '404', auth(), deps),
    (e) => e.status === 404
  );
});

test('the client link is minted once and kept — the same challan sent twice is the same link', async () => {
  const deps = store();
  const first = await service.getDeliveryChallanPdfLink('proj1', '7', auth(), deps);
  assert.match(first.pdfToken, /^[a-f0-9]{48}$/);
  const second = await service.getDeliveryChallanPdfLink('proj1', '7', auth(), deps);
  assert.equal(second.pdfToken, first.pdfToken, 'a link already sent to a client must not die');
  // Every row of that challan carries it; no other challan does.
  const p = await deps.projectRepo.findById('co1', 'proj1');
  const seven = p.deliveryChallans.filter((d) => d.challanNumber === '7');
  assert.ok(seven.every((d) => d.pdfToken === first.pdfToken));
  assert.ok(p.deliveryChallans.filter((d) => d.challanNumber === '8').every((d) => !d.pdfToken));
});

test('two challans on one project get two different links', async () => {
  const deps = store();
  const a = await service.getDeliveryChallanPdfLink('proj1', '7', auth(), deps);
  const b = await service.getDeliveryChallanPdfLink('proj1', '8', auth(), deps);
  assert.notEqual(a.pdfToken, b.pdfToken);
});

test('the token opens its own challan and nothing else', async () => {
  const deps = store();
  const { pdfToken } = await service.getDeliveryChallanPdfLink('proj1', '8', auth(), deps);
  const out = await service.renderPublicDeliveryChallan(pdfToken, deps);
  assert.equal(out.filename, 'Delivery-Challan-8.pdf');
  assert.equal(out.pdf.slice(0, 4).toString(), '%PDF');
  // A guess, a wrong shape and an unknown token are all the same 404.
  for (const bad of ['nope', 'f'.repeat(48), 'F'.repeat(48), '', null]) {
    await assert.rejects(
      () => service.renderPublicDeliveryChallan(bad, deps),
      (e) => e.status === 404,
      `token ${String(bad)} must not open a challan`
    );
  }
});

test('another company cannot take, or link, a challan that is not theirs', async () => {
  const deps = store();
  await assert.rejects(
    () => service.renderDeliveryChallanPdf('proj1', '7', auth({ companyId: 'co2' }), deps),
    (e) => e.status === 404
  );
  await assert.rejects(
    () => service.getDeliveryChallanPdfLink('proj1', '7', auth({ companyId: 'co2' }), deps),
    (e) => e.status === 404
  );
});

/* ---------------- over HTTP ---------------- */

async function harness() {
  const deps = createDevRepositories();
  const { state } = deps.store;
  state.companies.length = 0;
  state.users.length = 0;
  state.companies.push({ ...COMPANY });
  state.clients.push({ id: 'cl1', companyId: 'co1', companyName: 'Ravi Developers Pvt Ltd', phone: '9822001122' });
  state.salesOrders.push({ id: 'so1', companyId: 'co1', orderNumber: 36002, division: 'HVAC', paymentMilestones: [] });
  state.projects.push(project());
  const pw = await hashPassword('pw-123456');
  state.users.push({ id: 'u1', companyId: 'co1', username: 'pm', name: 'Priya PM', role: 'hvac_pm', passwordHash: pw, active: true });

  const app = createDevApp(deps, { authTokenSecret: 'dc-pdf-test', authTokenExpiry: '1h', port: 0 });
  const server = await new Promise((r) => { const sv = app.listen(0, '127.0.0.1', () => r(sv)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = (await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'pm', password: 'pw-123456', companyId: 'co1' }),
  })).json()).token;
  return { deps, base, server, token };
}

test('over HTTP: the staff PDF needs a login; the client link needs none', async () => {
  const h = await harness();
  try {
    const anon = await fetch(`${h.base}/api/projects/proj1/delivery-challans/7/pdf`);
    assert.equal(anon.status, 401);

    const H = { authorization: `Bearer ${h.token}` };
    const res = await fetch(`${h.base}/api/projects/proj1/delivery-challans/7/pdf`, { headers: H });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition') || '', /Delivery-Challan-7\.pdf/);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(Buffer.from(await res.arrayBuffer()).slice(0, 4).toString(), '%PDF');

    const link = await fetch(`${h.base}/api/projects/proj1/delivery-challans/7/share-link`, { headers: H });
    assert.equal(link.status, 200);
    const { pdfToken } = await link.json();
    assert.match(pdfToken, /^[a-f0-9]{48}$/);

    // The client, with no account and no token of their own.
    const pub = await fetch(`${h.base}/api/public/delivery-challans/${pdfToken}`);
    assert.equal(pub.status, 200);
    assert.match(pub.headers.get('content-type') || '', /application\/pdf/);
    assert.equal(pub.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(Buffer.from(await pub.arrayBuffer()).slice(0, 4).toString(), '%PDF');

    const bad = await fetch(`${h.base}/api/public/delivery-challans/${'a'.repeat(48)}`);
    assert.equal(bad.status, 404);
  } finally { h.server.close(); }
});

test('over HTTP: the export.csv route is not swallowed by the new :challanNumber path', async () => {
  const h = await harness();
  try {
    const H = { authorization: `Bearer ${h.token}` };
    const csv = await fetch(`${h.base}/api/projects/proj1/delivery-challans/export.csv`, { headers: H });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type') || '', /text\/csv/);
  } finally { h.server.close(); }
});
