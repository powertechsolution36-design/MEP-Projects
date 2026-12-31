'use strict';

/**
 * Delivery Challan PDF.
 *
 * Owner request (31 Dec 2026), in order over one afternoon:
 *   · "create design for DC"           -> a real PDF, like the quotation
 *   · "put proper table"               -> every cell ruled
 *   · "don't need - kind consumable returnable"
 *   · "also need company stamp and sign"
 *   · "don't mention returnable material"
 *   · "no need to put Received the material listed above..."
 *   · and finally, with his own current challan attached: "this is the
 *     format of our current DC match this".
 *
 * So this is NOT a house-style document of my choosing any more. It is the
 * challan his company already issues, reproduced: the centred title, the
 * single outer box, the letterhead panel, the "Delivery Challan For" /
 * "Challan Details" pair, the #/Item name/HSN-SAC/Quantity/Unit table with
 * its Total row, the Terms & Conditions band, and the three-part footer
 * where the company's own stamp and signature sit over "Authorized
 * Signatory". Everything printed comes from Company Profile, the project
 * and the challan's own rows -- nothing is hardcoded to one tenant.
 *
 * One challan number is one document, however many rows were entered on
 * however many days (the PWA always grouped them that way, and the screen
 * still does).
 *
 * Same engine as quotationPdf.js and serviceReportPdf.js: pdfkit with the
 * bundled DejaVu Sans (assets/fonts), because the PDF standard fonts have
 * no rupee glyph.
 *
 * Pure function of its inputs -- no database access here.
 */

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const FONT_REGULAR = path.join(__dirname, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf');
const FONT_BOLD = path.join(__dirname, '..', '..', 'assets', 'fonts', 'DejaVuSans-Bold.ttf');

/*
 * Owner, 31 Dec 2026, looking at a challan with an empty logo slot: "logo
 * from my app." So when Company Profile carries no uploaded logo, the
 * challan prints the app's own mark -- the same file the top bar shows
 * (frontend/public/icons/icon-192.png), kept here as its own copy so the
 * backend never reads across into the frontend's folder at run time.
 *
 * A logo uploaded in Company Profile still wins: that is the company's own
 * mark, and on another company's challan this app's mark would be wrong.
 * Read once, at load, because it never changes between challans.
 */
const APP_LOGO_PATH = path.join(__dirname, '..', '..', 'assets', 'brand', 'app-logo.png');
const APP_LOGO = (() => {
  try {
    const buf = fs.readFileSync(APP_LOGO_PATH);
    return buf.length ? buf : null;
  } catch {
    return null; // not packaged: the challan prints without a mark
  }
})();

/* Read off his own challan: a navy rule, a pale grey band, navy headings. */
const C = {
  border: '#3e4b66',
  band: '#eef1f5',
  head: '#2d3b57',
  text: '#2b3340',
  muted: '#55617a',
};

/* The state a GSTIN belongs to is its first two digits. His current challan
   prints "27-Maharashtra" from exactly that, so this reads it the same way
   rather than asking anybody to type a state in twice. */
const GST_STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland', 14: 'Manipur',
  15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal',
  20: 'Jharkhand', 21: 'Odisha', 22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat',
  26: 'Dadra and Nagar Haveli and Daman and Diu', 27: 'Maharashtra', 29: 'Karnataka',
  30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry',
  35: 'Andaman and Nicobar Islands', 36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh',
};

function stateOfGst(gst) {
  const code = String(gst || '').trim().slice(0, 2);
  const name = GST_STATES[code];
  return name ? `${code}-${name}` : '';
}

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

/** His challan dates read 30/12/2026, so these do. */
function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(dt.getDate())}/${p(dt.getMonth() + 1)}/${dt.getFullYear()}`;
}

function text(v) {
  const s = v === undefined || v === null ? '' : String(v).trim();
  return s;
}

function qty(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return String(Math.round(v * 1000) / 1000);
}

/**
 * The rows of one challan, in the order they were entered. Exported because
 * the service and the tests both group this way, and two groupings that
 * drift apart would print a challan nobody recorded.
 */
function challanRows(project, challanNumber) {
  const all = (project && Array.isArray(project.deliveryChallans)) ? project.deliveryChallans : [];
  return all.filter((d) => String(d.challanNumber) === String(challanNumber));
}

/**
 * @param {object} p
 * @param {object} p.company        Company document (displayName/name, logoBase64, address, city, phone, email, gstNumber, authorizedPerson)
 * @param {object} p.project        Project document (name, customer, salesOrderNumber)
 * @param {string} p.challanNumber
 * @param {object} [p.client]       Client document, when the project has one
 * @param {string} [p.terms]        Terms & Conditions line; defaults to the usual one
 * @returns {Promise<Buffer>}
 */
function buildDeliveryChallanPdf({ company, project, challanNumber, client, terms }) {
  return new Promise((resolve, reject) => {
    const co = company || {};
    const pr = project || {};
    const cl = client || {};
    const person = co.authorizedPerson || {};
    const rows = challanRows(pr, challanNumber);
    const no = String(challanNumber);
    const coName = (co.displayName || co.name || '').toUpperCase();
    /* Rows of one challan can be entered over more than one day. The date on
       the document is the first one -- the day the material went out. */
    const dates = rows.map((d) => (d.date ? new Date(d.date).getTime() : 0)).filter(Boolean).sort((a, b) => a - b);
    const challanDate = dates.length ? new Date(dates[0]) : null;

    const doc = new PDFDocument({
      size: 'A4',
      bufferPages: true,
      margins: { top: 40, bottom: 44, left: 42, right: 42 },
      info: { Title: `Delivery Challan ${no}`, Author: co.displayName || co.name || '', Subject: 'Delivery Challan' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('R', FONT_REGULAR);
    doc.registerFont('B', FONT_BOLD);

    const L = doc.page.margins.left;
    const W = doc.page.width - L - doc.page.margins.right;
    const PAD = 7;
    const bottomLimit = () => doc.page.height - doc.page.margins.bottom;

    /* ---------- drawing helpers: a boxed, ruled sheet ---------- */

    /** One bordered band, optionally filled and split into vertical cells. */
    function band(h, { fill, splits = [] } = {}) {
      const y = doc.y;
      if (fill) doc.rect(L, y, W, h).fillColor(fill).fill();
      doc.lineWidth(0.8).strokeColor(C.border).rect(L, y, W, h).stroke();
      splits.forEach((x) => doc.moveTo(L + x, y).lineTo(L + x, y + h).stroke());
      return y;
    }

    function title() {
      doc.font('B').fontSize(19).fillColor(C.head)
        .text('Delivery Challan', L, doc.y, { width: W, align: 'center' });
      doc.y += 10;
    }

    /* ---------- the letterhead panel ---------- */
    title();
    {
      const logo = imageBuffer(co.logoBase64) || APP_LOGO;
      const inner = L + PAD;
      const textX = logo ? inner + 78 : inner;
      const textW = W - (textX - L) - PAD;
      /* Measured first so the band is exactly as tall as what goes in it. */
      doc.font('B').fontSize(16);
      let h = PAD + doc.heightOfString(coName, { width: textW });
      const addr = [co.address, co.city].filter(Boolean).join(' ');
      doc.font('R').fontSize(9);
      if (addr) h += 3 + doc.heightOfString(addr, { width: textW });
      h += 8 + 14 + 14 + PAD; // the Phone/Email and GSTIN/State rows
      h = Math.max(h, logo ? 76 : 0);

      const y = band(h);
      if (logo) {
        try { doc.image(logo, inner, y + PAD, { fit: [66, h - PAD * 2] }); } catch { /* unreadable: skip it */ }
      }
      doc.font('B').fontSize(16).fillColor(C.head).text(coName, textX, y + PAD, { width: textW });
      if (addr) doc.font('R').fontSize(9).fillColor(C.text).text(addr, textX, doc.y + 2, { width: textW });
      const colW = textW / 2;
      let ry = doc.y + 7;
      const pair = (label, value, x) => {
        if (!value) return;
        doc.font('R').fontSize(9).fillColor(C.text).text(`${label}  `, x, ry, { continued: true, width: colW });
        doc.font('B').fontSize(9).fillColor(C.head).text(value);
      };
      pair('Phone:', text(co.phone), textX);
      pair('Email:', text(co.email), textX + colW);
      ry += 14;
      pair('GSTIN:', text(co.gstNumber), textX);
      pair('State:', stateOfGst(co.gstNumber), textX + colW);
      doc.y = y + h;
    }

    /* ---------- Delivery Challan For / Challan Details ---------- */
    const HALF = W / 2;
    {
      const y = band(19, { fill: C.band, splits: [HALF] });
      doc.font('B').fontSize(9).fillColor(C.head)
        .text('Delivery Challan For:', L + PAD, y + 5, { width: HALF - PAD * 2 })
        .text('Challan Details:', L + HALF + PAD, y + 5, { width: HALF - PAD * 2 });
      doc.y = y + 19;
    }
    {
      const forName = text(cl.companyName || cl.clientName || pr.customer);
      const forSite = text(pr.name);
      doc.font('B').fontSize(10);
      const h = Math.max(
        46,
        PAD + doc.heightOfString(forName || ' ', { width: HALF - PAD * 2 })
          + doc.font('R').fontSize(9.5).heightOfString(forSite || ' ', { width: HALF - PAD * 2 }) + PAD
      );
      const y = band(h, { splits: [HALF] });
      doc.font('B').fontSize(10).fillColor(C.head).text(forName, L + PAD, y + PAD, { width: HALF - PAD * 2 });
      if (forSite) doc.font('R').fontSize(9.5).fillColor(C.text).text(forSite, L + PAD, doc.y + 1, { width: HALF - PAD * 2 });

      const rx = L + HALF + PAD;
      const rw = HALF - PAD * 2;
      doc.font('R').fontSize(9.5).fillColor(C.text).text('Challan No.:  ', rx, y + PAD, { continued: true, width: rw });
      doc.font('B').fontSize(9.5).fillColor(C.head).text(no);
      doc.font('R').fontSize(9.5).fillColor(C.text).text('Date:  ', rx, doc.y + 2, { continued: true, width: rw });
      doc.font('B').fontSize(9.5).fillColor(C.head).text(fmtDate(challanDate));
      doc.y = y + h;
    }

    /* ---------- the item table ---------- */
    const COLS = [
      { key: 'sr', label: '#', w: 34 },
      { key: 'name', label: 'Item name', w: 0 },
      { key: 'hsn', label: 'HSN/ SAC', w: 118 },
      { key: 'qty', label: 'Quantity', w: 94, align: 'right' },
      { key: 'unit', label: 'Unit', w: 84, align: 'right' },
    ];
    COLS[1].w = W - COLS.reduce((s, c) => s + c.w, 0);
    const splitsAt = COLS.slice(0, -1).reduce((acc, c) => {
      acc.push((acc.length ? acc[acc.length - 1] : 0) + c.w);
      return acc;
    }, []);
    const xOf = (i) => L + COLS.slice(0, i).reduce((s, c) => s + c.w, 0);

    function tableHead() {
      const y = band(21, { fill: C.band, splits: splitsAt });
      doc.font('B').fontSize(9).fillColor(C.head);
      COLS.forEach((c, i) => {
        doc.text(c.label, xOf(i) + PAD, y + 6, { width: c.w - PAD * 2, align: c.align || 'left' });
      });
      doc.y = y + 21;
    }

    tableHead();
    rows.forEach((d, i) => {
      const cells = {
        sr: String(i + 1),
        name: text(d.materialName),
        hsn: text(d.hsnCode), // recorded on a line if it ever is; blank otherwise, as on his own challan
        qty: qty(d.quantity),
        unit: text(d.unit).toUpperCase(),
      };
      doc.font('B').fontSize(9.5);
      const h = Math.max(
        24,
        doc.heightOfString(cells.name, { width: COLS[1].w - PAD * 2 }) + 13
      );
      /* A row that will not fit starts the next page under its own header,
         so no page of a challan is a table with no column names. */
      if (doc.y + h > bottomLimit() - 40) {
        doc.addPage();
        tableHead();
      }
      const y = band(h, { splits: splitsAt });
      COLS.forEach((c, j) => {
        const bold = c.key === 'name';
        doc.font(bold ? 'B' : 'R').fontSize(9.5).fillColor(bold ? C.head : C.text)
          .text(cells[c.key] || '', xOf(j) + PAD, y + 7, { width: c.w - PAD * 2, align: c.align || 'left' });
      });
      doc.y = y + h;
    });
    {
      /* The Total row his challan carries: the quantity delivered, added up. */
      const total = rows.reduce((s, d) => s + (Number(d.quantity) || 0), 0);
      if (doc.y + 24 > bottomLimit() - 40) { doc.addPage(); tableHead(); }
      const y = band(24, { splits: splitsAt });
      doc.font('B').fontSize(9.5).fillColor(C.head)
        .text('Total', xOf(1) + PAD, y + 7, { width: COLS[1].w - PAD * 2 })
        .text(qty(total), xOf(3) + PAD, y + 7, { width: COLS[3].w - PAD * 2, align: 'right' });
      doc.y = y + 24;
    }

    /* ---------- Terms & Conditions ---------- */
    const termsLine = text(terms) || 'Thanks for doing business with us!';
    const FOOT_H = 92;
    doc.font('R').fontSize(9.5);
    const termsH = doc.heightOfString(termsLine, { width: W - PAD * 2 }) + 14;
    /* The terms, the footer headings and the signature boxes belong together
       -- a challan whose signatures sit alone on page two is no use. */
    if (doc.y + 19 + termsH + 19 + FOOT_H > bottomLimit()) doc.addPage();
    {
      const y = band(19, { fill: C.band });
      doc.font('B').fontSize(9).fillColor(C.head).text('Terms & Conditions:', L + PAD, y + 5, { width: W - PAD * 2 });
      doc.y = y + 19;
      const y2 = band(termsH);
      doc.font('R').fontSize(9.5).fillColor(C.text).text(termsLine, L + PAD, y2 + 7, { width: W - PAD * 2 });
      doc.y = y2 + termsH;
    }

    /* ---------- Received by / Delivered by / For <company> ---------- */
    {
      const third = W / 3;
      const splits = [third, third * 2];
      const y = band(19, { fill: C.band, splits });
      doc.font('B').fontSize(9).fillColor(C.head)
        .text('Received By:', L + PAD, y + 5, { width: third - PAD * 2 })
        .text('Delivered By:', L + third + PAD, y + 5, { width: third - PAD * 2 })
        .text(`For ${coName}:`, L + third * 2 + PAD, y + 5, { width: third - PAD * 2 });
      doc.y = y + 19;

      const y2 = band(FOOT_H, { splits });
      /* Left and middle are blank lines for a pen: the site man and the
         person who delivered both sign on paper. */
      ['Name:', 'Comment:', 'Date:', 'Signature:'].forEach((label, i) => {
        const ly = y2 + 10 + i * 19;
        doc.font('R').fontSize(9.5).fillColor(C.text)
          .text(label, L + PAD, ly, { width: third - PAD * 2 })
          .text(label, L + third + PAD, ly, { width: third - PAD * 2 });
      });

      /*
       * The right-hand cell is the company's own: its stamp and signature,
       * from Company Profile, over "Authorized Signatory" -- the same two
       * scans the quotation signs with, so nothing here is hardcoded to one
       * tenant and a company with no scans uploaded gets a blank cell to
       * sign and stamp by hand.
       */
      const cx = L + third * 2;
      const cw = third;
      const sign = imageBuffer(person.signatureBase64);
      const stamp = imageBuffer(person.stampBase64);
      const imgH = FOOT_H - 34;
      if (sign && stamp) {
        const half = (cw - PAD * 3) / 2;
        try { doc.image(sign, cx + PAD, y2 + 6, { fit: [half, imgH] }); } catch { /* skip */ }
        try { doc.image(stamp, cx + PAD * 2 + half, y2 + 6, { fit: [half, imgH] }); } catch { /* skip */ }
      } else if (sign || stamp) {
        try {
          doc.image(sign || stamp, cx + PAD, y2 + 6, { fit: [cw - PAD * 2, imgH], align: 'center' });
        } catch { /* skip */ }
      }
      doc.font('R').fontSize(10.5).fillColor(C.text)
        .text('Authorized Signatory', cx + PAD, y2 + FOOT_H - 22, { width: cw - PAD * 2, align: 'center' });
      doc.y = y2 + FOOT_H;
    }

    /* ---------- page numbers, only when there is more than one ---------- */
    const range = doc.bufferedPageRange();
    if (range.count > 1) {
      for (let i = range.start; i < range.start + range.count; i += 1) {
        doc.switchToPage(i);
        const savedBottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0; // writing in the bottom margin must not start a new page
        doc.font('R').fontSize(8).fillColor(C.muted).text(
          `Delivery Challan ${no}   Page ${i + 1} of ${range.count}`,
          L, doc.page.height - savedBottom + 12, { width: W, align: 'center', lineBreak: false }
        );
        doc.page.margins.bottom = savedBottom;
      }
    }

    doc.end();
  });
}

module.exports = { buildDeliveryChallanPdf, challanRows, imageBuffer, stateOfGst };
