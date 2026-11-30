import { useRef, useState } from 'react';
import { DetectError, detectPlan, readPlanFile, refineDetection } from '../ingest/files.ts';
import { detectedToPlan } from '../model/planTools.ts';
import { useStore } from '../state/store.ts';
import { Icon } from './icons.tsx';
import { Wordmark } from './Wordmark.tsx';

type Phase = { k: 'idle' } | { k: 'busy'; text: string } | { k: 'error'; text: string };

export function Start() {
  const { startPlan, loadSample } = useStore.getState();
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function handle(file: File) {
    try {
      setPhase({ k: 'busy', text: 'Opening your plan…' });
      const img = await readPlanFile(file);
      setPhase({ k: 'busy', text: 'Reading walls, rooms and doors…' });
      try {
        const det = await detectPlan(img);
        setPhase({ k: 'busy', text: 'Lining rooms up with your walls…' });
        const ref = await refineDetection(img, det);
        const { plan, widthM } = detectedToPlan(ref.det, img.bg.wPx, img.bg.hPx, ref.widthM);
        const known = ref.scaleFrom !== 'reader' || det.scale_confidence === 'high';
        const scale = ref.scaleFrom === 'cad' ? 'Scale taken from the CAD file.'
          : ref.scaleFrom === 'labels' ? 'Scale taken from the room sizes printed on your drawing.'
          : det.scale_confidence === 'high' ? `Scale read from the drawing (${det.scale_basis}).` : `Scale is an estimate (${det.scale_basis}) — check one dimension with the Set scale tool.`;
        startPlan(plan, { ...img.bg, mPerPx: widthM / img.bg.wPx, scaleKnown: known }, `Found ${plan.rooms.length} room${plan.rooms.length === 1 ? '' : 's'} and ${plan.openings.length} opening${plan.openings.length === 1 ? '' : 's'}. ${scale} ${det.notes.length > 180 ? det.notes.slice(0, 177).trimEnd() + '…' : det.notes} Compare it with your drawing underneath and fix anything that differs.`.replace(/\s+/g, ' ').trim());
      } catch (e) {
        if (e instanceof DetectError && e.code === 'not-a-plan') { setPhase({ k: 'error', text: e.message }); return; }
        const why = e instanceof DetectError ? e.message : 'The plan could not be read automatically.';
        startPlan({ height: 2.9, rooms: [], openings: [] }, img.bg, `${why} Your plan is shown as a background: set the scale, then draw each room over it.`);
      }
    } catch (e) {
      setPhase({ k: 'error', text: e instanceof Error ? e.message : 'That file could not be opened.' });
    }
  }

  const busy = phase.k === 'busy';
  return (
    <main className="start">
      <header className="start-top"><Wordmark /><span className="tag">Space Planner</span></header>
      <section className="start-body">
        <div className="start-copy">
          <h1>See your office furnished before you order.</h1>
          <p>Upload your floor plan. We turn it into a 3D model you can furnish with Burosys workstations, seating and tables, then give you an indicative quotation in minutes.</p>
          <ol className="steps">
            <li><b>1</b><span>Upload a plan<small>JPG, PNG, PDF or DXF</small></span></li>
            <li><b>2</b><span>Furnish in 3D<small>Drag, turn, pick finishes</small></span></li>
            <li><b>3</b><span>Get your quotation<small>Itemised PDF with GST</small></span></li>
          </ol>
        </div>
        <div className="start-card">
          <div className={'drop' + (over ? ' over' : '') + (busy ? ' busy' : '')}
            onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !busy) void handle(f); }}>
            {busy ? (
              <><div className="spinner" aria-hidden="true" /><p className="drop-title">{phase.text}</p><p className="drop-sub">This usually takes under a minute.</p></>
            ) : (
              <>
                <div className="drop-icon"><Icon name="upload" size={26} /></div>
                <p className="drop-title">Drop your office floor plan here</p>
                <p className="drop-sub">JPG, PNG, PDF or DXF · up to 40 MB</p>
                <button className="btn primary" onClick={() => input.current?.click()}>Choose a file</button>
                <input ref={input} type="file" hidden accept="image/*,.pdf,.dxf,application/pdf" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void handle(f); }} />
              </>
            )}
          </div>
          {phase.k === 'error' && <p className="alert" role="alert"><Icon name="warn" size={16} />{phase.text}</p>}
          <div className="start-alt">
            <button className="btn" disabled={busy} onClick={loadSample}><Icon name="sparkle" size={16} />Try a sample office</button>
            <button className="btn" disabled={busy} onClick={() => startPlan({ height: 2.9, rooms: [], openings: [] }, null, null)}><Icon name="edit" size={16} />Draw my own plan</button>
          </div>
          <p className="fine">Have a DWG? In AutoCAD choose Save As → DXF, or plot to PDF. Your plan is used only to build this model.</p>
        </div>
      </section>
    </main>
  );
}
