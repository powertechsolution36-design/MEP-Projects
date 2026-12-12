'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const service = require('../src/services/projectService');
const { createEnquiryFakeStore } = require('./enquiryFakes');

// Minimal CSV-row splitter that respects double-quoted fields (a field like
// the Engineers column's `", "`-joined names legitimately contains a comma
// and gets quoted by `csvEscape`) — naive `line.split(',')` would misparse it.
function parseCsvLine(line) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { cells.push(cur); cur = ''; }
    else cur += ch;
  }
  cells.push(cur);
  return cells;
}

function auth(overrides) {
  return { userId: 'u1', companyId: 'co1', role: 'hvac_pm', name: 'Priya PM', ...overrides };
}

function baseProject(overrides) {
  return {
    id: 'proj1',
    companyId: 'co1',
    salesOrderId: 'so1',
    division: 'HVAC',
    // Owner request (19 Nov 2026): a Manager works the projects ASSIGNED to
    // them and no others, so the fixture is assigned to the Manager these
    // tests act as ('u1'). A test about somebody ELSE's project overrides
    // this, which is the point of it being here rather than assumed.
    projectManagerUserId: 'u1',
    name: 'Tower Chiller Plant',
    siteType: '',
    capacity: '',
    customer: 'Ravi',
    stage: 'Planning',
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-01-01'),
    assignedEngineerIds: [],
    vendor: '',
    status: 'Ongoing',
    checklistTemplateName: 'Standard HVAC',
    checklist: [],
    executionUpdates: [],
    deliveryChallans: [],
    timelineSet: false,
    lastDelayNotifiedDate: null,
    ...overrides,
  };
}

function baseSalesOrder(overrides) {
  return {
    id: 'so1', companyId: 'co1', orderNumber: 1, division: 'HVAC', projectName: 'Tower Chiller Plant',
    contacts: [{ name: 'Ravi', phone: '900' }], paymentMilestones: [{ description: 'Advance', amount: 100000, received: false }],
    ...overrides,
  };
}

function chk(overrides) {
  return {
    text: 'Site survey', signResponsibility: 'ENGINEER', done: false, completedDate: null, pmSigned: false,
    remark: '', photos: [], targetDate: null, approval: null, ...overrides,
  };
}

/* ================= creation / scope ================= */

test('projectService exposes no standalone create — Project creation only happens via the SalesOrder cascade', () => {
  assert.equal(service.createProject, undefined);
});

/* ================= view / list / search ================= */

test('getProject — no division restriction on detail view (PWA FACT, preserved per explicit instruction): any same-company role can view', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ division: 'Solar' })] });
  const project = await service.getProject('proj1', auth({ role: 'engineer' }), store);
  assert.equal(project.id, 'proj1');
  await assert.rejects(() => service.getProject('proj1', auth({ companyId: 'co2' }), store), (err) => err.code === 'NOT_FOUND');
});

/*
 * Owner's rule, 19 Nov 2026, verbatim: "if there is 2 project manager in HVAC
 * Example Project manager deepak and Vinod they should only see the project
 * assigned to them deepak cannot see vinod project and vinod cannot see
 * deepak project", and "only sales person and admin can assign the project".
 * Division alone is not the rule any more — assignment is.
 */
test('two HVAC Managers see only their own projects, and an unassigned one belongs to neither', async () => {
  const store = createEnquiryFakeStore({
    projects: [
      baseProject({ id: 'pd', name: "Deepak's tower", projectManagerUserId: 'deepak' }),
      baseProject({ id: 'pv', name: "Vinod's mall", projectManagerUserId: 'vinod' }),
      baseProject({ id: 'pn', name: 'Not handed out yet', projectManagerUserId: null }),
    ],
    salesOrders: [baseSalesOrder()],
  });
  const deepak = auth({ userId: 'deepak', role: 'hvac_pm', name: 'Deepak' });
  const vinod = auth({ userId: 'vinod', role: 'hvac_pm', name: 'Vinod' });

  assert.deepEqual((await service.listProjects(deepak, {}, store)).map((p) => p.id), ['pd']);
  assert.deepEqual((await service.listProjects(vinod, {}, store)).map((p) => p.id), ['pv']);

  // ...and not by the back door either: the detail screen says not found.
  await assert.rejects(() => service.getProject('pv', deepak, store), (err) => err.code === 'NOT_FOUND');
  await assert.rejects(() => service.getProject('pd', vinod, store), (err) => err.code === 'NOT_FOUND');
  await assert.rejects(() => service.getProject('pn', deepak, store), (err) => err.code === 'NOT_FOUND');

  // Admin still sees all three.
  assert.equal((await service.listProjects(auth({ role: 'admin' }), {}, store)).length, 3);
});

test('assignProjectManager — admin and sales may hand a project over; a Manager may not, not even to themselves', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ id: 'pd', projectManagerUserId: null })],
    users: [
      { id: 'deepak', companyId: 'co1', name: 'Deepak', role: 'hvac_pm' },
      { id: 'vinod', companyId: 'co1', name: 'Vinod', role: 'hvac_pm' },
      { id: 'akshay', companyId: 'co1', name: 'Akshay', role: 'solar_pm' },
      { id: 'kiran', companyId: 'co1', name: 'Kiran', role: 'engineer' },
    ],
    salesOrders: [baseSalesOrder()],
  });

  for (const role of ['hvac_pm', 'engineer', 'finance', 'store']) {
    await assert.rejects(
      () => service.assignProjectManager('pd', { projectManagerUserId: 'deepak' }, auth({ userId: 'deepak', role }), store),
      (err) => err.code === 'FORBIDDEN'
    );
  }

  const bySales = await service.assignProjectManager('pd', { projectManagerUserId: 'deepak' }, auth({ role: 'sales' }), store);
  assert.equal(String(bySales.projectManagerUserId), 'deepak');

  // Admin can move it to the other HVAC Manager, and Deepak then loses it.
  await service.assignProjectManager('pd', { projectManagerUserId: 'vinod' }, auth({ role: 'admin' }), store);
  assert.deepEqual(
    (await service.listProjects(auth({ userId: 'deepak', role: 'hvac_pm' }), {}, store)).map((p) => p.id),
    []
  );
  assert.deepEqual(
    (await service.listProjects(auth({ userId: 'vinod', role: 'hvac_pm' }), {}, store)).map((p) => p.id),
    ['pd']
  );

  // Owner request (19 Nov 2026): a Solar Manager MAY be given an HVAC
  // project, and sees it — the division no longer decides, assignment does.
  await service.assignProjectManager('pd', { projectManagerUserId: 'akshay' }, auth({ role: 'admin' }), store);
  assert.deepEqual(
    (await service.listProjects(auth({ userId: 'akshay', role: 'solar_pm' }), {}, store)).map((p) => p.id),
    ['pd']
  );
  await service.assignProjectManager('pd', { projectManagerUserId: 'vinod' }, auth({ role: 'admin' }), store);

  // A non-Manager still cannot be given one.
  await assert.rejects(
    () => service.assignProjectManager('pd', { projectManagerUserId: 'kiran' }, auth({ role: 'admin' }), store),
    (err) => err.code === 'VALIDATION_ERROR'
  );

  // Taking it back leaves it with nobody.
  const cleared = await service.assignProjectManager('pd', { projectManagerUserId: null }, auth({ role: 'admin' }), store);
  assert.equal(cleared.projectManagerUserId, null);
});

test('listManagerCandidates — every Manager login, and only for admin/sales', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject()],
    users: [
      { id: 'vinod', companyId: 'co1', name: 'Vinod', role: 'hvac_pm' },
      { id: 'deepak', companyId: 'co1', name: 'Deepak', role: 'hvac_pm' },
      { id: 'akshay', companyId: 'co1', name: 'Akshay', role: 'solar_pm' },
      { id: 'gone', companyId: 'co1', name: 'Left the company', role: 'hvac_pm', active: false },
    ],
  });
  // Owner request (19 Nov 2026): "assign will be show for every person with
  // project manager/ solar login" — Akshay runs Solar and is offered on an
  // HVAC project all the same.
  const got = await service.listManagerCandidates('HVAC', auth({ role: 'sales' }), store);
  assert.deepEqual(got.map((u) => u.name), ['Akshay', 'Deepak', 'Vinod']);
  await assert.rejects(
    () => service.listManagerCandidates('HVAC', auth({ role: 'hvac_pm' }), store),
    (err) => err.code === 'FORBIDDEN'
  );
});

test('listProjects — PM roles see their assigned projects only; other roles see all divisions; search matches engineer name substring', async () => {
  const store = createEnquiryFakeStore({
    projects: [
      baseProject({ id: 'p1', division: 'HVAC', name: 'Alpha' }),
      baseProject({ id: 'p2', division: 'Solar', name: 'Beta', assignedEngineerIds: ['eng1'] }),
    ],
    users: [{ id: 'eng1', companyId: 'co1', name: 'Kiran Engineer', role: 'engineer' }],
    salesOrders: [baseSalesOrder()],
  });
  // p2 is Solar and also assigned to this Manager: since 19 Nov 2026 a
  // Manager sees what they were GIVEN, whatever division it is in.
  const hvacPm = await service.listProjects(auth({ role: 'hvac_pm' }), {}, store);
  assert.deepEqual(hvacPm.map((p) => p.id).sort(), ['p1', 'p2']);

  const admin = await service.listProjects(auth({ role: 'admin' }), {}, store);
  assert.equal(admin.length, 2);
  assert.deepEqual(admin.map((p) => p.id), ['p2', 'p1']); // newest-first (reversed insertion order)

  const bySearch = await service.listProjects(auth({ role: 'admin' }), { filters: { q: 'kiran' } }, store);
  assert.deepEqual(bySearch.map((p) => p.id), ['p2']);
});

/* ================= stage / status / completion ================= */

/*
 * This test used to assert the opposite: that MEP could never reach
 * status=Completed, because the gate read the literal word "Completed"
 * and MEP's last stage is "Delivered". That was not a rule anybody chose
 * -- it was a word match -- and it left every MEP project on the register
 * for ever. Asked on 12 Dec 2026 the owner chose "Delivered = completed,
 * fully", so the gate is now the division's LAST stage and this asserts
 * the rule he picked.
 */
test('setStage — MEP finishes on its own last stage, Delivered, like the others finish on Completed', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ division: 'MEP', stage: 'Concept' })] });
  const updated = await service.setStage('proj1', { stage: 'Delivered' }, auth({ role: 'mep_pm' }), store);
  assert.equal(updated.stage, 'Delivered');
  assert.equal(updated.status, 'Completed');
  assert.ok(updated.endDate, 'and it is dated, like any other finished project');
});

/*
 * Owner, 12 Dec 2026: "once the project is completed it should
 * automatically go to AMC record and I should know from where this AMC
 * record came."
 */
test('finishing a project opens a warranty by itself, once, naming the project it came from', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ stage: 'Finishing', checklist: [], customer: 'Gastro Hub', capacity: '40 TR' })],
  });

  const done = await service.setStage('proj1', { stage: 'Completed' }, auth(), store);
  assert.equal(done.status, 'Completed');
  /* Not flipped to "In Service": that word is the service department's,
     and nobody there has looked at it yet. */
  assert.notEqual(done.status, 'In Service');

  const raised = store.state.contracts.filter((c) => String(c.originatingProjectId) === 'proj1');
  assert.equal(raised.length, 1, 'exactly one');
  const w = raised[0];
  assert.equal(w.category, 'Warranty');
  assert.equal(w.amcType, 'Quarterly');
  assert.equal(w.amount, 0, 'a warranty is never billed');
  assert.equal(w.scheduledVisits.length, 4, 'four quarterly PM visits');
  assert.equal(w.site, done.name, 'the site is the project');
  assert.equal(w.customer, 'Gastro Hub');
  assert.equal(w.division, 'HVAC', 'it inherits the division rather than asking again');

  /* Re-saving the same stage must not open a second warranty. The old
     manual button was deliberately unguarded; something that runs on its
     own cannot be. */
  await service.setStage('proj1', { stage: 'Completed' }, auth(), store);
  assert.equal(
    store.state.contracts.filter((c) => String(c.originatingProjectId) === 'proj1').length, 1,
    'still exactly one'
  );
});

test('a finished MEP project opens a warranty too', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ division: 'MEP', stage: 'Client Review', checklist: [] })],
  });
  await service.setStage('proj1', { stage: 'Delivered' }, auth({ role: 'mep_pm' }), store);
  const raised = store.state.contracts.filter((c) => String(c.originatingProjectId) === 'proj1');
  assert.equal(raised.length, 1, 'MEP was excluded until the owner asked for it in');
  assert.equal(raised[0].division, 'MEP');
});

test('setStage — HVAC/Solar completion gate: blocks on pending returnable material and on incomplete/unapproved checklist, independently overridable, no partial persist', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({
      stage: 'Finishing',
      checklist: [chk({ done: false })],
      deliveryChallans: [{ challanNumber: '1', date: new Date(), materialName: 'Pipe', quantity: 10, unit: 'Mtr', returnable: true, returnedQuantity: 2, recordedByUserId: 'u1', remark: '' }],
    })],
  });

  await assert.rejects(
    () => service.setStage('proj1', { stage: 'Completed' }, auth(), store),
    (err) => err.code === 'PENDING_MATERIAL_CONFIRMATION_REQUIRED'
  );
  let unchanged = await service.getProject('proj1', auth(), store);
  assert.equal(unchanged.stage, 'Finishing');

  await assert.rejects(
    () => service.setStage('proj1', { stage: 'Completed', confirmPendingMaterial: true }, auth(), store),
    (err) => err.code === 'INCOMPLETE_CHECKLIST_CONFIRMATION_REQUIRED'
  );
  unchanged = await service.getProject('proj1', auth(), store);
  assert.equal(unchanged.stage, 'Finishing');

  const completed = await service.setStage(
    'proj1',
    { stage: 'Completed', confirmPendingMaterial: true, confirmIncompleteChecklist: true },
    auth(),
    store
  );
  assert.equal(completed.status, 'Completed');
  assert.ok(completed.endDate);

  /* The owner made this automatic on 12 Dec 2026, so the notification
     reports the warranty rather than asking for a button to be pressed. */
  const notif = store.state.notifications.find((n) => /warranty has been opened/.test(n.text));
  assert.ok(notif);
  assert.deepEqual(notif.targetRoles, ['service_mgr', 'admin']);
  const financeNotif = store.state.notifications.find((n) => n.targetRoles.includes('finance'));
  assert.ok(financeNotif);
  const adminNotif = store.state.notifications.find((n) => n.targetRoles.includes('admin') && /stage:/.test(n.text));
  assert.ok(adminNotif);
});

test('setStage — FIX-3.3-02: a genuine transition to Completed fires all three notifications (finance, admin, service_mgr); a same-value resave of an already-Completed stage fires none', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ stage: 'Finishing', checklist: [], deliveryChallans: [] })],
  });

  const completed = await service.setStage('proj1', { stage: 'Completed' }, auth(), store);
  assert.equal(completed.status, 'Completed');
  assert.equal(store.state.notifications.length, 3, 'genuine Finishing -> Completed transition fires finance + admin + service_mgr');
  assert.ok(store.state.notifications.some((n) => n.targetRoles.includes('finance')));
  assert.ok(store.state.notifications.some((n) => n.targetRoles.includes('admin') && /stage:/.test(n.text)));
  assert.ok(store.state.notifications.some((n) => n.targetRoles.includes('service_mgr')));

  // Resave the SAME stage value ("Completed" -> "Completed"): old===stage,
  // so none of the three notifications should fire again (PWA FACT:
  // savePM groups them all under one `if(old!==p.stage)` guard).
  const resaved = await service.setStage('proj1', { stage: 'Completed' }, auth(), store);
  assert.equal(resaved.status, 'Completed');
  assert.equal(store.state.notifications.length, 3, 'same-value resave of Completed fires zero additional notifications');
});

test('setStage — no completion gate is payment/engineer/timeline related; a project with timelineSet=false and no engineers can still complete (with checklist/material overrides)', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ stage: 'Finishing', timelineSet: false, assignedEngineerIds: [] })] });
  const completed = await service.setStage('proj1', { stage: 'Completed' }, auth(), store);
  assert.equal(completed.status, 'Completed');
});

test('setStage — un-completing: moving stage away from Completed silently reverts status to Ongoing, no confirm/notification of its own', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ stage: 'Completed', status: 'Completed' })] });
  const reverted = await service.setStage('proj1', { stage: 'Finishing' }, auth(), store);
  assert.equal(reverted.status, 'Ongoing');
});

test('setStage — once In Service, stage changes freely with zero effect on status (desync quirk preserved)', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ stage: 'Completed', status: 'In Service' })] });
  const updated = await service.setStage('proj1', { stage: 'Planning' }, auth(), store);
  assert.equal(updated.stage, 'Planning');
  assert.equal(updated.status, 'In Service');
});

test('setStage — role enforcement: only the ASSIGNED Manager or admin may edit stage', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject()] });
  // Another Manager — the project is not theirs, whatever their division.
  await assert.rejects(() => service.setStage('proj1', { stage: 'Piping' }, auth({ userId: 'someone-else', role: 'solar_pm' }), store), (err) => err.code === 'FORBIDDEN');
  await assert.rejects(() => service.setStage('proj1', { stage: 'Piping' }, auth({ userId: 'someone-else', role: 'hvac_pm' }), store), (err) => err.code === 'FORBIDDEN');
  const ok = await service.setStage('proj1', { stage: 'Piping' }, auth({ role: 'admin' }), store);
  assert.equal(ok.stage, 'Piping');
});

test('setStage — invalid stage for the project division is rejected (division-aware validity)', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ division: 'HVAC' })] });
  await assert.rejects(() => service.setStage('proj1', { stage: 'Delivered' }, auth(), store), (err) => err.code === 'VALIDATION_ERROR');
});

/* ================= engineer assignment ================= */

test('assignEngineers — company-wide candidate pool (not division-filtered), full replace, notifies "*" only for newly added', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ assignedEngineerIds: ['eng1'] })],
    users: [
      { id: 'eng1', companyId: 'co1', name: 'Kiran', role: 'engineer' },
      { id: 'eng2', companyId: 'co1', name: 'Solar Pinto', role: 'solar_pm' },
    ],
  });
  const updated = await service.assignEngineers('proj1', ['eng2'], auth(), store);
  assert.deepEqual(updated.assignedEngineerIds, ['eng2']);
  const notif = store.state.notifications.find((n) => /assigned to project/.test(n.text));
  assert.ok(notif);
  assert.deepEqual(notif.targetRoles, ['*']);
  assert.match(notif.text, /Solar Pinto/);
});

test('assignEngineers — rejects a candidate outside the allowed role set or a different company', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject()],
    users: [{ id: 'sales1', companyId: 'co1', name: 'Sales Guy', role: 'sales' }],
  });
  await assert.rejects(() => service.assignEngineers('proj1', ['sales1'], auth(), store), (err) => err.code === 'VALIDATION_ERROR');
});

/* ================= timeline ================= */

test('saveTimeline — zero dates blocks entirely; partial dates need confirmPartialDates; sets timelineSet permanently and recomputes endDate; fires first-time-only notification', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ checklist: [chk({ text: 'A' }), chk({ text: 'B' })], timelineSet: false })],
  });
  await assert.rejects(
    () => service.saveTimeline('proj1', { targetDates: [null, null] }, auth(), store),
    (err) => err.code === 'VALIDATION_ERROR'
  );

  await assert.rejects(
    () => service.saveTimeline('proj1', { targetDates: [new Date('2026-03-01'), null] }, auth(), store),
    (err) => err.code === 'PARTIAL_DATES_CONFIRMATION_REQUIRED'
  );

  const saved = await service.saveTimeline(
    'proj1',
    { targetDates: [new Date('2026-03-01'), null], confirmPartialDates: true },
    auth(),
    store
  );
  assert.equal(saved.timelineSet, true);
  assert.equal(new Date(saved.endDate).getTime(), new Date('2026-03-01').getTime());
  const notif = store.state.notifications.find((n) => /Timeline set for/.test(n.text));
  assert.ok(notif);
  assert.deepEqual(notif.targetRoles.sort(), ['admin', 'hvac_pm', 'sales'].sort());

  await service.saveTimeline('proj1', { targetDates: [new Date('2026-04-01'), new Date('2026-04-02')] }, auth(), store);
  const notifCount = store.state.notifications.filter((n) => /Timeline set for/.test(n.text)).length;
  assert.equal(notifCount, 1);
});

test('editChecklistItemDate — single-point edit recomputes endDate, PM-only', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ checklist: [chk({ targetDate: new Date('2026-01-01') })], timelineSet: true })],
  });
  const updated = await service.editChecklistItemDate('proj1', 0, new Date('2026-05-01'), auth(), store);
  assert.equal(new Date(updated.endDate).getTime(), new Date('2026-05-01').getTime());
});

/* ================= checklist execution ================= */

test('setChecklistItemDone — requires timelineReady to tick; untick clears approval+pmSigned; delay/all-done notifications', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({
      checklist: [chk({ targetDate: new Date('2020-01-01') })],
      timelineSet: false,
      assignedEngineerIds: ['u1'],
    })],
  });
  await assert.rejects(
    () => service.setChecklistItemDone('proj1', 0, true, auth({ role: 'engineer', userId: 'u1' }), store),
    (err) => err.code === 'TIMELINE_NOT_READY'
  );

  await store.projectRepo.update('co1', 'proj1', { timelineSet: true });
  const ticked = await service.setChecklistItemDone('proj1', 0, true, auth({ role: 'engineer', userId: 'u1' }), store);
  assert.equal(ticked.checklist[0].done, true);
  const delayNotif = store.state.notifications.find((n) => /Delayed completion/.test(n.text));
  assert.ok(delayNotif);
  const allDoneNotif = store.state.notifications.find((n) => /All checklist points completed/.test(n.text));
  assert.ok(allDoneNotif);
  assert.deepEqual(allDoneNotif.targetRoles.sort(), ['admin', 'hvac_pm', 'service_mgr'].sort());

  await service.approveChecklistItem('proj1', 0, {}, auth({ role: 'engineer' }), store);
  await service.counterSignChecklistItem('proj1', 0, auth(), store);
  const unticked = await service.setChecklistItemDone('proj1', 0, false, auth({ role: 'engineer', userId: 'u1' }), store);
  assert.equal(unticked.checklist[0].done, false);
  assert.equal(unticked.checklist[0].approval, null);
  assert.equal(unticked.checklist[0].pmSigned, false);
});

test('setChecklistItemDone — forbidden for a role that is neither PM nor an assigned engineer', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ checklist: [chk()], timelineSet: true, assignedEngineerIds: ['eng1'] })] });
  await assert.rejects(
    () => service.setChecklistItemDone('proj1', 0, true, auth({ role: 'engineer', userId: 'someone-else' }), store),
    (err) => err.code === 'FORBIDDEN'
  );
});

test('approveChecklistItem — CLIENT approval captures free-text approverName + signature distinct from enteredByUserId; overwrite-only', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ checklist: [chk({ done: true, signResponsibility: 'CLIENT' })] })],
  });
  const approved = await service.approveChecklistItem(
    'proj1', 0, { approverName: 'Mr. Sharma (Client)', signatureImage: 'data:image/png;base64,AAA' },
    auth({ role: 'engineer', userId: 'u9', name: 'Kiran Staff' }), store
  );
  assert.equal(approved.checklist[0].approval.approverName, 'Mr. Sharma (Client)');
  assert.equal(approved.checklist[0].approval.enteredByUserId, 'u9');
  assert.equal(approved.checklist[0].approval.signatureImage, 'data:image/png;base64,AAA');
  assert.equal(approved.checklist[0].approval.approvedByRole, 'CLIENT');

  // UPDATE (Completion order, PWA FACT doApprove index.html:2318-2320): a
  // CLIENT approval always needs the client's name AND a drawn signature.
  await assert.rejects(
    () => service.approveChecklistItem('proj1', 0, { approverName: 'Different Person' }, auth({ role: 'engineer', userId: 'u9' }), store),
    /Client signature required/
  );
  await assert.rejects(
    () => service.approveChecklistItem('proj1', 0, { signatureImage: 'data:image/png;base64,BBB' }, auth({ role: 'engineer', userId: 'u9' }), store),
    /Enter client name/
  );
  const reapproved = await service.approveChecklistItem(
    'proj1', 0, { approverName: 'Different Person', signatureImage: 'data:image/png;base64,BBB' }, auth({ role: 'engineer', userId: 'u9' }), store
  );
  assert.equal(reapproved.checklist[0].approval.approverName, 'Different Person');
  assert.equal(reapproved.checklist[0].approval.signatureImage, 'data:image/png;base64,BBB');

  const notif = store.state.notifications.find((n) => /Checklist point approved/.test(n.text));
  assert.ok(notif);
  assert.deepEqual(notif.targetRoles, ['hvac_pm', 'admin']);
});

test('approveChecklistItem — non-CLIENT sign type stamps the actor display name for approverName (same person as enteredByUserId)', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ checklist: [chk({ done: true, signResponsibility: 'SALES' })] })] });
  const approved = await service.approveChecklistItem('proj1', 0, {}, auth({ role: 'sales', userId: 'u5', name: 'Sonal Sales' }), store);
  assert.equal(approved.checklist[0].approval.approverName, 'Sonal Sales');
  assert.equal(approved.checklist[0].approval.enteredByUserId, 'u5');
});

test('approveChecklistItem — enforces the sign-responsibility role gate; rejects approving an un-done point', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ checklist: [chk({ done: true, signResponsibility: 'SALES' })] })] });
  await assert.rejects(() => service.approveChecklistItem('proj1', 0, {}, auth({ role: 'engineer' }), store), (err) => err.code === 'FORBIDDEN');

  const store2 = createEnquiryFakeStore({ projects: [baseProject({ checklist: [chk({ done: false, signResponsibility: 'SALES' })] })] });
  await assert.rejects(() => service.approveChecklistItem('proj1', 0, {}, auth({ role: 'sales' }), store2), (err) => err.code === 'VALIDATION_ERROR');
});

test('counterSignChecklistItem (pmSign) — one-way, no un-sign function exists; only on a done AND approved point', async () => {
  // UPDATE (Completion order, PWA FACT vProject index.html:2201): PM Sign is
  // offered only when the point is done and approved.
  const store = createEnquiryFakeStore({ projects: [baseProject({ checklist: [chk({ done: true }), chk({ done: true, approval: { approverName: 'Asha', approvedByRole: 'ENGINEER' } })] })] });
  await assert.rejects(() => service.counterSignChecklistItem('proj1', 0, auth(), store), /done and approved/);
  const signed = await service.counterSignChecklistItem('proj1', 1, auth(), store);
  assert.equal(signed.checklist[1].pmSigned, true);
  assert.equal(typeof service.uncounterSignChecklistItem, 'undefined');
});

test('checklist item add/edit/remove — PM only', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ checklist: [] })] });
  await service.addChecklistItem('proj1', { text: 'New point', signResponsibility: 'ENGINEER' }, auth(), store);
  let project = await service.getProject('proj1', auth(), store);
  assert.equal(project.checklist.length, 1);

  await service.editChecklistItem('proj1', 0, { text: 'Renamed point', signResponsibility: 'SALES' }, auth(), store);
  project = await service.getProject('proj1', auth(), store);
  assert.equal(project.checklist[0].text, 'Renamed point');
  assert.equal(project.checklist[0].signResponsibility, 'SALES');

  await assert.rejects(() => service.addChecklistItem('proj1', { text: 'X', signResponsibility: 'ENGINEER' }, auth({ userId: 'someone-else', role: 'solar_pm' }), store), (err) => err.code === 'FORBIDDEN');

  await service.removeChecklistItem('proj1', 0, auth(), store);
  // The point is gone from the stored project...
  assert.equal(store.state.projects[0].checklist.length, 0);
  // ...and reopening an EMPTY project hands it the division's standard
  // points (owner request, 20 Nov 2026). That is the repair, not this
  // function's doing: removeChecklistItem itself removed exactly one point.
  project = await service.getProject('proj1', auth(), store);
  const { LEGACY_CHECKLIST_FALLBACK: STD } = require('../src/models/shared/legacyChecklists');
  assert.equal(project.checklist.length, STD.HVAC.length);
});

test('editChecklistItem — allowed even after approval exists, with no consequence to the existing approval record', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ checklist: [chk({ done: true, signResponsibility: 'SALES', approval: { approverName: 'Sonal', approvedByRole: 'SALES', approvedDate: new Date(), enteredByUserId: 'u5' } })] })] });
  const updated = await service.editChecklistItem('proj1', 0, { signResponsibility: 'SERVICE' }, auth(), store);
  assert.equal(updated.checklist[0].signResponsibility, 'SERVICE');
  assert.ok(updated.checklist[0].approval); // untouched, still SALES-based approval despite new sign responsibility
  assert.equal(updated.checklist[0].approval.approvedByRole, 'SALES');
});

test('applyChecklistTemplate — replace discards prior state (no confirm gate) and updates checklistTemplateName; append preserves existing points and does not rename', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ checklist: [chk({ text: 'Old point', done: true })], checklistTemplateName: 'Old Template' })],
    checklistTemplates: [{ id: 'tpl1', companyId: 'co1', division: 'HVAC', name: 'New Template', isDefault: false, items: [{ text: 'New point', signResponsibility: 'ENGINEER' }] }],
  });
  const appended = await service.applyChecklistTemplate('proj1', { templateId: 'tpl1', mode: 'append' }, auth(), store);
  assert.equal(appended.checklist.length, 2);
  assert.equal(appended.checklistTemplateName, 'Old Template');

  const replaced = await service.applyChecklistTemplate('proj1', { templateId: 'tpl1', mode: 'replace' }, auth(), store);
  assert.equal(replaced.checklist.length, 1);
  assert.equal(replaced.checklist[0].done, false);
  assert.equal(replaced.checklistTemplateName, 'New Template');
});

/* ================= execution updates ================= */

test('addExecutionUpdate — append-only, actionDone required, no notification', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ assignedEngineerIds: ['u1'] })] });
  await assert.rejects(() => service.addExecutionUpdate('proj1', {}, auth(), store), (err) => err.code === 'VALIDATION_ERROR');
  const updated = await service.addExecutionUpdate('proj1', { actionDone: 'Site visited', nextAction: 'Order pipes' }, auth({ role: 'engineer', userId: 'u1' }), store);
  assert.equal(updated.executionUpdates.length, 1);
  assert.equal(updated.executionUpdates[0].actionDone, 'Site visited');
  assert.equal(store.state.notifications.length, 0);
});

/* ================= delivery challans ================= */

test('delivery challans — numbering with gaps not reused, blank-item rows silently skipped, edit/delete single item, return increments clamped and appends to remark with no notification', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject()] });
  const withDc1 = await service.addDeliveryChallan(
    'proj1',
    { items: [{ materialName: 'Copper Pipe', quantity: 10, unit: 'Mtr', returnable: true }, { materialName: '' }] },
    auth(),
    store
  );
  assert.equal(withDc1.deliveryChallans.length, 1);
  assert.equal(withDc1.deliveryChallans[0].challanNumber, '1');

  const withDc2 = await service.addDeliveryChallan('proj1', { items: [{ materialName: 'Cable', quantity: 5, unit: 'Mtr', returnable: false }] }, auth(), store);
  assert.equal(withDc2.deliveryChallans[1].challanNumber, '2');

  const afterDelete = await service.removeDeliveryChallanItem('proj1', 0, auth(), store);
  assert.equal(afterDelete.deliveryChallans.length, 1);
  const withDc3 = await service.addDeliveryChallan('proj1', { items: [{ materialName: 'Duct', quantity: 3, unit: 'Nos', returnable: true }] }, auth(), store);
  assert.equal(withDc3.deliveryChallans[1].challanNumber, '3');

  const edited = await service.editDeliveryChallanItem('proj1', 1, { quantity: 4 }, auth(), store);
  assert.equal(edited.deliveryChallans[1].quantity, 4);

  await assert.rejects(() => service.recordDeliveryChallanReturn('proj1', 0, 1, auth(), store), (err) => err.code === 'VALIDATION_ERROR');

  const returned = await service.recordDeliveryChallanReturn('proj1', 1, 10, auth(), store);
  assert.equal(returned.deliveryChallans[1].returnedQuantity, 4);
  assert.match(returned.deliveryChallans[1].remark, /Returned 10 on/);
  assert.equal(store.state.notifications.length, 0);
});

/* ================= reports ================= */

test('exportDeliveryChallanCsv and exportProjectReportCsv — exact PWA DC columns; report includes checklist/updates/material/payment sections', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ deliveryChallans: [{ challanNumber: '1', date: new Date('2026-01-05'), materialName: 'Pipe', quantity: 10, unit: 'Mtr', returnable: true, returnedQuantity: 2, recordedByUserId: 'u1', receivedByName: 'Site Guard', remark: '' }] })],
    salesOrders: [baseSalesOrder()],
  });
  const dcCsv = await service.exportDeliveryChallanCsv('proj1', auth(), store);
  assert.match(dcCsv, /DC No,Date,Material,Qty,Unit,Type,Returned Qty,Balance on Site,Received By,Remark/);
  assert.match(dcCsv, /Site Guard/);

  const reportCsv = await service.exportProjectReportCsv('proj1', auth(), store);
  assert.match(reportCsv, /PROJECT REPORT/);
  assert.match(reportCsv, /MATERIAL TALLY/);
  assert.match(reportCsv, /PAYMENT MILESTONES/);
});

/* ================= service conversion (deferred stub) ================= */

/* "and not MEP" was dropped on 12 Dec 2026: the owner asked for MEP in. */
test('prepareServiceConversion — eligibility is Completed, MEP included now; does not create a Contract or change status', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ status: 'Ongoing' })] });
  await assert.rejects(() => service.prepareServiceConversion('proj1', auth({ role: 'service_mgr' }), store), (err) => err.code === 'NOT_ELIGIBLE');

  await store.projectRepo.update('co1', 'proj1', { status: 'Completed' });
  const result = await service.prepareServiceConversion('proj1', auth({ role: 'service_mgr' }), store);
  assert.equal(result.eligible, true);
  assert.equal(result.deferred, true);
  const stillOngoing = await service.getProject('proj1', auth(), store);
  assert.equal(stillOngoing.status, 'Completed');

  const storeMep = createEnquiryFakeStore({ projects: [baseProject({ division: 'MEP', status: 'Completed' })] });
  const mep = await service.prepareServiceConversion('proj1', auth({ role: 'service_mgr' }), storeMep);
  assert.equal(mep.eligible, true, 'MEP was excluded until the owner asked for it in');
});

/* ================= delay check ================= */

test('runDelayCheckForProject — only while Ongoing and timelineReady, throttled once per day, worst delay vs first-late-item distinction preserved', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({
      status: 'Ongoing', timelineSet: true,
      checklist: [chk({ text: 'Late by a lot', targetDate: new Date('2020-01-01') }), chk({ text: 'Late by a little', targetDate: new Date('2026-01-15') })],
    })],
    salesOrders: [baseSalesOrder()],
  });
  const notif = await service.runDelayCheckForProject('proj1', auth(), store);
  assert.ok(notif);
  assert.match(notif.text, /PROJECT DELAYED/);
  assert.match(notif.text, /Latest pending: Late by a lot/); // first-by-array-order, not necessarily worst

  const secondRun = await service.runDelayCheckForProject('proj1', auth(), store);
  assert.equal(secondRun, null); // throttled, same day
});

/* ================= tenant isolation ================= */

test('tenant isolation: a project cannot be read or mutated across companies', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject({ companyId: 'co1' })] });
  await assert.rejects(() => service.getProject('proj1', auth({ companyId: 'co2' }), store), (err) => err.code === 'NOT_FOUND');
  await assert.rejects(() => service.setStage('proj1', { stage: 'Piping' }, auth({ companyId: 'co2', role: 'admin' }), store), (err) => err.code === 'NOT_FOUND');
});

/* ================= FIX-6-07: exportProjectsCsv — full 26-column reconstruction + role gate ================= */

function richProjectFixtureStore() {
  return createEnquiryFakeStore({
    users: [
      { id: 'eng1', companyId: 'co1', name: 'Deepak Engineer' },
      { id: 'eng2', companyId: 'co1', name: 'Santosh Engineer' },
    ],
    salesOrders: [
      baseSalesOrder({
        id: 'so1', orderNumber: 36002,
        paymentMilestones: [
          { description: 'Advance', amount: 100000, received: true },
          { description: 'Balance', amount: 200000, received: false },
        ],
      }),
    ],
    payments: [
      // Milestone 1 unreceived-by-flag but partially paid via the ledger — proves the
      // export uses the RECONCILED paySum (matching PWA `projPayInfo`/`paySum`), not the raw flags.
      { id: 'pay1', companyId: 'co1', projectOrReference: 'Tower Chiller Plant', personName: 'Ravi', amount: 200000, status: 'Pending', salesOrderId: 'so1', milestoneIndex: 1, partPayments: [{ id: 'pp1', amount: 50000, date: new Date('2026-07-01'), mode: 'Cash', recordedByUserId: 'eng1' }] },
    ],
    projects: [
      baseProject({
        id: 'proj1', division: 'HVAC', salesOrderId: 'so1', assignedEngineerIds: ['eng1', 'eng2'],
        stage: 'Piping', status: 'Ongoing', vendor: 'Rajiudeen', checklistTemplateName: 'Standard HVAC Checklist',
        timelineSet: true,
        checklist: [
          chk({ text: 'Site survey', done: true, targetDate: new Date('2026-01-05'), approval: { approverName: 'Ravi', approvedByRole: 'CLIENT', approvedDate: new Date('2026-01-06') } }),
          chk({ text: 'Ducting', done: true, targetDate: new Date('2026-02-10') }), // done but NOT approved
          chk({ text: 'Piping', done: false, targetDate: new Date('2020-03-01') }), // overdue, way in the past
        ],
        executionUpdates: [
          { date: new Date('2026-06-01'), actionDone: 'Ducting completed', nextAction: 'Start piping', nextActionDate: new Date('2026-06-15'), enteredByUserId: 'eng1' },
          { date: new Date('2026-08-01'), actionDone: 'Piping in progress', nextAction: 'Complete piping', nextActionDate: new Date('2026-09-01'), enteredByUserId: 'eng1' },
        ],
        deliveryChallans: [
          { challanNumber: 'DC-1', date: new Date('2026-05-01'), materialName: 'Copper pipe', quantity: 100, unit: 'm', returnable: true, returnedQuantity: 30, recordedByUserId: 'eng1' },
          { challanNumber: 'DC-2', date: new Date('2026-05-02'), materialName: 'Refrigerant', quantity: 20, unit: 'kg', returnable: false, returnedQuantity: 0, recordedByUserId: 'eng1' },
        ],
      }),
    ],
  });
}

test('FIX-6-07 — exportProjectsCsv reproduces all 26 dlProjects() columns in exact order, with correct derived values', async () => {
  const store = richProjectFixtureStore();
  const csv = await service.exportProjectsCsv(auth({ role: 'admin' }), {}, store);
  // PWA FACT (rptHead, index.html:3417): four preamble rows precede the header.
  const csvLines = csv.split('\n');
  assert.match(csvLines[0], /^ALL PROJECTS REPORT/);
  assert.match(csvLines[1], /^Generated,\d{4}-\d{2}-\d{2} by /);
  const [header, row] = csvLines.slice(4);
  assert.deepEqual(
    parseCsvLine(header),
    [
      'SO No', 'Project', 'Division', 'Site Type', 'Capacity', 'Customer', 'Stage', 'Status', 'Start', 'Target End',
      'Engineers', 'Vendor', 'Checklist', 'Points Done', 'Total Points', 'Approved Points', 'Timeline Set',
      'Overdue Points', 'Max Delay (days)', 'Last Action', 'Last Action Date', 'Next Action', 'Next Action Date',
      'Material Pending Return', 'Payment Received', 'Payment Pending',
    ]
  );
  assert.equal(parseCsvLine(header).length, 26);
  const cells = parseCsvLine(row);
  assert.equal(cells[0], '36002'); // SO No
  assert.equal(cells[1], 'Tower Chiller Plant'); // Project
  assert.equal(cells[2], 'HVAC'); // Division
  assert.equal(cells[6], 'Piping'); // Stage
  assert.equal(cells[7], 'Ongoing'); // Status
  assert.equal(cells[9], '2026-02-10'); // Target End: latest checklist targetDate across ALL points (max date, not max-by-array-order)
  assert.equal(cells[10], 'Deepak Engineer, Santosh Engineer'); // Engineers
  assert.equal(cells[11], 'Rajiudeen'); // Vendor
  assert.equal(cells[12], 'Standard HVAC Checklist'); // Checklist
  assert.equal(cells[13], '2'); // Points Done (2 of 3 done)
  assert.equal(cells[14], '3'); // Total Points
  assert.equal(cells[15], '1'); // Approved Points (only the client-approved one)
  assert.equal(cells[16], 'Yes'); // Timeline Set
  assert.equal(cells[17], '1'); // Overdue Points (only "Piping", targetDate 2020, not done)
  assert.ok(Number(cells[18]) > 1000); // Max Delay (days) — large, since target date is in 2020
  assert.equal(cells[19], 'Piping in progress'); // Last Action (from the LAST executionUpdates entry)
  assert.equal(cells[20], '2026-08-01'); // Last Action Date
  assert.equal(cells[21], 'Complete piping'); // Next Action
  assert.equal(cells[22], '2026-09-01'); // Next Action Date
  assert.equal(cells[23], '70'); // Material Pending Return: 100-30 returnable, 20kg non-returnable excluded
  assert.equal(cells[24], '150000'); // Payment Received: 100000 (flagged) + 50000 (ledger) reconciled
  assert.equal(cells[25], '150000'); // Payment Pending: 300000 total - 150000 received
});

test('FIX-6-07 — role gate: admin/hvac_pm/solar_pm/mep_pm may export; every other role is rejected server-side (not just hidden by the frontend menu)', async () => {
  const store = richProjectFixtureStore();
  for (const role of ['admin', 'hvac_pm', 'solar_pm', 'mep_pm']) {
    const csv = await service.exportProjectsCsv(auth({ role }), {}, store);
    assert.match(csv, /PROJECTS REPORT/);
  }
  for (const role of ['sales', 'finance', 'engineer', 'service_mgr', 'service_eng', 'inventory', 'super']) {
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(
      () => service.exportProjectsCsv(auth({ role }), {}, store),
      (err) => err.code === 'FORBIDDEN',
      `role "${role}" must be rejected server-side`
    );
  }
});

test('FIX-6-07 — the export holds a Manager\'s OWN projects: another Manager gets no rows (19 Nov 2026: assignment, not division)', async () => {
  const store = richProjectFixtureStore(); // proj1 is HVAC, assigned to u1
  const csvSolar = await service.exportProjectsCsv(auth({ userId: 'someone-else', role: 'solar_pm' }), {}, store);
  const bodyLinesSolar = csvSolar.split('\n').slice(5).filter(Boolean);
  assert.equal(bodyLinesSolar.length, 0, 'a Manager it was not given to must not see the row');

  const csvHvac = await service.exportProjectsCsv(auth({ role: 'hvac_pm' }), {}, store);
  const bodyLinesHvac = csvHvac.split('\n').slice(5).filter(Boolean);
  assert.equal(bodyLinesHvac.length, 1);
});

test('FIX-6-07 — tenant isolation: a company\'s export never includes another company\'s projects', async () => {
  const store = richProjectFixtureStore();
  store.state.projects.push({ ...store.state.projects[0], id: 'proj2', companyId: 'co2', name: 'Other Co Project' });
  const csv = await service.exportProjectsCsv(auth({ role: 'admin' }), {}, store);
  assert.ok(!csv.includes('Other Co Project'));
});

/* ---------- the checklist finishes the project (owner decision, 16 Nov 2026) ----------
   "Change Stage" was taken off the project screen because the checklist
   points ARE the stages. Something still has to mark a project Completed —
   that status is what lets it become a warranty/AMC service project and what
   shows the client a completion date — so the checklist now does it. */

function pt(text, done, approved) {
  return {
    text,
    signResponsibility: 'ENGINEER',
    done: !!done,
    completedDate: done ? new Date('2026-02-01') : null,
    approval: approved ? { approverName: 'Priya PM', approvedDate: new Date('2026-02-01') } : null,
    pmSigned: false,
    remark: '',
    photos: [],
    targetDate: new Date('2026-02-01'),
  };
}

function checklistStore(points, projectOverrides) {
  return createEnquiryFakeStore({
    projects: [baseProject({ timelineSet: true, checklist: points, ...projectOverrides })],
    salesOrders: [baseSalesOrder()],
  });
}

test('the project completes itself when the last checklist point is approved', async () => {
  const store = checklistStore([pt('One', true, true), pt('Two', true, false)]);
  const before = await service.getProject('proj1', auth(), store);
  assert.equal(before.status, 'Ongoing');
  assert.equal(before.stage, 'Planning');

  const after = await service.approveChecklistItem('proj1', 1, {}, auth(), store);
  assert.equal(after.stage, 'Completed', 'it moves to the division’s last stage');
  assert.equal(after.status, 'Completed');
  assert.ok(after.endDate, 'a completion date is recorded');
  // The stage move is recorded, so the client portal can date it.
  assert.equal((after.stageHistory || []).slice(-1)[0].stage, 'Completed');
});

test('it does not complete while any point is unticked or unapproved', async () => {
  for (const points of [
    [pt('One', true, true), pt('Two', false, false)],
    [pt('One', true, true), pt('Two', true, false)],
  ]) {
    const store = checklistStore(points);
    // eslint-disable-next-line no-await-in-loop
    const p = await service.getProject('proj1', auth(), store);
    assert.equal(p.status, 'Ongoing');
  }
  // Ticking the last point but leaving it unapproved is still not finished.
  const store = checklistStore([pt('One', true, true), pt('Two', false, false)]);
  const after = await service.setChecklistItemDone('proj1', 1, true, auth(), store);
  assert.equal(after.status, 'Ongoing', 'done but not approved is not finished');
  assert.equal(after.stage, 'Planning');
});

test('ticking the last point completes it when that point needs no further approval', async () => {
  const store = checklistStore([pt('One', true, true), pt('Two', false, true)]);
  const after = await service.setChecklistItemDone('proj1', 1, true, auth(), store);
  assert.equal(after.status, 'Completed');
  assert.equal(after.stage, 'Completed');
});

test('an engineer who is not a PM can finish the job — the project completes itself, nobody changes a stage', async () => {
  const store = checklistStore([pt('One', true, true), pt('Two', true, false)],
    { assignedEngineerIds: ['eng1'] });
  const after = await service.approveChecklistItem('proj1', 1, {}, auth({ role: 'engineer', userId: 'eng1' }), store);
  assert.equal(after.status, 'Completed');
});

test('a project with no checklist is never completed by this route', async () => {
  const store = checklistStore([]);
  const p = await service.getProject('proj1', auth(), store);
  assert.equal(p.status, 'Ongoing');
  assert.equal(p.stage, 'Planning');
});

/* MEP's quirk is gone: the owner chose "Delivered = completed, fully"
   on 12 Dec 2026, so finishing the checklist finishes the project here
   exactly as it does for HVAC and Solar. */
test('MEP finishes on Delivered when its checklist is signed off, like the other divisions', async () => {
  const store = checklistStore([pt('One', true, true), pt('Two', true, false)], { division: 'MEP', stage: 'Concept' });
  const after = await service.approveChecklistItem('proj1', 1, {}, auth({ role: 'mep_pm' }), store);
  assert.equal(after.stage, 'Delivered');
  assert.equal(after.status, 'Completed');
  assert.equal(
    store.state.contracts.filter((c) => String(c.originatingProjectId) === 'proj1').length, 1,
    'and its warranty is opened with it'
  );
});

test('an already-completed project is not completed a second time', async () => {
  const store = checklistStore([pt('One', true, true), pt('Two', true, true)],
    { stage: 'Completed', status: 'Completed' });
  const notifsBefore = (await store.notificationRepo.listForRole('co1', 'service_mgr', {})).length;
  await service.approveChecklistItem('proj1', 1, {}, auth(), store);
  const notifsAfter = (await store.notificationRepo.listForRole('co1', 'service_mgr', {})).length;
  assert.equal(notifsAfter, notifsBefore, 'no second completion notification');
});

test('a project In Service is left alone', async () => {
  const store = checklistStore([pt('One', true, true), pt('Two', true, false)],
    { stage: 'Completed', status: 'In Service' });
  const after = await service.approveChecklistItem('proj1', 1, {}, auth(), store);
  assert.equal(after.status, 'In Service');
});

test('completion still happens when returnable material is outstanding, and the notification says so', async () => {
  const store = checklistStore([pt('One', true, true), pt('Two', true, false)], {
    deliveryChallans: [{ challanNumber: '1', date: new Date('2026-01-05'), materialName: 'Scaffold', quantity: 10, unit: 'nos', returnable: true, returnedQuantity: 3 }],
  });
  const after = await service.approveChecklistItem('proj1', 1, {}, auth(), store);
  assert.equal(after.status, 'Completed', 'outstanding material must not strand the project');
  const notes = await store.notificationRepo.listForRole('co1', 'service_mgr', {});
  assert.ok(notes.some((n) => /still pending return to office/.test(n.text)),
    notes.map((n) => n.text).join(' | '));
});

/* ---------- a checklist point releases a payment milestone (owner request, 16 Nov 2026) ----------
   "we can set or link those milestone on which stage (from the 13
   checklists) the payment should be taken ... once the stage is complete the
   milestone that is set to the payment will automatically go to finance." */

const MILESTONES = [
  { description: 'Advance 30%', amount: 300000, received: false },
  { description: 'On delivery 50%', amount: 500000, received: false },
  { description: 'After commissioning 20%', amount: 200000, received: false },
];

function linkStore(points, soOverrides) {
  // Ticking a point needs a timeline, so every point carries a target date.
  const dated = points.map((c) => ({ ...c, targetDate: c.targetDate || new Date('2026-02-01') }));
  return createEnquiryFakeStore({
    projects: [baseProject({ timelineSet: true, checklist: dated })],
    salesOrders: [baseSalesOrder({ paymentMilestones: MILESTONES.map((m) => ({ ...m })), ...soOverrides })],
  });
}
const raised = async (store, milestoneIndex) => {
  const p = await store.paymentRepo.findBySalesOrderAndMilestone('co1', 'so1', milestoneIndex);
  return !!(p && p.raisedToFinance);
};

test('a milestone linked to a point goes to Finance when that point is signed off', async () => {
  const store = linkStore([chk({ text: 'Material at site' }), chk({ text: 'Commissioning' })]);
  await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 0, collectWithinDays: 7 }, auth(), store);

  await service.setChecklistItemDone('proj1', 0, true, auth(), store);
  assert.equal(await raised(store, 0), false, 'ticked is not signed off');

  await service.approveChecklistItem('proj1', 0, {}, auth(), store);
  assert.equal(await raised(store, 0), true, 'done and approved releases it');

  const payment = await store.paymentRepo.findBySalesOrderAndMilestone('co1', 'so1', 0);
  assert.equal(payment.amount, 300000);
  assert.match(payment.raisedToFinance.note, /Released by checklist point: Material at site/);
  // "collect within 7 days" became a real collect-by date.
  const expected = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  assert.equal(payment.raisedToFinance.collectByDate, expected);
});

test('an unlinked point releases nothing, and a linked one releases only its own milestone', async () => {
  const store = linkStore([chk({ text: 'One' }), chk({ text: 'Two' })]);
  await service.setChecklistMilestoneLink('proj1', 1, { milestoneIndex: 2 }, auth(), store);

  await service.setChecklistItemDone('proj1', 0, true, auth(), store);
  await service.approveChecklistItem('proj1', 0, {}, auth(), store);
  assert.equal(await raised(store, 0), false);
  assert.equal(await raised(store, 2), false);

  await service.setChecklistItemDone('proj1', 1, true, auth(), store);
  await service.approveChecklistItem('proj1', 1, {}, auth(), store);
  assert.equal(await raised(store, 2), true, 'its own milestone');
  assert.equal(await raised(store, 0), false, 'and no other');
  assert.equal(await raised(store, 1), false);
});

test('with no collect-by set, the milestone is still raised — just without a date', async () => {
  const store = linkStore([chk({ text: 'One' })]);
  await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 1 }, auth(), store);
  await service.setChecklistItemDone('proj1', 0, true, auth(), store);
  await service.approveChecklistItem('proj1', 0, {}, auth(), store);
  const payment = await store.paymentRepo.findBySalesOrderAndMilestone('co1', 'so1', 1);
  assert.ok(payment.raisedToFinance);
  assert.equal(payment.raisedToFinance.collectByDate, null);
});

test('an engineer signing off a point releases the money — they are not raising it themselves', async () => {
  const store = linkStore([chk({ text: 'One' })]);
  await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 0 }, auth(), store);
  const eng = auth({ role: 'engineer', userId: 'eng1' });
  await service.setChecklistItemDone('proj1', 0, true, auth(), store);
  await service.approveChecklistItem('proj1', 0, {}, eng, store);
  assert.equal(await raised(store, 0), true);
});

test('the same milestone cannot be released by two different points', async () => {
  const store = linkStore([chk({ text: 'One' }), chk({ text: 'Two' })]);
  await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 1 }, auth(), store);
  await assert.rejects(
    () => service.setChecklistMilestoneLink('proj1', 1, { milestoneIndex: 1 }, auth(), store),
    (err) => err.code === 'MILESTONE_ALREADY_LINKED' && err.status === 409
  );
  // Re-saving the same link on the same point is fine.
  const ok = await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 1, collectWithinDays: 3 }, auth(), store);
  assert.equal(ok.checklist[0].releaseCollectWithinDays, 3);
});

test('a link can be taken off again', async () => {
  const store = linkStore([chk({ text: 'One' })]);
  await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 0 }, auth(), store);
  const cleared = await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: null }, auth(), store);
  assert.equal(cleared.checklist[0].releasesMilestoneIndex, null);
  await service.setChecklistItemDone('proj1', 0, true, auth(), store);
  await service.approveChecklistItem('proj1', 0, {}, auth(), store);
  assert.equal(await raised(store, 0), false);
});

test('linking a point that is already signed off asks for the money at once', async () => {
  const store = linkStore([chk({ text: 'One', done: true, approval: { approverName: 'Priya PM', approvedDate: new Date() } })]);
  await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 0 }, auth(), store);
  assert.equal(await raised(store, 0), true);
});

test('a milestone already raised by hand is not raised a second time', async () => {
  const store = linkStore([chk({ text: 'One' })]);
  const paymentService = require('../src/services/paymentService');
  await paymentService.raiseToFinance('so1', 0, { note: 'by hand', dueByDate: '2026-12-01' }, auth(), store);
  const before = await store.paymentRepo.findBySalesOrderAndMilestone('co1', 'so1', 0);

  await service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 0 }, auth(), store);
  await service.setChecklistItemDone('proj1', 0, true, auth(), store);
  await service.approveChecklistItem('proj1', 0, {}, auth(), store);

  const after = await store.paymentRepo.findBySalesOrderAndMilestone('co1', 'so1', 0);
  assert.equal(after.raisedToFinance.note, before.raisedToFinance.note, 'the hand-raised note stands');
  assert.equal(after.raisedToFinance.collectByDate, '2026-12-01');
});

test('only a PM or admin may set a link, and only to a milestone that exists', async () => {
  const store = linkStore([chk({ text: 'One' })]);
  await assert.rejects(
    () => service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 0 }, auth({ role: 'engineer' }), store),
    (err) => err.code === 'FORBIDDEN'
  );
  await assert.rejects(
    () => service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 9 }, auth(), store),
    (err) => err.code === 'NOT_FOUND'
  );
  await assert.rejects(
    () => service.setChecklistMilestoneLink('proj1', 0, { milestoneIndex: 0, collectWithinDays: 999 }, auth(), store),
    (err) => err.code === 'VALIDATION_ERROR'
  );
});

test('the project screen is given the sales order’s milestones to choose from', async () => {
  const store = linkStore([chk({ text: 'One' })]);
  const p = await service.getProject('proj1', auth(), store);
  assert.deepEqual(p.paymentMilestones.map((m) => m.description),
    ['Advance 30%', 'On delivery 50%', 'After commissioning 20%']);
  assert.deepEqual(p.paymentMilestones.map((m) => m.index), [0, 1, 2]);
});

/* ===== the standard points, applied from the screen (owner report, 20 Nov 2026) ===== */

test('applyChecklistTemplate — "standard" puts the division\'s own thirteen points on a project that has none', async () => {
  const { LEGACY_CHECKLIST_FALLBACK } = require('../src/models/shared/legacyChecklists');
  const store = createEnquiryFakeStore({ projects: [baseProject({ checklist: [], division: 'HVAC' })] });

  const applied = await service.applyChecklistTemplate(
    'proj1',
    { templateId: service.STANDARD_CHECKLIST_ID, mode: 'replace' },
    auth({ role: 'admin' }),
    store
  );
  assert.equal(applied.checklist.length, LEGACY_CHECKLIST_FALLBACK.HVAC.length);
  assert.deepEqual(
    applied.checklist.map((c) => c.text),
    LEGACY_CHECKLIST_FALLBACK.HVAC.map((c) => c.text)
  );
  // Every point arrives fresh — nothing done, nothing signed, no dates.
  assert.ok(applied.checklist.every((c) => c.done === false && c.pmSigned === false && c.completedDate === null));
  assert.equal(applied.checklistTemplateName, 'Standard HVAC');
});

test('applyChecklistTemplate — "standard" appends, and refuses a project with no division to guess at', async () => {
  const store = createEnquiryFakeStore({
    projects: [
      baseProject({ id: 'p1', division: 'Solar', checklist: [chk({ text: 'Site survey', done: true })] }),
      baseProject({ id: 'p2', division: '', checklist: [] }),
    ],
  });

  const appended = await service.applyChecklistTemplate(
    'p1', { templateId: 'standard', mode: 'append' }, auth({ role: 'admin' }), store
  );
  // The point already ticked is still there, and still ticked.
  assert.equal(appended.checklist[0].text, 'Site survey');
  assert.equal(appended.checklist[0].done, true);
  assert.ok(appended.checklist.length > 1);

  await assert.rejects(
    () => service.applyChecklistTemplate('p2', { templateId: 'standard', mode: 'replace' }, auth({ role: 'admin' }), store),
    (err) => err.code === 'VALIDATION_ERROR'
  );
});

test('opening a project that has no checklist at all gives it the standard points, once (owner report, 20 Nov 2026)', async () => {
  const { LEGACY_CHECKLIST_FALLBACK } = require('../src/models/shared/legacyChecklists');
  const store = createEnquiryFakeStore({
    projects: [
      // Made before the 18 Nov fix: no points and no list name.
      baseProject({ id: 'old', division: 'HVAC', checklist: [], checklistTemplateName: '' }),
      /*
       * Carries a template NAME but no points — which is what all 17 of the
       * owner's empty projects look like: an empty template called "Test"
       * was default, so it stamped its name on them and gave them nothing.
       * A name is no evidence of intent; this gets the thirteen too.
       */
      baseProject({ id: 'emptied', division: 'HVAC', checklist: [], checklistTemplateName: 'Test' }),
      // A division with no standard list of its own.
      baseProject({ id: 'nodiv', division: '', checklist: [], checklistTemplateName: '' }),
    ],
  });

  const repaired = await service.getProject('old', auth({ role: 'admin' }), store);
  assert.equal(repaired.checklist.length, LEGACY_CHECKLIST_FALLBACK.HVAC.length);
  assert.equal(repaired.checklistTemplateName, 'Standard HVAC');
  // It was SAVED, not just shown: the next read finds the same points.
  const again = await service.getProject('old', auth({ role: 'admin' }), store);
  assert.equal(again.checklist.length, LEGACY_CHECKLIST_FALLBACK.HVAC.length);

  // Rename a point, reopen: the repair does not run again and the edit stands.
  await service.editChecklistItem('old', 0, { text: 'Site handed over' }, auth({ role: 'admin' }), store);
  const third = await service.getProject('old', auth({ role: 'admin' }), store);
  assert.equal(third.checklist.length, LEGACY_CHECKLIST_FALLBACK.HVAC.length);
  assert.equal(third.checklist[0].text, 'Site handed over');

  // The one stamped "Test" is repaired as well, and renamed to what it now holds.
  const stamped = await service.getProject('emptied', auth({ role: 'admin' }), store);
  assert.equal(stamped.checklist.length, LEGACY_CHECKLIST_FALLBACK.HVAC.length);
  assert.equal(stamped.checklistTemplateName, 'Standard HVAC');

  // A project with no division has no standard list to give it — left alone.
  assert.equal((await service.getProject('nodiv', auth({ role: 'admin' }), store)).checklist.length, 0);
});

test('deleteProject — admin only, permanent, and the sales order behind it is left alone', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject()],
    salesOrders: [baseSalesOrder()],
  });
  for (const role of ['hvac_pm', 'sales', 'engineer', 'finance', 'service_mgr']) {
    await assert.rejects(
      () => service.deleteProject('proj1', auth({ role }), store),
      (err) => err.code === 'FORBIDDEN' && err.status === 403,
      `${role} must not delete a project`
    );
  }
  const result = await service.deleteProject('proj1', auth({ role: 'admin' }), store);
  assert.equal(result.deletedProjectId, 'proj1');
  assert.equal(store.state.projects.length, 0);
  assert.equal(store.state.salesOrders.length, 1, 'the order it came from stays');

  await assert.rejects(
    () => service.deleteProject('proj1', auth({ role: 'admin' }), store),
    (err) => err.code === 'NOT_FOUND'
  );
});

test('renameProject — admin, sales and the assigned Manager; the sales order\'s Project Name follows it', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ name: 'AC Quotation' })],
    salesOrders: [baseSalesOrder({ projectName: 'AC Quotation' })],
  });

  // An engineer, and a Manager it was not given to, are refused.
  for (const actor of [{ role: 'engineer' }, { userId: 'someone-else', role: 'hvac_pm' }]) {
    await assert.rejects(
      () => service.renameProject('proj1', { name: 'Khandekar Residence' }, auth(actor), store),
      (err) => err.code === 'FORBIDDEN'
    );
  }

  const renamed = await service.renameProject('proj1', { name: '  Khandekar Residence  ' }, auth({ role: 'sales' }), store);
  assert.equal(renamed.name, 'Khandekar Residence');
  // The order it came from says the same thing.
  assert.equal(store.state.salesOrders[0].projectName, 'Khandekar Residence');

  // A blank name is refused rather than wiping it.
  await assert.rejects(
    () => service.renameProject('proj1', { name: '   ' }, auth({ role: 'admin' }), store),
    (err) => err.code === 'VALIDATION_ERROR'
  );
  assert.equal(store.state.projects[0].name, 'Khandekar Residence');
});

/*
 * Owner report (21 Nov 2026): "I have changed the project from AC quotation
 * to [a new name] but it did not change here" — the Payments screen, which
 * is the screen finance actually works from.
 */
test('renaming a project renames its payment rows too, but not one typed over by hand', async () => {
  const store = createEnquiryFakeStore({
    projects: [baseProject({ name: 'AC Quotation' })],
    salesOrders: [baseSalesOrder({ projectName: 'AC Quotation' })],
    payments: [
      { id: 'pay1', companyId: 'co1', salesOrderId: 'so1', milestoneIndex: 0, projectOrReference: 'AC Quotation', amount: 330909, status: 'Pending', partPayments: [] },
      { id: 'pay2', companyId: 'co1', salesOrderId: 'so1', milestoneIndex: 1, projectOrReference: 'AC Quotation', amount: 50741, status: 'Pending', partPayments: [] },
      // Even one worded differently: it is this order's money, so it
      // carries this order's name.
      { id: 'pay3', companyId: 'co1', salesOrderId: 'so1', milestoneIndex: 2, projectOrReference: 'AC Quotation — retention', amount: 21746, status: 'Pending', partPayments: [] },
      // A different job entirely.
      { id: 'pay4', companyId: 'co1', salesOrderId: 'so9', milestoneIndex: 0, projectOrReference: 'Other job', amount: 1000, status: 'Pending', partPayments: [] },
    ],
  });

  await service.renameProject('proj1', { name: 'Mete Flat' }, auth({ role: 'admin' }), store);

  const byId = Object.fromEntries(store.state.payments.map((p) => [p.id, p.projectOrReference]));
  assert.equal(byId.pay1, 'Mete Flat');
  assert.equal(byId.pay2, 'Mete Flat');
  assert.equal(byId.pay3, 'Mete Flat');
  assert.equal(byId.pay4, 'Other job', 'another order is untouched');
});

/*
 * Owner request (26 Nov 2026): "create a new option in sidebar as
 * Delivery Challan, and it will be linked to project." The register
 * reads the rows off the projects and groups them by challan number,
 * the same grouping the project's own panel uses.
 */
test('the Delivery Challan register gathers every challan, grouped and linked to its project', async () => {
  const when = new Date('2026-11-20');
  const older = new Date('2026-11-02');
  const store = createEnquiryFakeStore({
    projects: [
      baseProject({
        deliveryChallans: [
          { challanNumber: '7', date: when, materialName: 'Copper pipe', quantity: 10, unit: 'Mtr', returnable: true, returnedQuantity: 4, receivedByName: 'Site store', remark: 'gate pass 12' },
          { challanNumber: '7', date: when, materialName: 'Elbows', quantity: 20, unit: 'Nos', returnable: false, returnedQuantity: 0 },
          { challanNumber: '3', date: older, materialName: 'Drill', quantity: 1, unit: 'Nos', returnable: true, returnedQuantity: 0 },
        ],
      }),
    ],
  });
  const rows = await service.listDeliveryChallans(auth(), store);

  assert.equal(rows.length, 2);
  // Newest first.
  assert.deepEqual(rows.map((r) => r.challanNumber), ['7', '3']);

  const seven = rows[0];
  assert.equal(seven.lines, 2);
  assert.equal(seven.totalQuantity, 30);
  assert.equal(seven.returnableLines, 1);
  // 10 went out returnable, 4 came back: 6 still to chase.
  assert.equal(seven.outstandingReturn, 6);
  assert.equal(seven.receivedBy, 'Site store');
  assert.equal(seven.remark, 'gate pass 12');
  // Linked to the project it belongs to, which is the whole point.
  assert.equal(seven.projectId, 'proj1');
  assert.equal(seven.projectName, 'Tower Chiller Plant');
  assert.equal(seven.customer, 'Ravi');
});

test('the Delivery Challan register is closed to roles that have no business in it', async () => {
  const store = createEnquiryFakeStore({ projects: [baseProject()] });
  // The storekeeper keeps challans, so the register is open to them even
  // though the Projects list is not.
  assert.ok(Array.isArray(await service.listDeliveryChallans(auth({ role: 'inventory' }), store)));
  await assert.rejects(() => service.listDeliveryChallans(auth({ role: 'sales' }), store), /Delivery Challan register/);
  await assert.rejects(() => service.listDeliveryChallans(auth({ role: 'finance' }), store), /Delivery Challan register/);
});

test('a Manager sees the challans of the projects assigned to them, and no others', async () => {
  const mine = baseProject({ id: 'mine', deliveryChallans: [{ challanNumber: '1', date: new Date(), materialName: 'Pipe', quantity: 5, unit: 'Mtr', returnable: false, returnedQuantity: 0 }] });
  const theirs = baseProject({
    id: 'theirs', salesOrderId: 'so2', projectManagerUserId: 'u9',
    deliveryChallans: [{ challanNumber: '2', date: new Date(), materialName: 'Pipe', quantity: 5, unit: 'Mtr', returnable: false, returnedQuantity: 0 }],
  });
  const store = createEnquiryFakeStore({ projects: [mine, theirs] });

  const pm = await service.listDeliveryChallans(auth(), store);
  assert.deepEqual(pm.map((r) => r.challanNumber), ['1']);

  // Admin and the storekeeper see both.
  const admin = await service.listDeliveryChallans(auth({ role: 'admin' }), store);
  assert.equal(admin.length, 2);
});
