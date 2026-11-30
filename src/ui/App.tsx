import { lazy, Suspense, useEffect, useState } from 'react';
import { useStore } from '../state/store.ts';
import { Start } from './Start.tsx';

// the 3D engine is the bulk of the download: keep it off the landing page
const PlanEditor = lazy(() => import('./PlanEditor.tsx').then(m => ({ default: m.PlanEditor })));
const Studio = lazy(() => import('./Studio.tsx').then(m => ({ default: m.Studio })));

function Toast() {
  const toast = useStore(s => s.toast);
  const [shown, setShown] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => { if (!toast) return; setShown(toast); const t = setTimeout(() => setShown(null), 2600); return () => clearTimeout(t); }, [toast]);
  return <div className={'toast' + (shown ? ' show' : '')} role="status" aria-live="polite">{shown?.text}</div>;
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
