// Stress test: open each made-up office in the running app and check what it gives against what was drawn.
// npm run dev, then: NODE_PATH=$(npm root -g) node tools/stress/run.cjs tools/stress/files tools/stress/out [id,id] [results file]
// (the files come from offices.ts; Playwright is the one installed globally)
const { chromium } = require('playwright');
const fs = require('fs');
const [dir, out, only] = process.argv.slice(2), outFile = process.argv[5] ?? 'results.json';
fs.mkdirSync(out, { recursive: true });
const expect = JSON.parse(fs.readFileSync(dir + '/expect.json', 'utf8')).filter(x => !only || only.split(',').includes(x.id));
const sec = ms => Math.round(ms / 100) / 10;

async function one(b, x, r) {
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, acceptDownloads: true }), p = await ctx.newPage();
  p.on('pageerror', e => r.errors.push(String(e).slice(0, 300)));
  p.on('console', m => { if (m.type() === 'error') r.errors.push('console: ' + m.text().slice(0, 300)); });
  // the quotation is never saved anywhere: the save is answered here
  await p.route('**/api/quotes', q => q.request().method() === 'POST' ? q.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'StressTest0000000000000', number: 'BQ-TEST' }) }) : q.continue());
  await p.goto('http://localhost:5173/'); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(800);

  // 1. open the file: a drawing that reads cleanly opens straight in 3D (23 Dec), any other in the 2D editor. The 2D screen
  //    is looked at either way, for its picture and for the time the 3D view takes to build
  let t = Date.now();
  await p.setInputFiles('input[type=file]', `${dir}/${x.id}.dxf`);
  await p.waitForFunction(() => document.querySelector('.dock') || [...document.querySelectorAll('button')].some(b => /Build 3D view|^Plan 1/.test(b.textContent.trim())), null, { timeout: 180000 });
  if (await p.locator('button:has-text("Plan 1")').count()) { r.picker = true; await p.click('button:has-text("Plan 1")'); }
  await p.waitForSelector('.dock, button:has-text("Build 3D view")', { timeout: 180000 });
  r.open = sec(Date.now() - t); r.straightTo3d = await p.locator('.dock').count() > 0;
  if (r.straightTo3d) { await p.waitForSelector('.dock-actions button'); await p.evaluate(() => document.querySelector('.dock-actions button').click()); await p.waitForSelector('button:has-text("Build 3D view")', { timeout: 180000 }); }
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${out}/${x.id}-2d.png` });

  // 2. what was read
  r.read = await p.evaluate(async () => {
    const s = (await import('/src/state/store.ts')).useStore.getState(), d = s.design, by = {};
    for (const i of d.items) by[i.sku] = (by[i.sku] ?? 0) + 1;
    return { rooms: d.plan.rooms.map(q => `${q.name} [${q.type}]`), columns: (d.plan.columns ?? []).length, windows: d.plan.openings.filter(o => o.kind === 'window').length,
      doors: d.plan.openings.filter(o => o.kind === 'door').length, items: d.items.length, bySku: by, note: s.planNote };
  });

  // 3. the 3D view: time until it is built and its models are in
  t = Date.now();
  await p.click('button:has-text("Build 3D view")');
  await p.waitForSelector('.dock', { timeout: 180000 });
  r.build3d = sec(Date.now() - t);
  await p.waitForLoadState('networkidle', { timeout: 180000 }).catch(() => {});
  await p.waitForTimeout(1500);
  r.ready3d = sec(Date.now() - t);
  await p.screenshot({ path: `${out}/${x.id}-3d.png` });

  // 4. checks inside the app, with its own code
  r.check = await p.evaluate(async () => {
    const { worldOf } = await import('/src/state/store.ts'), { blockedBy } = await import('/src/model/placement.ts');
    const { openChecks } = await import('/src/model/rules.ts'), { buildQuote } = await import('/src/quote/quote.ts'), { PRODUCT, cadProduct } = await import('/src/catalog/products.ts');
    const s = window.__planner.store.getState(), d = s.design;
    const w = worldOf(d, false), clash = {}, clashes = [];
    for (const it of d.items) { const why = blockedBy(w, it, it.x, it.z, it.r); if (why) { clash[why] = (clash[why] ?? 0) + 1; if (clashes.length < 8) clashes.push(`${it.sku} at ${it.x.toFixed(2)}, ${it.z.toFixed(2)}: ${why}`); } }
    const v = openChecks(worldOf(d, true), d.ignored), rules = {};
    for (const q of v) rules[q.rule] = (rules[q.rule] ?? 0) + 1;
    const q = buildQuote(d);
    let byHand = 0, onRequest = 0;
    for (const it of d.items) { const pr = PRODUCT[it.sku] ?? cadProduct(it.sku); if (pr?.price == null) onRequest++; else byHand += pr.price; }
    const chairs = d.items.filter(i => (PRODUCT[i.sku] ?? cadProduct(i.sku))?.tuck).length;
    const seats = d.items.reduce((a, i) => { const pr = PRODUCT[i.sku] ?? cadProduct(i.sku); return a + (pr?.tuck ? 1 : 0); }, 0);
    const kpi = document.querySelector('.planline')?.textContent.trim();
    return { clash, clashes, rules, ruleSample: v.slice(0, 8).map(q => { const it = d.items.find(i => i.id === q.itemId), o = d.plan.openings.find(x => x.id === q.openingId); return `${q.rule} ${it?.sku} at ${q.at.map(n => n.toFixed(2))} measured ${q.measured.toFixed(2)} need ${q.required}` + (o ? ` door ${o.hz ? 'z=' : 'x='}${o.c.toFixed(2)} u=${o.u.toFixed(2)}` : ''); }), subtotal: q.subtotal, gst: q.gst, total: q.total, byHand, onRequest, quoteOnRequest: q.onRequest, chairs, seats, kpi, boq: d.boq ? d.boq.lines.length : 0 };
  });

  // 5. frames a second over 5 s (software graphics here: compare sizes with each other, not with a real laptop)
  r.fps = await p.evaluate(() => new Promise(res => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 5000) requestAnimationFrame(f); else res(Math.round(n / ((performance.now() - t0) / 1000) * 10) / 10); }; requestAnimationFrame(f); }));
  r.heapMB = await p.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null);
  // what a frame costs, whatever the graphics card: draw calls and triangles of one plain render
  r.gpu = await p.evaluate(() => { const e = window.__planner.engine, rd = e.renderer; rd.info.autoReset = false; rd.info.reset(); e.composer.render(); const i = rd.info; const o = { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures }; rd.info.autoReset = true; return o; });

  // 6. save and reopen: the autosave brings back the same design
  const before = await p.evaluate(() => JSON.stringify(window.__planner.store.getState().design.items.map(i => [i.sku, +i.x.toFixed(3), +i.z.toFixed(3), +i.r.toFixed(3)])));
  r.savedKB = await p.evaluate(() => Math.round((localStorage.getItem('burosys.planner.v1') ?? '').length / 1024));
  t = Date.now(); await p.reload(); await p.waitForSelector('.dock', { timeout: 180000 }); r.reopen = sec(Date.now() - t);
  const after = await p.evaluate(() => JSON.stringify(window.__planner.store.getState().design.items.map(i => [i.sku, +i.x.toFixed(3), +i.z.toFixed(3), +i.r.toFixed(3)])));
  r.reopenSame = before === after;
  await p.waitForLoadState('networkidle', { timeout: 180000 }).catch(() => {}); await p.waitForTimeout(1000);

  // 7. the quotation PDF
  t = Date.now();
  // one full 3D picture is drawn when the quotation opens: in software graphics a large office takes minutes, so do not hold the click to 30 s
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('Get quotation')).click());
  await p.waitForFunction(() => { const b = document.querySelector('.lead button.primary'); return b && !b.disabled; }, null, { timeout: 300000 });
  r.quoteReady = sec(Date.now() - t);
  await p.screenshot({ path: `${out}/${x.id}-quote.png` });
  await p.fill('.lead input[name=name]', 'Test Customer'); await p.fill('.lead input[name=company]', 'Test Company'); await p.fill('.lead input[name=city]', 'Pune'); await p.fill('.lead input[name=phone]', '98765 43210');
  t = Date.now();
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 300000 }), p.evaluate(() => document.querySelector('.lead button.primary').click())]);
  await dl.saveAs(`${out}/${x.id}-quotation.pdf`);
  r.pdf = sec(Date.now() - t);
  await ctx.close();
  return r;
}

(async () => {
  const b = await chromium.launch(), all = [];
  for (const x of expect) {
    const t0 = Date.now();
    const r = { id: x.id, title: x.title, errors: [] };
    try { await one(b, x, r); r.expect = x; all.push(r); console.log(`${x.id} done in ${sec(Date.now() - t0)} s`); }
    catch (e) { r.failed = String(e).slice(0, 500); r.expect = x; all.push(r); console.log(`${x.id} FAILED: ${String(e).slice(0, 300)}`); }
    fs.writeFileSync(`${out}/${outFile}`, JSON.stringify(all, null, 1));
  }
  await b.close();
})();
