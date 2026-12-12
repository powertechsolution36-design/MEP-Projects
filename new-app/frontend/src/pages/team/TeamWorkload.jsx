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
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760 }}>
            {personErr && <div className="panel err">{personErr}</div>}
            {!person && !personErr ? <p>Loading…</p> : person && (
              <>
                <h3 style={{ marginBottom: 2 }}>{person.name}</h3>
                <p className="muted" style={{ marginTop: 0 }}>
                  {ROLE_LABEL[person.role] || person.role}
                  {person.division ? ` · ${person.division}` : ''}
                  {person.phone ? ` · ${person.phone}` : ''}
                </p>

                <h4>Projects</h4>
                {person.projectList.length === 0 ? <p className="muted">Nothing on them.</p> : (
                  <ul className="tw-list">
                    {person.projectList.map((p) => (
                      <li key={p.id}>
                        <button type="button" className="name-link" onClick={() => navigate(`/projects/${p.id}`)}>{p.name}</button>
                        <span className="cell-sub">
                          {p.asManager ? 'as Manager' : 'on site'} · {p.stage} · {p.status}
                          {p.overdue > 0 ? ` · ${p.overdue} point${p.overdue === 1 ? '' : 's'} late` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <h4>Service calls</h4>
                {person.callList.length === 0 ? <p className="muted">None assigned to them.</p> : (
                  <ul className="tw-list">
                    {person.callList.map((c) => (
                      <li key={c.id}>
                        <button type="button" className="name-link" onClick={() => navigate(`/service-calls/${c.id}`)}>
                          {c.customer || c.site || 'Service call'}
                        </button>
                        <span className="cell-sub">
                          {c.type === 'PM' ? 'AMC / PM visit' : 'Complaint'} · {c.status}
                          {c.date ? ` · ${fmtDate(c.date)}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <h4>Daily tasks</h4>
                {person.taskList.length === 0 ? <p className="muted">None.</p> : (
                  <ul className="tw-list">
                    {person.taskList.slice(0, 25).map((t) => (
                      <li key={t.id}>
                        {t.title}
                        <span className="cell-sub">{t.status} · {fmtDate(t.taskDate)}</span>
                      </li>
                    ))}
                  </ul>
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
