import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FINISHES } from '../src/catalog/finishes.ts';
import { PRODUCT } from '../src/catalog/products.ts';
import { INDUSTRIES, MOTIVES, MOVE_TIMES, SPACES, STYLE, STYLES, TEAM_SIZES, WORK_STYLES, applyStyle, finishAt, profileLine, styleFinish, styleFinishes, spacesReply, styleSwatches, stylesFor } from '../src/catalog/styles.ts';
import { samplePlan } from '../src/model/planTools.ts';
import { ROOM_TYPES, type Design, type RoomType } from '../src/model/types.ts';
import { aboutOf, forSaving } from '../src/quote/saved.ts';

const design = (): Design => {
  const plan = samplePlan();
  return {
    plan, floors: Object.fromEntries(plan.rooms.map(r => [r.id, ROOM_TYPES[r.type].floor])), wallFinish: 'paint-white', light: 'morning',
    items: [
      { id: 'c1', sku: 'echo', x: 12, z: 4, r: 0, fin: { seat: 'fab-graphite', back: 'mesh-black', frame: 'met-silver' } },   // open office
      { id: 'c2', sku: 'echo', x: 3, z: 7, r: 0, fin: {} },                                                                // conference room
      { id: 't1', sku: 'loop-meeting', x: 3, z: 7.8, r: 0, fin: {} },
      { id: 's1', sku: 'zara-1', x: 12, z: 12, r: 0, fin: {} },                                                             // lounge
      { id: 'x1', sku: 'no-such-product', x: 1, z: 1, r: 0, fin: { a: 'b' } },
    ],
  };
};

test('looks: every finish exists and is of the right kind, for every kind of room', () => {
  assert.ok(STYLES.length >= 6); assert.equal(new Set(STYLES.map(s => s.id)).size, STYLES.length);
  for (const s of STYLES) {
    for (const id of styleFinishes(s)) assert.ok(FINISHES[id], `${s.id}: ${id} is not a finish`);
    for (const t of Object.keys(ROOM_TYPES) as RoomType[]) assert.equal(FINISHES[s.floors[t]]?.group, 'floor', `${s.id}: floor for ${t}`);
    assert.equal(FINISHES[s.wall].group, 'paint'); assert.equal(FINISHES[s.frame].group, 'metal'); assert.equal(FINISHES[s.mesh].group, 'mesh');
    for (const f of [...s.seat, s.screen, s.lounge]) assert.equal(FINISHES[f].group, 'fabric', `${s.id}: ${f}`);
    for (const f of [s.top, s.tableTop, s.storage]) assert.equal(FINISHES[f].group, 'laminate', `${s.id}: ${f}`);
    assert.ok(s.seat.length >= 1); assert.ok(styleSwatches(s).length >= 3);
    assert.ok(s.name && s.blurb.length < 70);
  }
});

test('industries: each is offered three or four looks that exist, and never a finish it avoids', () => {
  assert.equal(new Set(INDUSTRIES.map(i => i.id)).size, INDUSTRIES.length); assert.equal(MOTIVES.length, 3);
  for (const i of INDUSTRIES) {
    assert.ok(i.styles.length >= 3 && i.styles.length <= 4, i.id);
    for (const id of i.styles) assert.ok(STYLE[id], `${i.id}: ${id}`);
    const { suited, more } = stylesFor(i.id);
    assert.deepEqual(suited.map(s => s.id), i.styles, `${i.id}: a suggested look uses a finish this industry avoids`);
    for (const s of [...suited, ...more]) for (const f of styleFinishes(s)) assert.equal(i.avoid?.includes(f) ?? false, false, `${i.id} is offered ${s.id}, which uses ${f}`);
    assert.equal(new Set([...suited, ...more]).size, suited.length + more.length);
    assert.ok(i.reply.length > 20 && !/budget|price|cost|spend/i.test(i.reply), `${i.id}: the reply never talks about money`);
  }
  // a law firm or a bank gets no bright yellow, teal or orange, even under "Show all"
  for (const id of ['legal', 'finance']) {
    const all = [...stylesFor(id).suited, ...stylesFor(id).more].flatMap(styleFinishes);
    for (const loud of ['fab-ochre', 'fab-teal', 'fab-rust']) assert.equal(all.includes(loud), false, `${id}: ${loud}`);
    assert.equal(stylesFor(id).more.some(s => s.id === 'creative-colour' || s.id === 'tech-bold'), false);
  }
  // with no industry given, every look can be reached
  assert.equal(stylesFor().suited.length + stylesFor().more.length, STYLES.length);
  for (const m of MOTIVES) assert.ok(!/budget|price|cost|spend/i.test(m.label + m.reply));
});

test('a look sets every floor, the wall paint and each piece, only in finishes the piece comes in', () => {
  const d = design(), s = STYLE['tech-bold'], out = applyStyle(d, 'tech-bold');
  for (const r of out.plan.rooms) assert.equal(out.floors[r.id], s.floors[r.type]);
  assert.equal(out.wallFinish, s.wall); assert.equal(out.profile?.style, 'tech-bold');
  const fin = (id: string) => out.items.find(i => i.id === id)!.fin;
  assert.deepEqual(fin('c1'), { seat: 'fab-teal', back: 'mesh-black', frame: 'met-black' });
  assert.equal(fin('t1').top, 'lam-black'); assert.equal(fin('t1').frame, 'met-black');
  assert.equal(fin('s1').seat, 'fab-teal');
  assert.deepEqual(fin('x1'), { a: 'b' }, 'a piece whose product is unknown is left as it is');
  for (const it of out.items) { const p = PRODUCT[it.sku]; if (p) for (const [k, v] of Object.entries(it.fin)) if (p.roles[k]) assert.ok(p.roles[k].options.includes(v), `${it.sku}.${k} = ${v}`); }
  // the design given is not changed, and an unknown look changes nothing
  assert.equal(d.wallFinish, 'paint-white'); assert.equal(applyStyle(d, 'nope'), d);
  // the answers already given stay
  assert.deepEqual(applyStyle({ ...d, profile: { industry: 'legal', website: 'example.com' } }, 'warm-minimal').profile, { industry: 'legal', website: 'example.com', style: 'warm-minimal' });
});

test('a look with several accents gives each room its own chair fabric; new pieces follow the style', () => {
  const d = applyStyle(design(), 'creative-colour'), s = STYLE['creative-colour'];
  const seat = (id: string) => d.items.find(i => i.id === id)!.fin.seat;
  const roomNo = (id: string) => d.plan.rooms.findIndex(r => r.id === id);
  assert.equal(seat('c1'), s.seat[roomNo('open') % s.seat.length]); assert.equal(seat('c2'), s.seat[roomNo('conf') % s.seat.length]);
  assert.notEqual(seat('c1'), seat('c2'));
  assert.equal(finishAt(d, PRODUCT['echo'], 12, 4).seat, seat('c1'));
  assert.equal(finishAt(d, PRODUCT['echo'], -50, -50).seat, s.seat[0], 'outside every room: the first accent');
  // without a look a new piece comes in its own default finishes
  assert.deepEqual(finishAt(design(), PRODUCT['echo'], 12, 4), Object.fromEntries(Object.entries(PRODUCT['echo'].roles).map(([k, r]) => [k, r.def])));
  // a part that does not come in the style's finish keeps what it had
  const marbleOnly = { ...PRODUCT['loop-meeting'], roles: { top: { label: 'Top', options: ['lam-marble'], def: 'lam-marble' } } };
  assert.deepEqual(styleFinish(marbleOnly, STYLE['industrial']), { top: 'lam-marble' });
});

test('the profile: a line for the quotation, words for the lead, and no website in the saved design', () => {
  assert.equal(profileLine({ industry: 'technology', style: 'warm-minimal' }), 'A technology team · Warm Minimal style');
  assert.equal(profileLine({ industry: 'other', style: 'industrial' }), 'Industrial style');
  assert.equal(profileLine({ industry: 'legal' }), 'A legal or consulting team'); assert.equal(profileLine(undefined), ''); assert.equal(profileLine({ skipped: true }), '');
  const p = { industry: 'finance', motive: 'growing', website: 'example.com', style: 'corporate-classic', skipped: true };
  assert.deepEqual(aboutOf(p), { industry: 'Finance & banking', motive: 'Growing the team', website: 'example.com', look: 'Corporate Classic' });
  assert.deepEqual(aboutOf(undefined), {}); assert.deepEqual(aboutOf({ industry: 'gone' }), {});
  // the other answers go to the lead in words, and the team size onto the quotation
  const all = { industry: 'technology', size: '26-50', work: 'hybrid', spaces: ['meeting', 'cabins', 'gone'], when: '1-3', style: 'tech-bold' };
  assert.deepEqual(aboutOf(all), { industry: 'Technology', size: '26–50', work: 'Hybrid, some days from home', spaces: 'Meeting rooms, Private cabins', when: 'In 1–3 months', look: 'Tech Bold' });
  assert.equal(profileLine(all), 'A technology team of 26–50 · Tech Bold style'); assert.equal(profileLine({ size: '1-10' }), 'A team of 1–10');
  assert.deepEqual(forSaving({ ...design(), profile: all }).profile, { industry: 'technology', style: 'tech-bold' });
  assert.deepEqual(forSaving({ ...design(), profile: p }).profile, { industry: 'finance', motive: 'growing', style: 'corporate-classic' });
  assert.equal('profile' in forSaving({ ...design(), profile: { website: 'example.com', skipped: true } }), false);
});

test('the chat: seven questions with chip answers and warm replies, never about money', () => {
  for (const list of [MOTIVES, TEAM_SIZES, WORK_STYLES, SPACES, MOVE_TIMES]) {
    assert.ok(list.length >= 3 && list.length <= 6); assert.equal(new Set(list.map(c => c.id)).size, list.length);
    for (const c of list) { assert.ok(c.label.length <= 30, c.label); assert.ok(!/budget|price|cost|spend|₹|lakh/i.test(c.label + c.reply), c.id); }
  }
  for (const c of [...TEAM_SIZES, ...WORK_STYLES, ...MOVE_TIMES]) assert.ok(c.reply.length > 20 && c.reply.length < 100, c.id);
  assert.equal(spacesReply([]), ''); assert.equal(spacesReply(['gone']), '');
  assert.equal(spacesReply(['pantry']), 'We will plan the pantry with extra care.');
  assert.equal(spacesReply(['cabins', 'meeting', 'reception']), 'We will plan the cabins, meeting rooms and reception with extra care.');
});
