import type { DetectedPlan } from '../model/planTools.ts';
import { scaleFromLabels, snapToWalls, type Gray } from './refine.ts';
import type { Background } from '../state/store.ts';

export interface PlanImage { bg: Background; b64: string; mediaType: 'image/jpeg'; widthM?: number }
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

/* ───── DXF: drawn to an image for the reader, with the true scale taken from the drawing units ───── */
type Seg = [number, number, number, number];
interface DxfEntity { type: string; vertices?: { x: number; y: number; bulge?: number }[]; shape?: boolean; center?: { x: number; y: number }; radius?: number; startAngle?: number; endAngle?: number; name?: string; position?: { x: number; y: number }; xScale?: number; yScale?: number; rotation?: number; controlPoints?: { x: number; y: number }[]; majorAxisEndPoint?: { x: number; y: number }; axisRatio?: number }
const UNIT_M: Record<number, number> = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1 };

function collect(ents: DxfEntity[], blocks: Record<string, { entities?: DxfEntity[] }>, out: Seg[], tf: (x: number, y: number) => [number, number], depth = 0) {
  const line = (x0: number, y0: number, x1: number, y1: number) => { const a = tf(x0, y0), b = tf(x1, y1); if ([...a, ...b].every(Number.isFinite)) out.push([a[0], a[1], b[0], b[1]]); };
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => { if (a1 < a0) a1 += Math.PI * 2; const n = Math.max(6, Math.ceil((a1 - a0) / 0.2)); for (let i = 0; i < n; i++) { const p = a0 + ((a1 - a0) * i) / n, q = a0 + ((a1 - a0) * (i + 1)) / n; line(cx + Math.cos(p) * r, cy + Math.sin(p) * r, cx + Math.cos(q) * r, cy + Math.sin(q) * r); } };
  for (const e of ents) {
    if (out.length > 200000) return;
    if (e.type === 'LINE' && e.vertices?.length === 2) line(e.vertices[0].x, e.vertices[0].y, e.vertices[1].x, e.vertices[1].y);
    else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && e.vertices) { const v = e.vertices; for (let i = 0; i < v.length - 1; i++) line(v[i].x, v[i].y, v[i + 1].x, v[i + 1].y); if (e.shape && v.length > 2) line(v[v.length - 1].x, v[v.length - 1].y, v[0].x, v[0].y); }
    else if (e.type === 'CIRCLE' && e.center && e.radius) arc(e.center.x, e.center.y, e.radius, 0, Math.PI * 2);
    else if (e.type === 'ARC' && e.center && e.radius != null) arc(e.center.x, e.center.y, e.radius, e.startAngle ?? 0, e.endAngle ?? Math.PI * 2);
    else if (e.type === 'SPLINE' && e.controlPoints) { const v = e.controlPoints; for (let i = 0; i < v.length - 1; i++) line(v[i].x, v[i].y, v[i + 1].x, v[i + 1].y); }
    else if (e.type === 'INSERT' && e.name && blocks[e.name]?.entities && depth < 4) {
      const px = e.position?.x ?? 0, py = e.position?.y ?? 0, sx = e.xScale ?? 1, sy = e.yScale ?? 1, r = ((e.rotation ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      collect(blocks[e.name].entities!, blocks, out, (x, y) => tf(px + x * sx * c - y * sy * s, py + x * sx * s + y * sy * c), depth + 1);
    }
  }
}

async function fromDxf(file: File): Promise<PlanImage> {
  const { default: DxfParser } = await import('dxf-parser');
  const dxf = new DxfParser().parseSync(await file.text()) as unknown as { header?: Record<string, number>; entities?: DxfEntity[]; blocks?: Record<string, { entities?: DxfEntity[] }> } | null;
  const segs: Seg[] = []; collect(dxf?.entities ?? [], dxf?.blocks ?? {}, segs, (x, y) => [x, y]);
  if (!segs.length) throw new Error('This DXF has no line work we can read. Export the plan as PDF or an image instead.');
  // ignore far-flung strays (title blocks placed kilometres away) when framing the drawing
  const xs = segs.flatMap(s => [s[0], s[2]]).sort((a, b) => a - b), ys = segs.flatMap(s => [s[1], s[3]]).sort((a, b) => a - b);
  const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))];
  const x0 = q(xs, 0.005), x1 = q(xs, 0.995), y0 = q(ys, 0.005), y1 = q(ys, 0.995), bw = Math.max(1e-6, x1 - x0), bh = Math.max(1e-6, y1 - y0);
  const pad = 40, k = (MAX_SIDE - pad * 2) / Math.max(bw, bh), c = document.createElement('canvas');
  c.width = Math.round(bw * k + pad * 2); c.height = Math.round(bh * k + pad * 2);
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = '#111'; g.lineWidth = 1.3; g.beginPath();
  for (const s of segs) { g.moveTo(pad + (s[0] - x0) * k, c.height - pad - (s[1] - y0) * k); g.lineTo(pad + (s[2] - x0) * k, c.height - pad - (s[3] - y0) * k); }
  g.stroke();
  const declared = UNIT_M[dxf?.header?.['$INSUNITS'] ?? 0];
  const unit = declared ?? (bw > 2000 ? 0.001 : bw > 200 ? 0.01 : 1);
  return finish(c, file.name, unit / k, !!declared);
}

export async function readPlanFile(file: File): Promise<PlanImage> {
  const k = kindOf(file);
  if (k === 'dwg') throw new Error('DWG files cannot be opened in the browser. In AutoCAD use “Save As → DXF” or plot to PDF, then upload that.');
  if (!k) throw new Error('Please upload a JPG, PNG, PDF or DXF file.');
  if (file.size > 40 * 1024 * 1024) throw new Error('That file is larger than 40 MB. Export a smaller PDF or image.');
  return k === 'image' ? fromImage(file) : k === 'pdf' ? fromPdf(file) : fromDxf(file);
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
