import { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, getStoredToken, assertDownloadOk } from '../../api/client';
import { API_BASE_URL } from '../../config';
import { useAuth } from '../../auth/AuthContext';
import { todayKey } from '../../utils/platform';
import { EnquiryFilterPanel, EnquiryTable, filterParams } from './EnquiryFilterPanel';
import SortSelect, { sortRows, useSort, modesFor } from '../../components/SortSelect';
import SegmentSelect from '../../components/SegmentSelect';

/**
 * Enquiry List — PWA `vEnqs()` / `enqTable()` exact reproduction.
 *
 * PWA MENUS: only sales + admin have the Enquiries menu item.
 * PWA vEnqs: shows all non-Lost enquiries by default.
 * "+ New Enquiry" button: sales and admin (owner decision, 29 Oct 2026; the
 * PWA showed it to sales only).
 * Filters: q, seg, siteType, rating, status, ref, from/to, ndFrom/ndTo, vmin/vmax
 * Table columns: #, Project/Address, Site Type, Cap., Customer, Reference,
 *   Segment, Rating, Action Done, Next Action, Next Date, Value, Status
 * Export: dlEnq -> CSV download
 */

export default function EnquiryList() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [enquiries, setEnquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // PWA FACT: goSeg(k) (index.html:1607) — a dashboard segment row opens
  // the enquiry list pre-filtered to that segment (?segment=HVAC).
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState(() => (searchParams.get('segment') ? { segment: searchParams.get('segment') } : {}));
  const [showFilters, setShowFilters] = useState(() => Boolean(searchParams.get('segment')));
  // Owner request (23 Nov 2026): A–Z, Z–A, newest, oldest.
  /* Owner request (9 Dec 2026): "in sort add division also." */
  const sortModes = modesFor({ division: true });
  const [sort, setSort] = useSort('enquiries', sortModes);
  /*
   * Owner request (9 Dec 2026): the division beside the sort, so picking
   * one is not three clicks through the Filters panel. On an enquiry the
   * division is the `segment` field, which is the register's existing
   * filter -- the control below reads and writes that same filter, so the
   * panel and the header always agree and only one request goes out.
   *
   * A Project Manager is confined to its own division by the server, so
   * it is offered no choice it could not act on.
   */
  const PM_DIVISION = { hvac_pm: 'HVAC', solar_pm: 'Solar', mep_pm: 'MEP' };
  const divisionScope = PM_DIVISION[user?.role] || '';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = filterParams(filters);
      const qs = params.toString();
      const data = await api.get('/api/enquiries' + (qs ? '?' + qs : ''));
      setEnquiries(data.enquiries || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { load(); }, [load]);

  function setFilter(key, value) {
    setFilters(prev => ({ ...prev, [key]: value }));
  }
  function clearFilters() {
    setFilters({});
  }

  async function handleExport() {
    try {
      const params = filterParams(filters);
      const qs = params.toString();
      const resp = await fetch(
        API_BASE_URL + '/api/enquiries/export.csv' + (qs ? '?' + qs : ''),
        { headers: { Authorization: `Bearer ${getStoredToken()}` } }
      );
      await assertDownloadOk(resp); // a refused export must not be saved as a file
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `enquiries-${todayKey()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Export failed: ' + err.message);
    }
  }


  return (
    <div className="enq-page">
      <div className="enq-header">
        <h2>📋 Enquiries</h2>
        <div className="enq-actions">
          {/* Owner request (9 Dec 2026): the division, beside the sort. */}
          <SegmentSelect
            value={filters.segment}
            onChange={(v) => setFilter('segment', v)}
            scope={divisionScope}
          />
          {/* Owner request (23 Nov 2026): the sort, on the right. */}
          <SortSelect value={sort} onChange={setSort} modes={sortModes} />
          <button className="btn sec sm" onClick={() => setShowFilters(!showFilters)}>
            🔎 {showFilters ? 'Hide Filters' : 'Filters'}
          </button>
          <button className="btn sec sm" onClick={handleExport}>📥 Export CSV</button>
          {/* Owner decision (29 Oct 2026): sales and admin may raise an Enquiry. */}
          {(user?.role === 'sales' || user?.role === 'admin') && (
            <button className="btn pri sm" onClick={() => navigate('/enquiries/new')}>+ New Enquiry</button>
          )}
        </div>
      </div>

      {showFilters && (
        <EnquiryFilterPanel
          rows={enquiries}
          filters={filters}
          setFilter={setFilter}
          clearFilters={clearFilters}
          showStatus
        />
      )}

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <p className="muted">Loading enquiries...</p>
      ) : enquiries.length === 0 ? (
        <p className="muted">No enquiries found.</p>
      ) : (
        <EnquiryTable
          rows={sortRows(enquiries, sort, {
            name: (e) => e.name,
            date: (e) => e.createdAt,
            /* A lead's division is its segment -- which may also be AMC,
               and that sorts after the three divisions. */
            division: (e) => e.segment,
          })}
          todayKey={todayKey()}
          onOpen={(e) => navigate(`/enquiries/${e.id}`)}
          /* Owner request (20 Nov 2026): "admin can see all Enquiries with
             sales engineer name." A sales login sees only its own leads, so
             the column would say the same name on every row. */
          extraColumns={user?.role === 'admin' ? [{
            key: 'assignedSalesName',
            label: 'Sales',
            render: (e) => e.assignedSalesName || <span className="muted">— not allocated —</span>,
          }] : []}
        />
      )}
    </div>
  );
}
