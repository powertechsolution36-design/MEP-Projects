/**
 * The client directory (owner request, 16 Nov 2026, recorded call).
 *
 * "On the admin page the client's list should be shown ... I can edit the
 * client there ... the company's name, client's name, client's GST address
 * ... and there should be multiple contact numbers added in it."
 *
 * Everyone but the engineers works from this list; only an admin removes
 * from it.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import ContactsField from '../../components/ContactsField';
import SortSelect, { sortRows, useSort, modesFor, divisionOf } from '../../components/SortSelect';
import { divisionClass } from '../../utils/divisions';

const BLANK = {
  companyName: '', clientName: '', designation: '', phone: '', otherAddresses: [], divisions: [],
  gst: '', address: '', email: '', notes: '', contacts: [],
};

/**
 * What a client edit changed elsewhere, in a sentence.
 *
 * Owner request (18 Nov 2026): correcting a client corrects the records
 * that copied their details. The team is told what was reached, and what
 * was deliberately left as it was sent.
 */
const KINDS = {
  contracts: 'AMC / PM',
  salesOrders: 'sales order',
  projects: 'project',
  quotations: 'quotation',
  payments: 'payment',
  serviceCalls: 'service call',
};

export function propagationNote(p) {
  if (!p || !p.changed || p.changed.length === 0) return '';
  const count = (bag) => Object.entries(bag || {})
    .map(([k, n]) => `${n} ${KINDS[k] || k}${n === 1 ? '' : 's'}`);
  const done = count(p.updated);
  const kept = count(p.leftAlone);
  const parts = [];
  parts.push(done.length ? `Updated ${done.join(', ')}.` : 'Nothing else held the old details.');
  if (kept.length) {
    parts.push(`Left as sent: ${kept.join(', ')} — a quotation already sent, or a payment already collected, keeps the wording it went out with.`);
  }
  if (p.failed && p.failed.length) {
    parts.push(`Could not check: ${p.failed.map((f) => KINDS[f.kind] || f.kind).join(', ')}.`);
  }
  return parts.join(' ');
}

/**
 * Everyone we can ring about this client, best first.
 *
 * The client's own person and number is the one the office uses, so it
 * leads; the people added under Contacts follow in the order they were
 * entered. The list is what the row shows: the first is on the row, the
 * rest sit behind the "+N more" chip, which is what keeps every row the
 * same height however many people a client has.
 */
export function contactLines(c) {
  const out = [];
  if (c.clientName || c.phone) {
    out.push({ name: c.clientName || '', role: c.designation || '', phone: c.phone || '' });
  }
  for (const p of c.contacts || []) {
    out.push({ name: p.name || '', role: p.designation || '', phone: p.phone || '' });
  }
  return out.filter((p) => p.name || p.phone);
}

/** Is there a number on this client at all? Drives the "Missing contact" chip. */
export function hasPhone(c) {
  return Boolean(c.phone) || (c.contacts || []).some((p) => p.phone);
}

/** One person on a client row: who they are, then the number to ring. */
function ContactLine({ person }) {
  return (
    <div>
      <div className="cl-person">
        {person.name || 'Name not added'}
        {person.role && <span className="cl-role"> · {person.role}</span>}
      </div>
      {person.phone
        ? <div className="cl-phone">{person.phone}</div>
        : <div className="cl-need">Phone not added</div>}
    </div>
  );
}

export default function ClientList() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [clients, setClients] = useState([]);
  const [search, setSearch] = useState('');
  /* What the last save reached -- the 18 Nov propagation note. (It used
     to carry the AMC import's message too; that button is gone.) */
  const [importNote, setImportNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null); // null = closed; {} = adding; {id} = editing
  // Owner request (23 Nov 2026): A–Z, Z–A, newest, oldest.
  /* Owner request (9 Dec 2026): "in sort add division also." */
  const sortModes = modesFor({ division: true });
  const [sort, setSort] = useSort('clients', sortModes);
  /* The chips above the table (owner's approved redesign, 12 Dec 2026).
     A division chip narrows to clients TAGGED with that division --
     untagged ones read "everyone" and are deliberately left out of a
     narrowed list, since nobody has said yet that they are HVAC. */
  const [divFilter, setDivFilter] = useState('');
  const [needsContact, setNeedsContact] = useState(false);
  /* Which row has its ... menu open, and where to draw it. */
  const [menuFor, setMenuFor] = useState(null);
  /* Which row has its extra contacts unfolded. */
  const [openContacts, setOpenContacts] = useState(null);
  /* Adding a client, in two steps (owner request, 12 Dec 2026): first
     where it comes from, then the form. null = not adding; 'pick' = the
     three choices; 'amc' / 'project' = choosing a record to copy. */
  const [adding, setAdding] = useState(null);
  const [sources, setSources] = useState(null);
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceErr, setSourceErr] = useState('');

  const canDelete = user?.role === 'admin';
  /* The rows in the chosen order — the firm's name is what A–Z means here,
     falling back to the person when a client has no firm. */
  const narrowed = clients.filter((c) => {
    if (divFilter && !(c.divisions || []).includes(divFilter)) return false;
    if (needsContact && hasPhone(c)) return false;
    return true;
  });
  const shown = sortRows(narrowed, sort, {
    name: (c) => c.companyName || c.clientName,
    division: (c) => divisionOf(c.divisions),
  });

  /* A reload after a save is quiet -- the rows stay on screen rather
     than being replaced by a spinner, which otherwise collapses the page
     and throws the reader back to the top (owner, 26 Nov 2026). */
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const d = await api.get(`/api/clients${search ? `?search=${encodeURIComponent(search)}` : ''}`);
      setClients(d.clients || []);
    } catch (err) {
      setError(err.message);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(load, 250); // let typing settle before searching
    return () => clearTimeout(t);
  }, [load]);

  /* A click anywhere else, or Escape, closes the open row menu. */
  useEffect(() => {
    if (!menuFor) return undefined;
    function away(e) {
      if (!e.target.closest || !e.target.closest('.row-menu')) setMenuFor(null);
    }
    function esc(e) { if (e.key === 'Escape') setMenuFor(null); }
    document.addEventListener('click', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('click', away);
      document.removeEventListener('keydown', esc);
    };
  }, [menuFor]);

  const setField = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { ...form };
      delete body.id;
      if (form.id) {
        const res = await api.patch(`/api/clients/${form.id}`, body);
        // Owner request (18 Nov 2026): a correction here corrects every
        // record that copied the old details. Say what it reached — a change
        // this wide should never happen quietly.
        setImportNote(propagationNote(res && res.propagated));
      } else {
        await api.post('/api/clients', body);
        setImportNote('');
      }
      setForm(null);
      await load(true);
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(c) {
    if (!window.confirm(`Remove ${c.companyName || c.clientName} from the client list? Their enquiries, quotations and AMC records are not touched.`)) return;
    setBusy(true);
    try {
      await api.del(`/api/clients/${c.id}`);
      await load(true);
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  /* "Add from AMC / PM list" was removed on the owner's instruction
     (26 Nov 2026) -- from every account, not hidden by role. The AMC
     clients are on the list already, so the button could only ever
     report "nothing new", and a one-off import button sitting on a
     daily screen invites a click nobody wants. The server route stays
     for one-off use; nothing in the app calls it. */

  /*
   * Adding a client (owner request, 12 Dec 2026): "adding client there
   * should option for From AMC, From Project and New."
   *
   * The AMC records and the projects are only fetched when he opens the
   * chooser -- the client list itself should not pay for two more lists
   * on every visit.
   */
  function openAdd() {
    setSourceErr('');
    setSourceSearch('');
    setAdding('pick');
    if (sources) return;
    api.get('/api/clients/sources')
      .then(setSources)
      .catch((err) => setSourceErr(err.message));
  }

  /* A chosen AMC record or project fills the form; nothing on the record
     it came from is touched (the owner's decision when asked). */
  function copyFrom(row) {
    setAdding(null);
    setForm({
      ...BLANK,
      companyName: row.companyName || '',
      clientName: row.clientName || '',
      address: row.address || '',
      phone: row.phone || '',
      divisions: row.divisions || [],
      contacts: (row.contacts || []).map((p) => ({ ...p })),
    });
  }

  const sourceRows = (() => {
    if (!sources || (adding !== 'amc' && adding !== 'project')) return [];
    const rows = adding === 'amc' ? sources.amc : sources.projects;
    const q = sourceSearch.trim().toLowerCase();
    if (!q) return rows || [];
    return (rows || []).filter((r) => `${r.companyName} ${r.clientName} ${r.phone}`.toLowerCase().includes(q));
  })();

  return (
    <div className="enq-page">
      <div className="detail-head">
        <h2>Clients</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {/* Owner request (23 Nov 2026): the sort, on the right. */}
          <SortSelect value={sort} onChange={setSort} modes={sortModes} />
          <button className="btn pri sm" onClick={() => openAdd()} disabled={busy}>
            + New Client
          </button>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="filter-field">
          <label>Search</label>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Company, person, number or GST"
            aria-label="Search clients"
          />
        </div>
      </div>

      {importNote && <p style={{ marginTop: 8 }}>{importNote}</p>}

      {error && <div className="panel err">{error}</div>}

      {/* The chips above the table — the owner's approved redesign
          (12 Dec 2026). A division chip narrows to the clients tagged with
          it; untagged clients read "everyone" and stay out of a narrowed
          list, because nobody has said yet whose they are. */}
      <div className="sc-chips" role="group" aria-label="Narrow the client list">
        <button
          type="button"
          className={`sc-chip${divFilter === '' ? ' is-on' : ''}`}
          aria-pressed={divFilter === ''}
          onClick={() => setDivFilter('')}
        >
          All divisions
        </button>
        {['HVAC', 'Solar', 'MEP'].map((d) => (
          <button
            key={d}
            type="button"
            className={`sc-chip${divFilter === d ? ' is-on' : ''}`}
            aria-pressed={divFilter === d}
            onClick={() => setDivFilter(divFilter === d ? '' : d)}
          >
            {d}
          </button>
        ))}
        <button
          type="button"
          className={`sc-chip${needsContact ? ' is-on' : ''}`}
          aria-pressed={needsContact}
          onClick={() => setNeedsContact((v) => !v)}
        >
          Missing contact
        </button>
      </div>

      {loading ? <p>Loading…</p> : (
        <div className="panel">
          <p className="muted" style={{ marginTop: 0 }}>
            {clients.length} client{clients.length === 1 ? '' : 's'}
            {shown.length !== clients.length && ` · showing ${shown.length}`}
          </p>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {/* Five columns, down from eight (owner's approved
                      redesign, 12 Dec 2026, amended 14 Dec): "separate site
                      and customer." They were one cell for two days; with
                      seventy clients on the list he wants the firm and the
                      person in columns of their own, so either can be read
                      down. His words for them (23 Nov 2026): "company name
                      = Site and Client = Customer Name." */}
                  <th style={{ width: '26%' }}>Site</th>
                  <th style={{ width: '18%' }}>Customer Name</th>
                  <th style={{ width: '12%' }}>Division</th>
                  <th style={{ width: '26%' }}>Contacts</th>
                  <th style={{ width: '18%', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted">
                      {clients.length === 0
                        ? 'No clients yet. Add one, or bring in the AMC / PM list.'
                        : 'No client matches these chips.'}
                    </td>
                  </tr>
                )}
                {shown.map((c) => {
                  const people = contactLines(c);
                  const lead = people[0];
                  const extra = people.slice(1);
                  const unfolded = openContacts === c.id;
                  return (
                  // Owner request (17 Nov 2026): clicking the client opens
                  // them. The row IS the link, the same as the service call,
                  // project and sales order registers — there is no Open
                  // button to find first.
                  <tr
                    key={c.id}
                    className="clickable-row"
                    onClick={() => navigate(`/clients/${c.id}`)}
                  >
                    {/* Owner request (17 Nov 2026): "if i click on their
                        name it will open". BOTH names are the link — a
                        record may be known by the firm or by the person,
                        and a client with only one of the two still has
                        something to click. */}
                    <td style={{ whiteSpace: 'normal' }}>
                      {c.companyName ? (
                        <button
                          type="button"
                          className="name-link"
                          onClick={() => navigate(`/clients/${c.id}`)}
                        >
                          {c.companyName}
                        </button>
                      ) : <span className="muted">—</span>}
                      {/* GST under the site, on the owner's instruction
                          (12 Dec 2026) — off the column list, but still on
                          the row for the clients that have one. */}
                      {c.gst && <span className="cell-sub">GST {c.gst}</span>}
                    </td>

                    <td style={{ whiteSpace: 'normal' }}>
                      {c.clientName ? (
                        <button
                          type="button"
                          className="name-link"
                          onClick={() => navigate(`/clients/${c.id}`)}
                        >
                          {c.clientName}
                        </button>
                      ) : <span className="muted">—</span>}
                      {c.designation && <span className="cell-sub">{c.designation}</span>}
                    </td>

                    <td>
                      {/* Untagged reads "everyone", not a dash — it means
                          nobody has said yet, which is not the same as
                          nothing (24 Nov 2026; kept on the owner's
                          instruction, 12 Dec 2026). */}
                      {(c.divisions || []).length
                        ? (c.divisions || []).map((d) => (
                          <span key={d} className={divisionClass(d)} style={{ marginRight: 4 }}>{d}</span>
                        ))
                        : <span className="div-chip b-gry">everyone</span>}
                    </td>

                    <td style={{ whiteSpace: 'normal' }}>
                      {!lead ? (
                        <>
                          <div className="cl-need">No contact added</div>
                          <button
                            type="button"
                            className="name-link"
                            style={{ fontSize: 'var(--fs-xs)', marginTop: 4 }}
                            onClick={(e) => { e.stopPropagation(); setForm({ ...BLANK, ...c }); }}
                          >
                            Add contact
                          </button>
                        </>
                      ) : (
                        <>
                          <ContactLine person={lead} />
                          {/* The extra people fold away so that one client
                              with four contacts cannot make its row four
                              times the height of its neighbours. */}
                          {unfolded && extra.map((p, k) => (
                            <div key={k} className="cl-more-line">
                              <ContactLine person={p} />
                            </div>
                          ))}
                          {extra.length > 0 && (
                            <button
                              type="button"
                              className="cl-more"
                              aria-expanded={unfolded}
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenContacts(unfolded ? null : c.id);
                              }}
                            >
                              {unfolded
                                ? 'Hide the others'
                                : `+${extra.length} more contact${extra.length === 1 ? '' : 's'}`}
                            </button>
                          )}
                        </>
                      )}
                    </td>

                    {/* Edit and Remove act on the row they sit in, so they
                        must not also open it. Remove sits inside the ...
                        menu (owner's approved redesign, 12 Dec 2026) so it
                        cannot be hit by accident while scrolling; it still
                        asks before it does anything. */}
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', gap: 8, justifyContent: 'flex-end' }}>
                        <button className="btn sec sm" onClick={() => setForm({ ...BLANK, ...c })}>Edit</button>
                        {canDelete && (
                          <div className="row-menu">
                            <button
                              type="button"
                              className="btn sec sm row-menu-button"
                              aria-haspopup="menu"
                              aria-expanded={menuFor?.id === c.id}
                              aria-label={`More actions for ${c.companyName || c.clientName || 'this client'}`}
                              onClick={(e) => {
                                if (menuFor?.id === c.id) { setMenuFor(null); return; }
                                /* The table scrolls sideways, so a menu
                                   drawn inside it would be clipped. Pin it
                                   to the viewport at the button instead. */
                                const r = e.currentTarget.getBoundingClientRect();
                                setMenuFor({ id: c.id, top: r.bottom + 4, left: r.right });
                              }}
                            >
                              &#8943;
                            </button>
                            {menuFor?.id === c.id && (
                              <div
                                className="row-menu-list"
                                role="menu"
                                style={{ top: menuFor.top, left: menuFor.left }}
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="danger"
                                  disabled={busy}
                                  onClick={() => { setMenuFor(null); remove(c); }}
                                >
                                  Remove
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adding === 'pick' && (
        <div className="modal-overlay" onClick={() => setAdding(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <h3>Add a client</h3>
            <p className="muted" style={{ marginTop: 0 }}>
              Where are their details coming from? Whichever you pick, the form opens next
              so you can correct anything before it is saved.
            </p>
            <div className="add-choices">
              <button type="button" className="add-choice" onClick={() => { setSourceSearch(''); setAdding('amc'); }}>
                <span className="add-choice-t">From AMC</span>
                <span className="add-choice-s">Copy a firm off an AMC / PM record — its number, its people and where it is.</span>
              </button>
              <button type="button" className="add-choice" onClick={() => { setSourceSearch(''); setAdding('project'); }}>
                <span className="add-choice-t">From Project</span>
                <span className="add-choice-s">Copy the site and the customer off a project. There is no number on a project, so you add that.</span>
              </button>
              <button type="button" className="add-choice" onClick={() => { setAdding(null); setForm({ ...BLANK }); }}>
                <span className="add-choice-t">New</span>
                <span className="add-choice-s">A blank form.</span>
              </button>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn sec sm" onClick={() => setAdding(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {(adding === 'amc' || adding === 'project') && (
        <div className="modal-overlay" onClick={() => setAdding(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 620 }}>
            <h3>{adding === 'amc' ? 'Copy from an AMC record' : 'Copy from a project'}</h3>
            {/* Every record is listed, the ones already on the client list
                marked rather than hidden (the owner's decision when asked):
                a record missing from here means it does not exist, not that
                something quietly filtered it out. */}
            <p className="muted" style={{ marginTop: 0 }}>
              The ones already on the client list are greyed out. If one is marked wrongly,
              add them with the blank form instead.
            </p>
            <div className="filter-field">
              <label>Search</label>
              <input
                value={sourceSearch}
                onChange={(e) => setSourceSearch(e.target.value)}
                placeholder="Name or number"
                aria-label="Search the records"
              />
            </div>
            {sourceErr && <div className="panel err">{sourceErr}</div>}
            {!sources && !sourceErr && <p>Loading…</p>}
            {sources && sourceRows.length === 0 && (
              <p className="muted">
                {sourceSearch ? 'Nothing matches that.' : `No ${adding === 'amc' ? 'AMC records' : 'projects'} yet.`}
              </p>
            )}
            <div className="src-list">
              {sourceRows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`src-row${r.knownAs ? ' is-known' : ''}`}
                  disabled={Boolean(r.knownAs)}
                  onClick={() => copyFrom(r)}
                >
                  <span className="src-name">{r.companyName || r.clientName || 'Unnamed'}</span>
                  <span className="src-sub">
                    {[r.companyName && r.clientName ? r.clientName : '', r.phone, (r.divisions || []).join(' · ')]
                      .filter(Boolean).join(' · ') || '—'}
                  </span>
                  {r.knownAs && <span className="src-known">already a client — {r.knownAs}</span>}
                </button>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn sec sm" onClick={() => setAdding('pick')}>Back</button>
              <button type="button" className="btn sec sm" onClick={() => setAdding(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {form && (
        <div className="modal-overlay" onClick={() => setForm(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>{form.id ? 'Edit Client' : 'New Client'}</h3>
            <form onSubmit={save}>
              <div className="filter-grid">
                <div className="filter-field">
                  <label>Site</label>
                  <input
                    value={form.companyName}
                    placeholder="The firm, e.g. Kapil Agencies Moto Central"
                    onChange={(e) => setField('companyName', e.target.value)}
                  />
                </div>
                <div className="filter-field">
                  <label>Customer Name</label>
                  <input
                    value={form.clientName}
                    placeholder="The person, e.g. Rohit Gupta"
                    onChange={(e) => setField('clientName', e.target.value)}
                  />
                </div>
                <div className="filter-field">
                  <label>Designation</label>
                  <input value={form.designation} onChange={(e) => setField('designation', e.target.value)} />
                </div>
                <div className="filter-field">
                  <label>Phone</label>
                  <input value={form.phone} onChange={(e) => setField('phone', e.target.value)} />
                </div>
                <div className="filter-field">
                  <label>Email</label>
                  <input value={form.email} onChange={(e) => setField('email', e.target.value)} />
                </div>
                <div className="filter-field">
                  <label>GST</label>
                  <input value={form.gst} onChange={(e) => setField('gst', e.target.value)} />
                </div>
              </div>
              <div className="filter-field">
                <label>Address</label>
                <textarea rows={2} value={form.address} onChange={(e) => setField('address', e.target.value)} />
              </div>

              {/* Owner request (24 Nov 2026): "Solar will see only solar
                  clients and HVAC will see theirs; or if a client has both
                  HVAC and solar, or all three, can select multiple
                  division." Left unticked the client stays visible to
                  everyone — which is what every client on file is today,
                  so nothing disappears from anybody's list until somebody
                  who knows has said whose it is. */}
              <fieldset className="contacts-field">
                <legend>Divisions</legend>
                <p className="muted" style={{ marginTop: 0 }}>
                  Whose client this is. Tick more than one when they are both — an AC customer
                  who later puts panels on the roof. Leave all three unticked and every office
                  login can see them.
                </p>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                  {['HVAC', 'Solar', 'MEP'].map((d) => (
                    <label key={d} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={(form.divisions || []).includes(d)}
                        onChange={(e) => setForm((f) => {
                          const on = new Set(f.divisions || []);
                          if (e.target.checked) on.add(d); else on.delete(d);
                          return { ...f, divisions: ['HVAC', 'Solar', 'MEP'].filter((x) => on.has(x)) };
                        })}
                      />
                      {d}
                    </label>
                  ))}
                </div>
              </fieldset>

              {/* Owner request (23 Nov 2026), pointing at the AMC record's
                  own list: "put this option in Client" — and his correction
                  of my wording: "Nana Peth is Address not Site, it is a
                  place in Pune". The SITE is the firm; these are the places
                  it is at. The AMC records stay one per address; this
                  changes none of them. */}
              <fieldset className="contacts-field">
                <legend>Other addresses for this client</legend>
                <p className="muted" style={{ marginTop: 0 }}>
                  Where else this firm is — Baner, Nana Peth. Their AMC records stay one per
                  address; this is only the list of places, so the office can see them here.
                </p>
                {(form.otherAddresses || []).map((row, k) => (
                  <div className="filter-grid" key={k} style={{ marginBottom: 8 }}>
                    <div className="filter-field">
                      <label>Address</label>
                      <input
                        value={row.address}
                        placeholder="e.g. Nana Peth"
                        onChange={(e) => setForm((f) => {
                          const list = [...(f.otherAddresses || [])];
                          list[k] = { ...list[k], address: e.target.value };
                          return { ...f, otherAddresses: list };
                        })}
                      />
                    </div>
                    <div className="filter-field">
                      <label>Called</label>
                      <input
                        value={row.label || ''}
                        placeholder="optional, e.g. Branch office"
                        onChange={(e) => setForm((f) => {
                          const list = [...(f.otherAddresses || [])];
                          list[k] = { ...list[k], label: e.target.value };
                          return { ...f, otherAddresses: list };
                        })}
                      />
                    </div>
                    <div className="filter-field" style={{ alignSelf: 'end' }}>
                      <button
                        type="button"
                        className="btn danger sm"
                        onClick={() => setForm((f) => ({
                          ...f, otherAddresses: (f.otherAddresses || []).filter((_, j) => j !== k),
                        }))}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn sec sm"
                  onClick={() => setForm((f) => ({
                    ...f, otherAddresses: [...(f.otherAddresses || []), { address: '', label: '' }],
                  }))}
                >
                  + Add another address
                </button>
              </fieldset>

              <ContactsField
                value={form.contacts || []}
                onChange={(rows) => setField('contacts', rows)}
              />

              <div className="filter-field">
                <label>Notes</label>
                <textarea rows={2} value={form.notes} onChange={(e) => setField('notes', e.target.value)} />
              </div>

              <div className="modal-actions">
                <button type="button" className="btn sec sm" onClick={() => setForm(null)}>Cancel</button>
                <button type="submit" className="btn pri sm" disabled={busy}>
                  {busy ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
