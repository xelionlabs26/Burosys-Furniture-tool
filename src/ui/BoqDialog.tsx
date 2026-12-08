import { useEffect, useMemo } from 'react';
import type { DrawingBoq, Item, Room } from '../model/types.ts';
import { BOQ_KINDS, OUTSIDE, boqByRoom, boqCsv, boqNote, boqNow, boqPlaced, boqSize, boqTotals } from '../quote/boq.ts';
import { Icon } from './icons.tsx';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/**
 * The bill of quantities of the CAD layout a design was started from: each type of furniture drawn,
 * how many, and the Burosys product placed for it. It is a count of the drawing, so it does not
 * change when pieces are moved or swapped afterwards; the quotation counts what is on the plan now.
 */
export function BoqDialog({ boq: opened, rooms, items, onClose }: { boq: DrawingBoq; rooms: Room[]; items: Item[]; onClose: () => void }) {
  // the drawing as opened, with what is placed for each drawn piece now (the review panel's choices)
  const boq = useMemo(() => boqNow(opened, items), [opened, items]);
  const t = useMemo(() => boqTotals(boq), [boq]), per = useMemo(() => boqByRoom(boq, rooms), [boq, rooms]);
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; addEventListener('keydown', key); return () => removeEventListener('keydown', key); }, [onClose]);
  const named = boq.lines.filter(l => l.kind !== 'other'), other = boq.lines.filter(l => l.kind === 'other');
  const download = () => {
    const url = URL.createObjectURL(new Blob([boqCsv(boq, rooms)], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a');
    a.href = url; a.download = `${boq.file.replace(/\.[a-z0-9]+$/i, '').replace(/[^\w.-]+/g, '-') || 'drawing'}-bill-of-quantities.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  return (
    <div className="scrim" role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="quote boq card" role="dialog" aria-modal="true" aria-label="Bill of quantities from your drawing">
        <header><div><h2>Bill of quantities from your drawing</h2><p>{plural(t.pieces, 'desk, table and storage piece', 'desks, tables and storage pieces')} · {plural(t.chairs, 'chair')} drawn · {plural(t.seatsPlaced, 'chair')} placed</p></div><button className="x" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        <div className="boq-body">
          {boq.from === 'picture'
            ? <p className="fine">We read this from your picture of the plan, <b>{boq.file}</b>, when it was opened. Check the counts before you rely on them. The last column shows what is placed for each now, after any choices in “Review furniture”. Moved and added pieces are in the quotation, not here.</p>
            : <p className="fine">This is what is drawn in <b>{boq.file}</b>, counted when the file was opened. The last column shows what is placed for each now, after any choices in “Review furniture”. Moved and added pieces are in the quotation, not here.</p>}
          <table className="main">
            <thead><tr><th>Drawn in the layout</th><th>Size</th><th className="n">Qty</th><th className="n">Seats at each</th><th>Burosys product placed</th></tr></thead>
            <tbody>{named.map((l, i) => { const note = boqNote(l); return (
              <tr key={i} className={l.fit}>
                <td><b>{BOQ_KINDS[l.kind]}</b>{l.block && <span>Block: {l.block}</span>}</td>
                <td className="size" data-label="Size">{boqSize(l)}</td>
                <td className="n" data-label="Qty">{l.qty}</td>
                <td className="n" data-label="Seats at each">{l.kind === 'chair' || !l.seats ? '–' : l.seats}</td>
                <td data-label="Placed"><b>{boqPlaced(l)}</b>{note && <span>{note}</span>}</td>
              </tr>); })}</tbody>
          </table>
          {per.length > 0 && <details open>
            <summary>Count by room: {plural(per.filter(r => r.room !== OUTSIDE).length, 'room')}{per.some(r => r.room === OUTSIDE) && ', and some pieces outside the rooms'}</summary>
            <p className="fine">Each piece drawn in your layout, counted in the room it stands in. Room names are the ones on your plan now.</p>
            <table className="short rooms">
              <thead><tr><th>Room and what is drawn there</th><th className="n">Qty</th></tr></thead>
              {per.map(r => <tbody key={r.room}>
                <tr className="room"><td><b>{r.room}</b></td><td className="n"><b>{r.total}</b></td></tr>
                {r.lines.map((l, i) => <tr key={i}><td>{l.label} · {l.size}{l.block && <span> · Block: {l.block}</span>}</td><td className="n">{l.qty}</td></tr>)}
              </tbody>)}
            </table>
          </details>}
          <h3>Burosys products placed</h3>
          <table className="short">
            <thead><tr><th>Product</th><th className="n">Qty</th></tr></thead>
            <tbody>{t.products.map(p => <tr key={p.sku}><td><b>{p.name}</b>{p.onRequest && <span>Price on request</span>}</td><td className="n">{p.qty}</td></tr>)}</tbody>
          </table>
          {other.length > 0 && <details>
            <summary>{plural(t.unknown, 'more shape')} on the furniture layers could not be named</summary>
            <p className="fine">These have no chairs at them and no note beside them, so nothing was placed. They are often storage, credenzas or pantry counters. Add them in 3D if you need them.</p>
            <table className="short"><thead><tr><th>Size</th><th className="n">Qty</th></tr></thead><tbody>{other.map((l, i) => <tr key={i}><td>{boqSize(l)}</td><td className="n">{l.qty}</td></tr>)}</tbody></table>
          </details>}
          {boq.blocks.length > 0 && <details>
            <summary>Blocks placed on the plan: {plural(boq.blocks.reduce((a, b) => a + b.count, 0), 'copy', 'copies')} of {plural(boq.blocks.length, 'block')}</summary>
            <p className="fine">Every block placed directly on this plan, as the BCOUNT command in AutoCAD counts them. A block inside another block is not counted on its own here, so a chair that is part of a group shows in the table above but not in this list.</p>
            <table className="short"><thead><tr><th>Block name</th><th className="n">Qty</th></tr></thead><tbody>{boq.blocks.map(b => <tr key={b.name}><td>{b.name}</td><td className="n">{b.count}</td></tr>)}</tbody></table>
          </details>}
        </div>
        <footer><button className="btn" onClick={onClose}>Close</button><button className="btn primary" onClick={download}><Icon name="download" size={16} />Download as CSV (Excel)</button></footer>
      </div>
    </div>
  );
}
