// "Furnish this office for me" (step 6 of the 14 Dec plan): the five made-up offices of the stress test, emptied and
// furnished in each design style by our own rules. What it adds never shows in the Layout check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCT, PRODUCTS } from '../src/catalog/products.ts';
import { STYLES } from '../src/catalog/styles.ts';
import { drawnAt, openCad, readPlanContents, readRoomsOrShell, type CatalogItem } from '../src/ingest/cad/index.ts';
import { nameRooms } from '../src/ingest/cad/labels.ts';
import { regularize } from '../src/model/planTools.ts';
import { checkDesign } from '../src/model/rules.ts';
import type { Design } from '../src/model/types.ts';
import { deriveWalls, roomAt } from '../src/model/walls.ts';
import { furnishOffice, teamCap } from '../src/state/furnish.ts';
import { build, SPECS } from '../tools/stress/offices.ts';

const catalog = PRODUCTS.filter(p => !p.hidden) as CatalogItem[];
const world = (d: Design, rules: boolean) => ({ plan: d.plan, walls: deriveWalls(d.plan), items: d.items, fp: (s: string) => PRODUCT[s], rules });

/** a stress office as read from its drawing: the rooms, and the furniture that was drawn */
function office(id: string): { empty: Design; drawn: Design } {
  const s = SPECS.find(x => x.id === id)!, { src } = build(s), cad = openCad(src), a = cad.plans[0];
  const toPlan = (x: number, y: number): [number, number] => [(x - a.x0) * cad.unit, (a.y1 - y) * cad.unit];
  const { furniture, labels } = readPlanContents(cad, a, catalog, toPlan);
  const plan = nameRooms(regularize(readRoomsOrShell(cad, a, toPlan, drawnAt(furniture))!.plan, 0.18, false), labels);
  const empty: Design = { plan, items: [], floors: {}, wallFinish: 'paint-white', light: 'morning' };
  return { empty, drawn: { ...empty, items: furniture.items.map((f, i) => ({ id: `d${i}`, fin: {}, ...f })) } };
}
const offices = new Map(SPECS.map(s => [s.id, office(s.id)]));
const largest = SPECS[SPECS.length - 1].id;

for (const s of SPECS) test(`furnish ${s.id} in every design style: no Layout-check warnings`, () => {
  const { empty } = offices.get(s.id)!;
  // the largest office in two styles only, to keep the suite quick
  for (const st of s.id === largest ? STYLES.filter(x => ['warm-minimal', 'tech-bold'].includes(x.id)) : STYLES) {
    const r = furnishOffice(empty, st.id, world);
    assert.deepEqual(checkDesign(world(r.design, true)).map(v => v.rule), [], `${s.id} ${st.id}`);
    assert.ok(r.seats > 0, `${s.id} ${st.id} seats someone`);
    assert.equal(r.design.profile?.style, st.id);
    // nothing in service rooms, corridors or pantries; every piece inside a room and clear of walls and other pieces
    for (const it of r.design.items) {
      const room = roomAt(r.design.plan.rooms, it.x, it.z);
      assert.ok(room, `${it.sku} is in a room`);
      assert.ok(!['utility', 'corridor', 'pantry'].includes(room!.type), `${it.sku} in ${room!.name}`);
    }
    assert.equal(empty.items.length, 0, 'the design passed in is not changed');
  }
});

test('furnish: a room that already has furniture is left as it is', () => {
  const { empty, drawn } = offices.get(SPECS[1].id)!;
  // keep the drawn furniture of one room only
  const keep = drawn.plan.rooms.find(r => r.type === 'open')!;
  const mine = drawn.items.filter(i => roomAt(drawn.plan.rooms, i.x, i.z)?.id === keep.id);
  assert.ok(mine.length > 0);
  const r = furnishOffice({ ...empty, items: mine }, 'warm-minimal', world);
  const inKeep = r.design.items.filter(i => roomAt(r.design.plan.rooms, i.x, i.z)?.id === keep.id);
  assert.deepEqual(inKeep, mine);
  assert.ok(r.design.items.length > mine.length, 'the other rooms are furnished');
});

test('furnish: a team size stops the open office there and says how many would fit', () => {
  assert.deepEqual(teamCap('26-50'), { min: 26, max: 50 });
  assert.equal(teamCap('100+'), null);
  assert.equal(teamCap(undefined), null);
  const { empty } = offices.get(SPECS[2].id)!;
  const all = furnishOffice(empty, 'warm-minimal', world), capped = furnishOffice(empty, 'warm-minimal', world, { cap: 50 });
  assert.ok(all.seats > 100);
  assert.ok(capped.seats <= 50 && capped.seats >= 40, `${capped.seats} seats`);
  assert.ok(capped.room! >= all.seats - 4, `room for ${capped.room}`);
  assert.equal(all.room, undefined);
});

test('furnish: the largest office in under 5 s', () => {
  const t = performance.now();
  furnishOffice(offices.get(largest)!.empty, 'industrial', world);
  assert.ok(performance.now() - t < 5000);
});
