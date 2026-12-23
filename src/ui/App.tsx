import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import type { Design } from '../model/types.ts';
import { fetchSaved, savedId } from '../quote/saved.ts';
import { useStore } from '../state/store.ts';
import { Start } from './Start.tsx';

// the 3D engine is the bulk of the download: keep it off the landing page
const PlanEditor = lazy(() => import('./PlanEditor.tsx').then(m => ({ default: m.PlanEditor })));
const Studio = lazy(() => import('./Studio.tsx').then(m => ({ default: m.Studio })));

declare const __BRIEF_TEST__: boolean;
/** the AI brief test, at /?brief; not in the live site's build */
const BriefTest = __BRIEF_TEST__ ? lazy(() => import('./BriefTest.tsx').then(m => ({ default: m.BriefTest }))) : null;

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
  // a link with a ?d= that is not a whole id: cut off when copied, or mistyped
  const [st, setSt] = useState<Link | null>(id ? { k: 'loading' } : new URLSearchParams(location.search).has('d') ? { k: 'error', text: 'This link is not complete. Copy the whole link from the quotation, or scan its QR code again.' } : null);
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

/** what stopped the planner, in words a customer can act on */
function troubleText(e: Error): { title: string; text: string } {
  const m = `${e.name} ${e.message}`;
  if (/dynamically imported module|importing a module script failed|error loading dynamically|failed to fetch|ChunkLoadError/i.test(m))
    return { title: 'The planner could not finish loading', text: 'Part of the page did not download. Check your internet connection, then try again. Your design is kept on this device.' };
  if (/webgl|WebGLRenderer/i.test(m))
    return { title: 'Your browser could not start the 3D view', text: 'Turn on hardware acceleration in your browser settings, or open the planner in another browser such as Chrome or Edge.' };
  return { title: 'Something went wrong', text: 'The planner stopped. Try again. If it keeps happening, start again with a new plan.' };
}

/**
 * Anything that goes wrong while the page is drawn ends here, never in a blank page: a part of the app that did not
 * download, a browser with no 3D, or a design the planner cannot show. The customer can try again or start afresh.
 */
class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error : new Error(String(error)) }; }
  componentDidCatch(error: unknown) { console.error('[planner]', error); }
  render() {
    const e = this.state.error; if (!e) return this.props.children;
    const t = troubleText(e);
    return (
      <main className="trouble">
        <div className="ask card" role="alert">
          <h2>{t.title}</h2>
          <p>{t.text}</p>
          <div className="row2">
            <button className="btn" onClick={() => { if (confirm('Start again with a new floor plan? The plan on this device will be cleared.')) useStore.getState().reset(); }}>Start again</button>
            <button className="btn primary" onClick={() => location.reload()}>Try again</button>
          </div>
        </div>
      </main>
    );
  }
}

export function App() {
  const stage = useStore(s => s.stage);
  const [brief, setBrief] = useState(() => !!BriefTest && new URLSearchParams(location.search).has('brief'));
  if (BriefTest && brief) return <Guard><Suspense fallback={null}><BriefTest close={() => { history.replaceState(null, '', location.pathname); setBrief(false); }} /></Suspense><Toast /></Guard>;
  return (
    <Guard>
      {stage === 'start' && <Start />}
      <Suspense fallback={<div className="loading"><div className="spinner" /></div>}>
        {stage === 'plan' && <PlanEditor />}
        {stage === 'studio' && <Studio />}
      </Suspense>
      <SavedLink />
      <Toast />
    </Guard>
  );
}
