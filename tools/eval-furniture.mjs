// How well does the AI reader read furniture from a picture? (docs/roadmap/furniture-from-images.md §5)
//
// The client's reference layout (samples/reference-layout.dxf, never committed) is read twice: by the
// CAD import (exact) and, drawn as a picture, by the AI reader. The two are compared.
//
//   npm run dev                                  (with ANTHROPIC_API_KEY in .env, in another terminal)
//   node tools/eval-furniture.mjs                draws the picture to .data/eval/ and stops: look at it first
//   node tools/eval-furniture.mjs --go [--runs 3] reads it: one PAID call per run
//
// The picture is line work only (walls, doors, furniture), with no text: drawing labels never go to the
// AI reader. Results are printed; copy the numbers into §8 of the plan. Nothing here runs in `npm test`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
catch { console.error('This needs Playwright with Chromium:  npm i -D playwright && npx playwright install chromium'); process.exit(1); }

const go = process.argv.includes('--go'), runs = Number(process.argv[process.argv.indexOf('--runs') + 1]) || 3;
const BASE = 'http://localhost:5173/', OUT = new URL('../.data/eval/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch(), page = await browser.newPage();
await page.goto(BASE);
const file = '/samples/reference-layout.dxf';
const result = await page.evaluate(async ({ go, runs, file }) => {
  const [{ readPlanFile, detectFurniture }, { furnitureFromAnswer }, { PRODUCTS }, { regularize }] = await Promise.all([
    import('/src/ingest/files.ts'), import('/src/ingest/imageFurniture.ts'), import('/src/catalog/products.ts'), import('/src/model/planTools.ts')]);
  const bytes = await (await fetch(file)).arrayBuffer();
  const catalog = PRODUCTS.filter(p => !p.hidden);
  const img = await readPlanFile(new File([bytes], 'reference-layout.dxf'), { catalog });
  if (!img.cadPlan || !img.furniture) return { error: 'The reference layout did not open with rooms and furniture.' };
  // the picture the customer sees under the plan: every line, no text
  const picture = img.bg.url, b64 = picture.slice(picture.indexOf(',') + 1);
  const plan = regularize(img.cadPlan, 0.18, false), widthM = img.bg.wPx * img.bg.mPerPx;
  const sum = r => { const k = {}; for (const l of r.boq) if (l.kind !== 'chair') k[l.kind] = (k[l.kind] ?? 0) + l.qty; return k; };
  const truth = { chairs: img.furniture.report.chairsPlaced, kinds: sum(img.furniture.report) };
  if (!go) return { picture, truth };
  const out = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    try {
      const ans = await detectFurniture({ ...img, b64, mediaType: 'image/jpeg' });
      const got = furnitureFromAnswer(ans, plan, img.bg.wPx, img.bg.hPx, widthM, catalog);
      // how far each drawn piece (not chairs) is from the nearest piece read from the picture
      const pieces = list => list.filter(f => f.sku !== 'echo');
      const dists = pieces(img.furniture.items).map(a => Math.min(...pieces(got.items).map(b => Math.hypot(a.x - b.x, a.z - b.z))));
      out.push({ seconds: Math.round((performance.now() - t0) / 1000), chairs: got.report.chairsPlaced, kinds: sum(got.report), within30cm: dists.filter(d => d <= 0.3).length / Math.max(1, dists.length), notes: ans.notes });
    } catch (e) { out.push({ error: String(e) }); }
  }
  return { picture, truth, runs: out };
}, { go, runs, file });
await browser.close();

if (result.error) { console.error(result.error); process.exit(1); }
writeFileSync(new URL('picture.jpg', OUT), Buffer.from(result.picture.slice(result.picture.indexOf(',') + 1), 'base64'));
console.log('Picture for the reader: .data/eval/picture.jpg (check it shows no names before running with --go)');
console.log('CAD import (exact):', JSON.stringify(result.truth));
if (!go) process.exit(0);
const pct = (a, b) => `${a} (${b ? Math.round((a - b) / b * 100) : 0} %)`;
for (const [i, r] of result.runs.entries()) {
  if (r.error) { console.log(`run ${i + 1}: failed: ${r.error}`); continue; }
  const kinds = Object.keys({ ...result.truth.kinds, ...r.kinds }).map(k => `${k} ${pct(r.kinds[k] ?? 0, result.truth.kinds[k] ?? 0)}`).join(', ');
  console.log(`run ${i + 1}: ${r.seconds} s · chairs ${pct(r.chairs, result.truth.chairs)} · ${kinds} · ${Math.round(r.within30cm * 100)} % of pieces within 0.3 m · "${r.notes}"`);
}
console.log('Aim: chairs within 10 %, pieces per kind within 15 %, 80 % of pieces within 0.3 m.');
