import { Fragment, useState, useEffect, useCallback } from 'react';
import { api, getStoredToken, assertDownloadOk } from '../../api/client';
import { API_BASE_URL } from '../../config';
import { money, fmtDate } from '../../utils/format';
import { todayKey } from '../../utils/platform';

/**
 * Payment Ledger — PWA `vPayments()` exact reproduction.
 *
 * PWA MENUS: only finance + admin have the Payments menu item.
 * Sections: KPI bar, pending payments table, receipts ledger, settled milestones,
 *   manual add section.
 * Export buttons: dlPayments (pending CSV), dlReceipts (receipts CSV).
 *
 * PWA payment model:
 *   payRcvd(x) = sum of partPayments[].amount
 *   payBal(x) = max(0, amount - payRcvd(x))
 *   syncPayStatus: if balance <= 0 -> Received, else -> Pending
 *
 * Modes: Bank Transfer/NEFT, Cheque, UPI, Cash, RTGS
 * Overpayment guard: amount > balance requires confirmOverpayment flag
 */

const PAYMENT_MODES = ['Bank Transfer/NEFT', 'Cheque', 'UPI', 'Cash', 'RTGS'];

export default function PaymentLedger() {
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');

  // Add Part Payment modal
  const [addTarget, setAddTarget] = useState(null);
  const [addForm, setAddForm] = useState({ amount: '', date: '', mode: 'Bank Transfer/NEFT', reference: '', remark: '', invoiceIssued: false });
  const [busy, setBusy] = useState(false);

  // Payment History modal
  const [historyTarget, setHistoryTarget] = useState(null);

  // Edit Part Payment modal
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({});

  /*
   * Open rows (owner decision, 30 Oct 2026).
   *
   * This table carried thirteen columns, so Record Receipt, Follow-up and
   * Edit Milestone sat off the right edge behind a horizontal scroll and had
   * to be slid into view for every single row. The columns that are read one
   * row at a time — phone, who raised it, the remark, the last call and what
   * was discussed — now live in a strip that opens under the row, together
   * with those buttons. What is left fits a laptop without sliding.
   *
   * Delete is NOT in the strip. It stays in the Actions cell where it has
   * always been: a destructive button should cost a deliberate reach, not sit
   * under the thumb beside Mark Received.
   */
  /*
   * Owner request (19 Nov 2026): "in pending payment there should be option
   * called Sales Order where we can see all sales order payment" — the
   * pending table opens on the payments that were added by hand, and the
   * milestone payments a sales order raised sit behind their own tab. One
   * table, one set of buttons; only which rows it holds changes.
   */
  const [pendingTab, setPendingTab] = useState('manual');

  const [openRows, setOpenRows] = useState(() => new Set());
  const toggleRow = (id) => setOpenRows((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  /* Owner request (21 Nov 2026): "here the payment showing each step of
     project, i want it show client wise … Client name, then inside the
     client show all their payment from SO stages." So the Sales Order tab
     is one line per job, opened to see that job's milestones. */
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const toggleGroup = (key) => setOpenGroups((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  // Follow-up modal
  const [followTarget, setFollowTarget] = useState(null);
  const [followForm, setFollowForm] = useState({ lastCallDate: '', nextCallDate: '', discussionNotes: '', remark: '' });

  // Manual Add modal
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [manualForm, setManualForm] = useState({ projectOrReference: '', amount: '', personName: '', phone: '', remark: '' });
  /*
   * What the Project / Reference box offers: this company's projects first,
   * then its clients. Loaded once, when the manual form is opened, and only
   * for the logins that can open it.
   */
  const [referenceOptions, setReferenceOptions] = useState([]);

  // Edit Milestone modal
  const [editMilTarget, setEditMilTarget] = useState(null);
  const [editMilForm, setEditMilForm] = useState({});
  /* Owner request (30 Nov 2026): a settled payment can be put back.
     Received is not a stored setting -- syncPayStatus recomputes it from
     the money in -- so choosing "Not received" takes the money entries
     off, which is what moves the payment, and its sales-order milestone,
     back to Pending. */
  const [editMilStatus, setEditMilStatus] = useState('Received');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get('/api/payments');
      setPayments(data.payments || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Computed values (PWA payRcvd, payBal)
  function received(p) { return (p.partPayments || []).reduce((a, pp) => a + (Number(pp.amount) || 0), 0); }
  function balance(p) { return Math.max(0, (p.amount || 0) - received(p)); }

  /**
   * PWA FACT (`hit()`, index.html:1819-1824, over the field list at
   * index.html:3707): every whitespace-separated word of the query must
   * appear somewhere in the row — project, person, phone, remark,
   * discussion, SO number, amount and status.
   */
  function matches(p) {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const blob = [p.projectOrReference, p.personName, p.phone, p.remark, p.discussionNotes, p.orderNumber, p.amount, p.status]
      .filter((v) => v !== undefined && v !== null && v !== '')
      .join(' ')
      .toLowerCase();
    return words.every((w) => blob.includes(w));
  }

  /* Owner decision (7 Dec 2026): "it should only be seen after the
     checklist milestone is completed." A milestone taken at a checklist
     point stays out of the pending list until that point is ticked and
     signed off -- which is the moment the app raises it to Finance by
     itself (projectService.releaseLinkedMilestones). The server works
     out which those are and marks them `awaitingMilestone`.

     The record is only hidden from the list. It is still in `payments`,
     so Billed, Collected and Outstanding are unchanged and the money
     coming is not quietly written off the books. */
  const waiting = payments.filter((p) => p.awaitingMilestone);
  const visible = payments.filter((p) => !p.awaitingMilestone);
  const filtered = visible.filter(matches);
  // PWA FACT (index.html:3721): milestones a PM has raised sort to the top.
  const pending = filtered
    .filter(p => p.status === 'Pending')
    .slice()
    .sort((a, b) => (b.raisedToFinance ? 1 : 0) - (a.raisedToFinance ? 1 : 0));
  // PWA FACT (index.html:3886): settled milestones show newest first.
  const settled = filtered.filter(p => p.status === 'Received').slice().reverse();
  // Written off — out of the pending pile, kept in a list of its own.
  const lost = filtered.filter(p => p.status === 'Lost').slice().reverse();
  const lostValue = lost.reduce((a, p) => a + (p.amount || 0), 0);
  const raised = pending.filter(p => p.raisedToFinance);
  // A payment belongs to a sales order when it was raised from one of its
  // milestones; everything else was typed in on this screen.
  const pendingManual = pending.filter((p) => !p.salesOrderId);
  const pendingOrders = pending.filter((p) => p.salesOrderId);
  const shownPending = pendingTab === 'orders' ? pendingOrders : pendingManual;

  /* PWA FACT (index.html:3859-3863): the five KPI cards are computed over
     ALL of the company's payments — the search box narrows the tables, not
     the cards, so the totals stay a stable statement of where finance
     stands. "Raised by PM" counts only PENDING raised milestones. */
  /* A payment written off as lost (owner request, 20 Nov 2026) is money
     nobody is collecting, so it is left out of Billed and Outstanding —
     counting it would have the cards state a debt that has been given up
     on. It is counted in its own panel below instead. */
  const live = payments.filter((p) => p.status !== 'Lost');   // every record, hidden ones included
  const totalBilled = live.reduce((a, p) => a + (p.amount || 0), 0);
  const totalCollected = live.reduce((a, p) => a + received(p), 0);
  const outstanding = totalBilled - totalCollected;
  const partPaid = payments.filter(p => p.status === 'Pending' && received(p) > 0).length;
  const raisedCount = payments.filter(p => p.status === 'Pending' && p.raisedToFinance).length;

  /* PWA FACT (index.html:3708-3711): the pending panel's own three badges
     DO follow the search, so they describe the rows on screen. */
  const pendBilled = shownPending.reduce((a, p) => a + (p.amount || 0), 0);
  const pendReceived = shownPending.reduce((a, p) => a + received(p), 0);
  const pendBalance = shownPending.reduce((a, p) => a + balance(p), 0);

  /* One line per sales order on the Sales Order tab, with that order's
     milestones underneath when it is opened. A job with its three stages
     was three rows of the same name; it is one row now. */
  const orderGroups = [];
  const byOrder = new Map();
  for (const p of shownPending) {
    const key = String(p.salesOrderId || p.id);
    if (!byOrder.has(key)) {
      byOrder.set(key, {
        key, name: p.projectOrReference, orderNumber: p.orderNumber,
        person: p.personName, phone: p.phone, rows: [],
      });
    }
    byOrder.get(key).rows.push(p);
  }
  for (const g of byOrder.values()) {
    g.amount = g.rows.reduce((a, p) => a + (p.amount || 0), 0);
    g.received = g.rows.reduce((a, p) => a + received(p), 0);
    g.balance = g.rows.reduce((a, p) => a + balance(p), 0);
    g.raised = g.rows.some((p) => p.raisedToFinance);
    orderGroups.push(g);
  }
  const displayRows = pendingTab === 'orders'
    ? orderGroups.flatMap((g) => [
      { type: 'group', g },
      ...(openGroups.has(g.key) ? g.rows.map((p) => ({ type: 'row', p })) : []),
    ])
    : shownPending.map((p) => ({ type: 'row', p }));

  /* PWA FACT (`receipts`, index.html:3871-3872): every part-payment across
     every milestone, newest payment date first. */
  const receipts = [];
  for (const x of filtered) {
    for (const pp of x.partPayments || []) receipts.push({ x, p: pp });
  }
  receipts.sort((a, b) => (fmtDate(a.p.date) < fmtDate(b.p.date) ? 1 : -1));
  const receiptsTotal = receipts.reduce((a, r) => a + (Number(r.p.amount) || 0), 0);
  const today = todayKey();

  // Add Part Payment
  function openAddPayment(p) {
    const bal = balance(p);
    setAddTarget(p);
    setAddForm({ amount: bal > 0 ? String(bal) : '', date: new Date().toISOString().slice(0, 10), mode: 'Bank Transfer/NEFT', reference: '', remark: '', invoiceIssued: false });
  }

  // Mark the whole outstanding balance received in one click. This records a
  // receipt for exactly the balance against the SAME payment (the app keeps one
  // payment per SO milestone); when the receipts cover the amount the status
  // flips to Received automatically. It does NOT create a second payment.
  /*
   * Owner request (20 Nov 2026): "Add payment lost option below Mark
   * Recived. And that payment get out from this list. Make another lost
   * payment list." Money nobody is going to collect stops being chased,
   * but it is not deleted — it moves to its own list, with the reason, and
   * can be brought back.
   */
  async function handleMarkLost(p) {
    const reason = window.prompt(
      `Write off ₹${balance(p).toLocaleString('en-IN')} for "${p.projectOrReference || 'this payment'}" as lost?\n\n`
      + 'It leaves the pending list and moves to Lost Payments. Why is it lost? (optional)',
      ''
    );
    if (reason === null) return;
    setBusy(true);
    try {
      await api.post(`/api/payments/${p.id}/lost`, { reason });
      await load();
    } catch (err) { alert(err.message); }
    finally { setBusy(false); }
  }

  async function handleRestoreLost(p) {
    if (!window.confirm(`Put "${p.projectOrReference || 'this payment'}" back among the pending payments?`)) return;
    setBusy(true);
    try {
      await api.post(`/api/payments/${p.id}/restore`, {});
      await load();
    } catch (err) { alert(err.message); }
    finally { setBusy(false); }
  }

  async function handleMarkFullyReceived(p) {
    const bal = balance(p);
    if (bal <= 0) { alert('This payment is already fully received.'); return; }
    if (!confirm(`Mark ₹${bal} received in full for "${p.projectOrReference || p.customer || 'this payment'}"? This records a receipt for the whole balance and settles the milestone.`)) return;
    setBusy(true);
    try {
      await api.post(`/api/payments/${p.id}/part-payments`, {
        amount: bal,
        date: new Date().toISOString().slice(0, 10),
        mode: 'Bank Transfer/NEFT',
        reference: '',
        remark: 'Marked fully received',
        invoiceIssued: false,
      });
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddPayment() {
    if (!addTarget) return;
    const amt = Number(addForm.amount);
    if (!amt || amt <= 0) { alert('Enter amount received.'); return; }
    const bal = balance(addTarget);
    let confirmOverpayment = false;
    if (amt > bal) {
      if (!confirm(`Amount ₹${amt} is more than the balance of ₹${bal}. Proceed?`)) return;
      confirmOverpayment = true;
    }
    setBusy(true);
    try {
      await api.post(`/api/payments/${addTarget.id}/part-payments`, {
        amount: amt,
        date: addForm.date || undefined,
        mode: addForm.mode,
        reference: addForm.reference,
        remark: addForm.remark,
        invoiceIssued: addForm.invoiceIssued,
        confirmOverpayment,
      });
      setAddTarget(null);
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Edit Part Payment
  function openEditPayment(payment, pp) {
    setEditTarget({ paymentId: payment.id, partPaymentId: pp.id });
    setEditForm({
      amount: pp.amount || '',
      date: fmtDate(pp.date),
      mode: pp.mode || 'Bank Transfer/NEFT',
      reference: pp.reference || '',
      remark: pp.remark || '',
      invoiceIssued: !!pp.invoiceIssued,
    });
  }

  async function handleEditPayment() {
    if (!editTarget) return;
    const amt = Number(editForm.amount);
    if (!amt || amt <= 0) { alert('Enter a valid amount.'); return; }
    setBusy(true);
    try {
      await api.patch(`/api/payments/${editTarget.paymentId}/part-payments/${editTarget.partPaymentId}`, {
        amount: amt,
        date: editForm.date || undefined,
        mode: editForm.mode,
        reference: editForm.reference,
        remark: editForm.remark,
        invoiceIssued: editForm.invoiceIssued,
      });
      setEditTarget(null);
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Delete Part Payment
  async function handleDeletePartPayment(paymentId, partPaymentId) {
    if (!confirm('Remove this payment entry? This may revert a settled milestone to pending.')) return;
    setBusy(true);
    try {
      await api.delete(`/api/payments/${paymentId}/part-payments/${partPaymentId}`);
      setHistoryTarget(null);
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Delete whole payment record (only non-SO-linked)
  async function handleDeleteRecord(paymentId) {
    if (!confirm('Delete this payment record? This cannot be undone.')) return;
    setBusy(true);
    try {
      await api.delete(`/api/payments/${paymentId}`);
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Follow-up
  function openFollowUp(p) {
    setFollowTarget(p);
    setFollowForm({
      lastCallDate: fmtDate(p.lastCallDate),
      nextCallDate: fmtDate(p.nextCallDate),
      discussionNotes: p.discussionNotes || '',
      remark: p.remark || '',
    });
  }

  async function handleFollowUp() {
    if (!followTarget) return;
    setBusy(true);
    try {
      await api.post(`/api/payments/${followTarget.id}/follow-up`, followForm);
      setFollowTarget(null);
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Manual Add
  async function openManualAdd() {
    setShowManualAdd(true);
    if (referenceOptions.length > 0) return;
    try {
      /* The jobs come from the SALES ORDERS, not the Projects list:
         finance may read orders and may not read projects, and an order
         carries the same project name. */
      const [orders, clients] = await Promise.all([
        api.get('/api/sales-orders').catch(() => ({ salesOrders: [] })),
        api.get('/api/clients').catch(() => ({ clients: [] })),
      ]);
      const rows = [];
      (orders.salesOrders || []).forEach((so) => rows.push({
        key: `so-${so.id}`,
        label: so.projectName,
        person: (so.contacts && so.contacts[0] && so.contacts[0].name) || '',
        phone: (so.contacts && so.contacts[0] && so.contacts[0].phone) || '',
      }));
      (clients.clients || []).forEach((c) => rows.push({
        key: `c-${c.id}`,
        label: c.companyName || c.clientName || '',
        person: c.clientName || '',
        phone: c.phone || '',
      }));
      setReferenceOptions(rows.filter((r) => r.label));
    } catch (_) { /* the box still takes typing without the list */ }
  }

  async function handleManualAdd() {
    if (!manualForm.projectOrReference || !manualForm.amount) {
      alert('Project/reference and amount are required.'); return;
    }
    setBusy(true);
    try {
      await api.post('/api/payments', {
        projectOrReference: manualForm.projectOrReference,
        amount: Number(manualForm.amount),
        personName: manualForm.personName,
        phone: manualForm.phone,
        remark: manualForm.remark,
      });
      setShowManualAdd(false);
      setManualForm({ projectOrReference: '', amount: '', personName: '', phone: '', remark: '' });
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Edit Milestone
  function openEditMilestone(p) {
    setEditMilTarget(p);
    setEditMilStatus('Received');
    setEditMilForm({
      projectOrReference: p.projectOrReference || '',
      amount: p.amount || '',
      personName: p.personName || '',
      phone: p.phone || '',
      remark: p.remark || '',
      lastCallDate: fmtDate(p.lastCallDate),
      nextCallDate: fmtDate(p.nextCallDate),
      discussionNotes: p.discussionNotes || '',
    });
  }

  async function handleEditMilestone() {
    if (!editMilTarget) return;
    const parts = editMilTarget.partPayments || [];
    const undoing = editMilTarget.status === 'Received' && editMilStatus === 'Not received';
    if (undoing) {
      const n = parts.length;
      if (!confirm(
        `Mark this as not received?\n\n` +
        `The ${n} payment ${n === 1 ? 'entry' : 'entries'} recorded against it, ` +
        `${money(received(editMilTarget))} in all, will be removed. The payment goes back to ` +
        `Pending Payments, and so does its sales order milestone.\n\nThis cannot be undone.`
      )) return;
    }
    setBusy(true);
    try {
      /* The entries go first: while they stand, the server will not let the
         amount be set below them. */
      if (undoing) {
        for (const part of parts) {
          // eslint-disable-next-line no-await-in-loop
          await api.delete(`/api/payments/${editMilTarget.id}/part-payments/${part.id}`);
        }
      }
      await api.patch(`/api/payments/${editMilTarget.id}/milestone`, {
        ...editMilForm,
        amount: Number(editMilForm.amount) || undefined,
      });
      setEditMilTarget(null);
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Export handlers
  async function exportPending() {
    try {
      // PWA FACT (dlPayments, index.html:3487): the file carries the
      // screen's active search, so it matches what finance is looking at.
      const qs = search ? `?q=${encodeURIComponent(search)}` : '';
      const resp = await fetch(`${API_BASE_URL}/api/payments/export/pending.csv${qs}`, {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      await assertDownloadOk(resp); // a refused export must not be saved as a file
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `payments-${todayKey()}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (err) { alert('Export failed: ' + err.message); }
  }

  async function exportReceipts() {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/payments/export/receipts.csv`, {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      await assertDownloadOk(resp); // a refused export must not be saved as a file
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `payment-receipts-${todayKey()}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (err) { alert('Export failed: ' + err.message); }
  }

  return (
    <div className="pay-page">
      <div className="pay-header">
        <h2>💰 Payments</h2>
        <div className="pay-actions">
          <button className="btn sec sm" onClick={exportPending}>📥 Pending CSV</button>
          <button className="btn sec sm" onClick={exportReceipts}>📥 Receipts CSV</button>
          <button className="btn pri sm" onClick={openManualAdd}>+ New Manual Payment</button>
        </div>
      </div>

      {/* KPI Bar */}
      <div className="kpi-bar">
        <div className="kpi-card"><div className="kpi-label">Total Billed</div><div className="kpi-value">{money(totalBilled)}</div></div>
        <div className="kpi-card"><div className="kpi-label">Total Collected</div><div className="kpi-value">{money(totalCollected)}</div></div>
        <div className="kpi-card"><div className="kpi-label">Outstanding</div><div className="kpi-value">{money(outstanding)}</div></div>
        <div className="kpi-card"><div className="kpi-label">Part-paid Milestones</div><div className="kpi-value">{partPaid}</div></div>
        <div className="kpi-card"><div className="kpi-label">Raised by PM</div><div className="kpi-value">{raisedCount}</div></div>
      </div>

      <div className="search-bar">
        <input
          placeholder="Search project, person, phone, SO no, remark..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <span className="search-count">{filtered.length} of {payments.length}</span>
        {search && <button className="btn sec sm" onClick={() => setSearch('')}>✕ Clear</button>}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {loading && <p className="muted">Loading...</p>}

      {/* PWA FACT (index.html:3713-3719): the raised-to-finance banner sits
          above the table so a collection request cannot be missed. */}
      {!loading && raised.length > 0 && (
        <div className="panel alert-panel">
          <h3>📤 {raised.length} milestone(s) raised by project managers — collection requested</h3>
          <ul className="log-list">
            {raised.map((p) => {
              const r = p.raisedToFinance || {};
              return (
                <li key={p.id}>
                  <div className="log-text">
                    {r.priority === 'Urgent' && <strong className="fg-bad">URGENT · </strong>}
                    <strong>{p.projectOrReference}</strong> — {money(balance(p))}
                    <span className="muted">
                      {' '}· raised by {r.raisedByName || r.raisedByRole || '-'} on {fmtDate(r.raisedDate) || '-'}
                      {' '}· collect by {fmtDate(r.collectByDate) || '-'}
                    </span>
                  </div>
                  {r.note && <div className="muted">{r.note}</div>}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Pending Payments — PWA `payPanel()` (index.html:3705-3735) */}
      {!loading && (
        <div className="panel flush">
          <div className="panel-head">
            <h3>💰 Pending Payments</h3>
            <div className="panel-head-meta">
              <span className="status-badge status-open">Billed: {money(pendBilled) || '₹ 0'}</span>
              <span className="status-badge status-received">Part received: {money(pendReceived) || '₹ 0'}</span>
              <span className="status-badge status-lost">Balance: {money(pendBalance) || '₹ 0'}</span>
            </div>
          </div>
          {waiting.length > 0 && (
            <p className="muted" style={{ margin: '0 12px 8px', fontSize: 12 }}>
              {waiting.length} milestone{waiting.length === 1 ? '' : 's'} not shown — the checklist point each is
              taken at has not been signed off yet. They are still counted in Billed and Outstanding above.
            </p>
          )}
          <div className="amc-tabs" role="tablist" aria-label="Which pending payments">
            {[
              ['manual', 'Added here', pendingManual.length],
              ['orders', 'Sales Order', pendingOrders.length],
            ].map(([key, label, n]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={pendingTab === key}
                className={`amc-tab${pendingTab === key ? ' is-on' : ''}`}
                onClick={() => setPendingTab(key)}
              >
                {label}<span className="amc-tab-n">{n}</span>
              </button>
            ))}
          </div>
          {shownPending.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon">✅</div>
              <div className="empty-state-title">
                {pendingTab === 'orders'
                  ? 'No sales order payment is pending.'
                  : 'Nothing pending here. Excellent!'}
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              {/* pay-sticky-actions: "Mark Received" stays pinned to the right
                  edge. The table is no longer wider than a laptop — the
                  per-row detail moved into the strip that opens under a row
                  (see openRows above) — but the pin costs nothing and keeps
                  the one-click action in the same place at every width. */}
              <table className="data-table pay-sticky-actions">
                <thead>
                  <tr>
                    <th className="pay-toggle-col"><span className="sr-only">Open row</span></th>
                    <th>Project</th>
                    <th>Person</th>
                    <th>Amount</th>
                    <th>Received</th>
                    <th>Balance</th>
                    <th>Next Call</th>
                    {/* Owner request (31 Oct 2026): the remark and the last
                        discussion are what the caller reads before dialling,
                        so they are on the row itself, not behind a toggle. */}
                    <th className="pay-note-col">Milestone / Discussion</th>
                    <th>Actions</th>
                    <th>Received?</th>
                  </tr>
                </thead>
                <tbody>
                  {displayRows.map(entry => {
                    if (entry.type === 'group') {
                      const g = entry.g;
                      const isGroupOpen = openGroups.has(g.key);
                      return (
                        <tr
                          key={`g-${g.key}`}
                          className={`pay-group${isGroupOpen ? ' is-open' : ''}`}
                          onClick={(e) => {
                            if (e.target.closest('button, a, input, select, textarea')) return;
                            toggleGroup(g.key);
                          }}
                        >
                          <td className="pay-toggle-col" data-label="Open">
                            <button
                              type="button"
                              className="pay-toggle"
                              aria-expanded={isGroupOpen}
                              aria-label={`${isGroupOpen ? 'Close' : 'Open'} the stages of ${g.name}`}
                              onClick={() => toggleGroup(g.key)}
                            >
                              <span aria-hidden="true">{isGroupOpen ? '▾' : '▸'}</span>
                            </button>
                          </td>
                          <td data-label="Project">
                            <strong>{g.name}</strong>
                            {g.orderNumber && <div className="cell-sub">SO-{g.orderNumber}</div>}
                          </td>
                          <td data-label="Person">{g.person || '-'}</td>
                          <td data-label="Amount"><strong>{money(g.amount)}</strong></td>
                          <td data-label="Received" className={g.received ? 'fg-ok' : undefined}>
                            {g.received ? <strong>{money(g.received)}</strong> : '—'}
                          </td>
                          <td data-label="Balance" className="due">{money(g.balance)}</td>
                          <td data-label="Next call">-</td>
                          <td data-label="Stages" className="pay-note-col">
                            {g.rows.length} stage{g.rows.length === 1 ? '' : 's'} pending
                            {g.raised ? ' · raised to finance' : ''}
                          </td>
                          <td className="nowrap pay-cell-idle"><span className="muted">—</span></td>
                          <td className="nowrap"><span className="muted">—</span></td>
                        </tr>
                      );
                    }
                    const p = entry.p;
                    const rec = received(p);
                    const r = p.raisedToFinance;
                    const nextCall = fmtDate(p.nextCallDate);
                    // PWA FACT (index.html:3723): a next call due today or
                    // earlier is flagged.
                    const callDue = Boolean(nextCall && nextCall <= today);
                    // PWA FACT (index.html:3725): raised rows tint red,
                    // part-paid rows tint green.
                    const rowClass = r ? 'row-bad' : rec > 0 ? 'row-ok' : undefined;
                    const isOpen = openRows.has(p.id);
                    const parts = (p.partPayments || []).length;
                    return (
                      <Fragment key={p.id}>
                        <tr
                          className={`${rowClass || ''}${isOpen ? ' is-open' : ''}`.trim() || undefined}
                          onClick={(e) => {
                            // A click on a real control does its own job.
                            if (e.target.closest('button, a, input, select, textarea')) return;
                            toggleRow(p.id);
                          }}
                        >
                          <td className="pay-toggle-col" data-label="Details">
                            <button
                              type="button"
                              className="pay-toggle"
                              aria-expanded={isOpen}
                              aria-label={`${isOpen ? 'Close' : 'Open'} details for ${p.projectOrReference}`}
                              onClick={() => toggleRow(p.id)}
                            >
                              <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                            </button>
                          </td>
                          <td data-label="Project">
                            <strong>{p.projectOrReference}</strong>
                            {p.orderNumber && <div className="cell-sub">SO-{p.orderNumber}</div>}
                          </td>
                          <td data-label="Person">{p.personName || '-'}</td>
                          <td data-label="Amount"><strong>{money(p.amount)}</strong></td>
                          <td data-label="Received" className={rec ? 'fg-ok' : undefined}>
                            {rec ? (
                              <>
                                <strong>{money(rec)}</strong>
                                <div>
                                  <button className="link-button" onClick={() => setHistoryTarget(p)}>
                                    ✎ edit {parts} entr{parts === 1 ? 'y' : 'ies'}
                                  </button>
                                </div>
                              </>
                            ) : '—'}
                          </td>
                          <td data-label="Balance" className="due">{money(balance(p))}</td>
                          <td data-label="Next call" className={callDue ? 'due' : undefined}>{nextCall || '-'}</td>
                          {/* The remark and the last discussion, in the row.
                              Either may be empty; an em dash only when both
                              are, so the cell never shows two of them. */}
                          <td data-label="Milestone / discussion" className="pay-note-col">
                            {p.remark || p.discussionNotes ? (
                              <>
                                {p.remark && <div className="pay-note">{p.remark}</div>}
                                {p.discussionNotes && (
                                  <div className="cell-sub pay-note">
                                    {fmtDate(p.lastCallDate) ? `${fmtDate(p.lastCallDate)}: ` : ''}
                                    {p.discussionNotes}
                                  </div>
                                )}
                              </>
                            ) : <span className="muted">—</span>}
                          </td>
                          {/* Delete has not moved: same cell, same column. */}
                          <td
                            data-label="Delete"
                            /* A row from a sales order cannot be deleted here.
                               On a phone that cell is a line saying nothing,
                               so it is dropped from the card. */
                            className={`nowrap${p.salesOrderId ? ' pay-cell-idle' : ''}`}
                          >
                            {!p.salesOrderId
                              ? <button className="btn danger sm" onClick={() => handleDeleteRecord(p.id)}>Delete</button>
                              : <span className="muted">—</span>}
                          </td>
                          {/* Pinned to the right edge. */}
                          <td data-label="Received?" className="nowrap">
                            {balance(p) > 0 ? (
                              <>
                                <button className="btn grn sm" onClick={() => handleMarkFullyReceived(p)}>✓ Mark Received</button>
                                {/* Owner request (20 Nov 2026): below Mark Received. */}
                                <div style={{ marginTop: 4 }}>
                                  <button className="btn sec sm" onClick={() => handleMarkLost(p)} disabled={busy}>✕ Payment Lost</button>
                                </div>
                              </>
                            ) : <span className="status-badge status-received">Received</span>}
                          </td>
                        </tr>

                        {isOpen && (
                          <tr className="pay-detail">
                            <td colSpan={10}>
                              <div className="pay-detail-inner">
                                <dl className="pay-detail-facts">
                                  <div>
                                    <dt>Phone</dt>
                                    <dd>{p.phone ? <a href={`tel:${p.phone}`}>{p.phone}</a> : '-'}</dd>
                                  </div>
                                  <div>
                                    <dt>Raised by PM</dt>
                                    <dd>
                                      {r ? (
                                        <>
                                          <span className={`status-badge ${r.priority === 'Urgent' ? 'status-lost' : 'status-open'}`}>
                                            {r.priority === 'Urgent' ? '⚠ ' : ''}Raised {fmtDate(r.raisedDate)}
                                          </span>
                                          <div className="cell-sub">{r.raisedByName || r.raisedByRole || '-'} · by {fmtDate(r.collectByDate) || '-'}</div>
                                        </>
                                      ) : <span className="muted">—</span>}
                                    </dd>
                                  </div>
                                  {/* Remark and discussion are on the row
                                      itself since 31 Oct 2026, so the strip
                                      does not repeat them. */}
                                  <div>
                                    <dt>Last Call</dt>
                                    <dd>{fmtDate(p.lastCallDate) || '-'}</dd>
                                  </div>
                                </dl>
                                <div className="btn-row pay-detail-actions">
                                  <button className="btn sec sm" onClick={() => openAddPayment(p)}>Record Receipt</button>
                                  <button className="btn sec sm" onClick={() => openFollowUp(p)}>Follow-up</button>
                                  {parts > 0 && (
                                    <button className="btn sec sm" onClick={() => setHistoryTarget(p)}>
                                      ✎ Edit Received ({parts})
                                    </button>
                                  )}
                                  <button className="btn sec sm" onClick={() => openEditMilestone(p)}>Edit Milestone</button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {/* PWA FACT (index.html:3734): billed / received / balance totals. */}
                  <tr className="strong pay-total">
                    <td colSpan={3}>TOTAL</td>
                    <td data-label="Billed">{money(pendBilled)}</td>
                    <td data-label="Received" className="fg-ok">{money(pendReceived)}</td>
                    <td data-label="Balance" className="fg-bad">{money(pendBalance)}</td>
                    <td colSpan={4}></td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Payment Receipts Ledger — PWA (index.html:3869-3882) */}
      {!loading && (
        <div className="panel flush">
          <div className="panel-head">
            <h3>🧾 Payment Receipts Ledger</h3>
            <div className="panel-head-meta">
              <span className="status-badge status-received">{receipts.length} receipts · {money(receiptsTotal) || '₹ 0'}</span>
              <button className="btn sec sm" onClick={exportReceipts}>📥 Export</button>
            </div>
          </div>
          {receipts.length === 0 ? (
            <p className="muted">No payments recorded yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Project</th>
                    <th>Person</th>
                    <th>Amount</th>
                    <th>Mode</th>
                    <th>Reference</th>
                    <th>Invoice</th>
                    <th>Milestone Status</th>
                    <th>Entered By</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.map((r) => (
                    <tr key={`${r.x.id}-${r.p.id}`}>
                      <td>{fmtDate(r.p.date)}</td>
                      <td>
                        <strong>{r.x.projectOrReference}</strong>
                        {r.x.orderNumber && <div className="cell-sub">SO-{r.x.orderNumber}</div>}
                      </td>
                      <td>{r.x.personName || '-'}</td>
                      <td><strong>{money(r.p.amount)}</strong></td>
                      <td>{r.p.mode || '-'}</td>
                      <td>{r.p.reference || '-'}</td>
                      <td>{r.p.invoiceIssued ? '✔' : '—'}</td>
                      <td>
                        {r.x.status === 'Received'
                          ? <span className="status-badge status-received">Settled</span>
                          : <span className="status-badge status-pending">Part · bal {money(balance(r.x))}</span>}
                      </td>
                      <td>
                        {r.p.recordedByName || '-'}
                        {r.p.editedByName && <div className="cell-sub">edited by {r.p.editedByName} {fmtDate(r.p.editedOn)}</div>}
                      </td>
                      <td><button className="btn sec sm" onClick={() => openEditPayment(r.x, r.p)}>Edit</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Lost Payments — owner request (20 Nov 2026). Its own list, so the
          pending pile is only what is still being chased. */}
      {!loading && lost.length > 0 && (
        <div className="panel flush">
          <div className="panel-head">
            <h3>❌ Lost Payments</h3>
            <div className="panel-head-meta">
              <span className="status-badge status-lost">{lost.length} written off · {money(lostValue) || '₹ 0'}</span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table stacks-on-phone">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Person</th>
                  <th>Amount</th>
                  <th>Written off</th>
                  <th>Reason</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {lost.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Project">
                      <strong>{p.projectOrReference}</strong>
                      {p.orderNumber && <div className="cell-sub">SO-{p.orderNumber}</div>}
                    </td>
                    <td data-label="Person">{p.personName || '-'}</td>
                    <td data-label="Amount"><strong>{money(p.amount)}</strong></td>
                    <td data-label="Written off">{fmtDate(p.lostDate) || '-'}</td>
                    <td data-label="Reason">{p.lostReason || <span className="muted">—</span>}</td>
                    <td data-label="Actions">
                      <button className="btn sec sm" onClick={() => handleRestoreLost(p)} disabled={busy}>Put back</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Fully Settled Milestones — PWA (index.html:3883-3888) */}
      {!loading && settled.length > 0 && (
        <div className="panel flush">
          <div className="panel-head">
            <h3>✅ Fully Settled Milestones</h3>
            <div className="panel-head-meta"><span className="muted">{settled.length} settled</span></div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Person</th>
                  <th>Amount</th>
                  <th>Parts</th>
                  <th>Settled On</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {settled.map(p => (
                  <tr key={p.id}>
                    <td>
                      {p.projectOrReference}
                      {p.orderNumber && <div className="cell-sub">SO-{p.orderNumber}</div>}
                    </td>
                    <td>{p.personName || '-'}</td>
                    <td>{money(p.amount)}</td>
                    <td>{(p.partPayments || []).length || 1}</td>
                    <td>{fmtDate(p.receivedDate) || '-'}</td>
                    <td className="nowrap">
                      <div className="btn-row">
                        <button className="btn sec sm" onClick={() => openEditMilestone(p)}>Edit</button>
                        {(p.partPayments || []).length > 0 && (
                          <button className="btn sec sm" onClick={() => setHistoryTarget(p)}>History</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && filtered.length === 0 && <p className="muted">No payment records found.</p>}

      {/* Add Part Payment Modal */}
      {addTarget && (
        <div className="modal-overlay" onClick={() => setAddTarget(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Record Receipt — {addTarget.projectOrReference}</h3>
            <p className="muted">Milestone: {money(addTarget.amount)} | Received: {money(received(addTarget))} | Balance: {money(balance(addTarget))}</p>
            <div className="filter-field"><label>Amount *</label><input type="number" value={addForm.amount} onChange={e => setAddForm(f => ({ ...f, amount: e.target.value }))} /></div>
            <div className="filter-field"><label>Date</label><input type="date" value={addForm.date} onChange={e => setAddForm(f => ({ ...f, date: e.target.value }))} /></div>
            <div className="filter-field">
              <label>Mode</label>
              <select value={addForm.mode} onChange={e => setAddForm(f => ({ ...f, mode: e.target.value }))}>
                {PAYMENT_MODES.map(m => <option key={m}>{m}</option>)}
              </select>
            </div>
            <div className="filter-field"><label>Reference</label><input value={addForm.reference} onChange={e => setAddForm(f => ({ ...f, reference: e.target.value }))} /></div>
            <div className="filter-field"><label>Remark</label><input value={addForm.remark} onChange={e => setAddForm(f => ({ ...f, remark: e.target.value }))} /></div>
            <div className="filter-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={addForm.invoiceIssued} onChange={e => setAddForm(f => ({ ...f, invoiceIssued: e.target.checked }))} />
              <label>Invoice Issued</label>
            </div>
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setAddTarget(null)}>Cancel</button>
              <button className="btn pri sm" onClick={handleAddPayment} disabled={busy}>Record Receipt</button>
            </div>
          </div>
        </div>
      )}

      {/* Payment History Modal */}
      {historyTarget && (
        <div className="modal-overlay" onClick={() => setHistoryTarget(null)}>
          <div className="modal modal-wide" onClick={e => e.stopPropagation()}>
            <h3>Payment History — {historyTarget.projectOrReference}</h3>
            <p className="muted">Total: {money(historyTarget.amount)} | Received: {money(received(historyTarget))} | Balance: {money(balance(historyTarget))}</p>
            {(historyTarget.partPayments || []).length === 0 ? (
              <p className="muted">No payments recorded yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Date</th>
                      <th>Amount</th>
                      <th>Mode</th>
                      <th>Reference</th>
                      <th>Invoice</th>
                      <th>Entered By</th>
                      <th>Remark</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(historyTarget.partPayments || []).map((pp, i) => (
                      <tr key={pp.id || i}>
                        <td>{i + 1}</td>
                        <td>{fmtDate(pp.date)}</td>
                        <td>{money(pp.amount)}</td>
                        <td>{pp.mode}</td>
                        <td>{pp.reference}</td>
                        <td>{pp.invoiceIssued ? '✔' : '—'}</td>
                        <td>
                          {pp.recordedByName || '-'}
                          {pp.editedByName && <div className="cell-sub">edited by {pp.editedByName} {fmtDate(pp.editedOn)}</div>}
                        </td>
                        <td>{pp.remark || '-'}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button className="btn sec sm" onClick={() => openEditPayment(historyTarget, pp)}>Edit</button>
                            <button className="btn danger sm" onClick={() => handleDeletePartPayment(historyTarget.id, pp.id)}>Del</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {/* PWA FACT (index.html:3779). */}
                    <tr className="strong">
                      <td colSpan={2}>TOTAL RECEIVED</td>
                      <td>{money(received(historyTarget))}</td>
                      <td colSpan={6}>Balance: {money(balance(historyTarget))}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setHistoryTarget(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Part Payment Modal */}
      {editTarget && (
        <div className="modal-overlay" onClick={() => setEditTarget(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Edit Payment Entry</h3>
            <div className="filter-field"><label>Amount *</label><input type="number" value={editForm.amount} onChange={e => setEditForm(f => ({ ...f, amount: e.target.value }))} /></div>
            <div className="filter-field"><label>Date</label><input type="date" value={editForm.date} onChange={e => setEditForm(f => ({ ...f, date: e.target.value }))} /></div>
            <div className="filter-field">
              <label>Mode</label>
              <select value={editForm.mode} onChange={e => setEditForm(f => ({ ...f, mode: e.target.value }))}>
                {PAYMENT_MODES.map(m => <option key={m}>{m}</option>)}
              </select>
            </div>
            <div className="filter-field"><label>Reference</label><input value={editForm.reference} onChange={e => setEditForm(f => ({ ...f, reference: e.target.value }))} /></div>
            <div className="filter-field"><label>Remark</label><input value={editForm.remark} onChange={e => setEditForm(f => ({ ...f, remark: e.target.value }))} /></div>
            <div className="filter-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={editForm.invoiceIssued} onChange={e => setEditForm(f => ({ ...f, invoiceIssued: e.target.checked }))} />
              <label>Invoice Issued</label>
            </div>
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setEditTarget(null)}>Cancel</button>
              <button className="btn pri sm" onClick={handleEditPayment} disabled={busy}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Follow-up Modal */}
      {followTarget && (
        <div className="modal-overlay" onClick={() => setFollowTarget(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Follow-up — {followTarget.projectOrReference}</h3>
            <div className="filter-field"><label>Last Call Date</label><input type="date" value={followForm.lastCallDate} onChange={e => setFollowForm(f => ({ ...f, lastCallDate: e.target.value }))} /></div>
            <div className="filter-field"><label>Next Call Date</label><input type="date" value={followForm.nextCallDate} onChange={e => setFollowForm(f => ({ ...f, nextCallDate: e.target.value }))} /></div>
            <div className="filter-field"><label>Discussion Notes</label><textarea value={followForm.discussionNotes} onChange={e => setFollowForm(f => ({ ...f, discussionNotes: e.target.value }))} rows={3} /></div>
            <div className="filter-field"><label>Remark</label><textarea value={followForm.remark} onChange={e => setFollowForm(f => ({ ...f, remark: e.target.value }))} rows={2} /></div>
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setFollowTarget(null)}>Cancel</button>
              <button className="btn pri sm" onClick={handleFollowUp} disabled={busy}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Add Modal */}
      {showManualAdd && (
        <div className="modal-overlay" onClick={() => setShowManualAdd(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Add Manual Payment</h3>
            <p className="muted">SO-linked milestones are added automatically. Use this only for other receivables.</p>
            {/* Owner request (21 Nov 2026): "Everywhere dropdown required
                for select client or project which is saved with us or add
                new client or project." The list holds this company's
                projects and its clients; typing anything else still works,
                because a receivable is not always either. */}
            <div className="filter-field">
              <label>Project / Reference *</label>
              <input
                list="pay-reference-options"
                value={manualForm.projectOrReference}
                placeholder="Pick a project or client, or type anything"
                onChange={e => {
                  const v = e.target.value;
                  const hit = referenceOptions.find((o) => o.label === v);
                  setManualForm(f => ({
                    ...f,
                    projectOrReference: v,
                    personName: f.personName || (hit ? hit.person : ''),
                    phone: f.phone || (hit ? hit.phone : ''),
                  }));
                }}
              />
              <datalist id="pay-reference-options">
                {referenceOptions.map((o) => <option key={o.key} value={o.label} />)}
              </datalist>
            </div>
            <div className="filter-field"><label>Amount *</label><input type="number" value={manualForm.amount} onChange={e => setManualForm(f => ({ ...f, amount: e.target.value }))} /></div>
            <div className="filter-field"><label>Person Name</label><input value={manualForm.personName} onChange={e => setManualForm(f => ({ ...f, personName: e.target.value }))} /></div>
            <div className="filter-field"><label>Phone</label><input value={manualForm.phone} onChange={e => setManualForm(f => ({ ...f, phone: e.target.value }))} /></div>
            <div className="filter-field"><label>Remark</label><input value={manualForm.remark} onChange={e => setManualForm(f => ({ ...f, remark: e.target.value }))} /></div>
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setShowManualAdd(false)}>Cancel</button>
              <button className="btn pri sm" onClick={handleManualAdd} disabled={busy}>Add</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Milestone Modal */}
      {editMilTarget && (
        <div className="modal-overlay" onClick={() => setEditMilTarget(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Edit Payment Record</h3>
            <div className="filter-field"><label>Project / Reference</label><input value={editMilForm.projectOrReference} onChange={e => setEditMilForm(f => ({ ...f, projectOrReference: e.target.value }))} /></div>
            <div className="filter-field"><label>Amount</label><input type="number" value={editMilForm.amount} onChange={e => setEditMilForm(f => ({ ...f, amount: e.target.value }))} /></div>
            <div className="filter-field"><label>Person</label><input value={editMilForm.personName} onChange={e => setEditMilForm(f => ({ ...f, personName: e.target.value }))} /></div>
            <div className="filter-field"><label>Phone</label><input value={editMilForm.phone} onChange={e => setEditMilForm(f => ({ ...f, phone: e.target.value }))} /></div>
            <div className="filter-field"><label>Remark / Milestone</label><input value={editMilForm.remark} onChange={e => setEditMilForm(f => ({ ...f, remark: e.target.value }))} /></div>
            {/* PWA FACT (index.html:3823-3830): the milestone edit also
                carries the follow-up fields and shows the status read-only. */}
            <div className="filter-grid">
              <div className="filter-field"><label>Last Call</label><input type="date" value={editMilForm.lastCallDate || ''} onChange={e => setEditMilForm(f => ({ ...f, lastCallDate: e.target.value }))} /></div>
              <div className="filter-field"><label>Next Call</label><input type="date" value={editMilForm.nextCallDate || ''} onChange={e => setEditMilForm(f => ({ ...f, nextCallDate: e.target.value }))} /></div>
            </div>
            <div className="filter-field"><label>Discussion</label><input value={editMilForm.discussionNotes || ''} onChange={e => setEditMilForm(f => ({ ...f, discussionNotes: e.target.value }))} /></div>
            <div className="filter-field">
              <label>Status</label>
              {editMilTarget.status === 'Received' ? (
                <select value={editMilStatus} onChange={e => setEditMilStatus(e.target.value)}>
                  <option value="Received">Received</option>
                  <option value="Not received">Not received</option>
                </select>
              ) : (
                <input value={`${editMilTarget.status}${received(editMilTarget) > 0 && editMilTarget.status === 'Pending' ? ' (part paid)' : ''}`} readOnly />
              )}
            </div>
            {editMilTarget.status === 'Received' && editMilStatus === 'Not received' ? (
              <p className="field-hint" style={{ color: '#c62828' }}>
                Saving removes the {(editMilTarget.partPayments || []).length}{' '}
                {(editMilTarget.partPayments || []).length === 1 ? 'entry' : 'entries'} recorded against this
                payment, {money(received(editMilTarget))} in all, and puts it back on Pending Payments
                along with its sales order milestone.
              </p>
            ) : received(editMilTarget) > 0 ? (
              <p className="field-hint">{money(received(editMilTarget))} already received — the amount cannot be set below that.</p>
            ) : null}
            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setEditMilTarget(null)}>Cancel</button>
              <button className="btn pri sm" onClick={handleEditMilestone} disabled={busy}>Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
