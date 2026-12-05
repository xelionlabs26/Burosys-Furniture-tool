import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { profileLine } from '../catalog/styles.ts';
import type { Design } from '../model/types.ts';
import { showPhone } from './lead.ts';
import { paintPlan, planDrawing, scaleBar } from './plan2d.ts';
import { qrGrid } from './qr.ts';
import { GST_RATE, inrPlain, SALES_EMAIL, type Customer, type Quote } from './quote.ts';

export interface QuotePdf { blob: Blob; filename: string }
/** `design`: draws the 2D layout. `link`: the saved copy of the design, printed as a QR code that reopens it */
export interface QuoteExtras { design?: Design; link?: string | null }

/** a length for the scale bar, in words the PDF's built-in font can print (it has no ′ and ″) */
const metres = (m: number) => { const inches = Math.round(m / 0.0254), ft = Math.floor(inches / 12), inch = inches % 12; return `${m} m (${ft} ft${inch ? ` ${inch} in` : ''})`; };

/** a QR code `size` mm wide with its white margin, as sharp squares; the whole code is a link as well */
function drawQr(doc: jsPDF, text: string, x: number, y: number, size: number) {
  const grid = qrGrid(text), n = grid.length, QUIET = 4, u = size / (n + QUIET * 2);
  doc.setFillColor(255, 255, 255); doc.rect(x, y, size, size, 'F'); doc.setFillColor(0, 0, 0);
  // one rectangle per run of dark squares, a hair wider than the run, so no viewer shows gaps between squares
  for (let r = 0; r < n; r++) for (let c0 = 0; c0 < n; c0++) {
    if (!grid[r][c0]) continue; let c1 = c0; while (c1 + 1 < n && grid[r][c1 + 1]) c1++;
    doc.rect(x + (QUIET + c0) * u, y + (QUIET + r) * u, (c1 - c0 + 1) * u + 0.02, u + 0.02, 'F'); c0 = c1;
  }
  doc.link(x, y, size, size, { url: text });
}

/** A4 quotation: header, customer, the layout in 3D and 2D, the item table, totals and terms, and the layout plan on its own page. */
export function makeQuotePdf(q: Quote, c: Customer, number: string, shot: { url: string; w: number; h: number } | null, pics: Record<string, string> = {}, logo: { url: string; w: number; h: number } | null = null, more: QuoteExtras = {}): QuotePdf {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' }), M = 14, W = 210 - M * 2;
  const plan = more.design?.plan.rooms.length ? planDrawing(more.design) : null, link = more.link || null;
  const date = new Date(), fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const until = new Date(date.getTime() + 30 * 864e5);
  if (logo) doc.addImage(logo.url, 'PNG', M, 13.2, 44, (44 * logo.h) / logo.w, undefined, 'FAST');
  else { doc.setFont('helvetica', 'bold'); doc.setFontSize(22); doc.setTextColor(0); doc.text('BUROSYS.', M, 20); }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(117); doc.text('WORKSPACE FURNITURE', M, 26, { charSpace: 0.4 });
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(20); doc.text('Indicative quotation', 210 - M, 17, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90);
  doc.text([`No. ${number}`, `Date ${fmt(date)}`, `Valid until ${fmt(until)}`], 210 - M, 22, { align: 'right' });
  doc.setDrawColor(0); doc.setLineWidth(0.4); doc.line(M, 34, 210 - M, 34); doc.setLineWidth(0.2);

  // three columns under the rule: who it is for, the layout in numbers, and the QR code that reopens the design
  const QR = 25, colB = link ? 78 : 130, widthA = colB - M - 6;
  const who = [c.name, c.company, [c.email, showPhone(c.phone)].filter(Boolean).join('  ·  '), c.city].map(s => s.trim()).filter(Boolean);
  if (who.length) {
    doc.setFontSize(8); doc.setTextColor(120); doc.text('PREPARED FOR', M, 41);
    doc.setFontSize(10.5); doc.setTextColor(20); doc.setFont('helvetica', 'bold'); doc.text((doc.splitTextToSize(who[0], widthA) as string[])[0], M, 46.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(70);
    if (who.length > 1) doc.text(who.slice(1).flatMap(t => doc.splitTextToSize(t, widthA) as string[]).slice(0, 4), M, 51.5);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8); doc.setTextColor(120); doc.text('LAYOUT', colB, 41);
  doc.setFontSize(9.5); doc.setTextColor(70);
  doc.text([`Floor area  ${q.area.toFixed(0)} sq m (${(q.area * 10.764).toFixed(0)} sq ft)`, `Seats  ${q.seats}`, `Pieces  ${q.pieces}`, ...(q.points ? [`Cable points  ${q.points}`] : [])], colB, 46.5);
  // who it was planned for and in which look, when the customer said
  const about = profileLine(more.design?.profile);
  if (about) { doc.setFontSize(8.5); doc.setTextColor(110); doc.text(about, colB, 46.5 + (q.points ? 4 : 3) * 4.2 + 0.6); }
  if (link) {
    drawQr(doc, link, 210 - M - QR, 37, QR);
    doc.setFontSize(8); doc.setTextColor(120); doc.text('REOPEN THIS DESIGN', 210 - M - QR - 2, 41, { align: 'right' });
    doc.setFontSize(8); doc.setTextColor(70); doc.text(['Scan or click the code', 'to open this layout in', 'the planner and edit it.'], 210 - M - QR - 2, 46, { align: 'right', lineHeightFactor: 1.3 });
  }

  let y = link ? 70 : 68;
  const caption = (t: string, x: number, w: number, at: number) => { doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(130); doc.text(t, x + w / 2, at, { align: 'center' }); };
  if (shot && plan) {
    // the 3D picture and the 2D layout side by side, at the same height
    const cw = (W - 6) / 2, h = Math.min(64, (cw * shot.h) / shot.w), w = (h * shot.w) / shot.h;
    doc.addImage(shot.url, 'JPEG', M + (cw - w) / 2, y, w, h, undefined, 'FAST');
    paintPlan(doc, plan, M + cw + 6, y, cw, h);
    caption('3D view', M, cw, y + h + 3.5); caption('2D layout (larger on the last page)', M + cw + 6, cw, y + h + 3.5);
    y += h + 9;
  } else if (shot) { const h = Math.min(92, (W * shot.h) / shot.w), w = (h * shot.w) / shot.h; doc.addImage(shot.url, 'JPEG', M + (W - w) / 2, y, w, h, undefined, 'FAST'); y += h + 6; }
  else if (plan) { paintPlan(doc, plan, M, y, W, 80); y += 86; }

  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'plain',
    head: [['#', '', 'Item', 'Finish', 'Qty', 'Unit price (INR)', 'Amount (INR)']],
    body: q.lines.map((l, i) => [String(i + 1), '', l.name + (l.note ? `\n${l.note.replace(/₹\s*/g, 'INR ')}` : '') + (l.lead ? `\nLead time: ${l.lead}` : ''), l.finish || '—', String(l.qty), l.unit == null ? 'On request' : inrPlain(l.unit), l.amount == null ? '—' : inrPlain(l.amount)])
      .concat(q.extras.map((x, i) => [String(q.lines.length + i + 1), '', `${x.name}\n${x.note}`, x.finish, x.qtyText, 'On request', '—'])),
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: { top: 2.2, bottom: 2.2, left: 1.5, right: 1.5 }, textColor: 40, lineColor: 225, lineWidth: { bottom: 0.2 }, valign: 'top' },
    headStyles: { fontStyle: 'bold', fontSize: 7.5, textColor: 110, lineColor: 150, lineWidth: { bottom: 0.3 } },
    columnStyles: { 0: { cellWidth: 7 }, 1: { cellWidth: 24, minCellHeight: 17 }, 2: { cellWidth: 51 }, 3: { cellWidth: 42, textColor: 100, fontSize: 7.5 }, 4: { cellWidth: 11, halign: 'right' }, 5: { cellWidth: 24, halign: 'right' }, 6: { cellWidth: 23, halign: 'right' } },
    rowPageBreak: 'avoid',
    didParseCell: h => { if (h.section === 'head' && h.column.index >= 4) h.cell.styles.halign = 'right'; },
    // a picture of the piece, in its chosen finishes, beside each line
    didDrawCell: h => { if (h.section !== 'body' || h.column.index !== 1) return; const pic = pics[q.lines[h.row.index]?.key]; if (pic) doc.addImage(pic, 'PNG', h.cell.x + 1, h.cell.y + 1, 20, 15, undefined, 'FAST'); },
  });
  y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY) + 6;
  if (y > 240) { doc.addPage(); y = 20; }
  const row = (label: string, value: string, bold = false) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(bold ? 11 : 9.5); doc.setTextColor(bold ? 20 : 70); doc.text(label, 132, y); doc.text(value, 210 - M, y, { align: 'right' }); y += bold ? 7 : 5.5; };
  row('Subtotal (priced items)', `INR ${inrPlain(q.subtotal)}`);
  row(`GST @ ${Math.round(GST_RATE * 100)}%`, `INR ${inrPlain(q.gst)}`);
  doc.setDrawColor(150); doc.line(132, y - 2.5, 210 - M, y - 2.5); y += 2.5;
  row('Indicative total', `INR ${inrPlain(q.total)}`, true);

  y += 3; doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(110); doc.text('NOTES', M, y); y += 4.5;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.2); doc.setTextColor(80);
  const notes = [
    'Prices are indicative, before delivery and installation. A confirmed quotation follows a site review by the Burosys team.',
    q.onRequest ? `${q.onRequest} piece${q.onRequest > 1 ? 's are' : ' is'} priced on request and ${q.onRequest > 1 ? 'are' : 'is'} not included in the totals above.` : '',
    q.extras.length ? 'Partitions are priced on request after a site measure and are not included in the totals above.' : '',
    'The 3D view is a planning aid: models are representative and sizes are typical. Finishes and dimensions are confirmed with the final quotation.',
    'Quick Office pieces are made to order; lead times are from order confirmation.',
    c.notes ? `Customer note: ${c.notes}` : '',
    link ? `To change this layout later, open ${link}` : '',
    `Questions: ${SALES_EMAIL}  ·  www.burosys.com`,
  ].filter(Boolean);
  for (const n of notes) { const lines = doc.splitTextToSize(`•  ${n}`, W) as string[]; if (y + lines.length * 4 > 285) { doc.addPage(); y = 20; } doc.text(lines, M, y); if (link && n.endsWith(link)) doc.link(M, y - 3, W, lines.length * 4, { url: link }); y += lines.length * 4 + 1.2; }

  // the layout plan on a page of its own, turned to suit the shape of the office
  if (plan) {
    const wide = plan.box.x1 - plan.box.x0 > (plan.box.z1 - plan.box.z0) * 1.15;
    doc.addPage('a4', wide ? 'landscape' : 'portrait');
    const PW = doc.internal.pageSize.getWidth(), PH = doc.internal.pageSize.getHeight(), named = planDrawing(more.design!, { names: true });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(20); doc.text('Layout plan', M, 18);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90); doc.text(`${q.area.toFixed(0)} sq m  ·  ${q.seats} seats  ·  ${q.pieces} pieces. Furniture is shown as placed in the planner, to scale.`, M, 23.5);
    const f = paintPlan(doc, named, M, 29, PW - M * 2, PH - 29 - 24);
    scaleBar(doc, M, PH - 15, f.k, metres);
    doc.setFontSize(7); doc.setTextColor(120); doc.text(`Doors are drawn open.${q.points ? ' Red dots are cable points.' : ''} A planning aid, not a construction drawing.`, PW - M, PH - 15, { align: 'right', baseline: 'middle' });
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); const PW = doc.internal.pageSize.getWidth(), PH = doc.internal.pageSize.getHeight(); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(150); doc.text(`${number}  ·  page ${i} of ${pages}`, PW - M, PH - 5, { align: 'right' }); doc.text('Generated with the Burosys Space Planner', M, PH - 5); }
  return { blob: doc.output('blob'), filename: `Burosys-quotation-${number}.pdf` };
}
