'use strict';

const { ServiceError } = require('../errors');
const amcInstalments = require('./shared/amcInstalments');
const { buildContacts, primaryPhone } = require('./shared/contacts');
const { DIVISIONS } = require('../models/shared/enums');
const { ROLE_DIVISION_MAP } = require('../auth/roleDivision');
const projectService = require('./projectService');
/* The warranty a finished project becomes. Shared with projectService,
   which now raises it by itself when a project is completed (owner,
   12 Dec 2026), so both build the same record. */
const {
  monthKeyUTC,
  generateScheduledVisits,
  computeOneYearWarrantyEndDate,
  warrantyFromProject,
} = require('./shared/warranty');

/* Stayed here when the warranty maths moved out: nothing else uses it. */
function dayKeyUTC(d) {
  const date = d instanceof Date ? d : new Date(d);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Contract (AMC / Warranty) business/application layer.
 *
 * Source of truth: new-app/docs/PWA_COVERAGE_AUDIT_CONTRACT.md (442-line
 * independent functional audit of MEP_PROJECTS_PWA/index.html's Contract/
 * AMC/PM code — §§3-21) and new-app/docs/CONTRACT_DECISION_LOCK.md (469
 * lines, locking all 15 Contract/ServiceCall decisions the audit raised).
 * Every PWA-demonstrated behavior — including its quirks, asymmetries, and
 * the total absence of edit/delete/role-enforcement — is reproduced
 * exactly, per the locked "preserve PWA exactly" principle, EXCEPT the two
 * named infrastructure/security exceptions below.
 *
 * SCOPE: this module implements Contract only. ServiceCall, Inventory, and
 * every other module remain explicitly out of scope (per instruction) —
 * the only ServiceCall-facing surface this module exposes is the minimal
 * boundary a future ServiceCall implementation would need to call
 * (`computePmDueIndexes`/`completePmVisitForContract`, see Decision 4/12 of
 * CONTRACT_DECISION_LOCK.md, §7 "Contract -> ServiceCall boundary").
 *
 * The two infrastructure/security exceptions applied here (ground rules +
 * CONTRACT_DECISION_LOCK.md Decisions 6 and 10):
 *  1. Real server-side role enforcement reproducing the PWA's own VISIBLE
 *     role intent (the PWA itself has zero function-level role checks
 *     anywhere in the Contract code path — see assertCanManageContracts
 *     below).
 *  2. Reuse of projectService's existing prepareServiceConversion/
 *     isEligibleForServiceConversion eligibility stub as the safety gate
 *     for Project -> Contract conversion (Decision 10) — no ADDITIONAL
 *     eligibility condition is introduced beyond the PWA's own UI-visible
 *     one (status==="Completed" && division!=="MEP").
 *
 * DO NOT FIX list (CONTRACT_DECISION_LOCK.md §6) — every one of these is
 * intentionally preserved, not corrected, by this module:
 *  - No Contract edit/delete function exists, and none is added (Decisions
 *    2-3). This module exposes create + read + the one automatic
 *    `completedDate` stamp only.
 *  - Duplicate manual creation and duplicate Project->Contract conversion
 *    are never blocked (Decisions 9, and audit §18 #10).
 *  - Expired contracts continue to surface in the PM-Due computation
 *    forever (Decision 11).
 *  - `category` (AMC vs Warranty) is a label-only distinction — zero
 *    behavioral difference anywhere (Decision 15).
 *  - ServiceCall completion stamps the FIRST CURRENTLY-DUE scheduled-visit
 *    slot, recomputed fresh, never a slot specific to the triggering
 *    ServiceCall (Decision 4) — see completePmVisitForContract below.
 *  - `phone`/`email` are hardcoded blank ("") on Project->Contract
 *    (Warranty) conversion — never copied from the originating
 *    Project/SalesOrder contact (Decision 6 of PROJECT_DECISION_LOCK.md /
 *    audit §4/§18 #7).
 *  - Manual AMC/Warranty creation fires ZERO notifications, asymmetric
 *    with the conversion path's notification (Decision 7).
 *  - No Contract->Payment linkage of any kind, ever (Decision 1).
 *  - No Contract display/reference number (Decision 13).
 *  - Contract<->ServiceCall stays one-way: no reverse array/history is
 *    stored on Contract (Decision 12).
 *  - The 4-visit display/export cap for a Monthly (12-visit) contract's
 *    CSV export is preserved exactly (Decision 5) — see exportContractsCsv.
 *
 * STORAGE-LAYER RECONCILIATION (Decision 8, explicitly flagged in
 * CONTRACT_DECISION_LOCK.md as an open tension for whoever builds this
 * layer): the PWA's manual `saveContract()` stores `end` with NO fallback
 * and NO validation — a blank string is accepted and, combined with
 * `contractStatus()`'s plain string comparison, immediately reads as
 * "Expired" (a blank string sorts before any real date string). Mongo has
 * no equivalent of "an absent-but-present empty string" for a Date field,
 * so Contract.js's `endDate` was changed from `required: true` to
 * `default: null` (see that file's own comment) — a storage-representation
 * necessity, not a business-validation change: no create-Contract call is
 * ever rejected for omitting `end`, exactly matching the PWA. This
 * module's computeContractStatus treats a null endDate as unconditionally
 * "before any real date" (i.e. always Expired), reproducing the PWA's
 * observable outcome exactly, and exportContractsCsv prints a blank End
 * column for a null endDate (matching the PWA's own blank-string display),
 * never a fabricated sentinel date.
 */

// Owner request (14 Nov 2026): the Solar Manager runs the solar side end to
// end, so it creates and manages AMC / Warranty clients like the service
// manager does — but only within its own division (see divisionScope below).
const MANAGE_ROLES = Object.freeze(['admin', 'service_mgr', 'solar_pm']); // PWA FACT (§13) + solar_pm.
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function assertCompanyContext(actorAuth) {
  if (!actorAuth || !actorAuth.companyId) {
    throw new ServiceError('No company context for this account.', 'NO_COMPANY_CONTEXT', 403);
  }
}

/**
 * The division a login is confined to, or null for a login that sees them
 * all. Owner request (14 Nov 2026) — the same role-to-division table every
 * other screen already scopes by, now applied to AMC clients too.
 */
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
 * CONTRACT_DECISION_LOCK.md Decision 6: real server-side enforcement of the
 * PWA's own VISIBLE role intent for Contract create (both paths), PM-
 * schedule/ServiceCall creation (out of scope here — reserved for a future
 * ServiceCall module to call), and reports/CSV export. Do NOT add any
 * restriction beyond this (e.g. no division-scoping — Contract is not
 * division-scoped in the PWA at all, audit §2).
 */
function assertCanManageContracts(actorAuth, actionDescription) {
  if (!MANAGE_ROLES.includes(actorAuth.role)) {
    throw new ServiceError(
      `Role "${actorAuth.role}" is not permitted to ${actionDescription || 'manage Contracts'} (must be admin or service_mgr).`,
      'FORBIDDEN',
      403
    );
  }
}

/**
 * PWA FACT (`vCall()`'s report-editing gate, §10, reused by Decision 6 for
 * PM-visit completion): the assigned engineer (identity match) OR
 * admin/service_mgr. `assignedEngineerUserId` is supplied by the (not yet
 * implemented) ServiceCall completion caller — this module has no
 * ServiceCall data of its own to derive it from.
 */
function assertCanCompletePmVisit(actorAuth, assignedEngineerUserId) {
  if (MANAGE_ROLES.includes(actorAuth.role)) return;
  if (assignedEngineerUserId && String(assignedEngineerUserId) === String(actorAuth.userId)) return;
  throw new ServiceError(
    `Role "${actorAuth.role}" is not permitted to mark a PM visit complete (must be the assigned engineer, admin, or service_mgr).`,
    'FORBIDDEN',
    403
  );
}

function todayDate() {
  return new Date();
}

// PWA FACT: today()/thisMonth() both derive from `toISOString()`, i.e. a
// UTC-based day/month key — reproduced here with explicit UTC accessors so
// server behavior does not depend on the host process's local timezone
// (a deterministic infra choice, not a business change: every valid
// PWA-representable date still produces the same Active/Expiring/Expired
// and due/not-due outcomes).
function dateOnlyUTC(d) {
  const date = d instanceof Date ? d : new Date(d);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * PWA FACT (`contractStatus`, §6/§11, re-verified literally): Expired if
 * `end < today`; else Expiring Soon if `today >= end-45days`; else Active.
 * A null `endDate` (Decision 8's storage reconciliation for a blank manual
 * `end`) is treated as "before any real date" — i.e. unconditionally
 * Expired, matching the PWA's own `""` < any real date-string outcome.
 */
function computeContractStatus(contract, refDate) {
  const today = dateOnlyUTC(refDate || todayDate());
  if (!contract.endDate) return 'Expired';
  const end = dateOnlyUTC(contract.endDate);
  if (end.getTime() < today.getTime()) return 'Expired';
  const soonThreshold = new Date(end.getTime() - 45 * MS_PER_DAY);
  if (today.getTime() >= soonThreshold.getTime()) return 'Expiring Soon';
  return 'Active';
}

/**
 * PWA FACT (`pmDue`, §6, re-verified literally): a scheduled-visit index is
 * due iff not completed AND its month <= the current month (string/
 * lexicographic comparison of "YYYY-MM" values). Computed entirely
 * independently of contractStatus — an Expired contract's overdue visits
 * still surface here forever (Decision 11, DO NOT FIX).
 */
function computePmDueIndexes(contract, refDate) {
  const tm = monthKeyUTC(refDate || todayDate());
  const out = [];
  (contract.scheduledVisits || []).forEach((visit, i) => {
    if (!visit.completedDate && visit.month <= tm) out.push(i);
  });
  return out;
}

/**
 * Every site under this contract, the contract's own first.
 *
 * Owner decision (23 Nov 2026): one AMC may cover more than one address —
 * "Kapil Agency has a site in Baner and Nana Peth" — on one amount, with
 * the visits and the machine details held per site so the PM calendar
 * still says which site to attend.
 *
 * Site 0 IS the contract's own `site`/`capacity`/`make`/`scheduledVisits`.
 * A contract written before this existed is simply a contract with one
 * site, so nothing had to be migrated and nothing that reads
 * `contract.site` had to change.
 */
function sitesOf(contract) {
  const first = {
    index: 0,
    name: contract.site || '',
    capacity: contract.capacity || '',
    make: contract.make || '',
    equipmentModel: contract.equipmentModel || '',
    equipmentType: contract.equipmentType || '',
    scheduledVisits: contract.scheduledVisits || [],
  };
  const rest = (contract.extraSites || []).map((x, i) => ({
    index: i + 1,
    name: x.name || '',
    capacity: x.capacity || '',
    make: x.make || '',
    equipmentModel: x.equipmentModel || '',
    equipmentType: x.equipmentType || '',
    scheduledVisits: x.scheduledVisits || [],
  }));
  return [first, ...rest];
}

/** The site of this contract whose name matches, or the first one. */
function siteIndexFor(contract, siteName) {
  const key = String(siteName || '').trim().toLowerCase();
  if (!key) return 0;
  const found = sitesOf(contract).find((s) => String(s.name || '').trim().toLowerCase() === key);
  return found ? found.index : 0;
}

/**
 * Due visits across every site: the same rule as computePmDueIndexes, asked
 * once per site, so a two-site contract can have Baner overdue while Nana
 * Peth is up to date.
 */
function computePmDueBySite(contract, refDate) {
  const tm = monthKeyUTC(refDate || todayDate());
  const out = [];
  for (const site of sitesOf(contract)) {
    site.scheduledVisits.forEach((visit, i) => {
      if (!visit.completedDate && visit.month <= tm) {
        out.push({ siteIndex: site.index, siteName: site.name, visitIndex: i, month: visit.month });
      }
    });
  }
  return out;
}

/**
 * The sites given on a create or an edit, cleaned up.
 *
 * A site keeps the visits it already had — matched by name, because that is
 * what the person on the screen is editing — and a site added today is
 * given its own schedule from the same start date and frequency as the
 * rest of the contract. Renaming a site keeps its position, and so keeps
 * its visits.
 */
function buildExtraSites(input, { startDate, amcType, existing = [] }) {
  if (!Array.isArray(input)) return null;
  const byName = new Map(
    (existing || []).map((x) => [String(x.name || '').trim().toLowerCase(), x])
  );
  const out = [];
  const seen = new Set();
  input.forEach((row, i) => {
    const name = String((row && row.name) || '').trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    // Same position as before, or the same name as before: keep its visits.
    const was = byName.get(key) || existing[i] || null;
    out.push({
      name,
      capacity: String((row && row.capacity) || '').trim(),
      make: String((row && row.make) || '').trim(),
      equipmentModel: String((row && row.equipmentModel) || '').trim(),
      equipmentType: String((row && row.equipmentType) || '').trim(),
      scheduledVisits: was && was.scheduledVisits && was.scheduledVisits.length
        ? was.scheduledVisits
        : generateScheduledVisits(startDate, amcType),
    });
  });
  return out;
}

/* ================= CREATION ================= */

/**
 * PWA FACT (`saveContract`, §4 Path B, §8): the only client-side validation
 * anywhere in either creation path is non-empty `site`. Every other field
 * — including a fully blank customer/phone/email/amount/end — is accepted
 * as-is. `start` falls back to today if blank; `amount` falls back to 0 if
 * non-numeric; `end` has NO fallback (Decision 8, see class doc). Schedule
 * is generated from the contract's own `start`, per the selected
 * `amcType`. No notification fires (Decision 7 — asymmetric with
 * conversion). No Payment is ever created (Decision 1).
 */
async function createManualContract(input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageContracts(actorAuth, 'create a Contract');

  const site = input && typeof input.site === 'string' ? input.site.trim() : '';
  if (!site) {
    throw new ServiceError('Site name required.', 'VALIDATION_ERROR', 400); // PWA FACT: the one enforced field.
  }

  const startDate = input && input.start ? new Date(input.start) : todayDate();
  const endDate = input && input.end ? new Date(input.end) : null; // PWA FACT (Decision 8): no fallback.
  const amcType = (input && input.amcType) || 'Quarterly'; // PWA FACT: select defaults to Quarterly.
  const category = (input && input.category) || 'AMC'; // PWA FACT: select defaults to AMC.
  const amount = Number(input && input.amount) || 0; // PWA FACT.
  // Owner request (5 Nov 2026): the people at the site, each with a name and
  // a designation. `phone` below is still the client's main number.
  const contacts = buildContacts(input && input.contacts) || [];
  // Owner request (14 Nov 2026): say which division the cover belongs to.
  // A division-confined login can only register its own division's clients,
  // and its division is filled in for it when nothing was chosen.
  const scope = divisionScope(actorAuth);
  const asked = readDivision(input && input.division);
  if (scope && asked && asked !== scope) {
    throw new ServiceError(`This login can only register ${scope} clients.`, 'FORBIDDEN', 403);
  }
  // The field is an enum with no blank member. A client registered without a
  // division leaves it OFF the document rather than writing '', which the
  // schema refuses outright — the same rule the service calls follow, and
  // the same shape every client registered before 14 Nov already has.
  const division = scope || asked || '';

  const contract = await deps.contractRepo.create({
    companyId: actorAuth.companyId,
    customer: (input && input.customer) || '',
    ...(division ? { division } : {}),
    phone: primaryPhone((input && input.phone) || '', contacts),
    contacts,
    email: (input && input.email) || '',
    site,
    // Where that site is — Baner, Nana Peth (owner, 23 Nov 2026).
    address: (input && input.address) || '',
    // Which client this is, when it was raised from the directory
    // (24 Nov 2026) — see the note on the model.
    clientId: (input && input.clientId) || null,
    capacity: (input && input.capacity) || '',
    // The machine under cover (owner request, 19 Nov 2026) — it fills the
    // service report of every visit to this client.
    make: (input && input.make) || '',
    equipmentModel: (input && input.equipmentModel) || '',
    equipmentType: (input && input.equipmentType) || '',
    startDate,
    endDate,
    amcType,
    category,
    amount,
    scheduledVisits: generateScheduledVisits(startDate, amcType),
    // The other addresses this one AMC covers (23 Nov 2026). Each gets its
    // own schedule from the same start date and frequency.
    extraSites: buildExtraSites((input && input.extraSites) || [], { startDate, amcType }) || [],
    originatingProjectId: null,
  });
  return contract;
}

/**
 * Project -> Warranty Contract conversion. PWA FACT (`convertToService`,
 * §4 Path A, §18 #5-#7): hardcoded `category="Warranty"`, `amount=0`,
 * `amcType="Quarterly"` (always 4 quarterly visits), 1-year term, blank
 * `phone`/`email`, `customer`=Project.customer||Project.name, `site`=
 * Project.name, `capacity`=Project.capacity, `originatingProjectId`=
 * Project.id. Fires the conversion notification. Sets
 * `Project.status="In Service"` unconditionally (no re-check of the prior
 * status inside this function itself, matching the PWA — the ONLY
 * eligibility re-check is the one already performed by
 * projectService.isEligibleForServiceConversion, per Decision 10). Never
 * creates a Payment, never creates a ServiceCall. Duplicate conversion of
 * the same Project is NOT guarded (Decision 9) — calling this twice for
 * the same project simply produces two independent Contracts, exactly
 * matching the PWA.
 */
async function convertProjectToContract(projectId, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  // PWA FACT (§18): the conversion button itself is rendered only for
  // service_mgr/admin — reproduced here, matching
  // projectService.prepareServiceConversion's own role gate exactly.
  if (!MANAGE_ROLES.includes(actorAuth.role)) {
    throw new ServiceError(`Role "${actorAuth.role}" is not permitted to approve commissioning.`, 'FORBIDDEN', 403);
  }

  const project = await deps.projectRepo.findById(actorAuth.companyId, projectId);
  if (!project) throw new ServiceError('Project not found.', 'NOT_FOUND', 404);

  // CONTRACT_DECISION_LOCK.md Decision 10: reuse the existing eligibility
  // stub verbatim -- do NOT add any additional condition (e.g. no
  // "no prior Contract from this project" guard -- Decision 9 explicitly
  // forbids that).
  if (!projectService.isEligibleForServiceConversion(project)) {
    throw new ServiceError('Project is not eligible for service conversion (must be Completed and not MEP).', 'NOT_ELIGIBLE', 400);
  }

  const startDate = todayDate();

  return deps.withTransaction(deps, async (txnDeps) => {
    const { session } = txnDeps;
    const contract = await txnDeps.contractRepo.create(
      {
        companyId: actorAuth.companyId,
        /* The same record projectService raises by itself when a project is
           completed -- see services/shared/warranty.js. */
        ...warrantyFromProject(project, startDate),
      },
      session
    );

    // PWA FACT: unconditional -- no re-check of the prior status here (only
    // the eligibility check above, matching Decision 10's scope exactly).
    await txnDeps.projectRepo.update(actorAuth.companyId, projectId, { status: 'In Service' }, session);

    await txnDeps.notificationRepo.create(
      {
        companyId: actorAuth.companyId,
        text: `Commissioning approved: "${project.name}" converted to Service project — 1 year warranty, quarterly PM scheduled.`,
        date: todayDate(),
        targetRoles: ['service_mgr', 'admin'],
        readByUserIds: [],
      },
      session
    );

    return contract;
  });
}

/* ================= READ / SEARCH / DASHBOARD ================= */

async function getContract(contractId, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);
  // Owner request (14 Nov 2026): the same rule as the list — a
  // division-confined login cannot reach another division's client by id.
  const scope = divisionScope(actorAuth);
  if (scope && contract.division && contract.division !== scope) {
    throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);
  }
  // Every site this AMC covers, the contract's own first (23 Nov 2026), so
  // the screen can list them without knowing how they are stored. The
  // payment is presented the same way the history page presents it (14 Dec
  // 2026), so a cover settled in parts reads the same wherever it is read.
  return { ...contract, sites: sitesOf(contract), payment: paymentOf(contract) };
}

// PWA FACT (`vPM`'s `hit(c,[...])`, §14, re-verified literally): ten-field
// case-insensitive substring search, no other filters, no sorting.
function contractMatchesQuery(contract, q) {
  const blob = [
    contract.customer, contract.phone, contract.email, contract.site, contract.capacity,
    contract.amcType, contract.category, contract.division,
    contract.startDate ? dayKeyUTC(contract.startDate) : '',
    contract.endDate ? dayKeyUTC(contract.endDate) : '',
    contract.amount !== undefined && contract.amount !== null ? String(contract.amount) : '',
    // The people at the site are searchable too — the team looks a client up
    // by whoever they deal with there as often as by the site's name.
    ...(contract.contacts || []).flatMap((c) => [c.name, c.designation, c.phone]),
  ]
    .filter((v) => v !== undefined && v !== null)
    .join(' ')
    .toLowerCase();
  return blob.indexOf(q) >= 0;
}

/**
 * PWA FACT (`vPM`, §14): company-scoped, ten-field substring search, NO
 * sorting/reordering beyond natural (insertion) order -- unlike Project's
 * list, `vPM()` never reverses `mine(DB.contracts)`. Any authenticated
 * company member may call this (view is menu-gated only in the PWA, with
 * no division restriction -- §2/§13) -- CONTRACT_DECISION_LOCK.md Decision
 * 6 only requires server-side enforcement for CREATE/PM-schedule/reports,
 * not for viewing the list.
 */
async function listContracts(actorAuth, { filters = {} } = {}, deps) {
  assertCompanyContext(actorAuth);
  const all = await deps.contractRepo.listByCompany(actorAuth.companyId);
  const rows = applyDivision(all, actorAuth, filters);
  const q = filters.q ? String(filters.q).toLowerCase() : '';
  const found = q ? rows.filter((c) => contractMatchesQuery(c, q)) : rows;
  return withCallCounts(await withSource(found, actorAuth, deps), actorAuth, deps);
}

/**
 * How the service calls under each record stand (owner request, 14 Dec
 * 2026: "each AMC should have their service history how many calls are
 * registered under them how many are completed how many are assigned and
 * how many are scheduled").
 *
 * One pass over the company's calls rather than a query per record, so a
 * list of two hundred AMCs still costs one read. A call that names no
 * contract belongs to nobody here and is not counted anywhere.
 */
function tallyCallsByContract(calls) {
  const byContract = new Map();
  for (const call of calls || []) {
    if (!call || !call.contractId) continue;
    const key = String(call.contractId);
    const row = byContract.get(key) || { total: 0, Registered: 0, Assigned: 0, Scheduled: 0, Completed: 0 };
    row.total += 1;
    if (row[call.status] !== undefined) row[call.status] += 1;
    byContract.set(key, row);
  }
  return byContract;
}

/** The zero every record starts from, so no screen has to guard for absence. */
const noCalls = () => ({ total: 0, Registered: 0, Assigned: 0, Scheduled: 0, Completed: 0 });

async function withCallCounts(rows, actorAuth, deps) {
  if (!rows.length || !deps.serviceCallRepo || !deps.serviceCallRepo.listByCompany) {
    return rows.map((c) => ({ ...c, calls: noCalls() }));
  }
  let byContract = new Map();
  try {
    byContract = tallyCallsByContract(await deps.serviceCallRepo.listByCompany(actorAuth.companyId));
  } catch {
    /* A list that cannot count the calls is still a usable list. */
  }
  return rows.map((c) => ({ ...c, calls: byContract.get(String(c.id || c._id)) || noCalls() }));
}

/**
 * Where each record came from (owner request, 12 Dec 2026: "I should know
 * from where this AMC record came").
 *
 * A warranty raised by a finished project says which project, by name. A
 * record somebody typed in says so. Nothing is guessed: a record whose
 * project has since been deleted reads "From a project" without a name
 * rather than quietly becoming "added by hand", which would be a lie.
 */
async function withSource(rows, actorAuth, deps) {
  const needed = rows.some((c) => c.originatingProjectId);
  let names = new Map();
  if (needed && deps.projectRepo && deps.projectRepo.listByCompany) {
    try {
      const projects = await deps.projectRepo.listByCompany(actorAuth.companyId);
      names = new Map(projects.map((p) => [String(p.id || p._id), p.name || '']));
    } catch {
      /* A list that cannot name the projects is still a usable list. */
    }
  }
  return rows.map((c) => {
    if (!c.originatingProjectId) {
      /* Won on a quotation (14 Dec 2026) — the third way a record arrives. */
      if (c.originatingQuotationId) {
        return {
          ...c,
          source: 'quotation',
          sourceLabel: 'Won on a quotation',
          sourceProjectId: null,
          sourceQuotationId: String(c.originatingQuotationId),
        };
      }
      return { ...c, source: 'manual', sourceLabel: 'Added by hand', sourceProjectId: null };
    }
    const id = String(c.originatingProjectId);
    const name = names.get(id);
    return {
      ...c,
      source: 'project',
      sourceLabel: name ? `From project: ${name}` : 'From a project',
      sourceProjectId: id,
    };
  });
}

/**
 * Owner request (14 Nov 2026). Two things at once, and the order matters:
 * a division-confined login never sees another division's clients, whatever
 * it asks for; a login that sees them all may narrow the list to one.
 * Admin asking for "Solar" gets exactly the solar clients, and anything
 * registered before the field existed shows only in the unfiltered list.
 */
function onlyMyDivision(rows, actorAuth) {
  const scope = divisionScope(actorAuth);
  return scope ? rows.filter((c) => c.division === scope) : rows;
}

function applyDivision(rows, actorAuth, filters) {
  const scope = divisionScope(actorAuth);
  const asked = filters && filters.division ? String(filters.division) : '';
  const want = scope || (DIVISIONS.includes(asked) ? asked : '');
  if (!want) return rows;
  return rows.filter((c) => c.division === want);
}

/**
 * PWA FACT (`pmDuePanel`, §14): every currently-due visit across every
 * company contract, flattened to one row per {contract,visitIndex} pair --
 * a contract with 2 simultaneously-due visits appears twice. Expired
 * contracts are NOT excluded (Decision 11, DO NOT FIX).
 */
/* ================= AMC client record (owner request, 22 Oct 2026) ================= */

const PAYMENT_ROLES = Object.freeze(['admin', 'service_mgr', 'finance']);
const PAYMENT_MODES = Object.freeze(['Bank Transfer/NEFT', 'Cheque', 'UPI', 'Cash', 'RTGS']);

/**
 * The cover's payment as every screen should read it.
 *
 * Owner request (14 Dec 2026): "some of the old AMC have part payment I
 * need option to edit and add it." A cover settled in pieces is read from
 * its pieces -- `amountPaid` is their sum and `paidOn` the latest of them
 * -- while one marked paid in a single go, which is every record written
 * before this, keeps reading exactly as it did. `balance` is what is still
 * owed, never below zero, so no screen has to work it out for itself.
 */
function paymentOf(contract) {
  const p = (contract && contract.payment) || {};
  const parts = Array.isArray(p.parts) ? p.parts : [];
  const base = p.status
    ? p
    : { status: 'Pending', amountPaid: 0, paidOn: null, mode: '', reference: '' };
  if (!parts.length) {
    const owed = Math.max(0, (Number(contract && contract.amount) || 0) - (Number(base.amountPaid) || 0));
    return { ...base, parts: [], amountPaid: Number(base.amountPaid) || 0, balance: owed };
  }
  const amountPaid = parts.reduce((n, x) => n + (Number(x.amount) || 0), 0);
  const latest = parts.reduce((d, x) => {
    const at = x.date ? new Date(x.date) : null;
    return at && (!d || at > d) ? at : d;
  }, null);
  return {
    ...base,
    parts,
    amountPaid,
    paidOn: latest,
    balance: Math.max(0, (Number(contract && contract.amount) || 0) - amountPaid),
  };
}

/** A part payment as it is stored, from whatever the screen sent. */
function readPartPayment(input, actorAuth) {
  const src = input || {};
  // A blank box is not a payment of nothing — it is a box nobody filled in.
  if (src.amount === '' || src.amount === null || src.amount === undefined) {
    throw new ServiceError('Enter the amount paid.', 'VALIDATION_ERROR', 400);
  }
  const amount = Number(src.amount);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new ServiceError('Enter the amount paid.', 'VALIDATION_ERROR', 400);
  }
  const mode = src.mode || '';
  if (mode && !PAYMENT_MODES.includes(mode)) {
    throw new ServiceError(`Invalid payment mode "${mode}". Must be one of: ${PAYMENT_MODES.join(', ')}.`, 'VALIDATION_ERROR', 400);
  }
  const date = src.date ? new Date(src.date) : todayDate();
  if (Number.isNaN(date.getTime())) throw new ServiceError('Invalid payment date.', 'VALIDATION_ERROR', 400);
  return {
    amount: Math.round(amount),
    date,
    mode,
    reference: String(src.reference || '').trim().slice(0, 120),
    note: String(src.note || '').trim().slice(0, 200),
    recordedByUserId: (actorAuth && actorAuth.userId) || null,
    recordedAt: new Date(),
  };
}

/** The cover and its parts, or the errors for a cover that cannot take one. */
async function loadForPartPayment(contractId, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  if (!PAYMENT_ROLES.includes(actorAuth.role)) {
    throw new ServiceError(
      `Role "${actorAuth.role}" is not permitted to record an AMC payment (must be ${PAYMENT_ROLES.join(', ')}).`,
      'FORBIDDEN',
      403
    );
  }
  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);
  const payment = (contract.payment && contract.payment.status) ? { ...contract.payment } : { status: 'Pending', amountPaid: 0, paidOn: null, mode: '', reference: '' };
  const parts = Array.isArray(payment.parts) ? [...payment.parts] : [];
  return { contract, payment, parts };
}

/**
 * Write the parts back, leaving the single-figure fields alone.
 *
 * The owner's decision of 14 Dec 2026: the AMC letter is unlocked once the
 * cover is in the AMC / PM list, so reaching the full amount does nothing
 * -- no status flips here, and nothing is notified. The figure the screens
 * show is worked out by paymentOf above.
 */
async function writeParts(contract, payment, parts, actorAuth, deps) {
  const updated = await deps.contractRepo.update(
    actorAuth.companyId, contract.id, { payment: { ...payment, parts } }
  );
  return { ...updated, status: computeContractStatus(updated), payment: paymentOf(updated) };
}

/**
 * Set how an existing cover is to be paid for.
 *
 * Owner request (14 Dec 2026), looking at an old AMC: "also need option
 * that is this payment on every service or 2 service." The plan is chosen
 * when a quotation is accepted, so every cover registered before that --
 * and every one typed in by hand -- has none. This is where one is given.
 *
 * It looks FORWARD only. Visits already completed are not billed again:
 * setting "after each service" on a cover whose visits are three-quarters
 * done does not post three invoices to Finance out of nowhere. What has
 * already been collected belongs in the part payments beside it; from here
 * on, each completed visit raises its own.
 */
async function setAmcPaymentPlan(contractId, input, actorAuth, deps) {
  const { contract } = await loadForPartPayment(contractId, actorAuth, deps);
  /*
   * A cover registered by hand may have no calendar yet, so the plan is
   * divided by the visits its frequency gives it rather than by nothing.
   */
  const visits = scheduledVisitCount(contract) || amcInstalments.visitsForAmcType(contract.amcType);
  const plan = amcInstalments.readPlan(input, { visitCount: visits, total: Number(contract.amount) || 0 });
  /*
   * Everything the completed visits would already have earned is written
   * off here, once. Without this, the NEXT completed visit would look back
   * over the whole year and post an invoice for every visit before it too.
   */
  plan.creditedInstalments = amcInstalments.instalmentsDueAfter(
    plan.mode, completedVisitCount(contract), visits
  );
  /*
   * An advance plan credits nothing: both its payments are a choice just
   * made, not work already billed. The advance is raised below, and the
   * balance when its service is done -- or at once, if that service is
   * already behind us, which is the honest reading of "the balance after
   * service 2" on a cover whose second visit happened in March.
   */
  if (plan.mode === 'advance') plan.creditedInstalments = 0;
  const updated = await deps.contractRepo.update(actorAuth.companyId, contractId, { amcPaymentPlan: plan });

  /*
   * "The whole amount" is not earned by visits, so if it waited for one it
   * would wait for ever. It is raised here, once, the same as when a
   * quotation is accepted — and only if this cover has no payment raised
   * against it already, so saving the plan twice does not bill twice.
   */
  if (plan.mode === 'total' || plan.mode === 'advance') {
    await raiseUpfrontIfUnraised(updated, actorAuth, deps);
    // An advance plan's balance may already be earned -- its service done
    // months ago -- so it is asked for now rather than never.
    if (plan.mode === 'advance') await raiseInstalmentsEarned(updated, actorAuth, deps);
  }
  return { ...updated, status: computeContractStatus(updated), payment: paymentOf(updated) };
}

/**
 * The payment that falls due when the cover is agreed: the whole amount of
 * a "total" plan, or the advance of an "advance" one. Not written twice.
 */
async function raiseUpfrontIfUnraised(contract, actorAuth, deps) {
  const plan = contract.amcPaymentPlan || {};
  const amount = amcInstalments.amountForInstalment(plan, 0);
  if (!(amount > 0)) return null;
  if (!deps.paymentRepo || !deps.paymentRepo.listByContract) return null;
  try {
    const existing = await deps.paymentRepo.listByContract(actorAuth.companyId, contract.id);
    if (existing.length) return null;
    const payment = await deps.paymentRepo.create({
      companyId: actorAuth.companyId,
      projectOrReference: `${contract.site} (AMC)`,
      personName: contract.customer || '',
      phone: contract.phone || '',
      amount,
      remark: amcInstalments.instalmentRemark(plan.mode, 0, amcInstalments.instalmentCount(plan.mode), plan),
      lastCallDate: null,
      discussionNotes: '',
      nextCallDate: null,
      status: 'Pending',
      salesOrderId: null,
      milestoneIndex: null,
      contractId: contract.id,
      amcInstalmentIndex: 0,
      partPayments: [],
      raisedToFinance: {
        raisedByUserId: actorAuth.userId,
        raisedByRole: actorAuth.role,
        raisedDate: todayDate(),
        collectByDate: null,
        priority: 'Normal',
        note: 'AMC payment plan set',
      },
      receivedDate: null,
    });
    if (deps.notificationRepo && deps.notificationRepo.create) {
      await deps.notificationRepo.create({
        companyId: actorAuth.companyId,
        text: `AMC payment due: "${contract.site}" — ${amount} to collect.`,
        date: todayDate(),
        targetRoles: ['finance', 'admin'],
        readByUserIds: [],
      });
    }
    return payment;
  } catch (err) {
    // The plan is saved either way; Finance can raise it by hand.
    console.error('[contractService] AMC total not raised:', err && err.message ? err.message : err);
    return null;
  }
}

/** Owner request (14 Dec 2026): add a part payment to an AMC. */
async function addAmcPartPayment(contractId, input, actorAuth, deps) {
  const { contract, payment, parts } = await loadForPartPayment(contractId, actorAuth, deps);
  parts.push(readPartPayment(input, actorAuth));
  return writeParts(contract, payment, parts, actorAuth, deps);
}

/** Owner request (14 Dec 2026): correct one that was entered wrongly. */
async function editAmcPartPayment(contractId, partIndex, input, actorAuth, deps) {
  const { contract, payment, parts } = await loadForPartPayment(contractId, actorAuth, deps);
  const i = Number(partIndex);
  if (!Number.isInteger(i) || i < 0 || i >= parts.length) {
    throw new ServiceError(`There is no payment ${Number(partIndex) + 1} on this AMC.`, 'NOT_FOUND', 404);
  }
  // Who first recorded it, and when, is history and is kept.
  const was = parts[i] || {};
  parts[i] = {
    ...readPartPayment(input, actorAuth),
    recordedByUserId: was.recordedByUserId || (actorAuth && actorAuth.userId) || null,
    recordedAt: was.recordedAt || new Date(),
  };
  return writeParts(contract, payment, parts, actorAuth, deps);
}

/** Owner request (14 Dec 2026): remove one entered by mistake. */
async function removeAmcPartPayment(contractId, partIndex, actorAuth, deps) {
  const { contract, payment, parts } = await loadForPartPayment(contractId, actorAuth, deps);
  const i = Number(partIndex);
  if (!Number.isInteger(i) || i < 0 || i >= parts.length) {
    throw new ServiceError(`There is no payment ${Number(partIndex) + 1} on this AMC.`, 'NOT_FOUND', 404);
  }
  parts.splice(i, 1);
  return writeParts(contract, payment, parts, actorAuth, deps);
}

function isoDay(d) {
  return d ? dayKeyUTC(d) : null;
}

/**
 * Everything about one AMC / Warranty client on one page: the contract, its
 * cover today, every service call ever raised for it (before and after the
 * cover ran out), and the totals the owner asked for — services given,
 * AMC visits done, parts repaired and replaced, gas filled.
 */
async function getClientHistory(contractId, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);

  const calls = deps.serviceCallRepo.listByContract
    ? await deps.serviceCallRepo.listByContract(actorAuth.companyId, contractId)
    : [];

  const names = new Map();
  if (deps.userRepoForEnquiry && deps.userRepoForEnquiry.listByCompany) {
    const users = await deps.userRepoForEnquiry.listByCompany(actorAuth.companyId);
    users.forEach((u) => names.set(String(u.id), u.name || ''));
  }

  // Scheduled visits of every period: the current one and each renewal's.
  const periods = [
    ...(contract.renewals || []).map((r) => r.visits || []),
    ...(contract.renewals || []).flatMap((r) => r.siteVisits || []),
    ...sitesOf(contract).map((x) => x.scheduledVisits || []),
  ];
  const visitsScheduled = periods.reduce((n, v) => n + v.length, 0);
  const visitsDone = periods.reduce((n, v) => n + v.filter((x) => x.completedDate).length, 0);

  const stats = {
    totalCalls: calls.length,
    completedCalls: 0,
    openCalls: 0,
    /* The four the owner asked for by name (14 Dec 2026), each the plain
       count of calls sitting at that status right now. */
    registered: 0,
    assigned: 0,
    scheduled: 0,
    completed: 0,
    complaints: 0,
    pmVisits: 0,
    amcVisitsScheduled: visitsScheduled,
    amcVisitsDone: visitsDone,
    afterExpiry: 0,
    partsRepaired: 0,
    partsReplaced: 0,
    gasFills: 0,
    gasKg: 0,
    chargedAmount: 0,
  };

  const rows = calls.map((c) => {
    const r = c.report || {};
    const parts = Array.isArray(r.partsWork) ? r.partsWork : [];
    const completed = c.status === 'Completed';
    if (completed) stats.completedCalls += 1; else stats.openCalls += 1;
    if (c.status === 'Registered') stats.registered += 1;
    if (c.status === 'Assigned') stats.assigned += 1;
    if (c.status === 'Scheduled') stats.scheduled += 1;
    if (completed) stats.completed += 1;
    if (c.type === 'PM') stats.pmVisits += 1; else stats.complaints += 1;
    if (String(c.coverage || '').endsWith('expired')) stats.afterExpiry += 1;
    if (completed) {
      parts.forEach((p) => {
        if (p.action === 'Repaired') stats.partsRepaired += 1;
        if (p.action === 'Replaced') stats.partsReplaced += 1;
      });
      if (r.gasFilled) {
        stats.gasFills += 1;
        stats.gasKg += Number(r.gasQtyKg) || 0;
      }
      if (r.serviceType === 'Chargeable') stats.chargedAmount += Number(r.amount) || 0;
    }
    return {
      id: c.id,
      complaintNumber: c.complaintNumber,
      type: c.type,
      coverage: c.coverage || (c.type === 'PM' ? 'AMC' : 'Chargeable'),
      status: c.status,
      registeredDate: isoDay(c.registeredDate),
      appointmentDate: isoDay(c.appointmentDate),
      completedAt: c.completedAt || null,
      engineer: c.engineerId ? names.get(String(c.engineerId)) || '' : '',
      complaintDescription: c.complaintDescription || '',
      serviceDescription: r.serviceDescription || '',
      serviceType: r.serviceType || '',
      amount: Number(r.amount) || 0,
      parts: parts.map((p) => ({ part: p.part, action: p.action })),
      gasFilled: !!r.gasFilled,
      gasType: r.gasType || '',
      gasQtyKg: Number(r.gasQtyKg) || 0,
      reportSendStatus: c.reportSendStatus || null,
    };
  });
  stats.gasKg = Math.round(stats.gasKg * 100) / 100;

  return {
    contract: { ...contract, status: computeContractStatus(contract), payment: paymentOf(contract) },
    stats,
    calls: rows,
  };
}

/** Owner request (22 Oct 2026): mark the AMC paid — this unlocks the AMC letter. */
async function markAmcPaid(contractId, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  if (!PAYMENT_ROLES.includes(actorAuth.role)) {
    throw new ServiceError(
      `Role "${actorAuth.role}" is not permitted to record an AMC payment (must be admin, service_mgr or finance).`,
      'FORBIDDEN',
      403
    );
  }
  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);

  const src = input || {};
  const amountPaid = src.amountPaid === undefined || src.amountPaid === '' ? Number(contract.amount) || 0 : Number(src.amountPaid);
  if (!Number.isFinite(amountPaid) || amountPaid < 0) {
    throw new ServiceError('Enter the amount paid.', 'VALIDATION_ERROR', 400);
  }
  const mode = src.mode || '';
  if (mode && !PAYMENT_MODES.includes(mode)) {
    throw new ServiceError(`Invalid payment mode "${mode}". Must be one of: ${PAYMENT_MODES.join(', ')}.`, 'VALIDATION_ERROR', 400);
  }
  const paidOn = src.paidOn ? new Date(src.paidOn) : todayDate();
  if (Number.isNaN(paidOn.getTime())) throw new ServiceError('Invalid payment date.', 'VALIDATION_ERROR', 400);

  const payment = {
    status: 'Paid',
    amountPaid,
    paidOn,
    mode,
    reference: String(src.reference || '').trim().slice(0, 120),
    recordedByUserId: actorAuth.userId || null,
    recordedAt: new Date(),
  };
  const updated = await deps.contractRepo.update(actorAuth.companyId, contractId, { payment });
  if (deps.notificationRepo) {
    await deps.notificationRepo.create({
      companyId: actorAuth.companyId,
      text: `AMC paid: ${contract.customer || contract.site} — the AMC letter can now be sent`,
      date: todayDate(),
      targetRoles: ['service_mgr', 'admin'],
      readByUserIds: [],
    });
  }
  return { ...updated, status: computeContractStatus(updated), payment: paymentOf(updated) };
}

/**
 * Owner request (22 Oct 2026): renewing extends the SAME client record, so
 * the whole history stays on one page. The finished period — its dates,
 * visits and payment — is kept in `renewals`; the new period gets fresh
 * visits and starts unpaid.
 */
async function renewContract(contractId, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageContracts(actorAuth, 'renew an AMC');
  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);

  const src = input || {};
  const oldEnd = contract.endDate ? new Date(contract.endDate) : todayDate();
  const startDate = src.startDate
    ? new Date(src.startDate)
    : new Date(dateOnlyUTC(oldEnd).getTime() + MS_PER_DAY);
  if (Number.isNaN(startDate.getTime())) throw new ServiceError('Invalid start date.', 'VALIDATION_ERROR', 400);
  const endDate = src.endDate
    ? new Date(src.endDate)
    : new Date(Date.UTC(startDate.getUTCFullYear() + 1, startDate.getUTCMonth(), startDate.getUTCDate()) - MS_PER_DAY);
  if (Number.isNaN(endDate.getTime()) || endDate.getTime() <= startDate.getTime()) {
    throw new ServiceError('The new AMC must end after it starts.', 'VALIDATION_ERROR', 400);
  }
  const amcType = src.amcType || contract.amcType;
  if (!['Monthly', 'Quarterly', 'Half-Yearly'].includes(amcType)) {
    throw new ServiceError('Invalid AMC type.', 'VALIDATION_ERROR', 400);
  }
  const amount = src.amount === undefined || src.amount === '' ? Number(contract.amount) || 0 : Number(src.amount);
  if (!Number.isFinite(amount) || amount < 0) throw new ServiceError('Invalid AMC amount.', 'VALIDATION_ERROR', 400);

  const archived = {
    startDate: contract.startDate || null,
    endDate: contract.endDate || null,
    amcType: contract.amcType,
    amount: Number(contract.amount) || 0,
    visits: contract.scheduledVisits || [],
    // The other sites' visits for the period just ended (23 Nov 2026), in
    // the order the contract lists them.
    siteVisits: (contract.extraSites || []).map((x) => x.scheduledVisits || []),
    payment: paymentOf(contract),
    renewedAt: new Date(),
    renewedByUserId: actorAuth.userId || null,
  };
  const patch = {
    startDate,
    endDate,
    amcType,
    amount,
    scheduledVisits: generateScheduledVisits(startDate, amcType),
    // Every site is renewed with the contract — one AMC, one term.
    extraSites: (contract.extraSites || []).map((x) => ({
      ...x,
      scheduledVisits: generateScheduledVisits(startDate, amcType),
    })),
    payment: { status: 'Pending', amountPaid: 0, paidOn: null, mode: '', reference: '', recordedByUserId: null, recordedAt: null },
    // Last period's AMC letter link stops working; a new one is made once
    // this period is paid.
    letterToken: null,
  };
  const updated = await deps.contractRepo.renew(actorAuth.companyId, contractId, { archived, patch });
  return { ...updated, status: computeContractStatus(updated), payment: paymentOf(updated) };
}

/**
 * Owner request (22 Oct 2026): the AMC / Warranty client picker on Register
 * Complaint. Searches name, phone and site; every client is listed whether
 * their cover is running or has expired, because a service after expiry is
 * still kept on that client's history. Active first, then expiring, then
 * expired.
 */
const STATUS_ORDER = { Active: 0, 'Expiring Soon': 1, Expired: 2 };

async function searchClients(actorAuth, { q = '', limit = 25 } = {}, deps) {
  assertCompanyContext(actorAuth);
  const all = onlyMyDivision(await deps.contractRepo.listByCompany(actorAuth.companyId), actorAuth);
  const needle = String(q || '').trim().toLowerCase();
  const rows = all
    .filter((c) => !needle || [c.customer, c.phone, c.site].some((v) => String(v || '').toLowerCase().includes(needle)))
    .map((c) => ({
      id: c.id,
      customer: c.customer || '',
      phone: c.phone || '',
      site: c.site || '',
      address: c.address || '',
      capacity: c.capacity || '',
      make: c.make || '',
      equipmentModel: c.equipmentModel || '',
      equipmentType: c.equipmentType || '',
      category: c.category,
      amcType: c.amcType,
      startDate: c.startDate || null,
      endDate: c.endDate || null,
      status: computeContractStatus(c),
    }))
    .sort((a, b) => (STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
      || String(a.customer).localeCompare(String(b.customer)));
  const max = Math.min(Math.max(Number(limit) || 25, 1), 100);
  return rows.slice(0, max);
}

async function getPmDuePanel(actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const all = onlyMyDivision(await deps.contractRepo.listByCompany(actorAuth.companyId), actorAuth);
  const rows = [];
  const thisMonth = monthKeyUTC(todayDate());
  all.forEach((c) => {
    // One row per site, not per contract (23 Nov 2026): an engineer sent to
    // Baner must not be told the address is Nana Peth.
    computePmDueBySite(c).forEach((due) => {
      rows.push({
        contractId: c.id,
        site: due.siteName,
        siteIndex: due.siteIndex,
        customer: c.customer,
        phone: c.phone,
        category: c.category,
        visitIndex: due.visitIndex,
        month: due.month,
        overdue: due.month < thisMonth, // PWA FACT: display-layer-only "overdue" split.
      });
    });
  });
  return rows;
}

/**
 * PWA FACT (`vPM`'s bottom panel, §14): every contract whose status is not
 * "Active" -- purely informational, no "renew" action exists anywhere.
 */
async function getRenewalOpportunities(actorAuth, deps) {
  assertCompanyContext(actorAuth);
  const all = onlyMyDivision(await deps.contractRepo.listByCompany(actorAuth.companyId), actorAuth);
  return all
    .map((c) => ({ contract: c, status: computeContractStatus(c) }))
    .filter((x) => x.status !== 'Active');
}

/* ================= REPORTS / EXPORT ================= */

function csvEscape(value) {
  const s = value === undefined || value === null ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * PWA FACT (`dlContracts`, §15): exact 20-column header, exact row values
 * (raw fields + computed status/PM-due-count), exactly 4 visit-slot Due/
 * Done pairs (Decision 5 -- silently truncates a Monthly (12-visit)
 * contract's 5th-12th visits, matching the on-screen table's identical
 * cap), exact totals row, raw unconverted "YYYY-MM-DD" date strings (no
 * locale reformatting), company-scoped and filtered by the same search
 * predicate as listContracts. Requires the same manage-role gate as create
 * (Decision 6 -- the PWA's own "⬇ Report" button lives on the same
 * admin/service_mgr-gated pmlist page).
 */
async function exportContractsCsv(actorAuth, { filters = {} } = {}, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageContracts(actorAuth, 'export the Contract report');
  const rows = await listContracts(actorAuth, { filters }, deps);

  const lines = [];
  lines.push(csvEscape('AMC / Warranty & PM Report'));
  lines.push(
    [
      'Customer', 'Phone', 'Email', 'Site', 'Capacity', 'Category', 'AMC Type', 'Amount', 'Start', 'End', 'Status',
      'PM Due Now', '1st Due', '1st Done', '2nd Due', '2nd Done', '3rd Due', '3rd Done', '4th Due', '4th Done',
      // One AMC may cover several addresses (23 Nov 2026). The visit
      // columns are the first site's; this says what else it covers.
      'Other Sites',
    ].map(csvEscape).join(',')
  );

  let amountTotal = 0;
  let dueTotal = 0;
  for (const c of rows) {
    const status = computeContractStatus(c);
    // Due across every site, so a two-site contract is not reported as
    // up to date because its first site happens to be.
    const due = computePmDueBySite(c);
    amountTotal += Number(c.amount) || 0;
    dueTotal += due.length;
    const row = [
      c.customer, c.phone, c.email, c.site, c.capacity, c.category, c.amcType,
      c.amount || '', c.startDate ? dayKeyUTC(c.startDate) : '', c.endDate ? dayKeyUTC(c.endDate) : '',
      status, due.length,
    ];
    for (let i = 0; i < 4; i += 1) {
      const v = (c.scheduledVisits || [])[i] || {};
      row.push(v.month || '', v.completedDate ? dayKeyUTC(v.completedDate) : '');
    }
    row.push((c.extraSites || []).map((x) => x.name).filter(Boolean).join(' | '));
    lines.push(row.map(csvEscape).join(','));
  }
  lines.push('');
  lines.push(
    ['TOTAL', `${rows.length} contracts`, '', '', '', '', '', amountTotal, '', '', '', `${dueTotal} PM due/overdue`]
      .map(csvEscape)
      .join(',')
  );
  return lines.join('\n');
}

/* ================= DEFERRED: SERVICECALL-FACING BOUNDARY ================= */

/**
 * The Contract-facing half of the ServiceCall completion side effect
 * (CONTRACT_DECISION_LOCK.md Decision 4/§7): on completing a ServiceCall
 * with a truthy contractId, the (future) ServiceCall module must call this
 * function, which recomputes the due-visit list FRESH and stamps the
 * FIRST currently-due index -- never the specific slot the triggering
 * ServiceCall was originally scheduled against. This is the single most
 * important "DO NOT FIX" in the whole audit -- preserved bug-for-bug.
 *
 * `assignedEngineerUserId` is supplied by the caller (the future
 * ServiceCall module, which alone knows which engineer that ServiceCall
 * was assigned to) -- this module has no ServiceCall data of its own.
 * ServiceCall itself is NOT implemented here; no route in
 * contractRoutes.js exposes this directly (it is an internal boundary API
 * only, per instruction).
 *
 * MINIMAL EXTENSION (ServiceCall implementation task, backwards-compatible):
 * threads `deps.session` (if present) through to `setVisitCompleted` so a
 * caller running this inside its own `deps.withTransaction` block (i.e.
 * ServiceCall completion, which must atomically combine this Contract-slot
 * write with its own ServiceCall-status write and the conditional
 * Chargeable Payment write) gets this write enlisted in that same
 * transaction. When `deps.session` is undefined (every existing call site,
 * including every existing Contract test), `setVisitCompleted`'s optional
 * 5th `session` parameter is simply `undefined`, exactly as before this
 * change -- no existing behavior changes.
 */
async function completePmVisitForContract(contractId, actorAuth, deps, { assignedEngineerUserId, siteName } = {}) {
  assertCompanyContext(actorAuth);
  assertCanCompletePmVisit(actorAuth, assignedEngineerUserId);
  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);

  /*
   * The site the engineer actually went to (23 Nov 2026). A contract may
   * cover several, and stamping Baner's calendar for a visit to Nana Peth
   * would quietly tell the office a visit had happened that had not. The
   * caller passes the service call's own site; without one, or with a site
   * this contract does not list, it is the contract's own site, exactly as
   * before.
   */
  const si = siteIndexFor(contract, siteName);
  const due = computePmDueBySite(contract).filter((d) => d.siteIndex === si);
  if (!due.length) return contract; // PWA FACT: `if(due.length) c.svcs[due[0]].done=today()` -- a no-op when nothing is due.

  const updated = await deps.contractRepo.setVisitCompleted(
    actorAuth.companyId, contractId, due[0].visitIndex, todayDate(), deps.session, si
  );

  // The visit is done, so the money it earned goes to Finance (14 Dec 2026).
  await raiseInstalmentsEarned(updated || contract, actorAuth, deps);
  return updated;
}

/** Completed PM visits across every site of the cover's current period. */
function completedVisitCount(contract) {
  return sitesOf(contract).reduce(
    (n, site) => n + (site.scheduledVisits || []).filter((v) => v.completedDate).length,
    0
  );
}

/** Scheduled PM visits across every site of the cover's current period. */
function scheduledVisitCount(contract) {
  return sitesOf(contract).reduce((n, site) => n + (site.scheduledVisits || []).length, 0);
}

/**
 * Raise to Finance whatever the completed visits have now earned.
 *
 * Owner request (14 Dec 2026): "if the AMC payment is after each Service
 * after every PM visit completed by the team the payment will automatically
 * go to Finance or if the payment is after 2 service then after 2 AMC PM
 * visit completed the payment will be raised to finance so they will talk
 * to customer and ask for payment."
 *
 * What is already there decides what is written: the instalments owed are
 * counted from the completed visits, the ones already raised are counted
 * from the payments, and only the difference is created. So a visit ticked
 * off twice, a retried request, or a date corrected on the calendar cannot
 * raise the same instalment twice, and a cover whose plan is "total" — or
 * which has none, like every warranty — is left alone entirely.
 *
 * A failure here must not undo the visit: the engineer did the work, and
 * the record of it is worth more than the invoice, which the office can
 * raise by hand. So it is caught and reported, not thrown.
 */
async function raiseInstalmentsEarned(contract, actorAuth, deps) {
  const plan = contract && contract.amcPaymentPlan;
  // "total" is raised when the cover is agreed and earns nothing from
  // visits; an "advance" plan earns its balance from one, so it belongs here.
  if (!plan || !['each', 'every2', 'advance'].includes(plan.mode)) return [];
  if (!deps.paymentRepo || !deps.paymentRepo.listByContract) return [];

  const visits = scheduledVisitCount(contract) || amcInstalments.visitsForAmcType(contract.amcType);
  const owed = amcInstalments.instalmentsDue(plan, completedVisitCount(contract), visits);
  if (owed <= 0) return [];

  const count = amcInstalments.instalmentCount(plan.mode, visits);
  // Payments written off when the plan was given to a cover already part
  // way through its year are never raised.
  const credited = Math.max(0, Number(plan.creditedInstalments) || 0);
  const raised = [];
  try {
    const existing = await deps.paymentRepo.listByContract(actorAuth.companyId, contract.id);
    const taken = new Set(existing.map((p) => Number(p.amcInstalmentIndex)));
    for (let i = credited; i < owed; i += 1) {
      if (taken.has(i)) continue;
      // The advance was raised when the plan was agreed; only its balance
      // is earned here.
      if (amcInstalments.isRaisedUpFront(plan, i)) continue;
      const payment = await deps.paymentRepo.create( // eslint-disable-line no-await-in-loop
        {
          companyId: actorAuth.companyId,
          projectOrReference: `${contract.site} (AMC)`,
          personName: contract.customer || '',
          phone: contract.phone || '',
          amount: amcInstalments.amountForInstalment(plan, i),
          remark: amcInstalments.instalmentRemark(plan.mode, i, count, plan),
          lastCallDate: null,
          discussionNotes: '',
          nextCallDate: null,
          status: 'Pending',
          salesOrderId: null,
          milestoneIndex: null,
          contractId: contract.id,
          amcInstalmentIndex: i,
          partPayments: [],
          /* Raised, not merely pending — Finance is to chase it. Nobody
             asked for it: the work earned it, exactly as a signed-off
             checklist point releases a sales-order milestone. */
          raisedToFinance: {
            raisedByUserId: actorAuth.userId,
            raisedByRole: actorAuth.role,
            raisedDate: todayDate(),
            collectByDate: null,
            priority: 'Normal',
            note: 'PM visit completed',
          },
          receivedDate: null,
        },
        deps.session
      );
      raised.push(payment);
      if (deps.notificationRepo && deps.notificationRepo.create) {
        await deps.notificationRepo.create( // eslint-disable-line no-await-in-loop
          {
            companyId: actorAuth.companyId,
            text: `AMC payment due: "${contract.site}" — ${amcInstalments.instalmentRemark(plan.mode, i, count, plan)}.`,
            date: todayDate(),
            targetRoles: ['finance', 'admin'],
            readByUserIds: [],
          },
          deps.session
        );
      }
    }
  } catch (err) {
    // The visit stands. Finance can raise it by hand if this failed.
    console.error('[contractService] AMC instalment not raised:', err && err.message ? err.message : err);
  }
  return raised;
}

/**
 * Owner request (29 Oct 2026): correct a client's AMC details in the app.
 *
 * Only the client-facing facts are editable. Two things are deliberately NOT
 * touched:
 *   - companyId, so an edit can never move a contract between tenants;
 *   - scheduledVisits, so the service history survives. Changing the start
 *     date or the frequency does NOT regenerate the schedule — regenerating
 *     would discard every recorded completedDate, which is exactly the
 *     history this app exists to keep. Visit dates are corrected one at a
 *     time through setVisitCompletedDate below.
 */
const EDITABLE = Object.freeze([
  // 'address' is where the site is (owner, 23 Nov 2026) — Baner, Nana Peth.
  'customer', 'phone', 'email', 'site', 'address', 'capacity', 'amcType', 'category', 'amount',
  // Which client in the directory this is (24 Nov 2026).
  'clientId',
  // The machine under cover (owner request, 19 Nov 2026).
  'make', 'equipmentModel', 'equipmentType',
  // Owner request (14 Nov 2026): a client tagged to the wrong side of the
  // business is corrected here, like any other detail.
  'division',
]);

async function editContract(contractId, input, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  assertCanManageContracts(actorAuth, 'edit a Contract');

  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);

  const src = input || {};
  const patch = {};

  for (const key of EDITABLE) {
    if (src[key] === undefined) continue;
    if (key === 'amount') {
      const n = Number(src.amount);
      if (!Number.isFinite(n) || n < 0) {
        throw new ServiceError('Amount must be a number of 0 or more.', 'VALIDATION_ERROR', 400);
      }
      patch.amount = n;
    } else if (key === 'site') {
      const site = String(src.site || '').trim();
      if (!site) throw new ServiceError('Site name required.', 'VALIDATION_ERROR', 400);
      patch.site = site;
    } else if (key === 'amcType') {
      if (!['Monthly', 'Quarterly', 'Half-Yearly'].includes(src.amcType)) {
        throw new ServiceError('AMC type must be Monthly, Quarterly or Half-Yearly.', 'VALIDATION_ERROR', 400);
      }
      patch.amcType = src.amcType;
    } else if (key === 'division') {
      const next = readDivision(src.division);
      const scope = divisionScope(actorAuth);
      if (scope && next && next !== scope) {
        throw new ServiceError(`This login can only manage ${scope} clients.`, 'FORBIDDEN', 403);
      }
      // Clearing it REMOVES the field; '' is not one of the three and the
      // update runs the schema validators, so writing a blank fails.
      patch.division = next || undefined;
    } else if (key === 'category') {
      if (!['AMC', 'Warranty'].includes(src.category)) {
        throw new ServiceError('Cover must be AMC or Warranty.', 'VALIDATION_ERROR', 400);
      }
      patch.category = src.category;
    } else {
      patch[key] = String(src[key] === null || src[key] === undefined ? '' : src[key]).trim();
    }
  }

  if (src.startDate !== undefined) {
    const d = new Date(src.startDate);
    if (!src.startDate || Number.isNaN(d.getTime())) {
      throw new ServiceError('Start date is not a date.', 'VALIDATION_ERROR', 400);
    }
    patch.startDate = d;
  }
  if (src.endDate !== undefined) {
    if (src.endDate === null || src.endDate === '') {
      patch.endDate = null; // PWA FACT: a blank end is allowed and reads as Expired
    } else {
      const d = new Date(src.endDate);
      if (Number.isNaN(d.getTime())) throw new ServiceError('End date is not a date.', 'VALIDATION_ERROR', 400);
      patch.endDate = d;
    }
  }

  // Contacts are validated rather than copied: a row without a name is
  // refused, a wholly blank one dropped, and leaving them out of the request
  // leaves the list as it was.
  const contacts = buildContacts(src.contacts);
  if (contacts !== undefined) patch.contacts = contacts;
  if (patch.phone !== undefined || contacts !== undefined) {
    patch.phone = primaryPhone(
      patch.phone !== undefined ? patch.phone : contract.phone,
      contacts === undefined ? contract.contacts : contacts
    );
  }

  /*
   * The other sites this AMC covers (23 Nov 2026). Left out of the request,
   * the list is left exactly as it is. Sent, it replaces the list — and a
   * site that keeps its name keeps its visits, so correcting a capacity or
   * a make never throws a year of service history away. A site added here
   * starts with a schedule of its own, from the contract's start date and
   * frequency.
   */
  if (src.extraSites !== undefined) {
    const built = buildExtraSites(src.extraSites, {
      startDate: patch.startDate || contract.startDate,
      amcType: patch.amcType || contract.amcType,
      existing: contract.extraSites || [],
    });
    if (built) patch.extraSites = built;
  }

  if (Object.keys(patch).length === 0) {
    throw new ServiceError('Nothing to change.', 'VALIDATION_ERROR', 400);
  }
  return deps.contractRepo.update(actorAuth.companyId, contractId, patch);
}

/**
 * Owner request (29 Oct 2026): correct ONE scheduled visit's completed date —
 * for a visit done before the app existed, or one recorded against the wrong
 * month. Passing null clears it back to not-done.
 *
 * Writes only scheduledVisits[i].completedDate, through the same repository
 * call the engineer-completion path uses. It creates no ServiceCall.
 */
async function setVisitCompletedDate(contractId, visitIndex, completedDate, actorAuth, deps, { siteIndex = 0 } = {}) {
  assertCompanyContext(actorAuth);
  assertCanManageContracts(actorAuth, 'change a PM visit date');

  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);

  // Which site's calendar this visit belongs to (23 Nov 2026). Left out,
  // it is the contract's own site, exactly as before.
  const sites = sitesOf(contract);
  const si = Number(siteIndex) || 0;
  const site = sites[si];
  if (!site) {
    throw new ServiceError('There is no such site on this contract.', 'NOT_FOUND', 404);
  }

  const i = Number(visitIndex);
  const visits = site.scheduledVisits || [];
  if (!Number.isInteger(i) || i < 0 || i >= visits.length) {
    throw new ServiceError(`There is no visit ${Number(visitIndex) + 1} at ${site.name || 'this site'}.`, 'NOT_FOUND', 404);
  }

  let value = null;
  if (completedDate !== null && completedDate !== undefined && completedDate !== '') {
    const d = new Date(completedDate);
    if (Number.isNaN(d.getTime())) throw new ServiceError('Completed date is not a date.', 'VALIDATION_ERROR', 400);
    value = d;
  }
  const updated = await deps.contractRepo.setVisitCompleted(actorAuth.companyId, contractId, i, value, undefined, si);

  /*
   * A visit ticked off here earns its instalment exactly as one completed
   * through a service call does (14 Dec 2026). Clearing a date never takes
   * a payment back: the office would have to cancel it deliberately, which
   * is right — Finance may already have rung the client about it.
   */
  if (value) await raiseInstalmentsEarned(updated || contract, actorAuth, deps);
  return updated;
}

/**
 * Throw one AMC record away (owner request, 23 Nov 2026: "add delete to
 * AMC/PM list").
 *
 * Admin alone, like every other delete in the app, and it cannot be undone.
 *
 * His decision on what goes with it, asked and answered: the service calls
 * raised under this cover STAY. They are what was actually done for the
 * client, reports and all, and a wrong or duplicated AMC entry is no reason
 * to lose them — so each one simply stops pointing at an AMC and reads as
 * an ordinary call from then on. The client's portal links and login are
 * unhooked for the same reason: they must not point at a record that is no
 * longer there.
 *
 * What DOES go is the cover itself: this period's visit schedule, every
 * renewal kept with it, and the AMC letter link, all of which live on the
 * contract.
 */
async function deleteContract(contractId, actorAuth, deps) {
  assertCompanyContext(actorAuth);
  if (actorAuth.role !== 'admin') {
    throw new ServiceError('Only an admin can delete an AMC record.', 'FORBIDDEN', 403);
  }
  const contract = await deps.contractRepo.findById(actorAuth.companyId, contractId);
  if (!contract) throw new ServiceError('Contract not found.', 'NOT_FOUND', 404);

  // The calls stay; they stop being AMC calls.
  let callsKept = 0;
  if (deps.serviceCallRepo && deps.serviceCallRepo.listByContract && deps.serviceCallRepo.update) {
    const calls = await deps.serviceCallRepo.listByContract(actorAuth.companyId, contractId);
    for (const call of calls) {
      /* eslint-disable no-await-in-loop */
      await deps.serviceCallRepo.update(actorAuth.companyId, call.id, { contractId: null });
      /* eslint-enable no-await-in-loop */
      callsKept += 1;
    }
  }

  // Nothing is left pointing at a record that has gone.
  if (deps.portalInviteRepo && deps.portalInviteRepo.listForContract && deps.portalInviteRepo.updateFields) {
    const invites = await deps.portalInviteRepo.listForContract(actorAuth.companyId, contractId);
    for (const invite of invites) {
      /* eslint-disable no-await-in-loop */
      await deps.portalInviteRepo.updateFields(invite.id, { contractId: null });
      /* eslint-enable no-await-in-loop */
    }
  }
  if (deps.customerAccountRepo && deps.customerAccountRepo.listByCompany && deps.customerAccountRepo.updateFields) {
    const accounts = await deps.customerAccountRepo.listByCompany(actorAuth.companyId);
    for (const account of accounts.filter((x) => String(x.contractId || '') === String(contractId))) {
      /* eslint-disable no-await-in-loop */
      await deps.customerAccountRepo.updateFields(account.id, { contractId: null });
      /* eslint-enable no-await-in-loop */
    }
  }

  await deps.contractRepo.deleteById(actorAuth.companyId, contractId);
  return {
    deletedContractId: String(contractId),
    site: contract.site || '',
    address: contract.address || '',
    customer: contract.customer || '',
    serviceCallsKept: callsKept,
  };
}

module.exports = {
  tallyCallsByContract,
  setAmcPaymentPlan,
  addAmcPartPayment,
  editAmcPartPayment,
  removeAmcPartPayment,
  paymentOf,
  raiseInstalmentsEarned,
  completedVisitCount,
  scheduledVisitCount,
  deleteContract,
  sitesOf,
  siteIndexFor,
  computePmDueBySite,
  createManualContract,
  editContract,
  setVisitCompletedDate,
  convertProjectToContract,
  getContract,
  listContracts,
  searchClients,
  getClientHistory,
  markAmcPaid,
  renewContract,
  paymentOf,
  PAYMENT_MODES,
  getPmDuePanel,
  getRenewalOpportunities,
  exportContractsCsv,
  withSource,
  completePmVisitForContract,
  // exported for tests / reuse
  generateScheduledVisits,
  computeOneYearWarrantyEndDate,
  computeContractStatus,
  computePmDueIndexes,
  assertCanManageContracts,
  MANAGE_ROLES,
};
