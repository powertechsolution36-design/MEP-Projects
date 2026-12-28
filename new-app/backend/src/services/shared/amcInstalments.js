'use strict';

/**
 * How an AMC is paid for (owner request, 14 Dec 2026).
 *
 * His words: "even AMC payment should come under finance in pending payment
 * ... need option that this payment is after each service after 2 service or
 * total payment so if the AMC payment is after each Service after every PM
 * visit completed by the team the payment will automatically go to Finance
 * or if the payment is after 2 service then after 2 AMC PM visit completed
 * the payment will be raised to finance so they will talk to customer and
 * ask for payment."
 *
 * So a cover carries a plan, chosen when the quotation is accepted:
 *
 *   total  — the whole amount, raised to Finance the moment the AMC is
 *            created. Nothing further is raised as visits happen.
 *   each   — one payment per PM visit, raised as each visit is completed.
 *   every2 — one payment per two PM visits, raised as the second, fourth,
 *            sixth visit is completed.
 *
 * The rules live here, apart from both callers, because two services need
 * the same answers and they must not drift: quotationService raises the
 * "total" one when the cover is created, contractService raises the others
 * as the team finishes visits.
 *
 * Nothing in this file reads or writes anything: it is given numbers and
 * returns numbers, which is what makes it testable against real shapes.
 */

const PLAN_MODES = Object.freeze(['each', 'every2', 'total', 'advance']);

/*
 * "advance" (owner request, 17 Dec 2026): "Need options to select advance
 * payment and after which servicing ask remaining payment." Two payments --
 * money up front when the cover is agreed, and the rest once a service the
 * owner names has been done. Which service that is, is `balanceAfterVisit`
 * on the plan; the amounts are the advance and the balance, in that order.
 */
const BALANCE_AFTER_DEFAULT = 2;

/**
 * How many PM visits a cover of this frequency has in a year.
 *
 * The same counts generateScheduledVisits lays out. Needed because a cover
 * registered by hand may have an empty calendar, and a plan of "after each
 * service" on an empty calendar would otherwise divide by nothing and
 * throw the typed amounts away.
 */
function visitsForAmcType(amcType) {
  if (amcType === 'Monthly') return 12;
  if (amcType === 'Half-Yearly') return 2;
  return 4; // Quarterly, and anything unrecognised
}

/** How many PM visits each payment covers. "total" covers all of them. */
function visitsPerInstalment(mode) {
  if (mode === 'each') return 1;
  if (mode === 'every2') return 2;
  return 0; // total — not counted in visits at all
}

/**
 * How many payments the plan makes over the year.
 *
 * A quarterly cover paid after each service is four payments; paid after
 * every two services, two. An odd number of visits leaves a last, shorter
 * instalment rather than dropping it — five visits paid every two is three
 * payments, not two, because the fifth visit is still work done.
 */
function instalmentCount(mode, visitCount) {
  const visits = Math.max(0, Number(visitCount) || 0);
  if (mode === 'total') return 1;
  if (mode === 'advance') return 2; // the advance, then the balance
  if (visits === 0) return 0;
  const per = visitsPerInstalment(mode);
  return Math.ceil(visits / per);
}

/**
 * What one payment comes to when the plan is split evenly.
 *
 * This is only the figure the accept screen starts from — the owner asked
 * to be able to set it himself ("need option to select and there it will be
 * filled and with the amount"), so whatever he types is what is stored and
 * used. Rounded to the rupee; the rounding is not spread across the
 * instalments, so a total that does not divide evenly is his to adjust.
 */
function suggestedInstalmentAmount(mode, visitCount, total) {
  const n = instalmentCount(mode, visitCount);
  if (!n) return 0;
  return Math.round((Number(total) || 0) / n);
}

/**
 * Does this plan's payments each have their own amount?
 *
 * Owner, 14 Dec 2026: "after every service the part amount is fixed but
 * after every 2 service the they should have 2 different amount." Paid
 * after each service it is one figure repeated; paid after every two, the
 * two payments are set separately — 30,000 now and 18,000 later, if that
 * is what the client agreed.
 */
function hasPerInstalmentAmounts(mode) {
  return mode === 'every2' || mode === 'advance';
}

/**
 * Which PM visit releases the balance of an advance plan.
 *
 * Kept inside the cover's own visits: a balance owed after a service the
 * cover does not have would never fall due at all.
 */
function balanceAfterVisitOf(plan, visitCount) {
  const visits = Math.max(1, Number(visitCount) || 1);
  const asked = Number(plan && plan.balanceAfterVisit);
  if (!Number.isInteger(asked) || asked < 1) return Math.min(BALANCE_AFTER_DEFAULT, visits);
  return Math.min(asked, visits);
}

/**
 * What instalment number `i` comes to.
 *
 * One amount stands for all of them, which is what "fixed" means; a plan
 * carrying an amount per payment uses the one at that position. Asking
 * beyond the end falls back to the first rather than to nothing, so a plan
 * can never raise a payment of zero by accident.
 */
function amountForInstalment(plan, i) {
  const amounts = (plan && Array.isArray(plan.instalmentAmounts)) ? plan.instalmentAmounts : [];
  if (!amounts.length) return 0;
  const at = amounts[i];
  return Number.isFinite(Number(at)) ? Number(at) : Number(amounts[0]) || 0;
}

/**
 * How many payments are owed once this many PM visits are done.
 *
 * "total" is not earned by visits — it is raised when the cover is created
 * — so it is never due here, however many visits have happened.
 */
function instalmentsDueAfter(mode, completedVisits, visitCount) {
  if (mode !== 'each' && mode !== 'every2') return 0;
  const done = Math.max(0, Number(completedVisits) || 0);
  const per = visitsPerInstalment(mode);
  const earned = Math.floor(done / per);
  // Never more than the plan has, however the calendar is edited afterwards.
  return Math.min(earned, instalmentCount(mode, visitCount));
}

/**
 * How many payments are owed now, for any plan.
 *
 * The one callers should use. "total" and the advance of an "advance" plan
 * are not earned by visits -- they are raised when the cover is agreed --
 * so this counts only what the visits have earned since.
 */
function instalmentsDue(plan, completedVisits, visitCount) {
  const mode = plan && plan.mode;
  if (mode === 'advance') {
    const done = Math.max(0, Number(completedVisits) || 0);
    // The advance is index 0 and is raised up front; the balance is index 1.
    return done >= balanceAfterVisitOf(plan, visitCount) ? 2 : 1;
  }
  return instalmentsDueAfter(mode, completedVisits, visitCount);
}

/** Is this payment one that falls due when the cover is agreed, not later? */
function isRaisedUpFront(plan, index) {
  const mode = plan && plan.mode;
  if (mode === 'total') return index === 0;
  if (mode === 'advance') return index === 0;
  return false;
}

/**
 * What Finance should read on the payment, so the person ringing the client
 * can say what it is for without opening anything else.
 */
function instalmentRemark(mode, index, count, plan) {
  if (mode === 'total') return 'AMC payment — the full amount';
  if (mode === 'advance') {
    if (index === 0) return 'AMC payment 1 of 2 — the advance';
    const after = (plan && plan.balanceAfterVisit) || BALANCE_AFTER_DEFAULT;
    return `AMC payment 2 of 2 — the balance, after service ${after}`;
  }
  const n = index + 1;
  if (mode === 'each') return `AMC payment ${n} of ${count} — after service ${n}`;
  return `AMC payment ${n} of ${count} — after ${n * 2} services`;
}

/** A figure the screen sent, or null when it sent nothing usable. */
function readAmount(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/**
 * The plan as it is stored on the cover, from whatever the screen sent.
 *
 * The amounts are always an array, one entry per payment the plan makes:
 * one entry for a fixed plan, one per payment for "after every 2 services".
 * Anything missing falls back to the even split, so a plan is never stored
 * without the figures it needs.
 */
function readPlan(input, { visitCount, total } = {}) {
  const asked = input && typeof input.mode === 'string' ? input.mode : '';
  const mode = PLAN_MODES.includes(asked) ? asked : 'total';
  const even = suggestedInstalmentAmount(mode, visitCount, total);
  const given = input && Array.isArray(input.instalmentAmounts) ? input.instalmentAmounts : null;

  if (hasPerInstalmentAmounts(mode)) {
    const n = instalmentCount(mode, visitCount);
    const amounts = [];
    for (let i = 0; i < n; i += 1) {
      const typed = given ? readAmount(given[i]) : null;
      amounts.push(typed === null ? even : typed);
    }
    const out = { mode, instalmentAmounts: amounts.length ? amounts : [even] };
    // Which service releases the balance (17 Dec 2026) -- advance plans only.
    if (mode === 'advance') out.balanceAfterVisit = balanceAfterVisitOf(input, visitCount);
    return out;
  }

  const one = readAmount(given ? given[0] : (input && input.instalmentAmount));
  return { mode, instalmentAmounts: [one === null ? even : one] };
}

module.exports = {
  PLAN_MODES,
  BALANCE_AFTER_DEFAULT,
  balanceAfterVisitOf,
  instalmentsDue,
  isRaisedUpFront,
  visitsForAmcType,
  hasPerInstalmentAmounts,
  amountForInstalment,
  visitsPerInstalment,
  instalmentCount,
  suggestedInstalmentAmount,
  instalmentsDueAfter,
  instalmentRemark,
  readPlan,
};
