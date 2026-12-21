// Made-up office drawings for the stress test (no customer data), with the counts each should give.
// node --experimental-strip-types tools/stress/offices.ts <out dir>   writes <id>.dxf and expect.json for tools/stress/run.cjs
// tests/stress.test.ts reads each one with the app's own code
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { arc, circle, dxf, insert, line, rect, text } from '../../tests/helpers/dxf.ts';

const W = 'A-WALL', F = 'A-INT-FURN', D = 'A-DOOR', T = 'A-TEXT', G = 'A-GLAZ', C = 'A-COLS';
type RoomKind = 'cabin' | 'meeting' | 'pantry' | 'toilet' | 'reception';
export interface Spec { id: string; title: string; W: number; D: number; top: [RoomKind, number][]; bottom?: [RoomKind, number][]; band: number; rows: number; modules: number; clusters?: number }

const BLOCKS = [
  { name: 'CHAIR', ents: [rect('0', -0.25, -0.25, 0.25, 0.25), line('0', -0.25, -0.3, 0.25, -0.3)] },
  // a desk 1200 × 750 with its chair in front of it (at -y), facing +y
  { name: 'WORKSTATION', ents: [rect('0', 0, 0.75, 1.2, 1.5), circle('0', 0.6, 0.42, 0.24), arc('0', 0.6, 0.42, 0.27, 200, 340)] },
  { name: 'MEETING TABLE', ents: [rect('0', 0, 0, 2.4, 1.2)] },
  { name: 'EXEC DESK', ents: [rect('0', 0, 0, 1.8, 0.9)] },
  { name: 'SOFA 3 SEATER', ents: [rect('0', 0, 0, 1.9, 0.85), line('0', 0.1, 0.2, 1.8, 0.2)] },
  { name: 'ROUND TABLE', ents: [circle('0', 0, 0, 0.45)] },
  { name: 'kitchen sink', ents: [rect('0', 0, 0, 0.9, 0.5), circle('0', 0.45, 0.25, 0.15)] },
  { name: 'Fridge', ents: [rect('0', 0, 0, 0.6, 0.6)] },
  { name: 'WC', ents: [arc('0', 0, 0, 0.25, 0, 180), circle('0', 0, -0.1, 0.2), line('0', -0.25, 0, 0.25, 0)] },
  { name: 'WASH BASIN', ents: [rect('0', 0, 0, 0.5, 0.4), circle('0', 0.25, 0.2, 0.12)] },
];

export function build(s: Spec) {
  const e: string[] = [], rooms: { name: string; kind: string }[] = [];
  let ws = 0, chairs = 0, cabins = 0, meetings = 0, sofas = 0, columns = 0, n: Record<string, number> = {};
  const ch = (x: number, y: number, rot = 0) => { e.push(insert(F, 'CHAIR', x, y, { rot })); chairs++; };
  const hWall = (x0: number, x1: number, y: number, gaps: [number, number][], up: boolean) => {
    let x = x0;
    for (const [a, b] of gaps) {
      e.push(line(W, x, y, a, y), line(W, x, y + 0.1, a, y + 0.1), line(W, a, y, a, y + 0.1), line(W, b, y, b, y + 0.1));
      e.push(up ? arc(D, a, y + 0.1, b - a, 0, 90) : arc(D, a, y, b - a, 270, 360)); x = b;
    }
    e.push(line(W, x, y, x1, y), line(W, x, y + 0.1, x1, y + 0.1));
  };
  const vWall = (y0: number, y1: number, x: number) => e.push(line(W, x, y0, x, y1), line(W, x + 0.1, y0, x + 0.1, y1));
  e.push(rect(W, 0, 0, s.W, s.D), rect(W, -0.2, -0.2, s.W + 0.2, s.D + 0.2));
  // a band of rooms along the top (y from yIn to the outer wall) or the bottom
  const band = (list: [RoomKind, number][], top: boolean) => {
    const wallY = top ? s.D - s.band - 0.1 : s.band, inner = top ? s.D - s.band : s.band + 0.1, outer = top ? s.D : 0;
    const gaps: [number, number][] = []; let x = 0;
    list.forEach(([kind, w], i) => {
      const x0 = x, x1 = x + w, cx = (x0 + x1) / 2, cy = (inner + outer) / 2, dir = top ? 1 : -1; x = x1;
      if (i < list.length - 1) vWall(Math.min(inner, outer), Math.max(inner, outer), x1);
      gaps.push([x0 + 0.5, x0 + 1.4]);
      n[kind] = (n[kind] ?? 0) + 1;
      const name = { cabin: `MANAGER CABIN ${n[kind]}`, meeting: `MEETING ROOM ${n[kind]}`, pantry: 'PANTRY', toilet: 'TOILET', reception: 'RECEPTION' }[kind] + (kind !== 'cabin' && kind !== 'meeting' && n[kind] > 1 ? ` ${n[kind]}` : '');
      rooms.push({ name, kind }); e.push(text(T, x0 + 0.4, cy, name, 0.25));
      if (kind === 'cabin') {
        // the desk 1.3 m off the outer wall, the boss behind it, two visitors in front
        const yd = top ? outer - 2.2 : outer + 1.3; e.push(insert(F, 'EXEC DESK', cx - 0.9, yd));
        ch(cx, top ? yd + 1.35 : yd - 0.45, top ? 180 : 0); ch(cx - 0.5, top ? yd - 0.45 : yd + 1.35, top ? 0 : 180); ch(cx + 0.5, top ? yd - 0.45 : yd + 1.35, top ? 0 : 180); cabins++;
      } else if (kind === 'meeting') {
        e.push(insert(F, 'MEETING TABLE', cx - 1.2, cy - 0.6)); for (const dx of [-0.8, 0, 0.8]) { ch(cx + dx, cy - 1.05, 0); ch(cx + dx, cy + 1.05, 180); } meetings++;
      } else if (kind === 'pantry') {
        e.push(insert('A-EQPM', 'kitchen sink', x0 + 0.3, top ? outer - 0.7 : outer + 0.2), insert('A-EQPM', 'Fridge', x1 - 0.9, top ? outer - 0.8 : outer + 0.2), insert(F, 'ROUND TABLE', cx, cy));
        ch(cx, cy - 0.75, 0); ch(cx, cy + 0.75, 180); ch(cx - 0.75, cy, -90);
      } else if (kind === 'toilet') {
        e.push(insert('A-SANI', 'WC', x1 - 0.5, top ? outer - 0.3 : outer + 0.3, { rot: top ? 0 : 180 }), insert('A-SANI', 'WASH BASIN', x0 + 0.2, cy));
      } else if (kind === 'reception') {
        e.push(insert(F, 'SOFA 3 SEATER', x1 - 2.3, top ? outer - 1.05 : outer + 0.2, top ? { rot: 0 } : {})); sofas++;
        // the entrance in the outer wall
        e.push(arc(D, cx - 0.6, outer, 1.2, top ? 180 : 0, top ? 270 : 90));
      }
    });
    hWall(0, s.W, wallY, gaps, top);
  };
  band(s.top, true); if (s.bottom) band(s.bottom, false);
  // the open office: back-to-back clusters of workstations in rows, walkways between them
  const oy0 = s.bottom ? s.band + 0.1 + 2.1 : 1.2, L = s.modules * 1.2, aisle = 2.4;
  const k = s.clusters ?? Math.floor((s.W - 2.4 + aisle) / (L + aisle));
  for (let r = 0; r < s.rows; r++) {
    const a = oy0 + r * 3.5;
    for (let c = 0; c < k; c++) {
      const x0 = 1.2 + c * (L + aisle);
      for (let i = 0; i < s.modules; i++) { e.push(insert(F, 'WORKSTATION', x0 + i * 1.2, a - 0.75)); e.push(insert(F, 'WORKSTATION', x0 + (i + 1) * 1.2, a + 2.25, { rot: 180 })); ws += 2; }
      // a column in the walkway after every other cluster, between this row and the next
      if (r < s.rows - 1 && c < k - 1 && c % 2 === 0) { const cx = x0 + L + aisle / 2, cy = a + 1.5 + 1.0; e.push(rect(C, cx - 0.25, cy - 0.25, cx + 0.25, cy + 0.25)); columns++; }
    }
  }
  const topSeat = oy0 + (s.rows - 1) * 3.5 + 1.5, topWall = s.D - s.band - 0.1;
  if (topWall - topSeat < 2.1 - 1e-9) throw new Error(`${s.id}: the last row sits ${(topWall - topSeat).toFixed(2)} m from the rooms' doors`);
  rooms.push({ name: 'OPEN OFFICE', kind: 'open' }); e.push(text(T, s.W / 2, s.bottom ? s.band + 0.8 : 0.5, 'OPEN OFFICE', 0.3));
  // windows along the outer side walls
  for (let y = 2; y + 2 < s.D; y += 4) e.push(line(G, 0, y, 0, y + 1.8), line(G, -0.1, y, -0.1, y + 1.8), line(G, s.W, y, s.W, y + 1.8), line(G, s.W + 0.1, y, s.W + 0.1, y + 1.8));
  const area = s.W * s.D, src = dxf({ header: { $INSUNITS: 6 }, layers: { [W]: 0, [F]: 0, [D]: 0, [T]: 0, [G]: 0, [C]: 0, 'A-EQPM': 0, 'A-SANI': 0 }, blocks: BLOCKS, ents: e });
  return { src, expect: { id: s.id, title: s.title, area: Math.round(area), sqft: Math.round(area * 10.764), rooms, workstations: ws, cabins, meetings, sofas, columns, chairs: ws + chairs, people: ws + cabins } };
}

export const SPECS: Spec[] = [
  { id: 's1-startup', title: 'Startup, about 1,200 sq ft', W: 16, D: 9, band: 4, rows: 1, modules: 4, top: [['cabin', 4], ['meeting', 7], ['pantry', 3], ['toilet', 2]] },
  { id: 's2-tech', title: 'Technology office, about 5,000 sq ft', W: 28, D: 17.5, band: 5, rows: 2, modules: 5, top: [['reception', 4], ['cabin', 4], ['cabin', 4], ['cabin', 4], ['meeting', 7], ['pantry', 3], ['toilet', 2]] },
  { id: 's3-corporate', title: 'Corporate floor, about 15,000 sq ft', W: 46, D: 30.5, band: 5, rows: 3, modules: 4, top: [['reception', 6], ['cabin', 4], ['cabin', 4], ['cabin', 4], ['cabin', 4], ['cabin', 4], ['meeting', 7], ['meeting', 7], ['pantry', 3.5], ['toilet', 2.5]] },
  { id: 's4-leadership', title: 'Leadership office, about 3,000 sq ft', W: 20, D: 16, band: 5, rows: 1, modules: 2, clusters: 1, top: [['cabin', 4], ['cabin', 4], ['cabin', 4], ['cabin', 4], ['cabin', 4]], bottom: [['meeting', 8], ['reception', 5], ['pantry', 4], ['toilet', 3]] },
  { id: 's5-enterprise', title: 'Large floor, about 50,000 sq ft', W: 80, D: 58, band: 5, rows: 5, modules: 5,
    top: [['reception', 8], ...Array.from({ length: 12 }, () => ['cabin', 4] as [RoomKind, number]), ['meeting', 7], ['meeting', 7], ['pantry', 6], ['toilet', 4]],
    bottom: [['meeting', 7], ['meeting', 7], ['meeting', 7], ['meeting', 7], ...Array.from({ length: 10 }, () => ['cabin', 4] as [RoomKind, number]), ['pantry', 6], ['toilet', 6]] },
];

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
const out = process.argv[2] ?? 'tools/stress/files'; mkdirSync(out, { recursive: true });
const all = SPECS.map(s => { const { src, expect } = build(s); writeFileSync(`${out}/${s.id}.dxf`, src); return expect; });
writeFileSync(`${out}/expect.json`, JSON.stringify(all, null, 1));
for (const x of all) console.log(x.id.padEnd(15), `${x.sqft} sq ft`.padEnd(12), `rooms ${x.rooms.length}`.padEnd(9), `ws ${x.workstations}`.padEnd(7), `cabins ${x.cabins}`.padEnd(10), `meetings ${x.meetings}`.padEnd(12), `chairs ${x.chairs}`.padEnd(11), `columns ${x.columns}`);
}
