import { useEffect, useState } from 'react';
import { api } from '../api/client';

/**
 * The division picker that sits beside Sort on a register.
 *
 * Owner request (9 Dec 2026), pointing at the Enquiries header: "in sort
 * and division also." Choosing a division meant opening Filters and
 * finding Segment inside it, which is three clicks for the thing he
 * switches most often.
 *
 * It is NOT a second filter. It reads and writes the register's own
 * `segment` filter, so the panel and this control always show the same
 * thing and only one request goes to the server.
 *
 * On an enquiry the division is stored in `segment`, which is one of the
 * company's divisions or the literal "AMC" (enquiryService
 * VALID_SEGMENTS). So the choices are the divisions this company has
 * actually bought, plus AMC -- not the values present in the rows on
 * screen. Taking them from the rows is what the Filters panel does, and
 * it is wrong here: once the list is filtered to HVAC the only row value
 * left is HVAC, and the control could never get you back.
 *
 * A login confined to one division (a Project Manager) is not offered a
 * choice it cannot act on -- the server would return nothing for the
 * other two. It gets no control at all.
 */
export default function SegmentSelect({ value, onChange, scope, includeAmc = true, label = 'Division' }) {
  const [divisions, setDivisions] = useState(null);

  useEffect(() => {
    if (scope) return undefined;           // confined login: nothing to fetch
    let cancelled = false;
    api.get('/api/subscriptions/my-divisions')
      .then((data) => { if (!cancelled) setDivisions(data.divisions || []); })
      /* The endpoint being down must not take the register with it. */
      .catch(() => { if (!cancelled) setDivisions(['HVAC', 'Solar', 'MEP']); })
      .finally(() => { if (!cancelled) setDivisions((d) => d || []); });
    return () => { cancelled = true; };
  }, [scope]);

  if (scope) return null;
  if (divisions === null) return null;     // nothing flickers in while it loads

  const options = includeAmc ? [...divisions, 'AMC'] : divisions;

  return (
    <label className="sort-select seg-select">
      <span className="sort-select-label">{label}</span>
      <select value={value || ''} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">All divisions</option>
        {options.map((d) => <option key={d} value={d}>{d}</option>)}
      </select>
    </label>
  );
}
