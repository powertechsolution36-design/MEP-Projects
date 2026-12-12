'use strict';

/**
 * Who is doing what.
 *
 * Owner request, 12 Dec 2026: "I want to add something new in the app where
 * I can see all my engineer, Project manager and manager, what is assigned
 * to them and what they have completed and what is pending work or AMC call
 * or projects."
 *
 * One row per person, with what is on them and what they have finished, so
 * it can be read down a column -- who is loaded, who is free -- rather than
 * person by person. Opening one lists the actual jobs behind its numbers.
 *
 * Nothing here is new data. It is the projects, the service calls, the
 * daily tasks and the AMC visits the app already holds, counted per person
 * in ONE place so this screen, the registers and the dashboard can never
 * disagree about what "pending" means.
 */

const { ServiceError } = require('../errors');
const { monthKeyUTC } = require('./shared/warranty');

/* Admin only -- the owner's answer when asked who may open it. */
const VIEW_ROLES = Object.freeze(['admin']);

/**
 * The people who carry work. Sales and finance raise and collect; these
 * are the ones a job is handed to, which is what the owner named:
 * "all my engineer, Project manager and manager".
 */
const WORK_ROLES = Object.freeze([
  'hvac_pm', 'solar_pm', 'mep_pm', 'service_mgr', 'engineer', 'service_eng',
]);

/* A Manager's role says which division is theirs. The service manager
   answers for all three, and an engineer for none -- an engineer belongs
   to the jobs they are put on, not to a division. */
const ROLE_DIVISION = Object.freeze({ hvac_pm: 'HVAC', solar_pm: 'Solar', mep_pm: 'MEP' });

const FINISHED_PROJECT = Object.freeze(['Completed', 'In Service']);

function assertMayView(auth) {
  if (!auth || !auth.companyId) {
    throw new ServiceError('No company context.', 'NO_COMPANY_CONTEXT', 400);
  }
  if (!VIEW_ROLES.includes(auth.role)) {
    throw new ServiceError(`Role "${auth.role}" is not permitted to see the team's work.`, 'FORBIDDEN', 403);
  }
}

const sameId = (a, b) => Boolean(a) && Boolean(b) && String(a) === String(b);

/** Theirs if they manage it or are on it. */
function projectIsTheirs(project, userId) {
  if (sameId(project.projectManagerUserId, userId)) return true;
  return (project.assignedEngineerIds || []).some((id) => sameId(id, userId));
}

/**
 * The AMC / PM visits falling due in a division.
 *
 * A scheduled visit records only its month and whether it was done --
 * nobody is named on it. So this is a DIVISION's figure, not a person's,
 * and it is reported only against the people whose role answers for a
 * division. The owner was told this when he asked for AMC visits, and
 * asked for them anyway; the screens label it as the division's.
 */
function visitsDueInDivision(contracts, division, month) {
  let due = 0;
  for (const c of contracts) {
    if (division && c.division !== division) continue;
    for (const v of c.scheduledVisits || []) {
      if (!v.completedDate && v.month && v.month <= month) due += 1;
    }
  }
  return due;
}

/** What one person is carrying, as counts. */
function tallyFor(user, { projects, calls, tasks, contracts, month, today }) {
  const id = user.id;
  const mine = projects.filter((p) => projectIsTheirs(p, id));
  const myCalls = calls.filter((c) => sameId(c.engineerId, id));
  const myTasks = tasks.filter((t) => sameId(t.assigneeUserId, id));

  const division = ROLE_DIVISION[user.role] || null;
  /* The service manager answers for every division; a Manager for theirs;
     an engineer for none, so their AMC figure is left empty rather than
     filled with somebody else's number. */
  const amcScope = user.role === 'service_mgr' ? 'all' : (division ? 'division' : null);

  return {
    id,
    name: user.name || '',
    role: user.role,
    division,
    phone: user.phone || '',
    projects: {
      running: mine.filter((p) => !FINISHED_PROJECT.includes(p.status)).length,
      finished: mine.filter((p) => FINISHED_PROJECT.includes(p.status)).length,
      /* Work that has fallen behind -- the same overdue rule the project
         register uses: a target date in the past on a point not done. */
      overdue: mine.filter((p) => overduePoints(p, today) > 0).length,
    },
    calls: {
      open: myCalls.filter((c) => c.status !== 'Completed').length,
      done: myCalls.filter((c) => c.status === 'Completed').length,
      /* An AMC or warranty visit is a different job from a complaint, and
         the owner asked for them by name. */
      amcOpen: myCalls.filter((c) => c.status !== 'Completed' && c.type === 'PM').length,
    },
    tasks: {
      assigned: myTasks.filter((t) => t.status === 'Assigned').length,
      awaitingReview: myTasks.filter((t) => t.status === 'AwaitingReview').length,
      approved: myTasks.filter((t) => t.status === 'Approved').length,
    },
    amcVisitsDue: amcScope
      ? visitsDueInDivision(contracts, amcScope === 'all' ? null : division, month)
      : null,
    amcScope,
  };
}

/** Points past their target date and still not done. */
function overduePoints(project, today) {
  return (project.checklist || []).filter((c) => {
    if (c.done || !c.targetDate) return false;
    return new Date(c.targetDate).toISOString().slice(0, 10) < today;
  }).length;
}

/** Every person who carries work, with their numbers. */
async function listTeamWorkload(auth, deps) {
  assertMayView(auth);

  const [users, projects, calls, tasks, contracts] = await Promise.all([
    deps.userRepoForEnquiry.listByCompany(auth.companyId),
    deps.projectRepo.listByCompany(auth.companyId),
    deps.serviceCallRepo.listByCompany(auth.companyId),
    deps.dailyTaskRepo && deps.dailyTaskRepo.listByCompany
      ? deps.dailyTaskRepo.listByCompany(auth.companyId, {})
      : [],
    deps.contractRepo.listByCompany(auth.companyId),
  ]);

  const now = new Date();
  const month = monthKeyUTC(now);
  const today = now.toISOString().slice(0, 10);
  /* Every login that carries work. There is no deactivated state in this
     app -- a login is removed, not switched off (userService) -- so a
     person on this list is a person who can be given a job. */
  const people = users
    .filter((u) => WORK_ROLES.includes(u.role))
    .map((u) => tallyFor(u, { projects, calls, tasks, contracts, month, today }));

  /* Managers first, then engineers, each A-Z: the list reads the way the
     office is organised rather than by whatever order the logins were
     made in. */
  const rank = (r) => WORK_ROLES.indexOf(r);
  people.sort((a, b) => (rank(a.role) - rank(b.role)) || a.name.localeCompare(b.name));
  return { people, month };
}

/** One person's actual jobs, behind the numbers. */
async function getPersonWorkload(userId, auth, deps) {
  assertMayView(auth);

  const user = await deps.userRepoForEnquiry.findById(userId);
  if (!user || String(user.companyId) !== String(auth.companyId)) {
    throw new ServiceError('User not found.', 'NOT_FOUND', 404);
  }

  const [projects, calls, tasks, contracts] = await Promise.all([
    deps.projectRepo.listByCompany(auth.companyId),
    deps.serviceCallRepo.listByCompany(auth.companyId),
    deps.dailyTaskRepo && deps.dailyTaskRepo.listByCompany
      ? deps.dailyTaskRepo.listByCompany(auth.companyId, { assigneeUserId: userId })
      : [],
    deps.contractRepo.listByCompany(auth.companyId),
  ]);

  const now = new Date();
  const month = monthKeyUTC(now);
  const today = now.toISOString().slice(0, 10);
  const summary = tallyFor(user, { projects, calls, tasks, contracts, month, today });

  return {
    ...summary,
    /* The jobs themselves, newest first, trimmed to what a list shows --
       this screen is a way in, not a second project register. */
    projectList: projects
      .filter((p) => projectIsTheirs(p, user.id))
      .map((p) => ({
        id: String(p.id || p._id),
        name: p.name,
        division: p.division,
        stage: p.stage,
        status: p.status,
        asManager: sameId(p.projectManagerUserId, user.id),
        overdue: overduePoints(p, today),
        endDate: p.endDate || null,
      }))
      .reverse(),
    callList: calls
      .filter((c) => sameId(c.engineerId, user.id))
      .map((c) => ({
        id: String(c.id || c._id),
        customer: c.customer || '',
        site: c.site || '',
        type: c.type,
        category: c.category,
        status: c.status,
        date: c.complaintDate || c.createdAt || null,
      }))
      .reverse(),
    taskList: tasks
      .filter((t) => sameId(t.assigneeUserId, user.id))
      .map((t) => ({
        id: String(t.id || t._id),
        title: t.title,
        taskDate: t.taskDate,
        status: t.status,
      }))
      .reverse(),
  };
}

module.exports = {
  listTeamWorkload,
  getPersonWorkload,
  VIEW_ROLES,
  WORK_ROLES,
  ROLE_DIVISION,
};
