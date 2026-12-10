'use strict';

/**
 * Quotation PDF.
 *
 * Owner decision, 22 Oct 2026: the "Print / Save as PDF" button used to open
 * a pop-up window, which the Android app's web view blocks, so nothing
 * happened. The quotation is now rendered server-side as a real PDF.
 *
 * The layout reproduces the company's own quotation workbooks
 * (C:\Quotation — "AC Offer - Split/Ducted/VRF.xlsx", "Solar Offer 5kw.xlsx"),
 * which the owner supplied as the target format:
 *
 *   Page 1  letterhead · SUMMARY band · Quote To / Subject / intro /
 *           System · Benefits of System · Capacity · "Yours truly" block
 *           with Design By and System Approved By
 *   Page 2  letterhead · SUPPLY & INSTALLATION OF <division> SYSTEM band ·
 *           priced table (Section A/B with Supply + Installation columns, or
 *           Solar's flat per-item-GST table) · yellow TOTAL rows · green
 *           GRAND TOTAL WITH GST · "Yours truly" block
 *   Page 3  letterhead · COMMERCIAL TERMS AND CONDITIONS · BANK DETAILS ·
 *           EXCLUDED WORKS (light-green band headings)
 *
 * Every page is drawn inside a single outer box, as in the workbooks.
 * All company text (name, subtitle, tagline, address, bank, authorised
 * person, logo) comes from Company Profile — nothing is hardcoded to one
 * tenant.
 *
 * Same engine as serviceReportPdf.js: pdfkit, with the bundled DejaVu Sans
 * (assets/fonts) because the PDF standard fonts have no rupee glyph. Pure
 * function of its inputs -- no database access here.
 */

const path = require('path');
const PDFDocument = require('pdfkit');
const { getFixedPages, getSharedPages, OWNER_EDITABLE_FIELDS } = require('./quotationPresets');
const { kindAttn } = require('./kindAttn');

/*
 * Fonts, chosen to match the company's own quotation workbooks (owner
 * request, 22 Oct 2026). These apply to the quotation PDF only — the app's
 * own screens and the Service Report PDF are untouched.
 *
 *   workbook                     here                       why
 *   Bookman Old Style Bold   ->  TeX Gyre Bonum Bold        the free Bookman
 *   Calibri                  ->  Carlito                    metric-compatible with Calibri
 *   Times New Roman Bold     ->  Liberation Serif Bold      metric-compatible with Times New Roman
 *
 * All three are free to embed and redistribute (GUST Font License and SIL
 * OFL; see the LICENSE files beside them). Carlito carries the rupee glyph,
 * which the PDF standard fonts do not.
 */
const FONT_DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');
const FONT_REGULAR = path.join(FONT_DIR, 'Carlito-Regular.ttf');
const FONT_BOLD = path.join(FONT_DIR, 'Carlito-Bold.ttf');
const FONT_HEAD = path.join(FONT_DIR, 'texgyrebonum-bold.otf');
const FONT_SERIF_BOLD = path.join(FONT_DIR, 'LiberationSerif-Bold.ttf');
const FONT_SERIF_BOLD_ITALIC = path.join(FONT_DIR, 'LiberationSerif-BoldItalic.ttf');

// Colours taken from the workbooks themselves.
const C = {
  navy: '#002060', // letterhead name / tagline
  ink: '#000000',
  muted: '#444444',
  rule: '#000000',
  yellow: '#ffff00', // TOTAL rows
  green: '#92d050', // GRAND TOTAL WITH GST
  bandGreen: '#ccffcc', // COMMERCIAL TERMS / BANK DETAILS / EXCLUDED WORKS
  brand: '#c00000', // the trading name where it appears in running text
};

/** Decode a `data:image/png|jpeg;base64,...` URI to a Buffer; anything else -> null. */
function imageBuffer(dataUri) {
  if (typeof dataUri !== 'string') return null;
  const m = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUri.trim());
  if (!m) return null;
  try {
    const buf = Buffer.from(m[2], 'base64');
    return buf.length ? buf : null;
  } catch {
    return null;
  }
}

function fmtDate(d) {
  const dt = d ? new Date(d) : null;
  if (!dt || Number.isNaN(dt.getTime())) return '';
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${dt.getFullYear()}`;
}

/** Plain number with Indian grouping, as the workbooks print it. */
function num(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function money(n) {
  return `₹ ${num(n)}`;
}

function hasText(v) {
  return v !== undefined && v !== null && String(v).trim() !== '';
}

function str(v) {
  return v === undefined || v === null ? '' : String(v);
}

/**
 * @param {object} p
 * @param {object} p.company    Company document (displayName/name, subtitle, tagline, address,
 *                              city, phone, email, website, gstNumber, logoBase64,
 *                              bankDetails, authorizedPerson)
 * @param {object} p.quotation  Quotation document
 * @returns {Promise<Buffer>}
 */
/**
 * The discount rows that go under the basic total.
 *
 * Owner request (3 Dec 2026): "the discount line will only be seen in the
 * quotation if i have filled the discount, if not filled nothing related
 * to discount will be seen in the quotation pdf." Returning an empty list
 * is what makes that true, and it is a plain function so the rule can be
 * tested rather than guessed at from a compressed PDF.
 *
 * Returns [] when no discount was given, otherwise two
 * { label, value } rows in the order they are printed.
 */
function discountRows(quotation) {
  const q = quotation || {};
  const discount = Math.max(0, Math.round(Number(q.discountAmount) || 0));
  if (discount <= 0) return [];
  const after = q.taxableAmount != null
    ? Number(q.taxableAmount)
    : (Number(q.subtotal) || 0) - discount;
  return [
    { label: 'LESS: DISCOUNT', value: `- ${num(discount)}` },
    { label: 'TOTAL AFTER DISCOUNT', value: num(after) },
  ];
}

function buildQuotationPdf({ company, quotation }) {
  return new Promise((resolve, reject) => {
    const co = company || {};
    const stored = quotation || {};

    /*
     * THE FIXED PAGES (owner decision, 30 Oct 2026).
     *
     * Page 1 and the last page are the company's standing letter and
     * standing commercial terms, and they belong to the OFFER TYPE. They are
     * taken from quotationPresets here — overriding whatever copies were
     * stored on the quotation — so two Ducted offers cannot read
     * differently, and nobody can blank the terms by clearing a field.
     *
     * A quotation with no offer type (started from blank, or made before
     * offer types existed) keeps rendering from its own stored fields: the
     * lock changes what new quotations say, never what an old one said.
     *
     * `capacity`, the customer and the priced rows are untouched — those are
     * the parts that genuinely differ per job.
     */
    const locked = getFixedPages(stored.offerType);
    /*
     * No offer type — a quotation started from blank, or made before offer
     * types existed. It keeps everything it carries; the standing wording
     * every workbook shares fills only what it leaves blank, so page 1 is a
     * letter rather than a name and a signature. Payment terms are never
     * supplied this way: the split differs per offer type.
     */
    const isBlank = (v) => v === undefined || v === null || v === ''
      || (Array.isArray(v) && v.filter((x) => String(x || '').trim()).length === 0);
    const applyLocked = (base, fixed) => {
      const out = { ...base, ...fixed };
      for (const key of OWNER_EDITABLE_FIELDS) {
        if (!isBlank(base[key])) out[key] = base[key];
      }
      return out;
    };
    const fillBlanks = (base, extra) => {
      const out = { ...base };
      for (const [k, v] of Object.entries(extra)) {
        const cur = out[k];
        const empty = cur === undefined || cur === null || cur === ''
          || (Array.isArray(cur) && cur.filter((x) => String(x || '').trim()).length === 0);
        if (empty) out[k] = v;
      }
      return out;
    };
    /*
     * Owner request (19 Nov 2026): the system line and the commercial terms
     * — offer validity, delivery, the final-billing note and the excluded
     * works — are editable again. The offer type still supplies them, so a
     * quotation nobody touched reads exactly as it did; but where this
     * quotation carries something of its own, that is what prints. A field
     * left blank falls back to the standard wording, so clearing one still
     * cannot empty the terms page.
     */
    const q = locked ? applyLocked(stored, locked) : fillBlanks(stored, getSharedPages());
    const isSolar = q.division === 'Solar';
    const eqItems = Array.isArray(q.equipmentItems) ? q.equipmentItems : [];
    const accItems = Array.isArray(q.accessoriesItems) ? q.accessoriesItems : [];
    const allItems = [...eqItems, ...accItems];
    const ref = str(q.quotationNumber);
    const coName = str(co.displayName || co.name).toUpperCase();
    const person = co.authorizedPerson || {};
    const gstPct = q.gstPercent === null || q.gstPercent === undefined ? 18 : q.gstPercent;
    // Owner request (22 Oct 2026): GST may be set per item on the high side.
    // When it is, the table gains a GST % column and the section totals come
    // from the stored per-section GST rather than one flat percentage.
    const priced = (arr) => (Array.isArray(arr) ? arr : []).filter((i) => {
      const t = str(i.rowType || 'item');
      return t !== 'heading' && t !== 'spec';
    });
    const perItemGst = [...priced(eqItems), ...priced(accItems)].some((i) => i.gstPercent !== null && i.gstPercent !== undefined);
    const sectionWithGst = (sectionTotal, storedGst) => (
      perItemGst && storedGst !== undefined && storedGst !== null
        ? (sectionTotal || 0) + storedGst
        : Math.round((sectionTotal || 0) * (1 + gstPct / 100))
    );
    const gstLabel = perItemGst ? 'with GST' : `with ${gstPct}% GST`;

    const doc = new PDFDocument({
      size: 'A4',
      bufferPages: true,
      margins: { top: 34, bottom: 44, left: 34, right: 34 },
      info: { Title: `Quotation ${ref}`, Author: coName, Subject: 'Quotation' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('R', FONT_REGULAR);   // body
    doc.registerFont('B', FONT_BOLD);      // body, bold
    doc.registerFont('H', FONT_HEAD);      // letterhead name and subtitle
    doc.registerFont('S', FONT_SERIF_BOLD);        // address block
    doc.registerFont('SI', FONT_SERIF_BOLD_ITALIC); // tagline

    /*
     * The signature and the stamp on the "Yours truly" block.
     *
     * Owner, 8 Dec 2026: "use 165*57 for both stamp and signature." They
     * were 110 x 38. Each image is FITTED into this box, so it keeps its
     * own shape -- the two sit side by side with a 16pt gap, and the row
     * below them (the name and the mobile number) is pushed down by the
     * height rather than being overlapped.
     *
     * Owner, 10 Dec 2026: "the stamp and sign is still small." 165 x 57
     * was not small by itself -- the shape of his image was the problem,
     * and it is worth writing down because the next person to touch this
     * will measure the wrong thing.
     *
     * What is uploaded is ONE scan holding the round stamp and the
     * signature across it, 1.22 times wider than it is tall. Fitted into
     * 165 x 57 the HEIGHT binds, so the whole thing drew 20mm wide; and
     * the circle is only about 60% of that width, the rest being the
     * signature trailing off to the right. So the stamp printed about
     * 13mm across, roughly a third of the real rubber stamp.
     *
     * 261 x 90 is his choice from the three sizes rendered from his own
     * image: it prints the stamp at 20mm. The ratio is kept at 2.9 so
     * the height still binds -- widening alone would do nothing at all
     * for an image of this shape.
     */
    const SIG_W = 261;
    const SIG_H = 90;
    const SIG_GAP = 16;
    const SIG_ROW = SIG_H + 4;             // image height plus breathing room
    const SIG_BLOCK = 50 + SIG_ROW + 2;    // the whole block, images included

    const L = doc.page.margins.left;
    const W = doc.page.width - L - doc.page.margins.right;
    const RIGHT = L + W;
    const pageBottom = () => doc.page.height - doc.page.margins.bottom;
    // Where the outer box of the current page starts, so it can be closed off.
    let boxTop = doc.page.margins.top;

    function line(x1, y1, x2, y2, width = 0.8) {
      doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(width).strokeColor(C.rule).stroke();
    }

    /* ---------- Letterhead, drawn at the top of every page ---------- */
    function letterhead() {
      boxTop = doc.page.margins.top;
      const top = boxTop;
      const splitX = L + W * 0.52;
      const logo = imageBuffer(co.logoBase64);

      // Name block, right half.
      doc.font('H').fontSize(13.5).fillColor(C.navy)
        .text(coName, splitX, top + 9, { width: RIGHT - splitX, align: 'center' });
      if (hasText(co.subtitle)) {
        doc.font('H').fontSize(11).fillColor(C.navy)
          .text(str(co.subtitle), splitX, top + 32, { width: RIGHT - splitX, align: 'center' });
      }

      // Logo, left half.
      if (logo) {
        try {
          doc.image(logo, L + 14, top + 8, { fit: [splitX - L - 28, 44] });
        } catch { /* unreadable logo: the letterhead still prints */ }
      }

      const bandY = top + 56;
      line(L, bandY, RIGHT, bandY);

      // Tagline (left) + address and date (right).
      const addrLines = [
        [co.address, co.city].filter(hasText).join(', '),
        str(co.email),
        str(co.website),
      ].filter(hasText);
      if (hasText(co.gstNumber)) addrLines.push(`GSTIN: ${str(co.gstNumber)}`);

      let ry = bandY + 5;
      doc.font('S').fontSize(9).fillColor(C.ink);
      addrLines.forEach((l) => {
        doc.text(l, splitX + 4, ry, { width: RIGHT - splitX - 8, align: 'center' });
        ry = doc.y + 1;
      });
      doc.font('S').fontSize(9).fillColor(C.ink)
        .text(fmtDate(q.date), splitX + 4, ry + 1, { width: RIGHT - splitX - 8, align: 'center' });
      const rightBottom = doc.y + 4;

      if (hasText(co.tagline)) {
        doc.font('SI').fontSize(9.5).fillColor(C.navy)
          .text(`"${str(co.tagline).replace(/^"|"$/g, '')}"`, L + 6, bandY + 8, { width: splitX - L - 12, align: 'center' });
      }

      const headBottom = Math.max(rightBottom, bandY + 30);
      line(splitX, bandY, splitX, headBottom);
      line(L, headBottom, RIGHT, headBottom);
      doc.y = headBottom;
    }

    /**
     * Closes the outer box on the page that is finishing.
     *
     * Owner request (30 Oct 2026): the box runs to the foot of the page, not
     * to the last line of text. In the workbooks the frame is the page, and
     * stopping it where the content happens to end left page 1 looking like
     * a half-finished letter.
     */
    function closeBox() {
      const bottom = pageBottom();
      line(L, boxTop, L, bottom);
      line(RIGHT, boxTop, RIGHT, bottom);
      line(L, boxTop, RIGHT, boxTop);
      line(L, bottom, RIGHT, bottom);
    }

    function newPage() {
      closeBox();
      doc.addPage();
      letterhead();
    }

    /*
     * The covering letter's vertical rhythm (owner request, 30 Oct 2026).
     * Page 1 carries little text and a lot of page, so its blocks are set
     * further apart than the dense pricing and terms pages. The sheet does
     * the same thing with tall empty rows between each section.
     */
    const COVER_GAP = 18;

    const room = (h) => doc.y + h <= pageBottom() - 6;
    function ensure(h) {
      if (!room(h)) newPage();
    }

    /** Centred, bordered band — SUMMARY, SUPPLY & INSTALLATION … */
    function titleBand(title) {
      ensure(22);
      const y = doc.y;
      doc.font('B').fontSize(9).fillColor(C.ink)
        .text(String(title).toUpperCase(), L + 4, y + 4.5, { width: W - 8, align: 'center' });
      const h = 17;
      line(L, y + h, RIGHT, y + h);
      doc.y = y + h;
    }

    /** Left-aligned light-green band — COMMERCIAL TERMS AND CONDITIONS. … */
    function greenBand(title) {
      ensure(24);
      const y = doc.y + 6;
      const h = 15;
      doc.rect(L, y, W, h).fillColor(C.bandGreen).fill();
      line(L, y, RIGHT, y);
      line(L, y + h, RIGHT, y + h);
      doc.font('B').fontSize(9).fillColor(C.ink).text(String(title), L + 5, y + 3.5, { width: W - 10 });
      doc.y = y + h + 6;
    }

    /** "Label -   value" line, as the workbook's Quote To / Subject rows. */
    function labelled(label, value, { gap = 78, bold = false, size = 9.5 } = {}) {
      const v = str(value);
      const h = Math.max(13, doc.font('R').fontSize(size).heightOfString(v, { width: W - gap - 16 }) + 3);
      ensure(h + 4);
      const y = doc.y + 2;
      doc.font('B').fontSize(size).fillColor(C.ink).text(label, L + 8, y, { width: gap });
      doc.font(bold ? 'B' : 'R').fontSize(size).fillColor(C.ink).text(v, L + 8 + gap, y, { width: W - gap - 16 });
      doc.y = y + h;
    }

    /**
     * Free paragraph inside the box.
     *
     * `emphasise` picks one word out of the running text in bold red — the
     * trading name in the opening paragraph (owner request, 30 Oct 2026).
     * Drawn as a run of `continued` pieces so the words keep flowing and
     * wrapping as one paragraph; the height is measured from the plain text,
     * which wraps identically because only the colour and weight change.
     */
    function paragraph(value, { size = 9, bold = false, gapBefore = 6, emphasise = '' } = {}) {
      const v = str(value).trim();
      if (!v) return;
      const h = doc.font(bold ? 'B' : 'R').fontSize(size).heightOfString(v, { width: W - 16 });
      ensure(h + gapBefore + 4);
      const y = doc.y + gapBefore;

      const mark = str(emphasise).trim();
      if (!mark || !v.includes(mark)) {
        doc.font(bold ? 'B' : 'R').fontSize(size).fillColor(C.ink).text(v, L + 8, y, { width: W - 16 });
        doc.y = y + h + 2;
        return;
      }

      /*
       * One run chain PER LINE. A chain cannot cross an explicit newline:
       * pdfkit lays the next run out from the wrong place and the words
       * print on top of each other. The opening paragraph is two paragraphs
       * in one cell of the sheet, so this matters.
       */
      let cy = y;
      v.split('\n').forEach((ln) => {
        if (ln.trim() === '') { cy += size * 0.8; return; }
        const lh = doc.font(bold ? 'B' : 'R').fontSize(size).heightOfString(ln, { width: W - 16 });
        const runs = ln.split(mark)
          .flatMap((part, i) => (i === 0 ? [{ t: part }] : [{ t: mark, on: true }, { t: part }]))
          .filter((pc) => pc.t !== '');
        if (runs.length <= 1) {
          doc.font(bold ? 'B' : 'R').fontSize(size).fillColor(C.ink).text(ln, L + 8, cy, { width: W - 16 });
        } else {
          // Only the first run may carry x and y; a later run with
          // coordinates starts a new block instead of continuing the line.
          runs.forEach((pc, i) => {
            doc.font(pc.on || bold ? 'B' : 'R').fontSize(size).fillColor(pc.on ? C.brand : C.ink);
            const opts = { width: W - 16, continued: i < runs.length - 1 };
            if (i === 0) doc.text(pc.t, L + 8, cy, opts);
            else doc.text(pc.t, opts);
          });
        }
        cy += lh;
      });
      doc.fillColor(C.ink);
      doc.y = Math.max(y + h, cy) + 2;
    }

    /** "Yours truly / For <company> / signature / name / Mob:" block. */
    function signatureBlock({ withApprovals = false, atBottom = false } = {}) {
      const sig = imageBuffer(person.signatureBase64);
      const stamp = imageBuffer(person.stampBase64);
      const needed = 50 + (sig || stamp ? SIG_BLOCK - 50 : 0);
      ensure(needed);
      /*
       * Owner request (30 Oct 2026): on the covering letter this block sits
       * at the foot of the page, where the workbook puts it (its rows 38-44
       * of 44), instead of tucking up under the last line. Only ever pushed
       * DOWN — if the content already reaches that far the block stays
       * where it is.
       */
      if (atBottom) {
        const target = pageBottom() - needed - 10;
        if (target > doc.y) doc.y = target;
      }
      let y = doc.y + 10;
      doc.font('R').fontSize(9).fillColor(C.ink).text('Yours truly,', L + 8, y, { width: W * 0.5 });
      y = doc.y + 1;
      doc.font('B').fontSize(9.5).fillColor(C.ink).text(`For ${coName}`, L + 8, y, { width: W * 0.5 });
      if (withApprovals) {
        doc.font('B').fontSize(9).fillColor(C.ink)
          .text(`Design By - ${str(q.designBy)}`, L + W * 0.42, y, { width: W * 0.26 })
          .text(`System Approved By - ${str(q.systemApprovedBy)}`, L + W * 0.68, y, { width: W * 0.3 - 8 });
      }
      y = doc.y + 3;
      if (sig || stamp) {
        if (sig) {
          try { doc.image(sig, L + 8, y, { fit: [SIG_W, SIG_H] }); } catch { /* skip unreadable image */ }
        }
        if (stamp) {
          /* To the right of the signature's box, not on top of it: at the
             old 110 the two boxes were 132 apart, which no longer clears a
             165-wide signature. */
          try { doc.image(stamp, L + 8 + SIG_W + SIG_GAP, y, { fit: [SIG_W, SIG_H] }); } catch { /* skip unreadable image */ }
        }
        y += SIG_ROW;
      }
      if (hasText(person.name)) {
        doc.font('R').fontSize(9).fillColor(C.ink).text(str(person.name), L + 8, y, { width: W * 0.5 });
        y = doc.y;
      }
      const mob = str(person.contactPhone || co.phone);
      if (mob) {
        doc.font('R').fontSize(9).fillColor(C.ink).text(`Mob: ${mob}`, L + 8, y, { width: W * 0.5 });
        y = doc.y;
      }
      doc.y = y + 4;
    }

    /**
     * The priced table. `cols` = [{ title, sub, width, align }].
     * `rows` = { cells, bold, fill, mergeFrom } — `mergeFrom` draws cells from
     * that index onward as one wide cell, which is how the workbook's TOTAL
     * rows span the amount columns.
     */
    function itemTable(cols, rows, twoRowHeader) {
      const totalW = cols.reduce((s, c) => s + c.width, 0);
      const widths = cols.map((c) => (c.width / totalW) * W);
      const xs = [];
      let acc = L;
      widths.forEach((w) => { xs.push(acc); acc += w; });

      function drawHeader() {
        const h = twoRowHeader ? 28 : 23; // 23 leaves room for a two-line head such as "Amount with GST"
        ensure(h + 14);
        const y = doc.y;
        const mid = y + 14;
        doc.font('B').fontSize(7.5).fillColor(C.ink);
        cols.forEach((c, i) => {
          if (twoRowHeader && c.sub) {
            // Group title spans this column and the next; the two sub-heads
            // sit under it, so the divider between them starts at `mid`.
            if (c.groupStart) {
              doc.text(c.group, xs[i], y + 4, { width: widths[i] + widths[i + 1], align: 'center' });
              line(xs[i], y, xs[i], y + h);
            } else {
              line(xs[i], mid, xs[i], y + h);
            }
            doc.text(c.sub, xs[i], mid + 3, { width: widths[i], align: 'center' });
          } else {
            // Ungrouped heads are full-height cells, so no divider crosses them.
            doc.text(c.title, xs[i], y + (twoRowHeader ? h / 2 - 4 : 4), { width: widths[i], align: 'center' });
            line(xs[i], y, xs[i], y + h);
          }
        });
        line(RIGHT, y, RIGHT, y + h);
        line(L, y, RIGHT, y);
        line(L, y + h, RIGHT, y + h);
        if (twoRowHeader) {
          // The divider runs under the group titles only — never across a
          // full-height head such as "GST %" that sits after them.
          const firstGrouped = cols.findIndex((c) => c.sub);
          let lastGrouped = -1;
          cols.forEach((c, i) => { if (c.sub) lastGrouped = i; });
          if (firstGrouped >= 0) {
            const endX = lastGrouped + 1 < cols.length ? xs[lastGrouped + 1] : RIGHT;
            line(xs[firstGrouped], mid, endX, mid);
          }
        }
        doc.y = y + h;
      }

      drawHeader();
      rows.forEach((row) => {
        const from = Number.isInteger(row.mergeFrom) ? row.mergeFrom : null;
        const f = row.bold ? 'B' : 'R';
        // A heading or specification row runs the width of the description
        // column and everything to its right, with no inner dividers.
        const wide = row.wide ? { x: xs[1], w: RIGHT - xs[1] } : null;
        let h = 0;
        if (wide) {
          h = doc.font(f).fontSize(8).heightOfString(str(row.cells[1]), { width: wide.w - 8 });
        } else {
          row.cells.forEach((cell, i) => {
            if (from !== null && i > from) return;
            const w = from !== null && i === from ? RIGHT - xs[i] : widths[i];
            const ch = doc.font(f).fontSize(8).heightOfString(str(cell), { width: w - 8 });
            if (ch > h) h = ch;
          });
        }
        h = Math.max(h + 7, 16);
        if (!room(h)) { newPage(); drawHeader(); }
        const y = doc.y;
        if (row.fill) doc.rect(L, y, W, h).fillColor(row.fill).fill();
        if (wide) {
          doc.font(f).fontSize(8).fillColor(C.ink)
            .text(str(row.cells[0]), xs[0] + 4, y + 4, { width: widths[0] - 8, align: 'center' });
          doc.font(f).fontSize(8).fillColor(C.ink)
            .text(str(row.cells[1]), wide.x + 4, y + 4, { width: wide.w - 8 });
          line(xs[0], y, xs[0], y + h);
          line(xs[1], y, xs[1], y + h);
        } else {
          row.cells.forEach((cell, i) => {
            if (from !== null && i > from) return;
            const w = from !== null && i === from ? RIGHT - xs[i] : widths[i];
            doc.font(f).fontSize(8).fillColor(C.ink)
              .text(str(cell), xs[i] + 4, y + 4, { width: w - 8, align: cols[i].align || 'left' });
            line(xs[i], y, xs[i], y + h);
          });
        }
        line(RIGHT, y, RIGHT, y + h);
        line(L, y + h, RIGHT, y + h);
        doc.y = y + h;
      });
    }

    /* ================= PAGE 1 — SUMMARY ================= */
    letterhead();
    titleBand('Summary');

    /*
     * THE COVERING LETTER IS LAID OUT, NOT POURED (owner request, 30 Oct 2026).
     *
     * This page carries little text and a whole sheet of paper. Drawn
     * top-down with fixed gaps it ended a third of the way down and left
     * the rest blank, which reads as an unfinished letter rather than a
     * company's standard cover.
     *
     * So the blocks are collected first, measured, and only then drawn: the
     * space left over between the title band and the signature is shared out
     * between them. A Split offer with three lines and a Solar offer with
     * twenty both fill the page, and neither needs a hand-tuned constant.
     *
     * `tight` marks a block that belongs to the one above it — an address
     * under a name, the figures under their heading. Those keep their small
     * gap and never take a share.
     */
    const cover = [];
    const coverLabel = (label, value, opts = {}) => {
      if (!hasText(value) && !opts.always) return;
      cover.push({ kind: 'labelled', label, value, opts });
    };
    const coverPara = (value, opts = {}) => {
      if (!hasText(value)) return;
      cover.push({ kind: 'para', value, opts });
    };

    coverLabel('Quote To -', q.customerName, { always: true });
    // Owner request (17 Nov 2026): WHO at the client this offer is for,
    // picked from the people on their record. It sits immediately under the
    // company's name, which is where the trade writes it, and is simply not
    // printed on a quotation where nobody was picked — every older document
    // reads exactly as it did.
    const attn = kindAttn(q.contactName, q.contactDesignation);
    coverPara(attn ? `Kind Attn: ${attn}` : '', { tight: true, size: 9 });
    coverPara(q.customerAddress, { tight: true });
    const custLine = [
      hasText(q.customerPhone) ? `Phone: ${str(q.customerPhone)}` : '',
      hasText(q.customerEmail) ? `Email: ${str(q.customerEmail)}` : '',
      hasText(q.customerGst) ? `GST: ${str(q.customerGst)}` : '',
    ].filter(Boolean).join('   ');
    coverPara(custLine, { tight: true, size: 8.5 });

    // The Solar sheet writes the size on the Subject and System lines.
    const sizeSuffix = isSolar && Number(q.solarKw) > 0 ? `  ${Number(q.solarKw)} KW` : '';
    coverLabel('Subject -', hasText(q.subject) ? str(q.subject) + sizeSuffix : '');

    /*
     * The opening paragraph names the company by its TRADING name, not its
     * legal one (owner request, 30 Oct 2026): "Powertech is ready to
     * fulfill…", not "MEP Powertech Pvt. Ltd. is ready to…". The legal name
     * belongs on the letterhead.
     *
     * Company Profile's brandName when it is set; otherwise the display name
     * with its legal suffix trimmed, which gives a sensible answer for a
     * company that has never filled the field in. Suffixes are only ever
     * REMOVED — no word is invented.
     */
    const brand = str(co.brandName).trim()
      || str(co.displayName || co.name)
        .replace(/[\s,.]*\b(p(?:vt|rivate)?\.?\s*l(?:td|imited)\.?|ltd\.?|limited|llp|inc\.?|corp\.?|co\.?)\s*\.?$/i, '')
        .trim()
      || str(co.displayName || co.name);

    const summary = str(q.summaryText).replace(/\{\{brand\}\}/g, brand);
    coverPara(summary, { emphasise: brand });
    coverPara(q.siteDescription);

    if (hasText(q.technicalDescription) || hasText(q.system) || hasText(q.capacity) || hasText(q.benefitsOfSystem)) {
      coverPara('As per the site conditions and design parameters we have arrived at the following engineering -');
    }
    coverLabel('System -', hasText(q.system) ? str(q.system) + sizeSuffix : '');
    coverLabel('Benefits of System -', q.benefitsOfSystem, { gap: 110 });
    coverLabel('Capacity -', q.capacity);

    /*
     * The Solar cover's figures (owner decision, 30 Oct 2026).
     *
     * Every one of these is on the workbook's page 1 and none of them was
     * reaching the PDF. They are computed here from the two stored numbers,
     * using the sheet's own arithmetic:
     *
     *   rooftop area         = kW x 2 x 45           (=E40*2*45)
     *   per month generation = kW x 4 x 30 x tariff  (=E40*4*30*E41)
     *   per year generation  = per month x 12        (=E42*12)
     *   units in a year      = yearly amount / tariff(=E43/13, generalised)
     *   payback period       = grand total / yearly  (=H88/E43)
     *
     * The sheet divides by a literal 13 for the yearly units because 13 is
     * the tariff it was typed with. Dividing by the tariff actually in use
     * gives the same answer there and the right one everywhere else.
     */
    if (isSolar && Number(q.solarKw) > 0) {
      const kw = Number(q.solarKw);
      const tariff = Number(q.solarTariffPerUnit) || 0;
      const area = kw * 2 * 45;
      const perMonth = kw * 4 * 30 * tariff;
      const perYear = perMonth * 12;
      const unitsYear = tariff > 0 ? perYear / tariff : 0;
      const payback = perYear > 0 ? (Number(q.grandTotal) || 0) / perYear : 0;
      const one = (d) => (Math.round(d * 10) / 10).toString();
      // Whole numbers, grouped Indian-style. `num` is for money and carries
      // paise, which an area in square feet and a count of units must not.
      const whole = (d) => Math.round(d).toLocaleString('en-IN');

      coverPara(`A total of ${whole(area)} Sq.ft of area for rooftop installation will be required.`);
      coverPara(`Annual average system generation in the first year will be ${whole(unitsYear)} units.`, { tight: true });
      coverPara([
        `Designed System: ${one(kw)} KW`,
        `MSEDCL Tariff: Rs ${one(tariff)}`,
        `Per month generation: Rs ${whole(perMonth)}`,
        `Generation Amount in a Year: Rs ${whole(perYear)}`,
        `Pay Back Period: ${one(payback)} Years`,
      ].join('\n'));
      coverPara('*Approximate calculations', { tight: true, size: 8.5 });
    }

    coverPara(q.technicalDescription);
    coverPara(q.designApproval);

    /* --- measure, share out the slack, then draw --- */
    const coverSize = (b) => b.opts.size ?? (b.kind === 'labelled' ? 9.5 : 9);
    const coverHeight = (b, scale = 1) => {
      const size = coverSize(b) * scale;
      if (b.kind === 'labelled') {
        const gap = b.opts.gap ?? 78;
        return 2 + Math.max(13, doc.font('R').fontSize(size).heightOfString(str(b.value), { width: W - gap - 16 }) + 3);
      }
      return doc.font('R').fontSize(size).heightOfString(str(b.value).trim(), { width: W - 16 }) + 2;
    };

    const TIGHT = 1;
    const MAX_SHARE = 68;   // beyond this, gaps read as a broken layout
    const sigBlockHeight = imageBuffer(person.signatureBase64) || imageBuffer(person.stampBase64) ? SIG_BLOCK : 50;
    const coverTop = doc.y;
    const coverFloor = pageBottom() - sigBlockHeight - 10;
    const available = coverFloor - coverTop;
    const shares = cover.filter((b, i) => i > 0 && !b.opts.tight).length;
    const naturalAt = (scale) => cover.reduce(
      (sum, b, i) => sum + coverHeight(b, scale) + (i > 0 && b.opts.tight ? TIGHT : 0), 0
    );

    /*
     * Two ways to fill the page, used in this order.
     *
     * Gaps alone cannot do it: a three-line Split cover would need 70pt
     * between every line, which reads as a layout that has come apart. So
     * the type grows first — a short letter set larger is a letter, a short
     * letter set small with chasms between the lines is a mistake — and the
     * gaps then share out whatever is left.
     *
     * The scale never shrinks below 1: a long Solar cover keeps its size and
     * simply uses tighter gaps.
     */
    let coverScale = 1;
    for (const trial of [1.25, 1.18, 1.12, 1.06]) {
      // Leave room for at least a small gap between each block.
      if (naturalAt(trial) + shares * 10 <= available) { coverScale = trial; break; }
    }

    const share = shares > 0
      ? Math.max(8, Math.min(MAX_SHARE, (available - naturalAt(coverScale)) / shares))
      : 0;

    cover.forEach((b, i) => {
      const gapBefore = i === 0 ? 2 : (b.opts.tight ? TIGHT : share);
      const size = coverSize(b) * coverScale;
      if (b.kind === 'labelled') {
        doc.y += gapBefore - 2;
        labelled(b.label, b.value, { ...b.opts, size });
      } else {
        paragraph(b.value, { ...b.opts, size, gapBefore });
      }
    });

    signatureBlock({ withApprovals: true, atBottom: true });

    /* ================= PAGE 2 — PRICING ================= */
    newPage();
    titleBand(`Supply & Installation of ${isSolar ? 'Solar PV' : str(q.division) || ''} System`.replace(/\s+/g, ' '));

    if (isSolar) {
      const rows = allItems.map((item) => {
        const t = str(item.rowType || 'item');
        if (t === 'heading' || t === 'spec') {
          return { cells: ['', str(item.description), '', '', '', '', '', ''], bold: t === 'heading', wide: true };
        }
        const basic = item.supplyAmount || 0;
        const itemGst = item.gstPercent != null ? item.gstPercent : gstPct;
        const withGst = item.amountWithGst || Math.round(basic * (1 + itemGst / 100));
        return {
          cells: [
            item.sNo ? String(item.sNo) : '', str(item.description), str(item.unit), str(item.qty ?? ''),
            num(item.supplyRate), num(basic), `${itemGst}%`, num(withGst),
          ],
        };
      });
      if (!rows.length) rows.push({ cells: ['', 'No items on this quotation.', '', '', '', '', '', ''] });
      rows.push({ cells: ['', 'TOTAL (Basic)', '', '', '', '', num(q.subtotal), ''], bold: true, fill: C.yellow, mergeFrom: 6 });
      /*
       * Owner request (3 Dec 2026): "the discount line will only be seen in
       * the quotation if i have filled the discount, if not filled nothing
       * related to discount will be seen in the quotation pdf." So these two
       * rows exist only when a discount was actually given.
       */
      for (const d of discountRows(q)) {
        rows.push({ cells: ['', d.label, '', '', '', '', d.value, ''], bold: true, fill: C.yellow, mergeFrom: 6 });
      }
      rows.push({ cells: ['', 'GRAND TOTAL WITH GST', '', '', '', '', num(q.grandTotal), ''], bold: true, fill: C.green, mergeFrom: 6 });
      itemTable([
        { title: 'S No', width: 32, align: 'center' },
        { title: 'Description', width: 190 },
        { title: 'Unit', width: 32, align: 'center' },
        { title: 'Qty', width: 30, align: 'center' },
        { title: 'Supply', width: 52, align: 'right' },
        { title: 'Basic Amount', width: 60, align: 'right' },
        { title: 'GST %', width: 32, align: 'right' },
        { title: 'Amount with GST', width: 72, align: 'right' },
      ], rows, false);
    } else {
      const rows = [];
      /**
       * A total row: the label sits in the description column and the value
       * spans the amount columns (and the GST column when there is one), so a
       * total is never printed under a heading it does not belong to.
       */
      const totalRow = (label, value, fill) => {
        const pair = Array.isArray(value);
        const cells = ['', label, '', '', '', '', pair ? value[0] : value, pair ? value[1] : ''];
        if (perItemGst) cells.push('');
        const row = { cells, bold: true };
        if (fill) row.fill = fill;
        if (!pair) row.mergeFrom = 6;
        return row;
      };
      const lineCells = (item) => {
        const t = str(item.rowType || 'item');
        const blanks = perItemGst ? ['', '', '', '', '', '', ''] : ['', '', '', '', '', ''];
        if (t === 'heading') {
          return { cells: ['', str(item.description), ...blanks], bold: true, wide: true };
        }
        if (t === 'spec') {
          return { cells: ['', str(item.description), ...blanks], wide: true };
        }
        const cells = [
          item.sNo ? String(item.sNo) : '', str(item.description), str(item.unit), str(item.qty ?? ''),
          num(item.supplyRate), num(item.installationRate), num(item.supplyAmount), num(item.installationAmount),
        ];
        if (perItemGst) {
          const pct = item.gstPercent !== null && item.gstPercent !== undefined ? Number(item.gstPercent) : gstPct;
          cells.push(`${pct}%`);
        }
        return { cells };
      };
      if (eqItems.length) {
        rows.push({ cells: ['A', 'Equipment', '', '', '', '', '', ''], bold: true });
        eqItems.forEach((item) => rows.push(lineCells(item)));
        /*
         * Owner request (19 Nov 2026): "in Sub total 2 amount is showing
         * don't show two different amount supply or installation show total
         * of both." The sub total is now the one figure — supply plus
         * installation — which is exactly what TOTAL Equipment (Basic)
         * already said, so that row goes rather than printing the same
         * number twice. The per-line supply and installation columns are
         * untouched.
         */
        rows.push(totalRow('Sub Total', num(q.equipmentTotal), C.yellow));
        rows.push(totalRow(`TOTAL Equipment (${gstLabel})`, num(sectionWithGst(q.equipmentTotal, q.equipmentGstAmount)), C.yellow));
      }
      if (accItems.length) {
        rows.push({ cells: ['B', 'Accessories', '', '', '', '', '', ''], bold: true });
        accItems.forEach((item) => rows.push(lineCells(item)));
        rows.push(totalRow('Sub Total', num(q.accessoriesTotal), C.yellow));
        rows.push(totalRow(`TOTAL Accessories (${gstLabel})`, num(sectionWithGst(q.accessoriesTotal, q.accessoriesGstAmount)), C.yellow));
      }
      if (!rows.length) rows.push({ cells: ['', 'No items on this quotation.', '', '', '', '', '', ''] });
      rows.push(totalRow('GRAND TOTAL (BASIC)', num(q.subtotal), C.yellow));
      /* Only when a discount was given -- see discountRows. */
      for (const d of discountRows(q)) rows.push(totalRow(d.label, d.value, C.yellow));
      rows.push(totalRow('GRAND TOTAL WITH GST', num(q.grandTotal), C.green));

      const cols = [
        { title: 'S No', width: 28, align: 'center' },
        { title: 'Description', width: perItemGst ? 150 : 168 },
        { title: 'Unit', width: 30, align: 'center' },
        { title: 'Qty', width: 28, align: 'center' },
        { title: '', sub: 'Supply', group: 'Unit Rate', groupStart: true, width: 54, align: 'right' },
        { title: '', sub: 'Installation', width: 54, align: 'right' },
        { title: '', sub: 'Supply', group: 'Amount', groupStart: true, width: 61, align: 'right' },
        { title: '', sub: 'Installation', width: 61, align: 'right' },
      ];
      if (perItemGst) cols.push({ title: 'GST %', width: 32, align: 'right' });
      itemTable(cols, rows, true);
    }

    signatureBlock();

    /* ================= PAGE 3 — TERMS ================= */
    newPage();
    greenBand('COMMERCIAL TERMS AND CONDITIONS.');

    const termCol = W * 0.45;
    const AMOUNT_W = 118; // wide enough for "₹ 1,35,792.00" on one line
    const termTextW = W - termCol - AMOUNT_W - 14;
    function termRow(label, lines) {
      const body = (Array.isArray(lines) ? lines : [lines]).filter((l) => hasText(l.text ?? l));
      if (!body.length) return;
      let h = 0;
      body.forEach((l) => {
        h += doc.font('R').fontSize(9).heightOfString(str(l.text ?? l), { width: termTextW }) + 2;
      });
      h = Math.max(h + 6, 18);
      ensure(h);
      const y = doc.y;
      doc.font('R').fontSize(9).fillColor(C.ink).text(label, L + 8, y + 3, { width: termCol - 16 });
      let ly = y + 3;
      body.forEach((l) => {
        const t = str(l.text ?? l);
        doc.font('R').fontSize(9).fillColor(C.ink).text(t, L + termCol, ly, { width: termTextW });
        const textBottom = doc.y; // the amount is shorter; the wrapped text sets the row height
        if (l.amount !== undefined && l.amount !== null) {
          doc.font('R').fontSize(9).fillColor(C.ink)
            .text(money(l.amount), RIGHT - AMOUNT_W - 8, ly, { width: AMOUNT_W, align: 'right' });
        }
        ly = textBottom + 2;
      });
      doc.y = Math.max(y + h, ly + 2);
    }

    const terms = Array.isArray(q.paymentTerms) ? q.paymentTerms : [];
    const paymentLines = [{ text: `For order has to be placed on '${coName}'.` }];
    if (terms.length) {
      terms.forEach((t) => {
        const pct = str(t.percentage).replace(/%$/, '').trim();
        const label = [pct ? `${pct}%` : '', str(t.label), hasText(t.triggerEvent) ? str(t.triggerEvent) : '', hasText(t.wording) ? `— ${str(t.wording)}` : '']
          .filter(Boolean).join(' ');
        /*
         * The base a payment line is a percentage OF (owner decision,
         * 30 Oct 2026). The workbooks do not take every instalment from the
         * grand total: Split's high-side line is 100% of the high-side
         * total (=H68) while its low-side lines are 70% and 30% of the
         * low-side total (=H85), and Ducted's single line is the high side
         * alone (=H107). Charging a percentage of the grand total instead
         * quotes the client the wrong money, which is why the term carries
         * the section it belongs to.
         *
         * The base is the section's total WITH GST, as in the sheets.
         * A term with no section still means the grand total.
         */
        const base = t.section === 'Equipment'
          ? sectionWithGst(q.equipmentTotal, q.equipmentGstAmount)
          : t.section === 'Accessories'
            ? sectionWithGst(q.accessoriesTotal, q.accessoriesGstAmount)
            : (Number(q.grandTotal) || 0);
        const amount = pct !== '' && !Number.isNaN(Number(pct))
          ? base * Number(pct) / 100
          : null;
        paymentLines.push({ text: label, amount });
      });
    } else {
      paymentLines.push({ text: '100% Advance along with work order.' });
    }

    termRow('TAXES', [{ text: 'GST as shown' }]);
    termRow('Payment', paymentLines);
    termRow('Offer Validity  :', [{ text: hasText(q.offerValidity) ? str(q.offerValidity) : '30 days' }]);
    if (hasText(q.delivery)) termRow('Delivery', [{ text: str(q.delivery) }]);
    if (hasText(q.notes)) termRow('Final Billing', [{ text: str(q.notes) }]);

    const bank = co.bankDetails || {};
    if (hasText(bank.bankName) || hasText(bank.accountNumber) || hasText(bank.ifscCode)) {
      greenBand('BANK DETAILS.');
      doc.font('R').fontSize(9).fillColor(C.ink);
      [
        `Bank : ${str(bank.bankName)}`,
        `Account Holder Name : ${str(bank.accountHolderName || co.displayName || co.name)}`,
        `Account Number: ${str(bank.accountNumber)}`,
        `IFSC Code : ${str(bank.ifscCode)}`,
        hasText(bank.branch) ? `Branch : ${str(bank.branch)}` : '',
      ].filter(Boolean).forEach((l) => {
        ensure(14);
        doc.font('R').fontSize(9).fillColor(C.ink).text(l, L + 8, doc.y + 1, { width: W - 16 });
      });
      doc.y += 4;
    }

    const excluded = (Array.isArray(q.excludedWorks) ? q.excludedWorks : []).filter(hasText);
    if (excluded.length) {
      greenBand('EXCLUDED WORKS.');
      excluded.forEach((w, i) => {
        const h = doc.font('R').fontSize(9).heightOfString(str(w), { width: W - 110 }) + 6;
        ensure(h);
        const y = doc.y + 2;
        doc.font('R').fontSize(9).fillColor(C.ink).text(String(i + 1), L + 26, y, { width: 16 });
        doc.font('R').fontSize(9).fillColor(C.ink).text(':', L + 56, y, { width: 10 });
        doc.font('R').fontSize(9).fillColor(C.ink).text(str(w), L + 96, y, { width: W - 110 });
        doc.y = y + h - 4;
      });
      doc.y += 4;
    }

    closeBox();

    /* ---------- Footer under the box on every page ---------- */
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing inside the bottom margin must not start a new page
      doc.font('R').fontSize(7).fillColor(C.muted).text(
        `${ref}${ref ? ' · ' : ''}Page ${i + 1} of ${range.count}`,
        L, doc.page.height - savedBottom + 12, { width: W, align: 'center', lineBreak: false }
      );
      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}

module.exports = { buildQuotationPdf, discountRows, imageBuffer };
