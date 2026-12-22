import type { DetectedPlan } from '../model/planTools.ts';
import type { FurnitureAnswer } from './imageFurniture.ts';
import type { Plan } from '../model/types.ts';
import { scaleFromLabels, snapToWalls, type Gray } from './refine.ts';
import type { Background } from '../state/store.ts';
import type { CadFurniture, CatalogItem, PlanLabel, Stroke } from './cad/index.ts';
import type { Box } from './cad/geom.ts';
import type { GlassLine } from './cad/glass.ts';

export interface PlanImage {
  bg: Background; b64: string; mediaType: 'image/jpeg'; widthM?: number;
  /** from a CAD file: the furniture drawn in it, matched to the catalogue, and its room labels */
  furniture?: CadFurniture; labels?: PlanLabel[];
  /** from a CAD file whose walls close into rooms: the rooms and doors, read from the line work itself */
  cadPlan?: Plan;
  /** from a CAD file: the glass drawn in its walls (windows, glazing, glass partitions), in plan metres */
  cadGlass?: GlassLine[];
  /** a CAD file: its furniture is read from the line work, never by the AI reader */
  cad?: true;
  /** a CAD file that draws no outer walls: its rooms were read inside a boundary we drew round the line work */
  cadShell?: true;
}
const MAX_SIDE = 1800;

const kindOf = (f: File): 'image' | 'pdf' | 'dxf' | 'dwg' | null => {
  const n = f.name.toLowerCase();
  if (n.endsWith('.dxf')) return 'dxf';
  if (n.endsWith('.dwg')) return 'dwg';
  if (f.type === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/.test(n)) return 'image';
  return null;
};

function finish(canvas: HTMLCanvasElement, name: string, mPerPx: number, scaleKnown: boolean): PlanImage {
  const url = canvas.toDataURL('image/jpeg', 0.86);
  return { bg: { url, wPx: canvas.width, hPx: canvas.height, mPerPx, name, scaleKnown }, b64: url.slice(url.indexOf(',') + 1), mediaType: 'image/jpeg', widthM: scaleKnown ? canvas.width * mPerPx : undefined };
}
const sized = (w: number, h: number) => { const k = Math.min(1, MAX_SIDE / Math.max(w, h)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); return c; };

async function fromImage(file: File): Promise<PlanImage> {
  const bmp = await createImageBitmap(file), c = sized(bmp.width, bmp.height), g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  // scale unknown until the reader or the user supplies it: assume the sheet is 20 m wide for now
  return finish(c, file.name, 20 / c.width, false);
}

async function fromPdf(file: File): Promise<PlanImage> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const page = await doc.getPage(1), v1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(4, MAX_SIDE / Math.max(v1.width, v1.height)) });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvas: c, canvasContext: g, viewport: vp }).promise;
  const pages = doc.numPages; void doc.loadingTask.destroy();
  const out = finish(c, file.name + (pages > 1 ? ` (page 1 of ${pages})` : ''), 20 / c.width, false);
  return out;
}

/* ───── DXF and DWG: read in the browser; drawn to an image for the plan reader, with the true scale ───── */
export interface PlanChoice { url: string; label: string }
export interface ReadOptions {
  /** the catalogue, for matching furniture drawn in a CAD file */
  catalog?: CatalogItem[];
  /** called when a file holds more than one floor plan; resolves to the index of the one to use */
  choosePlan?: (plans: PlanChoice[]) => Promise<number>;
}

function drawStrokes(strokes: Stroke[], area: Box, side: number, pad: number, wallsOnly: boolean, colour = '#111', width = 1.3) {
  const bw = Math.max(1e-6, area.x1 - area.x0), bh = Math.max(1e-6, area.y1 - area.y0), k = (side - pad * 2) / Math.max(bw, bh), c = document.createElement('canvas');
  c.width = Math.round(bw * k + pad * 2); c.height = Math.round(bh * k + pad * 2);
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = colour; g.lineWidth = width; g.lineJoin = 'round'; g.beginPath();
  const X = (x: number) => pad + (x - area.x0) * k, Y = (y: number) => c.height - pad - (y - area.y0) * k;
  for (const s of strokes) {
    if (wallsOnly && !s.walls) continue;
    g.moveTo(X(s.pts[0][0]), Y(s.pts[0][1])); for (let i = 1; i < s.pts.length; i++) g.lineTo(X(s.pts[i][0]), Y(s.pts[i][1]));
  }
  g.stroke();
  return { c, k };
}

const DWG_HELP = 'We could not read this DWG file. In your CAD program choose File → Save As → DXF and upload that: AutoCAD, BricsCAD, ZWCAD and others all can. A PDF of the plan works too.';

/** DXF and DWG: both end up in the same CAD reader */
async function fromCad(file: File, opts: ReadOptions): Promise<PlanImage> {
  const { dwgVersion } = await import('./cad/dxf.ts'), { openCad, plansToOffer, drawnAt, readGlass, readPlanContents, readRoomsOrShell, scaleSure, strokesOf } = await import('./cad/index.ts');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let src: string | Uint8Array = bytes;
  // told by its content, so a DWG saved with a .dxf name still opens
  if (dwgVersion(bytes)) {
    try { src = await (await import('./cad/dwg.ts')).dwgToDxf(bytes); }
    catch (e) { console.warn('DWG could not be read:', e); throw new Error(DWG_HELP); }
  } else if (file.name.toLowerCase().endsWith('.dwg')) throw new Error(DWG_HELP);
  const cad = openCad(src);
  if (!cad.plans.length) throw new Error('This drawing has no line work we can read. Export the plan as PDF or an image instead.');
  let pick = 0;
  // offered in reading order: top row first, left to right
  cad.plans = plansToOffer(cad.plans);
  if (cad.plans.length > 1 && opts.choosePlan) {
    const m = (v: number) => (v * cad.unit).toFixed(0);
    pick = await opts.choosePlan(cad.plans.map(a => ({ url: drawStrokes(strokesOf(cad, a), a, 420, 10, false, '#333', 0.8).c.toDataURL('image/png'), label: `${m(a.x1 - a.x0)} × ${m(a.y1 - a.y0)} m` })));
  }
  const area = cad.plans[Math.min(Math.max(0, pick), cad.plans.length - 1)], strokes = strokesOf(cad, area), pad = 40;
  // the customer sees the whole drawing under the plan; the reader gets walls and doors only
  const shown = drawStrokes(strokes, area, MAX_SIDE, pad, false), walls = drawStrokes(strokes, area, MAX_SIDE, pad, true);
  const mPerPx = cad.unit / shown.k, known = cad.unitFrom !== 'guess';
  const out: PlanImage = { ...finish(shown.c, file.name, mPerPx, known), cad: true }, w = walls.c.toDataURL('image/jpeg', 0.86);
  out.b64 = w.slice(w.indexOf(',') + 1);
  const toPlan = (x: number, y: number): [number, number] => [(pad + (x - area.x0) * shown.k) * mPerPx, (shown.c.height - pad - (y - area.y0) * shown.k) * mPerPx];
  try {
    const r = readPlanContents(cad, area, opts.catalog ?? [], toPlan);
    out.labels = r.labels; if (r.furniture.items.length) out.furniture = r.furniture;
  } catch (e) { console.warn('Furniture in the CAD file could not be read:', e); }
  // a drawing that does not say its units: the guess is borne out when chairs come out the size of chairs, or doors the
  // width of doors (see `scaleSure`). Without that, a guessed scale makes every wall and door size a guess
  const chairs = out.furniture?.report.boq.reduce((n, l) => n + (l.kind === 'chair' ? l.qty : 0), 0) ?? 0;
  let sure = scaleSure(cad, chairs, 0);
  try {
    const r = readRoomsOrShell(cad, area, toPlan, out.furniture ? drawnAt(out.furniture) : undefined);
    if (r && (sure || scaleSure(cad, chairs, r.plan.openings.filter(o => o.kind === 'door' || o.kind === 'glassdoor').length))) {
      sure = true; out.cadPlan = r.plan; if (r.shell) out.cadShell = true; out.cadGlass = readGlass(cad, area, toPlan);
    }
  } catch (e) { console.warn('Rooms in the CAD file could not be read:', e); }
  if (sure && !known) { out.bg = { ...out.bg, scaleKnown: true }; out.widthM = shown.c.width * mPerPx; }
  return out;
}

export async function readPlanFile(file: File, opts: ReadOptions = {}): Promise<PlanImage> {
  const k = kindOf(file);
  if (!k) throw new Error('Please upload a JPG, PNG, PDF, DXF or DWG file.');
  if (file.size > 40 * 1024 * 1024) throw new Error('That file is larger than 40 MB. Export a smaller PDF or image.');
  return k === 'image' ? fromImage(file) : k === 'pdf' ? fromPdf(file) : fromCad(file, opts);
}

export class DetectError extends Error { constructor(message: string, public code: 'unavailable' | 'failed' | 'not-a-plan') { super(message); } }

/** Ask the server to read the plan. Throws DetectError('unavailable') when no AI key is configured. */
export async function detectPlan(img: PlanImage, signal?: AbortSignal): Promise<DetectedPlan> {
  let res: Response;
  try { res = await fetch('/api/parse-plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image: img.b64, mediaType: img.mediaType, widthM: img.widthM }), signal }); }
  catch { throw new DetectError('The plan reader could not be reached.', 'unavailable'); }
  if (res.status === 404 || res.status === 501) throw new DetectError('Automatic plan reading is not set up on this site yet.', 'unavailable');
  let body: { plan?: DetectedPlan; error?: string } = {};
  try { body = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok || !body.plan) throw new DetectError(body.error || 'The plan could not be read automatically.', res.status === 422 ? 'not-a-plan' : 'failed');
  return body.plan;
}

/** Ask the server for the furniture drawn on a picture or PDF plan. Runs beside detectPlan. */
export async function detectFurniture(img: PlanImage, signal?: AbortSignal): Promise<FurnitureAnswer> {
  const res = await fetch('/api/parse-plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image: img.b64, mediaType: img.mediaType, task: 'furniture' }), signal });
  let body: { furniture?: FurnitureAnswer; error?: string } = {};
  try { body = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok || !body.furniture || !Array.isArray(body.furniture.pieces)) throw new Error(body.error || 'The furniture could not be read.');
  return body.furniture;
}

async function grayOf(url: string): Promise<Gray> {
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(bmp, 0, 0); bmp.close();
  const px = g.getImageData(0, 0, c.width, c.height).data, d = new Uint8Array(c.width * c.height);
  for (let i = 0; i < d.length; i++) d[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
  return { w: c.width, h: c.height, d };
}

export interface Refined { det: DetectedPlan; widthM?: number; scaleFrom: 'cad' | 'labels' | 'reader'; snapped: number; edges: number }

/** Line the reader's rooms up with the walls on the drawing and take the scale from printed room sizes. */
export async function refineDetection(img: PlanImage, det: DetectedPlan): Promise<Refined> {
  let out: Refined = { det, widthM: img.widthM, scaleFrom: img.widthM ? 'cad' : 'reader', snapped: 0, edges: 0 };
  try {
    // CAD exports are thin line work with no thick walls to snap to; their geometry is already exact
    if (!img.bg.scaleKnown) { const s = snapToWalls(det, await grayOf(img.bg.url)); out = { ...out, det: s.det, snapped: s.snapped, edges: s.edges }; }
  } catch (e) { console.warn('Wall snapping skipped:', e); }
  if (!img.widthM) { const w = scaleFromLabels(out.det, img.bg.wPx, img.bg.hPx); if (w) out = { ...out, widthM: w, scaleFrom: 'labels' }; }
  return out;
}
