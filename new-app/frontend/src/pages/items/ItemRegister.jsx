import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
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
  const [division, setDivision] = useState('HVAC');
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
    { key: 'Equipment', title: 'Equipment' },
    { key: 'Accessories', title: 'Accessories' },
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
              {group.key === '' ? ' · written before the section was recorded' : ''}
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
              <div style={{ textAlign: 'right' }}>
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
            </div>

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
