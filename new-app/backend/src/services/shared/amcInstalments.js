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

const PLAN_MODES = Object.freeze(['each', 'every2', 'total']);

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
 * What Finance should read on the payment, so the person ringing the client
 * can say what it is for without opening anything else.
 */
function instalmentRemark(mode, index, count) {
  if (mode === 'total') return 'AMC payment — the full amount';
  const n = index + 1;
  if (mode === 'each') return `AMC payment ${n} of ${count} — after service ${n}`;
  return `AMC payment ${n} of ${count} — after ${n * 2} services`;
}

/** The plan as it is stored on the cover, from whatever the screen sent. */
function readPlan(input, { visitCount, total } = {}) {
  const asked = input && typeof input.mode === 'string' ? input.mode : '';
  const mode = PLAN_MODES.includes(asked) ? asked : 'total';
  const given = input && input.instalmentAmount;
  const typed = given === '' || given === null || given === undefined ? null : Number(given);
  const amount = Number.isFinite(typed) && typed >= 0
    ? Math.round(typed)
    : suggestedInstalmentAmount(mode, visitCount, total);
  return { mode, instalmentAmount: amount };
}

module.exports = {
  PLAN_MODES,
  visitsPerInstalment,
  instalmentCount,
  suggestedInstalmentAmount,
  instalmentsDueAfter,
  instalmentRemark,
  readPlan,
};
