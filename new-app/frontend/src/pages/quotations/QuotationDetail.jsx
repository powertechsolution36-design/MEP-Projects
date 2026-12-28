import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { api } from '../../api/client';
import { money, fmtDate } from '../../utils/format';
import DivisionSelector from '../../components/DivisionSelector';
import { quotationProblem } from './quotationValidation';
import LineItemsEditor, { forSaving } from './LineItemsEditor';
import { GstSelect } from '../../components/AmountInput';
import { quotationTotals } from './quotationTotals';
import { whatsappUrl, displayNumber } from '../../utils/whatsapp';

/**
 * Quotation Detail — view, edit, duplicate, delete, print/PDF.
 *
 * Uses "Equipment" / "Accessories" NOT "High Side" / "Low Side".
 *
 * API: GET    /api/quotations/:id
 *      PATCH  /api/quotations/:id
 *      POST   /api/quotations/:id/duplicate
 *      DELETE /api/quotations/:id
 *      GET    /api/companies/my-profile (for PDF header)
 */

const STATUS_OPTIONS = ['Draft', 'Sent', 'Accepted', 'Rejected', 'Revised', 'Cancelled'];

/**
 * A heading or specification line carries no price, so it is shown as one
 * wide row rather than a line of zeros (see LineItemsEditor for the kinds).
 */
function textRow(item, i, span, style) {
  const t = item.rowType || 'item';
  if (t !== 'heading' && t !== 'spec') return null;
  return (
    <tr key={i} style={t === 'heading' ? { background: '#f4f6fa' } : undefined}>
      <td colSpan={span} style={{ ...(style || {}), fontWeight: t === 'heading' ? 700 : 400, whiteSpace: 'pre-wrap' }}>
        {item.description}
      </td>
    </tr>
  );
}

export default function QuotationDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  // Mirrors quotationRoutes.js: create/edit/duplicate = admin, sales, finance; delete = admin, sales.
  // Owner request (18 Nov 2026): a Project Manager edits the quotation for
  // the job they run, as sales does — the server confines them to their own
  // division (quotationService.assertDivisionVisible). Raising, duplicating
  // and deleting one stay with the commercial roles.
  const canEdit = ['admin', 'sales', 'finance', 'hvac_pm', 'solar_pm', 'mep_pm'].includes(user?.role);
  // Owner request (20 Nov 2026): "delete button only in Admin login".
  const canDelete = user?.role === 'admin';
  // Raising a new quotation from this one, and keeping it as a starting
  // point, stay with the commercial roles — a Manager edits, nothing more.
  const canCommercial = ['admin', 'sales', 'finance'].includes(user?.role);
  // Who may turn an accepted quotation into the order
  // (quotationService.CONVERT_ROLES).
  const canConvert = ['admin', 'sales', 'solar_pm'].includes(user?.role);

  const [quotation, setQuotation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  // How the AMC is to be paid for, asked when the quotation is accepted
  // (owner request, 14 Dec 2026). The amount follows the plan chosen and
  // can then be typed over.
  const [showAmcModal, setShowAmcModal] = useState(false);
  // instalmentAmounts holds one figure for a fixed plan, and one per
  // payment for "after every 2 services" — the owner sets those two apart.
  const [amcPlan, setAmcPlan] = useState({ mode: 'total', instalmentAmounts: [''], balanceAfterVisit: 2 });
  // The customer-facing PDF link (owner decision, 22 Oct 2026). The old
  // "Print / Save as PDF" button opened a pop-up window, which the Android
  // app's web view blocks, so nothing happened at all; the PDF is now built
  // on the server and simply opened.
  //
  // Owner decision (24 Oct 2026): this PDF is now the ONLY rendering of a
  // quotation. The page used to carry two more — an on-screen preview built
  // in React, and a "Print this page" button that restyled that preview's
  // markup with its own stylesheet before printing. The three disagreed with
  // each other, so what was previewed, what came out of the printer and what
  // the customer received all looked different. Both have been removed:
  // preview, print and download now come from this one document.
  const [pdfToken, setPdfToken] = useState('');
  // Owner decision (22 Oct 2026): client messages go from the company WhatsApp.
  const [companyWa, setCompanyWa] = useState('');
  const [companyName, setCompanyName] = useState('');
  // Owner decision (30 Oct 2026): the offer type can be set after creation.
  // A quotation made before offer types existed, or started from blank, has
  // none — and without one it gets no standard cover or terms.
  useEffect(() => {
    api.get('/api/quotation-templates/presets')
      .then((d) => setPresets(d.presets || []))
      .catch(() => setPresets([]));
  }, []);

  useEffect(() => {
    api.get('/api/companies/my-profile')
      .then((d) => {
        const co = d.company || {};
        setCompanyWa(co.whatsappNumber || '');
        setCompanyName(co.displayName || co.name || '');
      })
      .catch(() => {});
  }, []);
  const [saveError, setSaveError] = useState('');

  // Edit form state
  const [form, setForm] = useState({});
  const [equipItems, setEquipItems] = useState([]);
  const [accItems, setAccItems] = useState([]);
  const [payTerms, setPayTerms] = useState([]);
  const [exclWorks, setExclWorks] = useState([]);
  const [payTermTemplates, setPayTermTemplates] = useState([]);
  const [presets, setPresets] = useState([]);
  // "Type my own" on the System picker — see the field below.
  const [systemTyped, setSystemTyped] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get(`/api/quotations/${id}`);
      const q = data.quotation;
      setQuotation(q);
      populateForm(q);
      api.get(`/api/quotations/${id}/pdf-link`)
        .then((d) => { if (d && d.pdfToken) setPdfToken(d.pdfToken); })
        .catch(() => { /* the PDF link is optional; the page still works */ });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  function populateForm(q) {
    setForm({
      division: q.division || '', status: q.status || 'Draft',
      customerName: q.customerName || '', customerAddress: q.customerAddress || '',
      customerPhone: q.customerPhone || '', customerEmail: q.customerEmail || '',
      customerGst: q.customerGst || '', subject: q.subject || '',
      offerType: q.offerType || '',
      system: q.system || '', capacity: q.capacity || '',
      siteDescription: q.siteDescription || '', summaryText: q.summaryText || '',
      technicalDescription: q.technicalDescription || '', designApproval: q.designApproval || '',
      benefitsOfSystem: q.benefitsOfSystem || '', designBy: q.designBy || '',
      systemApprovedBy: q.systemApprovedBy || '',
      gstPercent: q.gstPercent != null ? q.gstPercent : 18,
      // Owner request (3 Dec 2026): blank means no discount, so a saved
      // zero comes back as an empty box rather than a "0".
      discountAmount: q.discountAmount ? String(q.discountAmount) : '',
      offerValidity: q.offerValidity || '', delivery: q.delivery || '',
      solarKw: q.solarKw || '', solarTariffPerUnit: q.solarTariffPerUnit ?? 13,
      notes: q.notes || '', date: q.date ? fmtDate(q.date) : '',
      revision: q.revision || 0,
    });
    setEquipItems((q.equipmentItems || []).map(i => ({ ...i })));
    setAccItems((q.accessoriesItems || []).map(i => ({ ...i })));
    setPayTerms((Array.isArray(q.paymentTerms) ? q.paymentTerms : []).map(t => ({ ...t })));
    setExclWorks((Array.isArray(q.excludedWorks) && q.excludedWorks.length > 0) ? [...q.excludedWorks] : ['']);
  }

  function setField(key, value) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  // Autocomplete
  const handleAutocomplete = useCallback(async (query) => {
    if (!form.division) return [];
    const data = await api.get(`/api/item-names/autocomplete?division=${form.division}&q=${encodeURIComponent(query)}&limit=8`);
    return data.items || [];
  }, [form.division]);

  // Line item helpers
  function setItemField(list, setList, idx, key, value) {
    setList(prev => { const c = [...prev]; c[idx] = { ...c[idx], [key]: value }; return c; });
  }

  function calcTotals(eqList, accList, gst, division, discount) {
    return quotationTotals(eqList, accList, gst, division, discount);
  }

  // Save
  async function handleSave(e) {
    e.preventDefault();
    // Checked here rather than by the browser: a browser-blocked submit is
    // silent (nothing happens, no message), which is indistinguishable from
    // the app being broken.
    const problem = quotationProblem(form);
    if (problem) { setSaveError(problem); return; }
    setSaveError('');
    setBusy(true);
    try {
      const payload = {
        ...form,
        gstPercent: form.gstPercent === '' || form.gstPercent == null ? 18 : Number(form.gstPercent), // 0% allowed
        discountAmount: form.discountAmount === '' || form.discountAmount == null
          ? 0 : Number(form.discountAmount),
        equipmentItems: forSaving(equipItems),
        accessoriesItems: forSaving(accItems),
        paymentTerms: payTerms.filter(t => t.label || t.wording),
        excludedWorks: exclWorks.filter(Boolean),
      };
      const data = await api.patch(`/api/quotations/${id}`, payload);
      setQuotation(data.quotation);
      populateForm(data.quotation);
      setEditing(false);
    } catch (err) { setSaveError(err.message || 'Could not save the quotation.'); }
    finally { setBusy(false); }
  }

  // Save this quotation's wording as a ready-made starting point, so the
  // next offer of the same kind does not have to be retyped.
  function templateLine(i) {
    return {
      rowType: i.rowType || 'item',
      description: i.description,
      unit: i.unit,
      qty: i.qty,
      supplyRate: 0,
      installationRate: 0,
      gstPercent: i.gstPercent,
    };
  }

  async function handleSaveAsStartingPoint() {
    const name = window.prompt('Name this starting point (e.g. "Ductable AC offer")', q.system || q.subject || '');
    if (!name || !name.trim()) return;
    const isDefault = window.confirm(
      `Use this automatically for every new ${q.division} quotation?\n\n`
      + 'OK — it fills in on its own when you choose that division.\n'
      + 'Cancel — it stays in the "Start from" list and you pick it when you want it.'
    );
    try {
      await api.post('/api/quotation-templates', {
        name: name.trim(),
        division: q.division,
        isDefault,
        subject: q.subject, system: q.system, capacity: q.capacity,
        siteDescription: q.siteDescription, summaryText: q.summaryText,
        technicalDescription: q.technicalDescription, designApproval: q.designApproval,
        benefitsOfSystem: q.benefitsOfSystem, designBy: q.designBy,
        systemApprovedBy: q.systemApprovedBy, gstPercent: q.gstPercent,
        offerValidity: q.offerValidity, delivery: q.delivery, notes: q.notes,
        excludedWorks: q.excludedWorks || [],
        paymentTerms: q.paymentTerms || [],
        // Descriptions, units, quantities and the GST % carry over; the
        // rates are left blank on purpose, so a new offer is always priced
        // at today's rates rather than quietly repeating an old quotation's.
        equipmentItems: (q.equipmentItems || []).map(templateLine),
        accessoriesItems: (q.accessoriesItems || []).map(templateLine),
      });
      window.alert(
        isDefault
          ? `Saved. Every new ${q.division} quotation will now start from "${name.trim()}".\n\n`
            + 'Descriptions, units, quantities and GST % are kept. Rates are left blank, '
            + 'so every new offer is priced at the day\'s rates.'
          : `Saved. "${name.trim()}" will now appear under "Start from" on a new quotation.\n\n`
            + 'Descriptions, units, quantities and GST % are kept. Rates are left blank, '
            + 'so every new offer is priced at the day\'s rates.'
      );
    } catch (err) {
      window.alert(err.message || 'Could not save the starting point.');
    }
  }

  // Duplicate
  async function handleDuplicate() {
    if (!window.confirm('Duplicate this quotation as a new Draft?')) return;
    try {
      const data = await api.post(`/api/quotations/${id}/duplicate`);
      navigate(`/quotations/${data.quotation.id}`);
    } catch (err) { alert(err.message); }
  }

  // Delete
  async function handleDelete() {
    if (!window.confirm('Delete this quotation? Only Draft/Cancelled quotations can be deleted.')) return;
    try {
      await api.delete(`/api/quotations/${id}`);
      navigate('/quotations');
    } catch (err) { alert(err.message); }
  }

  /*
   * Owner request (14 Dec 2026): an AMC enquiry's quotation, once accepted,
   * goes straight into the AMC / PM list — no sales order, no project. The
   * server decides which this is (the lead's segment) and says so on the
   * quotation, so this screen only has to offer the right button.
   */
  /*
   * The AMC is created with four quarterly visits for a year, so the plan
   * splits across four. The server works the same figure out for itself if
   * nothing is typed, and uses whatever IS typed if something is.
   */
  const AMC_VISITS = 4;
  function instalmentsFor(mode) {
    if (mode === 'total') return 1;
    if (mode === 'advance') return 2; // the advance, then the balance
    return mode === 'each' ? AMC_VISITS : Math.ceil(AMC_VISITS / 2);
  }
  function suggestedAmount(mode) {
    const total = Number(quotation && quotation.grandTotal) || 0;
    return String(Math.round(total / instalmentsFor(mode)));
  }
  /*
   * Owner, 14 Dec 2026: "after every service the part amount is fixed but
   * after every 2 service the they should have 2 different amount." So the
   * two-service plan gets a box per payment; the others get one.
   */
  const perPayment = (mode) => mode === 'every2' || mode === 'advance';
  function chooseAmcPlan(mode) {
    const even = suggestedAmount(mode);
    setAmcPlan((p) => ({
      mode,
      instalmentAmounts: perPayment(mode) ? Array(instalmentsFor(mode)).fill(even) : [even],
      balanceAfterVisit: p.balanceAfterVisit || 2,
    }));
  }
  function setAmcAmount(i, value) {
    setAmcPlan(p => {
      const next = [...p.instalmentAmounts];
      next[i] = value;
      return { ...p, instalmentAmounts: next };
    });
  }
  /* What the per-payment boxes add up to — shown only for that plan, so it
     is the plain sum of the boxes. */
  const amcPlanTotal = () => amcPlan.instalmentAmounts.reduce((n, v) => n + (Number(v) || 0), 0);

  async function submitAmc() {
    setBusy(true);
    try {
      const result = await api.post(`/api/quotations/${id}/convert-to-amc`, {
        paymentPlan: {
          mode: amcPlan.mode,
          instalmentAmounts: amcPlan.instalmentAmounts.map(v => Number(v) || 0),
          balanceAfterVisit: Number(amcPlan.balanceAfterVisit) || null,
        },
      });
      setShowAmcModal(false);
      navigate(`/contracts/${result.contract.id}`);
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  function statusClass(status) {
    switch (status) {
      case 'Draft': return 'status-pending';
      case 'Sent': return 'status-open';
      case 'Accepted': return 'status-won';
      case 'Rejected': case 'Cancelled': return 'status-lost';
      default: return 'status-pending';
    }
  }

  if (loading) return <div className="enq-page"><p>Loading…</p></div>;
  if (error) return <div className="enq-page"><p className="error">{error}</p><button className="btn sec" onClick={() => navigate('/quotations')}>Back</button></div>;
  if (!quotation) return <div className="enq-page"><p>Quotation not found.</p></div>;

  const q = quotation;

  /*
   * THE FIXED PAGES (owner decision, 30 Oct 2026).
   *
   * Page 1 and the commercial-terms page belong to the OFFER TYPE, not to
   * this quotation, and the PDF now takes them from the built-in content for
   * that type. Leaving these boxes editable would let somebody type into a
   * field the document ignores, so they are shown as they will print and
   * locked. Capacity, the customer and the prices stay editable.
   */
  const fixedByType = Boolean(q.offerType);
  /*
   * Owner request (20 Nov 2026): Subject and Benefits of System are sales's
   * and admin's to write, whatever the offer type fills in. The other
   * cover-letter boxes stay fixed for everybody.
   */
  const canEditCover = ['admin', 'sales'].includes(user?.role);
  // The system wordings the built-in offer types carry, offered as a list.
  const systemOptions = [...new Set(presets.map((p) => p.system).filter(Boolean))];
  /* The offer type's own wording, shown as the placeholder on a field left
     blank: that is exactly what the PDF prints for a blank field, so the
     screen says what the document will say without storing a copy of it. */
  const typePreset = presets.find((p) => p.code === (form.offerType || q.offerType)) || null;
  const stdText = (key) => (typePreset && typePreset[key] ? String(typePreset[key]) : '');
  // A wording that is not one of those was typed by somebody, so the box is
  // open from the start rather than the list silently showing "none".
  const systemIsOwn = systemTyped
    || Boolean(form.system && systemOptions.length > 0 && !systemOptions.includes(form.system));
  const pdfUrl = pdfToken && typeof window !== 'undefined'
    ? `${window.location.origin}/api/public/quotations/${pdfToken}`
    : '';
  const totals = calcTotals(q.equipmentItems || [], q.accessoriesItems || [], q.gstPercent, q.division, q.discountAmount);


  /* ── EDIT MODE ── */
  if (editing) {
    const editTotals = calcTotals(equipItems, accItems, form.gstPercent, form.division || q.division, form.discountAmount);
    return (
      <div className="enq-page">
        <h2>Edit Quotation — {q.quotationNumber}</h2>
        <form onSubmit={handleSave} noValidate>
          <div className="panel">
            <h3>Details</h3>
            <div className="form-grid">
              <label className="filter-field">Division * <DivisionSelector value={form.division} onChange={v => setField('division', v)} required /></label>
              <label className="filter-field">Status <select value={form.status} onChange={e => setField('status', e.target.value)}>{STATUS_OPTIONS.map(s => <option key={s}>{s}</option>)}</select></label>
              <label className="filter-field">Date <input type="date" value={form.date} onChange={e => setField('date', e.target.value)} /></label>
              <label className="filter-field">Revision <input type="number" value={form.revision} onChange={e => setField('revision', Number(e.target.value))} min={0} /></label>
              <label className="filter-field">Customer Name * <input value={form.customerName} onChange={e => setField('customerName', e.target.value)} required /></label>
              <label className="filter-field">Customer Address <input value={form.customerAddress} onChange={e => setField('customerAddress', e.target.value)} /></label>
              <label className="filter-field">Customer Phone <input value={form.customerPhone} onChange={e => setField('customerPhone', e.target.value)} /></label>
              <label className="filter-field">Customer Email <input type="email" value={form.customerEmail} onChange={e => setField('customerEmail', e.target.value)} /></label>
              <label className="filter-field">Customer GST <input value={form.customerGst} onChange={e => setField('customerGst', e.target.value)} /></label>
              <label className="filter-field">
                Offer type
                <select value={form.offerType || ''} onChange={e => setField('offerType', e.target.value)}>
                  <option value="">— None (this quotation keeps its own wording) —</option>
                  {presets.filter(p => !q.division || p.division === q.division)
                    .map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
                </select>
              </label>
              {fixedByType && (
                <p className="muted" style={{ gridColumn: '1 / -1', margin: 0, fontSize: 13 }}>
                  Subject, System, Benefits of System and the commercial terms below arrive filled in with your
                  standard wording for this offer type — change them and this quotation prints what you typed;
                  leave one blank and it prints the standard wording. The rest of the cover letter is fixed.
                </p>
              )}
              <label className="filter-field">Subject <input value={form.subject} placeholder={stdText('subject')} onChange={e => setField('subject', e.target.value)} disabled={fixedByType && !canEditCover} /></label>
              {/* Owner request (19 Nov 2026): "System coming directly Samsung.
                  Required option to select or manual type." The built-in
                  wordings are offered, and anything else is typed. */}
              <label className="filter-field">
                System
                <select
                  value={systemIsOwn ? '__own' : (form.system || '')}
                  onChange={(e) => {
                    if (e.target.value === '__own') { setSystemTyped(true); return; }
                    setSystemTyped(false);
                    setField('system', e.target.value);
                  }}
                >
                  <option value="">— none —</option>
                  {systemOptions.map((sys) => <option key={sys} value={sys}>{sys}</option>)}
                  <option value="__own">Type my own…</option>
                </select>
                {systemIsOwn && (
                  <input
                    style={{ marginTop: 6 }}
                    placeholder="e.g. DAIKIN VRV System."
                    value={form.system}
                    onChange={(e) => setField('system', e.target.value)}
                  />
                )}
              </label>
              <label className="filter-field">Capacity <input value={form.capacity} onChange={e => setField('capacity', e.target.value)} /></label>
              {/* Owner decision (30 Oct 2026): the Solar cover's figures —
                  rooftop area, monthly and yearly generation, payback — are
                  all computed from these two, exactly as the workbook does.
                  Nothing else on that page is typed. */}
              {q.division === 'Solar' && (
                <>
                  <label className="filter-field">System size (kW)
                    <input type="number" min="0" step="0.1" value={form.solarKw}
                      onChange={e => setField('solarKw', e.target.value)} />
                  </label>
                  <label className="filter-field">MSEDCL tariff (₹ per unit)
                    <input type="number" min="0" step="0.1" value={form.solarTariffPerUnit}
                      onChange={e => setField('solarTariffPerUnit', e.target.value)} />
                  </label>
                </>
              )}
            </div>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <label className="filter-field" style={{ gridColumn: '1 / -1' }}>Site Description <textarea rows={2} value={form.siteDescription} onChange={e => setField('siteDescription', e.target.value)} disabled={fixedByType} /></label>
              <label className="filter-field" style={{ gridColumn: '1 / -1' }}>Technical Description <textarea rows={3} value={form.technicalDescription} onChange={e => setField('technicalDescription', e.target.value)} /></label>
              <label className="filter-field" style={{ gridColumn: '1 / -1' }}>Design Approval <textarea rows={2} value={form.designApproval} onChange={e => setField('designApproval', e.target.value)} /></label>
              <label className="filter-field" style={{ gridColumn: '1 / -1' }}>Benefits of System <textarea rows={4} value={form.benefitsOfSystem} placeholder={stdText('benefitsOfSystem')} onChange={e => setField('benefitsOfSystem', e.target.value)} disabled={fixedByType && !canEditCover} /></label>
              <label className="filter-field">Design By <input value={form.designBy} onChange={e => setField('designBy', e.target.value)} /></label>
              <label className="filter-field">System Approved By <input value={form.systemApprovedBy} onChange={e => setField('systemApprovedBy', e.target.value)} /></label>
            </div>
          </div>

          {/* Equipment (Solar: single flat section) */}
          <LineItemsEditor items={equipItems} setItems={setEquipItems} label={form.division === 'Solar' ? 'Solar Equipment' : 'Equipment'} onAutocomplete={handleAutocomplete} isSolar={form.division === 'Solar'} />
          {/* Accessories (hidden for Solar — Solar uses flat table) */}
          {form.division !== 'Solar' && (
            <LineItemsEditor items={accItems} setItems={setAccItems} label="Accessories" onAutocomplete={handleAutocomplete} isSolar={false} />
          )}

          {/* Totals */}
          <div className="panel" style={{ marginTop: 16 }}>
            <h3>Totals</h3>
            <div className="detail-grid">
              <div><strong>Equipment Total</strong><br/>{money(editTotals.eqTotal)}</div>
              <div><strong>Accessories Total</strong><br/>{money(editTotals.accTotal)}</div>
              <div><strong>Subtotal</strong><br/>{money(editTotals.subtotal)}</div>
              <div>
                <strong>Discount (₹)</strong><br/>
                <input
                  type="number"
                  min={0}
                  value={form.discountAmount}
                  onChange={e => setField('discountAmount', e.target.value)}
                  placeholder="None"
                  style={{ width: 110 }}
                  aria-label="Discount amount in rupees"
                  title="A figure in rupees, taken off the subtotal. Leave it empty for no discount."
                />
              </div>
              {editTotals.discountAmount > 0 && (
                <div><strong>After discount</strong><br/>{money(editTotals.taxableAmount)}</div>
              )}
              <div><strong>GST %</strong><br/><GstSelect value={form.gstPercent} onChange={v => setField('gstPercent', v)} style={{ width: 110 }} ariaLabel="GST %" title="GST % on the subtotal after any discount — No GST charges nothing" /></div>
              <div><strong>GST Amount</strong><br/>{money(editTotals.gstAmount)}</div>
              <div><strong>Grand Total</strong><br/><strong style={{ fontSize: 18 }}>{money(editTotals.grandTotal)}</strong></div>
            </div>
          </div>

          {/* Payment Terms */}
          <div className="panel" style={{ marginTop: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3>Payment Terms</h3>
              <div style={{ display: 'flex', gap: 8 }}>
                {!fixedByType && payTermTemplates.length > 0 && (
                  <select onChange={e => { const tpl = payTermTemplates.find(t => String(t.id || t._id) === e.target.value); if (tpl) setPayTerms(tpl.rows.map((r, i) => ({ ...r, sequence: i + 1 }))); e.target.value = ''; }} defaultValue="">
                    <option value="" disabled>Apply Template...</option>
                    {payTermTemplates.map(t => <option key={t.id || t._id} value={t.id || t._id}>{t.name}</option>)}
                  </select>
                )}
                {!fixedByType && (
                  <button type="button" className="btn sec sm" onClick={() => setPayTerms(prev => [...prev, { sequence: prev.length + 1, label: '', percentage: 0, wording: '' }])}>+ Add Term</button>
                )}
              </div>
            </div>
            {payTerms.length > 0 && (
              <table className="data-table" style={{ marginTop: 8 }}>
                <thead><tr><th style={{ width: 40 }}>#</th><th>Label</th><th style={{ width: 70 }}>%</th><th>Wording</th><th style={{ width: 40 }}></th></tr></thead>
                <tbody>
                  {payTerms.map((t, idx) => (
                    <tr key={idx}>
                      <td>{idx + 1}</td>
                      <td><input value={t.label || ''} onChange={e => { const c = [...payTerms]; c[idx] = { ...c[idx], label: e.target.value }; setPayTerms(c); }} style={{ width: '100%' }} /></td>
                      <td><input type="number" value={t.percentage || 0} onChange={e => { const c = [...payTerms]; c[idx] = { ...c[idx], percentage: Number(e.target.value) }; setPayTerms(c); }} style={{ width: 60 }} /></td>
                      <td><input value={t.wording || ''} onChange={e => { const c = [...payTerms]; c[idx] = { ...c[idx], wording: e.target.value }; setPayTerms(c); }} style={{ width: '100%' }} /></td>
                      <td><button type="button" className="btn danger sm" onClick={() => setPayTerms(prev => prev.filter((_, i) => i !== idx))}>&times;</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Commercial */}
          <div className="panel" style={{ marginTop: 16 }}>
            <h3>Commercial Terms</h3>
            <div className="form-grid">
              <label className="filter-field">Offer Validity <input value={form.offerValidity} placeholder={stdText('offerValidity')} onChange={e => setField('offerValidity', e.target.value)} /></label>
              <label className="filter-field">Delivery <input value={form.delivery} placeholder={stdText('delivery')} onChange={e => setField('delivery', e.target.value)} /></label>
              <label className="filter-field" style={{ gridColumn: '1 / -1' }}>Notes <textarea rows={2} value={form.notes} placeholder={stdText('notes')} onChange={e => setField('notes', e.target.value)} /></label>
            </div>
            <div style={{ marginTop: 8 }}>
              <strong>Excluded Works</strong>
              {typePreset && exclWorks.filter((w) => String(w || '').trim()).length === 0 && (
                <ul className="muted" style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {(typePreset.excludedWorks || []).map((w, i) => <li key={i}>{w}</li>)}
                  <li><em>— your standard list, printed while these boxes are empty</em></li>
                </ul>
              )}
              {exclWorks.map((w, i) => (
                <div key={i} style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                  <input value={w} onChange={e => { const c = [...exclWorks]; c[i] = e.target.value; setExclWorks(c); }} style={{ flex: 1 }} />
                  <button type="button" className="btn danger sm" onClick={() => setExclWorks(prev => prev.filter((_, j) => j !== i))}>&times;</button>
                </div>
              ))}
              <button type="button" className="btn sec sm" style={{ marginTop: 4 }} onClick={() => setExclWorks(prev => [...prev, ''])}>+ Add</button>
            </div>
          </div>

          {saveError && (
            <div className="panel" style={{ marginTop: 16, borderLeft: '4px solid #d92b2b' }}>
              <strong style={{ color: '#d92b2b' }}>Not saved</strong>
              <div style={{ marginTop: 4 }}>{saveError}</div>
            </div>
          )}

          <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
            <button type="submit" className="btn pri" disabled={busy}>{busy ? 'Saving…' : 'Save Changes'}</button>
            <button type="button" className="btn sec" onClick={() => { setEditing(false); populateForm(q); }}>Cancel</button>
          </div>
        </form>
      </div>
    );
  }

  /* ── READ-ONLY VIEW ── */
  return (
    <div className="enq-page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 style={{ margin: 0 }}>Quotation {q.quotationNumber}</h2>
          <span className={`status-badge ${statusClass(q.status)}`}>{q.status}</span>
          {q.revision > 0 && <span style={{ marginLeft: 8, color: '#888' }}>Rev {q.revision}</span>}
        </div>
        {/* Wraps on a phone — without this the last actions run off the edge. */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {pdfUrl
            ? <a className="btn pri sm" href={pdfUrl} target="_blank" rel="noopener noreferrer">Preview / Print</a>
            : <button className="btn pri sm" disabled>Preparing…</button>}
          {pdfUrl && whatsappUrl(q.customerPhone, 'x') && (
            <a
              className="btn sec sm"
              href={whatsappUrl(
                q.customerPhone,
                `Dear ${q.customerName || 'Sir/Madam'},\n\nPlease find our quotation ${q.quotationNumber}`
                + `${q.subject ? ` for ${q.subject}` : ''}:\n${pdfUrl}`
                + `${companyName ? `\n\nRegards,\n${companyName}` : ''}`
              )}
              target="_blank"
              rel="noopener noreferrer"
              title={companyWa ? `Use the phone or laptop that has ${displayNumber(companyWa)} on WhatsApp` : undefined}
            >
              WhatsApp{companyWa ? ` (from ${displayNumber(companyWa)})` : ''}
            </a>
          )}
          {/* Owner decision (14 Nov 2026): the customer said yes — this is
              where the sales order, its project and its payment milestones
              come from. The only route from a lead to an order. */}
          {canConvert && q.status !== 'Rejected' && q.status !== 'Cancelled' && (
            q.isAmcQuotation
              ? (
                <button
                  className="btn pri sm"
                  onClick={() => { chooseAmcPlan('total'); setShowAmcModal(true); }}
                  disabled={busy}
                >
                  Accepted → Create AMC
                </button>
              )
              : (
                <button className="btn pri sm" onClick={() => navigate(`/quotations/${q.id}/convert`)}>
                  Accepted → Create Sales Order
                </button>
              )
          )}
          {canEdit && <button className="btn pri sm" onClick={() => { setEditing(true); api.get('/api/payment-term-templates?documentType=quotation').then(d => setPayTermTemplates(d.templates || [])).catch(() => {}); }}>Edit</button>}
          {canCommercial && <button className="btn sec sm" onClick={handleDuplicate}>Duplicate</button>}
          {canCommercial && <button className="btn sec sm" onClick={handleSaveAsStartingPoint}>Save as starting point</button>}
          {canDelete && (q.status === 'Draft' || q.status === 'Cancelled') && (
            <button className="btn danger sm" onClick={handleDelete}>Delete</button>
          )}
          <button className="btn sec sm" onClick={() => navigate('/quotations')}>Back</button>
        </div>
      </div>

      {/* Customer info */}
      <div className="panel">
        <h3>Customer & Project Details</h3>
        <div className="detail-grid">
          <div><strong>Division</strong><br/>{q.division}</div>
          <div><strong>Date</strong><br/>{fmtDate(q.date)}</div>
          <div><strong>Customer</strong><br/>{q.customerName}</div>
          <div><strong>Address</strong><br/>{q.customerAddress || '—'}</div>
          <div><strong>Phone</strong><br/>{q.customerPhone || '—'}</div>
          <div><strong>Email</strong><br/>{q.customerEmail || '—'}</div>
          <div><strong>GST</strong><br/>{q.customerGst || '—'}</div>
          <div><strong>Subject</strong><br/>{q.subject || '—'}</div>
          <div><strong>System</strong><br/>{q.system || '—'}</div>
          <div><strong>Capacity</strong><br/>{q.capacity || '—'}</div>
        </div>
      </div>

      {/* Technical */}
      {(q.siteDescription || q.summaryText || q.technicalDescription || q.designApproval) && (
        <div className="panel" style={{ marginTop: 16 }}>
          <h3>Technical Details</h3>
          {q.siteDescription && <div style={{ marginBottom: 8 }}><strong>Site Description:</strong><br/>{q.siteDescription}</div>}
          {q.summaryText && <div style={{ marginBottom: 8 }}><strong>Summary:</strong><br/>{q.summaryText}</div>}
          {q.technicalDescription && <div style={{ marginBottom: 8 }}><strong>Technical Description:</strong><br/><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{q.technicalDescription}</pre></div>}
          {q.designApproval && <div><strong>Design Approval:</strong><br/>{q.designApproval}</div>}
          {q.benefitsOfSystem && <div style={{ marginBottom: 8 }}><strong>Benefits of System:</strong><br/>{q.benefitsOfSystem}</div>}
          {(q.designBy || q.systemApprovedBy) && (
            <div style={{ display: 'flex', gap: 24 }}>
              {q.designBy && <div><strong>Design By:</strong> {q.designBy}</div>}
              {q.systemApprovedBy && <div><strong>System Approved By:</strong> {q.systemApprovedBy}</div>}
            </div>
          )}
        </div>
      )}

      {/* Equipment Items */}
      {(q.equipmentItems || []).length > 0 && (
        <div className="panel" style={{ marginTop: 16 }}>
          <h3>{q.division === 'Solar' ? 'Solar Equipment Items' : 'Equipment Items'}</h3>
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th><th>Description</th><th>Unit</th><th>Qty</th>
                <th style={{ textAlign: 'right' }}>Supply</th>
                {q.division !== 'Solar' && <th style={{ textAlign: 'right' }}>Installation</th>}
                {q.division === 'Solar' && <th style={{ textAlign: 'right' }}>GST %</th>}
                <th style={{ textAlign: 'right' }}>{q.division === 'Solar' ? 'Basic Amt' : 'Total'}</th>
                {q.division === 'Solar' && <th style={{ textAlign: 'right' }}>Amt with GST</th>}
              </tr>
            </thead>
            <tbody>
              {q.equipmentItems.map((item, i) => textRow(item, i, q.division === 'Solar' ? 8 : 7) || (
                <tr key={i}>
                  <td>{item.sNo || ''}</td><td>{item.description}</td><td>{item.unit}</td><td>{item.qty}</td>
                  <td style={{ textAlign: 'right' }}>{money(item.supplyAmount)}</td>
                  {q.division !== 'Solar' && <td style={{ textAlign: 'right' }}>{money(item.installationAmount)}</td>}
                  {q.division === 'Solar' && <td style={{ textAlign: 'right' }}>{item.gstPercent != null ? `${item.gstPercent}%` : '—'}</td>}
                  <td style={{ textAlign: 'right' }}>{money(q.division === 'Solar' ? item.supplyAmount : item.totalAmount)}</td>
                  {q.division === 'Solar' && <td style={{ textAlign: 'right' }}>{money(item.amountWithGst)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Accessories Items (not shown for Solar — Solar uses flat table) */}
      {q.division !== 'Solar' && (q.accessoriesItems || []).length > 0 && (
        <div className="panel" style={{ marginTop: 16 }}>
          <h3>Accessories Items</h3>
          <table className="data-table">
            <thead><tr><th>#</th><th>Description</th><th>Unit</th><th>Qty</th><th style={{ textAlign: 'right' }}>Supply</th><th style={{ textAlign: 'right' }}>Installation</th><th style={{ textAlign: 'right' }}>Total</th></tr></thead>
            <tbody>
              {q.accessoriesItems.map((item, i) => textRow(item, i, 7) || (
                <tr key={i}><td>{item.sNo || ''}</td><td>{item.description}</td><td>{item.unit}</td><td>{item.qty}</td>
                  <td style={{ textAlign: 'right' }}>{money(item.supplyAmount)}</td><td style={{ textAlign: 'right' }}>{money(item.installationAmount)}</td><td style={{ textAlign: 'right' }}>{money(item.totalAmount)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Totals */}
      <div className="panel" style={{ marginTop: 16 }}>
        <h3>Totals</h3>
        <div className="detail-grid">
          <div><strong>Equipment Total</strong><br/>{money(q.equipmentTotal)}</div>
          <div><strong>Accessories Total</strong><br/>{money(q.accessoriesTotal)}</div>
          <div><strong>Subtotal</strong><br/>{money(q.subtotal)}</div>
          {q.discountAmount > 0 && (
            <>
              <div><strong>Discount</strong><br/>− {money(q.discountAmount)}</div>
              <div><strong>After discount</strong><br/>{money(q.taxableAmount != null ? q.taxableAmount : q.subtotal - q.discountAmount)}</div>
            </>
          )}
          <div><strong>GST ({q.division === 'Solar' ? 'per item' : `${q.gstPercent ?? 18}%`})</strong><br/>{money(q.gstAmount)}</div>
          <div><strong>Grand Total</strong><br/><span style={{ fontSize: 18, fontWeight: 'bold' }}>{money(q.grandTotal)}</span></div>
        </div>
      </div>

      {/* Payment Terms */}
      {Array.isArray(q.paymentTerms) && q.paymentTerms.length > 0 && (
        <div className="panel" style={{ marginTop: 16 }}>
          <h3>Payment Terms</h3>
          <table className="data-table">
            <thead><tr><th>#</th><th>Term</th><th>%</th><th>Details</th></tr></thead>
            <tbody>
              {q.paymentTerms.map((t, i) => (
                <tr key={i}><td>{t.sequence || i + 1}</td><td>{t.label}</td><td>{t.percentage}%</td><td>{t.wording}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Commercial Terms */}
      <div className="panel" style={{ marginTop: 16 }}>
        <h3>Commercial Terms</h3>
        <div className="detail-grid">
          <div><strong>Offer Validity</strong><br/>{q.offerValidity || '—'}</div>
          <div><strong>Delivery</strong><br/>{q.delivery || '—'}</div>
        </div>
        {(q.excludedWorks || []).length > 0 && (
          <div style={{ marginTop: 8 }}>
            <strong>Excluded Works:</strong>
            <ul>{q.excludedWorks.map((w, i) => <li key={i}>{w}</li>)}</ul>
          </div>
        )}
        {q.notes && <div style={{ marginTop: 8 }}><strong>Notes:</strong><br/><p style={{ whiteSpace: 'pre-wrap' }}>{q.notes}</p></div>}
      </div>

      {/* How the AMC is paid for (owner request, 14 Dec 2026). Asked once,
          here, because it decides when Finance is told to collect. */}
      {showAmcModal && (
        <div className="modal-overlay" onClick={() => !busy && setShowAmcModal(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h3>Accepted — put this client under AMC</h3>
            <p className="muted" style={{ marginTop: 0 }}>
              A maintenance record is created with quarterly visits for one year, starting
              today. Correct the frequency, the dates and the machine details on the AMC
              screen afterwards.
            </p>

            <h4>When is the payment collected?</h4>
            {[
              ['total', 'The whole amount now', 'Raised to Finance straight away, as one payment.'],
              ['each', 'After each service', `One payment after every PM visit — ${AMC_VISITS} in the year.`],
              ['every2', 'After every 2 services', `One payment after every second PM visit — ${Math.ceil(AMC_VISITS / 2)} in the year.`],
              ['advance', 'An advance, then the balance',
                'Money up front when the AMC is created, and the rest after a service you choose.'],
            ].map(([mode, label, help]) => (
              <label key={mode} className="amc-plan" style={{ display: 'block', marginBottom: 8, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="amcPlan"
                  checked={amcPlan.mode === mode}
                  onChange={() => chooseAmcPlan(mode)}
                  style={{ marginRight: 8 }}
                />
                <strong>{label}</strong>
                <div className="cell-sub" style={{ marginLeft: 24 }}>{help}</div>
              </label>
            ))}

            {perPayment(amcPlan.mode) ? (
              <>
                {amcPlan.instalmentAmounts.map((value, i) => (
                  <div className="filter-field" key={i}>
                    <label>
                      {amcPlan.mode === 'advance'
                        ? (i === 0 ? 'Advance — due now' : `Balance — after service ${amcPlan.balanceAfterVisit}`)
                        : `Payment ${i + 1} — after ${(i + 1) * 2} services`}
                    </label>
                    <input type="number" value={value} onChange={e => setAmcAmount(i, e.target.value)} />
                  </div>
                ))}
                {amcPlan.mode === 'advance' ? (
                  <div className="filter-field">
                    <label>Ask for the balance after which service?</label>
                    <select
                      value={amcPlan.balanceAfterVisit}
                      onChange={e => setAmcPlan(p => ({ ...p, balanceAfterVisit: Number(e.target.value) }))}
                    >
                      {Array.from({ length: AMC_VISITS }, (_, i) => i + 1).map(n => (
                        <option key={n} value={n}>{`Service ${n}`}</option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <div className="cell-sub">
                  {`The two payments come to ₹${amcPlanTotal().toLocaleString('en-IN')}`}
                  {` of the ₹${(Number(quotation && quotation.grandTotal) || 0).toLocaleString('en-IN')} quoted.`}
                </div>
              </>
            ) : (
              <div className="filter-field">
                <label>{amcPlan.mode === 'total' ? 'Amount to collect' : 'Amount of each payment'}</label>
                <input
                  type="number"
                  value={amcPlan.instalmentAmounts[0]}
                  onChange={e => setAmcAmount(0, e.target.value)}
                />
                <div className="cell-sub">
                  {amcPlan.mode === 'total'
                    ? 'The quoted total. Change it if the client agreed something else.'
                    : `${instalmentsFor(amcPlan.mode)} payments of this, raised as the visits are completed.`}
                </div>
              </div>
            )}

            <div className="modal-actions">
              <button className="btn sec sm" onClick={() => setShowAmcModal(false)} disabled={busy}>Cancel</button>
              <button className="btn pri sm" onClick={submitAmc} disabled={busy}>
                {busy ? 'Creating AMC…' : 'Create AMC'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
