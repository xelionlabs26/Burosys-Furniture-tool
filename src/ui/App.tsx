import { lazy, Suspense, useEffect, useState } from 'react';
import type { Design } from '../model/types.ts';
import { fetchSaved, savedId } from '../quote/saved.ts';
import { useStore } from '../state/store.ts';
import { Start } from './Start.tsx';

// the 3D engine is the bulk of the download: keep it off the landing page
const PlanEditor = lazy(() => import('./PlanEditor.tsx').then(m => ({ default: m.PlanEditor })));
const Studio = lazy(() => import('./Studio.tsx').then(m => ({ default: m.Studio })));

function Toast() {
  const toast = useStore(s => s.toast);
  const [show, setShow] = useState(false);
  useEffect(() => { if (!toast) return; setShow(true); const t = setTimeout(() => setShow(false), 2600); return () => clearTimeout(t); }, [toast]);
  // the text stays while the pill fades out, so it never shows empty
  return <div className={'toast' + (show ? ' show' : '')} role="status" aria-live="polite">{toast?.text}</div>;
}

type Link = { k: 'loading' } | { k: 'ask'; design: Design; number: string } | { k: 'error'; text: string };
/**
 * A link from a quotation (`?d=<id>`, the QR code on the PDF) opens the design saved with it.
 * A design already in this browser is never replaced without asking.
 */
function SavedLink() {
  const [id] = useState(() => savedId(location.search));
  const [st, setSt] = useState<Link | null>(id ? { k: 'loading' } : null);
  /** the address goes back to the plain one, so a reload does not open the saved design over later changes */
  const finish = () => { history.replaceState(null, '', location.pathname); setSt(null); };
  const open = (design: Design, number: string) => {
    const s = useStore.getState();
    if (s.openSaved(design)) { s.say(number ? `Quotation ${number} is open. Changes are kept on this device.` : 'Your saved design is open.'); finish(); }
    else setSt({ k: 'error', text: 'This saved design could not be opened.' });
  };
  useEffect(() => {
    if (!id) return; let live = true;
    void fetchSaved(id).then(r => {
      if (!live) return;
      if (!r.ok) setSt({ k: 'error', text: r.error });
      else if (useStore.getState().design.plan.rooms.length) setSt({ k: 'ask', design: r.design, number: r.number });
      else open(r.design, r.number);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!st) return null;
  return (
    <div className="scrim" role="presentation">
      <div className="ask card" role="dialog" aria-modal="true" aria-label="Saved design">
        {st.k === 'loading' && <><div className="spinner" /><h2>Opening your saved design…</h2></>}
        {st.k === 'ask' && <>
          <h2>Open the saved design?</h2>
          <p>There is already a design on this device. Opening {st.number ? `quotation ${st.number}` : 'the saved design'} replaces it.</p>
          <div className="row2"><button className="btn" onClick={finish}>Keep my current design</button><button className="btn primary" onClick={() => open(st.design, st.number)}>Open the saved design</button></div>
        </>}
        {st.k === 'error' && <><h2>We could not open this design</h2><p>{st.text}</p><button className="btn primary" onClick={finish}>Continue</button></>}
      </div>
    </div>
  );
}

export function App() {
  const stage = useStore(s => s.stage);
  return (
    <>
      {stage === 'start' && <Start />}
      <Suspense fallback={<div className="loading"><div className="spinner" /></div>}>
        {stage === 'plan' && <PlanEditor />}
        {stage === 'studio' && <Studio />}
      </Suspense>
      <SavedLink />
      <Toast />
    </>
  );
}
