'use strict';

/**
 * Delivery Challan PDF (owner request, 31 Dec 2026: "create design for DC").
 *
 * Until now the challan was a browser print window -- it printed, but it was
 * not a document: nothing to attach, nothing to send, and it did not look
 * like anything else the company puts in a client's hands. This renders the
 * same challan as a real PDF in the house style the quotation, the AMC
 * letter and the service report already share: company letterhead + logo,
 * a DELIVERY CHALLAN band, who it is going to, the material table, the
 * the declaration, and two signature blocks -- the company's own signature
 * and stamp on one of them.
 *
 * One challan number = one document, however many rows were entered on
 * however many days (the PWA always grouped them that way and the screen
 * still does).
 *
 * Same engine as serviceReportPdf.js and quotationPdf.js: pdfkit with the
 * bundled DejaVu Sans (assets/fonts), because the PDF standard fonts have
 * no rupee or tick glyph.
 *
 * Pure function of its inputs -- no database access here.
 */

const path = require('path');
const PDFDocument = require('pdfkit');

const FONT_REGULAR = path.join(__dirname, '..', '..', 'assets', 'fonts', 'DejaVuSans.ttf');
const FONT_BOLD = path.join(__dirname, '..', '..', 'assets', 'fonts', 'DejaVuSans-Bold.ttf');

const C = {
  navy: '#16202e',
  red: '#d92b2b',
  text: '#1c2733',
  muted: '#5b6b7c',
  line: '#e3e8ef',
  soft: '#f2f4f8',
  rule: '#b9c4d2', // the table's own ruling -- darker than a row separator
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
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toISOString().slice(0, 10);
}

function text(v) {
  const s = v === undefined || v === null ? '' : String(v).trim();
  return s || '—';
}

function qty(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  return String(Math.round(v * 1000) / 1000);
}

/**
 * The rows of one challan, in the order they were entered, with the index
 * each one holds in project.deliveryChallans (the screen numbers them the
 * same way). Exported because the service and the tests both group this way
 * and two groupings that drift apart would print a challan nobody recorded.
 *
 * @param {object} project
 * @param {string} challanNumber
 * @returns {Array<object>}
 */
function challanRows(project, challanNumber) {
  const all = (project && Array.isArray(project.deliveryChallans)) ? project.deliveryChallans : [];
  return all.filter((d) => String(d.challanNumber) === String(challanNumber));
}

/**
 * @param {object} p
 * @param {object} p.company        Company document (displayName/name, logoBase64, address, city, phone, email, website, gstNumber)
 * @param {object} p.project        Project document (name, customer, division, siteType, salesOrderNumber)
 * @param {string} p.challanNumber
 * @param {object} [p.client]       Client document, when the project has one (address, gst, phone)
 * @returns {Promise<Buffer>}
 */
function buildDeliveryChallanPdf({ company, project, challanNumber, client }) {
  return new Promise((resolve, reject) => {
    const co = company || {};
    const pr = project || {};
    const cl = client || {};
    const rows = challanRows(pr, challanNumber);
    const no = String(challanNumber);
    /* Rows of one challan can be entered over more than one day. The date on
       the document is the first one -- the day the material went out. */
    const dates = rows.map((d) => (d.date ? new Date(d.date).getTime() : 0)).filter(Boolean).sort((a, b) => a - b);
    const challanDate = dates.length ? new Date(dates[0]) : null;

    const doc = new PDFDocument({
      size: 'A4',
      bufferPages: true,
      margins: { top: 40, bottom: 50, left: 42, right: 42 },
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
    const bottomLimit = () => doc.page.height - doc.page.margins.bottom - 20;
    const ensure = (h) => {
      if (doc.y + h > bottomLimit()) doc.addPage();
    };

    /* ---------- Letterhead ---------- */
    const top = doc.y;
    let textX = L;
    const logo = imageBuffer(co.logoBase64);
    if (logo) {
      try {
        doc.image(logo, L, top, { fit: [64, 64] });
        textX = L + 76;
      } catch {
        textX = L;
      }
    }
    const headW = W * 0.62 - (textX - L);
    doc.font('B').fontSize(15).fillColor(C.navy).text(co.displayName || co.name || '', textX, top, { width: headW });
    const sub = co.subtitle || co.tagline;
    if (sub) doc.font('R').fontSize(8.5).fillColor(C.muted).text(sub, textX, doc.y + 1, { width: headW });
    const addr = [co.address, co.city].filter(Boolean).join(', ');
    const contact = [co.phone, co.email, co.website].filter(Boolean).join('  ·  ');
    doc.font('R').fontSize(8.5).fillColor(C.text);
    if (addr) doc.text(addr, textX, doc.y + 2, { width: headW });
    if (contact) doc.text(contact, textX, doc.y + 1, { width: headW });
    if (co.gstNumber) doc.text(`GSTIN: ${co.gstNumber}`, textX, doc.y + 1, { width: headW });
    const leftBottom = doc.y;

    const rx = L + W * 0.62;
    const rw = W * 0.38;
    doc.font('B').fontSize(17).fillColor(C.red).text('DELIVERY CHALLAN', rx, top, { width: rw, align: 'right' });
    doc.font('B').fontSize(11).fillColor(C.navy).text(`No. ${no}`, rx, doc.y + 2, { width: rw, align: 'right' });
    doc.font('R').fontSize(8.5).fillColor(C.muted)
      .text(`Date: ${fmtDate(challanDate)}`, rx, doc.y + 2, { width: rw, align: 'right' });
    const rightBottom = doc.y;

    doc.y = Math.max(leftBottom, rightBottom, top + (logo ? 64 : 0)) + 10;
    doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(2).strokeColor(C.red).stroke();
    doc.y += 12;

    /* ---------- helpers ---------- */
    function section(title) {
      ensure(40);
      doc.font('B').fontSize(10.5).fillColor(C.navy).text(title.toUpperCase(), L, doc.y, { width: W, characterSpacing: 0.5 });
      doc.y += 4;
    }

    function grid(pairs, cols = 2) {
      const colW = W / cols;
      for (let i = 0; i < pairs.length; i += cols) {
        const slice = pairs.slice(i, i + cols);
        const heights = slice.map(([, v]) => doc.font('R').fontSize(9.5).heightOfString(text(v), { width: colW - 12 }) + 14);
        const h = Math.max(...heights);
        ensure(h + 4);
        const y = doc.y;
        slice.forEach(([k, v], j) => {
          const x = L + j * colW;
          doc.font('B').fontSize(7.5).fillColor(C.muted).text(k.toUpperCase(), x, y, { width: colW - 12, characterSpacing: 0.3 });
          doc.font('R').fontSize(9.5).fillColor(C.text).text(text(v), x, y + 11, { width: colW - 12 });
        });
        doc.y = y + h;
      }
      doc.y += 6;
    }

    /* ---------- Delivered to ---------- */
    section('Delivered to');
    grid([
      ['Client', cl.companyName || cl.clientName || pr.customer],
      ['Site / project', pr.name],
      ['Site address', cl.address],
      ['Sales order', pr.salesOrderNumber],
      ['Division', pr.division],
      ['Client GSTIN', cl.gst],
    ], 3);

    /* ---------- Material table ---------- */
    section('Material delivered');

    /*
     * Owner request (31 Dec 2026): "put proper table and don't need - kind
     * consumable returnable." So: every cell ruled, the way a challan book
     * is ruled, and the Returnable/Consumable column gone. Then, same day,
     * "don't mention returnable material" -- so the band that listed what
     * was still out went too. The app still records returnable lines and
     * still chases them on screen; the printed challan simply says what
     * was delivered and who took it.
     *
     * Description and Remark carry the text, so they share what the fixed
     * columns leave.
     */
    const COLS = [
      { key: 'sr', label: 'Sr', w: 30, align: 'center' },
      { key: 'name', label: 'Description of material', w: 0 },
      { key: 'qty', label: 'Qty', w: 52, align: 'right' },
      { key: 'unit', label: 'Unit', w: 50, align: 'center' },
      { key: 'remark', label: 'Remark', w: 0 },
    ];
    const fixed = COLS.reduce((s2, c) => s2 + c.w, 0);
    const flex = W - fixed;
    COLS[1].w = Math.round(flex * 0.62);
    COLS[4].w = flex - COLS[1].w;
    const xOf = (i) => L + COLS.slice(0, i).reduce((s2, c) => s2 + c.w, 0);
    const PAD = 6;

    /** Every cell of one row, ruled: the outer box and each divider. */
    function rule(y, h) {
      doc.lineWidth(0.7).strokeColor(C.rule);
      doc.rect(L, y, W, h).stroke();
      COLS.forEach((c, i) => {
        if (i === 0) return;
        doc.moveTo(xOf(i), y).lineTo(xOf(i), y + h).stroke();
      });
    }

    function tableHead() {
      ensure(26);
      const y = doc.y;
      doc.rect(L, y, W, 22).fillColor(C.soft).fill();
      rule(y, 22);
      doc.font('B').fontSize(8).fillColor(C.navy);
      COLS.forEach((c, i) => {
        doc.text(c.label.toUpperCase(), xOf(i) + PAD, y + 7, {
          width: c.w - PAD * 2, align: c.align || 'left', characterSpacing: 0.3,
        });
      });
      doc.y = y + 22;
    }

    tableHead();
    if (!rows.length) {
      const y = doc.y;
      rule(y, 26);
      doc.font('R').fontSize(9.5).fillColor(C.muted)
        .text('No material recorded on this challan.', L + PAD, y + 8, { width: W - PAD * 2 });
      doc.y = y + 26;
    }
    rows.forEach((d, i) => {
      const cells = {
        sr: String(i + 1),
        name: text(d.materialName),
        qty: qty(d.quantity),
        unit: text(d.unit),
        remark: d.remark ? String(d.remark) : '',
      };
      doc.font('R').fontSize(9);
      const h = Math.max(
        24,
        ...COLS.map((c) => doc.heightOfString(cells[c.key] || '', { width: c.w - PAD * 2 }) + 13)
      );
      /* A row that will not fit starts the next page under its own header,
         so no page of a challan is a table with no column names. */
      if (doc.y + h > bottomLimit()) {
        doc.addPage();
        tableHead();
      }
      const y = doc.y;
      rule(y, h);
      COLS.forEach((c, j) => {
        doc.font('R').fontSize(9).fillColor(c.key === 'name' ? C.text : C.muted)
          .text(cells[c.key] || '', xOf(j) + PAD, y + 7, { width: c.w - PAD * 2, align: c.align || 'left' });
      });
      doc.y = y + h;
    });
    doc.y += 12;

    /* ---------- Declaration ---------- */
    ensure(40);
    {
      /* Owner request (31 Dec 2026): "don't mention returnable material."
         So the declaration says what the signature is for and stops there. */
      const d = 'Received the material listed above in good condition and in the quantities shown.';
      const h = doc.font('R').fontSize(8.5).heightOfString(d, { width: W - 20 }) + 16;
      const y = doc.y;
      doc.roundedRect(L, y, W, h, 4).fillColor(C.soft).fill();
      doc.font('R').fontSize(8.5).fillColor(C.muted).text(d, L + 10, y + 8, { width: W - 20 });
      doc.y = y + h + 14;
    }

    /* ---------- Signatures ---------- */
    /* Tall enough for a round stamp beside a signature, not a token strip. */
    const BOX_H = 96;
    ensure(BOX_H + 46);
    {
      const y = doc.y;
      const boxW = (W - 20) / 2;
      /* Whoever at the site took delivery, as the person entering the
         challan wrote it down -- usually not a system user at all. */
      const received = rows.map((d) => d.receivedByName).find((n) => n && String(n).trim());
      /*
       * The box is for a pen. The name of whoever is expected to sign is
       * printed UNDER it, not inside it -- a challan is signed on site and
       * a box with a name already in the middle of it leaves nowhere to
       * sign, which is the one thing this document is for.
       */
      const sigBox = (x, label, name, under, images) => {
        doc.roundedRect(x, y, boxW, BOX_H, 4).lineWidth(0.8).strokeColor(C.line).stroke();
        doc.font('B').fontSize(7.5).fillColor(C.muted)
          .text(label.toUpperCase(), x + 10, y + 8, { width: boxW - 20, characterSpacing: 0.3 });
        /*
         * Owner request (31 Dec 2026): "also need company stamp and sign."
         * The same two scans the quotation signs with, from Company Profile
         * (authorizedPerson.signatureBase64 / stampBase64) -- so the challan
         * is signed by the company exactly as every other document is, and
         * nothing here is hardcoded to one tenant. Each is FITTED into its
         * half of the box, keeping its own shape; an unreadable or missing
         * image simply leaves that half blank for a pen.
         */
        if (images) {
          const half = (boxW - 30) / 2;
          const ih = BOX_H - 30;
          if (images.sign) {
            try { doc.image(images.sign, x + 10, y + 20, { fit: [half, ih] }); } catch { /* leave it blank */ }
          }
          if (images.stamp) {
            try { doc.image(images.stamp, x + 20 + half, y + 20, { fit: [half, ih] }); } catch { /* leave it blank */ }
          }
        }
        doc.font('B').fontSize(9.5).fillColor(C.navy).text(name, x, y + BOX_H + 6, { width: boxW });
        doc.font('R').fontSize(8).fillColor(C.muted).text(under, x, y + BOX_H + 18, { width: boxW });
      };
      const person = co.authorizedPerson || {};
      const signed = [person.name, person.designation].filter((v) => v && String(v).trim()).join(' · ');
      sigBox(L, 'Received by (site)', text(received), 'Signature & date');
      sigBox(
        L + boxW + 20,
        'Delivered by',
        `For ${co.displayName || co.name || ''}`,
        signed || 'Authorised signatory',
        { sign: imageBuffer(person.signatureBase64), stamp: imageBuffer(person.stampBase64) }
      );
      doc.y = y + BOX_H + 38;
    }

    /* ---------- Footer on every page ---------- */
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing inside the bottom margin must not start a new page
      const fy = doc.page.height - savedBottom + 14;
      doc.font('R').fontSize(7.5).fillColor(C.muted).text(
        `Delivery Challan ${no} · ${text(pr.name)}   Page ${i + 1} of ${range.count}`,
        L, fy, { width: W, align: 'center', lineBreak: false }
      );
      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}

module.exports = { buildDeliveryChallanPdf, challanRows, imageBuffer };
