// The five made-up offices of the stress test (tools/stress/offices.ts, 21 Dec), from 1,500 to 50,000 sq ft, read with
// the app's own code: every drawn chair placed, every room and column found, no piece made up. The browser half of the
// test (3D, save, quotation) is tools/stress/run.cjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCTS } from '../src/catalog/products.ts';
import { drawnAt, openCad, readColumns, readPlanContents, readRoomsOrShell, type CatalogItem } from '../src/ingest/cad/index.ts';
import { build, SPECS } from '../tools/stress/offices.ts';

const catalog = PRODUCTS.filter(p => !p.hidden) as CatalogItem[];

for (const s of SPECS) test(`stress office ${s.id}: rooms, columns and every chair read as drawn`, () => {
  const { src, expect } = build(s), cad = openCad(src), a = cad.plans[0];
  const toPlan = (x: number, y: number): [number, number] => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit];
  const { furniture } = readPlanContents(cad, a, catalog, toPlan), r = furniture.report;
  assert.equal(r.chairsDrawn, expect.chairs);
  assert.equal(r.chairsPlaced, expect.chairs);
  assert.equal(r.shortRows.length, 0);
  const rooms = readRoomsOrShell(cad, a, toPlan, drawnAt(furniture))!;
  assert.equal(rooms.shell, false);
  assert.equal(rooms.plan.rooms.length, expect.rooms.length);
  assert.equal(readColumns(cad, a, toPlan).length, expect.columns);
  // a meeting table in a room named for meetings is our meeting table, and a cabin desk our cabin table, however many there are
  const n = (sku: string) => furniture.items.filter(i => i.sku === sku).length;
  assert.equal(n('loop-meeting'), expect.meetings);
  assert.equal(n('loop-cabin'), expect.cabins);
});
