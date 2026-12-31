import { useState, useEffect, useRef } from 'react';
import { api, getStoredToken } from '../../api/client';
import { API_BASE_URL } from '../../config';
import { fmtDate } from '../../utils/format';
import { todayKey } from '../../utils/platform';
import { whatsappUrl } from '../../utils/whatsapp';

/**
 * Delivery Challans — PWA `challanPanel()` / `mDC()` / `saveDC()` /
 * `mDCItem()` / `printDC()` / `mReturn()`
 * (MEP_PROJECTS_PWA/index.html:2331-2469).
 *
 * The PWA keeps challan lines in one flat array on the project, every line
 * carrying its own `no`/`date`/`by`/`remark`, and groups them for display by
 * challan number (index.html:2343-2346). This backend stores exactly the
 * same shape (Project.deliveryChallans[]), so the grouping is reproduced
 * here rather than invented server-side:
 *
 *   groups[String(d.no)] = { date, by, remark, items }   first row wins
 *   order sorted by numeric challan number, ascending
 *   items keep insertion order within their group
 *
 * Each group is one physical document: it gets a header row, an "add item to
 * this DC" action and its own PDF, with a link to send the client. The tally row,
 * the returnable banners and the per-row balance all come from the PWA.
 */

// PWA FACT (dcItemRow, index.html:2374): the unit is a fixed list, not free text.
const UNITS = ['Nos', 'Mtr', 'Kg', 'Set', 'Box', 'Roll', 'Ltr'];
// PWA FACT (DCROWS, index.html:2372): the new-challan form opens with 3 blank rows.
const BLANK_ROWS = 3;

function blankItem() {
  return { materialName: '', quantity: '', unit: 'Nos', returnable: false };
}

/** PWA FACT (index.html:2360): a returnable line's balance still on site. */
function lineBalance(d) {
  return (Number(d.quantity) || 0) - (Number(d.returnedQuantity) || 0);
}

/**
 * How much returnable material is still out on site.
 *
 * Exported because the project's own facts now show it too (owner,
 * 12 Dec 2026: "remove this from here and put it inside project"), and
 * two places counting the same thing their own way is how they come to
 * disagree.
 */
export function materialPendingReturn(project) {
  return ((project && project.deliveryChallans) || [])
    .filter((d) => d.returnable)
    .reduce((a, d) => a + lineBalance(d), 0);
}

/** PWA FACT (nextDCNo, index.html:2332-2335): max numeric part + 1, per project. */
function nextChallanNumber(rows) {
  let max = 0;
  rows.forEach((d) => {
    const n = parseInt(String(d.challanNumber).replace(/\D/g, ''), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  });
  return String(max + 1);
}

/*
 * Owner request (31 Dec 2026, "create design for DC"): the challan used to
 * be printed from a page this file wrote by hand. It is now a real PDF,
 * built on the server in the same house style as the quotation, the AMC
 * letter and the service report (backend/src/services/deliveryChallanPdf.js),
 * so there is ONE challan design and it cannot drift from the rest of what
 * the company sends out. The old buildChallanHtml() was deleted with it.
 */

export default function DeliveryChallanPanel({ project, projectId, canAct, notInService, onProjectUpdated, autoOpenNew = false }) {
  const rows = project.deliveryChallans || [];
  const panelRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(null); // { challanNumber, appending, date, receivedByName, remark, items }
  const [editIdx, setEditIdx] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [returnIdx, setReturnIdx] = useState(null);
  const [returnForm, setReturnForm] = useState({ quantity: '', remark: '' });
  const [copied, setCopied] = useState(null); // challan whose link went to the clipboard
  const [viewing, setViewing] = useState(null); // { challanNumber, url } while the PDF viewer is open

  // PWA FACT (index.html:2343-2346): group by challan number, first row of a
  // group carries its shared header values, groups sorted numerically.
  const groups = new Map();
  rows.forEach((d, i) => {
    const key = String(d.challanNumber || '-');
    if (!groups.has(key)) {
      groups.set(key, { date: d.date, receivedByName: d.receivedByName, remark: d.remark, items: [] });
    }
    groups.get(key).items.push({ d, i });
  });
  const order = [...groups.keys()].sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));

  // PWA FACT (index.html:2339-2342): the panel's tallies.
  const deliveredQty = rows.reduce((a, d) => a + (Number(d.quantity) || 0), 0);
  const returnableQty = rows.filter((d) => d.returnable).reduce((a, d) => a + (Number(d.quantity) || 0), 0);
  const returnedQty = rows.reduce((a, d) => a + (Number(d.returnedQuantity) || 0), 0);
  const pendingReturn = rows.filter((d) => d.returnable).reduce((a, d) => a + lineBalance(d), 0);
  const columnCount = canAct && notInService ? 10 : 9;

  function openNew(challanNumber) {
    const appending = Boolean(challanNumber);
    const existing = appending ? rows.find((d) => String(d.challanNumber) === String(challanNumber)) : null;
    setError(null);
    setForm({
      challanNumber: challanNumber || nextChallanNumber(rows),
      appending,
      date: existing ? fmtDate(existing.date) : todayKey(),
      receivedByName: existing ? existing.receivedByName || '' : '',
      remark: existing ? existing.remark || '' : '',
      items: Array.from({ length: BLANK_ROWS }, blankItem),
    });
  }

  /*
   * Arriving from the Delivery Challan register's "+ New Challan"
   * (owner, 26 Nov 2026): the project opens with this form already up,
   * so writing a challan is one screen, not a hunt down the page. Once
   * only -- closing it must not make it spring back.
   */
  const opened = useRef(false);
  useEffect(() => {
    if (!autoOpenNew || opened.current) return;
    if (!canAct || !notInService) return;
    opened.current = true;
    openNew(null);
    panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // openNew is stable for this purpose: it only reads rows, which are
    // loaded before the panel renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenNew, canAct, notInService]);

  function setItem(i, patch) {
    setForm((f) => ({ ...f, items: f.items.map((row, j) => (j === i ? { ...row, ...patch } : row)) }));
  }

  async function save() {
    // PWA FACT (saveDC, index.html:2405-2409): rows without a material name
    // are skipped silently; at least one real item is required.
    const items = form.items.filter((r) => r.materialName.trim());
    if (!items.length) { setError('Enter at least one material item'); return; }
    setBusy(true);
    setError(null);
    try {
      const data = await api.post(`/api/projects/${projectId}/delivery-challans`, {
        challanNumber: form.challanNumber,
        date: form.date,
        receivedByName: form.receivedByName,
        remark: form.remark,
        items,
      });
      onProjectUpdated(data.project);
      setForm(null);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  function openEdit(i) {
    const d = rows[i];
    setEditIdx(i);
    setEditForm({
      date: fmtDate(d.date),
      receivedByName: d.receivedByName || '',
      materialName: d.materialName || '',
      quantity: d.quantity || '',
      unit: d.unit || 'Nos',
      returnable: Boolean(d.returnable),
      remark: d.remark || '',
    });
  }

  async function saveEdit() {
    if (!editForm.materialName.trim()) { setError('Enter material'); return; }
    setBusy(true);
    try {
      const data = await api.patch(`/api/projects/${projectId}/delivery-challans/${editIdx}`, editForm);
      onProjectUpdated(data.project);
      setEditIdx(null);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function remove(i) {
    // PWA FACT (rmDC, index.html:2447).
    if (!window.confirm('Remove this material entry?')) return;
    setBusy(true);
    try {
      const data = await api.delete(`/api/projects/${projectId}/delivery-challans/${i}`);
      onProjectUpdated(data.project);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  function openReturn(i) {
    // PWA FACT (mReturn, index.html:2452): the quantity defaults to the balance.
    setReturnIdx(i);
    setReturnForm({ quantity: String(lineBalance(rows[i])), remark: '' });
  }

  async function saveReturn() {
    setBusy(true);
    try {
      const data = await api.post(`/api/projects/${projectId}/delivery-challans/${returnIdx}/return`, {
        quantity: Number(returnForm.quantity) || 0,
        remark: returnForm.remark,
      });
      onProjectUpdated(data.project);
      setReturnIdx(null);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  /**
   * The challan as a PDF, shown INSIDE the app.
   *
   * Owner request (31 Dec 2026): "i should be able to see this pdf in my
   * app." It used to open in a new tab, which a pop-up blocker stops
   * without saying so -- the challan was built and the screen looked as if
   * nothing had happened. Now it opens in a viewer here, with Print, Open
   * in a new tab and Download on it, so the browser's blocker is never
   * between somebody and their own document.
   *
   * Fetched rather than linked because the staff copy needs the login
   * token, which a plain <iframe src> would not send.
   */
  async function openChallanPdf(challanNumber) {
    setBusy(true);
    try {
      const resp = await fetch(
        `${API_BASE_URL}/api/projects/${projectId}/delivery-challans/${encodeURIComponent(challanNumber)}/pdf`,
        { headers: { Authorization: `Bearer ${getStoredToken()}` } }
      );
      if (!resp.ok) throw new Error('Could not build the challan PDF');
      const url = URL.createObjectURL(await resp.blob());
      setViewing({ challanNumber, url });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // A blob handed out is a blob held: freed when the panel goes away too.
  useEffect(() => () => { if (viewing) URL.revokeObjectURL(viewing.url); }, [viewing]);

  /** Close the viewer and give the blob back. */
  function closeViewer() {
    setViewing((v) => {
      if (v) URL.revokeObjectURL(v.url);
      return null;
    });
  }

  /**
   * The client's own link to this challan. Minted on the first ask and kept
   * after that, so sending the same challan twice sends the same link and an
   * older message never stops working.
   */
  async function shareChallan(challanNumber) {
    setBusy(true);
    try {
      const d = await api.get(
        `/api/projects/${projectId}/delivery-challans/${encodeURIComponent(challanNumber)}/share-link`
      );
      if (!d || !d.pdfToken) throw new Error('Could not make the link');
      const url = `${window.location.origin}/api/public/delivery-challans/${d.pdfToken}`;
      const wa = whatsappUrl(
        project.clientPhone,
        `Dear ${project.clientName || project.customer || 'Sir/Madam'},\n\n`
        + `Please find our delivery challan No. ${challanNumber}`
        + `${project.name ? ` for ${project.name}` : ''}:\n${url}`
      );
      if (wa) { window.open(wa, '_blank', 'noopener'); return; }
      /* No number on the client's record: give them the link to paste. */
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        setError(null);
        setCopied(challanNumber);
        setTimeout(() => setCopied(null), 4000);
        return;
      }
      window.prompt('Copy the challan link', url);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  async function exportCsv() {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/projects/${projectId}/delivery-challans/export.csv`, {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      if (!resp.ok) throw new Error('Export failed');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `challan-${project.name || 'project'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { setError(`Export failed: ${err.message}`); }
  }

  /*
   * <object>, not <iframe>: a browser with no built-in PDF viewer shows the
   * fallback inside it, where an iframe would show a blank white rectangle
   * and no clue what went wrong. Printing goes through the embedded
   * document's own window so the PDF prints, not the page around it, and
   * falls back to a new tab where that is not allowed.
   */
  const viewer = viewing && (
    <div className="modal-overlay" onClick={closeViewer}>
      <div className="modal modal-xl dc-viewer" onClick={(e) => e.stopPropagation()}>
        <div className="dc-viewer-bar">
          <h3 style={{ margin: 0, border: 0, padding: 0 }}>Delivery Challan {viewing.challanNumber}</h3>
          <span className="btn-row">
            <button className="btn sec sm" onClick={() => {
              /* Print the PDF itself, not the page around it. */
              const f = document.getElementById('dc-pdf-frame');
              try { f.contentWindow.focus(); f.contentWindow.print(); }
              catch { window.open(viewing.url, '_blank'); }
            }}>🖨 Print</button>
            <a className="btn sec sm" href={viewing.url} target="_blank" rel="noopener noreferrer">Open in a new tab</a>
            <a className="btn sec sm" href={viewing.url} download={`Delivery-Challan-${viewing.challanNumber}.pdf`}>⬇ Download</a>
            <button className="btn ghost sm" onClick={closeViewer}>Close</button>
          </span>
        </div>
        <object
          id="dc-pdf-frame"
          data={viewing.url}
          type="application/pdf"
          className="dc-viewer-doc"
          aria-label={`Delivery Challan ${viewing.challanNumber}`}
        >
          <div className="dc-viewer-fallback">
            <p>This browser will not show a PDF on the page.</p>
            <span className="btn-row">
              <a className="btn pri sm" href={viewing.url} target="_blank" rel="noopener noreferrer">Open the challan in a new tab</a>
              <a className="btn sec sm" href={viewing.url} download={`Delivery-Challan-${viewing.challanNumber}.pdf`}>⬇ Download it</a>
            </span>
          </div>
        </object>
      </div>
    </div>
  );

  return (
    <div className="panel flush" ref={panelRef}>
      {viewer}
      <div className="panel-head">
        <h3>📦 Delivery Challans — Material</h3>
        <div className="panel-head-meta">
          <span className="status-badge status-open">{order.length} DC · {rows.length} items</span>
          {returnableQty > 0 && (
            <span className={`status-badge ${pendingReturn > 0 ? 'status-lost' : 'status-received'}`}>
              Returnable pending: {pendingReturn}
            </span>
          )}
          {canAct && notInService && (
            <button className="btn pri sm" onClick={() => openNew(null)}>+ New Delivery Challan</button>
          )}
          <button className="btn sec sm" onClick={exportCsv}>📥 Export</button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {rows.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">📦</div>
          <div className="empty-state-title">No material recorded yet.</div>
          <p className="muted">
            Create a delivery challan for each material delivery — DC numbers run 1, 2, 3… for this project.
          </p>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>DC No</th>
                  <th>#</th>
                  <th>Material</th>
                  <th>Qty</th>
                  <th>Unit</th>
                  <th>Type</th>
                  <th>Returned</th>
                  <th>Balance on Site</th>
                  <th>Remark</th>
                  {canAct && notInService && <th></th>}
                </tr>
              </thead>
              <tbody>
                {order.map((key) => {
                  const g = groups.get(key);
                  return [
                    <tr key={`g-${key}`} className="group-row">
                      <td colSpan={columnCount}>
                        <strong>DC No {key}</strong> · {fmtDate(g.date)} · Received by: {g.receivedByName || '-'}
                        {g.remark ? ` · ${g.remark}` : ''}
                        <span className="btn-row" style={{ marginLeft: 8 }}>
                          {canAct && notInService && (
                            <button className="btn ghost sm" onClick={() => openNew(key)}>+ add item to this DC</button>
                          )}
                          <button className="btn sec sm" disabled={busy} onClick={() => openChallanPdf(key)}>📄 Challan PDF</button>
                          <button className="btn sec sm" disabled={busy} onClick={() => shareChallan(key)}>
                            {project.clientPhone ? 'Send on WhatsApp' : 'Copy link for the client'}
                          </button>
                        </span>
                        {copied === key && <span className="muted" style={{ marginLeft: 8 }}>Link copied.</span>}
                      </td>
                    </tr>,
                    ...g.items.map((entry, n) => {
                      const d = entry.d;
                      const bal = lineBalance(d);
                      return (
                        <tr key={`i-${entry.i}`} className={d.returnable && bal > 0 ? 'row-bad' : undefined}>
                          <td></td>
                          <td>{n + 1}</td>
                          <td><strong>{d.materialName}</strong></td>
                          <td>{d.quantity}</td>
                          <td>{d.unit || '-'}</td>
                          <td>
                            <span className={`div-chip ${d.returnable ? 'b-prp' : 'b-gry'}`}>
                              {d.returnable ? 'Returnable' : 'Consumable'}
                            </span>
                          </td>
                          <td>{d.returnable ? (d.returnedQuantity || 0) : '-'}</td>
                          <td className={d.returnable && bal > 0 ? 'due' : undefined}>{d.returnable ? bal : '-'}</td>
                          <td>{d.remark || '-'}</td>
                          {canAct && notInService && (
                            <td className="nowrap">
                              <div className="btn-row">
                                {d.returnable && <button className="btn sec sm" onClick={() => openReturn(entry.i)}>Return</button>}
                                <button className="btn sec sm" onClick={() => openEdit(entry.i)}>Edit</button>
                                <button className="btn danger sm" onClick={() => remove(entry.i)}>✕</button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    }),
                  ];
                })}
                {/* PWA FACT (index.html:2365): the TALLY row. */}
                <tr className="strong">
                  <td colSpan={3}>TALLY</td>
                  <td>{deliveredQty}</td>
                  <td colSpan={2}>total delivered qty</td>
                  <td>{returnedQty}</td>
                  <td colSpan={canAct && notInService ? 3 : 2}>{pendingReturn} to return</td>
                </tr>
              </tbody>
            </table>
          </div>
          {/* PWA FACT (index.html:2367-2368). */}
          {pendingReturn > 0 ? (
            <div className="alert alert-warn">
              {pendingReturn} returnable qty still on site — must be returned to office before project closure.
            </div>
          ) : (
            returnableQty > 0 && <div className="alert alert-success">✔ All returnable material returned to office.</div>
          )}
        </>
      )}

      {/* New / append challan — PWA `mDC()` (index.html:2380-2399) */}
      {form && (
        <div className="modal-overlay" onClick={() => setForm(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <h3>{form.appending ? `Add items to DC No ${form.challanNumber}` : 'New Delivery Challan'}</h3>
            <div className="form-grid">
              <div className="filter-field">
                <label>DC No (auto)</label>
                <input value={form.challanNumber} readOnly className="mono strong" />
              </div>
              <div className="filter-field">
                <label>Date</label>
                <input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
              </div>
              <div className="filter-field">
                <label>Received By (site)</label>
                <input value={form.receivedByName} onChange={(e) => setForm((f) => ({ ...f, receivedByName: e.target.value }))} />
              </div>
              <div className="filter-field full-width">
                <label>DC Remark</label>
                <input value={form.remark} onChange={(e) => setForm((f) => ({ ...f, remark: e.target.value }))} />
              </div>
            </div>
            <h4 className="section-title">Items</h4>
            {form.items.map((item, i) => (
              <div className="fu-row" key={i}>
                <input
                  placeholder="Material description"
                  value={item.materialName}
                  onChange={(e) => setItem(i, { materialName: e.target.value })}
                  className="grow"
                />
                <input
                  type="number"
                  placeholder="Qty"
                  value={item.quantity}
                  onChange={(e) => setItem(i, { quantity: e.target.value })}
                />
                <select value={item.unit} onChange={(e) => setItem(i, { unit: e.target.value })}>
                  {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
                <select
                  value={item.returnable ? '1' : '0'}
                  onChange={(e) => setItem(i, { returnable: e.target.value === '1' })}
                >
                  <option value="0">Consumable</option>
                  <option value="1">Returnable</option>
                </select>
                {form.items.length > 1 && (
                  <button type="button" className="btn danger sm" onClick={() => setForm((f) => ({ ...f, items: f.items.filter((_, j) => j !== i) }))}>✕</button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="btn sec sm"
              onClick={() => setForm((f) => ({ ...f, items: [...f.items, blankItem()] }))}
            >
              + Add another item
            </button>
            {error && <div className="alert alert-error">{error}</div>}
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setForm(null)}>Cancel</button>
              <button className="btn pri sm" onClick={save} disabled={busy}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit one item — PWA `mDCItem()` (index.html:2412-2421) */}
      {editIdx !== null && (
        <div className="modal-overlay" onClick={() => setEditIdx(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Edit Material Entry</h3>
            <div className="form-grid">
              <div className="filter-field">
                <label>Date</label>
                <input type="date" value={editForm.date} onChange={(e) => setEditForm((f) => ({ ...f, date: e.target.value }))} />
              </div>
              <div className="filter-field">
                <label>Received By (site)</label>
                <input value={editForm.receivedByName} onChange={(e) => setEditForm((f) => ({ ...f, receivedByName: e.target.value }))} />
              </div>
              <div className="filter-field">
                <label>Type</label>
                <select value={editForm.returnable ? '1' : '0'} onChange={(e) => setEditForm((f) => ({ ...f, returnable: e.target.value === '1' }))}>
                  <option value="0">Consumable</option>
                  <option value="1">Returnable</option>
                </select>
              </div>
              <div className="filter-field">
                <label>Material</label>
                <input value={editForm.materialName} onChange={(e) => setEditForm((f) => ({ ...f, materialName: e.target.value }))} />
              </div>
              <div className="filter-field">
                <label>Qty</label>
                <input type="number" value={editForm.quantity} onChange={(e) => setEditForm((f) => ({ ...f, quantity: e.target.value }))} />
              </div>
              <div className="filter-field">
                <label>Unit</label>
                <select value={editForm.unit} onChange={(e) => setEditForm((f) => ({ ...f, unit: e.target.value }))}>
                  {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
              <div className="filter-field full-width">
                <label>Remark</label>
                <input value={editForm.remark} onChange={(e) => setEditForm((f) => ({ ...f, remark: e.target.value }))} />
              </div>
            </div>
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setEditIdx(null)}>Cancel</button>
              <button className="btn pri sm" onClick={saveEdit} disabled={busy}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Record a return — PWA `mReturn()` (index.html:2448-2456) */}
      {returnIdx !== null && (
        <div className="modal-overlay" onClick={() => setReturnIdx(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Record Material Return</h3>
            <p className="muted">
              DC No {rows[returnIdx].challanNumber} — {rows[returnIdx].materialName}
              <br />Delivered: {rows[returnIdx].quantity} · already returned: {rows[returnIdx].returnedQuantity || 0}
              {' '}· balance on site: {lineBalance(rows[returnIdx])}
            </p>
            <div className="filter-field">
              <label>Return Quantity</label>
              <input type="number" value={returnForm.quantity} onChange={(e) => setReturnForm((f) => ({ ...f, quantity: e.target.value }))} />
            </div>
            <div className="filter-field">
              <label>Returned By / Remark</label>
              <input value={returnForm.remark} onChange={(e) => setReturnForm((f) => ({ ...f, remark: e.target.value }))} />
            </div>
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setReturnIdx(null)}>Cancel</button>
              <button className="btn pri sm" onClick={saveReturn} disabled={busy || !returnForm.quantity}>Return</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
