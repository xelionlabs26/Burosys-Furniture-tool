#!/usr/bin/env node
/**
 * Makes the catalogue pictures of every product that has a model:  npm run thumbs
 *
 * The app fetches a product's model only when it is picked or placed, so the catalogue shows these
 * ready-made pictures instead (public/models/thumbs). Each picture is named after the exact model and
 * .json it shows; when either changes, the build says so and the picture is made again here.
 * It runs the app's own dev server in a headless browser (Playwright with Chromium is needed).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createServer } from 'vite';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
catch { console.error('This needs Playwright with Chromium:  npm i -D playwright && npx playwright install chromium'); process.exit(1); }

const dir = path.resolve('public/models/thumbs');
const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto(url);
  await page.waitForFunction(() => typeof window.burosysThumbs === 'function', null, { timeout: 60000 });
  const pics = await page.evaluate(() => window.burosysThumbs());
  const { models } = await (await fetch(`${url}models/manifest.json`)).json();
  fs.mkdirSync(dir, { recursive: true });
  for (const m of models) {
    const data = pics[m.sku];
    if (!data?.startsWith('data:image/webp;base64,')) { console.warn(`${m.file}: no picture (the model could not be shown)`); continue; }
    const name = `${m.sku}.${m.hash}.webp`;
    for (const old of fs.readdirSync(dir)) if (old.startsWith(`${m.sku}.`) && old !== name) fs.unlinkSync(path.join(dir, old));
    fs.writeFileSync(path.join(dir, name), Buffer.from(data.split(',')[1], 'base64'));
    console.log(`${name}  ${Math.round(fs.statSync(path.join(dir, name)).size / 1024)} KB`);
  }
  // pictures of models that are no longer in the folder
  const skus = new Set(models.map(m => m.sku));
  for (const f of fs.readdirSync(dir)) if (!skus.has(f.replace(/\.[0-9a-f]+\.webp$/, ''))) { fs.unlinkSync(path.join(dir, f)); console.log(`removed ${f}`); }
} finally { await browser.close(); await server.close(); }
