import { useMemo, useState } from 'react';
import { buildQuote, GST_RATE, inr, quoteNumber, type Customer } from '../quote/quote.ts';
import { useStore } from '../state/store.ts';
import { Icon } from './icons.tsx';
import { getEngine } from './Studio.tsx';

type Sent = { state: 'idle' } | { state: 'working' } | { state: 'done'; number: string; url: string; filename: string };
const EMPTY: Customer = { name: '', company: '', email: '', phone: '', city: '', notes: '' };
const REMEMBER = 'burosys.planner.contact';

/** The quotation: item list with totals, optional details to print on it, and a PDF download. Nothing leaves the browser. */
export function QuoteDialog({ onClose }: { onClose: () => void }) {
  const design = useStore(s => s.design);
  const quote = useMemo(() => buildQuote(design), [design]);
  const [c, setC] = useState<Customer>(() => { try { const s = JSON.parse(localStorage.getItem(REMEMBER) || '{}'); return { ...EMPTY, name: s.name ?? '', company: s.company ?? '', city: s.city ?? '' }; } catch { return EMPTY; } });
  const [sent, setSent] = useState<Sent>({ state: 'idle' });
  const [err, setErr] = useState('');
  const set = (k: keyof Customer) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setC(v => ({ ...v, [k]: e.target.value }));

  async function download(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setSent({ state: 'working' });
    try {
      const number = quoteNumber(), eng = getEngine();
      useStore.getState().select(null);
      const canvas = document.querySelector<HTMLCanvasElement>('canvas.gl');
      const shot = eng && canvas ? { url: eng.snapshot('image/jpeg', 0.88, true), w: canvas.width, h: canvas.height } : null;
      const { makeQuotePdf } = await import('../quote/pdf.ts');
      const pdf = makeQuotePdf(quote, c, number, shot), url = URL.createObjectURL(pdf.blob);
      const a = document.createElement('a'); a.href = url; a.download = pdf.filename; a.click();
      try { localStorage.setItem(REMEMBER, JSON.stringify({ name: c.name, company: c.company, city: c.city })); } catch { /* ignore */ }
      setSent({ state: 'done', number, url, filename: pdf.filename });
    } catch (e2) {
      console.error(e2); setSent({ state: 'idle' }); setErr('The quotation could not be created. Please try again.');
    }
  }

  return (
    <div className="scrim" role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="quote card" role="dialog" aria-modal="true" aria-label="Quotation">
        <header><div><h2>Your quotation</h2><p>{quote.area.toFixed(0)} m² · {quote.seats} seats · {quote.pieces} pieces</p></div><button className="x" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        {sent.state === 'done' ? (
          <div className="done">
            <div className="tick"><Icon name="check" size={28} /></div>
            <h3>Quotation {sent.number} is in your downloads</h3>
            <p>Prices are indicative. Share the PDF with Burosys to confirm sizes, finishes and the final price.</p>
            <div className="row2"><a className="btn" href={sent.url} download={sent.filename}><Icon name="download" size={16} />Download again</a><button className="btn primary" onClick={onClose}>Back to my plan</button></div>
          </div>
        ) : (
          <div className="quote-body">
            <div className="lines">
              <table>
                <thead><tr><th>Item</th><th className="n">Qty</th><th className="n">Unit</th><th className="n">Amount</th></tr></thead>
                <tbody>{quote.lines.map(l => <tr key={l.key}><td><b>{l.name}</b><span>{l.finish}</span></td><td className="n">{l.qty}</td><td className="n">{l.unit == null ? <em>On request</em> : inr(l.unit)}</td><td className="n">{l.amount == null ? '—' : inr(l.amount)}</td></tr>)}</tbody>
              </table>
              <dl className="sums">
                <div><dt>Subtotal</dt><dd>{inr(quote.subtotal)}</dd></div>
                <div><dt>GST @ {Math.round(GST_RATE * 100)}%</dt><dd>{inr(quote.gst)}</dd></div>
                <div className="grand"><dt>Indicative total</dt><dd>{inr(quote.total)}</dd></div>
              </dl>
              <p className="fine">{quote.onRequest > 0 ? `${quote.onRequest} piece${quote.onRequest > 1 ? 's are' : ' is'} priced on request and not in the total. ` : ''}Prices are indicative, before delivery and installation. Burosys confirms the final quotation after reviewing your site.</p>
            </div>
            <form className="lead" onSubmit={download} noValidate>
              <h3>Download your quotation</h3>
              <p className="fine">Add your details to print them on the PDF, or leave them blank.</p>
              <label className="field"><span>Name <span className="muted">(optional)</span></span><input autoComplete="name" value={c.name} onChange={set('name')} /></label>
              <label className="field"><span>Company <span className="muted">(optional)</span></span><input autoComplete="organization" value={c.company} onChange={set('company')} /></label>
              <label className="field"><span>City <span className="muted">(optional)</span></span><input autoComplete="address-level2" value={c.city} onChange={set('city')} /></label>
              <label className="field"><span>Note for the quotation <span className="muted">(optional)</span></span><textarea rows={2} value={c.notes} onChange={set('notes')} placeholder="Timeline, handover date, special requirements" /></label>
              {err && <p className="alert" role="alert"><Icon name="warn" size={16} />{err}</p>}
              <button className="btn primary big" disabled={sent.state === 'working' || !quote.lines.length}>{sent.state === 'working' ? 'Preparing your PDF…' : <><Icon name="download" size={18} />Download quotation (PDF)</>}</button>
              <p className="fine">The PDF is created in your browser. Nothing is sent anywhere.</p>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
