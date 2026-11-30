import * as THREE from 'three';
import { FINISHES, type Finish } from '../catalog/finishes.ts';

const texCache = new Map<string, THREE.Texture>();
const matCache = new Map<string, THREE.MeshStandardMaterial>();

function rng(seed: number) { let s = seed || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

function paint(f: Finish): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!; const r = rng(f.id.length * 97 + f.id.charCodeAt(1) * 13);
  g.fillStyle = f.a; g.fillRect(0, 0, 256, 256);
  switch (f.tex) {
    case 'wood': {
      for (let i = 0; i < 90; i++) {
        g.strokeStyle = f.b; g.globalAlpha = 0.08 + r() * 0.22; g.lineWidth = 0.6 + r() * 1.6;
        const y = r() * 256, wob = 2 + r() * 5; g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= 256; x += 32) g.lineTo(x, y + Math.sin(x / 40 + i) * wob);
        g.stroke();
      }
      break;
    }
    case 'weave': case 'mesh': {
      const step = f.tex === 'mesh' ? 6 : 4;
      g.globalAlpha = f.tex === 'mesh' ? 0.5 : 0.22; g.fillStyle = f.b;
      for (let y = 0; y < 256; y += step) for (let x = (y / step) % 2 ? step / 2 : 0; x < 256; x += step) g.fillRect(x, y, step / 2, step / 2);
      g.globalAlpha = 0.08; for (let i = 0; i < 900; i++) { g.fillStyle = r() > 0.5 ? '#fff' : '#000'; g.fillRect(r() * 256, r() * 256, 1.5, 1.5); }
      break;
    }
    case 'carpet': {
      g.globalAlpha = 0.16; for (let i = 0; i < 5200; i++) { g.fillStyle = r() > 0.5 ? f.b : '#ffffff'; g.fillRect(r() * 256, r() * 256, 1.6, 1.6); }
      g.globalAlpha = 0.5; g.strokeStyle = f.b; g.lineWidth = 2; g.strokeRect(1, 1, 126, 126); g.strokeRect(129, 1, 126, 126); g.strokeRect(1, 129, 126, 126); g.strokeRect(129, 129, 126, 126);
      break;
    }
    case 'terrazzo': {
      const cols = [f.b, '#8b8f95', '#d9b07f', '#5c6a70', '#f6f2ea'];
      for (let i = 0; i < 420; i++) { g.globalAlpha = 0.55 + r() * 0.35; g.fillStyle = cols[(r() * cols.length) | 0]; g.beginPath(); g.ellipse(r() * 256, r() * 256, 1.2 + r() * 3.6, 1 + r() * 2.4, r() * 3, 0, 7); g.fill(); }
      break;
    }
    case 'concrete': {
      for (let i = 0; i < 60; i++) { g.globalAlpha = 0.05 + r() * 0.07; g.fillStyle = r() > 0.5 ? f.b : '#ffffff'; g.beginPath(); g.ellipse(r() * 256, r() * 256, 20 + r() * 50, 12 + r() * 36, r() * 3, 0, 7); g.fill(); }
      break;
    }
    case 'marble': {
      for (let i = 0; i < 16; i++) { g.globalAlpha = 0.12 + r() * 0.2; g.strokeStyle = f.b; g.lineWidth = 0.5 + r() * 1.8; let x = r() * 256, y = 0; g.beginPath(); g.moveTo(x, y); while (y < 256) { x += (r() - 0.5) * 34; y += 10 + r() * 22; g.lineTo(x, y); } g.stroke(); }
      break;
    }
    default: {
      g.globalAlpha = 0.035; for (let i = 0; i < 700; i++) { g.fillStyle = r() > 0.5 ? '#fff' : '#000'; g.fillRect(r() * 256, r() * 256, 2, 2); }
    }
  }
  return c;
}

export function textureFor(id: string): THREE.Texture {
  let t = texCache.get(id);
  if (!t) {
    const f = FINISHES[id] ?? FINISHES['lam-white'];
    t = new THREE.CanvasTexture(paint(f));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    texCache.set(id, t);
  }
  return t;
}

/** One shared material per finish. Never disposed: there are only a few dozen. */
export function materialFor(id: string): THREE.MeshStandardMaterial {
  let m = matCache.get(id);
  if (!m) {
    const f = FINISHES[id] ?? FINISHES['lam-white'];
    m = new THREE.MeshStandardMaterial({ map: textureFor(f.id), roughness: f.rough, metalness: f.metal ?? 0 });
    m.userData.finish = f.id;
    matCache.set(id, m);
  }
  return m;
}

/** CSS background for a swatch button, so the UI matches the 3D finish without loading images. */
export function swatchCss(id: string): string {
  const f = FINISHES[id]; if (!f) return '#ccc';
  if (f.tex === 'wood') return `repeating-linear-gradient(8deg, ${f.a} 0 5px, ${f.b} 5px 6px, ${f.a} 6px 11px)`;
  if (f.tex === 'weave' || f.tex === 'mesh' || f.tex === 'carpet') return `radial-gradient(${f.b} 1px, transparent 1.4px) 0 0/5px 5px, ${f.a}`;
  if (f.tex === 'terrazzo') return `radial-gradient(${f.b} 1.5px, transparent 2px) 0 0/9px 9px, radial-gradient(#8b8f95 1.2px, transparent 1.6px) 4px 5px/11px 11px, ${f.a}`;
  if (f.tex === 'marble') return `linear-gradient(115deg, transparent 40%, ${f.b} 41%, transparent 43%, transparent 70%, ${f.b} 71%, transparent 72%), ${f.a}`;
  if (f.metal && f.metal > 0.5) return `linear-gradient(135deg, #e3e5e8, ${f.a} 55%, #8d9096)`;
  return f.a;
}
