import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { GST_RATE, inrPlain, SALES_EMAIL, type Customer, type Quote } from './quote.ts';

export interface QuotePdf { blob: Blob; filename: string }

/** A4 quotation: header, customer, a picture of the layout, the item table, totals and terms. */
export function makeQuotePdf(q: Quote, c: Customer, number: string, shot: { url: string; w: number; h: number } | null, pics: Record<string, string> = {}, logo: { url: string; w: number; h: number } | null = null): QuotePdf {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' }), M = 14, W = 210 - M * 2;
  const date = new Date(), fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const until = new Date(date.getTime() + 30 * 864e5);
  if (logo) doc.addImage(logo.url, 'PNG', M, 13.2, 44, (44 * logo.h) / logo.w, undefined, 'FAST');
  else { doc.setFont('helvetica', 'bold'); doc.setFontSize(22); doc.setTextColor(0); doc.text('BUROSYS.', M, 20); }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(117); doc.text('WORKSPACE FURNITURE', M, 26, { charSpace: 0.4 });
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(20); doc.text('Indicative quotation', 210 - M, 17, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90);
  doc.text([`No. ${number}`, `Date ${fmt(date)}`, `Valid until ${fmt(until)}`], 210 - M, 22, { align: 'right' });
  doc.setDrawColor(0); doc.setLineWidth(0.4); doc.line(M, 34, 210 - M, 34); doc.setLineWidth(0.2);

  // the customer's details are optional: print only what was given
  const who = [c.name, c.company, [c.email, c.phone].filter(Boolean).join('  ·  '), c.city].map(s => s.trim()).filter(Boolean);
  if (who.length) {
    doc.setFontSize(8); doc.setTextColor(120); doc.text('PREPARED FOR', M, 41);
    doc.setFontSize(10.5); doc.setTextColor(20); doc.setFont('helvetica', 'bold'); doc.text(who[0], M, 46.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(70);
    if (who.length > 1) doc.text(who.slice(1), M, 51.5);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8); doc.setTextColor(120); doc.text('LAYOUT', 130, 41);
  doc.setFontSize(9.5); doc.setTextColor(70);
  doc.text([`Floor area  ${q.area.toFixed(0)} sq m (${(q.area * 10.764).toFixed(0)} sq ft)`, `Seats  ${q.seats}`, `Pieces  ${q.pieces}`, ...(q.points ? [`Cable points  ${q.points}`] : [])], 130, 46.5);

  let y = 68;
  if (shot) { const h = Math.min(92, (W * shot.h) / shot.w), w = (h * shot.w) / shot.h; doc.addImage(shot.url, 'JPEG', M + (W - w) / 2, y, w, h, undefined, 'FAST'); y += h + 6; }

  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, theme: 'plain',
    head: [['#', '', 'Item', 'Finish', 'Qty', 'Unit price (INR)', 'Amount (INR)']],
    body: q.lines.map((l, i) => [String(i + 1), '', l.name + (l.note ? `\n${l.note}` : '') + (l.lead ? `\nLead time: ${l.lead}` : ''), l.finish || '—', String(l.qty), l.unit == null ? 'On request' : inrPlain(l.unit), l.amount == null ? '—' : inrPlain(l.amount)])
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
    `Questions: ${SALES_EMAIL}  ·  www.burosys.com`,
  ].filter(Boolean);
  for (const n of notes) { const lines = doc.splitTextToSize(`•  ${n}`, W) as string[]; if (y + lines.length * 4 > 285) { doc.addPage(); y = 20; } doc.text(lines, M, y); y += lines.length * 4 + 1.2; }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(150); doc.text(`${number}  ·  page ${i} of ${pages}`, 210 - M, 292, { align: 'right' }); doc.text('Generated with the Burosys Space Planner', M, 292); }
  return { blob: doc.output('blob'), filename: `Burosys-quotation-${number}.pdf` };
}
