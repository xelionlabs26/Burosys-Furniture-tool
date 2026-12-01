import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadModels } from './three/models.ts';
import { App } from './ui/App.tsx';
import './ui/styles.css';

// start fetching real product models straight away, so they are ready by the time the 3D view opens
void loadModels();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
