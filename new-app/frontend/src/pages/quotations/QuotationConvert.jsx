import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { today } from '../../utils/format';
import useMyDivisions from '../../hooks/useMyDivisions';
import TeamSelect, { useTeamCandidates, managerIdForName } from '../../components/TeamSelect';
import DraftBar, { useDrafts } from '../../components/DraftBar';
import MilestonePointSelect, { useChecklistPoints } from '../../components/MilestonePoints';

/**
 * Quotation → SalesOrder (owner decision, 14 Nov 2026).
 *
 * The customer accepted the quotation; this turns it into the order. It is
 * the only route from a lead to an order — the enquiry's own Convert has
 * been removed.
 *
 * Pre-fills from the quotation: the lead's name → projectName, customer address →
 * site, grand total → totalCost, its division, the customer as contact 1;
 * salesTeam = the current user, startDate = today, terms = the boilerplate.
 * Everything is editable before saving.
 *
 * On submit: POST /api/quotations/:id/convert. The server creates the sales
 * order, its project with the division's checklist, one payment per
 * milestone, marks the quotation Accepted and the lead behind it Won.
 */

const DEFAULT_TERMS = '1) Fabrication not in our scope. 2) Civil and interior work not in our scope. 3) Mathadi not in our scope.';

export default function QuotationConvert() {
  const DIVISIONS = useMyDivisions(); // company's purchased divisions (PWA myDivs())
  const { candidates } = useTeamCandidates();
  const { id } = useParams();
  const navigate = useNavigate();
  const [quotation, setQuotation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);

  /* Save as Draft (owner request, 14 Nov 2026). The quotation stays as it is
     and no order is raised while the form sits here: no SO number, no
     project, no payment records, no notifications. */
  const drafts = useDrafts(
    'salesOrder',
    () => ({ form, quotationId: id }),
    (form && (form.projectName || form.siteAddress)) || 'Untitled sales order'
  );
  function resumeDraft(p) {
    if (p && p.form) setForm((f) => ({ ...(f || {}), ...p.form }));
  }

  useEffect(() => {
    (async () => {
      try {
        const data = await api.get(`/api/quotations/${id}`);
        const e = data.quotation;
        const division = e.division;
        // Get current user name for salesTeam default
        const me = await api.get('/api/auth/me');
        const userName = me.user?.name || '';
        setQuotation(e);
        setForm({
          division: division || '',
          // Owner, 14 Dec 2026: "the name we type in enquiry will be the
          // project name" — for every kind of enquiry — and "subject name is
          // not project name". So the subject is not in this chain; the
          // server fills the field the same way, and the two always agree.
          projectName: e.enquiryName || e.customerName || '',
          startDate: today(),
          endDate: '',
          siteAddress: e.customerAddress || '',
          contacts: [
            { name: e.customerName || '', designation: '', phone: e.customerPhone || '', email: e.customerEmail || '' },
            { name: '', designation: '', phone: '', email: '' },
          ],
          salesTeam: userName,
          projectTeam: '',
          crucialPoints: '',
          totalCost: e.grandTotal || 0,
          /*
           * The quotation already priced both halves of the offer, so the
           * order starts from its figures. Owner, 28 Dec 2026: the machines'
           * INSTALLATION is not high side — the high side is the machines
           * themselves, and installing them is low-side work, so it joins
           * the accessories. Both are basic (before GST), the same basis the
           * quotation's section totals print on, and both stay editable.
           */
          highSideSelling: e.equipmentSupplyTotal || 0,
          highSidePurchase: 0,
          lowSideCost: (e.accessoriesTotal || 0) + (e.equipmentInstallTotal || 0),
          lowSideTargetExpense: 0,
          lowSideActualExpense: 0,
          termsAndConditions: DEFAULT_TERMS,
          paymentMilestones: [{ description: '', amount: '', checklistPointIndex: null }],
        });
      } catch (err) {
        alert(err.message);
        navigate(-1);
      } finally {
        setLoading(false);
      }
    })();
  }, [id, navigate]);

  /*
   * Owner request (30 Dec 2026): the standalone Sales Order screen lets you
   * say which checklist point earns each payment, and this one did not --
   * so an order raised from a quotation, which is every order, could not
   * have the links at all. The same control, reading the same points.
   */
  const { points: checklistPoints, templateName: checklistName } = useChecklistPoints(form && form.division);

  if (loading || !form) return <p className="muted">Loading...</p>;

  function setField(key, value) {
    setForm(prev => ({ ...prev, [key]: value }));
  }
  function setContact(idx, key, value) {
    setForm(prev => {
      const contacts = [...prev.contacts];
      contacts[idx] = { ...contacts[idx], [key]: value };
      return { ...prev, contacts };
    });
  }
  function setMilestone(idx, key, value) {
    setForm(prev => {
      const ms = [...prev.paymentMilestones];
      ms[idx] = { ...ms[idx], [key]: value };
      return { ...prev, paymentMilestones: ms };
    });
  }
  function addMilestone() {
    if (form.paymentMilestones.length >= 5) return;
    setForm(prev => ({
      ...prev,
      paymentMilestones: [...prev.paymentMilestones, { description: '', amount: '', checklistPointIndex: null }],
    }));
  }
  function removeMilestone(idx) {
    setForm(prev => ({ ...prev, paymentMilestones: prev.paymentMilestones.filter((_, i) => i !== idx) }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.projectName) { alert('Project name is required.'); return; }
    if (!form.division) { alert('Division is required.'); return; }
    setBusy(true);
    try {
      const payload = {
        ...form,
        // Who the project is handed to, taken from the Project Team pick.
        projectManagerUserId: managerIdForName(candidates.project, form.projectTeam),
        totalCost: Number(form.totalCost) || 0,
        highSideSelling: Number(form.highSideSelling) || 0,
        highSidePurchase: Number(form.highSidePurchase) || 0,
        lowSideCost: Number(form.lowSideCost) || 0,
        lowSideTargetExpense: Number(form.lowSideTargetExpense) || 0,
        lowSideActualExpense: Number(form.lowSideActualExpense) || 0,
        paymentMilestones: form.paymentMilestones
          .filter(m => m.description && m.amount)
          .map(m => ({
            description: m.description,
            amount: Number(m.amount),
            // Which checklist point releases it; the first is the advance.
            checklistPointIndex: m.checklistPointIndex === undefined ? null : m.checklistPointIndex,
          })),
      };
      const result = await api.post(`/api/quotations/${id}/convert`, payload);
      // The order exists now, so the draft of it has done its job.
      await drafts.discard();
      navigate(`/sales-orders/${result.salesOrder.id}`);
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="enq-page">
      <button className="btn sec sm" onClick={() => navigate(-1)}>&larr; Back</button>
      <div className="panel">
        <h2>Quotation accepted → Sales Order</h2>
        <p className="muted">
          From quotation <strong>{quotation?.quotationNumber}</strong> · {quotation?.customerName}
          {quotation?.division ? ` · ${quotation.division}` : ''}
        </p>
        <form onSubmit={handleSubmit}>
          <div className="form-grid">
            <div className="filter-field">
              <label>Division *</label>
              <select value={form.division} onChange={e => setField('division', e.target.value)}>
                <option value="">—</option>
                {DIVISIONS.map(d => <option key={d}>{d}</option>)}
              </select>
            </div>
            <div className="filter-field">
              <label>Project Name *</label>
              <input value={form.projectName} onChange={e => setField('projectName', e.target.value)} />
            </div>
            <div className="filter-field">
              <label>Start Date</label>
              <input type="date" value={form.startDate} onChange={e => setField('startDate', e.target.value)} />
            </div>
            <div className="filter-field">
              <label>End Date</label>
              <input type="date" value={form.endDate} onChange={e => setField('endDate', e.target.value)} />
            </div>
            <div className="filter-field full-width">
              <label>Site Address</label>
              <input value={form.siteAddress} onChange={e => setField('siteAddress', e.target.value)} />
            </div>
          </div>

          <h3>Contacts</h3>
          {[0, 1].map(ci => (
            <div key={ci} className="form-grid">
              <div className="filter-field"><label>Name {ci + 1}</label><input value={form.contacts[ci].name} onChange={e => setContact(ci, 'name', e.target.value)} /></div>
              <div className="filter-field"><label>Designation</label><input value={form.contacts[ci].designation} onChange={e => setContact(ci, 'designation', e.target.value)} /></div>
              <div className="filter-field"><label>Phone</label><input value={form.contacts[ci].phone} onChange={e => setContact(ci, 'phone', e.target.value)} /></div>
              <div className="filter-field"><label>Email</label><input value={form.contacts[ci].email} onChange={e => setContact(ci, 'email', e.target.value)} /></div>
            </div>
          ))}

          <div className="form-grid">
            <TeamSelect label="Sales Team" value={form.salesTeam} options={candidates.sales} onChange={v => setField('salesTeam', v)} />
            <TeamSelect label="Project Team" value={form.projectTeam} options={candidates.project} onChange={v => setField('projectTeam', v)} />
          </div>
          <div className="filter-field full-width">
            <label>Crucial Points</label>
            <textarea value={form.crucialPoints} onChange={e => setField('crucialPoints', e.target.value)} rows={2} />
          </div>

          <h3>Costing</h3>
          <div className="form-grid">
            <div className="filter-field"><label>Total Cost</label><input type="number" value={form.totalCost} onChange={e => setField('totalCost', e.target.value)} /></div>
            <div className="filter-field"><label>Equipment Selling</label><input type="number" value={form.highSideSelling} onChange={e => setField('highSideSelling', e.target.value)} /></div>
            <div className="filter-field"><label>Equipment Purchase</label><input type="number" value={form.highSidePurchase} onChange={e => setField('highSidePurchase', e.target.value)} /></div>
            <div className="filter-field"><label>Accessories Cost</label><input type="number" value={form.lowSideCost} onChange={e => setField('lowSideCost', e.target.value)} /></div>
            <div className="filter-field"><label>Accessories Target Exp.</label><input type="number" value={form.lowSideTargetExpense} onChange={e => setField('lowSideTargetExpense', e.target.value)} /></div>
            <div className="filter-field"><label>Accessories Actual Exp.</label><input type="number" value={form.lowSideActualExpense} onChange={e => setField('lowSideActualExpense', e.target.value)} /></div>
          </div>

          <div className="filter-field full-width">
            <label>Terms & Conditions</label>
            <textarea value={form.termsAndConditions} onChange={e => setField('termsAndConditions', e.target.value)} rows={3} />
          </div>

          <h3>Payment Milestones (max 5)</h3>
          {/* The same rule the Sales Order screen states: the first payment
              is the advance, taken against the order itself; every one after
              it says which checklist point earns it. */}
          <p className="muted" style={{ marginTop: 0, fontSize: 12 }}>
            {form.division
              ? `The first payment is the advance. Each one after it is taken at a checklist point${checklistName ? ` (${checklistName})` : ''} — ${checklistPoints.length} to choose from.`
              : 'Choose a division and the checklist points appear here.'}
          </p>
          {form.paymentMilestones.map((m, i) => (
            <div key={i} className="milestone-row">
              <span className="milestone-num">{i + 1}.</span>
              <input placeholder="Description" value={m.description} onChange={e => setMilestone(i, 'description', e.target.value)} />
              <input type="number" placeholder="Amount" value={m.amount} onChange={e => setMilestone(i, 'amount', e.target.value)} />
              {i === 0 ? (
                <span className="muted" style={{ fontSize: 12 }}>taken on order</span>
              ) : (
                <MilestonePointSelect
                  points={checklistPoints}
                  value={m.checklistPointIndex}
                  onChange={(v) => setMilestone(i, 'checklistPointIndex', v)}
                />
              )}
              {form.paymentMilestones.length > 1 && (
                <button type="button" className="btn danger sm" onClick={() => removeMilestone(i)}>×</button>
              )}
            </div>
          ))}
          {form.paymentMilestones.length < 5 && (
            <button type="button" className="btn sec sm" onClick={addMilestone}>+ Add Milestone</button>
          )}

          <div className="modal-actions" style={{ marginTop: 20, display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <button type="button" className="btn sec sm" onClick={() => navigate(-1)}>Cancel</button>
            <DraftBar drafts={drafts} onResume={resumeDraft} />
            <button type="submit" className="btn pri sm" disabled={busy}>Create Sales Order</button>
          </div>
        </form>
      </div>
    </div>
  );
}
