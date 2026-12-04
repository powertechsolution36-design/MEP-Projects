'use strict';

const crypto = require('crypto');
const { ServiceError } = require('../errors');
// Owner decision (31 Oct 2026): the client's own app is told when their
// complaint moves. Never blocks, never fails the work — see portalPushService.
const portalPush = require('./portalPushService');
const contractService = require('./contractService');
const { DIVISIONS } = require('../models/shared/enums');
const { ROLE_DIVISION_MAP } = require('../auth/roleDivision');

/**
 * ServiceCall (Complaint / PM visit) business/application layer.
 *
 * Source of truth: new-app/docs/PWA_COVERAGE_AUDIT_SERVICECALL.md (558-line
 * independent functional audit of MEP_PROJECTS_PWA/index.html's ServiceCall
 * code — §§1-27) and new-app/docs/SERVICECALL_DECISION_LOCK.md (356 lines,
 * locking all 13 open items the audit raised, plus explicitly restating the
 * 5 items that remain genuinely open -- see "GENUINELY OPEN" comments
 * below, none of which is silently resolved by this module). Every
 * PWA-demonstrated behavior -- including its quirks and asymmetries -- is
 * reproduced exactly, per the locked "preserve PWA exactly" principle,
 * EXCEPT the approved infrastructure/security exceptions named throughout.
 *
 * DO NOT FIX list (SERVICECALL_DECISION_LOCK.md §21/§23) -- every one of
 * these is intentionally preserved, not corrected, by this module:
 *  - Separate PSC/id "sequences" (superseded numerically only by the
 *    per-company Counter -- see registerComplaint/schedulePM).
 *  - PM-type calls never transition to "Assigned" via assignEngineer.
 *  - Assignment notification fires on every save with a non-blank
 *    engineer, no dedup.
 *  - `service_mgr` is a valid engineer-assignment candidate.
 *  - No division filtering of the engineer candidate pool.
 *  - Draft/completion allowed with a blank checklist/report/no engineer/no
 *    appointment date-time -- the ONLY hard completion guard is a
 *    non-empty client signature.
 *  - Negative/non-numeric report amounts are not rejected.
 *  - The `due[0]` PM-slot-stamping quirk (via contractService's own
 *    completePmVisitForContract -- SERVICECALL_DECISION_LOCK.md §15, the
 *    single most important DO NOT FIX in the whole document).
 *  - No reverse Contract->ServiceCall list; no duplicate-PM-call guard.
 *  - CSV total sums every report's amount, not only Chargeable ones.
 *  - List sort is insertion-order-reverse, not a true date sort.
 *  - The "PSC-" (msgDone only) vs "PSC " punctuation inconsistency.
 *  - No delete/cancel/reopen action of any kind.
 *
 * GENUINELY OPEN decisions (SERVICECALL_DECISION_LOCK.md §25) -- NONE of
 * these is resolved by this module; each is implemented as the
 * locked/common (non-deciding) behavior and left exactly as open as the
 * lock document leaves it:
 *  1. Completed-ServiceCall re-completion guard: NOT added (see
 *     completeServiceCall's own comment for how concurrent/retried
 *     completion is still made safe WITHOUT adding a rejection guard).
 *  2. Division-scoping of the engineer candidate pool: NOT added (see
 *     ENGINEER_CANDIDATE_ROLES below -- no division check exists).
 *  3. Report/signature draft-history/versioning: NOT added (whole-object
 *     replace only, exactly as locked).
 *  4. Reverse Payment reference on ServiceCall (`paymentId`): NOT added.
 *  5. Customer-message automated delivery: NOT built -- this module only
 *     returns the verbatim preview text a frontend would show/copy/hand
 *     off to WhatsApp, exactly as the PWA's own `showMsg()` does.
 */

// Owner request (14 Nov 2026): the Solar Manager works solar service calls
// the way the service manager works all of them — registering, assigning an
// engineer and scheduling AMC visits — but sees only its own division
// (divisionScope below).
const MANAGE_ROLES = Object.freeze(['admin', 'service_mgr', 'solar_pm']); // PWA FACT (§18) + solar_pm.
/*
 * Who can be sent to a call.
 *
 * PWA FACT (§19, `vCall()` L3628) was three roles — service_eng, engineer,
 * service_mgr. Owner request (19 Nov 2026): "Need all staff list for
 * selection of engineer except Admin, Sales, inventory manager and finance."
 * The three Managers go to site themselves, so they are candidates too; the
 * office roles (admin, sales, inventory, finance) and the platform's own
 * super login are not. Still no division filter.
 */
const ENGINEER_CANDIDATE_ROLES = Object.freeze([
  'service_eng', 'engineer', 'service_mgr', 'hvac_pm', 'solar_pm', 'mep_pm',
]);
// PWA FACT (§9, SVC_CHK, exact order): the only 6 keys the PWA's own UI can ever submit.
const CHECKLIST_KEYS = Object.freeze(['Cooling Testing', 'Gas Pressure', 'Filter Clean', 'Indoor Coil', 'Outdoor Coil', 'Body Cleaning']);
// PWA FACT (§14, the report's `<select id="r_st">` options, exact order/values).
const SERVICE_TYPES = Object.freeze(['Installation', 'Warranty', 'AMC', 'Chargeable']);
// OWNER DECISION (21 Oct 2026): each checklist item is answered with a tick
// (Done) or a cross (Not done) instead of free text, and a call can only be
// completed once the service report is filled: "Service done" written and
// every checklist item answered. Drafts may still be saved part-filled.
const CHECKLIST_VALUES = Object.freeze(['Done', 'Not done']);
// Owner request (22 Oct 2026): parts work and gas filling on every report.
const PART_ACTIONS = Object.freeze(['Repaired', 'Replaced']);
const GAS_TYPES = Object.freeze(['R22', 'R32', 'R410A', 'R407C', 'R134a', 'R290', 'Other']);
const MAX_PARTS = 30;

/** The division a login is confined to, or null for one that sees them all. */
function divisionScope(actorAuth) {
  return ROLE_DIVISION_MAP[actorAuth && actorAuth.role] || null;
}

/** Validates a division against the fixed three. Blank means "not set". */
function readDivision(value) {
  if (value === undefined) return undefined;
  const d = String(value === null ? '' : value).trim();
  if (!d) return '';
  if (!DIVISIONS.includes(d)) {
    throw new ServiceError(`Division must be one of: ${DIVISIONS.join(', ')}.`, 'VALIDATION_ERROR', 400);
  }
  return d;
}

/**
 * Owner request (14 Nov 2026). A division-confined login never sees another
 * division's calls whatever it asks for; a login that sees them all may
 * narrow to one. Calls taken before the field existed show only unfiltered.
 */
function applyDivision(rows, actorAuth, filters) {
  const scope = divisionScope(actorAuth);
  const asked = filters && filters.division ? String(filters.division) : '';
  const want = scope || (DIVISIONS.includes(asked) ? asked : '');
  if (!want) return rows;
  return rows.filter((c) => c.division === want);
}

/** Validates and tidies the parts list. Blank rows are dropped, not rejected. */
function buildPartsWork(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new ServiceError('Parts must be a list.', 'VALIDATION_ERROR', 400);
  }
  const out = [];
  for (const row of input) {
    const part = row && typeof row.part === 'string' ? row.part.trim() : '';
    if (!part) continue;
    const action = row.action;
    if (!PART_ACTIONS.includes(action)) {
      throw new ServiceError(`Say whether "${part}" was Repaired or Replaced.`, 'VALIDATION_ERROR', 400);
    }
    out.push({ part: part.slice(0, 120), action, remark: String(row.remark || '').trim().slice(0, 300) });
  }
  if (out.length > MAX_PARTS) {
    throw new ServiceError(`At most ${MAX_PARTS} parts can be listed on one report.`, 'VALIDATION_ERROR', 400);
  }
  return out;
}

/** Gas filling: blank unless gas was actually filled. */
function buildGas(src) {
  const filled = src.gasFilled === true || src.gasFilled === 'true' || src.gasFilled === 'Yes';
  if (!filled) return { gasFilled: false, gasType: '', gasQtyKg: 0 };
  const gasType = String(src.gasType || '').trim();
  if (gasType && !GAS_TYPES.includes(gasType)) {
    throw new ServiceError(`Invalid gas type "${gasType}". Must be one of: ${GAS_TYPES.join(', ')}.`, 'VALIDATION_ERROR', 400);
  }
  const qty = src.gasQtyKg === '' || src.gasQtyKg === undefined || src.gasQtyKg === null ? 0 : Number(src.gasQtyKg);
  if (!Number.isFinite(qty) || qty < 0 || qty > 1000) {
    throw new ServiceError('Gas quantity must be a number of kg between 0 and 1000.', 'VALIDATION_ERROR', 400);
  }
  return { gasFilled: true, gasType, gasQtyKg: Math.round(qty * 100) / 100 };
}

function missingReportFields(report) {
  const missing = [];
  if (!String((report && report.serviceDescription) || '').trim()) missing.push('Service description');
  const results = (report && report.checklistResults) || {};
  CHECKLIST_KEYS.forEach((key) => {
    if (!CHECKLIST_VALUES.includes(results[key])) missing.push(key);
  });
  return missing;
}

function assertCompanyContext(actorAuth) {
  if (!actorAuth || !actorAuth.companyId) {
    throw new ServiceError('No company context for this account.', 'NO_COMPANY_CONTEXT', 403);
  }
}

/** PWA FACT (§18): register/assign/PM-schedule/register-list gated to admin/service_mgr only. */
function assertCanManageServiceCalls(actorAuth, actionDescription) {
  if (!MANAGE_ROLES.includes(actorAuth.role)) {
    throw new ServiceError(
      `Role "${actorAuth.role}" is not permitted to ${actionDescription || 'manage Service Calls'} (must be admin or service_mgr).`,
      'FORBIDDEN',
      403
    );
  }
}

function isManager(actorAuth) {
  return MANAGE_ROLES.includes(actorAuth.role);
}

/** PWA FACT (§7/§18): `isEng = s.eng===U.name` -> durable `engineerId===actorAuth.userId` (Decision 4). */
function isAssignedEngineer(actorAuth, serviceCall) {
  return Boolean(serviceCall.engineerId) && String(serviceCall.engineerId) === String(actorAuth.userId);
}

/**
 * PWA FACT (`vCall()`'s report-editing gate, §18): the assigned engineer OR
 * admin/service_mgr -- governs BOTH draft-save and completion (same
 * conditional block in the PWA gates the Save Draft and Complete buttons
 * together).
 */
function assertCanEditReport(actorAuth, serviceCall) {
  if (isManager(actorAuth)) return;
  if (isAssignedEngineer(actorAuth, serviceCall)) return;
  throw new ServiceError(
    `Role "${actorAuth.role}" is not permitted to edit or complete this Service Call's report (must be the assigned engineer, admin, or service_mgr).`,
    'FORBIDDEN',
    403
  );
}

function todayDate() {
  return new Date();
}

function dateOnlyUTC(d) {
  const date = d instanceof Date ? d : new Date(d);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

// "YYYY-MM-DD", matching the PWA's own today()/date-input format.
function dayKeyUTC(d) {
  if (!d) return '';
  const date = dateOnlyUTC(d);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// PWA FACT: `money(n){if(!n&&n!==0)return"";n=Number(n)||0;return "₹ "+n.toLocaleString("en-IN",{maximumFractionDigits:0})}`.
function money(n) {
  if (!n && n !== 0) return '';
  const num = Number(n) || 0;
  return `₹ ${num.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

/* ================= Customer message templates (PWA FACT, verbatim, §6/§16) ================= */
// NOTE the "PSC-" (msgDone only) vs "PSC " (everywhere else) inconsistency
// below is INTENTIONALLY preserved -- SERVICECALL_DECISION_LOCK.md §17,
// explicit DO NOT FIX (Explicitly Forbidden Redesigns #9).

function companyFirstWord(company) {
  return ((company && company.name) || '').split(' ')[0];
}

function msgReg(psc, company) {
  const first = companyFirstWord(company);
  return (
    `Thank you for contacting ${first}!\n\n` +
    `We are always here to help you. Please be rest assured that your service call has been registered with us, and your complaint will be attended within working 48 hr.\n\n` +
    `Service call registration no – PSC ${psc}\n\n` +
    `If any query feel free to contact us.\n` +
    `${(company && company.phone) || ''}\n` +
    `${(company && company.email) || ''}\n\n` +
    `Thank you, and have a great day.\n\n` +
    `Best Regards,\n` +
    `Team ${first}!`
  );
}

function msgPM(psc, date, time, company) {
  const first = companyFirstWord(company);
  return (
    `Thank you for your time!\n\n` +
    `We are always here to give quality service to make your AC system maintenance free.\n\n` +
    `Your AC system servicing call has been registered with us.\n\n` +
    `Service call registration no – PSC ${psc}\n` +
    `Service call date – ${date || ''}\n` +
    `Service call time – ${time || ''}\n\n` +
    `If any query feel free to contact us.\n` +
    `${(company && company.phone) || ''}\n` +
    `${(company && company.email) || ''}\n\n` +
    `Thank you, and have a great day.\n\n` +
    `Best Regards,\n` +
    `Team ${first}!`
  );
}

function msgDone(psc, company) {
  const first = companyFirstWord(company);
  return (
    `Thank you for your patience!\n\n` +
    `Congratulations your call is attended and solved successfully against your service call registered with us.\n\n` +
    `Please give us your valuable feedback.\n\n` +
    `Service call registration no – PSC-${psc}\n\n` + // PWA FACT: hyphen here only, do not normalize.
    `If any query feel free to contact us.\n` +
    `${(company && company.phone) || ''}\n` +
    `${(company && company.email) || ''}\n\n` +
    `Thank you, and have a great day.\n\n` +
    `Best Regards,\n` +
    `Team ${first}!`
  );
}

function msgPMdone(psc, date, time, company) {
  const first = companyFirstWord(company);
  return (
    `Thank you for your time!\n\n` +
    `Congratulations, your AC system is serviced and ready to use against your service call registered.\n\n` +
    `Please give us your valuable feedback.\n\n` +
    `Service call registration no – PSC ${psc}\n` +
    `Service call date – ${date || ''}\n` +
    `Service call time – ${time || ''}\n\n` +
    `If any query feel free to contact us.\n` +
    `${(company && company.phone) || ''}\n` +
    `${(company && company.email) || ''}\n\n` +
    `Thank you, and have a great day.\n\n` +
    `Best Regards,\n` +
    `Team ${first}!`
  );
}

async function loadCompany(actorAuth, deps) {
  if (!deps.companyRepo) return null;
  return deps.companyRepo.findById(actorAuth.companyId);
}

/* ================= Report building ================= */

/**
 * PWA FACT (§8/§9): `saveReport()` -- draft or complete -- replaces the
 * WHOLE report object every time, never merges; every field is optional
 * (no server-side "required field" beyond the signature-at-completion
 * guard, handled separately in completeServiceCall). `checklistResults`
 * keys are constrained to the fixed 6 (SERVICECALL_DECISION_LOCK.md §10,
 * Decision 1: INFRASTRUCTURE-ONLY -- the PWA's UI can never submit any
 * other key, so this closes an API surface the UI never exposed, not a
 * business-rule narrowing).
 */
/**
 * `fromContract` is the machine recorded on the client's AMC / Warranty
 * record (owner request, 19 Nov 2026: "Use detail from AMC/PM list of AMC
 * client to Automatically fill service report make, model and capacity").
 * It fills ONLY what this report leaves blank — an engineer who types
 * something different on the day is never overwritten by the file.
 */
function buildReport(input, fromContract) {
  const src = input || {};
  const amc = fromContract || {};
  const checklistInput = src.checklistResults || src.chk || {};
  const checklistResults = {};
  for (const [key, value] of Object.entries(checklistInput)) {
    if (!CHECKLIST_KEYS.includes(key)) {
      throw new ServiceError(
        `Invalid checklist item "${key}". Only the fixed set is permitted: ${CHECKLIST_KEYS.join(', ')}.`,
        'VALIDATION_ERROR',
        400
      );
    }
    checklistResults[key] = value === undefined || value === null ? '' : String(value);
  }
  let serviceType = src.serviceType || src.stype || undefined;
  if (serviceType !== undefined && !SERVICE_TYPES.includes(serviceType)) {
    throw new ServiceError(`Invalid service type "${serviceType}". Must be one of: ${SERVICE_TYPES.join(', ')}.`, 'VALIDATION_ERROR', 400);
  }
  return {
    make: src.make || amc.make || '',
    model: src.model || amc.model || '',
    capacity: src.capacity || amc.capacity || '',
    type: src.type || src.rtype || amc.type || '',
    materialUsed: src.materialUsed || src.material || '',
    serviceDescription: src.serviceDescription || src.service || '',
    checklistResults,
    serviceType: serviceType, // PWA FACT: no server-enforced default here -- see draft/complete callers.
    amount: Number(src.amount) || 0, // PWA FACT: non-numeric/blank -> 0; negative is NOT rejected (§14/§21.13).
    engineerRemark: src.engineerRemark || src.remark || '',
    customerRemark: src.customerRemark || src.custRemark || '',
    partsWork: buildPartsWork(src.partsWork),
    ...buildGas(src),
  };
}

/* ================= Coverage (owner request, 22 Oct 2026) ================= */

/**
 * What an AMC/Warranty client is covered by today. An expired AMC is still
 * that client — the service is recorded under them — but it is no longer
 * covered, so it is charged.
 */
function coverageFor(contract, refDate) {
  const category = contract && contract.category === 'Warranty' ? 'Warranty' : 'AMC';
  const status = contractService.computeContractStatus(contract, refDate);
  return status === 'Expired' ? `${category} expired` : category;
}

/** The report's default Service Type for a call, from its coverage. */
function defaultServiceType(serviceCall) {
  if (serviceCall.type === 'PM') return 'AMC'; // PWA FACT: PM calls default to AMC.
  if (serviceCall.coverage === 'AMC') return 'AMC';
  if (serviceCall.coverage === 'Warranty') return 'Warranty';
  return 'Chargeable';
}

/* ================= Creation: Complaint ================= */

/**
 * PWA FACT (`mCall()`/`saveCall()`, §6): the ONLY enforced validation for
 * either creation path is a non-blank customer name. Role gate is
 * INFRASTRUCTURE-ONLY (§19/§22.4): admin/service_mgr, mirroring
 * contractService's MANAGE_ROLES pattern exactly.
 */
async function registerComplaint(input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'register a Service complaint');

  // Owner request (22 Oct 2026): a complaint can be raised for an AMC or
  // Warranty client — picked from a list — so it is kept on that client's
  // history, even if their AMC has already run out. Without one it is a
  // Chargeable walk-in call, exactly as before.
  const contractId = input && input.contractId ? String(input.contractId) : null;
  let contract = null;
  if (contractId) {
    contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
    if (!contract) throw new ServiceError('That AMC / Warranty client was not found.', 'NOT_FOUND', 404);
  }
  const coverage = contract ? coverageFor(contract) : 'Chargeable';

  // Owner request (14 Nov 2026): which side of the business the call belongs
  // to. A call raised against an AMC / Warranty client takes that client's
  // division; a walk-in is asked. A division-confined login only ever
  // registers its own, and gets it filled in without choosing.
  const scope = divisionScope(actorAuth);
  const asked = readDivision(input && input.division);
  const fromContract = contract && contract.division ? contract.division : '';
  // The field is an enum with no blank member, and a client whose AMC was
  // never tagged with a division leaves nothing to put in it. Writing '' is
  // rejected by the schema, which is how a customer raising a complaint from
  // the client app against an untagged contract was shown
  // "`` is not a valid enum value for path `division`" and could not report
  // the fault at all (17 Nov 2026). The field is left OFF the document
  // instead, which is exactly how every call taken before the field existed
  // is already stored, and how every read here already treats it.
  const division = scope || fromContract || asked || '';
  if (scope && fromContract && fromContract !== scope) {
    throw new ServiceError(`That client is a ${fromContract} client, not ${scope}.`, 'FORBIDDEN', 403);
  }

  const typedCustomer = input && typeof input.customer === 'string' ? input.customer.trim() : '';
  const customer = typedCustomer || (contract && contract.customer ? String(contract.customer).trim() : '');
  if (!customer) {
    throw new ServiceError('Customer name required.', 'VALIDATION_ERROR', 400); // PWA FACT: `if(!gv("sc_n"))`.
  }

  const site = (input && input.site) || (contract && contract.site) || '';
  const phone = (input && input.phone) || (contract && contract.phone) || '';
  // Owner request (17 Nov 2026): the directory client this call is for, and
  // WHICH person at them reported it, both picked on the form rather than
  // typed. The number is already in `phone` above. A walk-in has neither and
  // is stored exactly as it always was: the keys are left off the document.
  const clientId = (input && input.clientId) ? String(input.clientId) : '';
  const contactName = String((input && input.contactName) || '').trim().slice(0, 120);
  const contactDesignation = String((input && input.contactDesignation) || '').trim().slice(0, 120);
  // Accepts the frontend's field name (complaintDescription) as well as the
  // PWA-derived name (complaint).
  const complaintDescription = (input && (input.complaint || input.complaintDescription)) || '';

  const { serviceCall, psc } = await deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    const nextPsc = await txnDeps.counterRepo.getNextSequence(actorAuth.companyId, 'serviceCall', session);
    const created = await txnDeps.serviceCallRepo.create(
      {
        companyId: actorAuth.companyId,
        complaintNumber: nextPsc,
        type: 'Complaint',
        customer,
        ...(division ? { division } : {}),
        ...(clientId ? { clientId } : {}),
        ...(contactName ? { contactName } : {}),
        ...(contactDesignation ? { contactDesignation } : {}),
        phone,
        site,
        appointmentDate: null,
        appointmentTime: '',
        complaintDescription,
        status: 'Registered',
        engineerId: null,
        registeredDate: todayDate(),
        report: null,
        clientSignatureImage: null,
        contractId: contract ? contract.id : null,
        coverage,
        // Owner decision (27 Oct 2026): the portal passes 'Customer'; every
        // other caller leaves it alone and the call is a staff one.
        source: input && input.source === 'Customer' ? 'Customer' : 'Staff',
      },
      session
    );
    // PWA FACT (§6/§15): `notify(["service_mgr","admin"], "New complaint registered: PSC-"+psc+" — "+customer+" ("+site+")")`.
    await txnDeps.notificationRepo.create(
      {
        companyId: actorAuth.companyId,
        text: `New complaint registered: PSC-${nextPsc} — ${customer} (${site})`,
        date: todayDate(),
        targetRoles: ['service_mgr', 'admin'],
        readByUserIds: [],
      },
      session
    );
    return { serviceCall: created, psc: nextPsc };
  });

  const company = await loadCompany(actorAuth, deps);
  return { serviceCall, customerMessage: msgReg(psc, company) };
}

/**
 * Correct the client's particulars on a call that is already on the register.
 *
 * Owner request (5 Nov 2026): "what if I registered a complaint and I make a
 * spelling mistake in the client name — I need an option to edit". Until now
 * there was no edit of any kind on a service call (SERVICECALL_DECISION_LOCK
 * §21 item 14), because the PWA had none; this is the owner lifting that for
 * the three fields a typo actually lands in.
 *
 * Only the client's own particulars — name, phone, site — can be changed.
 * The complaint number, the status, the engineer, the appointment, the
 * coverage, the linked contract and the report are all untouched: this
 * fixes how a client is written down, it does not re-open the call. A
 * blank field is left as it was rather than wiped, except that the name is
 * required, exactly as it is when the call is registered.
 */
async function editServiceCallClient(id, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'edit the client details on a Service Call');

  const serviceCall = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!serviceCall) throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);

  const given = (key) => (input && typeof input[key] === 'string' ? input[key].trim() : undefined);
  const customer = given('customer');
  if (customer === '') throw new ServiceError('Customer name required.', 'VALIDATION_ERROR', 400);

  const patch = {
    customer: customer === undefined ? serviceCall.customer : customer.slice(0, 200),
    phone: given('phone') === undefined ? serviceCall.phone : given('phone').slice(0, 40),
    site: given('site') === undefined ? serviceCall.site : given('site').slice(0, 300),
  };

  const renamed = patch.customer !== serviceCall.customer;

  return deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    const patched = await txnDeps.serviceCallRepo.update(actorAuth.companyId, id, patch, session);
    // The register is read by everybody, so a correction to the name is
    // announced the same way a registration is — otherwise a colleague is
    // left looking for a client who no longer goes by that name.
    if (renamed) {
      await txnDeps.notificationRepo.create(
        {
          companyId: actorAuth.companyId,
          text: `PSC-${serviceCall.complaintNumber} client corrected: ${serviceCall.customer} → ${patch.customer}`,
          date: todayDate(),
          targetRoles: ['service_mgr', 'admin'],
          readByUserIds: [],
        },
        session
      );
    }
    return patched;
  });
}

/* ================= Creation: PM ================= */

/**
 * PWA FACT (`mCall(contractId)`/`saveCall(contractId)`, §7/§12): customer/
 * phone/site are pre-filled from the Contract (one-time copy, not a live
 * link); only customer non-blank is enforced (same rule as Complaint); no
 * Contract-validity/status check beyond existence (§7 lock: "the PWA only
 * checks if(c) existence, never expiry"); no duplicate-slot guard (§7/§14
 * lock, Explicitly Forbidden Redesign #7).
 */
async function schedulePM(contractId, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'schedule a PM visit');

  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);

  // Owner request (14 Nov 2026): a PM visit belongs to the same division as
  // the client it is scheduled for. A division-confined login may only
  // schedule its own division's visits.
  const pmScope = divisionScope(actorAuth);
  if (pmScope && contract.division && contract.division !== pmScope) {
    throw new ServiceError(`That client is a ${contract.division} client, not ${pmScope}.`, 'FORBIDDEN', 403);
  }
  // Same rule as a complaint: an untagged client leaves the field off the
  // visit rather than writing a blank the schema refuses.
  const pmDivision = contract.division || pmScope || '';

  const rawCustomer = (input && input.customer !== undefined ? input.customer : contract.customer) || '';
  const customer = String(rawCustomer).trim();
  if (!customer) {
    throw new ServiceError('Customer name required.', 'VALIDATION_ERROR', 400);
  }
  const phone = (input && input.phone !== undefined ? input.phone : contract.phone) || '';
  const site = (input && input.site !== undefined ? input.site : contract.site) || '';
  // date/time: PWA-derived names; appointmentDate/appointmentTime: the
  // names the frontend sends.
  const rawPmDate = input && (input.date || input.appointmentDate);
  const appointmentDate = rawPmDate ? new Date(rawPmDate) : null;
  const appointmentTime = (input && (input.time || input.appointmentTime)) || '';

  const { serviceCall, psc } = await deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    const nextPsc = await txnDeps.counterRepo.getNextSequence(actorAuth.companyId, 'serviceCall', session);
    const created = await txnDeps.serviceCallRepo.create(
      {
        companyId: actorAuth.companyId,
        complaintNumber: nextPsc,
        type: 'PM',
        customer,
        ...(pmDivision ? { division: pmDivision } : {}),
        phone,
        site,
        appointmentDate,
        appointmentTime,
        complaintDescription: '', // PWA FACT: `complaint:contractId?"":gv("sc_c")` -- always blank for PM.
        status: 'Scheduled',
        engineerId: null,
        registeredDate: todayDate(),
        report: null,
        clientSignatureImage: null,
        contractId,
        coverage: coverageFor(contract),
      },
      session
    );
    // PWA FACT (§6/§15): `notify(["service_mgr","admin"], "PM scheduled: PSC-"+psc+" — "+customer+" ("+site+")")`.
    await txnDeps.notificationRepo.create(
      {
        companyId: actorAuth.companyId,
        text: `PM scheduled: PSC-${nextPsc} — ${customer} (${site})`,
        date: todayDate(),
        targetRoles: ['service_mgr', 'admin'],
        readByUserIds: [],
      },
      session
    );
    return { serviceCall: created, psc: nextPsc };
  });

  const company = await loadCompany(actorAuth, deps);
  return { serviceCall, customerMessage: msgPM(psc, dayKeyUTC(appointmentDate), appointmentTime, company) };
}

/**
 * The machine under cover for this call's client, when the call is linked
 * to an AMC / Warranty record. Null for a walk-in complaint, which has no
 * file to read from.
 */
async function equipmentFromContract(serviceCall, actorAuth, deps, session) {
  if (!serviceCall || !serviceCall.contractId || !deps.contractRepo) return null;
  const contract = await deps.contractRepo.findById(actorAuth.companyId, serviceCall.contractId, session);
  if (!contract) return null;
  /*
   * Owner decision (23 Nov 2026): one AMC may cover several addresses, each
   * with its own machine. The report is filled from the site this call is
   * at — a cassette in Baner is not the VRF in Nana Peth. A call whose site
   * the contract does not list falls back to the contract's own site, which
   * is what every contract had before this existed.
   */
  const site = contractService.sitesOf(contract)[contractService.siteIndexFor(contract, serviceCall.site)];
  return {
    make: site.make || '',
    model: site.equipmentModel || '',
    capacity: site.capacity || '',
    type: site.equipmentType || '',
  };
}

/* ================= Read / search / report ================= */

/**
 * PWA FACT (`vCall()`, §20, "the single most significant PWA-source
 * weakness found in this module"): the PWA's lookup has NO company guard at
 * all -- MANDATORY server-side fix here (SERVICECALL_DECISION_LOCK.md §20):
 * every read is `{ _id, companyId }`-scoped. No role gate beyond company
 * membership is added (§19/§23 #15: "no role gate to the completed-report
 * read path beyond ordinary tenant scoping" -- generalized here to every
 * read, since the PWA's own `vCall()` had none once a user could reach it).
 */
async function getServiceCall(id, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const serviceCall = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!serviceCall) throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);
  // Owner request (14 Nov 2026): a division-confined login sees only its own
  // division's calls, by the id as surely as by the list — otherwise the
  // scoping is a hidden menu rather than a rule.
  const scope = divisionScope(actorAuth);
  if (scope && serviceCall.division && serviceCall.division !== scope) {
    throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);
  }
  // Owner request (19 Nov 2026): the report form opens with the client's
  // own machine already in it.
  const amcEquipment = await equipmentFromContract(serviceCall, actorAuth, deps);
  return { ...withAttentionFlags(serviceCall), amcEquipment };
}

async function engineerNameMap(actorAuth, deps) {
  if (!deps.userRepoForEnquiry || typeof deps.userRepoForEnquiry.listByCompany !== 'function') return new Map();
  const users = await deps.userRepoForEnquiry.listByCompany(actorAuth.companyId);
  return new Map(users.map((u) => [String(u.id), u.name]));
}

// PWA FACT (`hit()` over `["psc","type","customer","phone","site","status","eng","regDate","date","complaint"]`, §17): nine-field case-insensitive substring search.
function serviceCallMatchesQuery(serviceCall, q, engineerName) {
  const blob = [
    String(serviceCall.complaintNumber),
    serviceCall.type,
    serviceCall.customer,
    serviceCall.phone,
    serviceCall.site,
    serviceCall.status,
    serviceCall.division,
    engineerName || '',
    dayKeyUTC(serviceCall.registeredDate),
    dayKeyUTC(serviceCall.appointmentDate),
    serviceCall.complaintDescription,
  ]
    .filter((v) => v !== undefined && v !== null)
    .join(' ')
    .toLowerCase();
  return blob.indexOf(q) >= 0;
}

/**
 * PWA FACT (`vService()`, §17): company-scoped, nine-field search, list
 * shown newest-inserted-first (`.slice().reverse()` -- NOT a true date
 * sort, SERVICECALL_DECISION_LOCK.md §18/Explicitly Forbidden Redesign
 * #10). Role gate: same admin/service_mgr menu gate as the "service"
 * register page itself (§18).
 */
/* ============ A CALL NOBODY HAS BEEN SENT TO ============
   OWNER REQUEST (17 Nov 2026): "add a highlight to registered service call
   if any service call is not attended in 48hr."

   A call sits at 'Registered' from the moment it is taken at the desk until
   somebody is sent to it. Two days of that is too long, so the register
   says so rather than leaving it to be noticed.

   Measured from when the call was REGISTERED, not from the customer's
   appointment: the clock on our own response starts when we answer the
   phone. Only 'Registered' is measured — once an engineer is assigned the
   call has been attended to, whatever happens on site afterwards. ========= */

const UNATTENDED_AFTER_HOURS = 48;

/**
 * How long a call has been waiting for somebody to be sent, in whole hours,
 * or null when it is not waiting at all. `now` is a parameter so a test can
 * say what the time is instead of racing the clock.
 */
function unattendedHours(serviceCall, now = Date.now()) {
  if (!serviceCall || serviceCall.status !== 'Registered') return null;
  const registered = serviceCall.registeredDate ? new Date(serviceCall.registeredDate).getTime() : NaN;
  if (Number.isNaN(registered)) return null;
  const hours = Math.floor((now - registered) / 3600000);
  return hours > 0 ? hours : 0;
}

/** The two derived fields the register reads; nothing is stored. */
function withAttentionFlags(serviceCall, now = Date.now()) {
  if (!serviceCall) return serviceCall;
  const waiting = unattendedHours(serviceCall, now);
  return {
    ...serviceCall,
    unattendedHours: waiting,
    unattended: waiting !== null && waiting >= UNATTENDED_AFTER_HOURS,
  };
}

async function listServiceCalls(actorAuth, { filters = {} } = {}, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'view the Service Call register');
  const all = await deps.serviceCallRepo.listByCompany(actorAuth.companyId);
  const engineers = await engineerNameMap(actorAuth, deps);
  const q = filters.q ? String(filters.q).toLowerCase() : '';
  const scoped = applyDivision(all, actorAuth, filters);
  const filtered = q ? scoped.filter((s) => serviceCallMatchesQuery(s, q, engineers.get(String(s.engineerId)))) : scoped;
  const now = Date.now();
  // Owner request (17 Nov 2026): the register says which calls have been
  // waiting too long for somebody to be sent.
  return filtered.slice().reverse().map((c) => withAttentionFlags(c, now)); // PWA FACT: newest-pushed-first.
}

/**
 * PWA FACT (`openCallsPanel()`, §17): `mine(DB.svcCalls).filter(status!=="Completed")`.
 * The audit's own §17 description of this panel does not document any
 * reversal (unlike vService()'s explicit `.slice().reverse()`) -- natural
 * (insertion) order is used here rather than inventing an unspecified sort.
 * CURRENT IMPLEMENTATION DESIGN: gated the same as listServiceCalls
 * (admin/service_mgr) -- the audit records this panel as rendered only
 * inside service_mgr's own dashboard, but admin already reaches the same
 * underlying data via the "service" menu's Register list (§18), so this is
 * not a broadening beyond MANAGE_ROLES, only a decision about where the
 * line is drawn for this narrower dashboard-widget query.
 */
async function listMyServiceCalls(actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const all = await deps.serviceCallRepo.listByCompany(actorAuth.companyId);
  return all.filter((s) => s.engineerId && String(s.engineerId) === String(actorAuth.userId) && s.status !== 'Completed');
}

async function getOpenServiceCalls(actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'view the Open Service Calls panel');
  const all = applyDivision(await deps.serviceCallRepo.listByCompany(actorAuth.companyId), actorAuth, {});
  return all.filter((s) => s.status !== 'Completed');
}

function csvEscape(value) {
  const s = value === undefined || value === null ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * PWA FACT (`dlService()`, §17): same nine-field search filter as
 * `vService()` but NOT reversed (natural order); exact 22-column header;
 * `Client Signed` is a Yes/No flag only (raw signature data never
 * exported); TOTAL row sums EVERY report's `amount`, regardless of
 * `serviceType` (Explicitly Forbidden Redesign #11 -- do not narrow this to
 * Chargeable-only).
 */
async function exportServiceCallsCsv(actorAuth, { filters = {} } = {}, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'export the Service Call report');
  const all = applyDivision(await deps.serviceCallRepo.listByCompany(actorAuth.companyId), actorAuth, filters);
  const engineers = await engineerNameMap(actorAuth, deps);
  const q = filters.q ? String(filters.q).toLowerCase() : '';
  const rows = q ? all.filter((s) => serviceCallMatchesQuery(s, q, engineers.get(String(s.engineerId)))) : all;

  const lines = [];
  lines.push(
    [
      'PSC No', 'Type', 'Registered On', 'Customer', 'Phone', 'Site', 'Appt Date', 'Appt Time', 'Engineer', 'Status',
      // 'Type' and 'System' are the owner's names (20 Nov 2026) for what
      // the columns have always held: report.model and report.type.
      'Complaint', 'Make', 'Type', 'Capacity', 'System', 'Material Used', 'Service Done', 'Service Type', 'Amount',
      'Engineer Remark', 'Customer Remark', 'Client Signed',
    ].map(csvEscape).join(',')
  );

  let amountTotal = 0;
  for (const s of rows) {
    const r = s.report || {};
    amountTotal += Number(r.amount) || 0;
    const row = [
      s.complaintNumber, s.type, dayKeyUTC(s.registeredDate), s.customer, s.phone, s.site,
      dayKeyUTC(s.appointmentDate), s.appointmentTime, engineers.get(String(s.engineerId)) || '', s.status,
      s.complaintDescription, r.make, r.model, r.capacity, r.type, r.materialUsed, r.serviceDescription,
      r.serviceType, r.amount, r.engineerRemark, r.customerRemark, s.clientSignatureImage ? 'Yes' : 'No',
    ];
    lines.push(row.map(csvEscape).join(','));
  }
  // PWA FACT (§17): `["TOTAL CALLS", rows.length, "","","","","","","","","","","","","","","","", amt]`
  // -- 16 blank cells between the row-count and the total amount, landing `amt` on the Amount column (#19).
  lines.push(['TOTAL CALLS', rows.length, ...Array(16).fill(''), amountTotal].map(csvEscape).join(','));
  return lines.join('\n');
}

/* ================= Assignment ================= */

/**
 * PWA FACT (`assignCall()`, §7/§8): only admin/service_mgr, only while not
 * Completed; unconditionally overwrites engineer/date/time with whatever is
 * submitted (including blanks -- clearing is allowed); status flips
 * "Registered"->"Assigned" ONLY from "Registered" (PM calls, starting
 * "Scheduled", never pass through this -- DO NOT FIX); notifies `["*"]`
 * whenever the resulting engineer is truthy, on EVERY save, with no dedup
 * against a prior identical assignment (DO NOT FIX).
 */
async function assignEngineer(id, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'assign an engineer to a Service Call');

  const serviceCall = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!serviceCall) throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);
  if (serviceCall.status === 'Completed') {
    // PWA FACT: the assignment block only renders `if(isMgr && s.status!=="Completed")`.
    throw new ServiceError('A Completed Service Call cannot be reassigned.', 'INVALID_STATUS_TRANSITION', 400);
  }

  let engineerId = null;
  let engineerName = '';
  const rawEngineerId = input && input.engineerId;
  if (rawEngineerId) {
    const candidate = deps.userRepoForEnquiry && (await deps.userRepoForEnquiry.findById(rawEngineerId));
    if (!candidate || String(candidate.companyId) !== String(actorAuth.companyId)) {
      throw new ServiceError('Engineer not found.', 'ENGINEER_NOT_FOUND', 404);
    }
    if (!ENGINEER_CANDIDATE_ROLES.includes(candidate.role)) {
      // PWA FACT (§19): candidate pool is exactly service_eng/engineer/service_mgr, no division filter.
      throw new ServiceError(
        `User's role "${candidate.role}" is not a valid Service Call engineer candidate (must be one of: ${ENGINEER_CANDIDATE_ROLES.join(', ')}).`,
        'VALIDATION_ERROR',
        400
      );
    }
    engineerId = candidate.id;
    engineerName = candidate.name;
  }

  // PWA FACT: unconditional overwrite, blank tolerated. Accepts both the
  // PWA-derived names (date/time) and the frontend's names
  // (appointmentDate/appointmentTime).
  const rawAssignDate = input && (input.date || input.appointmentDate);
  const appointmentDate = rawAssignDate ? new Date(rawAssignDate) : null;
  const appointmentTime = (input && (input.time || input.appointmentTime)) || '';
  /*
   * Owner request (20 Nov 2026): "For every service call Once it get
   * scheduled then this service call should move to scheduled list." A
   * complaint given an engineer AND a date is a scheduled visit, so it
   * reads Scheduled and stands in the Scheduled band with the PM visits —
   * it had been stuck on "Assigned" with an appointment date beside it,
   * which told the office nothing.
   *
   * PWA FACT, amended in one direction only: the PWA flipped
   * Registered->Assigned and left a PM call Scheduled. A date now carries a
   * call UP to Scheduled, whatever it was. Nothing here carries a call back
   * DOWN — a PM visit with no date typed stays Scheduled, as it always has
   * — so this adds a transition rather than replacing one. A Completed call
   * never reaches this point.
   */
  const nextStatus = !engineerId
    ? serviceCall.status
    : appointmentDate
      ? 'Scheduled'
      : (serviceCall.status === 'Registered' ? 'Assigned' : serviceCall.status);

  const updated = await deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    const patched = await txnDeps.serviceCallRepo.update(
      actorAuth.companyId,
      id,
      { engineerId, appointmentDate, appointmentTime, status: nextStatus },
      session
    );
    if (engineerId) {
      // PWA FACT (§7/§15): `notify(["*"], ...)` on every save with a truthy resulting engineer, no dedup.
      const suffix = appointmentDate ? ` for ${dayKeyUTC(appointmentDate)} ${appointmentTime}` : '';
      await txnDeps.notificationRepo.create(
        {
          companyId: actorAuth.companyId,
          text: `Service call PSC-${serviceCall.complaintNumber} (${serviceCall.customer}) assigned to ${engineerName}${suffix}`,
          date: todayDate(),
          targetRoles: ['*'],
          readByUserIds: [],
          // Phone push goes to the assigned engineer only (owner decision 21 Oct 2026).
          push: { userIds: [engineerId], path: `/service-calls/${id}` },
        },
        session
      );
    }
    return patched;
  });

  // The client's app, after the work is safely saved. Deliberately not
  // awaited inside the transaction: a push service having a bad day must
  // never roll back an assignment.
  if (engineerId || appointmentDate) {
    const appointmentText = appointmentDate
      ? `${dayKeyUTC(appointmentDate)}${appointmentTime ? ` at ${appointmentTime}` : ''}`
      : '';
    await portalPush.notifyClient(
      appointmentDate ? 'visit_arranged' : 'engineer_assigned',
      {
        companyId: actorAuth.companyId,
        contractId: serviceCall.contractId,
        complaintId: String(id),
        complaintNumber: serviceCall.complaintNumber,
        engineerName,
        appointmentText,
      },
      deps
    );
  }

  return updated;
}

/* ================= Rescheduling a visit ================= */

/**
 * Owner request (4 Dec 2026): "in service call i want option for scheduled
 * visit to rescheduled to next date."
 *
 * Moving a visit was only possible through assignEngineer, which is the
 * wrong tool for it: that call rewrites engineerId unconditionally, so a
 * manager who opened Reassign only to change the date and left the engineer
 * box alone would take the engineer off the call. This does one thing --
 * the date, and the time if one is given -- and never touches the engineer.
 *
 * Owner decisions, same day:
 *   - the old date is not kept; the appointment is simply moved;
 *   - managers only, the same roles that may assign (admin, service_mgr);
 *   - the quick choices (tomorrow, +2 days, next week) are worked out in
 *     the browser and arrive here as an ordinary date, so there is one
 *     rule about what a valid new date is, not four.
 *
 * Only a visit that HAS a date can be moved. A call with no appointment yet
 * is not being rescheduled, it is being scheduled, and that is Assign.
 */
async function rescheduleVisit(id, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'reschedule a Service Call visit');

  const serviceCall = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!serviceCall) throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);
  if (serviceCall.status === 'Completed') {
    throw new ServiceError('A Completed Service Call cannot be rescheduled.', 'INVALID_STATUS_TRANSITION', 400);
  }
  if (!serviceCall.appointmentDate) {
    throw new ServiceError(
      'This Service Call has no visit date yet. Assign an engineer and a date first.',
      'NOT_SCHEDULED',
      400
    );
  }

  const raw = input && (input.appointmentDate || input.date);
  if (!raw) throw new ServiceError('A new visit date is required.', 'VALIDATION_ERROR', 400);
  const appointmentDate = new Date(raw);
  if (Number.isNaN(appointmentDate.getTime())) {
    throw new ServiceError('That is not a date.', 'VALIDATION_ERROR', 400);
  }

  const was = dayKeyUTC(serviceCall.appointmentDate);
  const now = dayKeyUTC(appointmentDate);
  /* The time is kept unless a new one is given, so moving the day alone
     does not quietly wipe "10:30" off the call. */
  const appointmentTime = input && (input.appointmentTime !== undefined || input.time !== undefined)
    ? String((input.appointmentTime !== undefined ? input.appointmentTime : input.time) || '')
    : (serviceCall.appointmentTime || '');

  if (was === now && appointmentTime === (serviceCall.appointmentTime || '')) {
    throw new ServiceError('That is the date the visit is already on.', 'VALIDATION_ERROR', 400);
  }

  const reason = input && typeof input.reason === 'string' ? input.reason.trim().slice(0, 200) : '';

  const updated = await deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    /* A date always means Scheduled -- the same rule assignEngineer
       follows -- so a call that was merely Assigned catches up. */
    const patched = await txnDeps.serviceCallRepo.update(
      actorAuth.companyId,
      id,
      { appointmentDate, appointmentTime, status: 'Scheduled' },
      session
    );
    const when = `${now}${appointmentTime ? ` ${appointmentTime}` : ''}`;
    await txnDeps.notificationRepo.create(
      {
        companyId: actorAuth.companyId,
        text: `Visit moved: PSC-${serviceCall.complaintNumber} (${serviceCall.customer}) ${was} -> ${when}`
          + (reason ? ` — ${reason}` : ''),
        date: todayDate(),
        targetRoles: ['admin', 'service_mgr'],
        readByUserIds: [],
        /* The engineer whose day just changed is told on their phone.
           Nobody is named when the call has no engineer on it yet. */
        push: serviceCall.engineerId
          ? { userIds: [String(serviceCall.engineerId)], roles: ['admin', 'service_mgr'], path: `/service-calls/${id}` }
          : { roles: ['admin', 'service_mgr'], path: `/service-calls/${id}` },
      },
      session
    );
    return patched;
  });

  /* The client's own app, after the move is safely saved -- never inside
     the transaction, for the reason assignEngineer gives. */
  await portalPush.notifyClient(
    'visit_arranged',
    {
      companyId: actorAuth.companyId,
      contractId: serviceCall.contractId,
      complaintId: String(id),
      complaintNumber: serviceCall.complaintNumber,
      appointmentText: `${now}${appointmentTime ? ` at ${appointmentTime}` : ''}`,
    },
    deps
  );

  return updated;
}

/* ================= Report draft ================= */

/**
 * PWA FACT (`saveReport(id,false)`, §8/§9): whole-object report replace, no
 * gate on any field, never touches `sig`, fires no notification. Editable
 * only pre-completion, by the assigned engineer or a manager.
 */
async function saveReportDraft(id, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const serviceCall = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!serviceCall) throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);
  if (serviceCall.status === 'Completed') {
    // PWA FACT: the report form is only rendered `if(s.status!=="Completed"&&(isEng||isMgr))`.
    throw new ServiceError('A Completed Service Call\'s report can no longer be edited.', 'INVALID_STATUS_TRANSITION', 400);
  }
  assertCanEditReport(actorAuth, serviceCall);

  const report = buildReport(input, await equipmentFromContract(serviceCall, actorAuth, deps));
  return deps.serviceCallRepo.update(actorAuth.companyId, id, { report });
}

/* ================= Completion ================= */

/**
 * PWA FACT (`saveReport(id,true)`, §11/§12/§13, exact verified order):
 * rebuild+replace report (no gate) -> signature check (SOLE hard guard) ->
 * signature write -> status="Completed" -> conditional Contract PM-slot
 * update (`due[0]` quirk, via contractService.completePmVisitForContract,
 * DO NOT FIX) -> conditional Chargeable Payment creation + finance notify
 * -> unconditional completion notify -> (PWA: save(); here: transaction
 * commit) -> customer-message preview.
 *
 * GENUINELY OPEN #1 (re-completion guard, SERVICECALL_DECISION_LOCK.md
 * §25.1): per explicit task instruction, NO rejection guard is added for
 * an already-Completed record (the PWA itself has none). Concurrency
 * safety (no duplicate Payment / no double-stamped Contract slot from a
 * network retry or a genuine race between two simultaneous completion
 * requests) is instead achieved via `serviceCallRepo.completeIfNotCompleted`
 * -- an ATOMIC conditional transition (the same class of primitive already
 * used by `enquiryRepo.markWonIfOpen`), inside one Mongo transaction with
 * the Contract-slot and Payment writes. A losing/retried call is never
 * rejected with an error; it silently receives the already-Completed
 * record back and performs NO side effects again -- an idempotent no-op,
 * not a business-rule guard.
 */
async function completeServiceCall(id, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const existing = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!existing) throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);
  assertCanEditReport(actorAuth, existing);

  const signature = input && (input.signature || input.clientSignatureImage);
  if (!signature) {
    // PWA FACT (§10/§11): `if(_sg&&_sg.empty){toast("Client signature required to complete the call");return}` -- the ONLY hard completion guard.
    throw new ServiceError('Client signature required to complete the call.', 'MISSING_SIGNATURE', 400);
  }

  // The client's own machine fills whatever the report left blank, so a
  // completed report carries it even when nobody retyped it on site.
  const report = buildReport(
    input && (input.report || input),
    await equipmentFromContract(existing, actorAuth, deps)
  );
  const missing = missingReportFields(report);
  if (missing.length) {
    throw new ServiceError(
      `Fill the service report before completing. Missing: ${missing.join(', ')}.`,
      'REPORT_INCOMPLETE',
      400
    );
  }
  // PWA FACT (vCall report form, index.html:3571/3579): the Service Type
  // select always submits a value, defaulting to "AMC" for PM calls and
  // "Chargeable" for complaints.
  if (report.serviceType === undefined) {
    report.serviceType = defaultServiceType(existing);
  }

  // PWA FACT: completion notification text uses `s.eng||U.name` -- the
  // assigned engineer's display NAME if one was ever assigned, else the
  // completing actor's own name. Resolved once, up front (a plain read,
  // not part of the atomic transition/transaction below).
  let completedByName = actorAuth.name || actorAuth.role;
  if (existing.engineerId && deps.userRepoForEnquiry) {
    const engineerUser = await deps.userRepoForEnquiry.findById(existing.engineerId);
    if (engineerUser && engineerUser.name) completedByName = engineerUser.name;
  }

  const result = await deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    const updated = await txnDeps.serviceCallRepo.completeIfNotCompleted(
      actorAuth.companyId,
      id,
      {
        report,
        clientSignatureImage: signature,
        status: 'Completed',
        completedAt: new Date(),
        reportToken: newReportToken(),
        // Owner decision (22 Oct 2026): the service manager sends the report
        // to the client from the company WhatsApp number.
        reportSendStatus: 'Pending',
        reportSendRequestedAt: new Date(),
      },
      session
    );

    if (!updated) {
      // Lost the atomic race (already Completed by a concurrent/retried
      // request) -- idempotent no-op, per the "no re-completion guard, but
      // no duplicate side effects" design above.
      const current = await txnDeps.serviceCallRepo.findById(actorAuth.companyId, id);
      return { serviceCall: current, completedNow: false };
    }

    if (updated.contractId && updated.type === 'PM') {
      // SERVICECALL_DECISION_LOCK.md §14/§15: reuse the existing Contract-facing
      // boundary EXACTLY as built -- do not reimplement PM-slot logic here.
      // Only a PM visit ticks off a scheduled visit: since 22 Oct 2026 a
      // complaint can also be linked to an AMC client, and fixing a
      // breakdown is not one of the contracted services.
      await contractService.completePmVisitForContract(updated.contractId, actorAuth, txnDeps, {
        assignedEngineerUserId: updated.engineerId,
        // Owner decision (23 Nov 2026): one AMC may cover several
        // addresses, so the visit is ticked off at the site this call was
        // actually at — not at whichever site the contract lists first.
        siteName: updated.site,
      });
    }

    if (report.serviceType === 'Chargeable' && report.amount > 0) {
      // SERVICECALL_DECISION_LOCK.md §13: exact field mapping, hardcoded
      // literal remark, always-null salesOrderId. Written directly via
      // paymentRepo (the same repository paymentService.js itself writes
      // through, and the same Payment schema) rather than through
      // paymentService.createManualPayment, because that function's
      // LEDGER_ROLES gate (finance/admin only) does not match the PWA's
      // actual ServiceCall-completion actor (the completing engineer or
      // service_mgr/admin) -- the PWA itself pushes this Payment directly
      // with no separate role check of its own (§14/§21.14: "Direct,
      // un-mediated Payment creation ... no separate Payment-service
      // abstraction exists in the PWA").
      await txnDeps.paymentRepo.create(
        {
          companyId: actorAuth.companyId,
          projectOrReference: `${updated.site} (PSC-${updated.complaintNumber})`,
          personName: updated.customer,
          phone: updated.phone,
          amount: report.amount,
          remark: 'Chargeable service call',
          lastCallDate: null,
          discussionNotes: '',
          nextCallDate: null,
          status: 'Pending',
          salesOrderId: null,
          milestoneIndex: null,
          partPayments: [],
          raisedToFinance: null,
          receivedDate: null,
        },
        session
      );
      // PWA FACT (§14/§15): `notify(["finance"], "Chargeable service PSC-"+psc+" completed — "+money(amount)+" to collect from "+customer)`.
      await txnDeps.notificationRepo.create(
        {
          companyId: actorAuth.companyId,
          text: `Chargeable service PSC-${updated.complaintNumber} completed — ${money(report.amount)} to collect from ${updated.customer}`,
          date: todayDate(),
          targetRoles: ['finance'],
          readByUserIds: [],
        },
        session
      );
    }

    // PWA FACT (§11/§15): unconditional -- fires regardless of the Contract/Payment branches above.
    // Since 22 Oct 2026 this is also the service manager's "send the report"
    // request: the phone notification opens the call, where Send is waiting.
    await txnDeps.notificationRepo.create(
      {
        companyId: actorAuth.companyId,
        text: `PSC-${updated.complaintNumber} completed by ${completedByName} — ${updated.customer}`,
        date: todayDate(),
        targetRoles: ['service_mgr', 'admin'],
        readByUserIds: [],
        push: { path: `/service-calls/${updated.id}` },
      },
      session
    );

    return { serviceCall: updated, completedNow: true };
  });

  const company = await loadCompany(actorAuth, deps);
  const sc = result.serviceCall;
  const customerMessage =
    sc.type === 'PM'
      ? msgPMdone(sc.complaintNumber, dayKeyUTC(sc.appointmentDate), sc.appointmentTime, company)
      : msgDone(sc.complaintNumber, company);

  if (result.completedNow) {
    await portalPush.notifyClient('work_completed', {
      companyId: actorAuth.companyId,
      contractId: sc.contractId,
      complaintId: String(sc.id),
      complaintNumber: sc.complaintNumber,
    }, deps);
  }

  return { serviceCall: sc, completedNow: result.completedNow, customerMessage, reportToken: sc.reportToken || null };
}

/* ================= Sending the report (owner decision 22 Oct 2026) ================= */

/**
 * Completed calls whose report the service manager has not sent yet — the
 * "Reports to send" list. Only the people who hold the company WhatsApp
 * number (admin, service manager) see it.
 */
/**
 * Throw a service call away (owner request, 19 Nov 2026: "Need service call
 * delete option for admin").
 *
 * Admin only — the register is the company's record of what was promised
 * and what was done, so everybody else corrects a call rather than erasing
 * it. The deletion is permanent: there is no trash to take it back out of.
 *
 * A payment raised when a chargeable call was completed is NOT deleted with
 * it. Money collected, or still to be collected, is finance's record and
 * does not disappear because the call behind it was removed; it is deleted
 * on the Payments screen if that is really what is wanted.
 */
async function deleteServiceCall(id, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  if (actorAuth.role !== 'admin') {
    throw new ServiceError('Only an admin can delete a service call.', 'FORBIDDEN', 403);
  }
  const existing = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!existing) throw new ServiceError('Service call not found.', 'NOT_FOUND', 404);
  await deps.serviceCallRepo.deleteById(actorAuth.companyId, id);
  return { deletedServiceCallId: String(id), complaintNumber: existing.complaintNumber || null };
}

async function listReportsToSend(actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'see the reports waiting to be sent');
  const all = applyDivision(await deps.serviceCallRepo.listByCompany(actorAuth.companyId), actorAuth, {});
  const names = await engineerNameMap(actorAuth, deps);
  return all
    .filter((c) => c.status === 'Completed' && c.reportSendStatus === 'Pending')
    .sort((a, b) => new Date(b.completedAt || 0) - new Date(a.completedAt || 0))
    .map((c) => ({
      id: c.id,
      complaintNumber: c.complaintNumber,
      type: c.type,
      customer: c.customer,
      phone: c.phone,
      site: c.site,
      coverage: c.coverage || null,
      completedAt: c.completedAt || null,
      engineer: c.engineerId ? names.get(String(c.engineerId)) || '' : '',
    }));
}

/** Records that the service manager sent the report to the client. */
async function markReportSent(id, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageServiceCalls(actorAuth, 'send the service report to the client');
  const call = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!call) throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);
  if (call.status !== 'Completed') {
    throw new ServiceError('The report can be sent once the call is completed.', 'NOT_COMPLETED', 400);
  }
  return deps.serviceCallRepo.update(actorAuth.companyId, id, {
    reportSendStatus: 'Sent',
    reportSentAt: new Date(),
    reportSentByUserId: actorAuth.userId || null,
  });
}

/* ================= Service Report PDF (owner decision 21 Oct 2026) ================= */

const REPORT_TOKEN_RE = /^[a-f0-9]{48}$/;

function newReportToken() {
  return crypto.randomBytes(24).toString('hex');
}

/**
 * The client-facing link for a completed call's PDF report. Any member of
 * the call's company may fetch it (same tenant-only gate as reading the
 * call). Calls completed before this feature get a token on first request.
 */
async function getReportLink(id, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const serviceCall = await deps.serviceCallRepo.findById(actorAuth.companyId, id);
  if (!serviceCall) throw new ServiceError('Service Call not found.', 'NOT_FOUND', 404);
  if (serviceCall.status !== 'Completed') {
    throw new ServiceError('The service report is available once the call is completed.', 'NOT_COMPLETED', 400);
  }
  if (serviceCall.reportToken) return { reportToken: serviceCall.reportToken };
  const updated = await deps.serviceCallRepo.setReportTokenIfMissing(actorAuth.companyId, id, newReportToken());
  return { reportToken: updated.reportToken };
}

/**
 * Public (no login) PDF for the client, addressed only by the unguessable
 * token in the link they received. Returns { filename, pdf }.
 */
async function renderPublicServiceReport(token, deps) {
  if (typeof token !== 'string' || !REPORT_TOKEN_RE.test(token)) {
    throw new ServiceError('Service report not found.', 'NOT_FOUND', 404);
  }
  const serviceCall = await deps.serviceCallRepo.findByReportToken(token);
  if (!serviceCall || serviceCall.status !== 'Completed') {
    throw new ServiceError('Service report not found.', 'NOT_FOUND', 404);
  }
  const company = (await deps.companyRepo.findById(serviceCall.companyId)) || {};
  let engineerName = '';
  if (serviceCall.engineerId && deps.userRepoForEnquiry) {
    const eng = await deps.userRepoForEnquiry.findById(serviceCall.engineerId);
    if (eng && String(eng.companyId) === String(serviceCall.companyId)) engineerName = eng.name || '';
  }
  // Loaded on demand so the rest of the Service Call module never depends on
  // the PDF library being installed.
  const { buildServiceReportPdf } = require('./serviceReportPdf');
  const pdf = await buildServiceReportPdf({ company, serviceCall, engineerName });
  return { filename: `Service-Report-PSC-${serviceCall.complaintNumber}.pdf`, pdf };
}

/**
 * List engineer candidates for the service-call engineer-assignment UI.
 * Infrastructure-only addition (same pattern as projectService.listEngineerCandidates):
 * the PWA resolves names from its client-side users collection; we expose a
 * dedicated endpoint so the frontend can populate the assignment dropdown
 * without admin-level access to the full users list.
 */
async function listEngineerCandidates(actorAuth, deps) {
  assertCompanyContext(actorAuth);
  if (!deps.userRepoForEnquiry || typeof deps.userRepoForEnquiry.listByCompany !== 'function') {
    return [];
  }
  const users = await deps.userRepoForEnquiry.listByCompany(actorAuth.companyId);
  return users
    .filter((u) => ENGINEER_CANDIDATE_ROLES.includes(u.role))
    .map((u) => ({ id: u.id, name: u.name, role: u.role }));
}

module.exports = {
  listMyServiceCalls,
  registerComplaint,
  schedulePM,
  getServiceCall,
  listServiceCalls,
  getOpenServiceCalls,
  exportServiceCallsCsv,
  assignEngineer,
  rescheduleVisit,
  editServiceCallClient,
  saveReportDraft,
  completeServiceCall,
  deleteServiceCall,
  listEngineerCandidates,
  // exported for tests / reuse
  MANAGE_ROLES,
  ENGINEER_CANDIDATE_ROLES,
  UNATTENDED_AFTER_HOURS,
  unattendedHours,
  withAttentionFlags,
  CHECKLIST_KEYS,
  CHECKLIST_VALUES,
  PART_ACTIONS,
  GAS_TYPES,
  coverageFor,
  defaultServiceType,
  listReportsToSend,
  markReportSent,
  missingReportFields,
  getReportLink,
  renderPublicServiceReport,
  SERVICE_TYPES,
  msgReg,
  msgPM,
  msgDone,
  msgPMdone,
  money,
};
