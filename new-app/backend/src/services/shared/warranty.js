'use strict';

/**
 * The warranty a finished project turns into.
 *
 * This was contractService's alone while "Approve commissioning" was a
 * button somebody pressed. The owner asked on 12 Dec 2026 for it to happen
 * by itself -- "once the project is completed it should automatically go to
 * AMC record" -- so the project service raises it too, and the two must
 * build the SAME record. One module, read by both, rather than a second
 * copy that drifts.
 *
 * Nothing here touches the database or asks who is calling: it computes
 * dates and visits, and hands back a plain record.
 */

/** PWA FACT: the warranty is always quarterly, whatever the division. */
const WARRANTY_AMC_TYPE = 'Quarterly';

function monthKeyUTC(d) {
  const date = d instanceof Date ? d : new Date(d);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/**
 * The visits of one cover period: 12 monthly, 4 quarterly, 2 half-yearly,
 * each on the start date's own day, month by month from the start.
 */
function generateScheduledVisits(startDate, amcType) {
  const n = amcType === 'Monthly' ? 12 : amcType === 'Half-Yearly' ? 2 : 4;
  const step = amcType === 'Monthly' ? 1 : amcType === 'Half-Yearly' ? 6 : 3;
  const base = startDate instanceof Date ? startDate : new Date(startDate);
  const visits = [];
  for (let i = 0; i < n; i += 1) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + i * step, base.getUTCDate()));
    visits.push({ month: monthKeyUTC(d), completedDate: null });
  }
  return visits;
}

/**
 * PWA FACT (`convertToService`): `end = start + 1 calendar year - 1 day`,
 * which correctly rolls to the LAST day of the previous month when the
 * start date's day-of-month is 1 (2026-01-01 -> 2026-12-31).
 */
function computeOneYearWarrantyEndDate(startDate) {
  const start = startDate instanceof Date ? startDate : new Date(startDate);
  const plusYear = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate()));
  return new Date(Date.UTC(plusYear.getUTCFullYear(), plusYear.getUTCMonth(), plusYear.getUTCDate() - 1));
}

/**
 * The warranty record a project becomes, bar the company it belongs to.
 *
 * The phone and the email are left blank on purpose: that is what the PWA
 * did, and the client's real number belongs to the client record, which the
 * AMC screens read through `clientId`.
 */
function warrantyFromProject(project, startDate) {
  const start = startDate instanceof Date ? startDate : new Date(startDate);
  return {
    customer: project.customer || project.name,
    // The warranty inherits the division of the project it came out of --
    // nobody re-chooses what is known (owner, 14 Nov 2026).
    ...(project.division ? { division: project.division } : {}),
    phone: '',
    email: '',
    site: project.name,
    // The client the project was raised for, so a correction on the client
    // reaches this record exactly rather than by resemblance.
    ...(project.clientId ? { clientId: project.clientId } : {}),
    capacity: project.capacity,
    startDate: start,
    endDate: computeOneYearWarrantyEndDate(start),
    amcType: WARRANTY_AMC_TYPE,
    category: 'Warranty',
    amount: 0, // a warranty is never billed
    scheduledVisits: generateScheduledVisits(start, WARRANTY_AMC_TYPE),
    originatingProjectId: project.id,
  };
}

module.exports = {
  WARRANTY_AMC_TYPE,
  monthKeyUTC,
  generateScheduledVisits,
  computeOneYearWarrantyEndDate,
  warrantyFromProject,
};
