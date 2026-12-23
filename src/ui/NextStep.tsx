import { useEffect, useMemo, useRef, useState } from 'react';
import { stylesFor } from '../catalog/styles.ts';
import { isNarrow } from '../device.ts';
import { emptyRooms, layoutLine } from '../state/furnish.ts';
import { nextStep, teamNote } from '../state/next.ts';
import { useStore } from '../state/store.ts';
import { Icon } from './icons.tsx';

/**
 * What the 3D view says and offers over the model (fewer steps on screen, approved 23 Dec): the note about a CAD file
 * that opened straight in 3D, one next step at a time, and the design styles of "Furnish this office for me".
 */

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "Opened from your CAD file": what was read, with the floor plan one click away */
export function ReadNote() {
  const read = useStore(s => s.read), a = useStore.getState();
  if (!read) return null;
  const parts = [count(read.rooms, 'room'), count(read.doors, 'door'), ...(read.pieces ? [count(read.pieces, 'piece')] : [])];
  return (
    <div className="readnote card" role="status">
      <Icon name="check" size={18} />
      <div>
        <b>Opened from your CAD file</b>
        <p>{parts.slice(0, -1).join(', ')} and {parts[parts.length - 1]}, to scale.{read.pieces ? '' : ' No furniture is drawn on it.'}{read.check ? ` ${count(read.check, 'piece')} ${read.check === 1 ? 'has' : 'have'} no clear space where ${read.check === 1 ? 'it is' : 'they are'} drawn.` : ''}</p>
        <button className="link" onClick={() => a.setStage('plan')}>Check the floor plan</button>
      </div>
      <button className="x" onClick={a.closeRead} aria-label="Close"><Icon name="close" size={14} /></button>
    </div>
  );
}

/** the bar that offers the next step: on a phone a short pill above the panel. Out of the way while a piece is in hand or selected */
export function NextBar({ onReview, onFurnish }: { onReview: () => void; onFurnish: () => void }) {
  const design = useStore(s => s.design), busy = useStore(s => !!s.sel || !!s.placing || !!s.selWall), a = useStore.getState();
  const next = useMemo(() => nextStep(design), [design]);
  if (!next || busy) return null;
  const off = () => a.closeNext(next.step);
  // once the review has been opened its offer is done with: it stays at the top of the BOQ tab
  const act = next.step === 'drawing' ? () => { off(); onReview(); } : onFurnish;
  const [label, short] = { drawing: ['Review them', 'Review'], empty: ['Furnish it for me', 'Furnish it for me'], after: ['Try another style', 'Another style'] }[next.step];
  // one of the two texts shows, by the size of the screen
  return (
    <div className="nextbar" role="group" aria-label="Next step">
      <div className="nb-text" role="status"><b>{next.title}</b><span>{next.text}</span></div>
      <div className="nb-short" role="status">{next.short}</div>
      <button className="nb-go" onClick={act}><span>{label}</span><i>{short}</i></button>
      {next.step === 'after' ? <button className="nb-x" onClick={off} aria-label="Close"><Icon name="close" size={16} /></button>
        : <button className="nb-off" onClick={off} aria-label="Not now"><span>Not now</span><Icon name="close" size={16} /></button>}
    </div>
  );
}

/** "Furnish this office for me", or "Try another style" once it has been done: one click on a design style, one undo step */
export function StylePicker({ onClose, onTeam, onDone }: { onClose: () => void; onTeam: () => void; onDone: () => void }) {
  const design = useStore(s => s.design), furnishIn = useStore(s => s.furnishIn), box = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const empty = useMemo(() => emptyRooms(design).length, [design]), again = !!design.furnished, all = !design.items.length;
  const profile = design.profile ?? {}, styles = useMemo(() => stylesFor(profile.industry), [profile.industry]);
  useEffect(() => { box.current?.focus(); }, []);
  const go = (id: string) => {
    setBusy(id);
    // let the button show "Furnishing…" before the work, which takes a second or two on a large floor
    setTimeout(() => {
      const ok = furnishIn(id); setBusy(null); if (!ok) return;
      const f = useStore.getState().design.furnished, note = f && teamNote(f);
      // a phone's pill has no room for how the furnishing met the team size
      if (note && isNarrow()) useStore.getState().say(note);
      onDone();
    }, 30);
  };
  return (
    <div className="fp-wrap" onPointerDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <section className="furnishpick card" ref={box} tabIndex={-1} aria-label={again ? 'Try another style' : 'Furnish this office for me'} onKeyDown={e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); } }}>
        <header>
          <div><b>{again ? 'Try another style' : 'Furnish this office for me'}</b>
            <p>{again ? 'We take back what we placed and furnish the same rooms again. Pieces you added stay.' : `${all ? `All ${empty}` : empty} empty room${empty === 1 ? '' : 's'}, laid out by our planning guidance. You can change anything after.`}</p></div>
          <button className="x" disabled={!!busy} onClick={onClose} aria-label="Close"><Icon name="close" size={16} /></button>
        </header>
        <div className="fc-styles">
          {[...styles.suited, ...styles.more].map(s => (
            <button key={s.id} className={'fc-style' + ((again ? design.furnished!.style : profile.style) === s.id ? ' on' : '')} disabled={!!busy} onClick={() => go(s.id)}>
              <img src={`${import.meta.env.BASE_URL}styles/${s.id}.webp`} alt="" loading="lazy" />
              <span><b>{s.name}</b><small>{busy === s.id ? 'Furnishing…' : layoutLine(s.id)}</small></span>
            </button>
          ))}
        </div>
        <p className="hint">Workstations, cabins, meeting rooms and reception. Toilets, pantries and stores stay empty.{!profile.size && <> <button className="link" onClick={onTeam}>Tell us your team size</button> and we stop there.</>}</p>
      </section>
    </div>
  );
}
