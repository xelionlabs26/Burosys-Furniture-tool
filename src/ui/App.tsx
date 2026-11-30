import { lazy, Suspense, useEffect, useState } from 'react';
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

export function App() {
  const stage = useStore(s => s.stage);
  return (
    <>
      {stage === 'start' && <Start />}
      <Suspense fallback={<div className="loading"><div className="spinner" /></div>}>
        {stage === 'plan' && <PlanEditor />}
        {stage === 'studio' && <Studio />}
      </Suspense>
      <Toast />
    </>
  );
}
