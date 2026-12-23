// The AI brief (a test, step 8 of the 14 Dec plan): what our own code does with the list the AI hands over. No AI here:
// the lists are the ones a careful person reads in the test briefs. How well the AI reads them is measured on the test page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRODUCT } from '../src/catalog/products.ts';
import { checkDesign } from '../src/model/rules.ts';
import type { Design } from '../src/model/types.ts';
import { deriveWalls } from '../src/model/walls.ts';
import { mistakes, planBrief, programOf, type Brief, type Expected } from '../src/state/brief.ts';
import { BRIEFS } from '../tools/brief/briefs.ts';

const world = (d: Design, rules: boolean) => ({ plan: d.plan, walls: deriveWalls(d.plan), items: d.items, fp: (s: string) => PRODUCT[s], rules });
const NOTHING: Brief = { is_office_brief: true, area: null, people: null, workstations: null, cabins: null, meeting_rooms: [], reception: false, lounge: false, pantry: false, industry: null, style: null, budget: null, other_requests: [], unclear: [] };
const full = (w: Expected): Brief => { const { mentions, asks, ...rest } = w; return { ...NOTHING, ...rest, other_requests: (mentions ?? []).map(m => m.split('|')[0]), unclear: asks ? ['How many people?'] : [] }; };
const read = (id: string) => full(BRIEFS.find(b => b.id === id)!.want);

test('every test brief gives a sound office, or says plainly why not', () => {
  for (const b of BRIEFS) {
    const r = planBrief(full(b.want), world);
    if ('why' in r) { console.log(`   ${b.id}: ${r.why}`); assert.ok(['contradiction', 'vague', 'not-an-office'].includes(b.id), `${b.id}: ${r.why}`); continue; }
    assert.deepEqual(checkDesign(world(r.design, true)).map(v => v.rule), [], `${b.id}: Layout check is clear`);
    assert.ok(r.total > 0, b.id);
    console.log(`   ${b.id}: ${r.lines.map(l => `${l.what} ${l.asked} → ${l.got}${l.ok ? '' : ' (short)'}`).join('; ')}`);
  }
});
test('numbers no office has are left out, and names JavaScript objects have are not styles', () => {
  const p = programOf({ ...NOTHING, area: { value: 1e9, unit: 'sqft' }, workstations: -4, cabins: 1e6, style: 'constructor', industry: '__proto__', budget: { value: -5, unit: 'lakh', covers: 'not_said' } });
  assert.equal(p.area, null); assert.equal(p.desks, null); assert.equal(p.cabins, 0); assert.equal(p.budget, null); assert.equal(p.style, 'warm-minimal');
});
test('a team without a number of desks: those in cabins do not get a second desk', () => {
  assert.equal(programOf(read('hinglish')).desks, 23);
});
test('the budget is only repeated back beside the price, in the words of the brief', () => {
  const r = planBrief(read('crore'), world); assert.ok(!('why' in r));
  assert.match(r.notes.join(' '), /The brief says ₹2,50,00,000 for the whole office/);
  const q = planBrief(read('no-area'), world); assert.ok(!('why' in q)); assert.doesNotMatch(q.notes.join(' '), /brief says/);
});
test('the marking names what was read wrongly and nothing else', () => {
  const want = BRIEFS[0].want, right = full(want); assert.deepEqual(mistakes(right, want), []);
  assert.deepEqual(mistakes({ ...right, area: { value: 464.5, unit: 'sqm' }, budget: { value: 3500000, unit: 'rupees', covers: 'not_said' } }, want), [], 'the same size in other units is right');
  assert.equal(mistakes({ ...right, workstations: 16 }, want).length, 1);
  assert.equal(mistakes({ ...right, meeting_rooms: [{ count: 1, seats: null }, { count: 1, seats: null }] }, want).length, 0);
  assert.equal(mistakes(NOTHING, { asks: true }).length, 1);
});
