#!/usr/bin/env node
/**
 * Makes the picture of each look (src/catalog/styles.ts):  npm run style-pics
 *
 * It opens the sample office in the app, furnishes it the same way every time, puts it in each look in
 * turn and saves a picture to public/styles/<id>.webp. Run it again when a look or a model changes.
 * It runs the app's own dev server in a headless browser (Playwright with Chromium is needed).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createServer } from 'vite';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
catch { console.error('This needs Playwright with Chromium:  npm i -D playwright && npx playwright install chromium'); process.exit(1); }

/** the sample office, furnished: [sku, x, z, turn in degrees, add chairs] */
const PIECES = [
  // open office: two rows of workstations and storage along the top wall
  ['flexi-sharing-4', 9.2, 2.6, 90, true], ['flexi-sharing-4', 12.4, 2.6, 90, true], ['flexi-sharing-4', 15.6, 2.6, 90, true], ['flexi-sharing-4', 18.3, 2.6, 90, true],
  ['flexi-sharing-4', 9.2, 6.2, 90, true], ['flexi-sharing-4', 12.4, 6.2, 90, true], ['flexi-sharing-4', 15.6, 6.2, 90, true], ['flexi-sharing-4', 18.3, 6.2, 90, true],
  // reception
  ['zara-3', 3, 0.6, 0, false], ['zara-1', 1, 2.2, 90, false], ['zara-1', 5, 2.2, -90, false], ['corse-016', 3, 2.2, 0, false],
  // conference room, director's cabin, meeting room
  ['loop-meeting', 3, 7, 0, true], ['loop-cabin', 2.2, 11.6, 0, true], ['loop-meeting', 6.5, 11.8, 90, true],
  // lounge
  ['zara-1', 11.2, 11, 90, false], ['zara-1', 14.3, 11, -90, false], ['zara-1', 12.75, 12.9, 180, false], ['pebble-922b', 12.75, 11.2, 0, false],
];
// the office is drawn large and the picture is cut from the middle of it, where the office is
const W = 1500, H = 1000, CUT = { x: 0.13, y: 0.16, w: 0.74, h: 0.74 }, OUT = { w: 720, h: 480 };

const dir = path.resolve('public/styles');
const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto(url);
  await page.evaluate(() => { localStorage.clear(); }); await page.reload();
  await page.locator('button', { hasText: 'Try a sample office' }).click();
  await page.waitForFunction(() => window.__planner, null, { timeout: 60000 });
  const ids = await page.evaluate(async pieces => {
    const { store } = window.__planner, { STYLES } = await import('/src/catalog/styles.ts');
    store.setState({ rules: false });
    for (const [sku, x, z, deg, chairs] of pieces) { const id = store.getState().addItem(sku, x, z, (deg * Math.PI) / 180); if (chairs) store.getState().addChairs(id, 'echo'); }
    // the side panel is not part of the picture
    const css = document.createElement('style'); css.textContent = '.dock, .toolbar, .toast, .rule-marks { display: none !important }'; document.head.append(css);
    return STYLES.map(s => s.id);
  }, PIECES);
  // every model has to be on screen before the first picture
  await page.waitForTimeout(20000);
  fs.mkdirSync(dir, { recursive: true });
  for (const id of ids) {
    await page.evaluate(id => { const { store } = window.__planner; store.getState().chooseStyle(id); store.getState().select(null); }, id);
    // a new finish spreads across its surface over a few frames: wait until every surface has it
    await page.waitForTimeout(1000);
    await page.waitForFunction(() => { let busy = false; window.__planner.engine.scene.traverse(m => { if (m.userData.wiping) busy = true; }); return !busy; }, null, { timeout: 180000, polling: 500 });
    const data = await page.evaluate(async ([cut, out]) => {
      const im = new Image(); im.src = window.__planner.engine.snapshot('image/png', 1, true); await im.decode();
      const c = document.createElement('canvas'); c.width = out.w; c.height = out.h;
      c.getContext('2d').drawImage(im, im.width * cut.x, im.height * cut.y, im.width * cut.w, im.height * cut.h, 0, 0, out.w, out.h);
      return c.toDataURL('image/webp', 0.8);
    }, [CUT, OUT]);
    if (!data.startsWith('data:image/webp;base64,')) { console.warn(`${id}: no picture`); continue; }
    fs.writeFileSync(path.join(dir, `${id}.webp`), Buffer.from(data.split(',')[1], 'base64'));
    console.log(`${id}.webp  ${Math.round(fs.statSync(path.join(dir, `${id}.webp`)).size / 1024)} KB`);
  }
  for (const f of fs.readdirSync(dir)) if (!ids.includes(f.replace(/\.webp$/, ''))) { fs.unlinkSync(path.join(dir, f)); console.log(`removed ${f}`); }
} finally { await browser.close(); await server.close(); }
