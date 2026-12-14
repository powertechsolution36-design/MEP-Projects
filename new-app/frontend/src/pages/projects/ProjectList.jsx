import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, getStoredToken } from '../../api/client';
import { API_BASE_URL } from '../../config';
import { useAuth } from '../../auth/AuthContext';
import { money, fmtDate } from '../../utils/format';
import { todayKey } from '../../utils/platform';
import { divisionClass } from '../../utils/divisions';
import SortSelect, { sortRows, useSort, modesFor } from '../../components/SortSelect';

/**
 * Project List — PWA `vProjects()` (MEP_PROJECTS_PWA/index.html:2089-2109).
 *
 * PWA FACT (MENUS, index.html:1225-1237): admin and the three PM roles have
 * the Projects menu item; a PM sees only their own division (`myDiv()`).
 * The server enforces the same scoping (projectService.listProjects).
 *
 * PWA FACT (index.html:2094): nineteen columns, in this order —
 *   SO No · Project · Div · Customer · Stage · Start ·
 *   Engineer(s) · Checklist · Timeline · Target End · Delay · Next Action ·
 *   Next Action Date · Received · Pending · Status
 * The Completed page drops Delay, Next Action and its date (owner,
 * 12 Dec 2026) — they are about work still to be done. Material Pending
 * Return is off BOTH halves (14 Dec) and lives on the project's own page.
 * The derived ones (checklist progress, timeline readiness, target end,
 * overdue count, next action, payments, pending returnable material) are
 * computed server-side by projectService.buildProjectListRow — the same
 * ports the dashboard and the CSV export already use — so this screen, that
 * panel and the exported file can never disagree. `?view=full` asks for them.
 *
 * PWA FACT (index.html:2100): a project with at least one overdue checklist
 * point tints its whole row; the Delay, Next Action Date and Pending cells
 * turn red on their own conditions.
 *
 * PWA FACT (index.html:2092): no "+ New Project" button — a project exists
 * only because a Sales Order cascade created it. Preserved exactly.
 */

const PM_DIVISION = { hvac_pm: 'HVAC', solar_pm: 'Solar', mep_pm: 'MEP' };

/*
 * Owner request (12 Dec 2026): "Remove completed project from this and
 * create a page for completed project — don't want to see them with
 * ongoing or planning projects."
 *
 * The register is live work only. Finished work is the same table at its
 * own address, so the two can never show different columns or sort
 * differently; only which rows they hold is different. "Finished" is both
 * Completed and In Service, the owner's answer when asked: In Service is
 * work that is done and under warranty, not work still running.
 */
const FINISHED = ['Completed', 'In Service'];

export default function ProjectList({ finished = false }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [projects, setProjects] = useState([]);
  // Owner request (23 Nov 2026): A–Z, Z–A, newest, oldest.
  /* Owner request (9 Dec 2026): "in sort add division also." */
  const sortModes = modesFor({ division: true });
  const [sort, setSort] = useSort('projects', sortModes);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  /* Owner request (14 Dec 2026): "under search bar add 3 filter one for
     HVAC, Solar and MEP." The same chips the Clients register carries. */
  const [div, setDiv] = useState('');
  /* How many rows are on the OTHER page, so the link can say so. */
  const [otherCount, setOtherCount] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ view: 'full' });
      if (search) params.set('q', search);
      // The unfiltered count powers the PWA's "N of M" search chip
      // (srchBar, index.html:2093); it is only fetched while searching.
      const [data, all] = await Promise.all([
        api.get(`/api/projects?${params.toString()}`),
        search ? api.get('/api/projects') : null,
      ]);
      const rows = (data.projects || []).filter((p) => FINISHED.includes(p.status) === finished);
      setProjects(rows);
      const every = all
        ? (all.projects || []).filter((p) => FINISHED.includes(p.status) === finished)
        : rows;
      setTotal(every.length);
      setOtherCount(((all || data).projects || []).filter((p) => FINISHED.includes(p.status) !== finished).length);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, finished]);

  useEffect(() => { load(); }, [load]);

  async function handleExport() {
    try {
      const params = new URLSearchParams();
      if (search) params.set('q', search);
      const qs = params.toString();
      const resp = await fetch(`${API_BASE_URL}/api/projects/export.csv${qs ? `?${qs}` : ''}`, {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      if (!resp.ok) throw new Error('Export failed');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // PWA FACT (dlProjects, index.html:3433).
      a.download = `projects-${PM_DIVISION[user?.role] || 'all'}-${todayKey()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(`Export failed: ${err.message}`);
    }
  }

  /* PWA FACT: export is for admin + the three PM roles (PROJECT_EXPORT_ROLES). */
  const canExport = ['admin', 'hvac_pm', 'solar_pm', 'mep_pm'].includes(user?.role);
  const divisionLabel = PM_DIVISION[user?.role];
  const today = todayKey();

  /* The rows this screen shows: the half (in hand / finished) the server
     already gave us, narrowed to one division when a chip is on. */
  const shown = div ? projects.filter((p) => p.division === div) : projects;
  const countIn = (d) => projects.filter((p) => p.division === d).length;

  // PWA FACT (index.html:2100): the Stage badge greens on the project's
  // STATUS being Completed, not on the stage name.
  function stageClass(p) {
    return p.status === 'Completed' ? 'status-won' : 'status-pending';
  }
  function statusClass(status) {
    if (status === 'Completed') return 'status-won';
    if (status === 'In Service') return 'status-lost';
    return 'status-open';
  }

  return (
    <div className="proj-page">
      <div className="proj-header">
        <h2>
          {finished
            ? `✅ Completed ${divisionLabel ? `${divisionLabel} ` : ''}Projects`
            : `🏗️ ${divisionLabel ? `${divisionLabel} Projects` : 'Projects'}`}
        </h2>
        <div className="proj-actions">
          {/* The two halves of the register, each a click from the other. */}
          <button
            className="btn sec sm"
            onClick={() => navigate(finished ? '/projects' : '/projects/completed')}
          >
            {finished ? `← Projects in hand (${otherCount})` : `Completed (${otherCount}) →`}
          </button>
          {/* Owner request (23 Nov 2026): the sort, on the right. */}
          <SortSelect value={sort} onChange={setSort} modes={sortModes} />
          {canExport && <button className="btn sec sm" onClick={handleExport}>📥 Report</button>}
        </div>
      </div>

      <div className="search-bar">
        <input
          placeholder="Search project, SO no, customer, stage, engineer, vendor..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="search-count">{shown.length} of {total}</span>
        {search && <button className="btn sec sm" onClick={() => setSearch('')}>✕ Clear</button>}
      </div>

      {/* Owner request (14 Dec 2026): "under search bar add 3 filter one
          for HVAC, Solar and MEP." A Manager's login is already confined
          to their own division, so there is nothing for them to narrow --
          three chips that cannot change the list would only be in the
          way. */}
      {!divisionLabel && (
        <div className="sc-chips" role="group" aria-label="Narrow the list to one division">
          <button
            type="button"
            className={`sc-chip${div === '' ? ' is-on' : ''}`}
            aria-pressed={div === ''}
            onClick={() => setDiv('')}
          >
            All divisions <span className="sc-chip-n">{projects.length}</span>
          </button>
          {['HVAC', 'Solar', 'MEP'].map((d) => (
            <button
              key={d}
              type="button"
              className={`sc-chip${div === d ? ' is-on' : ''}`}
              aria-pressed={div === d}
              onClick={() => setDiv(div === d ? '' : d)}
            >
              {d} <span className="sc-chip-n">{countIn(d)}</span>
            </button>
          ))}
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <p className="muted">Loading projects...</p>
      ) : shown.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">🏗️</div>
          <div className="empty-state-title">
            {div
              ? `No ${div} ${finished ? 'finished projects' : 'projects'}.`
              : (finished ? 'Nothing finished yet.' : 'No projects found.')}
          </div>
          <p className="muted">
            {div
              ? 'Try another division, or All divisions.'
              : finished
                ? 'A project arrives here once its last stage is marked Completed. A warranty is opened for it at the same time.'
                : 'A project is created automatically when Sales converts a Sales Order.'}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          {/* Owner request (12 Dec 2026): the money and the status stay
              put while the rest of this wide table scrolls under them. */}
          <table className="data-table pin-right">
            <thead>
              <tr>
                <th>SO No</th>
                <th>Project</th>
                <th>Div</th>
                {/* Owner request (14 Dec 2026): "remove these 2 column
                    from here and also from completed projects." Both read a
                    dash on nearly every row; they are still on the project's
                    own page. */}
                <th>Customer</th>
                <th>Stage</th>
                <th>Start</th>
                <th>Engineer(s)</th>
                <th>Checklist</th>
                <th>Timeline</th>
                <th>Target End</th>
                {/* Owner request (12 Dec 2026): "don't need these three
                    column for completed project." Delay, Next Action and
                    its date are about work still to be done -- on a
                    finished job they read "On track" and two dashes, which
                    is three columns of nothing in the way of the money. */}
                {!finished && <th>Delay</th>}
                {!finished && <th>Next Action</th>}
                {!finished && <th>Next Action Date</th>}
                <th>Received</th>
                <th>Pending</th>
                {/* Owner request (12 Dec 2026), for the Completed page and
                    then (14 Dec) for this one too: "remove material pending
                    return from also here." It read a dash on nearly every
                    row in both halves. It is a fact on the project's own
                    page now, with the challan panel under it saying which
                    lines they are. */}
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {sortRows(shown, sort, {
                name: (p) => p.name, date: (p) => p.createdAt, division: (p) => p.division,
              }).map((p) => {
                const overdue = p.overduePoints || 0;
                const pay = p.payment;
                return (
                  <tr
                    key={p.id}
                    className={`clickable-row${overdue > 0 ? ' row-bad' : ''}`}
                    onClick={() => navigate(`/projects/${p.id}`)}
                  >
                    <td>{p.orderNumber || '-'}</td>
                    <td><strong>{p.name}</strong></td>
                    <td><span className={divisionClass(p.division)}>{p.division}</span></td>

                    <td>{p.customer || '-'}</td>
                    <td><span className={`status-badge ${stageClass(p)}`}>{p.stage}</span></td>
                    <td>{fmtDate(p.startDate)}</td>
                    <td>{(p.engineerNames || []).join(', ') || '—'}</td>
                    <td className="nowrap">{p.checklistDone}/{p.checklistTotal}</td>
                    <td>
                      {p.timelineSetReady
                        ? <span className="status-badge status-won">Set</span>
                        : <span className="status-badge status-lost">Not set</span>}
                    </td>
                    <td>{p.targetEnd || '-'}</td>
                    {!finished && (
                      <td className={overdue > 0 ? 'due' : undefined}>
                        {overdue > 0 ? `${overdue} overdue ⚠` : (p.timelineSetReady ? 'On track' : '-')}
                      </td>
                    )}
                    {!finished && <td>{p.nextAction || '-'}</td>}
                    {!finished && (
                      <td className={p.nextActionOverdue ? 'due' : undefined}>
                        {p.nextActionDate || '-'}{p.nextActionOverdue ? ' ⚠' : ''}
                      </td>
                    )}
                    <td className="fg-ok">{pay ? money(pay.received) : '-'}</td>
                    <td className={pay && pay.pending > 0 ? 'due' : undefined}>
                      {pay ? (pay.pending > 0 ? money(pay.pending) : '✔ Clear') : '-'}
                    </td>

                    <td><span className={`status-badge ${statusClass(p.status)}`}>{p.status}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!loading && projects.some((p) => (p.overduePoints || 0) > 0) && (
        <p className="muted">Rows tinted red have at least one checklist point past its target date (as of {today}).</p>
      )}
    </div>
  );
}
