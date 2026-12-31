'use strict';

// Tests for the 5 PWA-coverage-audit corrections applied to the NEW APP
// documentation/schema layer only. Scope: stage enum (division-aware),
// checklist approval field split, and the InventoryIssue "Returned" bug
// documentation. No workflow/service/route/controller behavior is tested
// here because none was implemented as part of this task.

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { Types } = mongoose;
const { SalesOrder, Project, InventoryIssue } = require('../src/models');
const { PROJECT_STAGES_BY_DIVISION } = require('../src/models/shared/enums');

const oid = () => new Types.ObjectId();

function baseProjectAttrs(overrides = {}) {
  return {
    companyId: oid(),
    salesOrderId: oid(),
    division: 'HVAC',
    name: 'Test Project',
    stage: 'Planning',
    startDate: new Date(),
    ...overrides,
  };
}

// Correction 1: Project stage enum is division-aware, not a flattened enum.

test('audit-correction: PROJECT_STAGES_BY_DIVISION has the exact 3 verified per-division lists', () => {
  assert.deepEqual(PROJECT_STAGES_BY_DIVISION.HVAC, [
    'Planning', 'Piping', 'Installation', 'Testing', 'Finishing', 'Completed',
  ]);
  assert.deepEqual(PROJECT_STAGES_BY_DIVISION.Solar, [
    'Planning', 'Fabrication', 'Installation', 'Wiring', 'Net Metering', 'Completed',
  ]);
  assert.deepEqual(PROJECT_STAGES_BY_DIVISION.MEP, [
    'Concept', 'Design In Progress', 'Internal Review', 'Client Review', 'Delivered',
  ]);
});

test('audit-correction: Project.stage accepts every valid value for its own division', () => {
  for (const [division, stages] of Object.entries(PROJECT_STAGES_BY_DIVISION)) {
    for (const stage of stages) {
      const p = new Project(baseProjectAttrs({ division, stage }));
      const err = p.validateSync();
      assert.ok(!err, `division=${division} stage=${stage} should validate cleanly, got: ${err}`);
    }
  }
});

test('audit-correction: Project.stage rejects a value valid for a different division', () => {
  // 'Delivered' is valid only for MEP -- must be rejected for HVAC.
  const p = new Project(baseProjectAttrs({ division: 'HVAC', stage: 'Delivered' }));
  const err = p.validateSync();
  assert.ok(err, 'HVAC project with MEP-only stage "Delivered" should fail validation');
  assert.ok(err.errors.stage, 'the stage path specifically should carry the error');
});

test('audit-correction: Project.stage rejects an invented value not in any division list', () => {
  const p = new Project(baseProjectAttrs({ division: 'Solar', stage: 'Not A Real Stage' }));
  const err = p.validateSync();
  assert.ok(err, 'an invented stage value should fail validation');
  assert.ok(err.errors.stage);
});

test('audit-correction: MEP terminal stage is "Delivered", distinct from the literal "Completed" completion trigger', () => {
  // Mechanical fact underlying the Completion gate correction: MEP's stage
  // list does not contain the literal string "Completed" at all.
  assert.ok(!PROJECT_STAGES_BY_DIVISION.MEP.includes('Completed'));
  assert.equal(PROJECT_STAGES_BY_DIVISION.MEP[PROJECT_STAGES_BY_DIVISION.MEP.length - 1], 'Delivered');
});

// Correction 3: checklist approval field split (approverName free text + enteredByUserId ref).

test('audit-correction: checklist approval supports a free-text approverName (not a User ref)', () => {
  const approvalSub = Project.schema.path('checklist').schema.path('approval').schema;
  const approverName = approvalSub.path('approverName');
  assert.ok(approverName, 'approverName should exist');
  assert.equal(approverName.instance, 'String');
  assert.equal(approverName.options.ref, undefined, 'approverName must not be a ref -- it is free text');
});

test('audit-correction: checklist approval supports a durable enteredByUserId User reference', () => {
  const approvalSub = Project.schema.path('checklist').schema.path('approval').schema;
  const enteredBy = approvalSub.path('enteredByUserId');
  assert.ok(enteredBy, 'enteredByUserId should exist');
  assert.equal(enteredBy.instance, 'ObjectId');
  assert.equal(enteredBy.options.ref, 'User');
});

test('audit-correction: checklist approval accepts a CLIENT-style free-text approver alongside a staff enteredByUserId', () => {
  const p = new Project(baseProjectAttrs({
    checklist: [{
      text: 'Client sign-off',
      signResponsibility: 'CLIENT',
      approval: {
        approverName: 'Mr. Sharma (Client)',
        approvedByRole: 'CLIENT',
        approvedDate: new Date(),
        enteredByUserId: oid(),
      },
    }],
  }));
  const err = p.validateSync();
  assert.ok(!err, `project with CLIENT free-text approver should validate cleanly, got: ${err}`);
});

// Correction 5: InventoryIssue "Returned" bug -- enum unchanged at the time
// of the audit/documentation-only task, no derivation logic added then.
//
// UPDATE (Inventory module implementation): Inventory was subsequently
// authorized and implemented (see OPEN_DECISIONS.md #78/#79 and
// INVENTORY_DECISION_LOCK.md section 24). Decision-lock Corrections 1 and 2
// fixed two real defects found in the PWA-matching design at that time:
// (1) the "Returned" status IS reachable server-side (issBal<=0 with
// quantityReturned>0 and quantityUsed===0), matching the PWA; and
// (2) the enum value is spelled 'Returned / Used' (spaced) to exactly match
// the PWA's rendered text, not the unspaced 'Returned/Used' placeholder used
// before implementation. "Returned" itself remains in the enum, unchanged.
test('audit-correction: InventoryIssue.status enum still includes "Returned" (kept through the eventual Inventory implementation)', () => {
  assert.deepEqual(
    [...InventoryIssue.schema.path('status').enumValues].sort(),
    ['Issued', 'Return Requested', 'Partially Returned', 'Returned', 'Returned / Used', 'Consumed'].sort()
  );
});

test('audit-correction: no status-derivation function was introduced on the InventoryIssue model (derivation stays deferred to a future service layer)', () => {
  // The schema should expose no method/static that computes status from
  // quantities -- that logic is explicitly out of scope for this task.
  const methodNames = Object.keys(InventoryIssue.schema.methods || {});
  const staticNames = Object.keys(InventoryIssue.schema.statics || {});
  const suspicious = [...methodNames, ...staticNames].filter((n) => /status/i.test(n));
  assert.deepEqual(suspicious, [], `expected no status-derivation methods/statics, found: ${suspicious.join(', ')}`);
});

// Scope guard: this test originally asserted (at the time of the
// "APPLY THE 5 AUDIT CORRECTIONS" / documentation-only tasks) that no
// business workflow, route, or service code existed beyond the auth/company
// foundation. Enquiry, then SalesOrder/Payment, then Project Execution, then
// Contract (AMC/Warranty -- PWA_COVERAGE_AUDIT_CONTRACT.md /
// CONTRACT_DECISION_LOCK.md), then ServiceCall (Complaint/PM --
// PWA_COVERAGE_AUDIT_SERVICECALL.md / SERVICECALL_DECISION_LOCK.md), then
// Inventory (Stock/Issue/Return/Transfer -- PWA_COVERAGE_AUDIT_INVENTORY.md /
// INVENTORY_DECISION_LOCK.md) were each subsequently authorized and
// implemented as their own tasks -- this guard is updated to the new,
// explicitly-authorized scope each time rather than removed, so it still
// catches any UNAUTHORIZED module being added by mistake.

test('audit-correction scope guard: only authorized routes and services exist', () => {
  const fs = require('fs');
  const path = require('path');
  const routesDir = path.join(__dirname, '..', 'src', 'routes');
  const servicesDir = path.join(__dirname, '..', 'src', 'services');
  const routeFiles = fs.existsSync(routesDir) ? fs.readdirSync(routesDir).sort() : [];
  const serviceFiles = fs.existsSync(servicesDir) ? fs.readdirSync(servicesDir).sort() : [];
  // UPDATE (Pass 3.3 Phase B, FIX-3.3-01 / FIX-B1): the Checklist Template
  // Library (checklistTemplateRoutes.js/checklistTemplateService.js) and
  // Notification list/read (notificationRoutes.js/notificationService.js)
  // modules were authorized and implemented in this task -- see
  // new-app/docs/E2E_PASS_3_3_CHECKLIST_COMPLETION.md.
  // UPDATE (Phase B, FIX-3.8-01, P0): the User Management module
  // (userRoutes.js/userService.js) was authorized and implemented in this
  // task -- see new-app/docs/E2E_PASS_3_8_MASTER_RECONCILIATION.md's
  // FIX-3.8-01 and new-app/docs/API_CONTRACT.md's Users section.
  // UPDATE (Subscription Integration Repair): subscriptionRoutes.js and
  // subscriptionService.js were authorized and wired in the subscription
  // integration repair task.
  // UPDATE (Master fix -- Stage 7 production wiring): the Stage 7
  // commercial-document modules -- Quotation (quotationRoutes.js/
  // quotationService.js), Item Name Library (itemNameRoutes.js/
  // itemNameService.js), AMC document templates/generation
  // (amcDocumentRoutes.js/amcDocumentService.js) and Payment Term
  // Templates (paymentTermTemplateRoutes.js; repository-backed, no service
  // file) -- were authorized in Stage 7 (see
  // new-app/docs/FINAL_IMPLEMENTATION_REPORT.md) and are now mounted in
  // src/app.js. The Daily Tasks assignment/review workflow was then
  // explicitly requested by the owner and added as its own module.
  // Any OTHER route/service file still fails this guard.
  assert.deepEqual(routeFiles, [
    'amcDocumentRoutes.js', 'authRoutes.js', 'checklistTemplateRoutes.js',
    // UPDATE (owner request, 16 Nov 2026): the client directory -- the people
    // we work for, kept once instead of retyped into every record.
    'clientRoutes.js',
    'companyRoutes.js', 'contractRoutes.js',
    // UPDATE (owner decision, 27 Oct 2026): the staff side of the customer
    // portal — approving a client's login, and reading the photographs they
    // attached to a complaint.
    'customerAccountRoutes.js',
    'dailyTaskRoutes.js', 'dashboardRoutes.js',
    'enquiryRoutes.js',
    // UPDATE (owner request, 14 Nov 2026): half-filled quotation and sales
    // order forms, saved to be finished later.
    'formDraftRoutes.js',
    'inventoryRoutes.js', 'itemNameRoutes.js', 'notificationRoutes.js', 'paymentRoutes.js',
    'paymentTermTemplateRoutes.js',
    // UPDATE (owner decision, 27 Oct 2026): the customer portal's own API.
    'portalRoutes.js',
    'projectRoutes.js',
    // UPDATE (owner request, 21 Oct 2026): the client's Service Report PDF
    // link -- the only no-login route, keyed by an unguessable token.
    'publicRoutes.js',
    // UPDATE (owner request, 21 Oct 2026): phone push registration.
    'pushRoutes.js',
    'quotationRoutes.js',
    // UPDATE (owner request, 22 Oct 2026): ready-made starting points for a
    // quotation — repository-backed, like paymentTermTemplateRoutes.
    'quotationTemplateRoutes.js',
    'salesOrderRoutes.js',
    'serviceCallRoutes.js', 'subscriptionRoutes.js',
    // UPDATE (owner request, 12 Dec 2026): "I want to see all my engineer,
    // Project manager and manager, what is assigned to them and what they
    // have completed and what is pending." Read-only, admin only.
    'teamRoutes.js',
    'userRoutes.js',
  ]);
  assert.deepEqual(serviceFiles, [
    'amcDocumentService.js',
    // UPDATE (owner request, 22 Oct 2026): renders the AMC letter sent to the
    // client once the AMC is paid; a pure helper of amcDocumentService.
    'amcLetterPdf.js',
    // UPDATE (owner request, 24 Oct 2026): renders the comprehensive and
    // non-comprehensive AMC offers, replacing the page's hand-written HTML
    // print layout; a pure helper of amcDocumentService.
    'amcOfferPdf.js',
    'checklistTemplateService.js',
    // UPDATE (owner request, 16 Nov 2026): the client directory, and the
    // remembering of a client met while raising an enquiry or a quotation.
    // Correcting a client corrects the records that copied their details
    // (owner request, 18 Nov 2026). Its own file: the matching and the two
    // safety rules are the whole of it, and they are worth reading alone.
    'clientPropagation.js',
    'clientService.js',
    'companyService.js',
    'contractService.js',
    // UPDATE (owner decision, 27 Oct 2026): the customer portal — the
    // WhatsApp boundary (deliberately connected to nothing), what a client
    // may see and do, and the registration/approval/login behind it.
    'customerNotifier.js',
    'dailyTaskService.js',
    'dashboardService.js',
    // UPDATE (owner request, 31 Dec 2026, "create design for DC"): the
    // Delivery Challan is now a real PDF in the same house style as the
    // quotation and the service report, instead of HTML written by the
    // React panel. Pure rendering, like its three sibling *Pdf.js files.
    'deliveryChallanPdf.js',
    'enquiryService.js',
    // UPDATE (owner request, 14 Nov 2026): a draft is only the form, put
    // away -- nothing is numbered and nothing downstream exists until the
    // form is submitted in the ordinary way.
    'formDraftService.js',
    'inventoryService.js',
    'itemNameService.js',
    // The one "Kind Attn:" line both documents print (owner request,
    // 17 Nov 2026). Its own file so the quotation and the service report
    // cannot word it differently, and so the wording can be tested.
    'kindAttn.js',
    'notificationService.js',
    'paymentService.js',
    'portalAuthService.js',
    // UPDATE (owner request, 31 Oct 2026): the customer app — notifications
    // to a client's own phone when their complaint moves. Web Push, with its
    // own key pair and its own table; off until a key pair is configured.
    'portalPushService.js',
    'portalService.js',
    'projectService.js',
    // UPDATE (owner request, 21 Oct 2026): phone push notifications.
    'pushService.js',
    // UPDATE (owner request, 22 Oct 2026): renders the Quotation PDF the
    // customer is sent; a pure helper of quotationService.
    'quotationPdf.js',
    // UPDATE (owner request, 23 Oct 2026): the built-in starting points, one
    // per kind of offer, derived from the company's own workbooks. Pure data
    // plus a lookup — a helper of quotationService, not a module of its own.
    'quotationPresets.js',
    'quotationService.js',
    // UPDATE (Claude design + completion directive, Oct 2026): a shared
    // helper, not a business module — the PWA's `rptHead()` CSV report
    // preamble (index.html:3417), used by the payment and project exports
    // so every report names the company and who generated it.
    'reportHeader.js',
    'salesOrderCascade.js',
    'salesOrderService.js',
    'serviceCallService.js',
    // UPDATE (owner request, 21 Oct 2026): renders the Service Report PDF
    // sent to the client; a pure helper of serviceCallService.
    'serviceReportPdf.js',
    // UPDATE (owner request, 5 Nov 2026): a directory, not a service — the
    // helpers two or more services share. `contacts.js` lives here: the
    // contact list an enquiry and a client both now carry.
    'shared',
    'subscriptionService.js',
    // UPDATE (owner request, 12 Dec 2026): who is doing what — one place
    // that counts a person's projects, calls, tasks and AMC visits, so the
    // team screen and the registers cannot disagree.
    'teamService.js',
    'userService.js',
  ]);
});
