import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { api } from '../../api/client';
import { money, fmtDate } from '../../utils/format';
import DivisionSelector from '../../components/DivisionSelector';

/**
 * Items — the item library, with every amount each item has been quoted at.
 *
 * Owner request (3 Dec 2026): "next to all quotation create item section
 * where we can see the item and their amount used in each quotation and
 * record is new a new item or their amount it should automatically be saved
 * under item section and if we put old item with new amount all the old
 * amount and the new amount should be saved to that item and no duplicates."
 *
 * Nothing is typed in here. An item appears because a quotation was saved
 * with it, and an amount appears because that quotation used it. The same
 * name twice is one item, whatever the case or spacing; the same amount
 * twice is one amount, with the quotations it was used on listed against it.
 *
 * API: GET /api/item-names/register?division=
 *      DELETE /api/item-names/:id   (admin)
 */
export default function ItemRegister() {
  const navigate = useNavigate();
  const { user } = useAuth();
  /* The library is shared by everybody who writes a quotation, so renaming
     or removing a row is admin's — the same gate the server keeps. */
  const canManage = ['super', 'admin'].includes(user?.role);
  const [division, setDivision] = useState('HVAC');
  const [editing, setEditing] = useState(null);   // the item being corrected
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState('');

  const load = useCallback(async () => {
    if (!division) return;
    setLoading(true);
    setError('');
    try {
      const data = await api.get(`/api/item-names/register?division=${encodeURIComponent(division)}`);
      setItems(data.items || []);
    } catch (err) {
      setError(err.message || 'Could not load the items.');
    } finally {
      setLoading(false);
    }
  }, [division]);

  useEffect(() => { load(); }, [load]);

  function startEdit(item) {
    setActionError('');
    setEditing({
      id: item.id,
      name: item.name || '',
      unit: item.unit || '',
      defaultSection: item.defaultSection || '',
    });
  }

  async function saveEdit(e) {
    e.preventDefault();
    setActionError('');
    setBusy(true);
    try {
      await api.patch(`/api/item-names/${editing.id}`, {
        name: editing.name,
        unit: editing.unit,
        defaultSection: editing.defaultSection,
      });
      setEditing(null);
      await load();
    } catch (err) {
      setActionError(err.message || 'Could not save the item.');
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(item) {
    const amounts = (item.rates || []).length;
    const warning = amounts
      ? `\n\nThe ${amounts} amount${amounts === 1 ? '' : 's'} recorded against it go too. The quotations themselves are not touched.`
      : '\n\nThe quotations themselves are not touched.';
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Remove "${item.name}" from the item list?${warning}`)) return;
    setActionError('');
    setBusy(true);
    try {
      await api.delete(`/api/item-names/${item.id}`);
      await load();
    } catch (err) {
      setActionError(err.message || 'Could not remove the item.');
    } finally {
      setBusy(false);
    }
  }

  const q = search.trim().toLowerCase();
  const rows = q
    ? items.filter((i) => String(i.name || '').toLowerCase().includes(q))
    : items;

  const priced = rows.filter((i) => (i.rates || []).length > 0);

  /*
   * Owner request (3 Dec 2026): "arrange the item properly by Equipment and
   * Accessories." A quotation keeps its two halves apart and so does this —
   * an item sits under the half it was last written in. Anything the
   * library holds from before that was recorded goes last, under its own
   * heading, rather than being guessed into one of the two.
   */
  const GROUPS = [
    /* The sheets this came from call these the high side and the low side,
       so both names are given (owner, 3 Dec 2026: "equipment(high side)
       and accesories"). The documents themselves still say Equipment and
       Accessories, as decided on 23 Oct 2026. */
    { key: 'Equipment', title: 'Equipment (High Side)' },
    { key: 'Accessories', title: 'Accessories (Low Side)' },
    { key: '', title: 'Not yet placed' },
  ];
  const grouped = GROUPS
    .map((g) => ({
      ...g,
      items: rows.filter((i) => (i.defaultSection || '') === g.key),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="enq-page">
      <div className="enq-header">
        <h2>📦 Items</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <DivisionSelector value={division} onChange={setDivision} />
          <button className="btn sec sm" onClick={load} disabled={loading}>Refresh</button>
        </div>
      </div>

      <div className="panel">
        <p className="muted" style={{ marginTop: 0 }}>
          Every item that has been written on a quotation, with the amounts it
          was quoted at. Saving a quotation adds anything new here by itself —
          a new item, or a new amount for an item already on the list. The same
          item is never listed twice, and neither is the same amount.
        </p>
        <div className="search-bar">
          <input
            type="text"
            placeholder="Search items..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <p className="muted" style={{ fontSize: 13 }}>
          {loading ? 'Loading…' : `${rows.length} item${rows.length === 1 ? '' : 's'}`}
          {!loading && priced.length !== rows.length
            ? ` · ${rows.length - priced.length} with no amount recorded yet`
            : ''}
        </p>
      </div>

      {error && <div className="panel" role="alert" style={{ color: '#b42318' }}>{error}</div>}
      {actionError && (
        <div className="panel" role="alert" style={{ color: '#b42318' }}>{actionError}</div>
      )}

      {!loading && !error && rows.length === 0 && (
        <div className="panel">
          <div className="empty-state">
            <div className="empty-state-icon">📦</div>
            <div className="empty-state-title">Nothing here yet.</div>
            <div className="muted">
              An item appears here the first time a quotation is saved with it.
            </div>
          </div>
        </div>
      )}

      {grouped.map((group) => (
        <div key={group.key || 'unplaced'}>
          <h3 style={{ margin: '18px 0 2px' }}>
            {group.title}
            <span className="muted" style={{ fontWeight: 400, fontSize: 13, marginLeft: 8 }}>
              {group.items.length} item{group.items.length === 1 ? '' : 's'}
              {group.key === ''
                ? ' · no section recorded — run the backfill to place them'
                : ''}
            </span>
          </h3>
          {group.items.map((item) => {
        const rates = item.rates || [];
        const open = openId === item.id;
        return (
          <div className="panel" key={item.id} style={{ marginTop: 10 }}>
            <div
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
                gap: 10, flexWrap: 'wrap', cursor: rates.length ? 'pointer' : 'default',
              }}
              onClick={() => rates.length && setOpenId(open ? '' : item.id)}
            >
              <div>
                <strong>{item.name}</strong>
                <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                  {[
                    item.unit || null,
                    `used ${item.usageCount || 0}×`,
                    item.lastUsedAt ? `last ${fmtDate(item.lastUsedAt)}` : null,
                  ].filter(Boolean).join(' · ')}
                </span>
              </div>
              <div style={{ textAlign: 'right', display: 'flex', alignItems: 'center', gap: 10 }}>
                <div>
                {rates.length === 0 ? (
                  <span className="muted" style={{ fontSize: 13 }}>
                    No amount recorded yet
                  </span>
                ) : (
                  <>
                    <strong>{money((item.lastSupplyRate || 0) + (item.lastInstallationRate || 0))}</strong>
                    <span className="muted" style={{ fontSize: 12, marginLeft: 6 }}>
                      last used
                      {rates.length > 1
                        ? ` · ${rates.length} amounts (${money(item.lowestAmount)} – ${money(item.highestAmount)})`
                        : ''}
                      {' · '}{open ? 'hide' : 'show'}
                    </span>
                  </>
                )}
                </div>
                {canManage && (
                  /* Owner request (3 Dec 2026): "give edit and delete to
                     each item." Stopping the click here so opening the
                     amounts and correcting the row stay separate. */
                  <span style={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="btn sec sm"
                      disabled={busy}
                      onClick={() => startEdit(item)}
                    >
                      Edit
                    </button>{' '}
                    <button
                      type="button"
                      className="btn danger sm"
                      disabled={busy}
                      onClick={() => removeItem(item)}
                    >
                      Delete
                    </button>
                  </span>
                )}
              </div>
            </div>

            {editing && editing.id === item.id && (
              <form onSubmit={saveEdit} className="panel" style={{ marginTop: 10 }}>
                <div className="form-grid">
                  <label className="filter-field" style={{ gridColumn: '1 / -1' }}>
                    Name
                    <input
                      value={editing.name}
                      onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    />
                  </label>
                  <label className="filter-field">
                    Unit
                    <input
                      value={editing.unit}
                      placeholder="Nos"
                      onChange={(e) => setEditing({ ...editing, unit: e.target.value })}
                    />
                  </label>
                  <label className="filter-field">
                    Section
                    <select
                      value={editing.defaultSection}
                      onChange={(e) => setEditing({ ...editing, defaultSection: e.target.value })}
                    >
                      <option value="Equipment">Equipment (High Side)</option>
                      <option value="Accessories">Accessories (Low Side)</option>
                      <option value="">Neither</option>
                    </select>
                  </label>
                </div>
                <p className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
                  The amounts are a record of what was actually quoted and are
                  not edited here — change the quotation and they follow.
                </p>
                <button type="submit" className="btn pri sm" disabled={busy}>
                  {busy ? 'Saving…' : 'Save'}
                </button>{' '}
                <button
                  type="button"
                  className="btn sec sm"
                  disabled={busy}
                  onClick={() => { setEditing(null); setActionError(''); }}
                >
                  Cancel
                </button>
              </form>
            )}

            {open && rates.length > 0 && (
              <div className="table-wrap" style={{ marginTop: 10 }}>
                <table className="data-table stacks-on-phone" style={{ fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th>Supply</th>
                      <th>Installation</th>
                      <th>Amount</th>
                      <th>Unit</th>
                      <th>Used</th>
                      <th>On which quotations</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rates.map((r, i) => (
                      <tr key={i}>
                        <td data-label="Supply">{money(r.supplyRate)}</td>
                        <td data-label="Installation">{money(r.installationRate)}</td>
                        <td data-label="Amount">
                          <strong>{money((r.supplyRate || 0) + (r.installationRate || 0))}</strong>
                        </td>
                        <td data-label="Unit">{r.unit || '—'}</td>
                        <td data-label="Used">
                          {r.count || 1}× {r.usedAt ? `· ${fmtDate(r.usedAt)}` : ''}
                        </td>
                        <td data-label="On which quotations">
                          {(r.quotations || []).length === 0 ? '—' : (r.quotations || []).map((u, n) => (
                            <span key={n}>
                              {n > 0 ? ', ' : ''}
                              {u.quotationId ? (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/quotations/${u.quotationId}`)}
                                  title={u.customerName || ''}
                                  style={{
                                    background: 'none', border: 0, padding: 0,
                                    color: '#1457b8', cursor: 'pointer',
                                    textDecoration: 'underline', font: 'inherit',
                                  }}
                                >
                                  {u.quotationNumber || 'Quotation'}
                                </button>
                              ) : (u.quotationNumber || 'Quotation')}
                            </span>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
          })}
        </div>
      ))}
    </div>
  );
}
