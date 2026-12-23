/**
 * A small DXF reader for plan and furniture import. It keeps what `dxf-parser` drops and the import
 * needs: block base points, mirroring by extrusion, MINSERT grids, attributes, layer states and text.
 * Pure TypeScript with no DOM, so it runs in tests and in a worker.
 */
export type Pt = [x: number, y: number];

export interface CadEntity {
  type: 'LINE' | 'POLY' | 'CIRCLE' | 'ARC' | 'ELLIPSE' | 'SPLINE' | 'INSERT' | 'TEXT';
  layer: string;
  /** LINE: two points. POLY: vertices. SPLINE: fit points when present, else control points. */
  pts?: Pt[];
  /** POLY: bulge per vertex (arc segments); closed flag */
  bulge?: number[];
  closed?: boolean;
  /** POLY: drawn this thick (a wall drawn as one wide polyline), in the entity's own units */
  width?: number;
  /** POLY: the edge of a filled area, not a line that is drawn: only a wall drawn as a fill is read from it */
  hatch?: boolean;
  /** CIRCLE, ARC, ELLIPSE: centre; TEXT and INSERT: position */
  at?: Pt;
  r?: number;
  /** ARC: degrees. ELLIPSE: parameters in radians */
  a0?: number; a1?: number;
  /** ELLIPSE: end of the major axis relative to the centre, and minor / major */
  major?: Pt; ratio?: number;
  /** SPLINE */
  degree?: number; knots?: number[]; ctrl?: Pt[];
  /** INSERT */
  name?: string; sx?: number; sy?: number; rot?: number; cols?: number; rows?: number; dc?: number; dr?: number;
  attribs?: Record<string, string>;
  /** TEXT and MTEXT, cleaned of formatting; lines are separated by "\n" */
  text?: string;
  /** true when the entity is mirrored by its extrusion direction (0, 0, −1) */
  flip?: boolean;
}

export interface CadBlock { name: string; base: Pt; anonymous: boolean; xref: boolean; entities: CadEntity[] }
export interface CadModel {
  version: string;
  header: Record<string, number | string | Pt>;
  layers: Map<string, { frozen: boolean; off: boolean }>;
  blocks: Map<string, CadBlock>;
  /** model space only */
  entities: CadEntity[];
}

type Pair = [code: number, value: string];

function pairsOf(text: string): Pair[] {
  const out: Pair[] = [], n = text.length;
  let i = 0;
  const line = () => { let j = text.indexOf('\n', i); if (j < 0) j = n; let s = text.slice(i, j); i = j + 1; if (s.endsWith('\r')) s = s.slice(0, -1); return s; };
  while (i < n) {
    const c = parseInt(line(), 10); if (i >= n && Number.isNaN(c)) break;
    const v = line();
    if (!Number.isNaN(c)) out.push([c, v.trim()]);
  }
  return out;
}

/** MTEXT formatting codes removed; paragraph breaks become new lines */
export function cleanText(s: string): string {
  return s
    .replace(/\\P|\^J|\\X/g, '\n')
    .replace(/\\[fFHhCcTtQqWwAaLlOoKkpN][^;\\]*;/g, '')
    .replace(/\\S([^;^#/]*)[\^#/]([^;]*);/g, '$1/$2')
    .replace(/\\~/g, ' ').replace(/\\([\\{}])/g, '$1').replace(/[{}]/g, '')
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '')
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

const finite = (pts: Pt[]) => pts.every(q => Number.isFinite(q[0]) && Number.isFinite(q[1]));

/** a multiline (walls drawn with MLINE): the outline between its two outer lines, closed at the ends */
function mline(p: Pair[], layer: string): CadEntity[] {
  const at: { p: Pt; m: Pt; off: number[] }[] = []; let scale = 1, just = 0, flags = 0, left = 0, first = false;
  for (const [c, s] of p) {
    if (c >= 1000) break;
    const v = parseFloat(s), last = at[at.length - 1];
    if (c === 40) scale = Math.abs(v) || 1; else if (c === 70) just = v; else if (c === 71) flags = v;
    else if (c === 11) at.push({ p: [v, 0], m: [0, 0], off: [] }); else if (!last) continue;
    else if (c === 21) last.p[1] = v; else if (c === 13) last.m[0] = v; else if (c === 23) last.m[1] = v;
    // each line of the multiline gives how many numbers follow; the first is how far it runs from the vertex
    else if (c === 74) { left = v; first = true; } else if (c === 41 && left > 0) { if (first) last.off.push(v); first = false; left--; }
  }
  if (at.length < 2) return [];
  const side = (f: (off: number[]) => number): Pt[] => at.map(a => { const o = f(a.off); return [a.p[0] + a.m[0] * o, a.p[1] + a.m[1] * o]; });
  let lo = (o: number[]) => Math.min(...o), hi = (o: number[]) => Math.max(...o);
  const spread = Math.max(...at.map(a => (a.off.length > 1 ? hi(a.off) - lo(a.off) : 0)));
  // the offsets are written with the scale in them; a program that leaves it out, or the offsets themselves, still says how wide it is
  if (!spread) { const a = just === 0 ? -1 : just === 2 ? 0 : -0.5; lo = () => a * scale; hi = () => (a + 1) * scale; }
  else if (spread < scale * 0.02 && spread <= 2) { const l = lo, h = hi; lo = o => l(o) * scale; hi = o => h(o) * scale; }
  const a = side(lo), b = side(hi);
  const rings = flags & 2 ? [a, b] : [[...a, ...b.reverse()]];
  return rings.filter(finite).map(pts => ({ type: 'POLY' as const, layer, pts, closed: true }));
}

/** the edges of a filled area */
function hatchEdges(p: Pair[], layer: string, flip: boolean): CadEntity[] {
  const out: CadEntity[] = []; let i = p.findIndex(([c]) => c === 91); if (i < 0) return out;
  const n = Math.min(500, parseInt(p[i][1], 10) || 0), val = (c: number): number => { while (i < p.length && p[i][0] !== c) i++; const v = parseFloat(p[i]?.[1] ?? ''); i++; return v; };
  i++;
  for (let k = 0; k < n && i < p.length; k++) {
    const flags = val(92); if (!Number.isFinite(flags)) break;
    const pts: Pt[] = [], bulge: number[] = [];
    if (flags & 2) {
      const curves = val(72), shut = val(73), m = val(93); if (!(m > 1 && m < 20000)) break;
      for (let j = 0; j < m; j++) { const x = val(10), y = val(20); pts.push([x, y]); bulge.push(curves && p[i]?.[0] === 42 ? val(42) : 0); }
      if (finite(pts)) out.push({ type: 'POLY', layer, pts, bulge: bulge.some(b => b) ? bulge : undefined, closed: shut !== 0, flip, hatch: true });
    } else {
      const m = val(93); if (!(m > 0 && m < 20000)) break;
      let ok = true;
      for (let j = 0; j < m && ok; j++) {
        const kind = val(72);
        if (kind === 1) { const a: Pt = [val(10), val(20)], b: Pt = [val(11), val(21)]; pts.push(a, b); }
        else if (kind === 2) {
          const x = val(10), y = val(20), r = val(40), s = val(50), e = val(51), ccw = val(73), sg = ccw ? 1 : -1;
          for (let q = 0; q <= 8; q++) { const g = ((sg * (s + ((e - s) * q) / 8)) * Math.PI) / 180; pts.push([x + Math.cos(g) * r, y + Math.sin(g) * r]); }
        } else ok = false;
      }
      if (ok && pts.length > 2 && finite(pts)) out.push({ type: 'POLY', layer, pts, closed: true, flip, hatch: true });
    }
  }
  return out;
}

function entityOf(type: string, p: Pair[], follow: Pair[][]): CadEntity | CadEntity[] | null {
  let layer = '0', paper = false, ez = 1;
  const num = new Map<number, number[]>(), str = new Map<number, string[]>();
  for (const [c, v] of p) {
    if (c === 8) layer = v; else if (c === 67) paper = v.trim() === '1'; else if (c === 230) ez = parseFloat(v);
    if (c >= 1000) continue; // extended data repeats codes such as 10 and 40 with other meanings
    if ((c >= 10 && c <= 59) || (c >= 70 && c <= 79) || (c >= 210 && c <= 239)) { const f = parseFloat(v); let l = num.get(c); if (!l) num.set(c, l = []); l.push(f); }
    else if (c < 10) { let l = str.get(c); if (!l) str.set(c, l = []); l.push(v); }
  }
  if (paper) return null;
  const f = (c: number, d = 0) => { const l = num.get(c); return l && Number.isFinite(l[0]) ? l[0] : d; };
  const all = (c: number) => num.get(c) ?? [];
  const zip = (cx: number, cy: number): Pt[] => { const xs = all(cx), ys = all(cy); return xs.map((x, i) => [x, ys[i] ?? 0] as Pt); };
  const flip = ez < 0;
  switch (type) {
    case 'LINE': return { type: 'LINE', layer, pts: [[f(10), f(20)], [f(11), f(21)]] };
    case 'LWPOLYLINE': {
      // bulges belong to the vertex before them, so walk the pairs in order
      const pts: Pt[] = [], bulge: number[] = [];
      for (const [c, v] of p) { if (c === 10) { pts.push([parseFloat(v), 0]); bulge.push(0); } else if (c === 20 && pts.length) pts[pts.length - 1][1] = parseFloat(v); else if (c === 42 && pts.length) bulge[bulge.length - 1] = parseFloat(v); }
      // one width for the whole of it, or the same width written at every vertex
      const ws = num.has(43) ? [f(43)] : all(40), width = ws.length && ws.every(w => w > 0 && Math.abs(w - ws[0]) < 1e-6 * ws[0]) && (num.has(43) || ws.length >= pts.length - 1) ? ws[0] : 0;
      return pts.length > 1 ? { type: 'POLY', layer, pts, bulge: bulge.some(b => b) ? bulge : undefined, closed: (f(70) & 1) === 1, flip, ...(width ? { width } : {}) } : null;
    }
    case 'POLYLINE': {
      if (f(70) & (16 | 64)) return null; // meshes
      const pts: Pt[] = [], bulge: number[] = [];
      for (const v of follow) { let x = 0, y = 0, b = 0; for (const [c, s] of v) { if (c === 10) x = parseFloat(s); else if (c === 20) y = parseFloat(s); else if (c === 42) b = parseFloat(s); } pts.push([x, y]); bulge.push(b); }
      const width = f(40) > 0 && f(40) === f(41) ? f(40) : 0;
      return pts.length > 1 ? { type: 'POLY', layer, pts, bulge: bulge.some(b => b) ? bulge : undefined, closed: (f(70) & 1) === 1, flip, ...(width ? { width } : {}) } : null;
    }
    case 'CIRCLE': return { type: 'CIRCLE', layer, at: [f(10), f(20)], r: f(40), flip };
    case 'ARC': return { type: 'ARC', layer, at: [f(10), f(20)], r: f(40), a0: f(50), a1: f(51, 360), flip };
    case 'ELLIPSE': return { type: 'ELLIPSE', layer, at: [f(10), f(20)], major: [f(11), f(21)], ratio: f(40, 1), a0: f(41), a1: f(42, Math.PI * 2), flip };
    case 'SPLINE': {
      const fit = zip(11, 21), ctrl = zip(10, 20);
      return ctrl.length > 1 || fit.length > 1 ? { type: 'SPLINE', layer, pts: fit.length > 1 ? fit : ctrl, ctrl, knots: all(40), degree: f(71, 3) } : null;
    }
    case 'SOLID': case '3DFACE': case 'TRACE': {
      const a: Pt = [f(10), f(20)], b: Pt = [f(11), f(21)], c: Pt = [f(12), f(22)], d: Pt = [f(13), f(23)];
      return { type: 'POLY', layer, pts: type === '3DFACE' ? [a, b, c, d] : [a, b, d, c], closed: true };
    }
    case 'MLINE': return mline(p, layer);
    case 'HATCH': return hatchEdges(p, layer, flip);
    case 'INSERT': {
      const attribs: Record<string, string> = {};
      for (const a of follow) { let tag = '', val = ''; for (const [c, s] of a) { if (c === 2) tag = s; else if (c === 1) val = s; } if (tag) attribs[tag.toUpperCase()] = val; }
      const name = str.get(2)?.[0]; if (!name) return null;
      return { type: 'INSERT', layer, name, at: [f(10), f(20)], sx: f(41, 1) || 1, sy: f(42, 1) || 1, rot: f(50), cols: Math.max(1, f(70, 1)), rows: Math.max(1, f(71, 1)), dc: f(44), dr: f(45), attribs: follow.length ? attribs : undefined, flip };
    }
    case 'TEXT': case 'MTEXT': case 'ATTDEF': {
      if (type === 'ATTDEF') return null;
      const raw = (str.get(3) ?? []).join('') + (str.get(1)?.[0] ?? '');
      const text = cleanText(raw); if (!text) return null;
      // a justified TEXT keeps its real position in the second alignment point
      const at: Pt = type === 'TEXT' && (f(72) || f(73)) && num.has(11) ? [f(11), f(21)] : [f(10), f(20)];
      return { type: 'TEXT', layer, at, text, r: f(40), rot: f(50) };
    }
    default: return null;
  }
}

/** entities between two section markers; POLYLINE and INSERT swallow what follows them up to SEQEND */
function readEntities(pairs: Pair[], from: number, to: number, stop?: string): { ents: CadEntity[]; end: number } {
  const ents: CadEntity[] = [];
  let i = from;
  const chunk = (): { type: string; body: Pair[] } => { const type = pairs[i][1]; const body: Pair[] = []; i++; while (i < to && pairs[i][0] !== 0) body.push(pairs[i++]); return { type, body }; };
  while (i < to) {
    if (pairs[i][0] !== 0) { i++; continue; }
    if (stop && pairs[i][1] === stop) break;
    const { type, body } = chunk();
    const follow: Pair[][] = [];
    const hasFollow = type === 'POLYLINE' || (type === 'INSERT' && body.some(([c, v]) => c === 66 && v.trim() === '1'));
    if (hasFollow) {
      while (i < to && pairs[i][0] === 0 && (pairs[i][1] === 'VERTEX' || pairs[i][1] === 'ATTRIB')) follow.push(chunk().body);
      if (i < to && pairs[i][0] === 0 && pairs[i][1] === 'SEQEND') chunk();
    }
    const e = entityOf(type, body, follow); if (Array.isArray(e)) ents.push(...e); else if (e) ents.push(e);
  }
  return { ents, end: i };
}

/** a DXF as text, or as the bytes of the file (text or binary DXF) */
export function parseDxf(src: string | Uint8Array): CadModel {
  const pairs = typeof src === 'string' ? pairsOf(src) : isBinaryDxf(src) ? pairsOfBinary(src) : pairsOf(decodeDxf(src));
  const model: CadModel = { version: '', header: {}, layers: new Map(), blocks: new Map(), entities: [] };
  let i = 0;
  while (i < pairs.length) {
    if (!(pairs[i][0] === 0 && pairs[i][1] === 'SECTION')) { i++; continue; }
    const name = pairs[i + 1]?.[1]; let end = i + 2;
    while (end < pairs.length && !(pairs[end][0] === 0 && pairs[end][1] === 'ENDSEC')) end++;
    const s = i + 2;
    if (name === 'HEADER') {
      for (let k = s; k < end; k++) {
        if (pairs[k][0] !== 9) continue;
        const key = pairs[k][1], vals: Pair[] = []; let j = k + 1; while (j < end && pairs[j][0] !== 9) vals.push(pairs[j++]);
        if (!vals.length) continue;
        if (vals[0][0] === 10) model.header[key] = [parseFloat(vals[0][1]), parseFloat(vals[1]?.[1] ?? '0')];
        else { const n = Number(vals[0][1]); model.header[key] = vals[0][0] >= 1 && vals[0][0] <= 9 || Number.isNaN(n) ? vals[0][1] : n; }
      }
      model.version = String(model.header['$ACADVER'] ?? '');
    } else if (name === 'TABLES') {
      for (let k = s; k < end; k++) {
        if (!(pairs[k][0] === 0 && pairs[k][1] === 'LAYER')) continue;
        let nm = '', flags = 0, colour = 7, j = k + 1;
        for (; j < end && pairs[j][0] !== 0; j++) { const [c, v] = pairs[j]; if (c === 2) nm = v; else if (c === 70) flags = parseInt(v, 10) || 0; else if (c === 62) colour = parseInt(v, 10) || 7; }
        // bit 1 is "frozen"; bit 2 only means "frozen in new viewports"
        if (nm) model.layers.set(nm, { frozen: (flags & 1) === 1, off: colour < 0 });
      }
    } else if (name === 'BLOCKS') {
      let k = s;
      while (k < end) {
        if (!(pairs[k][0] === 0 && pairs[k][1] === 'BLOCK')) { k++; continue; }
        let nm = '', bx = 0, by = 0, flags = 0, xref = '', j = k + 1;
        for (; j < end && pairs[j][0] !== 0; j++) { const [c, v] = pairs[j]; if (c === 2) nm = v; else if (c === 10) bx = parseFloat(v); else if (c === 20) by = parseFloat(v); else if (c === 70) flags = parseInt(v, 10) || 0; else if (c === 1) xref = v; }
        const r = readEntities(pairs, j, end, 'ENDBLK');
        if (nm) model.blocks.set(nm, { name: nm, base: [bx, by], anonymous: (flags & 1) === 1, xref: (flags & (4 | 32)) !== 0 || !!xref, entities: r.ents });
        k = r.end + 1;
      }
    } else if (name === 'ENTITIES') model.entities = readEntities(pairs, s, end).ents;
    i = end + 1;
  }
  return model;
}

const SENTINEL = 'AutoCAD Binary DXF\r\n\x1a\0';
export const isBinaryDxf = (b: Uint8Array) => b.length > 24 && SENTINEL.split('').every((c, i) => b[i] === c.charCodeAt(0));
/** a DWG file starts with its version, e.g. "AC1032"; a text DXF never does */
export const dwgVersion = (b: Uint8Array): string | null => { const h = String.fromCharCode(...b.subarray(0, 6)); return /^AC[12]\d\d\d$|^AC1\.\d\d?$|^MC0\.0$/.test(h) && b[6] !== 0x0d && b[6] !== 0x0a ? h : null; };

/**
 * Binary DXF: the same groups as the text form, with numbers stored as bytes. What kind of value follows
 * a group code depends on the code's range (see "Group code value types" in the DXF reference).
 */
function pairsOfBinary(b: Uint8Array): Pair[] {
  const out: Pair[] = [], v = new DataView(b.buffer, b.byteOffset, b.byteLength), n = b.length;
  // before release 13 a group code is one byte, and 255 says "a two-byte code follows"
  const wide = b[22] === 0 && b[23] === 0;
  const utf = new TextDecoder('utf-8', { fatal: true }), ansi = new TextDecoder('windows-1252');
  let i = 22;
  const str = () => { let j = i; while (j < n && b[j] !== 0) j++; const raw = b.subarray(i, j); i = j + 1; try { return utf.decode(raw); } catch { return ansi.decode(raw); } };
  while (i < n) {
    let c: number;
    if (wide) { if (i + 2 > n) break; c = v.getUint16(i, true); i += 2; }
    else { c = b[i++]; if (c === 255) { if (i + 2 > n) break; c = v.getUint16(i, true); i += 2; } }
    const k = c >= 1000 ? c - 1000 : c;
    let val: string;
    if (c === 1004 || (c >= 310 && c <= 319)) { const len = b[i]; i += 1 + len; val = ''; }
    else if (c === 1071 || (c >= 90 && c <= 99) || (c >= 420 && c <= 429) || (c >= 440 && c <= 459)) { if (i + 4 > n) break; val = String(v.getInt32(i, true)); i += 4; }
    else if (c >= 160 && c <= 169) { if (i + 8 > n) break; val = String(v.getBigInt64(i, true)); i += 8; }
    else if (c >= 290 && c <= 299) { val = String(b[i]); i += 1; }
    else if ((k >= 10 && k <= 59) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 460 && c <= 469)) { if (i + 8 > n) break; val = String(v.getFloat64(i, true)); i += 8; }
    else if ((k >= 60 && k <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 289) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409)) { if (i + 2 > n) break; val = String(v.getInt16(i, true)); i += 2; }
    else val = str();
    out.push([c, val.trim()]);
    if (c === 0 && val === 'EOF') break;
  }
  return out;
}

/** DXF before the 2007 format is written in the drawing's code page, not UTF-8 */
export function decodeDxf(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4000)));
  const ver = /\$ACADVER\s+1\s+AC(\d+)/.exec(head)?.[1];
  if (ver && +ver >= 1021) return new TextDecoder('utf-8').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}
