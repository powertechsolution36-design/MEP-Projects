import { useEffect, useRef, useState } from 'react';
import { money } from '../../utils/format';
import AmountInput, { GstSelect } from '../../components/AmountInput';

/**
 * The Equipment / Accessories line-item editor, shared by the create and the
 * edit screens so the two cannot drift apart.
 *
 * A line is one of four kinds (owner request, 22 Oct 2026 — the Ducted and
 * VRF offers in C:\Quotation need all of them; a Split offer uses only the
 * first):
 *
 *   item     a priced line, numbered 1, 2, 3 … within its section
 *   sub      a priced line with no number, sitting under a heading
 *            ("24 G", "22 G", "Canvas Connection" under Ducting & Accessories)
 *   heading  a bold sub-heading (OUTDOOR UNITS, INDOOR UNITS …)
 *   spec     a specification paragraph that carries no price
 *
 * The numbers shown here are what the server will store: it numbers the
 * 'item' rows and leaves the rest blank.
 */

/**
 * The rows as the server should receive them: anything the editor keeps
 * only for itself is dropped. `knownRates` is the item's price history,
 * held on the row so the older amounts can be offered under the
 * description box; it is not part of the quotation.
 */
export function forSaving(items) {
  return (items || [])
    .filter((i) => i && i.description)
    .map(({ knownRates, ...rest }) => rest);
}

export const EMPTY_LINE = {
  rowType: 'item', description: '', unit: 'Nos', qty: 1, supplyRate: 0, installationRate: 0, gstPercent: null,
};

const ROW_LABEL = { heading: 'Heading', spec: 'Specification', sub: 'Sub-row' };

/**
 * Item description input with autocomplete from the item-name library.
 *
 * Owner request (3 Dec 2026): "when we add item and their amount it should
 * be used again both the item name and amount for new quotation." So the
 * library hands back the amounts the item has been quoted at, picking one
 * fills the rates as well as the name, and the older amounts are offered
 * beneath the box so a different one can be taken instead.
 */
function ItemAutocomplete({ value, onChange, onAutocomplete, onPick, rates, isSolar }) {
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  /*
   * Owner, 3 Dec 2026: "in item the Item are show but not the amount."
   *
   * The amount WAS there. The item table sits in a box that scrolls
   * sideways, and a list positioned inside that box is cut off by it --
   * sideways, so the amount after a long description ran off the edge, and
   * downwards, so most of the list was hidden under the next panel. The
   * list is therefore drawn in the page itself, at the coordinates of the
   * box being typed in, where nothing can clip it.
   */
  const [at, setAt] = useState(null);
  const boxRef = useRef(null);

  const place = () => {
    const el = boxRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setAt({ left: r.left, top: r.bottom + 2, width: r.width });
  };

  async function handleInput(val) {
    onChange(val);
    if (val.length >= 2 && onAutocomplete) {
      try {
        const data = await onAutocomplete(val);
        setSuggestions(data || []);
        place();
        setShowSuggestions(true);
      } catch { setSuggestions([]); }
    } else {
      setSuggestions([]);
      setShowSuggestions(false);
    }
  }

  /* Scrolling or resizing moves the box, so the list follows it. */
  useEffect(() => {
    if (!showSuggestions) return undefined;
    const follow = () => place();
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [showSuggestions]);

  const take = (item) => {
    onChange(item.name);
    if (onPick) onPick(item);
    setShowSuggestions(false);
    setSuggestions([]);
  };

  /* Only worth offering when there is more than one amount on file. */
  const others = Array.isArray(rates) && rates.length > 1 ? rates : [];

  return (
    <div style={{ position: 'relative' }}>
      <input
        ref={boxRef}
        value={value || ''}
        onChange={e => handleInput(e.target.value)}
        onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
        onFocus={() => { if (suggestions.length) { place(); setShowSuggestions(true); } }}
        placeholder="Item description"
        style={{ width: '100%' }}
      />
      {showSuggestions && suggestions.length > 0 && (
        /*
         * Owner, 3 Dec 2026: "in item the Item are show but not the amount."
         * The amount was there, sitting after a long description on one
         * line, and every one of them ran off the right-hand edge of a box
         * as wide as the column. The name now wraps and the amount is a
         * line of its own underneath it, so it is always on screen, and the
         * list is wide enough to read a real item description in.
         */
        <ul style={{
          position: 'fixed',
          left: at ? at.left : 0,
          top: at ? at.top : 0,
          width: at ? Math.max(at.width, 420) : 420,
          maxWidth: 'calc(100vw - 32px)',
          zIndex: 3000,
          background: '#fff', border: '1px solid #ccc', borderRadius: 4,
          listStyle: 'none', margin: 0, padding: 0, maxHeight: 300, overflowY: 'auto',
          boxShadow: '0 6px 18px rgba(0,0,0,0.18)',
        }}>
          {suggestions.map((s, i) => {
            const supply = Number(s.lastSupplyRate) || 0;
            const install = Number(s.lastInstallationRate) || 0;
            const last = supply + install;
            return (
              <li key={i}
                onMouseDown={() => take(s)}
                style={{ padding: '7px 10px', cursor: 'pointer', borderBottom: '1px solid #eee' }}
              >
                <div style={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.3 }}>
                  {s.name}
                  {s.unit ? <span style={{ color: '#888', fontSize: 12 }}> ({s.unit})</span> : null}
                </div>
                {last > 0 ? (
                  <div style={{ color: '#2e7d32', fontSize: 12, marginTop: 2 }}>
                    {isSolar
                      ? `Supply ${money(supply)}`
                      : `Supply ${money(supply)} + Install ${money(install)} = ${money(last)}`}
                    {(s.rates || []).length > 1 ? ` · ${s.rates.length} amounts on file` : ''}
                  </div>
                ) : (
                  <div style={{ color: '#98a2b3', fontSize: 12, marginTop: 2 }}>
                    No amount on file yet
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {others.length > 0 && (
        <div style={{ marginTop: 4, fontSize: 12, color: '#5b6b7c' }}>
          Used before at:{' '}
          {others.map((r, i) => {
            const supply = Number(r.supplyRate) || 0;
            const install = Number(r.installationRate) || 0;
            const amt = supply + (isSolar ? 0 : install);
            const where = (r.quotations || []).map((u) => u.quotationNumber).filter(Boolean).join(', ');
            const breakdown = isSolar
              ? `Supply ${money(supply)}`
              : `Supply ${money(supply)} + Install ${money(install)}`;
            return (
              <button
                key={i}
                type="button"
                className="btn sec sm"
                style={{ marginRight: 4, marginBottom: 2 }}
                title={`${breakdown}${where ? ` · used on ${where}` : ''}`}
                onMouseDown={() => onPick && onPick({ ...r, useThisRate: true })}
              >
                {money(amt)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function LineItemsEditor({ items, setItems, label, onAutocomplete, isSolar }) {
  function setItemField(idx, key, value) {
    setItems(prev => { const c = [...prev]; c[idx] = { ...c[idx], [key]: value }; return c; });
  }

  /*
   * Owner request (3 Dec 2026): picking an item from the library brings
   * its amount with it. The rates offered are the ones this item was
   * quoted at before, newest first -- nothing is forced, every figure can
   * still be typed over.
   *
   * `useThisRate` means one of the older amounts was chosen rather than
   * the item itself, so only the money changes.
   */
  function applyPicked(idx, picked) {
    if (!picked) return;
    setItems(prev => {
      const c = [...prev];
      const row = { ...c[idx] };
      if (picked.useThisRate) {
        row.supplyRate = Number(picked.supplyRate) || 0;
        row.installationRate = Number(picked.installationRate) || 0;
        if (picked.unit) row.unit = picked.unit;
      } else {
        if (picked.unit) row.unit = picked.unit;
        row.supplyRate = Number(picked.lastSupplyRate) || 0;
        row.installationRate = Number(picked.lastInstallationRate) || 0;
        /* Kept on the row so the other amounts can be offered under the
           box; it is stripped before the quotation is saved. */
        row.knownRates = Array.isArray(picked.rates) ? picked.rates : [];
      }
      c[idx] = row;
      return c;
    });
  }
  function addRow(rowType) {
    setItems(prev => [...prev, {
      ...EMPTY_LINE,
      rowType,
      qty: rowType === 'heading' || rowType === 'spec' ? 0 : 1,
      gstPercent: isSolar && (rowType === 'item' || rowType === 'sub') ? 18 : null,
    }]);
  }
  function removeRow(idx) {
    setItems(prev => prev.filter((_, i) => i !== idx));
  }
  function move(idx, by) {
    setItems(prev => {
      const to = idx + by;
      if (to < 0 || to >= prev.length) return prev;
      const c = [...prev];
      [c[idx], c[to]] = [c[to], c[idx]];
      return c;
    });
  }

  // Columns: # | Description | Unit | Qty | Supply | Install | GST % | Basic (| with GST) | buttons
  // GST % is shown for every division (owner request, 22 Oct 2026): on the
  // high side it may be set per item; left blank, the quotation's own GST %
  // applies.
  const colCount = isSolar ? 9 : 9;
  let number = 0;

  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <h3 style={{ margin: 0 }}>{label} Items</h3>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn sec sm" onClick={() => addRow('item')}>+ Add Row</button>
          <button type="button" className="btn sec sm" onClick={() => addRow('sub')} title="A priced line with no number, under a heading">+ Sub-row</button>
          <button type="button" className="btn sec sm" onClick={() => addRow('heading')} title="A bold sub-heading, e.g. OUTDOOR UNITS">+ Heading</button>
          <button type="button" className="btn sec sm" onClick={() => addRow('spec')} title="A specification paragraph with no price">+ Specification</button>
        </div>
      </div>
      <div style={{ overflowX: 'auto', marginTop: 8 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: 40 }}>#</th>
              <th style={{ minWidth: 180 }}>Description</th>
              <th style={{ width: 70 }}>Unit</th>
              <th style={{ width: 70 }}>Qty</th>
              <th style={{ width: 100 }}>Supply Rate</th>
              {!isSolar && <th style={{ width: 100 }}>Install Rate</th>}
              <th style={{ width: 80 }}>GST %</th>
              <th style={{ width: 100, textAlign: 'right' }}>Basic Amt</th>
              {isSolar && <th style={{ width: 100, textAlign: 'right' }}>Amt with GST</th>}
              <th style={{ width: 70 }}></th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr><td colSpan={colCount} style={{ textAlign: 'center', color: '#888' }}>No items. Click + Add Row.</td></tr>
            ) : items.map((item, idx) => {
              const rowType = item.rowType || 'item';
              const isText = rowType === 'heading' || rowType === 'spec';
              if (rowType === 'item') number += 1;
              const supplyAmt = (item.qty || 0) * (item.supplyRate || 0);
              const installAmt = (item.qty || 0) * (item.installationRate || 0);
              const basicAmt = isSolar ? supplyAmt : supplyAmt + installAmt;
              const gstPct = item.gstPercent != null ? item.gstPercent : 18;
              const amtWithGst = Math.round(basicAmt * (1 + gstPct / 100));
              const buttons = (
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="btn sec sm" onClick={() => move(idx, -1)} title="Move up">↑</button>{' '}
                  <button type="button" className="btn sec sm" onClick={() => move(idx, 1)} title="Move down">↓</button>{' '}
                  <button type="button" className="btn danger sm" onClick={() => removeRow(idx)} title="Remove">&times;</button>
                </td>
              );

              if (isText) {
                return (
                  <tr key={idx} style={rowType === 'heading' ? { background: '#f4f6fa' } : undefined}>
                    <td style={{ color: '#888', fontSize: 11 }}>{ROW_LABEL[rowType]}</td>
                    <td colSpan={colCount - 2}>
                      {rowType === 'heading' ? (
                        <input
                          value={item.description || ''}
                          onChange={e => setItemField(idx, 'description', e.target.value)}
                          placeholder="e.g. OUTDOOR UNITS"
                          style={{ width: '100%', fontWeight: 700 }}
                        />
                      ) : (
                        <textarea
                          rows={3}
                          value={item.description || ''}
                          onChange={e => setItemField(idx, 'description', e.target.value)}
                          placeholder="Specification text — printed across the table with no price"
                          style={{ width: '100%' }}
                        />
                      )}
                    </td>
                    {buttons}
                  </tr>
                );
              }

              return (
                <tr key={idx}>
                  <td>{rowType === 'item' ? number : <span style={{ color: '#888', fontSize: 11 }}>{ROW_LABEL.sub}</span>}</td>
                  <td>
                    <ItemAutocomplete
                      value={item.description}
                      onChange={val => setItemField(idx, 'description', val)}
                      onAutocomplete={onAutocomplete}
                      rates={item.knownRates}
                      isSolar={isSolar}
                      onPick={(picked) => applyPicked(idx, picked)}
                    />
                  </td>
                  <td><input value={item.unit || ''} onChange={e => setItemField(idx, 'unit', e.target.value)} style={{ width: 60 }} /></td>
                  <td><AmountInput value={item.qty} onChange={v => setItemField(idx, 'qty', v === '' ? 0 : v)} style={{ width: 60 }} ariaLabel="Quantity" /></td>
                  <td><AmountInput value={item.supplyRate} onChange={v => setItemField(idx, 'supplyRate', v === '' ? 0 : v)} style={{ width: 90 }} ariaLabel="Supply rate" /></td>
                  {!isSolar && <td><AmountInput value={item.installationRate} onChange={v => setItemField(idx, 'installationRate', v === '' ? 0 : v)} style={{ width: 90 }} ariaLabel="Installation rate" /></td>}
                  <td>
                    <GstSelect
                      value={item.gstPercent}
                      onChange={v => setItemField(idx, 'gstPercent', v)}
                      blankValue={null}
                      blankLabel={isSolar ? '18% (default)' : "Quotation's %"}
                      style={{ width: 110 }}
                      ariaLabel="GST % for this item"
                      title={isSolar ? 'GST % for this item — blank means the 18% default' : "GST % for this item — blank uses the quotation's GST %"}
                    />
                  </td>
                  <td style={{ textAlign: 'right' }}>{money(basicAmt)}</td>
                  {isSolar && <td style={{ textAlign: 'right' }}>{money(amtWithGst)}</td>}
                  {buttons}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
