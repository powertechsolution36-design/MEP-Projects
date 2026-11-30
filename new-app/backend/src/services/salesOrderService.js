'use strict';

const { ServiceError } = require('../errors');
const { assertDivisionEntitled, getEffectiveDivisions } = require('./subscriptionService');
const cascade = require('./salesOrderCascade');

/**
 * SalesOrder business/application layer.
 *
 * Source of truth: new-app/docs/PWA_COVERAGE_AUDIT_SALESORDER.md,
 * DOMAIN_MODEL.md, DATABASE_SCHEMA.md, and the locked decisions from this
 * task's own instructions ("SALESORDER DECISIONS ARE LOCKED"):
 *   Checklist fallback              = A (reproduce the legacy DB.templates fallback — src/services/salesOrderCascade.js)
 *   Role enforcement                = A (PWA's VISIBLE role intent, enforced server-side)
 *   SO milestone amount sync        = A (asymmetric — see paymentService.js)
 *   Milestone received-flag preserve= A (index-based, preserved verbatim on edit)
 *
 * LOCKED PRINCIPLE: every PWA-demonstrated functional behavior is
 * reproduced exactly, including quirks. Only these infrastructure
 * differences are permitted: Mongo instead of localStorage, ObjectIds
 * instead of integer ids, hashed passwords, real tenant isolation, real
 * server-side authorization instead of UI-only security, and transactions
 * where required for data safety.
 *
 * Standalone creation and Enquiry-conversion creation share the exact same
 * cascade (src/services/salesOrderCascade.js) — see enquiryService.js's
 * convertEnquiryToSalesOrder, which was refactored to call the same
 * module so the two paths cannot drift apart.
 */

// PWA FACT (`vSOs`'s "+ New SO" button: `U.role==="sales"||U.role==="admin"`,
// and `vSO`'s "Edit" button, same gate). Enforced HERE, server-side — the
// PWA's own `saveSO`/`mSO` never checked role in code at all (a PWA
// weakness, not PWA business behavior — see PWA_COVERAGE_AUDIT_SALESORDER.md §12).
const CREATE_ROLES = Object.freeze(['sales', 'admin']);
/*
 * Owner request (18 Nov 2026): "add edit option to Sales order and
 * quotation ... in Project manager login." A division Manager runs the job
 * and was the one person who could not correct the order describing it —
 * a wrong site address or a changed contact had to go back to sales.
 *
 * They edit the JOB, not the deal: the cost, the margin and the payment
 * milestones stay with sales and admin (owner's decision, asked and
 * answered — "everything except the money"). What a Manager may touch is
 * PM_EDITABLE_FIELDS below, and only on their own division's order, which
 * is the rule their list and their detail screen already follow.
 */
const EDIT_ROLES = Object.freeze(['sales', 'admin', 'hvac_pm', 'solar_pm', 'mep_pm']);

/**
 * What a division Manager may change. Everything else an order holds —
 * every figure, the payment milestones, the division itself and the Sales
 * Team — is left to sales and admin.
 *
 * `division` is excluded for a reason of its own: changing it would move
 * the order out of the Manager's own division, which is the one edit that
 * could take a record away from the person making it.
 */
/*
 * Owner decision (20 Nov 2026): "when project is completed and all payment
 * is completed finance team can close Sales order", and the actual
 * accessories expense is theirs to fill in once the real bills are in.
 * Finance may touch that ONE figure on a sales order and nothing else.
 */
const CLOSE_ROLES = Object.freeze(['finance', 'admin']);
const FINANCE_EDITABLE_FIELDS = Object.freeze(['lowSideActualExpense']);

const PM_EDITABLE_FIELDS = Object.freeze([
  'projectName', 'startDate', 'endDate', 'siteAddress', 'contacts',
  'projectTeam', 'crucialPoints', 'termsAndConditions',
]);

// PWA FACT (MENUS): only these roles have the "Sales Orders" menu item at
// all (admin, sales, hvac_pm, solar_pm, mep_pm, finance) — engineer/
// inventory/service_mgr/service_eng/super never reach vSOs()/vSO() through
// the PWA's own navigation. Enforced HERE, server-side.
const VIEW_ROLES = Object.freeze(['sales', 'admin', 'hvac_pm', 'solar_pm', 'mep_pm', 'finance']);

// PWA FACT (`vSO`'s `showCost = U.role!=="engineer"&&U.role!=="service_eng"`).
// Kept as a defensive second layer even though neither role is in
// VIEW_ROLES above (in the PWA those two roles never reach `vSO()` via its
// own menu either — this mirrors the PWA's own redundant check rather than
// silently dropping it).
// Owner request (14 Nov 2026): Sales Team and Project Team are chosen from
// a list, not typed. Sales Team offers the company's Admin and Sales users;
// Project Team offers its Admin and division-Manager users. Whoever may fill
// the form may read the list: the two roles that create or edit an order,
// plus solar_pm, which turns an accepted quotation into one.
const TEAM_CANDIDATE_ROLES = Object.freeze(['sales', 'admin', 'solar_pm']);
const SALES_TEAM_ROLES = Object.freeze(['admin', 'sales']);
const PROJECT_TEAM_ROLES = Object.freeze(['admin', 'hvac_pm', 'solar_pm', 'mep_pm']);

/**
 * The names that may stand in Sales Team and Project Team on an order.
 * Deactivated users are listed too, deliberately: an order raised last year
 * carries the name of whoever handled it then, and that name must still be
 * selectable when the order is edited.
 */
async function listTeamCandidates(actorAuth, deps) {
  assertCompanyContext(actorAuth);
  if (!TEAM_CANDIDATE_ROLES.includes(actorAuth.role)) {
    throw new ServiceError(
      `Role "${actorAuth.role}" is not permitted to list Sales Order team candidates (must be ${TEAM_CANDIDATE_ROLES.join(', ')}).`,
      'FORBIDDEN',
      403
    );
  }
  const all = await deps.userRepoForEnquiry.listByCompany(actorAuth.companyId);
  const pick = (roles) => all
    .filter((u) => roles.includes(u.role) && u.name)
    // Owner request (19 Nov 2026): the id too, because a project is handed
    // to a PERSON and a name cannot carry that — two people can share one.
    .map((u) => ({ id: String(u.id), name: u.name, role: u.role, active: u.active !== false }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { sales: pick(SALES_TEAM_ROLES), project: pick(PROJECT_TEAM_ROLES) };
}

// OWNER REQUEST (14 Nov 2026): "Solar Manager can only see Solar Sales
// order". A division Manager's sales orders are its own division's, which
// is how the Projects list has always behaved
// (projectService.PM_DIVISION_FOR_ROLE). This replaces the earlier reading
// of the PWA -- "vSO: no PM-division gate on viewing" -- which let a Solar
// Manager open an HVAC order.
const PM_DIVISION_FOR_ROLE = Object.freeze({ hvac_pm: 'HVAC', solar_pm: 'Solar', mep_pm: 'MEP' });

/** The order is not this Manager's division's, so it is not theirs to see. */
function assertDivisionVisible(actorAuth, salesOrder) {
  const mine = PM_DIVISION_FOR_ROLE[actorAuth.role];
  if (!mine || salesOrder.division === mine) return;
  // 404, not 403: which orders exist in another division is not the
  // business of someone who may not read them.
  throw new ServiceError('SalesOrder not found.', 'NOT_FOUND', 404);
}

const COST_HIDDEN_ROLES = Object.freeze(['engineer', 'service_eng']);
const COST_FIELDS = Object.freeze([
  'totalCost',
  'highSideSelling',
  'highSidePurchase',
  'lowSideCost',
  'lowSideTargetExpense',
  'lowSideActualExpense',
]);

function assertCompanyContext(actorAuth) {
  if (!actorAuth || !actorAuth.companyId) {
    throw new ServiceError('No company context for this account.', 'NO_COMPANY_CONTEXT', 403);
  }
}

function assertRole(actorAuth, allowedRoles, actionDescription) {
  if (!allowedRoles.includes(actorAuth.role)) {
    throw new ServiceError(
      `Role "${actorAuth.role}" is not permitted to ${actionDescription}.`,
      'FORBIDDEN',
      403
    );
  }
}

function redactCostForRole(so, role) {
  if (!COST_HIDDEN_ROLES.includes(role)) return so;
  const clone = { ...so };
  for (const field of COST_FIELDS) delete clone[field];
  delete clone.margins; // derived from the cost fields, so it is cost data too
  return clone;
}

/**
 * Derived margin figures for a SalesOrder.
 *
 * PWA FACT (index.html:2047, and the identical expression in `dlSOs`,
 * index.html:3426):
 *   High Side Margin = hsSell - hsPur
 *   Low Side Margin  = lsCost - (lsActual || lsTarget || 0)
 *   Total Margin     = the two added together
 *
 * The `lsActual || lsTarget` fallback is deliberate and is preserved: an
 * accessories job with no actual expense recorded yet is measured against
 * its target expense, not treated as pure margin. Note this means an
 * actual expense of exactly 0 also falls back to the target.
 *
 * Margin is never stored — it is derived on read, exactly as in the PWA
 * (`saveSO` persists only the six raw inputs). Equipment/Accessories are
 * this app's names for the PWA's High Side/Low Side.
 */
function computeMargins(so) {
  const equipmentMargin = (so.highSideSelling || 0) - (so.highSidePurchase || 0);
  const accessoriesMargin = (so.lowSideCost || 0) - (so.lowSideActualExpense || so.lowSideTargetExpense || 0);
  return { equipmentMargin, accessoriesMargin, totalMargin: equipmentMargin + accessoriesMargin };
}

/**
 * PWA FACT (`saveSO`'s milestone-collection loop, verified in the
 * SalesOrder audit §3/§7): at most 5 rows; a row is kept only when BOTH
 * description and amount are truthy — an incomplete row is silently
 * dropped, never rejected. Used by both create and edit.
 */
function collectMilestoneInputs(rawMilestones) {
  const rows = Array.isArray(rawMilestones) ? rawMilestones : [];
  return rows.slice(0, 5).filter((m) => m && m.description && Number(m.amount));
}

/**
 * Owner request (18 Nov 2026): a milestone says which checklist point it is
 * taken at. Editing the order re-applies those choices to the project's own
 * points, which is where the live link lives — otherwise the order would
 * say one thing and the project do another.
 *
 * Only the links are touched: every other part of every point — whether it
 * is done, its remark, its photographs, its target date, its approval — is
 * carried through untouched. A point whose milestone was unchosen simply
 * loses its link.
 *
 * Never allowed to fail the edit: the order HAS been saved by the time this
 * runs, and a project that cannot be re-linked is a smaller problem than an
 * edit that reports failure after writing.
 */
async function applyMilestoneLinksToProject(companyId, salesOrderId, milestones, deps) {
  try {
    if (!deps.projectRepo || !deps.projectRepo.findBySalesOrderId) return null;
    const project = await deps.projectRepo.findBySalesOrderId(companyId, salesOrderId);
    if (!project || !Array.isArray(project.checklist) || project.checklist.length === 0) return null;
    const cleared = project.checklist.map((c) => ({ ...c, releasesMilestoneIndex: null }));
    const linked = cascade.applyMilestoneLinks(cleared, milestones);
    await deps.projectRepo.update(companyId, project.id, { checklist: linked });
    return linked;
  } catch (err) {
    return null;
  }
}

async function createSalesOrder(input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertRole(actorAuth, CREATE_ROLES, 'create a SalesOrder');

  const companyId = actorAuth.companyId;
  let actorName = actorAuth.name;
  if (!actorName && deps.userRepoForEnquiry) {
    const actorUser = await deps.userRepoForEnquiry.findById(actorAuth.userId);
    actorName = actorUser ? actorUser.name : '';
  }

  const overrides = { ...input, paymentMilestones: collectMilestoneInputs(input && input.paymentMilestones) };
  /*
   * Owner request (20 Nov 2026): "Their no option for sales order. Once
   * sales order get created then Enquiries should move to won."
   *
   * An order raised straight from a lead now says which lead, and that
   * lead is marked Won in the same transaction — the same two writes the
   * quotation route has always made, so a lead reaches Won whichever way
   * the order was raised. An order raised from nothing carries no lead and
   * nothing is marked, exactly as before.
   */
  const enquiryId = input && input.enquiryId ? String(input.enquiryId) : null;
  let enquiry = null;
  if (enquiryId) {
    enquiry = await deps.enquiryRepo.findById(companyId, enquiryId);
    if (!enquiry) throw new ServiceError('Enquiry not found.', 'NOT_FOUND', 404);
    if (enquiry.status !== 'Open') {
      throw new ServiceError(
        `This enquiry is ${enquiry.status}, so there is nothing left to convert.`,
        'ENQUIRY_NOT_OPEN',
        409
      );
    }
  }

  // PWA FACT (`mSO()` with no args, PWA_COVERAGE_AUDIT_SALESORDER.md §4):
  // no Enquiry is consulted for an order raised from nothing.
  const draft = cascade.buildSalesOrderDraft(null, overrides, actorName);
  cascade.validateSalesOrderDraft(draft);
  // PWA FACT (mSO division options = myDivs(), index.html:1990); enforced server-side.
  await assertDivisionEntitled(actorAuth.companyId, draft.division, deps);

  return deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    const orderNumber = await txnDeps.counterRepo.getNextSequence(companyId, 'salesOrder', session);
    // Owner request (17 Nov 2026): an order raised after picking a client
    // from the directory records WHICH client, so their history is exact
    // rather than matched on a typed project name. Left off otherwise, the
    // same as every order raised before this.
    const clientId = input && input.clientId ? String(input.clientId) : null;

    if (enquiryId) {
      // The same literal wording the quotation route writes, so a lead's
      // history reads the same whichever way its order was raised.
      const won = await txnDeps.enquiryRepo.markWonIfOpen(
        companyId,
        enquiryId,
        {
          remark: `Converted to SO-${orderNumber}`,
          logEntry: { date: new Date(), text: `Confirmed. SO-${orderNumber} created.` },
        },
        session
      );
      if (!won) {
        // Lost the race — somebody changed the lead's status first.
        throw new ServiceError('Only an Open Enquiry can be converted to a SalesOrder.', 'ENQUIRY_NOT_OPEN', 409);
      }
    }

    return cascade.runCreationCascade({
      draft, orderNumber, companyId, enquiryId, clientId, session, deps: txnDeps,
    });
  });
}

/**
 * Throw a sales order away, with the project it created and the payments
 * its milestones raised (owner request and decision, 20 Nov 2026: "Order,
 * project and payments", refused when money has been received).
 *
 * Admin only, and permanent — there is no trash to take any of it back out
 * of. The money guard is not a formality: a payment with even one part
 * payment against it is somebody's receipt, so the whole delete is refused
 * and the amount is named, rather than quietly erasing a collection.
 */
async function deleteSalesOrder(id, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  if (actorAuth.role !== 'admin') {
    throw new ServiceError('Only an admin can delete a sales order.', 'FORBIDDEN', 403);
  }
  const existing = await deps.salesOrderRepo.findById(actorAuth.companyId, id);
  if (!existing) throw new ServiceError('SalesOrder not found.', 'NOT_FOUND', 404);

  const payments = deps.paymentRepo && deps.paymentRepo.listBySalesOrder
    ? await deps.paymentRepo.listBySalesOrder(actorAuth.companyId, id)
    : [];
  const collected = payments.reduce(
    (sum, p) => sum + (p.partPayments || []).reduce((a, pp) => a + (Number(pp.amount) || 0), 0),
    0
  );
  if (collected > 0) {
    throw new ServiceError(
      `₹${collected.toLocaleString('en-IN')} has been received against this order's payments. `
      + 'Clear those receipts on the Payments screen first if this order really is to be deleted.',
      'VALIDATION_ERROR',
      400
    );
  }

  const project = deps.projectRepo && deps.projectRepo.findBySalesOrderId
    ? await deps.projectRepo.findBySalesOrderId(actorAuth.companyId, id)
    : null;

  const deletedPayments = deps.paymentRepo && deps.paymentRepo.deleteBySalesOrder
    ? await deps.paymentRepo.deleteBySalesOrder(actorAuth.companyId, id)
    : 0;
  if (project && deps.projectRepo.deleteById) {
    await deps.projectRepo.deleteById(actorAuth.companyId, project.id);
  }
  await deps.salesOrderRepo.deleteById(actorAuth.companyId, id);

  return {
    deletedSalesOrderId: String(id),
    orderNumber: existing.orderNumber,
    deletedProjectId: project ? String(project.id) : null,
    deletedPayments,
  };
}

/**
 * The state of a sales order's closing: is the work finished, is the money
 * in, and has finance closed it yet.
 */
async function closingStateFor(companyId, salesOrder, deps) {
  const project = deps.projectRepo && deps.projectRepo.findBySalesOrderId
    ? await deps.projectRepo.findBySalesOrderId(companyId, salesOrder.id)
    : null;
  const payments = deps.paymentRepo && deps.paymentRepo.listBySalesOrder
    ? await deps.paymentRepo.listBySalesOrder(companyId, salesOrder.id)
    : [];
  const pendingPayments = payments.filter((p) => p.status === 'Pending');
  const projectCompleted = Boolean(project && project.status === 'Completed');
  return {
    projectId: project ? String(project.id) : null,
    projectStatus: project ? project.status : null,
    projectCompleted,
    pendingPaymentCount: pendingPayments.length,
    pendingPaymentValue: pendingPayments.reduce((a, p) => a + (Number(p.amount) || 0), 0),
    // Both halves, as the owner put them: the job is finished AND the money
    // is in. A payment written off as lost is not pending, so it does not
    // hold an order open for ever.
    readyToClose: projectCompleted && pendingPayments.length === 0 && !salesOrder.closedAt,
    closedAt: salesOrder.closedAt || null,
  };
}

/**
 * The orders finance works through: the ones ready to close, and the ones
 * already closed (owner request, 20 Nov 2026).
 */
async function listSalesOrdersForClosing(actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertRole(actorAuth, CLOSE_ROLES, 'work through sales order closing');
  const all = await deps.salesOrderRepo.listByCompany(actorAuth.companyId);
  const rows = [];
  for (const so of all) {
    const state = await closingStateFor(actorAuth.companyId, so, deps);
    if (!state.readyToClose && !state.closedAt) continue;
    rows.push({ ...redactCostForRole(so, actorAuth.role), ...state });
  }
  // Ready to close first, newest order first within each group.
  return rows.sort((a, b) => (a.closedAt ? 1 : 0) - (b.closedAt ? 1 : 0) || b.orderNumber - a.orderNumber);
}

/**
 * Close a sales order (owner decision, 20 Nov 2026): finance's act, once
 * the project team has finished the job and every payment is in. The
 * actual accessories expense may be set in the same breath, because that
 * is the figure finance comes here to write.
 */
async function closeSalesOrder(id, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertRole(actorAuth, CLOSE_ROLES, 'close a sales order');
  const existing = await deps.salesOrderRepo.findById(actorAuth.companyId, id);
  if (!existing) throw new ServiceError('SalesOrder not found.', 'NOT_FOUND', 404);
  if (existing.closedAt) {
    throw new ServiceError('This sales order is already closed.', 'VALIDATION_ERROR', 400);
  }

  const state = await closingStateFor(actorAuth.companyId, existing, deps);
  if (!state.projectCompleted) {
    throw new ServiceError(
      state.projectStatus
        ? `The project is still ${state.projectStatus}. A sales order is closed once the work is finished.`
        : 'This order has no project, so there is no finished work to close it on.',
      'VALIDATION_ERROR',
      400
    );
  }
  if (state.pendingPaymentCount > 0) {
    throw new ServiceError(
      `${state.pendingPaymentCount} payment(s) worth ₹${state.pendingPaymentValue.toLocaleString('en-IN')} are still pending.`,
      'VALIDATION_ERROR',
      400
    );
  }

  const patch = { closedAt: new Date(), closedByUserId: actorAuth.userId };
  if (input && input.lowSideActualExpense !== undefined && input.lowSideActualExpense !== null && input.lowSideActualExpense !== '') {
    patch.lowSideActualExpense = Number(input.lowSideActualExpense) || 0;
  }
  return deps.salesOrderRepo.update(actorAuth.companyId, id, patch);
}

/** Put a closed order back, when it was closed too soon. */
async function reopenSalesOrder(id, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertRole(actorAuth, CLOSE_ROLES, 'reopen a sales order');
  const existing = await deps.salesOrderRepo.findById(actorAuth.companyId, id);
  if (!existing) throw new ServiceError('SalesOrder not found.', 'NOT_FOUND', 404);
  if (!existing.closedAt) {
    throw new ServiceError('This sales order is not closed.', 'VALIDATION_ERROR', 400);
  }
  return deps.salesOrderRepo.update(actorAuth.companyId, id, { closedAt: null, closedByUserId: null });
}

async function getSalesOrder(id, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertRole(actorAuth, VIEW_ROLES, 'view SalesOrders');
  const so = await deps.salesOrderRepo.findById(actorAuth.companyId, id);
  if (!so) {
    throw new ServiceError('SalesOrder not found.', 'NOT_FOUND', 404);
  }
  assertDivisionVisible(actorAuth, so);
  // PWA FACT (vSO "Open Project →", index.html:2036): the SO links to the
  // project its cascade created.
  const project = deps.projectRepo ? await deps.projectRepo.findBySalesOrderId(actorAuth.companyId, so.id) : null;
  // PWA FACT (vSO, index.html:2042-2047): the Costing panel shows the three
  // derived margins alongside the raw figures, behind the same role gate.
  const withMargins = { ...so, margins: computeMargins(so) };
  return { ...redactCostForRole(withMargins, actorAuth.role), projectId: project ? project.id : null };
}

/**
 * PWA FACT (`saveSO`'s edit branch, verified in the SalesOrder audit §6):
 * plain field merge, no Project re-creation, no re-derivation of stage or
 * checklist, no Enquiry interaction. Milestone `rcv` is preserved BY ARRAY
 * INDEX from the existing SO's same-index milestone (locked decision
 * "Milestone received flag preservation = A" — reproduce this exactly,
 * including its possible misattribution after reorder/removal). The
 * milestone amount written here is the SO's OWN copy only — per the locked
 * asymmetric-synchronization decision, an SO-side edit never pushes the new
 * amount onto the linked Payment record (see paymentService.js, which is
 * the only direction that IS synchronized).
 */
async function editSalesOrder(id, patchInput, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  if (actorAuth.role === 'finance') {
    const sent = Object.keys(patchInput || {});
    const refused = sent.filter((f) => !FINANCE_EDITABLE_FIELDS.includes(f));
    if (refused.length > 0) {
      throw new ServiceError(
        `Finance may set ${FINANCE_EDITABLE_FIELDS.join(', ')} on a sales order, nothing else: ${refused.join(', ')}.`,
        'FORBIDDEN',
        403
      );
    }
  } else {
    assertRole(actorAuth, EDIT_ROLES, 'edit a SalesOrder');
  }

  const existing = await deps.salesOrderRepo.findById(actorAuth.companyId, id);
  if (!existing) {
    throw new ServiceError('SalesOrder not found.', 'NOT_FOUND', 404);
  }
  // Another division's order is not theirs to edit, for the same reason it
  // is not theirs to read: 404, not 403.
  assertDivisionVisible(actorAuth, existing);

  // A Manager's edit is refused outright when it carries a field they may
  // not change, rather than quietly dropping it. A screen that does not
  // offer the field never sends it, so this answers a caller going around
  // the screen — and says which field, so it is not a guessing game.
  if (PM_DIVISION_FOR_ROLE[actorAuth.role]) {
    const sent = Object.keys(patchInput || {});
    const refused = sent.filter((f) => !PM_EDITABLE_FIELDS.includes(f));
    if (refused.length > 0) {
      throw new ServiceError(
        `A Manager may change ${PM_EDITABLE_FIELDS.join(', ')} on a sales order. `
        + `The cost, margin and payment milestones are sales and admin's: ${refused.join(', ')}.`,
        'FORBIDDEN',
        403
      );
    }
  }

  const patch = {};
  const EDITABLE_FIELDS = [
    'division', 'projectName', 'startDate', 'endDate', 'siteAddress', 'contacts',
    'salesTeam', 'projectTeam', 'crucialPoints', 'totalCost', 'highSideSelling',
    'highSidePurchase', 'lowSideCost', 'lowSideTargetExpense', 'lowSideActualExpense',
    'termsAndConditions',
    // Owner request (19 Nov 2026): WHICH Manager runs the job. Deliberately
    // NOT in PM_EDITABLE_FIELDS — a Manager cannot hand a project to
    // anybody, least of all themselves.
    'projectManagerUserId',
  ];
  for (const field of EDITABLE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(patchInput || {}, field)) {
      patch[field] = patchInput[field];
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'projectName') && !patch.projectName) {
    throw new ServiceError('Project name is required.', 'VALIDATION_ERROR', 400); // PWA FACT: `if(!gv("so_pn")){toast(...)}`
  }
  if (patch.division && patch.division !== existing.division) {
    await assertDivisionEntitled(actorAuth.companyId, patch.division, deps);
  }
  if (patch.contacts && patch.contacts.length > 2) {
    throw new ServiceError('A sales order has at most 2 contacts (PWA FACT).', 'VALIDATION_ERROR', 400);
  }

  if (Object.prototype.hasOwnProperty.call(patchInput || {}, 'paymentMilestones')) {
    const rows = collectMilestoneInputs(patchInput.paymentMilestones);
    patch.paymentMilestones = rows.map((m, i) => ({
      description: m.description,
      amount: m.amount,
      // Owner request (18 Nov 2026): the checklist point it is taken at.
      checklistPointIndex: cascade.pointIndexOf(m),
      // PWA FACT: `(id&&DB.sos.find(...).pay[i]||{}).rcv||false` — preserved
      // by SAME ARRAY INDEX from the pre-edit milestone list, not by any
      // durable identity. Intentionally NOT "fixed."
      received: (existing.paymentMilestones[i] && existing.paymentMilestones[i].received) || false,
    }));
  }

  /*
   * Owner request (20 Nov 2026): the accessories target is the cost less
   * 35%. When the cost is corrected and no target is sent with it, the
   * target follows — otherwise it keeps a figure derived from a cost that
   * no longer exists. A target sent explicitly always wins.
   */
  if (Object.prototype.hasOwnProperty.call(patch, 'lowSideCost')
    && !Object.prototype.hasOwnProperty.call(patch, 'lowSideTargetExpense')
    && Number(patch.lowSideCost) !== Number(existing.lowSideCost || 0)) {
    patch.lowSideTargetExpense = cascade.targetExpenseFor(patch.lowSideCost);
  }

  // The ledger's rule first: nothing is saved if a milestone would drop
  // below the money already received against it.
  if (patch.paymentMilestones) {
    await cascade.assertMilestoneAmountsAllowed(actorAuth.companyId, id, patch.paymentMilestones, deps);
  }

  const updated = await deps.salesOrderRepo.update(actorAuth.companyId, id, patch);
  // Owner request (19 Nov 2026): changing the Manager on the order has to
  // move the PROJECT too, or the order would name one person while the
  // project still showed up in somebody else's list.
  // Owner request (19 and 20 Nov 2026): the Manager, and the project's
  // NAME, follow the order. "Some of the sales order have wrong Project
  // name" — correcting it here had been leaving the project itself called
  // the old thing, which is the name everybody actually works under.
  const projectPatch = {};
  if (Object.prototype.hasOwnProperty.call(patch, 'projectManagerUserId')) {
    projectPatch.projectManagerUserId = patch.projectManagerUserId || null;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'projectName')
    && patch.projectName !== existing.projectName) {
    projectPatch.name = patch.projectName;
  }
  if (Object.keys(projectPatch).length > 0 && deps.projectRepo) {
    const linked = await deps.projectRepo.findBySalesOrderId(actorAuth.companyId, id);
    if (linked) await deps.projectRepo.update(actorAuth.companyId, linked.id, projectPatch);
  }
  // Owner report (21 Nov 2026): the Payments screen kept showing the old
  // name, because each payment holds its own copy of it.
  if (projectPatch.name) {
    await cascade.renamePaymentsForSalesOrder(
      actorAuth.companyId, id, existing.projectName, projectPatch.name, deps
    );
  }
  if (patch.paymentMilestones) {
    await applyMilestoneLinksToProject(actorAuth.companyId, id, patch.paymentMilestones, deps);
    // Owner request (30 Nov 2026): the figure on Pending Payments is the
    // figure on the order.
    await cascade.syncPaymentAmountsForSalesOrder(actorAuth.companyId, id, patch.paymentMilestones, deps);
  }
  return updated;
}

// PWA FACT (`vSOs`): free-text search over these fields via the generic `hit()` helper.
function applySalesOrderFilters(rows, filters) {
  const f = filters || {};
  return rows.filter((x) => {
    if (f.q) {
      const q = String(f.q).toLowerCase();
      const blob = [x.orderNumber, x.projectName, x.division, x.siteAddress, x.salesTeam, x.projectTeam, x.startDate, x.totalCost]
        .filter((v) => v !== undefined && v !== null)
        .join(' ')
        .toLowerCase();
      if (blob.indexOf(q) < 0) return false;
    }
    if (f.division && x.division !== f.division) return false;
    return true;
  });
}

/**
 * PWA FACT (`vSOs`, PWA_COVERAGE_AUDIT_SALESORDER.md §13): the LIST view's
 * received/pending totals trust the SO's own `paymentMilestones[].received`
 * flags directly — NOT the reconciled `paySum()` calculation the CSV report
 * uses (see `computePaySummaryFromFlags` vs. `computeReconciledPaySummary`
 * below). This is a deliberately preserved PWA quirk, not a bug to fix.
 */
/** PWA FACT (vSOs / dlSOs `hasDiv(x.div)`, index.html:1970, 3419). */
async function onlyEntitledDivisions(actorAuth, rows, deps) {
  const divisions = await getEffectiveDivisions(actorAuth.companyId, deps);
  const entitled = rows.filter((x) => divisions.includes(x.division));
  const mine = PM_DIVISION_FOR_ROLE[actorAuth.role];
  return mine ? entitled.filter((x) => x.division === mine) : entitled;
}

function computePaySummaryFromFlags(so) {
  const milestones = so.paymentMilestones || [];
  const received = milestones.filter((m) => m.received).reduce((a, m) => a + (m.amount || 0), 0);
  const pending = milestones.filter((m) => !m.received).reduce((a, m) => a + (m.amount || 0), 0);
  return { received, pending, total: received + pending };
}

async function listSalesOrders(actorAuth, { filters = {} } = {}, deps) {
  assertCompanyContext(actorAuth);
  assertRole(actorAuth, VIEW_ROLES, 'view SalesOrders');
  const all = await onlyEntitledDivisions(actorAuth, await deps.salesOrderRepo.listByCompany(actorAuth.companyId), deps);
  const scoped = applySalesOrderFilters(all, filters);
  return scoped.map((so) => ({ ...redactCostForRole(so, actorAuth.role), paySummary: computePaySummaryFromFlags(so) }));
}

function csvEscape(value) {
  const s = value === undefined || value === null ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
function formatDateForCsv(value) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

/**
 * PWA FACT (`paySum`, verified in the SalesOrder audit §8): reconciles each
 * milestone against its linked Payment record's actual part-payment ledger
 * when the milestone isn't already flagged `received` — used ONLY for the
 * CSV report (`dlSOs`), never the list view (see `computePaySummaryFromFlags`).
 */
async function computeReconciledPaySummary(companyId, so, deps) {
  const milestones = so.paymentMilestones || [];
  let received = 0;
  const total = milestones.reduce((a, m) => a + (m.amount || 0), 0);
  for (let i = 0; i < milestones.length; i += 1) {
    const m = milestones[i];
    if (m.received) {
      received += m.amount || 0;
      // eslint-disable-next-line no-continue
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const payment = await deps.paymentRepo.findBySalesOrderAndMilestone(companyId, so.id, i);
    if (payment) {
      const recv = (payment.partPayments || []).reduce((a, p) => a + (p.amount || 0), 0);
      received += recv;
    }
  }
  return { received, pending: total - received, total };
}

/**
 * PWA FACT (`dlSOs`, PWA_COVERAGE_AUDIT_SALESORDER.md §14): exact column
 * order, a `rptHead`-style header block, and a TOTAL row. Margin is
 * computed on the fly, never stored (PWA FACT).
 */
async function exportSalesOrdersCsv(actorAuth, { filters = {} } = {}, deps) {
  assertCompanyContext(actorAuth);
  assertRole(actorAuth, VIEW_ROLES, 'export SalesOrder reports');
  const all = await onlyEntitledDivisions(actorAuth, await deps.salesOrderRepo.listByCompany(actorAuth.companyId), deps);
  const rows = applySalesOrderFilters(all, filters);

  const lines = [];
  lines.push([csvEscape(`SALES ORDER REPORT`)].join(','));
  lines.push([csvEscape(`Generated ${formatDateForCsv(new Date())} by ${actorAuth.name || actorAuth.userId} (${actorAuth.role})`)].join(','));
  lines.push('');
  const header = [
    'SO No', 'Division', 'Project', 'Site Address', 'Start', 'End', 'Sales Team', 'Project Team',
    // OWNER DECISION (Oct 2026): the PWA's "High Side"/"Low Side" wording is
    // replaced by "Equipment"/"Accessories" everywhere in this app, the CSV
    // included, so the exported file matches what the screens say. Column
    // order and arithmetic are unchanged from the PWA (index.html:3421).
    'Contact 1', 'Phone 1', 'Contact 2', 'Phone 2', 'Total Cost', 'Equipment Selling',
    'Equipment Purchase', 'Accessories Cost', 'Accessories Target Exp', 'Accessories Actual Exp',
    'Total Margin', 'Received', 'Pending', 'Terms',
  ];
  lines.push(header.map(csvEscape).join(','));

  let totalCost = 0;
  let totalReceived = 0;
  let totalPending = 0;
  for (const x of rows) {
    const c1 = (x.contacts && x.contacts[0]) || {};
    const c2 = (x.contacts && x.contacts[1]) || {};
    const { totalMargin: margin } = computeMargins(x);
    // eslint-disable-next-line no-await-in-loop
    const ps = await computeReconciledPaySummary(actorAuth.companyId, x, deps);
    totalCost += x.totalCost || 0;
    totalReceived += ps.received;
    totalPending += ps.pending;
    lines.push(
      [
        x.orderNumber, x.division, x.projectName, x.siteAddress, formatDateForCsv(x.startDate), formatDateForCsv(x.endDate),
        x.salesTeam, x.projectTeam, c1.name || '', c1.phone || '', c2.name || '', c2.phone || '',
        x.totalCost, x.highSideSelling, x.highSidePurchase, x.lowSideCost, x.lowSideTargetExpense,
        x.lowSideActualExpense, margin, ps.received, ps.pending, x.termsAndConditions,
      ].map(csvEscape).join(',')
    );
  }
  lines.push(['TOTAL', '', '', '', '', '', '', '', '', '', '', '', totalCost, '', '', '', '', '', '', totalReceived, totalPending, ''].map(csvEscape).join(','));
  return lines.join('\n');
}

module.exports = {
  deleteSalesOrder,
  closeSalesOrder,
  reopenSalesOrder,
  listSalesOrdersForClosing,
  closingStateFor,
  CLOSE_ROLES,
  computeMargins,
  createSalesOrder,
  getSalesOrder,
  editSalesOrder,
  listSalesOrders,
  exportSalesOrdersCsv,
  listTeamCandidates,
  // exported for tests / reuse
  applySalesOrderFilters,
  collectMilestoneInputs,
  computePaySummaryFromFlags,
  computeReconciledPaySummary,
  CREATE_ROLES,
  PM_EDITABLE_FIELDS,
  EDIT_ROLES,
  VIEW_ROLES,
  PM_DIVISION_FOR_ROLE,
  TEAM_CANDIDATE_ROLES,
  SALES_TEAM_ROLES,
  PROJECT_TEAM_ROLES,
};
