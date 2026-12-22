import { useEffect, useMemo } from 'react';
import type { DrawnChoice } from '../model/types.ts';
import { buildQuote, inr } from '../quote/quote.ts';
import { reviewOf, reviewSummary, type ReviewLine, type ReviewSection } from '../quote/review.ts';
import { useStore } from '../state/store.ts';
import { Icon } from './icons.tsx';

const SECTIONS: { id: ReviewSection; title: string; note: string; open: boolean }[] = [
  // rows drawn tighter than FLEXI's 1.2 m a person. A row at 1.2 m with an odd person a side (five a side on 6 m) is not
  // here since 22 Dec: it gets FLEXI and one end piece at the drawn size, and is listed under "fits"
  { id: 'tight', title: 'Rows with more seats than our workstations fit', open: true,
    note: 'Our FLEXI workstations give each person 1.2 m (3′11″) and come in pairs, two people a side on a shared desk. These rows have more seats than FLEXI fits in their length, so they are shown at the drawn size with every seat, priced on request. Choose FLEXI to use our workstations with fewer seats.' },
  { id: 'size', title: "Sizes we don't make", open: true,
    note: 'Nothing in our range is close to these sizes, or our nearest product is too large for the room the piece is drawn in. Keep the drawn size (Burosys will suggest a model), use our nearest product, or remove the piece.' },
  { id: 'fits', title: 'Rows that fit our workstations', open: false,
    note: 'These rows have FLEXI workstations with every drawn seat. FLEXI comes for two people a side, so a row with an odd person a side has one end piece at the drawn size, priced on request. You can show a whole row at the drawn size instead.' },
];

/**
 * "Furniture from your drawing": what was placed for each drawn piece, and the other ways it can be
 * furnished. A choice applies to every copy of that piece in the drawing, puts it back where it was
 * drawn, and is one undo step.
 */
export function FurnitureReview({ onClose, onShow }: { onClose: () => void; onShow: (srcs: string[]) => void }) {
  const design = useStore(s => s.design), { furnishDrawn, furnishAllDrawn } = useStore.getState();
  const r = useMemo(() => reviewOf(design), [design]), total = useMemo(() => buildQuote(design), [design]);
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; addEventListener('keydown', key); return () => removeEventListener('keydown', key); }, [onClose]);
  /** one undo step for the whole line: every copy of the drawn piece */
  const choose = (l: ReviewLine, c: DrawnChoice) => furnishDrawn(l.srcs, c);
  const anyFlexi = r.lines.some(l => l.options.some(o => o.choice === 'flexi' && !o.on));
  const anyDrawn = r.lines.some(l => l.options.some(o => o.choice === 'drawn' && !o.on));
  return (
    <div className="scrim" role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="quote boq review card" role="dialog" aria-modal="true" aria-label="Furniture from your drawing">
        <header>
          <div><h2>Furniture from your drawing</h2><p>{reviewSummary(r)} Indicative total {inr(total.subtotal)} before GST{total.onRequest ? `, plus ${total.onRequest} priced on request` : ''}.</p></div>
          <button className="x" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>
        <div className="boq-body">
          {!r.lines.length ? <p className="fine">Every piece in your drawing has one match in our range, so there is nothing to choose here.</p> : <>
            <div className="rv-all">
              <button className="btn sm" disabled={!anyFlexi} onClick={() => furnishAllDrawn('flexi')}>Use FLEXI wherever it fits</button>
              <button className="btn sm" disabled={!anyDrawn} onClick={() => furnishAllDrawn('drawn')}>Keep everything as drawn</button>
            </div>
            {SECTIONS.map(s => { const lines = r.lines.filter(l => l.section === s.id); return lines.length > 0 && (
              <details key={s.id} open={s.open}>
                <summary>{s.title} ({lines.reduce((a, l) => a + l.srcs.length, 0)})</summary>
                <p className="fine">{s.note}</p>
                <ul className="rv-lines">{lines.map(l => (
                  <li key={l.key}>
                    <div className="rv-what">
                      <b>{l.label}{l.srcs.length > 1 ? ` × ${l.srcs.length}` : ''}</b>
                      <span>{l.size}{l.seatsDrawn ? ` · ${l.seatsDrawn} seat${l.seatsDrawn === 1 ? '' : 's'} drawn` : ''}{l.srcs.length > 1 ? ' · a choice applies to all of them' : ''}</span>
                      <button className="linkish" onClick={() => onShow(l.srcs)}>Show</button>
                    </div>
                    <div className="rv-opts" role="radiogroup" aria-label={l.label}>{l.options.map(o => (
                      <button key={o.choice} role="radio" aria-checked={o.on} className={'rv-opt' + (o.on ? ' on' : '')} onClick={() => !o.on && choose(l, o.choice)}>
                        <i aria-hidden="true">{o.on && <Icon name="check" size={13} />}</i>
                        <span><b>{o.title}</b><small>{o.detail}</small></span>
                        <em>{o.choice === 'removed' ? '' : o.price == null ? 'On request' : inr(o.price * l.srcs.length) + (l.srcs.length > 1 ? ` for ${l.srcs.length}` : '') + (o.request ? ` + ${o.request * l.srcs.length} on request` : '')}</em>
                      </button>))}
                    </div>
                  </li>))}
                </ul>
              </details>); })}
            <p className="fine">A changed piece goes back to where it was drawn, even if you moved it. Undo takes a change back. Prices are before GST.</p>
          </>}
        </div>
      </div>
    </div>
  );
}
