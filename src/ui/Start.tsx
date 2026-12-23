import { useEffect, useRef, useState } from 'react';
import { PRODUCT, PRODUCTS, cadProduct, defaultFinish } from '../catalog/products.ts';
import { nameRooms, typeByFurniture } from '../ingest/cad/labels.ts';
import { withGlass } from '../ingest/cad/glass.ts';
import { DetectError, detectFurniture, detectPlan, readPlanFile, refineDetection, type PlanChoice, type PlanImage } from '../ingest/files.ts';
import { furnitureFromAnswer } from '../ingest/imageFurniture.ts';
import { detectedToPlan, regularize } from '../model/planTools.ts';
import { openDrawn, type Opened } from '../state/drawn.ts';
import { uid, type DrawingBoq, type Item, type Plan } from '../model/types.ts';
import { opensIn3D } from '../state/next.ts';
import { useStore } from '../state/store.ts';
import { Icon } from './icons.tsx';
import { TeamChat } from './TeamChat.tsx';
import { Wordmark } from './Wordmark.tsx';
import { TOUCH } from '../device.ts';

type Phase = { k: 'idle' } | { k: 'busy'; text: string } | { k: 'error'; text: string } | { k: 'choose'; plans: PlanChoice[]; pick: (i: number) => void }
  /** the plan is read, and waits while the visitor finishes the chat */
  | { k: 'ready'; open: () => void };
/** the chat about the visitor's team appears when reading a plan takes longer than this */
const CHAT_AFTER_MS = 3000;
/** a picture plan opens with its rooms alone when the furniture is not read this long after the start */
const FURNITURE_WAIT_MS = 90_000;
const catalog = () => PRODUCTS.filter(p => !p.hidden);

/** furniture read from a CAD layout, as pieces of the design */
function itemsOf(img: PlanImage): Item[] {
  return (img.furniture?.items ?? []).flatMap(f => { const p = PRODUCT[f.sku] ?? cadProduct(f.sku); return p ? [{ id: uid('f'), sku: f.sku, x: f.x, z: f.z, r: f.r, fin: defaultFinish(p), ...(f.src ? { src: f.src } : {}) }] : []; });
}
/** the count of what is drawn in a CAD layout, kept with the design */
function boqOf(img: PlanImage, picture = false): DrawingBoq | undefined {
  const f = img.furniture, r = f?.report; if (!f || !r?.boq.length) return undefined;
  const choices = Object.keys(f.alts).length ? { alts: f.alts, chosen: { ...r.chosen } } : {};
  return { file: img.bg.name, lines: r.boq, blocks: r.blocks, ...(picture ? { from: 'picture' as const } : {}), ...choices };
}
/** "2 pieces are shown at the drawn size: our product is larger than the room allows. We left out 6 pieces drawn outside the rooms." */
function fitNote(f: Opened): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return (f.resized ? ` ${n(f.resized, 'piece is', 'pieces are')} shown at the drawn size, because our product is larger than the room allows: the review of your furniture offers our product again.` : '')
    + (f.moved ? ` ${n(f.moved, 'piece was', 'pieces were')} moved a little to stand clear of the walls.` : '')
    + (f.left ? ` We left out ${n(f.left, 'piece', 'pieces')} drawn outside the rooms.` : '')
    + (f.stuck + f.tight ? ` ${n(f.stuck + f.tight, 'piece has', 'pieces have')} no room to stand clear where ${f.stuck + f.tight === 1 ? 'it is' : 'they are'} drawn: check ${f.stuck + f.tight === 1 ? 'it' : 'them'} in 3D.` : '');
}
/** one plain sentence about what was found in the drawing; `picture` when the AI reader read it from a picture */
function furnitureNote(img: PlanImage, items: Item[], picture = false): string {
  const r = img.furniture?.report; if (!r || !items.length) return '';
  const chairs = r.chairsPlaced, others = items.length - chairs, short = r.shortRows.reduce((a, s) => a + s.drawn - s.placed, 0);
  return `${picture ? 'We read your furniture from the picture too' : 'Your furniture is placed too'}: ${others} desk${others === 1 ? '' : 's'}, tables and storage pieces and ${chairs} chair${chairs === 1 ? '' : 's'}, matched to Burosys products.`
    + (short ? ` Your rows seat ${short} more ${short === 1 ? 'person' : 'people'} than our current workstation sizes fit.` : '')
    + (r.tight ? ` ${r.tight} row${r.tight === 1 ? ' has' : 's have'} more seats than our workstations fit in ${r.tight === 1 ? 'its' : 'their'} length (1.2 m (3′11″) a person, two a side on a shared desk), so ${r.tight === 1 ? 'it is' : 'they are'} shown at the drawn size with every seat.` : '')
    + (r.planning > r.tight ? ` ${r.planning - r.tight}${r.tight ? ' other' : ''} piece${r.planning - r.tight === 1 ? ' is' : 's are'} shown at the drawn size.` : '')
    + (r.planning ? ' Burosys will suggest the closest model.' : '')
    + leftOut(r.left)
    + (picture ? ' Check the counts before you rely on them.' : '');
}
/** "We left out 2 rugs and 14 plants: they are decor, not furniture." */
function leftOut(left: { rugs: number; plants: number; decor: number } | undefined): string {
  if (!left) return '';
  const parts = [[left.rugs, 'rug'], [left.plants, 'plant'], [left.decor, 'other decor piece']].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`);
  if (!parts.length) return '';
  return ` We left out ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}: ${left.rugs + left.plants + left.decor === 1 ? 'it is' : 'they are'} decor, not furniture.`;
}

export function Start() {
  const { startPlan, loadSample } = useStore.getState();
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // the chat: shown once reading takes a while; `talking` while the visitor is in the middle of it (answered something, not yet picked a look)
  const [chat, setChat] = useState(false), talking = useRef(false), chatOn = useRef(false);
  chatOn.current = chat;
  useEffect(() => {
    if (phase.k === 'idle' || phase.k === 'error') { setChat(false); talking.current = false; return; }
    if (phase.k !== 'busy' || chat) return;
    const t = setTimeout(() => setChat(true), CHAT_AFTER_MS);
    return () => clearTimeout(t);
  }, [phase.k, chat]);
  /** open the plan that was read. A visitor in the middle of the chat is told it is ready and opens it when they like; anyone else goes straight in */
  const open = (go: () => void) => { if (chatOn.current && talking.current) setPhase({ k: 'ready', open: go }); else go(); };

  async function handle(file: File) {
    try {
      setPhase({ k: 'busy', text: 'Opening your plan…' });
      const started = Date.now();
      const img = await readPlanFile(file, {
        catalog: catalog(),
        choosePlan: plans => new Promise<number>(pick => setPhase({ k: 'choose', plans, pick: i => { setPhase({ k: 'busy', text: 'Opening your plan…' }); pick(i); } })),
      });
      const items = itemsOf(img), about = furnitureNote(img, items), boq = boqOf(img);
      setPhase({ k: 'busy', text: 'Reading walls, rooms and doors…' });
      if (img.cadPlan) {
        // a CAD file whose walls close: rooms, doors and scale come straight from the drawing
        // the glass goes in last, onto the walls as they stand after the rooms were squared up
        const plan = withGlass(typeByFurniture(nameRooms(regularize(img.cadPlan, 0.18, false), img.labels ?? []), img.furniture?.report.boq ?? []), img.cadGlass ?? []);
        const doors = plan.openings.filter(o => o.kind === 'door' || o.kind === 'glassdoor').length;
        const shell = img.cadShell ? 'Your drawing shows no outer walls, so we drew a boundary round it: check the outer walls.' : '';
        // nothing opens standing in a wall: moved, turned, shown at its drawn size, or left out when it is drawn outside the rooms
        const fit = openDrawn(items, boq, plan, img.furniture?.spare);
        const note = `Found ${plan.rooms.length} room${plan.rooms.length === 1 ? '' : 's'} and ${doors} door${doors === 1 ? '' : 's'} in your CAD file, to scale. ${shell} ${about}${fitNote(fit)} Compare it with your drawing underneath and fix anything that differs.`.replace(/\s+/g, ' ').trim();
        // a drawing that reads cleanly opens in 3D, with the floor plan one click away; any other opens in the plan, to be checked
        const read = opensIn3D(plan, !!img.cadShell) ? { rooms: plan.rooms.length, doors, pieces: fit.items.length, check: fit.stuck + fit.tight } : undefined;
        open(() => startPlan(plan, img.bg, note, fit.items, fit.boq, read));
        return;
      }
      // a picture or PDF: the furniture is read by a second call, side by side with the rooms
      const furnCall = img.cad ? null : detectFurniture(img).catch((e: unknown) => e instanceof Error ? e : new Error(String(e)));
      try {
        const det = await detectPlan(img);
        setPhase({ k: 'busy', text: 'Lining rooms up with your walls…' });
        const ref = await refineDetection(img, det);
        const read = detectedToPlan(ref.det, img.bg.wPx, img.bg.hPx, ref.widthM), widthM = read.widthM;
        const plan = img.labels ? nameRooms(read.plan, img.labels) : read.plan;
        const known = ref.scaleFrom !== 'reader' || det.scale_confidence === 'high';
        const scale = ref.scaleFrom === 'cad' ? 'Scale taken from the CAD file.'
          : ref.scaleFrom === 'labels' ? 'Scale taken from the room sizes printed on your drawing.'
          : det.scale_confidence === 'high' ? `Scale read from the drawing (${det.scale_basis}).` : `Scale is an estimate (${det.scale_basis}) — check one dimension with the Set scale tool.`;
        let placed = items, said = about, counted = boq;
        if (furnCall) {
          setPhase({ k: 'busy', text: 'Your rooms are ready. Placing your furniture…' });
          const got = await Promise.race([furnCall, new Promise<null>(done => setTimeout(() => done(null), Math.max(0, FURNITURE_WAIT_MS - (Date.now() - started))))]);
          if (got && !(got instanceof Error)) {
            try {
              img.furniture = furnitureFromAnswer(got, plan, img.bg.wPx, img.bg.hPx, widthM, catalog());
              placed = itemsOf(img); said = furnitureNote(img, placed, true); counted = boqOf(img, true);
            } catch (e) { console.warn('Furniture from the picture could not be placed:', e); }
            if (!placed.length) said = 'We found no furniture drawn on your plan. Add it from the catalogue in 3D.';
          } else said = 'We could not read the furniture this time, so the rooms are empty. Add furniture from the catalogue in 3D.';
        }
        const fit = openDrawn(placed, counted, plan, img.furniture?.spare);
        const note = `Found ${plan.rooms.length} room${plan.rooms.length === 1 ? '' : 's'} and ${plan.openings.length} opening${plan.openings.length === 1 ? '' : 's'}. ${scale} ${det.notes.length > 180 ? det.notes.slice(0, 177).trimEnd() + '…' : det.notes} ${said}${fitNote(fit)} Compare it with your drawing underneath and fix anything that differs.`.replace(/\s+/g, ' ').trim();
        open(() => startPlan(plan, { ...img.bg, mPerPx: widthM / img.bg.wPx, scaleKnown: known }, note, fit.items, fit.boq));
      } catch (e) {
        if (e instanceof DetectError && e.code === 'not-a-plan') { setPhase({ k: 'error', text: e.message }); return; }
        const why = e instanceof DetectError ? e.message : 'The plan could not be read automatically.';
        const note = `${why} Your plan is shown as a background: ${img.bg.scaleKnown ? '' : 'set the scale, then '}draw each room over it.${items.length ? ` The furniture in your drawing (${items.length} pieces) will appear in the rooms you draw.` : ''}`;
        open(() => startPlan({ height: 2.9, rooms: [], openings: [] }, img.bg, note, items, boq));
      }
    } catch (e) {
      setPhase({ k: 'error', text: e instanceof Error ? e.message : 'That file could not be opened.' });
    }
  }

  const busy = phase.k === 'busy' || phase.k === 'choose' || phase.k === 'ready';
  return (
    <main className="start">
      <header className="start-top"><Wordmark /><span className="tag">Space Planner</span></header>
      <section className="start-body">
        {chat ? <div className="start-chat"><TeamChat waiting ready={phase.k === 'ready'} onAnswer={end => { talking.current = !end; }} onOpen={phase.k === 'ready' ? phase.open : undefined} /></div> : <div className="start-copy">
          <h1>See your office furnished before you order.</h1>
          <p>Upload your floor plan. We turn it into a 3D model you can furnish with Burosys workstations, seating and tables, then give you an indicative quotation in minutes.</p>
          <ol className="steps">
            <li><b>1</b><span>Upload a plan<small>JPG, PNG, PDF, DXF or DWG</small></span></li>
            <li><b>2</b><span>Furnish in 3D<small>Drag, turn, pick finishes</small></span></li>
            <li><b>3</b><span>Get your quotation<small>Itemised PDF with GST</small></span></li>
          </ol>
        </div>}
        <div className="start-card">
          <div className={'drop' + (over ? ' over' : '') + (busy ? ' busy' : '')}
            onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !busy) void handle(f); }}>
            {phase.k === 'choose' ? (
              <>
                <p className="drop-title">This file has {phase.plans.length} plans. Which one?</p>
                <div className="plan-choices">{phase.plans.map((c, i) => <button key={i} className="plan-choice" onClick={() => phase.pick(i)}><img src={c.url} alt={`Plan ${i + 1}`} /><span>Plan {i + 1} · {c.label}</span></button>)}</div>
              </>
            ) : phase.k === 'ready' ? (
              <><div className="tick"><Icon name="check" size={28} /></div><p className="drop-title">Your plan is ready</p><p className="drop-sub">Finish the questions if you like, or open it now.</p><button className="btn primary" onClick={phase.open}>Open my plan<Icon name="arrow" size={16} /></button></>
            ) : phase.k === 'busy' ? (
              <><div className="spinner" aria-hidden="true" /><p className="drop-title">{phase.text}</p><p className="drop-sub">This usually takes under a minute.</p></>
            ) : (
              <>
                <div className="drop-icon"><Icon name="upload" size={26} /></div>
                <p className="drop-title">{TOUCH ? 'Choose your office floor plan' : 'Drop your office floor plan here'}</p>
                <p className="drop-sub">JPG, PNG, PDF, DXF or DWG · up to 40 MB</p>
                <button className="btn primary" onClick={() => input.current?.click()}>Choose a file</button>
                <input ref={input} type="file" hidden accept="image/*,.pdf,.dxf,.dwg,application/pdf" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void handle(f); }} />
              </>
            )}
          </div>
          {phase.k === 'error' && <p className="alert" role="alert"><Icon name="warn" size={16} />{phase.text}</p>}
          <div className="start-alt">
            <button className="btn" disabled={busy} onClick={loadSample}><Icon name="sparkle" size={16} />Try a sample office</button>
            <button className="btn" disabled={busy} onClick={() => startPlan({ height: 2.9, rooms: [], openings: [] }, null, null)}><Icon name="edit" size={16} />Draw my own plan</button>
          </div>
          <p className="fine">Your plan opens with the furniture drawn on it already placed. CAD files (DXF, DWG) are read on your own computer. Your plan is used only to build this model.</p>
        </div>
      </section>
    </main>
  );
}
