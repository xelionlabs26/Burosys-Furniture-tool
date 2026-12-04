import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadModels } from './three/models.ts';
import { App } from './ui/App.tsx';
import './ui/styles.css';

// read the list of product models; each model is fetched only when its piece is first needed
void loadModels();

// for tools/make-thumbs.mjs: the catalogue pictures of every product that has a model, from the dev server
if (import.meta.env.DEV) (window as unknown as { burosysThumbs: () => Promise<Record<string, string>> }).burosysThumbs = async () => (await import('./three/models.ts')).modelPictures();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
