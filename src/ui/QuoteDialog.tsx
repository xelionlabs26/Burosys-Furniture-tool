import { useEffect, useMemo, useRef, useState } from 'react';
import { PRODUCT } from '../catalog/products.ts';
import { cleanLead, leadErrors, type LeadField } from '../quote/lead.ts';
import { buildQuote, GST_RATE, inr, quoteNumber, type Customer } from '../quote/quote.ts';
import { savedLink, saveQuote } from '../quote/saved.ts';
import { useStore } from '../state/store.ts';
import { renderThumbs } from '../three/models.ts';
import { Icon } from './icons.tsx';
import { getEngine } from './Studio.tsx';
import { WORDMARK_BLACK } from './Wordmark.tsx';

/** the wordmark as a data URL for the PDF; null if it cannot be loaded, and the PDF then prints the name as text */
async function logoImage(): Promise<{ url: string; w: number; h: number } | null> {
  try {
    const bmp = await createImageBitmap(await (await fetch(WORDMARK_BLACK)).blob()), c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height; c.getContext('2d')!.drawImage(bmp, 0, 0); bmp.close();
    return { url: c.toDataURL('image/png'), w: c.width, h: c.height };
  } catch { return null; }
}

type Sent = { state: 'idle' } | { state: 'working' } | { state: 'done'; number: string; url: string; filename: string; link: string | null };
const EMPTY: Customer = { name: '', company: '', email: '', phone: '', city: '', notes: '', offers: false };
const REMEMBER = 'burosys.planner.contact';
const ORDER: LeadField[] = ['name', 'company', 'city', 'phone', 'email'];

/**
 * The quotation: item list with totals, the customer's details, and a PDF download. On download the
 * details and the design are saved with Burosys (`api/quotes.ts`); the PDF then carries a QR code that reopens the design.
 */
export function QuoteDialog({ onClose }: { onClose: () => void }) {
  const design = useStore(s => s.design);
  const quote = useMemo(() => buildQuote(design), [design]);
  const [c, setC] = useState<Customer>(() => { try { const s = JSON.parse(localStorage.getItem(REMEMBER) || '{}'); return { ...EMPTY, name: s.name ?? '', company: s.company ?? '', city: s.city ?? '', phone: s.phone ?? '', email: s.email ?? '' }; } catch { return EMPTY; } });
  const [sent, setSent] = useState<Sent>({ state: 'idle' });
  const [err, setErr] = useState('');
  // what is missing is shown once the customer has tried to download
  const [tried, setTried] = useState(false), [copied, setCopied] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const errors = tried ? leadErrors(c) : {};
  // a picture of the whole office from the standard angle, and one of each line in its chosen finishes
  const [shot] = useState(() => { const eng = getEngine(), cv = document.querySelector<HTMLCanvasElement>('canvas.gl'); useStore.getState().select(null); return eng && cv ? { url: eng.snapshot('image/jpeg', 0.88, true), w: cv.width, h: cv.height } : null; });
  const [pics, setPics] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    void renderThumbs(quote.lines.map(l => ({ key: l.key, product: PRODUCT[l.sku], fin: l.fin })), (key, url) => { if (live) setPics(p => ({ ...p, [key]: url })); }, { waitForModels: true });
    return () => { live = false; };
  }, [quote]);
  const set = (k: keyof Customer) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setC(v => ({ ...v, [k]: e.target.value }));
  /** a text field of the form, with what is wrong under it */
  const field = (k: LeadField, label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}, optional = false) => (
    <label className={'field' + (errors[k] ? ' bad' : '')}>
      <span>{label}{optional && <> <span className="muted">(optional)</span></>}</span>
      <input name={k} value={c[k]} onChange={set(k)} aria-invalid={!!errors[k]} aria-describedby={errors[k] ? `err-${k}` : undefined} required={!optional} {...more} />
      {errors[k] && <span className="why" id={`err-${k}`}>{errors[k]}</span>}
    </label>
  );

  async function download(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    const wrong = leadErrors(c), first = ORDER.find(k => wrong[k]);
    if (first) { setTried(true); form.current?.querySelector<HTMLInputElement>(`[name=${first}]`)?.focus(); return; }
    setSent({ state: 'working' });
    try {
      const number = quoteNumber(), lead = cleanLead(c);
      // the design is saved while the PDF code loads; without a saved copy the PDF is made all the same, with no QR code
      const [{ makeQuotePdf }, id, logo] = await Promise.all([import('../quote/pdf.ts'), saveQuote(number, design, lead, quote), logoImage()]);
      const link = id ? savedLink(id) : null;
      const pdf = makeQuotePdf(quote, lead, number, shot, pics, logo, { design, link }), url = URL.createObjectURL(pdf.blob);
      const a = document.createElement('a'); a.href = url; a.download = pdf.filename; a.click();
      try { localStorage.setItem(REMEMBER, JSON.stringify({ name: lead.name, company: lead.company, city: lead.city, phone: lead.phone, email: lead.email })); } catch { /* ignore */ }
      setSent({ state: 'done', number, url, filename: pdf.filename, link });
    } catch (e2) {
      console.error(e2); setSent({ state: 'idle' }); setErr('The quotation could not be created. Please try again.');
    }
  }
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the link can still be selected by hand */ } };

  return (
    <div className="scrim" role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="quote card" role="dialog" aria-modal="true" aria-label="Quotation">
        <header><div><h2>Your quotation</h2><p>{quote.area.toFixed(0)} m² · {quote.seats} seats · {quote.pieces} pieces</p></div><button className="x" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        {sent.state === 'done' ? (
          <div className="done">
            <div className="tick"><Icon name="check" size={28} /></div>
            <h3>Quotation {sent.number} is in your downloads</h3>
            <p>Prices are indicative. Burosys will confirm sizes, finishes and the final price with you.</p>
            {sent.link ? (
              <div className="reopen">
                <p>To change this layout later, scan the QR code on the PDF or open this link.</p>
                <div className="linkrow"><input readOnly value={sent.link} aria-label="Link to this design" onFocus={e => e.target.select()} /><button type="button" className="btn" onClick={() => void copy(sent.link!)}><Icon name={copied ? 'check' : 'copy'} size={16} />{copied ? 'Copied' : 'Copy'}</button></div>
              </div>
            ) : <p className="fine">The link to reopen this layout could not be made this time, so the PDF has no QR code. Everything else in it is complete.</p>}
            <div className="row2"><a className="btn" href={sent.url} download={sent.filename}><Icon name="download" size={16} />Download again</a><button className="btn primary" onClick={onClose}>Back to my plan</button></div>
          </div>
        ) : (
          <div className="quote-body">
            <div className="lines">
              {shot && <figure className="overview"><img src={shot.url} alt="Your office layout in 3D" /></figure>}
              <table>
                <thead><tr><th colSpan={2}>Item</th><th className="n">Qty</th><th className="n">Unit</th><th className="n">Amount</th></tr></thead>
                <tbody>{quote.lines.map(l => <tr key={l.key}><td className="pic">{pics[l.key] ? <img src={pics[l.key]} alt="" /> : <span className="ph" />}</td><td><b>{l.name}</b><span>{l.finish}</span></td><td className="n">{l.qty}</td><td className="n">{l.unit == null ? <em>On request</em> : inr(l.unit)}</td><td className="n">{l.amount == null ? '—' : inr(l.amount)}</td></tr>)}{quote.extras.map(x => <tr key={x.key}><td className="pic"><span className="ph" /></td><td><b>{x.name}</b><span>{x.finish}</span></td><td className="n">{x.qtyText}</td><td className="n"><em>On request</em></td><td className="n">—</td></tr>)}</tbody>
              </table>
              <dl className="sums">
                <div><dt>Subtotal</dt><dd>{inr(quote.subtotal)}</dd></div>
                <div><dt>GST @ {Math.round(GST_RATE * 100)}%</dt><dd>{inr(quote.gst)}</dd></div>
                <div className="grand"><dt>Indicative total</dt><dd>{inr(quote.total)}</dd></div>
              </dl>
              <p className="fine">{quote.onRequest > 0 ? `${quote.onRequest} piece${quote.onRequest > 1 ? 's are' : ' is'} priced on request and not in the total. ` : ''}Prices are indicative, before delivery and installation. Burosys confirms the final quotation after reviewing your site.</p>
            </div>
            <form className="lead" onSubmit={download} noValidate ref={form}>
              <h3>Download your quotation</h3>
              <p className="fine">Tell us who the quotation is for. Burosys uses these details to confirm your final price.</p>
              {field('name', 'Name', { autoComplete: 'name' })}
              {field('company', 'Company', { autoComplete: 'organization' })}
              {field('city', 'City', { autoComplete: 'address-level2' })}
              {field('phone', 'Phone', { type: 'tel', inputMode: 'tel', autoComplete: 'tel', placeholder: '98765 43210' })}
              {field('email', 'Email', { type: 'email', inputMode: 'email', autoComplete: 'email' }, true)}
              <label className="field"><span>Note for the quotation <span className="muted">(optional)</span></span><textarea rows={2} maxLength={600} value={c.notes} onChange={set('notes')} placeholder="Timeline, handover date, special requirements" /></label>
              <label className="tickbox"><input type="checkbox" checked={!!c.offers} onChange={e => setC(v => ({ ...v, offers: e.target.checked }))} /><span>Burosys may also send me offers and news. <span className="muted">(optional)</span></span></label>
              {err && <p className="alert" role="alert"><Icon name="warn" size={16} />{err}</p>}
              <button className="btn primary big" disabled={sent.state === 'working' || !quote.lines.length || Object.keys(pics).length < quote.lines.length}>{sent.state === 'working' ? 'Preparing your PDF…' : <><Icon name="download" size={18} />Download quotation (PDF)</>}</button>
              <p className="fine">When you download, your details and this layout are saved with Burosys. The team uses them to prepare your final quotation, and the QR code on the PDF opens this layout again.</p>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
