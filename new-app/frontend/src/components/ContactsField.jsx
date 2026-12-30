import { useEffect, useId, useRef, useState } from 'react';

/**
 * The people at a client: a name, what they do there, and a number each.
 *
 * Owner request (5 Nov 2026): "while adding new enquiries or client there is
 * only option to add project name and contact no. Need option to add multiple
 * contact numbers with name and designation." A site has a purchase manager,
 * a maintenance in-charge and an owner; the team was keeping the other two in
 * the remark box or losing them altogether.
 *
 * The record's single Phone field is left exactly where it was — it is the
 * main number, the one WhatsApp and the dialler use. This list is everybody
 * else. The server fills a blank main number from the first contact who has
 * one, so a record entered through this list alone is still dialable.
 *
 * `value` is an array of { name, designation, phone }; `onChange` is handed
 * the next array. A row is removed with its own Remove button; a wholly blank
 * row is simply ignored when the form is saved.
 *
 * `people` (optional) are the client's own saved contacts. Owner request
 * (30 Dec 2026): "when i click on add contact in contacts at this site i
 * need to be able to have all the contacts saved in the client and then if
 * i select the contact name and contact number will be filled." Given them,
 * the Name box drops down that client's people -- each with what they do
 * and their number, the same list the Project Name box drops down for
 * clients, and for the same reason: a browser's own autocomplete is easy
 * to miss and shows nothing but the name. Choosing one fills the row.
 * Typing a name nobody saved still works exactly as before -- this
 * suggests, it does not confine.
 */
const MAX_CONTACTS = 10;
const BLANK = { name: '', designation: '', phone: '' };

export default function ContactsField({ value, onChange, label = 'Contacts at this client', people = [] }) {
  const rows = Array.isArray(value) ? value : [];
  const baseId = useId();
  const saved = Array.isArray(people) ? people.filter((p) => p && String(p.name || '').trim()) : [];
  /* Which row's list is open, so two are never open at once. */
  const [openRow, setOpenRow] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    function away(e) { if (box.current && !box.current.contains(e.target)) setOpenRow(null); }
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, []);

  /**
   * A name typed or picked. When it is one of the client's own people, their
   * designation and number come with it -- that is the whole point of the
   * list. Anything else is just a name, left exactly as typed.
   */
  /** A name typed. Only the name changes; picking is what fills a row. */
  function setName(i, v) {
    setOpenRow(i);
    onChange(rows.map((r, n) => (n === i ? { ...r, name: v } : r)));
  }

  /** One of the client's people chosen: their details come with them. */
  function choose(i, person) {
    setOpenRow(null);
    onChange(rows.map((r, n) => (n === i ? {
      ...r,
      name: person.name,
      designation: person.designation || r.designation || '',
      phone: person.phone || '',
    } : r)));
  }

  /** Who is still worth offering for this row, given what is typed in it. */
  function offers(row) {
    const typed = String((row && row.name) || '').trim().toLowerCase();
    const already = new Set(
      rows.map((r) => `${String(r.name || '').trim().toLowerCase()}|${String(r.phone || '').trim()}`)
    );
    return saved.filter((p) => {
      if (typed && !p.name.toLowerCase().includes(typed)) return false;
      // Somebody already on the list is not offered again.
      return !already.has(`${p.name.toLowerCase()}|${p.phone || ''}`);
    });
  }

  function setRow(i, key, v) {
    onChange(rows.map((r, n) => (n === i ? { ...r, [key]: v } : r)));
  }
  function addRow() {
    if (rows.length >= MAX_CONTACTS) return;
    onChange([...rows, { ...BLANK }]);
  }
  function removeRow(i) {
    onChange(rows.filter((_, n) => n !== i));
  }

  return (
    <fieldset className="contacts-field" ref={box}>
      <legend>{label}</legend>
      <p className="muted contacts-hint">
        Name and designation of each person at the site — purchase, maintenance, owner.
        Leave it empty if there is only the one number above.
        {saved.length ? ' Click the Name box to pick one of this client’s people — their number comes with them.' : ''}
      </p>


      {rows.length > 0 && (
        <ul className="contacts-rows">
          {rows.map((r, i) => (
            <li key={i} className="contacts-row">
              <div className="filter-field" style={{ position: 'relative' }}>
                <label htmlFor={`${baseId}-n-${i}`}>Name</label>
                <input
                  id={`${baseId}-n-${i}`}
                  value={r.name || ''}
                  autoComplete="off"
                  onChange={(e) => setName(i, e.target.value)}
                  onFocus={() => saved.length && setOpenRow(i)}
                />
                {openRow === i && offers(r).length > 0 && (
                  <ul
                    className="client-suggestions"
                    style={{
                      position: 'absolute', zIndex: 20, top: '100%', left: 0, right: 0,
                      listStyle: 'none', margin: 0, padding: 4, maxHeight: 240, overflowY: 'auto',
                      background: 'var(--surface, #fff)', border: '1px solid var(--border, #ccd)',
                      borderRadius: 6, boxShadow: '0 6px 18px rgba(0,0,0,.18)',
                    }}
                  >
                    {offers(r).map((person, n) => (
                      <li key={n}>
                        <button
                          type="button"
                          onClick={() => choose(i, person)}
                          style={{
                            display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px',
                            background: 'transparent', border: 'none', cursor: 'pointer', fontSize: 13,
                          }}
                        >
                          <strong>{person.name}</strong>
                          <span style={{ display: 'block', fontSize: 11, opacity: .75 }}>
                            {[person.designation, person.phone].filter(Boolean).join(' · ') || 'no other details yet'}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="filter-field">
                <label htmlFor={`${baseId}-d-${i}`}>Designation</label>
                <input
                  id={`${baseId}-d-${i}`}
                  value={r.designation || ''}
                  onChange={(e) => setRow(i, 'designation', e.target.value)}
                  placeholder="Purchase Manager"
                />
              </div>
              <div className="filter-field">
                <label htmlFor={`${baseId}-p-${i}`}>Phone</label>
                <input
                  id={`${baseId}-p-${i}`}
                  inputMode="tel"
                  value={r.phone || ''}
                  onChange={(e) => setRow(i, 'phone', e.target.value)}
                />
              </div>
              <button type="button" className="btn sec sm contacts-remove" onClick={() => removeRow(i)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <button type="button" className="btn sec sm" onClick={addRow} disabled={rows.length >= MAX_CONTACTS}>
        + Add contact
      </button>
      {rows.length >= MAX_CONTACTS && (
        <span className="muted contacts-hint"> At most {MAX_CONTACTS} contacts.</span>
      )}
    </fieldset>
  );
}

/**
 * How a saved contact list is shown on a detail screen. Kept beside the
 * editor so the two can never drift apart.
 */
export function ContactsList({ contacts }) {
  const rows = (contacts || []).filter((c) => c && (c.name || c.phone));
  if (rows.length === 0) return null;
  return (
    <ul className="contacts-read">
      {rows.map((c, i) => (
        <li key={i}>
          <strong>{c.name}</strong>
          {c.designation ? <span className="muted"> · {c.designation}</span> : null}
          {c.phone ? <> — <a href={`tel:${String(c.phone).replace(/[^\d+]/g, '')}`}>{c.phone}</a></> : null}
        </li>
      ))}
    </ul>
  );
}
