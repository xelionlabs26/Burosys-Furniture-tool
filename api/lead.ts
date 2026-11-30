import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resend } from 'resend';

/**
 * POST /api/lead  →  emails the quotation request to the sales address, PDF attached.
 * Needs RESEND_API_KEY, SALES_EMAIL and LEAD_FROM_EMAIL. Without them it answers 501 and the
 * browser tells the customer to send the PDF themselves.
 */
interface Line { name: string; finish: string; qty: number; unit: number | null; amount: number | null }
interface Body {
  number?: string;
  customer?: { name?: string; company?: string; email?: string; phone?: string; city?: string; notes?: string };
  quote?: { lines?: Line[]; subtotal?: number; gst?: number; total?: number; onRequest?: number; seats?: number; area?: number; pieces?: number };
  pdf?: string;
  design?: unknown;
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)).slice(0, 2000);
const inr = (n: unknown) => typeof n === 'number' ? `₹${Math.round(n).toLocaleString('en-IN')}` : 'On request';

const hits = new Map<string, number[]>();
function limited(ip: string, max = 5, windowMs = 10 * 60_000): boolean {
  const now = Date.now(), list = (hits.get(ip) ?? []).filter(t => now - t < windowMs);
  list.push(now); hits.set(ip, list); if (hits.size > 5000) hits.clear();
  return list.length > max;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const { RESEND_API_KEY, SALES_EMAIL, LEAD_FROM_EMAIL } = process.env;
  if (!RESEND_API_KEY || !SALES_EMAIL || !LEAD_FROM_EMAIL) return res.status(501).json({ error: 'Lead email is not configured.' });
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'unknown').split(',')[0].trim();
  if (limited(ip)) return res.status(429).json({ error: 'Too many requests. Please try again later.' });

  const b = (req.body ?? {}) as Body, c = b.customer ?? {}, q = b.quote ?? {};
  const email = String(c.email ?? '').trim();
  if (!c.name || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !c.phone) return res.status(400).json({ error: 'Name, a valid email and a phone number are required.' });
  if (!Array.isArray(q.lines) || !q.lines.length || q.lines.length > 400) return res.status(400).json({ error: 'The quotation has no items.' });
  if (b.pdf && (typeof b.pdf !== 'string' || b.pdf.length > 5_500_000)) return res.status(400).json({ error: 'The attached PDF is too large.' });
  const number = esc(b.number).replace(/[^A-Za-z0-9-]/g, '').slice(0, 24) || 'BQ';

  const rows = q.lines.map(l => `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(l.name)}<br><span style="color:#888;font-size:12px">${esc(l.finish)}</span></td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${esc(l.qty)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${inr(l.unit)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${l.amount == null ? '—' : inr(l.amount)}</td></tr>`).join('');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:680px">
<h2 style="margin:0 0 4px">New quotation request ${number}</h2>
<p style="color:#666;margin:0 0 16px">From the Burosys Space Planner</p>
<p><b>${esc(c.name)}</b>${c.company ? `, ${esc(c.company)}` : ''}<br>${esc(email)} · ${esc(c.phone)}${c.city ? `<br>${esc(c.city)}` : ''}</p>
${c.notes ? `<p style="background:#f6f4f0;padding:10px 12px;border-radius:6px">${esc(c.notes)}</p>` : ''}
<p>Area ${esc(Math.round(Number(q.area) || 0))} sq m · ${esc(q.seats)} seats · ${esc(q.pieces)} pieces</p>
<table style="border-collapse:collapse;width:100%"><tr style="text-align:left;color:#888;font-size:12px"><th style="padding:6px 10px">Item</th><th style="padding:6px 10px;text-align:right">Qty</th><th style="padding:6px 10px;text-align:right">Unit</th><th style="padding:6px 10px;text-align:right">Amount</th></tr>${rows}</table>
<p style="text-align:right">Subtotal ${inr(q.subtotal)}<br>GST 18% ${inr(q.gst)}<br><b>Indicative total ${inr(q.total)}</b>${q.onRequest ? `<br><span style="color:#888">${esc(q.onRequest)} piece(s) priced on request, not in the total</span>` : ''}</p>
<p style="color:#888;font-size:12px">The customer downloaded the attached PDF. Reply to this email to reach them directly.</p></div>`;

  try {
    const resend = new Resend(RESEND_API_KEY);
    const attachments = [
      ...(b.pdf ? [{ filename: `Burosys-quotation-${number}.pdf`, content: b.pdf }] : []),
      ...(b.design ? [{ filename: `layout-${number}.json`, content: Buffer.from(JSON.stringify(b.design).slice(0, 900_000)).toString('base64') }] : []),
    ];
    const { error } = await resend.emails.send({ from: LEAD_FROM_EMAIL, to: SALES_EMAIL.split(',').map(s => s.trim()).filter(Boolean), replyTo: email, subject: `Quotation request ${number} — ${String(c.name).slice(0, 60)}${c.company ? ` (${String(c.company).slice(0, 60)})` : ''}`, html, attachments });
    if (error) { console.error('lead: resend error', error.name, error.message); return res.status(502).json({ error: 'The request could not be sent.' }); }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('lead: unexpected', err);
    return res.status(500).json({ error: 'The request could not be sent.' });
  }
}
