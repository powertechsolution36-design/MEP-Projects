/**
 * Who is doing what (owner request, 12 Dec 2026).
 *
 *   "I want to see all my engineer, Project manager and manager, what is
 *    assigned to them and what they have completed and what is pending
 *    work or AMC call or projects."
 *
 * One row per person so the columns can be read down -- who is loaded, who
 * is free -- rather than person by person. Opening one lists the actual
 * jobs behind its numbers, each a link into the register it lives in.
 *
 * Every number comes from the server (teamService), the same counts the
 * registers use, so this screen cannot drift from them.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { divisionClass } from '../../utils/divisions';
import { fmtDate } from '../../utils/format';
import SortSelect, { sortRows, useSort, modesFor } from '../../components/SortSelect';

const ROLE_LABEL = {
  hvac_pm: 'HVAC Manager',
  solar_pm: 'Solar Manager',
  mep_pm: 'MEP Manager',
  service_mgr: 'Service Manager',
  engineer: 'Engineer',
  service_eng: 'Service Engineer',
};

/** A number that means nothing to do reads quietly; a real load stands out. */
function Count({ n, tone }) {
  if (!n) return <span className="muted">—</span>;
  return <strong className={tone ? `tw-${tone}` : undefined}>{n}</strong>;
}

/** One figure, in the app's own KPI card. */
function Kpi({ label, value, tone, note }) {
  const quiet = !value || value === '—';
  return (
    <div className={`kpi-card${!quiet && tone ? ` kpi-${tone}` : ''}`}>
      <div className="kpi-value">{value}</div>
      <div className="kpi-label">{label}</div>
      {note && <div className="kpi-note">{note}</div>}
    </div>
  );
}

/**
 * The person's projects, grouped by where they stand.
 *
 * Owner request (30 Dec 2026): "this is so messy group them properly
 * completed ongoing etc." A flat list mixed a job still being built with
 * one finished months ago and one in its warranty year, in no order at
 * all, so the question the panel exists to answer -- what is on this
 * person NOW -- had to be picked out of it by eye.
 *
 * Running first, because that is the work; the ones with late points lead
 * it, since those are what need chasing. Then the covers in service, then
 * what is finished. A group with nothing in it is not shown at all.
 */
const PROJECT_GROUPS = [
  { key: 'Ongoing', label: 'Running' },
  { key: 'In Service', label: 'In service' },
  { key: 'Completed', label: 'Completed' },
];

/* The order a service call moves through, and the one worth reading it in. */
const CALL_GROUPS = [
  { key: 'Registered', label: 'Registered' },
  { key: 'Assigned', label: 'Assigned' },
  { key: 'Scheduled', label: 'Scheduled' },
  { key: 'Completed', label: 'Completed' },
];

/* A day's work: given out, handed back, signed off. */
const TASK_GROUPS = [
  { key: 'Assigned', label: 'Assigned' },
  { key: 'AwaitingReview', label: 'Waiting for review' },
  { key: 'Approved', label: 'Approved' },
];

/**
 * Split rows into the groups above, in that order, dropping the empty ones
 * and keeping anything unrecognised under Other rather than losing it.
 * `sort` orders within a group.
 */
function group(rows, spec, sort) {
  const list = Array.isArray(rows) ? rows : [];
  const groups = spec.map((g) => ({ ...g, rows: list.filter((r) => r.status === g.key) }));
  const known = new Set(spec.map((g) => g.key));
  const rest = list.filter((r) => !known.has(r.status));
  if (rest.length) groups.push({ key: 'other', label: 'Other', rows: rest });
  if (sort) groups.forEach((g) => g.rows.sort(sort));
  return groups.filter((g) => g.rows.length);
}

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''));

export function groupProjects(rows) {
  // The late ones first, then by name, so the order never jumps about.
  return group(rows, PROJECT_GROUPS, (a, b) => (b.overdue || 0) - (a.overdue || 0) || byName(a, b));
}

/**
 * Service calls, in the order one moves through: registered, assigned,
 * scheduled, then what is done. The open ones run oldest first -- a call
 * registered three weeks ago is the one being forgotten -- and the
 * completed ones newest first, because that is a record, read backwards.
 */
export function groupCalls(rows) {
  const at = (r) => (r && r.date ? new Date(r.date).getTime() : 0);
  return group(rows, CALL_GROUPS, (a, b) => (
    a.status === 'Completed' ? at(b) - at(a) : at(a) - at(b)
  ));
}

/** The same, for a person's daily tasks. */
export function groupTasks(rows) {
  const at = (r) => (r && r.taskDate ? new Date(r.taskDate).getTime() : 0);
  return group(rows, TASK_GROUPS, (a, b) => (
    a.status === 'Approved' ? at(b) - at(a) : at(a) - at(b)
  ));
}

export default function TeamWorkload() {
  const navigate = useNavigate();
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [person, setPerson] = useState(null);
  const [personErr, setPersonErr] = useState('');

  const sortModes = modesFor({ division: true });
  const [sort, setSort] = useSort('team', sortModes);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const d = await api.get('/api/team/workload');
      setPeople(d.people || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function open(p) {
    setOpenId(p.id);
    setPerson(null);
    setPersonErr('');
    try {
      const d = await api.get(`/api/team/workload/${p.id}`);
      setPerson(d.person);
    } catch (err) {
      setPersonErr(err.message);
    }
  }

  /* Default order is the server's: managers first, then engineers. */
  const shown = sortRows(people, sort, {
    name: (p) => p.name,
    division: (p) => p.division,
  });

  const busiest = people.reduce((n, p) => Math.max(n, p.projects.running + p.calls.open), 0);

  return (
    <div className="enq-page">
      <div className="detail-head">
        <h2>Team Work</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <SortSelect value={sort} onChange={setSort} modes={sortModes} />
          <button className="btn sec sm" onClick={load} disabled={loading}>Refresh</button>
        </div>
      </div>

      {error && <div className="panel err">{error}</div>}

      {loading ? <p>Loading…</p> : (
        <div className="panel">
          <p className="muted" style={{ marginTop: 0 }}>
            {people.length} {people.length === 1 ? 'person' : 'people'} carry work.
            {busiest > 0 && ` The busiest has ${busiest} jobs in hand.`}
          </p>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: '26%' }}>Who</th>
                  <th className="num">Projects<div className="cell-sub">running</div></th>
                  <th className="num">Projects<div className="cell-sub">done</div></th>
                  <th className="num">Late</th>
                  <th className="num">Calls<div className="cell-sub">open</div></th>
                  <th className="num">AMC calls<div className="cell-sub">open</div></th>
                  <th className="num">Calls<div className="cell-sub">done</div></th>
                  <th className="num">Tasks<div className="cell-sub">to do</div></th>
                  <th className="num">Tasks<div className="cell-sub">to review</div></th>
                  {/* Nobody is named on a scheduled visit, so this is the
                      division's figure, not the person's. It is shown only
                      against the people who answer for a division, and the
                      column says so. */}
                  <th className="num">AMC visits due<div className="cell-sub">in their division</div></th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr><td colSpan={10} className="muted">Nobody on this company carries work yet.</td></tr>
                )}
                {shown.map((p) => (
                  <tr key={p.id} className="clickable-row" onClick={() => open(p)}>
                    <td style={{ whiteSpace: 'normal' }}>
                      <button type="button" className="name-link" onClick={() => open(p)}>{p.name}</button>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 3 }}>
                        <span className="cell-sub" style={{ marginTop: 0 }}>{ROLE_LABEL[p.role] || p.role}</span>
                        {p.division && <span className={divisionClass(p.division)}>{p.division}</span>}
                      </div>
                    </td>
                    <td className="num"><Count n={p.projects.running} /></td>
                    <td className="num"><Count n={p.projects.finished} /></td>
                    <td className="num"><Count n={p.projects.overdue} tone="late" /></td>
                    <td className="num"><Count n={p.calls.open} /></td>
                    <td className="num"><Count n={p.calls.amcOpen} /></td>
                    <td className="num"><Count n={p.calls.done} /></td>
                    <td className="num"><Count n={p.tasks.assigned} /></td>
                    <td className="num"><Count n={p.tasks.awaitingReview} tone="late" /></td>
                    <td className="num">
                      {p.amcScope === null
                        ? <span className="muted" title="Nobody is named on a scheduled visit, so there is no figure for one person">—</span>
                        : <Count n={p.amcVisitsDue} />}
                      {p.amcScope === 'all' && <div className="cell-sub">all divisions</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {openId && (
        <div className="modal-overlay" onClick={() => setOpenId(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            {personErr && <div className="panel err">{personErr}</div>}
            {!person && !personErr ? <p className="muted">Loading…</p> : person && (
              <>
                <h3>{person.name}</h3>
                <div className="tw-who">
                  <span className="status-badge">{ROLE_LABEL[person.role] || person.role}</span>
                  {person.division && <span className={divisionClass(person.division)}>{person.division}</span>}
                  {person.phone && <span className="muted">{person.phone}</span>}
                </div>

                {/* The figures in the app's own KPI cards, so this dialog
                    reads like the dashboard rather than like a form. */}
                <div className="kpi-bar tw-kpis">
                  <Kpi label="Projects running" value={person.projects.running} />
                  <Kpi label="Projects done" value={person.projects.finished} tone="ok" />
                  <Kpi label="Projects late" value={person.projects.overdue} tone="bad" />
                  <Kpi label="Calls open" value={person.calls.open} tone="warn" />
                  <Kpi label="AMC calls open" value={person.calls.amcOpen} tone="warn" />
                  <Kpi label="Tasks to review" value={person.tasks.awaitingReview} tone="warn" />
                  <Kpi
                    label={person.amcScope === 'all' ? 'AMC visits due (all divisions)' : 'AMC visits due (their division)'}
                    value={person.amcScope ? person.amcVisitsDue : '—'}
                    note={person.amcScope ? undefined : 'nobody is named on a visit'}
                  />
                </div>

                <h4>Projects</h4>
                {person.projectList.length === 0 ? <p className="muted">Nothing on them.</p> : (
                  groupProjects(person.projectList).map((group) => (
                    <div key={group.key}>
                      <h5 className="tw-group">
                        {group.label}<span className="tw-group-n">{group.rows.length}</span>
                      </h5>
                      <ul className="tw-list">
                        {group.rows.map((p) => (
                          <li key={p.id}>
                            <button type="button" className="name-link" onClick={() => navigate(`/projects/${p.id}`)}>{p.name}</button>
                            <div className="tw-meta">
                              <span className={divisionClass(p.division)}>{p.division}</span>
                              <span className="status-badge">{p.asManager ? 'as Manager' : 'on site'}</span>
                              <span className="muted">{p.stage}</span>
                              {p.overdue > 0 && (
                                <span className="status-badge status-lost">
                                  {p.overdue} point{p.overdue === 1 ? '' : 's'} late
                                </span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))
                )}

                <h4>Service calls</h4>
                {person.callList.length === 0 ? <p className="muted">None assigned to them.</p> : (
                  groupCalls(person.callList).map((g) => (
                    <div key={g.key}>
                      <h5 className="tw-group">{g.label}<span className="tw-group-n">{g.rows.length}</span></h5>
                      <ul className="tw-list">
                        {g.rows.map((c) => (
                          <li key={c.id}>
                            <button type="button" className="name-link" onClick={() => navigate(`/service-calls/${c.id}`)}>
                              {c.customer || c.site || 'Service call'}
                            </button>
                            <div className="tw-meta">
                              <span className="status-badge">{c.type === 'PM' ? 'AMC / PM visit' : 'Complaint'}</span>
                              {c.date && <span className="muted">{fmtDate(c.date)}</span>}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))
                )}

                <h4>Daily tasks</h4>
                {person.taskList.length === 0 ? <p className="muted">None.</p> : (
                  groupTasks(person.taskList.slice(0, 25)).map((g) => (
                    <div key={g.key}>
                      <h5 className="tw-group">{g.label}<span className="tw-group-n">{g.rows.length}</span></h5>
                      <ul className="tw-list">
                        {g.rows.map((t) => (
                          <li key={t.id}>
                            <span className="tw-plain">{t.title}</span>
                            <div className="tw-meta">
                              <span className="muted">{fmtDate(t.taskDate)}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))
                )}

                <div className="modal-actions">
                  <button type="button" className="btn sec sm" onClick={() => setOpenId(null)}>Close</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
